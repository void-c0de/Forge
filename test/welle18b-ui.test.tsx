// Welle 18b (Oberflaeche Desktop + Abgleich mit der App): Karte "Schleife erkannt" (Weiter / Anders versuchen / Stopp), gleiche rote
// Schritte als "N× derselbe Befehl (rot)" (aufklappbar), Vorwaerm-Fehler als leise Notiz im Kontext-Dialog statt rotem Toast.
// Nur erfundene Testdaten; Preload-API = Mock.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PrewarmResult, RunEvent, ToolCall } from '../src/core/types'

const h = vi.hoisted(() => ({
  onEvent: null as ((e: unknown) => void) | null,
  started: [] as Record<string, unknown>[],
  prewarm: { ok: true, promptTokens: 4321 } as PrewarmResult
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.runs.start = async (o) => { h.started.push(o as Record<string, unknown>); return { runId: `r-18b-${h.started.length}` } }
  api.runs.prewarm = async () => h.prewarm
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, retryDifferent, stopAfterLoop, continueRun, prewarmNow } from '../src/renderer/src/state/store'
import { Schritte } from '../src/renderer/src/components/schritte'
import { LoopCard } from '../src/renderer/src/components/LoopBrake'
import { ContextDialog } from '../src/renderer/src/components/ContextMeter'
import { loopNoteText } from '../src/renderer/src/components/TaskList'
import { runEndToast } from '../src/core/run-end'
import * as core from '../src/core/review/loop-brake'
import * as app from '../mobile/src/lib/loop'
import { loopNoteText as appLoopNoteText, runEndToast as appRunEndToast, reduceEvent, initialState } from '../mobile/src/state/reducer'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const session = {
  id: 's-erfunden-18b', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-18b', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 }], stats: null
}
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const SED1 = "sed -i 's/0x0807/0x0708/' /tmp/t_core.cpp && g++ -o /tmp/t_core /tmp/t_core.cpp && /tmp/t_core"
const SED2 = "sed -i 's/0x0708/0x0807/' /tmp/t_core.cpp && g++ -o /tmp/t_core /tmp/t_core.cpp && /tmp/t_core"
const call = (id: string, command: string): ToolCall => ({ id, name: 'run_command', arguments: { command } })
const RED = "exit 134 in 40ms\nt_core: t_core.cpp:1: int main(): Assertion `read_u16(buf) == 0x0807' failed."

let booted = false
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.started.length = 0
  h.prewarm = { ok: true, promptTokens: 4321 }
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], continueOffer: {}, toasts: [], prewarmed: null, prewarmNote: null, contextOpen: false, mode: 'auto', model: 'm' })
})

describe('Wiederholte rote Schritte', () => {
  // Welle 74: eine Zeile je Schritt, nichts wird hinter einer Sammelzeile versteckt; die Schleifen-Karte unten fragt, wie es weitergeht
  it('jeder gleiche rote Befehl hat seine eigene Zeile mit Ergebnis', () => {
    const calls = [call('c1', SED1), call('c2', SED1), call('c3', SED2)]
    const html = renderToStaticMarkup(<Schritte calls={calls} toolOutputs={{ c1: RED, c2: RED, c3: RED }} toolOk={{ c1: false, c2: false, c3: false }} toolMeta={{}} pendingIds={new Set()} aktiv={false} laufId={null} />)
    expect(html.match(/data-schritt="run_command"/g)).toHaveLength(3)
    expect((visibleText(html).match(/Fehler 134/g) ?? []).length).toBe(3)
  })
})

describe('Karte "Schleife erkannt"', () => {
  it('drei Möglichkeiten mit Erklärung, eigene Anweisung unten im Feld (dieselbe Karte wie ask_user)', () => {
    const html = renderToStaticMarkup(<LoopCard sessionId={session.id} message={runEndToast('loop')} />)
    expect(visibleText(html)).toContain('Forge kommt hier nicht weiter.')
    for (const b of ['Weiter', 'Anders versuchen', 'Stopp']) expect(html).toMatch(new RegExp(`<button[^>]*class="ao"[^>]*title="[^"]{20,}"[^>]*>(?:(?!</button>).)*${b}`))
    expect(visibleText(html)).toContain('schreib unten eine eigene Antwort')
  })

  it('Endgrund loop -> Angebot mit loop, "Anders versuchen" schickt den festen Text, "Stopp" schließt nur', async () => {
    setStateForTests({ activeRunId: 'r-loop', runs: [{ runId: 'r-loop', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }] })
    h.onEvent!({ type: 'done', runId: 'r-loop', status: 'incomplete', finalMessage: 'x', verifyGreen: false, reason: 'loop', canContinue: true } satisfies RunEvent)
    expect(getState().continueOffer[session.id]).toMatchObject({ runId: 'r-loop', message: runEndToast('loop'), loop: true })
    expect(getState().toasts.some((t) => t.text === runEndToast('loop'))).toBe(false) // der Satz steht in der Karte
    await retryDifferent(session.id)
    expect(getState().continueOffer[session.id]).toBeUndefined()
    expect(h.started.at(-1)).toMatchObject({ sessionId: session.id, userInput: core.LOOP_RETRY_TEXT })
    // "Weiter" bleibt "weiter"; "Stopp" startet nichts
    setStateForTests({ activeRunId: null, continueOffer: { [session.id]: { runId: 'r-loop', message: 'x', loop: true } } })
    await continueRun(session.id)
    expect(h.started.at(-1)).toMatchObject({ userInput: 'weiter' })
    setStateForTests({ activeRunId: null, continueOffer: { [session.id]: { runId: 'r-loop', message: 'x', loop: true } } })
    const n = h.started.length
    stopAfterLoop(session.id)
    expect(getState().continueOffer[session.id]).toBeUndefined()
    expect(h.started.length).toBe(n)
    expect(getState().toasts.at(-1)?.kind).toBe('info')
  })

  it('anderer Endgrund -> kein loop-Merkmal (alte Karte "Weiter")', () => {
    setStateForTests({ activeRunId: 'r-x', runs: [{ runId: 'r-x', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }] })
    h.onEvent!({ type: 'done', runId: 'r-x', status: 'incomplete', finalMessage: 'x', verifyGreen: false, reason: 'round_limit', canContinue: true } satisfies RunEvent)
    expect(getState().continueOffer[session.id]).toEqual({ runId: 'r-x', message: runEndToast('round_limit') })
  })

  it('Hinweiszeile und Toast-Texte', () => {
    expect(loopNoteText('loop', '3× fast derselbe fehlgeschlagene Schritt: sed -i …')).toBe('Schleifen-Bremse: 3× fast derselbe fehlgeschlagene Schritt: sed -i …')
    expect(runEndToast('loop')).toBe('Mehrmals kam fast dasselbe, ohne Fortschritt.')
  })
})

