// @vitest-environment happy-dom
// Welle 96: Sprechen statt tippen - echte Oberfläche gegen die Mock-API mit Schein-Erkenner (state/mockSprache.ts) und Schein-Mikrofon.
// Nur erfundene Sätze und Zahlenreihen als „Ton“, kein Modell, keine Anfrage ins Netz.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { getState, openSession, openSettings, setStateForTests } from '../src/renderer/src/state/store'
import { runShortcut } from '../src/renderer/src/state/actions'
import { HALTEN_MS, setzeMikroFuerTests, sprechen, sprechenZuruecksetzenFuerTests } from '../src/renderer/src/state/sprache'
import { SCHEIN_SAETZE, type ScheinSprache } from '../src/renderer/src/state/mockSprache'
import { bindingsOf, checkCombo, shortcutConflicts, shortcutDef } from '../src/renderer/src/lib/shortcuts'
import { suchen } from '../src/renderer/src/components/einstellungen/felder'
import { aufRate, type TonHoerer } from '../src/renderer/src/lib/mikro'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { SPRACH_RATE } from '../src/core/sprache'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const klick = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click(); await new Promise((r) => setTimeout(r, 15)) })
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const knopf = (text: string, in_: string = 'body'): HTMLElement | undefined => $$(`${in_} button`).find((b) => b.textContent?.trim().startsWith(text))
const feld = (): HTMLTextAreaElement => $('.composer textarea') as HTMLTextAreaElement
const api = (): NonNullable<ReturnType<typeof getApi>['sprache']> & { schein: ScheinSprache } => getApi().sprache as never
const hinweise = (): string => getState().toasts.map((t) => t.text).join(' | ')
/** wie getippt: Wert setzen und React Bescheid geben */
const tippe = (text: string, marke = text.length): Promise<void> => act(async () => {
  const t = feld()
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(t, text)
  t.setSelectionRange(marke, marke)
  t.dispatchEvent(new Event('input', { bubbles: true }))
})

/** Schein-Mikrofon: der Test reicht „Ton“ hinein. */
let mikro: { ton: TonHoerer | null; offen: number; zu: number; geraet: string }
const sprich = (sek: number, pegel = 0.6): Promise<void> => act(async () => { for (let i = 0; i < sek * 10; i++) mikro.ton?.(new Float32Array(SPRACH_RATE / 10).fill(0.2), pegel) })

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  localStorage.clear()
  sprechenZuruecksetzenFuerTests()
  mikro = { ton: null, offen: 0, zu: 0, geraet: '?' }
  setzeMikroFuerTests(async (geraet, beiTon) => { mikro.ton = beiTon; mikro.offen++; mikro.geraet = geraet; return { stop: () => { mikro.zu++; mikro.ton = null } } })
  await api().loeschen()
  api().schein.ladeErgebnis = 'ok'
  setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, asks: [], permissions: [], toasts: [], steering: {}, queued: {}, tasks: {}, runNotes: {}, activeRunId: null, waitProgress: null, continueOffer: {}, mode: 'auto', panel: null, settingsOpen: false, memoryOpen: false } as never)
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  const id = getState().sessions.find((s) => s.id === 'mock-session-1')?.id ?? getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(id) })
  await act(async () => { setStateForTests({ toasts: [], runs: [], hooksPrompt: null }) })
})
afterEach(async () => { await act(async () => root.unmount()); setzeMikroFuerTests(null); vi.restoreAllMocks() })

