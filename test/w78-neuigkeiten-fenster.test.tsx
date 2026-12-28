// @vitest-environment happy-dom
// Welle 78: Fenster „Forge ist aktualisiert“ am PC, das Zeichen oben rechts und die Zeilen in den Einstellungen. Nur erfundene Daten bzw. die
// eingebaute Liste. Was gelesen/neu heisst, prueft test/w78-neuigkeiten.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { getApi } from '../src/renderer/src/state/api'
import { getState, openSettings, setStateForTests, useStore } from '../src/renderer/src/state/store'
import { NewsBody, NewsHost, NewsZeichen, openNews } from '../src/renderer/src/components/NewsButton'
import Einstellungen from '../src/renderer/src/components/einstellungen/Einstellungen'
import { SEITEN, kennung, suchen } from '../src/renderer/src/components/einstellungen/felder'
import Dialog from '../src/renderer/src/components/ui/Dialog'
import { openDialogs } from '../src/renderer/src/lib/layers'
import { LATEST_NEWS_ID, NEWS, type NewsEntry } from '../src/core/neuigkeiten'
import { DEFAULT_SETTINGS, type Settings } from '../src/preload/api'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement
let root: Root
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tut = (fn: () => unknown): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, 10)) })
const eins = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const alle = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const fenster = (): HTMLElement | null => eins('[role="dialog"]')
const zeichen = (): HTMLElement | null => eins('.news-zeichen:not(.geht)')
const knopf = (text: string): HTMLElement => alle('button').find((b) => b.textContent === text)!
const esc = (): Promise<void> => tut(() => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
const verdeckt = (v: boolean): void => { Object.defineProperty(document, 'hidden', { configurable: true, value: v }) }

const SeiteOderChat = (): React.JSX.Element => (useStore((s) => s.settingsOpen) ? <Einstellungen /> : <div className="composer"><textarea /></div>)
/** Stand vor dem Start festlegen und Forge „starten“. */
async function start(ui: Partial<Settings['ui']>, vorher: () => void = () => undefined): Promise<void> {
  const settings = { ...structuredClone(DEFAULT_SETTINGS), ui: { ...DEFAULT_SETTINGS.ui, ...ui } }
  await getApi().settings.set(settings)
  setStateForTests({ settings, toasts: [], settingsOpen: false, settingsNonce: 0, activeRunId: null, runs: [], asks: [], permissions: [], hooksPrompt: null, pruefer: {} })
  await act(async () => { root.render(<><NewsZeichen /><SeiteOderChat /><NewsHost /></>); await Promise.resolve() })
  vorher()
}
const ui = (): Settings['ui'] => getState().settings.ui
const ALT = { newsSeenId: NEWS[2]!.id, newsToastId: NEWS[2]!.id }

beforeEach(() => { verdeckt(false); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => { openNews(false); root.unmount() }); host.remove(); document.body.innerHTML = '' })

const eintrag = (id: string, datum: string, titel: string, rest: Partial<NewsEntry> = {}): NewsEntry => ({ id, datum, titel, punkte: [`${titel}, erster Punkt.`], ...rest })
const LISTE: NewsEntry[] = [
  { id: 'w9', datum: '2026-12-28', titel: 'Erfunden groß', build: 114, punkte: ['Der erste Satz steht hell. Der Rest ist ruhiger.', 'Handy: Nur am Handy.', 'Webseiten-Vorschau: Schneller. Und ruhiger.', '„Jetzt suchen“ steht in den Einstellungen unter System.'] },
  eintrag('w8', '2026-12-27', 'Davor A', { build: 113 }), eintrag('w7', '2026-12-26', 'Davor B', { build: 112 }), eintrag('w6', '2026-12-20', 'Davor C', { build: 111 }),
  eintrag('w5', '2026-12-10', 'Alt mit Größe', { build: 100 }), eintrag('w4', '2026-12-09', 'Alt zwei', { build: 99 }), eintrag('w3', '2026-12-08', 'Alt drei', { build: 98 }), eintrag('w2', '2026-12-07', 'Alt vier', { build: 97 }),
  eintrag('w1', '2026-10-18', 'Uralt', { bisBuild: 55 })
]

