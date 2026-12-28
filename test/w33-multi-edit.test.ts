// Welle 33 B1: multi_edit - mehrere Aenderungen in einer Datei atomar. Nur erfundene Testdateien.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool, ALL_TOOLS, getTool, planRefusal } from '@core/tools/registry'
import { ReadLedger, toolOutputInContext } from '@core/context/read-ledger'
import { buildEditPreview, partialEditArgs } from '@core/tools/preview'
import { describeChange } from '@core/memory/learn'
import { hashLines } from '@core/tools/hash'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w33me-'))
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

const FILE = Array.from({ length: 20 }, (_, i) => `zeile ${i + 1}`).join('\n') + '\n'

class Sim {
  messages: ChatMessage[] = []
  step = 0
  ledger = new ReadLedger()
  ctx: ToolContext
  constructor() {
    this.ledger.setContextCheck((id) => toolOutputInContext(this.messages, id))
    this.ctx = { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger: this.ledger }
  }
  async call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; output: string }> {
    const id = `c${++this.step}`
    this.ledger.current = { callId: id, step: this.step }
    this.messages.push({ role: 'assistant', content: '', toolCalls: [{ id, name, arguments: args }], createdAt: 0 })
    const r = await dispatchTool(name, args, this.ctx)
    this.ledger.current = null
    this.messages.push({ role: 'tool', content: r.output, toolCallId: id, toolName: name, ok: r.ok, createdAt: 0 })
    return r
  }
}

