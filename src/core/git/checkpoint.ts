// Welle 12d: git-Checkpoints (zusaetzlich zu den Sicherungen unter <Daten>/backups).
//
// Liegt der Projektordner in einem git-Repo (und ist dort nicht per .gitignore ausgeschlossen), haelt Forge vor dem Lauf einen
// Schnappschuss des ganzen Arbeitsbaums fest - inklusive unversionierter (nicht ignorierter) Dateien. Gebaut wird er ueber einen
// TEMPORAEREN Index (Kopie des echten), daher bleiben Branch, Index (Staging) und Arbeitsbaum des Benutzers unberuehrt. Der
// Commit haengt an refs/forge/<runId> (unsichtbar fuer `git branch`, wird nie gepusht). Beim Laufende folgt ein zweiter
// Schnappschuss (Elternteil = der erste); der Unterschied ist die Aenderungsliste des Laufs.
//
// Danach kann der Benutzer (Knopf im Aenderungen-Panel):
//   - den Commit-Vorschlag annehmen (nur nach gruenem Abschluss): git add + git commit NUR der Dateien des Laufs, nie push;
//   - ueber git zuruecksetzen: git restore --source=<vorher> --worktree (Index bleibt), neu angelegte Dateien loeschen.
//     Dateien, die nach dem Lauf noch einmal geaendert wurden (Konflikt), bleiben unangetastet.
// Fehlt git, ist es kein Repo oder dauert ein Aufruf zu lange, entfaellt der Checkpoint still - der Lauf laeuft normal.
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, realpathSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { ABLAGE_MAX_MS, GIT_KEEP_REFS, GIT_REF_PREFIX, GIT_TIMEOUT_MS, type GitFileChange, type GitRunInfo, type KeinStandGrund } from '../types'
import { ABLAGE_GRENZEN, ablageAnlegen, ablageBaum, ablageEnv, ablageOrt, ablagePflegen, ausgelassenZusammen, echt, ortErlaubt, pauseLesen, pauseMerken, pauseVergessen, vorherAus, type AblageLauf, type Grenzen, type Vorher } from './ablage'

export interface GitResult {
  code: number // -1 = git nicht startbar (nicht installiert) oder Zeitlimit
  stdout: string
  stderr: string
}

/** Identitaet fuer die Schnappschuss-Commits (nur Forge-interne Objekte; echte Commits nutzen die Identitaet des Benutzers). */
const SNAPSHOT_IDENTITY = {
  GIT_AUTHOR_NAME: 'Forge',
  GIT_AUTHOR_EMAIL: 'forge@localhost',
  GIT_COMMITTER_NAME: 'Forge',
  GIT_COMMITTER_EMAIL: 'forge@localhost'
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}
const gitPathCache = new Map<string, string>()

/**
 * Pruefung Welle 15 (Gegenpruefung): welches git starten. Unter Windows sucht Node/libuv ein Programm ohne Pfad ZUERST im
 * Arbeitsordner (hier: dem Projektordner) und erst dann in PATH - eine git.exe/git.com in einem fremden Repo liefe sonst vor
 * jedem Auftrag ohne Rueckfrage (Checkpoint). Darum unter Windows nur ABSOLUTE PATH-Eintraege durchsuchen (wie libuv: erst
 * .com, dann .exe; relative Eintraege wie "." zaehlen nicht). Linux/macOS: "git" (execvp durchsucht den Arbeitsordner nicht).
 * null = unter Windows kein git in PATH (der Checkpoint entfaellt still).
 */