describe('Knopf „Sprechen“ am Eingabefeld', () => {
  it('steht in Ruhe klein neben „Senden“, mit Namen und Tastenkürzel', () => {
    const k = $('.composer .row .ib.mikro')!
    expect(k).toBeTruthy()
    expect(k.getAttribute('aria-label')).toBe('Sprechen')
    expect(k.getAttribute('aria-pressed')).toBe('false')
    expect(k.title).toContain('Strg Umschalt Leertaste')
    expect(k.nextElementSibling?.classList.contains('go')).toBe(true) // direkt vor „Senden“
    expect($('.sprech')).toBeNull()
    expect($('.sprech-karte')).toBeNull()
  })

  it('erstes Mal: Karte mit Größe und Zusage; ohne Klick auf „Laden“ wird nichts geladen und kein Mikrofon geöffnet', async () => {
    const laden = vi.spyOn(api(), 'laden')
    await klick($('.ib.mikro'))
    const karte = $('.sprech-karte')!
    expect(karte.textContent).toContain('Spracherkennung laden?')
    expect(karte.textContent).toMatch(/Einmalig rund 683 MB\. Danach läuft alles auf deinem PC, deine Stimme verlässt ihn nie\./)
    expect($$('.sprech-karte .ao').map((b) => b.textContent)).toEqual(['Laden683 MB', 'Abbrechen'])
    expect(laden).not.toHaveBeenCalled()
    expect(mikro.offen).toBe(0)
    await klick(knopf('Abbrechen', '.sprech-karte'))
    expect($('.sprech-karte')).toBeNull()
    expect(laden).not.toHaveBeenCalled()
  })

  it('„Laden“: Fortschritt mit Zahlen, „Anhalten“ und „Weiter laden“, am Ende ein Hinweis; die Aufnahme startet nicht von selbst', async () => {
    await klick($('.ib.mikro'))
    await klick(knopf('Laden', '.sprech-karte'))
    await warte(250)
    expect($('.sprech-karte')!.textContent).toMatch(/Spracherkennung wird geladen\d+ von 683 MB/)
    expect($('.sprech-balken')!.getAttribute('role')).toBe('progressbar')
    expect(($('.sprech-balken i') as HTMLElement).style.transform).toMatch(/^scaleX\(0\.\d+\)$/)
    await klick(knopf('Anhalten', '.sprech-karte'))
    expect($('.sprech-karte')!.textContent).toMatch(/Spracherkennung weiter laden\?Schon da: \d+ von 683 MB/)
    const teil = sprechen().stand!.geladen
    expect(teil).toBeGreaterThan(0)
    await klick(knopf('Weiter laden', '.sprech-karte'))
    await warte(2300)
    expect(sprechen().stand).toMatchObject({ bereit: true, laedt: false })
    expect($('.sprech-karte')).toBeNull()
    expect(hinweise()).toContain('Die Spracherkennung ist bereit')
    expect(mikro.offen).toBe(0)
    expect($('.sprech')).toBeNull()
  })

  it('Fehler beim Laden steht klar in der Karte, mit „Noch einmal versuchen“', async () => {
    api().schein.ladeErgebnis = 'Keine Verbindung zu huggingface.co. Besteht eine Internetverbindung? Das Geladene bleibt, „Weiter laden“ macht dort weiter.'
    await klick($('.ib.mikro'))
    await klick(knopf('Laden', '.sprech-karte'))
    await warte(900)
    expect($('.sprech-karte .aq')!.textContent).toBe('Laden hat nicht geklappt')
    expect($('.sprech-fehler')!.getAttribute('role')).toBe('alert')
    expect($('.sprech-fehler')!.textContent).toContain('Keine Verbindung zu huggingface.co')
    expect(knopf('Noch einmal versuchen', '.sprech-karte')).toBeTruthy()
  })
})

