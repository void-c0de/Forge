// Welle 74 (Kern): Zusatzangaben je Schritt - Unterschied, Dauer, Pruefbefehl, Live-Ausgabe, einzelner Abbruch, benutzte Eintraege. Alles nur
// fuer die Anzeige: am Verlauf fuer das Modell aendert sich nichts. Mock-Server, erfundene Daten.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, MemoryApi, MemoryPoint, RunEvent, RunOptions } from '@core/types'
import { abortStep, beginStep, liveOutput, STEP_ABORTED } from '../src/core/step-control'
import { mergeExtra, saveStepImages, setStepImageSaver, stepDiff, STEP_DIFF_MAX_LINES } from '../src/core/step-extra'
import { MemoryStore } from '../src/core/memory/store'
import { McpClient } from '../src/core/mcp/client'

let srv: MockServer | null = null
const dirs: string[] = []
const ordner = async (): Promise<string> => { const d = await mkdtemp(join(tmpdir(), 'forge-w74s-')); dirs.push(d); return d }
afterEach(async () => { await srv?.close(); srv = null; setStepImageSaver(null); for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })

async function lauf(script: MockTurn[], over: Partial<RunOptions> = {}, beim?: (e: RunEvent) => void): Promise<{ events: RunEvent[]; cwd: string; messages: ChatMessage[] }> {
  const cwd = await ordner()
  await writeFile(join(cwd, 'zeit.ts'), 'eins\nzwei\ndrei\nvier\n')
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  await new ForgeAgent().startRun({
    runId: 'r1', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Ergänze die erfundene Zeile in zeit.ts.', maxToolRounds: 10, commandTimeoutSec: 20, maxOutputLines: 120, compressThresholdPct: 40, autoVerify: false,
    verifyCommand: 'node -e "process.exit(0)"', ...over, model: { baseUrl: srv.url, apiKey: 'local', model: 'test-modell', contextWindow: 98304, temperature: 0.2, maxTokens: 512 }
  }, (e) => { events.push(e); beim?.(e) })
  return { events, cwd, messages: events.flatMap((e) => (e.type === 'message' ? [e.message] : [])) }
}
const FERTIG: MockTurn = { content: '## Fertig\n- Geändert: zeit.ts\n- Prüfbefehl: node → grün\n- Ergebnis: erfunden.' }

describe('Unterschied je Schritt', () => {
  it('steht mit Zeilennummern am Ergebnis und an der gespeicherten Nachricht, geht aber nie ans Modell', async () => {
    const { events, messages } = await lauf([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'zeit.ts' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'zeit.ts', old_text: 'zwei', new_content: 'zwei\nzweieinhalb' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'neu.ts', content: 'a\nb\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] }, FERTIG
    ])
    const extra = (name: string): NonNullable<ChatMessage['extra']> => messages.find((m) => m.role === 'tool' && m.toolName === name)!.extra!
    expect(extra('edit_file').diffs).toMatchObject([{ path: 'zeit.ts', kind: 'modified', added: 1, removed: 0 }])
    expect(extra('edit_file').diffs![0].lines).toContainEqual({ k: '+', t: 'zweieinhalb', n: 3 })
    expect(extra('write_file').diffs).toMatchObject([{ path: 'neu.ts', kind: 'created', added: 2, removed: 0 }])
    expect(extra('verify').command).toBe('node -e "process.exit(0)"')
    expect(messages.filter((m) => m.role === 'tool').every((m) => typeof m.ms === 'number')).toBe(true)
    expect(events.find((e) => e.type === 'tool_result' && e.name === 'edit_file')).toMatchObject({ extra: { diffs: [{ path: 'zeit.ts' }] } })
    expect(JSON.stringify(srv!.requests)).not.toMatch(/"extra"|"diffs"|"ms":/)
  })
  it('kuerzt lange Unterschiede und nennt den Rest', () => {
    const d = stepDiff('a.ts', null, Array.from({ length: 500 }, (_, i) => `z${i}`).join('\n'))!
    expect([d.kind, d.added, d.lines.length, d.more]).toEqual(['created', 500, STEP_DIFF_MAX_LINES, 500 - STEP_DIFF_MAX_LINES])
    expect(stepDiff('a.ts', 'x\n', 'x\n')).toBeNull()
    expect(mergeExtra(undefined, {})).toBeUndefined()
  })
})

