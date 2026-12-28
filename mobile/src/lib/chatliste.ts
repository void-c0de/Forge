// Letzter bekannter Stand der Chat-Liste (nur Titel, Projekt, Zustand, letzter Stand („49 Tests grün“) und was die Reihenfolge braucht; hoechstens 50, nie Nachrichten)
// samt Projektordnern im privaten Speicher der App, damit die Startseite nicht leer ist, solange der PC gesucht wird, und nicht
// umspringt, wenn er da ist. Beim Trennen geloescht.
import { Preferences } from '@capacitor/preferences'
import type { RunSummary, SessionSummary } from './types'
import { neuZeit } from './sessions'

const KEY = 'forge.chatliste', PROJEKTE = 'forge.projekte'
export const MAX_CHATS = 50
export type ChatZustand = 'laeuft' | 'wartet' | 'ruhig'
export interface GemerkterChat { id: string; title: string; cwd: string; project?: string; noFolder?: boolean; pinned?: boolean; archived?: boolean; updatedAt: number; createdAt?: number; /** danach wird sortiert (neuZeit) */ lastUserAt: number; /** Abzweig von */ parentId?: string; titleManual?: boolean; zustand: ChatZustand; /** letzter Stand in Worten, wie in der Liste */ diff?: SessionSummary['diff']; lastRun?: SessionSummary['lastRun']; stand?: SessionSummary['stand'] }

export function merkbar(sessions: SessionSummary[], runs: RunSummary[]): GemerkterChat[] {
  const st = new Map(runs.map((r) => [r.sessionId, r.status === 'running' ? 'laeuft' : r.status === 'queued' ? 'wartet' : 'ruhig'] as const))
  const rang = (s: SessionSummary): number => (s.archived ? 2 : s.pinned ? 0 : 1) // Platz fuer hoechstens 50: Angeheftete bleiben, Archiviertes faellt zuerst weg
  return [...sessions].sort((a, b) => rang(a) - rang(b) || neuZeit(b) - neuZeit(a)).slice(0, MAX_CHATS).map((s) => ({
    id: s.id, title: String(s.title).slice(0, 200), cwd: s.cwd, updatedAt: s.updatedAt, lastUserAt: neuZeit(s), zustand: st.get(s.id) ?? 'ruhig',
    ...(s.createdAt !== undefined ? { createdAt: s.createdAt } : {}), ...(s.parentId ? { parentId: s.parentId } : {}), ...(s.titleManual ? { titleManual: true } : {}),
    ...(s.project !== undefined ? { project: s.project } : {}), ...(s.noFolder ? { noFolder: true } : {}), ...(s.pinned ? { pinned: true } : {}), ...(s.archived ? { archived: true } : {}),
    ...(s.diff ? { diff: s.diff } : {}), ...(s.lastRun ? { lastRun: s.lastRun } : {}), ...(s.stand ? { stand: s.stand } : {})
  }))
}

const zuletzt: Record<string, string> = {}
async function merke(key: string, wert: unknown): Promise<void> {
  const v = JSON.stringify(wert)
  if (v === zuletzt[key]) return
  zuletzt[key] = v
  try { await Preferences.set({ key, value: v }) } catch { /* nur Komfort */ }
}
/** projekte = Projektordner vom PC: Ohne sie staende ein Chat aus einem Unterordner als eigene Gruppe da. */
export async function merkeChats(sessions: SessionSummary[], runs: RunSummary[], projekte: readonly string[] = []): Promise<void> {
  await Promise.all([merke(KEY, merkbar(sessions, runs)), merke(PROJEKTE, projekte.slice(0, 200))])
}
export async function ladeChats(): Promise<GemerkterChat[]> {
  try {
    const x = JSON.parse((await Preferences.get({ key: KEY })).value ?? '[]') as unknown
    return Array.isArray(x) ? x.filter((c): c is GemerkterChat => !!c && typeof c.id === 'string' && typeof c.title === 'string' && typeof c.cwd === 'string').slice(0, MAX_CHATS) : []
  } catch { return [] }
}
export async function ladeProjekte(): Promise<string[]> {
  try {
    const x = JSON.parse((await Preferences.get({ key: PROJEKTE })).value ?? '[]') as unknown
    return Array.isArray(x) ? x.filter((p): p is string => typeof p === 'string') : []
  } catch { return [] }
}
/** Kennungen der Chats eines gerade nicht gewaehlten PCs. */
export async function chatsVon(pc: string): Promise<string[]> {
  try { return (JSON.parse((await Preferences.get({ key: `${KEY}.${pc}` })).value ?? '[]') as { id?: unknown }[]).flatMap((c) => (typeof c?.id === 'string' ? [c.id] : [])) } catch { return [] }
}
/** pc = Liste eines gerade nicht gewaehlten PCs. */
export async function loescheChats(pc?: string): Promise<void> {
  for (const key of [KEY, PROJEKTE]) {
    if (!pc) delete zuletzt[key]
    try { await Preferences.remove({ key: pc ? `${key}.${pc}` : key }) } catch { /* egal */ }
  }
}
/** Wechsel zu einem anderen PC: dessen Liste kommt nach vorn, die bisherige wird fuer spaeter beiseitegelegt. */
export async function tauscheChats(von: string | null, zu: string): Promise<void> {
  for (const key of [KEY, PROJEKTE]) {
    delete zuletzt[key]
    try {
      const alt = (await Preferences.get({ key })).value
      const neu = (await Preferences.get({ key: `${key}.${zu}` })).value
      if (von && alt) await Preferences.set({ key: `${key}.${von}`, value: alt })
      if (neu) await Preferences.set({ key, value: neu }); else await Preferences.remove({ key })
      await Preferences.remove({ key: `${key}.${zu}` })
    } catch { /* nur Komfort */ }
  }
}
