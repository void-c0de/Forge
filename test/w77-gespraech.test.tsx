// @vitest-environment happy-dom
// Welle 77 „Gespräch“ (Fenster): Sprung aus der Suche in einen langen Chat, offenes „Bearbeiten“, wartende Aufträge hinter einer offenen Frage, Stopp
// beim Warten, „Jetzt senden“ während eines Schritts, Meldungen des Modell-Servers, „Nicht zugestellt“, Sprung zum Zugang. Mock-API, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ hoerer: [] as ((e: unknown) => void)[], gestartet: [] as string[], runs: [] as unknown[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.hoerer.push(cb as (e: unknown) => void); return () => undefined }
  api.runs.start = async (o) => { h.gestartet.push(o.userInput); return { runId: `neu-${h.gestartet.length}` } }
  api.runs.steerNow = async () => ({ ok: true })
  const liste = api.runs.list
  api.runs.list = async () => (h.runs.length ? h.runs as never : liste())
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { ChatMessage, RunEvent, RunSummary } from '../src/core/types'
import { STEP_STOPPED } from '../src/core/step-control'
import { applyDelivery, weitermachenReicht } from '../src/core/delivery'
import { leereNachzueglerFuerTests } from '../src/core/nachzuegler'
import { pruefungVon } from '../src/core/pruefstand'
import { beschreibe, zustandVon } from '../src/renderer/src/components/schritte/sicht'
import { bedienbar } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { haeltAuf, wartetAuf } from '../src/renderer/src/lib/warteschlange'
import { waitText } from '../src/renderer/src/lib/waitphases'
import { getState, openSession, openSessionAt, resendFailed, send, setStateForTests } from '../src/renderer/src/state/store'
import { warteSatz } from '../mobile/src/state/verlauf'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root, a = '', b = ''
const $ = <T extends HTMLElement = HTMLElement>(q: string): T | null => document.querySelector<T>(q)
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const ev = (e: RunEvent): Promise<void> => tut(() => { for (const f of h.hoerer) f(e) })
const klick = (el: Element | null | undefined): Promise<void> => tut(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
const lauf = (runId: string, sessionId: string, status: RunSummary['status'], x: Partial<RunSummary> = {}): RunSummary => ({ runId, sessionId, title: 'Erfunden', status, startedAt: Date.now(), verifyGreen: false, ...x })
const VIELE: ChatMessage[] = Array.from({ length: 100 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: i === 5 ? 'Hier steht Pflaumenmus' : `${i % 2 ? 'Antwort' : 'Frage'} ${i}`, createdAt: 1000 + i }) as ChatMessage)
const hinweise = (): string[] => getState().toasts.map((t) => t.text).filter((t) => !t.startsWith('Neu in Forge'))

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  leereNachzueglerFuerTests()
  h.gestartet.length = 0; h.runs = []
  const api = getApi()
  await api.settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, memoryOpen: false, settingsOpen: false, toasts: [], session: null, activeRunId: null, runs: [], runStartAt: {}, continueOffer: {}, permissions: [], asks: [], steering: {}, drafts: {}, waitProgress: null, waitSince: null, jumpTo: null })
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  const neu = async (t: string): Promise<string> => { const s = await api.sessions.create({ cwd: '/tmp/erfunden/wetter', mode: 'auto' }); await api.sessions.rename(s.id, t); return s.id }
  a = await neu('Zeitumstellung im Verlauf'); b = await neu('Zweiter Chat')
  const get = api.sessions.get.bind(api.sessions)
  api.sessions.get = async (id) => { const s = await get(id); return id === b && lang ? { ...s, messages: VIELE.map((m) => ({ ...m })) } : s }
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(a))
})
let lang = false
afterEach(async () => { lang = false; await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('Langer Chat', () => {
  const rolle = (): Promise<void> => tut(() => { $('.chat')!.dispatchEvent(new Event('scroll')) })
  it('Treffer der Suche über alle Chats: die Stelle ist da, auch wenn sie weit oben steht, und der Sprung ist erledigt', async () => {
    lang = true
    await tut(async () => { await openSessionAt(b, 5, 1005); $('.chat')!.dispatchEvent(new Event('scroll')) }) // das Rollen vom Chatwechsel kommt erst jetzt an
    expect($('[data-mi="5"]')?.textContent).toContain('Pflaumenmus')
    expect(getState().jumpTo).toBeNull()
  })
  it('offenes „Bearbeiten“ überlebt den Sprung ans Ende', async () => {
    lang = true
    await tut(() => openSession(b))
    await klick($('.chat-older'))
    const f = (): HTMLTextAreaElement | null => $('[data-mi="2"] textarea')
    await klick([...$('[data-mi="2"]')!.querySelectorAll('button')].find((x) => /Bearbeiten/.test(x.getAttribute('aria-label') ?? x.textContent ?? '')))
    await tut(() => { const t = f()!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(t, 'Mühsam getippter Text'); t.dispatchEvent(new Event('input', { bubbles: true })) })
    await rolle() // unten angekommen: jetzt wuerden die aelteren Zeilen wegfallen
    await tut(() => setStateForTests({ toasts: [] }))
    expect(f()?.value).toBe('Mühsam getippter Text')
  })
})

describe('Warten hinter einem Chat, der auf den Benutzer wartet', () => {
  const S = [{ id: 'a', title: 'Datei schreiben' }]
  const L = [lauf('x', 'b', 'queued'), lauf('y', 'a', 'running')]
  it('sagt es in Worten und weiß, wohin', () => {
    expect(wartetAuf(L, S, 'x', [{ runId: 'y' }])).toBe('„Datei schreiben“ wartet auf deine Antwort')
    expect(wartetAuf(L, [], 'x', [], [{ runId: 'y' }])).toBe('„Erfunden“ wartet auf deine Antwort')
    expect(wartetAuf(L, S, 'x', [], [{ runId: 'fremd' }])).toBe('Wartet, bis „Datei schreiben“ fertig ist')
    expect([haeltAuf(L, 'x', [{ runId: 'y' }]), haeltAuf(L, 'x', []), haeltAuf(L, 'y', [{ runId: 'y' }])]).toEqual(['a', null, null])
    const hier = [lauf('x', 'b', 'queued'), lauf('y', 'b', 'running', { background: true })]
    expect(wartetAuf(hier, S, 'x', [{ runId: 'y' }])).toBe('Der Auftrag dieses Chats im Hintergrund wartet auf deine Antwort')
    expect(haeltAuf(hier, 'x', [{ runId: 'y' }])).toBeNull() // die Karte steht schon hier
  })
  it('die Zeile führt mit einem Klick dorthin; in der Leiste steht ein eigenes Zeichen, das nicht blinkt', async () => {
    await tut(() => openSession(b))
    await tut(() => setStateForTests({ activeRunId: 'r2', runs: [lauf('r2', b, 'queued'), lauf('r1', a, 'running')], permissions: [{ runId: 'r1', call: { id: 'c1', name: 'write_file', arguments: { path: 'neu.txt', content: 'x' } } }] as never }))
    const zeile = $('.msg.working button')!
    expect(zeile.textContent).toBe('„Zeitumstellung im Verlauf“ wartet auf deine Antwort')
    expect($('.stg-zeile')!.textContent).toBe('„Zeitumstellung im Verlauf“ wartet auf deine Antwort')
    expect($('.sb-st.fragt')?.getAttribute('aria-label')).toMatch(/^Wartet auf dich/)
    await klick(zeile)
    expect(getState().session!.id).toBe(a)
  })
})

describe('Stopp, während der Auftrag noch wartet', () => {
  const eigene = (): ChatMessage[] => getState().session!.messages.filter((m) => m.role === 'user')
  it('der Text steht wieder im Eingabefeld, nichts ist rot und nichts bleibt im Chat hängen', async () => {
    h.runs = [lauf('neu-1', b, 'queued'), lauf('r1', a, 'running')]
    await tut(() => openSession(b))
    await tut(() => send('Erfundene Frage, die noch wartet'))
    expect(eigene()).toHaveLength(1)
    await ev({ type: 'done', runId: 'neu-1', status: 'aborted', finalMessage: '', verifyGreen: false } as RunEvent)
    expect(eigene()).toEqual([])
    expect($<HTMLTextAreaElement>('.composer textarea')!.value).toBe('Erfundene Frage, die noch wartet')
    expect(document.body.textContent).not.toContain('Nicht zugestellt')
    await tut(() => openSession(a)); await tut(() => openSession(b))
    expect(document.body.textContent).not.toContain('Nicht zugestellt')
  })
  it('scheitert er von selbst, bleibt sie als „Nicht zugestellt“ stehen', async () => {
    h.runs = [lauf('neu-1', b, 'queued')]
    await tut(() => openSession(b))
    await tut(() => send('Erfundene Frage'))
    await ev({ type: 'error', runId: 'neu-1', message: 'Startet nicht (erfunden)', fatal: true })
    expect(document.body.textContent).toContain('Nicht zugestellt')
  })
})

describe('„Jetzt senden“, solange nichts zu unterbrechen ist', () => {
  const zeile = (): string => $('.steer-item')!.textContent!
  const pfeil = (): HTMLButtonElement => $<HTMLButtonElement>('.steer-item [aria-label="Jetzt senden"]')!
  it('ein Schritt läuft: Hilfetext und Zeile sagen, wann sie drankommt; der Pfeil ist verbraucht', async () => {
    await tut(() => setStateForTests({ activeRunId: 'r1', runs: [lauf('r1', a, 'running')], steering: { r1: [{ id: 's1', text: 'Nimm bitte Tabs' }] },
      session: { ...getState().session!, messages: [{ role: 'user', content: 'x', createdAt: 1, runId: 'r1' }, { role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 'c1', name: 'run_command', arguments: { command: 'sleep 15' } }] }] } }))
    expect(zeile()).toContain('Kommt als Nächstes dran')
    expect(pfeil().title).toContain('Gerade läuft ein Schritt')
    await klick(pfeil())
    expect(zeile()).toContain('Kommt gleich nach dem laufenden Schritt')
    expect(pfeil().disabled).toBe(true)
  })
  it('der Auftrag wartet selbst noch', async () => {
    await tut(() => setStateForTests({ activeRunId: 'r1', runs: [lauf('r1', a, 'queued')], steering: { r1: [{ id: 's1', text: 'Nimm bitte Tabs' }] } }))
    await klick(pfeil())
    expect(zeile()).toContain('Kommt, sobald der Auftrag dran ist')
  })
})

