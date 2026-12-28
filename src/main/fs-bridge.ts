// Dateiinhalt fuer die Vorschau-Leiste: nur innerhalb des Sitzungs-cwd
import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { resolveInCwd, toRel } from '../core/tools/paths'
import { getSession } from './sessions'
import { satzFuer } from './ordner'

const LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.json': 'json',
  '.md': 'markdown',
  '.py': 'python',
  '.rs': 'rust',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.java': 'java',
  '.go': 'go',
  '.sh': 'bash',
  '.ps1': 'powershell',
  '.cmd': 'dos',
  '.bat': 'dos',
  '.html': 'xml',
  '.xml': 'xml',
  '.css': 'css',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'ini',
  '.ini': 'ini',
  '.txt': 'plaintext'
}

/** Sprache fuer die Hervorhebung (highlight.js-Name). */
export const sprachname = (path: string): string => LANG[extname(path).toLowerCase()] ?? 'plaintext'

export async function readProjectFile(o: { sessionId: string; path: string }): Promise<{ path: string; content: string; language: string }> {
  const session = getSession(o.sessionId)
  const orte = satzFuer(session.id, session.cwd) // Welle 74: alle Ordner des Projekts
  const abs = resolveInCwd(orte, o.path)
  const s = await stat(abs)
  if (!s.isFile()) throw new Error('Kein Dateipfad: ' + o.path)
  if (s.size > 2_000_000) throw new Error('Datei zu groß für die Vorschau (> 2 MB)')
  const content = await readFile(abs, 'utf8')
  return { path: toRel(orte, abs), content, language: sprachname(abs) }
}
