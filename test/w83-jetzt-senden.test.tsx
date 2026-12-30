// @vitest-environment happy-dom
// Welle 83: Der Pfeil „Jetzt senden“ an einer eingereihten Nachricht gibt sie in den laufenden Auftrag und bricht ihn nie ab. Nimmt der Auftrag sie
// nicht mehr an, bleibt sie eingereiht und geht danach genau einmal hinaus. Mock-API, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ hoerer: [] as ((e: unknown) => void)[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.hoerer.push(cb as (e: unknown) => void); return () => undefined }
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { leereNachzueglerFuerTests } from '../src/core/nachzuegler'
import type { RunEvent, RunSummary } from '../src/core/types'
import { FEATURES } from '../src/renderer/src/lib/features'
import { STEER_NACH_SCHRITT_TIP, STEER_NACH_WARTEN_TIP, STEER_NOW_TIP } from '../src/renderer/src/components/eingabe/Wartend'
import { applyRunList, BLEIBT_EINGEREIHT, enqueue, getState, openSession, send, sendNow, setStateForTests } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = <T extends HTMLElement = HTMLElement>(q: string): T | null => document.querySelector<T>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = (f: () => unknown, ms = 0): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const klick = (el: Element | null | undefined): Promise<void> => tut(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) }, 5)
const lauf = (runId: string, sessionId: string, status: RunSummary['status'] = 'running'): RunSummary => ({ runId, sessionId, title: 'Erfunden', status, startedAt: Date.now(), verifyGreen: false })
const fertig = (runId: string, status: 'success' | 'aborted'): RunEvent => ({ type: 'done', runId, status, finalMessage: '', verifyGreen: false })
const pfeil = (i = 0): HTMLButtonElement => $$('.queue [aria-label="Jetzt senden"]')[i] as HTMLButtonElement
const wartet = (): string[] => (getState().queued[A] ?? []).map((q) => q.text)
type Steer = Parameters<NonNullable<ReturnType<typeof getApi>['runs']['steer']>>[0]
let A = ''
let gestartet: string[] = []
let gesteuert: Steer[] = []
let laeufe: RunSummary[] = []
let nimmtAn: () => Promise<{ ok: boolean; id?: string; error?: string }>
let abgebrochen: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  leereNachzueglerFuerTests()
  h.hoerer.length = 0
  gestartet = []; gesteuert = []; laeufe = []
  const api = getApi()
  await api.settings.set(structuredClone(DEFAULT_SETTINGS))
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  A = (await api.sessions.create({ cwd: '/tmp/erfunden/wetter', mode: 'auto' })).id
  await api.sessions.rename(A, 'Wetter-App')
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), drafts: {}, entwuerfe: [], entwurf: null, asks: [], permissions: [], bgTasks: [], toasts: [], steering: {}, queued: {}, runs: [], activeRunId: null, waitProgress: null, continueOffer: {}, session: null, settingsOpen: false, memoryOpen: false, panel: null })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await tut(() => { root.render(<App />) }, 40)
  nimmtAn = async () => ({ ok: true, id: `s${gesteuert.length}` })
  vi.spyOn(api.runs, 'start').mockImplementation(async (o) => { gestartet.push(o.userInput); const runId = `r${gestartet.length}`; laeufe.unshift(lauf(runId, o.sessionId)); return { runId, title: '' } as never })
  vi.spyOn(api.runs, 'list').mockImplementation(async () => laeufe)
  vi.spyOn(api.runs as Required<typeof api.runs>, 'steer').mockImplementation((o) => { gesteuert.push(o as Steer); return nimmtAn() as never })
  abgebrochen = vi.spyOn(api.runs, 'abort').mockResolvedValue(undefined as never)
  await tut(() => openSession(A))
  await tut(() => send('Erster Auftrag'), 5)
  await tut(() => setStateForTests({ toasts: [] }))
})
afterEach(async () => { expect(abgebrochen).not.toHaveBeenCalled(); await act(async () => root.unmount()); vi.restoreAllMocks() })
const ende = async (runId: string, status: 'success' | 'aborted' = 'success'): Promise<void> => {
  laeufe = laeufe.map((r) => (r.runId === runId ? { ...r, status } : r))
  await tut(() => applyRunList(laeufe))
  await tut(() => { for (const f of h.hoerer) f(fertig(runId, status)) }, 20)
}

