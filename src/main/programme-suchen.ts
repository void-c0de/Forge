// Windows: llama-swap und die Suchmaschine (SearXNG) selbst suchen, wenn etwas davon weder eingetragen ist noch am üblichen Ort liegt, und
// den Fund in die Einstellungen eintragen. Eingetragenes bleibt; ist nur eines der beiden llama-swap-Felder ausgefüllt, wird das andere ergänzt.
// Angesehen werden nur Namen von Ordnern und Dateien, Ebene für Ebene über alle Orte zugleich, mit Grenzen für Zeit und Menge.
// Eine eigene llama-swap.yaml geht vor einer config.yaml, die beim Herunterladen dabei lag. Welcher Ordner es ist, sagt Forge einmal (melden).
// „Schon gesucht“ merkt sich Forge erst nach einer vollständigen Suche und nur für das, was nicht zu finden war, dazu die Laufwerke: Kommt
// später eines dazu, wird dort nachgesehen.
import { access, readdir } from 'node:fs/promises'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import { defaultLlamaSwapPaths, type Settings } from '../core/types'
import { defaultSearxngDir } from './searxng'

const { basename, dirname, join } = win32
const MAX_ORDNER = 20_000
const MAX_MS = 30_000
/** So lange darf ein einzelner Ordner brauchen (nicht verbundenes Netzlaufwerk). */
const ORDNER_MS = 3_000
/** So weit liegen Programm und Modellliste höchstens auseinander. */
const NAH = 3
const EXE = 'llama-swap.exe', LISTE = 'llama-swap.yaml'
const AUSLASSEN = /^([.$].*|node_modules|appdata|windows|winnt|programdata|program files.*|system volume information|recovery)$/i

export interface Funde { exePath?: string; configPath?: string; searxngDir?: string }
/** Was fehlt. exePath/configPath = die andere Hälfte, wenn sie schon bekannt ist. */
export interface Gesucht { exe: boolean; config: boolean; searxng: boolean; exePath?: string; configPath?: string }
export interface SuchOrt { pfad: string; tiefe: number }
export interface SuchZugriff {
  /** Unterordner und Dateien eines Ordners; null = gibt es nicht oder antwortet nicht. */
  liste(p: string): Promise<{ name: string; ordner: boolean }[] | null>
  da(p: string): Promise<boolean>
}
const hoechstens = <T>(p: Promise<T>, sonst: T): Promise<T> => {
  let t: NodeJS.Timeout
  return Promise.race([p, new Promise<T>((r) => { t = setTimeout(() => r(sonst), ORDNER_MS) })]).finally(() => clearTimeout(t))
}
const echt: SuchZugriff = {
  liste: (p) => hoechstens(readdir(p, { withFileTypes: true }).then((es) => es.map((e) => ({ name: e.name, ordner: e.isDirectory() })), () => null), null),
  da: (p) => hoechstens(access(p).then(() => true, () => false), false)
}

const LAUFWERKE = [...'CDEFGHIJKLMNOPQRSTUVWXYZ']
/** Startpunkte: erst, wo man Eigenes ablegt (drei Ebenen tief), dann die Laufwerke (zwei). */
export function suchOrte(env: Record<string, string | undefined>, laufwerke: string[] = LAUFWERKE): SuchOrt[] {
  const profil = [env['USERPROFILE'], env['HOME']].find((h) => !!h && /^[A-Za-z]:[\\/]/.test(h))
  const eigene = [env['OneDrive'], profil].filter((b): b is string => !!b).flatMap((b) => [join(b, 'Desktop'), join(b, 'Documents'), join(b, 'Downloads')])
  return [...eigene.map((pfad) => ({ pfad, tiefe: 3 })), ...(profil ? [{ pfad: profil, tiefe: 2 }] : []), ...laufwerke.map((l) => ({ pfad: `${l}:\\`, tiefe: 2 }))]
}

/**
 * Sucht nach den Dateinamen. gefunden() meldet jeden Fund sofort, ein llama-swap nur mit config.yaml erst am Ende. vollstaendig = jeder Ort wurde angesehen (nicht: Zeit oder Menge zu Ende, alles gefunden).
 * laufwerke = die Laufwerke, die geantwortet haben.
 */