describe('Inhalt', () => {
  const zeige = (grenze: number | null = null): Promise<void> => tut(() => root.render(<NewsBody liste={LISTE} grenze={grenze} />))

  it('das neueste groß: erster Satz hell, Rest ruhiger, „Handy:“ und „Webseiten-Vorschau:“ als kleine Schilder', async () => {
    await zeige()
    expect(eins('.news-titel')!.textContent).toBe('Erfunden groß')
    const li = alle('.news-jetzt li')
    expect(li.map((x) => x.textContent)).toEqual(['Der erste Satz steht hell. Der Rest ist ruhiger.', 'HandyNur am Handy.', 'VorschauSchneller. Und ruhiger.', '„Jetzt suchen“ steht in den Einstellungen unter System.'])
    expect(li[0]!.querySelector('span')!.textContent).toBe('Der Rest ist ruhiger.')
    expect(alle('.news-schild').map((x) => x.textContent)).toEqual(['Handy', 'Vorschau'])
  })
  it('die drei davor mit Build und Datum; die Linie steht vor dem ersten schon bekannten', async () => {
    await zeige(2)
    expect(alle('.news-davor h3').map((x) => [...x.children].map((c) => c.textContent))).toEqual([['Davor A', 'Build 113, 27. Dezember'], ['Davor B', 'Build 112, 26. Dezember'], ['Davor C', 'Build 111, 20. Dezember']])
    expect(alle('.news-grenze').map((x) => x.textContent)).toEqual(['Ab hier kennst du alles schon'])
    expect(eins('.news-grenze')!.nextElementSibling!.textContent).toContain('Davor B')
    await zeige(null)
    expect(eins('.news-grenze')).toBeNull()
  })
  it('„Ältere Updates“: eingeklappt mit Anzahl, darin Monate, jedes einzeln aufklappbar', async () => {
    await zeige()
    const haupt = eins('.news-zeile.haupt')!
    expect(haupt.textContent).toBe('Ältere Updates5')
    expect(haupt.getAttribute('aria-expanded')).toBe('false')
    await tut(() => haupt.click())
    expect(haupt.getAttribute('aria-expanded')).toBe('true')
    expect(alle('.news-alt h4').map((x) => x.textContent)).toEqual(['Dezember 20264', 'Oktober 20261'])
    const uralt = eins('[data-news="w1"] button')!
    expect(uralt.textContent).toBe('Uraltbis Build 55, 18. Oktober')
    await tut(() => uralt.click())
    expect(uralt.getAttribute('aria-expanded')).toBe('true')
    expect(alle('.news-eintrag [aria-expanded="true"]')).toHaveLength(1)
    await tut(() => uralt.click())
    expect(uralt.getAttribute('aria-expanded')).toBe('false')
  })
  it('Suche: wenige Treffer stehen gleich offen, ohne Treffer „Nichts gefunden.“, Esc leert zuerst das Feld', async () => {
    await zeige()
    await tut(() => eins('.news-zeile.haupt')!.click())
    const feld = eins('.news-suche input') as HTMLInputElement
    const tippe = (t: string): Promise<void> => tut(() => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), 'value')!.set!.call(feld, t); feld.dispatchEvent(new Event('input', { bubbles: true })) })
    await tippe('groesse')
    expect(alle('.news-eintrag').map((x) => x.dataset['news'])).toEqual(['w5'])
    expect(eins('.news-eintrag button')!.getAttribute('aria-expanded')).toBe('true')
    await tippe('alt')
    expect(alle('.news-eintrag')).toHaveLength(5)
    expect(alle('.news-eintrag [aria-expanded="true"]')).toHaveLength(0)
    await tippe('gibtesnicht')
    expect(eins('.news-leer')!.textContent).toBe('Nichts gefunden.')
    feld.focus()
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await tut(() => feld.dispatchEvent(e))
    expect(e.defaultPrevented).toBe(true) // das Fenster bleibt offen (lib/layers.ts)
    expect(feld.value).toBe('')
    expect(alle('.news-eintrag')).toHaveLength(5)
  })
})

