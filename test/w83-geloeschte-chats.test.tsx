// @vitest-environment happy-dom
// Welle 83: Fenster „Gelöschte Chats“ (Alle Befehle), Einstellung „Gelöschte Chats 30 Tage aufheben“ mit der Frage beim Ausschalten. Mock-API, erfundene Daten.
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
import { TRASH_KEEP_MS, type TrashedChat } from '../src/core/types'
import { filterPalette } from '../src/renderer/src/lib/palette'
import { currentPaletteItems } from '../src/renderer/src/components/CommandPalette'
import { nochTage, wannGeloescht } from '../src/renderer/src/components/GeloeschteChats'
import { FeldZeile } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { ORTE, suchen } from '../src/renderer/src/components/einstellungen/felder'
import { deleteProject, getState, openPalette, refreshSessions, setStateForTests, trashSessionWithUndo } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = <T extends HTMLElement = HTMLElement>(q: string): T | null => document.querySelector<T>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = (f: () => unknown, ms = 0): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const klick = (el: Element | null | undefined, ms = 5): Promise<void> => tut(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) }, ms)
const knopf = (t: string, wo: ParentNode = document): HTMLElement | undefined => [...wo.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent!.trim() === t)
const api = getApi().sessions as Required<ReturnType<typeof getApi>['sessions']>
const zeilen = (): string[] => $$('.weg-zeile').map((z) => `${z.querySelector('.weg-titel')!.textContent} | ${z.querySelector('.weg-wann')!.textContent} | ${z.querySelector('.weg-rest')!.textContent}`)
const eintrag = (q: string): string[] => filterPalette(currentPaletteItems(), q).map((x) => x.label)
const hinweise = (): string[] => getState().toasts.map((t) => t.text)
const neu = async (titel: string, cwd = 'C:\\Erfunden\\notizen'): Promise<string> => {
  // Was noch da ist oder im Papierkorb liegt, wird wieder benutzt: Ein Mock-Auftrag dauert fast eine Sekunde
  const korb = (await api.trashList()).find((c) => c.title === titel)
  if (korb) await api.restore(korb.id)
  const da = (await api.list()).find((x) => x.title === titel && x.cwd === cwd && x.project !== '')
  if (da) return da.id
  const s = await api.create({ cwd, mode: 'auto' })
  await api.setMeta({ sessionId: s.id, meta: { title: titel } })
  const { runId } = await getApi().runs.start({ sessionId: s.id, userInput: 'Hallo', mode: 'auto', model: 'm' })
  await getApi().runs.abort(runId)
  await vi.waitFor(async () => { expect((await getApi().runs.list()).find((r) => r.runId === runId)?.status).toBe('aborted') }, { timeout: 4000 })
  return s.id
}
const oeffnen = async (): Promise<void> => {
  await tut(() => openPalette(true), 5)
  const f = $<HTMLInputElement>('.palette-search input')!
  await tut(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(f, 'Papierkorb'); f.dispatchEvent(new Event('input', { bubbles: true })) })
  await tut(() => { f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) }, 10)
}
let a = '', b = ''

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  a = await neu('Farben für Diagramme'); b = await neu('Export als PDF', 'C:\\Erfunden\\kassenbuch')
  for (const s of await api.list()) if (s.id !== a && s.id !== b) await api.delete(s.id)
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), drafts: {}, entwuerfe: [], entwurf: null, toasts: [], runs: [], activeRunId: null, session: null, settingsOpen: false, memoryOpen: false, panel: null, paletteOpen: false, projects: await getApi().projects.list() })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await tut(() => { root.render(<App />) }, 40)
  await tut(() => refreshSessions())
  setStateForTests({ session: null })
})
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks() })

describe('Zeiten', () => {
  const jetzt = new Date(2026, 11, 28, 12).getTime(), tag = 86_400_000
  it('noch N Tage, nie 0 und nie mehr als die Frist', () => {
    expect([nochTage(jetzt + 30 * tag, jetzt), nochTage(jetzt + 1.2 * tag, jetzt), nochTage(jetzt + 1000, jetzt), nochTage(jetzt + 90 * tag, jetzt)]).toEqual(['noch 30 Tage', 'noch 2 Tage', 'noch 1 Tag', 'noch 30 Tage'])
  })
  it('gelöscht vor …, gestern, am Datum', () => {
    expect([wannGeloescht(jetzt - 2 * 3_600_000, jetzt), wannGeloescht(jetzt - tag, jetzt), wannGeloescht(jetzt - 28 * tag, jetzt)]).toEqual(['gelöscht vor 2 Std', 'gelöscht gestern', 'gelöscht am 30.11.'])
  })
})

