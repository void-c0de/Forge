// @vitest-environment happy-dom
// Welle 79, kleine Mängel am PC: Wo der Fokus nach Entf, Enter und Esc steht, kleine Fenster mit der Tastatur, Hilfetexte bei ruhender Maus und
// mit Tab. Echtes DOM gegen die Mock-API, nur erfundene Daten.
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
import { DEFAULT_SETTINGS } from '../src/preload/api'
import TooltipHost, { TIP_DELAY_MS } from '../src/renderer/src/components/ui/Tooltip'
import { getState, openMemory, openSession, openSettings, refreshSessions, setStateForTests } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = <T extends HTMLElement = HTMLElement>(s: string): T => document.querySelector<T>(s)!
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const tut = (fn: () => unknown, ms = 10): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, ms)) })
const klick = (e: HTMLElement): Promise<void> => tut(() => e.click())
const taste = (e: Element, key: string): Promise<void> => tut(() => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const A = 'C:\\Erfunden\\wetter'
const zeile = (id: string): HTMLElement => $(`.side .sb-item[data-id="${id}"]`)
const fokus = (e: () => Element | null | undefined): Promise<void> => vi.waitFor(() => expect(document.activeElement === e(), `Fokus liegt auf ${document.activeElement?.outerHTML.slice(0, 160)}`).toBe(true))

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root'))
})
afterEach(async () => { await act(async () => { root.unmount() }) })

describe('Der Fokus bleibt, wo man weitermacht', () => {
  /** Drei erfundene Chats in der Reihenfolge der Leiste; der erste ist offen. */
  let ids: string[] = []
  beforeEach(async () => {
    await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
    const api = getApi().sessions
    const neu: string[] = []
    await tut(async () => {
      await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
      for (const t of ['Diagramm', 'Regex', 'Umlaute']) { const s = await api.create({ cwd: A, mode: 'auto' }); await api.setMeta({ sessionId: s.id, meta: { title: t } }); neu.push(s.id); await new Promise((r) => setTimeout(r, 4)) }
      await refreshSessions()
      setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), sessions: getState().sessions.filter((s) => neu.includes(s.id)), projects: [A], projekteZu: [], runs: [], entwuerfe: [], entwurf: null, toasts: [], settingsOpen: false, memoryOpen: false })
      await openSession(neu[2]!)
    })
    ids = neu.reverse()
  })
  it('Entf in der Leiste: weiter mit dem nächsten Chat, sonst dem vorigen; geöffnet wird er nicht', async () => {
    const [a, b, c] = ids as [string, string, string]
    await tut(() => zeile(b).focus())
    await taste(zeile(b), 'Delete')
    await vi.waitFor(() => expect(zeile(b)).toBeNull())
    await fokus(() => zeile(c))
    await taste(zeile(c), 'Delete')
    await vi.waitFor(() => expect(zeile(c)).toBeNull())
    await fokus(() => zeile(a))
    expect(getState().session!.id).toBe(a)
    await taste(zeile(a), 'Delete') // der offene Chat: wie bisher ins Eingabefeld
    await fokus(() => $('.composer textarea'))
  })
  it('Umbenennen mit Enter oder Esc: zurück auf die Zeile, den Titel, das Projekt', async () => {
    const b = ids[1]!
    for (const t of ['Enter', 'Escape']) {
      await tut(() => zeile(b).focus())
      await taste(zeile(b), 'F2')
      expect(document.activeElement).toBe($('.sb-item .ren'))
      await taste($('.sb-item .ren'), t)
      await fokus(() => zeile(b))
      await klick($('.top .ttl.knopf'))
      await taste($('.top .ren'), t)
      await fokus(() => $('.top .ttl.knopf'))
      await taste($('.sb-proj .pj'), 'F2')
      await taste($('.sb-proj .pj .ren'), t)
      await fokus(() => $('.sb-proj .pj'))
    }
  })
  it('Vergessen mit Entf im Gedächtnis: weiter mit dem nächsten Eintrag', async () => {
    await tut(async () => { for (const t of ['Erfunden eins', 'Erfunden zwei', 'Erfunden drei']) await getApi().memory.add({ title: t, body: '', tags: ['regel'] }) })
    await tut(() => openMemory(), 60)
    const zeilen = (): string[] => $$('.gliste [data-key]').map((z) => z.dataset.key!)
    const vorher = zeilen()
    expect(vorher.length).toBeGreaterThan(2)
    const z = (k: string): HTMLElement => $(`.gliste [data-key="${k}"]`)
    await tut(() => z(vorher[0]!).focus())
    await taste(z(vorher[0]!), 'Delete')
    await vi.waitFor(() => expect(zeilen()).not.toContain(vorher[0]))
    await fokus(() => z(vorher[1]!))
  })
  it('Entf gedrückt halten löscht nur einen Chat', async () => {
    await tut(() => zeile(ids[1]!).focus())
    const vorher = $$('.side .sb-item').length
    await tut(() => zeile(ids[1]!).dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true, repeat: true })))
    expect($$('.side .sb-item')).toHaveLength(vorher)
  })
  it('mit Esc aus den Einstellungen: der Cursor steht im Eingabefeld; auf einem Knopf der Leiste bleibt er', async () => {
    await tut(() => openSettings(true), 60)
    expect(document.activeElement).toBe($('.set-kopf input'))
    await taste($('.set-kopf input'), 'Escape')
    await fokus(() => $('.composer textarea'))
    const knopf = $$('.foot .nav').at(-1)!
    await tut(() => openSettings(true), 60)
    await tut(() => knopf.focus())
    await klick(knopf)
    await tut(() => {}, 80)
    expect(getState().settingsOpen).toBe(false)
    expect(document.activeElement).toBe(knopf)
  })
  it('Fenster aus einem Menü heraus: geschlossen steht der Fokus auf dem Knopf, an dem es hängt', async () => {
    const plus = $('.box .ib')
    await klick(plus)
    await klick($$('[role="menuitem"]').find((e) => e.textContent!.includes('Ordner hinzufügen'))!)
    await vi.waitFor(() => expect($('.pop.ow')).not.toBeNull())
    await taste(document.activeElement!, 'Escape')
    await vi.waitFor(() => expect($('.pop.ow')).toBeNull())
    expect(document.activeElement).toBe(plus)
  })
  it('kleine Fenster bekommen den Fokus, geschlossen geht er zurück', async () => {
    const k = $$('.stat button').at(-1)!
    await tut(() => k.focus())
    await klick(k)
    expect(document.activeElement).toBe($('.pop[role="dialog"]'))
    await taste(document.activeElement!, 'Escape')
    expect(document.activeElement).toBe(k)
  })
})

