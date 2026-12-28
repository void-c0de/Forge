// @vitest-environment happy-dom
// Welle 74, Teil „Liste“: neue Chats in der linken Leiste bedienen - ganze Oberflaeche mit der Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { openAdjacentChat, runShortcut } from '../src/renderer/src/state/actions'
import { getState, openSession, refreshSessions, send, setSessionFilter, setSessionMeta, setStateForTests, statsOrDefault } from '../src/renderer/src/state/store'
import { waehleProjekt } from '../src/renderer/src/state/ordner'
import { pathStyleKey } from '../src/core/platform'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const A = 'C:\\Erfunden\\wetter', B = 'C:\\Erfunden\\notizen'
let root: Root
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = (f: () => unknown): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, 5)) })
const klick = (e: Element | null): Promise<void> => tut(() => e!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
const block = (cwd: string): HTMLElement => $(`.sb-proj[data-k="p${pathStyleKey(cwd).replace(/\\/g, '\\\\')}"]`)!
const plus = (cwd: string): HTMLElement => block(cwd).querySelector<HTMLElement>('.hpl')!
const koepfe = (): string[] => [...document.querySelectorAll('.sb-list .pj-name')].map((e) => e.textContent!)
const chats = (cwd: string): string[] => [...block(cwd).querySelectorAll('.sb-item-title')].map((e) => e.textContent!)
const offen = (): string | undefined => $('.sb-item.active .sb-item-title')?.textContent ?? undefined
const feld = (): HTMLTextAreaElement => $('.composer textarea') as HTMLTextAreaElement
const tippe = (t: string): Promise<void> => tut(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(feld(), t); feld().dispatchEvent(new Event('input', { bubbles: true })) })
const menue = async (e: Element, eintrag: string): Promise<void> => {
  await tut(() => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 })))
  await klick([...document.querySelectorAll('[role^="menuitem"]')].find((x) => x.textContent!.includes(eintrag))!)
}
const ids: Record<string, string> = {}

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  const api = getApi()
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  for (const p of await api.projects.list()) await api.projects.delete!({ cwd: p, chats: 'move' })
  const st = await api.settings.get(); st.ui.pinnedProjects = []; await api.settings.set(st)
  setStateForTests({ entwuerfe: [], entwurf: null, drafts: {}, projekteZu: [], projekteGanz: [], session: null, draftCwd: null, activeRunId: null, runs: [] })
  for (const [cwd, titel] of [['', 'Loser Chat'], [B, 'Suche ohne Umlaute'], [A, 'Diagramm'], [A, 'Zeitumstellung']] as const) {
    const s = await api.sessions.create({ cwd, mode: 'auto' })
    await api.sessions.rename(s.id, titel)
    ids[titel] = s.id
    await new Promise((r) => setTimeout(r, 2))
  }
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.sb-item.active')) throw new Error('lädt noch') })
})
afterEach(async () => {
  for (const r of await getApi().runs.list()) if (r.status === 'running' || r.status === 'queued') await getApi().runs.abort(r.runId)
  await act(async () => { setSessionFilter(''); root.unmount() })
})

