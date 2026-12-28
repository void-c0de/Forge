// Welle 27 Teil C (Punkte 8-13): Kontext-Wachstum durch Lesen - Bereichs-Dedup, edit_file-Ausschnitt, Lese-Zaehler, grep -C,
// kleinere Standardbereiche, Systemprompt-Regel. Nur erfundene Testdateien.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { READ_DEFAULT_LINES, READ_MAX_LINES } from '@core/tools/read_file'
import { RUN_COMMAND_MAX_CHARS, trimOutput, MAX_OUTPUT_CHARS } from '@core/tools/output'
import { ReadLedger, toolOutputInContext, READ_HINT_AT, READ_OUTLINE_AT, GREP_LINES_PER_READ } from '@core/context/read-ledger'
import { dropToolOutputs, readFileOutline } from '@core/context/compressor'
import { estimateTokens } from '@core/context/tokens'
import { buildSystemPrompt } from '@core/prompts/system'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w27-'))
})
afterEach(async () => rm(cwd, { recursive: true, force: true }))

/** Erfundene JS-Datei: alle 30 Zeilen eine Funktion, dazwischen Rechenzeilen. */
function bigFile(n: number): string {
  return Array.from({ length: n }, (_, i) => (i % 30 === 0 ? `function teil${i}(a, b) {` : i % 30 === 29 ? '}' : `  const w${i} = a * ${i} + b // Schritt ${i}`)).join('\n') + '\n'
}

/** Verlauf wie im Agenten: je Aufruf assistant(tool_call) + tool-Nachricht; Lese-Buch prueft gegen diesen Verlauf. */
class Sim {
  messages: ChatMessage[] = []
  step = 0
  ledger: ReadLedger | undefined
  ctx: ToolContext
  constructor(withLedger = true) {
    this.ledger = withLedger ? new ReadLedger() : undefined
    this.ledger?.setContextCheck((id) => toolOutputInContext(this.messages, id))
    this.ctx = { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger: this.ledger }
  }
  async call(name: string, args: Record<string, unknown>): Promise<string> {
    const id = `c${++this.step}`
    if (this.ledger) this.ledger.current = { callId: id, step: this.step }
    this.messages.push({ role: 'assistant', content: '', toolCalls: [{ id, name, arguments: args }], createdAt: 0 })
    const r = await dispatchTool(name, args, this.ctx)
    if (this.ledger) this.ledger.current = null
    this.messages.push({ role: 'tool', content: r.output, toolCallId: id, toolName: name, ok: r.ok, createdAt: 0 })
    return r.output
  }
}
const numbered = (out: string): number[] => out.split('\n').flatMap((l) => (/^(\d+)\|/.exec(l) ? [Number(/^(\d+)\|/.exec(l)![1])] : []))

