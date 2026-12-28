// Welle 74: Antwortet das Modell nach einem Werkzeug normal, aber ohne „## Fertig“, stoesst Forge es unsichtbar an. Kommt darauf dieselbe
// Antwort, gilt sie: Der Lauf endet, und im Chat steht sie genau einmal (vorher bis zu viermal). Nur Server-Attrappe, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { imKernGleich, Nachsprechen, nichtsNeues } from '@core/wiederholung'
import type { ChatMessage, RunEvent, RunOptions } from '@core/types'
import { buildItems } from '../src/renderer/src/components/ChatView'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w74-wieder-')); await writeFile(join(cwd, 'a.txt'), 'eins\n') })
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

async function lauf(script: MockTurn[], x: Partial<RunOptions> = {}): Promise<{ ev: RunEvent[]; verlauf: ChatMessage[]; sichtbar: string[] }> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await new ForgeAgent().startRun({
    runId: `w74w-${++n}`, sessionId: 's', cwd, mode: 'auto', messages: [], userInput: 'Lies a.txt und ergänze, was fehlt.', maxToolRounds: 12, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90,
    autoLearn: false, projectMemory: false, model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }, ...x
  }, (e) => ev.push(e))
  const verlauf = ev.flatMap((e) => (e.type === 'message' ? [e.message] : e.type === 'tool_result' ? [{ role: 'tool' as const, content: e.output, toolCallId: e.callId, createdAt: 1 }] : []))
  return { ev, verlauf, sichtbar: buildItems(verlauf).filter((i) => i.msg.role === 'assistant' && i.msg.content.trim()).map((i) => i.msg.content) }
}
const lies: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
const anstoesse = (ev: RunEvent[]): number => ev.filter((e) => e.type === 'loop_guard' && e.kind === 'nudge').length
const strom = (ev: RunEvent[]): string => ev.flatMap((e) => (e.type === 'token' && e.channel === 'content' ? [e.text] : [])).join('')
const A = 'In a.txt steht nur eine Zeile: **eins**. Es fehlt nichts.'

describe('dieselbe Antwort nach dem Anstoss', () => {
  it('beendet den Lauf, steht nur einmal im Chat und laeuft nicht noch einmal ueber den Schirm', async () => {
    const r = await lauf([lies, { content: A }, { content: A }, { content: A }, { content: A }])
    expect(anstoesse(r.ev)).toBe(1)
    expect(srv!.requests).toHaveLength(3)
    expect(r.sichtbar).toEqual([A])
    expect(strom(r.ev)).toBe(A)
    const ende = r.ev.find((e) => e.type === 'done')
    expect(ende).toMatchObject({ finalMessage: A })
  })
  it('auch mit anderer Auszeichnung oder nur dem Anfang davon', async () => {
    const r = await lauf([lies, { content: A }, { content: '## Fertig\nIn a.txt steht nur eine Zeile: eins. Es fehlt nichts!' }])
    expect(r.sichtbar).toEqual([A])
    expect(strom(r.ev)).toBe(A)
  })
  it('im Verlauf fuers Modell bleibt alles stehen: angehaengt, nichts umgeschrieben', async () => {
    const r = await lauf([lies, { content: A }, { content: A }])
    await srv!.close()
    await lauf([{ content: '## Fertig\n- Ergebnis: ok' }], { messages: r.verlauf, userInput: 'danke' })
    const gesendet = (srv!.requests[0]!.body as { messages: { role: string; content: string }[] }).messages.filter((m) => m.role === 'assistant' && m.content)
    expect(gesendet.map((m) => m.content)).toEqual([A, A])
  })
  it('nach einer Aenderung laeuft trotzdem die Pruefung, ihr Schritt ist zu sehen', async () => {
    const r = await lauf([{ toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'zwei\n' } }] }, { content: 'b.txt ist angelegt.' }, { content: 'b.txt ist angelegt.' }], { verifyCommand: 'node -e "process.exit(0)"' })
    expect(r.ev.some((e) => e.type === 'verify_result' && e.ok)).toBe(true)
    expect(r.sichtbar).toEqual(['b.txt ist angelegt.'])
    expect(buildItems(r.verlauf).some((i) => i.msg.toolCalls?.some((c) => c.name === 'verify'))).toBe(true)
  })
  it('sagt die zweite Antwort etwas Neues, bleibt sie stehen; fast gleiche beenden den Lauf', async () => {
    const B = 'In a.txt steht nur eine Zeile: **eins**. Es fehlt also wirklich nichts.'
    const r = await lauf([lies, { content: A }, { content: B }, { content: A }])
    expect(anstoesse(r.ev)).toBe(1)
    expect(r.sichtbar).toEqual([A, B])
  })
  it('ein Auftrag, zu dem noch gar nichts getan wurde, bekommt weiter bis zu drei Anstoesse - ohne Wiederholung im Chat', async () => {
    const r = await lauf([{ content: 'Das klingt machbar.' }, { content: 'Das klingt machbar.' }, { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\n' } }] }, { content: '## Fertig\n- Geändert: a.txt\n- Ergebnis: ok' }])
    expect(anstoesse(r.ev)).toBe(2)
    expect(r.sichtbar.filter((x) => x.startsWith('Das klingt'))).toHaveLength(1)
  })
  it('angekuendigte Arbeit wird weiter angestossen, eine Wiederholung davon aber nicht gezeigt', async () => {
    const W = 'Ich werde die Datei jetzt ergänzen.'
    const r = await lauf([lies, { content: W }, { content: W }, { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\n' } }] }, { content: '## Fertig\n- Geändert: a.txt\n- Ergebnis: ok' }])
    expect(anstoesse(r.ev)).toBe(2)
    expect(r.sichtbar).toEqual([W, '## Fertig\n- Geändert: a.txt\n- Ergebnis: ok'])
  })
})

it('Vergleich: Zahlen und Verneinung zaehlen als Unterschied', () => {
  expect(nichtsNeues('Es fehlt nichts!', A)).toBe(true)
  expect(nichtsNeues('', A)).toBe(false)
  expect(imKernGleich('Die Datei hat 41 Zeilen und ist in Ordnung.', 'Die Datei hat 42 Zeilen und ist in Ordnung.')).toBe(false)
  expect(nichtsNeues('Die Tests sind nicht grün.', 'Die Tests sind grün.')).toBe(false)
})
it('Strom: was abweicht, kommt vollstaendig', () => {
  const s = new Nachsprechen('Alles gut so.')
  expect(['Al', 'les gu', 't, ', 'aber b.txt', ' fehlt'].map((t) => s.push(t)).join('')).toBe('Alles gut, aber b.txt fehlt')
})
