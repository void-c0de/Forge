// @vitest-environment happy-dom
// Welle 84 „Zwischendurch antworten“ am PC: die wartende Nachricht als Blase im Chat (Ändern, Zurückziehen, Stand), die Zeilen unter der Antwort und
// der ganze Ablauf mit der Mock-API. Nur erfundene Daten, kein Modell. Dass beim Einspeisen nichts springt, sieht man mit npm run ui-shots.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ hoerer: new Set<(e: never) => void>(), steer: [] as unknown[], edit: [] as unknown[], cancel: [] as unknown[], jetzt: [] as unknown[], ok: true, live: null as unknown, echt: false, ab: [] as (() => void)[], k: 0 }))
vi.mock('../src/renderer/src/state/api', async () => {
  localStorage.setItem('mock.tempo', '0.02')
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  const alt = api.runs.onEvent, r = { ...api.runs }
  api.runs.onEvent = (cb) => { h.hoerer.add(cb as never); const weg = alt(cb); const ab = (): void => { h.hoerer.delete(cb as never); weg() }; h.ab.push(ab); return ab }
  const wahl = (n: 'steer' | 'steerEdit' | 'steerCancel' | 'steerNow', liste: unknown[], antwort: () => unknown): void => { (api.runs as unknown as Record<string, unknown>)[n] = async (o: never) => { if (h.echt) return (r[n] as (x: never) => unknown)(o); liste.push(o); return antwort() } }
  wahl('steer', h.steer, () => ({ ok: true, id: `s${h.steer.length}-${h.k}` }))
  wahl('steerEdit', h.edit, () => ({ ok: h.ok }))
  wahl('steerCancel', h.cancel, () => ({ ok: h.ok }))
  wahl('steerNow', h.jetzt, () => ({ ok: true }))
  const live = api.runs.live!
  api.runs.live = async () => (h.live ?? await live()) as never
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { buildItems } from '../src/renderer/src/components/ChatView'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { HARNESS_INTERRUPTED_NOTE, HARNESS_ZWISCHEN_NOTE, type ChatMessage, type RunEvent, type RunSummary } from '../src/core/types'
import { liestSatz, vorleseSatz, wartendeBlasen } from '../src/core/zwischen'
import { bootstrap, enqueue, getState, openSession, send, setStateForTests } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let sid = ''
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f(); await new Promise((r) => setTimeout(r, 5)) }) }
/** Kennungen je Test eigene: Was der Store einmal als gelesen kennt, kommt nicht wieder. */
const id = (x: string): string => `${x}-${h.k}`
const ev = (...l: RunEvent[]): Promise<void> => tut(() => { for (const e of l) for (const f of h.hoerer) f((e.type === 'steer' ? { ...e, id: id(e.id) } : e.type === 'message' && e.message.steerId ? { ...e, message: { ...e.message, steerId: id(e.message.steerId) } } : e) as never) })
/** Fenster neu geladen: ein Zuhoerer, nicht zwei. */
const neuGeladen = (): Promise<void> => tut(() => { for (const f of h.ab.splice(0)) f(); return bootstrap() })
const klick = (e: HTMLElement | undefined | null): Promise<void> => tut(() => { if (!e) throw new Error('nichts zum Klicken'); e.click() })
const knopf = (t: string, in_ = '.wartet'): HTMLElement | undefined => $$(`${in_} button`).find((b) => b.textContent === t)
const taste = (e: HTMLElement, key: string): Promise<void> => tut(() => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const schreib = (e: HTMLTextAreaElement, t: string): Promise<void> => tut(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(e, t); e.dispatchEvent(new Event('input', { bubbles: true })) })
const blasen = (): string[] => $$('.wartet .bubble').map((e) => e.textContent!)
const feld = (): HTMLTextAreaElement => $('.composer textarea') as HTMLTextAreaElement
/** Was im Chat untereinander steht. */
const folge = (): string[] => $$('.chat-inner > *').flatMap((e) => (e.matches('.wartet') ? [`wartet: ${e.querySelector('.bubble')?.textContent ?? 'Feld'}`] : e.matches('.schritt') ? [`schritt: ${e.querySelector('.v')!.textContent}`] : e.matches('.working') ? ['wartezeile'] : e.querySelector('.msg.user') ? [`ich: ${e.querySelector('.bubble')!.textContent}`] : e.matches('.msg.live') ? ['live'] : []))
const FRAGE = 'Kannst du den Knopf auch noch grün machen? Und wie weit bist du?'
const wartet = (id: string, text: string, x: object = {}, runId = 'r1'): RunEvent => ({ type: 'steer', runId, id, text, state: 'pending', zwischen: true, at: 20, ...x })
const gelesen = (id: string, text: string, x: Partial<ChatMessage> = {}, runId = 'r1'): RunEvent => ({ type: 'message', runId, message: { role: 'user', content: `${text}\n\n${HARNESS_ZWISCHEN_NOTE}`, createdAt: 30, steerId: id, ...x } })
const drin = (id: string, text: string): RunEvent => ({ type: 'steer', runId: 'r1', id, text, state: 'injected', zwischen: true })
const lauf = (runId: string, status: RunSummary['status'] = 'running', startedAt = 1): RunSummary => ({ runId, sessionId: sid, title: 'Erfunden', status, startedAt, verifyGreen: false })
const fertig = (runId: string, status: 'success' | 'aborted' = 'success'): RunEvent => ({ type: 'done', runId, status, finalMessage: '', verifyGreen: false })
const START: ChatMessage = { role: 'user', content: 'Baue die Exportseite um.', createdAt: 5, runId: 'r1' }

