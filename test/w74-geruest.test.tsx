// @vitest-environment happy-dom
// Umbau, Teil "Gerüst": linke Leiste, Kopf, Seitenfenster, Größen, Schreibmarke, Esc-Reihenfolge. Echtes DOM, Mock-API, nur erfundene Daten.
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
import type { RunSummary, SessionSummary } from '../src/core/types'
import { chatTitel, zweigTitel } from '../src/renderer/src/lib/history'
import { laeuftNebenher, leiste, neueAuswahl, reihenfolge } from '../src/renderer/src/lib/leiste'
import { fensterArt } from '../src/renderer/src/lib/fenster'
import { serverZeile } from '../src/renderer/src/components/ServerZeile'
import { ZIEH_CHAT, chatTip } from '../src/renderer/src/components/SessionItem'
import { closeFile, closePanel, closeTab, getState, newSession, openFile, openPanel, openSession, refreshSessions, revealInTree, setStateForTests, togglePanel, toggleSidePanel, toggleTree } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const NOW = Date.now()
const S = (id: string, cwd: string, ago: number, x: Partial<SessionSummary> = {}): SessionSummary =>
  ({ id, title: id, cwd, updatedAt: NOW - ago, createdAt: NOW - ago, messageCount: 1, ...x }) as SessionSummary
const R = (sessionId: string, status: RunSummary['status'] = 'running'): RunSummary => ({ runId: `r-${sessionId}`, sessionId, title: '', status, startedAt: NOW, verifyGreen: false })
const A = 'C:\\Erfunden\\wetter', B = 'C:\\Erfunden\\notizen'

