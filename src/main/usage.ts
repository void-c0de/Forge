// Nutzungsstatistik: Persistenz in usage.json (PLAN-W2 3.5). Kein Electron-Import: Pfad wird injiziert (testbar).
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import type { UsageEvent, UsageFile, UsageOverview, UsageRange } from '../core/types'
import { aggregateUsage } from '../core/usage/aggregate'

export const MAX_EVENTS = 50_000
/**
 * Welle 74: Bis hierher schreibt jede Antwort die ganze (kleine) Datei. Danach haengt sie nur eine Zeile an NEU_DATEI an - die grosse Datei
 * (mehrere MB) wird nicht mehr bei jeder Modellrunde neu geschrieben, sondern einmal beim naechsten Start bzw. nach NEU_MAX Zeilen.
 */
export const GANZ_BIS = 500
export const NEU_MAX = 2000
export const NEU_DATEI = 'usage-neu.jsonl'

function writeAtomic(path: string, data: unknown): void {
  writeFileAtomicSync(path, JSON.stringify(data)) // auch auf NTFS unter Linux (Rueckfall: kopieren)
}

export class UsageStore {
  private events: UsageEvent[] | null = null
  private neu = 0

  constructor(private filePath: () => string) {}

  load(): UsageEvent[] {
    if (this.events) return this.events
    const p = this.filePath()
    this.events = []
    if (existsSync(p)) {
      try {
        const j = JSON.parse(readFileSync(p, 'utf8')) as UsageFile
        if (j && Array.isArray(j.events)) this.events = j.events.filter((e) => e && typeof e.at === 'number')
      } catch {
        this.events = []
      }
    }
    this.einordnen()
    return this.events
  }

  private neuPfad(): string { return join(dirname(this.filePath()), NEU_DATEI) }

  /** Angehaengte Zeilen in die Liste und die grosse Datei uebernehmen. */
  private einordnen(): void {
    const p = this.neuPfad()
    if (!existsSync(p)) return
    try {
      for (const z of readFileSync(p, 'utf8').split('\n')) {
        if (!z.trim()) continue
        try { const e = JSON.parse(z) as UsageEvent; if (typeof e?.at === 'number') this.events!.push(e) } catch { /* halbe Zeile nach einem Absturz */ }
      }
      this.kuerzen()
      this.ganz()
    } catch { /* Statistik ist nicht kritisch */ }
  }
  private kuerzen(): void {
    if (this.events!.length > MAX_EVENTS) this.events!.splice(0, this.events!.length - MAX_EVENTS)
  }
  private ganz(): void {
    writeAtomic(this.filePath(), { version: 1, events: this.events! } satisfies UsageFile)
    rmSync(this.neuPfad(), { force: true })
    this.neu = 0
  }

  record(event: UsageEvent): void {
    const list = this.load()
    list.push(event)
    this.kuerzen()
    try {
      if (list.length <= GANZ_BIS || this.neu >= NEU_MAX) this.ganz()
      else {
        appendFileSync(this.neuPfad(), JSON.stringify(event) + '\n')
        this.neu++
      }
    } catch {
      /* Statistik ist nicht kritisch */
    }
  }

  stats(range: UsageRange, now = Date.now()): UsageOverview {
    return aggregateUsage(this.load(), range, now)
  }
}