beforeEach(async () => {
  h.steer.length = h.edit.length = h.cancel.length = h.jetzt.length = 0
  h.ok = true; h.live = null; h.echt = false; h.k++
  for (const f of h.ab.splice(0)) f()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, memoryOpen: false, settingsOpen: false, toasts: [], session: null, activeRunId: null, runs: [], steering: {}, folgt: {}, queued: {}, drafts: {}, toolMeta: {}, liveStep: null, waitSince: null, waitProgress: null })
  sid = (await getApi().sessions.create({ cwd: '/tmp/erfunden/export', mode: 'auto' })).id
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(sid))
  await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START] }, runs: [lauf('r1')], activeRunId: 'r1' }))
})
afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('die eigene Nachricht steht sofort im Chat', () => {
  it('als Blase am Ende, mit Angabe darunter, nicht über dem Eingabefeld; Eingereihtes bleibt dort', async () => {
    await ev(wartet('s1', FRAGE))
    expect(blasen()).toEqual([FRAGE])
    expect($('.wartet .liest')!.textContent).toBe('Forge antwortet nach diesem Schritt')
    expect($('.steer-list')).toBeNull()
    await tut(() => enqueue(sid, 'Danach noch die Anleitung'))
    expect($('.wartend.queue')!.textContent).toContain('Danach noch die Anleitung')
    expect(blasen()).toEqual([FRAGE])
  })
  it('ohne „Zwischendurch antworten“ (oder mit einem älteren Hauptprozess) bleibt es bei der Zeile über dem Eingabefeld', async () => {
    await ev({ type: 'steer', runId: 'r1', id: 's1', text: FRAGE, state: 'pending' })
    expect(blasen()).toEqual([])
    expect($('.steer-list')!.textContent).toContain(FRAGE)
  })
  it('liegt schon dort, wo sie danach steht: Schritt und Gedanke darüber, Wartezeile darunter; nie doppelt', async () => {
    await tut(() => setStateForTests({ waitSince: Date.now() }))
    await ev(wartet('s1', FRAGE))
    expect(folge()).toEqual(['ich: Baue die Exportseite um.', `wartet: ${FRAGE}`, 'wartezeile'])
    await ev({ type: 'tool_pending', runId: 'r1', index: 0, name: 'write_file', path: 'a.ts' })
    expect(folge()).toEqual(['ich: Baue die Exportseite um.', 'schritt: Schreibt', `wartet: ${FRAGE}`])
    await ev(gelesen('s1', FRAGE)) // steer injected kommt erst danach
    expect(folge()).toEqual(['ich: Baue die Exportseite um.', `ich: ${FRAGE}`, 'wartezeile'])
    await ev(drin('s1', FRAGE))
    expect(folge()).toEqual(['ich: Baue die Exportseite um.', `ich: ${FRAGE}`, 'wartezeile'])
  })
  it('der offene Gedanke wird mit der Nachricht zur Zeile, danach ist er wieder offen', async () => {
    const auf = (): string | null => $('[data-schritt=denkt]')!.getAttribute('aria-expanded')
    await ev({ type: 'token', runId: 'r1', channel: 'reasoning', text: 'Erst ansehen' })
    expect(auf()).toBe('true')
    await ev(wartet('s1', FRAGE))
    expect(auf()).toBe('false')
    await ev({ type: 'message', runId: 'r1', message: { role: 'assistant', content: HARNESS_INTERRUPTED_NOTE, reasoning: 'Erst ansehen', createdAt: 25, zwischen: { runId: 'r1', auf: [], still: true } } }, gelesen('s1', FRAGE), drin('s1', FRAGE))
    expect($('.chat')!.textContent).not.toContain('Unterbrochen')
    await ev({ type: 'token', runId: 'r1', channel: 'reasoning', text: 'Weiter' })
    expect(auf()).toBe('true')
  })
  it('Bilder und Dateien: dieselben Angaben, die Zeile „Anhang“ steht schon da', async () => {
    await ev(wartet('s1', 'Wie auf dem Bild', { attachments: ['farben.md'], images: [{ name: 'knopf.png', file: 'x.png', mime: 'image/png', w: 40, h: 20, tokens: 1 }] }))
    const vorher = $('.wartet .bubble')!
    expect(vorher.textContent).toContain('farben.md')
    expect(vorher.textContent).toContain('40 × 20')
    expect(vorher.querySelectorAll('.attach-raw')).toHaveLength(1)
    expect(vorher.querySelector('.attach-raw button')).toBeNull()
    await ev({ type: 'message', runId: 'r1', message: { role: 'user', content: `Wie auf dem Bild\n\n${HARNESS_ZWISCHEN_NOTE}\n\n[Anhang: farben.md]\n\`\`\`\ngrün\n\`\`\``, createdAt: 30, steerId: 's1', attachments: ['farben.md'], images: [{ name: 'knopf.png', file: 'x.png', mime: 'image/png', w: 40, h: 20, tokens: 1 }] } })
    expect($$('.msg.user')).toHaveLength(2)
    expect($$('.msg.user')[1]!.querySelectorAll('.attach-raw button')).toHaveLength(1)
  })
  it('mehrere: in der Reihenfolge, die Angabe steht nur unter der letzten', async () => {
    await ev(wartet('s1', 'Eins'), wartet('s2', 'Zwei'))
    expect(blasen()).toEqual(['Eins', 'Zwei'])
    expect($$('.liest')).toHaveLength(1)
    expect($$('.wartet')[1]!.querySelector('.liest')).not.toBeNull()
  })
  it('sagt, wann sie drankommt (Welle 91): immer derselbe Satz, ob Forge denkt oder ein Schritt lange läuft - nichts springt; nur in der Schlange anders', async () => {
    const call = { id: 'c1', name: 'run_command', arguments: { command: 'npm run build' } }
    await ev(wartet('s1', FRAGE))
    expect($('.liest')!.textContent).toBe('Forge antwortet nach diesem Schritt')
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START, { role: 'assistant', content: '', createdAt: 6, toolCalls: [call] }] }, toolMeta: { c1: { status: 'running', at: Date.now() } } }))
    expect($('.liest')!.textContent).toBe('Forge antwortet nach diesem Schritt')
    await tut(() => setStateForTests({ toolMeta: { c1: { status: 'running', at: Date.now() - 5000 } } }))
    expect($('.liest')!.textContent).toBe('Forge antwortet nach diesem Schritt')
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START] }, runs: [lauf('r1', 'queued')] }))
    expect($('.liest')!.textContent).toBe('Forge liest das, sobald der Auftrag dran ist')
  })
  it('anderer Chat und zurück; nach dem Neuladen des Fensters steht sie wieder da', async () => {
    await ev(wartet('s1', FRAGE))
    const anderer = (await getApi().sessions.create({ cwd: '/tmp/erfunden/anders', mode: 'auto' })).id
    await tut(() => openSession(anderer))
    expect(blasen()).toEqual([])
    await tut(() => openSession(sid))
    await tut(() => setStateForTests({ activeRunId: 'r1' }))
    expect(blasen()).toEqual([FRAGE])
    await tut(() => setStateForTests({ steering: {} }))
    h.live = { live: {}, stages: {}, notes: {}, steer: { r1: [{ id: id('s7'), text: FRAGE, zwischen: true, at: 20 }] } }
    await neuGeladen()
    await tut(() => setStateForTests({ session: { ...getState().session!, id: sid, messages: [START] }, runs: [lauf('r1')], activeRunId: 'r1' }))
    expect(blasen()).toEqual([FRAGE])
  })
})

