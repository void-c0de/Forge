// @vitest-environment happy-dom
// Umbau, Teil "Gedächtnis": Gliederung und Tempo mit 5.000 Eintraegen, bearbeiten, Geltung, vergessen mit "Rückgängig", Tastatur, Regeln,
// Quellen; Hauptprozess: Herkunft, mehrere auf einmal, FORGE.md je Projekt; Modell beim Start laden. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { getApi } from '../src/renderer/src/state/api'
import { getState, openMemory, openSettings, setStateForTests } from '../src/renderer/src/state/store'
import Gedaechtnis from '../src/renderer/src/components/gedaechtnis/Gedaechtnis'
import FrageHost from '../src/renderer/src/components/ui/Frage'
import { ausschnitt, gliedern, istNeu } from '../src/renderer/src/components/gedaechtnis/daten'
import { MemoryStore } from '../src/core/memory/store'
import { benutzerZeilen } from '../src/core/memory/uebersicht'
import { readProjectRules, writeProjectRules } from '../src/main/rules'
import { ladeModellBeimStart, type ModellStartDeps } from '../src/main/modell-start'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { MemoryPoint, ServerStatus } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const A = 'C:\\Erfunden\\wetter', B = 'C:\\Erfunden\\notizen'
const P = (id: string, o: Partial<MemoryPoint> = {}): MemoryPoint => ({ id, title: `Satz ${id}`, body: '', tags: ['regel'], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 0, ...o })
const VIELE = Array.from({ length: 5000 }, (_, i) => P(i.toString(16).padStart(8, '0'), { title: `Eintrag ${i} über ${i % 7 ? 'Zeitzonen' : 'Dateinamen'}`, body: 'Ein erfundener Text. '.repeat(6), project: i % 5 === 0 ? null : i % 2 ? A : B, uses: i % 3, tags: i % 4 ? ['fakt'] : ['compiler', 'fehler:x'] }))

describe('Gliederung', () => {
  const punkte = [
    P('1'), P('2', { project: B }), P('3', { project: 'c:/erfunden/wetter/', uses: 4, tags: ['compiler', 'fehler:zeit'] }), P('4', { project: A, tags: ['fakt'], title: 'Umlaute angleichen' }),
    P('5', { tags: ['importiert', 'datei:handbuch.txt', 'fakt'] }), P('6', { tags: ['importiert', 'datei:handbuch.txt', 'regel'], project: A }), P('7', { tags: ['importiert', 'link'] })
  ]
  it('Überall, dann Projekte in ihrer Reihenfolge, zuletzt Dateien mit einer Zeile je Datei', () => {
    const g = gliedern(punkte, { projekte: [A, B], gelernt: { 'D:\\Doku\\Handbuch.txt': { hash: 'x', learnedAt: 99, points: 2 } } })
    expect(g.gruppen.map((x) => [x.projekt, x.punkte.map((p) => p.id)])).toEqual([[null, ['1']], ['c:/erfunden/wetter/', ['3', '4']], [B, ['2']]])
    expect(g.dateien.map((d) => [d.name, d.punkte.length, d.pfad])).toEqual([['Handbuch.txt', 2, 'D:\\Doku\\Handbuch.txt'], ['ohne Dateinamen', 1, undefined]])
    expect(g.ausDateien).toBe(3)
  })
  it('Filter und Suche', () => {
    const ids = (o: Parameters<typeof gliedern>[1]): string[] => { const g = gliedern(punkte, o); return [...g.gruppen, ...g.dateien].flatMap((x) => x.punkte.map((p) => p.id)).sort() }
    expect(ids({ filter: 'Lösungen' })).toEqual(['3'])
    expect(ids({ filter: 'Regeln' })).toEqual(['1', '2', '6'])
    expect(ids({ filter: 'Nie benutzt' })).not.toContain('3')
    expect(ids({ q: 'umlaute ANGLEICHEN' })).toEqual(['4'])
    expect(istNeu(P('n', { createdAt: Date.now() }))).toBe(true)
    expect(istNeu(P('n', { createdAt: Date.now(), uses: 1 }))).toBe(false)
  })
  it('5.000 Einträge gliedern und durchsuchen dauert je Tastendruck nur Millisekunden', () => {
    gliedern(VIELE, { q: 'a' })
    // der schnellste von zehn Versuchen: misst die Rechnung, nicht die Auslastung des Testrechners
    const zeiten = Array.from({ length: 10 }, (_, i) => { const t = performance.now(); expect(gliedern(VIELE, { q: 'zeitz'.slice(0, 1 + (i % 5)) }).gruppen.length).toBeGreaterThan(0); return performance.now() - t })
    expect(Math.min(...zeiten)).toBeLessThan(40)
  })
  it('Ausschnitt einer langen Liste', () => {
    const oben = Array.from({ length: 1000 }, (_, i) => i * 36)
    expect(ausschnitt(oben, 0, 900)).toEqual([0, 26])
    expect(ausschnitt(oben, 3600, 4500)).toEqual([100, 126])
    expect(ausschnitt(oben, 999_999, 1_000_900)).toEqual([999, 999])
  })
})

