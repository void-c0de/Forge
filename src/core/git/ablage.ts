// Welle 91: Rückweg auch ohne git-Repository.
//
// Liegt der Projektordner in keinem Repository, gab es bisher keinen Schnappschuss: Was ein Befehl löschte oder überschrieb, war weg.
// Jetzt legt Forge den Schnappschuss in einer eigenen Ablage im Forge-Datenordner ab: <Daten>/schnappschuesse/<Kennung des Ordners>
// ist ein git-Ordner (GIT_DIR), der Projektordner ist nur der Arbeitsordner (GIT_WORK_TREE). In den Projektordner schreibt das
// Merken nichts - kein .git, keine Einstellungsdatei.
//
// Harte Grenzen (types.ts ABLAGE_*): Forge geht den Ordner selbst durch und übergibt git nur die Liste der Dateien. Dabei bleiben
// übliche Abhängigkeits- und Bauordner draußen, Verknüpfungen (auch Windows-Junctions) werden nie verfolgt, einzelne zu große
// Dateien ausgelassen; bei zu vielen Dateien, zu vielen Bytes oder nach Ablauf der Zeit gibt es keinen Stand. Laufwerkswurzel,
// Benutzerordner und der Forge-Datenordner selbst bekommen nie einen Stand. Was fehlt, steht im Stand (GitRunInfo.ausgelassen)
// und damit im Fenster „Änderungen“.
//
// Die Ablage ist von den git-Einstellungen des Benutzers abgeschirmt (keine globalen Filter, keine Zeilenenden-Umwandlung, auch nicht
// über eine .gitattributes im Ordner): Zurückgeholt wird Byte für Byte, was da war, und git startet keine fremden Programme.
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { lstat, readdir, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, parse, relative, sep } from 'node:path'
import { normPathForCompare } from '../platform'
import { ABLAGE_MAX_BYTES, ABLAGE_MAX_DATEI_BYTES, ABLAGE_MAX_DATEIEN, ABLAGE_MAX_NENNEN, ABLAGE_MAX_ORDNER, ABLAGE_MAX_TAGE, ABLAGE_ORDNER, ABLAGE_PAUSE_MAX_MS, ABLAGE_PAUSE_MS, type Ausgelassen, type KeinStandGrund } from '../types'

export interface Grenzen {
  dateien: number
  bytes: number
  dateiBytes: number
}
export const ABLAGE_GRENZEN: Grenzen = { dateien: ABLAGE_MAX_DATEIEN, bytes: ABLAGE_MAX_BYTES, dateiBytes: ABLAGE_MAX_DATEI_BYTES }

/** git-Aufruf im Projektordner mit den Umgebungswerten der Ablage (checkpoint.ts reicht seinen git() herein). */
export type AblageLauf = (args: string[], opts?: { env?: Record<string, string>; timeoutMs?: number; input?: string }) => Promise<{ code: number; stdout: string; stderr: string }>

/** Aufgelöster Pfad (Verknüpfungen, unter Windows die Schreibweise der Platte); gibt es ihn nicht, bleibt er, wie er ist. */
export function echt(p: string): string {
  try {
    return realpathSync.native(p)
  } catch {
    return p
  }
}

/** liegt innen in aussen (oder ist derselbe Ordner)? */
function liegtIn(aussen: string, innen: string): boolean {
  const r = relative(aussen, innen)
  return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep))
}

/**
 * Darf dieser Ordner einen Stand bekommen? Nie: eine Laufwerkswurzel, der Benutzerordner (oder ein Ordner darüber), der
 * Forge-Datenordner, ein Ordner darin oder ein Ordner, der ihn enthält (die Ablage läge sonst in ihrem eigenen Arbeitsordner).
 */
export function ortErlaubt(root: string, daten: string, home: string = homedir()): boolean {
  const r = echt(root)
  if (parse(r).root === r) return false
  if (home && liegtIn(r, echt(home))) return false
  const d = echt(daten)
  return !liegtIn(d, r) && !liegtIn(r, d)
}

