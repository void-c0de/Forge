// @vitest-environment happy-dom
// Umbau, Teil „Eingabe“: alles am Eingabefeld im echten DOM gegen die Mock-API - Knöpfe und Menüs, Statuszeile mit ihren Fenstern, Etappen-Zeile,
// die eine Karte für Fragen und Freigaben, Tasten, Rechtsklick auf Text, Suche im Chat, Entwürfe. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { getState, newSession, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { RunTelemetry } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms = 0): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const klick = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click() })
const knopf = (name: string): HTMLElement | undefined => $$('button').find((b) => b.getAttribute('aria-label') === name || b.textContent === name)
const eintraege = (): string[] => $$('.menu-pop [role^="menuitem"]').map((e) => e.querySelector('.mi-label')!.firstChild!.textContent!)
const feld = (): HTMLTextAreaElement => $('.composer textarea') as HTMLTextAreaElement
const tippe = (t: string): Promise<void> => act(async () => {
  const f = feld()
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f, t)
  f.setSelectionRange(t.length, t.length)
  f.dispatchEvent(new Event('input', { bubbles: true }))
})
const taste = (e: Element, key: string, o: KeyboardEventInit = {}): Promise<void> => act(async () => { e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })) })

const SID = 'mock-session-1'
const T: RunTelemetry = { totalMs: 134_000, prefillMs: 27_000, thinkingMs: 21_000, outputMs: 34_300, toolsMs: 48_600, verifyMs: 3400, rounds: 11, toolCalls: 14, outTokens: 4310, firstTokenMs: 1100, cachedTokens: 178_800, newTokens: 28_900, rereadTokens: 6200 }
const lauf = (o: Record<string, unknown> = {}) => ({ runId: 'r-1', sessionId: getState().session!.id, title: 'Erfunden', status: 'running' as const, startedAt: Date.now() - 14_300, verifyGreen: false, ...o })

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  localStorage.clear()
  setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, asks: [], permissions: [], toasts: [], steering: {}, queued: {}, tasks: {}, runNotes: {}, activeRunId: null, waitProgress: null, continueOffer: {}, liveTps: 0, runTelemetry: {}, mode: 'auto', panel: null })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  const id = getState().sessions.find((s) => s.id === SID)?.id ?? getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(id) })
  await act(async () => { setStateForTests({ toasts: [], runs: [], hooksPrompt: null }) })
})
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); delete (getApi() as unknown as Record<string, unknown>).bgTasks; setStateForTests({ bgTasks: [] }) })

describe('Knöpfe unter dem Text', () => {
  it('„+“: fünf Wege, etwas hinzuzufügen; „Befehle“ öffnet die Liste', async () => {
    await klick(knopf('Hinzufügen'))
    expect(eintraege()).toEqual(['Dateien oder Fotos hinzufügen', 'Ordner hinzufügen', 'Datei aus dem Ordner', 'Befehle', 'Im Hintergrund starten'])
    await klick($$('.menu-pop [role="menuitem"]')[3])
    expect(feld().value).toBe('/')
    expect($('.slash-menu')).not.toBeNull()
    expect($$('.slash-menu .menu-label').map((e) => e.textContent!.split(' ')[0])).toContain('/prüfen') // „verify“ steht nirgends
  })
  it('Modus mit je einem Satz; die Wahl gilt', async () => {
    await klick($('.composer .pl'))
    expect(eintraege()).toEqual(['Auto', 'Nachfragen', 'Nur Befehle fragen', 'Plan'])
    expect($$('.menu-pop .mi-desc')).toHaveLength(4)
    await klick($$('.menu-pop .mi')[3])
    expect(getState().mode).toBe('plan')
    expect($('.composer .pl')!.textContent).toBe('Plan')
  })
  it('Modell, Nachdenken und Prüfen in einem Menü', async () => {
    await klick($('.pl.modell'))
    await warte(20)
    expect($$('.menu-pop .mi-head').map((e) => e.textContent)).toEqual(['Modell', 'Nachdenken', 'Prüfen'])
    expect(eintraege()).toEqual(expect.arrayContaining(['Aus', 'medium', 'xhigh', 'Standard', 'Gründlich', 'Schnell']))
    expect($$('.menu-pop [aria-checked="true"]')).toHaveLength(3)
    await klick($$('.menu-pop .mi').find((e) => e.textContent!.startsWith('xhigh')))
    await warte(20)
    expect($('.pl.modell .dim')!.textContent).toBe('xhigh')
  })
})

