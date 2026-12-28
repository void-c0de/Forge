// Welle 71: Solange das Modell rechnet, bekommt die Engine Vorrang vor Forges Fenster (nur Windows). Chromium startet seinen
// Grafikprozess mit „Hoeher als normal“, die Engine laeuft mit „Normal“ - ohne diese Umkehr verdraengt das Zeichnen die Engine.
// Ohne Electron-Import (testbar); services.ts verdrahtet es mit onLlmActivity und app.getAppMetrics().
// WICHTIG: den Hauptprozess von Forge NIE herabstufen. Windows vererbt „Niedriger als normal“ an neue Kindprozesse, dann liefe
// auch ein danach gestarteter Modellserver niedrig.
import { constants, setPriority } from 'node:os'

const P = constants.priority
/** So lange nach dem letzten Modellaufruf bleibt der Vorrang (zwischen zwei Werkzeugrunden nicht hin und her schalten). */
export const PRIORITY_RELEASE_MS = 5000
/** Kaltstart: der Modellserver laedt noch, die Engine gibt es erst nach bis zu einer Minute - so oft wird nachgesehen. */
export const ENGINE_RETRY_MS = 5000
const ENGINE_RE = /^(strata(-nemochonk)?|llama-server)(\.exe)?$/i

export interface UiProc { pid: number; type: string }
export interface EnginePriorityDeps {
  /** Laufende Prozesse (Name, PID); wird nur gefragt, wenn die bekannte Engine nicht mehr lebt. */
  listProcesses(): Promise<{ name: string; pid: number }[]>
  /** Forges eigene Prozesse (app.getAppMetrics): nur 'GPU' und 'Tab' werden veraendert. */
  uiProcs(): UiProc[]
  set?(pid: number, prio: number): void
  alive?(pid: number): boolean
  platform?: string
  env?: Record<string, string | undefined>
}

export function createEnginePriority(d: EnginePriorityDeps): { onBusy(busy: boolean): Promise<void>; dispose(): void } {
  const enabled = (d.platform ?? process.platform) === 'win32' && (d.env ?? process.env)['FORGE_ENGINE_PRIORITY'] !== '0'
  const set = (pid: number, prio: number): void => { try { (d.set ?? setPriority)(pid, prio) } catch { /* Prozess weg oder kein Recht */ } }
  const alive = d.alive ?? ((pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } })
  let engines: number[] = []
  let release: ReturnType<typeof setTimeout> | null = null
  let raised = false
  let busyNow = false
  let retry: ReturnType<typeof setTimeout> | null = null
  const ui = (low: boolean): void => {
    for (const p of d.uiProcs()) {
      if (p.type === 'GPU') set(p.pid, low ? P.PRIORITY_BELOW_NORMAL : P.PRIORITY_ABOVE_NORMAL)
      else if (p.type === 'Tab') set(p.pid, low ? P.PRIORITY_BELOW_NORMAL : P.PRIORITY_NORMAL)
    }
  }
  const findEngines = async (): Promise<void> => {
    if (engines.length && engines.every(alive)) return
    try {
      engines = (await d.listProcesses()).filter((p) => ENGINE_RE.test(p.name)).map((p) => p.pid)
    } catch { engines = [] }
    // Hoeher als normal, nicht „Hoch“: gemessen gleich schnell, laesst Maus und Desktop aber sicher Luft
    for (const pid of engines) set(pid, P.PRIORITY_ABOVE_NORMAL)
    if (engines.length || !busyNow || retry) return
    retry = setTimeout(() => { retry = null; if (busyNow) void findEngines() }, ENGINE_RETRY_MS)
    retry.unref?.()
  }
  return {
    async onBusy(busy) {
      if (!enabled) return
      busyNow = busy
      if (!busy) {
        if (retry) clearTimeout(retry)
        retry = null
        if (release) clearTimeout(release)
        release = setTimeout(() => { release = null; raised = false; ui(false) }, PRIORITY_RELEASE_MS)
        release.unref?.()
        return
      }
      if (release) { clearTimeout(release); release = null }
      if (!raised) { raised = true; ui(true) }
      await findEngines()
    },
    dispose() { busyNow = false; if (retry) clearTimeout(retry); retry = null; if (release) clearTimeout(release); release = null; if (raised && enabled) ui(false); raised = false }
  }
}
