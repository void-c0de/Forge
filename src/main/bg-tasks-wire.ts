// Welle 53/74: Electron-Verdrahtung des Hintergrunds: Auftraege (runs.ts) und Prozesse der Chats (prozesse.ts) in einer Liste, IPC,
// Live-Ausgabe nur fuer das, was gerade jemand ansieht.
import { ipcMain } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { BgTaskInfo, ChatMessage, Mode, ProjectFolder, RunEvent, Session } from '../core/types'
import { stepToBackgroundSoon } from '../core/step-background'
import { BgTaskManager } from './bg-tasks'
import { sitzungsProzesse } from './prozesse'
import { abortRun, isSessionRunBusy, runToBackground, runToFront, setHintergrundZuhoerer, spur, startRun } from './runs'
import { loadSettings, dataDir } from './settings'
import { appendMessages, createSession, getSession, onChatWeg, saveSession, sessionExists, trashedSessionIds } from './sessions'
import { sandboxes } from './sandbox'
import { broadcast } from './services'
import { addSink } from './bus'
import { notifyRunEvent } from './notify'
import { hauptordnerNein, nurBekannteVomHandy, ordnerPruefen } from './ordner'
import { onTitel } from './titel'
import { isDefaultTitle } from '../core/title'
import type { NachrichtZitate } from '../core/zitat'
import { zitateFeld } from './zitate'

export interface BgStart { sessionId?: string; cwd?: string; loose?: boolean; folders?: ProjectFolder[]; prompt: string; mode?: Mode; model?: string; sandbox?: boolean; attachments?: string[]; zitate?: NachrichtZitate }

export const HINTERGRUND_DATEI = 'hintergrund.json'
const liste = new BgTaskManager({
  broadcast: (tasks) => broadcast(IPC.BG_TASKS_CHANGED, tasks),
  datei: () => join(dataDir(), HINTERGRUND_DATEI),
  gibtEs: sessionExists,
  imPapierkorb: (id) => !sessionExists(id) && trashedSessionIds().includes(id)
})
// Chat geloescht: seine Server und Befehle enden, und auch in der Liste bleibt nichts von ihm stehen (im Papierkorb nur ausgeblendet)
onChatWeg((id, was) => {
  if (was !== 'zurueck') sitzungsProzesse.vergiss(id)
  liste.chat(id, was)
})
const cwdVon = (sessionId: string): string => { try { return getSession(sessionId).cwd } catch { return '' } }

/**
 * Auftrag direkt im Hintergrund: eigener Chat im selben Projekt - nichts geht verloren, er taucht links auf, laesst sich oeffnen und
 * fortsetzen. Der eingefrorene Prompt-Anfang des Chats, aus dem er kommt, gilt weiter: beim Wechsel liest das Modell ihn nicht neu.
 */
function start(o: BgStart): BgTaskInfo {
  const prompt = o.prompt.trim()
  if (!prompt) throw new Error('Schreib erst, was Forge tun soll.')
  const von = o.sessionId ? getSession(o.sessionId) : null
  const model = o.model?.trim() || von?.model || loadSettings().model.model
  const mode = o.mode ?? von?.mode ?? loadSettings().agent.defaultMode ?? 'auto'
  for (const x of ordnerPruefen((o.folders ?? []).map((f) => f.path))) if (!x.ok) throw new Error(`„${x.name}“: ${x.reason}`)
  const no = von ? null : hauptordnerNein(o.cwd ?? '')
  if (no) throw new Error(no)
  const s = von
    ? createSession(von.noFolder ? '' : von.cwd, mode, model, { loose: von.project === '' })
    : createSession(o.cwd ?? '', mode, model, { autoProject: loadSettings().ui.autoProject !== false, ...(o.loose ? { loose: true } : {}), ...(o.folders?.length ? { folders: o.folders } : {}) })
  if (von) {
    const mit: (keyof Session)[] = ['project', 'folders', 'profile', 'effort', 'effortPick', 'keepReasoning', 'thinkingWire', 'modellVorn', 'promptFlags']
    if (von.noFolder) mit.push('cwd')
    for (const k of mit) if (von[k] !== undefined) (s as unknown as Record<string, unknown>)[k] = structuredClone(von[k])
    if (s.cwd === von.cwd && s.model === von.model && von.messages.length && von.promptStart) s.promptStart = von.promptStart
    saveSession(s)
  }
  const { runId } = startRun({ sessionId: s.id, userInput: prompt, mode, model, background: true, sandbox: o.sandbox !== false, ...(o.attachments?.length ? { attachments: o.attachments } : {}), ...(o.zitate ? { zitate: o.zitate } : {}) })
  broadcast(IPC.SESSIONS_CHANGED, null)
  return liste.get(runId)!
}

