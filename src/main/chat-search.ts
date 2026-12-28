// Welle 14 Teil 3: Volltextsuche ueber Chats - NUR fuer die Oberflaeche (Seitenleiste). Laeuft im Main-Prozess ueber
// <Datenordner>/sessions/*.json. Der Agent hat KEINEN Zugriff (kein Tool, keine RunOptions; Regel 5a: Chats liest kein Agent).
// Gesucht wird im Titel/Tags und im sichtbaren Text von Nutzer- und Assistenten-Nachrichten (ohne Harness-Bloecke, ohne Anhaenge,
// ohne Tool-Ausgaben und Nachdenken). Reine Funktionen ohne Electron-Import (test/welle14c-*.test.ts).
import { z } from 'zod'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { CHAT_SEARCH_MAX_MATCHES, CHAT_SEARCH_MAX_SESSIONS, CHAT_SEARCH_MIN_CHARS, type ChatSearchHit, type ChatSearchMatch, type Session } from '../core/types'
import { zuletztGeschrieben } from '../core/chat-ordnung'
import { leseChat, zeilenGroesse } from './chat-ablage'
import { lesbar } from '../core/zitat'
import { isHarnessMessage, isNotOwnMessage, ohneVermerk, visibleUserText } from '../core/prompts/harness-display'
import { fold, parseQuery } from '../core/search-terms'

export { fold, parseQuery }

/** Laengster Text je Nachricht im Index (sehr lange Antworten werden hinten abgeschnitten). */
const MAX_TEXT_CHARS = 50_000
/** Ausschnitt: so viele Zeichen vor bzw. nach dem Treffer. */
const SNIPPET_BEFORE = 60
const SNIPPET_AFTER = 110

interface IndexedText { i: number; role: 'user' | 'assistant'; text: string; low: string; createdAt: number }
export interface IndexEntry {
  id: string
  title: string
  cwd: string
  updatedAt: number
  /** Welle 74: Reihenfolge der Treffer wie in der Leiste (zuletzt selbst beschrieben zuerst, core/chat-ordnung.ts) */
  neu: number
  noFolder?: boolean
  meta: string // Titel + Tags (klein)
  texts: IndexedText[]
}

/** Durchsuchbare Teile einer Sitzung (sichtbarer Text). */
export function indexSession(s: Pick<Session, 'id' | 'title' | 'cwd' | 'updatedAt' | 'messages' | 'tags' | 'noFolder'> & { createdAt?: number; lastUserAt?: number }): IndexEntry {
  const texts: IndexedText[] = []
  ;(s.messages ?? []).forEach((m, i) => {
    if (!m || typeof m.content !== 'string') return
    if (m.role === 'user') {
      if (isHarnessMessage(m) || isNotOwnMessage(m)) return
      const text = lesbar(visibleUserText(m.content), m.zitate).trim()
      if (text) texts.push({ i, role: 'user', text: text.slice(0, MAX_TEXT_CHARS), low: fold(text.slice(0, MAX_TEXT_CHARS)), createdAt: m.createdAt ?? 0 })
    } else if (m.role === 'assistant') {
      const text = ohneVermerk(m.content).trim()
      if (text) texts.push({ i, role: 'assistant', text: text.slice(0, MAX_TEXT_CHARS), low: fold(text.slice(0, MAX_TEXT_CHARS)), createdAt: m.createdAt ?? 0 })
    }
  })
  return { id: s.id, title: s.title || 'Neue Unterhaltung', cwd: s.cwd, updatedAt: s.updatedAt ?? 0, neu: zuletztGeschrieben({ createdAt: s.updatedAt ?? 0, ...s }), ...(s.noFolder ? { noFolder: true } : {}), meta: fold([s.title, ...(s.tags ?? [])].join(' ')), texts }
}