describe('Die Seite', () => {
  let host: HTMLDivElement
  let root: Root
  const $ = <T extends Element = HTMLElement>(s: string): T => document.querySelector<T>(s)!
  const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
  const zeile = (t: string): HTMLElement => alle('.gz').find((z) => z.querySelector('.tt')!.textContent === t)!
  const knopf = (t: string): HTMLElement => alle('button').find((b) => b.textContent === t)!
  const tut = (fn: () => unknown): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, 5)) })
  const klick = (e: HTMLElement): Promise<void> => tut(() => e.click())
  const taste = (e: Element, key: string): Promise<void> => tut(() => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  const tippen = (e: HTMLInputElement | HTMLTextAreaElement, wert: string): Promise<void> => tut(() => { e.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')!.set!.call(e, wert); e.dispatchEvent(new Event('input', { bubbles: true })) })
  const start = async (liste: MemoryPoint[]): Promise<void> => {
    const da = await getApi().memory.list()
    await getApi().memory.delete(da.map((p) => p.id))
    await getApi().memory.restoreAll!(structuredClone(liste))
    setStateForTests({ memory: await getApi().memory.list(), projects: [A, B], memoryOpen: true, memoryFocus: null, toasts: [], settings: structuredClone(DEFAULT_SETTINGS) })
    await tut(() => root.render(<><Gedaechtnis /><FrageHost /></>))
  }
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
  afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); document.body.innerHTML = '' })

  it('zeichnet von 5.000 Einträgen nur den sichtbaren Teil', async () => {
    await start(VIELE)
    expect(alle('.gz').length).toBeGreaterThan(10)
    expect(alle('.gz').length).toBeLessThan(120)
    expect(parseFloat($('.gliste').style.height)).toBeGreaterThan(5000 * 36)
    expect(alle('.gg')[0]!.textContent).toBe('Überall1.000')
  })
  it('aufklappen, bearbeiten, Geltung ändern, vergessen und zurückholen', async () => {
    await start([P('aaaaaaa1', { title: 'Kurz antworten', body: 'Erst das Ergebnis.', uses: 12 }), P('aaaaaaa2', { title: 'Nur hier', project: A })])
    await klick(zeile('Kurz antworten'))
    expect($('.det .mk').textContent).toContain('Erst das Ergebnis.')
    expect($('.det .mk').textContent).toContain('12 Mal benutzt')
    await klick(knopf('Bearbeiten'))
    await tippen($<HTMLInputElement>('.ni2'), 'Knapp antworten'); await taste($('.ni2'), 'Enter')
    expect((await getApi().memory.list()).find((p) => p.id === 'aaaaaaa1')!.title).toBe('Knapp antworten')
    await klick($('.det .rolle'))
    await klick(alle('[role^="menuitem"]').find((m) => m.textContent!.includes('notizen'))!)
    expect(getState().memory.find((p) => p.id === 'aaaaaaa1')!.project).toBe(B)
    expect(alle('.gg').map((g) => g.textContent)).toEqual(['wetter1', 'notizen1'])
    await taste(zeile('Knapp antworten'), 'Delete')
    expect(zeile('Knapp antworten')).toBeUndefined()
    await tut(() => getState().toasts.at(-1)!.action!.run())
    expect(getState().memory.find((p) => p.id === 'aaaaaaa1')).toMatchObject({ title: 'Knapp antworten', uses: 12, project: B })
  })
  it('Stichwörter stehen auf der Karte und lassen sich ändern, Forges eigene Zeichen bleiben; „Verwandt“ führt zu höchstens drei Einträgen', async () => {
    await start([
      P('aaaaaaa1', { title: 'Datum in Ortszeit', body: 'Nie mit UTC.', tags: ['regel', 'fehler:x1', 'datum', 'zeitzone'], links: ['aaaaaaa2', 'fehlt000', 'aaaaaaa3', 'aaaaaaa4', 'aaaaaaa5'] }),
      ...['2', '3', '4', '5'].map((n) => P(`aaaaaaa${n}`, { title: `Nachbar ${n}`, tags: ['regel'] }))
    ])
    await klick(zeile('Datum in Ortszeit'))
    expect(alle('.det .mst').map((e) => e.textContent)).toEqual(['Stichwörter: datum, zeitzone', 'Verwandt:Nachbar 2Nachbar 3Nachbar 4'])
    await klick(knopf('Bearbeiten'))
    expect($<HTMLInputElement>('.nst').value).toBe('datum, zeitzone')
    await tippen($<HTMLInputElement>('.nst'), 'Sommerzeit, regel, datum'); await taste($('.nst'), 'Enter')
    expect((await getApi().memory.list()).find((p) => p.id === 'aaaaaaa1')!.tags).toEqual(['regel', 'fehler:x1', 'sommerzeit', 'datum'])
    await klick(alle('.det .mst .rolle')[1]!)
    expect(alle('.det')).toHaveLength(2)
    expect(zeile('Nachbar 3')!.getAttribute('aria-expanded')).toBe('true')
    expect(alle('.det .mst')).toHaveLength(2) // ohne beides keine leere Zeile
  })
  it('Tastatur: Pfeile wandern, F2 bearbeitet, Rechtsklick zeigt dieselben Wege', async () => {
    await start([P('aaaaaaa1'), P('aaaaaaa2'), P('aaaaaaa3')])
    expect(alle('.gz').map((z) => z.tabIndex)).toEqual([0, -1, -1])
    const erste = alle('.gz')[0]!
    await tut(() => erste.focus()); await taste(erste, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.key).toBe(alle('.gz')[1]!.dataset.key)
    await taste(document.activeElement!, 'End')
    expect(alle('.gz').at(-1)).toBe(document.activeElement)
    await taste(document.activeElement!, 'F2')
    expect($<HTMLInputElement>('.ni2')).toBeTruthy()
    await taste($('.ni2'), 'Escape')
    expect(document.querySelector('.ni2')).toBeNull()
    await tut(() => alle('.gz')[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })))
    expect(alle('[role^="menuitem"]').map((m) => m.querySelector('.mi-label')?.textContent)).toEqual(['Gilt für', 'Bearbeiten', 'Kopieren', 'Vergessen'])
  })
  it('„Etwas merken“ gilt überall, ist eine Regel und steht gleich aufgeklappt da', async () => {
    await start([P('aaaaaaa1', { project: A })])
    await tippen($<HTMLInputElement>('.gn input'), 'Schreibe Kommentare auf Deutsch')
    await tut(() => $('.gn').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    const neu = getState().memory.find((p) => p.title === 'Schreibe Kommentare auf Deutsch')!
    expect(neu).toMatchObject({ project: null, tags: ['regel'] })
    expect(benutzerZeilen([neu], A)).toEqual(['Schreibe Kommentare auf Deutsch']) // steht wirklich im Überblick jedes neuen Chats
    expect(zeile(neu.title).getAttribute('aria-expanded')).toBe('true')
    expect(zeile(neu.title).querySelector('.r')!.textContent).toBe('neu')
  })
  it('Dateien: eine Zeile, die ersten Sätze, alle zeigen, alle vergessen mit „Rückgängig“', async () => {
    await start([P('aaaaaaa1'), ...Array.from({ length: 40 }, (_, i) => P(`b${String(i).padStart(7, '0')}`, { title: `Aus der Datei ${i}`, tags: ['importiert', 'datei:handbuch.txt'] }))])
    expect(alle('.gz').length).toBe(2)
    await klick(zeile('handbuch.txt'))
    expect($('.det').textContent).toContain('… 37 weitere')
    await klick(knopf('Alle zeigen'))
    expect(alle('.gz.drin')[0]!.textContent).toContain('Aus der Datei 0')
    await klick(knopf('Alle vergessen'))
    expect(getState().memory.length).toBe(1)
    await tut(() => getState().toasts.at(-1)!.action!.run())
    expect(getState().memory.length).toBe(41)
  })
  it('Sprung aus dem Chat: openMemory(id) klappt genau diesen Eintrag auf, auch in einer Datei; Einstellungen und Gedächtnis schließen einander', async () => {
    await start([P('aaaaaaa1'), P('b0000001', { title: 'Aus der Datei', tags: ['importiert', 'datei:x.md'] })])
    await tut(() => openMemory('b0000001'))
    expect(zeile('Aus der Datei').getAttribute('aria-expanded')).toBe('true')
    openSettings(true); expect([getState().settingsOpen, getState().memoryOpen]).toEqual([true, false])
    openMemory(); expect([getState().settingsOpen, getState().memoryOpen]).toEqual([false, true])
  })
  it('Regeln: an Ort und Stelle, gespeichert beim Verlassen; Quellen: Stand, neu einlesen, entfernen mit „Rückgängig“; Skills mit Token', async () => {
    await start([P('aaaaaaa1')])
    await klick($('[data-tab="regeln"]'))
    const feld = $<HTMLTextAreaElement>('textarea[aria-label="Regeln: Überall"]')
    await tippen(feld, '- Nie git push.')
    await tut(() => feld.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect((await getApi().rules!.getGlobal()).content).toBe('- Nie git push.')
    expect($('.gg').textContent).toContain('Gespeichert')
    await klick($('[data-tab="quellen"]'))
    const n = getState().knowledge.length
    expect(n).toBeGreaterThan(0)
    await klick(alle('.gz')[0]!)
    expect($('.det').textContent).toContain('Größe')
    await klick(knopf('Entfernen'))
    expect(getState().knowledge.length).toBe(n - 1)
    await tut(() => getState().toasts.at(-1)!.action!.run())
    await vi.waitFor(() => expect(getState().knowledge.length).toBe(n))
    await vi.waitFor(() => expect(alle('.gz .r').some((r) => /Token$/.test(r.textContent!))).toBe(true))
  })
})

