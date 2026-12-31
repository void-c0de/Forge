// KV-Cache: Der Systemprompt muss innerhalb einer Sitzung ueber mehrere Laeufe IDENTISCH bleiben (sonst rechnet llama.cpp den ganzen
// Chat bei jeder Nachricht neu). Aufgabenabhaengiges (Gedaechtnis-Treffer) steht in der Harness-Kontext-Nachricht.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { MemoryStore } from '../src/core/memory/store'
import { HARNESS_CONTEXT_PREFIX, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

let cwd = ''
let mem = ''
let srv: MockServer | null = null
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-kv-'))
  mem = await mkdtemp(join(tmpdir(), 'forge-kvmem-'))
  await writeFile(join(cwd, 'a.ts'), 'eins\n')
})
afterEach(async () => { await srv?.close(); await rm(cwd, { recursive: true, force: true }); await rm(mem, { recursive: true, force: true }) })

describe('Systemprompt stabil je Sitzung', () => {
  it('zwei Laeufe mit verschiedenen Aufgaben bei gefuelltem Gedaechtnis: Systemprompt identisch; Welle 85: auch die Kontext-Nachricht ist gleich (kein Wort der Aufgabe waehlt aus)', async () => {
    const store = new MemoryStore(() => mem)
    store.remember({ title: 'TS2304 vorher deklarieren oder importieren', body: 'x', tags: ['typescript', 'node', 'compiler'] })
    const sys: string[] = []
    const kontext: string[] = []
    for (const userInput of ['Bitte TS2304 Fehler beheben und Bezeichner deklarieren.', 'Projekt nur ansehen.']) {
      srv = await startMockServer([{ content: 'ok' }])
      const events: RunEvent[] = []
      const opts: RunOptions = {
        runId: 'r' + sys.length, sessionId: 's', cwd, mode: 'auto', messages: [], userInput, maxToolRounds: 3, commandTimeoutSec: 5, maxOutputLines: 50,
        compressThresholdPct: 90, verifyCommand: 'node -e 0', memory: store, loopGuard: false, stages: false, autoLearn: false,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 256 }
      }
      await new ForgeAgent().startRun(opts, (e) => events.push(e))
      const msgs = srv.requests[0].body.messages as { role: string; content: string }[]
      sys.push(String(msgs[0].content))
      const ctx = msgs.find((m) => m.role === 'user' && m.content.startsWith(HARNESS_CONTEXT_PREFIX))
      kontext.push(ctx?.content ?? '')
      expect(ctx?.content).toContain('1 früher gelernte Fehlerlösung')
      expect(ctx?.content).not.toContain('TS2304 vorher deklarieren')
      expect(String(msgs[0].content)).not.toContain('TS2304 vorher deklarieren')
      await srv.close()
      srv = null
    }
    expect(sys[0]).toBe(sys[1])
    expect(kontext[0]).toBe(kontext[1])
  })

  it('drei Nachrichten (Gruß, Wissensfrage, Auftrag mit eigenem Stichwort): Systemprompt und Tool-Liste byte-identisch, der Hinweis des eigenen Stichworts erreicht das Modell und bleibt im Verlauf unveraendert', async () => {
    const store = new MemoryStore(() => mem)
    const history: RunOptions['messages'] = []
    const sys: string[] = []
    const tools: string[] = []
    const keywordRules = [{ id: 'k1', enabled: true, pattern: 'login', label: 'Login', note: 'Login-Code liegt in auth/', effect: 'noVerify' as const }]
    const inputs = ['hallo', 'was ist ein Mutex?', 'Der Login geht nicht, fix das bitte, kurz antworten']
    for (const userInput of inputs) {
      srv = await startMockServer([{ content: 'ok' }])
      const opts: RunOptions = {
        runId: 'k' + sys.length, sessionId: 's', cwd, mode: 'auto', messages: [...history], userInput, maxToolRounds: 3, commandTimeoutSec: 5, maxOutputLines: 50,
        compressThresholdPct: 90, verifyCommand: 'node -e 0', memory: store, loopGuard: false, stages: false, autoLearn: false, keywordRules,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 256 }
      }
      await new ForgeAgent().startRun(opts, (e) => { if (e.type === 'message') history.push(e.message) })
      const body = srv.requests[0].body
      const msgs = body.messages as { role: string; content: string }[]
      sys.push(String(msgs[0].content))
      tools.push(JSON.stringify(body.tools))
      // Welle 85: Gruß und Wissensfrage gehen unverändert ans Modell; nur das eigene Stichwort legt seinen (unsichtbaren) Hinweis bei
      const own = msgs.filter((m) => m.role === 'user' && m.content.startsWith(userInput))
      if (userInput.includes('Login')) expect(own.at(-1)?.content).toContain('\n\n[Harness] Erkannte Stichwörter: Eigenes Stichwort „Login“: Login-Code liegt in auth/')
      else expect(own.at(-1)?.content).toBe(userInput)
      await srv.close()
      srv = null
    }
    expect(sys[1]).toBe(sys[0])
    expect(sys[2]).toBe(sys[0])
    expect(tools[1]).toBe(tools[0])
    expect(tools[2]).toBe(tools[0])
    // Eigenes Stichwort wirkt (Hinweis im Block), Systemprompt bleibt frei davon
    const last = history.filter((m) => m.role === 'user' && m.content.startsWith(inputs[2]))
    expect(last.at(-1)?.content).toContain('Login-Code liegt in auth/')
    expect(sys[2]).not.toContain('Login-Code')
  })
})