export async function suche(was: Gesucht, orte: SuchOrt[], z: SuchZugriff = echt, o: { bis?: number; gefunden?(f: Funde): void } = {}): Promise<{ funde: Funde; vollstaendig: boolean; laufwerke: string[] }> {
  const bis = o.bis ?? Date.now() + MAX_MS
  const offen = { ...was }, funde: Funde = {}, laufwerke: string[] = []
  const gesehen = new Set<string>()
  let gelesen = 0
  let notfalls: Funde | null = null // llama-swap nur mit config.yaml: gilt, wenn nirgends eine llama-swap.yaml auftaucht
  const zuEnde = (): boolean => gelesen >= MAX_ORDNER || Date.now() > bis
  const fertig = (): boolean => !(offen.exe || offen.config || offen.searxng)
  const melde = (f: Funde): void => { Object.assign(funde, f); o.gefunden?.(f) }
  const ende = (vollstaendig: boolean): { funde: Funde; vollstaendig: boolean; laufwerke: string[] } => {
    if (notfalls && offen.config) { offen.exe = offen.config = false; melde(notfalls) }
    return { funde, vollstaendig, laufwerke }
  }
  const lies = (p: string): ReturnType<SuchZugriff['liste']> => { gelesen++; return z.liste(p) }
  const unterordner = (d: string, es: { name: string; ordner: boolean }[]): string[] => es.filter((e) => e.ordner && !AUSLASSEN.test(e.name)).map((e) => join(d, e.name))

  /** Modellliste zu einem Programm: daneben, sonst in den Ordnern darüber. */
  const listeZu = async (exe: string): Promise<string | undefined> => {
    const daneben = dirname(exe)
    for (let d = daneben, i = 0; i <= NAH; i++, d = dirname(d)) if (await z.da(join(d, LISTE))) return join(d, LISTE)
    return (await z.da(join(daneben, 'config.yaml'))) ? join(daneben, 'config.yaml') : undefined
  }
  /** Programm zu einer Modellliste: daneben, sonst in den Ordnern darunter. */
  const programmZu = async (config: string): Promise<string | undefined> => {
    let ebene = [dirname(config)]
    for (let t = 0; t <= NAH && ebene.length; t++) {
      const naechste: string[] = []
      for (const d of ebene) {
        if (zuEnde()) return undefined
        const es = await lies(d)
        if (es?.some((e) => !e.ordner && e.name.toLowerCase() === EXE)) return join(d, EXE)
        if (es) naechste.push(...unterordner(d, es))
      }
      ebene = naechste
    }
    return undefined
  }
  const pruefe = async (d: string, es: { name: string; ordner: boolean }[]): Promise<void> => {
    const namen = new Set(es.map((e) => e.name.toLowerCase()))
    if (offen.exe && offen.config) {
      const exe = namen.has(EXE) ? join(d, EXE) : namen.has(LISTE) ? await programmZu(join(d, LISTE)) : undefined
      const config = exe && (namen.has(LISTE) ? join(d, LISTE) : await listeZu(exe))
      if (exe && config && basename(config).toLowerCase() === LISTE) { offen.exe = offen.config = false; melde({ exePath: exe, configPath: config }) }
      else if (exe && config) notfalls ??= { exePath: exe, configPath: config }
    } else if (offen.exe && namen.has(EXE)) { offen.exe = false; melde({ exePath: join(d, EXE) }) }
    else if (offen.config && namen.has(LISTE)) { offen.config = false; melde({ configPath: join(d, LISTE) }) }
    else if (offen.config && namen.has(EXE) && namen.has('config.yaml')) notfalls ??= { configPath: join(d, 'config.yaml') }
    if (offen.searxng && namen.has('run_searxng.py') && (await z.da(join(d, 'venv', 'Scripts', 'pythonw.exe')))) { offen.searxng = false; melde({ searxngDir: d }) }
  }

  // Die andere Hälfte ist bekannt: erst dort nachsehen
  if (offen.config && !offen.exe && was.exePath) { const c = await listeZu(was.exePath); if (c) { offen.config = false; melde({ configPath: c }) } }
  if (offen.exe && !offen.config && was.configPath) { const e = await programmZu(was.configPath); if (e) { offen.exe = false; melde({ exePath: e }) } }

  let ebene = orte.map((s) => ({ ...s, start: true }))
  while (ebene.length) {
    const naechste: typeof ebene = []
    for (const { pfad, tiefe, start } of ebene) {
      if (fertig() || zuEnde()) return ende(false)
      const k = pfad.toLowerCase()
      if (gesehen.has(k)) continue
      gesehen.add(k)
      const es = await lies(pfad)
      if (!es) continue
      if (start && /^[a-z]:\\$/i.test(pfad)) laufwerke.push(pfad[0]!.toUpperCase())
      await pruefe(pfad, es)
      // Ein Ordner mit dem gesuchten Namen zählt noch eine Ebene tiefer
      for (const p of unterordner(pfad, es)) if (tiefe > 0 || /\\(llama-swap|searxng)$/i.test(p)) naechste.push({ pfad: p, tiefe: tiefe - 1, start: false })
    }
    ebene = naechste
  }
  return ende(true)
}

