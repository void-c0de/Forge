// @vitest-environment happy-dom
// Angehaltene und unterbrochene Antworten: Der Vermerk „[unterbrochen – …]“ bleibt im Verlauf fuer das Modell, zu sehen ist am PC und am Handy nur
// eine ruhige Zeile - und nie zweimal dasselbe. Kopieren und Zitieren enthalten ihn nicht. Mock-API, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => { const { createMockApi } = await import('../src/renderer/src/state/mockApi'); const api = createMockApi(); return { getApi: () => api, isMock: () => true } })
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { HARNESS_INTERRUPTED_NOTE, HARNESS_STOPPED_NOTE, type ChatMessage, type Session, type SessionRunRecord } from '../src/core/types'
import { sessionToMarkdown } from '../src/main/fork'
import { suche } from '../src/renderer/src/lib/chatsuche'
import { getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { stuecke } from '../mobile/src/lib/stuecke'
import { chatText } from '../mobile/src/blatt/Einzelheiten'
import { assistantNotifyPreview } from '../mobile/src/state/reducer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const ich = (content: string, createdAt: number, runId = 'r1'): ChatMessage => ({ role: 'user', content, createdAt, runId })
const er = (content: string, createdAt: number, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'assistant', content, createdAt, ...x })
const ende = (status: SessionRunRecord['status']): Record<string, SessionRunRecord> => ({ r1: { status, startedAt: 5, endedAt: 22_000, added: 0, removed: 0, telemetry: { totalMs: 17_000 } } as unknown as SessionRunRecord })
const GESTOPPT = [ich('Erzähl mir was', 5), er(`Es war einmal ein halber Satz${HARNESS_STOPPED_NOTE}`, 6)]
const UNTERBROCHEN = [ich('Erzähl mir was', 5), er(`Es war einmal ein halber Satz${HARNESS_INTERRUPTED_NOTE}`, 6), ich('Bitte kürzer', 7), er('Es war einmal. Ende.', 8)]

async function zeige(messages: ChatMessage[], runRecords: Record<string, SessionRunRecord> = {}): Promise<Session> {
  await tut(() => setStateForTests({ session: { ...getState().session!, messages, runRecords } }))
  return getState().session!
}
beforeEach(async () => {
  localStorage.clear()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, memoryOpen: false, settingsOpen: false, toasts: [], session: null, activeRunId: null, runs: [] })
  const s = await getApi().sessions.create({ cwd: '/tmp/erfunden/wetter', mode: 'auto' })
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(s.id))
})
afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('am PC', () => {
  it('nach Stopp: nur die Endzeile sagt es, der Vermerk nicht; ohne Endzeile eine ruhige Zeile', async () => {
    await zeige(GESTOPPT, ende('aborted'))
    const chat = $('.chat')!.textContent!
    expect(chat).toContain('Es war einmal ein halber Satz')
    expect(chat).toContain('Abgebrochen nach 17 Sek.')
    expect(chat.match(/[Aa]bgebrochen|[Uu]nterbrochen/g)).toHaveLength(1)
    await zeige(GESTOPPT) // alter Chat ohne Angaben zum Auftrag
    expect($('[data-schnitt]')?.textContent).toBe('Abgebrochen')
    expect(getState().session!.messages[1]!.content).toContain('[unterbrochen – der Benutzer hat den Auftrag gestoppt]') // der Verlauf bleibt, sonst liest das Modell neu
  })
  it('von „Jetzt senden“ unterbrochen: ruhige Zeile zwischen dem halben Satz und der Nachricht', async () => {
    const s = await zeige(UNTERBROCHEN, ende('success'))
    expect($('.chat')!.textContent!.replace(/\s+/g, ' ')).toMatch(/ein halber Satz ?Unterbrochen.*Bitte kürzer/)
    expect(document.body.textContent).not.toContain('[unterbrochen')
    expect(document.querySelectorAll('[data-schnitt]')).toHaveLength(1)
    expect($('.antwort')!.textContent!.trim()).toBe('Es war einmal ein halber Satz') // daraus wird zitiert
    expect(sessionToMarkdown(s)).not.toContain('unterbrochen')
    expect(suche(s.messages, 'eingespeist')).toEqual([])
  })
  it('„Antwort kopieren“ nimmt den Text ohne Vermerk', async () => {
    const kopiert: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { kopiert.push(t) } } })
    await zeige(GESTOPPT, ende('aborted'))
    await tut(() => { $('[aria-label="Mehr zu diesem Auftrag"]')!.click() })
    await tut(() => { [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find((b) => b.textContent!.includes('Antwort kopieren'))!.click() })
    expect(kopiert).toEqual(['Es war einmal ein halber Satz'])
  })
})

describe('am Handy', () => {
  const zeilen = (messages: ChatMessage[], records?: Record<string, SessionRunRecord>, laufId: string | null = null): string[] => stuecke({ messages: messages as never, records: records as never, laufId } as never).map((s) => (s.art === 'text' || s.art === 'schnitt' ? s.text : s.art === 'ende' ? `ende: ${s.ende.text}` : s.art === 'ich' ? `ich: ${s.text}` : s.art))
  it('reine Antwort angehalten: „Angehalten“ steht ruhig darunter; mit Schritten sagt es die letzte Zeile des Auftrags', () => {
    expect(zeilen(GESTOPPT, ende('aborted'))).toEqual(['ich: Erzähl mir was', 'Es war einmal ein halber Satz', 'Angehalten'])
    expect(zeilen(GESTOPPT)).toEqual(['ich: Erzähl mir was', 'Es war einmal ein halber Satz', 'Angehalten'])
    expect(zeilen(GESTOPPT, undefined, 'r1')).toEqual(['ich: Erzähl mir was', 'Es war einmal ein halber Satz']) // haelt gerade an
    const mitSchritt = [GESTOPPT[0]!, er('', 6, { toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a.ts' } }] }), { role: 'tool' as const, content: '1: x', createdAt: 7, toolCallId: 'c1', toolName: 'read_file', ok: true }, GESTOPPT[1]!]
    expect(zeilen(mitSchritt, ende('aborted'))).toEqual(['ich: Erzähl mir was', 'gruppe', 'Es war einmal ein halber Satz', 'ende: Angehalten'])
    expect(zeilen([GESTOPPT[0]!, er(HARNESS_STOPPED_NOTE, 6, { reasoning: 'Ich überlege' })], ende('aborted'))).toEqual(['ich: Erzähl mir was', 'gruppe', 'Angehalten'])
  })
  it('unterbrochen: ruhige Zeile vor der eigenen Nachricht; Kopie, geteilter Text und Mitteilung ohne Vermerk', () => {
    expect(zeilen(UNTERBROCHEN, ende('success'))).toEqual(['ich: Erzähl mir was', 'Es war einmal ein halber Satz', 'Unterbrochen', 'ich: Bitte kürzer', 'Es war einmal. Ende.'])
    for (const m of [GESTOPPT, UNTERBROCHEN]) {
      expect(JSON.stringify(stuecke({ messages: m as never, laufId: null } as never).filter((s) => s.art === 'text'))).not.toContain('[unterbrochen')
      expect(chatText({ title: 'Erfunden', messages: m } as never)).not.toContain('unterbrochen')
      expect(assistantNotifyPreview(m[1]!.content)).toBe('Es war einmal ein halber Satz')
    }
  })
})