describe('Punkt 8: Bereichs-Dedup in read_file', () => {
  it('unveraenderter Bereich -> kurze Notiz mit Schritt, Kopf und hash bleiben', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim()
    const a = await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 })
    expect(numbered(a)).toHaveLength(50)
    const b = await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 })
    expect(b).toContain('gross.js (Zeilen 1-50 von 400)')
    expect(b).toMatch(/hash\(1-50\)=[0-9a-f]{8}/)
    expect(b).toContain('Zeilen 1-50 unverändert seit Schritt 1 (siehe dort).')
    expect(numbered(b)).toHaveLength(0)
    expect(b.length).toBeLessThan(a.length / 10)
  })

  it('Teilueberlappung -> nur die fehlenden Zeilen', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim()
    await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 })
    const b = await s.call('read_file', { path: 'gross.js', start_line: 30, end_line: 90 })
    expect(b).toContain('[Zeilen 30-50 unverändert seit Schritt 1 (siehe dort)]')
    expect(numbered(b)).toEqual(Array.from({ length: 40 }, (_, i) => 51 + i))
    // geaenderte Zeile mitten im bekannten Bereich wird geliefert (Inhalt zaehlt, nicht nur die Nummer)
    const text = (await readFile(join(cwd, 'gross.js'), 'utf8')).split('\n')
    text[69] = '  const geaendert = 1'
    await writeFile(join(cwd, 'gross.js'), text.join('\n'))
    const c = await s.call('read_file', { path: 'gross.js', start_line: 60, end_line: 80 })
    expect(c).toContain('70|  const geaendert = 1') // Datei unbemerkt geaendert -> Buch verworfen, alles neu
    expect(numbered(c)).toHaveLength(21)
  })

  it('Dedup nach Edit an anderer Stelle: Verschiebung erkannt, Notiz nennt die alten Nummern', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim()
    await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 20 })
    await s.call('read_file', { path: 'gross.js', start_line: 100, end_line: 150 })
    const e = await s.call('edit_file', { path: 'gross.js', start_line: 10, end_line: 10, new_content: 'neu A\nneu B\nneu C' })
    expect(e).toContain('bearbeitet: gross.js (Zeilen 10-10: 1 entfernt, 3 eingefuegt; jetzt 402 Zeilen)')
    expect(e).toContain('Zeilen ab 13 (vorher ab 11) um +2 verschoben.')
    const b = await s.call('read_file', { path: 'gross.js', start_line: 102, end_line: 152 })
    expect(b).toContain('Zeilen 102-152 unverändert seit Schritt 2 (siehe dort – dort als Zeilen 100-150, seitdem um +2 verschoben).')
    expect(numbered(b)).toHaveLength(0)
  })

  it('nach Kompression (dropToolOutputs) gilt der Bereich nicht mehr als im Kontext', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim()
    await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 })
    await s.call('read_file', { path: 'gross.js', start_line: 200, end_line: 210 })
    s.messages = dropToolOutputs(s.messages, 1)
    expect(s.messages[1].content.startsWith('[Ausgabe gekürzt')).toBe(true)
    const b = await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 })
    expect(b).not.toContain('unverändert')
    expect(numbered(b)).toHaveLength(50)
    // zusammengefasst (Nachricht fehlt ganz) ebenso
    s.messages = s.messages.slice(-2).slice(1) // nur die letzte tool-Nachricht bleibt
    expect(toolOutputInContext(s.messages, 'c1')).toBe(false)
    expect(toolOutputInContext(s.messages, 'c3')).toBe(true)
  })

  it('Dedup-Ausgabe bleibt fuer die Kompression lesbar (Umriss aus den gelieferten Zeilen)', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim()
    await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 40 })
    const b = await s.call('read_file', { path: 'gross.js', start_line: 20, end_line: 100 })
    const o = readFileOutline(b)!
    expect(o).toContain('gross.js Zeilen 20-100 von 400')
    expect(o).toContain('teil60')
  })

  it('ohne Lese-Buch (loopGuard aus / alter Vertrag) liefert read_file alles', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim(false)
    await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 })
    expect(numbered(await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 50 }))).toHaveLength(50)
  })
})

describe('Punkt 9: edit_file liefert den Ausschnitt', () => {
  it('neue Zeilen +-3 im NNN|-Format mit hash; zaehlt fuer den Dedup als im Verlauf', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const s = new Sim()
    await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 30 })
    const e = await s.call('edit_file', { path: 'gross.js', start_line: 10, end_line: 11, new_content: 'x1\nx2\nx3' })
    expect(numbered(e)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15])
    expect(e).toContain('10|x1')
    expect(e).toContain('12|x3')
    expect(e).toMatch(/hash\(7-15\)=[0-9a-f]{8}/)
    expect(e).toContain('Zeilen ab 13 (vorher ab 12) um +1 verschoben.')
    const b = await s.call('read_file', { path: 'gross.js', start_line: 7, end_line: 15 })
    expect(b).toContain('Zeilen 7-15 unverändert seit Schritt 2 (siehe dort).')
    // Folge-Edit ohne erneutes Lesen geht (Lesespeicher aktuell)
    const e2 = await s.call('edit_file', { path: 'gross.js', start_line: 12, end_line: 12, new_content: 'x3b' })
    expect(e2).toContain('12|x3b')
    expect(e2).not.toContain('verschoben')
    // dropToolOutputs behandelt die neue Ausgabe als ok-Ausgabe (kein falscher Umriss)
    const cut = dropToolOutputs(s.messages, 1)
    expect(cut.find((m) => m.toolCallId === 'c2')!.content).toMatch(/^\[Ausgabe entfernt – \d+ Zeilen, ok\]$/)
  })

  it('Loeschen am Dateiende und grosse Einfuegung (nur Raender)', async () => {
    await writeFile(join(cwd, 'k.txt'), 'a\nb\nc\nd\n')
    const s = new Sim()
    await s.call('read_file', { path: 'k.txt' })
    const e = await s.call('edit_file', { path: 'k.txt', start_line: 4, end_line: 4, new_content: '' })
    expect(e).not.toContain('verschoben')
    expect(numbered(e)).toEqual([1, 2, 3])
    const big = Array.from({ length: 100 }, (_, i) => `neu ${i}`).join('\n')
    const e2 = await s.call('edit_file', { path: 'k.txt', start_line: 2, end_line: 2, new_content: big })
    expect(e2).toContain('… (Zeilen 5-98 wie in new_content)')
    expect(numbered(e2).length).toBeLessThan(15)
  })
})

