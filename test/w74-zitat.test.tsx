// @vitest-environment happy-dom
// Welle 74, Zitieren am PC im echten DOM gegen die Mock-API: Markieren -> Leiste -> Blase -> Karte -> Nachricht, Ändern, Rückgängig, Chat-Wechsel,
// Einreihen, Neu senden, Markierung im Text (CSS Highlights). Nur erfundene Daten.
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
import { getState, openSession, send, setStateForTests, undoSend } from '../src/renderer/src/state/store'
import { legeZitat, leereZitateFuerTests, nimmZitate, setzeEntwuerfe, zitateVon } from '../src/renderer/src/state/zitate'
import { hoertMit } from '../src/renderer/src/components/zitat/marken'
import { lage } from '../src/renderer/src/components/zitat/lage'
import { editTarget, regenerateTarget } from '../src/renderer/src/components/MessageActions'
import { lastOwnMessage } from '../src/renderer/src/lib/commands'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { eigenerText, mitZitaten, type Zitat } from '../src/core/zitat'
import type { ChatMessage, Session } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let SID = ''
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms = 0): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const klick = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click() })
const feld = (): HTMLTextAreaElement => $('.composer .feld textarea') as HTMLTextAreaElement
const notiz = (): HTMLTextAreaElement => $('.zn textarea') as HTMLTextAreaElement
const tippe = (f: HTMLTextAreaElement, t: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f, t)
  f.setSelectionRange(t.length, t.length)
  f.dispatchEvent(new Event('input', { bubbles: true }))
})
const taste = (e: Element, key: string, o: KeyboardEventInit = {}): Promise<void> => act(async () => { e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })) })
/** Text im ersten passenden Knoten markieren und die Maus loslassen. */
const markiere = (sel: string, wort: string): Promise<void> => act(async () => {
  for (const e of $$(sel)) {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      const i = n.data.indexOf(wort)
      if (i < 0) continue
      const r = document.createRange()
      r.setStart(n, i)
      r.setEnd(n, i + wort.length)
      const s = window.getSelection()!
      s.removeAllRanges()
      s.addRange(r)
      const p = new Event('pointerup', { bubbles: true }) as Event & { button: number }
      Object.defineProperty(p, 'button', { value: 0 })
      e.dispatchEvent(p)
      await new Promise((x) => setTimeout(x, 5))
      return
    }
  }
  throw new Error(`nicht gefunden: ${wort}`)
})
const zitiere = async (sel: string, wort: string, text = ''): Promise<void> => {
  await markiere(sel, wort)
  await klick($('.zl button'))
  if (text) await tippe(notiz(), text)
  await taste(notiz(), 'Enter')
  await warte(5)
}
let gemalt: Map<string, { r: Range[] }>
const stellen = (): string[] => (gemalt.get('zitat')?.r ?? []).map((r) => r.toString())

