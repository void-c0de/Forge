// Welle 74: Projekte mit mehreren Ordnern - EINE Stelle, die entscheidet, ob ein Pfad erlaubt ist (rein, ohne Dateizugriff: der
// Aufrufer gibt realpath/exists mit; so laufen dieselben Tests fuer Windows- und Linux-Pfade auf jedem System).
//
// Regeln: Der erste Ordner ist der Hauptordner (dort baut Forge, dort laufen Befehle), er darf immer geaendert werden. Jeder weitere hat
// ein Recht: 'lesen' oder 'aendern'. Ein Pfad gehoert zu dem Ordner, in dem er NACH dem Aufloesen von Verknuepfungen liegt; liegen Ordner
// ineinander, gilt der innerste. Neue Dateien: der naechste vorhandene Ordner darueber wird aufgeloest. Windows: Gross/Klein egal,
// 8.3-Kurznamen loest realpath auf, "\\?\"-Schreibweise wird vereinheitlicht, Geraete-Pfade und Datenstroeme ("datei:x") sind gesperrt.
import { posix, win32 } from 'node:path'
import type { FolderAccess, FolderInfo } from './types'
import { ordnerName, recht, zeilen } from './ordner-namen'

export { mitNamen, ordnerName, ordnerNeuigkeiten, ordnerStand } from './ordner-namen'

export interface OrdnerFs {
  /** Echter Pfad (Verknuepfungen, Kurznamen, Schreibweise aufgeloest); null = gibt es nicht bzw. nicht lesbar. */
  realpath(p: string): string | null
  /** Gibt es den Eintrag selbst (lstat - auch eine Verknuepfung ins Leere)? */
  exists(p: string): boolean
}

/** Ordner eines Laufs. list() wird bei jeder Pruefung neu gefragt: ein Ordner, der im laufenden Chat dazukommt, gilt sofort. */
export interface OrdnerSatz {
  cwd: string
  /** Alle Ordner, der erste ist der Hauptordner. */
  list(): readonly FolderInfo[]
  /** Forges eigener Datenordner: darin ist nichts erlaubt, auch nicht, wenn das Projekt weiter oben liegt oder er selbst der Arbeitsordner waere. */
  blocked?: readonly string[]
  /** Ausnahmen darin: nur wenn der erlaubende Ordner hier liegt (Arbeitsordner loser Chats: <Daten>/workspace). */
  offen?: readonly string[]
  /** Ordner, der sich gerade nicht meldet (Netzlaufwerk weg): wird nicht angefasst, damit das Fenster nicht stehen bleibt. */
  weg?(path: string): boolean
  /** Vor einer Pruefung, die warten darf: nachsehen, welche Ordner erreichbar sind (hoechstens 600 ms). */
  bereit?(): Promise<void>
  platform?: NodeJS.Platform
  fs?: OrdnerFs
  /** Welle 88: Temp-Ordner, in denen Befehle frei loeschen und schreiben duerfen (fehlt = die des Systems), und der Heimordner (fehlt = der echte). */
  temp?: readonly string[]
  home?: string
}

/** Hauptordner allein (wie frueher) oder der ganze Satz. */
export type Wurzel = string | OrdnerSatz

export type OrdnerPruefung =
  | { ok: true; abs: string; folder: FolderInfo; rel: string }
  | { ok: false; why: 'outside' | 'readonly' | 'blocked' | 'invalid'; abs: string | null; folder?: FolderInfo; message: string }

const lib = (platform?: NodeJS.Platform): typeof posix => ((platform ?? process.platform) === 'win32' ? win32 : posix)
const isWin = (platform?: NodeJS.Platform): boolean => (platform ?? process.platform) === 'win32'
const key = (p: string, platform?: NodeJS.Platform): string => (isWin(platform) ? p.toLowerCase() : p)

/** Relativer Pfad von root zu target ('' = root selbst) oder null, wenn target ausserhalb liegt. Windows: Gross/Klein egal. */
export function relIn(root: string, target: string, platform?: NodeJS.Platform): string | null {
  const P = lib(platform)
  const rel = P.relative(P.resolve(root), P.resolve(target))
  if (rel === '') return ''
  if (P.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + P.sep) || rel.startsWith('../')) return null
  return rel
}