export interface FindenDeps {
  laden(): Settings
  speichern(s: Settings): unknown
  /** Merkdatei „schon gesucht“ im Datenordner. */
  merker: string
  env?: Record<string, string | undefined>
  zugriff?: SuchZugriff
  existiert?(p: string): boolean
  bis?: number
  /** llama-swap ist geklärt (vorhanden, gefunden oder nicht zu finden): Der Start des Modell-Servers muss nicht auf den Rest warten. */
  llamaFertig?(): void
  /** llama-swap gefunden und eingetragen: der Ordner, für einen Hinweis an den Benutzer. */
  melden?(ordner: string): void
}

/** Fehlt etwas? Dann suchen und eintragen, jeden Fund sofort. Wirft nie. */
export async function programmeFinden(d: FindenDeps): Promise<Funde> {
  const neu: Funde = {}
  try {
    const env = d.env ?? process.env, existiert = d.existiert ?? existsSync
    const fehlt = (): Gesucht => {
      const s = d.laden(), u = defaultLlamaSwapPaths('win32', env['USERPROFILE'])
      const exePath = s.server.exePath.trim() || (existiert(u.exe) ? u.exe : undefined)
      const configPath = s.server.configPath.trim() || (existiert(u.config) ? u.config : undefined)
      return {
        exe: !exePath, config: !configPath, exePath, configPath,
        searxng: s.web.searxngAutoStart !== false && !(s.web.searxngDir ?? '').trim() && !existiert(defaultSearxngDir('win32', env['USERPROFILE']))
      }
    }
    const was = fehlt()
    if (!(was.exe || was.config || was.searxng)) return neu
    if (!(was.exe || was.config)) d.llamaFertig?.()
    const eintragen = (f: Funde): void => {
      const jetzt = fehlt(), s = d.laden() // inzwischen selbst eingetragen? Dann gilt das
      const server = { ...(jetzt.exe && f.exePath ? { exePath: f.exePath } : {}), ...(jetzt.config && f.configPath ? { configPath: f.configPath } : {}) }
      const web = jetzt.searxng && f.searxngDir ? { searxngDir: f.searxngDir } : {}
      if (Object.keys({ ...server, ...web }).length) {
        d.speichern({ ...s, server: { ...s.server, ...server }, web: { ...s.web, ...web } })
        Object.assign(neu, server, web)
        const wo = server.exePath ?? server.configPath
        if (wo) d.melden?.(dirname(wo))
      }
      if (f.exePath || f.configPath) d.llamaFertig?.()
    }
    const nach = (['exe', 'config', 'searxng'] as const).filter((k) => was[k])
    let bekannt: string[] | null = null
    try {
      const m = JSON.parse(readFileSync(d.merker, 'utf8')) as { laufwerke: string[]; nach: string[] }
      if (nach.every((k) => m.nach.includes(k))) bekannt = m.laufwerke
    } catch { /* noch nie vollständig gesucht */ }
    const orte = bekannt ? LAUFWERKE.filter((l) => !bekannt!.includes(l)).map((l) => ({ pfad: `${l}:\\`, tiefe: 2 })) : suchOrte(env)
    const r = await suche(was, orte, d.zugriff, { bis: d.bis, gefunden: eintragen })
    if (bekannt && !r.laufwerke.length) return neu // kein neues Laufwerk
    // Gefundenes gehört nicht dazu: Wird das Feld später geleert oder zurückgesetzt, soll Forge es wiederfinden
    const offen = nach.filter((k) => !r.funde[({ exe: 'exePath', config: 'configPath', searxng: 'searxngDir' } as const)[k]])
    if (r.vollstaendig) writeFileSync(d.merker, JSON.stringify({ gesucht: new Date().toISOString(), nach: offen, laufwerke: [...(bekannt ?? []), ...r.laufwerke] }))
    console.log(`[programme] gesucht: ${Object.keys(neu).join(', ') || (r.vollstaendig ? 'nichts gefunden' : 'nicht fertig geworden, beim nächsten Start noch einmal')}`)
  } catch (e) {
    console.log(`[programme] Suche nicht moeglich: ${(e as Error).message}`)
  } finally {
    d.llamaFertig?.()
  }
  return neu
}