describe('Welle 33 B1: multi_edit', () => {
  it('steht hinten in der festen Tool-Liste, im Plan-Modus gesperrt', () => {
    const names = ALL_TOOLS.map((t) => t.name)
    expect(names.indexOf('multi_edit')).toBeGreaterThan(names.indexOf('ask_user'))
    expect(planRefusal(getTool('multi_edit')!, {}, 'write')).toContain('multi_edit wurde nicht ausgeführt')
  })

  it('mehrere Aenderungen, Nummern vom Stand vor dem Aufruf, Ausschnitt mit passendem hash', async () => {
    await writeFile(join(cwd, 'a.txt'), FILE)
    const s = new Sim()
    await s.call('read_file', { path: 'a.txt' })
    const r = await s.call('multi_edit', { path: 'a.txt', edits: [
      { start_line: 15, end_line: 15, new_content: 'fuenfzehn\nfuenfzehn b' },
      { start_line: 2, end_line: 3, new_content: '' },
      { start_line: 8, end_line: 7, new_content: 'neu vor 8' }
    ] })
    expect(r.ok).toBe(true)
    const lines = (await readFile(join(cwd, 'a.txt'), 'utf8')).split('\n')
    expect(lines[1]).toBe('zeile 4')
    expect(lines[5]).toBe('neu vor 8')
    expect(lines[6]).toBe('zeile 8')
    expect(lines).toContain('fuenfzehn b')
    expect(r.output).toContain('3 Änderungen')
    expect(r.output).toContain('8-7 → jetzt 6-6')
    // hash im Ausschnitt passt zu den angezeigten Zeilen
    const m = /hash\((\d+)-(\d+)\)=([0-9a-f]{8})/.exec(r.output)!
    const file = (await readFile(join(cwd, 'a.txt'), 'utf8')).split('\n')
    expect(hashLines(file.slice(Number(m[1]) - 1, Number(m[2])))).toBe(m[3])
    // Folge-Edit ohne neues Lesen erlaubt (Lesespeicher)
    const r2 = await s.call('edit_file', { path: 'a.txt', start_line: 1, end_line: 1, new_content: 'erste' })
    expect(r2.ok).toBe(true)
  })

  it('atomar: Ueberlappung oder ungueltiger Bereich -> nichts geschrieben', async () => {
    await writeFile(join(cwd, 'a.txt'), FILE)
    const s = new Sim()
    await s.call('read_file', { path: 'a.txt' })
    const r = await s.call('multi_edit', { path: 'a.txt', edits: [{ start_line: 1, end_line: 1, new_content: 'x' }, { start_line: 3, end_line: 5, new_content: 'y' }, { start_line: 5, end_line: 6, new_content: 'z' }] })
    expect(r.ok).toBe(false)
    expect(r.output).toContain('überlappen')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(FILE)
    const r2 = await s.call('multi_edit', { path: 'a.txt', edits: [{ start_line: 1, end_line: 1, new_content: 'x' }, { start_line: 30, end_line: 31, new_content: 'y' }] })
    expect(r2.ok).toBe(false)
    expect(r2.output).toContain('Änderung 2')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(FILE)
  })

  it('Lese-Pflicht wie edit_file; ohne Lesespeicher genuegen passende expected_hash', async () => {
    await writeFile(join(cwd, 'a.txt'), FILE)
    const s = new Sim()
    const r = await s.call('multi_edit', { path: 'a.txt', edits: [{ start_line: 1, end_line: 1, new_content: 'x' }] })
    expect(r.ok).toBe(false)
    expect(r.output).toContain('noch nicht gelesen')
    const ctx: ToolContext = { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal }
    const bad = await dispatchTool('multi_edit', { path: 'a.txt', edits: [{ start_line: 1, end_line: 1, new_content: 'x', expected_hash: hashLines(['zeile 1']) }, { start_line: 4, end_line: 4, new_content: 'y', expected_hash: 'deadbeef' }] }, ctx)
    expect(bad.ok).toBe(false)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(FILE)
    const good = await dispatchTool('multi_edit', { path: 'a.txt', edits: JSON.stringify([{ start_line: 1, end_line: 1, new_content: 'x', expected_hash: hashLines(['zeile 1']) }, { start_line: 4, end_line: 4, new_content: 'y', expected_hash: hashLines(['zeile 4']) }]) }, ctx)
    expect(good.ok).toBe(true)
  })

  it('CRLF bleibt erhalten', async () => {
    await writeFile(join(cwd, 'w.txt'), 'a\r\nb\r\nc\r\n')
    const s = new Sim()
    await s.call('read_file', { path: 'w.txt' })
    await s.call('multi_edit', { path: 'w.txt', edits: [{ start_line: 1, end_line: 1, new_content: 'A' }, { start_line: 3, end_line: 3, new_content: 'C' }] })
    expect(await readFile(join(cwd, 'w.txt'), 'utf8')).toBe('A\r\nb\r\nC\r\n')
  })

  it('Lese-Buch: unveraenderter Bereich nach multi_edit kommt als Verweis', async () => {
    const big = Array.from({ length: 120 }, (_, i) => `  const w${i} = ${i} // Schritt ${i}`).join('\n') + '\n'
    await writeFile(join(cwd, 'g.js'), big)
    const s = new Sim()
    await s.call('read_file', { path: 'g.js', start_line: 1, end_line: 120 })
    await s.call('multi_edit', { path: 'g.js', edits: [{ start_line: 100, end_line: 100, new_content: 'X' }, { start_line: 110, end_line: 110, new_content: 'Y\nZ' }] })
    const again = await s.call('read_file', { path: 'g.js', start_line: 1, end_line: 60 })
    expect(again.output).not.toContain('Schritt 30')
    // Zeilen aus dem multi_edit-Ausschnitt gelten als bekannt (Verweis), nichts Veraltetes
    const tail = await s.call('read_file', { path: 'g.js', start_line: 100, end_line: 112 })
    expect(tail.output).not.toContain('Schritt 100 ')
  })

  it('Vorschau mit waehlbaren Bloecken; Teilannahme schreibt nur die angenommenen', async () => {
    await writeFile(join(cwd, 'a.txt'), FILE)
    const call = { id: 'm1', name: 'multi_edit', arguments: { path: 'a.txt', edits: [{ start_line: 2, end_line: 2, new_content: 'ZWEI' }, { start_line: 12, end_line: 12, new_content: 'ZWOELF' }] } }
    const pv = await buildEditPreview(call, cwd)
    expect(pv?.startLine).toBe(2)
    expect(pv?.endLine).toBe(12)
    expect(pv?.hunks?.length).toBe(2)
    const part = await partialEditArgs(call, cwd, [pv!.hunks![1].id], pv!.hunks)
    expect(part).not.toBeNull()
    const s = new Sim()
    await s.call('read_file', { path: 'a.txt' })
    const r = await s.call('multi_edit', part!.args)
    expect(r.ok).toBe(true)
    const txt = await readFile(join(cwd, 'a.txt'), 'utf8')
    expect(txt).toContain('ZWOELF')
    expect(txt).not.toContain('ZWEI')
    expect(txt).toContain('zeile 2\n')
    expect(describeChange('multi_edit', call.arguments)).toContain('2 Änderungen')
  })

  it('im Agenten: Sicherung/file_changed/Syntaxpruefung wie edit_file', async () => {
    await writeFile(join(cwd, 'b.json'), '{\n  "a": 1,\n  "b": 2\n}\n')
    srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'b.json' } }] },
      { toolCalls: [{ name: 'multi_edit', arguments: { path: 'b.json', edits: [{ start_line: 2, end_line: 2, new_content: '  "a": 10,' }, { start_line: 3, end_line: 3, new_content: '  "b": ' }] } }] },
      { content: 'Erledigt.' }
    ])
    const events: RunEvent[] = []
    const before: string[] = []
    const opts: RunOptions = {
      runId: 'r-me', sessionId: 's-me', cwd, mode: 'auto', messages: [], userInput: 'Ändere die erfundenen Werte in b.json.', maxToolRounds: 6, commandTimeoutSec: 10,
      maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false,
      backup: { before: (_r: string, abs: string) => before.push(abs) } as unknown as RunOptions['backup'],
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    expect(events.some((e) => e.type === 'file_changed' && e.path === 'b.json')).toBe(true)
    expect(before.some((p) => p.endsWith('b.json'))).toBe(true)
    const tr = events.find((e) => e.type === 'tool_result' && e.name === 'multi_edit') as Extract<RunEvent, { type: 'tool_result' }>
    expect(tr.ok).toBe(true)
    expect(events.some((e) => e.type === 'syntax_check' && e.path === 'b.json')).toBe(true)
  })
})
