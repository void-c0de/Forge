// Fehlerkern und Fingerabdruck einer roten Prüfung, Projektart, Güte gelernter Sätze.
// Welle 85: Forge leitet nach einem Auftrag nichts mehr selbst ab (learnFromFix, learnFromRun und die Lern-Mitschrift sind entfallen) - was ein
// Auftrag hinterlässt, hält der Arbeitsstand als Tatsache fest (main/arbeitsstand.ts). Geblieben ist, was „Aus Dateien lernen“, der
// Fehler-Fingerabdruck und /init brauchen.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createHash } from 'node:crypto'

export const LEARN_TAG = 'compiler'
export const ERROR_TAG_PREFIX = 'fehler:'

export interface ProjectKind {
  language: string // z. B. "c++", "typescript", "python"
  projectType: string // z. B. "cmake", "node", "pytest"
}

const EXT_LANG: Record<string, string> = {
  '.cpp': 'c++', '.cc': 'c++', '.cxx': 'c++', '.hpp': 'c++', '.hh': 'c++', '.h': 'c++',
  '.c': 'c',
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.cs': 'c#',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift'
}
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'target', '__pycache__', '.venv', 'venv', 'vendor'])

/** Haeufigste Quellsprache aus Dateiendungen (Wurzel + eine Ebene tiefer), Projekttyp aus Markern/verify-Befehl. */
export function detectProjectKind(cwd: string, verifyCommand: string | null | undefined): ProjectKind {
  const counts = new Map<string, number>()
  const scan = (dir: string, depth: number): void => {
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
      const p = join(dir, name)
      let isDir = false
      try {
        isDir = statSync(p).isDirectory()
      } catch {
        continue
      }
      if (isDir) {
        if (depth < 2) scan(p, depth + 1)
        continue
      }
      const lang = EXT_LANG[extname(name).toLowerCase()]
      if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1)
    }
  }
  scan(cwd, 0)
  let language = 'unbekannt'
  let best = 0
  for (const [l, n] of counts) {
    if (n > best) {
      best = n
      language = l
    }
  }
  const v = (verifyCommand ?? '').toLowerCase()
  const has = (f: string): boolean => existsSync(join(cwd, f))
  let projectType = 'unbekannt'
  if (/pytest|python/.test(v) || has('pyproject.toml') || has('pytest.ini')) projectType = 'pytest'
  else if (/cmake/.test(v) || has('CMakeLists.txt')) projectType = 'cmake'
  else if (/cargo/.test(v) || has('Cargo.toml')) projectType = 'cargo'
  else if (/npm|npx|pnpm|yarn|vitest|jest|tsc/.test(v) || has('package.json')) projectType = 'node'
  else if (/g\+\+|gcc|clang|mingw/.test(v)) projectType = 'g++'
  else if (/make/.test(v) || has('Makefile')) projectType = 'make'
  else if (/go\s/.test(v) || has('go.mod')) projectType = 'go'
  // Harness-Benchmarks (cpp_harness.py) sind Python-Aufrufer fuer C++-Projekte: Sprache zaehlt mehr als der Pruefbefehl.
  if (language === 'c++' && projectType === 'pytest' && /harness|g\+\+/.test(v)) projectType = 'g++'
  return { language, projectType }
}

/** Erste echte Fehlerzeile aus einer verify-Ausgabe (ohne Kopfzeile, Pfade, Zeilennummern) - Kern fuer die Dedup. */
export function coreErrorText(verifyOutput: string): string {
  const lines = verifyOutput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^VERIFY (ROT|GRÜN)/.test(l) && !/^\$ /.test(l) && !/^\[exit/.test(l))
  const strong = lines.find((l) => STRONG_ERROR_RE.test(l))
  return normalizeErrorLine(strong ?? lines[0] ?? '')
}

/** Zeilen, die nach einem echten Fehler aussehen (Welle 12c: auch fuer weitere Fingerabdruecke einer Ausgabe). */
export const STRONG_ERROR_RE = /\b(error|fehler|failed|assert|exception|traceback|panic|cannot|undefined|not found|no member|invalid)\b/i

