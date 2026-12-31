// @vitest-environment happy-dom
// Welle 91, Gegenprobe zu „/komprimieren zeigt, was geschieht“ am PC: Chatwechsel während des Zusammenfassens und Zurückspulen danach.
// Der Grundfall steht in test/w91-komprimieren-zeile.test.tsx. Nur erfundene Daten, kein Modell (Mock-API).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ antwort: null as null | (() => Promise<unknown>), verlauf: null as unknown }))
vi.mock('../src/renderer/src/state/api', async () => {
  localStorage.setItem('mock.kuerzen', '2')
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  const echt = api.context.compress
  api.context.compress = (async (o: never) => (h.antwort ? h.antwort() : echt(o))) as typeof api.context.compress
  // der gespeicherte Chat des Mocks hat den erfundenen Verlauf dieses Tests (wie nach einem echten Auftrag)
  const hol = api.sessions.get
  api.sessions.get = async (id) => { const s = await hol(id); return h.verlauf ? { ...s, messages: h.verlauf as never } : s }
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { ChatMessage } from '../src/core/types'
import { compress, getState, openSession, setStateForTests } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let sid = ''
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f(); await new Promise((r) => setTimeout(r, 5)) }) }
const text = (e: Element | null | undefined): string => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()
const VERLAUF: ChatMessage[] = Array.from({ length: 6 }, (_, i): ChatMessage => ({ role: i % 2 ? 'assistant' : 'user', content: `Erfundene Nachricht ${i} zur Lagerliste`, createdAt: 10 + i }))
const STATS = { contextWindow: 98_304, usedTokens: 42_000, usedPct: 43, lastPromptTokens: 41_000, lastCompletionTokens: 50, tokensPerSecond: 20, lastResponseMs: 1000 }
const ERG = { removedTokens: 35_800, before: 42_000, after: 6_200, text: 'Ziel: erfundene Lagerliste.', stats: { ...STATS, usedTokens: 6_200 } }
const zeile = (): HTMLElement | null => $('[data-schritt="kuerzung"]')

beforeEach(async () => {
  h.antwort = null; h.verlauf = VERLAUF
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], session: null, activeRunId: null, runs: [], kuerzend: {} })
  sid = (await getApi().sessions.create({ cwd: '/tmp/erfunden/lager', mode: 'auto' })).id
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(sid))
  await tut(() => setStateForTests({ session: { ...getState().session!, messages: VERLAUF, stats: STATS as never } }))
})
afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('Welle 91 Gegenprobe am PC', () => {
  it('Chatwechsel währenddessen: im anderen Chat steht nichts davon, sein Stand bleibt; zurück im ersten Chat steht das Ergebnis', async () => {
    let fertig!: (v: unknown) => void
    h.antwort = () => new Promise((r) => (fertig = r))
    await tut(() => { void compress('summarize') })
    expect(zeile()!.getAttribute('data-stand')).toBe('laeuft')
    const b = (await getApi().sessions.create({ cwd: '/tmp/erfunden/zweiter', mode: 'auto' })).id
    h.verlauf = null
    await tut(() => openSession(b))
    expect(zeile()).toBeNull()
    const standB = getState().session!.stats
    await tut(() => fertig(ERG))
    expect(getState().session!.id).toBe(b)
    expect(getState().session!.stats).toBe(standB)
    expect(zeile()).toBeNull()
    h.verlauf = VERLAUF
    await tut(() => openSession(sid))
    expect($$('[data-schritt="kuerzung"]')).toHaveLength(1)
    expect(text(zeile())).toBe('Verlauf zusammengefasst42.000 → 6.200 Token, 85 % kürzer')
  })

  it('Zurückspulen und weiterschreiben: die alte Zeile taucht nicht mitten im neuen Verlauf wieder auf', async () => {
    await tut(() => compress('summarize')) // der Mock speichert die Zeile im Chat (wie der Hauptprozess)
    expect($$('[data-schritt="kuerzung"]')).toHaveLength(1)
    const mehr = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i): ChatMessage => ({ role: i % 2 ? 'assistant' : 'user', content: `Erfundene neue Nachricht ${i}`, createdAt: 500 + i }))
    // zurückgespult auf zwei Nachrichten: der Hauptprozess wirft die Zeile aus dem gespeicherten Chat (sessions.ts kuerzen)
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: VERLAUF.slice(0, 2), kuerzungen: undefined } }))
    expect(zeile()).toBeNull()
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [...VERLAUF.slice(0, 2), ...mehr(8)] } }))
    expect(zeile()).toBeNull()
  })
})