describe('Linke Leiste: Reihenfolge', () => {
  it('Projekte nach ihrem neuesten Chat; Angeheftete oben in ihrem Projekt, Abzweige unter ihrem Chat', () => {
    const l = leiste({
      projects: [A, B], runs: [R('b1')],
      sessions: [S('a1', A, 10), S('a2', A, 20), S('alt', A, 900, { pinned: true }), S('zweig', A, 5, { parentId: 'a2' }), S('enkel', A, 1, { parentId: 'zweig' }), S('b1', B, 30), S('frei', 'C:\\x', 40, { noFolder: true }), S('weg', A, 1, { archived: true })]
    })
    expect(l.gruppen.map((g) => g.name)).toEqual(['wetter', 'notizen', 'Ohne Projekt'])
    expect(l.gruppen[0].chats.map((c) => c.item.summary.id)).toEqual(['alt', 'a2', 'a1'])
    expect(l.gruppen[0].chats[1].zweige.map((z) => z.summary.id)).toEqual(['enkel', 'zweig'])
    expect(l.gruppen[0].chats[0].item.summary.pinned).toBe(true)
    expect(l.gruppen.map((g) => [g.zahl, g.laeuft])).toEqual([[5, false], [1, true], [1, false]])
    expect(l.archiv.map((i) => i.summary.id)).toEqual(['weg'])
    expect(reihenfolge(l, { zu: (cwd) => cwd === A })).toEqual(['b1', 'frei'])
  })
  it('Abzweig ohne seinen Chat (gelöscht oder verschoben) bleibt eine eigene Zeile, auch bei Ringen', () => {
    const l = leiste({ projects: [A], runs: [], sessions: [S('z', A, 1, { parentId: 'fehlt' }), S('x', A, 2, { parentId: 'y' }), S('y', A, 3, { parentId: 'x' })] })
    expect(reihenfolge(l).sort()).toEqual(['x', 'y', 'z'])
  })
  it('Auswahl: Strg nimmt dazu und weg, Umschalt den ganzen Bereich', () => {
    const o = ['a', 'b', 'c', 'd']
    const eins = neueAuswahl(new Set(), o, 'a', 'c', { strg: true, umschalt: false })
    expect([...eins].sort()).toEqual(['a', 'c']) // der offene Chat gehoert dazu
    expect([...neueAuswahl(eins, o, 'c', 'a', { strg: true, umschalt: false })]).toEqual(['c'])
    expect([...neueAuswahl(new Set(), o, 'd', 'b', { strg: false, umschalt: true })]).toEqual(['b', 'c', 'd'])
    expect(neueAuswahl(eins, o, 'a', 'b', { strg: false, umschalt: false }).size).toBe(0)
  })
  it('alte Titel mit internem Hinweis werden sauber gezeigt', () => {
    expect(chatTitel('Regex fürs Datum [Harness] Erkannte Stichwörter: Absicht')).toBe('Regex fürs Datum')
    expect(chatTitel('[Harness] Kontext für diesen Lauf')).toBe('Kontext für diesen Lauf')
    expect(chatTitel('[Harness]')).toBe('Neuer Chat')
    expect(chatTitel(undefined)).toBe('Neuer Chat')
    expect(chatTitel('Neue Unterhaltung')).toBe('Neuer Chat')
    // Kopie beim Zurückspulen, Abzweig: der alte Name steht auch mit Zusatz nirgends
    expect(chatTitel('Neue Unterhaltung (vor dem Zurückspulen)')).toBe('Neuer Chat (vor dem Zurückspulen)')
    expect(chatTitel('Neue Unterhaltung (Abzweig)')).toBe('Neuer Chat (Abzweig)')
    expect(zweigTitel('Neue Unterhaltung (vor dem Zurückspulen)', 'Neue Unterhaltung')).toBe('Vor dem Zurückspulen')
    expect(chatTitel('Neue Unterhaltung mit dem Kunden')).toBe('Neue Unterhaltung mit dem Kunden') // so hat ihn der Benutzer genannt
  })
  it('wechselt der Stand eines Chats, bleiben alle anderen Zeilen dieselben Objekte (React zeichnet nur eine neu)', () => {
    const sessions = Array.from({ length: 300 }, (_, i) => S(`s${i}`, A, i, i % 50 === 0 ? { pinned: true } : {}))
    const alle = (runs: RunSummary[]): unknown[] => leiste({ projects: [A], runs, sessions }).gruppen.flatMap((g) => g.chats.map((c) => c.item))
    const vorher = alle([])
    const nachher = alle([R('s7')])
    expect(nachher.filter((x) => !vorher.includes(x))).toHaveLength(1)
  })
  it('ein Abzweig zeigt unter seinem Chat nur, was ihn unterscheidet', () => {
    expect(zweigTitel('Suche nach Umlauten (vor dem Zurückspulen)', 'Suche nach Umlauten')).toBe('Vor dem Zurückspulen')
    expect(zweigTitel('Ganz anders', 'Suche')).toBe('Ganz anders')
    expect(zweigTitel('Suche', 'Suche')).toBe('Suche')
  })
  it('läuft nebenher: Hintergrund-Aufträge und Läufe anderer Chats, nie der offene und keiner doppelt', () => {
    const t = { id: 'r-b1', sessionId: 'b1', cwd: B, prompt: 'x', title: 'Aufräumen', status: 'running' as const, startedAt: NOW, step: 'Liest', sandboxed: false }
    expect(laeuftNebenher([t, { ...t, id: 'fertig', status: 'done' }], [R('offen'), R('b1'), R('c'), R('d', 'success')], 'offen').map((n) => n.id)).toEqual(['r-b1', 'r-c'])
  })
  it('Server-Zeile nur, wenn etwas nicht stimmt; ein von außen gestarteter Server, der antwortet, ist in Ordnung', () => {
    const st = { state: 'running', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null } as const
    expect(serverZeile(null, false)).toBeNull()
    expect(serverZeile(st, false)).toBeNull()
    expect(serverZeile({ ...st, state: 'foreign' }, false)).toBeNull()
    expect(serverZeile({ ...st, state: 'stopped' }, false)?.lage).toBe('aus')
    expect(serverZeile({ ...st, state: 'error' }, false)?.lage).toBe('fehler')
    expect(serverZeile(st, true)?.lage).toBe('startet')
  })
  it('Fensterstufen: ab 1180 schiebt das Seitenfenster, bis 820 wird die Leiste zur Schublade', () => {
    expect([1180, 1179, 821, 820].map(fensterArt)).toEqual(['breit', 'mittel', 'mittel', 'schmal'])
  })
})

