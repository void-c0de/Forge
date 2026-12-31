// Welle 14 (Oberflaeche Desktop): Steuern waehrend des Laufs (Enter speist ein, Liste wartender Nachrichten, Rueckfall Warteschlange),
// Plan -> Umsetzen/Aendern, "Immer erlauben: <Befehl>" in der Erlaubnis-Karte, Einstellungen "Dauerhafte Freigaben", Schritt-Texte
// der Hintergrund-Tools. Nur erfundene Testdaten; Preload-API = Mock.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunEvent, RunSummary } from '../src/core/types'
import { PLAN_IMPLEMENT_TEXT } from '../src/core/types'

const h = vi.hoisted(() => ({
  onEvent: null as ((e: unknown) => void) | null,
  started: [] as Record<string, unknown>[],
  steered: [] as Record<string, unknown>[],
  replies: [] as Record<string, unknown>[],
  steerOk: true,
  beforeReply: null as null | ((id: string) => void)
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.runs.start = async (o) => { h.started.push(o as Record<string, unknown>); return { runId: `r-start-${h.started.length}` } }
  api.runs.steer = async (o) => {
    h.steered.push(o as Record<string, unknown>)
    h.beforeReply?.(`st-${h.steered.length}`)
    return h.steerOk ? { ok: true, id: `st-${h.steered.length}` } : { ok: false, error: 'Der Auftrag läuft nicht mehr.' }
  }
  api.permissions.reply = async (o) => { h.replies.push(o as Record<string, unknown>) }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, send, applyRunList, implementPlan, replyPermission, revisePlan } from '../src/renderer/src/state/store'
import { SteerList, mergeComposerInsert } from '../src/renderer/src/components/Composer'
import { PlanCard, PermissionCard } from '../src/renderer/src/components/eingabe/Karten'
import { kopfVon } from '../src/renderer/src/components/schritte/verben'
import CommandRules from '../src/renderer/src/components/CommandRules'
import { ORTE } from '../src/renderer/src/components/einstellungen/felder'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const session = {
  id: 's-erfunden-14', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-14', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 }], stats: null
}
const running = (runId: string, over: Partial<RunSummary> = {}): RunSummary => ({ runId, sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false, ...over })
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const ev = (e: RunEvent): void => h.onEvent!(e)

let booted = false
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.started.length = 0
  h.steered.length = 0
  h.replies.length = 0
  h.steerOk = true
  h.beforeReply = null
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], steering: {}, queued: {}, toasts: [], mode: 'auto', model: 'm', permissions: [] })
})

describe('Steuern waehrend des Laufs', () => {
  it('Senden waehrend eines Laufs speist ein (run:steer), Liste zeigt die wartende Nachricht bis "injected"', async () => {
    setStateForTests({ activeRunId: 'r-1', runs: [running('r-1')] })
    await send('Nimm bitte Tabs.')
    expect(h.steered).toEqual([{ runId: 'r-1', text: 'Nimm bitte Tabs.' }])
    expect(h.started).toHaveLength(0)
    expect(getState().queued[session.id]).toBeUndefined()
    expect(getState().steering['r-1']).toEqual([{ id: 'st-1', text: 'Nimm bitte Tabs.', hier: true }])
    expect(visibleText(renderToStaticMarkup(<SteerList />))).toContain('Nimm bitte Tabs. Kommt als Nächstes dran')
    // dasselbe pending-Ereignis vom Hauptprozess erzeugt keine Dublette
    ev({ type: 'steer', runId: 'r-1', id: 'st-1', text: 'Nimm bitte Tabs.', state: 'pending' })
    expect(getState().steering['r-1']).toHaveLength(1)
    ev({ type: 'steer', runId: 'r-1', id: 'st-1', text: 'Nimm bitte Tabs.', state: 'injected' })
    expect(getState().steering['r-1']).toBeUndefined()
    expect(renderToStaticMarkup(<SteerList />)).toBe('')
  })

  it('Steuern nicht moeglich (Lauf schon vorbei) -> Warteschlange wie bisher; Laufende raeumt die Liste', async () => {
    h.steerOk = false
    setStateForTests({ activeRunId: 'r-2', runs: [running('r-2')] })
    await send('Danach bitte noch die Doku.')
    expect(getState().queued[session.id]?.map((q) => q.text)).toEqual(['Danach bitte noch die Doku.'])
    ev({ type: 'steer', runId: 'r-2', id: 'x', text: 'y', state: 'pending' })
    ev({ type: 'done', runId: 'r-2', status: 'success', finalMessage: '', verifyGreen: true })
    expect(getState().steering['r-2']).toBeUndefined()
  })

  it('Folgeauftrag (z. B. aus einer nicht mehr eingespeisten Nachricht) wird als aktiver Lauf der offenen Unterhaltung uebernommen', () => {
    applyRunList([running('r-folge', { status: 'queued' })])
    expect(getState().activeRunId).toBe('r-folge')
    setStateForTests({ activeRunId: null })
    applyRunList([running('r-anders', { sessionId: 's-andere' })])
    expect(getState().activeRunId).toBeNull()
    // Sync-Fix PC/App: Liste ist neueste zuerst - der LAUFENDE Auftrag wird uebernommen, nicht ein neuerer wartender
    applyRunList([running('r-wartet', { status: 'queued', startedAt: 9 }), running('r-laeuft', { startedAt: 5 })])
    expect(getState().activeRunId).toBe('r-laeuft')
    setStateForTests({ activeRunId: null })
  })
})