describe('Ändern und Zurückziehen, solange Forge sie nicht gelesen hat', () => {
  const offen = async (text = 'Mach den Knopf blau.'): Promise<HTMLTextAreaElement> => { await ev(wartet('s1', text)); await klick(knopf('Bearbeiten')); return $('.wartet textarea') as HTMLTextAreaElement }
  it('Enter speichert, die Blase zeigt den neuen Text, weiter geht es im Eingabefeld', async () => {
    const f = await offen()
    await schreib(f, 'Mach den Knopf grün.')
    await taste(f, 'Enter')
    expect(h.edit).toEqual([{ runId: 'r1', id: id('s1'), text: 'Mach den Knopf grün.' }])
    expect(blasen()).toEqual(['Mach den Knopf grün.'])
    expect(document.activeElement).toBe(feld())
    expect(getState().toasts).toEqual([])
  })
  it('Esc bricht ab, ohne etwas zu melden', async () => {
    const f = await offen()
    await schreib(f, 'halb')
    await taste(f, 'Escape')
    expect(h.edit).toEqual([])
    expect(blasen()).toEqual(['Mach den Knopf blau.'])
    expect(getState().toasts).toEqual([])
    expect(feld().value).toBe('')
  })
  it('liest Forge sie, während noch getippt wird, kommt der angefangene Text ins Eingabefeld', async () => {
    const f = await offen()
    await schreib(f, 'Mach den Knopf grün.')
    await ev(gelesen('s1', 'Mach den Knopf blau.'), drin('s1', 'Mach den Knopf blau.'))
    expect($('.wartet')).toBeNull()
    expect(feld().value).toBe('Mach den Knopf grün.')
    expect(getState().toasts.map((t) => t.text)[0]).toMatch(/^Schon beim Modell angekommen/)
  })
  it('Zurückziehen nimmt sie weg, „Rückgängig“ bringt sie wieder; „Jetzt senden“ geht nur einmal', async () => {
    await ev(wartet('s1', FRAGE))
    await klick(knopf('Jetzt senden'))
    expect(h.jetzt).toEqual([{ runId: 'r1', id: id('s1') }])
    expect((knopf('Jetzt senden') as HTMLButtonElement).disabled).toBe(true)
    await klick(knopf('Zurückziehen'))
    expect(h.cancel).toEqual([{ runId: 'r1', id: id('s1') }])
    expect(blasen()).toEqual([])
    await klick(knopf('Rückgängig', '.app'))
    expect(h.steer).toEqual([{ runId: 'r1', text: FRAGE }])
  })
  it('die Leiste ist mit der Tastatur erreichbar und benannt', async () => {
    await ev(wartet('s1', FRAGE))
    expect($$('.wartet [role=toolbar] button').map((b) => [b.textContent, (b as HTMLButtonElement).tabIndex])).toEqual([['Jetzt senden', 0], ['Bearbeiten', 0], ['Zurückziehen', 0]])
    expect($('.wartet [role=toolbar]')!.getAttribute('aria-label')).toBe('Aktionen zur wartenden Nachricht')
  })
})