let root: Root, host: HTMLElement
const breite = (b: number): void => { Object.defineProperty(window, 'innerWidth', { value: b, configurable: true, writable: true }) }
const warte = async (ms = 0): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, ms)) }) }
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const taste = async (el: Element, key: string, o: KeyboardEventInit = {}): Promise<void> => { await tut(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })) }); await warte() }
const klick = async (el: Element, o: MouseEventInit = {}): Promise<void> => {
  await tut(() => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...o })); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...o })) })
  await warte()
}
const rechts = async (el: Element): Promise<void> => { await tut(() => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 })) }); await warte() }
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const eintraege = (): string[] => [...document.querySelectorAll('[role^="menuitem"] .mi-label')].map((x) => x.firstChild!.textContent!)
const menuePunkt = (t: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent!.includes(t))!
const zeile = (id: string): HTMLElement => $(`.sb-item[data-id="${id}"]`)!
const tippe = async (i: HTMLInputElement, v: string): Promise<void> => {
  await tut(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })) })
}
const hinweis = (): string => getState().toasts.at(-1)?.text ?? ''

async function start(b = 1600): Promise<{ a: string; b: string; c: string }> {
  breite(b)
  const api = getApi()
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  // gleich benennen: Ein leerer neuer Chat je Ort wuerde sonst wiederbenutzt
  const neu = async (cwd: string, titel: string): Promise<{ id: string }> => { const s = await api.sessions.create({ cwd, mode: 'auto' }); await api.sessions.rename(s.id, titel); await new Promise((r) => setTimeout(r, 2)); return s }
  const a = await neu(A, 'Erster Chat'), x = await neu(A, 'Zweiter Chat'), c = await neu(B, 'Dritter Chat')
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(a.id))
  await warte()
  return { a: a.id, b: x.id, c: c.id }
}
beforeEach(async () => {
  localStorage.clear()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, panelLast: 'vorschau', extraTabs: [], tree: false, preview: null, memoryOpen: false, settingsOpen: false, toasts: [], projekteZu: [], drawerOpen: false, runs: [], bgTasks: [], activeRunId: null, serverStatus: null })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); document.body.innerHTML = '' })

