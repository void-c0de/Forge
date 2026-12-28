// Welle 30 (Kern): Wartezeit ehrlich anzeigen und Nutzer-Laeufe nie hinter Nebenaufrufen warten lassen.
// - GPU-Slot mit Vorrang (Auftrag > Pruefer-Fix > Pruefer > Lernen > Waermen), Lernen/Waermen weichen sofort, der Pruefer nur per preempt
// - Warte-Beobachtung (nur lesend /running und /slots, nur bis zum ersten Fortschritt): "Modell wird geladen", "Server rechnet an
//   einem anderen Auftrag", Dauer je Phase in der Cache-Runde
// - Punkt 6: Etappen setzen den Verlauf fort (Runde N Praefix von N+1, auch ueber den Etappenwechsel), Kompression einmal beim
//   Etappenwechsel kurz vor der Schwelle
// - Punkt 7: Prognose gegen den wirklichen Slot-Inhalt (prevSlot), unabhaengig vom Absender
// Nur gegen den Mock-Server, nur erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_STAGE_PREFIX, TASKS_TOOL } from '@core/index'
import { STAGE_COMPRESS_NEAR } from '@core/agent'
import { contextLimits, type ContextStats, type RunEvent, type RunOptions } from '@core/types'
import { createGpuSlot, gpuPriority, runPreemptible } from '../src/main/gpu-slot'
import { fetchSlotsState, parseSlots, serverFree, watchWait, type WaitWatchEvent } from '@core/llm/wait-watch'
import { predictCache, promptSegments, resetKvRegistry, type PromptSeg, type SentPrompt } from '@core/llm/kvcache'