describe('Nach einem Update', () => {
  it('geht genau einmal von selbst auf, gemerkt schon vorher; keine Hinweiszeile mehr', async () => {
    await start(ALT)
    expect(fenster()).toBeNull()
    expect(zeichen()).toBeNull() // blitzt nicht auf
    await warte(520)
    expect(fenster()!.getAttribute('aria-label')).toBe('Forge ist aktualisiert')
    expect(eins('.dialog-note')!.textContent).toContain('2 Updates seit dem letzten Mal')
    expect(eins('.news-grenze')!.nextElementSibling!.getAttribute('data-news')).toBe(NEWS[2]!.id)
    expect(zeichen()).toBeNull()
    expect(getState().toasts).toEqual([])
    expect((await getApi().settings.get()).ui).toMatchObject({ newsToastId: LATEST_NEWS_ID, newsSeenId: NEWS[2]!.id })
    // naechster Start: nur das Zeichen
    await act(async () => { root.unmount() }); openNews(false); root = createRoot(host)
    await start((await getApi().settings.get()).ui)
    await warte(520)
    expect(fenster()).toBeNull()
    expect(zeichen()).not.toBeNull()
  })
  it('„Alles klar“ = gelesen, Fokus zurück ins Eingabefeld; das Bild verblasst nur noch', async () => {
    await start(ALT, () => eins('textarea')!.focus())
    await warte(520)
    expect(fenster()!.contains(document.activeElement)).toBe(true)
    await tut(() => knopf('Alles klar').click())
    expect(fenster()).toBeNull()
    expect(openDialogs()).toBe(0)
    expect(document.activeElement).toBe(eins('textarea'))
    expect(eins('.news-tuch.geht')?.getAttribute('aria-hidden')).toBe('true')
    await warte(200)
    expect(eins('.news-tuch')).toBeNull()
    expect(zeichen()).toBeNull()
    expect(ui().newsSeenId).toBe(LATEST_NEWS_ID)
  })
  for (const [wie, zu] of [
    ['X', () => tut(() => eins('.dialog-head .icon-btn')!.click())], ['Escape', esc],
    ['Klick daneben', () => tut(() => eins('.news-tuch')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))]
  ] as const) it(`${wie}: das Zeichen bleibt, ein Klick darauf gilt sofort als gelesen`, async () => {
    await start(ALT)
    await warte(520)
    await zu()
    expect(fenster()).toBeNull()
    expect(ui().newsSeenId).toBe(NEWS[2]!.id)
    expect(zeichen()!.getAttribute('aria-label')).toBe('Neuigkeiten')
    expect(zeichen()!.title).not.toBe('')
    await tut(() => zeichen()!.click())
    expect(ui().newsSeenId).toBe(LATEST_NEWS_ID)
    expect(fenster()!.getAttribute('aria-label')).toBe('Forge ist aktualisiert')
    expect(eins('.dialog-note')!.textContent).toContain('2 Updates seit dem letzten Mal')
    await esc()
    expect(zeichen()).toBeNull()
  })
  it('Pfeiltasten und Bild ab rollen sofort: Der Fokus steht im Text, nicht auf dem Rahmen', async () => {
    await start(ALT)
    await warte(520)
    expect(document.activeElement).toBe(eins('.news-body'))
    const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    await tut(() => document.activeElement!.dispatchEvent(e))
    expect(document.activeElement).toBe(knopf('Alles klar'))
  })
  it('Doppelklick auf das Zeichen: Der zweite Druck trifft schon den Hintergrund und schließt das Fenster nicht', async () => {
    await start({ ...ALT, newsToastId: LATEST_NEWS_ID })
    await tut(() => zeichen()!.click())
    const druck = (detail: number): MouseEvent => new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail })
    await tut(() => eins('.news-tuch')!.dispatchEvent(druck(2)))
    expect(fenster()).not.toBeNull()
    await tut(() => eins('.news-tuch')!.dispatchEvent(druck(1)))
    expect(fenster()).toBeNull()
  })
  it('geht es während des Verblassens wieder auf, ist der Fokus im neuen Fenster', async () => {
    await start({ ...ALT, newsAuto: false })
    await tut(() => openSettings(true, 'feld:block:neuigkeiten'))
    await tut(() => { knopf('Ansehen').focus(); knopf('Ansehen').click() })
    await esc()
    expect(eins('.news-tuch.geht')).not.toBeNull()
    expect(document.activeElement).toBe(knopf('Ansehen'))
    await tut(() => knopf('Ansehen').click())
    expect(alle('.news-tuch')).toHaveLength(1)
    expect(fenster()!.contains(document.activeElement)).toBe(true)
    await esc()
    expect(document.activeElement).toBe(knopf('Ansehen'))
  })
  it('Maus auf dem Zeichen bzw. neben dem Fenster nimmt dem Feld den Fokus nicht weg', async () => {
    await start({ ...ALT, newsAuto: false }, () => eins('textarea')!.focus())
    const druck = async (el: HTMLElement): Promise<boolean> => { const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }); await tut(() => el.dispatchEvent(e)); return e.defaultPrevented } // sonst setzt der Browser ihn nach dem Druck neu
    expect(await druck(zeichen()!)).toBe(true)
    await tut(() => zeichen()!.click())
    expect(await druck(eins('.news-tuch')!)).toBe(true)
    expect(fenster()).toBeNull()
    expect(document.activeElement).toBe(eins('textarea'))
  })
  it('Schalter aus: nur das Zeichen, sofort', async () => {
    await start({ ...ALT, newsAuto: false })
    await tut(() => undefined)
    expect(zeichen()).not.toBeNull()
    expect(ui().newsToastId).toBe(LATEST_NEWS_ID)
    await warte(520)
    expect(fenster()).toBeNull()
  })
  it('allererster Start: weder Fenster noch Zeichen', async () => {
    await start({})
    await warte(520)
    expect(fenster()).toBeNull()
    expect(zeichen()).toBeNull()
    expect(ui().newsSeenId).toBe(LATEST_NEWS_ID)
  })

  const STOERT: [string, () => void][] = [
    ['angefangener Text', () => { (eins('textarea') as HTMLTextAreaElement).value = 'Bitte' }],
    ['laufender Auftrag', () => setStateForTests({ activeRunId: 'r1' })],
    ['Auftrag im Hintergrund', () => setStateForTests({ runs: [{ runId: 'r', status: 'running' } as never] })],
    ['offene Rückfrage', () => setStateForTests({ asks: [{ runId: 'r', askId: 'a' } as never] })],
    ['offene Freigabe', () => setStateForTests({ permissions: [{ runId: 'r', call: { id: 'c' } } as never] })]
  ]
  for (const [was, tu] of STOERT) it(`${was}: es bleibt beim Zeichen, auch danach`, async () => {
    await start(ALT, tu)
    await warte(520)
    expect(fenster()).toBeNull()
    expect(zeichen()).not.toBeNull()
    expect(ui().newsToastId).toBe(LATEST_NEWS_ID)
  })
  it('ein anderes Fenster ist offen: es bleibt beim Zeichen', async () => {
    const zwei = document.createElement('div'); document.body.append(zwei)
    const r2 = createRoot(zwei)
    await tut(() => r2.render(<Dialog title="Erfunden" onClose={() => undefined}>x</Dialog>))
    await start(ALT)
    await warte(520)
    expect(alle('[role="dialog"]').map((x) => x.getAttribute('aria-label'))).toEqual(['Erfunden'])
    expect(zeichen()).not.toBeNull()
    await act(async () => { r2.unmount() })
  })
  it('startet Forge versteckt, kommt das Fenster erst beim Sichtbarwerden', async () => {
    verdeckt(true)
    await start(ALT)
    await warte(520)
    expect(fenster()).toBeNull()
    expect(ui().newsToastId).toBe(NEWS[2]!.id) // noch nicht verbraucht
    verdeckt(false)
    await tut(() => document.dispatchEvent(new Event('visibilitychange')))
    await warte(520)
    expect(fenster()).not.toBeNull()
  })
})

