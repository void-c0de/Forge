// Welle 24: Lesebestaetigung an Benutzer-Nachrichten (gesendet -> gelesen, Warteschlange, Steuer-Nachricht, Fehlstart, Tooltips,
// Feld nicht im Request) und Zusatz: Karte "Weiter" in der App fuer ALLE Endgruende (gleiche Liste wie am PC, auch wenn die App das
// Laufende verpasst hat, Absturz-Fortsetzen). Nur erfundene Testdaten, kein Modell, keine echten Chats.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, RunEvent, RunSummary } from '../src/core/types'
import { RUN_END_REASONS } from '../src/core/types'
import { applyDelivery, deliveryOf, deliveryTracker, deliveryView, sinceText } from '../src/core/delivery'
import { toOpenAiMessages } from '../src/core/llm/openai-client'
import { runEndToast } from '../src/core/run-end'
import * as appTypes from '../mobile/src/lib/types'
import { RUN_END_TOASTS, initialState, interruptedText as appInterruptedText, markFailed, offersFromInterrupted, offersFromRuns, reduceEvent, runEndToast as appRunEndToast, type State } from '../mobile/src/state/reducer'

const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('../src/main/settings', () => ({
  dataDir: () => {
    mkdirSync(h.dir, { recursive: true })
    return h.dir
  },
  writeJsonAtomic: (p: string, d: unknown) => {
    writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8')
    renameSync(p + '.tmp', p)
  },
  loadSettings: () => {
    throw new Error('nicht im Test')
  }
}))
import { createSession, getSession, saveSession, setMessageDelivery } from '../src/main/sessions'
import { ALLOWED_CALLS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'
import { interruptedText as pcInterruptedText } from '../src/renderer/src/state/store'

const T = 1_760_000_000_000
const user = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content, createdAt: T, ...extra })

describe('Welle 24: Status-Uebergaenge im Hauptprozess (deliveryTracker)', () => {
  it('gesendet -> gelesen beim ersten Einlese-Fortschritt; Modell-Laden zaehlt nicht', () => {
    const step = deliveryTracker('r1')
    const m = step({ type: 'message', runId: 'r1', message: user('Erfundene Aufgabe', { runId: 'r1' }) })
    expect(m.event.type === 'message' && m.event.message.delivery).toBe('sent')
    expect(m.update).toBeUndefined()
    expect(step({ type: 'wait_progress', runId: 'r1', phase: 'model_loading' }).update).toBeUndefined()
    expect(step({ type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 10, total: 100 }).update).toEqual({ createdAt: T, state: 'read' })
    // nur einmal
    expect(step({ type: 'token', runId: 'r1', text: 'x', channel: 'content' }).update).toBeUndefined()
  })

  it('gesendet -> gelesen beim ersten Token (Prompt ganz aus dem KV-Cache, kein Fortschritt)', () => {
    const step = deliveryTracker('r2')
    step({ type: 'message', runId: 'r2', message: user('Erfunden', { runId: 'r2' }) })
    expect(step({ type: 'token', runId: 'r2', text: 'Hm', channel: 'reasoning' }).update).toEqual({ createdAt: T, state: 'read' })
  })

  it('Fehlstart: fataler Fehler vor dem Einlesen -> nicht zugestellt; Abbruch vorher bleibt "gesendet"', () => {
    const a = deliveryTracker('r3')
    a({ type: 'message', runId: 'r3', message: user('Erfunden', { runId: 'r3' }) })
    expect(a({ type: 'error', runId: 'r3', message: 'Verbindung verweigert', fatal: true }).update).toEqual({ createdAt: T, state: 'failed' })
    const b = deliveryTracker('r4')
    b({ type: 'message', runId: 'r4', message: user('Erfunden', { runId: 'r4' }) })
    expect(b({ type: 'error', runId: 'r4', message: 'Neuversuch', fatal: false }).update).toBeUndefined()
    expect(b({ type: 'done', runId: 'r4', status: 'aborted', finalMessage: '', verifyGreen: false }).update).toBeUndefined()
  })

  it('Steuer-Nachricht (ohne runId) und Harness-Hinweise bleiben ohne Feld = gelesen; fremde Laeufe zaehlen nicht', () => {
    const step = deliveryTracker('r5')
    step({ type: 'message', runId: 'r5', message: user('Erfunden', { runId: 'r5' }) })
    const steer = step({ type: 'message', runId: 'r5', message: user('Bitte auch die Kopfzeile', { createdAt: T + 5 }) })
    expect(steer.event.type === 'message' && steer.event.message.delivery).toBeUndefined()
    expect(deliveryOf({})).toBe('read')
    expect(step({ type: 'token', runId: 'anderer-lauf', text: 'x', channel: 'content' }).update).toBeUndefined()
  })
})

