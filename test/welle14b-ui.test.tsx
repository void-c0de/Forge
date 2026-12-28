// Welle 14 Teil 2 (Oberflaeche Desktop): Berechtigungskarte mit Aenderungsbloecken, Blockliste im Aenderungspanel, Zurueckspulen
// (Knopf, Vorschau, Store-Aktion), /init-Dialog, globale Regeln in den Einstellungen. Preload-API = Mock, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import type { EditPreview, RunEvent } from '../src/core/types'
import { computeHunks } from '../src/core/diff/hunks'

const h = vi.hoisted(() => ({
  replies: [] as Record<string, unknown>[],
  rewinds: [] as Record<string, unknown>[],
  saves: [] as Record<string, unknown>[]
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = () => () => undefined
  api.permissions.reply = async (o) => { h.replies.push(o as Record<string, unknown>) }
  const rewind = api.sessions.rewind!
  api.sessions.rewind = async (o) => { h.rewinds.push(o as Record<string, unknown>); return rewind(o) }
  const save = api.rules!.initSave
  api.rules!.initSave = async (o) => { h.saves.push(o as Record<string, unknown>); return save(o) }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, replyPermission, rewindTo, startInit, saveInitDraft, openInitDialog } from '../src/renderer/src/state/store'
import { PermissionCard } from '../src/renderer/src/components/eingabe/Karten'
import { HunkList, rejectedHunks, handleRunEventForTests, diffLines } from '../src/renderer/src/components/ChangesPanel'
import { UserActions, RewindBox } from '../src/renderer/src/components/MessageActions'
import InitDialog from '../src/renderer/src/components/InitDialog'
import { loopNoteText } from '../src/renderer/src/components/TaskList'
import { parseSlashCommand, filterCommands } from '../src/renderer/src/lib/commands'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const TEN = Array.from({ length: 10 }, (_, i) => `zeile ${i + 1}`).join('\n') + '\n'
const TEN_CHANGED = TEN.replace('zeile 1\n', 'ERSTE\n').replace('zeile 9\n', 'NEUNTE\n')
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

let booted = false
let sessionId = ''
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.replies.length = 0
  h.rewinds.length = 0
  h.saves.length = 0
  const s = await getApi().sessions.create({ cwd: '/tmp/erfunden-14b', mode: 'auto' })
  s.messages = [
    { role: 'user', content: 'Erfundene Aufgabe eins', createdAt: 10, runId: 'r-1' },
    { role: 'assistant', content: '## Fertig', createdAt: 11 },
    { role: 'user', content: 'Erfundene Aufgabe zwei', createdAt: 20, runId: 'r-2' },
    { role: 'assistant', content: '## Fertig', createdAt: 21 }
  ]
  // Anzeige mit erfundenem Verlauf; die Mock-Sitzung selbst bleibt leer (der Mock kopiert beim Anlegen)
  sessionId = s.id
  setStateForTests({ settings: DEFAULT_SETTINGS, session: s as never, activeRunId: null, runs: [], toasts: [], permissions: [], initDraft: null, composerInsert: null })
})

describe('Berechtigungskarte mit Aenderungsbloecken', () => {
  const preview: EditPreview = { path: 'a.txt', exists: true, startLine: 1, endLine: 10, oldText: TEN, newText: TEN_CHANGED, truncated: false, hunks: computeHunks(TEN, TEN_CHANGED) }

  it('zeigt jeden Block mit Haken (anfangs alle an) und die normalen Knoepfe; Antwort mit hunks erreicht den Hauptprozess', async () => {
    const call = { id: 'c-14b', name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }
    handleRunEventForTests({ type: 'permission_request', runId: 'r-p', call, preview } as RunEvent)
    const html = renderToStaticMarkup(<PermissionCard p={{ runId: 'r-p', call }} />)
    const text = visibleText(html)
    expect(html).toContain('Änderungsblöcke in a.txt')
    expect(text).toContain('Block 1')
    expect(text).toContain('Block 2')
    expect(html.match(/type="checkbox"/g)).toHaveLength(2)
    expect(html.match(/checked=""/g)).toHaveLength(2)
    expect(text).toContain('Darf Forge a.txt schreiben?')
    expect(text).toContain('Ja, in diesem Auftrag immer')
    expect(text).not.toContain('Ausgewählte übernehmen')
    await replyPermission({ runId: 'r-p', call }, true, false, undefined, [1])
    expect(h.replies.at(-1)).toEqual({ runId: 'r-p', callId: 'c-14b', allow: true, always: false, hunks: [1] })
    await replyPermission({ runId: 'r-p', call }, false, false, undefined, [1])
    expect(h.replies.at(-1)).toEqual({ runId: 'r-p', callId: 'c-14b', allow: false, always: false }) // Ablehnen ohne hunks
  })

  it('Blockliste: abgewaehlter Block "wird verworfen", rejectedHunks liefert ihn; Diff-Funktion kommt aus dem Kern', () => {
    const hunks = computeHunks(TEN, TEN_CHANGED)
    const html = renderToStaticMarkup(<HunkList hunks={hunks} selected={new Set([0])} onToggle={() => undefined} label="Blöcke" />)
    expect(visibleText(html)).toContain('wird verworfen')
    expect(html).toContain('w14-hunk off')
    expect(rejectedHunks(hunks, new Set([0]))).toEqual([1])
    expect(diffLines('a', 'b').map((l) => l.kind)).toEqual(['-', '+'])
    expect(loopNoteText('partial', 'a.txt: 1 von 2 Änderungsblöcken übernommen')).toBe('Teilweise übernommen: a.txt: 1 von 2 Änderungsblöcken übernommen')
  })
})