/** Nur fuer die Anzeige: Markdown-Zeichen weg („## Fertig“, Rauten am Zeilenanfang, **, ` und Rückstriche davor). Pfade wie C:\Projekte bleiben ganz. */
const ohneZeichen = (t: string): string => t.replace(/^\s*##[^\S\n]*Fertig[^\S\n]*$/gim, '').replace(/^\s*#{1,6}[^\S\n]+/gm, '').replace(/\\(?=[*_`#[\]])/g, '').replace(/\*\*|`/g, '')
/** Ausschnitt um den ersten Treffer (Leerraum zusammengefasst, … an abgeschnittenen Enden). */
export function snippetFor(text: string, low: string, terms: string[]): string {
  let pos = -1
  let len = 0
  for (const t of terms) {
    const p = low.indexOf(t)
    if (p >= 0 && (pos < 0 || p < pos)) { pos = p; len = t.length }
  }
  // Kleinschreibung kann die Laenge aendern (selten) - dann vom Anfang
  if (pos < 0 || low.length !== text.length) pos = 0
  let start = Math.max(0, pos - SNIPPET_BEFORE)
  if (start > 0) { const sp = text.lastIndexOf(' ', start + 12); if (sp > start - 20 && sp < pos) start = sp + 1 }
  let end = Math.min(text.length, pos + len + SNIPPET_AFTER)
  if (end < text.length) { const sp = text.indexOf(' ', end - 12); if (sp >= 0 && sp < end + 20) end = sp }
  return `${start > 0 ? '… ' : ''}${ohneZeichen(text.slice(start, end)).replace(/\s+/g, ' ').trim()}${end < text.length ? ' …' : ''}`
}

/** Suche in vorbereiteten Eintraegen: neueste Unterhaltung zuerst, je Unterhaltung hoechstens CHAT_SEARCH_MAX_MATCHES Ausschnitte. */
export function searchIndex(entries: IndexEntry[], query: string, limit = CHAT_SEARCH_MAX_SESSIONS): ChatSearchHit[] {
  const terms = parseQuery(query)
  if (!terms.length || terms.join('').length < CHAT_SEARCH_MIN_CHARS) return []
  const hits: ChatSearchHit[] = []
  for (const e of [...entries].sort((a, b) => (b.neu - a.neu) || (b.updatedAt - a.updatedAt))) {
    const titleMatch = terms.every((t) => e.meta.includes(t.replace(/^#/, '')))
    const found = e.texts.filter((x) => terms.every((t) => x.low.includes(t)))
    if (!titleMatch && !found.length) continue
    const matches: ChatSearchMatch[] = found.slice(0, CHAT_SEARCH_MAX_MATCHES).map((x) => ({ messageIndex: x.i, role: x.role, snippet: snippetFor(x.text, x.low, terms), createdAt: x.createdAt }))
    hits.push({ sessionId: e.id, title: e.title, cwd: e.cwd, updatedAt: e.updatedAt, ...(e.noFolder ? { noFolder: true } : {}), titleMatch, matches, total: found.length })
    if (hits.length >= limit) break
  }
  return hits
}

/** Index je Datei (mtime + Groesse, angehaengte Zeilen); nur geaenderte Dateien werden neu gelesen. */
const cache = new Map<string, { mtimeMs: number; size: number; lines: number; entry: IndexEntry | null }>()
/** Der Index haelt die Texte aller Chats im Speicher - nach der Suche wieder freigeben (der Arbeitsspeicher gehoert dem Modell). */
export const SEARCH_CACHE_MS = 2 * 60_000
let forget: ReturnType<typeof setTimeout> | null = null
function forgetLater(): void {
  if (forget) clearTimeout(forget)
  forget = setTimeout(() => { forget = null; cache.clear() }, SEARCH_CACHE_MS)
  forget.unref?.()
}

/** Alle Sitzungen eines Ordners durchsuchen (kaputte Dateien werden uebersprungen). mapCwd: Pfad-Zuordnung (Dual-Boot). */
export function searchChatsIn(dir: string, query: string, o: { limit?: number; mapCwd?: (cwd: string) => string } = {}): ChatSearchHit[] {
  if (!parseQuery(query).length) return []
  let files: string[]
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }
  forgetLater()
  const seen = new Set<string>()
  const entries: IndexEntry[] = []
  for (const f of files) {
    const p = join(dir, f)
    seen.add(p)
    try {
      const st = statSync(p)
      const lines = zeilenGroesse(p)
      let c = cache.get(p)
      if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size || c.lines !== lines) {
        let entry: IndexEntry | null = null
        try {
          const s = leseChat(p).s // samt angehaengter Zeilen
          if (s && typeof s.id === 'string' && Array.isArray(s.messages)) entry = indexSession(s)
        } catch { entry = null }
        c = { mtimeMs: st.mtimeMs, size: st.size, lines, entry }
        cache.set(p, c)
      }
      if (c.entry) entries.push(o.mapCwd ? { ...c.entry, cwd: o.mapCwd(c.entry.cwd) } : c.entry)
    } catch { /* Datei verschwunden */ }
  }
  for (const k of [...cache.keys()]) if (k.startsWith(dir) && !seen.has(k)) cache.delete(k)
  return searchIndex(entries, query, o.limit ?? CHAT_SEARCH_MAX_SESSIONS)
}

/** Von main/ipc.ts aufgerufen. Nur fuer die Oberflaeche des PCs (Kanal nicht im Fernzugriff). */
export function registerChatSearchIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./datadir')]).then(([{ ipcMain }, settings, datadir]) => {
    ipcMain.handle(IPC.SESSION_SEARCH, (_e, o: unknown) => {
      const { query, limit } = z.object({ query: z.string().max(500), limit: z.number().int().positive().max(100).optional() }).parse(o)
      return searchChatsIn(join(settings.dataDir(), 'sessions'), query, { limit, mapCwd: (c) => datadir.localPath(c) })
    })
  })
}
