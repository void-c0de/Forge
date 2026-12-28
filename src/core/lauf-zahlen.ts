// Welle 74: Zahlen fuer die Statuszeile unter dem Eingabefeld (Tok/s, Cache, Kontext). Alles gemessen oder aus dem gesendeten Verlauf
// gerechnet, nichts geraten: fehlt ein Wert, bleibt er weg und die Oberflaeche zeigt einen Strich. Rein, ohne Electron.
import type { ChatMessage, ContextParts, RunTelemetry } from './types'
import { estimateTokens } from './context/tokens'

/** Werkzeuge, deren Ergebnis der Inhalt einer Datei ist. */
const LESEN = /^(read_file|outline|github_read)$/

/**
 * Woraus der Kontext besteht: Systemanweisung, Werkzeugliste, gelesene Dateien, Gespraech. Grundlage sind die gesendeten Nachrichten;
 * belegt = echte Tokenzahl (Server) - darauf werden die geschaetzten Teile gemeinsam gebracht, die Summe stimmt also immer.
 */
export function kontextTeile(messages: readonly ChatMessage[], werkzeugTokens: number, belegt: number): ContextParts | undefined {
  if (belegt <= 0) return undefined
  const dateien = new Set<string>()
  for (const m of messages) for (const c of m.toolCalls ?? []) if (LESEN.test(c.name)) dateien.add(c.id)
  let system = 0
  let files = 0
  let talk = 0
  for (const m of messages) {
    const n = estimateTokens(m.content ?? '') + (m.toolCalls?.length ? estimateTokens(JSON.stringify(m.toolCalls.map((c) => c.arguments))) : 0)
    if (m.role === 'system') system += n
    else if (m.role === 'tool' && m.toolCallId && dateien.has(m.toolCallId)) files += n
    else talk += n
  }
  const summe = system + files + talk + werkzeugTokens
  if (summe <= 0) return undefined
  const f = belegt / summe
  const t = { system: Math.round(system * f), tools: Math.round(werkzeugTokens * f), files: Math.round(files * f) }
  return { ...t, talk: Math.max(0, Math.round(belegt) - t.system - t.tools - t.files) }
}

export interface LaufZahlen {
  /** Tokens je Sekunde beim Schreiben, ohne Einlesen (null = nicht gemessen) */
  schnitt: number | null
  runden: number
  ersteMs: number | null
  modellMs: number
  werkzeugMs: number
  /** Anteil des Prompts aus dem Cache in Prozent */
  cachePct: number | null
  ausCache: number | null
  neu: number | null
  doppelt: number | null
  geschrieben: number | null
  /** gelesen + geschrieben */
  gesamt: number | null
}

/** Werte eines Auftrags fuer die kleinen Fenster. */
export function laufZahlen(t: RunTelemetry | null | undefined): LaufZahlen | null {
  if (!t || t.rounds < 1) return null
  const schreibMs = t.thinkingMs + t.outputMs
  const aus = t.outTokens ?? null
  // aeltere Auftraege tragen die Summen nicht - dann aus den einzelnen Anfragen (falls vorhanden)
  const sum = (k: 'cachedTokens' | 'newTokens' | 'rereadTokens'): number | null => t[k] ?? (t.requests?.length ? t.requests.reduce((a, r) => a + r[k], 0) : null)
  const ausCache = sum('cachedTokens')
  const neu = sum('newTokens')
  const doppelt = sum('rereadTokens')
  const gelesen = ausCache === null || neu === null || doppelt === null ? null : ausCache + neu + doppelt
  return {
    schnitt: aus && schreibMs > 0 ? Math.round(aus / (schreibMs / 1000)) : null,
    runden: t.rounds,
    ersteMs: t.firstTokenMs ?? null,
    modellMs: t.prefillMs + schreibMs,
    werkzeugMs: t.toolsMs + t.verifyMs,
    cachePct: gelesen ? Math.round((ausCache! / gelesen) * 100) : t.cacheHitPct ?? null,
    ausCache, neu, doppelt,
    geschrieben: aus,
    gesamt: gelesen === null || aus === null ? null : gelesen + aus
  }
}