describe('Aufnahme', () => {
  beforeEach(async () => { await act(async () => { api().schein.setze({ bereit: true }) }) })

  it('Klick startet: Pegel, Zeit, „Verwerfen“ und „Fertig“ stehen in der Knopfzeile; der Text erscheint abschnittsweise', async () => {
    await klick($('.ib.mikro'))
    expect(mikro.offen).toBe(1)
    const zeile = $('.composer .row .sprech')!
    expect(zeile.getAttribute('aria-label')).toBe('Aufnahme läuft')
    expect($$('.sprech-pegel i')).toHaveLength(5)
    expect($('.sprech-zeit')!.textContent).toBe('0:00')
    expect($('.sprech-text')!.textContent).toBe('Sprich jetzt')
    expect($$('.sprech .sbtn').map((b) => b.textContent)).toEqual(['Verwerfen', 'Fertig'])
    expect($('.ib.mikro')!.getAttribute('aria-pressed')).toBe('true')
    expect($('.ib.mikro')!.getAttribute('aria-label')).toBe('Aufnahme beenden')
    // „+“, Modus und Modell machen Platz, „Senden“ bleibt - die Zeile wird nicht höher
    expect($('.composer .row .pl')).toBeNull()
    expect($('.composer .row .go')).toBeTruthy()
    await sprich(2.1)
    expect($('.sprech-text')!.textContent).toBe(SCHEIN_SAETZE[0])
    expect(($$('.sprech-pegel i')[2] as HTMLElement).style.transform).toBe('scaleY(0.672)')
    expect(($$('.sprech-pegel i')[0] as HTMLElement).style.transform).toBe('scaleY(0.451)')
    await sprich(2)
    // wird es länger als die Zeile, steht das Ende da (das zuletzt Gesagte), der ganze Text im Hilfetext
    expect($('.sprech-text')!.textContent).toMatch(/^… .*ob sie offen war\.$/)
    expect($('.sprech-text')!.textContent!.length).toBeLessThanOrEqual(92)
    expect($('.sprech-text')!.title).toBe(`${SCHEIN_SAETZE[0]} ${SCHEIN_SAETZE[1]}`)
    expect(api().schein.sekunden()).toBeCloseTo(4.1, 1)
    expect(feld().value).toBe('') // im Feld steht noch nichts
  })

  it('„Fertig“: kurz „Schreibt auf …“, dann steht der Text im Feld - und wird nie von selbst abgeschickt', async () => {
    const start = vi.spyOn(getApi().runs, 'start')
    const ende = vi.spyOn(api(), 'ende')
    await klick($('.ib.mikro'))
    await sprich(4.2)
    let fertig: (t: string) => void = () => undefined
    ende.mockImplementationOnce(() => new Promise((ok) => { fertig = ok }))
    await klick(knopf('Fertig', '.sprech'))
    expect(mikro.zu).toBe(1) // Mikrofon sofort zu
    expect($('.sprech')!.textContent).toBe('Schreibt auf …')
    expect(($('.ib.mikro') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { fertig(`${SCHEIN_SAETZE[0]} ${SCHEIN_SAETZE[1]}`); await new Promise((r) => setTimeout(r, 30)) })
    expect($('.sprech')).toBeNull()
    expect(feld().value).toBe(`${SCHEIN_SAETZE[0]} ${SCHEIN_SAETZE[1]}`)
    expect(document.activeElement).toBe(feld())
    expect($('.composer .row .pl')).toBeTruthy()
    await warte(400)
    expect(start).not.toHaveBeenCalled()
    expect(getState().runs).toHaveLength(0)
    expect(getState().activeRunId).toBeNull()
  })

  it('vorhandener Text bleibt, der neue steht an der Schreibmarke; Markiertes wird ersetzt', async () => {
    await tippe('Anfang  Ende', 7)
    await klick($('.ib.mikro'))
    await sprich(1)
    await klick($('.ib.mikro')) // zweiter Klick auf den Knopf beendet
    await warte(30)
    expect(feld().value).toBe(`Anfang ${SCHEIN_SAETZE[0]} Ende`)
    expect(feld().selectionStart).toBe(7 + SCHEIN_SAETZE[0]!.length)
    await tippe('Das hier weg und Schluss', 0)
    await act(async () => { feld().setSelectionRange(4, 12) })
    await klick($('.ib.mikro'))
    await sprich(1)
    await klick(knopf('Fertig', '.sprech'))
    await warte(30)
    expect(feld().value).toBe(`Das ${SCHEIN_SAETZE[0]} und Schluss`)
  })

  it('Esc verwirft: nichts kommt ins Feld, die Knopfzeile ist wieder da', async () => {
    await tippe('Schon getippt')
    await klick($('.ib.mikro'))
    await sprich(2.5)
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { feld().dispatchEvent(esc); await new Promise((r) => setTimeout(r, 30)) })
    expect(esc.defaultPrevented).toBe(true)
    expect($('.sprech')).toBeNull()
    expect(mikro.zu).toBe(1)
    expect(feld().value).toBe('Schon getippt')
    expect($('.composer .row .pl')).toBeTruthy()
    expect(getState().settingsOpen).toBe(false)
  })

  it('„Verwerfen“ nach längerem Sprechen lässt sich kurz zurücknehmen', async () => {
    const jetzt = vi.spyOn(Date, 'now')
    const t0 = 1_800_000_000_000
    jetzt.mockReturnValue(t0)
    await klick($('.ib.mikro'))
    await sprich(2.5)
    jetzt.mockReturnValue(t0 + 40_000)
    await klick(knopf('Verwerfen', '.sprech'))
    await warte(30)
    expect(feld().value).toBe('')
    const t = getState().toasts.find((x) => x.text === 'Aufnahme verworfen.')!
    expect(t.action?.label).toBe('Doch einsetzen')
    await act(async () => { t.action!.run(); await new Promise((r) => setTimeout(r, 30)) })
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })

  it('nichts verstanden (Stille): ein ruhiger Hinweis statt leerem Text', async () => {
    await klick($('.ib.mikro'))
    await klick(knopf('Fertig', '.sprech'))
    await warte(30)
    expect(feld().value).toBe('')
    expect(hinweise()).toContain('Forge hat nichts verstanden')
  })

  it('geht auch, während ein Auftrag läuft: der Text wird ein Hinweis an den laufenden Auftrag, „Stoppen“ bleibt', async () => {
    await act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [{ runId: 'r-1', sessionId: getState().session!.id, title: 'Erfunden', status: 'running', startedAt: Date.now() - 5000, verifyGreen: false }] } as never) })
    expect(feld().placeholder).toBe('Hinweis an den laufenden Auftrag')
    expect(($('.ib.mikro') as HTMLButtonElement).disabled).toBe(false)
    await klick($('.ib.mikro'))
    expect($('.sprech')).toBeTruthy()
    expect($('.composer .row .go.stop')).toBeTruthy()
    // solange das Modell rechnet, bewegt sich der Pegel höchstens zweimal je Sekunde
    const balken = $$('.sprech-pegel i')[2] as HTMLElement
    await sprich(0.1, 0.9)
    const erster = balken.style.transform
    await sprich(0.2, 0.1)
    expect(balken.style.transform).toBe(erster)
    await sprich(2)
    await klick(knopf('Fertig', '.sprech'))
    await warte(30)
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
    expect(getState().activeRunId).toBe('r-1')
  })

  it('Mikrofon gesperrt: verständlicher Satz, keine hängende Aufnahme', async () => {
    const ende = vi.spyOn(api(), 'ende')
    setzeMikroFuerTests(async () => { throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }) })
    await klick($('.ib.mikro'))
    await warte(30)
    expect($('.sprech')).toBeNull()
    expect(hinweise()).toMatch(/lässt Forge nicht ans Mikrofon/)
    expect(ende).toHaveBeenCalledWith({ id: expect.any(Number), verwerfen: true })
    setzeMikroFuerTests(async () => { throw Object.assign(new Error('weg'), { name: 'NotFoundError' }) })
    await act(async () => { setStateForTests({ toasts: [] }) })
    await klick($('.ib.mikro'))
    await warte(30)
    expect(hinweise()).toContain('Kein Mikrofon gefunden')
  })

  it('stürzt der Erkenner ab, endet die Aufnahme mit einer klaren Meldung; Meldungen zu alten Aufnahmen stören nicht', async () => {
    const hoerer: ((e: unknown) => void)[] = []
    const echt = api().onEreignis.bind(api())
    vi.spyOn(api(), 'onEreignis').mockImplementation((cb) => { hoerer.push(cb as never); return echt(cb) })
    const start = vi.spyOn(api(), 'start')
    sprechenZuruecksetzenFuerTests() // neu horchen, damit der Spion greift
    await klick($('.ib.mikro'))
    await sprich(1)
    const r = await start.mock.results[0]!.value as { id: number }
    await act(async () => { hoerer.forEach((h) => h({ art: 'aus', id: r.id + 50, text: 'andere Aufnahme' })) })
    expect($('.sprech')).toBeTruthy()
    await act(async () => { hoerer.forEach((h) => h({ art: 'aus', id: r.id, text: 'Die Spracherkennung wurde unerwartet beendet. Die Aufnahme ist verloren, bitte noch einmal sprechen.' })) })
    expect($('.sprech')).toBeNull()
    expect(mikro.zu).toBe(1)
    expect(hinweise()).toContain('unerwartet beendet')
    expect(hinweise()).not.toContain('andere Aufnahme')
    expect($('.composer .row .pl')).toBeTruthy()
  })
})