describe('Statuszeile', () => {
  const st = { contextWindow: 131_072, usedTokens: 36_700, usedPct: 28, lastPromptTokens: 36_100, lastCompletionTokens: 600, tokensPerSecond: 78, lastResponseMs: 8400, compressThresholdPct: 85, compressAtTokens: 111_000, warnAtTokens: 104_000, newChatAtTokens: 120_000, parts: { system: 2500, tools: 5300, files: 14_200, talk: 14_700 } }
  const mitZahlen = (o: Record<string, unknown> = {}): Promise<void> => act(async () => { setStateForTests({ runs: [lauf({ status: 'success' })], runTelemetry: { 'r-1': T }, session: { ...getState().session!, stats: st }, ...o } as never) })
  const kv = (): string[] => $$('.pop.info .kv').map((e) => `${e.firstChild!.textContent}: ${e.lastChild!.textContent}`)

  it('nichts gemessen = Strich, live 0', async () => {
    await act(async () => { setStateForTests({ session: { ...getState().session!, stats: null, runRecords: {} } as never }) })
    expect($$('.stat button').map((b) => b.textContent)).toEqual(['Ø – Tok/s0 Tok/s', 'Cache –', 'Kontext –'])
  })
  it('Durchschnitt links, live daneben, Cache, Kontext; läuft nichts, ist live 0', async () => {
    await mitZahlen()
    expect($$('.stat button').map((b) => b.textContent)).toEqual(['Ø 78 Tok/s0 Tok/s', 'Cache 84 %', 'Kontext 28 %'])
    await mitZahlen({ activeRunId: 'r-1', liveTps: 81.6 })
    expect($('.stat button')!.textContent).toBe('Ø 78 Tok/s82 Tok/s')
    expect($('.stat .ld')!.className).toBe('ld an')
  })
  it('jede Gruppe öffnet ihr kleines Fenster mit echten Zahlen', async () => {
    await mitZahlen()
    const [tempo, cache, ctx] = $$('.stat button')
    await klick(tempo)
    expect(kv()).toEqual(['Live: 0 Tok/s', 'Durchschnitt: 78 Tok/s', 'Schritte: 11', 'Erstes Wort nach: 1,1 Sek.', 'Zeit im Modell: 1 Min. 22 Sek.', 'Zeit in Werkzeugen: 52 Sek.'])
    await klick(cache)
    expect($('.pop.info h4')!.textContent).toBe('Token218 Tsd.')
    expect(kv()).toEqual(['Aus dem Cache: 178.800', 'Neu dazugekommen: 28.900', 'Unnötig neu gelesen: 6.200', 'Geschrieben: 4.310'])
    await klick(ctx)
    expect($('.pop.info h4')!.textContent).toBe('Kontext36,7 Tsd. von 131 Tsd.')
    expect(kv()).toEqual(['Systemanweisung: 2.500', 'Werkzeuge: 5.300', 'Gelesene Dateien: 14.200', 'Gespräch: 14.700'])
    expect($$('.pop.info')).toHaveLength(1)
    await klick(knopf('Ganze Analyse öffnen'))
    expect(getState().panel).toBe('analyse')
    expect($('.pop.info')).toBeNull()
  })
  it('Wird der Kontext voll, sagt das Fenster es und bietet das Zusammenfassen an; Rechtsklick zeigt alles Weitere', async () => {
    await mitZahlen()
    await act(async () => { setStateForTests({ session: { ...getState().session!, stats: { ...st, usedTokens: 105_000 } } as never }) })
    await klick($$('.stat button')[2])
    expect($('.info-satz')!.textContent).toContain('fasst Forge den Verlauf von selbst zusammen')
    expect(knopf('Jetzt zusammenfassen')).toBeDefined()
    await act(async () => { $$('.stat button')[2]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })) })
    expect(eintraege()).toEqual(['Verlauf zusammenfassen', 'Alte Ausgaben entfernen', 'Verlauf vorab einlesen', 'Einzelheiten …'])
    await klick($$('.menu-pop .mi')[3])
    expect(getState().contextOpen).toBe(true)
    await act(async () => { setStateForTests({ contextOpen: false }) })
  })
})

