// Welle 9 CORE-B: Auto-Lernen am Laufende (Zusatzaufruf ohne Nachdenken, REGEL:/KEINE, Dedup, FORGE.md)
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { MemoryStore } from '@core/memory/store'
import { parseRunRules, isUsefulRule, ruleOverlap } from '@core/memory/learn'
import type { RunEvent, RunOptions } from '@core/types'

let srv: MockServer
let cwd: string
let memDir: string
let mem: MemoryStore
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-al-'))
  memDir = await mkdtemp(join(tmpdir(), 'forge-al-mem-'))
  mem = new MemoryStore(() => memDir)
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
  await rm(memDir, { recursive: true, force: true })
})

const VERIFY = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `al-${++n}`, sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Fuege drei hinzu.',
    maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 40,
    verifyCommand: VERIFY, memory: mem, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0.7, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}

// rot -> fix ohne verify-gruen-Lernen (learnFromFix bekommt KEINE) -> Auto-Lernen am Ende
const script = (learn: string): MockTurn[] => [
  { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\n' } }] },
  { toolCalls: [{ name: 'verify', arguments: {} }] }, // rot
  { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\ndrei\n' } }] },
  { toolCalls: [{ name: 'verify', arguments: {} }] }, // gruen
  { content: '## Fertig\n- Geändert: a.txt\n- Prüfbefehl: grün\n- Ergebnis: ok' },
  { content: 'KEINE' }, // learnFromFix (nach der Rundenschleife, KV-Cache)
  { content: learn }
]
const RULE = 'REGEL: Der Prüfbefehl verlangt, dass a.txt das Wort drei enthält, sonst schlägt verify fehl.'

describe('Auto-Lernen', () => {
  it('speichert REGEL, legt FORGE.md-Abschnitt an, naechster Systemprompt enthaelt sie', async () => {
    const events = await run(script(RULE))
    expect((events.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    expect(srv.remaining()).toBe(0)
    const req = srv.requests[6].body
    expect(req.chat_template_kwargs).toMatchObject({ enable_thinking: false })
    expect(req.max_tokens).toBe(400)
    // Bewusst geaendert (KV-Cache, --parallel 1): Lernaufruf = Fortsetzung der Unterhaltung mit DERSELBEN Tool-Liste und
    // tool_choice "none" statt eigenem Prompt ohne Tools (der ueberschrieb den einzigen Cache-Platz -> naechste Nachricht 0 % Cache)
    expect(req.tools).toEqual(srv.requests[0].body.tools)
    expect(req.tool_choice).toBe('auto') // Welle 73: Engine unbekannt -> auto, sonst läse Strata alles neu
    expect(String((req.messages as { content: string }[]).at(-1)!.content)).toContain('FAIL: drei fehlt')
    const memEv = events.filter((e) => e.type === 'memory')
    expect(memEv).toHaveLength(1)
    expect(mem.list()[0].tags).toEqual(expect.arrayContaining(['gelernt', 'lauf']))
    const forge = await readFile(join(cwd, 'FORGE.md'), 'utf8')
    expect(forge).toContain('## Gelernt (Forge)')
    expect(forge).toContain('das Wort drei enthält')
    await srv.close()
    await run([{ content: 'Hallo.' }])
    const sys = String((srv.requests[0].body.messages as { content: string }[])[0].content)
    expect(sys).toContain('Projektgedächtnis (FORGE.md')
    expect(sys).toContain('das Wort drei enthält')
  })

  it('KEINE -> nichts gespeichert, keine Datei', async () => {
    const events = await run(script('KEINE'))
    expect(srv.remaining()).toBe(0)
    expect(events.some((e) => e.type === 'memory')).toBe(false)
    expect(mem.list()).toHaveLength(0)
    expect(existsSync(join(cwd, 'FORGE.md'))).toBe(false)
  })

  it('Dedup gegen bestehende Punkte; autoLearn:false / projectMemory:false', async () => {
    mem.remember({ title: 'Der Prüfbefehl verlangt dass a.txt das Wort drei enthält', body: 'x', tags: [], project: cwd })
    let events = await run(script(RULE))
    expect(events.some((e) => e.type === 'memory')).toBe(false)
    expect(mem.list()).toHaveLength(1)
    await srv.close()
    await writeFile(join(cwd, 'a.txt'), 'eins\n')
    events = await run(script(RULE).slice(0, 6), { autoLearn: false })
    expect(srv.requests).toHaveLength(6)
    await srv.close()
    await rm(memDir, { recursive: true, force: true })
    mem = new MemoryStore(() => memDir)
    await writeFile(join(cwd, 'a.txt'), 'eins\n')
    events = await run(script(RULE), { projectMemory: false })
    expect(events.filter((e) => e.type === 'memory')).toHaveLength(1)
    expect(existsSync(join(cwd, 'FORGE.md'))).toBe(false)
  })

  it('Fehler im Lern-Aufruf (Skript erschoepft) bricht den Lauf nicht ab', async () => {
    const events = await run(script(RULE).slice(0, 6))
    expect((events.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    expect(events.some((e) => e.type === 'error' && e.fatal)).toBe(false)
  })

  it('Parser und Filter', () => {
    expect(parseRunRules('KEINE')).toEqual([])
    expect(parseRunRules('REGEL: Aufgabe erfolgreich erledigt und alles fertig gebaut.')).toEqual([])
    expect(parseRunRules('REGEL: main.cpp util.h')).toEqual([])
    expect(parseRunRules('REGEL: a eins zwei drei vier fünf sechs\nREGEL: b eins zwei drei vier fünf sechs\nREGEL: c eins zwei drei vier fünf sechs')).toHaveLength(2)
    expect(isUsefulRule('CMake braucht nach neuen Dateien einen erneuten configure-Lauf.')).toBe(true)
    expect(ruleOverlap('cmake configure neu laufen', 'configure cmake neu laufen lassen')).toBeGreaterThanOrEqual(0.7)
  })
})

// Welle 10: Fakten aus gelesenen Quellen (FAKT: … (Quelle: …))
import { parseRunFacts, RunLearnLog } from '../src/core/memory/learn'
describe('Fakten aus Quellen', () => {
  it('parseRunFacts: nur Zeilen mit Quellenangabe, max 3', () => {
    const f = parseRunFacts('REGEL: x y z a b c d\nFAKT: sf::Window::create nimmt VideoMode und Titel (Quelle: https://sfml-dev.org/doc)\nFAKT: ohne Quelle geraten\nFAKT: a (Quelle: b)\nFAKT: Offset 0x10 ist das Feld size (Quelle: github:x/y/a.h)\nFAKT: 1 2 3 4 5 (Quelle: q)\nFAKT: 1 2 3 4 5 6 (Quelle: q2)')
    expect(f.map((x) => x.source)).toEqual(['https://sfml-dev.org/doc', 'github:x/y/a.h', 'q'])
  })
  it('RunLearnLog sammelt Quellen aus web_fetch/search_docs/github_read und lernt auch ohne Änderung', () => {
    const log = new RunLearnLog()
    log.observe({ type: 'tool_call', runId: 'r', call: { id: 'c1', name: 'web_fetch', arguments: { url: 'https://doc.test/a' } } })
    log.observe({ type: 'tool_result', runId: 'r', callId: 'c1', name: 'web_fetch', ok: true, output: 'Titel: Doku\n' + 'Inhalt '.repeat(40), durationMs: 1 })
    log.observe({ type: 'tool_call', runId: 'r', call: { id: 'c2', name: 'github_read', arguments: { repo: 'o/r', path: 'a.h' } } })
    log.observe({ type: 'tool_result', runId: 'r', callId: 'c2', name: 'github_read', ok: true, output: 'x'.repeat(200), durationMs: 1 })
    expect(log.sources.map((s) => s.ref)).toEqual(['https://doc.test/a', 'github:o/r/a.h'])
    expect(log.shouldLearn()).toBe(true)
    const inp = log.toInput('Aufgabe', 'fertig')
    expect(inp.sources?.length).toBe(2)
    expect(inp.verified).toBe(false)
  })
})
