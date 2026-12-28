// Typisierter Zugang zum Mock-Server fuer vitest (SPEC 7)
// @ts-expect-error - .mjs ohne Typdeklaration
import { startMockServer as start } from './mock-openai-server.mjs'

export interface MockTurn {
  content?: string
  reasoning?: string
  // Welle 13c: rawArguments = Argument-String genau so senden (z. B. abgeschnittenes JSON)
  toolCalls?: { name: string; arguments: Record<string, unknown>; rawArguments?: string }[]
  textToolCalls?: boolean
  // Welle 13c: 'none' = Schlusschunk mit finish_reason null (Stream endet trotzdem mit [DONE])
  finishReason?: 'stop' | 'tool_calls' | 'length' | 'none'
  usage?: { prompt_tokens: number; completion_tokens: number }
  delayMs?: number
  status?: number
  // Gegenpruefung F11: eigener Fehler-Body bei status (z. B. llama.cpp exceed_context_size_error)
  errorBody?: unknown
  // KV-Cache-Mock: eigene timings (false = keine senden), Engine verwirft den Cache, Modell laedt vorher (ms),
  // cached_tokens zusaetzlich in usage.prompt_tokens_details
  timings?: false | { cache_n?: number; prompt_n?: number; prompt_ms?: number; predicted_n?: number; predicted_ms?: number }
  cacheDrop?: boolean
  // Welle 20: Prompt wie eine Qwen-Chat-Vorlage mit Denkbloecken rendern (neue Benutzer-Nachricht -> Schritte davor ohne Denkblock)
  thinkTemplate?: boolean
  loadMs?: number
  cachedTokensInUsage?: boolean
  // Welle 13b (Watchdog/Neuversuche): stallMs = nach dem Kopf nichts senden (-1 = bis Abbruch); progress = Einlese-Fortschritt
  // [verarbeitet, gesamt, cache?] (nur bei return_progress); hangAfterProgress/hangAfterTokens = danach haengen; errorChunk = Fehler
  // im Stream (asEvent: llama.cpp "error: {...}"); noEnd = Verbindung endet ohne finish_reason/[DONE]
  stallMs?: number
  progress?: [number, number, number?][]
  progressDelayMs?: number
  hangAfterProgress?: boolean
  hangAfterTokens?: boolean
  errorChunk?: { code?: number; message: string; asEvent?: boolean }
  noEnd?: boolean
  chunkDelayMs?: number
  // Welle 18b: Chat-Vorlage verlangt eine Benutzer-Nachricht (sonst HTTP 500 "No user query found in messages.", wie Qwen3/Jinja)
  requireUser?: boolean
}

export interface RecordedRequest {
  body: Record<string, unknown> & { messages?: Record<string, unknown>[]; tools?: { function: { name: string } }[] }
  headers: Record<string, string | string[] | undefined>
  at: number
  turn?: MockTurn // der fuer diese Anfrage verbrauchte Skript-Eintrag (undefined = Skript erschoepft)
  images?: number // Welle 31: Zahl der Bilder (image_url-Teile) in dieser Anfrage
}

/** Welle 27: Engine-Endpunkte des Mocks (aus = 404). */
export interface MockEngine {
  /** Antwort auf GET /running (llama-swap), z. B. { running: [{ model, state: 'ready', cmd: '...' }] }. Welle 30: auch eine Funktion
   *  (Zustand je Abfrage, z. B. erst 'starting', dann 'ready'). */
  running?: unknown
  /** Welle 30: Antwort auf GET /slots bzw. /upstream/<m>/slots, z. B. [{ id: 0, id_task: 7, is_processing: true,
   *  n_prompt_tokens_processed: 4000 }]; Funktion = Zustand je Abfrage. Fehlt = 404. */
  slotsList?: unknown
  /** POST apply-template beantworten (true = /upstream/<m>/apply-template und /apply-template; 'direct' = nur /apply-template) */
  applyTemplate?: boolean | 'direct'
  /** Denkstufe steht vor dem Systemprompt (wie Qwen-Templates) */
  effortEarly?: boolean
  /** Runde N ist kein Praefix von Runde N+1 */
  rerender?: boolean
  /** /slots/0?action=save|restore beantworten; restoreBroken = Laden meldet ok, stellt aber nichts wieder her */
  slots?: boolean
  restoreBroken?: boolean
  /** GET /upstream/<m>/props beantworten; arch = Architektur-Hinweis */
  upstream?: boolean
  arch?: string
  /** Welle 31: Qwen 4 wie llama.cpp - reasoning_effort ausser low/high/xhigh/none (z. B. "medium") -> HTTP 400 (Chat und apply-template) */
  qwen4Strict?: boolean
  /** Welle 31: /props meldet modalities.vision (true/false); fehlt = nicht gemeldet */
  vision?: boolean
  /** Welle 32: /props meldet chat_template_caps.supports_preserve_reasoning (true/false); fehlt = nicht gemeldet */
  preserveReasoning?: boolean
  /** Welle 32: /props antwortet erst nach so vielen ms (Modell laedt) */
  propsDelayMs?: number
}

export interface MockServer {
  url: string
  port: number
  requests: RecordedRequest[]
  push(...turns: MockTurn[]): void
  setEngine(e: MockEngine | null): void
  engineRequests: { url: string; method: string; body?: Record<string, unknown>; action?: string }[]
  /** Welle 32: GET /props bzw. /upstream/<m>/props (URL verraet die Modell-ID) */
  propsRequests: { url: string; at: number }[]
  remaining(): number
  close(): Promise<void>
}

export function startMockServer(script: MockTurn[] = [], port = 0): Promise<MockServer> {
  return start(script, port) as Promise<MockServer>
}
