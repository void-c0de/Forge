// Welle 87 (Fahrplan Schritt 9): Verdrahtung von wach.ts - „prevent-app-suspension“, solange ein Auftrag laeuft (der Bildschirm darf
// ausgehen). Hoert nur auf Ereignisse, die es ohnehin gibt (Laufliste, Freigabe, Rueckfrage, Hintergrund-Aufgaben, Stromquelle);
// kein Zeitgeber, im Leerlauf geschieht nichts.
import { app, powerMonitor, powerSaveBlocker } from 'electron'
import { IPC } from '../core/ipc-channels'
import type { BgTaskInfo } from '../core/types'
import { addSink } from './bus'
import { loadSettings } from './settings'
import { anyRunLive, listRuns, pendingAskList, pendingPermissions } from './runs'
import { createAutoWach } from './wach'

/** Hintergrund-Aufgaben (/bg) laut der letzten Meldung: lebt = noch nicht fertig, rechnet = wartet nicht auf den Benutzer. */
let bg = { lebt: false, rechnet: false }
// Nur Auftraege zaehlen: Entwicklungsserver und verschobene Befehle (kind 'server' / 'befehl') stehen in derselben Liste, laufen aber
// oft tagelang weiter - sie hielten den Rechner sonst dauerhaft wach, obwohl kein Auftrag mehr rechnet.
const offen = (t: BgTaskInfo): boolean => (t.kind ?? 'auftrag') === 'auftrag' && (t.status === 'running' || t.status === 'queued' || t.status === 'paused')

function akku(): boolean {
  // Nur Windows und macOS melden die Stromquelle verlaesslich; sonst gilt „am Netz“
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false
  try { return powerMonitor.onBatteryPower === true } catch { return false }
}

const wach = createAutoWach({
  start: () => powerSaveBlocker.start('prevent-app-suspension'),
  stop: (id) => { if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id) },
  lage: () => {
    const s = loadSettings()
    const fragt = new Set([...pendingPermissions(), ...pendingAskList()].map((p) => p.runId))
    const rechnet = bg.rechnet || listRuns().some((r) => r.status === 'running' && !fragt.has(r.runId))
    return { an: s.agent.wachBeimAuftrag !== false, laeuft: anyRunLive() || bg.lebt, wartet: !rechnet, akku: akku(), fernzugriff: s.remote?.enabled === true }
  }
})

let geplant = false
/** Nach dem laufenden Ereignis einmal pruefen (dann stimmen Laufliste und offene Fragen). Auch nach geaenderten Einstellungen. */
export function autoWachPruefen(): void {
  if (geplant) return
  geplant = true
  setImmediate(() => { geplant = false; wach.pruefe() })
}

let angemeldet = false
/** Von main/ipc.ts aufgerufen. */
export function registerAutoWach(): void {
  if (angemeldet) return
  angemeldet = true
  addSink((ch, p) => {
    if (ch === IPC.RUN_EVENT) {
      // der haeufigste Kanal zuerst: nur „wartet auf dich“ zaehlt, Tokens und Schritte nicht
      const t = (p as { type?: string } | null)?.type
      if (t !== 'permission_request' && t !== 'ask_user') return
    } else if (ch === IPC.BG_TASKS_CHANGED) {
      const l = Array.isArray(p) ? (p as BgTaskInfo[]) : []
      bg = { lebt: l.some(offen), rechnet: l.some((t) => offen(t) && !t.waiting) }
    } else if (ch !== IPC.RUN_LIST_CHANGED && ch !== IPC.PERMISSION_RESOLVED && ch !== IPC.ASK_RESOLVED) return
    autoWachPruefen()
  })
  try {
    powerMonitor.on('on-battery', autoWachPruefen)
    powerMonitor.on('on-ac', autoWachPruefen)
  } catch { /* nicht auf jedem System */ }
  try { app.on('will-quit', () => wach.ende()) } catch { /* Test ohne App */ }
}
