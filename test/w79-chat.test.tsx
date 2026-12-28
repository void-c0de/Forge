// @vitest-environment happy-dom
// Welle 79, kleine Mängel im Gespräch am PC: Eingereihtes geht auch aus einem anderen Chat hinaus, „Stoppen“ hält an, Anhänge kommen beim
// Rückgängig mit, der Grund eines gescheiterten Starts bleibt stehen, Hinweise lassen sich lesen. Mock-API, erfundene Daten.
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
import { leereNachzueglerFuerTests, nichtZugestellteVon } from '../src/core/nachzuegler'
import type { RunEvent, RunSummary } from '../src/core/types'
import { anhaengeVon, leereAnhaengeFuerTests } from '../src/renderer/src/state/anhaenge'
import { leereZitateFuerTests } from '../src/renderer/src/state/zitate'
import { applyRunList, dismissToast, enqueue, getState, openSession, send, sendNow, setStateForTests, steerCancelQueued, toast } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = (f: () => unknown, ms = 0): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const ev = (e: RunEvent, ms = 5): Promise<void> => tut(() => { for (const f of h.hoerer) f(e) }, ms)
const klick = (el: Element | null | undefined): Promise<void> => tut(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
const knopf = (t: string): HTMLElement | undefined => $$('button').find((b) => b.textContent!.trim() === t || b.getAttribute('aria-label') === t)
const feld = (): HTMLTextAreaElement => $('.composer .feld textarea') as HTMLTextAreaElement
const schreib = (f: HTMLTextAreaElement, t: string): Promise<void> => tut(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f, t)
  f.setSelectionRange(t.length, t.length)
  f.dispatchEvent(new Event('input', { bubbles: true }))
})
const taste = (e: Element, key: string, o: KeyboardEventInit = {}): Promise<void> => tut(() => { e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })) })
const hinweise = (): string[] => getState().toasts.map((t) => t.text)
const lauf = (runId: string, sessionId: string, status: RunSummary['status'] = 'running', x: Partial<RunSummary> = {}): RunSummary => ({ runId, sessionId, title: 'Erfunden', status, startedAt: Date.now(), verifyGreen: false, ...x })
const fertig = (runId: string, status: 'success' | 'aborted' = 'success'): RunEvent => ({ type: 'done', runId, status, finalMessage: '', verifyGreen: false })
const P = '/tmp/erfunden/wetter'
let A = '', B = ''
/** Gestartete Auftraege; der Hauptprozess antwortet mit der naechsten Nummer. */
let gestartet: Parameters<ReturnType<typeof getApi>['runs']['start']>[0][] = []
let laeufe: RunSummary[] = []

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  leereZitateFuerTests(); leereAnhaengeFuerTests(); leereNachzueglerFuerTests()
  h.hoerer.length = 0
  gestartet = []; laeufe = []
  const api = getApi()
  await api.settings.set(structuredClone(DEFAULT_SETTINGS))
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  const neu = async (t: string, mode: 'auto' | 'manual'): Promise<string> => { const s = await api.sessions.create({ cwd: P, mode }); await api.sessions.rename(s.id, t); return s.id }
  A = await neu('Wetter-App', 'manual'); B = await neu('Zweiter Chat', 'auto')
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), drafts: {}, entwuerfe: [], entwurf: null, asks: [], permissions: [], bgTasks: [], toasts: [], steering: {}, queued: {}, runs: [], activeRunId: null, waitProgress: null, continueOffer: {}, planWeg: [], session: null, settingsOpen: false, memoryOpen: false, panel: null })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await tut(() => { root.render(<App />) }, 40)
  vi.spyOn(api.runs, 'start').mockImplementation(async (o) => { gestartet.push(o); const runId = `r${gestartet.length}`; laeufe.unshift(lauf(runId, o.sessionId)); return { runId, title: '' } as never })
  vi.spyOn(api.runs, 'list').mockImplementation(async () => laeufe)
  await tut(() => openSession(A))
  await tut(() => setStateForTests({ toasts: [] }))
})
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.restoreAllMocks() })
const ende = async (runId: string, status: 'success' | 'aborted' = 'success'): Promise<void> => { laeufe = laeufe.map((r) => (r.runId === runId ? { ...r, status } : r)); await tut(() => applyRunList(laeufe)); await ev(fertig(runId, status), 20) }