export function gitExecutable(platform: string = process.platform, env: Record<string, string | undefined> = process.env, exists: (p: string) => boolean = isFile): string | null {
  if (platform !== 'win32') return 'git'
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  const pathVar = key ? env[key] ?? '' : ''
  const cached = gitPathCache.get(pathVar)
  if (cached && exists(cached)) return cached
  for (const raw of pathVar.split(';')) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1').trim()
    if (!/^([A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(dir)) continue // nur absolute Ordner (Laufwerk oder \\Server\Freigabe)
    for (const ext of ['.com', '.exe']) {
      const p = win32.join(dir, `git${ext}`)
      if (exists(p)) {
        gitPathCache.set(pathVar, p)
        return p
      }
    }
  }
  return null
}

/** git-Aufruf ohne Shell, ohne Rueckfragen (kein Passwort-/Editor-Prompt). Wirft nie. */
export function git(cwd: string, args: string[], opts: { env?: Record<string, string>; timeoutMs?: number; input?: string } = {}): Promise<GitResult> {
  return new Promise((done) => {
    const file = gitExecutable()
    if (!file) {
      done({ code: -1, stdout: '', stderr: 'git nicht gefunden (PATH).' })
      return
    }
    try {
      const child = execFile(
        file,
        // core.fsmonitor nennt ein Programm, das git bei fast jedem Aufruf startet - auch aus der .git/config eines fremden Ordners
        ['-c', 'core.fsmonitor=false', ...args],
        {
          cwd,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', ...(opts.env ?? {}) },
          timeout: opts.timeoutMs ?? GIT_TIMEOUT_MS,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
          encoding: 'utf8'
        },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null
          const code = !e ? 0 : typeof e.code === 'number' ? e.code : -1
          done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (e && typeof e.code !== 'number' ? e.message : '') })
        }
      )
      // Welle 91: Eingabe (Dateiliste für update-index --stdin); endet git vorher, ist der Schreibfehler egal
      if (opts.input !== undefined) {
        child.stdin?.on('error', () => undefined)
        child.stdin?.end(opts.input)
      }
    } catch (e) {
      done({ code: -1, stdout: '', stderr: (e as Error).message })
    }
  })
}

/**
 * Welle 91: git-Aufrufe für einen Stand. Mit ablage (Ordner ohne eigenes Repository) laufen sie gegen die Ablage im
 * Forge-Datenordner, der Projektordner ist nur Arbeitsordner; sonst wie bisher im Repository des Benutzers.
 */
const lauf = (wo: { root: string; ablage?: string }): AblageLauf => (args, opts = {}) =>
  git(wo.root, args, wo.ablage ? { ...opts, env: { ...ablageEnv(wo.ablage, wo.root), ...(opts.env ?? {}) } } : opts)

/** Pfad als git-Pfadangabe ohne Muster-Auswertung (Sternchen, Klammern im Dateinamen bleiben woertlich). */
const literal = (p: string): string => `:(literal)${p}`

/** Repo-Wurzel des Projektordners; null = kein git, kein Repo, oder der Ordner ist im Repo per .gitignore ausgeschlossen. */
export async function repoRoot(cwd: string): Promise<string | null> {
  if (!cwd || !existsSync(cwd)) return null
  const r = await git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-toplevel'])
  if (r.code !== 0) return null
  const [inside, top] = r.stdout.split(/\r?\n/)
  if (inside?.trim() !== 'true' || !top?.trim()) return null
  const root = resolve(top.trim())
  // Projekt liegt in einem ignorierten Ordner eines groesseren Repos (z. B. bench-out/ im Forge-Repo): kein Checkpoint.
  const ign = await git(cwd, ['check-ignore', '-q', '--', '.'])
  if (ign.code === 0) return null
  return root
}

/** Commit-Objekt des aktuellen Arbeitsbaums (ueber einen temporaeren Index). null = fehlgeschlagen. */
/**
 * Welle 89: Index für einen Schnappschuss kopieren und der Kopie die Zeit des echten Index geben (auf die Sekunde abgerundet).
 * git vergleicht je Datei Größe und Zeit auf die Sekunde und liest nur dann den Inhalt, wenn die Datei nicht älter ist als der Index.
 * Eine frische Kopie des Index wäre immer jünger: eine gleich lange Änderung in derselben Sekunde wie der letzte Index-Stand
 * (Commit, Anlegen der Arbeitskopie) galt dann als unverändert und fehlte im Schnappschuss.
 */