describe('Während ein Auftrag läuft', () => {
  /** Die Mock-API kennt keine Hintergrund-Aufträge: hier nur das Starten. */
  const hintergrund = (): ReturnType<typeof vi.fn> => { const start = vi.fn(async () => ({ id: 'bg-1', sessionId: 's', title: 'Erfunden', prompt: '', status: 'queued', step: '', startedAt: 1 })); (getApi() as unknown as Record<string, unknown>).bgTasks = { start, move: vi.fn(async () => ({ ok: true })) }; return start }
  const laeuft = (o: Record<string, unknown> = {}): Promise<void> => act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [lauf()], ...o } as never) })

  it('ohne Etappen „Arbeitet seit …“, mit Etappen Titel und „2 von 3“; aufgeklappt Liste und „In den Hintergrund“ (Welle 91: Karte am Eingabefeld)', async () => {
    await laeuft()
    expect($('.stg-zeile')!.textContent).toBe('Arbeitet seit 14 Sek.')
    await laeuft({ tasks: { 'r-1': [{ id: 'a', title: 'Fall verstehen', status: 'done', files: [] }, { id: 'b', title: 'Test schreiben', status: 'running', files: ['a.ts'] }, { id: 'c', title: 'Prüfen', status: 'open', files: [] }] } })
    expect($('.stg-zeile')!.textContent).toBe('Test schreiben2 von 3')
    expect($('.stg-zeile')!.getAttribute('aria-label')).toBe('Etappe 2 von 3: Test schreiben')
    expect($('.stg .falt.auf')).toBeNull() // zugeklappt: die Liste ist gefaltet und unsichtbar
    await klick($('.stg-zeile'))
    expect($('.stg .falt.auf')).not.toBeNull()
    expect($$('.stl .et').map((e) => e.textContent)).toEqual(['Fall verstehen', 'Test schreiben1 Datei', 'Prüfen'])
    expect($('.stl .et.on')!.textContent).toContain('Test schreiben')
    hintergrund()
    await klick(knopf('In den Hintergrund'))
    await warte(20)
    expect((getApi() as unknown as { bgTasks: { move: unknown } }).bgTasks.move).toHaveBeenCalledWith({ runId: expect.any(String) })
  })
  it('„Notizen des Modells“ steht in der aufgeklappten Etappen-Zeile und klappt selbst auf; ohne Notiz fehlt die Zeile', async () => {
    await laeuft()
    await klick($('.stg-zeile'))
    expect($$('.stl button').some((e) => e.textContent!.includes('Notizen des Modells'))).toBe(false)
    await laeuft({ runNotes: { 'r-1': '- Zeitzone: Europe/Berlin\n- Test zuerst' } })
    const z = $$('.stl button').find((e) => e.textContent!.includes('Notizen des Modells'))!
    expect(z.getAttribute('aria-expanded')).toBe('false')
    expect($('.stl pre')).toBeNull()
    await klick(z)
    expect($('.stl pre.et-mehr')!.textContent).toBe('- Zeitzone: Europe/Berlin\n- Test zuerst')
    await klick(z)
    expect($('.stl pre')).toBeNull()
  })
  it('„Gesendet … Rückgängig“ steht in der Etappen-Zeile, nicht als eigener Hinweis', async () => {
    const run = vi.fn()
    await laeuft({ toasts: [{ id: 1, text: 'Gesendet.', kind: 'info', key: 'undo-send', action: { label: 'Rückgängig', run } }] })
    expect($('.composer .toast')).toBeNull()
    await klick(knopf('Rückgängig'))
    expect(run).toHaveBeenCalledOnce()
  })
  it('Stopp hält an; Text: Enter speist ein, Pfeil bietet „Jetzt senden“ und „Einreihen“', async () => {
    await laeuft()
    expect($$('.go').map((e) => e.getAttribute('aria-label'))).toEqual(['Stoppen'])
    const steer = vi.spyOn(getApi().runs as unknown as Record<string, (o: unknown) => Promise<unknown>>, 'steer').mockResolvedValue({ ok: true, id: 'st-1' } as never)
    await tippe('Nimm Tabs')
    expect($$('.go').map((e) => e.getAttribute('aria-label'))).toEqual(['Einspeisen', 'Stoppen'])
    await taste(feld(), 'Enter')
    await warte(10)
    expect(steer).toHaveBeenLastCalledWith({ runId: 'r-1', text: 'Nimm Tabs' })
    expect($('.steer-list')!.textContent).toContain('Nimm Tabs')
    expect(feld().value).toBe('')
    await tippe('Sofort')
    await klick(knopf('Anders senden'))
    expect(eintraege()).toEqual(['Jetzt senden', 'Einreihen'])
    await klick($$('.menu-pop .mi')[0])
    await warte(10)
    expect(steer).toHaveBeenLastCalledWith({ runId: 'r-1', text: 'Sofort', now: true })
    await tippe('Danach')
    await taste(feld(), 'Enter', { altKey: true })
    expect($('.wartend.queue')!.textContent).toContain('Danach')
    await klick($('.wartend.queue [aria-label="Zurückziehen"]'))
    expect($('.wartend.queue')).toBeNull()
    const stopp = vi.spyOn(getApi().runs, 'abort')
    await klick(knopf('Stoppen'))
    expect(stopp).toHaveBeenCalledWith('r-1')
  })
  it('Strg Enter startet den Text im Hintergrund, auch während etwas läuft', async () => {
    await laeuft()
    const start = hintergrund()
    await tippe('Räum die Bilder auf')
    await taste(feld(), 'Enter', { ctrlKey: true })
    await warte(20)
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Räum die Bilder auf' }))
    expect(feld().value).toBe('')
  })
})