describe('Hauptprozess', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'forge-w74-g-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it('Herkunft: nur beim ersten Mal, alte Dateien ohne dieses Feld bleiben lesbar', () => {
    const s = new MemoryStore(() => dir)
    const p = s.remember({ title: 'Erfunden', body: 'x', tags: ['regel'] })
    expect(s.noteOrigin(p.id, 'chat-1')?.sessionId).toBe('chat-1')
    expect(s.noteOrigin(p.id, 'chat-2')).toBeNull()
    const neu = new MemoryStore(() => dir)
    expect(neu.get(p.id)).toMatchObject({ sessionId: 'chat-1', title: 'Erfunden', tags: ['regel'], uses: 0 })
  })
  it('Stichwörter ändern: klein geschrieben, ohne Dubletten, auch auf der Platte; ohne Angabe bleiben sie', () => {
    const s = new MemoryStore(() => dir)
    const p = s.remember({ title: 'Datum', body: 'x', tags: ['regel', 'alt'] })
    expect(s.update(p.id, { title: 'Datum neu' })!.tags).toEqual(['regel', 'alt'])
    s.update(p.id, { tags: ['regel', ' Neu ', 'neu', ''] })
    expect(new MemoryStore(() => dir).get(p.id)!.tags).toEqual(['regel', 'neu'])
  })
  it('viele auf einmal vergessen und unverändert zurückholen, ohne je Eintrag zu schreiben', () => {
    const s = new MemoryStore(() => dir)
    const alle = Array.from({ length: 30 }, (_, i) => s.remember({ title: `Punkt${i} gemeinsam`, body: `Text ${i}` })).map((p) => structuredClone(s.get(p.id)!))
    let meldungen = 0
    s.onChange = () => { meldungen++ }
    s.deleteMany(alle.slice(0, 20).map((p) => p.id))
    expect([s.list().length, readdirSync(dir).filter((f) => f.endsWith('.md')).length, meldungen]).toEqual([10, 10, 1])
    expect(s.list().every((p) => p.links.every((l) => s.get(l)))).toBe(true)
    s.restoreMany(alle.slice(0, 20))
    expect([s.list().length, meldungen]).toEqual([30, 2])
    for (const p of alle.slice(0, 20)) expect(s.get(p.id)).toMatchObject({ title: p.title, body: p.body, createdAt: p.createdAt, uses: p.uses })
  })
  it('FORGE.md eines Projekts: lesen, schreiben, nichts überschreiben, was sich inzwischen geändert hat', () => {
    expect(readProjectRules(dir)).toMatchObject({ exists: false, content: '' })
    expect(writeProjectRules(dir, '', '')).toMatchObject({ exists: false }) // leer legt keine Datei an
    expect(writeProjectRules(dir, '# Regel\r\n- eins', '').content).toBe('# Regel\n- eins')
    writeFileSync(join(dir, 'FORGE.md'), '# Regel\n- eins\n- gelernt\n')
    expect(() => writeProjectRules(dir, '# neu', '# Regel\n- eins')).toThrow(/inzwischen geändert/)
    expect(readFileSync(join(dir, 'FORGE.md'), 'utf8')).toContain('gelernt')
    expect(() => readProjectRules(join(dir, 'gibtesnicht'))).toThrow(/nicht erreichbar/)
  })
  it('Modell beim Start laden: nur mit Einstellung, nie neben einem anderen Server, nie während eines Auftrags', async () => {
    const st = (o: Partial<ServerStatus>): ServerStatus => ({ state: 'stopped', managedByForge: false, pid: null, baseUrl: '', logPath: null, startedAt: null, ...o }) as ServerStatus
    const lauf = async (o: { an?: boolean; auto?: boolean; status?: ServerStatus; busy?: boolean }): Promise<[string, number, string[]]> => {
      let starts = 0; const urls: string[] = []
      const s = structuredClone(DEFAULT_SETTINGS); s.server.loadOnStart = o.an ?? true; s.server.autoStart = o.auto ?? true
      const d: ModellStartDeps = { settings: () => s, status: async () => o.status ?? st({}), start: async () => { starts++; return { ok: true, status: st({ state: 'running' }) } }, busy: () => !!o.busy, fetch: (async (u: string) => { urls.push(u); return { ok: true } }) as unknown as typeof fetch }
      return [await ladeModellBeimStart(d), starts, urls]
    }
    expect(await lauf({ an: false })).toEqual(['aus', 0, []])
    expect(await lauf({ busy: true })).toEqual(['beschaeftigt', 0, []])
    expect(await lauf({ status: st({ otherModelProcesses: ['llama-server'] }) })).toEqual(['fremd', 0, []])
    expect(await lauf({ auto: false })).toEqual(['kein-server', 0, []])
    const [r, starts, urls] = await lauf({})
    expect([r, starts]).toEqual(['geladen', 1])
    expect(urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:8080\/upstream\/[^/]+\/health$/)
    expect((await lauf({ status: st({ state: 'foreign' }) }))[1]).toBe(0)
  })
})
