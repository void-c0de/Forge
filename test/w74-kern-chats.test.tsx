// @vitest-environment happy-dom
// Welle 74: (1) Loeschen, waehrend in dem Chat noch ein Auftrag laeuft: Hinweis mit „Stoppen und löschen“, danach wie sonst „Rückgängig“.
// (2) Forge startet mit dem Chat, der zuletzt offen war - nicht mit der Kopie vom Zurueckspulen. Ganze Oberflaeche, Mock-API, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { enqueue, getState, openSession, send, setStateForTests } from '../src/renderer/src/state/store'
import { trashChats } from '../src/renderer/src/state/chatliste'
import { startChat } from '../src/renderer/src/state/layout'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const ids: Record<string, string> = {}
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = (f: () => unknown, ms = 5): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const hinweise = (): string[] => getState().toasts.map((t) => t.text)
const knopf = (text: string): HTMLElement => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!
const liste = (): string[] => getState().sessions.map((s) => s.title)

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  const api = getApi()
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  setStateForTests({ entwuerfe: [], entwurf: null, drafts: {}, session: null, draftCwd: null, activeRunId: null, runs: [], toasts: [], queued: {} })
  for (const titel of ['Alt', 'Laufend', 'Ruhig']) {
    const s = await api.sessions.create({ cwd: '/erfunden/app', mode: 'auto' })
    await api.sessions.rename(s.id, titel)
    ids[titel] = s.id
    await new Promise((r) => setTimeout(r, 2))
  }
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.sb-item.active')) throw new Error('lädt noch') }, { timeout: 15_000 })
  await tut(() => openSession(ids['Laufend']!))
  await tut(() => send('Baue bitte eine lange Seite mit vielen Teilen.'), 50)
})
afterEach(async () => {
  for (const r of await getApi().runs.list()) if (r.status === 'running' || r.status === 'queued') await getApi().runs.abort(r.runId)
  await act(async () => { root.unmount() })
})

describe('Löschen, während ein Auftrag läuft', () => {
  it('fragt kurz, stoppt, löscht – und „Rückgängig“ holt alles zurück, auch die wartende Nachricht', async () => {
    expect(getState().activeRunId).toBeTruthy()
    await tut(() => enqueue(ids['Laufend']!, 'Und danach noch die Fußzeile.'))
    await tut(() => trashChats([ids['Laufend']!]))
    expect(hinweise()).toContain('Hier läuft noch ein Auftrag.')
    expect(hinweise().join(' ')).not.toMatch(/fehlgeschlagen|■/)
    expect(liste()).toContain('Laufend')
    await tut(() => knopf('Stoppen und löschen').click())
    await vi.waitFor(() => { expect(liste()).not.toContain('Laufend') }, { timeout: 10_000 })
    await tut(() => undefined, 50)
    expect(getState().session).toBeNull()
    expect(hinweise()).toContain('„Laufend“ gelöscht.')
    expect(hinweise()).not.toContain('Auftrag gestoppt')
    expect(getState().runs.some((r) => r.status === 'running' || r.status === 'queued')).toBe(false) // die wartende Nachricht startet nichts Neues
    await tut(() => knopf('Rückgängig').click(), 50)
    expect(liste()).toContain('Laufend')
    expect(getState().session?.messages.at(-1)).toMatchObject({ content: 'Und danach noch die Fußzeile.', delivery: 'failed' })
  }, 20_000)
  it('mehrere auf einmal: eine Frage, danach gehen alle zusammen weg und kommen zusammen zurück', async () => {
    await tut(() => openSession(ids['Alt']!))
    await tut(() => trashChats([ids['Laufend']!, ids['Ruhig']!]), 20)
    expect(liste()).toEqual(expect.arrayContaining(['Laufend', 'Alt', 'Ruhig']))
    expect(hinweise()).toContain('In „Laufend“ läuft noch ein Auftrag.')
    await tut(() => knopf('Stoppen und löschen').click())
    await vi.waitFor(() => { expect(liste()).toEqual(['Alt']) }, { timeout: 10_000 })
    await tut(() => undefined)
    expect(getState().session?.title).toBe('Alt')
    expect(hinweise()).toContain('2 Chats gelöscht')
    await tut(() => knopf('Rückgängig').click(), 50)
    expect(liste().sort()).toEqual(['Alt', 'Laufend', 'Ruhig'])
  }, 20_000)
})

describe('Mit welchem Chat beginnt Forge?', () => {
  const l = [{ id: 'kopie', parentId: 'chat' }, { id: 'chat' }, { id: 'dritter' }, { id: 'archiv', archived: true }]
  it('mit dem zuletzt offenen; sonst mit dem neuesten, der keine Kopie ist', async () => {
    localStorage.clear()
    expect(startChat(l)?.id).toBe('chat')
    await tut(() => openSession(ids['Alt']!))
    expect(startChat([...l, { id: ids['Alt']! }])?.id).toBe(ids['Alt'])
    localStorage.setItem('forge.ui.chat', 'kopie')
    expect(startChat(l)?.id).toBe('kopie') // bewusst geoeffnet
    localStorage.setItem('forge.ui.chat', 'archiv')
    expect(startChat(l)?.id).toBe('chat')
    expect(startChat([l[0]!])?.id).toBe('kopie')
    expect(startChat([])).toBeUndefined()
  })
  it('Welle 77: nach einem Absturz mitten im Auftrag mit dem Chat, in dem „Weitermachen“ steht', () => {
    localStorage.setItem('forge.ui.chat', 'dritter')
    expect(startChat(l, ['chat'])?.id).toBe('chat')
    expect(startChat(l, ['chat', 'dritter'])?.id).toBe('dritter') // dort steht es auch
    expect(startChat(l, ['geloescht', 'archiv'])?.id).toBe('dritter')
  })
})