describe('Meldungen des Modell-Servers', () => {
  const roh = 'HTTP 500: {"error":{"message":"out of memory"}}'
  it('neuer Versuch: ein Satz mit dem echten Grund, kein zweiter Hinweis daneben', async () => {
    expect(waitText({ phase: 'retry', attempt: 1, maxAttempts: 2, detail: roh })).toBe('Der Speicher der Grafikkarte reicht nicht – neuer Versuch 1/2 …')
    expect(waitText({ phase: 'retry', attempt: 1, maxAttempts: 2 })).toBe('Neuer Versuch 1/2 …')
    expect(warteSatz({ phase: 'retry', attempt: 1, maxAttempts: 2, detail: roh, at: 1 })).toBe('Der Speicher der Grafikkarte reicht nicht, versucht es noch einmal')
    await tut(() => setStateForTests({ activeRunId: 'r1', runs: [lauf('r1', a, 'running')], waitSince: Date.now() }))
    await ev({ type: 'wait_progress', runId: 'r1', phase: 'retry', attempt: 1, maxAttempts: 2, detail: roh })
    await ev({ type: 'error', runId: 'r1', message: 'Der Speicher der Grafikkarte reicht nicht. Neuer Versuch 1/2 in 2 s …', detail: roh, fatal: false })
    expect(hinweise()).toEqual([])
    expect(document.body.textContent!.split('Der Speicher der Grafikkarte reicht nicht')).toHaveLength(2)
    expect(document.body.textContent).not.toContain('Verbindung zum Modell unterbrochen')
  })
  it('„Kontext zu groß“ fällt mit der Karte weg und geht nicht mit in den nächsten Chat', async () => {
    const zuGross: RunEvent = { type: 'error', runId: 'r1', message: 'Kontext zu groß für den Modell-Server – Forge fasst den Verlauf zusammen und sendet einmal neu.', detail: roh, fatal: false }
    await tut(() => setStateForTests({ activeRunId: 'r1', runs: [lauf('r1', a, 'running')] }))
    await ev(zuGross)
    expect(hinweise()).toHaveLength(1)
    await tut(() => openSession(b))
    expect(hinweise()).toEqual([])
    await tut(() => openSession(a))
    await tut(() => setStateForTests({ activeRunId: 'r1' }))
    await ev(zuGross)
    await ev({ type: 'error', runId: 'r1', message: 'Der Verlauf ist auch nach dem Komprimieren zu groß.', detail: roh, fatal: true, canContinue: true })
    expect(hinweise()).toEqual([])
  })
})