describe('Einstellungen, System', () => {
  it('„Neuigkeiten“ steht direkt unter „Jetzt suchen“, darunter der Schalter; beides ist über die Suche zu finden', () => {
    const felder = SEITEN.find((s) => s.id === 'system')!.oben.find((a) => a.id === 'updates')!.felder
    expect(felder.slice(0, 3).map(kennung)).toEqual(['block:updateSuche', 'block:neuigkeiten', 'ui.newsAuto'])
    expect(felder[2]).toMatchObject({ art: 'schalter', name: 'Nach Updates automatisch zeigen', hilfe: 'Sonst erscheint oben rechts nur „Neuigkeiten“.' })
    const treffer = suchen('neuigkeiten').map((o) => kennung(o.feld))
    expect(treffer[0]).toBe('block:neuigkeiten')
    expect(treffer).toContain('ui.newsAuto')
    expect(suchen('automatisch zeigen').map((o) => kennung(o.feld))).toContain('ui.newsAuto')
  })
  it('„Ansehen“: Titel „Neuigkeiten“, ohne Zusatz und Linie, „Schließen“; gelesen; Fokus kehrt auf den Knopf zurück', async () => {
    await start({ ...ALT, newsAuto: false })
    await tut(() => openSettings(true, 'feld:block:neuigkeiten'))
    expect(zeichen()).not.toBeNull()
    knopf('Ansehen').focus()
    await tut(() => knopf('Ansehen').click())
    expect(fenster()!.getAttribute('aria-label')).toBe('Neuigkeiten')
    expect(eins('.dialog-note')!.textContent).not.toContain('seit dem letzten Mal')
    expect(eins('.news-grenze')).toBeNull()
    expect(fenster()!.textContent).not.toContain('Zum Nachlesen')
    expect(ui().newsSeenId).toBe(LATEST_NEWS_ID)
    await tut(() => knopf('Schließen').click())
    expect(fenster()).toBeNull()
    expect(document.activeElement).toBe(knopf('Ansehen'))
    expect(zeichen()).toBeNull()
  })
  it('nennt ein Punkt „Einstellungen unter System“, führt die Stelle zur Zeile und hebt sie hervor', async () => {
    await start({ ...ALT, newsAuto: false })
    await tut(async () => setStateForTests({ update: await getApi().updates!.status() }))
    await tut(() => zeichen()!.click())
    // der Eintrag rutscht mit jedem Update weiter nach unten: alles Eingeklappte öffnen
    for (let i = 0; i < 3; i++) for (const b of alle('.news-body [aria-expanded="false"]')) if (b.getAttribute('aria-expanded') === 'false') await tut(() => b.click())
    const stelle = alle('.news-body .link-btn').find((b) => b.textContent === 'Einstellungen unter System' && b.closest('li')!.textContent!.includes('Jetzt suchen'))!
    await tut(() => stelle.click())
    await warte(50)
    expect(fenster()).toBeNull()
    expect(getState().settingsOpen).toBe(true)
    const zeile = eins('[data-feld="block:updateSuche"]')!
    expect(zeile.classList.contains('gefunden')).toBe(true)
    expect(document.activeElement).toBe(alle('button').find((b) => /suchen|eintragen/.test(b.textContent ?? '') && zeile.contains(b)))
    expect(ui().newsSeenId).toBe(LATEST_NEWS_ID)
  })
})

