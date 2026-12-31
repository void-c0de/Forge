// Welle 7 (Agent CORE-C): SESSION_FORK, SESSION_EXPORT, FILES_SUGGEST, VERIFY_NOW.
//
// Die Logik (Markdown-Export, Dateisuche fuer "@datei", Pruefbefehl ausserhalb eines Laufs) steckt in reinen Funktionen
// ohne Electron-Import, damit test/fork.test.ts sie im vitest-Lauf pruefen kann. 'electron', Einstellungen und Sitzungen
// werden erst in registerForkIpc dynamisch geladen (wie in attachments.ts / backups.ts).
import { samePath } from '../core/platform'
import { titelAnzeige } from '../core/title'
import { z } from 'zod'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { VERIFY_TIMEOUT, type ChatMessage, type FileSuggestion, type FolderInfo, type RunChanges, type Session, type ToolCall } from '../core/types'
import { DEFAULT_IGNORE } from '../core/tools/list_files'
import { isIgnored, parseGitignore, type IgnoreRule } from '../core/gitignore'
import { peekRepoMap } from '../core/context/repomap'
import { modellNameOf } from '../core/llm/engine'
import { addSink } from './bus'
import { detectVerifyCommand, readForgeConfig } from '../core/verify/detect'
import { applyVerifyChoice, verifyChoiceOf, verifyProjectInfo, VERIFY_CHOICE_FILE } from '../core/verify/verify-choice'
import { runShell } from '../core/tools/run_command'
import { trimOutput } from '../core/tools/output'
import { NO_VERIFY_MSG } from '../core/tools/verify'
import { ROT_TROTZ_NULL, verschwiegeneRote } from '../core/verify/verschluckt'
import { isHarnessMessage, isLocalNotice, ohneVermerk, splitUserContent } from '../core/prompts/harness-display'
import { wunschZeilen } from '../core/zwischen'

// ---------------------------------------------------------------------------
// Export als Markdown
// ---------------------------------------------------------------------------

/** Wichtigstes Argument eines Tool-Aufrufs fuer die Einzeiler-Zeile im Export (Pfad, Befehl, Suchbegriff …). */
export function toolArgSummary(c: ToolCall): string {
  const a = c.arguments ?? {}
  const v = a.path ?? a.command ?? a.query ?? a.url ?? a.pattern ?? a.title ?? a.name
  if (v === undefined || v === null) return ''
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s.length > 120 ? s.slice(0, 119) + '…' : s
}

/** Ergebnis eines Tool-Aufrufs aus der zugehoerigen Tool-Nachricht: ok / Fehler / abgelehnt / ohne Ergebnis. */
function toolStatus(result: ChatMessage | undefined): string {
  if (!result) return 'ohne Ergebnis'
  if (/vom Benutzer abgelehnt/i.test(result.content)) return 'abgelehnt'
  if (typeof result.ok === 'boolean') return result.ok ? 'ok' : 'Fehler'
  // Aeltere Verlaeufe ohne ok-Feld: an der Ausgabe erkennen
  return /^(VERIFY ROT|Fehler|Error|TIMEOUT)/i.test(result.content.trim()) ? 'Fehler' : 'ok'
}

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/**
 * Unterhaltung als Markdown: Nutzer- und Assistenten-Text, Tool-Aufrufe als Einzeiler ("- read_file `src/x.ts` → ok").
 * Interne Harness-Hinweise (eigene Nachrichten und der Block an der Nutzer-Nachricht) sind fuer das Modell und fehlen im
 * Export, ebenso Rohausgaben von Tools, Denk-Texte und Inhalte angehaengter Dateien (nur deren Namen). modell = Name laut Server.
 */