function stop(id: string): boolean {
  const t = liste.get(id)
  if (!t || t.finishedAt !== undefined || t.interrupted) return false
  if ((t.kind ?? 'auftrag') === 'auftrag') return abortRun(id).ok
  const [, bg] = id.split(':')
  liste.stoppen(id)
  void sitzungsProzesse.da(t.sessionId)?.stop(bg!)
  return true
}

/** Alles, was die Oberflaeche und die App brauchen - eine Quelle (ipcMain-Handler gelten auch fuer den Fernzugriff). */
export const bgTaskManager = {
  start,
  stop,
  list: (sessionId?: string): BgTaskInfo[] => liste.list(sessionId),
  dismiss: (id: string): boolean => liste.dismiss(id),
  blockActive: (): boolean => spur.blockActive(),
  beenden: (): void => liste.beenden(),
  /** Alles stoppen, was im Hintergrund laeuft. */
  stopAll: (): void => { for (const t of liste.list()) if (t.finishedAt === undefined && !t.interrupted) stop(t.id) }
}

/** Verschobener Befehl fertig und kein Auftrag laeuft im Chat: Ergebnis hinten an den Verlauf - das Modell weiss es beim naechsten Mal. */
function nachtragen(sessionId: string): void {
  if (isSessionRunBusy(sessionId)) return // der laufende Auftrag speist es selbst ein
  const notes = sitzungsProzesse.da(sessionId)?.takeNotes() ?? []
  if (!notes.length) return
  const messages: ChatMessage[] = notes.map((content) => ({ role: 'user', content, createdAt: Date.now() }))
  try {
    appendMessages(sessionId, messages, null)
    for (const message of messages) broadcast(IPC.RUN_EVENT, { type: 'note', runId: '', sessionId, message } satisfies RunEvent)
  } catch { /* Chat geloescht */ }
}

// Live-Ausgabe: nur fuer aufgeklappte Eintraege, gebuendelt
const zuschauer = new Set<string>()
const puffer = new Map<string, string>()
let takt: ReturnType<typeof setTimeout> | null = null
const AUSGABE_MS = 400
const prozessId = (sessionId: string, bg: string): string | undefined => { const p = sitzungsProzesse.da(sessionId)?.list().find((x) => x.id === bg); return p && `${sessionId}:${bg}:${p.startedAt}` }

setHintergrundZuhoerer({
  hinten: (s, o) => { liste.anlegen({ id: s.runId, kind: 'auftrag', sessionId: s.sessionId, cwd: cwdVon(s.sessionId), prompt: o.prompt, ...(isDefaultTitle(s.title) ? {} : { title: s.title }), startedAt: s.startedAt, step: 'Läuft', ...(o.neu ? {} : { moved: true }) }) },
  vorne: (runId) => { liste.entfernen(runId) },
  ereignis: (runId, e) => liste.ereignis(runId, e),
  zustand: (runId, z) => {
    if (!liste.get(runId)?.waiting) liste.aendern(runId, z, z.status === 'paused')
    // im Chat des Auftrags selbst steht, worauf er wartet
    if (z.status === 'paused') broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId, phase: 'gpu_wait', holder: z.step.includes('Vorrang') ? 'deinen anderen Chat, er hat Vorrang' : 'eine Pause, dann geht es im Hintergrund weiter' } satisfies RunEvent)
  },
  ende: (s) => {
    const t = liste.get(s.runId)
    if (!t) return
    const status = s.status === 'success' || s.status === 'incomplete' ? 'done' as const : s.status === 'aborted' ? 'aborted' as const : 'error' as const
    if (!isDefaultTitle(s.title)) liste.aendern(s.runId, { title: s.title }) // der Titel kam vielleicht erst vom Modell
    liste.fertig(s.runId, {
      status, verifyGreen: s.verifyGreen,
      step: s.status === 'aborted' ? 'Gestoppt' : s.status === 'error' ? 'Fehlgeschlagen' : s.status === 'incomplete' ? 'Nicht ganz fertig' : s.verifyGreen ? 'Fertig, Prüfung grün' : 'Fertig',
      ...(s.status === 'error' ? { error: (s.endMessage ?? 'Unbekannter Fehler').slice(0, 600) } : {})
    })
    void sandboxes?.get(s.runId).then((i) => { if (i) liste.aendern(s.runId, { sandboxed: true, changedFiles: i.files.length }) }).catch(() => undefined)
  },
  vorbei: nachtragen
})