describe('Linke Leiste: bedienen', () => {
  it('F2 benennt um, der alte Name ist schon markiert; Esc verwirft, Enter speichert', async () => {
    const { a } = await start()
    zeile(a).focus()
    await taste(zeile(a), 'F2')
    let i = zeile(a).querySelector('input')!
    expect(document.activeElement).toBe(i)
    expect([i.value, i.selectionStart, i.selectionEnd]).toEqual(['Erster Chat', 0, 'Erster Chat'.length])
    await tippe(i, 'Verworfen'); await taste(i, 'Escape')
    expect(zeile(a).textContent).toContain('Erster Chat')
    await taste(zeile(a), 'F2')
    i = zeile(a).querySelector('input')!
    await tippe(i, 'Neuer Name'); await taste(i, 'Enter')
    await vi.waitFor(() => expect(getState().sessions.find((s) => s.id === a)!.title).toBe('Neuer Name'))
    expect($('.top .ttl')!.textContent).toBe('Neuer Name')
  })
  it('Entf löscht ohne Nachfrage, „Rückgängig“ holt den Chat zurück und öffnet ihn wieder', async () => {
    const { a } = await start()
    await taste(zeile(a), 'Delete')
    await vi.waitFor(() => expect(getState().sessions.some((s) => s.id === a)).toBe(false))
    expect(getState().session).toBeNull()
    expect(getState().toasts.at(-1)!.text).not.toContain('Neue Unterhaltung')
    await tut(() => getState().toasts.at(-1)!.action!.run())
    await vi.waitFor(() => expect(getState().session?.id).toBe(a))
  })
  it('Rechtsklick: das Menü der Vorlage; Verschieben mit „Rückgängig“', async () => {
    const { a } = await start()
    await rechts(zeile(a))
    expect(eintraege()).toEqual(['Umbenennen', 'Titel neu finden', 'Verschieben nach …', 'Oben anheften', 'Exportieren', 'Weiteres', 'Löschen'])
    await klick(menuePunkt('Verschieben nach'))
    const ziele = eintraege().slice(7)
    expect(ziele).toEqual(expect.arrayContaining(['notizen', 'Ohne Projekt', 'Neues Projekt …']))
    expect(ziele).not.toContain('wetter') // dort steht er schon
    await klick(menuePunkt('notizen'))
    await vi.waitFor(() => expect(hinweis()).toBe('Nach „notizen“ verschoben'))
    expect(zeile(a).closest('[data-proj]')!.getAttribute('data-proj')).toBe(B)
    await tut(() => getState().toasts.at(-1)!.action!.run())
    await vi.waitFor(() => expect(zeile(a).closest('[data-proj]')!.getAttribute('data-proj')).toBe(A))
  })
  it('Mehrere: Strg-Klick wählt aus, das Menü gilt für alle, Entf löscht alle, ein „Rückgängig“ für alle; Esc hebt auf', async () => {
    const { a, b, c } = await start()
    await klick(zeile(c), { ctrlKey: true })
    expect(getState().session!.id).toBe(a) // auswaehlen oeffnet nichts
    expect(document.querySelectorAll('.sb-item.gewaehlt')).toHaveLength(2)
    await taste(zeile(c), 'Escape')
    expect(document.querySelectorAll('.sb-item.gewaehlt')).toHaveLength(0)
    await klick(zeile(b), { ctrlKey: true })
    await rechts(zeile(b))
    expect($('.mi-head')!.textContent).toBe('2 Chats ausgewählt')
    expect(eintraege()).not.toContain('Umbenennen')
    await klick(menuePunkt('2 Chats löschen'))
    await vi.waitFor(() => expect(getState().sessions.map((s) => s.id)).toEqual([c]))
    expect(hinweis()).toBe('2 Chats gelöscht')
    await tut(() => getState().toasts.at(-1)!.action!.run())
    await vi.waitFor(() => expect(getState().sessions).toHaveLength(3))
  })
  it('Ziehen auf ein Projekt verschiebt den Chat; das Ziel leuchtet, solange man darüber ist', async () => {
    const { a } = await start()
    const daten = new Map<string, string>()
    const dt = { effectAllowed: '', dropEffect: '', setData: (t: string, v: string) => daten.set(t, v), getData: (t: string) => daten.get(t) ?? '', get types() { return [...daten.keys()] } }
    const zieh = async (el: Element, typ: string): Promise<void> => { const e = new Event(typ, { bubbles: true, cancelable: true }); Object.assign(e, { dataTransfer: dt, clientY: 0 }); await tut(() => { el.dispatchEvent(e) }) }
    await zieh(zeile(a), 'dragstart')
    expect(JSON.parse(daten.get(ZIEH_CHAT)!)).toEqual([a])
    const ziel = $(`[data-proj="${CSS.escape(B)}"]`)!
    await zieh(ziel, 'dragover')
    expect(ziel.querySelector('.pj')!.className).toContain('drop')
    await zieh(ziel, 'drop')
    await vi.waitFor(() => expect(zeile(a).closest('[data-proj]')!.getAttribute('data-proj')).toBe(B))
    expect(ziel.querySelector('.pj')!.className).not.toContain('drop')
  })
  it('Projekt zuklappen: Zahl der Chats, gemerkt über einen Neustart; Punkt, wenn einer läuft', async () => {
    const { b } = await start()
    const kopf = (): HTMLElement => $(`[data-proj="${CSS.escape(A)}"] .pj`)!
    await klick(kopf())
    expect(kopf().getAttribute('aria-expanded')).toBe('false')
    expect(kopf().querySelector('.cz')!.textContent).toBe('2')
    expect(kopf().querySelector('.dot-live')).toBeNull()
    expect(JSON.parse(localStorage.getItem('forge.ui.projekteZu')!)).toEqual([A])
    await tut(() => setStateForTests({ runs: [R(b)] }))
    expect(kopf().querySelector('.dot-live')).not.toBeNull()
  })
  it('ein Klick auf einen Chat verlässt jede andere Seite, auch wenn es der offene ist', async () => {
    const { a } = await start()
    await tut(() => setStateForTests({ settingsOpen: true, memoryOpen: true, drawerOpen: true }))
    await klick(zeile(a))
    expect([getState().settingsOpen, getState().memoryOpen, getState().drawerOpen]).toEqual([false, false, false])
  })
  it('+/− steht nur beim offenen Chat, im Tooltip bei allen', async () => {
    const { a, b } = await start()
    await tut(() => setStateForTests({ sessions: getState().sessions.map((s) => ({ ...s, diff: { added: 39, removed: 13 } })) }))
    expect(zeile(a).querySelector('.plusminus')!.textContent).toContain('+39')
    expect(zeile(b).querySelector('.plusminus')).toBeNull()
    expect(chatTip({ summary: getState().sessions.find((x) => x.id === b)!, status: null, isFork: false }, Date.now())).toContain('Zweiter Chat\n+39 −13 · gerade eben')
  })
})

