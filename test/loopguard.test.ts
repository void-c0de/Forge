// Welle 8 (CORE-A): Schleifen-Waechter - identisches Lesen abfangen (reread), Lese-Budget (read_budget)
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_LOOP_PREFIX, HARNESS_REREAD_NOTE } from '@core/index'
import { readKey, isShortenedToolOutput, readBudgetNote } from '@core/agent'
import type { RunEvent, RunOptions, ChatMessage } from '@core/types'

let srv: MockServer
let cwd: string
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-loopguard-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
  await writeFile(join(cwd, 'b.txt'), 'b1\nb2\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

const GREEN = `node -e "process.exit(0)"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `lg-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Aufgabe.',
    maxToolRounds: 30,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 40,
    verifyCommand: GREEN,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: over.model?.contextWindow ?? 98304, temperature: 0, maxTokens: 512 }
  }
  await agent.startRun(opts, (e) => events.push(e))
  return events
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
const guards = (ev: RunEvent[]) => ev.filter((e) => e.type === 'loop_guard') as Extract<RunEvent, { type: 'loop_guard' }>[]
const rf = (args: Record<string, unknown>) => ({ toolCalls: [{ name: 'read_file', arguments: args }] })

describe('Schleifen-Waechter reread', () => {
  it('identisches read_file wird nicht erneut ausgefuehrt: Kurzantwort + loop_guard-Event', async () => {
    const ev = await run([rf({ path: 'a.txt' }), rf({ path: 'a.txt' }), { content: '## Fertig' }])
    const [first, second] = toolMsgs(ev)
    expect(first.content).toContain('a.txt (Zeilen 1-2 von 2)')
    expect(second.content).toBe(HARNESS_REREAD_NOTE)
    expect(second.ok).toBe(true)
    expect(guards(ev).map((g) => g.kind)).toEqual(['reread'])
    expect(guards(ev)[0].detail).toContain('a.txt')
    // Verlauf bleibt gueltig: assistant mit tool_call -> tool-Nachricht, Modell bekommt die Kurzantwort
    const last = srv.requests.at(-1)!.body.messages!
    expect(last.at(-1)).toMatchObject({ role: 'tool', content: HARNESS_REREAD_NOTE })
    expect(doneEv(ev).status).toBe('success')
  })

  it('anderer Zeilenbereich oder andere Datei ist kein reread', async () => {
    const ev = await run([rf({ path: 'a.txt' }), rf({ path: 'a.txt', start_line: 2 }), rf({ path: 'b.txt' }), { content: '## Fertig' }])
    expect(guards(ev)).toHaveLength(0)
    expect(toolMsgs(ev).every((m) => m.content !== HARNESS_REREAD_NOTE)).toBe(true)
  })

  it('geaenderte Datei darf erneut gelesen werden', async () => {
    const ev = await run([
      rf({ path: 'a.txt' }),
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] },
      rf({ path: 'a.txt' }),
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ])
    expect(guards(ev)).toHaveLength(0)
    const reads = toolMsgs(ev).filter((m) => m.toolName === 'read_file')
    expect(reads).toHaveLength(2)
    expect(reads[1].content).toContain('a.txt (Zeilen 1-3 von 3)')
    expect(reads[1].content).toContain('drei')
  })

  it('grep/list_files mit identischen Argumenten werden ebenfalls abgefangen', async () => {
    const lf = { toolCalls: [{ name: 'list_files', arguments: { pattern: '**/*.txt' } }] }
    const ev = await run([lf, lf, { content: '## Fertig' }])
    expect(guards(ev).map((g) => g.kind)).toEqual(['reread'])
    expect(toolMsgs(ev)[1].content).toBe(HARNESS_REREAD_NOTE)
  })

  it('nach Kompression (Ausgabe gekuerzt) ist dieselbe Lesung wieder erlaubt', async () => {
    await writeFile(join(cwd, 'big.txt'), Array.from({ length: 300 }, (_, i) => `zeile ${i} ${'x'.repeat(40)}`).join('\n') + '\n')
    // Welle 27: ueberlappende Bereiche derselben Datei kaemen als Verweis (Bereichs-Dedup) - darum fuellen andere Dateien den Verlauf
    for (const f of ['f1', 'f2', 'f3', 'f4']) await writeFile(join(cwd, `${f}.txt`), Array.from({ length: 300 }, (_, i) => `${f} ${i} ${'x'.repeat(40)}`).join('\n') + '\n')
    // Welle 9 Lese-Diaet: ohne Bereich kaeme bei 300 Zeilen nur der Umriss, daher expliziter Bereich 1-200.
    // Runde 0 liest big.txt komplett; vier andere Lesungen fuellen den Verlauf, bis die Kompression Runde 0 kuerzt;
    // danach darf big.txt (identische Argumente) erneut gelesen werden.
    // Welle 21: Fenster 21000 statt 20000 - die Tool-Liste ist um ask_user laenger (Praefix), die Kompression soll wie vorher greifen
    const ev = await run(
      [rf({ path: 'big.txt', start_line: 1, end_line: 200 }), rf({ path: 'f1.txt', end_line: 200 }), rf({ path: 'f2.txt', end_line: 210 }), rf({ path: 'f3.txt', end_line: 220 }), rf({ path: 'f4.txt', end_line: 230 }), rf({ path: 'big.txt', start_line: 1, end_line: 200 }), { content: '## Fertig' }],
      { compressThresholdPct: 40, model: { baseUrl: '', apiKey: 'local', model: 'm', contextWindow: 21000, temperature: 0, maxTokens: 512 } }
    )
    expect(ev.some((e) => e.type === 'compressed')).toBe(true)
    const reads = toolMsgs(ev).filter((m) => m.toolName === 'read_file')
    expect(reads).toHaveLength(6)
    expect(reads[5].content).not.toBe(HARNESS_REREAD_NOTE)
    expect(reads[5].content).toContain('big.txt (Zeilen 1-200 von 300)')
    expect(reads[5].content).not.toContain('unverändert') // gekuerzte Erstlesung zaehlt nicht als im Kontext
    expect(reads[5].content).toContain('zeile 199')
    expect(guards(ev).filter((g) => g.kind === 'reread')).toHaveLength(0)
  })

  it('loopGuard aus: identisches Lesen wird normal ausgefuehrt', async () => {
    const ev = await run([rf({ path: 'a.txt' }), rf({ path: 'a.txt' }), { content: '## Fertig' }], { loopGuard: false, readBudget: 1 })
    expect(guards(ev)).toHaveLength(0)
    expect(toolMsgs(ev)[1].content).toContain('a.txt (Zeilen 1-2 von 2)')
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_LOOP_PREFIX))).toBe(false)
  })
})

