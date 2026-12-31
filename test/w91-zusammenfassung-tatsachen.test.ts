// Welle 91 (Fahrplan Schritt 24, Teile 1 und 2): Nach dem Zusammenfassen stehen die geänderten Dateien, das letzte Prüfergebnis und die
// früheren Nachrichten des Benutzers sicher im Ergebnis - Forge rechnet sie aus dem Verlauf, das Modell muss sie nicht nennen.
// Nur erfundene Testdaten, Mock-Server statt Modell.
import { afterEach, describe, expect, it } from 'vitest'
import { SUMMARY_FILES_LABEL, SUMMARY_PREFIX, SUMMARY_USER_LABEL, SUMMARY_USER_MAX_EACH, SUMMARY_USER_MAX_TOTAL, SUMMARY_VERIFY_LABEL, WRITE_LOG_PREFIX, summarize } from '../src/core/context/compressor'
import type { ChatMessage, ToolCall } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

let srv: MockServer | null = null
afterEach(async () => {
  await srv?.close()
  srv = null
})
let t = 1
const user = (content: string): ChatMessage => ({ role: 'user', content, createdAt: t++ })
function runde(name: string, args: Record<string, unknown>, ausgabe: string, ok = true): ChatMessage[] {
  const call: ToolCall = { id: `c${t}`, name, arguments: args }
  return [{ role: 'assistant', content: '', toolCalls: [call], createdAt: t++ }, { role: 'tool', content: ausgabe, toolCallId: call.id, ok, createdAt: t++ }]
}
// Der Mock nennt weder Dateien noch das Prüfergebnis noch die Sätze des Benutzers
const MODELLTEXT = 'Ziel: die Aufgabe fortsetzen. Erledigte Schritte: einiges. Offene Schritte: der Rest. Nächster Schritt: weiter.'
const modell = (url: string) => ({ baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3' as const, contextWindow: 32_768, temperature: 0, maxTokens: 512 })
const SATZ = ['Baue eine Lagerliste mit Suche, aber ohne Datenbank.', 'Die Mengen bitte immer als ganze Zahl, nie mit Komma.', 'Nimm für die Farben nur Grau und Blau.']
const PFADE = ['src/lager.ts', 'src/suche.ts', 'src/menge.ts', 'src/farben.css', 'src/index.ts', 'test/lager.test.ts', 'README.md', 'src/alt/liste.ts']

function verlauf(): ChatMessage[] {
  const m: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, user(SATZ[0]!)]
  m.push({ role: 'user', content: `${WRITE_LOG_PREFIX}:\n- geschrieben: ${PFADE[7]} (120 Zeilen)`, createdAt: t++ })
  m.push(...runde('write_file', { path: PFADE[0], content: 'export const lager = []\n' }, `geschrieben: ${PFADE[0]} (1 Zeilen)`))
  m.push(...runde('edit_file', { path: PFADE[1], old_string: 'a', new_string: 'b' }, `geändert: ${PFADE[1]}`))
  m.push(...runde('verify', {}, 'VERIFY GRÜN: exit 0 in 800ms'))
  m.push({ role: 'assistant', content: '## Fertig\n- Lagerliste steht.', createdAt: t++ })
  m.push(user(`${SATZ[1]}\n\n[Harness] Nachricht während des Laufs – der Benutzer schreibt das, während du arbeitest. Der Auftrag läuft weiter.`))
  m.push(...runde('multi_edit', { path: PFADE[2], edits: [{ old_string: 'a', new_string: 'b' }] }, `geändert: ${PFADE[2]}`))
  m.push(...runde('edit_file', { path: 'src/gibt-es-nicht.ts', old_string: 'a', new_string: 'b' }, 'Datei nicht gefunden: src/gibt-es-nicht.ts', false))
  m.push(...runde('write_file', { path: PFADE[3], content: 'body { color: gray }\n' }, `geschrieben: ${PFADE[3]} (1 Zeilen)`))
  m.push({ role: 'assistant', content: '## Fertig\n- Mengen sind ganze Zahlen.', createdAt: t++ })
  m.push(user(SATZ[2]!))
  m.push(...runde('edit_file', { path: `./${PFADE[4]}`, old_string: 'a', new_string: 'b' }, `geändert: ${PFADE[4]}`))
  m.push(...runde('edit_file', { path: PFADE[5], old_string: 'a', new_string: 'b' }, `geändert: ${PFADE[5]}`))
  m.push(...runde('edit_file', { path: PFADE[0], old_string: 'c', new_string: 'd' }, `geändert: ${PFADE[0]}`))
  m.push(...runde('edit_file', { path: PFADE[6], old_string: 'a', new_string: 'b' }, `geändert: ${PFADE[6]}`))
  m.push(...runde('verify', {}, 'VERIFY ROT (exit 1)\nFAIL test/lager.test.ts > Menge ist ganzzahlig', false))
  // das behaltene Ende (6 Nachrichten): nur Lesen
  for (let i = 0; i < 3; i++) m.push(...runde('read_file', { path: `src/lesen${i}.ts` }, `src/lesen${i}.ts (Zeilen 1-2 von 2)\n1|a\n2|b`))
  return m
}

describe('Welle 91: Zusammenfassung – Tatsachen liefert Forge', () => {
  it('8 von 8 geänderten Dateien, „rot“ und 3 von 3 Sätzen des Benutzers stehen im Ergebnis, ohne dass das Modell sie nennt', async () => {
    srv = await startMockServer([{ content: MODELLTEXT }])
    const out = await summarize(verlauf(), modell(srv.url), undefined, { task: SATZ[2]! })
    expect(srv.requests.length).toBe(1)
    const s = out[1]!.content
    expect(s.startsWith(SUMMARY_PREFIX)).toBe(true)
    expect(s).toContain(MODELLTEXT)
    const dateien = s.slice(s.indexOf(SUMMARY_FILES_LABEL)).split('\n\n')[0]!.split('\n').slice(1)
    expect(PFADE.filter((p) => dateien.includes(`- ${p}`)).length).toBe(8)
    expect(dateien.length).toBe(8) // jede Datei einmal, der Fehlschlag fehlt
    expect(s).toContain(`${SUMMARY_VERIFY_LABEL} rot – VERIFY ROT (exit 1)`)
    expect(SATZ.filter((x) => s.includes(x)).length).toBe(3)
    // wörtlich, ohne den angehängten Harness-Hinweis
    const worte = s.slice(s.indexOf(SUMMARY_USER_LABEL))
    expect(worte).toContain(`» ${SATZ[0]}`)
    expect(worte).toContain(`» ${SATZ[1]}`)
    expect(worte).not.toContain('[Harness]')
    expect(worte).not.toContain(SATZ[2]!) // der laufende Auftrag steht schon oben unter „Auftrag (wörtlich)“
    // das Ende des Verlaufs bleibt, wie es war
    expect(out.length).toBe(1 + 1 + 6)
  })

  it('ein zweites Zusammenfassen trägt Dateien, Prüfung und Sätze weiter', async () => {
    srv = await startMockServer([{ content: MODELLTEXT }, { content: MODELLTEXT }])
    const eins = await summarize(verlauf(), modell(srv.url), undefined, { task: SATZ[2]! })
    const weiter = [...eins, ...runde('write_file', { path: 'src/neu.ts', content: 'export {}\n' }, 'geschrieben: src/neu.ts (1 Zeilen)')]
    for (let i = 0; i < 3; i++) weiter.push(...runde('read_file', { path: `src/spaet${i}.ts` }, `src/spaet${i}.ts (Zeilen 1-2 von 2)\n1|a\n2|b`))
    const zwei = await summarize(weiter, modell(srv.url), undefined, { task: SATZ[2]! })
    const s = zwei[1]!.content
    for (const p of [...PFADE, 'src/neu.ts']) expect(s).toContain(`- ${p}`)
    expect(s.split(SUMMARY_FILES_LABEL).length).toBe(2) // die Liste steht einmal da
    expect(s).toContain(`${SUMMARY_VERIFY_LABEL} rot – VERIFY ROT (exit 1) – danach wurden noch Dateien geändert`)
    expect(s).toContain(`» ${SATZ[0]}`)
    expect(s).toContain(`» ${SATZ[1]}`)
    expect(s.split(SUMMARY_USER_LABEL).length).toBe(2)
  })

  it('Obergrenzen: je Nachricht 1.500, zusammen 6.000 Zeichen – die neuesten bleiben', async () => {
    srv = await startMockServer([{ content: MODELLTEXT }])
    const m: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }]
    for (let i = 0; i < 8; i++) m.push(user(`Wunsch ${i}: ${'sehr langer erfundener Text '.repeat(100)}`), { role: 'assistant', content: `Antwort ${i}`, createdAt: t++ })
    for (let i = 0; i < 3; i++) m.push(...runde('read_file', { path: `src/l${i}.ts` }, `src/l${i}.ts (Zeilen 1-1 von 1)\n1|a`))
    const out = await summarize(m, modell(srv.url), undefined, { task: 'Der laufende Auftrag.' })
    const worte = out[1]!.content.slice(out[1]!.content.indexOf(SUMMARY_USER_LABEL) + SUMMARY_USER_LABEL.length)
    const teile = worte.split('\n» ').slice(1)
    expect(teile.length).toBeGreaterThanOrEqual(3)
    expect(teile.every((x) => x.length <= SUMMARY_USER_MAX_EACH + 2)).toBe(true)
    expect(worte.length).toBeLessThanOrEqual(SUMMARY_USER_MAX_TOTAL + 200)
    expect(teile.at(-1)!.startsWith('Wunsch 7:')).toBe(true)
    expect(worte).not.toContain('Wunsch 0:')
    expect(worte).toContain('ältere')
  })

  it('ohne Änderungen, Prüfung und frühere Nachrichten bleibt die Zusammenfassung wie bisher', async () => {
    srv = await startMockServer([{ content: MODELLTEXT }])
    const m: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, user('Erkläre das Projekt.')]
    for (let i = 0; i < 5; i++) m.push(...runde('read_file', { path: `src/l${i}.ts` }, `src/l${i}.ts (Zeilen 1-1 von 1)\n1|a`))
    const out = await summarize(m, modell(srv.url))
    expect(out[1]!.content).toBe(`${SUMMARY_PREFIX}\nAuftrag (wörtlich):\nErkläre das Projekt.\n\n${MODELLTEXT}`)
  })
})