export function sessionToMarkdown(s: Session, now = Date.now(), modell = s.model): string {
  const out: string[] = [`# ${titelAnzeige(s.title)}`, '', `- Projekt: \`${s.cwd}\``, `- Modell: ${modell}`, `- Exportiert: ${fmtDate(now)}`, '']
  const results = new Map<string, ChatMessage>()
  for (const m of s.messages) if (m.role === 'tool' && m.toolCallId) results.set(m.toolCallId, m)
  let speaker: 'user' | 'assistant' | null = null
  for (const m of s.messages) {
    if (m.role === 'system' || m.role === 'tool' || m.hidden) continue // hidden: versteckte Titel-Nachfrage
    if (m.role === 'user') {
      if (isHarnessMessage(m) || isLocalNotice(m)) continue
      if (m.content.startsWith('[Zusammenfassung des bisherigen Verlaufs]')) {
        out.push('## Zusammenfassung des bisherigen Verlaufs', '', m.content.replace(/^\[Zusammenfassung des bisherigen Verlaufs\]\s*/, ''), '')
        speaker = null
        continue
      }
      const parts = splitUserContent(m.content)
      const text = parts.text
      const names = m.attachments?.length ? m.attachments : parts.attachments.map((a) => a.name.replace(/\s*\(gekürzt auf \d+ Zeichen\)$/, ''))
      out.push(`## Du · ${fmtDate(m.createdAt)}`, '', text.trim(), '')
      if (names.length) out.push(`*Anhänge: ${names.join(', ')}*`, '')
      speaker = 'user'
      continue
    }
    // Assistent: Ueberschrift nur beim Sprecherwechsel, aufeinanderfolgende Tool-Zuege bleiben ein Block
    if (speaker !== 'assistant') {
      out.push('## Forge', '')
      speaker = 'assistant'
    }
    const text = ohneVermerk(m.content).trim() // der Vermerk „[unterbrochen – …]“ ist nur fuer das Modell
    if (text) out.push(text, '')
    for (const w of wunschZeilen(m, null)) out.push(`*${w.wort}: ${w.text}*`, '') // Welle 84: Wunsch von zwischendurch
    const calls = m.toolCalls ?? []
    if (calls.length) {
      for (const c of calls) {
        const arg = toolArgSummary(c)
        out.push(`- ${c.name}${arg ? ` \`${arg.replace(/`/g, "'")}\`` : ''} → ${toolStatus(results.get(c.id))}`)
      }
      out.push('')
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

/** Dateiname fuer den Speichern-Dialog aus dem Titel (ohne verbotene Zeichen, hoechstens 60 Zeichen). */
export function exportFileName(title: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = title.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '')
  return (clean || 'Chat') + '.md'
}

// ---------------------------------------------------------------------------
// Dateisuche fuer "@datei"
// ---------------------------------------------------------------------------

/** Ordner, die die Suche nie betritt (zusaetzlich zu forge.json "ignore" und .gitignore). */
export const SUGGEST_IGNORE = [...new Set([...DEFAULT_IGNORE, 'build', 'coverage', '.next', '.venv', 'venv', '.cache', '.gradle', '.idea'])]
/** QoL: auch grosse Repos (Breitensuche, flache Eintraege zuerst) - das Durchsuchen dauert auch bei 20 000 Eintraegen nur Millisekunden. */
export const SUGGEST_MAX_ENTRIES = 20_000
export const SUGGEST_CACHE_MS = 10_000

interface IndexEntry {
  path: string // relativ, mit '/'
  isDir: boolean
  lower: string
  base: string // Dateiname klein
}

/** .gitignore eines Ordners lesen (fehlt/unlesbar = keine Regeln). */
function readIgnoreRules(cwd: string, rel: string): IgnoreRule[] {
  try {
    const p = rel ? join(cwd, rel, '.gitignore') : join(cwd, '.gitignore')
    if (!existsSync(p)) return []
    return parseGitignore(readFileSync(p, 'utf8').slice(0, 200_000), rel)
  } catch {
    return []
  }
}

/**
 * Alle Dateien und Ordner des Projekts (Breitensuche: flache Eintraege zuerst, je Ordner alphabetisch), max. `max` Eintraege.
 * Uebersprungen: SUGGEST_IGNORE, forge.json "ignore" und alles, was eine .gitignore des Projekts ausschliesst (auch verschachtelte).
 */
export function listProjectEntries(cwd: string, max = SUGGEST_MAX_ENTRIES): IndexEntry[] {
  const extra = readForgeConfig(cwd)?.ignore ?? []
  const ignore = new Set([...SUGGEST_IGNORE, ...extra.map((x) => x.replace(/[\\/]+$/, ''))].map((x) => x.toLowerCase()))
  const out: IndexEntry[] = []
  const queue: { rel: string; rules: IgnoreRule[] }[] = [{ rel: '', rules: readIgnoreRules(cwd, '') }]
  while (queue.length && out.length < max) {
    const { rel, rules: parentRules } = queue.shift()!
    const rules = rel ? [...parentRules, ...readIgnoreRules(cwd, rel)] : parentRules
    let items
    try {
      items = readdirSync(rel ? join(cwd, rel) : cwd, { withFileTypes: true })
    } catch {
      continue // keine Rechte o. ae.: Ordner ueberspringen
    }
    items.sort((a, b) => a.name.localeCompare(b.name))
    for (const d of items) {
      if (out.length >= max) break
      // Symlinks/Junctions nicht folgen (Schleifen), nur echte Dateien/Ordner
      const isDir = d.isDirectory()
      if (!isDir && !d.isFile()) continue
      if (isDir && ignore.has(d.name.toLowerCase())) continue
      const p = rel ? `${rel}/${d.name}` : d.name
      if (rules.length && isIgnored(rules, p, isDir)) continue
      out.push({ path: p, isDir, lower: p.toLowerCase(), base: d.name.toLowerCase() })
      if (isDir) queue.push({ rel: p, rules })
    }
  }
  return out
}

/**
 * Passt `query` zu `path`? Hoeher = besser, null = kein Treffer.
 * Reihenfolge: Dateiname gleich > Dateiname beginnt mit > Dateiname enthaelt > Pfad enthaelt > Zeichen in Reihenfolge (fuzzy).
 */
export function fuzzyScore(pathLower: string, baseLower: string, q: string): number | null {
  if (!q) return 0
  if (baseLower === q) return 1000
  if (baseLower.startsWith(q)) return 800
  if (baseLower.includes(q)) return 600
  if (pathLower.includes(q)) return 400
  // Reihenfolge-Match: alle Zeichen der Suche in dieser Reihenfolge; Bonus fuer zusammenhaengende Stuecke und Wortanfaenge
  let pi = 0
  let score = 100
  let prev = -2
  for (const ch of q) {
    const at = pathLower.indexOf(ch, pi)
    if (at < 0) return null
    if (at === prev + 1) score += 5
    if (at === 0 || '/._-'.includes(pathLower[at - 1])) score += 3
    prev = at
    pi = at + 1
  }
  return Math.min(score, 399)
}

const indexCache = new Map<string, { at: number; entries: IndexEntry[] }>()

/** Symbol-Treffer aus der Repo-Karte - nur, wenn die Karte des Projekts schon gebaut ist (kein Einlesen fuer die Vorschlagsliste). */
function symbolSuggestions(cwd: string, q: string, n: number): { s: FileSuggestion; score: number }[] {
  if (q.length < 2 || /[\/.]/.test(q)) return [] // Pfad-Suche: keine Symbole
  const map = peekRepoMap(cwd)
  if (!map) return []
  const out: { s: FileSuggestion; score: number }[] = []
  const seen = new Set<string>()
  for (const sym of map.symbolList()) {
    const l = sym.name.toLowerCase()
    // Symbole nur bei Namens-Treffer (kein Reihenfolge-Match - sonst passt fast jedes Symbol); knapp unter gleich guten Dateien
    const score = l === q ? 950 : l.startsWith(q) ? 750 : l.includes(q) ? 550 : -1
    if (score < 0) continue
    const key = `${sym.file}#${sym.name}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ s: { path: sym.file, isDir: false, symbol: { name: sym.name, kind: sym.kind, line: sym.line } }, score })
  }
  return out.sort((a, b) => b.score - a.score || a.s.symbol!.name.length - b.s.symbol!.name.length).slice(0, n)
}