describe('Hilfetexte', () => {
  const maus = (e: Element, art: string, x: number, y: number): Promise<void> => act(async () => { e.dispatchEvent(new MouseEvent(art, { bubbles: true, clientX: x, clientY: y })) })
  const warte = (): Promise<void> => act(async () => { vi.advanceTimersByTime(TIP_DELAY_MS) })
  const tip = (): string | null => document.querySelector('.tooltip')?.textContent ?? null
  beforeEach(async () => {
    vi.useFakeTimers()
    await act(async () => { root.render(<><button type="button" id="k1" title="Eins">1</button><button type="button" id="k2" title="Zwei">2</button><input id="f" title="Feld" /><TooltipHost /></>) })
  })
  afterEach(() => { vi.useRealTimers() })
  it('schiebt sich eine Zeile unter die ruhende Maus, kommt kein Hilfetext, erst nach echter Bewegung', async () => {
    await maus($('#k1'), 'mousemove', 50, 50)
    await maus($('#k2'), 'mouseover', 50, 50)
    await warte()
    expect(tip()).toBeNull()
    await maus($('#k2'), 'mousemove', 50, 50) // Chromium meldet nach dem Neuzeichnen auch ohne Bewegung
    await warte()
    expect(tip()).toBeNull()
    await maus($('#k2'), 'mousemove', 51, 50)
    await warte()
    expect(tip()).toBe('Zwei')
    await maus($('#k2'), 'mouseout', 52, 50)
    expect(tip()).toBeNull()
    await maus($('#k1'), 'mouseover', 53, 50) // echte Bewegung auf den naechsten Knopf
    await warte()
    expect(tip()).toBe('Eins')
  })
  it('mit Tab erreicht: Knöpfe erklären sich, Eingabefelder nicht', async () => {
    const tab = (): Promise<void> => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })) })
    await act(async () => { $('#k1').focus() })
    await warte()
    expect(tip()).toBeNull() // nicht mit Tab
    await tab()
    await act(async () => { $('#k2').focus() })
    await warte()
    expect(tip()).toBe('Zwei')
    expect($('#k2').title).toBe('Zwei') // fuer Vorleser bleibt er stehen
    await tab()
    expect(tip()).toBeNull()
    await act(async () => { $('#f').focus() })
    await warte()
    expect(tip()).toBeNull()
  })
})
