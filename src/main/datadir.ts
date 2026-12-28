// Gemeinsamer Datenordner fuer Windows und Linux (Dual-Boot): Zeiger, Sperrdatei, Daten kopieren, Datenordner je System
// und die Pfad-Zuordnung zur Laufzeit. Bewusst OHNE Electron (mit Temp-Ordnern testbar); der Electron-Teil
// (app.getPath, Dialog, IPC, Neustart) steckt in settings.ts und datadir-ipc.ts.
//
// Aufbau:
//   <Standardordner>/datadir.json   Zeiger { dir } - liegt NICHT im gemeinsamen Ordner, jedes System hat seinen eigenen
//   <Datenordner>/forge.lock        wer benutzt den Ordner gerade (Rechner, System, PID, Startzeit)
//   <Datenordner>/datadir-roots.json  Pfad des Datenordners je System { win32: 'D:\ForgeDaten', linux: '/mnt/daten/ForgeDaten' }
// Ohne Zeiger gilt exakt das alte Verhalten (Windows %APPDATA%\Forge, Linux ~/.config/Forge).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, lstatSync } from 'node:fs'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { hostname, uptime } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { DataDirCheck, DataLockInfo, DataLockState, PathMapRule } from '../core/types'
import { mapPath, mapPathList, samePathMapped, validRules } from '../core/paths/map'

export const POINTER_FILE = 'datadir.json'
export const LOCK_FILE = 'forge.lock'
export const ROOTS_FILE = 'datadir-roots.json'
/** Forge-Daten, die gemeinsam genutzt bzw. kopiert werden. Bewusst KEINE Chromium-Ordner (Cache, GPUCache, Local Storage ...),
 *  die unter Windows im selben Ordner liegen koennen, und keine systemeigenen Dateien (Zeiger, Sperre, logs, window.json). */
// Welle 14 Teil 2: FORGE.md = globale Regeln (gelten in jedem Projekt)
export const SHARED_ENTRIES = ['settings.json', 'projects.json', 'projekt-ordner.json', 'usage.json', 'usage-neu.jsonl', 'learned-files.json', 'pruefbefehle.json', 'entwuerfe.json', 'sessions', 'memory', 'knowledge', 'skills', 'workspace', 'backups', 'attachments', 'vorschau', 'FORGE.md'] as const

const OS_LABEL: Record<string, string> = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }
export const osLabel = (os: string): string => OS_LABEL[os] ?? os