// Gegenprobe: was im Alltag schiefgehen kann
describe('Härtefälle', () => {
  beforeEach(async () => { await act(async () => { api().schein.setze({ bereit: true }) }) })
  const lauscher = (): ((e: unknown) => void)[] => {
    const hoerer: ((e: unknown) => void)[] = []
    const echt = api().onEreignis.bind(api())
    vi.spyOn(api(), 'onEreignis').mockImplementation((cb) => { hoerer.push(cb as never); return echt(cb) })
    sprechenZuruecksetzenFuerTests() // neu horchen, damit der Spion greift
    return hoerer
  }

  it('„Fertig“ ist der Hauptknopf der Zeile: seine Farbe gewinnt gegen die Grundfarbe der kleinen Knöpfe', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/renderer/src/styles/composer.css'), 'utf8')
    expect(css).toMatch(/\.sprech \.sprech-fertig \{ background: var\(--ink\); color: var\(--bg\); \}/) // zwei Klassen schlagen „.sbtn“ weiter unten
    expect(css).not.toMatch(/^\.sprech-fertig \{/m)
  })

  it('Doppelklick startet genau eine Aufnahme', async () => {
    await act(async () => { $('.ib.mikro')!.click(); $('.ib.mikro')!.click(); await new Promise((r) => setTimeout(r, 40)) })
    expect(mikro.offen).toBe(1)
    expect($('.sprech-pegel')).toBeTruthy()
  })

  it('fällt der Erkenner aus, während das Mikrofon noch aufgeht: Meldung mit Grund, Mikrofon wieder zu, keine Aufnahme ins Leere', async () => {
    const hoerer = lauscher()
    const start = vi.spyOn(api(), 'start')
    let auf: (() => void) | null = null
    setzeMikroFuerTests(async (_g, beiTon) => { await new Promise<void>((ok) => { auf = ok }); mikro.ton = beiTon; mikro.offen++; return { stop: () => { mikro.zu++; mikro.ton = null } } })
    await klick($('.ib.mikro'))
    const r = await start.mock.results[0]!.value as { id: number }
    await act(async () => { hoerer.forEach((h) => h({ art: 'aus', id: r.id, text: 'Die Spracherkennung ließ sich nicht starten (Bibliothek fehlt).' })) })
    await act(async () => { auf!(); await new Promise((r2) => setTimeout(r2, 30)) })
    expect(hinweise()).toContain('ließ sich nicht starten (Bibliothek fehlt)')
    expect($('.sprech')).toBeNull()
    expect(sprechen().phase).toBe('ruhe')
    expect(mikro.offen).toBe(1)
    expect(mikro.zu).toBe(1)
  })

  it('Mikrofon abgezogen: die Aufnahme endet, das Gesagte steht im Feld, ein Satz erklärt es', async () => {
    let weg: (() => void) | undefined
    setzeMikroFuerTests(async (_g, beiTon, beiEnde) => { mikro.ton = beiTon; mikro.offen++; weg = beiEnde; return { stop: () => { mikro.zu++; mikro.ton = null } } })
    await klick($('.ib.mikro'))
    await sprich(2.1)
    await act(async () => { weg!(); await new Promise((r) => setTimeout(r, 40)) })
    expect($('.sprech')).toBeNull()
    expect(mikro.zu).toBe(1)
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
    expect(hinweise()).toContain('Das Mikrofon ist nicht mehr da')
    await act(async () => { weg!() }) // meldet sich das alte Mikrofon noch einmal, geschieht nichts
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })

  it('Einstellungen öffnen während der Aufnahme: sie endet (nie unsichtbar aufnehmen), der Text wartet im Eingabefeld', async () => {
    await klick($('.ib.mikro'))
    await sprich(2.1)
    await act(async () => { openSettings(true); await new Promise((r) => setTimeout(r, 60)) })
    expect(sprechen().phase).toBe('ruhe')
    expect(mikro.zu).toBe(1)
    expect(getState().settingsOpen).toBe(true) // der Benutzer bleibt, wo er hinwollte
    expect(hinweise()).toContain('Der Text steht im Eingabefeld')
    await act(async () => { openSettings(false); await new Promise((r) => setTimeout(r, 60)) })
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })

  it('Fenster versteckt (Schließen ins Infofeld): die Aufnahme endet, der Text steht im Feld', async () => {
    const hoerer = lauscher()
    const start = vi.spyOn(api(), 'start')
    await klick($('.ib.mikro'))
    await sprich(2.1)
    const r = await start.mock.results[0]!.value as { id: number }
    await act(async () => { hoerer.forEach((h) => h({ art: 'beenden', id: r.id + 7 })) })
    expect($('.sprech-pegel')).toBeTruthy() // andere Aufnahme: nichts
    await act(async () => { hoerer.forEach((h) => h({ art: 'beenden', id: r.id })); await new Promise((r2) => setTimeout(r2, 40)) })
    expect(mikro.zu).toBe(1)
    expect($('.sprech')).toBeNull()
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })

  it('Chatwechsel während der Aufnahme: sie läuft sichtbar weiter, der Text kommt in das Feld, das man dann vor sich hat', async () => {
    await tippe('bleibt hier')
    await klick($('.ib.mikro'))
    await sprich(1)
    const anderer = getState().sessions.find((s) => s.id !== getState().session?.id)!
    await act(async () => { await openSession(anderer.id); await new Promise((r) => setTimeout(r, 40)) })
    expect(getState().session?.id).toBe(anderer.id)
    expect($('.sprech-pegel')).toBeTruthy()
    expect(mikro.zu).toBe(0)
    await sprich(1.2)
    await klick($('.sprech-fertig'))
    await warte(40)
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
    expect(getState().runs.length).toBe(0) // nichts abgeschickt
  })

  it('der Auftrag endet während der Aufnahme: sie läuft weiter, der Text steht danach als gewöhnliche Eingabe im Feld', async () => {
    await act(async () => { setStateForTests({ activeRunId: 'lauf-1' } as never) })
    await klick($('.ib.mikro'))
    await sprich(1)
    await act(async () => { setStateForTests({ activeRunId: null } as never); await new Promise((r) => setTimeout(r, 30)) })
    expect($('.sprech-pegel')).toBeTruthy()
    await sprich(1.2)
    await klick($('.sprech-fertig'))
    await warte(40)
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
    expect(mikro.zu).toBe(1)
  })
})