describe('Selbst angehaltener Befehl', () => {
  const aus = `exit null in 2150ms\nerste Zeile\n\n${STEP_STOPPED}`
  it('„abgebrochen“ statt eines roten Fehlers, mit einem Satz dazu; die Endzeile nennt keine rote Prüfung', () => {
    const z = zustandVon({ aus, ok: false, aktiv: false, wartet: false })
    expect(z).toBe('abgebrochen')
    const d = beschreibe({ call: { id: 'c', name: 'run_command', arguments: { command: 'sleep 9' } }, zustand: z, aus })
    expect([d.ergebnis, d.ton]).toEqual(['abgebrochen', undefined])
    expect(JSON.stringify(d.sichten)).toContain('Du hast den Auftrag angehalten, während dieser Schritt lief.')
    expect(pruefungVon([{ name: 'verify', aus: `VERIFY ROT (exit null)\n${aus}`, ok: false }])).toBeNull()
    expect(zustandVon({ aus: 'exit null in 20ms\nSpeicherzugriffsfehler', ok: false, aktiv: false, wartet: false })).toBe('fehler') // ein Absturz bleibt einer
  })
})

describe('„Nicht zugestellt“ nach einem Serverfehler', () => {
  const weg = (createdAt: number, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content: `Frage ${createdAt}`, createdAt, delivery: 'failed', ...x })
  it('liest das Modell die nächste Nachricht, hat es auch die davor gelesen - nur die im Verlauf', () => {
    const l = [weg(1, { runId: 'r1' }), weg(2), { ...weg(3, { runId: 'r3' }), delivery: 'sent' as const }]
    expect(applyDelivery(l, { runId: 'r3', createdAt: 3, state: 'read' }).map((m) => m.delivery)).toEqual(['read', 'failed', 'read'])
    expect(applyDelivery(l, { runId: 'r3', createdAt: 3, state: 'failed' }).map((m) => m.delivery)).toEqual(['failed', 'failed', 'failed'])
    expect([weitermachenReicht([l[0]!], l[0]!), weitermachenReicht(l, l[0]!), weitermachenReicht([l[1]!], l[1]!)]).toEqual([true, false, false])
  })
  it('„Neu senden“ an der letzten Nachricht setzt den Auftrag fort, statt sie zu verdoppeln', async () => {
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [weg(5, { runId: 'r1', content: 'Baue das Diagramm' })] } }))
    await tut(() => resendFailed(5))
    expect(h.gestartet).toEqual(['weiter'])
    expect(getState().session!.messages.filter((m) => m.content === 'Baue das Diagramm')).toHaveLength(1)
  })
})

it('Sprung in die Einstellungen: der Cursor steht im Feld, nicht auf „Mehr“', () => {
  const e = document.createElement('div')
  e.innerHTML = '<p>Hilfe <button class="mehr-knopf">Mehr</button></p><div class="opt-bed"><button>Installieren</button></div><p><button class="mehr-knopf">Mehr</button></p><div class="opt-bed"><input aria-label="Zugang zu GitHub"></div>'
  expect(bedienbar(e)?.getAttribute('aria-label')).toBe('Zugang zu GitHub')
  e.innerHTML = '<p><button class="mehr-knopf">Mehr</button></p><div class="opt-bed"><button role="switch">An</button></div>'
  expect(bedienbar(e)?.textContent).toBe('An')
  e.innerHTML = '<button class="mehr-knopf">Mehr</button>'
  expect(bedienbar(e)?.textContent).toBe('Mehr')
})