describe('der Auftrag endet vorher', () => {
  const NOCH = 'Und jetzt noch das Datum im Namen.' // eigener Text: „Nicht zugestellt“ merkt sich der Chat
  const geschrieben = async (): Promise<void> => {
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START] } }))
    await tut(() => send(NOCH))
    await ev(wartet('s1', NOCH))
  }
  it('die Blase bleibt ohne Knöpfe stehen, bis der nächste Auftrag mit ihr beginnt', async () => {
    await geschrieben()
    await ev(fertig('r1'), { type: 'steer', runId: 'r1', id: 's1', text: NOCH, state: 'deferred', zwischen: true })
    expect(blasen()).toEqual([NOCH])
    expect($('.wartet button')).toBeNull()
    expect(getState().toasts.map((t) => t.text)).toEqual([])
    await tut(() => setStateForTests({ runs: [lauf('r2', 'running', 2), lauf('r1', 'success')], activeRunId: 'r2' }))
    await ev({ type: 'message', runId: 'r2', message: { role: 'user', content: NOCH, createdAt: 40, runId: 'r2', steerId: 's1' } })
    expect(blasen()).toEqual([])
    expect($$('.msg.user .bubble').at(-1)!.textContent).toBe(NOCH)
    expect(getState().folgt).toEqual({})
  })
  it('kommt der nächste Auftrag nicht zustande, steht sie als „Nicht zugestellt“ da', async () => {
    await geschrieben()
    await ev(fertig('r1'), { type: 'steer', runId: 'r1', id: 's1', text: NOCH, state: 'deferred', zwischen: true })
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START] }, runs: [lauf('r2', 'running', 2), lauf('r1', 'success')], activeRunId: 'r2' }))
    await ev({ type: 'error', runId: 'r2', message: 'Der Modell-Server startet nicht.', fatal: true })
    expect(blasen()).toEqual([])
    expect(getState().session!.messages.at(-1)).toMatchObject({ role: 'user', content: NOCH, delivery: 'failed' })
    expect($('.chat')!.textContent).toContain('Nicht zugestellt')
  })
  it('„Stopp“: sie kommt zurück ins Eingabefeld', async () => {
    await geschrieben()
    await ev(fertig('r1', 'aborted'), { type: 'steer', runId: 'r1', id: 's1', text: NOCH, state: 'dropped', zwischen: true })
    expect(blasen()).toEqual([])
    expect(feld().value).toBe(NOCH)
  })
})