describe('Alle Befehle', () => {
  it('auch mit alten Wörtern zu finden', () => {
    for (const q of ['Papierkorb', 'gelöschte', 'wiederherstellen', 'zurückholen']) expect(eintrag(q), q).toContain('Gelöschte Chats zurückholen')
  })
})

describe('Fenster „Gelöschte Chats“', () => {
  it('zeigt Titel, Projekt, Zeit und Rest; Zurückholen stellt den Chat wieder in die Liste und bietet Öffnen an', async () => {
    await tut(() => trashSessionWithUndo(a)); await tut(() => trashSessionWithUndo(b), 5)
    await oeffnen()
    expect($('.weg-dialog')!.textContent).toContain('Forge hebt gelöschte Chats 30 Tage auf. Danach sind sie endgültig weg.')
    expect(zeilen().sort()).toEqual(['Export als PDF | kassenbuch · gelöscht gerade eben | noch 30 Tage', 'Farben für Diagramme | notizen · gelöscht gerade eben | noch 30 Tage'])
    const holen = $$('.weg-zeile').find((z) => z.textContent!.includes('Farben'))!.querySelector<HTMLElement>('[data-tat="holen"]')!
    holen.focus()
    await klick(holen, 10)
    expect(zeilen()).toHaveLength(1)
    expect(getState().sessions.map((s) => s.id)).toEqual([a])
    expect(hinweise()).toEqual(['„Farben für Diagramme“ steht wieder unter „notizen“.'])
    expect(document.activeElement?.getAttribute('data-tat')).toBe('holen') // weiter mit der Tastatur
    await tut(() => getState().toasts[0]!.action!.run(), 10)
    expect(getState().session?.id).toBe(a)
    expect($('.weg-dialog')).toBeNull()
  })
  it('endgültig löschen fragt genau einmal; Abbrechen behält den Chat', async () => {
    await tut(() => trashSessionWithUndo(a))
    await oeffnen()
    await klick($('[data-tat="weg"]'))
    expect(document.body.textContent).toContain('„Farben für Diagramme“ endgültig löschen?')
    expect(document.activeElement?.textContent).toBe('Abbrechen')
    await klick(knopf('Abbrechen'))
    expect(zeilen()).toHaveLength(1)
    await klick($('[data-tat="weg"]'))
    await klick($('.dialog.small .btn.danger'), 10)
    expect(await api.trashList()).toEqual([])
    expect($('.weg-leer')!.textContent).toContain('Hier liegt nichts.')
    expect(hinweise()).toEqual(['„Farben für Diagramme“ endgültig gelöscht.'])
  })
  it('scheitert das Zurückholen, bleibt der Chat stehen und der Grund steht da', async () => {
    await tut(() => trashSessionWithUndo(a))
    await oeffnen()
    vi.spyOn(api, 'restore').mockRejectedValueOnce(new Error('Datei gesperrt'))
    await klick($('[data-tat="holen"]'), 10)
    expect(zeilen()).toHaveLength(1)
    expect(hinweise()).toContain('Datei gesperrt')
  })
  it('Projekt samt Chats gelöscht: sie stehen unter „Ohne Projekt“ da und kommen dorthin zurück', async () => {
    await tut(() => deleteProject('C:\\Erfunden\\kassenbuch', 'delete'), 5)
    expect(hinweise()[0]).toContain('1 Chat gelöscht, noch 30 Tage zurückzuholen')
    await oeffnen()
    expect(zeilen()).toEqual(['Export als PDF | Ohne Projekt · gelöscht gerade eben | noch 30 Tage'])
    await klick($('[data-tat="holen"]'), 10)
    expect(hinweise().at(-1)).toBe('„Export als PDF“ steht wieder unter „Ohne Projekt“.')
  })
  it('löscht oder holt das Handy gerade einen, während das Fenster offen ist, zieht die Liste mit; geschlossen bleibt geschlossen', async () => {
    await tut(() => trashSessionWithUndo(a))
    await oeffnen()
    expect(zeilen()).toHaveLength(1)
    await tut(() => api.trash(b)); await tut(() => refreshSessions(), 5) // so meldet es der Hauptprozess (sessions:changed)
    expect(zeilen()).toHaveLength(2)
    await tut(() => api.restore(a)); await tut(() => refreshSessions(), 5)
    expect(zeilen().map((z) => z.split(' | ')[0])).toEqual(['Export als PDF'])
    let da = (_: TrashedChat[]): void => undefined
    vi.spyOn(api, 'trashList').mockImplementation(() => new Promise((r) => { da = r }))
    await tut(() => api.restore(b)); await tut(() => refreshSessions(), 5)
    await klick($('.weg-dialog [aria-label="Schließen (Esc)"]'))
    await tut(() => da([]), 5)
    expect($('.weg-dialog')).toBeNull()
  })
  it('leer: ein Satz, was hier einmal liegt', async () => {
    await oeffnen()
    expect($('.weg-leer')!.textContent).toBe('Hier liegt nichts. Löschst du einen Chat, holst du ihn 30 Tage lang von hier zurück.')
  })
  it('sehr viele: erst eine Seite, der Rest auf Klick', async () => {
    const viele: TrashedChat[] = Array.from({ length: 130 }, (_, i) => ({ id: `x${i}`, title: `Chat ${i}`, project: '', deletedAt: 1000 - i, purgeAt: Date.now() + TRASH_KEEP_MS }))
    vi.spyOn(api, 'trashList').mockResolvedValue(viele)
    await oeffnen()
    expect($$('.weg-zeile')).toHaveLength(60)
    await klick(knopf('Mehr (70)'))
    expect($$('.weg-zeile')).toHaveLength(120)
  })
})

