// Welle 74: Die gemerkte Chat-Liste (PC noch nicht da) steht in derselben Reihenfolge und Einteilung wie die echte. Nur erfundene Titel.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const speicher = vi.hoisted(() => new Map<string, string>())
vi.mock('@capacitor/preferences', () => ({
  Preferences: { get: async ({ key }: { key: string }) => ({ value: speicher.get(key) ?? null }), set: async ({ key, value }: { key: string; value: string }) => { speicher.set(key, value) }, remove: async ({ key }: { key: string }) => { speicher.delete(key) } }
}))
import { ladeChats, ladeProjekte, loescheChats, MAX_CHATS, merkeChats } from '../src/lib/chatliste'
import { groupAppSessions, zuletzt } from '../src/lib/sessions'
import type { SessionSummary } from '../src/lib/types'

const A = 'C:\\Erfunden\\wetter', B = 'C:\\Erfunden\\notizen'
const S = (id: string, cwd: string, neu: number, x: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: id, cwd, updatedAt: neu, createdAt: 1, lastUserAt: neu, messageCount: 2, ...x })
const bild = (l: SessionSummary[], p: readonly string[]): unknown => ({ gruppen: groupAppSessions(l, '', p).groups.map((g) => [g.key, g.items.map((s) => s.id), [...g.zweige]]), zuletzt: zuletzt(l).map((s) => s.id) })
beforeEach(async () => { await loescheChats(); speicher.clear() })

describe('Gemerkte Chat-Liste', () => {
  it('ohne PC steht dasselbe da wie mit PC: Reihenfolge, Abzweige, Unterordner, eigener Name', async () => {
    const liste = [
      S('alt-mit-lauf', B, 10, { updatedAt: 9999 }), S('neu', A, 300), S('abzweig', A, 200, { parentId: 'neu' }),
      S('unter', `${B}\\src`, 5), S('lose', 'C:\\x', 250, { noFolder: true, titleManual: true }), S('alter-pc', A, 7, { lastUserAt: undefined })
    ]
    await merkeChats(liste, [], [A, B])
    const da = await ladeChats() as SessionSummary[], projekte = await ladeProjekte()
    expect(bild(da, projekte)).toEqual(bild(liste, [A, B]))
    expect(projekte).toEqual([A, B])
    expect(da.filter((s) => s.titleManual).map((s) => s.id)).toEqual(['lose'])
  })
  it('gekuerzt wird nach derselben Zeit; ein alter angehefteter Chat bleibt dabei, Archiviertes faellt zuerst weg', async () => {
    const viele = Array.from({ length: 80 }, (_x, i) => S(`s${i}`, A, 1000 - i, { updatedAt: i }))
    await merkeChats([...viele, S('fest', A, 1, { pinned: true }), S('archiv', A, 5000, { archived: true, pinned: true })], [], [A])
    const da = await ladeChats()
    expect(da).toHaveLength(MAX_CHATS)
    expect(da.map((s) => s.id).sort()).toEqual(['fest', ...Array.from({ length: MAX_CHATS - 1 }, (_x, i) => `s${i}`)].sort())
  })
  it('Entkoppeln loescht auch die Projekte; Unlesbares ist leer', async () => {
    await merkeChats([S('a', A, 1)], [], [A])
    await loescheChats()
    expect([...speicher.keys()]).toEqual([])
    speicher.set('forge.projekte', '{kaputt')
    expect(await ladeProjekte()).toEqual([])
  })
})