const V: ChatMessage[] = [
  { role: 'user', content: 'Was macht der Zähler im Beispiel?', createdAt: 1000 },
  { role: 'assistant', content: 'Er zählt **jede volle Stunde** mit.\n\nDanach beginnt er von vorn.', reasoning: 'Erst überlegen, dann antworten.', createdAt: 1001 },
  { role: 'user', content: 'Und nachts?', createdAt: 1002 },
  { role: 'assistant', content: 'Nachts zählt er auch.', createdAt: 1003 }
]
const chat = (id: string, messages: ChatMessage[]): Session => ({ ...getState().session!, id, title: 'Erfunden', messages: messages.map((m) => ({ ...m })) })

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  gemalt = new Map()
  vi.stubGlobal('CSS', { escape: (x: string) => x, supports: () => false, highlights: gemalt })
  vi.stubGlobal('Highlight', class { r: Range[]; constructor(...r: Range[]) { this.r = r } })
  localStorage.clear()
  leereZitateFuerTests()
  setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, asks: [], permissions: [], toasts: [], steering: {}, queued: {}, tasks: {}, runNotes: {}, activeRunId: null, waitProgress: null, continueOffer: {} })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  SID = getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(SID) })
  await act(async () => { setStateForTests({ session: chat(SID, V), toasts: [], runs: [], hooksPrompt: null }) })
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Markieren, Blase, Karte', () => {
  it('Leiste an der Markierung; „Zitieren“ öffnet die Blase, Enter hängt an, die Stelle bleibt markiert', async () => {
    await markiere('.chat .md', 'jede volle Stunde')
    expect($$('.zl button').map((b) => b.textContent)).toEqual(['Zitieren', 'Kopieren'])
    await klick($('.zl button'))
    expect($('.zl')).toBeNull()
    expect($('.zn-q')!.textContent).toBe('jede volle Stunde')
    expect(notiz().placeholder).toBe('Dazu schreiben, @ für Dateien')
    expect(document.activeElement).toBe(notiz())
    expect(stellen()).toEqual(['jede volle Stunde'])
    await tippe(notiz(), 'Auch bei Zeitumstellung?')
    await taste(notiz(), 'Enter')
    await warte(5)
    expect($('.zn')).toBeNull()
    expect($$('.composer .zk')).toHaveLength(1)
    expect($('.zk-t')!.textContent).toBe('jede volle Stunde')
    expect($('.zk-n')!.textContent).toBe('Auch bei Zeitumstellung?')
    expect(document.activeElement).toBe(feld())
    expect(stellen()).toEqual(['jede volle Stunde'])
    expect(zitateVon()[0]).toMatchObject({ art: 'antwort', stelle: { n: 1001, rolle: 'assistant', kopf: 'jedevolleStunde' } })
  })
  it('kurz markiertes, Eingaben und fremde Flächen bringen keine Leiste; ohne Markierung verschwindet sie', async () => {
    await markiere('.chat .md', 'j')
    expect($('.zl')).toBeNull()
    await markiere('.chat .md', 'volle')
    expect($('.zl')).not.toBeNull()
    await act(async () => { window.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')) })
    expect($('.zl')).toBeNull()
    await markiere('.side', 'Forge')
    expect($('.zl')).toBeNull()
  })
  it('Tastatur: Tab geht in die Leiste, Pfeile wechseln, Esc schließt; Umschalt Enter macht eine neue Zeile', async () => {
    await markiere('.chat .md', 'jede volle Stunde')
    await taste(document.body, 'Tab')
    expect(document.activeElement!.textContent).toBe('Zitieren')
    await taste(document.activeElement!, 'ArrowRight')
    expect(document.activeElement!.textContent).toBe('Kopieren')
    await taste(document.activeElement!, 'Escape')
    expect($('.zl')).toBeNull()
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await taste(notiz(), 'Enter', { shiftKey: true })
    expect($('.zn')).not.toBeNull()
    await taste(notiz(), 'Escape')
    expect($('.zn')).toBeNull()
    expect(stellen()).toEqual([])
    expect(zitateVon()).toHaveLength(0)
  })
  it('Klick daneben schließt nur die leere Blase', async () => {
    const daneben = (): Promise<void> => act(async () => { $('.main')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await daneben()
    expect($('.zn')).toBeNull()
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await tippe(notiz(), 'angefangen')
    await daneben()
    expect(notiz().value).toBe('angefangen')
  })
  it('@ findet Dateien aller Ordner in der Blase; Auswahl steht in der Notiz und geht als Anhang mit', async () => {
    vi.spyOn(getApi().tree!, 'search').mockResolvedValue({ hits: [{ folder: 0, path: 'src/zeit.ts' }, { folder: 0, path: 'test/zeit.test.ts' }], more: false })
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await tippe(notiz(), 'siehe @zei')
    await warte(160)
    expect($$('.zn-l button').map((b) => b.textContent)).toEqual(['src/zeit.ts', 'test/zeit.test.ts'])
    await taste(notiz(), 'ArrowDown')
    await taste(notiz(), 'Enter')
    expect(notiz().value).toBe('siehe @test/zeit.test.ts ')
    expect($('.zn')).not.toBeNull()
    await taste(notiz(), 'Enter')
    const m = nimmZitate('Text')
    expect(m.dateien).toHaveLength(1)
    expect(m.dateien[0]).toMatch(/zeit\.test\.ts$/)
    expect(JSON.stringify(m.zitate)).not.toContain('dateien')
  })
  it('Bilder: Einfügen speichert wie am Eingabefeld, ohne Bildverständnis und bei anderen Dateien kommt ein Hinweis', async () => {
    const fuege = (typ: string, name: string): Promise<void> => act(async () => {
      const e = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(e, 'clipboardData', { value: { files: [new File(['x'], name, { type: typ })] } })
      notiz().dispatchEvent(e)
      await new Promise((r) => setTimeout(r, 20))
    })
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await fuege('image/png', 'a.png')
    await fuege('image/png', 'b.png')
    expect($$('.zn-i > span')).toHaveLength(2)
    await fuege('text/plain', 'c.txt')
    expect(getState().toasts.at(-1)!.text).toContain('Hier gehen nur Bilder')
    vi.spyOn(getApi().files2, 'vision').mockResolvedValue(false)
    await fuege('image/png', 'd.png')
    expect($$('.zn-i > span')).toHaveLength(2)
    expect(getState().toasts.at(-1)!.text).toContain('versteht keine Bilder')
    await klick($('.zn-i button'))
    await taste(notiz(), 'Enter')
    expect(zitateVon()[0]!.bilder).toHaveLength(1)
  })
})

describe('Karten am Eingabefeld', () => {
  it('Reihenfolge bleibt; Entfernen lässt sich an derselben Stelle rückgängig machen', async () => {
    await zitiere('.chat .md', 'jede volle Stunde')
    await zitiere('.chat .md', 'von vorn')
    await zitiere('.chat .bubble', 'nachts')
    expect($$('.zk-t').map((e) => e.textContent)).toEqual(['jede volle Stunde', 'von vorn', 'nachts'])
    expect(zitateVon().map((z) => z.art)).toEqual(['antwort', 'antwort', 'eigene'])
    await klick($$('.zk-x')[1])
    expect($$('.zk-t').map((e) => e.textContent)).toEqual(['jede volle Stunde', 'nachts'])
    expect(stellen()).toEqual(['jede volle Stunde', 'nachts'])
    await act(async () => { getState().toasts.at(-1)!.action!.run() })
    expect($$('.zk-t').map((e) => e.textContent)).toEqual(['jede volle Stunde', 'von vorn', 'nachts'])
  })
  it('Karte anklicken öffnet die Blase zum Ändern; die Karte bleibt an ihrem Platz', async () => {
    await zitiere('.chat .md', 'jede volle Stunde', 'alt')
    await zitiere('.chat .md', 'von vorn')
    await klick($('.zk-a'))
    await warte(80)
    expect($('.zn-g')!.textContent).toBe('Ändern')
    expect(notiz().value).toBe('alt')
    await tippe(notiz(), 'neu')
    await taste(notiz(), 'Enter')
    expect(zitateVon().map((z) => z.notiz)).toEqual(['neu', undefined])
  })
  it('gehören zum Chat: Wechsel und Neustart verlieren sie nicht, auch nicht das in der offenen Blase Angefangene', async () => {
    const speichern = vi.fn(async (_o: { id: string; zitate?: Zitat[]; text?: string }) => undefined)
    ;(getApi() as unknown as Record<string, unknown>).drafts = { load: async () => ({}), save: speichern }
    await zitiere('.chat .md', 'jede volle Stunde')
    await markiere('.chat .md', 'von vorn')
    await klick($('.zl button'))
    await tippe(notiz(), 'angefangen')
    await act(async () => { await openSession('demo-wochendiagramm'); await new Promise((r) => setTimeout(r, 20)) })
    expect($('.zn')).toBeNull()
    expect($$('.zk')).toHaveLength(0)
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    const letzte = speichern.mock.calls.map(([o]) => o).filter((o) => o.id === SID).at(-1)!
    expect(letzte.zitate!.map((z) => [z.text, z.notiz])).toEqual([['jede volle Stunde', undefined], ['von vorn', 'angefangen']])
    // Neustart: gespeicherter Stand kommt wieder
    leereZitateFuerTests()
    await act(async () => { setzeEntwuerfe({ [SID]: { zitate: letzte.zitate! } }); await openSession(SID) })
    expect($$('.zk-t').map((e) => e.textContent)).toEqual(['jede volle Stunde', 'von vorn'])
    delete (getApi() as unknown as Record<string, unknown>).drafts
  })
  it('die Stelle wird nach neuem Zeichnen wiedergefunden; ohne Zitate hört niemand mit', async () => {
    expect(hoertMit()).toBe(false)
    await zitiere('.chat .md', 'jede volle Stunde')
    expect(hoertMit()).toBe(true)
    // Davor kommt Text dazu und die Zeile wird neu gebaut (z. B. Antwort nachgeladen)
    await act(async () => { setStateForTests({ session: chat(SID, V.map((m) => (m.createdAt === 1001 ? { ...m, content: `Vorweg ein Satz.\n\n${m.content}` } : m))) }); await new Promise((r) => setTimeout(r, 250)) })
    expect(stellen()).toEqual(['jede volle Stunde'])
    expect(gemalt.get('zitat')!.r[0]!.startContainer.isConnected).toBe(true)
    // Text gibt es nicht mehr: keine falsche Stelle
    await act(async () => { setStateForTests({ session: chat(SID, V.map((m) => (m.createdAt === 1001 ? { ...m, content: 'Ganz anders.' } : m))) }); await new Promise((r) => setTimeout(r, 250)) })
    expect(stellen()).toEqual([])
    await klick($('.zk-x'))
    expect(hoertMit()).toBe(false)
  })
})

describe('Senden', () => {
  it('Zitat, Notiz und Text gehen gemeinsam raus; der Block steht in der Nachricht, die Karten sind weg', async () => {
    const start = vi.spyOn(getApi().runs, 'start').mockResolvedValue({ runId: 'r-neu', title: '' })
    await zitiere('.chat .md', 'jede volle Stunde', 'Wirklich?')
    await tippe(feld(), 'Bitte erklären')
    await taste(feld(), 'Enter')
    await warte(10)
    const o = start.mock.calls[0]![0]
    expect(o.userInput).toBe('Aus deiner Antwort:\n> jede volle Stunde\n\nDazu: Wirklich?\n\nBitte erklären')
    expect(eigenerText(o.userInput, o.zitate)).toBe('Bitte erklären')
    expect($$('.composer .zk')).toHaveLength(0)
    expect(stellen()).toEqual([])
    const b = $$('.msg.user .bubble').at(-1)!
    expect(b.querySelector('.zq-t')!.textContent).toBe('jede volle Stunde')
    expect(b.querySelector('.zq-n')!.textContent).toBe('Wirklich?')
    expect(b.textContent).not.toContain('Aus deiner Antwort')
    expect(b.textContent!.endsWith('Bitte erklären')).toBe(true)
  })
  it('ohne eigenen Text: der Knopf ist an, das Zitat allein genügt; was in der offenen Blase steht, geht mit', async () => {
    const start = vi.spyOn(getApi().runs, 'start').mockResolvedValue({ runId: 'r-neu', title: '' })
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await tippe(notiz(), 'noch offen')
    await taste(feld(), 'Enter')
    await warte(10)
    expect(start.mock.calls[0]![0].userInput).toBe('Aus deiner Antwort:\n> jede volle Stunde\n\nDazu: noch offen')
    expect($('.zn')).toBeNull()
  })
  it('während eines Auftrags: Einreihen und Einspeisen nehmen die Zitate mit, Ändern lässt sie davor stehen', async () => {
    await act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [{ runId: 'r-1', sessionId: SID, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false, mode: 'auto' }] }) })
    await zitiere('.chat .md', 'jede volle Stunde')
    await tippe(feld(), 'Danach das')
    await taste(feld(), 'Enter', { altKey: true })
    const q = getState().queued[SID]![0]!
    expect(q.zitate!.liste).toHaveLength(1)
    expect($('.wart-text')!.textContent).toBe('Danach das')
    expect($('.wart-zitat')).not.toBeNull()
    await klick($('.wart-text'))
    const f = $('.wart-feld') as HTMLTextAreaElement
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f, 'Danach etwas anderes'); f.dispatchEvent(new Event('input', { bubbles: true })) })
    await taste(f, 'Enter')
    expect(getState().queued[SID]![0]!.text).toBe('Aus deiner Antwort:\n> jede volle Stunde\n\nDanach etwas anderes')
    const steer = vi.fn(async (_o: unknown) => ({ ok: true, id: 's1' }))
    const vorher = getApi().runs.steer
    getApi().runs.steer = steer
    await zitiere('.chat .md', 'von vorn')
    await taste(feld(), 'Enter')
    await warte(5)
    expect(steer).toHaveBeenCalledWith(expect.objectContaining({ text: 'Aus deiner Antwort:\n> von vorn', zitate: expect.objectContaining({ laenge: expect.any(Number) }) }))
    expect(getState().steering['r-1']![0]!.zitate!.liste[0]!.text).toBe('von vorn')
    getApi().runs.steer = vorher
  })
  it('im Hintergrund starten: Zitate und genannte Dateien gehen als solche mit', async () => {
    const start = vi.fn(async (_o: unknown) => ({ id: 'bg1', title: 'x' }))
    const vorher = (getApi() as unknown as Record<string, unknown>).bgTasks
    ;(getApi() as unknown as Record<string, unknown>).bgTasks = { ...(vorher as object), start }
    await zitiere('.chat .md', 'jede volle Stunde')
    await tippe(feld(), 'Nebenher prüfen')
    await taste(feld(), 'Enter', { ctrlKey: true })
    await warte(5)
    expect(start.mock.calls[0]![0]).toMatchObject({ prompt: 'Aus deiner Antwort:\n> jede volle Stunde\n\nNebenher prüfen', zitate: { liste: [{ text: 'jede volle Stunde' }] } })
    expect($$('.composer .zk')).toHaveLength(0)
    ;(getApi() as unknown as Record<string, unknown>).bgTasks = vorher
  })
  it('Start fehlgeschlagen: die Nachricht behält ihre Zitate, „Neu senden“ schickt sie wieder mit', async () => {
    const start = vi.spyOn(getApi().runs, 'start').mockResolvedValue({ runId: 'r-neu', title: '' }).mockRejectedValueOnce(new Error('erfunden'))
    await zitiere('.chat .md', 'jede volle Stunde')
    await tippe(feld(), 'Hallo')
    await taste(feld(), 'Enter')
    await warte(10)
    const m = getState().session!.messages.at(-1)!
    expect(m.delivery).toBe('failed')
    expect(m.zitate!.liste).toHaveLength(1)
    const { resendFailed } = await import('../src/renderer/src/state/store')
    await act(async () => { await resendFailed(m.createdAt) })
    expect(start.mock.calls[1]![0].zitate!.liste[0]!.text).toBe('jede volle Stunde')
    expect(start.mock.calls[1]![0].userInput).toBe(start.mock.calls[0]![0].userInput)
  })
  it('„Rückgängig“ holt Zitate als Karten und den eigenen Text zurück', async () => {
    const m = mitZitaten([{ id: 'a', art: 'antwort', text: 'jede volle Stunde' }], 'Mein Text')
    ;(getApi().runs as unknown as Record<string, unknown>).editMessage = async () => ({ session: chat(SID, V), restored: [], conflicts: [], errors: [], text: m.text, zitate: m.zitate, runIds: ['r-1'] })
    await act(async () => { await undoSend(SID, 'r-1', m.text, [], m.zitate); await new Promise((r) => setTimeout(r, 5)) })
    expect($$('.zk-t').map((e) => e.textContent)).toEqual(['jede volle Stunde'])
    expect(feld().value).toBe('Mein Text')
    delete (getApi().runs as unknown as Record<string, unknown>).editMessage
  })
})

