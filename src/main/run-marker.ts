// Welle 18 C Punkt 11: Fortsetzen nach einem Absturz. Solange ein Auftrag laeuft, steht er in <Datenordner>/laufende-auftraege.json
// (Auftrag, Unterhaltung, Prozess). Endet er normal (fertig, Fehler, Stopp), wird der Eintrag entfernt. Findet Forge beim naechsten
// Start einen Eintrag eines frueheren Prozesses, lief der Auftrag beim letzten Beenden noch: Absturz/Stromausfall bzw. Forge
// geschlossen (quit) - die Unterhaltung zeigt dann den Hinweis mit "Weiter". Nur Kennungen und Titel, keine Chat-Inhalte.
// Bewusst OHNE Electron (mit Temp-Ordnern testbar); runs.ts meldet Start/Ende, robust-wire.ts stellt die Liste bereit.
import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { writeFileAtomicSync } from '../core/fs-atomic'
import type { InterruptedRun } from '../core/types'
import { bootTime, pidAlive } from './datadir'

export const RUN_MARKER_FILE = 'laufende-auftraege.json'
/** Hoechstens so viele Hinweise "unterbrochen" (aelteste fallen weg). */
export const INTERRUPTED_MAX = 20

/** Ein laufender Auftrag (Markierung). quit = Forge wurde waehrenddessen geschlossen (kein Absturz). */
export interface ActiveRunMark {
  runId: string
  sessionId: string
  title: string
  startedAt: number
  pid: number
  host: string
  os: string
  bootAt: number
  quit?: boolean
}

interface MarkerFile {
  version: 1
  active: ActiveRunMark[]
  interrupted: InterruptedRun[]
}

export interface RunMarkerIdentity { pid: number; host: string; os: string; bootAt: number }

