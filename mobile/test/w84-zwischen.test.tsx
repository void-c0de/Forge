// @vitest-environment happy-dom
// Handy, Welle 84 „Zwischendurch antworten“: die wartende Nachricht als Blase im Chat (langer Druck: Ändern, Zurückziehen), die Zeilen unter der
// Antwort und der ganze Ablauf mit dem Mock-PC. Nur erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { HARNESS_INTERRUPTED_NOTE, HARNESS_ZWISCHEN_NOTE } from '../../src/core/types'
import { vergissNachzuegler } from '../../src/core/nachzuegler'
import { App } from '../src/App'
import { draftOf } from '../src/lib/entwurf'
import '../src/lib/mock'
import { antworten, stuecke } from '../src/lib/stuecke'
import { CH, type ChatMessage, type RunEvent } from '../src/lib/types'
import { applySnapshot, getClient, getState, resetForTests, send, set, steer } from '../src/state/store'
import { uiStand, uiVergessen } from '../src/state/ui'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tut = (f: () => unknown): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, 5)) })
const bis = async (f: () => boolean, n = 600): Promise<void> => { for (let i = 0; !f(); i++) { if (i > n) throw new Error('Zeitüberschreitung'); await warte(10) } }
const ereignis = (...l: RunEvent[]): Promise<void> => tut(() => { for (const e of l) (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, e) })
/** Antwort des PCs auf einen Kanal austauschen. */
function antworte(kanal: string, f: (a: Record<string, unknown>) => unknown): Record<string, unknown>[] {
  const c = getClient()!, echt = c.call.bind(c), rufe: Record<string, unknown>[] = []
  c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { if (ch !== kanal) return echt<T>(ch, ...a); rufe.push(a[0] as Record<string, unknown>); return Promise.resolve(f(a[0] as Record<string, unknown>) as T) }) as typeof c.call
  return rufe
}
const FRAGE = 'Kannst du den Knopf auch noch grün machen? Und wie weit bist du?'
const START: ChatMessage = { role: 'user', content: 'Baue die Exportseite um.', createdAt: 5, runId: 'rx' }
const wartet = (id: string, text: string, x: object = {}): RunEvent => ({ type: 'steer', runId: 'rx', id, text, state: 'pending', zwischen: true, at: 20, ...x })
const gelesen = (id: string, text: string): RunEvent => ({ type: 'message', runId: 'rx', message: { role: 'user', content: `${text}\n\n${HARNESS_ZWISCHEN_NOTE}`, createdAt: 30, steerId: id } })
const drin = (id: string, text: string): RunEvent => ({ type: 'steer', runId: 'rx', id, text, state: 'injected', zwischen: true })
const blasen = (): string[] => alle('.me.wartet .mt').map((e) => e.textContent!)
const teile = (): string[] => [...q('.pg.chat .sc > div')!.children].map((e) => (e.matches('.me') ? `${e.matches('.wartet') ? 'wartet' : 'ich'}: ${e.querySelector('.mt')!.textContent}` : e.matches('.ln') ? `zeile: ${e.querySelector('.t')!.textContent}` : e.matches('.wuensche') ? `wunsch: ${e.textContent}` : (e.textContent ?? '').trim()))
/** Langer Druck auf die Blase; tippt dann den Punkt an. */
async function halte(punkt?: string): Promise<string[]> {
  await tut(() => alle('.me.wartet').at(-1)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
  const l = uiStand().menue!.punkte
  if (punkt) await tut(() => l.find((p) => p?.text === punkt)!.tun())
  return l.map((p) => p!.text)
}
beforeEach(async () => {
  localStorage.clear(); localStorage.setItem('mock.tempo', '0.02'); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '?mock=1&screen=chat&chat=s3')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await bis(() => !!q('#feld'))
})
afterEach(async () => { await act(async () => { root?.unmount() }); vergissNachzuegler('s3'); vi.restoreAllMocks() })
const laeuft = (messages: ChatMessage[] = [START]): Promise<void> => tut(() => set((s) => ({ session: { ...s.session!, messages }, activeRunId: 'rx', runs: [{ runId: 'rx', sessionId: s.session!.id, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false }] })))