describe('Neuer Chat in der Leiste', () => {
  it('„Neuer Chat“ = ohne Projekt, Zeile steht sofort oben; noch einmal legt keine zweite an', async () => {
    expect(koepfe()).toEqual(['wetter', 'notizen', 'Ohne Projekt'])
    await klick($('.sb-new'))
    expect(koepfe()).toEqual(['Ohne Projekt', 'wetter', 'notizen'])
    expect(chats('')).toEqual(['Neuer Chat', 'Loser Chat'])
    expect(offen()).toBe('Neuer Chat')
    await tut(() => openSession(ids['Diagramm']!))
    expect(chats('')).toEqual(['Neuer Chat', 'Loser Chat']) // bleibt stehen
    expect(koepfe()[0]).toBe('Ohne Projekt') // und Oeffnen verschiebt nichts
    await tut(() => runShortcut('newChat'))
    expect(chats('')).toEqual(['Neuer Chat', 'Loser Chat'])
    expect(offen()).toBe('Neuer Chat')
    expect((await getApi().sessions.list())).toHaveLength(4) // eine Datei gibt es erst nach dem Senden
  })
  it('„+“ am Projekt: klappt auf, rückt nach oben, der Chat bleibt nach dem Senden in diesem Projekt', async () => {
    await klick(block(B).querySelector('.pj'))
    expect(block(B).querySelector('.klapp')!.className).not.toContain('auf')
    expect(plus(B).getAttribute('aria-label')).toBe('Neuer Chat in notizen')
    await klick(plus(B))
    expect(koepfe()).toEqual(['notizen', 'wetter', 'Ohne Projekt'])
    expect(block(B).querySelector('.klapp')!.className).toContain('auf')
    expect(chats(B)).toEqual(['Neuer Chat', 'Suche ohne Umlaute'])
    await tut(() => send('Baue einen Export als PDF'))
    expect(getState().session!.cwd).toBe(B)
    expect(chats(B)).toHaveLength(2)
    expect(chats(B)[1]).toBe('Suche ohne Umlaute')
    expect(offen()).toBe(chats(B)[0])
    expect(getState().entwuerfe).toEqual([])
    await tut(() => refreshSessions())
    expect(koepfe()[0]).toBe('notizen')
    // Senden in einem alten Chat holt ihn nach oben
    for (const r of await getApi().runs.list()) await getApi().runs.abort(r.runId)
    await tut(() => openSession(ids['Diagramm']!))
    expect(chats(A)).toEqual(['Zeitumstellung', 'Diagramm'])
    setStateForTests({ activeRunId: null })
    await tut(() => send('Noch etwas dazu'))
    expect(chats(A)).toEqual(['Diagramm', 'Zeitumstellung'])
    expect(koepfe()[0]).toBe('wetter')
  })
  it('getippter Text gehört zu seinem neuen Chat; die Projektleiste zieht ihn um; Entf nimmt ihn weg', async () => {
    await klick(plus(A)); await tippe('Text für wetter')
    await klick(plus(B)); expect(feld().value).toBe(''); await tippe('Text für notizen')
    await tut(() => openSession(ids['Diagramm']!)); expect(feld().value).toBe('')
    await klick(block(A).querySelector('.sb-item.entwurf')); expect(feld().value).toBe('Text für wetter')
    expect(koepfe()[0]).toBe('notizen') // anklicken ordnet nicht um
    await tut(() => waehleProjekt(null))
    expect(chats('')).toEqual(['Neuer Chat', 'Loser Chat'])
    expect(chats(A)).toEqual(['Zeitumstellung', 'Diagramm'])
    expect(feld().value).toBe('Text für wetter')
    await tut(() => $('.sb-item.entwurf.active')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })))
    expect(chats('')).toEqual(['Loser Chat'])
    expect(getState().session).toBeNull()
    expect(chats(B)[0]).toBe('Neuer Chat') // der andere bleibt
  })
  it('auf dem Startbild getippt, ohne „Neuer Chat“: der Text ist beim Zurückkommen noch da', async () => {
    await tut(() => setStateForTests({ session: null, draftCwd: null, entwurf: null }))
    await tippe('H'); await tippe('Halb fertig')
    expect(feld().value).toBe('Halb fertig')
    await act(async () => { await new Promise((r) => setTimeout(r, 350)) }) // Tipp-Pause: ab jetzt steht die Zeile da
    expect(chats('')[0]).toBe('Neuer Chat')
    expect(feld().value).toBe('Halb fertig')
    await tut(() => openSession(ids['Diagramm']!))
    await klick($('.sb-new'))
    expect(feld().value).toBe('Halb fertig')
    // ganz schnell: getippt und sofort „Neuer Chat“ - der Text kommt mit, keine zweite Zeile
    await tut(() => setStateForTests({ session: null, draftCwd: null, entwurf: null, entwuerfe: [], drafts: {} }))
    await tippe('Schnell'); await klick($('.sb-new'))
    expect(feld().value).toBe('Schnell')
    expect(chats('')).toEqual(['Neuer Chat', 'Loser Chat'])
  })
  it('ein leerer Chat vom Handy am selben Ort: nur eine Zeile, beim Senden wird er weiterbenutzt', async () => {
    const vomHandy = await getApi().sessions.create({ cwd: A, mode: 'auto' })
    await tut(() => refreshSessions())
    expect(chats(A)[0]).toBe('Neuer Chat')
    await klick(plus(A))
    expect(chats(A).filter((t) => t === 'Neuer Chat')).toHaveLength(1)
    await tut(() => send('Zeig mir den Verlauf'))
    expect(getState().session!.id).toBe(vomHandy.id)
  })
  it('Hinweis „sehr lang“: „Neuer Chat“ bleibt in dem Projekt, in dem der Chat steht (nicht in seinem Arbeitsordner)', async () => {
    const lang = async (): Promise<void> => {
      const s = getState().session!
      await tut(() => setStateForTests({ toasts: [], session: { ...s, stats: { ...statsOrDefault(s.stats), usedTokens: 9_000_000 } } }))
      await klick([...document.querySelectorAll('.toast-action')].find((x) => x.textContent === 'Neuer Chat')!)
    }
    await tut(() => openSession(ids['Suche ohne Umlaute']!)) // arbeitet in B
    await tut(() => setSessionMeta(ids['Suche ohne Umlaute']!, { project: A }))
    await lang()
    expect(chats(A)[0]).toBe('Neuer Chat')
    expect(offen()).toBe('Neuer Chat')
    expect(getState().draftCwd).toBe(A)
    // lose, obwohl er in einem Ordner arbeitet: der neue ist auch ohne Projekt
    await tut(() => openSession(ids['Suche ohne Umlaute']!))
    await tut(() => setSessionMeta(ids['Suche ohne Umlaute']!, { project: '' }))
    await lang()
    expect(chats('')[0]).toBe('Neuer Chat')
    expect(getState().draftCwd).toBeNull()
  })
  it('steht noch etwas im Suchfeld, leert es sich: Die neue Zeile ist sofort da, auch nach dem Senden', async () => {
    const suchfeld = (): HTMLInputElement => $('input[aria-label="Chats durchsuchen"]') as HTMLInputElement
    await tut(() => setSessionFilter('Diagramm'))
    expect(koepfe()).toEqual(['wetter'])
    await klick($('.sb-new'))
    expect(suchfeld().value).toBe('')
    expect(chats('')).toEqual(['Neuer Chat', 'Loser Chat'])
    await tut(() => setSessionFilter('Diagramm'))
    await klick(plus(A))
    expect(suchfeld().value).toBe('')
    expect(chats(A)[0]).toBe('Neuer Chat')
    // auf dem Startbild getippt, waehrend gesucht wird
    await tut(() => { setStateForTests({ session: null, draftCwd: null, entwurf: null, entwuerfe: [], drafts: {} }); setSessionFilter('Diagramm') })
    await tippe('Etwas Neues')
    await act(async () => { await new Promise((r) => setTimeout(r, 350)) })
    expect(suchfeld().value).toBe('')
    expect(chats('')[0]).toBe('Neuer Chat')
  })
})