/** Fehlerzeile normalisieren: ohne Pfade, Dateinamen, Zeilen-/Spaltennummern, klein, max. 200 Zeichen (Fingerabdruck). */
export function normalizeErrorLine(raw: string): string {
  return raw
    .replace(/[A-Za-z]:[\\/][^\s:'"()]+/g, '')
    .replace(/(\.{0,2}\/)?[\w.-]+(\/[\w.-]+)+/g, '')
    .replace(/[\w.-]+\.(cpp|cc|hpp|h|ts|tsx|js|py|rs|go)\b/gi, '')
    .replace(/\b\d+(:\d+)?\b/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:]+|[\s:]+$/g, '')
    .toLowerCase()
    .slice(0, 200)
}

export function errorKey(verifyOutput: string): string {
  return createHash('sha256').update(coreErrorText(verifyOutput)).digest('hex').slice(0, 12)
}

/** Kurzbeschreibung einer Datei-Aenderung (für den Hinweis „Frischer Ansatz“). */
export function describeChange(toolName: string, args: Record<string, unknown>): string | null {
  const path = String(args.path ?? '')
  if (toolName === 'edit_file') {
    const nc = String(args.new_content ?? '').split(/\r?\n/).slice(0, 12).join('\n')
    const loc = typeof args.old_text === 'string' && args.old_text ? 'Block (old_text)' : `Zeilen ${args.start_line}-${args.end_line}`
    return `${path} ${loc} ersetzt durch:\n${nc}`
  }
  if (toolName === 'multi_edit') {
    const edits = Array.isArray(args.edits) ? (args.edits as Record<string, unknown>[]) : []
    const parts = edits.slice(0, 4).map((e) => {
      const loc = typeof e?.old_text === 'string' && e.old_text ? 'Block (old_text)' : `Zeilen ${e?.start_line}-${e?.end_line}`
      return `${loc} ersetzt durch:\n${String(e?.new_content ?? '').split(/\r?\n/).slice(0, 6).join('\n')}`
    })
    return `${path} ${edits.length} Änderungen:\n${parts.join('\n')}`
  }
  if (toolName === 'find_symbol' && typeof args.new_name === 'string' && args.new_name.trim()) {
    return `Symbol „${String(args.name ?? '')}“ umbenannt in „${args.new_name.trim()}“`
  }
  if (toolName === 'write_file') {
    const c = String(args.content ?? '').split(/\r?\n/).slice(0, 12).join('\n')
    return `${path} neu geschrieben (Anfang):\n${c}`
  }
  if (toolName === 'run_command') return `Befehl: ${String(args.command ?? '')}`
  return null
}

/** Filter: >= 6 Woerter, nicht nur Dateinamen, nicht "Aufgabe erledigt"-artig. */
export function isUsefulRule(rule: string): boolean {
  const ws = rule.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  if (ws.length < 6) return false
  const nonFile = ws.filter((w) => !/^[\w./\\-]+\.[a-z0-9]{1,5}[,.;:]?$/i.test(w))
  if (nonFile.length < 4) return false
  if (/\b(aufgabe|auftrag|task)\b.{0,30}\b(erledigt|abgeschlossen|erfolgreich|fertig|umgesetzt)\b/i.test(rule)) return false
  if (/^(die |alle )?(tests?|verify|prüfung|pruefung)\s+(ist|sind|war|waren)\s+(jetzt\s+)?(grün|gruen|erfolgreich)/i.test(rule)) return false
  return true
}

/** Wortueberschneidung (Anteil der Woerter der kleineren Menge). */
export function ruleOverlap(a: string, b: string): number {
  const wa = new Set(a.toLowerCase().split(/[^\p{L}\p{N}_+#]+/u).filter((w) => w.length >= 3))
  const wb = new Set(b.toLowerCase().split(/[^\p{L}\p{N}_+#]+/u).filter((w) => w.length >= 3))
  if (!wa.size || !wb.size) return 0
  let n = 0
  for (const w of wa) if (wb.has(w)) n++
  return n / Math.min(wa.size, wb.size)
}