describe('Kopf', () => {
  it('Titel anklicken benennt um; Projektname öffnet den Dateibaum; „⋯“ hat höchstens sechs Einträge', async () => {
    const { a } = await start()
    await klick($('.top .ttl')!)
    const i = $('.top input') as HTMLInputElement
    expect([i.value, i.selectionEnd]).toEqual(['Erster Chat', 11])
    await tippe(i, 'Im Kopf umbenannt'); await taste(i, 'Enter')
    await vi.waitFor(() => expect(zeile(a).textContent).toContain('Im Kopf umbenannt'))
    await klick($('.top .ob')!)
    expect([getState().tree, getState().panel]).toEqual([true, 'vorschau'])
    expect($('.top .ob')!.getAttribute('aria-expanded')).toBe('true')
    await klick($('.tb-mehr')!)
    expect(eintraege().length).toBeLessThanOrEqual(6)
  })
  it('+/− und der Punkt mit Zahl erscheinen nur, wenn es etwas gibt, und öffnen ihren Reiter', async () => {
    const { a, b } = await start()
    await tut(() => setStateForTests({ bgTasks: [] })) // ohne den Beispiel-Server der Browser-Vorschau
    expect($('.tb[aria-label^="Änderungen"]')).toBeNull()
    expect($('.tb[aria-label^="Hintergrund"]')).toBeNull()
    await tut(() => setStateForTests({ runs: [R(b)], sessions: getState().sessions.map((s) => (s.id === a ? { ...s, diff: { added: 5, removed: 0 } } : s)) }))
    await klick($('.tb[aria-label^="Änderungen"]')!)
    expect(getState().panel).toBe('aenderungen')
    expect($('.tb[aria-label="Hintergrund, 1 läuft"]')).not.toBeNull()
    await klick($('.tb[aria-label^="Änderungen"]')!)
    expect(getState().panel).toBeNull()
  })
  it('Leisten-Knöpfe und Strg B / Strg J fahren die Leisten ein und aus', async () => {
    await start()
    expect($('.door')!.getAttribute('aria-label')).toBe('Chats einfahren')
    expect($('.door')!.getAttribute('title')).toBe('Chats einfahren (Strg B)')
    expect($('.sb-new .k')!.textContent).toBe('Strg N')
    await taste(document.body, 'b', { ctrlKey: true })
    expect($('.app')!.className).toContain('slim')
    expect($('.door')!.getAttribute('aria-label')).toBe('Chats ausfahren')
    await taste(document.body, 'j', { ctrlKey: true })
    expect(getState().panel).toBe('vorschau')
    expect($('.door.r')!.getAttribute('aria-label')).toBe('Seitenfenster einfahren')
    await taste(document.body, 'E', { ctrlKey: true, shiftKey: true })
    expect(getState().tree).toBe(true)
  })
})