describe('Eine Karte für alles, worauf Forge wartet', () => {
  const Q = { header: 'Uhrzeit', question: 'Wie soll die zweite heißen?', multiSelect: false, options: [{ label: '02:00 (Winterzeit)' }, { label: '2b Uhr' }] }
  const frage = (questions: object[]): Promise<void> => act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [lauf()], asks: [{ runId: 'r-1', askId: 'a1', questions }] } as never) })

  it('Rückfrage: ein Klick antwortet', async () => {
    const reply = vi.spyOn(getApi().asks, 'reply').mockResolvedValue(true as never)
    await frage([Q])
    expect($('.dock-karten .karte .aq')!.textContent).toBe('Wie soll die zweite heißen?')
    expect($$('.karte .ao').map((e) => e.textContent)).toEqual(['02:00 (Winterzeit)', '2b Uhr'])
    await klick($$('.karte .ao')[1])
    expect(reply).toHaveBeenCalledWith({ runId: 'r-1', askId: 'a1', answers: [{ selected: [1] }] })
    expect($('.karte')).toBeNull()
  })
  it('eigene Antwort: einfach unten ins Feld schreiben - sie geht an die Frage, nicht in den Chat', async () => {
    const reply = vi.spyOn(getApi().asks, 'reply').mockResolvedValue(true as never)
    const steer = vi.spyOn(getApi().runs as unknown as Record<string, (o: unknown) => Promise<unknown>>, 'steer')
    await frage([Q])
    expect(feld().placeholder).toBe('Eigene Antwort')
    await tippe('Zwei Uhr Winter')
    await taste(feld(), 'Enter')
    expect(reply).toHaveBeenCalledWith({ runId: 'r-1', askId: 'a1', answers: [{ selected: [], other: 'Zwei Uhr Winter' }] })
    expect(steer).not.toHaveBeenCalled()
    expect(feld().placeholder).toBe('Hinweis an den laufenden Auftrag')
  })
  it('mehrere Fragen nacheinander, zurück geht; Mehrfachauswahl anhaken und bestätigen', async () => {
    const reply = vi.spyOn(getApi().asks, 'reply').mockResolvedValue(true as never)
    await frage([Q, { ...Q, question: 'Was noch?', multiSelect: true, options: [{ label: 'Suche' }, { label: 'Export' }] }])
    expect($('.aq-nr')!.textContent).toBe('Frage 1 von 2')
    await klick($$('.karte .ao')[0])
    expect($('.karte')!.textContent).toContain('Was noch?')
    await klick(knopf('Zurück'))
    expect($('.karte .gewaehlt')!.textContent).toBe('02:00 (Winterzeit)')
    await klick($$('.karte .ao')[0])
    await klick($$('.karte .ao')[1])
    expect($$('.karte .ao').map((e) => e.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    await klick(knopf('Antworten'))
    expect(reply).toHaveBeenCalledWith({ runId: 'r-1', askId: 'a1', answers: [{ selected: [0] }, { selected: [1] }] })
  })
  it('Freigabe: Ziffer wählt; eigener Text = nein und dem Modell sagen, was stattdessen', async () => {
    const reply = vi.spyOn(getApi().permissions, 'reply').mockResolvedValue(undefined as never)
    const steer = vi.spyOn(getApi().runs as unknown as Record<string, (o: unknown) => Promise<unknown>>, 'steer').mockResolvedValue({ ok: true, id: 'x' } as never)
    const zeig = (id: string): Promise<void> => act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [lauf()], permissions: [{ runId: 'r-1', call: { id, name: 'run_command', arguments: { command: 'npm test' } } }] } as never) })
    await zeig('c1')
    expect($('.karte .aq')!.textContent).toBe('Darf Forge diesen Befehl ausführen?')
    expect($$('.karte .ao-text').map((e) => e.textContent)).toEqual(['Ja', 'Ja, in diesem Auftrag immer', 'Ja, diesen Befehl immer', 'Nein'])
    await taste($('.karte')!, '3')
    expect(reply).toHaveBeenLastCalledWith({ runId: 'r-1', callId: 'c1', allow: true, always: false, rule: 'npm test' })
    await zeig('c2')
    await tippe('Nimm npm run test:kurz')
    await taste(feld(), 'Enter')
    await warte(10)
    expect(reply).toHaveBeenLastCalledWith({ runId: 'r-1', callId: 'c2', allow: false, always: false })
    expect(steer).toHaveBeenCalledWith({ runId: 'r-1', text: 'Nimm npm run test:kurz' })
  })
  it('Prüfer rechnet: Vorrang wählen und merken; anderes: eine Zeile mit „vorziehen“', async () => {
    const y = vi.spyOn(getApi().runs as unknown as Record<string, (o: unknown) => Promise<unknown>>, 'gpuYield').mockResolvedValue(true as never)
    await act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [lauf()], waitProgress: { phase: 'gpu_wait', holder: 'Prüfer', detail: 'die Prüfung', preemptible: true, ask: true, at: Date.now() } } as never) })
    expect($('.karte .aq')!.textContent).toBe('Prüfung pausieren und weiterarbeiten?')
    await klick($('.karte input[type="checkbox"]'))
    await klick($$('.karte .ao')[0])
    expect(y.mock.calls[0]![0]).toMatchObject({ runId: 'r-1', pause: true, remember: true })
    expect($('.karte')).toBeNull()
    await act(async () => { setStateForTests({ waitProgress: { phase: 'gpu_wait', holder: 'Zusammenfassen', detail: 'das Zusammenfassen', preemptible: true, at: Date.now() } } as never) })
    expect($('.composer .toast')!.textContent).toContain('das Zusammenfassen')
    expect(knopf('Meinen Auftrag vorziehen')).toBeDefined()
  })
})