describe('Welle 24: Anzeige und Speicherung', () => {
  it('Tooltip-Texte und Haekchen', () => {
    expect(deliveryView('read')).toMatchObject({ icon: '✓✓', tooltip: 'Gelesen von Forge', cls: 'read' })
    expect(deliveryView('sent')).toMatchObject({ icon: '✓', tooltip: 'Gesendet' })
    expect(deliveryView('sent', true)).toMatchObject({ icon: '✓', tooltip: 'Wartet in der Warteschlange' })
    expect(deliveryView('failed').icon).toBe('!')
    expect(deliveryView('failed').tooltip).toContain('Nicht zugestellt')
    expect(deliveryView('failed').tooltip).toContain('Neu senden')
  })

  it('relative Zeit: "vor 1 Minute" wie in Claude Desktop', () => {
    expect(sinceText(T, T + 10_000)).toBe('gerade eben')
    expect(sinceText(T, T + 61_000)).toBe('vor 1 Minute')
    expect(sinceText(T, T + 5 * 60_000)).toBe('vor 5 Minuten')
    expect(sinceText(T, T + 60 * 60_000)).toBe('vor 1 Stunde')
    expect(sinceText(T, T + 3 * 3600_000)).toBe('vor 3 Stunden')
    expect(sinceText(T, T + 30 * 3600_000)).toBe('gestern')
  })

  it('Feld delivery geht nie ans Modell (Request gleich, KV-Praefix unveraendert)', () => {
    const plain: ChatMessage[] = [{ role: 'system', content: 'S', createdAt: 1 }, user('Erfunden')]
    const marked: ChatMessage[] = [plain[0], { ...plain[1], delivery: 'read', runId: 'r1' }]
    expect(JSON.stringify(toOpenAiMessages(marked))).toBe(JSON.stringify(toOpenAiMessages(plain)))
    expect(JSON.stringify(toOpenAiMessages(marked))).not.toContain('delivery')
  })

  it('applyDelivery findet die Nachricht ueber createdAt, sonst den Lauf, sonst die letzte "gesendete"', () => {
    const msgs: ChatMessage[] = [user('alt', { createdAt: 1 }), { role: 'assistant', content: 'a', createdAt: 2 }, user('neu', { createdAt: 3, delivery: 'sent', runId: 'r9' })]
    expect(applyDelivery(msgs, { runId: 'r9', createdAt: 3, state: 'read' })[2].delivery).toBe('read')
    expect(applyDelivery(msgs, { runId: 'r9', createdAt: 999, state: 'read' })[2].delivery).toBe('read')
    expect(applyDelivery(msgs, { runId: 'x', createdAt: 999, state: 'failed' })[2].delivery).toBe('failed')
    expect(applyDelivery(msgs, { runId: 'r9', createdAt: 3, state: 'sent' })).toBe(msgs) // unveraendert
  })

  describe('Speicherung in der Sitzung', () => {
    let base = ''
    beforeEach(async () => {
      base = await mkdtemp(join(tmpdir(), 'forge-w24-'))
      h.dir = join(base, 'daten')
    })
    afterEach(async () => { await rm(base, { recursive: true, force: true }) })

    it('setMessageDelivery speichert den Status, alte Chats ohne Feld bleiben unveraendert (= gelesen)', () => {
      mkdirSync(join(base, 'projekt'), { recursive: true })
      const s = createSession(join(base, 'projekt'), 'auto', 'm')
      s.messages = [user('aus altem Chat', { createdAt: 1 }), user('Erfunden', { createdAt: T, runId: 'r1', delivery: 'sent' })]
      saveSession(s)
      expect(setMessageDelivery(s.id, { runId: 'r1', createdAt: T, state: 'read' })).toBe(true)
      const back = getSession(s.id)
      expect(back.messages[1].delivery).toBe('read')
      expect(back.messages[0].delivery).toBeUndefined()
      expect(setMessageDelivery(s.id, { runId: 'r1', createdAt: T, state: 'read' })).toBe(false) // schon so
    })
  })

  it('Fernzugriff: Absturz-Hinweis ist fuer die App lesbar und schliessbar', () => {
    expect(ALLOWED_CALLS.has(IPC.RUN_INTERRUPTED)).toBe(true)
    expect(ALLOWED_CALLS.has(IPC.RUN_INTERRUPTED_DISMISS)).toBe(true)
  })
})

describe('Welle 24: App-Kopien bleiben gleich', () => {
  const body = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8').split('\n').filter((l) => !l.startsWith('//') && !l.startsWith('import ')).join('\n')
  it('mobile/src/lib/delivery.ts = src/core/delivery.ts', () => {
    expect(body('mobile/src/lib/delivery.ts')).toBe(body('src/core/delivery.ts'))
  })
})

