// @vitest-environment happy-dom
// Welle 78, Handy: das Fenster „Forge ist aktualisiert“ - wann es von selbst aufgeht, das Zeichen auf der Startseite, der Inhalt, Verweise und
// die Zeilen in den Einstellungen. Neuigkeiten und PC sind erfunden, der App-Speicher ist gespielt.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../NEUIGKEITEN.json', () => {
  const e = (nr: number, datum: string, mehr: object = {}): object => ({ id: `w${nr}`, datum, titel: `Erfunden ${nr}`, punkte: [`Punkt von ${nr}`], build: nr + 40, app: nr, ...mehr })
  return { default: { eintraege: [
    e(90, '2026-05-09', { app: undefined, build: undefined, punkte: ['Handy: Erster Satz. Und der Rest.', 'Jetzt findest du alles in den Einstellungen unter System.', '„Jetzt suchen“ steht in den Einstellungen unter System.'] }),
    e(89, '2026-05-08', { punkte: ['A1', 'A2', 'A3', 'A4', 'A5'] }), e(88, '2026-05-07', { punkte: ['B1', 'B2', 'B3', 'B4'] }), e(87, '2026-05-06'),
    e(86, '2026-05-05', { punkte: ['Die Möwe fliegt'] }), e(85, '2026-04-04'), e(84, '2026-04-03', { build: undefined, app: undefined, bisBuild: 100, bisApp: 40 }), e(83, '2026-04-02'), e(82, '2026-04-01')
  ] } }
})
vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import { neuigkeitenVonSelbst, updateSeite } from '../src/blatt/Update'
import '../src/lib/mock'
import { getNewsState, initNews, NEWS_AUTO_KEY, NEWS_SEEN_KEY, NEWS_TOAST_KEY, newsHot, resetNewsForTest, type KeyValue } from '../src/lib/news-store'
import { CH } from '../src/lib/types'
import { getClient, getState, mockUpdateState, resetForTests, set } from '../src/state/store'
import { verbindungFuerTests } from '../src/state/verbindung'
import { fenster, fensterZu, menue, uiStand, uiVergessen } from '../src/state/ui'
import { oeffneChat, zurueck } from '../src/ui/gehen'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const text = (s: string): string[] => alle(s).map((e) => e.textContent ?? '')
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).find((e) => (e.textContent ?? '').includes(t))
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const bis = async (f: () => unknown, ms = 3500): Promise<void> => { for (const t = Date.now(); !f() && Date.now() - t < ms;) await warte(20) }
const tipp = async (e: HTMLElement | null | undefined): Promise<void> => { await act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click() }); await warte(5) }
const offen = (): boolean => !!uiStand().seiten.length
const zeichen = (): HTMLElement | null => q('.neuz')
const speicher = (data: Record<string, string>): KeyValue & { data: Record<string, string> } => ({ data, get: async (k) => data[k] ?? null, set: async (k, v) => { data[k] = v } })
async function starte(suche: string): Promise<void> {
  history.replaceState(null, '', suche)
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
}
/** Die App ist da und mit dem gespielten PC verbunden; dann startet sie „nach einem Update“. */
async function nachUpdate(kv: KeyValue): Promise<boolean> {
  let auf = false
  await act(async () => { auf = await initNews(kv); if (auf) neuigkeitenVonSelbst() })
  return auf
}
const aufVonSelbst = async (kv: KeyValue): Promise<void> => { expect(await nachUpdate(kv)).toBe(true); await bis(offen); expect(offen()).toBe(true) }

beforeEach(() => {
  localStorage.clear(); resetForTests(); uiVergessen(); verbindungFuerTests(); resetNewsForTest()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
})
afterEach(async () => { await act(async () => { root.unmount() }); verbindungFuerTests() })

