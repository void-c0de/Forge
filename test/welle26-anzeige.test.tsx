// Welle 26 (PC): Live-Schritt-Anzeige - Befehl/Code als Monospace-Block mit erhaltenen Zeilenumbruechen, begrenzte Hoehe mit
// Hinweis, Auf-/Zuklappen; Live-Ereignis behaelt \n. Statisches Rendern. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CodeLive, codeHint } from '../src/renderer/src/components/CodeLive'
import * as pc from '../src/renderer/src/lib/codeview'
import * as app from '../mobile/src/lib/codeview'
import { kopfVon } from '../src/renderer/src/components/schritte/verben'
import { liveStepCall } from '../src/renderer/src/components/TaskList'
import { pendingPathFromArgs } from '../src/core/llm/openai-client'

const HEREDOC = "python3 - <<'EOF'\nimport struct\n# SizeOfHeaders (4) at 0x4c\n# CheckSum (4) at 0x50\nfor i in range(3):\n\tprint(i)\nEOF"
const textOf = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&')
const preText = (html: string): string => textOf(/<pre class="mono exact exact-head"[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? '')

describe('Welle 26: Live-Ereignis und Kopfzeilen (PC)', () => {
  it('tool_pending behält Zeilenumbrüche und Tabs des gestreamten Befehls', () => {
    const partial = JSON.stringify({ command: HEREDOC }).slice(0, -2) // noch offen
    const p = pendingPathFromArgs(partial)!
    expect(p).toContain('# SizeOfHeaders (4) at 0x4c\n# CheckSum (4) at 0x50')
    expect(p).toContain('\n\tprint(i)')
    expect(pendingPathFromArgs('{"path":"src/a.ts"')).toBe('src/a.ts')
  })
  it('Schrittzeile, auch waehrend der Befehl entsteht, zeigt die erste Zeile + „(+N Zeilen)“', () => {
    const call = { id: 'c1', name: 'run_command', arguments: { command: HEREDOC } }
    expect(kopfVon(call)).toMatchObject({ ist: 'Führt aus', war: 'Ausgeführt', ziel: "python3 - <<'EOF' (+6 Zeilen)" })
    expect(kopfVon(liveStepCall({ name: 'run_command', path: HEREDOC })).ziel).toBe("python3 - <<'EOF' (+6 Zeilen)")
    expect(kopfVon({ name: 'run_command', arguments: { command: 'npm test' } }).ziel).toBe('npm test')
  })
  it('PC und App rechnen gleich (codeview)', () => {
    const samples: [string, Record<string, unknown>][] = [
      ['run_command', { command: HEREDOC }], ['run_background', { command: 'node <<EOF\nconsole.log(1)\nEOF' }], ['run_command', { command: 'ls' }],
      ['write_file', { path: 'a.rs', content: 'fn main() {}\n' }], ['edit_file', { path: 'b.cpp', start_line: 1, end_line: 2, new_content: 'int a;\nint b;' }], ['grep', { pattern: 'x' }]
    ]
    for (const [n, a] of samples) expect(pc.codeViewOf(n, a)).toEqual(app.codeViewOf(n, a))
    expect(pc.oneLine(HEREDOC)).toBe(app.oneLine(HEREDOC))
    expect(pc.CODE_PREVIEW_LINES).toBe(app.CODE_PREVIEW_LINES)
    expect(pc.liveCodeView({ name: 'run_command', path: HEREDOC })).toEqual(app.liveCodeView({ name: 'run_command', path: HEREDOC }))
  })
})

describe('Welle 26: CodeLive (PC)', () => {
  const view = pc.codeViewOf('run_command', { command: HEREDOC })!
  it('mehrzeiliger Befehl behält \\n im textContent, Kopf mit „$ “', () => {
    const html = renderToStaticMarkup(<CodeLive view={view} live />)
    expect(preText(html)).toBe(view.body)
    expect(textOf(html)).toContain("$ python3 - <<'EOF'")
    expect(html).toContain('hljs-')
  })
  it('CSS: pre-wrap, tab-size 4, begrenzte Höhe ohne Verlauf', () => {
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/chat.css'), 'utf8')
    expect(css).toMatch(/\n\.exact \{[^}]*white-space: pre-wrap;[^}]*tab-size: 4/)
    expect(css).not.toMatch(/\.code-live-b \.exact \{[^}]*white-space/) // nichts überschreibt es
    expect(css).toMatch(/\.code-live\.clip:not\(\.open\) \.code-live-b \{[^}]*max-height: calc\(var\(--code-lines, 12\)/)
    expect(css).not.toContain('mask-image')
  })
  it('Auf-/Zuklappen: eingeklappt mit Hinweis, aufgeklappt „Zuklappen“, Inhalt immer vollständig', () => {
    const long = pc.codeViewOf('run_command', { command: 'bash <<EOF\n' + Array.from({ length: 20 }, (_, i) => `echo ${i}`).join('\n') })!
    const closed = renderToStaticMarkup(<CodeLive view={long} />)
    expect(closed).toContain('class="code-live clip"')
    expect(closed).toContain('8 von 20 Zeilen ausgeblendet – klicken zeigt alles')
    expect(preText(closed)).toBe(long.body)
    const open = renderToStaticMarkup(<CodeLive view={long} defaultOpen />)
    expect(open).toContain('class="code-live open clip"')
    expect(open).toContain('aria-expanded="true"')
    expect(codeHint(20, 12, true, false)).toBe('Zuklappen')
  })
})