describe('„Jetzt senden“ an einer eingereihten Nachricht', () => {
  it('gibt genau diese in den laufenden Auftrag, samt Dateien; er läuft weiter, die andere wartet', async () => {
    await tut(() => { enqueue(A, 'Eins'); enqueue(A, 'Zwei', ['/p/plan.md']) })
    await klick(pfeil(1))
    expect(gesteuert).toEqual([expect.objectContaining({ runId: 'r1', text: 'Zwei', attachments: ['/p/plan.md'], now: true })])
    expect(getState().activeRunId).toBe('r1')
    expect(wartet()).toEqual(['Eins'])
    expect($('.steer-item')!.textContent).toContain('Zwei') // steht jetzt bei den Nachrichten an den Auftrag
    await ende('r1')
    expect(gestartet).toEqual(['Erster Auftrag', 'Eins'])
  })
  it('Auftrag gerade zu Ende: sie bleibt eingereiht und geht genau einmal danach hinaus', async () => {
    await tut(() => enqueue(A, 'Danach das'))
    let antworte = (_: { ok: boolean }): void => undefined
    nimmtAn = () => new Promise((r) => { antworte = r })
    await klick(pfeil())
    expect(wartet()).toEqual(['Danach das'])
    await ende('r1') // endet, während der Hauptprozess noch antwortet
    expect(gestartet).toEqual(['Erster Auftrag'])
    await tut(() => antworte({ ok: false }), 20)
    expect(gestartet).toEqual(['Erster Auftrag', 'Danach das'])
    expect(wartet()).toEqual([])
  })
  it('angenommen, während der Auftrag endet: sie geht nicht noch einmal hinaus, die nächste schon', async () => {
    await tut(() => { enqueue(A, 'Eins'); enqueue(A, 'Zwei') })
    let antworte = (_: { ok: boolean; id: string }): void => undefined
    nimmtAn = () => new Promise((r) => { antworte = r })
    await klick(pfeil())
    await ende('r1')
    await tut(() => antworte({ ok: true, id: 's1' }), 20)
    expect(gestartet).toEqual(['Erster Auftrag', 'Zwei'])
    expect(wartet()).toEqual([])
  })
  it('nimmt der laufende Auftrag nichts an, bleibt sie an ihrer Stelle und ein Hinweis sagt es', async () => {
    await tut(() => { enqueue(A, 'Eins'); enqueue(A, 'Zwei') })
    nimmtAn = async () => ({ ok: false, error: 'Der Auftrag wird gerade gestoppt.' })
    await klick(pfeil(1))
    expect(wartet()).toEqual(['Eins', 'Zwei'])
    expect(getState().toasts.map((t) => t.text)).toEqual([BLEIBT_EINGEREIHT])
    await ende('r1', 'aborted') // „Stoppen“: nichts geht von selbst hinaus
    expect(gestartet).toEqual(['Erster Auftrag'])
  })
  it('genauso vom Eingabefeld aus (Umschalt Strg Enter und Enter): endet der Auftrag genau dann, geht die Nachricht danach genau einmal hinaus', async () => {
    const warte: ((r: { ok: boolean }) => void)[] = []
    nimmtAn = () => new Promise((r) => { warte.push(r) })
    await tut(() => setStateForTests({ composerInsert: { text: 'Jetzt gleich', nonce: 991 } }))
    await tut(() => { $('.composer textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })) }, 5)
    expect(gesteuert).toEqual([expect.objectContaining({ text: 'Jetzt gleich', now: true })])
    await ende('r1')
    await tut(() => warte.shift()!({ ok: false }), 20)
    expect(gestartet).toEqual(['Erster Auftrag', 'Jetzt gleich'])
    expect(wartet()).toEqual([])
    await tut(() => { void send('Noch ein Hinweis') }, 5)
    await ende('r2')
    await tut(() => warte.shift()!({ ok: false }), 20)
    expect(gestartet).toEqual(['Erster Auftrag', 'Jetzt gleich', 'Noch ein Hinweis'])
    expect(wartet()).toEqual([])
  })
  it('nach „Stoppen“ bleibt sie auch dann stehen; steht schon eine Reihe, geht immer nur die nächste hinaus', async () => {
    let antworte = (_: { ok: boolean }): void => undefined
    nimmtAn = () => new Promise((r) => { antworte = r })
    await tut(() => { void send('Zu spät') }, 5)
    await ende('r1', 'aborted')
    await tut(() => antworte({ ok: false }), 20)
    expect(gestartet).toEqual(['Erster Auftrag'])
    expect(wartet()).toEqual(['Zu spät'])
    await klick(pfeil()) // sendet
    await tut(() => enqueue(A, 'Eins'))
    await tut(() => { void send('Zwei') }, 5)
    await ende('r2') // „Eins“ geht hinaus, „Zwei“ wartet auf dessen Ende
    await tut(() => antworte({ ok: false }), 20)
    expect(gestartet).toEqual(['Erster Auftrag', 'Zu spät', 'Eins'])
    expect(wartet()).toEqual(['Zwei'])
    await ende('r3')
    expect(gestartet.at(-1)).toBe('Zwei')
  })
  it('kommt die Absage gleich hinter dem Ende, startet trotzdem nur ein Auftrag, und die ältere Nachricht zuerst', async () => {
    let antworte = (_: { ok: boolean }): void => undefined
    nimmtAn = () => new Promise((r) => { antworte = r })
    await tut(() => enqueue(A, 'Eins'))
    await tut(() => { void send('Zwei') }, 5)
    laeufe = laeufe.map((r) => ({ ...r, status: 'success' }))
    await tut(() => { applyRunList(laeufe); for (const f of h.hoerer) f(fertig('r1', 'success')); antworte({ ok: false }) }, 30)
    expect(gestartet).toEqual(['Erster Auftrag', 'Eins'])
    expect(wartet()).toEqual(['Zwei'])
    expect(getState().session!.messages.filter((m) => m.content === 'Eins')).toHaveLength(1)
    await ende('r2')
    expect(gestartet).toEqual(['Erster Auftrag', 'Eins', 'Zwei'])
  })
  it('ein Doppelklick gibt sie nur einmal hinein', async () => {
    await tut(() => enqueue(A, 'Eins'))
    const id = getState().queued[A]![0]!.id
    await tut(() => Promise.all([sendNow(A, id), sendNow(A, id)]))
    expect(gesteuert).toHaveLength(1)
  })
  it('läuft nichts, sendet er einfach: diese zuerst, die andere danach', async () => {
    await tut(() => { enqueue(A, 'Eins'); enqueue(A, 'Zwei') })
    await ende('r1', 'aborted')
    expect(pfeil(1).title).toBe('Sendet diese Nachricht jetzt.')
    await klick(pfeil(1))
    expect(gestartet).toEqual(['Erster Auftrag', 'Zwei'])
    expect(gesteuert).toEqual([])
    expect(wartet()).toEqual(['Eins'])
  })
})

describe('Hilfetexte', () => {
  it('Pfeil an „Eingereiht“ und an „Kommt als Nächstes dran“ sagen dasselbe, passend zum Stand', async () => {
    await tut(() => { enqueue(A, 'Eins'); setStateForTests({ steering: { r1: [{ id: 's9', text: 'Hinweis' }] } }) })
    const beide = (): string[] => [pfeil().title, $('.steer-item [aria-label="Jetzt senden"]')!.title]
    expect(beide()).toEqual([STEER_NOW_TIP, STEER_NOW_TIP])
    expect(STEER_NOW_TIP).toContain('nichts wird abgebrochen')
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [{ role: 'user', content: 'x', createdAt: 1, runId: 'r1' }, { role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 'c1', name: 'run_command', arguments: { command: 'sleep 15' } }] }] } }))
    expect(beide()).toEqual([STEER_NACH_SCHRITT_TIP, STEER_NACH_SCHRITT_TIP])
    await tut(() => setStateForTests({ runs: [lauf('r1', A, 'queued')] }))
    expect(beide()).toEqual([STEER_NACH_WARTEN_TIP, STEER_NACH_WARTEN_TIP])
  })
  it('„Was kann Forge?“ beschreibt es genauso', () => {
    const f = FEATURES.find((x) => x.id === 'jetzt-senden')!
    expect(f.text).toContain('eingereihten Nachricht')
    expect(f.text).toContain('laufenden Auftrag')
    const st = FEATURES.find((x) => x.id === 'steuern')! // Strg Enter startet im Hintergrund, eingereiht wird mit Alt Enter
    expect(`${st.text} ${st.tasten}`).toContain('Alt Enter')
    expect(`${st.text} ${st.tasten}`).not.toContain('Strg Enter')
  })
})
