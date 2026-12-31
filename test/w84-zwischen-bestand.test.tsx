// @vitest-environment happy-dom
// Welle 84 „Zwischendurch antworten“: Der Verlauf am PC und am Handy zeigt nichts Rohes, keine Hinweise ans Modell und nichts doppelt. Was die
// Blase und die Zeilen „Kommt gleich dazu …“ tun, prüfen w84-zwischen-pc.test.tsx und mobile/test/w84-zwischen.test.tsx. Mock-API, erfunden.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ hoerer: new Set<(e: never) => void>() }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  const alt = api.runs.onEvent
  api.runs.onEvent = (cb) => { h.hoerer.add(cb as never); const weg = alt(cb); return () => { h.hoerer.delete(cb as never); weg() } }
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { HARNESS_INTERRUPTED_NOTE, HARNESS_ZWISCHEN_NOTE, HARNESS_ZWISCHEN_OFFEN, HARNESS_ZWISCHEN_WEITER, type ChatMessage, type RunEvent, type RunSummary } from '../src/core/types'
import { getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { stuecke } from '../mobile/src/lib/stuecke'
import { chatText } from '../mobile/src/blatt/Einzelheiten'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const ev = (e: RunEvent): Promise<void> => tut(() => { for (const f of h.hoerer) f(e as never) })
const FRAGE = 'Kannst du den Knopf auch noch grün machen? Und wie weit bist du?'
const VERLAUF: ChatMessage[] = [
  { role: 'user', content: 'Baue die Exportseite um.', createdAt: 5, runId: 'r1' },
  { role: 'assistant', content: HARNESS_INTERRUPTED_NOTE, reasoning: 'Erst ansehen, wie die Seite aufgebaut ist', createdAt: 6, zwischen: { runId: 'r1', auf: [], still: true } },
  { role: 'user', content: `${FRAGE}\n\n${HARNESS_ZWISCHEN_NOTE}`, createdAt: 7, steerId: 's1' },
  { role: 'assistant', content: 'Ja, den Knopf mache ich gleich grün. Die Tabelle steht schon.\n', createdAt: 8, titleTag: { at: 62, text: 'Kommt dazu: grüner Knopf\n' }, zwischen: { runId: 'r1', auf: ['s1'], wuensche: [{ id: 'w1', text: 'grüner Knopf', stand: 'offen' }] }, toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a.ts' } }] },
  { role: 'tool', content: '1: x', createdAt: 9, toolCallId: 'c1', toolName: 'read_file', ok: true },
  { role: 'user', content: HARNESS_ZWISCHEN_OFFEN, createdAt: 10 },
  { role: 'assistant', content: 'Etwa die Hälfte.', createdAt: 11, zwischen: { runId: 'r1', auf: ['s2'] } },
  { role: 'user', content: HARNESS_ZWISCHEN_WEITER, createdAt: 12 }
]
const lauf: RunSummary = { runId: 'r1', sessionId: '', title: 'Erfunden', status: 'running', startedAt: 1, verifyGreen: false }

beforeEach(async () => {
  localStorage.clear()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, memoryOpen: false, settingsOpen: false, toasts: [], session: null, activeRunId: null, runs: [], steering: {} })
  const s = await getApi().sessions.create({ cwd: '/tmp/erfunden/wetter', mode: 'auto' })
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(s.id))
  await tut(() => setStateForTests({ session: { ...getState().session!, messages: VERLAUF }, runs: [{ ...lauf, sessionId: s.id }], activeRunId: 'r1' }))
})
afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('am PC', () => {
  it('Frage und Antwort stehen normal im Chat, nichts Rohes, keine Zeile „Unterbrochen“', () => {
    const chat = $('.chat')!.textContent!
    expect(chat).toContain(FRAGE)
    expect(chat).toContain('Ja, den Knopf mache ich gleich grün. Die Tabelle steht schon.')
    expect(chat).toContain('Etwa die Hälfte.')
    expect(chat).toContain('Kommt gleich dazu: grüner Knopf')
    expect(chat).not.toMatch(/Harness|Kommt dazu|[Uu]nterbrochen/)
  })
  it('wartende Nachricht: die Angaben für die Blase liegen im Store; angekommen verschwindet sie dort', async () => {
    await ev({ type: 'steer', runId: 'r1', id: 's9', text: 'Und das Datum?', state: 'pending', zwischen: true, at: 20, attachments: ['notiz.md'] })
    expect(getState().steering['r1']).toEqual([{ id: 's9', text: 'Und das Datum?', zwischen: true, at: 20, attachments: ['notiz.md'] }])
    await ev({ type: 'message', runId: 'r1', message: { role: 'user', content: `Und das Datum?\n\n${HARNESS_ZWISCHEN_NOTE}`, createdAt: 21, steerId: 's9' } })
    await ev({ type: 'steer', runId: 'r1', id: 's9', text: 'Und das Datum?', state: 'injected', zwischen: true })
    expect(getState().steering['r1']).toBeUndefined()
    expect($('.chat')!.textContent!.match(/Und das Datum\?/g)).toHaveLength(1)
    await ev({ type: 'steer', runId: 'r1', id: 's10', text: 'x', state: 'deferred', zwischen: true })
    expect(getState().toasts).toEqual([])
  })
  it('neuer Stand eines Wunsches kommt an seiner Antwort an', async () => {
    await ev({ type: 'wunsch', runId: 'r1', id: 'w1', text: 'grüner Knopf', stand: 'erledigt' })
    expect(getState().session!.messages[3]!.zwischen!.wuensche![0]!.stand).toBe('erledigt')
    expect(getState().session!.messages[4]).toBe(VERLAUF[4])
  })
})

it('am Handy: dieselbe Reihenfolge, nichts Rohes; geteilt wird auch der Wunsch', () => {
  const l = stuecke({ messages: VERLAUF as never, laufId: 'r1' } as never).map((s) => (s.art === 'text' || s.art === 'schnitt' ? s.text : s.art === 'ich' ? `ich: ${s.text}` : s.art === 'wunsch' ? s.zeilen.map((z) => `${z.wort}: ${z.text}`).join() : s.art))
  expect(l.filter((x) => x !== 'gruppe')).toEqual(['ich: Baue die Exportseite um.', `ich: ${FRAGE}`, 'Ja, den Knopf mache ich gleich grün. Die Tabelle steht schon.', 'Kommt gleich dazu: grüner Knopf', 'Etwa die Hälfte.'])
  const t = chatText({ title: 'Erfunden', messages: VERLAUF } as never)
  expect(t).toContain('Die Tabelle steht schon.\nKam dazu: grüner Knopf')
  expect(t).not.toMatch(/Harness|unterbrochen/)
})
