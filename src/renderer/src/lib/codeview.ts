// Welle 26 (PC, gleich wie mobile/src/lib/codeview.ts - ein Test vergleicht beide): Befehl/Code eines Werkzeug-Aufrufs fuer die
// Live-Anzeige - Kopfzeile („$ python3 - <<'EOF'“ bzw. Datei) und Rumpf mit erhaltenen Zeilenumbruechen/Einrueckung. Rein Anzeige.

/** So viele Zeilen zeigt der eingeklappte Block (darunter Ausblendverlauf + Hinweis „N Zeilen – antippen zeigt alles“). */
export const CODE_PREVIEW_LINES = 12

export interface CodeView {
  /** Kopfzeile, z. B. „$ python3 - <<'EOF'“ oder „src/app.py“. */
  head: string
  /** Code ohne die Kopfzeile, Zeichen fuer Zeichen wie vom Modell geschrieben. */
  body: string
  /** Zeilen im Rumpf. */
  lines: number
  /** Sprache fuer die dezente Hervorhebung (highlight.js), '' = keine. */
  lang: string
}

const EXT_LANG: Record<string, string> = {
  py: 'python', ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  c: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', h: 'cpp', hpp: 'cpp', hh: 'cpp', rs: 'rust', json: 'json', css: 'css',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', sh: 'bash', bash: 'bash', ps1: 'powershell', md: 'markdown', diff: 'diff', patch: 'diff'
}

export function langFromPath(path: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(path.trim())
  return m ? EXT_LANG[m[1].toLowerCase()] ?? '' : ''
}

/** Sprache eines Befehls nach der ersten Zeile: Heredoc fuer python/node, sonst Shell. */
export function commandLang(first: string): string {
  if (/\b(?:python3?|py)(?:\.exe)?\b/i.test(first) && /<</.test(first)) return 'python'
  if (/\bnode\b/i.test(first) && /<</.test(first)) return 'javascript'
  if (/\b(?:powershell|pwsh)\b/i.test(first)) return 'powershell'
  return 'bash'
}

export function lineCount(s: string): number {
  if (!s) return 0
  return s.replace(/\n$/, '').split('\n').length
}

/** Einzeilige Kurzfassung: erste Zeile, bei mehr Zeilen „ (+N Zeilen)“ - nie still gekuerzt. */
export function oneLine(s: string): string {
  const t = s.replace(/^\n+/, '')
  const nl = t.indexOf('\n')
  if (nl < 0) return t
  const more = lineCount(t) - 1
  return `${t.slice(0, nl).trimEnd()} (+${more} ${more === 1 ? 'Zeile' : 'Zeilen'})`
}

function commandView(cmd: string): CodeView | null {
  const t = cmd.replace(/^\n+/, '')
  const nl = t.indexOf('\n')
  if (nl < 0) return null // einzeilig: die Kopfzeile des Schritts reicht
  const first = t.slice(0, nl)
  const body = t.slice(nl + 1)
  return { head: `$ ${first}`, body, lines: lineCount(body), lang: commandLang(first) }
}

/** Befehl/Code eines (fertigen oder laufenden) Werkzeug-Aufrufs; null = nichts Mehrzeiliges zu zeigen. */
export function codeViewOf(name: string, args: Record<string, unknown> | undefined): CodeView | null {
  const a = args ?? {}
  const str = (k: string): string => (typeof a[k] === 'string' ? (a[k] as string) : '')
  if (name === 'run_command' || name === 'run_background') return commandView(str('command'))
  if (name === 'write_file' && str('content')) {
    const body = str('content')
    return { head: str('path') || 'Datei', body, lines: lineCount(body), lang: langFromPath(str('path')) }
  }
  if (name === 'edit_file' && str('new_content')) {
    const body = str('new_content')
    const range = a.start_line !== undefined ? `:${String(a.start_line)}-${String(a.end_line ?? '')}` : ''
    return { head: `${str('path') || 'Datei'}${range}`, body, lines: lineCount(body), lang: langFromPath(str('path')) }
  }
  // Welle 33: multi_edit - alle neuen Inhalte nacheinander, je Aenderung mit Zeilenbereich
  if (name === 'multi_edit' && Array.isArray(a.edits) && a.edits.length) {
    const edits = a.edits as Record<string, unknown>[]
    const body = edits.map((e) => `// Zeilen ${String(e?.start_line ?? '?')}-${String(e?.end_line ?? '?')}\n${typeof e?.new_content === 'string' ? e.new_content : ''}`).join('\n')
    return { head: `${str('path') || 'Datei'} (${edits.length} Änderungen)`, body, lines: lineCount(body), lang: langFromPath(str('path')) }
  }
  return null
}

/** Live-Schritt waehrend das Modell den Aufruf noch schreibt (tool_pending: Name + bisher geschriebener Befehl/Pfad). */
export function liveCodeView(step: { name: string; path?: string } | null | undefined): CodeView | null {
  if (!step?.path || (step.name !== 'run_command' && step.name !== 'run_background')) return null
  return commandView(step.path)
}