export function indexKopie(realIndex: string, tmpIndex: string): void {
  if (!existsSync(realIndex)) return
  copyFileSync(realIndex, tmpIndex)
  try {
    const sek = Math.floor(statSync(realIndex).mtimeMs / 1000)
    utimesSync(tmpIndex, sek, sek)
  } catch {
    // Zeit ließ sich nicht setzen: lieber ohne Zwischenstand (git liest dann alle Dateien neu) als mit einem zu jungen
    try { rmSync(tmpIndex, { force: true }) } catch { /* bleibt wie kopiert */ }
  }
}

export async function snapshotTree(root: string, message: string, parents: string[]): Promise<string | null> {
  const idx = await git(root, ['rev-parse', '--git-path', 'index'])
  if (idx.code !== 0) return null
  const realIndex = resolve(root, idx.stdout.trim())
  const tmp = mkdtempSync(join(tmpdir(), 'forge-git-'))
  try {
    const tmpIndex = join(tmp, 'index')
    indexKopie(realIndex, tmpIndex) // Kopie: Dateistatus bleibt gecacht -> schnell
    const env = { GIT_INDEX_FILE: tmpIndex }
    const add = await git(root, ['add', '-A', '--', '.'], { env })
    if (add.code !== 0) return null
    const tree = await git(root, ['write-tree'], { env })
    if (tree.code !== 0) return null
    const args = ['commit-tree', tree.stdout.trim(), ...parents.flatMap((p) => ['-p', p]), '-m', message]
    const c = await git(root, args, { env: SNAPSHOT_IDENTITY })
    return c.code === 0 && /^[0-9a-f]{40,64}$/.test(c.stdout.trim()) ? c.stdout.trim() : null
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      /* Temp-Ordner bleibt liegen - harmlos */
    }
  }
}

/** Unterschied zweier Schnappschuesse (ohne Umbenennungs-Erkennung: alt = geloescht, neu = angelegt). */
export async function diffFiles(root: string, from: string, to: string, ablage?: string): Promise<GitFileChange[]> {
  const r = await lauf({ root, ablage })(['diff', '--name-status', '-z', '--no-renames', from, to])
  if (r.code !== 0) return []
  const parts = r.stdout.split('\0').filter((x) => x !== '')
  const out: GitFileChange[] = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const st = parts[i][0]
    const kind: GitFileChange['kind'] = st === 'A' ? 'created' : st === 'D' ? 'deleted' : 'modified'
    out.push({ path: parts[i + 1], kind })
  }
  return out
}

/** Nur die neuesten keep Forge-Refs behalten (keep = aktueller Lauf bleibt immer). Fehler sind egal. */
async function pruneRefs(root: string, current: string, keep = GIT_KEEP_REFS, ablage?: string): Promise<void> {
  const g = lauf({ root, ablage })
  const r = await g(['for-each-ref', '--sort=-committerdate', '--format=%(refname)', GIT_REF_PREFIX])
  if (r.code !== 0) return
  const refs = r.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  for (const ref of refs.slice(keep)) if (ref !== current) await g(['update-ref', '-d', ref])
}

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/

