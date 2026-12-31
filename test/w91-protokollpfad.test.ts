// Welle 91 (Gegenprobe Schritt 23): Im Ersatztext einer gekürzten Ausgabe steht der Pfad aus dem Hinweis von Forge (er hängt hinter der
// Ausgabe), nicht ein gleich aussehender Text mitten in der Ausgabe des Befehls. Nur erfundene Testdaten.
import { describe, expect, it } from 'vitest'
import { dropToolOutputs } from '../src/core/context/compressor'
import { logNote } from '../src/core/tools/output'
import type { ChatMessage, ToolCall } from '../src/core/types'

let t = 1
function runde(name: string, args: Record<string, unknown>, ausgabe: string): ChatMessage[] {
  const call: ToolCall = { id: `c${t}`, name, arguments: args }
  return [{ role: 'assistant', content: '', toolCalls: [call], createdAt: t++ }, { role: 'tool', content: ausgabe, toolCallId: call.id, ok: true, createdAt: t++ }]
}

describe('Welle 91: Protokollpfad stammt aus dem Hinweis von Forge', () => {
  it('steht in der Ausgabe selbst ein älterer Hinweis, gilt der letzte (der von Forge)', () => {
    const fremd = logNote('.forge/tmp/befehl-alt-000000.log', 12)
    const echt = logNote('.forge/tmp/befehl-neu-111111.log', 904)
    const m: ChatMessage[] = [{ role: 'user', content: 'Zeig das alte Protokoll.', createdAt: t++ }, ...runde('run_command', { command: 'node zeige.mjs' }, `exit 0\n${fremd}\nZeile A\n… 900 Zeilen ausgelassen …\n${echt}\nDie Shell war fertig.`)]
    for (let i = 0; i < 4; i++) m.push(...runde('run_command', { command: `node spaet${i}.mjs` }, 'exit 0\nok'))
    expect(dropToolOutputs(m)[2]!.content).toBe('[Ausgabe entfernt – 6 Zeilen, ok – volle Ausgabe: .forge/tmp/befehl-neu-111111.log]')
  })
})