describe('Eingereihte Nachricht, während ein anderer Chat offen ist', () => {
  it('geht nach dem Auftrag hinaus: im richtigen Chat, mit dessen Modus und samt Datei', async () => {
    await tut(() => send('Erster Auftrag'))
    await tut(() => enqueue(A, 'Danach die Fußzeile', ['/p/plan.md']))
    await tut(() => openSession(B))
    await ende('r1')
    expect(gestartet).toHaveLength(2)
    expect(gestartet[1]).toMatchObject({ sessionId: A, userInput: 'Danach die Fußzeile', mode: 'manual', attachments: ['/p/plan.md'] })
    expect(getState().queued[A]).toEqual([])
    expect(getState().session?.id).toBe(B)
    expect(getState().activeRunId).toBeNull() // der offene Chat bleibt frei
    await tut(() => openSession(A))
    expect(getState().activeRunId).toBe('r2')
    expect($('.wartend')).toBeNull()
  })
  it('nach „Stoppen“ bleibt sie auch dort stehen', async () => {
    await tut(() => send('Erster Auftrag'))
    await tut(() => enqueue(A, 'Danach das'))
    await tut(() => openSession(B))
    await ende('r1', 'aborted')
    expect(gestartet).toHaveLength(1)
    await tut(() => openSession(A))
    expect($('.queue .wart-stand')!.textContent).toBe('Nicht gesendet')
  })
  it('scheitert der Start, steht sie als „Nicht zugestellt“ in ihrem Chat', async () => {
    await tut(() => send('Erster Auftrag'))
    await tut(() => enqueue(A, 'Danach das'))
    await tut(() => openSession(B))
    vi.mocked(getApi().runs.start).mockRejectedValueOnce(new Error('kaputt'))
    await ende('r1')
    expect(nichtZugestellteVon(A).map((n) => n.text)).toEqual(['Danach das'])
    expect(hinweise()).toContain('Start fehlgeschlagen: kaputt')
    await tut(() => openSession(A))
    expect($('.chat [data-delivery="failed"]')!.closest('[data-mi]')!.textContent).toContain('Danach das')
  })
})

describe('„Stoppen“ hält an', () => {
  it('nichts startet von selbst; der Pfeil sendet die Nachricht dann', async () => {
    await tut(() => send('Erster Auftrag'))
    await tut(() => enqueue(A, 'Danach das'))
    expect($('.queue .wart-stand')!.textContent).toBe('Eingereiht')
    await ende('r1', 'aborted')
    expect(gestartet).toHaveLength(1)
    expect($('.queue .wart-stand')!.textContent).toBe('Nicht gesendet')
    await klick($('.queue [aria-label="Jetzt senden"]'))
    expect(gestartet[1]).toMatchObject({ sessionId: A, userInput: 'Danach das' })
    expect($('.queue')).toBeNull()
  })
  it('„Jetzt senden“ an der Zeile stoppt und sendet genau diese, die andere wartet weiter', async () => {
    await tut(() => send('Erster Auftrag'))
    await tut(() => { enqueue(A, 'Eins'); enqueue(A, 'Zwei') })
    vi.spyOn(getApi().runs, 'abort').mockImplementation(async (id) => { await Promise.resolve(); laeufe = laeufe.map((r) => (r.runId === id ? { ...r, status: 'aborted' } : r)); for (const f of h.hoerer) f(fertig(id, 'aborted')) })
    await tut(() => sendNow(A, getState().queued[A]![1]!.id), 20)
    expect(gestartet.map((g) => g.userInput)).toEqual(['Erster Auftrag', 'Zwei'])
    expect(getState().queued[A]!.map((q) => q.text)).toEqual(['Eins'])
    await ende('r2', 'aborted') // ein weiteres „Stoppen“ hält wieder an
    expect(gestartet).toHaveLength(2)
  })
})