describe('Aussehen', () => {
  const stil = (n: string): string => readFileSync(join(import.meta.dirname, '../src/renderer/src/styles', `${n}.css`), 'utf8')
  it('ein Dialog über dem Kopf ist keine Zug-Fläche: Im niedrigen Fenster ging das X oben sonst nicht', () => {
    expect(stil('shell')).toMatch(/[^{}]*\.dialog\s*\{ -webkit-app-region: no-drag; \}/)
  })
  it('das Zeichen verliert sein Wort nur, wenn es im Chat eng ist; ohne Ordner daneben (Einstellungen) nie', () => {
    const regeln = [...stil('shell').matchAll(/@container \(max-width: (\d+)px\) \{([^\n]*)/g)].filter((m) => m[2]!.includes('.news-zeichen'))
    expect(regeln.map((m) => Number(m[1]))).toEqual([700])
    expect(regeln[0]![2]).toMatch(/\.top:has\(\.ob\) \.news-zeichen span \{ display: none; \}/)
  })
  it('Punkte und Schilder wachsen mit der Schriftgröße', () => {
    const css = stil('dialogs')
    expect(/\.news-klein li::before \{[^}]*top: ([^;]+);/.exec(css)![1]).toContain('em')
    expect(/\.news-schild \{[^}]*line-height: ([^;]+);/.exec(css)![1]).not.toContain('px')
  })
})