/** Gleicher Ort (Schreibweise egal: Trenner, Schluss-Trenner, unter Windows Gross/Klein)? */
export function gleicherOrt(a: string, b: string, platform?: NodeJS.Platform): boolean {
  return relIn(a, b, platform) === ''
}

/** "\\?\C:\x" -> "C:\x", "\\?\UNC\server\x" -> "\\server\x"; null = kein gueltiger Pfad (Geraet, Nullzeichen, Datenstrom, zu lang). */
export function saubererPfad(raw: string, platform?: NodeJS.Platform): string | null {
  let p = raw.trim()
  if (!p || p.includes('\0') || p.length > 4096) return null
  if (!isWin(platform)) return p
  const long = /^[\\/]{2}\?[\\/](unc[\\/])?/i.exec(p)
  if (long) p = (long[1] ? '\\\\' : '') + p.slice(long[0].length)
  if (/^[\\/]{2}\.[\\/]/.test(p) || /^[\\/]{2}\?/.test(p)) return null // Geraete-Namensraum
  if (p.slice(/^[A-Za-z]:/.test(p) ? 2 : 0).includes(':')) return null // Datenstrom "datei.txt:geheim"
  return p
}

/**
 * Echter Pfad eines Ziels, das es noch nicht geben muss: der naechste vorhandene Ordner darueber wird aufgeloest, der Rest angehaengt.
 * null = nicht pruefbar (Verknuepfung ins Leere - Schreiben wuerde dem Ziel folgen).
 */
export function echterPfad(abs: string, fs: OrdnerFs, platform?: NodeJS.Platform): string | null {
  const P = lib(platform)
  let dir = abs
  const rest: string[] = []
  for (;;) {
    const real = fs.realpath(dir)
    if (real !== null) return rest.length ? P.join(real, ...rest) : real
    if (fs.exists(dir)) return null
    const up = P.dirname(dir)
    if (up === dir) return abs // nicht einmal das Laufwerk gibt es - lexikalisch weiter
    rest.unshift(P.basename(dir))
    dir = up
  }
}

/**
 * Netzwerk-Freigabe ("\\\\server\\freigabe\\…"), auf der kein Ordner des Projekts liegt? Solche Pfade fasst Forge nicht an, bevor der Benutzer
 * Ja gesagt hat: Schon das Nachsehen meldet Windows beim fremden Rechner an, und ein toter Rechner haelt das Fenster auf.
 */
export function fremdeFreigabe(w: Wurzel, abs: string): boolean {
  const { folders, s } = satz(w)
  if (!isWin(s.platform)) return false
  const freigabe = (p: string): string => win32.parse(win32.resolve(p)).root.toLowerCase()
  const share = freigabe(abs)
  return share.startsWith('\\\\') && !folders.some((f) => freigabe(f.path) === share)
}

/** Gesperrte Ordner unterhalb von root (so geschrieben, wie man sie beim Durchlaufen von root antrifft): Suche und Listen lassen sie aus. */
export function gesperrtUnter(w: Wurzel, root: string, fs?: OrdnerFs): string[] {
  const { s } = satz(w)
  const P = lib(s.platform)
  const files = fs ?? s.fs
  const real = files?.realpath(root) ?? P.resolve(root)
  const out: string[] = []
  for (const b of s.blocked ?? []) {
    for (const [r, x] of [[real, files?.realpath(b) ?? P.resolve(b)], [P.resolve(root), P.resolve(b)]] as const) {
      const rel = relIn(r, x, s.platform)
      const abs = rel ? P.join(root, rel) : null
      if (abs && !out.includes(abs)) out.push(abs)
    }
  }
  return out
}

function satz(w: Wurzel): { cwd: string; folders: readonly FolderInfo[]; s: Partial<OrdnerSatz> } {
  if (typeof w === 'string') return { cwd: w, folders: [{ name: ordnerName(w), path: w, access: 'aendern', main: true }], s: {} }
  const l = w.list()
  return { cwd: w.cwd, folders: l.length ? l : [{ name: ordnerName(w.cwd), path: w.cwd, access: 'aendern', main: true }], s: w }
}

