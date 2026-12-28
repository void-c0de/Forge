// Plattform-Helfer (Linux-Port): ein Ort fuer alle Unterschiede Windows/Linux/macOS.
// Ohne Node-Importe, damit auch Module, die der Renderer mitlaedt (types.ts), ihn nutzen koennen.
// Im Renderer gibt es kein `process` - dann gilt der Wert aus navigator.userAgent.

export type HostPlatform = 'win32' | 'linux' | 'darwin' | string

/** Aktuelle Plattform: process.platform (Main/Kern), sonst aus dem User-Agent (Renderer). */
export function hostPlatform(): HostPlatform {
  if (typeof process !== 'undefined' && typeof process.platform === 'string') return process.platform
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  if (/Windows/i.test(ua)) return 'win32'
  if (/Mac OS X|Macintosh/i.test(ua)) return 'darwin'
  return 'linux'
}

export function isWindows(p: HostPlatform = hostPlatform()): boolean {
  return p === 'win32'
}

/** Anzeigename fuer Systemprompt und Hilfetexte. */
export function platformLabel(p: HostPlatform = hostPlatform()): string {
  if (p === 'win32') return 'Windows'
  if (p === 'darwin') return 'macOS'
  return 'Linux'
}

/** Dateisystem unterscheidet Gross-/Kleinschreibung nicht (Windows NTFS, macOS APFS-Standard); Linux schon. */
export function pathsCaseInsensitive(p: HostPlatform = hostPlatform()): boolean {
  return p === 'win32' || p === 'darwin'
}

/** Pfad fuer Vergleiche: Trenner "/", ohne Schluss-Trenner, Kleinschreibung nur wo das Dateisystem sie ignoriert. */
export function normPathForCompare(path: string, p: HostPlatform = hostPlatform()): string {
  const n = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return pathsCaseInsensitive(p) ? n.toLowerCase() : n
}

/** Nur Gross/Klein angleichen (Trenner bleiben) - fuer Stellen, die bisher nur toLowerCase() verglichen. */
export function caseKey(path: string, p: HostPlatform = hostPlatform()): string {
  return pathsCaseInsensitive(p) ? path.toLowerCase() : path
}

/** Gleicher Pfad? Windows: Gross/Klein egal; Linux: exakt. */
export function samePath(a: string, b: string, p: HostPlatform = hostPlatform()): boolean {
  return normPathForCompare(a, p) === normPathForCompare(b, p)
}

/** Beginnt path mit root (reiner Praefix wie bisher, nur Gross/Klein plattformgerecht)? */
export function pathStartsWith(path: string, root: string, p: HostPlatform = hostPlatform()): boolean {
  return caseKey(path, p).startsWith(caseKey(root, p))
}

/**
 * Pruefung Welle 15 Punkt 8: Windows-Systemprogramm (taskkill, tasklist, netstat) mit vollem Pfad aus %SystemRoot%\System32.
 * Node sucht ein Programm ohne Pfad nur im aktuellen Ordner und in PATH - fehlt System32 dort (veraendertes PATH, Start aus
 * einer Aufgabenplanung), fand Forge die Programme nicht: fremde Modellserver blieben unerkannt (GPU-Regel), Prozessbaeume
 * liefen nach dem Abbruch weiter. Ohne SystemRoot (nie unter Windows; Tests unter Linux): nur der Name.
 */
export function windowsSystemTool(name: string, env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}): string {
  const root = (env['SystemRoot'] || env['SYSTEMROOT'] || env['windir'] || env['WINDIR'] || '').trim().replace(/[\\/]+$/, '')
  return root ? `${root}\\System32\\${name}.exe` : name
}

/**
 * Pruefung Welle 15 (Gegenpruefung): cmd.exe fuer Befehle, Pruefbefehl, Hooks und Hintergrund-Prozesse mit vollem Pfad.
 * Node/libuv sucht ein Programm ohne Pfad unter Windows ZUERST im Arbeitsordner des Kindprozesses (hier: dem Projektordner) und
 * erst dann in PATH - eine cmd.exe im Projekt (z. B. aus einem fremden Repo) liefe sonst bei jedem Befehl statt der echten.
 * Reihenfolge: %SystemRoot%\System32\cmd.exe, sonst ein absoluter %ComSpec%, sonst nur der Name (nie unter Windows).
 */
export function windowsCmdExe(env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}): string {
  const sys = windowsSystemTool('cmd', env)
  if (sys !== 'cmd') return sys
  const comspec = (env['ComSpec'] || env['COMSPEC'] || '').trim()
  return /^([A-Za-z]:[\\/]|[\\/]{2})/.test(comspec) ? comspec : 'cmd.exe'
}

/** Heimatordner ohne node:os (HOME unter Linux/macOS, USERPROFILE unter Windows). */
export function homeDir(): string {
  const env = typeof process !== 'undefined' ? process.env : {}
  return env.HOME || env.USERPROFILE || ''
}

/**
 * Vergleichsschluessel nach Pfad-STIL statt nach Host (fuer die Oberflaeche): Windows-Pfade (C:\..., \\Server) ohne
 * Gross/Klein, Linux-Pfade (/home/...) exakt. Schluss-Trenner fallen weg. So bleiben Windows-Pfade auch unter Linux gleich gruppiert.
 */
export function pathStyleKey(path: string): string {
  const p = path.replace(/[\\/]+$/, '')
  return /^[A-Za-z]:|\\/.test(p) ? p.toLowerCase() : p
}