describe('Seitenfenster', () => {
  it('Reiter: vier feste, Zusatz-Reiter erst nach dem Öffnen und wieder schließbar', async () => {
    await start()
    await tut(() => openPanel('analyse'))
    const reiter = (): string[] => [...document.querySelectorAll('.ts [role="tab"]')].map((x) => x.textContent!)
    expect(reiter()).toEqual(['Vorschau', 'Änderungen', 'Analyse', 'Hintergrund'])
    await tut(() => togglePanel('terminal'))
    expect(reiter()).toEqual(['Vorschau', 'Änderungen', 'Analyse', 'Hintergrund', 'Terminal'])
    await tut(() => closeTab('terminal'))
    expect(getState().panel).toBe('vorschau')
    expect(reiter()).toHaveLength(4)
  })
  it('Datei: öffnet im Seitenfenster, ✕ führt zum Reiter davor; Links im Chat und Listen gehen denselben Weg', async () => {
    await start()
    await tut(() => openPanel('changes')) // frueherer Name
    await tut(() => openFile('src/math.ts:3-4'))
    expect([getState().panel, getState().panelLast, getState().preview!.path]).toEqual(['datei', 'aenderungen', 'src/math.ts:3-4'])
    await vi.waitFor(() => { if (!$('.pan .datei .pf')) throw new Error('lädt') })
    await tut(() => closeFile())
    expect([getState().panel, getState().preview]).toEqual(['aenderungen', null])
  })
  it('eine offene Datei gehört zum Chat: ein anderer Chat zeigt wieder den Reiter davor', async () => {
    const { b } = await start()
    await tut(() => openPanel('analyse')); await tut(() => openFile('src/math.ts'))
    await tut(() => openSession(b))
    expect([getState().panel, getState().preview]).toEqual(['analyse', null])
  })
  it('Dateibaum fährt mit dem Fenster aus; revealInTree merkt sich die Datei; Strg J behält ihn', async () => {
    await start()
    await tut(() => toggleTree())
    expect([getState().tree, getState().panel]).toEqual([true, 'vorschau'])
    await tut(() => revealInTree('src/a.ts:9'))
    expect(getState().treeReveal!.path).toBe('src/a.ts')
    await tut(() => closePanel()); await tut(() => toggleSidePanel())
    expect(getState().tree).toBe(true)
    await tut(() => toggleTree())
    expect(getState().tree).toBe(false)
  })
  it('Platz neben dem Chat: nur wenn das Fenster offen ist und schiebt; ein geschlossenes rechnet nichts mehr', async () => {
    await start(1600)
    const platz = (): string => document.documentElement.style.getPropertyValue('--pan-w')
    expect(platz()).toBe('0px')
    await tut(() => openPanel('analyse'))
    expect(platz()).toBe('460px')
    expect($('.pan .icon-btn[aria-label="Seitenfenster schließen"]')).toBeNull()
    await tut(() => { breite(1100); window.dispatchEvent(new Event('resize')) })
    expect(platz()).toBe('0px')
    expect($('.pan .icon-btn[aria-label="Seitenfenster schließen"]')).not.toBeNull()
    // genau an der Grenze schiebt es schon
    await tut(() => { breite(1179); window.dispatchEvent(new Event('resize')) })
    expect([platz(), !!$('.pan.ueber')]).toEqual(['0px', true])
    await tut(() => { breite(1180); window.dispatchEvent(new Event('resize')) })
    expect([platz(), !!$('.pan.ueber')]).toEqual(['460px', false])
    await tut(() => closePanel()); await warte(260)
    expect($('.pan .pi')).toBeNull()
  })
  it('Esc: daneben bleibt es offen, über dem Chat schließt es; ein laufender Auftrag wird nie abgebrochen', async () => {
    const { a } = await start(1600)
    await tut(() => { openPanel('analyse'); setStateForTests({ activeRunId: 'r-x', runs: [R(a)] }) })
    await taste(document.body, 'Escape')
    expect(getState().panel).toBe('analyse')
    await tut(() => { breite(1000); window.dispatchEvent(new Event('resize')) })
    await taste(document.body, 'Escape')
    expect([getState().panel, getState().activeRunId]).toEqual([null, 'r-x'])
  })
  it('schmales Fenster: Strg B öffnet die Schublade, ein Klick daneben schließt sie, die gemerkte Leiste bleibt', async () => {
    await start(800)
    await taste(document.body, 'b', { ctrlKey: true })
    expect([getState().drawerOpen, getState().sidebarCollapsed]).toEqual([true, false])
    await klick($('.main-chat')!)
    expect(getState().drawerOpen).toBe(false)
  })
})

describe('Schreibmarke', () => {
  it('steht nach Start, neuem Chat und Chat-Wechsel im Eingabefeld, aber nie mitten im Umbenennen', async () => {
    const { a, b } = await start()
    const feld = (): Element | null => $('.composer textarea')
    await vi.waitFor(() => expect(document.activeElement).toBe(feld()))
    ;(document.activeElement as HTMLElement).blur()
    await tut(() => newSession()); await warte(5)
    expect(document.activeElement).toBe(feld())
    await klick(zeile(b)); await warte(5)
    expect(document.activeElement).toBe(feld())
    await taste(zeile(a), 'F2')
    await tut(() => openSession(b)); await warte(5)
    expect(document.activeElement).toBe(zeile(a).querySelector('input'))
    await tut(() => refreshSessions())
  })
})
