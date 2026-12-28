// Was der PC der Handy-App fuer Chatliste und Luecken mitgibt: letzter Stand der Pruefung (main/sessions.ts, core/pruefstand.ts). Erfundene Chats.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir, on: () => undefined, whenReady: () => Promise.resolve() }, powerMonitor: { on: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { writeFileAtomicSync } = await import('../src/core/fs-atomic')
  return { dataDir: () => h.dir, writeJsonAtomic: (p: string, d: unknown) => writeFileAtomicSync(p, JSON.stringify(d, null, 2)) }
})
import { pruefungVon } from '../src/core/pruefstand'
import { appendMessages, createSession, flushSessions, listSessions, setSessionBusyCheck } from '../src/main/sessions'

let proj = ''
beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-w74-stand-')); proj = mkdtempSync(join(tmpdir(), 'forge-w74-stand-p-')); setSessionBusyCheck(() => false) })
afterEach(() => { flushSessions({ forget: true }); rmSync(h.dir, { recursive: true, force: true }); rmSync(proj, { recursive: true, force: true }) })
let t = 1000
const ich = (x: string, runId: string, mehr: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content: x, runId, createdAt: ++t, ...mehr })
const pruef = (content: string, ok: boolean): ChatMessage => ({ role: 'tool', toolName: 'verify', toolCallId: `c${++t}`, content, ok, createdAt: ++t })
const stand = (id: string): unknown => listSessions().find((s) => s.id === id)!.stand

describe('letzter Stand der Prüfung in der Chatliste', () => {
  it('zählt nur der jüngste Auftrag, dort die letzte Prüfung; die versteckte Titel-Nachfrage stört nicht', () => {
    const id = createSession(proj, 'auto', 'm').id
    appendMessages(id, [ich('Bau es', 'r1'), pruef('VERIFY ROT (exit 1)\nTests  1 failed | 48 passed (49)', false)], null)
    expect(stand(id)).toEqual({ text: '1 Test rot', gut: false })
    appendMessages(id, [pruef('VERIFY GRÜN: npm test · 49 passed (49)', true), ich('Titel?', 'r1', { hidden: 'title' }), { role: 'assistant', content: '', hidden: 'title', createdAt: ++t }], null)
    expect(stand(id)).toEqual({ text: '49 Tests grün', gut: true })
    appendMessages(id, [ich('Noch zwei', 'r3'), { role: 'assistant', content: '', createdAt: ++t, toolCalls: [{ id: 'w1', name: 'edit_file', arguments: { path: 'src/a.ts' } }, { id: 'w2', name: 'write_file', arguments: { path: 'src\\B.ts' } }, { id: 'w3', name: 'edit_file', arguments: { path: 'SRC/b.ts' } }, { id: 'w4', name: 'edit_file', arguments: { path: 'c.ts' } }] }, { role: 'tool', toolName: 'edit_file', toolCallId: 'w4', content: 'nicht gefunden', ok: false, createdAt: ++t }], null)
    expect(stand(id)).toEqual({ text: '2 Dateien geändert', gut: true })
    appendMessages(id, [ich('Danke', 'r2'), { role: 'assistant', content: 'Gern.', createdAt: ++t }], null)
    expect(stand(id)).toBeUndefined()
  })
  it('übersteht den Neustart: der Merkzettel der Liste kennt ihn, ohne den Chat zu öffnen', () => {
    const id = createSession(proj, 'auto', 'm').id
    appendMessages(id, [ich('Bau es', 'r1'), pruef('VERIFY GRÜN: npm test · 1 passed (1)', true)], null)
    listSessions()
    flushSessions({ forget: true })
    expect(stand(id)).toEqual({ text: '1 Test grün', gut: true })
  })
  it('ohne gezählte Tests: grün, rot oder nicht fertig', () => {
    const p = (aus: string, ok?: boolean): string => pruefungVon([{ name: 'verify', aus, ok }])!.text
    expect([p('VERIFY GRÜN (exit 0)', true), p('VERIFY ROT (exit 2)\nerror TS1', false), p('VERIFY ZEITLIMIT nach 60 s', false)]).toEqual(['Prüfung grün', 'Prüfung rot', 'Prüfung nicht fertig geworden'])
    expect(pruefungVon([{ name: 'run_command', aus: 'x', ok: true }])).toBeNull()
  })
})