describe('Wartende Nachricht bearbeiten und zurückziehen', () => {
  const wartend = async (): Promise<HTMLTextAreaElement> => {
    await tut(() => { setStateForTests({ activeRunId: 'r9', runs: [lauf('r9', A)] }); enqueue(A, 'davor'); enqueue(A, 'Zeile eins\nZeile zwei'); enqueue(A, 'danach') })
    await klick($$('.queue .wart-text')[1])
    return $('.wart-feld') as HTMLTextAreaElement
  }
  it('Umbrüche bleiben, Umschalt Enter macht eine neue Zeile', async () => {
    const f = await wartend()
    expect(f.tagName).toBe('TEXTAREA')
    expect(f.value).toBe('Zeile eins\nZeile zwei')
    await taste(f, 'Enter', { shiftKey: true })
    expect($('.wart-feld')).toBe(f)
    await taste(f, 'Enter')
    expect(getState().queued[A]![1]!.text).toBe('Zeile eins\nZeile zwei')
  })
  it('das Kreuz bricht beim Bearbeiten nur das Bearbeiten ab', async () => {
    const f = await wartend()
    await schreib(f, 'halb getippt')
    await klick(knopf('Bearbeiten abbrechen'))
    expect($('.wart-feld')).toBeNull()
    expect(getState().queued[A]!.map((q) => q.text)).toEqual(['davor', 'Zeile eins\nZeile zwei', 'danach'])
    expect(feld().value).toBe('')
    expect(hinweise()).toEqual([])
  })
  it('Zurückziehen lässt sich rückgängig machen, an derselben Stelle', async () => {
    await wartend()
    await taste($('.wart-feld')!, 'Escape')
    await klick($$('.queue [aria-label="Zurückziehen"]')[1])
    expect(getState().queued[A]!.map((q) => q.text)).toEqual(['davor', 'danach'])
    expect(hinweise()).toEqual(['Nachricht zurückgezogen'])
    await klick(knopf('Rückgängig'))
    expect(getState().queued[A]!.map((q) => q.text)).toEqual(['davor', 'Zeile eins\nZeile zwei', 'danach'])
  })
  it('an den laufenden Auftrag: „Rückgängig“ gibt sie wieder mit, nach dem Ende steht sie im Eingabefeld', async () => {
    const steer = vi.fn(async () => ({ ok: true, id: `s${steer.mock.calls.length}` }))
    // Wie der Hauptprozess: das Ereignis 'cancelled' ist da, bevor die Antwort ankommt
    Object.assign(getApi().runs, { steer, steerCancel: async ({ runId, id }: { runId: string; id: string }) => { for (const f of h.hoerer) f({ type: 'steer', runId, id, text: '', state: 'cancelled' }); return { ok: true } } })
    await tut(() => setStateForTests({ activeRunId: 'r9', runs: [lauf('r9', A)] }))
    await tut(() => send('Nimm Blau', ['/p/farbe.png']))
    await tut(() => steerCancelQueued('r9', 's1'))
    expect($('.steer-list')).toBeNull()
    await klick(knopf('Rückgängig'))
    expect(steer.mock.calls.at(-1)).toEqual([{ runId: 'r9', text: 'Nimm Blau', attachments: ['/p/farbe.png'] }])
    expect($('.steer-list')!.textContent).toContain('Nimm Blau')
    await tut(() => steerCancelQueued('r9', 's2'))
    await tut(() => setStateForTests({ activeRunId: null, runs: [lauf('r9', A, 'success')] }))
    await klick(knopf('Rückgängig'))
    expect(feld().value).toBe('Nimm Blau')
    expect(anhaengeVon(A).dateien).toEqual(['/p/farbe.png'])
  })
})

describe('Senden rückgängig', () => {
  it('bringt Bilder und Dateien mit zurück', async () => {
    const s = structuredClone(getState().session!)
    ;(getApi().runs as { editMessage?: unknown }).editMessage = async () => ({ session: s, text: 'Schau dir das an', runIds: ['r1'], restored: [], conflicts: [], errors: [] })
    await tut(() => send('Schau dir das an', ['/p/bild.png', '/p/plan.md']))
    await tut(() => getState().toasts.find((t) => t.key === 'undo-send')!.action!.run(), 10)
    expect(feld().value).toBe('Schau dir das an')
    expect(anhaengeVon(A).dateien).toEqual(['/p/bild.png', '/p/plan.md'])
    expect(hinweise().join(' ')).not.toMatch(/neu anhängen/)
  })
})