describe('Einstellung „Gelöschte Chats 30 Tage aufheben“', () => {
  const ort = ORTE.find((o) => o.feld.art !== 'block' && o.feld.key === 'ui.keepDeletedChats')!
  const an = (): boolean => getState().settings.ui.keepDeletedChats !== false
  const schalter = async (): Promise<HTMLElement> => {
    await act(async () => root.unmount())
    const { default: FrageHost } = await import('../src/renderer/src/components/ui/Frage')
    root = createRoot($('#root')!)
    await tut(() => { root.render(<><FeldZeile f={ort.feld} /><FrageHost /></>) })
    return $('[role="switch"], input[type="checkbox"]')!
  }
  it('steht bei den Chats und ist mit „Papierkorb“ zu finden', () => {
    expect([ort.seite.id, ort.abschnitt.id, ort.erweitert]).toEqual(['allgemein', 'chats', false])
    expect(suchen('papierkorb').map((o) => o.feld)).toContain(ort.feld)
  })
  it('liegt nichts da, wird beim Ausschalten nicht gefragt', async () => {
    await klick(await schalter(), 10)
    expect(an()).toBe(false)
    expect($('.dialog')).toBeNull()
  })
  it('Ausschalten fragt nach den vorhandenen: „Behalten“ lässt sie liegen', async () => {
    await tut(() => trashSessionWithUndo(a)); await tut(() => trashSessionWithUndo(b))
    await klick(await schalter(), 10)
    expect($('.dialog')!.textContent).toContain('2 gelöschte Chats jetzt endgültig löschen?')
    expect(document.activeElement?.textContent).toBe('Behalten') // ein Enter zu viel löscht nichts
    await klick(knopf('Behalten'), 5)
    expect(an()).toBe(false)
    expect(await api.trashList()).toHaveLength(2)
  })
  it('„Jetzt löschen“ löscht sie; danach ist Gelöschtes nach der Rückgängig-Frist weg', async () => {
    await tut(() => trashSessionWithUndo(a))
    await klick(await schalter(), 10)
    await klick(knopf('Jetzt löschen'), 10)
    expect(await api.trashList()).toEqual([])
    expect(hinweise().at(-1)).toBe('Endgültig gelöscht.')
    await tut(() => trashSessionWithUndo(b))
    expect(await api.trashList()).toEqual([])
    expect((await api.restore(b)).id).toBe(b)
  })
  it('ließ sich das Ausschalten nicht speichern, fragt Forge nicht nach dem Löschen', async () => {
    await tut(() => trashSessionWithUndo(a))
    const el = await schalter()
    vi.spyOn(getApi().settings, 'set').mockRejectedValueOnce(new Error('Platte voll'))
    await klick(el, 10)
    expect(an()).toBe(true)
    expect($('.dialog')).toBeNull()
    expect(await api.trashList()).toHaveLength(1)
  })
  it('Einschalten fragt nichts', async () => {
    await tut(() => setStateForTests({ settings: { ...getState().settings, ui: { ...getState().settings.ui, keepDeletedChats: false } } }))
    await klick(await schalter(), 10)
    expect(an()).toBe(true)
    expect($('.dialog')).toBeNull()
  })
})
