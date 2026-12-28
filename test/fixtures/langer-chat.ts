// Erfundene, sehr lange Unterhaltung fuer Leistungstests (Welle 47: Fenster friert in langen Chats ein).
// Nur erfundene Testdaten (CLAUDE.md 5a) - deterministisch, kein Zufall, keine echten Chats.
import type { ChatMessage } from '../../src/core/types'

/** Baut eine Unterhaltung mit genau `count` Nachrichten: Auftraege, Tool-Schritte mit Ergebnissen, Antworten mit Markdown/Code. */
export function langerChat(count = 2000, t0 = 1_700_000_000_000): ChatMessage[] {
  const out: ChatMessage[] = []
  let k = 0
  const at = (): number => t0 + out.length * 1000
  while (out.length < count) {
    k++
    out.push({ role: 'user', content: `Erfundener Auftrag ${k}: Bitte die Funktion rechne${k} in src/modul${k % 17}.ts prüfen und reparieren.`, createdAt: at() })
    // drei Tool-Runden je Auftrag (je ein Aufruf + Ergebnis)
    for (let r = 0; r < 3 && out.length < count; r++) {
      const id = `call-${k}-${r}`
      out.push({
        role: 'assistant', content: r === 0 ? '' : 'Ich sehe mir die Datei genauer an.', reasoning: `Erfundenes Nachdenken ${k}/${r}: ` + 'Schritt für Schritt. '.repeat(20),
        toolCalls: [{ id, name: r === 0 ? 'read_file' : 'run_command', arguments: r === 0 ? { path: `src/modul${k % 17}.ts` } : { command: `npm test -- modul${k % 17}` } }],
        createdAt: at()
      })
      if (out.length >= count) break
      out.push({ role: 'tool', toolCallId: id, toolName: r === 0 ? 'read_file' : 'run_command', ok: r === 0 || k % 3 !== 0, content: `Erfundene Ausgabe ${k}/${r}\n` + `zeile ${k}: export const wert${k} = ${k} * 2\n`.repeat(40), createdAt: at() })
    }
    if (out.length >= count) break
    out.push({
      role: 'assistant',
      content: `Erledigt für Auftrag **${k}**:\n\n- \`rechne${k}\` korrigiert\n- Test ergänzt :smile:\n\n\`\`\`ts\nexport function rechne${k}(a: number): number {\n  return a * ${k}\n}\n\`\`\`\n\nSiehe src/modul${k % 17}.ts.`,
      createdAt: at()
    })
  }
  return out
}