describe('Meldungen des Hauptprozesses', () => {
  it('ein Zwischenstand ist kein Fehler, ein echter Fehler bleibt rot', async () => {
    await tut(() => setStateForTests({ activeRunId: 'r1', runs: [lauf('r1', A)] }))
    await ev({ type: 'error', runId: 'r1', message: 'Der Modell-Server startet. Dein Auftrag beginnt danach von selbst.', fatal: false, hinweis: true })
    await ev({ type: 'wait_progress', runId: 'r1', phase: 'prep', detail: 'Server-Start' })
    expect(getState().toasts.at(-1)!.kind).toBe('info')
    expect($('.msg.working')!.textContent).toContain('Modell-Server startet')
    await ev({ type: 'error', runId: 'r1', message: 'Sicherung von a.ts fehlgeschlagen', fatal: false })
    expect(getState().toasts.at(-1)!.kind).toBe('error')
  })
  it('Modell-Server kommt nicht hoch: Hinweis führt zum Doktor, der Grund bleibt unter dem Auftrag stehen - auch nach einem Neustart', async () => {
    const grund = 'llama-swap nicht gefunden: /x/llama-swap. Den Pfad stellst du unter Einstellungen → Modell → Server ein.'
    await tut(() => send('Hallo Welt'))
    laeufe = [lauf('r1', A, 'error', { endMessage: grund, endedAt: Date.now() + 100 })]
    await tut(() => setStateForTests({ runs: laeufe }))
    await ev({ type: 'error', runId: 'r1', message: grund, fatal: true, server: true })
    await klick(knopf('Ansehen'))
    expect(getState().doctorOpen).toBe(true)
    await tut(() => setStateForTests({ doctorOpen: false, toasts: [] }))
    expect($('.laufende')!.textContent).toContain('Mit Fehler beendet')
    expect($('.eh-grund')!.textContent).toBe(grund)
    // Neustart: der Hauptprozess kennt keine Auftraege mehr, der Grund steht am Chat
    await tut(() => setStateForTests({ runs: [], runStartAt: {}, session: { ...getState().session!, runRecords: { r1: { status: 'error', endedAt: Date.now() + 100, added: 0, removed: 0, endMessage: grund } } } }))
    expect($('.eh-grund')!.textContent).toBe(grund)
  })
  it('sagt die Karte „nicht fertig geworden“ schon dasselbe, steht der Satz nicht doppelt da', async () => {
    await tut(() => send('Hallo Welt'))
    await tut(() => setStateForTests({ activeRunId: null, runs: [lauf('r1', A, 'error', { startedAt: 1, endMessage: 'Verbindung weg.', endedAt: Date.now() })], continueOffer: { [A]: { runId: 'r1', message: 'Verbindung weg.' } } }))
    expect($('.laufende')).not.toBeNull()
    expect($('.eh-grund')).toBeNull()
  })
})