// Neuer Titel (vom Modell oder umbenannt): auch in der Hintergrund-Liste sofort
onTitel((e) => { for (const t of liste.list()) if (t.kind === 'auftrag' && t.sessionId === e.sessionId) liste.aendern(t.id, { title: e.to }, false) })

sitzungsProzesse.zuhoeren({
  aenderung: (sessionId, p, was) => {
    liste.prozess(sessionId, cwdVon(sessionId), p, was, was === 'ende' ? sitzungsProzesse.da(sessionId)?.tail(p.id, 6000) : '')
    if (was !== 'ende') return
    zuschauer.delete(`${sessionId}:${p.id}:${p.startedAt}`)
    if (p.moved) {
      nachtragen(sessionId)
      const t = liste.get(`${sessionId}:${p.id}:${p.startedAt}`)
      if (t && t.status !== 'aborted') notifyRunEvent('done', `Forge: ${t.title} fertig`, t.step, sessionId)
    }
  },
  ausgabe: (sessionId, bg, text) => {
    if (!zuschauer.size) return
    const id = prozessId(sessionId, bg)
    if (!id || !zuschauer.has(id)) return
    puffer.set(id, ((puffer.get(id) ?? '') + text).slice(-20_000))
    takt ??= setTimeout(() => {
      takt = null
      for (const [i, t] of puffer) broadcast(IPC.BG_TASK_OUTPUT_ADDED, { id: i, text: t })
      puffer.clear()
    }, AUSGABE_MS)
  }
})

addSink((channel, p) => {
  if (channel === IPC.PERMISSION_RESOLVED || channel === IPC.ASK_RESOLVED) liste.beantwortet(String((p as { runId?: unknown } | null)?.runId ?? ''))
})

const Start = z.object({ sessionId: z.string().optional(), cwd: z.string().optional(), loose: z.boolean().optional(), folders: z.array(z.object({ path: z.string().min(1).max(4096), access: z.enum(['lesen', 'aendern']) })).max(20).optional(), prompt: z.string(), mode: z.enum(['plan', 'manual', 'accept_edits', 'auto']).optional(), model: z.string().optional(), sandbox: z.boolean().optional(), attachments: z.array(z.string()).max(8).optional(), zitate: zitateFeld })
const Id = z.object({ id: z.string() })

export function registerBgTasksIpc(): void {
  ipcMain.handle(IPC.BG_TASK_START, (e, arg: unknown) => {
    const o = Start.parse(arg)
    if (o.folders?.length && (e as unknown as { remote?: boolean }).remote) throw new Error('Weitere Ordner wählst du am PC.')
    if (!o.sessionId) nurBekannteVomHandy(e, o.cwd)
    return start(o)
  })
  ipcMain.handle(IPC.BG_TASK_LIST, (_e, arg: unknown) => liste.list(z.object({ sessionId: z.string().optional() }).nullish().parse(arg)?.sessionId))
  ipcMain.handle(IPC.BG_TASK_STOP, (_e, arg: unknown) => stop(Id.parse(arg).id))
  ipcMain.handle(IPC.BG_TASK_DISMISS, (_e, arg: unknown) => liste.dismiss(Id.parse(arg).id))
  ipcMain.handle(IPC.BG_TASK_MOVE, (_e, arg: unknown) => runToBackground(z.object({ runId: z.string() }).parse(arg).runId))
  ipcMain.handle(IPC.BG_TASK_FRONT, (_e, arg: unknown) => runToFront(Id.parse(arg).id))
  ipcMain.handle(IPC.BG_TASK_STEP, (_e, arg: unknown) => { const o = z.object({ runId: z.string(), callId: z.string() }).parse(arg); return stepToBackgroundSoon(o.runId, o.callId) })
  // Ausgabe ansehen: das Bisherige sofort, Neues danach als Ereignis, solange zusehen an ist
  ipcMain.handle(IPC.BG_TASK_OUTPUT, (_e, arg: unknown) => {
    const { id, zusehen } = z.object({ id: z.string(), zusehen: z.boolean() }).parse(arg)
    const t = liste.get(id)
    if (zusehen && t && t.finishedAt === undefined && !t.interrupted) zuschauer.add(id)
    else zuschauer.delete(id)
    puffer.delete(id)
    const [sid, bg] = id.split(':')
    return (sitzungsProzesse.da(sid!)?.tail(bg!) || t?.result) ?? ''
  })
}
