// Welle 60: Lauf-Roentgen (Run X-Ray / Zeit-Telemetrie pro Lauf).
// Rein und ohne Node-Importe, damit Core (agent.ts) UND Renderer (ChatView.tsx) dieselben Formate nutzen.
import { REQUEST_RECORDS_MAX, type RequestRecord, type RunTelemetry } from './types'

export class RunTelemetryTracker {
  private readonly startedAt: number
  private prefillMs = 0
  private thinkingMs = 0
  private outputMs = 0
  private toolsMs = 0
  private verifyMs = 0
  private rounds = 0
  private toolCalls = 0
  private cacheSum = 0
  private promptTotalSum = 0
  private toolsOffered?: number
  private scoutFiles?: number
  private requests: RequestRecord[] = []
  private outTokens = 0
  private firstTokenMs?: number
  private readonly gelesen = { cachedTokens: 0, newTokens: 0, rereadTokens: 0 }

  constructor(now = Date.now()) {
    this.startedAt = now
  }

  setMeta(meta: { toolsOffered?: number; scoutFiles?: number }): void {
    if (meta.toolsOffered !== undefined) this.toolsOffered = meta.toolsOffered
    if (meta.scoutFiles !== undefined) this.scoutFiles = meta.scoutFiles
  }

  recordLlmRound(o: {
    prefillMs: number
    thinkingMs: number
    outputMs: number
    cacheTokens?: number
    promptTokens?: number
    /** Welle 74: geschriebene Tokens und Zeit bis zum ersten Zeichen dieser Runde */
    outTokens?: number
    firstTokenMs?: number
  }): void {
    this.rounds++
    this.outTokens += Math.max(0, o.outTokens ?? 0)
    if (this.rounds === 1 && o.firstTokenMs !== undefined) this.firstTokenMs = Math.max(0, Math.round(o.firstTokenMs))
    this.prefillMs += Math.max(0, Math.round(o.prefillMs))
    this.thinkingMs += Math.max(0, Math.round(o.thinkingMs))
    this.outputMs += Math.max(0, Math.round(o.outputMs))
    if (typeof o.cacheTokens === 'number' && typeof o.promptTokens === 'number' && o.promptTokens > 0) {
      this.cacheSum += Math.max(0, o.cacheTokens)
      this.promptTotalSum += Math.max(0, o.promptTokens)
    }
  }

  /** Welle 72: eine Modellanfrage (Hauptrunde oder Nebenaufruf). Zu viele: unauffaellige alte Eintraege fallen zuerst weg. */
  recordRequest(r: Omit<RequestRecord, 'round'>): void {
    this.requests.push({ round: r.call ? this.rounds : this.rounds + 1, ...r })
    for (const k of ['cachedTokens', 'newTokens', 'rereadTokens'] as const) this.gelesen[k] += Math.max(0, r[k] || 0)
    if (this.requests.length > REQUEST_RECORDS_MAX) {
      const calm = this.requests.findIndex((x) => x.rereadTokens === 0)
      this.requests.splice(Math.max(0, calm), 1)
    }
  }

  recordTool(name: string, durationMs: number): void {
    this.toolCalls++
    const ms = Math.max(0, Math.round(durationMs))
    if (name === 'verify') this.verifyMs += ms
    else this.toolsMs += ms
  }

  finish(now = Date.now()): RunTelemetry {
    const totalMs = Math.max(0, Math.round(now - this.startedAt))
    const cacheHitPct = this.promptTotalSum > 0
      ? Math.max(0, Math.min(100, Math.round((this.cacheSum / this.promptTotalSum) * 100)))
      : undefined
    return {
      totalMs,
      prefillMs: this.prefillMs,
      thinkingMs: this.thinkingMs,
      outputMs: this.outputMs,
      toolsMs: this.toolsMs,
      verifyMs: this.verifyMs,
      rounds: this.rounds,
      toolCalls: this.toolCalls,
      ...(cacheHitPct !== undefined ? { cacheHitPct } : {}),
      ...(this.toolsOffered !== undefined ? { toolsOffered: this.toolsOffered } : {}),
      ...(this.scoutFiles !== undefined ? { scoutFiles: this.scoutFiles } : {}),
      ...(this.outTokens > 0 ? { outTokens: this.outTokens } : {}),
      ...(this.firstTokenMs !== undefined ? { firstTokenMs: this.firstTokenMs } : {}),
      ...(this.requests.length ? { ...this.gelesen, requests: this.requests.map((r) => ({ ...r })) } : {})
    }
  }

  /** Welle 74: Zwischenstand nach jeder Modellrunde fuer die Statuszeile - ohne die Einzelanfragen (die kommen mit dem Laufende). */
  zwischenstand(now = Date.now()): RunTelemetry {
    const { requests: _einzeln, ...rest } = this.finish(now)
    return rest
  }
}

/** Welle 72/74: was nach dem gemeldeten Laufende noch dazukam (Lernen): Anfragen und ihre Summen. */
export function nachgereicht(t: RunTelemetryTracker): Pick<RunTelemetry, 'requests' | 'cachedTokens' | 'newTokens' | 'rereadTokens'> {
  const { requests, cachedTokens, newTokens, rereadTokens } = t.finish()
  return requests ? { requests, cachedTokens, newTokens, rereadTokens } : {}
}