/** Fuzzy-Suche im Projekt (Index je Projekt 10 s zwischengespeichert, nach Dateiaenderungen neu). Leere Suche = oberste Ebene. */
export function suggestFiles(cwd: string, query: string, limit = 12, now = Date.now()): FileSuggestion[] {
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 12))
  let hit = indexCache.get(cwd)
  if (!hit || now - hit.at > SUGGEST_CACHE_MS) {
    hit = { at: now, entries: listProjectEntries(cwd) }
    indexCache.set(cwd, hit)
    if (indexCache.size > 20) indexCache.delete(indexCache.keys().next().value!)
  }
  const q = query.trim().toLowerCase().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!q) return hit.entries.filter((e) => !e.path.includes('/')).slice(0, n).map((e) => ({ path: e.path, isDir: e.isDir }))
  const scored: { s: FileSuggestion; score: number; len: number }[] = []
  for (const e of hit.entries) {
    const sc = fuzzyScore(e.lower, e.base, q)
    if (sc !== null) scored.push({ s: { path: e.path, isDir: e.isDir }, score: sc, len: e.path.length })
  }
  // Symbole hoechstens ein Drittel der Liste, damit Dateien sichtbar bleiben
  for (const x of symbolSuggestions(cwd, q, Math.max(1, Math.floor(n / 3)))) scored.push({ ...x, len: x.s.path.length })
  scored.sort((a, b) => b.score - a.score || a.len - b.len || a.s.path.localeCompare(b.s.path) || (a.s.symbol ? 1 : 0) - (b.s.symbol ? 1 : 0))
  return scored.slice(0, n).map((x) => x.s)
}