/** Vor dem Lauf: Schnappschuss + Ref. null = kein Checkpoint (kein Repo, git fehlt, Fehler) - nie fatal. */
export async function beginCheckpoint(cwd: string, runId: string): Promise<GitRunInfo | null> {
  if (!RUN_ID_RE.test(runId)) return null
  const root = await repoRoot(cwd)
  if (!root) return null
  const headR = await git(root, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'])
  const head = headR.code === 0 ? headR.stdout.trim() : null
  const br = await git(root, ['symbolic-ref', '-q', '--short', 'HEAD'])
  const branch = br.code === 0 && br.stdout.trim() ? br.stdout.trim() : null
  const before = await snapshotTree(root, `Forge: Schnappschuss vor Lauf ${runId}`, head ? [head] : [])
  if (!before) return null
  const ref = GIT_REF_PREFIX + runId
  if ((await git(root, ['update-ref', ref, before])).code !== 0) return null
  await pruneRefs(root, ref)
  return { root, branch, head, before, files: [] }
}

/** Gegenprobe Welle 91: In der Nachricht des Stands vor dem Auftrag steht alles, was er ausließ (eine Zeile, ohne Obergrenze). */
const AUS_ZEILE = 'forge-ausgelassen: '

/** Gegenprobe Welle 91: was der Stand vor dem Auftrag enthielt und ausließ (aus der Ablage gelesen - geht auch nach einem Neustart). */
async function vorherLesen(wo: { root: string; ablage: string }, before: string): Promise<Vorher | undefined> {
  const g = lauf(wo)
  const drin = await g(['ls-tree', '-r', '-z', '--name-only', before])
  const text = await g(['show', '-s', '--format=%B', before])
  if (drin.code !== 0 || text.code !== 0) return undefined
  let aus: NonNullable<GitRunInfo['ausgelassen']> = []
  try {
    const zeile = text.stdout.split(/\r?\n/).find((z) => z.startsWith(AUS_ZEILE))
    if (zeile) aus = JSON.parse(zeile.slice(AUS_ZEILE.length)) as typeof aus
  } catch { /* Zeile nicht lesbar: wie ohne */ }
  return vorherAus(drin.stdout.split('\0').filter(Boolean), Array.isArray(aus) ? aus : [])
}

/** Welle 91: Commit-Objekt in der Ablage aus dem Ordner, wie er jetzt ist. */
async function ablageStand(wo: { root: string; ablage: string }, message: string, parents: string[], grenzen: Grenzen = ABLAGE_GRENZEN, vorher?: Vorher, nurVorher = false): Promise<{ commit: string; ausgelassen: NonNullable<GitRunInfo['ausgelassen']>; mehr: number } | { kein: KeinStandGrund; weiter?: true }> {
  const g = lauf(wo)
  const b = await ablageBaum(g, wo.root, Date.now() + ABLAGE_MAX_MS, grenzen, vorher, nurVorher)
  if ('kein' in b) return b
  // Nachricht über die Standardeingabe: die Liste des Ausgelassenen passt nicht immer in eine Befehlszeile
  const text = parents.length ? message : `${message}\n\n${AUS_ZEILE}${JSON.stringify(b.alle)}`
  const c = await g(['commit-tree', b.baum, ...parents.flatMap((p) => ['-p', p]), '-F', '-'], { env: SNAPSHOT_IDENTITY, input: text + '\n' })
  if (c.code !== 0 || !/^[0-9a-f]{40,64}$/.test(c.stdout.trim())) return { kein: 'fehler' }
  return { commit: c.stdout.trim(), ausgelassen: b.ausgelassen, mehr: b.mehr }
}

/**
 * Welle 91: Vor dem Lauf in einem Ordner OHNE eigenes Repository (auch: Ordner, den ein größeres Repository per .gitignore ausschließt).
 * Der Stand liegt in <daten>/schnappschuesse/…, im Projektordner entsteht nichts. { kein } = es gibt keinen Stand, mit Grund (neuAb: er stammt von einem früheren Auftrag, ab dann wird neu versucht) für das
 * Fenster „Änderungen“. null = der Ordner hat ein eigenes Repository (dann gilt beginCheckpoint; scheitert der, bleibt es still wie bisher).
 */
export async function beginOhneRepo(cwd: string, runId: string, daten: string, grenzen: Grenzen = ABLAGE_GRENZEN, jetzt = Date.now()): Promise<GitRunInfo | { kein: KeinStandGrund; neuAb?: number } | null> {
  if (!RUN_ID_RE.test(runId) || !cwd || !existsSync(cwd)) return null
  const drin = await git(cwd, ['rev-parse', '--is-inside-work-tree'])
  if (drin.code === -1) return { kein: 'git-fehlt' }
  if (drin.code === 0 && drin.stdout.trim() === 'true' && (await git(cwd, ['check-ignore', '-q', '--', '.'])).code !== 0) return null
  const root = echt(resolve(cwd))
  if (!ortErlaubt(root, daten)) return { kein: 'ort' }
  const ablage = ablageOrt(daten, root)
  // Hat dieser Ordner zuletzt die Grenzen gerissen oder zu lange gebraucht, geht Forge ihn in der Frist nicht noch einmal durch
  const pause = pauseLesen(ablage, jetzt)
  if (pause) return { kein: pause.grund, neuAb: pause.neuAb }
  if (!(await ablageAnlegen(git, ablage, root))) return { kein: 'fehler' }
  const s = await ablageStand({ root, ablage }, `Forge: Schnappschuss vor Lauf ${runId}`, [], grenzen)
  if ('kein' in s) {
    pauseMerken(ablage, s.kein, !!s.weiter, jetzt)
    return { kein: s.kein }
  }
  pauseVergessen(ablage)
  const ref = GIT_REF_PREFIX + runId
  if ((await lauf({ root, ablage })(['update-ref', ref, s.commit])).code !== 0) return { kein: 'fehler' }
  await pruneRefs(root, ref, GIT_KEEP_REFS, ablage)
  return { root, branch: null, head: null, before: s.commit, files: [], ablage, ...(s.ausgelassen.length ? { ausgelassen: s.ausgelassen, ausgelassenMehr: s.mehr } : {}) }
}

/** Welle 92: Kennung des Dateibaums eines Stands (zwei Staende mit gleichem Inhalt haben dieselbe). null = nicht lesbar. */
export async function standBaum(wo: { root: string; ablage?: string }, commit: string): Promise<string | null> {
  const r = await lauf(wo)(['rev-parse', '--verify', '-q', `${commit}^{tree}`])
  return r.code === 0 && /^[0-9a-f]{40,64}$/.test(r.stdout.trim()) ? r.stdout.trim() : null
}

/**
 * Welle 92: einen Stand in einen leeren Ordner auspacken (Wegwerf-Kopie). Laeuft ueber einen eigenen, temporaeren Index -
 * Arbeitsordner, Index und Zweig des Benutzers bleiben unberuehrt. false = ging nicht (dann gibt es keine Kopie).
 */
export async function standAuspacken(wo: { root: string; ablage?: string }, commit: string, ziel: string): Promise<boolean> {
  const tmp = mkdtempSync(join(tmpdir(), 'forge-git-'))
  try {
    const env = { GIT_INDEX_FILE: join(tmp, 'index') }
    const g = lauf(wo)
    if ((await g(['read-tree', commit], { env })).code !== 0) return false
    const vor = ziel.replace(/\\/g, '/').replace(/\/*$/, '/')
    return (await g(['checkout-index', '-a', '-f', `--prefix=${vor}`], { env, timeoutMs: 4 * GIT_TIMEOUT_MS })).code === 0
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { /* harmlos */ }
  }
}

/** Welle 91: nach einem Auftrag Platz in der Ablage freigeben (selten, siehe ablagePflegen). Wirft nie. */
export function pflegeAblage(info: GitRunInfo): Promise<boolean> {
  return info.ablage ? ablagePflegen(lauf(info), info.ablage).catch(() => false) : Promise.resolve(false)
}

/** Erste Zeile der Aufgabe als Betreff (hoechstens 60 Zeichen), Dateiliste im Text. Keine Modellantwort noetig. */
export function commitMessage(task: string, files: GitFileChange[]): string {
  const first = (task.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('/')) ?? '').replace(/\s+/g, ' ')
  const subject = first ? (first.length > 60 ? first.slice(0, 59).trimEnd() + '…' : first) : 'Änderungen von Forge'
  const tag = (k: GitFileChange['kind']): string => (k === 'created' ? ' (neu)' : k === 'deleted' ? ' (gelöscht)' : '')
  const list = files.slice(0, 20).map((f) => `- ${f.path}${tag(f.kind)}`)
  if (files.length > 20) list.push(`- … und ${files.length - 20} weitere`)
  return `${subject}\n\nGeänderte Dateien:\n${list.join('\n')}\n\nGeprüft: verify grün (Forge)`
}