describe('Punkt 10: Lese-Zaehler je Datei', () => {
  it('ab 4 Hinweis, ab 8 nur Umriss + geaenderte Zeilen; kleiner Bereich bleibt lesbar; kein Reset durch Aenderung', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(1500))
    const s = new Sim()
    const outs: string[] = []
    for (let i = 0; i < 3; i++) outs.push(await s.call('read_file', { path: 'gross.js', start_line: 1 + i * 130, end_line: 120 + i * 130 }))
    expect(outs.every((o) => !o.includes('[Harness] Hinweis'))).toBe(true)
    await s.call('edit_file', { path: 'gross.js', start_line: 700, end_line: 700, new_content: 'geaendert 700' }) // kein Reset
    const four = await s.call('read_file', { path: 'gross.js', start_line: 400, end_line: 519 })
    expect(four).toContain(`[Harness] Hinweis: gross.js hast du in diesem Lauf schon ${READ_HINT_AT}-mal gelesen.`)
    for (let i = 5; i < READ_OUTLINE_AT; i++) await s.call('read_file', { path: 'gross.js', start_line: 400 + i * 120, end_line: 519 + i * 120 })
    // Aenderung nach dem letzten Lesen, Ausschnitt danach durch Kompression weg -> muss in der Lese-Grenze erscheinen
    await s.call('edit_file', { path: 'gross.js', start_line: 1300, end_line: 1300, new_content: 'geaendert 1300' })
    s.messages = s.messages.map((m) => (m.toolCallId === `c${s.step}` ? { ...m, content: '[Ausgabe entfernt – 9 Zeilen, ok]' } : m))
    const eight = await s.call('read_file', { path: 'gross.js', start_line: 1250, end_line: 1369 })
    expect(eight).toContain(`gross.js: ${READ_OUTLINE_AT}. Lesung in diesem Lauf – nur Umriss und geänderte Zeilen`)
    expect(eight).toContain('Umriss:')
    expect(eight).toContain('teil0')
    expect(eight).toContain('Seit dem letzten Lesen geändert:')
    expect(numbered(eight.slice(eight.indexOf('Seit dem letzten Lesen geändert:')))).toEqual([1300])
    expect(eight).toContain('lies gezielt höchstens 40 Zeilen')
    // naechste grosse Lesung: Umriss nur noch als Verweis
    const nine = await s.call('read_file', { path: 'gross.js', start_line: 1, end_line: 200 })
    expect(nine).toContain(`Umriss: steht schon im Verlauf (Schritt ${s.step - 1}).`)
    expect(nine).toContain('nichts geändert')
    // kleiner Bereich wird weiter geliefert
    const small = await s.call('read_file', { path: 'gross.js', start_line: 1400, end_line: 1420 })
    expect(numbered(small)).toHaveLength(21)
    expect(s.ledger!.readCount(join(cwd, 'gross.js'))).toBe(10)
  })

  it('grep-Treffer auf dieselbe Datei zaehlen anteilig mit', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(1500))
    const s = new Sim()
    await s.call('grep', { pattern: '^function teil', path: 'gross.js', max_results: GREP_LINES_PER_READ })
    expect(s.ledger!.readCount(join(cwd, 'gross.js'))).toBe(1)
    await s.call('grep', { pattern: 'Schritt 7$', path: 'gross.js' }) // 1 Treffer = 1/40
    for (let i = 0; i < 2; i++) await s.call('read_file', { path: 'gross.js', start_line: 1 + i * 50, end_line: 40 + i * 50 })
    const r = await s.call('read_file', { path: 'gross.js', start_line: 300, end_line: 320 })
    expect(r).toContain('schon 4-mal gelesen')
  })
})