describe('Plan -> Umsetzen / Ändern', () => {
  it('Karte mit beiden Knoepfen; "Umsetzen" startet mit fromPlan und verlaesst den Modus Plan', async () => {
    const html = visibleText(renderToStaticMarkup(<PlanCard sessionId={session.id} runId="r-plan" />))
    expect(html).toContain('Der Plan steht.')
    expect(html).toContain('Ja, umsetzen')
    expect(html).toContain('Plan ändern')
    setStateForTests({ mode: 'plan', settings: { ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, defaultMode: 'manual' } } })
    await implementPlan(session.id)
    expect(h.started.at(-1)).toMatchObject({ sessionId: session.id, userInput: PLAN_IMPLEMENT_TEXT, mode: 'manual', fromPlan: true })
    expect(h.started.at(-1)?.keepSessionMode).toBeUndefined()
    expect(getState().mode).toBe('manual')
  })
})

describe('Erlaubnis-Karte und dauerhafte Freigaben', () => {
  it('Befehl: Knopf "Immer erlauben: <Befehl>"; Datei: kein solcher Knopf; Antwort traegt das Muster', async () => {
    const cmd = { runId: 'r-3', call: { id: 'c1', name: 'run_command', arguments: { command: 'npm   test' } } }
    expect(visibleText(renderToStaticMarkup(<PermissionCard p={cmd} />))).toContain('Ja, diesen Befehl immer npm test')
    const bg = { runId: 'r-3', call: { id: 'c2', name: 'run_background', arguments: { command: 'npm run dev' } } }
    const bgHtml = visibleText(renderToStaticMarkup(<PermissionCard p={bg} />))
    expect(bgHtml).toContain('Darf Forge diesen Befehl im Hintergrund starten?')
    expect(bgHtml).toContain('Ja, diesen Befehl immer npm run dev')
    const file = { runId: 'r-3', call: { id: 'c3', name: 'write_file', arguments: { path: 'a.txt', content: 'x' } } }
    expect(visibleText(renderToStaticMarkup(<PermissionCard p={file} />))).not.toContain('diesen Befehl immer')
    setStateForTests({ permissions: [cmd] })
    await replyPermission(cmd, true, false, 'npm test')
    expect(h.replies.at(-1)).toEqual({ runId: 'r-3', callId: 'c1', allow: true, always: false, rule: 'npm test' })
    expect(getState().permissions).toEqual([])
    await replyPermission(cmd, false, false, 'npm test') // Ablehnen speichert nie ein Muster
    expect(h.replies.at(-1)).toEqual({ runId: 'r-3', callId: 'c1', allow: false, always: false })
  })

  it('Einstellungen: Liste je Projekt mit Hilfetext, Hinzufuegen-Zeile', () => {
    setStateForTests({ projects: ['/tmp/erfunden-14'], settings: { ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, commandRules: [{ id: 'r1', cwd: '/tmp/erfunden-14', pattern: 'npm run *', createdAt: 1 }] } } })
    const html = renderToStaticMarkup(<CommandRules />)
    const text = visibleText(html)
    const zeile = ORTE.find((o) => o.feld.art === 'block' && o.feld.block === 'freigaben')!.feld
    expect(zeile.name).toBe('Immer erlaubte Befehle')
    expect(zeile.mehr).toContain('Ein * steht für beliebigen Text')
    expect(text).toContain('erfunden-14')
    expect(html).toContain('value="npm run *"')
    expect(text).toContain('Hinzufügen')
    expect(text).toContain('Löschen')
  })

  it('Schritt-Texte der Hintergrund-Tools', () => {
    expect(kopfVon({ name: 'run_background', arguments: { command: 'npm run dev' } })).toMatchObject({ ist: 'Startet im Hintergrund', ziel: 'npm run dev' })
    expect(kopfVon({ name: 'read_output', arguments: { id: 'bg1', wait_for: 'ready' } })).toMatchObject({ war: 'Ausgabe gelesen', ziel: 'bg1 · „ready“' })
    expect(kopfVon({ name: 'stop_process', arguments: { id: 'bg1' } })).toMatchObject({ ist: 'Beendet', ziel: 'bg1' })
  })
})