describe('Text', () => {
  const rechts = (e: Element): Promise<void> => act(async () => { e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })) })
  it('Rechtsklick im Feld: Ausschneiden, Kopieren, Einfügen, Alles auswählen', async () => {
    await tippe('Hallo Welt')
    feld().setSelectionRange(0, 5)
    await rechts(feld())
    expect(eintraege()).toEqual(['Ausschneiden', 'Kopieren', 'Einfügen', 'Alles auswählen', 'Als Vorlage speichern …'])
    await klick($$('.menu-pop .mi')[0])
    expect(feld().value).toBe(' Welt')
  })
  it('Rechtsklick auf eine Antwort: kopieren oder zitieren (Blase, dann Karte am Eingabefeld)', async () => {
    const p = $('.chat .md') ?? $('.chat .bubble')
    await rechts(p!)
    expect(eintraege()).toEqual(['Alles kopieren', 'Zitieren'])
    await klick($$('.menu-pop .mi')[1])
    await warte(10)
    const blase = $('.zn textarea')!
    expect($('.zn-q')!.textContent!.length).toBeGreaterThan(3)
    await taste(blase, 'Enter')
    expect($$('.composer .zk')).toHaveLength(1)
    expect(feld().value).toBe('') // der eigene Text bleibt frei
    await klick($('.zk-x'))
    expect($$('.composer .zk')).toHaveLength(0)
  })
  it('Entwurf bleibt je Chat und auch im neuen Chat', async () => {
    const id = getState().session!.id
    await tippe('Halb fertig')
    await act(async () => { await newSession(); await new Promise((r) => setTimeout(r, 10)) })
    expect(feld().value).toBe('')
    expect($('.leiste')).not.toBeNull() // Projektleiste klebt am Feld
    expect($('.stat')!.className).toContain('leer')
    await tippe('Neue Idee')
    await act(async () => { await openSession(id); await new Promise((r) => setTimeout(r, 10)) })
    expect(feld().value).toBe('Halb fertig')
    await act(async () => { await newSession(); await new Promise((r) => setTimeout(r, 10)) })
    expect(feld().value).toBe('Neue Idee')
  })
  it('Tippen landet erst in einer Pause im Store', async () => {
    await tippe('a'); await tippe('ab'); await tippe('abc')
    expect(Object.values(getState().drafts)).toEqual([])
    await warte(330)
    expect(getState().drafts[getState().session!.id]).toBe('abc')
  })
})

describe('Suche im offenen Chat', () => {
  it('Strg F öffnet, zählt, geht weiter und schließt mit Esc', async () => {
    const wort = 'add'
    await taste(window.document.body, 'f', { ctrlKey: true, code: 'KeyF' })
    await warte(10)
    const i = $('.cs input') as HTMLInputElement
    expect(i).not.toBeNull()
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, wort); i.dispatchEvent(new Event('input', { bubbles: true })) })
    const n = Number(/von (\d+)/.exec($('.cs-zahl')!.textContent!)![1])
    expect(n).toBeGreaterThan(0)
    expect($('.cs-zahl')!.textContent).toBe(`${n} von ${n}`) // neueste zuerst
    await taste(i, 'Enter')
    expect($('.cs-zahl')!.textContent).toBe(`1 von ${n}`)
    await taste(i, 'Escape')
    expect($('.cs')).toBeNull()
  })
})