describe('Gesendete Nachricht', () => {
  const m = mitZitaten([{ id: 'a', art: 'antwort', text: 'jede volle Stunde', notiz: 'Wirklich?', stelle: { n: 1001, rolle: 'assistant', ab: 7, lang: 15, kopf: 'jedevolleStunde', fuss: 'jedevolleStunde' } }], 'Mein Text')
  const msg: ChatMessage = { role: 'user', content: `${m.text}\n\n[Harness] Hinweis`, createdAt: 2000, zitate: m.zitate }
  it('Klick auf das Zitat zeigt alles und springt zur Quelle (kurz markiert)', async () => {
    await act(async () => { setStateForTests({ session: chat(SID, [...V, msg]) }) })
    const t = $('.zq-t')!
    await klick(t)
    await warte(100)
    expect(t.getAttribute('aria-expanded')).toBe('true')
    expect(gemalt.get('zitat-blick')!.r.map((r) => r.toString())).toEqual(['jede volle Stunde'])
  })
  it('Bearbeiten und Neu generieren: nur der eigene Text steht im Feld, die Zitate bleiben unverändert davor', () => {
    const e = editTarget(msg)
    expect(e.text).toBe('Mein Text')
    expect(e.compose('Anders')).toBe(`${m.text.slice(0, m.zitate!.laenge)}\n\nAnders`)
    expect(regenerateTarget([msg, { role: 'assistant', content: 'x', createdAt: 2001 }], 1)).toEqual({ forkAt: 0, text: m.text, zitate: m.zitate })
    expect(lastOwnMessage([msg])).toBe('Mein Text')
  })
  it('alte Nachrichten mit „> …“ im Text bleiben, wie sie sind', async () => {
    await act(async () => { setStateForTests({ session: chat(SID, [...V, { role: 'user', content: '> Zitat von früher\n\nAlt', createdAt: 2000 }]) }) })
    expect($('.zq')).toBeNull()
    expect($$('.msg.user .bubble').at(-1)!.textContent).toContain('> Zitat von früher')
  })
  it('send() ohne Zitate schickt dieselben Felder wie bisher', async () => {
    const start = vi.spyOn(getApi().runs, 'start').mockResolvedValue({ runId: 'r-neu', title: '' })
    await act(async () => { await send('Nur Text') })
    expect(start.mock.calls[0]![0]).not.toHaveProperty('zitate')
    expect(legeZitat({ id: 'x', art: 'antwort', text: 'y' })).toBe(true)
  })
})

describe('Lage der Blase', () => {
  const q = { left: 260, right: 1400, top: 46, bottom: 800 }
  it('unter dem Ende der Markierung, ohne Platz darüber, nie außerhalb des Fensters', () => {
    expect(lage(340, 106, q, { left: 600, right: 700, top: 200, bottom: 220 }, 200, 1440, 900)).toEqual({ x: 530, y: 228 })
    expect(lage(340, 106, q, { left: 600, right: 700, top: 740, bottom: 760 }, 700, 1440, 900)).toEqual({ x: 530, y: 586 })
    expect(lage(340, 106, q, { left: 261, right: 280, top: 200, bottom: 220 }, 200, 1440, 900).x).toBe(272)
    expect(lage(340, 106, q, { left: 1300, right: 1399, top: 200, bottom: 220 }, 200, 1440, 900).x).toBe(1044)
    // schmales Seitenfenster: bleibt im Fenster
    expect(lage(340, 106, { left: 1150, right: 1440, top: 46, bottom: 800 }, { left: 1200, right: 1300, top: 200, bottom: 220 }, 200, 1440, 900).x).toBe(1092)
  })
})
