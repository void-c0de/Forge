// @vitest-environment happy-dom
// Welle 74, Zitieren: Beim Markieren zählt nur der Text (keine Knöpfe, keine Uhrzeit), und die Markierung bleibt in dem Bereich, in dem sie
// begonnen hat. Echtes DOM gegen die Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { leereZitateFuerTests, zitateVon } from '../src/renderer/src/state/zitate'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { ChatMessage } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms = 0): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const V: ChatMessage[] = [
  { role: 'user', content: 'Was macht der Zähler im Beispiel?', createdAt: 1000 },
  { role: 'assistant', content: 'Er zählt **jede volle Stunde** mit.', createdAt: 1001 },
  { role: 'user', content: 'Und nachts?', createdAt: 1002 },
  { role: 'assistant', content: 'Davor steht das.\n\n```ts\nconst tag = 24\n```\n\nDanach kommt mehr.', createdAt: 1003 }
]
/** Erster Textknoten mit diesem Wort und die Stelle darin. */
const stelle = (sel: string, wort: string): [Text, number] => {
  for (const e of $$(sel)) {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (n.data.includes(wort)) return [n, n.data.indexOf(wort)]
  }
  throw new Error(`nicht gefunden: ${wort}`)
}
/** Von einem Wort bis zu einem anderen markieren und zitieren. */
const zitiere = async (von: [string, string], bis: [string, string]): Promise<string> => {
  await act(async () => {
    const [a, i] = stelle(...von), [b, j] = stelle(...bis)
    window.getSelection()!.setBaseAndExtent(a, i, b, j + bis[1].length)
    const p = new Event('pointerup', { bubbles: true })
    Object.defineProperty(p, 'button', { value: 0 })
    $('.chat')!.dispatchEvent(p)
    await new Promise((x) => setTimeout(x, 5))
  })
  await act(async () => { $('.zl button')!.click() })
  await act(async () => { $('.zn textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await warte(5)
  return zitateVon()[0]!.text
}

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  vi.stubGlobal('CSS', { escape: (x: string) => x, supports: () => false, highlights: new Map() })
  localStorage.clear()
  leereZitateFuerTests()
  setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, toasts: [], activeRunId: null })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  const sid = getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(sid) })
  await act(async () => { setStateForTests({ session: { ...getState().session!, title: 'Erfunden', messages: V.map((m) => ({ ...m })) }, toasts: [], runs: [], hooksPrompt: null }) })
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Nur der Text', () => {
  it('über mehrere Nachrichten: keine Knopfwörter und keine Uhrzeit im Zitat', async () => {
    const t = await zitiere(['.chat .msg.user', 'Was macht'], ['.chat .md', 'Davor steht das.'])
    expect(t).toContain('Was macht der Zähler im Beispiel?')
    expect(t).toContain('Und nachts?')
    expect(t).not.toMatch(/Kopieren|Bearbeiten|Zurückspulen|Neu generieren|vor \d+|gerade eben/)
  })
  it('über einen Codeblock: ohne Sprache und „Kopieren“', async () => {
    const t = await zitiere(['.chat .md', 'Davor'], ['.chat .md', 'mehr.'])
    expect(t.split(/\n+/)).toEqual(['Davor steht das.', 'const tag = 24', 'Danach kommt mehr.'])
  })
  it('dieselben Stellen sind auch für Strg C nicht markierbar', () => {
    const css = ['zitat', 'chat', 'schritte', 'panel', 'ordner'].map((f) => readFileSync(join(__dirname, `../src/renderer/src/styles/${f}.css`), 'utf8')).join('\n')
    const aus = [...css.matchAll(/([^{}]+)\{[^{}]*user-select: none/g)].map((m) => m[1]!).join(',')
    const ohne = readFileSync(join(__dirname, '../src/renderer/src/lib/zitatstelle.ts'), 'utf8').match(/^const OHNE = '(.+)'$/m)![1]!.split(', ').filter((x) => /^[.[]/.test(x) && x !== '.zb')
    expect(ohne.length).toBeGreaterThan(8)
    expect(ohne.filter((x) => !aus.includes(x))).toEqual([])
  })
})

describe('Ziehen über den Rand', () => {
  const maus = (typ: string, ziel: Element, x: number, y: number): Promise<void> => act(async () => { ziel.dispatchEvent(new MouseEvent(typ, { bubbles: true, button: 0, buttons: typ === 'mouseup' ? 0 : 1, clientX: x, clientY: y })) })
  it.each(['.side', '.hd', '.composer'])('auf %s: die Markierung endet am Rand des Verlaufs', async (fremd) => {
    const [ziel] = stelle('.chat .msg.user', 'Was macht')
    const [anker, i] = stelle('.chat .md', 'Davor')
    const chatfeld = $('.chat')!
    chatfeld.getBoundingClientRect = () => ({ left: 200, top: 50, right: 900, bottom: 500, width: 700, height: 450, x: 200, y: 50, toJSON: () => '' })
    Object.defineProperties(chatfeld, { clientWidth: { value: 690, configurable: true }, clientHeight: { value: 450, configurable: true } })
    const gefragt: [number, number][] = []
    Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, writable: true, value: (x: number, y: number) => { gefragt.push([x, y]); return { offsetNode: ziel, offset: 0 } } })
    const s = window.getSelection()!
    const wieDerBrowser = (): Promise<void> => act(async () => { s.setBaseAndExtent(anker, i + 3, $(fremd)!, 0); document.dispatchEvent(new Event('selectionchange')) })
    await maus('mousedown', anker.parentElement!, 400, 200)
    await maus('mousemove', $(fremd)!, 10, 700)
    await wieDerBrowser()
    expect(s.focusNode).toBe(ziel)
    expect(gefragt.length).toBeGreaterThan(0)
    expect(gefragt.every(([x, y]) => x > 200 && x < 890 && y > 50 && y < 500)).toBe(true)
    // nach dem Loslassen hört niemand mehr mit
    await maus('mouseup', $(fremd)!, 10, 700)
    await wieDerBrowser()
    expect(s.focusNode).toBe($(fremd))
  })
})
