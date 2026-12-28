// Erkennung von Dateipfaden in Text (fuer anklickbare Links).
// Beispiele: src/main/index.ts, src\main\index.ts:1-80, C:\Projekt\a.md, ./README.md:12
export const PATH_RE =
  /(?:[A-Za-z]:[\\/]|\.{1,2}[\\/])?(?:[\w@.-]+[\\/])+[\w@.-]+\.[A-Za-z0-9]{1,8}(?::\d+(?:-\d+)?)?|(?<![\w.])[\w-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|txt|py|rs|go|c|cc|cpp|h|hpp|cs|java|kt|toml|yaml|yml|html|css|scss|sh|cmd|ps1)(?::\d+(?:-\d+)?)?(?![\w.])/

export interface ParsedPath { path: string; startLine?: number; endLine?: number }

export function parsePathRef(ref: string): ParsedPath {
  const m = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(ref.trim())
  if (!m) return { path: ref }
  return { path: m[1], startLine: m[2] ? Number(m[2]) : undefined, endLine: m[3] ? Number(m[3]) : undefined }
}

export function isPathLike(text: string): boolean {
  const t = text.trim()
  if (t.includes(' ') || t.length > 300) return false
  const m = PATH_RE.exec(t)
  return !!m && m[0] === t
}

export function languageFromPath(path: string): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase()
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    json: 'json', md: 'markdown', py: 'python', rs: 'rust', go: 'go', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
    cs: 'csharp', java: 'java', kt: 'kotlin', toml: 'ini', ini: 'ini', yaml: 'yaml', yml: 'yaml', html: 'xml', xml: 'xml',
    css: 'css', scss: 'scss', sh: 'bash', bash: 'bash', cmd: 'dos', bat: 'dos', ps1: 'powershell', sql: 'sql', txt: 'plaintext'
  }
  return map[ext] ?? 'plaintext'
}

export function basename(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || p
}