describe('wartende Nachricht', () => {
  it('steht als Blase im Chat, nicht über dem Eingabefeld; die Zeile „Denkt nach“ liegt darunter, ein Schritt darüber', async () => {
    await laeuft()
    await ereignis(wartet('m1', FRAGE))
    expect(teile()).toEqual(['ich: Baue die Exportseite um.', `wartet: ${FRAGE}`, 'zeile: Denkt nach'])
    expect(q('.liest')!.textContent).toBe('Forge antwortet nach diesem Schritt')
    expect(alle('.cp .wt')).toHaveLength(0)
    await ereignis({ type: 'tool_pending', runId: 'rx', index: 0, name: 'write_file', path: 'a.ts' })
    expect(teile()).toEqual(['ich: Baue die Exportseite um.', 'zeile: Schreibt a.ts', `wartet: ${FRAGE}`])
    await ereignis(gelesen('m1', FRAGE)) // steer injected kommt erst danach: nie doppelt
    expect(teile()).toEqual(['ich: Baue die Exportseite um.', `ich: ${FRAGE}`, 'zeile: Denkt nach'])
    await ereignis(drin('m1', FRAGE))
    expect(teile()).toHaveLength(3)
  })
  it('ein älterer PC meldet es ohne die neuen Angaben: Zeile über dem Eingabefeld wie bisher', async () => {
    await laeuft()
    await ereignis({ type: 'steer', runId: 'rx', id: 'm2', text: FRAGE, state: 'pending' })
    expect(blasen()).toEqual([])
    expect(q('.cp .wt')!.textContent).toContain(FRAGE)
  })
  it('Senden: kein Hinweis oben, die Blase sagt alles; beim älteren PC steht er weiter da', async () => {
    await laeuft()
    antworte(CH.RUN_STEER, (a) => { (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, wartet('m3', String(a['text']))); return { ok: true, id: 'm3' } })
    await tut(() => steer('rx', 'Mach ihn grün.'))
    expect(blasen()).toEqual(['Mach ihn grün.'])
    expect(uiStand().meldung).toBeNull()
    antworte(CH.RUN_STEER, () => ({ ok: true, id: 'm4' }))
    await tut(() => steer('rx', 'Und blau.'))
    expect(getState().toasts.map((t) => t.text).join() + (uiStand().meldung?.text ?? '')).toContain('Forge liest es beim nächsten Schritt')
  })
  it('langer Druck: Ändern holt sie ins Eingabefeld, Zurückziehen nimmt sie weg, „Jetzt senden“ bleibt möglich', async () => {
    await laeuft()
    await ereignis(wartet('m5', 'Mach ihn blau.'))
    const jetzt = antworte(CH.RUN_STEER_NOW, () => ({ ok: true }))
    expect(await halte('Jetzt senden')).toEqual(['Kopieren', 'Jetzt senden', 'Ändern', 'Zurückziehen'])
    expect(jetzt).toEqual([{ runId: 'rx', id: 'm5' }])
    const weg = antworte(CH.RUN_STEER_CANCEL, () => ({ ok: true }))
    await halte('Ändern')
    expect(blasen()).toEqual([])
    expect(draftOf('s3')).toBe('Mach ihn blau.')
    await ereignis(wartet('m6', 'Und rund.'))
    await halte('Zurückziehen')
    expect(blasen()).toEqual([])
    expect(draftOf('s3')).toBe('Mach ihn blau.')
    expect(weg.map((x) => x['id'])).toEqual(['m5', 'm6'])
  })
  it('nach einer Verbindungslücke kommt sie mit dem Stand vom PC zurück', async () => {
    await laeuft()
    await tut(() => applySnapshot({ runs: getState().runs, permissions: [], live: {}, steer: { rx: [{ id: 'm7', text: FRAGE, zwischen: true, at: 20 }] } }))
    expect(blasen()).toEqual([FRAGE])
  })
  it('endet der Auftrag vorher, bleibt sie stehen, bis der nächste mit ihr beginnt', async () => {
    await laeuft()
    antworte(CH.SESSION_GET, () => ({ ...getState().session!, messages: [START] }))
    await ereignis(wartet('m8', FRAGE), { type: 'done', runId: 'rx', status: 'success', finalMessage: '', verifyGreen: false }, { type: 'steer', runId: 'rx', id: 'm8', text: FRAGE, state: 'deferred', zwischen: true })
    expect(blasen()).toEqual([FRAGE])
    expect(await halte()).toEqual(['Kopieren'])
    await tut(() => set((s) => ({ activeRunId: 'ry', runs: [{ runId: 'ry', sessionId: s.session!.id, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false }, ...s.runs] })))
    await ereignis({ type: 'message', runId: 'ry', message: { role: 'user', content: FRAGE, createdAt: 40, runId: 'ry', steerId: 'm8' } })
    expect(blasen()).toEqual([])
    expect(getState().folgt).toEqual({})
  })
  it('kommt der nächste Auftrag nicht zustande, steht die eigene als „Nicht zugestellt“ da', async () => {
    await laeuft()
    antworte(CH.RUN_STEER, (a) => { (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, wartet('m9', String(a['text']))); return { ok: true, id: 'm9' } })
    antworte(CH.SESSION_GET, () => ({ ...getState().session!, messages: [START] }))
    await tut(() => steer('rx', 'Und das Datum.'))
    await ereignis({ type: 'done', runId: 'rx', status: 'success', finalMessage: '', verifyGreen: false }, { type: 'steer', runId: 'rx', id: 'm9', text: 'Und das Datum.', state: 'deferred', zwischen: true })
    await tut(() => set((s) => ({ activeRunId: 'ry', runs: [{ runId: 'ry', sessionId: s.session!.id, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false }, ...s.runs] })))
    await ereignis({ type: 'error', runId: 'ry', message: 'Der Modell-Server startet nicht.', fatal: true })
    expect(blasen()).toEqual([])
    expect(q('.me .nz')!.textContent).toContain('Nicht zugestellt')
  })
})