/** Welle 74: Vorschlaege aus allen Ordnern - der Hauptordner zuerst, aus weiteren Ordnern als "name/pfad" (mind. ein Drittel der Liste). */
export function suggestInFolders(folders: readonly FolderInfo[], query: string, limit = 12): FileSuggestion[] {
  const [main, ...rest] = folders
  if (!main) return []
  const other = rest.flatMap((f) => suggestFiles(f.path, query, limit).filter((x) => !x.symbol).map((x) => ({ ...x, path: `${f.name}/${x.path}` })))
  const first = suggestFiles(main.path, query, limit)
  const keep = Math.max(limit - other.length, Math.ceil((limit * 2) / 3))
  return [...first.slice(0, keep), ...other].slice(0, limit)
}

/** Zwischenspeicher leeren (Tests; nach Dateiaenderungen eines Laufs). Mit cwd nur dieses Projekt. */
export function clearSuggestCache(cwd?: string): void {
  if (cwd) indexCache.delete(cwd)
  else indexCache.clear()
}

/**
 * Nach Lauf-Ereignissen, die Dateien anlegen/loeschen koennen (file_changed, Laufende), die Liste neu einlesen. Liefert true,
 * wenn der Zwischenspeicher verworfen wurde. Billig: es wird erst bei der naechsten Suche neu gelesen.
 */
export function invalidateSuggestOnEvent(channel: string, payload: unknown): boolean {
  if (channel !== IPC.RUN_EVENT || !payload || typeof payload !== 'object') return false
  const t = (payload as { type?: unknown }).type
  if (t !== 'file_changed' && t !== 'done' && t !== 'error') return false
  clearSuggestCache()
  return true
}

// ---------------------------------------------------------------------------
// Pruefbefehl jetzt (ausserhalb eines Laufs)
// ---------------------------------------------------------------------------

export interface VerifyNowResult {
  ok: boolean
  output: string
  command: string
}

const verifyRunning = new Map<string, Promise<VerifyNowResult>>()

/**
 * Fuehrt den Pruefbefehl des Projekts aus: Einstellung "Pruefbefehl" > forge.json "verify" > automatisch erkannt
 * (wie der Agent). Ausgabe beginnt wie beim Tool verify mit "VERIFY GRÜN" / "VERIFY ROT". Laeuft fuer dasselbe Projekt
 * schon eine Pruefung, wird deren Ergebnis geteilt (kein zweiter Build gleichzeitig).
 */
export function verifyNow(cwd: string, override: string | undefined, timeoutSec: number, maxOutputLines: number, gemerkt?: string | null): Promise<VerifyNowResult> {
  const command = override?.trim() || detectVerifyCommand(cwd).command || gemerkt
  if (!command) return Promise.resolve({ ok: false, output: NO_VERIFY_MSG, command: '' })
  const key = `${cwd}\n${command}`
  const running = verifyRunning.get(key)
  if (running) return running
  const p = runShell(command, cwd, timeoutSec)
    .then((r) => {
      const rote = r.code === 0 && !r.timedOut ? verschwiegeneRote(command, r.output) : 0 // Welle 77: „npm test | tail“ verschluckt den Fehler
      const ok = r.code === 0 && !r.timedOut && !rote
      // Welle 13c: Zeitlimit ist ein eigener Status (kein Rot)
      const head = ok ? 'VERIFY GRÜN' : r.timedOut ? `${VERIFY_TIMEOUT} (nach ${timeoutSec} s) – kein Rot, Ergebnis unbekannt` : `VERIFY ROT (${rote ? ROT_TROTZ_NULL(rote) : `exit ${r.code}`})`
      const status = r.timedOut ? `TIMEOUT nach ${timeoutSec}s` : `exit ${r.code} in ${r.durationMs}ms`
      return { ok, command, output: `${head}\n${status}\n${trimOutput(r.output, maxOutputLines)}` }
    })
    .finally(() => verifyRunning.delete(key))
  verifyRunning.set(key, p)
  return p
}