/** Beim Laufende: zweiter Schnappschuss, Aenderungsliste, Commit-Vorschlag (nur gruen + Aenderungen). Wirft nie. */
export async function finishCheckpoint(info: GitRunInfo, o: { runId: string; green: boolean; task: string }, grenzen: Grenzen = ABLAGE_GRENZEN): Promise<GitRunInfo> {
  if (info.ablage) {
    // Welle 91: Ordner ohne eigenes Repository - zweiter Stand in der Ablage, kein Commit-Vorschlag (es gibt nichts zu committen)
    if (!existsSync(join(info.ablage, 'HEAD'))) return info
    const wo = { root: info.root, ablage: info.ablage }
    const nachricht = `Forge: Stand nach Lauf ${o.runId}`
    // Gegenprobe: Der Stand danach hält sich an den Stand davor (was draußen war, bleibt draußen; was drin war, bleibt drin)
    const vorher = await vorherLesen(wo, info.before)
    let s = await ablageStand(wo, nachricht, [info.before], grenzen, vorher)
    // Hat der Auftrag mehr angelegt, als ein Stand fassen darf: nur die Dateien von vorher vergleichen. Gelöschtes und Überschriebenes
    // lässt sich so trotzdem zurückholen; neu Angelegtes steht dann nicht in der Liste (nurVorher sagt es im Fenster „Änderungen“).
    const nurVorher = 'kein' in s && (s.kein === 'zu-viele' || s.kein === 'zu-gross') && !!vorher
    if (nurVorher) s = await ablageStand(wo, nachricht, [info.before], grenzen, vorher, true)
    if ('kein' in s) return info
    if (RUN_ID_RE.test(o.runId)) await lauf(info)(['update-ref', GIT_REF_PREFIX + o.runId, s.commit])
    const files = await diffFiles(info.root, info.before, s.commit, info.ablage)
    const aus = ausgelassenZusammen(info, s)
    return { ...info, after: s.commit, files, ...(aus.ausgelassen.length ? aus : {}), ...(nurVorher ? { nurVorher: true } : {}) }
  }
  const after = await snapshotTree(info.root, `Forge: Stand nach Lauf ${o.runId}`, [info.before])
  if (!after) return info
  if (RUN_ID_RE.test(o.runId)) await git(info.root, ['update-ref', GIT_REF_PREFIX + o.runId, after]) // haelt beide Schnappschuesse
  const files = await diffFiles(info.root, info.before, after)
  return { ...info, after, files, suggestion: o.green && files.length ? commitMessage(o.task, files) : undefined }
}