describe('Schleifen-Waechter read_budget', () => {
  it('nach N Lesungen ohne Aenderung: Harness-Hinweis + Event, Zaehler nach write zurueck', async () => {
    const ev = await run(
      [
        rf({ path: 'a.txt' }),
        rf({ path: 'b.txt' }),
        rf({ path: 'a.txt', start_line: 2 }), // 3. Lesung -> Hinweis
        { toolCalls: [{ name: 'write_file', arguments: { path: 'c.txt', content: 'c' } }] }, // Zaehler 0
        rf({ path: 'b.txt', start_line: 2 }),
        rf({ path: 'c.txt' }),
        { toolCalls: [{ name: 'verify', arguments: {} }] },
        { content: '## Fertig' }
      ],
      { readBudget: 3 }
    )
    const notes = userMsgs(ev).filter((c) => c.startsWith(HARNESS_LOOP_PREFIX))
    expect(notes).toEqual([readBudgetNote(3)])
    expect(notes[0]).toContain('3 Lesevorgänge ohne Änderung')
    expect(notes[0]).toContain('Schreibe jetzt')
    expect(guards(ev).map((g) => g.kind)).toEqual(['read_budget'])
    // Der Hinweis steht hinter der Tool-Runde, vor dem naechsten Request (Welle 20: an die letzte tool-Nachricht angehaengt)
    const req = srv.requests.find((r) => JSON.stringify(r.body.messages).includes('Lesevorgänge ohne Änderung'))!
    expect(req.body.messages!.at(-1)).toMatchObject({ role: 'tool' })
    expect(String(req.body.messages!.at(-1)!.content)).toContain('\n\n[Harness]')
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('abgefangene reread-Lesungen zaehlen mit; Hinweis hoechstens alle N Lesungen', async () => {
    const ev = await run([rf({ path: 'a.txt' }), rf({ path: 'a.txt' }), rf({ path: 'a.txt' }), rf({ path: 'a.txt' }), { content: '## Fertig' }], { readBudget: 2 })
    const notes = userMsgs(ev).filter((c) => c.startsWith(HARNESS_LOOP_PREFIX))
    expect(notes).toHaveLength(2)
    expect(guards(ev).filter((g) => g.kind === 'read_budget')).toHaveLength(2)
  })

  it('readBudget 0 und Plan-Modus: kein Budget-Hinweis', async () => {
    const script = () => [rf({ path: 'a.txt' }), rf({ path: 'b.txt' }), rf({ path: 'a.txt', start_line: 2 }), { content: 'Plan.' }]
    const ev1 = await run(script(), { readBudget: 0 })
    expect(userMsgs(ev1).some((c) => c.startsWith(HARNESS_LOOP_PREFIX))).toBe(false)
    await srv.close()
    const ev2 = await run(script(), { mode: 'plan', readBudget: 2 })
    expect(userMsgs(ev2).some((c) => c.startsWith(HARNESS_LOOP_PREFIX))).toBe(false)
    expect(guards(ev2)).toHaveLength(0)
  })

  it('Systemprompt nennt die outline/grep-Reihenfolge; das Lese-Budget steht seit Welle 85 nicht mehr darin (es wirkt als Hinweis nach N Lesungen)', async () => {
    await run([{ content: 'ok' }], { readBudget: 5 })
    const sys = String((srv.requests[0].body.messages![0] as { content: string }).content)
    expect(sys).not.toContain('Lesevorgänge')
    expect(sys).toContain('Finde die Stelle mit outline oder grep und lies dann nur diesen Bereich.')
  })
})

describe('Hilfsfunktionen', () => {
  it('readKey ist unabhaengig von der Reihenfolge der Argumente', () => {
    expect(readKey('read_file', { path: 'a', start_line: 1 })).toBe(readKey('read_file', { start_line: 1, path: 'a' }))
    expect(readKey('read_file', { path: 'a' })).not.toBe(readKey('grep', { path: 'a' }))
  })
  it('isShortenedToolOutput erkennt beide Kompressions-Praefixe', () => {
    expect(isShortenedToolOutput('[Ausgabe entfernt – 3 Zeilen, ok]')).toBe(true)
    expect(isShortenedToolOutput('[Ausgabe gekürzt – a.ts Zeilen 1-9 von 9]\nUmriss:')).toBe(true)
    expect(isShortenedToolOutput('a.txt (Zeilen 1-2 von 2)')).toBe(false)
  })
})
