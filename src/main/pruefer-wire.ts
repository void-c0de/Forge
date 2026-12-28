// Welle 19 Punkte 3-5: Electron-Verdrahtung des unabhaengigen Pruefers (IPC fuer PC und App, Laufende-Ausloeser).
// Die Logik steckt Electron-frei in pruefer-flow.ts (Ablaufsteuerung) und core/verify/referee.ts (Schiedsrichter, Bericht).
import { ipcMain } from 'electron'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import type { PrueferChoice, PrueferTestInfo } from '../core/types'
import { setPrueferShadowDir } from '../core/verify/pruefer-guard'
import { acceptPrueferTest, discardPrueferTest, listPrueferTests, resetPrueferTests } from '../core/verify/pruefer-manage'
import { PrueferManager } from './pruefer-flow'
import { autoPrueferPossible, runPrueferFlowLive } from './pruefer'
import { engineInfoFor } from '../core/llm/engine'
import { slotKey } from '../core/llm/openai-client'
import { dataDir, loadSettings } from './settings'
import { getSession } from './sessions'
import { blockWarming, gpuSlot, onRunEnd, sideWorkActive, startRun, userIdle, waitForRun } from './runs'
import { broadcast } from './services'

export const prueferManager = new PrueferManager({
  stateDir: () => join(dataDir(), 'pruefer'),
  broadcast: (s) => broadcast(IPC.PRUEFER_CHANGED, s),
  getSession: (id) => getSession(id),
  // Gegenpruefung F5: aus dem Plan-Modus startet der Pruefer keinen Fix-Lauf (reportOnly); zur Sicherheit nie "auto" daraus machen
  runFlow: (a) => runPrueferFlowLive(a),
  startFix: (sessionId, instruction) => {
    const s = getSession(sessionId)
    const settings = loadSettings()
    // Welle 27 Punkt 1: frischer kleiner Kontext (Aufgabe + Befunde + Umriss der geaenderten Dateien statt des ganzen Verlaufs)
    return startRun({ sessionId, userInput: instruction, mode: s.mode === 'plan' ? 'manual' : s.mode, model: s.model || settings.model.model, keepSessionMode: true, fresh: true })
  },
  waitRun: (runId, signal) => waitForRun(runId, signal),
  autoEnabled: () => loadSettings().agent.autoPruefer !== false,
  // Welle 72: nur mit --slot-save-path von selbst (der Chat wird vorher gesichert und danach geladen), nur bei echter Abwesenheit
  autoPossible: (sessionId) => autoPrueferPossible(sessionId, engineInfoFor(slotKey(loadSettings().model))),
  waitAway: async (signal) => {
    for (;;) {
      await userIdle.wait(signal)
      if (gpuSlot.holder() === null && gpuSlot.waiting() === 0 && !sideWorkActive()) return // nie neben Waermen, Lernen, /bg
      await new Promise((r) => setTimeout(r, 500))
    }
  },
  onReturn: (stop) => userIdle.onActivity(stop)
})

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export function registerPrueferIpc(): void {
  // Gegenpruefung F8: Kopie der Pruefsummen im Forge-Datenordner (je Projektpfad) - massgeblich gegenueber dem Projekt-Manifest
  setPrueferShadowDir(() => join(dataDir(), 'pruefer-pruefsummen'))
  onRunEnd((i) => prueferManager.onRunEnd(i))
  // Welle 27 Punkt 16 / Welle 72: kein Waermen, solange ein Pruefer arbeitet (er holt den Chat am Ende selbst einmal zurueck)
  blockWarming(() => prueferManager.anyRunning())
  // Gegenpruefung F4: "Prüftests verwalten" (Projekt des Chats; nur der Benutzer, nie der Entwickler-Agent)
  ipcMain.handle(IPC.PRUEFER_TESTS, (_e, arg: unknown): { cwd: string; tests: PrueferTestInfo[] } | null => {
    const sessionId = str((arg as { sessionId?: unknown } | null)?.sessionId)
    if (!sessionId) return null
    try {
      const cwd = getSession(sessionId).cwd
      return { cwd, tests: listPrueferTests(cwd) }
    } catch {
      return null
    }
  })
  ipcMain.handle(IPC.PRUEFER_TESTS_ACTION, (_e, arg: unknown): boolean => {
    const o = (arg ?? {}) as { sessionId?: unknown; file?: unknown; action?: unknown }
    const sessionId = str(o.sessionId)
    const action = str(o.action)
    if (!sessionId) return false
    let cwd: string
    try {
      cwd = getSession(sessionId).cwd
    } catch {
      return false
    }
    const file = str(o.file)
    if (action === 'reset') resetPrueferTests(cwd)
    else if (action === 'discard' && file) discardPrueferTest(cwd, file, 'Benutzer: in „Prüftests verwalten“ verworfen')
    else if (action === 'accept' && file) acceptPrueferTest(cwd, file)
    else return false
    return true
  })
  ipcMain.handle(IPC.PRUEFER_START, (_e, arg: unknown) => {
    const o = (arg ?? {}) as { sessionId?: unknown; runId?: unknown }
    const sessionId = str(o.sessionId)
    if (!sessionId) return { ok: false, error: 'sessionId fehlt.' }
    return prueferManager.start(sessionId, 'knopf', str(o.runId) ? { runId: str(o.runId) } : {})
  })
  ipcMain.handle(IPC.PRUEFER_STATE, (_e, arg: unknown) => {
    const sessionId = str((arg as { sessionId?: unknown } | null)?.sessionId)
    return sessionId ? prueferManager.state(sessionId) : null
  })
  ipcMain.handle(IPC.PRUEFER_ANSWER, (_e, arg: unknown) => {
    const o = (arg ?? {}) as { sessionId?: unknown; questionId?: unknown; choice?: unknown; note?: unknown }
    return prueferManager.answer(str(o.sessionId), str(o.questionId), str(o.choice) as PrueferChoice, str(o.note))
  })
  ipcMain.handle(IPC.PRUEFER_STOP, (_e, arg: unknown) => prueferManager.stop(str((arg as { sessionId?: unknown } | null)?.sessionId)))
}