describe('Projekte ordnen', () => {
  it('Oben anheften und Lösen im Menü; Ziehen heftet an', async () => {
    await menue(block(B).querySelector('.pj')!, 'Oben anheften')
    expect(koepfe()).toEqual(['notizen', 'wetter', 'Ohne Projekt'])
    await klick($('.sb-new'))
    expect(koepfe()).toEqual(['notizen', 'Ohne Projekt', 'wetter'])
    await menue(block(B).querySelector('.pj')!, 'Lösen')
    expect(koepfe()).toEqual(['Ohne Projekt', 'wetter', 'notizen'])
    const daten = { types: ['text/forge-projekt'], effectAllowed: '', dropEffect: '', setData: () => undefined, getData: () => '' }
    const zieh = (e: Element, art: string): Promise<void> => tut(() => e.dispatchEvent(Object.assign(new Event(art, { bubbles: true, cancelable: true }), { dataTransfer: daten, clientY: 5 })))
    await zieh(block(B).querySelector('.pj')!, 'dragstart'); await zieh(block(''), 'dragover'); await zieh(block(''), 'drop')
    expect(getState().settings.ui.pinnedProjects).toEqual([B])
    expect(koepfe()[0]).toBe('notizen')
  })
  it('„Mehr (n)“ zieht auf und wieder ein; Chat darüber/darunter folgt dem, was dasteht', async () => {
    const viele = Array.from({ length: 12 }, (_, i) => ({ id: `v${i}`, title: `Erfunden ${i}`, cwd: A, updatedAt: 1, createdAt: 1, lastUserAt: 9e12 - i, messageCount: 1 }))
    // Auch ein spaeteres Neuladen der Liste kennt die erfundenen Chats (sonst haengt der Test davon ab, wann es kommt)
    const liste = getApi().sessions.list
    getApi().sessions.list = async () => [...(await liste()), ...viele]
    await tut(() => setStateForTests({ sessions: [...getState().sessions, ...viele] }))
    expect(chats(A)).toHaveLength(9) // acht und der offene („Zeitumstellung“)
    const mehr = (): HTMLElement => block(A).querySelector<HTMLElement>('.sb-mehr')!
    expect(mehr().textContent).toBe('Mehr (5)')
    const geoeffnet: string[] = []
    const echt = getApi().sessions.get
    getApi().sessions.get = async (id) => { geoeffnet.push(id); return echt(ids['Zeitumstellung']!) } // erfundene Zeilen haben keine Datei
    try {
      await tut(() => { openAdjacentChat(-1) })
      expect(geoeffnet).toEqual(['v7'])
      await klick(mehr())
      expect(chats(A)).toHaveLength(14)
      expect(mehr().textContent).toBe('Weniger')
      await tut(() => { openAdjacentChat(-1) })
      expect(geoeffnet.at(-1)).toBe('v11')
      await klick(mehr())
      expect(mehr().textContent).toBe('Mehr (5)')
    } finally { getApi().sessions.get = echt; getApi().sessions.list = liste }
  })
})