/**
 * Gegenprobe Welle 91: Pfade in Teile, die in eine Befehlszeile passen (Windows: 32.767 Zeichen). Löscht ein Befehl einen Ordner
 * mit Tausenden Dateien, ließ sich git sonst gar nicht starten - und nichts davon kam zurück.
 */
export function inTeilen(pfade: string[], max = 20_000): string[][] {
  const teile: string[][] = [[]]
  let n = 0
  for (const p of pfade) {
    if (n + p.length + 16 > max && teile[teile.length - 1]!.length) { teile.push([]); n = 0 }
    teile[teile.length - 1]!.push(p)
    n += p.length + 16
  }
  return teile
}

/** Aktueller Inhalt weicht vom Stand beim Laufende ab (= danach geaendert)? Markiert die Eintraege mit conflict. */
export async function markConflicts(info: GitRunInfo): Promise<GitFileChange[]> {
  if (!info.after || !info.files.length) return info.files.map((f) => ({ ...f, conflict: false }))
  const paths = info.files.map((f) => f.path)
  const afterHash = new Map<string, string>()
  for (const teil of inTeilen(paths)) {
    const tree = await lauf(info)(['ls-tree', '-z', info.after, '--', ...teil.map(literal)])
    for (const line of tree.stdout.split('\0').filter(Boolean)) {
      const tab = line.indexOf('\t')
      const meta = line.slice(0, tab).split(' ')
      if (meta[1] === 'blob') afterHash.set(line.slice(tab + 1), meta[2])
    }
  }
  const present = paths.filter((p) => {
    try {
      return statSync(join(info.root, p)).isFile()
    } catch {
      return false
    }
  })
  const nowHash = new Map<string, string>()
  for (const teil of present.length ? inTeilen(present) : []) {
    const h = await lauf(info)(['hash-object', '--', ...teil])
    const hashes = h.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    if (h.code === 0 && hashes.length === teil.length) teil.forEach((p, i) => nowHash.set(p, hashes[i]))
  }
  return info.files.map((f) => {
    const now = nowHash.get(f.path)
    const exists = present.includes(f.path)
    const was = afterHash.get(f.path)
    // nach dem Lauf fehlte sie, jetzt ist sie da -> jemand hat sie angelegt; fehlt sie jetzt, zerstoert Zuruecksetzen nichts
    const conflict = was === undefined ? exists : exists && (now === undefined || now !== was)
    return { ...f, conflict }
  })
}

