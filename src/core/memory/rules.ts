// Welle 14 Teil 2 (Punkt 6): Regel-Hierarchie.
//   1. globale FORGE.md im Forge-Datenordner (Main liest sie, RunOptions.globalRules) - gilt in jedem Projekt
//   2. FORGE.md des Projekts (Projektgedaechtnis, memory/project.ts)
//   3. CLAUDE.md / AGENTS.md des Repos (Repo-Wurzel, dann Projektordner; je Ordner erst CLAUDE.md, dann AGENTS.md)
// 1-3 stehen in fester Reihenfolge im Systemprompt (KV-Cache: gleiche Dateien = byte-gleicher Prompt-Anfang; fehlt eine Datei,
// entfaellt ihr Block ganz - ohne Regel-Dateien bleibt der Prompt exakt wie vorher).
//   4. FORGE.md in Unterordnern: NICHT im Praefix, sondern beim "Betreten" (ein Tool liest/aendert/listet dort etwas) an die
//      Tool-Ausgabe angehaengt - nur angehaengt, nie vorne eingefuegt; einmal je Kontext (nach einer Kompression erneut).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep, isAbsolute } from 'node:path'
import { HARNESS_SUBRULES_PREFIX, PROJECT_MEMORY_FILE, REPO_RULE_FILES, RULE_FILE_MAX_CHARS, SUBRULES_MAX_CHARS } from '../types'
import { hostPlatform, pathsCaseInsensitive, type HostPlatform } from '../platform'

/** Datei lesen, CRLF -> LF, getrimmt, auf max Zeichen gekuerzt ('' = fehlt/leer/unlesbar/kein normales File). */
export function readRuleFile(path: string, max = RULE_FILE_MAX_CHARS): string {
  try {
    if (!existsSync(path) || !statSync(path).isFile()) return ''
    const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trim()
    if (text.includes('\0')) return '' // binaer
    return clipRules(text, max)
  } catch {
    return ''
  }
}

/** Auf max Zeichen kuerzen (an einer Zeilengrenze), mit Vermerk. */
export function clipRules(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, Math.max(0, max - 20))
  const nl = cut.lastIndexOf('\n')
  return (nl > max / 2 ? cut.slice(0, nl) : cut).trimEnd() + '\n… (gekürzt)'
}

/** Repo-Wurzel: naechster Ordner ab cwd aufwaerts mit .git (hoechstens 12 Ebenen); null = keiner. Ohne git-Aufruf. */
export function findRepoRoot(cwd: string): string | null {
  let dir = resolve(cwd)
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, '.git'))) return dir
    const up = dirname(dir)
    if (up === dir) return null
    dir = up
  }
  return null
}

export interface RuleFile {
  name: string // Anzeige-Name im Prompt, z. B. "CLAUDE.md" oder "CLAUDE.md (Repo-Wurzel)"
  path: string
  text: string
}

/**
 * CLAUDE.md/AGENTS.md des Repos in fester Reihenfolge: Repo-Wurzel (falls oberhalb des Projektordners), dann Projektordner;
 * je Ordner erst CLAUDE.md, dann AGENTS.md. Gleicher Inhalt (z. B. AGENTS.md als Link auf CLAUDE.md) nur einmal.
 */
export function repoRuleFiles(cwd: string): RuleFile[] {
  const dirs: { dir: string; label: string }[] = []
  const here = resolve(cwd)
  const root = findRepoRoot(here)
  if (root && root !== here) dirs.push({ dir: root, label: ' (Repo-Wurzel)' })
  dirs.push({ dir: here, label: '' })
  const out: RuleFile[] = []
  const seen = new Set<string>()
  for (const d of dirs) {
    for (const f of REPO_RULE_FILES) {
      const path = join(d.dir, f)
      const text = readRuleFile(path)
      if (!text || seen.has(text)) continue
      seen.add(text)
      out.push({ name: `${f}${d.label}`, path, text })
    }
  }
  return out
}