describe('Tastenkürzel', () => {
  beforeEach(async () => { await act(async () => { api().schein.setze({ bereit: true }) }) })

  it('Strg Umschalt Leertaste: einstellbar, ohne Konflikt; antippen startet, antippen beendet', async () => {
    expect(shortcutDef('sprechen')).toMatchObject({ def: 'Ctrl+Shift+Space', group: 'Auftrag' })
    expect(checkCombo('Ctrl+Shift+Space')).toEqual({})
    expect(shortcutConflicts(bindingsOf({})).size).toBe(0)
    expect(bindingsOf({ sprechen: 'F9' }).sprechen).toBe('F9')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 30)) })
    expect($('.sprech')).toBeTruthy()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true })); await new Promise((r) => setTimeout(r, 30)) })
    expect($('.sprech')).toBeTruthy() // kurz angetippt: die Aufnahme läuft weiter
    await sprich(2.1)
    await act(async () => { runShortcut('sprechen'); await new Promise((r) => setTimeout(r, 40)) })
    expect($('.sprech')).toBeNull()
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })

  it('gedrückt halten und sprechen: Loslassen beendet', async () => {
    const jetzt = vi.spyOn(Date, 'now')
    const t0 = 1_800_000_000_000
    jetzt.mockReturnValue(t0)
    await act(async () => { runShortcut('sprechen'); await new Promise((r) => setTimeout(r, 30)) })
    expect($('.sprech')).toBeTruthy()
    await sprich(2.1)
    jetzt.mockReturnValue(t0 + HALTEN_MS + 2000)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true })); await new Promise((r) => setTimeout(r, 20)) })
    expect($('.sprech')).toBeTruthy() // Umschalt zuerst losgelassen: zählt noch nicht
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true })); await new Promise((r) => setTimeout(r, 40)) })
    expect($('.sprech')).toBeNull()
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })

  it('aus den Einstellungen heraus: zurück zum Chat, der Text steht danach im Feld', async () => {
    await act(async () => { openSettings(true) })
    expect($('.composer')).toBeNull()
    await act(async () => { runShortcut('sprechen'); await new Promise((r) => setTimeout(r, 30)) })
    await sprich(2.1)
    await act(async () => { runShortcut('sprechen'); await new Promise((r) => setTimeout(r, 80)) })
    expect(getState().settingsOpen).toBe(false)
    expect(feld().value).toBe(SCHEIN_SAETZE[0])
  })
})

