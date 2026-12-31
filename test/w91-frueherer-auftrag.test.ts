// Welle 91 (Gegenprobe Schritt 24): Der Auftrag eines früheren Laufs steht nach dem ersten Zusammenfassen nur noch unter „Auftrag
// (wörtlich)“. Kommt später ein neuer Auftrag und wird wieder zusammengefasst, darf der alte nicht verschwinden: sein erster Absatz
// zieht zu den früheren Nachrichten des Benutzers um. Nur erfundene Testdaten, Mock-Server statt Modell.
import { afterEach, describe, expect, it } from 'vitest'
import { SUMMARY_PREFIX, SUMMARY_TASK_LABEL, SUMMARY_USER_LABEL, summarize } from '../src/core/context/compressor'
import type { ChatMessage, ToolCall } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

let srv: MockServer | null = null
afterEach(async () => {
  await srv?.close()
  srv = null
})
let t = 1
const user = (content: string): ChatMessage => ({ role: 'user', content, createdAt: t++ })
function lesen(n: number): ChatMessage[] {
  return Array.from({ length: n }, (_, i) => {
    const call: ToolCall = { id: `c${t}`, name: 'read_file', arguments: { path: `src/l${i}.ts` } }
    return [{ role: 'assistant' as const, content: '', toolCalls: [call], createdAt: t++ }, { role: 'tool' as const, content: `src/l${i}.ts (Zeilen 1-1 von 1)\n1|a`, toolCallId: call.id, ok: true, createdAt: t++ }]
  }).flat()
}
// Der Mock nennt keinen Auftrag
const MODELLTEXT = 'Ziel: die Aufgabe fortsetzen. Erledigte Schritte: einiges. Offene Schritte: der Rest. Nächster Schritt: weiter.'
const modell = (url: string) => ({ baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3' as const, contextWindow: 32_768, temperature: 0, maxTokens: 512 })
const EINS = 'Baue eine Lagerliste mit Suche, aber ohne Datenbank.'
const ZWEI = 'Jetzt die Farben: nur Grau und Blau.'
const DREI = 'Und eine Druckansicht dazu.'

describe('Welle 91: früherer Auftrag überlebt das nächste Zusammenfassen', () => {
  it('neuer Auftrag im nächsten Lauf: der alte steht weiter wörtlich da, auch nach dem dritten Mal', async () => {
    srv = await startMockServer([{ content: MODELLTEXT }, { content: MODELLTEXT }, { content: MODELLTEXT }])
    const sys: ChatMessage = { role: 'system', content: 'sys', createdAt: 0 }
    const eins = await summarize([sys, user(EINS), ...lesen(6)], modell(srv.url), undefined, { task: EINS })
    expect(eins[1]!.content.startsWith(`${SUMMARY_PREFIX}\n${SUMMARY_TASK_LABEL}\n${EINS}\n\n`)).toBe(true)
    const zwei = await summarize([...eins, user(ZWEI), ...lesen(6)], modell(srv.url), undefined, { task: ZWEI })
    const s = zwei[1]!.content
    expect(s.startsWith(`${SUMMARY_PREFIX}\n${SUMMARY_TASK_LABEL}\n${ZWEI}\n\n`)).toBe(true)
    expect(s.slice(s.indexOf(SUMMARY_USER_LABEL))).toContain(`» Früherer Auftrag (erster Absatz): ${EINS}`)
    const drei = await summarize([...zwei, user(DREI), ...lesen(6)], modell(srv.url), undefined, { task: DREI })
    const worte = drei[1]!.content.slice(drei[1]!.content.indexOf(SUMMARY_USER_LABEL))
    expect(worte).toContain(`» Früherer Auftrag (erster Absatz): ${EINS}`)
    expect(worte).toContain(`» Früherer Auftrag (erster Absatz): ${ZWEI}`)
    expect(worte.split(EINS).length).toBe(2) // jeder einmal
  })

  it('derselbe Auftrag (zweites Kürzen im selben Lauf, auch mit dazugekommenen Wünschen) steht nicht doppelt da', async () => {
    srv = await startMockServer([{ content: MODELLTEXT }, { content: MODELLTEXT }])
    const sys: ChatMessage = { role: 'system', content: 'sys', createdAt: 0 }
    const eins = await summarize([sys, user(EINS), ...lesen(6)], modell(srv.url), undefined, { task: EINS })
    const zwei = await summarize([...eins, ...lesen(6)], modell(srv.url), undefined, { task: `${EINS}\n\n(Dazugekommene Wünsche des Benutzers, gehören zur Aufgabe: mit Druckansicht.)` })
    expect(zwei[1]!.content).not.toContain('Früherer Auftrag')
    expect(zwei[1]!.content).not.toContain(SUMMARY_USER_LABEL)
  })
})