describe('die Antwort', () => {
  const mit = (stand: 'offen' | 'erledigt' | 'nicht' | 'dazu', runId = 'r1'): ChatMessage => ({ role: 'assistant', content: 'Ja, mache ich.', createdAt: 31, zwischen: { runId, auf: ['s1'], wuensche: [{ id: 'w1', text: 'grüner Knopf', stand }] }, toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a.ts' } }] })
  const zeile = async (m: ChatMessage): Promise<string> => { await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START, m] } })); const e = $('.wunsch')!; return `${e.querySelector('svg')!.getAttribute('data-icon')} ${e.textContent}` }
  it('darunter steht der Wunsch, dann gehen die Schritte weiter', async () => {
    expect(await zeile(mit('offen'))).toBe('clock Kommt gleich dazu: grüner Knopf')
    const teile = [...$('.antwort')!.parentElement!.children].map((e) => e.className)
    expect(teile.slice(0, 3)).toEqual(['antwort', 'wuensche', 'schritte'])
  })
  it('jeder Stand hat sein Zeichen; behauptet wird nur, was gesagt wurde', async () => {
    expect(await zeile(mit('erledigt'))).toBe('check Erledigt: grüner Knopf')
    expect(await zeile(mit('nicht'))).toBe('x Nicht geschafft: grüner Knopf')
    expect(await zeile(mit('dazu'))).toBe('plus Kam dazu: grüner Knopf')
    expect(await zeile(mit('offen', 'ein-alter'))).toBe('plus Kam dazu: grüner Knopf')
  })
  it('schreibt das Modell nur die Zeile und arbeitet weiter, geht sie in den Schritten nicht unter', () => {
    const call = (id: string): ChatMessage['toolCalls'] => [{ id, name: 'read_file', arguments: { path: 'a.ts' } }]
    const l = buildItems([START, { role: 'assistant', content: '', createdAt: 6, toolCalls: call('c1') }, { role: 'assistant', content: '', createdAt: 7, toolCalls: call('c2'), zwischen: { runId: 'r1', auf: [], wuensche: [{ id: 'w1', text: 'x', stand: 'offen' }] } }, { role: 'assistant', content: '', createdAt: 8, toolCalls: call('c3') }])
    expect(l.map((i) => i.msg.toolCalls?.map((c) => c.id) ?? [])).toEqual([[], ['c1'], ['c2', 'c3']])
  })
  it('„Unterbrochen“ mitten im Satz schiebt die Nachricht darunter nicht weg', async () => {
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [START, { role: 'assistant', content: `Bevor ich den${HARNESS_INTERRUPTED_NOTE}`, createdAt: 25, zwischen: { runId: 'r1', auf: [], still: true } }] } }))
    expect($('[data-schnitt]')!.className).toContain('schnitt-still')
  })
})