describe('Punkt 11: grep mit Kontextzeilen und Zeichengrenze', () => {
  it('context=2 zeigt Nachbarzeilen, Gruppen mit --, max 5', async () => {
    await writeFile(join(cwd, 'f.txt'), Array.from({ length: 30 }, (_, i) => (i === 4 || i === 6 || i === 20 ? `TREFFER ${i + 1}` : `zeile ${i + 1}`)).join('\n'))
    const s = new Sim()
    const g = await s.call('grep', { pattern: 'TREFFER', path: 'f.txt', context: 2 })
    expect(g.split('\n')).toEqual(['f.txt-3- zeile 3', 'f.txt-4- zeile 4', 'f.txt:5: TREFFER 5', 'f.txt-6- zeile 6', 'f.txt:7: TREFFER 7', 'f.txt-8- zeile 8', 'f.txt-9- zeile 9', '--', 'f.txt-19- zeile 19', 'f.txt-20- zeile 20', 'f.txt:21: TREFFER 21', 'f.txt-22- zeile 22', 'f.txt-23- zeile 23'])
    const g9 = await s.call('grep', { pattern: 'TREFFER 21', path: 'f.txt', context: 9 })
    expect(g9.split('\n')).toHaveLength(11) // auf 5 begrenzt
    const g0 = await s.call('grep', { pattern: 'TREFFER', path: 'f.txt' })
    expect(g0.split('\n')).toEqual(['f.txt:5: TREFFER 5', 'f.txt:7: TREFFER 7', 'f.txt:21: TREFFER 21'])
  })

  it('Zeichengrenze ueber trimOutput', async () => {
    await writeFile(join(cwd, 'lang.txt'), Array.from({ length: 400 }, (_, i) => `T ${i} ${'y'.repeat(150)}`).join('\n'))
    const s = new Sim()
    const g = await s.call('grep', { pattern: '^T', path: 'lang.txt', max_results: 400 })
    expect(g.length).toBeLessThan(6200)
    expect(g).toContain('gezielt nachlesen')
  })
})

describe('Punkt 12: Standardbereich 120, Maximum 300, run_command 8000 Zeichen', () => {
  it('read_file-Grenzen', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(1500))
    const s = new Sim(false)
    expect(READ_DEFAULT_LINES).toBe(120)
    expect(READ_MAX_LINES).toBe(300)
    expect(await s.call('read_file', { path: 'gross.js', start_line: 10 })).toContain('gross.js (Zeilen 10-129 von 1500)')
    await writeFile(join(cwd, 'kurz.txt'), Array.from({ length: 1000 }, (_, i) => `k${i}`).join('\n'))
    expect(await s.call('read_file', { path: 'kurz.txt', start_line: 1, end_line: 1000 })).toContain('kurz.txt (Zeilen 1-300 von 1000)')
    expect(await s.call('read_file', { path: 'gross.js' })).toContain('max 300')
  })
  it('read_file kuerzt lange Bereiche am Ende statt in der Mitte', async () => {
    await writeFile(join(cwd, 'breit.txt'), Array.from({ length: 300 }, (_, i) => `${i} ${'z'.repeat(90)}`).join('\n'))
    const s = new Sim()
    const r = await s.call('read_file', { path: 'breit.txt', start_line: 1, end_line: 300 })
    expect(r).not.toContain('gekürzt')
    expect(r).toMatch(/weitere Zeilen folgen/)
    const nums = numbered(r)
    expect(nums[0]).toBe(1)
    expect(nums.at(-1)).toBe(nums.length)
  })
  it('run_command-Ausgabe hoechstens 8000 Zeichen, andere Ausgaben weiter 12000', () => {
    expect(RUN_COMMAND_MAX_CHARS).toBe(8000)
    const raw = 'a'.repeat(250) + '\n'
    const long = raw.repeat(200)
    expect(trimOutput(long, 1000, RUN_COMMAND_MAX_CHARS).length).toBeLessThanOrEqual(RUN_COMMAND_MAX_CHARS + 80)
    expect(trimOutput(long, 1000).length).toBeGreaterThan(RUN_COMMAND_MAX_CHARS + 1000)
    expect(trimOutput(long, 1000).length).toBeLessThanOrEqual(MAX_OUTPUT_CHARS + 80)
  })
  it('run_command nutzt die 8000-Zeichen-Grenze', async () => {
    const s = new Sim()
    s.ctx.maxOutputLines = 1000
    const cmd = `node -e "for (let i = 0; i < 400; i++) console.log('x'.repeat(80) + i)"`
    const out = await s.call('run_command', { command: cmd })
    expect(out.length).toBeLessThanOrEqual(RUN_COMMAND_MAX_CHARS + 200)
    expect(out.length).toBeGreaterThan(RUN_COMMAND_MAX_CHARS - 500)
  })
})