describe('Hinweise bleiben lesbar', () => {
  it('ein langer Fehler steht länger; unter der Maus läuft die Zeit nicht ab', async () => {
    vi.useFakeTimers()
    act(() => { toast('Kurz kaputt', 'error') })
    act(() => { vi.advanceTimersByTime(7100) })
    expect(getState().toasts).toHaveLength(0)
    act(() => { toast(`Lang kaputt: ${'/ein/pfad'.repeat(30)}`, 'error') })
    act(() => { vi.advanceTimersByTime(15_000) })
    expect(getState().toasts).toHaveLength(1)
    const zeile = $('.toast')!
    act(() => { zeile.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(120_000) })
    expect(getState().toasts).toHaveLength(1)
    act(() => { zeile.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(2900) })
    expect(getState().toasts).toHaveLength(1)
    act(() => { vi.advanceTimersByTime(200) })
    expect(getState().toasts).toHaveLength(0)
  })
  it('verdrängt ein neuer Hinweis die Zeile unter der Maus, bleibt sie nicht für immer', async () => {
    vi.useFakeTimers()
    act(() => { toast('Kaputt', 'error') })
    act(() => { $('.toast')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { toast('Neuer Fehler', 'error') })
    act(() => { vi.advanceTimersByTime(8000) })
    expect(getState().toasts).toHaveLength(0)
  })
  it('„Rückgängig“ für gelöschte Chats läuft auch unter der Maus ab - danach ginge der Knopf ins Leere', async () => {
    vi.useFakeTimers()
    act(() => { toast('Gelöscht.', 'info', { key: 'trash', ms: 10_000, action: { label: 'Rückgängig', run: () => undefined } }) })
    act(() => { $('.toast')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(10_100) })
    expect(getState().toasts).toHaveLength(0)
    dismissToast(0)
  })
})

describe('Ein Chat, der auf dich wartet', () => {
  it('ist im Kopf und im Reiter „Hintergrund“ zu erkennen, mit „Antworten“', async () => {
    await tut(() => setStateForTests({ bgTasks: [], runs: [lauf('r1', B), lauf('r2', A)], activeRunId: 'r2', panel: 'hintergrund' }))
    const im = (): HTMLElement => $('.tb[aria-label^="Hintergrund"]')!
    expect(im().getAttribute('aria-label')).toBe('Hintergrund, 1 läuft')
    expect($('.dot-live.fragt')).toBeNull()
    await vi.waitFor(async () => { await tut(() => undefined, 10); if (!$('.hg')) throw new Error('lädt noch') }, { timeout: 15_000 })
    expect($('.hg')!.textContent).toContain('Läuft vorne in einem anderen Chat')
    await tut(() => setStateForTests({ permissions: [{ runId: 'r1', call: { id: 'c1', name: 'run_command', arguments: { command: 'npm test' } } }] }))
    expect(im().getAttribute('aria-label')).toBe('Hintergrund, 1 läuft, 1 wartet auf dich')
    expect(im().title).toBe('1 wartet auf dich')
    expect(im().querySelector('.dot-live.fragt')).not.toBeNull()
    expect($('.hg')!.textContent).toContain('Wartet auf dich')
    await klick([...$('.hg')!.querySelectorAll('button')].find((b) => b.textContent === 'Antworten'))
    expect(getState().session?.id).toBe(B)
  })
})

describe('Befehle mit „/“', () => {
  it('„/neu“ bleibt im Projekt dieses Chats', async () => {
    await schreib(feld(), '/neu')
    await taste(feld(), 'Escape')
    await taste(feld(), 'Enter')
    expect(getState().session).toBeNull()
    expect(getState().draftCwd).toBe(P)
  })
  it('unbekannter Befehl: „Trotzdem senden“ schickt den Text als Nachricht', async () => {
    await schreib(feld(), '/usr/bin/node fehlt auf dem Server')
    await taste(feld(), 'Enter')
    expect(gestartet).toHaveLength(0)
    await klick(knopf('Trotzdem senden'))
    expect(gestartet[0]!.userInput).toBe('/usr/bin/node fehlt auf dem Server')
    expect(feld().value).toBe('')
  })
  it('Alt Enter: ein Befehl sagt, dass er nur mit Enter geht; anderer Text mit „/“ wird eingereiht', async () => {
    await tut(() => setStateForTests({ activeRunId: 'r9', runs: [lauf('r9', A)] }))
    await schreib(feld(), '/verify jetzt')
    await taste(feld(), 'Enter', { altKey: true })
    expect(hinweise()).toEqual(['Befehle gehen nur mit Enter.'])
    expect(feld().value).toBe('/verify jetzt')
    await schreib(feld(), '/etc/hosts prüfen')
    await taste(feld(), 'Enter', { altKey: true })
    expect(getState().queued[A]!.map((q) => q.text)).toEqual(['/etc/hosts prüfen'])
  })
})

describe('Plan-Karte', () => {
  const plan = (): Promise<void> => tut(() => setStateForTests({
    runs: [lauf('p1', A, 'success', { mode: 'plan' })],
    session: { ...getState().session!, messages: [{ role: 'user', content: 'Plan bitte', createdAt: 1, runId: 'p1' }, { role: 'assistant', content: '1. Datei lesen\n2. Funktion ergänzen\n3. Testen', createdAt: 2 }] }
  }))
  it('„So lassen“ nimmt sie weg, der nächste Plan zeigt sie wieder', async () => {
    await plan()
    await klick([...$('.karte.plan')!.querySelectorAll('button')].find((b) => b.textContent === 'So lassen'))
    expect($('.karte.plan')).toBeNull()
    await tut(() => setStateForTests({ runs: [lauf('p2', A, 'success', { mode: 'plan' })] }))
    expect($('.karte.plan')).not.toBeNull()
    // zwei Chats mit Plan: auch der erste bleibt weg, wenn der zweite weggeklickt wurde
    await klick([...$('.karte.plan')!.querySelectorAll('button')].find((b) => b.textContent === 'So lassen'))
    await plan()
    expect($('.karte.plan')).toBeNull()
  })
  it('„Plan ändern“ sagt in der Karte, was zu tun ist', async () => {
    await tut(() => setStateForTests({ planWeg: [] }))
    await plan()
    await klick([...$('.karte.plan')!.querySelectorAll('button')].find((b) => b.textContent === 'Plan ändern'))
    expect($('.karte.plan .aq')!.textContent).toBe('Schreib unten, was am Plan anders sein soll.')
    expect([...$('.karte.plan')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Ja, umsetzen', 'So lassen'])
    expect(feld().value).toBe('/plan ')
    expect(hinweise()).toEqual([])
    // zweiter Klick eines Doppelklicks auf „Plan ändern“: die Karte ist zusammengerückt, er träfe „Ja, umsetzen“
    await tut(() => $('.karte.plan button')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })))
    expect(gestartet).toEqual([])
    expect($('.karte.plan')).not.toBeNull()
  })
})