// ---------------------------------------------------------------------------
// Pruefbefehl je Projekt (Eintrag des Benutzers bzw. still von Forge gemerkt)
// ---------------------------------------------------------------------------

// Welle 43: Logik in core/verify/verify-choice.ts (auch von main/runs.ts fuer RunOptions.verifyChoice genutzt)
export { applyVerifyChoice, verifyChoiceOf, verifyProjectInfo } from '../core/verify/verify-choice'

// ---------------------------------------------------------------------------
// Welle 87: Abzweig vor dem Verlaufsende - was die Quelle danach noch geaendert hat
// ---------------------------------------------------------------------------

/** So viele Dateien nennt der Hinweis hoechstens beim Namen. */
export const ABZWEIG_DATEIEN_MAX = 40

/**
 * Dateien, die Forge in der Quelle NACH der Abzweig-Stelle noch geaendert hat (aus den Sicherungen je Lauf). behalten = Zahl der
 * Nachrichten im Abzweig. Es zaehlen die Auftraege, die dahinter beginnen, und der Auftrag, den die Stelle anschneidet. Rueckgaengig
 * Gemachtes zaehlt nicht. Die Sicherungen reichen nur ueber die letzten Auftraege zurueck (BACKUP_KEEP_RUNS) - aeltere fehlen.
 */
export function spaeterGeaendert(quelle: readonly ChatMessage[], behalten: number, changes: (runId: string) => RunChanges): string[] {
  const hinten = quelle.slice(behalten)
  if (!hinten.length) return []
  const laeufe: string[] = []
  // die Stelle liegt mitten in einem Auftrag: er hat hinter ihr weitergearbeitet
  if (!hinten[0]!.runId) { const davor = quelle.slice(0, behalten).reverse().find((m) => m.runId); if (davor?.runId) laeufe.push(davor.runId) }
  for (const m of hinten) if (m.runId && !laeufe.includes(m.runId)) laeufe.push(m.runId)
  const out: string[] = []
  for (const id of laeufe) {
    let r: RunChanges
    try { r = changes(id) } catch { continue }
    if (r.undone) continue
    for (const c of r.changes) if (!out.includes(c.path)) out.push(c.path)
  }
  return out
}