describe('Punkt 13: Systemprompt-Regel', () => {
  it('Regel steht im Praefix', () => {
    const p = buildSystemPrompt(cwd, 'npm test')
    expect(p).toContain('Nach edit_file nicht neu lesen – die neuen Zeilen stehen mit Nummern in der Ausgabe.')
  })
})

describe('task9-aehnliche Folge: 30 Lesungen einer grossen Datei mit Edits dazwischen', () => {
  it('mindestens 50 % weniger Tool-Ausgabe-Tokens als vorher', async () => {
    const seq = async (s: Sim, oldEdit: boolean): Promise<number> => {
      let tokens = 0
      const areas = [100, 400, 700, 1000, 1300]
      for (let i = 0; i < 30; i++) {
        const area = areas[i % areas.length]
        const start = area + (i % 3) * 20
        tokens += estimateTokens(await s.call('read_file', { path: 'gross.js', start_line: start, end_line: start + 119 }))
        if (i % 3 === 2) {
          const out = await s.call('edit_file', { path: 'gross.js', start_line: area + 30, end_line: area + 30, new_content: `  const fix${i} = 1\n  const fix${i}b = 2` })
          tokens += estimateTokens(oldEdit ? out.split('\n')[0] : out) // vorher: nur die Kopfzeile "bearbeitet: …"
        }
      }
      return tokens
    }
    await writeFile(join(cwd, 'gross.js'), bigFile(1500))
    const before = await seq(new Sim(false), true)
    await writeFile(join(cwd, 'gross.js'), bigFile(1500))
    const s = new Sim()
    const after = await seq(s, false)
    expect(before).toBeGreaterThan(30000) // 30 x 120 Zeilen
    expect(after).toBeLessThanOrEqual(before * 0.5)
  })
})

describe('Agent: Lese-Buch im Lauf (Mock-Server)', () => {
  let srv: MockServer | undefined
  afterEach(async () => srv?.close())
  it('zweite ueberlappende Lesung bekommt die Notiz, edit_file den Ausschnitt', async () => {
    await writeFile(join(cwd, 'gross.js'), bigFile(400))
    const rf = (args: Record<string, unknown>): MockTurn => ({ toolCalls: [{ name: 'read_file', arguments: args }] })
    srv = await startMockServer([
      rf({ path: 'gross.js', start_line: 1, end_line: 60 }),
      rf({ path: 'gross.js', end_line: 60 }),
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'gross.js', start_line: 5, end_line: 5, new_content: 'neu' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'w27-1', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Aufgabe.', maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 60,
      compressThresholdPct: 40, verifyCommand: `node -e "process.exit(0)"`, syntaxCheck: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const tools = events.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message.content)
    expect(tools[1]).toContain('Zeilen 1-60 unverändert seit Schritt 1 (siehe dort).')
    expect(tools[2]).toContain('\n5|neu\n')
    expect(tools[2]).toMatch(/hash\(2-8\)=/)
    // an den Server ging die kurze Notiz (append-only: erste Ausgabe unveraendert im Verlauf)
    const last = srv.requests.at(-1)!.body.messages!
    expect(last.some((m) => typeof m.content === 'string' && m.content.includes('\n01|function teil0'))).toBe(true)
  })
})
