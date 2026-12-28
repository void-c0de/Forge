// Welle 20: Testprogramme im Projekt. Im task8-Lauf lag einmal eine a.out im Projektordner (g++ ohne -o). Eigene Test- und
// Probeprogramme gehoeren nach /tmp bzw. %TEMP% oder .forge/tmp/ (Regel im Systemprompt). Diese Erkennung vergleicht den
// Projektordner vor und nach einem run_command: neu angelegte, ungetrackte Binaer- oder Objektdateien (a.out, *.o, *.obj, *.exe,
// ELF-/PE-/Mach-O-Kopf) bekommen einen Hinweis an der Tool-Ausgabe und erscheinen am Ende in der Fertig-Karte (Knopf "Aufraeumen").
// Es wird nie automatisch geloescht. Git-ignorierte Dateien und typische Build-Ordner (build/, target/ …) zaehlen nicht.
import { execFile } from 'node:child_process'
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const HARNESS_STRAY_PREFIX = '[Harness] Testprogramm im Projekt'
/** Hoechstens so viele Eintraege je Durchlauf (grosse Projekte: Rest wird nicht angesehen). */
export const STRAY_SCAN_MAX_ENTRIES = 20_000
/** Hoechstens so tief (Ordnerebenen unter dem Projekt). */
export const STRAY_SCAN_MAX_DEPTH = 6
/** Ordner, die nie durchsucht werden (Abhaengigkeiten, Versionsverwaltung, Forge, uebliche Build-Ausgaben). */
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.forge', 'build', 'dist', 'out', 'target', 'bin', 'obj', '__pycache__', '.venv', 'venv', '.vs', '.idea', '.vscode', '.cache'])
const BINARY_NAME = /^(?:a\.out|a\.exe)$|\.(?:o|obj|exe)$/i

/** Dateiname ist ein typisches Testprogramm bzw. Objektdatei (a.out, *.o, *.obj, *.exe). */
export function isBinaryName(name: string): boolean {
  return BINARY_NAME.test(name)
}

/** Kopf einer ausfuehrbaren Datei: ELF, PE ("MZ"), Mach-O (32/64 Bit, beide Byte-Reihenfolgen). */
export function isExecutableMagic(head: Uint8Array): boolean {
  if (head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) return true
  if (head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a) return true
  if (head.length >= 4) {
    const be = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0
    if (be === 0xfeedface || be === 0xfeedfacf || be === 0xcefaedfe || be === 0xcffaedfe) return true
  }
  return false
}

async function readHead(abs: string): Promise<Uint8Array> {
  const fh = await open(abs, 'r')
  try {
    const buf = Buffer.alloc(4)
    const { bytesRead } = await fh.read(buf, 0, 4, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

/** Binaer-/Objektdatei nach Name oder Dateikopf? Fehler (weg, keine Rechte) = nein. */
export async function isStrayBinary(abs: string, name: string): Promise<boolean> {
  if (isBinaryName(name)) return true
  try {
    return isExecutableMagic(await readHead(abs))
  } catch {
    return false
  }
}

const skipDir = (name: string): boolean => SKIP_DIRS.has(name) || /^cmake-build-/i.test(name)

/** Dateien des Projekts (relativ, mit /), ohne die uebersprungenen Ordner; begrenzt auf STRAY_SCAN_MAX_ENTRIES/-DEPTH. */
export async function listProjectFiles(root: string): Promise<Set<string>> {
  const out = new Set<string>()
  let seen = 0
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > STRAY_SCAN_MAX_DEPTH || seen >= STRAY_SCAN_MAX_ENTRIES) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (++seen > STRAY_SCAN_MAX_ENTRIES) return
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!skipDir(e.name)) await walk(join(dir, e.name), r, depth + 1)
      } else if (e.isFile()) out.add(r)
    }
  }
  await walk(root, '', 0)
  return out
}

/** Von git ignorierte Pfade (kein Repo, git fehlt, Zeitlimit -> keine). */
function gitIgnored(root: string, rels: string[]): Promise<Set<string>> {
  return new Promise((resolve) => {
    if (!rels.length) return resolve(new Set())
    try {
      const child = execFile('git', ['check-ignore', '--stdin'], { cwd: root, timeout: 5000, windowsHide: true }, (_err, stdout) => {
        resolve(new Set(String(stdout ?? '').split(/\r?\n/).map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean)))
      })
      child.stdin?.on('error', () => { /* git fehlt */ })
      child.stdin?.end(rels.join('\n') + '\n')
    } catch {
      resolve(new Set())
    }
  })
}

/** Neue (vorher nicht vorhandene), nicht von git ignorierte Binaer- bzw. Objektdateien im Projekt, relativ mit /. */
export async function newStrayBinaries(root: string, before: Set<string>): Promise<string[]> {
  const now = await listProjectFiles(root)
  const fresh: string[] = []
  for (const rel of now) {
    if (before.has(rel)) continue
    const name = rel.slice(rel.lastIndexOf('/') + 1)
    if (await isStrayBinary(join(root, rel), name)) fresh.push(rel)
  }
  if (!fresh.length) return []
  const ignored = await gitIgnored(root, fresh)
  return fresh.filter((r) => !ignored.has(r)).sort()
}

/** Datei existiert noch als normale Datei und ist weiterhin ein Testprogramm/Objekt (Pruefung vor dem Aufraeumen). */
export async function stillStrayBinary(abs: string): Promise<boolean> {
  try {
    if (!(await stat(abs)).isFile()) return false
  } catch {
    return false
  }
  const name = abs.replace(/\\/g, '/').split('/').pop() ?? ''
  return isStrayBinary(abs, name)
}

/** Hinweis an der Tool-Ausgabe (nie im Praefix -> KV-Cache bleibt). */
export function strayNote(paths: string[], platform: string = process.platform): string {
  const tmp = platform === 'win32' ? '%TEMP%' : '/tmp'
  return `${HARNESS_STRAY_PREFIX}: ${paths.slice(0, 8).join(', ')}${paths.length > 8 ? ` (+${paths.length - 8})` : ''}. Eigene Test- und Probeprogramme gehören nach ${tmp} oder .forge/tmp/, nicht in den Projektordner (z. B. g++ … -o ${tmp === '/tmp' ? '/tmp/t_test' : '%TEMP%\\t_test.exe'}). Forge zeigt die Datei am Ende zum Aufräumen an.`
}