/** Ablage zu einem Projektordner: ein Ordner je Projektordner, benannt nach einer Prüfsumme des Pfads (kein Klarname im Datenordner). */
export function ablageOrt(daten: string, root: string): string {
  return join(daten, ABLAGE_ORDNER, createHash('sha256').update(normPathForCompare(echt(root))).digest('hex').slice(0, 20))
}

/** Umgebung für jeden git-Aufruf mit der Ablage: getrennter git-Ordner, keine Einstellungen des Benutzers oder des Systems. */
export function ablageEnv(ablage: string, root: string): Record<string, string> {
  return {
    GIT_DIR: ablage,
    GIT_WORK_TREE: root,
    GIT_INDEX_FILE: join(ablage, 'index'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', // git für Windows versteht das ebenfalls
    GIT_ATTR_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0'
  }
}

// Ordner, die sich neu erzeugen lassen und sehr groß werden: nie im Stand. Namen in Kleinschreibung.
const VERWALTUNG = new Set(['.git', '.hg', '.svn'])
const ABHAENGIG = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.tox', '.gradle', '.next', '.nuxt', '.cache', '.parcel-cache', '.turbo'])
// Bauordner nur, wenn daneben eine Projektdatei liegt - ein Ordner „build“ oder „out“ mit eigenen Dokumenten bleibt im Stand.
const BAU = new Set(['dist', 'build', 'out', 'target', 'obj'])
const PROJEKTDATEI = new Set(['package.json', 'cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'cmakelists.txt', 'pyproject.toml', 'setup.py', 'makefile'])
const PROJEKTDATEI_ENDE = /\.(csproj|sln|vcxproj|fsproj|vbproj)$/

export interface Sammlung {
  dateien: string[] // relativ zum Ordner, mit /
  ausgelassen: Ausgelassen[]
  mehr: number
  /** alles Ausgelassene, ohne Obergrenze (steht im Stand vor dem Auftrag, siehe Vorher) */
  alle: Ausgelassen[]
}

/**
 * Gegenprobe Welle 91: was der Stand VOR dem Auftrag enthielt (drin, ordner = alle Ordner darüber) und was er ausließ (aus).
 * Der Stand danach hält sich daran: Was vorher draußen war, bleibt draußen (es gälte sonst als „neu angelegt“ und das Zurücksetzen
 * löschte es), was vorher drin war, bleibt drin (es gälte sonst als „gelöscht“) - auch wenn die Datei inzwischen über die
 * Einzelgrenze gewachsen ist oder der Auftrag eine Projektdatei angelegt oder gelöscht hat.
 */
export interface Vorher {
  drin: Set<string>
  ordner: Set<string>
  aus: Map<string, Ausgelassen['art']>
}
export function vorherAus(dateien: string[], aus: Ausgelassen[]): Vorher {
  const ordner = new Set<string>()
  for (const d of dateien) for (let i = d.lastIndexOf('/'); i > 0 && !ordner.has(d.slice(0, i)); i = d.lastIndexOf('/', i - 1)) ordner.add(d.slice(0, i))
  return { drin: new Set(dateien), ordner, aus: new Map(aus.map((x) => [x.pfad, x.art])) }
}

/**
 * Geht den Ordner durch (ohne Verknüpfungen zu folgen) und liefert die Dateien für den Stand - oder den Grund, warum es keinen gibt.
 * Liest nur Namen und Größen, keine Inhalte. bis = Zeitpunkt (ms), an dem abgebrochen wird.
 */
export async function sammle(root: string, bis: number, g: Grenzen = ABLAGE_GRENZEN, vorher?: Vorher): Promise<Sammlung | { kein: KeinStandGrund }> {
  const dateien: string[] = []
  const ausgelassen: Ausgelassen[] = []
  const alle: Ausgelassen[] = []
  let mehr = 0
  let bytes = 0
  const merke = (art: Ausgelassen['art'], pfad: string): void => {
    alle.push({ art, pfad })
    if (ausgelassen.length < ABLAGE_MAX_NENNEN) ausgelassen.push({ art, pfad })
    else mehr++
  }
  const stapel = ['']
  while (stapel.length) {
    if (Date.now() > bis) return { kein: 'zu-langsam' }
    const rel = stapel.pop()!
    let ein
    try {
      ein = await readdir(rel ? join(root, rel) : root, { withFileTypes: true })
    } catch {
      if (!rel) return { kein: 'fehler' }
      merke('gesperrt', rel)
      continue
    }
    const namen = ein.map((e) => e.name.toLowerCase())
    const projekt = namen.some((n) => PROJEKTDATEI.has(n) || PROJEKTDATEI_ENDE.test(n))
    const ordner = (p: string, klein: string): void => {
      if (p === '.forge/tmp') return // Forges eigene Ausgabe-Protokolle
      const war = vorher?.aus.get(p)
      if (war) merke(war, p)
      else if (VERWALTUNG.has(klein) || ABHAENGIG.has(klein) || (projekt && BAU.has(klein) && !vorher?.ordner.has(p))) merke('ordner', p)
      else stapel.push(p)
    }
    const pruefen: { p: string; klein: string }[] = []
    for (let i = 0; i < ein.length; i++) {
      const e = ein[i]!
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory() && !e.isSymbolicLink()) ordner(p, namen[i]!)
      else if (e.isFile() || e.isSymbolicLink()) pruefen.push({ p, klein: namen[i]! })
    }
    for (let i = 0; i < pruefen.length; i += 64) {
      if (Date.now() > bis) return { kein: 'zu-langsam' }
      const teil = pruefen.slice(i, i + 64)
      const stats = await Promise.all(teil.map((x) => lstat(join(root, x.p)).catch(() => null)))
      for (let k = 0; k < teil.length; k++) {
        const { p, klein } = teil[k]!
        const st = stats[k]
        if (!st) continue // inzwischen weg
        const war = vorher?.aus.get(p)
        if (war) { merke(war, p); continue } // war vor dem Auftrag nicht im Stand: bleibt draußen
        // Verknüpfung (auch Junction): nie folgen, nie sichern. Unter Windows meldet die Ordnerliste auch Cloud-Platzhalter als
        // Verknüpfung; lstat sagt, was es wirklich ist.
        if (st.isSymbolicLink()) { merke('link', p); continue }
        if (st.isDirectory()) { ordner(p, klein); continue }
        if (!st.isFile() || VERWALTUNG.has(klein)) continue
        if (st.size > g.dateiBytes && !vorher?.drin.has(p)) { merke('gross', p); continue }
        bytes += st.size
        dateien.push(p)
        if (dateien.length > g.dateien) return { kein: 'zu-viele' }
        if (bytes > g.bytes) return { kein: 'zu-gross' }
      }
    }
  }
  return { dateien, ausgelassen, mehr, alle }
}

// ---- Frist nach „kein Stand“ ----
// Reißt ein Ordner die Grenzen oder reicht die Zeit nicht, ginge Forge ihn sonst vor jedem Auftrag wieder ganz durch - vergeblich.
// Darum steht in der Ablage (Forge-Datenordner, nie im Projekt), warum es keinen Stand gab und ab wann neu versucht wird.
const PAUSE = 'forge-pause.json'
const MERKBAR = new Set<KeinStandGrund>(['zu-viele', 'zu-gross', 'zu-langsam'])

/** Läuft für diesen Ordner noch eine Frist? Dann der gemerkte Grund und ab wann (ms) neu versucht wird. Liest eine kleine Datei. */
export function pauseLesen(ablage: string, jetzt = Date.now()): { grund: KeinStandGrund; neuAb: number } | null {
  try {
    const p = JSON.parse(readFileSync(join(ablage, PAUSE), 'utf8')) as { grund?: unknown; bis?: unknown }
    if (typeof p.bis !== 'number' || typeof p.grund !== 'string' || !MERKBAR.has(p.grund as KeinStandGrund)) return null
    // jetzt vor der Frist - aber nur, wenn sie nicht weiter weg liegt, als eine Frist je dauert (Uhr wurde verstellt)
    return jetzt < p.bis && p.bis - jetzt <= ABLAGE_PAUSE_MAX_MS ? { grund: p.grund as KeinStandGrund, neuAb: p.bis } : null
  } catch {
    return null
  }
}

/**
 * Nach einem Versuch ohne Stand: Frist merken. Sie wächst mit jedem Fehlversuch in Folge (ABLAGE_PAUSE_MS, dann doppelt, höchstens
 * ABLAGE_PAUSE_MAX_MS). „Zu langsam“ darf einmal gleich wieder (beim zweiten Mal kennt das Betriebssystem den Ordner schon).
 * weiter = beim Aufnehmen in Teilen kam etwas dazu: keine Frist, der nächste Auftrag macht dort weiter. Andere Gründe merkt Forge nicht.
 */
export function pauseMerken(ablage: string, grund: KeinStandGrund, weiter: boolean, jetzt = Date.now()): void {
  if (!MERKBAR.has(grund)) return
  if (weiter) return pauseVergessen(ablage)
  try {
    let n = 0
    try { n = Number((JSON.parse(readFileSync(join(ablage, PAUSE), 'utf8')) as { n?: unknown }).n) || 0 } catch { /* erster Fehlversuch */ }
    n = Math.min(n + 1, 40)
    const stufe = grund === 'zu-langsam' ? n - 1 : n
    const frist = stufe <= 0 ? 0 : Math.min(ABLAGE_PAUSE_MS * 2 ** (stufe - 1), ABLAGE_PAUSE_MAX_MS)
    mkdirSync(ablage, { recursive: true })
    writeFileSync(join(ablage, PAUSE), JSON.stringify({ grund, n, bis: jetzt + frist }))
  } catch { /* nicht gemerkt: der nächste Auftrag versucht es eben neu */ }
}

/** Es gibt wieder einen Stand (oder Fortschritt): nichts mehr gemerkt. */
export function pauseVergessen(ablage: string): void {
  try { rmSync(join(ablage, PAUSE), { force: true }) } catch { /* bleibt bis zum Ablauf der Frist */ }
}

/** So viele neue Dateien nimmt ein git-Aufruf beim Merken höchstens auf (siehe ablageBaum). */
const ABLAGE_TEIL = 1000
const MERKER = 'forge-ordner.json'
const EINSTELLUNGEN = `[core]
\tautocrlf = false
\tsafecrlf = false
\tquotepath = false
\tlongpaths = true
\tlooseCompression = 1
\tuntrackedCache = false
[gc]
\tauto = 0
`

/** Ablage anlegen, falls es sie noch nicht gibt. false = git hat es nicht geschafft. Schreibt nur in den Forge-Datenordner. */
export async function ablageAnlegen(git: (cwd: string, args: string[], opts?: { env?: Record<string, string> }) => Promise<{ code: number }>, ablage: string, root: string): Promise<boolean> {
  try {
    if (!existsSync(join(ablage, 'HEAD'))) {
      mkdirSync(ablage, { recursive: true })
      const { GIT_WORK_TREE: _ohne, ...env } = ablageEnv(ablage, root) // ohne Arbeitsordner anlegen: git trägt sonst dessen Pfad fest ein
      if ((await git(ablage, ['init', '-q'], { env })).code !== 0) return false
      appendFileSync(join(ablage, 'config'), EINSTELLUNGEN)
      mkdirSync(join(ablage, 'info'), { recursive: true })
      // hat Vorrang vor jeder .gitattributes im Ordner: Inhalte unverändert ablegen und zurückholen, keine Filter-Programme
      writeFileSync(join(ablage, 'info', 'attributes'), '* -text -eol -filter -ident -working-tree-encoding\n')
      writeFileSync(join(ablage, MERKER), JSON.stringify({ ordner: root }))
    }
    // Eine Sperre aus einem abgebrochenen Aufruf (Zeitlimit) würde jeden weiteren Stand verhindern
    const sperre = join(ablage, 'index.lock')
    try {
      if (Date.now() - statSync(sperre).mtimeMs > 60_000) rmSync(sperre, { force: true })
    } catch { /* keine Sperre */ }
    const jetzt = new Date()
    utimesSync(join(ablage, MERKER), jetzt, jetzt) // zuletzt benutzt (Aufräumen)
    return true
  } catch {
    return false
  }
}

/**
 * Baum-Objekt des Ordners, wie er jetzt ist: Der Index der Ablage wird genau auf die gesammelten Dateien gebracht (unveränderte
 * Dateien liest git nicht neu). Dateien, die git nicht lesen kann (gesperrt), fallen einzeln heraus und stehen in ausgelassen.
 */
export async function ablageBaum(lauf: AblageLauf, root: string, bis: number, g: Grenzen = ABLAGE_GRENZEN, vorher?: Vorher, nurVorher = false): Promise<{ baum: string; ausgelassen: Ausgelassen[]; mehr: number; alle: Ausgelassen[] } | { kein: KeinStandGrund; weiter?: true }> {
  // nurVorher: nur die Dateien, die der Stand vor dem Auftrag enthielt (was davon fehlt, nimmt „--remove“ heraus) - ohne den Ordner durchzugehen
  const s: Sammlung | { kein: KeinStandGrund } = nurVorher && vorher ? { dateien: [...vorher.drin], ausgelassen: [], mehr: 0, alle: [] } : await sammle(root, bis, g, vorher)
  if ('kein' in s) return s
  const rest = (): number => Math.max(1, bis - Date.now())
  let teile = 0 // so viele Teile stehen neu fest in der Ablage (siehe unten) - dann lohnt der nächste Versuch sofort
  const kein = (): { kein: KeinStandGrund; weiter?: true } => ({ kein: Date.now() >= bis ? 'zu-langsam' : 'fehler', ...(teile ? { weiter: true as const } : {}) })
  const drin = await lauf(['ls-files', '-z'], { timeoutMs: rest() })
  if (drin.code !== 0) return kein()
  let soll = s.dateien
  const sollSet = new Set(soll)
  // was nicht mehr in den Stand gehört (jetzt zu groß, in einem ausgelassenen Ordner): aus dem Index, sonst bliebe ein alter Inhalt stehen
  const raus = drin.stdout.split('\0').filter((p) => p && !sollSet.has(p))
  if (raus.length && (await lauf(['update-index', '--force-remove', '-z', '--stdin'], { timeoutMs: rest(), input: raus.join('\0') + '\0' })).code !== 0) return kein()
  // Viele neue Dateien (erster Stand eines großen Ordners) in Teilen aufnehmen: Jeder Teil steht danach fest in der Ablage. Reicht die
  // Zeit nicht, macht der nächste Auftrag dort weiter - ein einziger Aufruf finge jedes Mal von vorn an und würde nie fertig.
  const schon = new Set(drin.stdout.split('\0'))
  const neu = soll.filter((p) => !schon.has(p))
  for (let i = 0; neu.length > ABLAGE_TEIL && i < neu.length; i += ABLAGE_TEIL) {
    if ((await lauf(['update-index', '--add', '-z', '--stdin'], { timeoutMs: rest(), input: neu.slice(i, i + ABLAGE_TEIL).join('\0') + '\0' })).code !== 0) break
    teile++
  }
  for (let versuch = 0; soll.length; versuch++) {
    const r = await lauf(['update-index', '--add', '--remove', '-z', '--stdin'], { timeoutMs: rest(), input: soll.join('\0') + '\0' })
    if (r.code === 0) break
    const gesperrt = /^fatal: Unable to process path (.+)$/m.exec(r.stderr)?.[1]
    if (!gesperrt || versuch >= 5 || !sollSet.has(gesperrt)) return kein()
    sollSet.delete(gesperrt)
    soll = soll.filter((p) => p !== gesperrt)
    s.alle.push({ art: 'gesperrt', pfad: gesperrt })
    if (s.ausgelassen.length < ABLAGE_MAX_NENNEN) s.ausgelassen.push({ art: 'gesperrt', pfad: gesperrt })
    else s.mehr++
    await lauf(['update-index', '--force-remove', '-z', '--stdin'], { timeoutMs: rest(), input: gesperrt + '\0' })
  }
  const baum = await lauf(['write-tree'], { timeoutMs: rest() })
  if (baum.code !== 0 || !/^[0-9a-f]{40,64}$/.test(baum.stdout.trim())) return kein()
  return { baum: baum.stdout.trim(), ausgelassen: s.ausgelassen, mehr: s.mehr, alle: s.alle }
}

/** Zwei Listen ausgelassener Einträge zusammenführen (jeder Pfad einmal, höchstens ABLAGE_MAX_NENNEN beim Namen). */
export function ausgelassenZusammen(a: { ausgelassen?: Ausgelassen[]; ausgelassenMehr?: number }, b: { ausgelassen: Ausgelassen[]; mehr: number }): { ausgelassen: Ausgelassen[]; ausgelassenMehr: number } {
  const alle = [...(a.ausgelassen ?? [])]
  for (const x of b.ausgelassen) if (!alle.some((y) => y.pfad === x.pfad)) alle.push(x)
  return { ausgelassen: alle.slice(0, ABLAGE_MAX_NENNEN), ausgelassenMehr: Math.max(a.ausgelassenMehr ?? 0, b.mehr) + Math.max(0, alle.length - ABLAGE_MAX_NENNEN) }
}

const GC_MERKER = 'forge-aufgeraeumt'
const GC_TAGE = 3

/**
 * Platz in einer Ablage freigeben: Stände, auf die nichts mehr zeigt (ältere als die letzten GIT_KEEP_REFS Aufträge), löscht
 * „git gc“. Höchstens alle GC_TAGE Tage, nach einem Auftrag (nie davor), mit Zeitlimit. Frische Objekte (jünger als eine Stunde) bleiben.
 */
export async function ablagePflegen(lauf: AblageLauf, ablage: string, jetzt = Date.now()): Promise<boolean> {
  const merker = join(ablage, GC_MERKER)
  try {
    if (jetzt - statSync(merker).mtimeMs < GC_TAGE * 86_400_000) return false
  } catch {
    try { writeFileSync(merker, '') } catch { /* nächstes Mal */ }
    return false // neue Ablage: noch nichts aufzuräumen
  }
  try { writeFileSync(merker, '') } catch { return false }
  return (await lauf(['gc', '--quiet', '--prune=1.hour.ago'], { timeoutMs: 60_000 })).code === 0
}

/**
 * Beim Start von Forge: Ablagen entfernen, die ABLAGE_MAX_TAGE Tage nicht benutzt wurden, und alle über die neuesten
 * ABLAGE_MAX_ORDNER hinaus. Fasst nur Ordner direkt unter <Daten>/schnappschuesse an, deren Name eine Forge-Kennung ist.
 * Rückgabe: die entfernten Ordnernamen.
 */
export async function ablagenAufraeumen(daten: string, jetzt = Date.now()): Promise<string[]> {
  const basis = join(daten, ABLAGE_ORDNER)
  let namen: string[]
  try {
    namen = (await readdir(basis)).filter((n) => /^[0-9a-f]{20}$/.test(n))
  } catch {
    return []
  }
  const alle: { n: string; at: number }[] = []
  for (const n of namen) {
    const at = await stat(join(basis, n, MERKER)).then((s) => s.mtimeMs, () => 0)
    alle.push({ n, at })
  }
  alle.sort((a, b) => b.at - a.at)
  const weg: string[] = []
  for (let i = 0; i < alle.length; i++) {
    const x = alle[i]!
    if (i < ABLAGE_MAX_ORDNER && jetzt - x.at <= ABLAGE_MAX_TAGE * 86_400_000) continue
    try {
      await rm(join(basis, x.n), { recursive: true, force: true, maxRetries: 3 })
      weg.push(x.n)
    } catch { /* nächster Start */ }
  }
  return weg
}
