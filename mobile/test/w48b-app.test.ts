// Welle 48b (Android-App): Modell-Titel live im Chat-Kopf (Ereignis model_title, mit Wisch-Animation wie am PC), Qualitätsprofil
// Schnell/Gründlich und Aufwand (Denkstufe) je Chat über session:set-meta. Kopplung/Preferences sind Attrappen, kein Netz.
// Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: false }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-46b' }))

import { attachClient, getState, handleEvent, resetForTests, set, reportActivity, setChatEffort, setChatProfile } from '../src/state/store'
import { initialState, modelTitlePatch, reduceEvent } from '../src/state/reducer'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type ModelsInfo, type RunSummary, type Session, type SessionSummary } from '../src/lib/types'
import { chatTune, profileOptions, tuneDefaultsOf } from '../src/lib/tune'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../../src/main/remote'
import { IPC } from '../../src/core/ipc-channels'

const metaCalls: unknown[] = []
const activity: unknown[] = []
let failMeta = false

class FakeClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  private subs = new Map<string, Set<(p: unknown) => void>>()
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(ch: string, ...args: unknown[]): Promise<T> {
    if (ch === CH.SESSION_SET_META) {
      if (failMeta) throw new Error('PC nicht erreichbar (erfunden)')
      metaCalls.push(args[0])
      return null as T
    }
    if (ch === CH.USER_ACTIVITY) { activity.push(args[0]); return null as T }
    throw new Error('nicht im Test: ' + ch)
  }
  on(ch: string, fn: (p: unknown) => void): () => void { const s = this.subs.get(ch) ?? new Set(); s.add(fn); this.subs.set(ch, s); return () => s.delete(fn) }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
  emit(ch: string, p: unknown): void { this.subs.get(ch)?.forEach((f) => f(p)) }
}

const session = (over: Partial<Session> = {}): Session => ({ id: 's1', title: 'Wie funktioniert der Planer', cwd: '/erfunden/projekt', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null, ...over })
const list = (): SessionSummary[] => [{ id: 's1', title: 'Wie funktioniert der Planer', cwd: '/erfunden/projekt', updatedAt: 1 }, { id: 's2', title: 'Anderer Chat', cwd: '/erfunden/b', updatedAt: 0 }]
const run = (sessionId: string, runId = 'r1'): RunSummary => ({ runId, sessionId, title: 'x', status: 'running', startedAt: 1, verifyGreen: false })
const models = (early: boolean | null, family: 'qwen4' | 'default' = 'default'): ModelsInfo => ({ status: 'ok', models: [], current: 'm', fromCache: false, fetchedAt: 1, effortCaps: { family, early } })

beforeEach(() => {
  resetForTests()
  metaCalls.length = 0
  failMeta = false
})

describe('Welle 48b: Modell-Titel live (model_title)', () => {
  it('offener Chat: Kopf und Liste bekommen sofort den bereinigten Titel', () => {
    set({ session: session(), sessions: list(), runs: [run('s1')], activeRunId: 'r1' })
    handleEvent({ type: 'model_title', runId: 'r1', title: '„Planer-Ablauf erklärt.“' })
    expect(getState().session?.title).toBe('Planer-Ablauf erklärt')
    expect(getState().sessions.find((s) => s.id === 's1')?.title).toBe('Planer-Ablauf erklärt')
    expect(getState().sessions.find((s) => s.id === 's2')?.title).toBe('Anderer Chat')
  })

  it('Lauf eines anderen Chats: nur dessen Listeneintrag; umbenannte Chats und leere Titel bleiben', () => {
    const s = { ...initialState, session: session(), sessions: list(), runs: [run('s2', 'r2')] }
    const r = reduceEvent(s, { type: 'model_title', runId: 'r2', title: 'Physik-Schritt prüfen' })
    expect(r.patch.session).toBeUndefined()
    expect(r.patch.sessions?.find((x) => x.id === 's2')?.title).toBe('Physik-Schritt prüfen')
    const manual = { ...s, sessions: s.sessions.map((x) => (x.id === 's2' ? { ...x, titleManual: true } : x)) }
    expect(reduceEvent(manual, { type: 'model_title', runId: 'r2', title: 'Neu' }).patch).toEqual({})
    expect(modelTitlePatch(s, { title: '***' }, 's2')).toEqual({})
    expect(modelTitlePatch(s, { title: 'Etwas' }, undefined)).toEqual({})
    expect(modelTitlePatch({ sessions: [], session: session({ titleManual: true }) }, { title: 'Anders' }, 's1')).toEqual({})
  })
})