/** JSON atomar schreiben (tmp + rename), Zeilenenden LF, UTF-8. */
export function writeJson(path: string, data: unknown): void {
  writeFileAtomicSync(path, JSON.stringify(data, null, 2) + '\n')
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
const key = (p: string): string => {
  const r = resolve(p).replace(/[\\/]+$/, '')
  return caseInsensitive ? r.toLowerCase() : r
}
/** Gleicher Ordner (nach resolve; Windows/macOS ohne Gross/Klein)? */
export const sameDir = (a: string, b: string): boolean => key(a) === key(b)
/** Liegt child in parent (oder ist es parent)? */
export function isInside(child: string, parent: string): boolean {
  const rel = relative(key(parent), key(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

// ---------------------------------------------------------------------------
// Zeiger
// ---------------------------------------------------------------------------

/** Eingestellter Datenordner oder null (kein Zeiger, leer, kaputt oder relativ). */
export function readPointer(baseDir: string): string | null {
  return readPointerInfo(baseDir)?.dir ?? null
}

/**
 * Anker eines Datenordners auf einer Windows-Partition (nur Linux): Partition (UUID) + Pfad darin. Damit findet Forge den
 * Ordner wieder, wenn die Partition spaeter an anderer Stelle eingebunden ist (z. B. erst /media/<du>/Windows, nach
 * „Windows-Laufwerk immer einbinden“ /mnt/windows) oder noch gar nicht eingebunden ist.
 */
export interface PointerAnchor {
  /** UUID der Partition (aus lsblk), leer = unbekannt */
  uuid: string
  /** Einhaengepunkt beim Einrichten, z. B. /media/anna/Windows */
  mount: string
  /** Pfad des Datenordners innerhalb der Partition mit "/", z. B. Users/anna/AppData/Roaming/Forge */
  rel: string
  /** Windows-Laufwerk der Partition, z. B. "C:" */
  letter?: string
  label?: string
}

export interface PointerInfo {
  dir: string
  anchor?: PointerAnchor
}

/** Zeiger samt Anker lesen (null = kein gueltiger Zeiger). */
export function readPointerInfo(baseDir: string): PointerInfo | null {
  const j = readJson(join(baseDir, POINTER_FILE)) as { dir?: unknown; anchor?: unknown } | null
  const dir = j && typeof j.dir === 'string' ? j.dir.trim() : ''
  if (!dir || !isAbsolute(dir)) return null
  const a = j?.anchor as Partial<PointerAnchor> | undefined
  const anchor = a && typeof a.mount === 'string' && typeof a.rel === 'string'
    ? { uuid: typeof a.uuid === 'string' ? a.uuid : '', mount: a.mount, rel: a.rel, ...(typeof a.letter === 'string' ? { letter: a.letter } : {}), ...(typeof a.label === 'string' ? { label: a.label } : {}) }
    : undefined
  return anchor ? { dir, anchor } : { dir }
}

/** Zeiger setzen (dir) oder auf Standard zuruecksetzen (null). Die Datei wird nie geloescht, nur ueberschrieben. */
export function writePointer(baseDir: string, dir: string | null, anchor?: PointerAnchor): void {
  mkdirSync(baseDir, { recursive: true })
  const d = dir && !sameDir(dir, baseDir) ? resolve(dir) : null
  writeJson(join(baseDir, POINTER_FILE), { dir: d, setAt: Date.now(), ...(d && anchor ? { anchor } : {}) })
}

export interface ResolvedDataDir {
  dir: string
  pointer: string | null
  /** false = Zeiger gesetzt, Ordner aber nicht da (Partition nicht eingebunden?) -> Standardordner */
  pointerOk: boolean
  /** Gemeinsamer Ordner ist da, aber nur lesbar (NTFS durch Windows-Schnellstart/Ruhezustand gesperrt): Forge liest ihn
   *  (Wissenspunkte, Einstellungen), schreibt aber in den Standardordner und traegt spaeter nach. */
  readOnlyDir?: string
  /** Ordner wurde ueber den Anker an neuer Stelle gefunden (Partition anders eingebunden). */
  relocated?: { from: string; to: string }
  error?: string
}

export interface ResolveOptions {
  /** Schreibbarkeit pruefen (Linux); nicht schreibbar -> Nur-Lesen-Betrieb statt Fehlern beim Speichern. */
  checkWritable?: (dir: string) => boolean
  /** Fehlt der Ordner: an anderer Stelle suchen (Anker: Partition per UUID finden/einbinden). Neuer Pfad oder null. */
  relocate?: (info: PointerInfo) => string | null
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export const readOnlyMessage = (dir: string, baseDir: string): string =>
  `Der gemeinsame Datenordner „${dir}“ ist nur lesbar – die Windows-Partition ist gesperrt (Windows-Schnellstart oder Ruhezustand). ` +
  `Forge zeigt und benutzt deine Wissenspunkte trotzdem; neue Änderungen speichert es vorerst in „${baseDir}“ und trägt sie automatisch nach, ` +
  'sobald die Partition wieder schreibbar ist. Abhilfe: Windows starten, PowerShell als Administrator öffnen, „powercfg /h off“ eingeben, ' +
  'Windows über Start → Herunterfahren ganz beenden und dann Linux starten.'

/** Welcher Datenordner gilt? Zeiger, wenn der Ordner existiert; sonst Standardordner (mit Fehlertext). */
export function resolveDataDir(baseDir: string, opts: ResolveOptions = {}): ResolvedDataDir {
  const info = readPointerInfo(baseDir)
  const pointer = info?.dir ?? null
  if (!info || !pointer || sameDir(pointer, baseDir)) return { dir: baseDir, pointer: null, pointerOk: true }
  let dir: string | null = isDir(pointer) ? pointer : null
  let relocated: ResolvedDataDir['relocated']
  if (!dir && opts.relocate) {
    try {
      const moved = opts.relocate(info)
      if (moved && !sameDir(moved, pointer) && isDir(moved)) {
        dir = moved
        relocated = { from: pointer, to: moved }
      }
    } catch {
      /* nicht gefunden */
    }
  }
  if (dir) {
    if (opts.checkWritable && !opts.checkWritable(dir)) {
      return { dir: baseDir, pointer, pointerOk: true, readOnlyDir: dir, ...(relocated ? { relocated } : {}), error: readOnlyMessage(dir, baseDir) }
    }
    return { dir, pointer, pointerOk: true, ...(relocated ? { relocated } : {}) }
  }
  return {
    dir: baseDir,
    pointer,
    pointerOk: false,
    error: `Der eingestellte Datenordner „${pointer}“ ist nicht erreichbar (Partition nicht eingebunden?). Forge benutzt vorübergehend den Standardordner „${baseDir}“ – dort gemachte Änderungen landen NICHT im gemeinsamen Ordner.`
  }
}

// ---------------------------------------------------------------------------
// Ordner pruefen
// ---------------------------------------------------------------------------

/** Vorhandene Forge-Daten in einem Ordner (Namen aus SHARED_ENTRIES). */
export function forgeEntries(dir: string): string[] {
  return SHARED_ENTRIES.filter((e) => existsSync(join(dir, e)))
}

/** Schreibtest mit eigener Probedatei (wird sofort wieder entfernt). */
export function isWritable(dir: string): boolean {
  const probe = join(dir, `.forge-schreibtest-${process.pid}-${Date.now()}`)
  try {
    writeFileSync(probe, 'ok', 'utf8')
    unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

/** Ordner als Datenordner pruefen: absolut, vorhanden, schreibbar, enthaelt schon Daten, Sperre. */
export function checkDir(input: string): DataDirCheck {
  const dir = input.trim()
  const base: DataDirCheck = { dir, ok: false, exists: false, writable: false, hasData: false, entries: [], lock: null, message: '' }
  if (!dir || !isAbsolute(dir)) return { ...base, message: 'Bitte einen absoluten Ordnerpfad angeben (z. B. D:\\ForgeDaten oder /mnt/daten/ForgeDaten).' }
  let isDir = false
  try {
    isDir = statSync(dir).isDirectory()
  } catch {
    /* fehlt */
  }
  if (!isDir) return { ...base, message: 'Ordner existiert nicht. Bitte anlegen oder mit „Ordner wählen …“ auswählen (dort kann man auch einen neuen Ordner anlegen).' }
  const writable = isWritable(dir)
  const entries = forgeEntries(dir)
  const lock = readLock(dir)
  const hasData = entries.length > 0
  let message: string
  if (!writable) message = 'Ordner ist schreibgeschützt. Unter Linux: NTFS-Partition mit Schreibrechten einbinden (uid/gid) und unter Windows den Schnellstart ausschalten – siehe START.txt.'
  else if (hasData) message = `Enthält schon Forge-Daten (${entries.join(', ')}). Ohne „Daten kopieren“ benutzt Forge genau diese Daten.`
  else message = 'Leerer Ordner – mit „Daten kopieren“ kommen deine bisherigen Daten hinein.'
  if (lock) message += ` Gesperrt von „${lock.host}“ (${osLabel(lock.os)}) seit ${new Date(lock.startedAt).toLocaleString('de-DE')}.`
  return { dir, ok: writable, exists: true, writable, hasData, entries, lock, message }
}

// ---------------------------------------------------------------------------
// Sperrdatei
// ---------------------------------------------------------------------------

/** Startzeit des laufenden Betriebssystems (ms) - erkennt eine alte Sperre nach Neustart trotz wiederverwendeter PID. */
export const bootTime = (): number => Date.now() - Math.round(uptime() * 1000)

export function makeLockInfo(version?: string): DataLockInfo & { bootAt: number } {
  return { host: hostname(), os: process.platform, pid: process.pid, startedAt: Date.now(), bootAt: bootTime(), ...(version ? { version } : {}) }
}

export function readLock(dir: string): (DataLockInfo & { bootAt?: number }) | null {
  const j = readJson(join(dir, LOCK_FILE)) as (DataLockInfo & { bootAt?: number }) | null
  if (!j || typeof j.host !== 'string' || typeof j.os !== 'string' || typeof j.pid !== 'number') return null
  return j
}

/** Laeuft der Prozess noch (nur auf demselben System sinnvoll)? */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export interface LockResult {
  state: DataLockState
  /** Bisheriger Inhaber (bei uebernommen/fremd/besetzt). */
  holder: DataLockInfo | null
  message: string
}

const when = (ts: number): string => new Date(ts).toLocaleString('de-DE')

/**
 * Sperre setzen. Nie blockierend: Forge arbeitet immer weiter, meldet aber, wenn etwas nicht stimmt.
 * besetzt (zweite Instanz auf diesem System) -> Sperre bleibt beim anderen, ausser force.
 */
export function acquireLock(
  dir: string,
  me: DataLockInfo & { bootAt?: number },
  opts: { force?: boolean; isAlive?: (pid: number) => boolean } = {}
): LockResult {
  const prev = readLock(dir)
  const write = (state: DataLockState, message: string): LockResult => {
    try {
      writeJson(join(dir, LOCK_FILE), me)
      return { state, holder: prev, message }
    } catch (e) {
      return { state: 'fehler', holder: prev, message: `Datenordner nicht beschreibbar (${(e as Error).message}) – Änderungen können nicht gespeichert werden. Unter Linux wird eine NTFS-Partition nur lesbar eingebunden, solange Windows im Ruhezustand ist oder der Schnellstart an ist: Windows ganz herunterfahren, Schnellstart ausschalten (siehe START.txt).` }
    }
  }
  if (!prev) return write('frei', 'Datenordner gehört dieser Forge-Instanz.')
  const sameSystem = prev.host === me.host && prev.os === me.os
  if (sameSystem && prev.pid === me.pid && (prev.bootAt === undefined || me.bootAt === undefined || Math.abs(prev.bootAt - me.bootAt) < 120_000)) {
    return { state: 'eigen', holder: null, message: 'Datenordner gehört dieser Forge-Instanz.' }
  }
  if (sameSystem) {
    const rebooted = prev.bootAt !== undefined && me.bootAt !== undefined && Math.abs(prev.bootAt - me.bootAt) > 120_000
    const alive = !rebooted && (opts.isAlive ?? pidAlive)(prev.pid)
    if (alive && !opts.force) {
      return {
        state: 'besetzt',
        holder: prev,
        message: `Auf diesem Rechner benutzt offenbar schon eine andere Forge-Instanz (PID ${prev.pid}, seit ${when(prev.startedAt)}) denselben Datenordner. Bitte nur ein Forge-Fenster benutzen – gleichzeitiges Schreiben kann Chats überschreiben.`
      }
    }
    return write('uebernommen', alive ? 'Sperre bewusst übernommen.' : `Forge wurde zuletzt nicht sauber beendet (seit ${when(prev.startedAt)}) – Sperre übernommen, Daten sind unverändert.`)
  }
  return write(
    'fremd',
    `Der Datenordner war noch von „${prev.host}“ (${osLabel(prev.os)}, seit ${when(prev.startedAt)}) gesperrt. Wurde Forge dort nicht beendet, ist es abgestürzt oder ruht Windows (Ruhezustand/Schnellstart)? Forge hat die Sperre übernommen. Benutze denselben Datenordner nie auf zwei Systemen gleichzeitig.`
  )
}

/** Eigene Sperre entfernen (nur wenn sie wirklich uns gehoert). */
export function releaseLock(dir: string, me: DataLockInfo): boolean {
  const prev = readLock(dir)
  if (!prev || prev.pid !== me.pid || prev.host !== me.host || prev.os !== me.os) return false
  try {
    unlinkSync(join(dir, LOCK_FILE))
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Datenordner je System (automatische Pfad-Zuordnung)
// ---------------------------------------------------------------------------

export function readRoots(dir: string): Record<string, string> {
  const j = readJson(join(dir, ROOTS_FILE))
  const out: Record<string, string> = {}
  if (j && typeof j === 'object') for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === 'string' && v) out[k] = v
  return out
}

/** Pfad dieses Systems zum Datenordner merken (nur schreiben, wenn er sich geaendert hat). */
export function rememberRoot(dir: string, platform: string = process.platform): Record<string, string> {
  const roots = readRoots(dir)
  const abs = resolve(dir)
  if (roots[platform] !== abs) {
    roots[platform] = abs
    writeJson(join(dir, ROOTS_FILE), roots)
  }
  return roots
}

/** Automatische Regel "Datenordner unter Windows <-> Datenordner unter Linux", wenn beide Systeme ihn schon benutzt haben. */
export function rootsRule(roots: Record<string, string>): PathMapRule | null {
  const w = roots['win32']
  const l = roots['linux'] ?? Object.entries(roots).find(([k]) => k !== 'win32')?.[1]
  return w && l ? { windows: w, linux: l } : null
}

// ---------------------------------------------------------------------------
// Daten kopieren (nie loeschen, Sicherung zuerst)
// ---------------------------------------------------------------------------

export interface CopyResult {
  copied: number
  skipped: number
  backedUp: number
  backupDir: string | null
}

const stamp = (d: Date): string => {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function sameContent(a: string, b: string): boolean {
  try {
    const sa = statSync(a)
    const sb = statSync(b)
    return sa.size === sb.size && readFileSync(a).equals(readFileSync(b))
  } catch {
    return false
  }
}

/**
 * Forge-Daten (SHARED_ENTRIES) von `from` nach `to` kopieren. Die Quelle bleibt unveraendert, im Ziel wird nichts geloescht.
 * Ohne overwrite: vorhandene Zieldateien bleiben, wie sie sind (zaehlen als uebersprungen).
 * Mit overwrite: abweichende Zieldateien werden ZUERST nach <to>/sicherung-<Zeit>/... gesichert, dann ersetzt.
 */
export function copyData(
  from: string,
  to: string,
  opts: { overwrite?: boolean; now?: Date; entries?: readonly string[]; since?: number } = {}
): CopyResult {
  if (sameDir(from, to)) throw new Error('Quelle und Ziel sind derselbe Ordner.')
  if (isInside(to, from) || isInside(from, to)) throw new Error('Der neue Datenordner darf nicht im alten liegen (und umgekehrt).')
  mkdirSync(to, { recursive: true })
  const res: CopyResult = { copied: 0, skipped: 0, backedUp: 0, backupDir: null }
  const backupRoot = join(to, `sicherung-${stamp(opts.now ?? new Date())}`)
  const copyFile = (src: string, rel: string): void => {
    const dst = join(to, rel)
    if (existsSync(dst)) {
      if (!opts.overwrite || sameContent(src, dst)) {
        res.skipped++
        return
      }
      const bak = join(backupRoot, rel)
      mkdirSync(dirname(bak), { recursive: true })
      copyFileSync(dst, bak)
      res.backedUp++
      res.backupDir = backupRoot
    } else {
      mkdirSync(dirname(dst), { recursive: true })
    }
    copyFileSync(src, dst)
    res.copied++
  }
  const walk = (abs: string, rel: string): void => {
    let st
    try {
      st = lstatSync(abs)
    } catch {
      return
    }
    if (st.isSymbolicLink()) return
    if (st.isDirectory()) {
      for (const name of readdirSync(abs)) walk(join(abs, name), join(rel, name))
    } else if (st.isFile() && !/\.tmp$/i.test(rel) && (opts.since === undefined || st.mtimeMs >= opts.since)) {
      copyFile(abs, rel)
    }
  }
  // entries: nur diese Eintraege (z. B. ohne memory beim Zusammenfuehren); since: nur seitdem geaenderte Dateien (Nachtragen)
  for (const e of opts.entries ?? SHARED_ENTRIES) walk(join(from, e), e)
  return res
}

// ---------------------------------------------------------------------------
// Nachtragen (Nur-Lesen-Betrieb): Aenderungen lagen im Standardordner, weil der gemeinsame Ordner gesperrt war
// ---------------------------------------------------------------------------

export const PENDING_FILE = 'nachtragen.json'

export interface PendingInfo {
  /** Gemeinsamer Ordner, in den nachgetragen wird */
  target: string
  /** Beginn des Nur-Lesen-Betriebs (ms): nur seitdem geaenderte Daten werden nachgetragen; 0 = alles (Erst-Einrichtung) */
  since: number
  /** Laufwerks-Zuordnung, die beim Nachtragen in settings.json eingetragen wird */
  rules?: PathMapRule[]
}

export function readPending(baseDir: string): PendingInfo | null {
  const j = readJson(join(baseDir, PENDING_FILE)) as Partial<PendingInfo> | null
  if (!j || typeof j.target !== 'string' || typeof j.since !== 'number') return null
  const rules = Array.isArray(j.rules) ? j.rules.filter((r): r is PathMapRule => !!r && typeof r.windows === 'string' && typeof r.linux === 'string') : []
  return { target: j.target, since: j.since, ...(rules.length ? { rules } : {}) }
}

/** Nur-Lesen-Betrieb vermerken (der frueheste Beginn bleibt, Regeln werden ergaenzt). */
export function markPending(baseDir: string, target: string, now = Date.now(), rules: PathMapRule[] = []): PendingInfo {
  const prev = readPending(baseDir)
  const same = !!prev && sameDir(prev.target, target)
  const allRules = [...rules, ...((same && prev!.rules) || []).filter((r) => !rules.some((x) => x.windows === r.windows && x.linux === r.linux))]
  const info: PendingInfo = { target, since: same ? Math.min(prev!.since, now) : now, ...(allRules.length ? { rules: allRules } : {}) }
  if (!same || prev!.since !== info.since || (prev!.rules?.length ?? 0) !== allRules.length) writeJson(join(baseDir, PENDING_FILE), info)
  return info
}

export function clearPending(baseDir: string): void {
  try {
    unlinkSync(join(baseDir, PENDING_FILE))
  } catch {
    /* schon weg */
  }
}

// ---------------------------------------------------------------------------
// Pfad-Zuordnung zur Laufzeit (von settings.ts versorgt; ohne Versorgung = keine Abbildung, z. B. in Tests)
// ---------------------------------------------------------------------------

let rulesProvider: (() => readonly PathMapRule[]) | null = null

/** settings.ts meldet hier, woher die aktuellen Regeln kommen (Einstellungen + automatische Datenordner-Regel). */
export function setPathRulesProvider(fn: (() => readonly PathMapRule[]) | null): void {
  rulesProvider = fn
}

export function currentPathRules(): readonly PathMapRule[] {
  try {
    return rulesProvider?.() ?? []
  } catch {
    return []
  }
}

/** Gespeicherten Pfad auf dieses System abbilden (ohne Regeln: unveraendert). */
export function localPath(p: string): string {
  return mapPath(p, currentPathRules(), process.platform)
}

/** Liste abbilden, Doppelte (gleicher Ort) entfernen. */
export function localPaths(list: readonly string[]): string[] {
  const rules = currentPathRules()
  if (!validRules(rules).length) return [...list] // ohne Regel exakt wie bisher
  return mapPathList(list, rules, process.platform)
}

/** Gleicher Ort auf diesem System (nach Abbildung; Windows ohne Gross/Klein)? */
export function sameLocalPath(a: string, b: string): boolean {
  return samePathMapped(a, b, currentPathRules(), process.platform)
}