/** Liegt der (existierende) Ordner der Datei auch nach Aufloesen von Links in der Repo-Wurzel? */
function realInside(root: string, abs: string): boolean {
  try {
    const rel = relative(realpathSync(root), realpathSync(dirname(abs)))
    return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
  } catch {
    return false
  }
}

/** Uebersetzt typische git-Fehler in verstaendliches Deutsch. */
export function gitErrorText(stderr: string): string {
  const s = stderr.trim()
  if (/tell me who you are|empty ident|user\.email/i.test(s)) {
    return 'git kennt deinen Namen/deine E-Mail noch nicht. Einmalig im Terminal: git config --global user.name "DEIN-GITHUB-NAME" und git config --global user.email "DEIN-GITHUB-NAME@users.noreply.github.com". Beides steht in jedem Commit und ist für alle zu sehen, sobald der Code es ist – darum der GitHub-Name und die noreply-Adresse statt deines echten Namens und deiner Mail (die Adresse zeigt GitHub unter Settings → Emails; ohne GitHub genügt ein Spitzname).'
  }
  if (/nothing to commit|no changes added|nichts zu committen/i.test(s)) return 'Nichts zu committen: Die Dateien entsprechen schon dem letzten Commit.'
  if (/index\.lock/i.test(s)) return 'git ist gerade beschäftigt (index.lock). Bitte kurz warten und erneut versuchen.'
  if (/hook/i.test(s)) return `Ein git-Hook hat den Commit abgelehnt: ${s.slice(0, 400)}`
  return s.slice(0, 600) || 'git-Fehler ohne Meldung.'
}