describe('Welle 48b: Qualitätsprofil und Aufwand je Chat', () => {
  it('chatTune: Chat-Wahl > Einstellung vom PC > Standard/medium; Optionen je Modellfamilie', () => {
    const none = chatTune(session(), null, null)
    expect([none.profile, none.effort, none.profileExplicit, none.effortExplicit]).toEqual(['standard', 'medium', false, false])
    expect([profileOptions(null), profileOptions({ profile: 'schnell' })]).toEqual([['standard', 'gruendlich', 'schnell'], ['schnell', 'gruendlich']])
    const d = tuneDefaultsOf({ agent: { profile: 'schnell' }, model: { reasoningEffort: 'xhigh', thinking: 'adaptive', apiKey: '' } })
    expect(d).toEqual({ profile: 'schnell', reasoningEffort: 'xhigh', thinking: 'adaptive' })
    const picked = chatTune(session({ profile: 'gruendlich', effortPick: 'off' }), d, null)
    expect([picked.profile, picked.effort, picked.profileExplicit, picked.effortExplicit]).toEqual(['gruendlich', 'off', true, true])
    // Welle 78: nur Stufen, die das Modell kennt
    expect(chatTune(session(), d, models(null)).options.some((o) => o.value === 'high')).toBe(false)
    expect(chatTune(session(), d, models(null, 'qwen4')).options.some((o) => o.value === 'high')).toBe(true)
    // Modell des Chats (am Handy gewaehlt), nicht das der PC-Einstellung: hier ein aelterer PC, der noch keine Namen mitschickt
    const je = { ...models(null)!, effortCapsJe: { nemo: { family: 'default' as const, early: true, angebot: { wahl: ['low' as const, 'high' as const, 'xhigh' as const], zeigt: { medium: 'high' as const } } } } }
    const nemo = chatTune(session(), null, je, 'nemo')
    expect([nemo.options.map((o) => o.value), nemo.effort, nemo.effortLabel, nemo.effortText]).toEqual([['low', 'high', 'xhigh'], 'high', 'high', ''])
    const fremd = chatTune(session(), null, je, 'noch-nie-benutzt')
    expect([fremd.options, fremd.effortLabel]).toEqual([[], ''])
    expect(fremd.effortText).toContain('kennt die Denkstufen dieses Modells noch nicht')
    // festgehaltene Stufe (Template vorne) gilt nur mit Nachrichten; Hinweis "neu einlesen" ebenso
    const msgs = [{ role: 'user' as const, content: 'Erfundene Frage', createdAt: 1 }]
    expect(chatTune(session({ effort: 'low', messages: msgs }), d, models(true)).effort).toBe('low')
    expect(chatTune(session({ effort: 'low', messages: msgs }), d, models(true)).reread).toBe(true)
    expect(chatTune(session({ effort: 'low' }), d, models(true)).reread).toBe(false)
    expect(tuneDefaultsOf(null)).toBeNull()
    expect(tuneDefaultsOf({ agent: {}, model: { reasoningEffort: 'ka putt' } })).toEqual({ profile: 'gruendlich' })
  })

  it('setChatProfile/setChatEffort: session:set-meta an den PC, lokal sofort; Fehler -> zurück + Hinweis', async () => {
    attachClient(new FakeClient())
    set({ session: session() })
    await setChatProfile('schnell')
    await setChatEffort('xhigh')
    expect(metaCalls).toEqual([{ sessionId: 's1', meta: { profile: 'schnell' } }, { sessionId: 's1', meta: { effort: 'xhigh' } }])
    expect(getState().session?.profile).toBe('schnell')
    expect(getState().session?.effortPick).toBe('xhigh')
    failMeta = true
    await setChatEffort('low')
    expect(getState().session?.effortPick).toBe('xhigh')
    expect(getState().toasts.some((t) => t.kind === 'error' && /Aufwand nicht gespeichert/.test(t.text))).toBe(true)
  })

  it('Welle 72: „Standard“ löscht die Chat-Wahl (null); Tippen/Scrollen meldet die App nur bei stehender Verbindung', async () => {
    const c = new FakeClient()
    attachClient(c)
    set({ session: session({ profile: 'schnell' }) })
    await setChatProfile('standard')
    expect(metaCalls).toEqual([{ sessionId: 's1', meta: { profile: null } }])
    expect(getState().session?.profile).toBeUndefined()
    reportActivity(true)
    c.state = 'reconnecting'
    reportActivity(false)
    expect(activity).toEqual([{ typing: true }])
    expect(CH.USER_ACTIVITY).toBe(IPC.USER_ACTIVITY)
    expect(ALLOWED_CALLS.has(CH.USER_ACTIVITY)).toBe(true)
  })

  it('Einstellungen vom PC (settings:changed) setzen den Standard', () => {
    const c = new FakeClient()
    attachClient(c)
    c.emit(CH.SETTINGS_CHANGED, { agent: { profile: 'schnell' }, model: { reasoningEffort: 'low' } })
    expect(getState().tuneDefaults).toEqual({ profile: 'schnell', reasoningEffort: 'low' })
  })


  it('Fernzugriff: die nötigen Kanäle sind freigegeben (keine neuen Befehle nötig)', () => {
    for (const ch of [IPC.SESSION_SET_META, IPC.SETTINGS_GET, IPC.MODELS_INFO, IPC.SESSION_GET]) expect(ALLOWED_CALLS.has(ch)).toBe(true)
    for (const ch of [IPC.RUN_EVENT, IPC.SETTINGS_CHANGED, IPC.SESSIONS_CHANGED]) expect(FORWARD_EVENTS.has(ch)).toBe(true)
  })
})