/** Pfad, wie ihn Modell oder Oberflaeche schreiben, zu einem absoluten Pfad: absolut, "name/…" eines weiteren Ordners oder relativ zum Hauptordner. */
export function aufloesen(w: Wurzel, raw: string | undefined): string | null {
  const { cwd, folders, s } = satz(w)
  const P = lib(s.platform)
  const text = raw?.trim() ? raw.trim() : '.'
  const p = saubererPfad(text, s.platform)
  if (p === null) return null
  if (P.isAbsolute(p)) return P.resolve(p)
  const m = /^(?:\.[\\/])?([^\\/]+)(?:[\\/]+(.*))?$/s.exec(p)
  const named = m && folders.slice(1).find((f) => key(f.name, s.platform) === key(m[1]!, s.platform))
  return named ? P.resolve(named.path, m![2] ? './' + m![2] : '.') : P.resolve(cwd, p)
}

/** Darf Forge hier lesen bzw. aendern? Die einzige Pruefung fuer Werkzeuge, Vorschau, Menues, Sicherungen und Zurueckspulen. */
export function pruefePfad(w: Wurzel, raw: string | undefined, access: FolderAccess, fs?: OrdnerFs): OrdnerPruefung {
  const { folders, s } = satz(w)
  const P = lib(s.platform)
  const files = fs ?? s.fs
  const abs = aufloesen(w, raw)
  if (abs === null) return { ok: false, why: 'invalid', abs: null, message: `Kein gültiger Pfad: ${String(raw ?? '').slice(0, 200)}` }
  for (const f of folders) {
    if (s.weg?.(f.path) && relIn(f.path, abs, s.platform) !== null) return { ok: false, why: 'invalid', abs, folder: f, message: `Der Ordner „${f.name}“ (${f.path}) ist gerade nicht erreichbar. Arbeite ohne ihn weiter oder sag dem Benutzer Bescheid.` }
  }
  if (fremdeFreigabe(w, abs)) return { ok: false, why: 'outside', abs, message: `Pfad außerhalb des Projekts: ${raw}` }
  const real = files ? echterPfad(abs, files, s.platform) : abs
  if (real === null) return { ok: false, why: 'invalid', abs, message: `Die Verknüpfung ${raw} zeigt ins Leere – dort liest und schreibt Forge nichts.` }
  let best: { f: FolderInfo; root: string; rel: string } | null = null
  for (const f of folders) {
    if (s.weg?.(f.path)) continue
    const root = files?.realpath(f.path) ?? P.resolve(f.path)
    const rel = relIn(root, real, s.platform)
    if (rel !== null && (!best || root.length > best.root.length)) best = { f, root, rel }
  }
  if (!best) return { ok: false, why: 'outside', abs, message: `Pfad außerhalb des Projekts: ${raw}` }
  for (const b of s.blocked ?? []) {
    const rb = files?.realpath(b) ?? P.resolve(b)
    const ausnahme = (s.offen ?? []).some((o) => relIn(files?.realpath(o) ?? P.resolve(o), best!.root, s.platform) !== null)
    if (relIn(rb, real, s.platform) !== null && !ausnahme) {
      return { ok: false, why: 'blocked', abs, folder: best.f, message: 'Das ist Forges eigener Datenordner (Chats, Gedächtnis, Einstellungen) – dort schaut Forge nicht hinein.' }
    }
  }
  if (access === 'aendern' && best.f.access !== 'aendern') {
    return { ok: false, why: 'readonly', abs, folder: best.f, message: `Der Ordner „${best.f.name}“ ist nur zum Lesen da – dort ändert Forge nichts. Das Recht ändert nur der Benutzer (Rechtsklick auf den Ordner). Arbeite im Hauptordner weiter oder sag ihm, was dort zu ändern wäre.` }
  }
  // Der Weg war eine Verknuepfung von ausserhalb: mit dem echten Ort weiterarbeiten, sonst mit der gewohnten Schreibweise
  const inside = folders.some((f) => relIn(f.path, abs, s.platform) !== null)
  return { ok: true, abs: inside ? abs : P.resolve(best.f.path, best.rel), folder: best.f, rel: best.rel.split(P.sep).join('/') || '.' }
}

/** Anzeige eines Pfads: im Hauptordner relativ, in weiteren Ordnern "name/pfad" (so versteht ihn auch das Modell). '.' = Hauptordner. */
export function zeigePfad(w: Wurzel, abs: string): string {
  const { cwd, folders, s } = satz(w)
  const P = lib(s.platform)
  const slash = (r: string): string => r.split(P.sep).join('/')
  let best: { f: FolderInfo; rel: string; len: number } | null = null
  for (const f of folders.slice(1)) {
    const rel = relIn(f.path, abs, s.platform)
    if (rel !== null && (!best || f.path.length > best.len)) best = { f, rel, len: f.path.length }
  }
  const main = relIn(cwd, abs, s.platform)
  if (best && (main === null || best.len > cwd.length)) return best.rel ? `${best.f.name}/${slash(best.rel)}` : best.f.name
  const r = slash(P.relative(P.resolve(cwd), abs))
  return r === '' ? '.' : r
}

