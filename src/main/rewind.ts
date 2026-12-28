// Welle 14 Teil 2 (Punkt 7): Zurueckspulen bis Nachricht N - Verlauf UND Dateien gemeinsam zuruecksetzen.
//
// Bausteine: Sicherungen je Lauf (backups.ts, "Rückgängig"), git-Checkpoints (git-checkpoints.ts, auch Aenderungen durch Befehle)
// und Abzweig (sessions.forkSession: auf Wunsch bleibt der bisherige Verlauf als Kopie erhalten).
// Ablauf: Auftraege ab Nachricht N bestimmen (runId an der Auftrags-Nachricht; aeltere Verlaeufe ohne runId: Sicherungen dieser
// Unterhaltung ab dem Zeitpunkt von N), neuester zuerst zuruecksetzen (erst Sicherungen, dann git fuer den Rest), dann den Verlauf auf
// 0..N-1 kuerzen. Dateien, die nach einem Auftrag noch einmal geaendert wurden (anderer Chat, von Hand), bleiben unangetastet (Konflikt).
// KV-Cache: der gekuerzte Verlauf ist ein Praefix des bisherigen - der Server kann den Anfang weiterverwenden.
//
// Logik ohne Electron (RewindDeps, test/welle14b-main.test.ts); registerRewindIpc laedt Electron und die Module dynamisch.
import { z } from 'zod'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { IPC } from '../core/ipc-channels'
import type { ChatMessage, EditRunMessageResult, GitRunInfo, RewindPreview, RewindResult, RunChanges, Session } from '../core/types'
import { isNotOwnMessage, visibleUserText } from '../core/prompts/harness-display'

export interface RewindDeps {
  getSession(id: string): Session
  /** Verlauf auf 0..index-1 kuerzen und speichern (sessions.truncateSession). */
  truncate(id: string, index: number): Session
  /** Kopie des ganzen bisherigen Verlaufs (sessions.forkSession mit Titel). */
  copy(id: string, title: string): Session
  isBusy(sessionId: string): boolean
  backups: {
    runsOfSession(sessionId: string): { runId: string; createdAt: number }[]
    getRunChanges(runId: string): RunChanges
    undo(runId: string): RunChanges
  } | null
  git: {
    get(runId: string): Promise<GitRunInfo | undefined>
    undo(runId: string): Promise<GitRunInfo>
  } | null
}

/** Darf an dieser Nachricht zurueckgespult werden? Nur eigene Nutzer-Nachrichten (keine Harness-/Steuer-Hinweise, keine Zusammenfassung). */
export function isRewindPoint(m: ChatMessage | undefined): boolean {
  return !!m && m.role === 'user' && !isNotOwnMessage(m)
}