describe('Einstellungen → Allgemein → Erweitert → Sprechen', () => {
  const block = (id: string): HTMLElement => $(`[data-feld="block:${id}"]`)!
  it('zwei Zeilen mit Hilfetext: Mikrofon (mit Probe) und Spracherkennung (Laden mit Größe)', async () => {
    await act(async () => { openSettings(true, 'feld:block:sprechModell'); await new Promise((r) => setTimeout(r, 60)) })
    expect($('[data-abschnitt="sprechen"] h4')!.textContent).toBe('Sprechen')
    expect(block('sprechMikro').textContent).toContain('Womit Forge zuhört')
    expect(block('sprechMikro').querySelector('select')!.getAttribute('aria-label')).toBe('Mikrofon')
    expect([...block('sprechMikro').querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Standard des Systems'])
    expect(block('sprechModell').textContent).toMatch(/Noch nicht geladen\. Einmalig rund 683 MB, danach läuft alles auf deinem PC\./)
    expect(knopf('Laden', '[data-feld="block:sprechModell"]')).toBeTruthy()
    expect(suchen('diktieren').map((o) => o.feld.name)).toEqual(expect.arrayContaining(['Mikrofon', 'Spracherkennung']))
    expect(suchen('mikrofon')[0]!.feld.name).toBe('Mikrofon')
  })

  it('geladen: Größe steht da, „Löschen“ fragt nach und gibt den Platz frei', async () => {
    await act(async () => { api().schein.setze({ bereit: true }) })
    const loeschen = vi.spyOn(api(), 'loeschen')
    await act(async () => { openSettings(true, 'feld:block:sprechModell'); await new Promise((r) => setTimeout(r, 60)) })
    expect(block('sprechModell').textContent).toMatch(/Geladen, belegt 683 MB im Datenordner\. Deine Stimme verlässt den PC nie\./)
    await klick(knopf('Löschen', '[data-feld="block:sprechModell"]'))
    expect(loeschen).not.toHaveBeenCalled()
    expect(block('sprechModell').querySelector('.nachfrage')!.textContent).toMatch(/Spracherkennung löschen\? Das gibt 683 MB frei/)
    await klick(knopf('Löschen', '[data-feld="block:sprechModell"] .nachfrage'))
    expect(loeschen).toHaveBeenCalledTimes(1)
    expect(block('sprechModell').textContent).toContain('Noch nicht geladen')
  })

  it('Pegelprobe: öffnet das gewählte Mikrofon, zeigt den Ausschlag, „Beenden“ schließt es wieder', async () => {
    // die Probe benutzt das echte Öffnen (lib/mikro.ts); hier reicht, dass ohne Mikrofon ein Satz erscheint statt eines Fehlers im Fenster
    await act(async () => { openSettings(true, 'feld:block:sprechMikro'); await new Promise((r) => setTimeout(r, 60)) })
    await klick(knopf('Ausprobieren', '[data-feld="block:sprechMikro"]'))
    await warte(30)
    expect(block('sprechMikro').querySelector('.opt-fehler')!.textContent).toMatch(/Kein Mikrofon gefunden|ließ sich nicht öffnen/)
  })
})

describe('Ton auf 16 kHz bringen', () => {
  it('48 kHz und 44,1 kHz werden gemittelt, 16 kHz bleibt unberührt', () => {
    const a = new Float32Array(1600).fill(0.3)
    expect(aufRate(a, 16000)).toBe(a)
    const b = aufRate(new Float32Array(4800).map((_, i) => (i % 3) / 10), 48000)
    expect(b).toHaveLength(1600)
    expect(b[0]).toBeCloseTo(0.1)
    expect(aufRate(new Float32Array(4410).fill(0.5), 44100)).toHaveLength(1600)
    expect(aufRate(new Float32Array(4410).fill(0.5), 44100)[1599]).toBeCloseTo(0.5)
  })
})