/** Liegt der Pfad im Hauptordner (Repo-Karte, Pruefstufen und Git gelten nur dort)? */
export function imHauptordner(w: Wurzel, abs: string): boolean {
  if (typeof w === 'string') return relIn(w, abs) !== null
  const z = pruefePfad(w, abs, 'lesen')
  return z.ok && !!z.folder.main
}

export interface OrdnerSperre {
  platform?: NodeJS.Platform
  home?: string
  /** Forges Datenordner. */
  dataDirs?: readonly string[]
  /** Umgebung (SystemRoot, ProgramFiles …). */
  env?: Record<string, string | undefined>
}

const LINUX_SYSTEM = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/run', '/sbin', '/sys', '/usr', '/var/lib', '/var/log', '/snap']
const LINUX_EXACT = ['/home', '/mnt', '/media', '/opt', '/var', '/srv', '/tmp']

/** Ordner, zu dem die Datei gehoert (Syntaxpruefung und Aehnliches rechnen von dort aus); sonst der Hauptordner. */
export function heimatVon(w: Wurzel, abs: string): string {
  if (typeof w === 'string') return w
  const z = pruefePfad(w, abs, 'lesen')
  return z.ok && !z.folder.main ? z.folder.path : w.cwd
}

/** Darf dieser Ordner zu einem Projekt gehoeren? null = ja, sonst ein klarer Satz. path = moeglichst schon der echte Pfad. */
export function ordnerSperre(path: string, o: OrdnerSperre = {}): string | null {
  const P = lib(o.platform)
  const clean = saubererPfad(path, o.platform)
  if (clean === null || !P.isAbsolute(clean)) return 'Bitte den ganzen Pfad des Ordners angeben, zum Beispiel C:\\Projekte\\wetter-app.'
  const abs = P.resolve(clean)
  const has = (root: string | undefined): boolean => !!root && relIn(root, abs, o.platform) !== null
  if (P.parse(abs).root === abs || gleicherOrt(P.parse(abs).root, abs, o.platform)) return 'Ein ganzes Laufwerk geht nicht – wähle den Ordner darin, um den es geht.'
  const system = isWin(o.platform)
    ? [o.env?.SystemRoot, o.env?.windir, o.env?.ProgramFiles, o.env?.['ProgramFiles(x86)'], o.env?.ProgramW6432, o.env?.ProgramData, 'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData']
    : LINUX_SYSTEM
  if (system.some(has)) return 'Das ist ein Ordner des Betriebssystems – dort schaut Forge nicht hinein.'
  for (const d of o.dataDirs ?? []) if (has(d)) return 'Das ist Forges eigener Datenordner (Chats, Gedächtnis, Einstellungen) – er gehört nie zu einem Projekt.'
  if (o.home && relIn(abs, o.home, o.platform) !== null) return 'Dein ganzer Benutzerordner geht nicht – wähle den Ordner darin, um den es geht.'
  for (const d of o.dataDirs ?? []) if (relIn(abs, d, o.platform) !== null) return 'In diesem Ordner liegt Forges eigener Datenordner – wähle einen Ordner, der enger gefasst ist.'
  if (!isWin(o.platform) && LINUX_EXACT.some((d) => gleicherOrt(d, abs, o.platform))) return 'Dieser Ordner ist zu weit gefasst – wähle den Ordner darin, um den es geht.'
  return null
}

/** Block fuer den festen Prompt-Anfang eines neuen Chats; '' = nur der Hauptordner (Prompt bleibt wie immer). */
export function ordnerBlock(stand: string): string {
  const l = zeilen(stand)
  if (!l.length) return ''
  return `Weitere Ordner dieses Projekts (Pfade darin: name/…; Befehle laufen im Hauptordner; ohne path suchen grep/list_files nur dort):\n${l.map(([n, p, a]) => `- ${n}: ${p} (${recht(a!)})`).join('\n')}`
}