/** Auftraege ab Nachricht index (neuester zuerst): runId an Auftrags-Nachrichten + Sicherungen dieser Unterhaltung ab dem Zeitpunkt von N. */
export function rewindRuns(messages: ChatMessage[], index: number, backupRuns: { runId: string; createdAt: number }[] = []): string[] {
  const since = messages[index]?.createdAt ?? Number.POSITIVE_INFINITY
  const at = new Map<string, number>()
  for (const m of messages.slice(index)) if (m.role === 'user' && m.runId && !at.has(m.runId)) at.set(m.runId, m.createdAt)
  // Auftraege, die zu einer Nachricht VOR N gehoeren, nie (auch wenn ihre Sicherung zeitlich spaeter liegt)
  const earlier = new Set(messages.slice(0, index).map((m) => m.runId).filter((id): id is string => !!id))
  // Aeltere Verlaeufe ohne runId: alle Sicherungen dieser Unterhaltung, deren erste Aenderung nach Nachricht N lag (Laeufe sind
  // nacheinander - ein frueherer Auftrag hat vor dem Anlegen von N geendet)
  for (const b of backupRuns) if (b.createdAt >= since && !at.has(b.runId) && !earlier.has(b.runId)) at.set(b.runId, b.createdAt)
  return [...at.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

/** So erkennt der Hauptprozess die Nachricht, die die Oberflaeche meint (die Anzeige kann lokale Hinweiszeilen enthalten). */
export interface RewindTarget {
  messageIndex: number
  createdAt?: number
  text?: string // sichtbarer Text der Nachricht
}

/**
 * Index der gemeinten Nachricht im GESPEICHERTEN Verlauf: passt die Position (und createdAt), gilt sie; sonst dieselbe Nachricht
 * per createdAt, sonst eindeutig per Text. Nie raten - lieber mit Meldung ablehnen.
 */
export function resolveRewindIndex(messages: ChatMessage[], t: RewindTarget): number {
  const own = (m: ChatMessage | undefined): boolean => isRewindPoint(m)
  const at = messages[t.messageIndex]
  if (own(at) && (t.createdAt === undefined || at.createdAt === t.createdAt) && (t.text === undefined || visibleUserText(at.content).trim() === t.text.trim())) return t.messageIndex
  if (t.createdAt !== undefined) {
    const j = messages.findIndex((m) => own(m) && m.createdAt === t.createdAt)
    if (j >= 0) return j
  }
  if (t.text !== undefined && t.text.trim()) {
    const hits = messages.map((m, i) => (own(m) && visibleUserText(m.content).trim() === t.text!.trim() ? i : -1)).filter((i) => i >= 0)
    if (hits.length === 1) return hits[0]
  }
  if (t.createdAt === undefined && t.text === undefined && own(at)) return t.messageIndex
  throw new Error('Die Nachricht wurde im gespeicherten Verlauf nicht gefunden – bitte den Chat neu öffnen und es noch einmal versuchen.')
}

function check(deps: RewindDeps, sessionId: string, target: RewindTarget | number): { s: Session; index: number } {
  if (deps.isBusy(sessionId)) throw new Error('Während ein Auftrag in diesem Chat läuft, kann nicht zurückgespult werden – bitte warten oder abbrechen.')
  const s = deps.getSession(sessionId)
  const t = typeof target === 'number' ? { messageIndex: target } : target
  if (!Number.isInteger(t.messageIndex) || t.messageIndex < 0) throw new Error(`Ungültige Nachricht zum Zurückspulen: ${t.messageIndex}`)
  if (typeof target === 'number' && target < s.messages.length && !isRewindPoint(s.messages[target])) throw new Error('Zurückspulen geht nur bis zu einer eigenen Nachricht.')
  const index = resolveRewindIndex(s.messages, t)
  return { s, index }
}

const gitOpen = (g: GitRunInfo | undefined): g is GitRunInfo => !!g && !!g.after && !g.undone && !g.committed && g.files.length > 0

/**
 * Pruefung Welle 14 Teil 2: git-Pfade sind relativ zur Repo-Wurzel, Sicherungs-Pfade relativ zum Projektordner. Liegt das Projekt in
 * einem Unterordner des Repos, erschiene dieselbe Datei sonst doppelt ("src/a.ts" und "app/src/a.ts"). Gleiche Schreibweise wie die
 * Sicherungen ('/'); ausserhalb des Projektordners bleibt "../…" stehen.
 */
export function gitPathForCwd(cwd: string, root: string, p: string): string {
  const rel = relative(resolve(cwd), resolve(root, p))
  if (!rel || isAbsolute(rel)) return p.split(sep).join('/')
  return rel.split(sep).join('/')
}

/** Vorschau: was faellt weg, welche Auftraege/Dateien werden zurueckgesetzt. */
export async function rewindPreview(deps: RewindDeps, sessionId: string, target: RewindTarget | number): Promise<RewindPreview> {
  const { s, index } = check(deps, sessionId, target)
  const runIds = rewindRuns(s.messages, index, safe(() => deps.backups?.runsOfSession(sessionId) ?? [], []))
  const runs: RewindPreview['runs'] = []
  const all = new Set<string>()
  for (const runId of runIds) {
    const rc = safe(() => deps.backups?.getRunChanges(runId) ?? null, null)
    const g = await deps.git?.get(runId).catch(() => undefined)
    const files = new Set<string>()
    if (rc && !rc.undone) for (const c of rc.changes) if (c.backedUp && !c.conflict) files.add(c.path)
    if (gitOpen(g)) for (const f of g.files) if (!f.conflict) files.add(gitPathForCwd(s.cwd, g.root, f.path))
    for (const f of files) all.add(f)
    runs.push({ runId, files: [...files].sort(), undone: !!rc?.undone, git: gitOpen(g) })
  }
  return { sessionId, messageIndex: index, removeCount: s.messages.length - index, text: visibleUserText(s.messages[index].content).trim(), runs, files: [...all].sort() }
}

/**
 * Zurueckspulen: Dateien der Auftraege ab N zuruecksetzen (files), Verlauf ab N entfernen, auf Wunsch vorher eine Kopie des
 * bisherigen Verlaufs anlegen (keepCopy). Fehler beim Zuruecksetzen einzelner Dateien stehen in errors/conflicts.
 */
export async function rewindSession(deps: RewindDeps, sessionId: string, target: RewindTarget | number, o: { files: boolean; keepCopy: boolean }): Promise<RewindResult> {
  const { s, index } = check(deps, sessionId, target)
  const { content, zitate } = s.messages[index]
  const text = visibleUserText(content).trim()
  const restored = new Set<string>()
  const conflicts = new Set<string>()
  const errors: string[] = []
  const runIds = rewindRuns(s.messages, index, safe(() => deps.backups?.runsOfSession(sessionId) ?? [], []))
  // Kopie zuerst: geht beim Zuruecksetzen etwas schief, ist der bisherige Verlauf trotzdem sicher
  const copyId = o.keepCopy ? deps.copy(sessionId, `${s.title.replace(/ \(vor dem Zurückspulen\)$/, '')} (vor dem Zurückspulen)`).id : undefined
  if (o.files) {
    for (const runId of runIds) {
      // 1. Sicherungen (genau die Dateien, die Forge mit write_file/edit_file geaendert hat)
      const rc = safe(() => deps.backups?.getRunChanges(runId) ?? null, null)
      if (rc && !rc.undone && rc.canUndo) {
        try {
          const r = deps.backups!.undo(runId)
          for (const c of r.changes) (c.conflict ? conflicts : restored).add(c.path)
        } catch (e) {
          errors.push((e as Error).message)
        }
      } else if (rc && !rc.undone) for (const c of rc.changes) if (c.conflict) conflicts.add(c.path)
      // 2. git-Checkpoint fuer den Rest (Aenderungen durch Befehle). Von den Sicherungen schon zurueckgesetzte Dateien weichen vom
      //    Stand nach dem Auftrag ab und gelten fuer git als Konflikt - sie bleiben, wie sie jetzt sind.
      const g = await deps.git?.get(runId).catch(() => undefined)
      if (gitOpen(g) && g.files.some((f) => !f.conflict)) {
        try {
          const next = await deps.git!.undo(runId)
          for (const f of next.files) if (!f.conflict) restored.add(gitPathForCwd(s.cwd, next.root, f.path))
        } catch (e) {
          const msg = (e as Error).message
          if (!/Konflikt/.test(msg)) errors.push(msg)
        }
      }
    }
  }
  for (const f of restored) conflicts.delete(f)
  // Pruefung Welle 14 Teil 2: waehrend des Zuruecksetzens (git dauert) kann ein Auftrag gestartet sein (z. B. aus der App) - dessen
  // Nachrichten wuerden sonst an einen gekuerzten Verlauf gehaengt, den er nicht kennt. Dann den Verlauf nicht kuerzen.
  if (deps.isBusy(sessionId)) {
    throw new Error(`Inzwischen läuft ein Auftrag in diesem Chat – der Verlauf wurde nicht gekürzt.${restored.size ? ` Zurückgesetzt wurden schon: ${[...restored].sort().slice(0, 5).join(', ')}${restored.size > 5 ? ' …' : ''}.` : ''}${copyId ? ' Die Kopie des Verlaufs liegt in der Liste.' : ''}`)
  }
  const session = deps.truncate(sessionId, index)
  return { session, ...(copyId ? { copyId } : {}), restored: [...restored].sort(), conflicts: [...conflicts].sort(), errors, text, ...(zitate ? { zitate } : {}), runIds }
}

/**
 * Welle 49 "Bearbeiten waehrend des Laufs" / "Rückgängig senden": erst alle Auftraege der Unterhaltung stoppen (wie "Stopp": kein
 * Folgeauftrag aus Steuer-Nachrichten) und warten, bis der Verlauf gespeichert ist; dann wie Zurueckspulen den Verlauf vor die Nachricht
 * kuerzen (Dateien nur mit files, Standard: Aenderungen bleiben). runId = der Auftrag, den die Nachricht gestartet hat bzw. in den sie
 * eingespeist wurde: Steht seine Start-Nachricht (noch) nicht im gespeicherten Verlauf (er wartete noch), wird nichts gekuerzt
 * (notStored) - nie eine aeltere, gleichlautende Nachricht treffen. KV-Cache: der gekuerzte Verlauf ist ein Praefix des bisherigen.
 */
export async function editRunMessage(
  deps: RewindDeps & { stop(sessionId: string): Promise<boolean> },
  sessionId: string,
  target: RewindTarget & { runId?: string },
  o: { files: boolean; keepCopy: boolean }
): Promise<EditRunMessageResult> {
  if (!(await deps.stop(sessionId))) throw new Error('Der Auftrag ließ sich nicht rechtzeitig stoppen – bitte gleich noch einmal versuchen.')
  const s = deps.getSession(sessionId)
  const { runId, ...t } = target
  const start = runId ? s.messages.findIndex((m) => m.role === 'user' && m.runId === runId) : -1
  if (runId && start < 0) {
    // Auftrag wartete noch (GPU-Slot, Modell laedt) - seine Nachricht wurde nie gespeichert: nichts zu kuerzen
    return { session: s, restored: [], conflicts: [], errors: [], text: (t.text ?? '').trim(), runIds: [runId], notStored: true }
  }
  let index: number
  if (start >= 0 && t.createdAt === undefined && t.text === undefined) index = start // "Rückgängig senden": die Start-Nachricht des Auftrags
  else {
    try {
      index = resolveRewindIndex(s.messages, t)
    } catch (e) {
      if (start < 0) throw e
      index = start
    }
  }
  if (start >= 0 && index < start) index = start // nie vor den Auftrag zurueck, den der Benutzer meint
  return rewindSession(deps, sessionId, index, o)
}

function safe<T>(f: () => T, fallback: T): T {
  try {
    return f()
  } catch {
    return fallback
  }
}

/** Von main/ipc.ts aufgerufen: SESSION_REWIND_PREVIEW / SESSION_REWIND. */
export function registerRewindIpc(): void {
  void Promise.all([import('electron'), import('./sessions'), import('./runs'), import('./backups'), import('./git-checkpoints'), import('./bus'), import('./titel'), import('./services')]).then(
    ([{ ipcMain }, sessions, runs, backups, git, bus, titel, services]) => {
      /** Welle 74: ganz zurueckgespult heisst der Chat wieder „Neuer Chat“ - das erfahren alle wie bei jedem Titelwechsel. */
      const mitTitel = async <T,>(id: string, tun: () => Promise<T>): Promise<T> => {
        const hiess = titel.titelVon(id)
        const r = await tun()
        titel.meldeTitel(services.broadcast, id, hiess, titel.titelVon(id), 'forge')
        return r
      }
      const deps = (): RewindDeps => ({
        getSession: sessions.getSession,
        truncate: sessions.truncateSession,
        copy: (id, title) => sessions.forkSession(id, sessions.getSession(id).messages.length, title),
        isBusy: runs.isSessionRunBusy,
        backups: backups.backupStore(),
        git: git.gitCheckpoints
      })
      const args = z.object({ sessionId: z.string().min(1), messageIndex: z.number().int().nonnegative(), createdAt: z.number().optional(), text: z.string().max(200_000).optional() })
      ipcMain.handle(IPC.SESSION_REWIND_PREVIEW, (_e, o: unknown) => {
        const { sessionId, ...target } = args.parse(o)
        return rewindPreview(deps(), sessionId, target)
      })
      ipcMain.handle(IPC.SESSION_REWIND, async (_e, o: unknown) => {
        const { sessionId, files, keepCopy, ...target } = args.extend({ files: z.boolean().default(true), keepCopy: z.boolean().default(true) }).parse(o)
        const r = await mitTitel(sessionId, () => rewindSession(deps(), sessionId, target, { files, keepCopy }))
        bus.emitToSinks(IPC.SESSIONS_CHANGED, null) // Android-App: Verlauf neu laden
        return r
      })
      // Welle 49: Bearbeiten waehrend des Laufs / Rückgängig senden (auch aus der App, remote.ts ALLOWED_CALLS)
      ipcMain.handle(IPC.RUN_EDIT_MESSAGE, async (_e, o: unknown) => {
        const { sessionId, files, keepCopy, runId, ...target } = args.extend({ files: z.boolean().default(false), keepCopy: z.boolean().default(false), runId: z.string().optional() }).parse(o)
        const r = await mitTitel(sessionId, () => editRunMessage({ ...deps(), stop: (sid) => runs.stopSessionRuns(sid) }, sessionId, { ...target, ...(runId ? { runId } : {}) }, { files, keepCopy }))
        bus.emitToSinks(IPC.SESSIONS_CHANGED, null)
        return r
      })
    }
  )
}
