// Kontext vorwaermen + unsichtbare Harness-Hinweiszeilen. Nur erfundene Testdaten, Modell = Mock-Server (zeichnet Requests auf).
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '../src/core/agent'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'

const h = vi.hoisted(() => ({ calls: [] as unknown[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.prewarm = async (o) => { h.calls.push(o); return { ok: true, promptTokens: 1234 } }
  return { getApi: () => api, isMock: () => true }
})
import { getState, setStateForTests, requestPrewarm, prewarmKey } from '../src/renderer/src/state/store'
import { LoopNotes, visibleLoopNotes } from '../src/renderer/src/components/TaskList'

let srv: MockServer | null = null
let cwd = ''
afterEach(async () => {
  await srv?.close()
  srv = null
  if (cwd) await rm(cwd, { recursive: true, force: true })
  cwd = ''
})

async function setup(history: ChatMessage[] = []): Promise<RunOptions> {
  cwd = await mkdtemp(join(tmpdir(), 'forge-prewarm-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
  srv = await startMockServer([])
  return {
    runId: 'r1', sessionId: 'sitzung-test', cwd, mode: 'auto', messages: history, userInput: '', maxToolRounds: 5,
    commandTimeoutSec: 5, maxOutputLines: 100, compressThresholdPct: 90, verifyCommand: 'node -e "0"', stages: true, notes: true, repoMap: true,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 32768, temperature: 0.2, maxTokens: 512, reasoningEffort: 'high' }
  } as unknown as RunOptions
}

describe('Kontext vorwaermen (Agent)', () => {
  it('Praefix (System + Tools + Verlauf + chat_template_kwargs) ist byte-identisch zum echten ersten Request, max_tokens 1', async () => {
    const history: ChatMessage[] = [
      { role: 'user', content: 'Erfundene Frage: was ist 2+2?', createdAt: 1 },
      { role: 'assistant', content: 'Erfundene Antwort: 4.', createdAt: 2 }
    ]
    const opts = await setup(history)
    srv!.push({ content: '.' }, { content: 'Antwort ohne Tools.' })
    const agent = new ForgeAgent()
    const pw = await agent.prewarm(opts)
    expect(pw.ok).toBe(true)
    const events: RunEvent[] = []
    await agent.startRun({ ...opts, runId: 'r2', userInput: 'Welche kleinen Programme könnten wir noch schreiben?' }, (e) => events.push(e))
    const [warm, real] = srv!.requests.map((r) => r.body)
    expect(warm.max_tokens).toBe(1)
    expect(warm.cache_prompt).toBe(true)
    expect(real.max_tokens).toBe(512)
    const wm = warm.messages as unknown[]
    expect(wm.length).toBe(1 + history.length)
    expect(JSON.stringify((real.messages as unknown[]).slice(0, wm.length))).toBe(JSON.stringify(wm))
    expect(JSON.stringify(real.tools)).toBe(JSON.stringify(warm.tools))
    expect(JSON.stringify(real.chat_template_kwargs)).toBe(JSON.stringify(warm.chat_template_kwargs))
    expect(real.model).toBe(warm.model)
  })

  it('Abbruch (echter Lauf startet): prewarm endet sofort mit skipped=aborted', async () => {
    const opts = await setup()
    srv!.push({ content: '.', delayMs: 3000 })
    const ctl = new AbortController()
    const p = new ForgeAgent().prewarm(opts, ctl.signal)
    setTimeout(() => ctl.abort(), 50)
    const t0 = Date.now()
    const r = await p
    expect(r).toMatchObject({ ok: false, skipped: 'aborted' })
    expect(Date.now() - t0).toBeLessThan(2000)
  })
})

describe('Kontext vorwaermen (Oberflaeche)', () => {
  it('kein Vorwaermen waehrend eines Laufs; sonst einmal je Stand, danach "vorgewärmt"', async () => {
    const session = { id: 's-erfunden', title: 'Test', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', messages: [], createdAt: 1, updatedAt: 1 }
    setStateForTests({ session: session as never, activeRunId: 'laeuft', prewarmed: null })
    h.calls.length = 0
    requestPrewarm(1)
    await new Promise((r) => setTimeout(r, 30))
    expect(h.calls.length).toBe(0)
    setStateForTests({ activeRunId: null })
    requestPrewarm(1)
    await new Promise((r) => setTimeout(r, 30))
    expect(h.calls.length).toBe(1)
    expect(getState().prewarmed?.key).toBe(prewarmKey())
    requestPrewarm(1) // gleicher Stand -> nicht noch einmal
    await new Promise((r) => setTimeout(r, 30))
    expect(h.calls.length).toBe(1)
  })
})

describe('Harness-Hinweiszeilen', () => {
  const notes = [{ kind: 'effort' as const, detail: 'Schwierigkeit leicht (nur Antwort/Erklärung)', at: 1 }, { kind: 'critic' as const, detail: 'x', at: 2 }]
  it('standardmaessig unsichtbar (Denkweise, Kritiker …)', () => {
    expect(visibleLoopNotes(notes, false)).toEqual([])
    expect(renderToStaticMarkup(<LoopNotes notes={notes} />)).toBe('')
  })
  it('mit "Harness-Hinweise im Chat zeigen" sichtbar', () => {
    const html = renderToStaticMarkup(<LoopNotes notes={notes} showHarness />)
    expect(html).toContain('Denkweise: Schwierigkeit leicht')
    expect(html).toContain('Kritiker-Runde')
  })
})