/** Der Tatsachen-Satz fuer den ersten Auftrag im Abzweig ('' = nichts zu nennen). Nur eine Tatsache, keine Anweisung. */
export function abzweigHinweis(dateien: readonly string[] | undefined): string {
  if (!dateien?.length) return ''
  const mehr = dateien.length - ABZWEIG_DATEIEN_MAX
  return `Dieser Chat ist ein Abzweig. Im ursprünglichen Chat hat Forge nach dieser Stelle noch diese Dateien geändert, ihr Inhalt kann vom Verlauf oben abweichen: ${dateien.slice(0, ABZWEIG_DATEIEN_MAX).join(', ')}${mehr > 0 ? ` und ${mehr} weitere` : ''}`
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

/** Datei der Entscheidungen je Projekt (Einstellungen → Verhalten → Prüfbefehl). */
export function verifyChoiceFile(dataDir: string): string {
  return join(dataDir, VERIFY_CHOICE_FILE)
}

/** Von main/ipc.ts aufgerufen. */
export function registerForkIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./sessions'), import('./ordner'), import('./pruefbefehl'), import('./backups')]).then(([{ ipcMain, dialog, app, BrowserWindow }, settings, sessions, ordner, { pruefbefehle }, backups]) => {
    ipcMain.handle(IPC.SESSION_FORK, (_e, o: unknown) => {
      const { sessionId, messageIndex } = z.object({ sessionId: z.string().min(1), messageIndex: z.number().int().nonnegative() }).parse(o)
      const quelle = sessions.getSession(sessionId).messages
      const session = sessions.forkSession(sessionId, messageIndex)
      // Welle 87: vor dem Verlaufsende abgezweigt - der erste Auftrag nennt einmal, was die Quelle danach noch geaendert hat
      const dateien = spaeterGeaendert(quelle, session.messages.length, (id) => backups.getRunChanges(id))
      if (dateien.length) sessions.patchSession(session.id, (s) => { s.abzweigDateien = dateien })
      return { session: dateien.length ? sessions.getSession(session.id) : session }
    })

    ipcMain.handle(IPC.SESSION_EXPORT, async (e, o: unknown): Promise<string | null> => {
      const { sessionId } = z.object({ sessionId: z.string().min(1) }).parse(o)
      const s = sessions.getSession(sessionId)
      const opts = {
        title: 'Chat als Markdown speichern',
        defaultPath: join(app.getPath('documents'), exportFileName(s.title)),
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      }
      const win = BrowserWindow.fromWebContents(e.sender)
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return null
      writeFileSync(r.filePath, sessionToMarkdown(s, Date.now(), modellNameOf({ baseUrl: settings.loadSettings().model.baseUrl, model: s.model })), 'utf8')
      return r.filePath
    })

    // QoL: nach Dateiaenderungen eines Laufs die @-Liste neu einlesen (Ereignisse laufen ueber die Drehscheibe in bus.ts)
    addSink(invalidateSuggestOnEvent)
    ipcMain.handle(IPC.FILES_SUGGEST, (_e, o: unknown) => {
      const { sessionId, query, limit } = z.object({ sessionId: z.string().min(1), query: z.string().max(500), limit: z.number().int().positive().max(50).optional() }).parse(o)
      return suggestInFolders(ordner.chatOrdner(sessions.getSession(sessionId)).folders, query, limit ?? 12)
    })

    ipcMain.handle(IPC.VERIFY_NOW, (_e, o: unknown) => {
      const { sessionId } = z.object({ sessionId: z.string().min(1) }).parse(o)
      const st = settings.loadSettings()
      const cwd = sessions.getSession(sessionId).cwd
      return verifyNow(cwd, st.agent.verifyCommand, st.agent.verifyTimeoutSec ?? st.agent.commandTimeoutSec, st.agent.maxOutputLines, verifyChoiceOf(promptFile(), cwd) === 'none' ? null : pruefbefehle.gemerkt(cwd))
    })

    const promptFile = (): string => verifyChoiceFile(settings.dataDir())
    // Welle 74: eine Karte gibt es nicht mehr. Aeltere Fassungen der App fragen noch danach - Antwort immer „nichts zu zeigen“.
    ipcMain.handle(IPC.VERIFY_PROMPT, () => null)
    ipcMain.handle(IPC.VERIFY_REMEMBERED, () => pruefbefehle.liste())
    // Welle 43: sessionId ODER cwd (Einstellungen → Verhalten → Prüfbefehl je Projekt); none = „Ohne Prüfbefehl arbeiten“,
    // reset = Entscheidung vergessen, removeVerify = zusaetzlich "verify" aus forge.json entfernen, forget = den gemerkten vergessen,
    // merken = den gemerkten aendern
    const verifySetSchema = z.object({
      sessionId: z.string().min(1).optional(), cwd: z.string().min(1).optional(), command: z.string().max(2000).optional(),
      never: z.boolean().optional(), none: z.boolean().optional(), reset: z.boolean().optional(), removeVerify: z.boolean().optional(), forget: z.boolean().optional(), remember: z.string().min(1).max(500).optional(),
      merken: z.string().min(1).max(500).optional()
    })
    const cwdOf = (o: { sessionId?: string; cwd?: string }): string => {
      if (o.sessionId) return sessions.getSession(o.sessionId).cwd
      if (o.cwd && existsSync(o.cwd)) return o.cwd
      throw new Error('Projektordner fehlt')
    }
    ipcMain.handle(IPC.VERIFY_SET, (_e, o: unknown) => {
      const { command, never, none, reset, removeVerify, forget, remember, merken, ...where } = verifySetSchema.parse(o)
      if (forget) return pruefbefehle.vergessen(cwdOf(where))
      if (remember) return pruefbefehle.vorschlag(cwdOf(where), remember) // „Rückgängig“ nach Vergessen
      if (merken) { // am Handy geaendert (remote.ts checkRemoteVerifySet): nur Ordner, die Forge kennt
        const cwd = cwdOf(where)
        if (!where.sessionId && !sessions.listProjects().some((x) => samePath(x, cwd)) && !sessions.listSessions().some((x) => samePath(x.cwd, cwd))) throw new Error('Dieses Projekt kennt Forge nicht.')
        return pruefbefehle.eintragen(cwd, merken)
      }
      return applyVerifyChoice(cwdOf(where), promptFile(), { command, never, none, reset, removeVerify })
    })
    ipcMain.handle(IPC.VERIFY_INFO, (_e, o: unknown) => {
      const where = z.object({ sessionId: z.string().min(1).optional(), cwd: z.string().min(1).optional() }).parse(o)
      return verifyProjectInfo(cwdOf(where), promptFile(), pruefbefehle.gemerkt(cwdOf(where)))
    })
  })
}