describe('Vorleser', () => {
  it('hört, dass die Nachricht wartet, dann die Antwort und den Stand des Wunsches', async () => {
    const satz = (): string => $('.chat > [role=status]')!.textContent!
    expect(satz()).toBe('')
    await ev(wartet('s1', FRAGE))
    expect(satz()).toBe('Nachricht wartet. Forge antwortet nach diesem Schritt.')
    await ev(gelesen('s1', FRAGE), drin('s1', FRAGE), { type: 'message', runId: 'r1', message: { role: 'assistant', content: 'Ja, **gleich**.', createdAt: 31, zwischen: { runId: 'r1', auf: ['s1'], wuensche: [{ id: 'w1', text: 'grüner Knopf', stand: 'offen' }] } } })
    expect(satz()).toBe('Ja, gleich. Kommt gleich dazu: grüner Knopf.')
    await ev({ type: 'wunsch', runId: 'r1', id: 'w1', text: 'grüner Knopf', stand: 'erledigt' })
    expect(satz()).toBe('Ja, gleich. Erledigt: grüner Knopf.')
  })
})

describe('Rechnung ohne Fenster (core/zwischen.ts)', () => {
  it('nur Nachrichten mit Antwort und nur, was noch nicht im Verlauf steht (auch aus mehreren zusammengesetzt)', () => {
    const n = [{ id: 'a', text: 'A', zwischen: true as const }, { id: 'b', text: 'B' }, { id: 'c', text: 'C', zwischen: true as const }]
    expect(wartendeBlasen(n, []).map((x) => x.id)).toEqual(['a', 'c'])
    expect(wartendeBlasen(n, [{ steerId: 'x c' }]).map((x) => x.id)).toEqual(['a'])
  })
  it('Sätze', () => {
    expect([liestSatz({}), liestSatz({ schlange: true })]).toEqual(['Forge antwortet nach diesem Schritt', 'Forge liest das, sobald der Auftrag dran ist'])
    expect(vorleseSatz([], null, 2, 'Satz')).toBe('2 Nachrichten warten. Satz.')
    // eine Antwort aus einem früheren Auftrag wird nicht noch einmal vorgelesen
    expect(vorleseSatz([{ role: 'assistant', content: 'Alt', createdAt: 1, zwischen: { runId: 'r0', auf: ['x'] } }, { ...START }], 'r1', 0, '')).toBe('')
  })
})

describe('der ganze Ablauf mit der Mock-API', () => {
  const bis = async (f: () => boolean): Promise<void> => { for (let i = 0; !f(); i++) { if (i > 800) throw new Error('Zeitüberschreitung'); await tut(() => undefined) } }
  const start = async (): Promise<void> => {
    h.echt = true
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [] }, runs: [], activeRunId: null }))
    await neuGeladen()
    await tut(() => openSession(sid))
    await tut(() => send('Baue die Exportseite um.'))
    await bis(() => $('.chat')!.textContent!.includes('seite.tsx'))
  }
  it('Frage mit Wunsch: Antwort, Arbeit geht weiter, am Ende „Erledigt“ und genau eine Endzeile', async () => {
    await start()
    await tut(() => send(FRAGE))
    await bis(() => !!$('.wunsch'))
    expect(blasen()).toEqual([])
    expect($$('.chat .bubble').filter((e) => e.textContent === FRAGE)).toHaveLength(1)
    await bis(() => getState().activeRunId === null)
    await bis(() => $$('.laufende').length > 0)
    expect($$('.wunsch').map((e) => e.textContent)).toEqual(['Erledigt: grüner Knopf'])
    expect($$('.laufende')).toHaveLength(1)
    expect($('.chat')!.textContent).not.toMatch(/Harness|Kommt dazu/)
    expect(getState().toasts.filter((t) => t.kind === 'error')).toEqual([])
  })
  it('Einstellung aus: wie bisher, ohne Blase und ohne Antwort', async () => {
    await getApi().settings.set({ ...structuredClone(DEFAULT_SETTINGS), agent: { ...DEFAULT_SETTINGS.agent, zwischenantwort: false } })
    await start()
    await tut(() => send(FRAGE))
    expect(blasen()).toEqual([])
    await bis(() => getState().activeRunId === null)
    expect(getState().session!.messages.some((m) => m.zwischen || m.steerId)).toBe(false)
    expect($$('.chat .bubble').filter((e) => e.textContent === FRAGE)).toHaveLength(1)
  })
})