describe('mit PC', () => {
  beforeEach(async () => { await starte('?mock=1'); await bis(() => q('[data-ebene=sessions] .ch') && getState().screen === 'sessions'); await act(async () => { set({ asks: [], permissions: [] }) }) })

  it('geht beim ersten Start genau einmal von selbst auf; weggeklickt bleibt das Zeichen, bis man es antippt', async () => {
    const kv = speicher({ [NEWS_SEEN_KEY]: 'w87', [NEWS_TOAST_KEY]: 'w89' })
    await aufVonSelbst(kv)
    expect(kv.data[NEWS_TOAST_KEY]).toBe('w90')
    expect(q('.fe .gz')!.textContent).toBe('Forge ist aktualisiert9. Mai. 3 Updates seit dem letzten Mal')
    expect([q('.fe .fu span')!.textContent, q('.fe .fu button')!.textContent]).toEqual(['Zum Nachlesen: Einstellungen, Neuigkeiten', 'Alles klar'])
    expect(zeichen()).toBeNull()
    // Zurück-Taste von Android: zu, aber nicht gelesen
    await act(async () => { expect(zurueck()).toBe(true) })
    expect(offen()).toBe(false)
    expect(zeichen()!.textContent).toBe('Neuigkeiten')
    expect(kv.data[NEWS_SEEN_KEY]).toBe('w87')
    // Nächster Start: kein Fenster mehr, das Zeichen ist noch da
    expect(await nachUpdate(kv)).toBe(false)
    await warte(30)
    expect(zeichen()).toBeTruthy()
    await tipp(zeichen())
    expect(q('.fe .gz')!.textContent).toContain('3 Updates seit dem letzten Mal')
    expect(kv.data[NEWS_SEEN_KEY]).toBe('w90')
    await tipp(q('.fe [aria-label=Schließen]'))
    expect([offen(), zeichen()]).toEqual([false, null])
  })
  it('„Alles klar“ heißt gelesen; daneben tippen nicht', async () => {
    const kv = speicher({ [NEWS_SEEN_KEY]: 'w89' })
    await aufVonSelbst(kv)
    await tipp(q('.ve'))
    expect(zeichen()).toBeTruthy()
    await tipp(zeichen()); await tipp(q('.fe [aria-label=Schließen]'))
    resetNewsForTest(); kv.data = {}
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w89' }))
    await tipp(q('.fe .fu button'))
    expect([offen(), zeichen(), newsHot(getNewsState())]).toEqual([false, null, false])
  })
  it('stört nicht: Frage, Freigabe, Koppeln, Chat, Text im Feld oder etwas anderes offen - dann nur das Zeichen', async () => {
    const kv = (): KeyValue => speicher({ [NEWS_SEEN_KEY]: 'w89' })
    const v = getState().verbindung
    const faelle: [string, () => void, () => void][] = [
      ['Frage', () => set({ asks: [{ runId: 'r', askId: 'a', questions: [] }] }), () => set({ asks: [] })],
      ['Freigabe', () => set({ permissions: [{ runId: 'r', call: { id: 'c', name: 'x', arguments: {} } }] as never }), () => set({ permissions: [] })],
      ['Koppeln', () => set({ verbindung: { ...v, koppeln: { pc: {} as never, code: '123456' } } }), () => set({ verbindung: v })],
      ['Seite „Verbinden“', () => set({ screen: 'pair' }), () => set({ screen: 'sessions' })],
      ['Fenster', () => fenster({ name: 'Suchen', inhalt: null }), fensterZu],
      ['Menü', () => menue(q('.hd .rb')!, []), uiVergessen],
      ['Zeiger im Feld', () => q('#neu')!.focus(), () => q('#neu')!.blur()],
      ['Text im Feld', () => { q<HTMLInputElement>('#neu')!.value = 'angefangen' }, () => { q<HTMLInputElement>('#neu')!.value = '' }],
      ['andere Seite', () => set({ screen: 'mem' }), () => set({ screen: 'sessions' })],
      ['Chat aus einer Benachrichtigung', () => oeffneChat('s1'), () => set({ screen: 'sessions' })]
    ]
    for (const [name, an, aus] of faelle) {
      await act(async () => an())
      expect(await nachUpdate(kv()), name).toBe(true)
      await bis(() => !getNewsState().wartet)
      expect(uiStand().seiten.some((s) => s.klasse === 'nf'), name).toBe(false)
      await act(async () => aus())
      await warte(20)
      expect(zeichen(), name).toBeTruthy()
    }
  }, 20_000)
  it('kommt die Benachrichtigung erst danach, macht das Fenster dem Chat Platz', async () => {
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w89' }))
    await act(async () => { oeffneChat('s1') })
    expect([offen(), getState().screen, newsHot(getNewsState())]).toEqual([false, 'chat', true])
  })
  it('fragt Forge, während das Fenster offen ist: „Öffnen“ in der Meldung bringt zum Chat, das Fenster liegt nicht darüber', async () => {
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w89' }))
    await act(async () => {
      set((s) => ({ runs: [{ ...s.runs[0]!, runId: 'r78', sessionId: 's1', status: 'running' }] }))
      ;(getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, { type: 'ask_user', runId: 'r78', askId: 'a78', questions: [{ header: 'Farbe', question: 'Rot oder blau?', multiSelect: false, options: [{ label: 'Rot', description: '' }, { label: 'Blau', description: '' }] }] })
    })
    await tipp(mit('.ms button', 'Öffnen'))
    await bis(() => getState().session?.id ?? getState().wunschChat) // der Chat lädt noch, unter Last auch länger
    expect([offen(), getState().screen, getState().session?.id ?? getState().wunschChat]).toEqual([false, 'chat', 's1'])
  })
  it('sucht die App den PC noch, wartet das Fenster auf ihn: Meldet er eine offene Frage, kommt nur das Zeichen', async () => {
    const v = getState().verbindung
    await act(async () => { set({ conn: 'connecting', verbindung: { ...v, art: 'sucht' } }) })
    await nachUpdate(speicher({ [NEWS_SEEN_KEY]: 'w89' }))
    await warte(1500)
    expect([offen(), getNewsState().wartet, zeichen()]).toEqual([false, true, null])
    await act(async () => { set({ conn: 'connected', verbindung: v }) }); await warte(100)
    await act(async () => { set({ asks: [{ runId: 'r', askId: 'a', questions: [] }] }) })
    await bis(() => !getNewsState().wartet)
    expect([offen(), !!zeichen()]).toEqual([false, true])
  })
  it('Schalter aus: nur das Zeichen. Er steht unter „Neuigkeiten“ in den Einstellungen und im Fenster „App-Update“', async () => {
    const kv = speicher({ [NEWS_SEEN_KEY]: 'w90' })
    await nachUpdate(kv)
    await act(async () => { set({ screen: 'set' }); mockUpdateState('idle') }); await bis(() => q('[data-ebene=set] h1'))
    const zeilen = text('[data-ebene=set] .kg > *')
    const i = zeilen.findIndex((t) => t.startsWith('Neuigkeiten'))
    expect(zeilen[i + 1]).toContain('Nach Updates automatisch zeigen')
    await tipp(mit('[data-ebene=set] [role=switch]', 'Nach Updates automatisch'))
    expect(kv.data[NEWS_AUTO_KEY]).toBe('0')
    await tipp(mit('[data-ebene=set] .kg button', 'App-Update'))
    const im = text('.fe .kg > *')
    const k = im.findIndex((t) => t.startsWith('Jetzt suchen'))
    expect([im[k + 1]!.startsWith('Neuigkeiten'), im[k + 2]!.startsWith('Nach Updates automatisch zeigen')]).toEqual([true, true])
    expect(mit('.fe [role=switch]', 'Nach Updates automatisch')!.getAttribute('aria-checked')).toBe('false')
    // Zum Nachlesen: im selben Fenster, mit Zurück; kein „seit dem letzten Mal“, keine Linie
    await tipp(q('.fe [data-ort=neuigkeiten]'))
    expect(q('.fe')!.classList.contains('nf')).toBe(true)
    expect(q('.fe .gz')!.textContent).toBe('Neuigkeiten9. Mai')
    expect([q('.fe .fu')!.textContent, q('.fe .grenze'), !!q('.fe [aria-label=Zurück]')]).toEqual(['Schließen', null, true])
    await act(async () => { zurueck() })
    expect([q('.fe h2')!.textContent, q('.fe')!.classList.contains('nf')]).toEqual(['App-Update', false])
    await act(async () => { fensterZu(); set({ screen: 'sessions' }) })
    kv.data[NEWS_SEEN_KEY] = kv.data[NEWS_TOAST_KEY] = 'w89'
    delete kv.data[NEWS_TOAST_KEY]
    expect(await nachUpdate(kv)).toBe(false)
    expect([offen(), !!zeichen()]).toEqual([false, true])
  })
  it('Inhalt: neuestes groß mit Schild und hellem ersten Satz, drei davor, Linie an der richtigen Stelle, „Noch N Punkte zeigen“', async () => {
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w88' }))
    expect(q('.fe .sb h2')!.textContent).toBe('Erfunden 90')
    const li = q('.fe .jetzt li')!
    expect([li.querySelector('.wo')!.textContent, li.querySelector('span')!.textContent, li.textContent]).toEqual(['Handy', 'Und der Rest.', 'HandyErster Satz. Und der Rest.'])
    expect(text('.fe .davor h3')).toEqual(['Erfunden 89Build 89, 8. Mai', 'Erfunden 88Build 88, 7. Mai', 'Erfunden 87Build 87, 6. Mai'])
    expect(q('.fe .grenze')!.nextElementSibling!.textContent).toContain('Erfunden 88')
    expect(text('.fe .davor:has(.rest) li')).toEqual(['A1', 'A2', 'A3'])
    expect(text('.fe .rest')).toEqual(['Noch 2 Punkte zeigen']) // vier Punkte stehen ganz da
    await tipp(q('.fe .rest'))
    expect(text('.fe .davor li').slice(0, 5)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5'])
    expect([q('.fe .rest'), document.activeElement]).toEqual([null, q('.fe')])
  })
  it('Ältere Updates: Anzahl, Monate, einzeln aufklappen, suchen, nichts gefunden, Escape leert nur das Feld', async () => {
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w88' }))
    const haupt = q('.fe .ar.haupt')!
    expect([haupt.textContent, haupt.getAttribute('aria-expanded'), q('.fe .finden')]).toEqual(['Ältere Updates5', 'false', null])
    await tipp(haupt)
    expect(text('.fe .monat')).toEqual(['Mai 20261', 'April 20264'])
    expect(text('.fe .e .ar')).toEqual(['Erfunden 86Build 86, 5. Mai', 'Erfunden 85Build 85, 4. April', 'Erfunden 84bis Build 40, 3. April', 'Erfunden 83Build 83, 2. April', 'Erfunden 82Build 82, 1. April'])
    await tipp(alle('.fe .e .ar')[1])
    expect(alle('.fe .e .ar').map((e) => e.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false', 'false', 'false'])
    expect(text('.fe .e li')).toEqual(['Punkt von 85'])
    const feld = q<HTMLInputElement>('.fe .finden input')!
    const tippe = (w: string): Promise<void> => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(feld, w); feld.dispatchEvent(new Event('input', { bubbles: true })) })
    await tippe('moewe')
    expect([text('.fe .monat'), text('.fe .e li')]).toEqual([['Mai 20261'], ['Die Möwe fliegt']])
    await tippe('gibt es nicht')
    expect([alle('.fe .e').length, q('.fe .leer')!.hidden, q('.fe .leer')!.textContent]).toEqual([0, false, 'Nichts gefunden.'])
    await act(async () => { feld.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect([feld.value, alle('.fe .e').length, offen()]).toEqual(['', 5, true])
    await act(async () => { feld.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(offen()).toBe(false)
  })
  it('Suche mit offener Tastatur: Ist unter dem Feld kein Platz, rückt es nach oben, damit die Treffer zu sehen sind; sonst springt nichts', async () => {
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w88' }))
    await tipp(q('.fe .ar.haupt'))
    const kasten = q('.fe .sb')!, label = q('.fe .finden')!, feld = q<HTMLInputElement>('.fe .finden input')!
    const ort = (e: HTMLElement, top: number, bottom: number): void => { e.getBoundingClientRect = () => ({ top: top - kasten.scrollTop, bottom: bottom - kasten.scrollTop }) as DOMRect }
    kasten.getBoundingClientRect = () => ({ top: 100, bottom: 350 }) as DOMRect
    const tippe = (w: string): Promise<void> => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(feld, w); feld.dispatchEvent(new Event('input', { bubbles: true })) })
    ort(label, 120, 164)
    await tippe('erfunden')
    expect(kasten.scrollTop).toBe(0)
    ort(label, 318, 362) // unter dem sichtbaren Rand
    await tippe('erfunden 8')
    expect(kasten.scrollTop).toBe(210) // 8 px unter der Oberkante
    await tippe('')
    expect(kasten.scrollTop).toBe(210)
  })
  it('Tab bleibt im Fenster und läuft im Kreis (angeschlossene Tastatur)', async () => {
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w89' }))
    const taste = async (shiftKey: boolean): Promise<boolean> => { const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }); await act(async () => { document.activeElement!.dispatchEvent(e) }); return e.defaultPrevented }
    const erster = q('.fe [aria-label=Schließen]'), letzter = q('.fe .fu button')
    expect(document.activeElement).toBe(q('.fe'))
    expect([await taste(true), document.activeElement === letzter]).toEqual([true, true])
    expect([await taste(false), document.activeElement === erster]).toEqual([true, true])
    expect(await taste(false)).toBe(false) // dazwischen geht der Browser selbst weiter
    expect([await taste(true), document.activeElement === letzter]).toEqual([true, true])
  })
  it('das Zeichen steht in der Zeile der Überschrift und rutscht bei sehr großer Schrift darunter, statt „Chats“ zu verdecken', async () => {
    await nachUpdate(speicher({ [NEWS_SEEN_KEY]: 'w89', [NEWS_TOAST_KEY]: 'w90' }))
    expect(zeichen()!.previousElementSibling).toBe(q('[data-ebene=sessions] .big'))
    const css = readFileSync(join(__dirname, '../src/styles/app.css'), 'utf8')
    expect(/^\.tz\{[^}]*\}/m.exec(css)![0]).toContain('flex-wrap:wrap')
    expect(css).not.toMatch(/\.neuz\{position:absolute/)
  })
  it('„Einstellungen unter System“ führt am Handy zur richtigen Stelle, nie ins Leere, und gilt als gelesen', async () => {
    await act(async () => { mockUpdateState('idle') })
    await aufVonSelbst(speicher({ [NEWS_SEEN_KEY]: 'w89' }))
    expect(text('.fe .hin')).toEqual(['Einstellungen unter System', 'Einstellungen unter System'])
    await tipp(alle('.fe .hin')[0]); await warte(100)
    expect([offen(), getState().screen, newsHot(getNewsState())]).toEqual([false, 'set', false])
    expect(document.activeElement).toBe(q('[data-ebene=set] [data-ort=neuigkeiten]'))
    expect(document.activeElement!.classList.contains('ort-da')).toBe(true)
    await tipp(document.activeElement as HTMLElement)
    await tipp(alle('.fe .hin')[1]); await warte(100)
    expect(uiStand().seiten.map((s) => s.name)).toEqual(['App-Update'])
    expect(document.activeElement).toBe(q('.fe [data-ort=suche]'))
    expect(document.activeElement!.textContent).toContain('Jetzt suchen')
  })
  it('Update-Karte vor dem Laden: gleiches Aussehen, alle neuen Updates offen, das Eingebaute gilt dadurch nicht als gelesen', async () => {
    await nachUpdate(speicher({ [NEWS_SEEN_KEY]: 'w89', [NEWS_TOAST_KEY]: 'w90' }))
    const n = (nr: number): object => ({ id: `w${nr}`, datum: '2026-05-20', titel: `Kommt ${nr}`, punkte: [`Neu ${nr}`], app: nr })
    await act(async () => { mockUpdateState('idle'); set((s) => ({ update: { ...s.update!, available: { ...s.update!.available!, build: 99, news: [n(96), n(95), n(94), n(93), n(92)] as never, olderOmitted: true } } })) })
    await tipp(q('.up .t'))
    expect(q('.fe .gz')!.textContent).toBe('Neu in Build 9920. Mai. Noch nicht installiert')
    expect(q('.fe .sb h2')!.textContent).toBe('Kommt 96')
    expect(text('.fe .davor h3').map((t) => t.slice(0, 8))).toEqual(['Kommt 95', 'Kommt 94', 'Kommt 93', 'Kommt 92'])
    expect(q('.fe .und')!.previousElementSibling!.textContent).toContain('Kommt 92')
    expect(q('.fe .ar.haupt')!.textContent).toBe('Ältere Updates9')
    await tipp(q('.fe .fu button'))
    expect([offen(), !!zeichen()]).toEqual([false, true])
  })
  it('ein einzelnes neues Update: darunter „Ab hier hast du alles schon“ und das Eingebaute', async () => {
    await act(async () => { fenster(updateSeite({ build: 91, frisch: [{ titel: 'Kommt', punkte: ['Eins'] }] })) })
    expect(q('.fe .grenze')!.textContent).toBe('Ab hier hast du alles schon')
    expect(text('.fe .davor h3')).toEqual(['Erfunden 909. Mai', 'Erfunden 89Build 89, 8. Mai', 'Erfunden 88Build 88, 7. Mai'])
  })
  it('lässt sich nichts speichern, geht das Fenster nicht bei jedem Start auf', async () => {
    expect(await nachUpdate({ get: async (k) => (k === NEWS_SEEN_KEY ? 'w89' : null), set: async () => { throw new Error('voll') } })).toBe(false)
    expect([offen(), !!zeichen()]).toEqual([false, true])
  })
})

describe('der echte Start', () => {
  it('liest den App-Speicher; nie gekoppelt (Seite „Verbinden“): nur das Zeichen, es öffnet das Fenster', async () => {
    localStorage.setItem(`CapacitorStorage.${NEWS_SEEN_KEY}`, 'w89')
    await starte('/')
    await bis(zeichen)
    expect([q('.big')!.textContent, offen()]).toEqual(['Verbinden', false])
    expect(q('.hd')!.contains(zeichen())).toBe(true) // dort ist rechts im Kopf frei
    expect(localStorage.getItem(`CapacitorStorage.${NEWS_TOAST_KEY}`)).toBe('w90')
    await tipp(zeichen())
    expect(q('.fe h2')!.textContent).toBe('Forge ist aktualisiert')
    await warte(20)
    expect(localStorage.getItem(`CapacitorStorage.${NEWS_SEEN_KEY}`)).toBe('w90')
  })
  it('allererster Start: nichts', async () => {
    await starte('/')
    await bis(() => localStorage.getItem(`CapacitorStorage.${NEWS_SEEN_KEY}`))
    await warte(30)
    expect([localStorage.getItem(`CapacitorStorage.${NEWS_SEEN_KEY}`), offen(), zeichen(), getNewsState().wartet]).toEqual(['w90', false, null, false])
  })
  it('erfundene Daten mit neuigkeiten=…: das Fenster kommt von selbst', async () => {
    await starte('?mock=1&neuigkeiten=w88')
    await bis(offen)
    expect(q('.fe .gz')!.textContent).toContain('2 Updates seit dem letzten Mal')
  })
})