/** Block der globalen FORGE.md fuer den Systemprompt ('' = keine). */
export function globalRulesBlock(text: string | undefined): string {
  const t = clipRules((text ?? '').replace(/\r\n/g, '\n').trim(), RULE_FILE_MAX_CHARS)
  return t ? `Globale Regeln (FORGE.md im Forge-Datenordner – gelten in jedem Projekt; beachte sie):\n${t}` : ''
}

/** Block der Repo-Regeln (CLAUDE.md/AGENTS.md) fuer den Systemprompt ('' = keine). */
export function repoRulesBlock(files: RuleFile[]): string {
  return files.map((f) => `Projektregeln aus ${f.name} (beachte sie):\n${f.text}`).join('\n\n')
}

// ---------------------------------------------------------------------------
// FORGE.md in Unterordnern
// ---------------------------------------------------------------------------

/** Kennzeile einer eingeblendeten Unterordner-FORGE.md (auch fuer "schon im Kontext?"). rel mit '/'. */
export function subRulesMarker(rel: string): string {
  return `${HARNESS_SUBRULES_PREFIX} ${rel}/${PROJECT_MEMORY_FILE}`
}

/** Einblendung fuer die Tool-Ausgabe. */
export function subRulesNote(rel: string, text: string): string {
  return `${subRulesMarker(rel)} (gilt für Dateien in ${rel}/ – beachte sie):\n${text}`
}

/** Steht die Einblendung schon im Text? Windows/macOS: Gross/Klein egal (z. B. aeltere Einblendung als "src/Sub", jetzt "src/sub"). */
export function hasSubRulesMarker(text: string, marker: string, platform: HostPlatform = hostPlatform()): boolean {
  return pathsCaseInsensitive(platform) ? text.toLowerCase().includes(marker.toLowerCase()) : text.includes(marker)
}

/** Name eines Ordners so, wie er auf der Platte steht (Windows/macOS: das Modell schreibt "sub", der Ordner heisst "Sub"). */
function diskName(parent: string, seg: string): string {
  try {
    const names = readdirSync(parent)
    if (names.includes(seg)) return seg
    const low = seg.toLowerCase()
    return names.find((n) => n.toLowerCase() === low) ?? seg
  } catch {
    return seg
  }
}

/**
 * Unterordner zwischen Projektordner (ausschliesslich - dessen FORGE.md steht schon im Systemprompt) und dem Ziel, die eine
 * FORGE.md haben - vom flachsten zum tiefsten. target = Datei oder Ordner (isDir) innerhalb von cwd; ausserhalb -> [].
 * Pruefung Welle 15 Punkt 8: Windows/macOS (Gross/Klein egal) - rel in der Schreibweise auf der Platte, damit "src/Sub/a.ts"
 * und "src/sub/b.ts" dieselbe Kennzeile ergeben (sonst stand dieselbe FORGE.md doppelt im Kontext); die Ordnerkette wird ab dem
 * Projektordner aufgebaut (ein Ziel mit anders geschriebenem Projektpfad, z. B. "c:\\proj" statt "C:\\Proj", fand sonst nichts).
 */
export function subfolderRules(cwd: string, target: string, isDir = false, platform: HostPlatform = hostPlatform()): { rel: string; text: string }[] {
  const root = resolve(cwd)
  const abs = resolve(target)
  const dir = isDir ? abs : dirname(abs)
  const rel = relative(root, dir)
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return []
  const segs = rel.split(sep).filter((x) => x && x !== '.').slice(0, 40)
  if (segs.includes('..')) return []
  const ci = pathsCaseInsensitive(platform)
  const out: { rel: string; text: string }[] = []
  const parts: string[] = []
  let cur = root
  for (const seg of segs) {
    const name = ci ? diskName(cur, seg) : seg
    cur = join(cur, name)
    parts.push(name)
    const text = readRuleFile(join(cur, PROJECT_MEMORY_FILE), SUBRULES_MAX_CHARS)
    if (text) out.push({ rel: parts.join('/'), text })
  }
  return out
}