describe('Verlauf', () => {
  const MITTEN: ChatMessage[] = [START,
    { role: 'assistant', content: `Bevor ich den${HARNESS_INTERRUPTED_NOTE}`, createdAt: 6, zwischen: { runId: 'rx', auf: [], still: true } },
    { role: 'user', content: `${FRAGE}\n\n${HARNESS_ZWISCHEN_NOTE}`, createdAt: 7, steerId: 's1' },
    { role: 'assistant', content: 'Ja, gleich.', createdAt: 8, zwischen: { runId: 'rx', auf: ['s1'], wuensche: [{ id: 'w1', text: 'grüner Knopf', stand: 'erledigt' }, { id: 'w2', text: 'PDF', stand: 'nicht' }, { id: 'w3', text: 'Datum', stand: 'offen' }] }, toolCalls: [{ id: 'c1', name: 'edit_file', arguments: { path: 'a.ts' } }] },
    { role: 'tool', content: 'bearbeitet: a.ts', createdAt: 9, toolCallId: 'c1', toolName: 'edit_file', ok: true },
    { role: 'assistant', content: '## Fertig\nDie Seite steht.', createdAt: 10 }]
  it('Antwort, darunter die Wünsche, dann gehen die Schritte weiter; eine Endzeile, erst am Ende', () => {
    const l = stuecke({ messages: MITTEN, records: { rx: { status: 'success', endedAt: 11, added: 1, removed: 0 } } })
    expect(l.map((s) => s.art)).toEqual(['ich', 'text', 'schnitt', 'ich', 'text', 'wunsch', 'gruppe', 'text', 'ende'])
    expect(l[2]).toMatchObject({ still: true })
    expect(l[5]).toMatchObject({ zeilen: [{ wort: 'Erledigt' }, { wort: 'Nicht geschafft' }, { wort: 'Kam dazu' }] })
    expect(stuecke({ messages: MITTEN, laufId: 'rx' })[5]).toMatchObject({ zeilen: [{}, {}, { wort: 'Kommt gleich dazu' }] })
    expect(antworten(l).map((a) => a.text)).toEqual(['Die Seite steht.'])
  })
  it('neuer Stand vom PC: aus der Uhr wird der Haken', async () => {
    await laeuft(MITTEN.slice(0, 4))
    expect(alle('.wunsch').map((e) => `${e.querySelector('svg')!.getAttribute('data-icon')} ${e.textContent}`)).toEqual(['check Erledigt: grüner Knopf', 'x Nicht geschafft: PDF', 'clock Kommt gleich dazu: Datum'])
    await ereignis({ type: 'wunsch', runId: 'rx', id: 'w3', text: 'Datum', stand: 'erledigt' })
    expect(alle('.wunsch').at(-1)!.textContent).toBe('Erledigt: Datum')
    expect(q('.nur-vor')!.textContent).toBe('Ja, gleich. Erledigt: grüner Knopf. Nicht geschafft: PDF. Erledigt: Datum.')
  })
})

it('der ganze Ablauf mit dem Mock-PC: Frage mit Wunsch, Antwort, weiterarbeiten, „Erledigt“', async () => {
  await tut(() => send('Baue die Exportseite um.'))
  await bis(() => !!getState().activeRunId && getState().session!.messages.length > 2)
  await tut(() => send(FRAGE))
  await bis(() => !!q('.wunsch'))
  await bis(() => !getState().activeRunId)
  await bis(() => (q('.pg.chat .sc')!.textContent ?? '').includes('Tests grün'))
  expect(alle('.me .mt').map((e) => e.textContent)).toEqual(['Baue die Exportseite um.', FRAGE])
  expect(alle('.wunsch').map((e) => e.textContent)).toEqual(['Erledigt: grüner Knopf'])
  expect(q('.pg.chat .sc')!.textContent).not.toMatch(/Harness|Kommt dazu/)
})