describe('Pruefung Welle 14 (Oberflaeche)', () => {
  it('"Ändern": /plan kommt VOR schon getippten Text (sonst kein Befehl und die Nachricht liefe im normalen Modus)', () => {
    revisePlan()
    const ins = getState().composerInsert!
    expect(ins).toMatchObject({ text: '/plan ', prepend: true })
    expect(mergeComposerInsert('Schritt 2 bitte weglassen', ins)).toBe('/plan Schritt 2 bitte weglassen')
    expect(mergeComposerInsert('', ins)).toBe('/plan ')
    expect(mergeComposerInsert('/plan schon da', ins)).toBe('/plan schon da')
    expect(mergeComposerInsert('Text', { text: '> Zitat' })).toBe('Text\n\n> Zitat') // Zitat wie bisher angehaengt
  })

  it('Nachricht schon eingespeist, bevor die Antwort auf run:steer ankommt -> steht nicht dauerhaft als "wartend" da', async () => {
    setStateForTests({ activeRunId: 'r-9', runs: [running('r-9')] })
    h.beforeReply = (id) => {
      ev({ type: 'steer', runId: 'r-9', id, text: 'Erfundener Hinweis', state: 'pending' })
      ev({ type: 'steer', runId: 'r-9', id, text: 'Erfundener Hinweis', state: 'injected' })
    }
    await send('Erfundener Hinweis')
    expect(h.steered).toHaveLength(1)
    expect(getState().steering['r-9']).toBeUndefined()
    expect(renderToStaticMarkup(<SteerList />)).toBe('')
  })

  it('Erlaubnis-Karte: mehrzeiliger oder zu langer Befehl ohne Knopf "Immer erlauben: …"', () => {
    for (const command of ['npm test\nrm -rf erfunden', `node -e "${'x'.repeat(600)}"`]) {
      const html = renderToStaticMarkup(<PermissionCard p={{ runId: 'r-1', call: { id: 'c9', name: 'run_command', arguments: { command } } }} />)
      expect(visibleText(html)).not.toContain('diesen Befehl immer')
      expect(visibleText(html)).toContain('Ja, in diesem Auftrag immer')
    }
  })

  it('Antwort auf die Erlaubnis kommt nicht an -> Karte erscheint wieder (Lauf wartet nicht unsichtbar)', async () => {
    const p = { runId: 'r-1', call: { id: 'c10', name: 'run_command', arguments: { command: 'npm test' } } }
    setStateForTests({ permissions: [p] })
    const { getApi } = await import('../src/renderer/src/state/api')
    const api = getApi()
    const orig = api.permissions.reply
    api.permissions.reply = async () => { throw new Error('erfundener IPC-Fehler') }
    try {
      await replyPermission(p, true, false, 'npm test')
    } finally {
      api.permissions.reply = orig
    }
    expect(getState().permissions).toEqual([p])
    expect(getState().toasts.some((t) => /nicht übermittelt/.test(t.text))).toBe(true)
  })
})
