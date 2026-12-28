// Welle 39: Cache-Killer (Pruefung der Gemini-Liste). Aufgeschobener Auto-Pruefer ohne Slot-Speicher, kein Lernaufruf mit fremdem
// Praefix, strengeres Auto-Lernen, komprimierter Stand ueberlebt einen Neustart, KV-Cache je Chat beim Wechsel, Doktor-Warnung
// "Denktext wird verworfen", Profil Schnell/Gruendlich. Ausschliesslich erfundene Testdaten; Modell = lokaler Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { onSlotChange, resetKvRegistry, type SlotChange } from '../src/core/llm/kvcache'
import { MemoryStore } from '../src/core/memory/store'
import { RunLearnLog } from '../src/core/memory/learn'
import { SettingsSchema, TASKS_TOOL, type ChatMessage, type ModelConfig, type PrueferState, type RunEvent, type RunOptions, type TrustReport } from '../src/core/types'
import { createIdleGate } from '../src/main/idle-gate'
import { createGpuSlot, runPreemptible } from '../src/main/gpu-slot'
import { autoTriggerDue, PrueferManager, type PrueferRunFlowArgs } from '../src/main/pruefer-flow'
import { autoPrueferPossible, withReloadNote } from '../src/main/pruefer'
import { fileViewStore, removeView, viewFile } from '../src/main/compressed-views'
import { ChatSlotCache, chatSlotFile, CHAT_SLOT_MAX } from '../src/main/chat-slots'
import { engineItem, PRESERVE_REASONING_DETAIL } from '../src/main/doctor'
import { profileFor, profileOptions } from '../src/main/quality-profile'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w39-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
const GREEN = 'node -e "process.exit(0)"'
const json = (x: unknown): string => JSON.stringify(x)
const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const F = (t = 'erledigt'): MockTurn => ({ content: `## Fertig\n- ${t}` })
const w = (p: string, c: string): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path: p, content: c } }] })
const v: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return { runId: `w39-${++n}`, sessionId: 's39', cwd, mode: 'auto', messages: [], userInput: 'Ergänze a.txt.', maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: GREEN, model: cfg(url), ...over }
}
async function runWith(agent: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => ev.push(e))
  return ev
}
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Lernaufruf mit eigenem (fremdem) Systemprompt statt Fortsetzung des Verlaufs? */
const foreignLearn = (r: { body: Record<string, unknown> }): boolean => {
  const first = (r.body.messages as { role: string; content: string }[] | undefined)?.[0]
  return first?.role === 'system' && /Du bist der Lernspeicher|leitest aus einem behobenen/.test(first.content)
}

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 1: automatischer Pruefer ohne Slot-Speicher erst im Leerlauf, verdraengbar', () => {
  it('Ausloeser ist NICHT "jeder Auftrag": nur gruen, >= 3 Etappen/Dateien, nicht im Plan-Modus; Profil Schnell = nie', () => {
    const base = { status: 'success' as const, verifyGreen: true, mode: 'auto' as const, stages: 0, files: 0 }
    expect(autoTriggerDue(base)).toBe(false)
    expect(autoTriggerDue({ ...base, files: 2 })).toBe(false)
    expect(autoTriggerDue({ ...base, files: 3 })).toBe(true)
    expect(autoTriggerDue({ ...base, stages: 3 })).toBe(true)
    expect(autoTriggerDue({ ...base, files: 3, verifyGreen: false })).toBe(false)
    expect(autoTriggerDue({ ...base, files: 3, profile: 'schnell' })).toBe(false)
    expect(autoTriggerDue({ ...base, files: 3, profile: 'gruendlich' })).toBe(true)
    // Einstellung bleibt an
    expect(SettingsSchema.parse({}).agent.autoPruefer).toBe(true)
  })

  it('Welle 72: von selbst nur mit wirksamem --slot-save-path (sonst bleibt nur der Knopf)', () => {
    expect(autoPrueferPossible('s', undefined, new Set())).toBe(false)
    expect(autoPrueferPossible('s', {}, new Set())).toBe(false)
    expect(autoPrueferPossible('s', { slotSavePath: '/slots' }, new Set())).toBe(true)
    expect(autoPrueferPossible('s', { slotSavePath: '/slots' }, new Set(['s']))).toBe(false) // Laden schlug fehl
  })

  it('Manager: automatisch -> runFlow mit auto; Knopf ohne; Profil Schnell startet nichts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w39-pm-'))
    try {
      const calls: PrueferRunFlowArgs[] = []
      const report = { summary: 'ok', rounds: 0 } as unknown as TrustReport
      const m = new PrueferManager({
        stateDir: () => join(dir, 'pruefer'),
        broadcast: (_s: PrueferState) => undefined,
        getSession: () => ({ cwd: dir, messages: [{ role: 'user', content: 'Baue eine erfundene Liste.', createdAt: 1 }] }),
        runFlow: async (a) => (calls.push(a), report),
        startFix: () => ({ runId: 'fix' }),
        waitRun: async () => ({ status: 'success' }),
        autoEnabled: () => true
      })
      const end = { runId: 'r1', sessionId: 's1', userInput: 'Baue drei Dateien.', status: 'success' as const, verifyGreen: true, mode: 'auto' as const, stages: 0, files: 3 }
      m.onRunEnd({ ...end, profile: 'schnell' })
      await tick()
      expect(calls).toHaveLength(0)
      m.onRunEnd({ ...end, runId: 'r2' })
      await tick()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.auto).toBe(true)
      expect(m.start('s1', 'knopf').ok).toBe(true)
      await tick()
      expect(calls[1]!.auto).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Leerlauf-Tor: wartet bis idleMs ohne Aktivitaet und ohne Auftrag', async () => {
    let busy = false
    const g = createIdleGate({ idleMs: 60, busy: () => busy, pollMs: 10 })
    g.note()
    expect(g.idle()).toBe(false)
    const t0 = Date.now()
    await g.wait()
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50)
    busy = true
    let done = false
    const p = g.wait().then(() => { done = true })
    await tick(40)
    expect(done).toBe(false)
    busy = false
    await p
    const ctl = new AbortController()
    g.note()
    const q = g.wait(ctl.signal)
    ctl.abort()
    await expect(q).rejects.toThrow('abgebrochen')
  })

  it('verdraengbar: Tippen pausiert den Pruefer-Aufruf, er wird erst im naechsten Leerlauf nachgeholt', async () => {
    const slot = createGpuSlot()
    const g = createIdleGate({ idleMs: 50, busy: () => false, pollMs: 5 })
    const off = g.onActivity(() => { const h = slot.holderInfo(); if (h?.label === 'Prüfer' && h.preemptible) slot.preempt() })
    const starts: number[] = []
    let pauses = 0
    const p = runPreemptible(slot, 'Prüfer', (sig) => new Promise<string>((resolve, reject) => {
      starts.push(Date.now())
      const t = setTimeout(() => resolve('fertig'), 80)
      sig.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abgebrochen')) })
    }), undefined, { gate: (s) => g.wait(s), maxRestarts: 50, onPause: () => { pauses++ } })
    await tick(20)
    expect(starts).toHaveLength(1)
    const typedAt = Date.now()
    g.note() // Benutzer tippt
    await tick(20)
    expect(pauses).toBe(1)
    expect(slot.holder()).toBeNull() // Platz frei fuer das Vorwaermen/den Auftrag
    expect(await p).toBe('fertig')
    expect(starts).toHaveLength(2)
    expect(starts[1]! - typedAt).toBeGreaterThanOrEqual(45) // erst nach dem Leerlauf neu gestartet
    off()
  })

  it('Bericht nennt die Nachlade-Kosten ehrlich (nur ohne geladene Slot-Sicherung)', () => {
    const r = { summary: 'Belegt.' } as TrustReport
    expect(withReloadNote(r, null, { ok: true, promptTokens: 30000, cachedTokens: 2000 }).summary).toMatch(/28\.000 Tokens neu eingelesen/)
    expect(withReloadNote(r, true, { ok: true, promptTokens: 30000, cachedTokens: 29000 }).summary).toBe('Belegt.')
    expect(withReloadNote(r, null, { ok: true, alreadyWarm: true }).summary).toBe('Belegt.')
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 2: Lernen am Laufende ohne fremdes Praefix und nur, wenn etwas behoben wurde', () => {
  const ev = (e: unknown): RunEvent => e as RunEvent
  it('shouldLearn: Routine-Lauf (2 Dateien, alles gruen) lernt nicht mehr; rot -> gruen bzw. Korrektur schon; strikt nur das', () => {
    const routine = new RunLearnLog()
    routine.observe(ev({ type: 'file_changed', runId: 'r', path: 'a.ts' }))
    routine.observe(ev({ type: 'file_changed', runId: 'r', path: 'b.ts' }))
    routine.observe(ev({ type: 'verify_result', runId: 'r', ok: true, output: 'ok' }))
    expect(routine.shouldLearn()).toBe(false)

    const fixed = new RunLearnLog()
    fixed.observe(ev({ type: 'verify_result', runId: 'r', ok: false, output: 'FAIL: erfunden' }))
    fixed.observe(ev({ type: 'tool_call', runId: 'r', call: { id: 'c1', name: 'write_file', arguments: { path: 'a.ts', content: 'x' } } }))
    fixed.observe(ev({ type: 'tool_result', runId: 'r', callId: 'c1', name: 'write_file', ok: true, output: 'geschrieben' }))
    fixed.observe(ev({ type: 'file_changed', runId: 'r', path: 'a.ts' }))
    fixed.observe(ev({ type: 'verify_result', runId: 'r', ok: true, output: 'ok' }))
    expect(fixed.fixedRedToGreen()).toBe(true)
    expect(fixed.shouldLearn(true)).toBe(true)

    const corrected = new RunLearnLog()
    corrected.observe(ev({ type: 'steer', runId: 'r', id: 'x', text: 'Nein, nimm die andere Datei.', state: 'injected' }))
    corrected.observe(ev({ type: 'file_changed', runId: 'r', path: 'a.ts' }))
    expect(corrected.shouldLearn(true)).toBe(true)

    const guarded = new RunLearnLog()
    guarded.observe(ev({ type: 'loop_guard', runId: 'r', kind: 'critic', detail: 'Mangel' }))
    guarded.observe(ev({ type: 'file_changed', runId: 'r', path: 'a.ts' }))
    expect(guarded.shouldLearn()).toBe(true) // Gruendlich: Waechter/Kritiker musste eingreifen
    expect(guarded.shouldLearn(true)).toBe(false) // Schnell: nur rot -> gruen
  })

  it('Verlauf an der Kompressionsgrenze: kein Lernaufruf mit eigenem kurzen Prompt (verdraengte sonst den ganzen Slot)', async () => {
    const memDir = await mkdtemp(join(tmpdir(), 'forge-w39-mem-'))
    try {
      const VERIFY = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}"`
      const longEnd: MockTurn = { content: '## Fertig\n- drei ergänzt\n' + Array.from({ length: 400 }, (_, i) => `Erfundene Erklärung Nummer ${i}. `).join('') } // nummeriert: 400-mal derselbe Satz waere eine Schleife (Welle 78)
      const script = (): MockTurn[] => [w('a.txt', 'eins\nzwei\n'), v, w('a.txt', 'eins\ndrei\n'), v, longEnd, { content: 'REGEL: erfunden' }, { content: 'REGEL: erfunden' }]
      // 1) ohne Grenze: gemessener Stand vor der Schlussantwort; gelernt wird als Fortsetzung (kein fremder Prompt)
      srv = await startMockServer(script())
      const ev1 = await runWith(new ForgeAgent(), baseOpts(srv.url, { verifyCommand: VERIFY, memory: new MemoryStore(() => memDir), autoLearn: true }))
      // Stand vor dem letzten Request (Prognose = vor dem Senden), also ohne die lange Schlussantwort
      const used = ev1.filter((e) => e.type === 'context_stats').map((e) => (e as Extract<RunEvent, { type: 'context_stats' }>).stats).filter((st) => !!st.pendingCache).at(-1)!.usedTokens
      expect(srv.requests.some(foreignLearn)).toBe(false)
      expect(srv.requests.some((r) => json(r.body.messages).includes('[Harness] Lernspeicher'))).toBe(true)
      await srv.close()
      // 2) Grenze knapp ueber dem Stand vor der Schlussantwort: danach passt der Verlauf nicht mehr -> nicht lernen statt fremd
      resetKvRegistry()
      srv = await startMockServer(script())
      const pct = ((used + 800) / 98304) * 100
      const seen: SlotChange[] = []
      const off = onSlotChange((c) => seen.push(c))
      const ev2 = await runWith(new ForgeAgent(), baseOpts(srv.url, { verifyCommand: VERIFY, memory: new MemoryStore(() => mkdtempSync(join(tmpdir(), 'forge-w39-mem2-'))), autoLearn: true, compressThresholdPct: pct }))
      off()
      expect(ev2.some((e) => e.type === 'done' && e.status === 'success')).toBe(true)
      expect(srv.requests.some(foreignLearn)).toBe(false)
      expect(seen.some((c) => c.tag === 'Lernen')).toBe(false)
      expect(seen.every((c) => !c.displaced)).toBe(true)
    } finally {
      await rm(memDir, { recursive: true, force: true })
    }
  }, 60_000)
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 3: komprimierter Stand ueberlebt einen Neustart', () => {
  const bigHistory = (): ChatMessage[] => {
    const out: ChatMessage[] = [{ role: 'user', content: 'Erfundene große Aufgabe', createdAt: 1 }]
    for (let i = 0; i < 10; i++) {
      out.push({ role: 'assistant', content: '', toolCalls: [{ id: `r${i}`, name: 'read_file', arguments: { path: `f${i}.txt` } }], createdAt: 10 + i * 2 })
      out.push({ role: 'tool', content: `f${i}.txt (Zeilen 1-400 von 400)\n` + 'zeile mit inhalt '.repeat(900), toolCallId: `r${i}`, toolName: 'read_file', ok: true, createdAt: 11 + i * 2 })
    }
    out.push({ role: 'assistant', content: '## Fertig\n- gelesen', createdAt: 100 })
    return out
  }

  it('nach Kompression + "Neustart" (neuer Agent) gleiches Praefix wie vorher; ohne Speicher unkomprimiert; geaendert = ungueltig', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w39-views-'))
    try {
      const store = fileViewStore(() => dir)
      srv = await startMockServer([{ content: 'Zusammenfassung (erfunden)' }, F('eins'), { content: 'w' }, { content: 'w' }, { content: 'w' }, { content: 'w' }])
      const m = cfg(srv.url)
      const a1 = new ForgeAgent()
      a1.setViewStore(store)
      const hist = bigHistory()
      const ev = await runWith(a1, baseOpts(srv.url, { model: m, messages: hist, sessionId: 'sv1', userInput: 'Weiter mit Teil 2.', compressThresholdPct: 20 }))
      expect(ev.some((e) => e.type === 'compressed')).toBe(true)
      expect(existsSync(viewFile(dir, 'sv1')!)).toBe(true)
      const after = [...hist, ...msgsOf(ev)]
      const k = srv.requests.length
      await a1.prewarm(baseOpts(srv.url, { model: m, messages: after, sessionId: 'sv1', compressThresholdPct: 20 }))
      const a2 = new ForgeAgent() // "Neustart": nichts im Speicher
      a2.setViewStore(fileViewStore(() => dir))
      await a2.prewarm(baseOpts(srv.url, { model: m, messages: after, sessionId: 'sv1', compressThresholdPct: 20 }))
      expect(json(srv.requests[k + 1]!.body.messages)).toBe(json(srv.requests[k]!.body.messages))
      const a3 = new ForgeAgent() // ohne Speicher (altes Verhalten): unkomprimiert = anderes, viel groesseres Praefix
      await a3.prewarm(baseOpts(srv.url, { model: m, messages: after, sessionId: 'sv1', compressThresholdPct: 20 }))
      expect(json(srv.requests[k + 2]!.body.messages).length).toBeGreaterThan(json(srv.requests[k]!.body.messages).length * 1.5)
      // Chat zurueckgespult (erste Nachricht anders) -> gespeicherter Stand passt nicht und wird nicht genutzt
      const a4 = new ForgeAgent()
      a4.setViewStore(fileViewStore(() => dir))
      const changed = [{ ...after[0]!, content: 'Andere erfundene Aufgabe' }, ...after.slice(1)]
      await a4.prewarm(baseOpts(srv.url, { model: m, messages: changed, sessionId: 'sv1', compressThresholdPct: 20 }))
      expect(json(srv.requests[k + 3]!.body.messages)).toContain('Andere erfundene Aufgabe')
      expect(json(srv.requests[k + 3]!.body.messages).length).toBeGreaterThan(json(srv.requests[k]!.body.messages).length * 1.5)
      removeView(dir, 'sv1')
      expect(existsSync(viewFile(dir, 'sv1')!)).toBe(false)
      expect(viewFile(dir, '../boese')).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 4: KV-Cache je Chat beim Wechsel (nur mit --slot-save-path)', () => {
  type C = { model: string }
  function cache(o: { enabled?: boolean; onSlot?: () => string | undefined; restoreOk?: boolean; index?: string } = {}) {
    const log: string[] = []
    const cleaned: string[] = []
    let on: string | undefined = undefined
    const c = new ChatSlotCache<C>({
      enabled: () => o.enabled !== false,
      onSlot: o.onSlot ?? (() => on),
      save: async (_m, f) => (log.push(`save ${f}`), true),
      restore: async (_m, f) => (log.push(`restore ${f}`), o.restoreOk !== false),
      cleanup: (f) => cleaned.push(f),
      ...(o.index ? { indexFile: () => o.index! } : {})
    })
    return { c, log, cleaned, set: (id: string | undefined) => { on = id } }
  }
  const M: C = { model: 'Qwen3.8-27B-lokal' }

  it('A -> B -> A: A gesichert, beim Zurueck geladen; Trefferquote gut = bleibt an', async () => {
    const t = cache()
    t.set('a1')
    const s1 = await t.c.switchTo('b1', M)
    expect(s1).toEqual({ saved: 'a1', restored: null })
    t.set('b1')
    const s2 = await t.c.switchTo('a1', M)
    expect(s2).toEqual({ saved: 'b1', restored: true })
    expect(t.log).toEqual([`save ${chatSlotFile('a1')}`, `save ${chatSlotFile('b1')}`, `restore ${chatSlotFile('a1')}`])
    t.c.afterWarm(s2, { ok: true, promptTokens: 20000, cachedTokens: 19800 })
    expect(t.c.disabled).toBe(false)
    expect(t.c.hits).toBe(1)
    expect(t.c.has('a1', M.model)).toBe(false) // Sicherung verbraucht (a1 liegt jetzt auf dem Platz)
    // gleicher Chat liegt schon auf dem Platz -> nichts laden; eine (veraltete) Sicherung von ihm faellt weg
    t.set('b1')
    expect(t.c.has('b1', M.model)).toBe(true)
    expect(await t.c.switchTo('b1', M)).toEqual({ restored: null })
    expect(t.c.has('b1', M.model)).toBe(false)
  })

  it('schlechte Trefferquote nach dem Laden -> bis zum Neustart aus, Dateien geloescht', async () => {
    const t = cache()
    t.set('a1')
    await t.c.switchTo('b1', M)
    t.set('b1')
    const sw = await t.c.switchTo('a1', M)
    t.c.afterWarm(sw, { ok: true, promptTokens: 20000, cachedTokens: 3000 })
    expect(t.c.disabled).toBe(true)
    expect(t.cleaned).toContain(chatSlotFile('b1'))
    expect(await t.c.switchTo('b1', M)).toEqual({ restored: null })
  })

  it('LRU: hoechstens CHAT_SLOT_MAX Chats, aeltester fliegt samt Datei; anderes Modell wird nicht geladen; Merkliste ueberlebt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w39-slots-'))
    try {
      const index = join(dir, 'chat-slots.json')
      const t = cache({ index })
      for (let i = 0; i <= CHAT_SLOT_MAX; i++) {
        t.set(`c${i}`)
        await t.c.switchTo(`c${i + 1}`, M)
      }
      expect(t.c.entries().map((e) => e.sessionId)).toEqual(['c1', 'c2', 'c3', 'c4'])
      expect(t.cleaned).toContain(chatSlotFile('c0'))
      t.set('x')
      expect((await t.c.switchTo('c2', { model: 'anderes-modell' })).restored).toBeNull()
      const again = cache({ index }) // "Neustart"
      expect(again.c.has('c3', M.model)).toBe(true)
      expect(JSON.parse(readFileSync(index, 'utf8')).entries.length).toBeLessThanOrEqual(CHAT_SLOT_MAX)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ohne --slot-save-path bzw. Einstellung aus: nichts passiert; Einstellung Standard an', async () => {
    const t = cache({ enabled: false })
    t.set('a1')
    expect(await t.c.switchTo('b1', M)).toEqual({ restored: null })
    expect(await t.c.saveSession('a1', M)).toBe(false)
    expect(t.log).toEqual([])
    expect(SettingsSchema.parse({}).agent.chatSlots).toBe(true)
    expect(chatSlotFile('A-b_c!')).toMatch(/^forge-chat-[a-z0-9-]+\.bin$/)
  })

  it('Laden scheitert -> Eintrag weg, kein Abschalten', async () => {
    const t = cache({ restoreOk: false })
    t.set('a1')
    await t.c.switchTo('b1', M)
    t.set('b1')
    const sw = await t.c.switchTo('a1', M)
    expect(sw.restored).toBe(false)
    expect(t.c.has('a1', M.model)).toBe(false)
    expect(t.c.disabled).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 5: Doktor warnt bei supports_preserve_reasoning = false', () => {
  const rep = { summary: 'Engine: erfunden.', template: 'Template-Selbsttest: ok.', ram: '' }
  it('Hybrid + false -> gelb mit Erklaerung und --chat-template-file; true bzw. kein Hybrid -> Info', () => {
    const it1 = engineItem({ ...rep, preserveReasoning: false, hybrid: true })
    expect(it1.level).toBe('warn')
    expect(it1.detail).toContain(PRESERVE_REASONING_DETAIL)
    expect(it1.fix).toMatch(/--chat-template-file/)
    expect(it1.fix).toMatch(/Forge ändert keine Server-Einstellungen/)
    expect(engineItem({ ...rep, preserveReasoning: true, hybrid: true }).level).toBe('info')
    expect(engineItem({ ...rep, preserveReasoning: false, hybrid: false }).level).toBe('info')
    expect(engineItem({ ...rep }).level).toBe('info')
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 6: Profil Schnell / Gruendlich', () => {
  it('Auswahl: Lauf > Chat > Einstellung (Standard gruendlich); Wirkung auf die Lauf-Optionen', () => {
    const s = SettingsSchema.parse({})
    expect(s.agent.profile).toBe('gruendlich')
    expect(profileFor(undefined, undefined, s)).toBe('gruendlich')
    expect(profileFor(undefined, 'schnell', s)).toBe('schnell')
    expect(profileFor('gruendlich', 'schnell', s)).toBe('gruendlich')
    expect(profileFor(undefined, undefined, { agent: { ...s.agent, profile: 'schnell' } })).toBe('schnell')
    expect(profileOptions('gruendlich')).toEqual({})
    expect(profileOptions('schnell')).toEqual({ criticSkipGreen: true, autoLearnStrict: true, noErrorResearch: true })
    expect(profileOptions('gruendlich', true)).toEqual({ criticSkipGreen: false, autoLearnStrict: false }) // Welle 72: ausdruecklich gewaehlt
    expect(SettingsSchema.parse({ agent: { profile: 'quatsch' } }).agent.profile).toBe('gruendlich')
  })

  it('KV-Diagnose: Routine-Lauf im Profil Schnell sendet nur Hauptverlauf-Aufrufe (kein fremdes Praefix, kein Kritiker, kein Lernen)', async () => {
    const memDir = await mkdtemp(join(tmpdir(), 'forge-w39-mem3-'))
    try {
      srv = await startMockServer([w('a.txt', 'eins\nzwei\n'), w('b.txt', 'b\n'), v, F('a und b'), { content: 'REGEL: erfunden' }, { content: 'KEINE' }])
      const seen: SlotChange[] = []
      const off = onSlotChange((c) => seen.push(c))
      const ev = await runWith(new ForgeAgent(), baseOpts(srv.url, { memory: new MemoryStore(() => memDir), autoLearn: true, criticReview: true, ...profileOptions('schnell') }))
      off()
      expect(ev.some((e) => e.type === 'done' && e.status === 'success')).toBe(true)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((c) => c.tag === 'main:s39')).toBe(true)
      expect(seen.every((c) => !c.displaced)).toBe(true)
      expect(srv.requests.some(foreignLearn)).toBe(false)
      expect(srv.requests.some((r) => json(r.body.messages).includes('[Harness] Lernspeicher'))).toBe(false)
      expect(ev.some((e) => e.type === 'loop_guard' && e.kind === 'critic')).toBe(false)
    } finally {
      await rm(memDir, { recursive: true, force: true })
    }
  })

  it('Gruendlich (gleicher Lauf): Kritiker laeuft weiter (bisheriges Verhalten)', async () => {
    srv = await startMockServer([w('a.txt', 'eins\nzwei\n'), w('b.txt', 'b\n'), v, F('a und b'), { content: 'OK – keine Mängel.' }, F('a und b')])
    const ev = await runWith(new ForgeAgent(), baseOpts(srv.url, { criticReview: true, ...profileOptions('gruendlich', true) }))
    expect(ev.some((e) => e.type === 'loop_guard' && e.kind === 'critic')).toBe(true)
    void TASKS_TOOL
  })
})
