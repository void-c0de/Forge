// Welle 9 (Agent UI-C): Verlauf-Gruppierung, Status, Suche, relative Zeit, Tags. Reine Funktionen, ohne DOM.
import { describe, it, expect } from 'vitest'
import { leiste, type LeistenGruppe } from './lib/leiste'
import { relativeTime, itemStatus, matchesFilter, parseTags } from './lib/history'
import type { SessionSummary, RunSummary } from '../../core/types'

const ids = (g?: LeistenGruppe): string[] => (g?.chats ?? []).flatMap((c) => [c.item, ...c.zweige].map((i) => i.summary.id))

const NOW = new Date(2026, 9, 5, 15, 0).getTime()
const S = (id: string, cwd: string, ago: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: 'Chat ' + id, cwd, updatedAt: NOW - ago, ...extra })
const R = (sessionId: string, status: RunSummary['status'], endedAgo?: number, startedAgo = 60 * 60_000): RunSummary =>
  ({ runId: 'r' + sessionId + status, sessionId, title: '', status, startedAt: NOW - startedAgo, endedAt: endedAgo === undefined ? undefined : NOW - endedAgo, verifyGreen: false })

describe('Welle 9 Verlauf', () => {
  it('gruppiert nach Projekt, neuestes Projekt und neuester Chat zuerst, Angeheftete oben in ihrem Projekt', () => {
    const { gruppen } = leiste({ runs: [], sessions: [S('a', 'C:\\p\\alpha', 5000), S('b', 'C:\\p\\beta', 1000), S('c', 'C:\\p\\alpha', 100, { pinned: true }), S('d', 'C:\\p\\alpha', 2000)] })
    expect(gruppen.map((p) => p.name)).toEqual(['alpha', 'beta'])
    expect(ids(gruppen[0])).toEqual(['c', 'd', 'a'])
  })
  it('leere bekannte Projekte erscheinen als Kopf, bei Suche nicht', () => {
    expect(leiste({ sessions: [], runs: [], projects: ['C:\\leer'] }).gruppen).toMatchObject([{ cwd: 'C:\\leer', name: 'leer', chats: [], zahl: 0 }])
    expect(leiste({ sessions: [], runs: [], suche: 'x', projects: ['C:\\leer'] }).gruppen).toEqual([])
  })
  it('Projektpfad-Vergleich ohne Gross/klein', () => {
    const { gruppen } = leiste({ sessions: [S('a', 'C:\\P\\Alpha', 10)], runs: [], projects: ['c:\\p\\alpha'] })
    expect(gruppen).toHaveLength(1)
    expect(ids(gruppen[0])).toHaveLength(1)
  })
  it('Fork-Badge ueber parentId', () => {
    const { gruppen } = leiste({ sessions: [S('f', '/x', 1, { parentId: 'a' }), S('a', '/x', 2)], runs: [] })
    expect(gruppen[0]!.chats.flatMap((c) => [c.item, ...c.zweige]).map((i) => [i.summary.id, i.isFork])).toEqual([['a', false], ['f', true]])
  })
  const NEU = (): boolean => true
  it('Status aus juengstem Lauf: laeuft, fertig und noch nicht angesehen, rot', () => {
    expect(itemStatus('a', [R('a', 'running')], NEU)).toBe('running')
    expect(itemStatus('a', [R('a', 'success', 60_000)], NEU)).toBe('done')
    expect(itemStatus('a', [R('a', 'success', 60_000)], () => false)).toBe(null) // schon angesehen
    expect(itemStatus('a', [R('a', 'incomplete', 1)], NEU)).toBe('failed')
    expect(itemStatus('a', [R('a', 'error', 1)], NEU)).toBe('failed')
    expect(itemStatus('a', [R('a', 'aborted', 1)], NEU)).toBe(null)
    expect(itemStatus('a', [R('a', 'error', 1, 5000), R('a', 'running', undefined, 100)], NEU)).toBe('running')
    expect(itemStatus('b', [R('a', 'running')], NEU)).toBe(null)
  })
  it('Suche findet Titel, Tags und Projekt; alle Woerter muessen passen', () => {
    const s = S('a', '/home/forge', 1, { title: 'Parser reparieren', tags: ['bug', 'cpp'] })
    expect(matchesFilter(s, 'parser')).toBe(true)
    expect(matchesFilter(s, '#BUG')).toBe(true)
    expect(matchesFilter(s, 'forge cpp')).toBe(true)
    expect(matchesFilter(s, 'parser ui')).toBe(false)
    expect(matchesFilter(s, '  ')).toBe(true)
    expect(ids(leiste({ sessions: [s, S('b', '/home/forge', 2)], runs: [], suche: 'bug' }).gruppen[0])).toHaveLength(1)
  })
  it('relativeTime', () => {
    expect(relativeTime(NOW - 10_000, NOW)).toBe('gerade eben')
    expect(relativeTime(NOW - 5 * 60_000, NOW)).toBe('vor 5 Min')
    expect(relativeTime(NOW - 3 * 3600_000, NOW)).toBe('vor 3 Std')
    expect(relativeTime(NOW - 24 * 3600_000, NOW)).toBe('gestern')
    expect(relativeTime(NOW - 4 * 24 * 3600_000, NOW)).toBe('vor 4 Tagen')
    expect(relativeTime(new Date(2026, 6, 1).getTime(), NOW)).toBe('01.07.')
    expect(relativeTime(NOW + 5000, NOW)).toBe('gerade eben')
  })
  it('parseTags', () => {
    expect(parseTags(' bug, #ui ,, Bug, cpp ')).toEqual(['bug', 'ui', 'cpp'])
    expect(parseTags('')).toEqual([])
  })
})