/** Ueber git auf den Stand vor dem Lauf zuruecksetzen (nur Arbeitsbaum, Index bleibt). Konflikte bleiben unangetastet. Wirft deutsch. */
export async function undoCheckpoint(info: GitRunInfo): Promise<GitRunInfo> {
  if (info.undone) return info
  if (info.committed) throw new Error('Die Änderungen sind schon committet. Zurücknehmen dann mit git revert (Forge pusht nie).')
  if (!info.after) throw new Error('Zu diesem Auftrag fehlt der Stand danach. Über git lässt sich deshalb nichts zurücksetzen.')
  if (info.ablage && !existsSync(join(info.ablage, 'HEAD'))) throw new Error('Der gemerkte Stand ist nicht mehr da. Forge räumt Stände auf, die lange nicht gebraucht wurden.')
  const files = await markConflicts(info)
  const todo = files.filter((f) => !f.conflict)
  if (!todo.length) throw new Error('Nichts zurückgesetzt: Alle Dateien wurden seit dem Lauf noch einmal geändert (Konflikt).')
  const restore = todo.filter((f) => f.kind !== 'created').map((f) => f.path)
  for (const teil of restore.length ? inTeilen(restore) : []) {
    const r = await lauf(info)(['restore', `--source=${info.before}`, '--worktree', '--', ...teil.map(literal)])
    if (r.code !== 0) throw new Error(`git restore fehlgeschlagen: ${gitErrorText(r.stderr)}`)
  }
  const failed: string[] = []
  for (const f of todo.filter((x) => x.kind === 'created')) {
    const abs = resolve(info.root, f.path)
    const rel = relative(info.root, abs)
    if (!rel || isAbsolute(rel) || rel.startsWith('..')) continue
    try {
      if (!existsSync(abs)) continue
      if (!realInside(info.root, abs)) throw new Error('Pfad zeigt (über einen Link) aus dem Projekt heraus')
      rmSync(abs, { force: true })
    } catch (e) {
      failed.push(`${f.path} (${(e as Error).message})`)
    }
  }
  if (failed.length) throw new Error(`Zurücksetzen nur teilweise möglich. Nicht gelöscht: ${failed.join(', ')}`)
  return { ...info, files, undone: true }
}

/** Commit-Vorschlag annehmen: NUR die Dateien des Laufs stagen und committen (andere gestagte Dateien bleiben, wie sie sind). Nie push. */
export async function commitCheckpoint(info: GitRunInfo, message: string): Promise<GitRunInfo> {
  if (info.committed) return info
  if (info.ablage) throw new Error('Dieser Ordner hat kein eigenes git-Repository – hier gibt es nichts zu committen.')
  if (info.undone) throw new Error('Dieser Lauf wurde schon zurückgesetzt – nichts zu committen.')
  const msg = message.trim()
  if (!msg) throw new Error('Die Commit-Nachricht ist leer.')
  // Pruefung Welle 12: nie auf einen fremden Branch committen - wurde seit dem Lauf der Branch gewechselt (oder HEAD losgeloest),
  // landete der Commit sonst dort statt auf dem Branch, auf dem Forge gearbeitet hat
  const br = await git(info.root, ['symbolic-ref', '-q', '--short', 'HEAD'])
  const now = br.code === 0 && br.stdout.trim() ? br.stdout.trim() : null
  if (now !== info.branch) {
    throw new Error(`Nicht committet: Der Lauf hat auf ${info.branch ? `Branch „${info.branch}“` : 'einem losgelösten HEAD'} gearbeitet, jetzt ist ${now ? `„${now}“` : 'ein losgelöster HEAD'} ausgecheckt. Wechsle zurück oder committe von Hand.`)
  }
  // Geloeschte Dateien, die git nie kannte (vorher unversioniert), lassen sich nicht committen -> weglassen.
  const tracked = new Set(
    (await git(info.root, ['ls-files', '-z', '--', ...info.files.map((f) => literal(f.path))])).stdout.split('\0').filter(Boolean)
  )
  const paths = info.files.map((f) => f.path).filter((p) => tracked.has(p) || existsSync(join(info.root, p)))
  if (!paths.length) throw new Error('Nichts zu committen: Keine Datei dieses Laufs ist (noch) vorhanden.')
  const add = await git(info.root, ['add', '-A', '--', ...paths.map(literal)])
  if (add.code !== 0) throw new Error(`git add fehlgeschlagen: ${gitErrorText(add.stderr)}`)
  const c = await git(info.root, ['commit', '-q', '-m', msg, '--only', '--', ...paths.map(literal)])
  if (c.code !== 0) throw new Error(gitErrorText(c.stderr || c.stdout))
  const head = await git(info.root, ['rev-parse', 'HEAD'])
  return { ...info, committed: head.stdout.trim(), suggestion: msg }
}