let srv: MockServer | null = null
let cwd: string
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w30-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
  resetKvRegistry()
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const GREEN = `node -e "process.exit(0)"`
const model = (url: string) => ({ baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 })
function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w30-${++n}`, sessionId: 's30', cwd, mode: 'auto', messages: [], userInput: 'Erfundene Aufgabe: a.txt um drei ergänzen.',
    maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 40, verifyCommand: GREEN,
    notes: false, reflection: false, criticReview: false, effortHints: false, loopGuard: false,
    ...over,
    model: model(url)
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await sleep(5)
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 2: GPU-Slot mit Vorrang', () => {
  it('Reihenfolge Auftrag > Prüfer-Fix > Prüfer > Lernen > Vorwärmen > Warmhalten', () => {
    const order = ['Auftrag', 'Prüfer-Fix', 'Prüfer', 'Lernen', 'Vorwärmen', 'Warmhalten'].map(gpuPriority)
    expect([...order].sort((a, b) => b - a)).toEqual(order)
    expect(new Set(order).size).toBe(order.length)
  })

  it('Wartende mit hoeherem Vorrang kommen zuerst dran (gleicher Vorrang: wer zuerst wartet)', async () => {
    const slot = createGpuSlot()
    const rel = await slot.acquire('Zusammenfassen')
    const got: string[] = []
    const w = (l: string) => slot.acquire(l).then((r) => { got.push(l); r() })
    const all = [w('Lernen'), w('Vorwärmen'), w('Auftrag'), w('Lernen'), w('Prüfer')]
    expect(slot.waiting()).toBe(5)
    rel()
    await Promise.all(all)
    expect(got).toEqual(['Auftrag', 'Prüfer', 'Lernen', 'Lernen', 'Vorwärmen'])
  })

  it('ein Auftrag verdraengt Lernen und Waermen sofort, den Pruefer nur ueber preempt()', async () => {
    for (const label of ['Lernen', 'Vorwärmen', 'Nachwärmen', 'Warmhalten']) {
      const slot = createGpuSlot()
      let preempted = 0
      const rel = await slot.acquire(label, undefined, { onPreempt: () => { preempted++; rel() } })
      const run = await slot.acquire('Auftrag')
      expect(preempted).toBe(1)
      expect(slot.holder()).toBe('Auftrag')
      run()
    }
    const slot = createGpuSlot()
    let preempted = 0
    const rel = await slot.acquire('Prüfer', undefined, { onPreempt: () => { preempted++; rel() } })
    const seen: (string | null)[] = []
    slot.onChange((h) => seen.push(h?.label ?? null))
    const waiting = slot.acquire('Auftrag')
    expect(preempted).toBe(0) // fragt erst (Einstellung/Karte)
    expect(slot.holderInfo()).toMatchObject({ label: 'Prüfer', preemptible: true })
    expect(slot.preempt()).toBe(true)
    expect(preempted).toBe(1)
    ;(await waiting)()
    expect(seen).toContain('Auftrag')
    // nicht verdraengbar (ohne onPreempt): preempt() = false
    const s2 = createGpuSlot()
    await s2.acquire('Zusammenfassen')
    expect(s2.preempt()).toBe(false)
  })

  it('runPreemptible: verdraengt -> Abbruch ueber das innere Signal, der Auftrag rechnet, danach wird die Arbeit nachgeholt', async () => {
    const slot = createGpuSlot()
    const log: string[] = []
    let tries = 0
    const learning = runPreemptible(slot, 'Lernen', (signal) => new Promise<string>((resolve, reject) => {
      tries++
      if (tries > 1) return resolve('gelernt')
      signal.addEventListener('abort', () => reject(new Error('Abgebrochen.')), { once: true })
    }), undefined, { onPause: () => log.push('pause') })
    await until(() => slot.holder() === 'Lernen')
    const rel = await slot.acquire('Auftrag')
    log.push('auftrag')
    rel()
    expect(await learning).toBe('gelernt')
    expect(tries).toBe(2)
    expect(log).toEqual(['pause', 'auftrag'])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 1: Warte-Beobachtung (nur lesend)', () => {
  it('parseSlots: is_processing, id_task, n_prompt_tokens_processed; frei; unlesbar', () => {
    expect(parseSlots([{ id: 0, id_task: 9, is_processing: true, n_prompt_tokens_processed: 4096, n_prompt_tokens: 20000 }])).toEqual({ busy: true, taskId: 9, processed: 4096, total: 20000 })
    expect(parseSlots([{ id: 0, is_processing: false }])).toEqual({ busy: false })
    expect(parseSlots({ error: 'x' })).toBeNull()
  })

  it('"Modell wird geladen" aus /running, dann "Server rechnet an einem anderen Auftrag" aus /upstream/<m>/slots; stop beendet die Abfragen', async () => {
    srv = await startMockServer([])
    let calls = 0
    srv.setEngine({
      running: () => ({ running: [{ model: 'm', state: ++calls < 2 ? 'starting' : 'ready' }] }),
      slotsList: [{ id: 0, id_task: 41, is_processing: true, n_prompt_tokens_processed: 1234 }]
    })
    const seen: WaitWatchEvent[] = []
    const w = watchWait(model(srv.url), (e) => seen.push(e), { intervalMs: 40 })
    await until(() => seen.some((e) => e.phase === 'server_busy'))
    w.stop()
    expect(seen[0]).toMatchObject({ phase: 'model_loading' })
    expect(seen.find((e) => e.phase === 'server_busy')).toMatchObject({ taskId: 41, processed: 1234 })
    // /upstream/<m>/slots erst bei geladenem Modell (sonst wuerde llama-swap es laden)
    const urls = srv.engineRequests.map((r) => r.url)
    expect(urls.indexOf('/upstream/m/slots')).toBeGreaterThan(urls.indexOf('/running'))
    expect(srv.engineRequests.filter((r) => r.method !== 'GET')).toHaveLength(0) // nur lesend
    const count = srv.engineRequests.length
    await sleep(150)
    expect(srv.engineRequests.length).toBe(count) // sauber beendet
  })

  it('wechselt die id_task (unser Request rechnet jetzt), endet die Phase "fremder Auftrag"', async () => {
    srv = await startMockServer([])
    let k = 0
    srv.setEngine({ slotsList: () => [{ id: 0, id_task: ++k < 3 ? 7 : 8, is_processing: true }] })
    const seen: WaitWatchEvent[] = []
    const w = watchWait(model(srv.url), (e) => seen.push(e), { intervalMs: 30 })
    await until(() => seen.some((e) => e.phase === null))
    w.stop()
    const phases = seen.map((e) => e.phase).filter((p, i, a) => p !== a[i - 1]) // gleiche Phase = nur Aktualisierung
    expect(phases).toEqual(['server_busy', null])
    expect(seen.at(-1)!.ended).toBe('server_busy')
    // ohne llama-swap: /slots direkt
    expect(srv.engineRequests.some((r) => r.url === '/slots')).toBe(true)
  })

  it('serverFree: frei/belegt/unbekannt; fetchSlotsState ohne Endpunkt = null', async () => {
    srv = await startMockServer([])
    expect(await serverFree(model(srv.url))).toBe('unknown')
    expect(await fetchSlotsState(model(srv.url), false)).toBeNull()
    srv.setEngine({ slotsList: [{ id: 0, is_processing: true }] })
    expect(await serverFree(model(srv.url))).toBe(false)
    srv.setEngine({ slotsList: [{ id: 0, is_processing: false }] })
    expect(await serverFree(model(srv.url))).toBe(true)
  })

  it('Agent: waitWatch meldet "Modell wird geladen" und "fremder Auftrag" vor dem ersten Token, die Cache-Runde speichert die Phasen', async () => {
    srv = await startMockServer([{ content: 'Antwort nach langem Warten.', delayMs: 4600 }])
    let calls = 0
    srv.setEngine({
      running: () => ({ running: [{ model: 'm', state: ++calls < 2 ? 'starting' : 'ready' }] }),
      slotsList: [{ id: 0, id_task: 3, is_processing: true, n_prompt_tokens_processed: 900 }]
    })
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url, { waitWatch: true, userInput: 'Was ist 2+2?', waitPhases: [{ phase: 'gpu_wait', label: 'Wartet auf den unabhängigen Prüfer', ms: 3000 }] }), (e) => ev.push(e))
    const waits = ev.filter((e) => e.type === 'wait_progress') as Extract<RunEvent, { type: 'wait_progress' }>[]
    expect(waits.map((w) => w.phase)).toContain('model_loading')
    expect(waits.find((w) => w.phase === 'server_busy')).toMatchObject({ taskId: 3, processed: 900 })
    const stats = (ev.filter((e) => e.type === 'context_stats') as { stats: ContextStats }[]).map((e) => e.stats).filter((s) => s.cacheHistory?.length).at(-1)
    const phases = stats?.cacheHistory?.at(-1)?.phases ?? []
    expect(phases.map((p) => p.phase)).toEqual(expect.arrayContaining(['gpu_wait', 'model_loading']))
    expect(phases[0]).toMatchObject({ phase: 'gpu_wait', ms: 3000 })
    // nach dem Ende keine weiteren Abfragen
    const count = srv.engineRequests.length
    await sleep(2300)
    expect(srv.engineRequests.length).toBe(count)
  }, 20_000)

  it('ohne waitWatch keine einzige Abfrage von /running oder /slots', async () => {
    srv = await startMockServer([{ content: 'Sofort.', delayMs: 2300 }])
    srv.setEngine({ running: { running: [{ model: 'm', state: 'ready' }] }, slotsList: [] })
    await new ForgeAgent().startRun(opts(srv.url, { userInput: 'Hallo, kurze Frage?' }), () => undefined)
    expect(srv.engineRequests.filter((r) => r.url.includes('slots'))).toHaveLength(0)
  }, 10_000)

  it('Punkt 3: langsame Vorarbeit (> 2 s) steht mit Grund in der Wartezeile und in der ersten Cache-Runde', async () => {
    srv = await startMockServer([{ content: 'Fertig gesucht.' }])
    const knowledge = {
      listSources: () => [{ id: 'k1', name: 'Handbuch', enabled: true }],
      search: async () => { await sleep(2200); return [] }
    } as unknown as RunOptions['knowledge']
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url, { userInput: 'Was steht im #Handbuch zu Wartezeiten?', knowledge }), (e) => ev.push(e))
    const prep = ev.find((e) => e.type === 'wait_progress' && e.phase === 'prep') as Extract<RunEvent, { type: 'wait_progress' }> | undefined
    expect(prep?.detail).toBe('Wissenssuche')
    const stats = (ev.filter((e) => e.type === 'context_stats') as { stats: ContextStats }[]).map((e) => e.stats).filter((s) => s.cacheHistory?.length).at(-1)
    expect(stats?.cacheHistory?.at(-1)?.phases?.[0]).toMatchObject({ phase: 'prep', label: 'Vorbereitung (Wissenssuche)' })
  }, 15_000)
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 6: Etappen ohne frischen Kontext', () => {
  const SET: MockTurn = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'Zeile drei', files: ['a.txt'] }, { title: 'Zeile vier', files: ['b.txt'] }] } }] }
  const small = { usage: { prompt_tokens: 600, completion_tokens: 5 } }
  const stageTurns = (): MockTurn[] => [
    { ...small, toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] }, { ...small, toolCalls: [{ name: 'verify', arguments: {} }] }, { ...small, content: '## Fertig\n- Geändert: a.txt' },
    { ...small, toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'vier\n' } }] }, { ...small, content: '## Fertig\n- Geändert: b.txt' }
  ]
  const prefixOk = (s: MockServer): boolean => s.requests.every((r, i) => {
    if (!i) return true
    const a = s.requests[i - 1].body.messages as object[]
    return JSON.stringify((r.body.messages as object[]).slice(0, a.length)) === JSON.stringify(a)
  })

  it('Runde N ist Praefix von Runde N+1 - auch ueber beide Etappenwechsel; kein Grund "Etappe" in der Prognose', async () => {
    srv = await startMockServer([SET, ...stageTurns()])
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url, { stages: true }), (e) => ev.push(e))
    expect((ev.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    expect(prefixOk(srv)).toBe(true)
    const hints = (ev.filter((e) => e.type === 'message' && e.message.role === 'user') as { message: { content: string } }[]).map((e) => e.message.content).filter((c) => c.startsWith(HARNESS_STAGE_PREFIX))
    expect(hints).toHaveLength(2)
    expect(JSON.stringify(srv.requests.at(-1)!.body.messages)).toContain('Zeile drei') // Etappe 2 sieht Etappe 1
    expect(ev.some((e) => e.type === 'compressed')).toBe(false)
    const reasons = (ev.filter((e) => e.type === 'context_stats') as { stats: ContextStats }[]).map((e) => e.stats.pendingCache?.reason).filter(Boolean)
    expect(reasons.join(' ')).not.toMatch(/Etappe/)
  }, 20_000)

  it('Neuversuch einer Etappe haengt ebenfalls nur an (Semantik: Etappe gilt nur mit Aenderung als erledigt)', async () => {
    srv = await startMockServer([
      SET, { ...small, content: '## Fertig\nnichts zu tun' }, // erster Versuch ohne Aenderung -> Neuversuch
      ...stageTurns()
    ])
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url, { stages: true }), (e) => ev.push(e))
    expect((ev.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    const hints = (ev.filter((e) => e.type === 'message' && e.message.role === 'user') as { message: { content: string } }[]).map((e) => e.message.content).filter((c) => c.startsWith(HARNESS_STAGE_PREFIX))
    expect(hints).toHaveLength(3)
    expect(hints[1]).toContain('Zweiter Versuch')
    expect(prefixOk(srv)).toBe(true)
  }, 20_000)

  it('Etappenwechsel kurz vor der Schwelle: genau EINMAL komprimieren; weit unter der Schwelle: nie', async () => {
    const at = contextLimits(98304, 40).compressAt
    const near = Math.round(at * (STAGE_COMPRESS_NEAR + 0.05))
    srv = await startMockServer([{ ...SET, usage: { prompt_tokens: near, completion_tokens: 5 } }, ...stageTurns()])
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url, { stages: true }), (e) => ev.push(e))
    expect(ev.filter((e) => e.type === 'compressed')).toHaveLength(1)
    expect((ev.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    await srv.close()
    srv = await startMockServer([{ ...SET, usage: { prompt_tokens: Math.round(at * 0.5), completion_tokens: 5 } }, ...stageTurns()])
    const ev2: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url, { stages: true }), (e) => ev2.push(e))
    expect(ev2.filter((e) => e.type === 'compressed')).toHaveLength(0)
  }, 20_000)
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 7: Prognose gegen den wirklichen Slot-Inhalt', () => {
  const SYS = { role: 'system', content: 'S'.repeat(5000) }
  const hist = (k: number): object[] => Array.from({ length: k }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `N ${i} ` + 'v'.repeat(4000) }))
  const segs = (msgs: object[]): PromptSeg[] => promptSegments('m', 'reasoning_effort=medium', msgs, [{ type: 'function', function: { name: 'read_file' } }])
  const sent = (tag: string, s: PromptSeg[], extra: Partial<SentPrompt> = {}): SentPrompt => ({ tag, segs: s, at: 1, ...extra })
  const pct = (p: { reuseTokensEst: number; newTokensEst: number }): number => Math.round((p.reuseTokensEst / (p.reuseTokensEst + p.newTokensEst)) * 100)

  it('frischer Kontext nach langem Verlauf: ehrlich niedrig (nur System + Tools), nicht die Quote gegen den eigenen Vorgaenger', () => {
    const long = sent('main:s', segs([SYS, ...hist(24)]))
    const freshCtx = segs([SYS, { role: 'user', content: 'Aufgabe' }, { role: 'user', content: 'Etappe 2/3 …' + 'x'.repeat(4000) }])
    const p = predictCache({ tag: 'main:s', cur: freshCtx, prevOwn: long, prevSlot: long })
    expect(pct(p)).toBeLessThan(80)
    expect(pct(p)).toBeGreaterThan(0)
  })

  it('Slot haelt mehr als der eigene Vorgaenger (z. B. Vorwaermen unter anderem Absender): die Prognose glaubt dem Slot', () => {
    const own = sent('main:s', segs([SYS, ...hist(2)]))
    const warm = sent('main:entwurf', segs([SYS, ...hist(20)]), { label: 'Vorwärmen' })
    const cur = segs([SYS, ...hist(21)])
    const p = predictCache({ tag: 'main:s', cur, prevOwn: own, prevSlot: warm })
    expect(pct(p)).toBeGreaterThan(90)
  })

  it('unveraendert: eigener Vorgaenger liegt auf dem Platz -> hoch, ohne Grund', () => {
    const prev = sent('main:s', segs([SYS, ...hist(10)]))
    const p = predictCache({ tag: 'main:s', cur: segs([SYS, ...hist(11)]), prevOwn: prev, prevSlot: prev })
    expect(pct(p)).toBeGreaterThan(90)
    expect(p.reason).toBeUndefined()
  })
})
