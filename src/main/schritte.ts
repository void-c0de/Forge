// Welle 74: Hauptprozess-Teil der Schritt-Zeilen. Einen Schritt abbrechen (IPC), Bilder aus Werkzeugen ablegen, benutzte und gelernte
// Gedaechtnis-Eintraege am Lauf merken (die Zeilen "Erinnert"/"Gemerkt" stehen so auch nach einem Neustart im Chat).
import { ipcMain } from 'electron'
import { IPC } from '../core/ipc-channels'
import { abortStep } from '../core/step-control'
import { setStepImageSaver } from '../core/step-extra'
import type { MemoryRef, RunEvent } from '../core/types'
import { addSink } from './bus'
import { storeImageBytes } from './images'
import { listRuns } from './runs'
import { noteRunMemory } from './sessions'

interface Note { applied: MemoryRef[]; tokens?: number; learned: MemoryRef[] }
const notes = new Map<string, Note>()
const put = (list: MemoryRef[], r: MemoryRef): void => { if (!list.some((x) => x.id === r.id)) list.push(r) }

/** Beobachtet die Lauf-Ereignisse; gespeichert wird beim Laufende und fuer spaeter Gelerntes gleich danach. */
export function onStepEvent(channel: string, payload: unknown, sessionOf: (runId: string) => string | undefined = (id) => listRuns().find((r) => r.runId === id)?.sessionId): void {
  if (channel !== IPC.RUN_EVENT) return
  const e = payload as RunEvent
  if (!e) return
  if (e.type === 'memory_applied') {
    const n = notes.get(e.runId) ?? { applied: [], learned: [] }
    for (const p of e.points) put(n.applied, { id: p.id, title: p.title })
    if (e.tokens) n.tokens = (n.tokens ?? 0) + e.tokens // Welle 85: mehrere gelesene Einträge je Auftrag sammeln sich
    notes.set(e.runId, n)
  } else if (e.type === 'memory') {
    const n = notes.get(e.runId) ?? { applied: [], learned: [] }
    put(n.learned, { id: e.point.id, title: e.point.title })
    notes.set(e.runId, n)
    save(e.runId, sessionOf) // nach dem Laufende gelernt: der Lauf steht schon in der Chat-Datei
  } else if (e.type === 'done' || (e.type === 'error' && e.fatal)) {
    save(e.runId, sessionOf)
    if (notes.size > 50) notes.delete(notes.keys().next().value!)
  }
}

function save(runId: string, sessionOf: (runId: string) => string | undefined): void {
  const n = notes.get(runId)
  const sid = n && sessionOf(runId)
  if (sid) noteRunMemory(sid, runId, { ...(n.applied.length ? { applied: n.applied, ...(n.tokens ? { appliedTokens: n.tokens } : {}) } : {}), ...(n.learned.length ? { learned: n.learned } : {}) })
}

/** Einmal beim Start (main/ipc.ts), nach registerSessionExtras: dessen Laufende-Eintrag muss schon stehen. */
export function registerSchritteIpc(dataDir: () => string): void {
  ipcMain.handle(IPC.STEP_ABORT, (_e, o: unknown) => {
    const { runId, callId } = (o ?? {}) as { runId?: unknown; callId?: unknown }
    return typeof runId === 'string' && typeof callId === 'string' ? abortStep(runId, callId) : false
  })
  setStepImageSaver((img) => {
    const s = storeImageBytes(dataDir(), Buffer.from(img.data), img.name, null)
    return { name: img.name.slice(0, 200), file: s.file, ...(s.w && s.h ? { w: s.w, h: s.h } : {}) }
  })
  addSink(onStepEvent)
}