describe('Welle 24 Zusatz: App kennt dieselben Endgruende wie der PC und zeigt "Weiter"', () => {
  it('Endgrund-Liste und Texte gleich (PC <-> App)', () => {
    expect([...appTypes.RUN_END_REASONS]).toEqual([...RUN_END_REASONS])
    expect(Object.keys(RUN_END_TOASTS).sort()).toEqual([...RUN_END_REASONS].sort())
    for (const r of RUN_END_REASONS) expect(appRunEndToast(r)).toBe(runEndToast(r))
    expect(appInterruptedText({ title: 'Erfunden', reason: 'absturz' })).toBe(pcInterruptedText({ title: 'Erfunden', reason: 'absturz' }))
    expect(appInterruptedText({ title: '', reason: 'beendet' })).toBe(pcInterruptedText({ title: '', reason: 'beendet' }))
  })

  const sid = 's-erfunden-24'
  const base = (): State => ({ ...initialState, activeRunId: 'r1', session: { id: sid, title: 'Erfunden', cwd: '/tmp/x', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null } as never, runs: [{ runId: 'r1', sessionId: sid, title: 't', status: 'running', startedAt: 1, verifyGreen: false }] })

  it.each(RUN_END_REASONS.filter((r) => r !== 'tools_refused'))('Laufende mit Grund %s -> Karte "Weiter" in der App', (reason) => {
    const r = reduceEvent(base(), { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: '', verifyGreen: false, reason, canContinue: true })
    expect(r.patch.continueOffer?.[sid]).toMatchObject({ runId: 'r1', message: runEndToast(reason) })
    expect(!!r.patch.continueOffer?.[sid]?.loop).toBe(reason === 'loop')
  })

  it('Abbruch nach dem Einlesen / Kontext-Ueberlauf (error canContinue) -> Karte "Weiter"', () => {
    const r = reduceEvent(base(), { type: 'error', runId: 'r1', message: 'Verbindung brach ab. Mit „Weiter“ …', fatal: true, canContinue: true })
    expect(r.patch.continueOffer?.[sid]?.runId).toBe('r1')
  })

  const ended = (o: Partial<RunSummary>): RunSummary => ({ runId: 'r1', sessionId: sid, title: 't', status: 'incomplete', startedAt: 10, endedAt: 20, verifyGreen: false, ...o })
  it.each(RUN_END_REASONS.filter((r) => r !== 'tools_refused'))('Laufende verpasst (App im Hintergrund): Laufliste mit Grund %s -> Karte "Weiter"', (reason) => {
    const offers = offersFromRuns([ended({ endReason: reason, canContinue: true })], {}, new Set())
    expect(offers[sid]).toMatchObject({ runId: 'r1', message: runEndToast(reason) })
    expect(!!offers[sid].loop).toBe(reason === 'loop')
  })

  it('Laufliste: nur der juengste Lauf zaehlt, geschlossene Karten kommen nicht wieder, Fehler mit Text', () => {
    const later = ended({ runId: 'r2', status: 'success', startedAt: 30, canContinue: false })
    expect(offersFromRuns([ended({ endReason: 'round_limit', canContinue: true }), later], {}, new Set())).toEqual({})
    expect(offersFromRuns([ended({ endReason: 'round_limit', canContinue: true })], {}, new Set(['r1']))).toEqual({})
    expect(offersFromRuns([ended({ endReason: 'tools_refused', canContinue: false })], {}, new Set())).toEqual({})
    const err = offersFromRuns([ended({ status: 'error', canContinue: true, endMessage: 'Antwort brach ab (erfunden).' })], {}, new Set())
    expect(err[sid].message).toBe('Antwort brach ab (erfunden).')
    const cur = { [sid]: { runId: 'alt', message: 'x' } }
    expect(offersFromRuns([ended({ endReason: 'round_limit', canContinue: true })], cur, new Set())).toBe(cur)
  })

  it('Absturz-Fortsetzen: Auftraege, die beim Beenden liefen -> Karte "Weiter" in der App', () => {
    const offers = offersFromInterrupted([{ runId: 'rx', sessionId: sid, title: 'Erfunden', startedAt: 1, reason: 'absturz', detectedAt: 2 }], {}, new Set())
    expect(offers[sid]).toEqual({ runId: 'rx', message: pcInterruptedText({ title: 'Erfunden', reason: 'absturz' }) })
  })

  it('App-Reducer: Lesebestaetigung (delivery-Ereignis) und Fehlstart vor dem Agenten', () => {
    const s = base()
    const withMsg = { ...s, session: { ...s.session!, messages: [user('Erfunden', { delivery: 'sent' })] } }
    const read = reduceEvent(withMsg, { type: 'delivery', runId: 'r1', createdAt: T, state: 'read' } as RunEvent as appTypes.RunEvent)
    expect(read.patch.session?.messages[0].delivery).toBe('read')
    const fail = reduceEvent(withMsg, { type: 'error', runId: 'r1', message: 'Server startet nicht (erfunden)', fatal: true })
    expect(fail.patch.session?.messages[0].delivery).toBe('failed')
    // schon gelesen -> ein spaeterer Fehler aendert nichts
    expect(markFailed({ ...withMsg.session!, messages: [user('Erfunden', { delivery: 'read' })] })).toBeNull()
  })
})