describe('Zurueckspulen', () => {
  it('Knopf an eigenen Nachrichten, Vorschau-Box laedt, Store kuerzt den Verlauf und legt den Text ins Eingabefeld', async () => {
    expect(visibleText(renderToStaticMarkup(<UserActions content="x" disabled={false} onEdit={() => undefined} onRewind={() => undefined} />))).toContain('Zurückspulen')
    expect(visibleText(renderToStaticMarkup(<UserActions content="x" disabled={false} onEdit={() => undefined} />))).not.toContain('Zurückspulen')
    const msg = { role: 'user' as const, content: 'Erfundene Aufgabe zwei', createdAt: 20 }
    expect(visibleText(renderToStaticMarkup(<RewindBox sessionId={sessionId} messageIndex={2} msg={msg} onDone={() => undefined} />))).toContain('Prüfe, was zurückgesetzt würde')
    setStateForTests({ memoryNotes: { 'mock-run': [{ id: 'p1', title: 'Erfundener Punkt' }] } as never })
    const r = await rewindTo(sessionId, 0, { files: true, keepCopy: true, createdAt: 10, text: 'Erfundene Aufgabe eins' })
    expect(getState().memoryNotes['mock-run']).toBeUndefined() // Karten entfernter Auftraege verschwinden
    expect(r).not.toBeNull()
    expect(h.rewinds.at(-1)).toEqual({ sessionId, messageIndex: 0, files: true, keepCopy: true, createdAt: 10, text: 'Erfundene Aufgabe eins' })
    expect(getState().session?.messages).toEqual([])
    expect(getState().toasts.at(-1)?.text).toMatch(/Zurückgespult/)
    expect(getState().composerInsert).toBeNull() // Mock-Sitzung war leer gespeichert -> kein Text
  })

  it('ChatView setzt den Knopf ein und reicht die Nachricht an die Vorschau weiter (eindeutige Zuordnung)', () => {
    const src = readFileSync('src/renderer/src/components/ChatView.tsx', 'utf8')
    expect(src).toContain('onRewind={() => setRewinding(index)}')
    expect(src).toContain('<RewindBox sessionId={session.id} messageIndex={index} msg={msg}')
  })
})

describe('/init und globale Regeln', () => {
  it('/init ist ein Befehl; Vorschlag oeffnet den Dialog, Speichern schickt den bearbeiteten Text mit dem gesehenen Stand', async () => {
    expect(parseSlashCommand('/init')).toEqual({ name: 'init', arg: '', known: true })
    expect(filterCommands('in').map((c) => c.name)).toContain('init')
    await startInit()
    const d = getState().initDraft
    expect(d?.draft).toContain('## Prüfbefehl')
    const text = visibleText(renderToStaticMarkup(<InitDialog />))
    expect(text).toContain('FORGE.md anlegen')
    expect(text).toContain('gespeichert wird erst mit „Speichern“')
    expect(await saveInitDraft('# Erfunden\n')).toBe(true)
    expect(h.saves.at(-1)).toEqual({ sessionId, content: '# Erfunden\n', expectCurrent: '' })
    expect(getState().initDraft).toBeNull()
    openInitDialog(null)
    expect(renderToStaticMarkup(<InitDialog />)).toBe('')
  })

  it('Pruefung: Speichern schreibt ins Projekt des Vorschlags, auch wenn inzwischen eine andere Unterhaltung offen ist (Strg+N)', async () => {
    await startInit()
    expect(getState().initDraft?.sessionId).toBe(sessionId)
    const other = await getApi().sessions.create({ cwd: '/tmp/erfunden-anderes-projekt', mode: 'auto' })
    setStateForTests({ session: other as never })
    expect(await saveInitDraft('# Erfunden\n')).toBe(true)
    expect(h.saves.at(-1)?.sessionId).toBe(sessionId)
  })

  it('/init ohne offene Unterhaltung: Hinweis statt Dialog', async () => {
    setStateForTests({ session: null })
    await startInit()
    expect(getState().initDraft).toBeNull()
    expect(getState().toasts.at(-1)?.text).toMatch(/offenen Chat/)
  })

})
