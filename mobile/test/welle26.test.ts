// Welle 26 (App): Live-Schritt-Anzeige - Befehl/Code als Monospace-Block mit erhaltenen Zeilenumbruechen, begrenzte Hoehe mit
// Hinweis, Auf-/Zuklappen, Live-Scroll ans Ende. Statisches Rendern (renderToStaticMarkup). Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { codeViewOf, liveCodeView, oneLine, lineCount } from '../src/lib/codeview'
import { summarizeArgs } from '../src/state/reducer'
import { geradeSatz, satzIst, satzWar } from '../src/lib/stuecke'

const HEREDOC = "python3 - <<'EOF'\nimport struct\n# SizeOfHeaders (4) at 0x4c\n# CheckSum (4) at 0x50\nfor i in range(3):\n\tprint(i)  # eingerueckt\nEOF"

describe('Welle 26: codeview (App)', () => {
  it('Heredoc: Kopf „$ python3 - <<\'EOF\'“, Rumpf Zeichen für Zeichen mit \\n und Tab, Sprache python', () => {
    const v = codeViewOf('run_command', { command: HEREDOC })!
    expect(v.head).toBe("$ python3 - <<'EOF'")
    expect(v.body).toBe(HEREDOC.slice(HEREDOC.indexOf('\n') + 1))
    expect(v.body).toContain('# SizeOfHeaders (4) at 0x4c\n# CheckSum (4) at 0x50')
    expect(v.body).toContain('\n\tprint(i)')
    expect(v.lines).toBe(6)
    expect(v.lang).toBe('python')
  })
  it('einzeilige Befehle brauchen keinen Block; write_file/edit_file zeigen den Inhalt mit Datei im Kopf', () => {
    expect(codeViewOf('run_command', { command: 'npm test' })).toBeNull()
    expect(codeViewOf('read_file', { path: 'a.ts' })).toBeNull()
    const w = codeViewOf('write_file', { path: 'src/app.py', content: 'a = 1\nb = 2\n' })!
    expect(w.head).toBe('src/app.py')
    expect(w.lines).toBe(2)
    expect(w.lang).toBe('python')
    expect(codeViewOf('edit_file', { path: 'x.ts', start_line: 3, end_line: 4, new_content: 'let a\nlet b' })!.head).toBe('x.ts:3-4')
  })
  it('Live (tool_pending): der bisher geschriebene Befehl mit Umbrüchen', () => {
    expect(liveCodeView({ name: 'run_command', path: "python3 - <<'EOF'\nprint(1)" })!.body).toBe('print(1)')
    expect(liveCodeView({ name: 'run_command', path: 'ls -la' })).toBeNull()
    expect(liveCodeView({ name: 'write_file', path: 'a.ts' })).toBeNull()
    expect(liveCodeView(null)).toBeNull()
  })
  it('Kopfzeilen: erste Zeile mit „(+N Zeilen)“ statt verschmolzener Zeilen', () => {
    expect(oneLine(HEREDOC)).toBe("python3 - <<'EOF' (+6 Zeilen)")
    expect(oneLine('a\nb')).toBe('a (+1 Zeile)')
    expect(oneLine('ls')).toBe('ls')
    expect(summarizeArgs({ command: HEREDOC })).toBe("python3 - <<'EOF' (+6 Zeilen)")
    expect(summarizeArgs({ command: 'x'.repeat(100) })).toBe('x'.repeat(77) + '…')
    // Saetze der App: mehrzeilige Befehle nie verschmolzen
    expect(satzIst({ name: 'run_command', arguments: { command: HEREDOC } })).toBe("Führt `python3 - <<'EOF' (+6 Zeilen)` aus")
    expect(satzWar({ name: 'run_command', arguments: { command: 'cd /tmp && ls' } })).toBe('`cd /tmp && ls` ausgeführt')
    // Solange das Modell den Befehl noch schreibt, gibt es ihn im Ganzen (mit Umbruechen) zum Aufklappen
    expect(geradeSatz({ messages: [], laeuft: {}, liveStep: { name: 'run_command', path: HEREDOC }, liveContent: false, liveReasoning: false })?.roh).toBe(HEREDOC)
    expect(lineCount('')).toBe(0)
    expect(lineCount('a\n')).toBe(1)
  })
})