describe('laufender Befehl', () => {
  it('meldet seine Ausgabe live; "Schritt abbrechen" beendet nur ihn, der Auftrag laeuft weiter', async () => {
    let abgebrochen = false
    const { events, messages } = await lauf([
      { toolCalls: [{ name: 'run_command', arguments: { command: 'echo erste-zeile; sleep 15; echo nie' } }] }, FERTIG
    ], {}, (e) => { if (e.type === 'tool_output' && !abgebrochen) { abgebrochen = true; expect(abortStep('r1', e.callId)).toBe(true) } })
    expect(events.filter((e) => e.type === 'tool_output').map((e) => (e as { text: string }).text).join('')).toContain('erste-zeile')
    const t = messages.find((m) => m.role === 'tool')!
    expect(t.ok).toBe(false)
    expect(t.content).toContain(STEP_ABORTED)
    expect(t.content).not.toContain('nie')
    expect(events.at(-1)).toMatchObject({ type: 'done' })
    expect((events.find((e) => e.type === 'done') as { status: string }).status).not.toBe('aborted')
    expect(abortStep('r1', 'gibt-es-nicht')).toBe(false)
  }, 15_000)
  it('Stopp des Laufs beendet auch den Schritt, zaehlt aber nicht als einzelner Abbruch', () => {
    const run = new AbortController()
    const h = beginStep('r', 'c', run.signal)
    run.abort()
    expect([h.signal.aborted, h.aborted()]).toEqual([true, false])
    h.end()
    expect(abortStep('r', 'c')).toBe(false)
  })
  it('buendelt die Ausgabe und zerreisst keine Umlaute', async () => {
    const texte: string[] = []
    const l = liveOutput((t) => texte.push(t))
    const b = Buffer.from('grün\u001b[32m ok\r\n')
    l.onOutput(b.subarray(0, 3)); l.onOutput(b.subarray(3)); l.onOutput(Buffer.from('zwei\n'))
    await new Promise((r) => setTimeout(r, 450))
    expect(texte).toEqual(['grün ok\nzwei\n'])
    l.onOutput(Buffer.from('spaet')); l.stop()
    await new Promise((r) => setTimeout(r, 450))
    expect(texte.length).toBe(1)
  })
})

describe('Gedaechtnis und Bilder', () => {
  it('Welle 85: meldet nur die Eintraege, die das Modell wirklich gelesen hat (Zeile "Erinnert")', async () => {
    const p = { id: 'aaaaaaaa', title: 'Zeilen in zeit.ts immer klein schreiben', body: 'Regel fuer zeit.ts.', tags: ['regel'], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 1 } as MemoryPoint
    const memory: MemoryApi = { list: () => [p], remember: () => p, read: () => [p] }
    // nur beigelegt (Überblick) zählt nicht - erst das Nachlesen
    expect((await lauf([FERTIG], { memory, userInput: 'Ergänze in zeit.ts eine Zeile, klein geschrieben.' })).events.some((x) => x.type === 'memory_applied')).toBe(false)
    const { events } = await lauf([{ toolCalls: [{ name: 'search_docs', arguments: { source: 'gedächtnis', query: 'aaaa' } }] }, FERTIG], { memory, userInput: 'Ergänze in zeit.ts eine Zeile, klein geschrieben.' })
    const e = events.find((x) => x.type === 'memory_applied') as Extract<RunEvent, { type: 'memory_applied' }>
    expect(e.points.map((x) => x.title)).toEqual([p.title])
    expect(e.tokens).toBeGreaterThan(0)
  })
  it('Eintrag aendern und nach dem Vergessen unveraendert zurueckholen', async () => {
    const dir = await ordner()
    const s = new MemoryStore(() => dir)
    const p = s.remember({ title: 'Alter Satz', body: 'Text', tags: ['regel'], project: '/p' })
    expect(s.update(p.id, { title: 'Neuer Satz', project: null })).toMatchObject({ id: p.id, title: 'Neuer Satz', body: 'Text', project: null })
    expect(s.update('ffffffff', { title: 'x' })).toBeNull()
    const vorher = { ...s.get(p.id)! }
    s.delete(p.id)
    expect(s.get(p.id)).toBeUndefined()
    s.restore(vorher)
    expect(new MemoryStore(() => dir).get(p.id)).toMatchObject({ title: 'Neuer Satz', uses: vorher.uses, createdAt: vorher.createdAt })
    expect(await readFile(join(dir, `${p.id}.md`), 'utf8')).toContain('Neuer Satz')
  })
  it('Bilder eines MCP-Werkzeugs kommen in die Schritt-Zeile, der Text fuers Modell bleibt gleich', async () => {
    const c = new McpClient({ id: 'demo', name: 'demo', transport: 'stdio', command: 'x', enabled: true } as never, '/tmp')
    ;(c as unknown as { request: unknown }).request = async () => ({ ok: true, result: { content: [{ type: 'image', mimeType: 'image/png', data: Buffer.from('bild').toString('base64') }, { type: 'text', text: 'dazu' }] } })
    const r = await c.callTool('malen', {})
    expect(r.output).toBe('[MCP-Bild: image/png, 6 Bytes]\ndazu')
    expect(r.images?.map((i) => [i.name, Buffer.from(i.data).toString()])).toEqual([['demo · malen', 'bild']])
    setStepImageSaver((i) => ({ name: i.name, file: 'a.png', w: 1, h: 1 }))
    expect(saveStepImages(r.images)).toEqual([{ name: 'demo · malen', file: 'a.png', w: 1, h: 1 }])
    setStepImageSaver(() => { throw new Error('voll') })
    expect(saveStepImages(r.images)).toEqual([])
  })
})