describe('Vorwärm-Fehler: leise Notiz statt rotem Toast', () => {
  it('HTTP-Fehler -> kein Fehler-Toast, Notiz im Kontext-Dialog; Erfolg löscht sie', async () => {
    h.prewarm = { ok: false, error: 'HTTP 500: {"error":{"code":500,"message":"No user query found in messages."}}' }
    const before = getState().toasts.length
    await prewarmNow()
    expect(getState().toasts.slice(before).some((t) => t.kind === 'error')).toBe(false)
    expect(getState().prewarmNote?.text).toContain('No user query found in messages')
    setStateForTests({ contextOpen: true })
    const html = renderToStaticMarkup(<ContextDialog />)
    expect(visibleText(html)).toContain('Vorab einlesen ging nicht')
    expect(visibleText(html)).toContain('nein (Server-Fehler)')
    expect(html).toMatch(/class="ctx-warm-note muted small" title="[^"]+"/)
    h.prewarm = { ok: true, promptTokens: 4321 }
    await prewarmNow()
    expect(getState().prewarmNote).toBeNull()
    expect(visibleText(renderToStaticMarkup(<ContextDialog />))).not.toContain('Vorab einlesen ging nicht')
  })

  it('ausgelassen (Server aus) bleibt ein normaler Hinweis ohne Notiz', async () => {
    h.prewarm = { ok: false, skipped: 'server' }
    await prewarmNow()
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'info', text: 'Nicht vorab eingelesen: Der Modell-Server ist aus' })
    expect(getState().prewarmNote).toBeNull()
  })
})

describe('App-Kopie (mobile/src/lib/loop.ts) gleicht dem Kern', () => {
  const samples: ToolCall[] = [
    call('a', SED1), call('b', SED2), call('c', `cat > /tmp/t_core.cpp << 'EOF'\nint x = 0x0807;\nEOF\nnode check.js`), call('d', 'cd build && make test'),
    call('e', 'FOO=1 timeout 10 npm test -- a'), call('f', 'node check.js 0x0807'), call('g', 'node check.js 0x0708'), call('h', 'git status'),
    { id: 'i', name: 'edit_file', arguments: { path: 'src/a.ts', old_string: 'x', new_string: 'y' } }, { id: 'j', name: 'edit_file', arguments: { path: './src/a.ts', old_string: 'z', new_string: 'w' } },
    { id: 'k', name: 'verify', arguments: {} }, { id: 'l', name: 'verify', arguments: { target: 'npm test -- loop' } }
  ]
  it('gleiche Signaturen, Ähnlichkeit, Gruppen, Texte', () => {
    for (const s of samples) expect(app.callSignature(s.name, s.arguments)).toEqual(core.callSignature(s.name, s.arguments))
    for (const a of samples) for (const b of samples) expect(app.similarCall(app.callSignature(a.name, a.arguments), app.callSignature(b.name, b.arguments))).toBe(core.similarCall(core.callSignature(a.name, a.arguments), core.callSignature(b.name, b.arguments)))
    const red = (c: ToolCall): boolean => c.id !== 'h'
    expect(app.groupRepeatedCalls(samples, red)).toEqual(core.groupRepeatedCalls(samples, red))
    expect(app.LOOP_RETRY_TEXT).toBe(core.LOOP_RETRY_TEXT)
    expect(app.LOOP_SIMILARITY).toBe(core.LOOP_SIMILARITY)
    expect(app.LOOP_GROUP_MIN).toBe(core.LOOP_GROUP_MIN)
    expect(app.repeatLabel(6, 'run_command')).toBe(core.repeatLabel(6, 'run_command'))
    expect(app.stripHeredocs("cat > f <<EOF\nEOF\nx")).toBe(core.stripHeredocs("cat > f <<EOF\nEOF\nx"))
    expect(appRunEndToast('loop')).toBe(runEndToast('loop'))
    expect(appLoopNoteText('loop', 'd')).toBe(loopNoteText('loop', 'd'))
  })

  it('App-Reducer: Endgrund loop -> Angebot mit loop', () => {
    const s = { ...initialState, session: { ...session, messages: [], stats: null } as never, activeRunId: 'r1', runs: [{ runId: 'r1', sessionId: session.id, title: 't', status: 'running' as const, startedAt: 0, verifyGreen: false }] }
    const r = reduceEvent(s, { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: '', verifyGreen: false, reason: 'loop', canContinue: true })
    expect(r.patch.continueOffer?.[session.id]).toEqual({ runId: 'r1', message: appRunEndToast('loop'), loop: true })
  })
})