const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export class RunMarker {
  private recovered = false

  constructor(
    private file: () => string,
    private me: RunMarkerIdentity = { pid: process.pid, host: hostname(), os: process.platform, bootAt: bootTime() },
    private isAlive: (pid: number) => boolean = pidAlive,
    private now: () => number = () => Date.now()
  ) {}

  private read(): MarkerFile {
    const empty: MarkerFile = { version: 1, active: [], interrupted: [] }
    let raw: unknown
    try {
      const f = this.file()
      if (!existsSync(f)) return empty
      raw = JSON.parse(readFileSync(f, 'utf8'))
    } catch {
      return empty // kaputte Datei = keine Markierung (nie fatal)
    }
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const active = (Array.isArray(o['active']) ? o['active'] : [])
      .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
      .map((a) => ({ runId: str(a['runId'], 100), sessionId: str(a['sessionId'], 100), title: str(a['title']), startedAt: num(a['startedAt']), pid: num(a['pid']), host: str(a['host']), os: str(a['os'], 20), bootAt: num(a['bootAt']), ...(a['quit'] === true ? { quit: true } : {}) }))
      .filter((a) => a.runId && a.sessionId)
    const interrupted = (Array.isArray(o['interrupted']) ? o['interrupted'] : [])
      .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
      .map((a) => ({ runId: str(a['runId'], 100), sessionId: str(a['sessionId'], 100), title: str(a['title']), startedAt: num(a['startedAt']), reason: (a['reason'] === 'beendet' ? 'beendet' : 'absturz') as InterruptedRun['reason'], detectedAt: num(a['detectedAt']) }))
      .filter((a) => a.runId && a.sessionId)
    return { version: 1, active, interrupted }
  }

  private write(m: MarkerFile): void {
    try {
      writeFileAtomicSync(this.file(), JSON.stringify({ ...m, interrupted: m.interrupted.slice(-INTERRUPTED_MAX) }, null, 2))
    } catch {
      /* Datenordner nicht schreibbar - Fortsetzen ist nur Komfort */
    }
  }

  /** Gehoert der Eintrag einem Forge, das gerade noch laeuft (zweite Instanz auf diesem System, gleicher Systemstart)? */
  private stillRunning(a: ActiveRunMark): boolean {
    if (a.pid === this.me.pid && a.host === this.me.host && a.os === this.me.os && Math.abs(a.bootAt - this.me.bootAt) < 120_000) return true
    if (a.host !== this.me.host || a.os !== this.me.os) return false // anderes System (Dual-Boot): laeuft sicher nicht gleichzeitig
    if (!a.bootAt || Math.abs(a.bootAt - this.me.bootAt) > 120_000) return false // Rechner seither neu gestartet
    return this.isAlive(a.pid)
  }

  /**
   * Einmal je Programmstart: Eintraege frueherer Prozesse werden zu "unterbrochen" (Absturz bzw. beendet). Eintraege einer
   * gleichzeitig laufenden Forge-Instanz bleiben unangetastet.
   */
  recover(): InterruptedRun[] {
    if (this.recovered) return this.read().interrupted
    this.recovered = true
    const m = this.read()
    const stale = m.active.filter((a) => !this.stillRunning(a))
    if (!stale.length) return m.interrupted
    const at = this.now()
    const known = new Set(m.interrupted.map((r) => r.runId))
    const add = stale.filter((a) => !known.has(a.runId)).map((a): InterruptedRun => ({ runId: a.runId, sessionId: a.sessionId, title: a.title, startedAt: a.startedAt, reason: a.quit ? 'beendet' : 'absturz', detectedAt: at }))
    // je Unterhaltung nur der neueste Hinweis
    const sessions = new Set(add.map((r) => r.sessionId))
    const next: MarkerFile = { version: 1, active: m.active.filter((a) => !stale.includes(a)), interrupted: [...m.interrupted.filter((r) => !sessions.has(r.sessionId)), ...add].slice(-INTERRUPTED_MAX) }
    this.write(next)
    return next.interrupted
  }

  /** Unterbrochene Auftraege (fuer die Hinweise in den Unterhaltungen). */
  list(): InterruptedRun[] {
    return this.recover()
  }

  /** Auftrag laeuft (erste Nachricht gespeichert). Ein neuer Auftrag in derselben Unterhaltung ersetzt deren alten Hinweis. */
  started(run: { runId: string; sessionId: string; title: string; startedAt: number }): void {
    this.recover()
    const m = this.read()
    const entry: ActiveRunMark = { runId: run.runId, sessionId: run.sessionId, title: run.title.slice(0, 300), startedAt: run.startedAt, ...this.me }
    this.write({ version: 1, active: [...m.active.filter((a) => a.runId !== run.runId), entry], interrupted: m.interrupted.filter((r) => r.sessionId !== run.sessionId) })
  }

  /** Auftrag normal beendet (fertig, Fehler, Stopp): Markierung weg. */
  ended(runId: string): void {
    const m = this.read()
    if (!m.active.some((a) => a.runId === runId)) return
    this.write({ ...m, active: m.active.filter((a) => a.runId !== runId) })
  }

  /** Forge wird geschlossen, waehrend Auftraege laufen: Markierung bleibt (Hinweis beim naechsten Start), Grund "beendet". */
  quitting(): void {
    const m = this.read()
    const mine = (a: ActiveRunMark): boolean => a.pid === this.me.pid && a.host === this.me.host && a.os === this.me.os
    if (!m.active.some((a) => mine(a) && !a.quit)) return
    this.write({ ...m, active: m.active.map((a) => (mine(a) ? { ...a, quit: true } : a)) })
  }

  /** Hinweis einer Unterhaltung schliessen ("Weiter" oder "Schließen"). */
  dismiss(sessionId: string): InterruptedRun[] {
    const m = this.read()
    const interrupted = m.interrupted.filter((r) => r.sessionId !== sessionId)
    if (interrupted.length !== m.interrupted.length) this.write({ ...m, interrupted })
    return interrupted
  }
}
