// Streaming-Client fuer OpenAI-kompatible /v1/chat/completions (SSE) - SPEC 4.1
// Welle 13b (Engine-Handoff): return_progress + Zwei-Phasen-Watchdog (Einlesen: 300 s ohne Fortschritt, Generieren: 120 s ohne
// Token, kein Gesamt-Timeout), eigener undici-Dispatcher ohne 300-s-Header-/Body-Timeout, Fehler-Chunks und Stream ohne Ende
// werden erkannt, Neuversuche nur solange der Prompt noch nicht eingelesen war, Server-Vorgaben (Temperatur, Denk-Budget).
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Agent } from 'undici'
import { HARNESS_SKILL_PREFIX } from '../skills/wieder'
import { DEFAULT_CONTEXT_WINDOW, HARNESS_NOTES_PREFIX, HARNESS_STEER_PREFIX, IMAGE_NOT_SENT, REASONING_BUDGET_MESSAGE, imagePlaceholder, type ChatImage, type ChatMessage, type ModelConfig, type ToolCall, type UsageStats } from '../types'
import { estimateTokens } from '../context/tokens'
import { lastOnSlot, markSentAborted, mergeTimings, parseTimings, promptSegments, recordSentPrompt, type PromptSeg, type PromptTimings, type SentPrompt } from './kvcache'
import { HARNESS_TAG } from '../prompts/harness-display'
import { withTitleTag } from '../title-tag'
import { isQwen, modelFamily, wireEffort, type ModelFamily } from './model-caps'
import { archFor, denkbildOf, engineOf, modellProfilOf, nullIstAus } from './engine'
import { modellVorn, stufeFuer, type ModellVorn } from './modell-profil'
import { imageDataUrl } from './images'

/** Einlese-Fortschritt (llama.cpp return_progress): processed/total Prompt-Tokens, cache = davon aus dem KV-Cache. */
export interface PromptProgress {
  processed: number
  total: number
  cache: number
}

export interface StreamCallbacks {
  onContent?: (text: string) => void
  onReasoning?: (text: string) => void
  // Welle 8: Live-Schritt. Wird waehrend des Streamens eines Tool-Calls aufgerufen (Name + bisheriges Teil-JSON).
  // Gedrosselt: hoechstens alle TOOL_DELTA_THROTTLE_MS je index, und nur wenn sich Name oder lesbarer Pfad geaendert haben.
  onToolCallDelta?: (index: number, name: string, partialArgs: string) => void
  /** Welle 74: jedes neue Stueck der Angaben eines Aufrufs (Teil-JSON), ungedrosselt - der Hauptprozess buendelt. */
  onToolCallText?: (index: number, name: string, text: string) => void
  // Welle 13b: Einlese-Fortschritt vor dem ersten Token ("Liest Kontext ein … 42 %")
  onProgress?: (p: PromptProgress) => void
}

/** Welle 13b: Zwei-Phasen-Watchdog. Werte zur Laufzeit aenderbar (Tests); je Request ueber ChatRequest ueberschreibbar. */
export const LLM_WATCHDOG = {
  /** Einlesephase (vor dem ersten Token): Abbruch erst, wenn so lange auch kein Fortschritt kommt. */
  promptStallMs: 300_000,
  /** Generierphase (ab dem ersten Token): Leerlauf ohne neues Token. */
  idleMs: 120_000
}

/** Welle 13b: Neuversuche bei Netzwerkfehlern, 5xx, SSE-Fehler-Chunk, Leerlauf und Stream ohne Ende (nur vor dem Einlesen). */
export const LLM_RETRY = {
  attempts: 2,
  backoffMs: [2000, 5000]
}

/** Wartezeit vor Neuversuch n (1-basiert). FORGE_LLM_RETRY_MS (nur Tests) ersetzt alle Wartezeiten. */
export function retryDelayMs(attempt: number): number {
  const env = Number(process.env['FORGE_LLM_RETRY_MS'])
  if (Number.isFinite(env) && env >= 0 && process.env['FORGE_LLM_RETRY_MS'] !== undefined) return env
  return LLM_RETRY.backoffMs[Math.min(attempt, LLM_RETRY.backoffMs.length) - 1] ?? 5000
}

// ---- Welle 72: Buchfuehrung je Anfrage (Lauf-Roentgen) ----
/** Eine fertige bzw. abgebrochene Anfrage: gesendeter Prompt, Stand davor und Messwerte. */
export interface SentRequest {
  server: string
  tag: string
  segments: PromptSeg[]
  /** Letzte vollstaendige Anfrage desselben Absenders davor. */
  prevOwn?: SentPrompt
  prevSlot?: SentPrompt
  timings: PromptTimings | null
  firstTokenMs?: number
  aborted?: boolean
}
/** Alle Anfragen, die ein Lauf ausloest (auch Kritiker, Lernen, Zusammenfassung tief in anderen Modulen), landen bei seinem Zuhoerer. */
export const requestScope = new AsyncLocalStorage<(r: SentRequest) => void>()

// ---- Welle 13b: laufende Modellaufrufe (fuer "Effekte pausieren" auch bei Nebenaufrufen: Lernen, Zusammenfassen, Vorwaermen) ----
let inFlight = 0
const activityListeners = new Set<(busy: boolean) => void>()
/** Meldet true, sobald ein Modellaufruf beginnt, und false, wenn keiner mehr laeuft. Rueckgabe: abmelden. */
export function onLlmActivity(cb: (busy: boolean) => void): () => void {
  activityListeners.add(cb)
  return () => activityListeners.delete(cb)
}
export function llmBusy(): boolean {
  return inFlight > 0
}
function changeInFlight(delta: number): void {
  const before = inFlight > 0
  inFlight = Math.max(0, inFlight + delta)
  const after = inFlight > 0
  if (before === after) return
  for (const l of activityListeners) {
    try { l(after) } catch { /* Anzeige ist optional */ }
  }
}

/** Eigener Dispatcher fuer Modellaufrufe: ohne undicis 300-s-Header-/Body-Timeout (sonst bricht das Einlesen grosser Prompts ab). */
let llmDispatcher: Agent | null = null
/** Welle 74: erst beim ersten Modellaufruf laden (kostet beim Programmstart sonst rund 50 ms); index.ts laedt es kurz nach dem Start vor. */
export async function loadLlmTransport(): Promise<{ fetch: typeof import('undici').fetch; dispatcher: Agent }> {
  const undici = await import('undici')
  llmDispatcher ??= new undici.Agent({ headersTimeout: 0, bodyTimeout: 0, connectTimeout: 30_000 })
  return { fetch: undici.fetch, dispatcher: llmDispatcher }
}

export const TOOL_DELTA_THROTTLE_MS = 150

/** Liest path/command/pattern/query aus (evtl. unvollstaendigem) JSON; bis zum naechsten unescapten '"' oder bis Ende.
 *  Nur fuer die Anzeige (Ereignis tool_pending) - \n/\t bleiben erhalten (Welle 26), der Modell-Request ist unberuehrt. */
export function pendingPathFromArgs(partialJson: string): string | undefined {
  if (!partialJson) return undefined
  for (const key of ['path', 'command', 'pattern', 'query']) {
    const m = new RegExp(`"${key}"\\s*:\\s*"`).exec(partialJson)
    if (!m) continue
    let out = ''
    let i = m.index + m[0].length
    for (; i < partialJson.length; i++) {
      const ch = partialJson[i]
      if (ch === '\\') {
        const n = partialJson[i + 1]
        if (n === undefined) break
        out += n === 'n' ? '\n' : n === 't' ? '\t' : n // Welle 26: Zeilenumbrueche bleiben (nur Anzeige: Live-Code-Block)
        i++
        continue
      }
      if (ch === '"') break
      out += ch
    }
    out = out.trim()
    if (out) return out
  }
  return undefined
}

/** Drossel fuer onToolCallDelta (testbar, Uhr injizierbar). */
export function createToolDeltaThrottle(
  cb: (index: number, name: string, partialArgs: string) => void,
  now: () => number = Date.now,
  intervalMs = TOOL_DELTA_THROTTLE_MS
): (index: number, name: string, partialArgs: string) => void {
  const last = new Map<number, { at: number; key: string }>()
  return (index, name, partialArgs) => {
    const prev = last.get(index)
    const t = now()
    if (prev && t - prev.at < intervalMs) return // zuerst die Uhr: das Auswerten liest den ganzen bisherigen Text (Welle 71)
    const key = `${name}\u0000${pendingPathFromArgs(partialArgs) ?? ''}`
    if (prev && prev.key === key) return
    last.set(index, { at: t, key })
    cb(index, name, partialArgs)
  }
}

export interface CompletionResult {
  content: string
  reasoning: string
  toolCalls: ToolCall[]
  finishReason: string | null
  usage: UsageStats | null
  // KV-Cache-Diagnose: Messwerte des Servers (null = keine), gesendeter Prompt als Segmente, Stand des Cache-Platzes VOR dem Request
  timings: PromptTimings | null
  segments: PromptSeg[]
  prevSlot?: SentPrompt
  firstTokenMs?: number
}

export interface ChatRequest {
  model: ModelConfig
  messages: ChatMessage[]
  tools?: object[]
  signal?: AbortSignal
  stream?: boolean
  // Denkphase des Modells abschalten (Qwen3: chat_template_kwargs.enable_thinking=false) - fuer kurze Zusatzaufrufe,
  // bei denen das Nachdenken sonst das ganze Token-Budget frisst.
  noThinking?: boolean
  // Welle 12b: Denk-Budget nur fuer diesen Request (Schwierigkeit "leicht" -> kuerzer). Request-Feld, nicht im Prompt -> KV-Cache bleibt.
  // Welle 69: 0 = nicht nachdenken (Zusammenfassen, Lernen, Wiederholung nach leerer Antwort)
  reasoningBudget?: number
  // KV-Cache-Diagnose: Absender dieses Requests ('main:<sessionId>' fuer den Agenten, sonst z. B. 'Lernen'). Fehlt = 'Nebenaufruf'.
  cacheTag?: string
  // KV-Cache-Diagnose: Anzeigename, wenn der Aufruf unter fremdem Absender laeuft (z. B. 'Vorwärmen' mit cacheTag 'main:<id>')
  cacheLabel?: string
  // 'none' = Tool-Liste bleibt im Prompt (gleiches Praefix -> KV-Cache), das Modell soll aber nur Text antworten (Lernaufrufe)
  toolChoice?: 'auto' | 'none'
  // Welle 13b: Watchdog je Request (fehlt = LLM_WATCHDOG; 0 = aus)
  promptStallMs?: number
  idleMs?: number
  // Welle 31: Bilder durch Text-Platzhalter ersetzen (Lernen, Pruefer, Kritiker bekommen keine Bilder)
  noImages?: boolean
}

/** Welle 31: Modellfamilie dieses Requests - beim Laufstart aufgeloest (wireFamily), sonst aus Einstellung, Modell-ID und der
 *  zuletzt gelesenen Architektur (/props) dieses Servers. So senden auch Nebenaufrufe (Lernen, Pruefer, Zusammenfassen) passend. */
export function familyOf(cfg: ModelConfig): ModelFamily {
  return cfg.wireFamily ?? modelFamily(cfg.model, archFor(cfg), cfg.family ?? 'auto')
}

/** Welle 78: Qwen 3.x und Qwen 4 behalten ihre feste Sendeweise (erkannt an Modell-ID, Architektur oder Einstellung), damit bestehende
 *  Chats nie neu eingelesen werden. Alle anderen Modelle bekommen nur, was ihr Modell-Profil belegt (sendeplan). */
export function istQwen(cfg: ModelConfig): boolean {
  if (isQwen(cfg.model, archFor(cfg))) return true
  if (cfg.wireFamily !== 'qwen4' && (cfg.family ?? 'auto') === 'auto') return false
  // Die Einstellung gilt fuer alle Modelle zugleich - verraet die Vorlage, dass es kein Qwen ist (kein Schalter), zaehlt die Vorlage
  const p = modellProfilOf(cfg)
  return !p || p.schalter.length > 0
}

/** Lern- und Hilfsaufrufe laufen bei Qwen mit Temperatur 0 (dort bewaehrt). Andere Modelle geraten damit leicht in Schleifen: Vorgabe des
 *  Servers bzw. des Benutzers. */
export function ruhig(cfg: ModelConfig): ModelConfig {
  return istQwen(cfg) ? { ...cfg, temperature: 0 } : cfg
}

/** Denk-Budget, wenn ein Modell nicht abschaltbar ist: kurze Nebenaufrufe bzw. Runden ohne besonderen Anlass. */
export const DENKEN_NEBENBEI = 512
export const DENKEN_WENIGER = 2048
/** Platz fuers Nachdenken in Nebenaufrufen, solange Forge das Modell noch nicht kennt - sonst bliebe die Antwort leer. */
const PLATZ_UNBEKANNT = 2048
/** Nebenaufrufe haben kleine Antwort-Grenzen; darueber ist ohnehin genug Platz. */
const NEBENAUFRUF_BIS = 8192

/** Was am Prompt-Anfang dieses Chats feststeht: vom Hauptprozess festgelegt (je Chat gleich), sonst aus Profil und Einstellung. */
function vornOf(cfg: ModelConfig): ModellVorn {
  return cfg.vorn ?? modellVorn(denkbildOf(cfg), cfg.reasoningEffort ?? 'medium', cfg.thinking === 'off' && cfg.effortOnce !== 'off')
}

/**
 * Welle 78: Felder einer Anfrage fuer alle Modelle ausser Qwen. Was vorne im Prompt steht, bleibt im ganzen Chat gleich; "weniger nachdenken"
 * laeuft je Runde ueber enable_thinking nur, wenn sich dabei bloss das Ende aendert, sonst ueber das Denk-Budget (reines Request-Feld).
 * mehrPlatz = zusaetzliche Antwort-Tokens, damit trotz Nachdenken noch eine Antwort kommt.
 */
function sendeplan(cfg: ModelConfig, o: { noThinking?: boolean; reasoningBudget?: number } = {}): { stufe: string; kwargs: Record<string, unknown> | null; budget?: number; mehrPlatz: number } {
  const p = modellProfilOf(cfg), d = denkbildOf(cfg)
  const eigen = cfg.reasoningBudget && cfg.reasoningBudget > 0 ? cfg.reasoningBudget : undefined
  const neben = o.reasoningBudget === 0
  const gar = cfg.thinking === 'off' || neben
  const vorn = vornOf(cfg)
  if (!p || !d) {
    // Vorlage noch unbekannt: hoechstens die Stufe, die die Modell-Liste nennt (Welle 81). Denkt es laut Liste gar nicht nach, braucht es keine Grenzen
    const aus = !!d?.aus && vorn.stufe === d.aus
    return { stufe: vorn.stufe, kwargs: vorn.stufe ? { reasoning_effort: vorn.stufe } : null, ...(eigen && !aus ? { budget: eigen } : {}), mehrPlatz: neben && !aus ? PLATZ_UNBEKANNT : 0 }
  }
  const schalten = !vorn.aus && (gar || !!o.noThinking) && p.schalterHinten.includes(vorn.stufe)
  const kwargs: Record<string, unknown> = {
    ...(vorn.stufe ? { reasoning_effort: vorn.stufe } : {}), ...(vorn.aus || schalten ? { enable_thinking: false } : vorn.an ? { enable_thinking: true } : {}), ...(cfg.preserveThinking ? { preserve_thinking: true } : {})
  }
  const basis = { stufe: vorn.stufe, kwargs: Object.keys(kwargs).length ? kwargs : null, mehrPlatz: 0 }
  if (!d.denkt || vorn.aus || schalten || (vorn.stufe && (vorn.stufe === d.aus || vorn.stufe === p.aus)) || (p.vorgabeAus && !vorn.stufe)) return basis
  if (gar) {
    if (nullIstAus(cfg)) return { ...basis, budget: 0 }
    const knapp = Math.min(DENKEN_NEBENBEI, Math.max(128, cfg.maxTokens * 2), eigen ?? Infinity)
    return { ...basis, budget: knapp, mehrPlatz: neben ? knapp + 64 : 0 } // + 64: der Schlusssatz, mit dem der Server das Denken beendet
  }
  const budget = o.noThinking ? Math.min(DENKEN_WENIGER, eigen ?? Infinity) : o.reasoningBudget ?? eigen
  return { ...basis, ...(budget ? { budget } : {}) }
}

/** Schluessel des Cache-Platzes: ein Server (llama-swap) = ein Platz bei --parallel 1. */
export function slotKey(cfg: ModelConfig): string {
  return base(cfg)
}

/** Die vier Stufen, die Forge bei Qwen schon immer kennt (model-caps.ts wireEffort). */
const QWEN_STUFEN = ['low', 'medium', 'high', 'xhigh']
/** Welle 81: Stufe fuer Qwen. Die vier von frueher gehen hinaus wie immer; ein anderes Wort (der Chat kam von einem anderen Modell) nur, wenn
 *  dieses Modell es kennt, sonst die naechstliegende. */
function qwenStufe(cfg: ModelConfig): string {
  const e = cfg.reasoningEffort ?? 'medium'
  return QWEN_STUFEN.includes(e) || denkbildOf(cfg)?.stufen.includes(e) ? e : stufeFuer({ stufen: QWEN_STUFEN }, e) || 'medium'
}

/** Template-Schalter, die den Prompt-ANFANG aendern (reasoning_effort rendert das Template in den Systemprompt). */
export function templateKey(cfg: ModelConfig): string {
  if (!istQwen(cfg)) {
    const v = vornOf(cfg)
    return `reasoning_effort=${v.stufe || '-'}${v.aus ? ' enable_thinking=false' : v.an ? ' enable_thinking=true' : ''}${cfg.preserveThinking ? ' preserve_thinking' : ''}`
  }
  // Welle 31: der GESENDETE Wert (Qwen 4: medium -> high); Welle 72: "ohne Nachdenken" aendert ihn nicht mehr
  const fam = familyOf(cfg)
  return `reasoning_effort=${wireEffort(fam === 'qwen4' ? 'qwen4' : 'default', qwenStufe(cfg)).top}${cfg.preserveThinking ? ' preserve_thinking' : ''}` // Welle 40: high -> xhigh
}

/** Welle 72: Qwen 4 ohne Nachdenken, waehrend die Denkstufe am Prompt-Anfang stehen bleiben muss - abgeschaltet wird ueber das
 *  Denk-Budget 0 (reines Request-Feld) statt ueber die Stufe "none", die den ganzen Chat neu einlesen liesse. */
function offByBudget(cfg: ModelConfig): boolean {
  return familyOf(cfg) === 'qwen4' && cfg.thinking === 'off' && cfg.effortSwitchOk !== true
}

/**
 * Welle 31: Denkstufe dieses Requests. Standard: wie bisher (reasoning_effort oben + in chat_template_kwargs, enable_thinking=false
 * bei noThinking bzw. thinking 'off'). Qwen 4: "none" (thinking 'off' oder je Runde) nur, wenn der Template-Selbsttest gezeigt hat,
 * dass die Stufe nicht vorne im Prompt steht (effortSwitchOk); sonst bleibt der Chat-Wert in jedem Request gleich (Hauptrunden,
 * Vorwaermen, Kritiker, Lernen, Zusammenfassung -> KV-Cache) und "ohne Nachdenken" geht ueber das Denk-Budget (offByBudget).
 * Welle 78: alles ausser Qwen nach dem Modell-Profil (sendeplan); top fehlt = keine Stufe schicken.
 */
export function requestEffort(cfg: ModelConfig, noThinking?: boolean): { top?: string; kwargs: Record<string, unknown> | null; key: string } {
  if (!istQwen(cfg)) {
    const plan = sendeplan(cfg, { noThinking })
    return { ...(plan.stufe ? { top: plan.stufe } : {}), kwargs: plan.kwargs, key: templateKey(cfg) }
  }
  const effort = qwenStufe(cfg)
  if (familyOf(cfg) !== 'qwen4') {
    const top = wireEffort('default', effort).top // Welle 40: 'high' kennt die Standard-Familie nicht -> xhigh
    const kwargs: Record<string, unknown> = { reasoning_effort: top }
    if (noThinking || cfg.thinking === 'off') kwargs.enable_thinking = false
    if (cfg.preserveThinking) kwargs.preserve_thinking = true
    return { top, kwargs, key: templateKey(cfg) }
  }
  const off = cfg.effortSwitchOk === true && (cfg.thinking === 'off' || !!noThinking)
  const w = wireEffort('qwen4', effort, off)
  const kwargs = { ...(w.kwargs ? { reasoning_effort: w.kwargs } : {}), ...(cfg.preserveThinking ? { preserve_thinking: true } : {}) }
  return { top: w.top, kwargs: Object.keys(kwargs).length ? kwargs : null, key: templateKey(cfg) }
}

/** Prompt dieses Requests als Segmente (genau wie gesendet: Modell, Template-Schalter, System, Tools, Nachrichten). */
export function requestSegments(req: Pick<ChatRequest, 'model' | 'messages' | 'tools' | 'noImages'>): PromptSeg[] {
  return promptSegments(req.model.model, templateKey(req.model), toOpenAiMessages(req.messages, { ...imageOpts(req), hashOnly: true }), req.tools?.length ? req.tools : undefined)
}

/** Welle 31: Bild-Optionen eines Requests (Bilder nur bei Modellen mit Bildverstaendnis und nicht bei noImages). */
function imageOpts(req: Pick<ChatRequest, 'model' | 'noImages'>): ImageMode {
  return { vision: req.model.visionOk === true, ...(req.noImages ? { noImages: true } : {}), ...(req.model.reasoningKept === true ? { keepReasoning: true } : {}), ...(req.model.thinkingDrops === true ? { lateAsTool: true } : {}) }
}

export class LlmHttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

/** Welle 13b: Art eines Abbruchs beim Modellaufruf. */
export type LlmStreamErrorKind = 'network' | 'sse_error' | 'prompt_stall' | 'idle' | 'no_end'

/**
 * Welle 13b: Modellaufruf abgebrochen. promptIngested = der Server hatte den Prompt schon eingelesen (Fortschritt 100 % oder
 * erstes Token) - dann kein automatischer Neuversuch. retryable = die Art erlaubt grundsaetzlich einen Neuversuch.
 */
export class LlmStreamError extends Error {
  constructor(
    public kind: LlmStreamErrorKind,
    message: string,
    public promptIngested: boolean,
    public retryable: boolean
  ) {
    super(message)
    this.name = 'LlmStreamError'
  }
}

/** Darf nach diesem Fehler automatisch neu versucht werden? (5xx, Netzwerk, Fehler-Chunk, Watchdog, Stream ohne Ende - nur vor dem Einlesen) */
export function isRetryableLlmError(e: unknown): boolean {
  if (e instanceof LlmHttpError) return e.status >= 500 && e.status <= 599
  if (e instanceof LlmStreamError) return e.retryable && !e.promptIngested
  return false
}

/** War der Prompt beim Abbruch schon eingelesen (kein automatischer Neuversuch, "Weiter" anbieten)? */
export function promptWasIngested(e: unknown): boolean {
  return e instanceof LlmStreamError && e.promptIngested
}

const OVERFLOW_RE = /exceed_context|exceeds? (the )?(available )?context (size|length|window)|context (size|length|window) (has been )?exceeded|maximum context length|larger than the (max|maximum) context|context_length_exceeded|too many tokens|prompt is too long|Kontext zu gro/i
/**
 * Gegenpruefung F11: Fehler "Kontext zu gross" (llama.cpp exceed_context_size_error, OpenAI context_length_exceeded)? Rueckgabe null oder
 * echtes n_ctx (0 = nicht genannt) und die Prompt-Tokens laut Server (0 = nicht genannt).
 */
export function contextOverflowInfo(e: unknown): { nCtx: number; promptTokens: number } | null {
  if (!(e instanceof LlmHttpError && e.status >= 400 && e.status < 500) && !(e instanceof LlmStreamError && e.kind === 'sse_error')) return null
  const m = e.message
  if (!OVERFLOW_RE.test(m)) return null
  const num = (re: RegExp): number => {
    const x = re.exec(m)
    const n = x ? Number(x[1]) : 0
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  const nCtx = num(/n_ctx\W{0,4}(\d+)/i) || num(/maximum context length is (\d+)/i) || num(/context (?:size|length|window)(?: of| is)? \(?(\d+)/i)
  const promptTokens = num(/n_prompt_tokens\W{0,4}(\d+)/i) || num(/resulted in (\d+) tokens/i) || num(/requested (\d+) tokens/i)
  return { nCtx, promptTokens }
}

/** Fehler eines Modellaufrufs, der sich mit "Weiter" fortsetzen laesst (Verbindung/Server, nicht Abbruch durch den Benutzer). */
export function isContinuableLlmError(e: unknown): boolean {
  return e instanceof LlmStreamError || (e instanceof LlmHttpError && e.status >= 500)
}

const secs = (ms: number): string => `${Math.round(ms / 1000)} s`

function base(cfg: ModelConfig): string {
  return cfg.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
}

/**
 * Verlauf ins OpenAI-Format; reasoning wird nicht zurueckgesendet - ausser keepReasoning (Welle 32: Qwen 4 mit preserve reasoning;
 * dann geht reasoning_content genau so mit, wie es erzeugt wurde, damit Runde N ein Praefix von Runde N+1 bleibt).
 * Welle 20 (KV-Cache): eine reine Harness-Nachricht ("[Harness] …", Rolle user) direkt hinter einem Tool-Ergebnis wird an dieses
 * Ergebnis angehaengt statt als eigene Benutzer-Nachricht gesendet. Grund: Chat-Vorlagen mit Denkbloecken (Qwen) rendern alle
 * Assistent-Schritte seit der letzten Benutzer-Nachricht anders, sobald eine neue Benutzer-Nachricht dazukommt - der Server las dann
 * nach jedem Hinweis (Reflexion, Fehlerstellen, Lese-Budget …) den halben Verlauf neu ein. Gespeichert und angezeigt wird weiter
 * die eigene Nachricht; nur der Request faltet sie (deterministisch, also bei jedem Request gleich -> Praefix stabil).
 */
/** Harness-Nachrichten, die eigene Benutzer-Nachrichten bleiben: Lernspeicher am Laufende und der Notizblock nach einer Kompression
 *  (dort wird der Verlauf ohnehin neu eingelesen). Welle 35: Kritiker-Auftrag faltet nach einem Tool-Ergebnis (z. B. Auto-Verify)
 *  ebenfalls an dieses Ergebnis, damit die Chat-Vorlage die bisherigen Schritte nicht neu rendert. */
const NO_FOLD_PREFIXES = [HARNESS_NOTES_PREFIX, '[Harness] Lernspeicher', HARNESS_SKILL_PREFIX] // Welle 90: wieder angehaengte Skill-Anleitungen

/** Wird diese Nachricht im Request an das vorige Tool-Ergebnis angehaengt (Welle 20)? */
export function foldsIntoToolResult(m: Pick<ChatMessage, 'role' | 'content'>): boolean {
  return m.role === 'user' && m.content.startsWith(HARNESS_TAG) && !NO_FOLD_PREFIXES.some((p) => m.content.startsWith(p))
}

/**
 * Welle 31: Bilder in Nutzer-Nachrichten. vision = Modell versteht Bilder (sonst Text-Platzhalter), noImages = Platzhalter fuer diesen
 * Aufruf (Lernen, Pruefer, Kritiker), hashOnly = statt base64 nur die Bild-sha (KV-Hash: klein und stabil).
 */
export interface ImageMode {
  vision?: boolean
  noImages?: boolean
  hashOnly?: boolean
  /** Welle 32: Denktext frueherer Antworten als reasoning_content mitschicken (ModelConfig.reasoningKept). */
  keepReasoning?: boolean
  /** Welle 72: Chat-Vorlage wirft alten Denktext bei jeder neuen Benutzer-Nachricht weg (ModelConfig.thinkingDrops): Hinweise des
   *  Harness und Steuer-Nachrichten mitten im Auftrag als Werkzeug-Ausgabe senden. */
  lateAsTool?: boolean
}
/** Platzhalter-Grund fuer einen Aufruf ohne Bilder (Lernen, Pruefer, Kritiker). */
export const IMAGE_SKIPPED = 'für diesen Aufruf weggelassen'

/**
 * Welle 72: Nachricht in Benutzer-Rolle, die MITTEN in einem Auftrag kommt (Harness-Hinweis, Kritiker, Steuern). Wirft die Vorlage alten
 * Denktext weg, sobald eine Benutzer-Nachricht dazukommt, liest der Server den ganzen laufenden Auftrag neu ein - deshalb geht sie dann als
 * Werkzeug-Ausgabe mit: hinter einem Werkzeug-Ergebnis angehaengt, hinter einer Antwort als (nachgetragener) verify-Aufruf wie beim
 * Auto-Verify. Deterministisch, also in jedem Request gleich. Gespeichert und angezeigt wird weiter die eigene Nachricht.
 */
function lateText(m: ChatMessage): string | null {
  if (m.role !== 'user' || m.images?.length) return null
  if (m.content.startsWith(HARNESS_TAG)) return m.content
  return m.content.includes(`\n\n${HARNESS_STEER_PREFIX}`) ? `Nachricht des Benutzers:\n${m.content}` : null
}

export function toOpenAiMessages(messages: ChatMessage[], img: ImageMode = {}): object[] {
  const out: Record<string, unknown>[] = []
  for (const m of messages) {
    const prev = out[out.length - 1]
    const late = img.lateAsTool ? lateText(m) : null
    if (prev?.role === 'tool' && (late !== null || foldsIntoToolResult(m))) {
      prev.content = `${String(prev.content)}\n\n${late ?? m.content}`
      continue
    }
    if (late !== null && prev?.role === 'assistant' && !prev.tool_calls) {
      const id = `harness_${out.length}`
      prev.tool_calls = [{ id, type: 'function', function: { name: 'verify', arguments: '{}' } }]
      out.push({ role: 'tool', tool_call_id: id, content: late })
      continue
    }
    // Welle 95: Teil „Projekt“ als eigene Nachricht direkt vor der des Benutzers (ChatMessage.vorab)
    if (m.role === 'user' && m.vorab) out.push({ role: 'user', content: m.vorab })
    out.push(m.role === 'user' && m.images?.length && !m.imagesDropped ? userWithImages(m, img) : openAiMessage(m, img.keepReasoning === true))
  }
  return out
}

/** Nutzer-Nachricht mit Bildern: fähiges Modell -> content-Array (Text + image_url data:-URL), sonst Text mit Platzhaltern. */
function userWithImages(m: ChatMessage, img: ImageMode): Record<string, unknown> {
  const images = m.images ?? []
  if (!img.vision || img.noImages) {
    const why = img.noImages && img.vision ? IMAGE_SKIPPED : IMAGE_NOT_SENT
    return { role: 'user', content: [m.content, ...images.map((x) => imagePlaceholder(x.name, why))].filter(Boolean).join('\n\n') }
  }
  const parts: Record<string, unknown>[] = []
  const missing: string[] = []
  const dazu = (x: ChatImage): void => {
    const url = img.hashOnly ? `forge-image:${x.file}` : imageDataUrl(x)
    if (url) parts.push({ type: 'image_url', image_url: { url } })
    else missing.push(imagePlaceholder(x.name, 'Datei fehlt'))
  }
  // Welle 74: Bilder eines Zitats stehen direkt hinter ihm, der Rest der Nachricht danach
  const offen = new Set(images)
  let ab = 0
  for (const z of m.zitate?.liste ?? []) {
    const seine = z.bilder?.length ? images.filter((x) => offen.has(x) && z.bilder!.includes(x.file)) : []
    if (!seine.length || !z.ende || z.ende <= ab || z.ende > m.content.length) continue
    parts.push({ type: 'text', text: m.content.slice(ab, z.ende) })
    ab = z.ende
    for (const x of seine) { offen.delete(x); dazu(x) }
  }
  const rest = m.content.slice(ab)
  const text = parts.length && !rest ? null : (parts.push({ type: 'text', text: rest }), parts[parts.length - 1])
  for (const x of offen) dazu(x)
  if (missing.length) {
    if (text) text.text = [rest, ...missing].filter(Boolean).join('\n\n')
    else parts.push({ type: 'text', text: missing.join('\n\n') })
  }
  return { role: 'user', content: parts }
}

function openAiMessage(m: ChatMessage, keepReasoning = false): Record<string, unknown> {
  if (m.role === 'assistant') {
    // Welle 42: herausgeschnittenes Titel-Tag an derselben Stelle wieder einsetzen - der Verlauf ist dann byte-gleich zur Modellausgabe
    // (KV-Cache: der Server hat die Antwort MIT Tag im Cache). Ohne titleTag unveraendert wie bisher.
    const tag = m.titleTag
    const o: Record<string, unknown> = { role: 'assistant', content: withTitleTag(m.content, tag) }
    // Welle 32: Denktext unveraendert zurueck (nur wenn eingeschaltet und vorhanden - sonst Body byte-gleich wie bisher)
    if (keepReasoning && m.reasoning) o.reasoning_content = withTitleTag(m.reasoning, tag, 'reasoning')
    if (m.toolCalls?.length) {
      o.tool_calls = m.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: JSON.stringify(c.arguments) }
      }))
    }
    return o
  }
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.content }
  return { role: m.role, content: m.content }
}

/** Fehlertext aus einem SSE-Fehler-Chunk ({"error":{...}} oder llama.cpp "error: {...}"). */
function sseErrorText(obj: unknown): { message: string; code?: number; type?: string } | null {
  if (!obj || typeof obj !== 'object') return null
  const o = obj as { error?: unknown; message?: unknown; code?: unknown; type?: unknown }
  const e = (o.error && typeof o.error === 'object' ? o.error : typeof o.error === 'string' ? { message: o.error } : null) as { message?: unknown; code?: unknown; type?: unknown } | null
  if (!e) return null
  let message = typeof e.message === 'string' && e.message ? e.message : 'unbekannter Fehler'
  // Gegenpruefung F11: llama.cpp nennt beim Kontext-Ueberlauf n_ctx/n_prompt_tokens als eigene Felder - in die Meldung uebernehmen
  const ex = e as { n_ctx?: unknown; n_prompt_tokens?: unknown }
  if (typeof ex.n_ctx === 'number' && !/n_ctx/.test(message)) message += ` (n_ctx ${ex.n_ctx}${typeof ex.n_prompt_tokens === 'number' ? `, n_prompt_tokens ${ex.n_prompt_tokens}` : ''})`
  return { message, code: typeof e.code === 'number' ? e.code : undefined, type: typeof e.type === 'string' ? e.type : undefined }
}

/** Fortschritts-Objekt aus einem Chunk (llama.cpp: prompt_progress auf oberster Ebene). */
function progressOf(chunk: unknown): PromptProgress | null {
  const c = chunk as { prompt_progress?: { total?: unknown; processed?: unknown; cache?: unknown } } | null
  const p = c?.prompt_progress
  if (!p || typeof p !== 'object') return null
  const total = Number(p.total)
  const processed = Number(p.processed)
  if (!Number.isFinite(total) || !Number.isFinite(processed) || total <= 0) return null
  return { total, processed: Math.max(0, processed), cache: Math.max(0, Number(p.cache) || 0) }
}

export async function chatCompletion(req: ChatRequest, cb: StreamCallbacks = {}): Promise<CompletionResult> {
  const cfg = req.model
  const stream = req.stream !== false
  const body: Record<string, unknown> = {
    model: cfg.model,
    messages: toOpenAiMessages(req.messages, imageOpts(req)),
    stream,
    max_tokens: cfg.maxTokens
  }
  // Welle 13b: Server-Vorgaben respektieren - Temperatur nur, wenn ausdruecklich gesetzt (Lernaufrufe setzen 0)
  if (typeof cfg.temperature === 'number') body.temperature = cfg.temperature
  if (req.tools?.length) {
    body.tools = req.tools
    // Welle 70: Strata nimmt bei tool_choice "none" die Tool-Liste aus dem Prompt - der Anfang aendert sich, der ganze Chat wird neu
    // eingelesen (gemessen: 7-9 s bei 10.000 Tokens). Mit "auto" kommt er aus dem Cache. Die Aufrufer (Zusammenfassen, Lernen)
    // verbieten Tool-Aufrufe schon im Text und fuehren keine aus.
    // Welle 73: "none" nur noch, wenn der Startbefehl wirklich llama-server zeigt. Laeuft Strata ohne llama-swap davor, kennt Forge die
    // Engine nicht - dann lieber "auto" als den ganzen Chat neu lesen.
    // Welle 78: nur die Werte dieses Modells zaehlen (zuletzt gelesen wurde vielleicht ein anderes auf demselben Server)
    const engine = engineOf(cfg)
    body.tool_choice = req.toolChoice === 'none' && engine?.cmdKnown && !engine.strata ? 'none' : 'auto'
  }
  // Denk-Budget. Welle 69: llama.cpp liest reasoning_budget_tokens (nicht reasoning_budget). Einstellung 0/fehlt = nicht senden,
  // das Budget des Servers gilt. Ausdruecklich 0 IM REQUEST = gar nicht nachdenken: noetig bei Qwen 4, wo die Denkstufe im ganzen
  // Chat gleich bleiben muss (KV-Cache) und noThinking deshalb nichts abschaltet - sonst frisst das Denken die Antwort auf.
  // Welle 78: andere Modelle nach ihrem Profil (0 nur, wo der Server es als "aus" versteht; Nebenaufrufe bekommen Platz fuers Nachdenken)
  const plan = istQwen(cfg) ? null : sendeplan(cfg, req)
  if (plan?.mehrPlatz && cfg.maxTokens <= NEBENAUFRUF_BIS) body.max_tokens = cfg.maxTokens + plan.mehrPlatz
  const budget = plan ? plan.budget ?? 0 : offByBudget(cfg) ? 0 : req.reasoningBudget ?? cfg.reasoningBudget ?? 0
  if (budget > 0) {
    body.reasoning_budget_tokens = budget
    body.reasoning_budget_message = REASONING_BUDGET_MESSAGE
  } else if (plan ? plan.budget === 0 : offByBudget(cfg) || (req.reasoningBudget === 0 && familyOf(cfg) === 'qwen4')) {
    body.reasoning_budget_tokens = 0
    body.reasoning_budget_message = ''
  }
  // KV-Cache (llama.cpp): Prompt-Praefix zwischen den Runden wiederverwenden - ausdruecklich anfordern.
  body.cache_prompt = true
  // Denk-Aufwand IMMER gleich mitschicken (das Template rendert ihn in den Systemprompt): wechselte er zwischen den Runden
  // (Runde 1 mit, danach ohne), aenderte sich der Prompt-Anfang und der ganze Kontext wurde jedes Mal neu verarbeitet.
  // Welle 31: Wert je Modellfamilie (model-caps.ts) - Standard byte-gleich wie bisher
  const eff = requestEffort(cfg, req.noThinking)
  if (eff.top) body.reasoning_effort = eff.top
  if (eff.kwargs) body.chat_template_kwargs = eff.kwargs
  if (stream) {
    body.stream_options = { include_usage: true }
    // Welle 13b: Einlese-Fortschritt mitschicken lassen (Request-Feld, nicht im Prompt -> KV-Cache unberuehrt)
    body.return_progress = true
  }
  // KV-Cache-Diagnose: Stand des Cache-Platzes vor dem Request merken, dann diesen Prompt als zuletzt gesendet eintragen
  // Welle 31: KV-Hash mit der Bild-sha statt des base64 (klein, ueber Runden stabil)
  const hasImages = cfg.visionOk === true && !req.noImages && req.messages.some((m) => m.role === 'user' && m.images?.length && !m.imagesDropped)
  const hashMsgs = hasImages ? toOpenAiMessages(req.messages, { ...imageOpts(req), hashOnly: true }) : (body.messages as object[])
  const segments = promptSegments(cfg.model, eff.key, hashMsgs, req.tools?.length ? req.tools : undefined)
  const prevSlot = lastOnSlot(slotKey(cfg))
  const sent = recordSentPrompt(slotKey(cfg), req.cacheTag ?? 'Nebenaufruf', segments, req.cacheLabel)
  const t0 = Date.now()
  /** Anfrage beim Lauf verbuchen (nur Anzeige - wirft nie). */
  const report = (r: Pick<SentRequest, 'timings' | 'firstTokenMs' | 'aborted'>): void => {
    try { requestScope.getStore()?.({ server: slotKey(cfg), tag: req.cacheTag ?? 'Nebenaufruf', segments, ...(sent.ownBefore ? { prevOwn: sent.ownBefore } : {}), ...(prevSlot ? { prevSlot } : {}), ...r }) } catch { /* nur Anzeige */ }
  }
  /** Abgebrochen/gescheitert: Platz unklar; der Einlese-Fortschritt bis dahin zaehlt als Messwert. */
  const failed = (): void => {
    markSentAborted(sent)
    report({ aborted: true, timings: lastProgress ? { cacheTokens: Math.min(lastProgress.cache, lastProgress.processed), promptEvalTokens: Math.max(0, lastProgress.processed - lastProgress.cache) } : null })
  }

  // ---- Zwei-Phasen-Watchdog ----
  const promptStallMs = req.promptStallMs ?? LLM_WATCHDOG.promptStallMs
  const idleMs = req.idleMs ?? LLM_WATCHDOG.idleMs
  const wd = new AbortController()
  let wdFired: 'prompt_stall' | 'idle' | null = null
  let firstToken = false
  let lastProgress: PromptProgress | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const arm = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    const ms = firstToken ? idleMs : promptStallMs
    if (!(ms > 0)) return
    timer = setTimeout(() => {
      wdFired = firstToken ? 'idle' : 'prompt_stall'
      wd.abort()
    }, ms)
  }
  const disarm = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  const ingested = (): boolean => firstToken || (!!lastProgress && lastProgress.processed >= lastProgress.total)
  const signal = req.signal ? AbortSignal.any([req.signal, wd.signal]) : wd.signal
  /** Fehler beim Lesen/Verbinden -> LlmStreamError (Abbruch durch den Benutzer bleibt unveraendert). */
  const wrap = (e: unknown): unknown => {
    if (req.signal?.aborted) return e
    if (e instanceof LlmStreamError || e instanceof LlmHttpError) return e
    if (wdFired === 'prompt_stall') {
      return new LlmStreamError('prompt_stall', `Das Modell hat ${secs(promptStallMs)} lang keinen Einlese-Fortschritt gemeldet (Server hängt oder lädt nicht).`, ingested(), true)
    }
    if (wdFired === 'idle') {
      return new LlmStreamError('idle', `Die Antwort des Modells ist ${secs(idleMs)} lang stehen geblieben (kein neues Token).`, ingested(), true)
    }
    const err = e as Error & { cause?: { code?: string; message?: string } }
    const detail = [err?.cause?.code, err?.cause?.message ?? err?.message].filter(Boolean).join(': ')
    return new LlmStreamError('network', `Verbindung zum Modell-Server unterbrochen (${detail || 'unbekannt'}).`, ingested(), true)
  }

  changeInFlight(1)
  try {
    arm()
    let res: Awaited<ReturnType<typeof import('undici').fetch>>
    try {
      const llm = await loadLlmTransport()
      res = await llm.fetch(`${base(cfg)}/v1/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
        dispatcher: llm.dispatcher
      })
    } catch (e) {
      failed()
      throw wrap(e)
    }
    if (!res.ok) {
      failed()
      const text = await res.text().catch(() => '')
      throw new LlmHttpError(res.status, `HTTP ${res.status}: ${text.slice(0, 500)}`)
    }
    arm() // Antwort-Kopf da: Fortschritt (z. B. Modell geladen)
    const result: CompletionResult = { content: '', reasoning: '', toolCalls: [], finishReason: null, usage: null, timings: null, segments, prevSlot }
    const toolDelta = cb.onToolCallDelta ? createToolDeltaThrottle(cb.onToolCallDelta) : null
    const partial = new Map<number, { id: string; name: string; args: string }>()
    let rawUsage: { prompt_tokens?: number; completion_tokens?: number } | null = null
    let timT: PromptTimings | null = null
    let timU: PromptTimings | null = null
    let sawDone = false
    let sawFinish = false

    const applyChunk = (chunk: unknown): void => {
      // Fehler-Chunk mitten im Stream ({"error":{...}}): nicht still ignorieren
      const err = sseErrorText(chunk)
      if (err) {
        const clientSide = (err.code !== undefined && err.code >= 400 && err.code < 500) || /invalid_request|exceed_context/i.test(err.type ?? '')
        throw new LlmStreamError('sse_error', `Der Modell-Server meldet einen Fehler: ${err.message}`, ingested(), !clientSide)
      }
      const c = chunk as {
        choices?: { delta?: Record<string, unknown>; message?: Record<string, unknown>; finish_reason?: string | null }[]
        usage?: { prompt_tokens?: number; completion_tokens?: number } | null
      }
      if (c.usage) rawUsage = c.usage
      // KV-Cache-Messung: llama.cpp-timings (Schlusschunk) haben Vorrang vor usage.prompt_tokens_details.cached_tokens
      const raw = chunk as { timings?: unknown; usage?: unknown }
      if (raw.timings) timT = mergeTimings(timT, parseTimings({ timings: raw.timings }))
      if (raw.usage) timU = mergeTimings(timU, parseTimings({ usage: raw.usage }))
      // Welle 13b: Einlese-Fortschritt (return_progress) - haelt die Einlesephase am Leben, zaehlt nicht als Token
      const prog = progressOf(chunk)
      if (prog) {
        lastProgress = prog
        if (!firstToken) arm()
        cb.onProgress?.(prog)
      }
      const choice = c.choices?.[0]
      if (!choice) return
      const delta = (choice.delta ?? choice.message ?? {}) as {
        role?: string | null
        content?: string | null
        reasoning_content?: string | null
        reasoning?: string | null
        tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
      }
      const r = delta.reasoning_content ?? delta.reasoning
      // Reiner Fortschritts-Chunk: llama.cpp schickt dabei zusaetzlich delta {role:'assistant', content:null} - das ist noch
      // kein Token (sonst gaelte der Prompt schon beim ersten 0-%-Fortschritt als eingelesen: kein Neuversuch, falsche Zeit).
      const hasPayload = !!(delta.content || r || delta.tool_calls?.length || choice.finish_reason)
      if (prog && !hasPayload) return
      if (result.firstTokenMs === undefined) result.firstTokenMs = Date.now() - t0
      firstToken = true
      arm() // Generierphase: Leerlauf-Uhr neu
      if (delta.content) {
        result.content += delta.content
        cb.onContent?.(delta.content)
      }
      if (r) {
        result.reasoning += r
        cb.onReasoning?.(r)
      }
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? partial.size
          let p = partial.get(idx)
          if (!p) {
            p = { id: tc.id ?? '', name: '', args: '' }
            partial.set(idx, p)
          }
          if (tc.id) p.id = tc.id
          if (tc.function?.name) p.name += tc.function.name
          if (tc.function?.arguments) p.args += tc.function.arguments
          if (toolDelta && p.name) toolDelta(idx, p.name, p.args)
          if (p.name && tc.function?.arguments) cb.onToolCallText?.(idx, p.name, tc.function.arguments)
        }
      }
      if (choice.finish_reason) {
        result.finishReason = choice.finish_reason
        sawFinish = true
      }
    }

    try {
      if (!stream) {
        applyChunk(await res.json())
        sawFinish = true
      } else {
        if (!res.body) throw new LlmStreamError('no_end', 'Leere Antwort des Modell-Servers (kein Body).', false, true)
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let nl: number
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).replace(/\r$/, '')
            buf = buf.slice(nl + 1)
            // llama.cpp meldet Fehler im Stream als eigenes SSE-Ereignis "error: {...}"
            const isErr = line.startsWith('error:')
            if (!line.startsWith('data:') && !isErr) continue
            const data = line.slice(isErr ? 6 : 5).trim()
            if (data === '[DONE]') {
              sawDone = true
              continue
            }
            let parsed: unknown
            try {
              parsed = JSON.parse(data)
            } catch {
              if (isErr) throw new LlmStreamError('sse_error', `Der Modell-Server meldet einen Fehler: ${data.slice(0, 300)}`, ingested(), true)
              continue // kaputte Zeile ignorieren
            }
            applyChunk(isErr && parsed && typeof parsed === 'object' && !('error' in parsed) ? { error: parsed } : parsed)
          }
        }
        // Stream ohne Abschluss (weder finish_reason noch [DONE]): Verbindung mitten in der Antwort beendet
        if (!sawDone && !sawFinish) {
          throw new LlmStreamError('no_end', 'Die Verbindung zum Modell endete mitten in der Antwort (Stream ohne Abschluss).', ingested(), true)
        }
      }
    } catch (e) {
      failed() // Lesen abgebrochen (z. B. Vorwaermen beim Laufstart abgebrochen)
      throw wrap(e)
    }

    for (const [idx, p] of [...partial.entries()].sort((a, b) => a[0] - b[0])) {
      let args: Record<string, unknown> = {}
      try {
        args = p.args.trim() ? (JSON.parse(p.args) as Record<string, unknown>) : {}
      } catch {
        args = { _raw: p.args }
      }
      result.toolCalls.push({ id: p.id || `call_${idx}`, name: p.name, arguments: args })
    }
    const durationMs = Date.now() - t0
    result.timings = mergeTimings(timU, timT)
    const u = rawUsage as { prompt_tokens?: number; completion_tokens?: number } | null
    if (u) {
      const completion = u.completion_tokens ?? 0
      result.usage = {
        promptTokens: u.prompt_tokens ?? 0,
        completionTokens: completion,
        reasoningTokens: result.reasoning ? Math.min(completion, estimateTokens(result.reasoning)) : 0,
        durationMs,
        tokensPerSecond: durationMs > 0 ? Math.round((completion / (durationMs / 1000)) * 10) / 10 : 0
      }
    }
    const tm = result.timings
    if (tm) {
      if (!result.usage) result.usage = { promptTokens: (tm.cacheTokens ?? 0) + (tm.promptEvalTokens ?? 0), completionTokens: tm.predictedTokens ?? 0, durationMs, tokensPerSecond: 0 }
      if (tm.cacheTokens !== undefined) result.usage.cacheTokens = tm.cacheTokens
      if (tm.promptEvalTokens !== undefined) result.usage.promptEvalTokens = tm.promptEvalTokens
      if (tm.promptEvalMs !== undefined) result.usage.promptEvalMs = Math.round(tm.promptEvalMs)
    }
    if (result.usage && result.firstTokenMs !== undefined) result.usage.firstTokenMs = result.firstTokenMs
    report({ timings: result.timings, firstTokenMs: result.firstTokenMs })
    return result
  } finally {
    disarm()
    changeInFlight(-1)
  }
}

export interface RetryInfo {
  attempt: number // 1-basiert: der wievielte Neuversuch gleich folgt
  maxAttempts: number
  delayMs: number
  reason: string // deutsch (Fehlertext)
}

/** Wartet ms, bricht mit dem Signal ab. */
function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('abgebrochen'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      reject(new Error('abgebrochen'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Welle 13b: chatCompletion mit Neuversuchen (LLM_RETRY.attempts, Backoff) bei Netzwerkfehlern, 5xx, SSE-Fehler-Chunk,
 * Leerlauf-Abbruch und Stream ohne Ende - aber nie, wenn der Prompt schon eingelesen war (Fortschritt 100 % oder erstes
 * Token): dann geht der Fehler sofort an den Aufrufer (sichtbare Meldung mit "Weiter"). Abbruch durch den Benutzer: nie.
 */
export async function chatCompletionWithRetry(req: ChatRequest, cb: StreamCallbacks = {}, onRetry?: (info: RetryInfo) => void, attempts = LLM_RETRY.attempts): Promise<CompletionResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await chatCompletion(req, cb)
    } catch (e) {
      if (req.signal?.aborted || attempt >= attempts || !isRetryableLlmError(e)) throw e
      const delayMs = retryDelayMs(attempt + 1)
      onRetry?.({ attempt: attempt + 1, maxAttempts: attempts, delayMs, reason: (e as Error).message })
      await sleepAbortable(delayMs, req.signal)
    }
  }
}

export async function listModels(cfg: ModelConfig, signal?: AbortSignal): Promise<string[]> {
  const res = await fetch(`${base(cfg)}/v1/models`, { headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal })
  if (!res.ok) throw new LlmHttpError(res.status, `HTTP ${res.status}`)
  const j = (await res.json()) as { data?: { id: string }[] }
  return (j.data ?? []).map((m) => m.id)
}

/** n_ctx aus einer props-Antwort (llama.cpp: n_ctx oben oder default_generation_settings.n_ctx). 0 = nicht enthalten. */
export function nCtxFromProps(j: unknown): number {
  const o = j as { n_ctx?: unknown; default_generation_settings?: { n_ctx?: unknown } } | null
  for (const v of [o?.n_ctx, o?.default_generation_settings?.n_ctx]) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.floor(v)
  }
  return 0
}

/**
 * Kontextfenster vom Server lesen; 0 = unbekannt (z. B. Server laedt das Modell gerade noch und antwortet nicht rechtzeitig).
 * Welle 13b: zuerst GET /upstream/<modell-id>/props (llama-swap leitet an den llama-server des Modells weiter), dann /props.
 */
export async function probeContextWindowStrict(cfg: ModelConfig, timeoutMs = 4000): Promise<number> {
  const urls = [`${base(cfg)}/upstream/${encodeURIComponent(cfg.model)}/props`, `${base(cfg)}/props`]
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal: AbortSignal.timeout(timeoutMs) })
      if (!res.ok) continue
      const n = nCtxFromProps(await res.json())
      if (n > 0) return n
    } catch {
      /* naechste URL */
    }
  }
  return 0
}

/**
 * Welle 13b: Kaltstart - mit Geduld nachfragen (Modell laedt): bis zu attempts Versuche mit laengerer Wartezeit je Versuch und
 * Pause dazwischen. 0 = weiterhin unbekannt.
 */
export async function probeContextWindowPatient(cfg: ModelConfig, o: { attempts?: number; timeoutMs?: number; pauseMs?: number; signal?: AbortSignal } = {}): Promise<number> {
  const attempts = o.attempts ?? 3
  for (let i = 0; i < attempts; i++) {
    if (o.signal?.aborted) return 0
    const n = await probeContextWindowStrict(cfg, o.timeoutMs ?? 8000)
    if (n > 0) return n
    if (i < attempts - 1) {
      try { await sleepAbortable(o.pauseMs ?? 2000, o.signal) } catch { return 0 }
    }
  }
  return 0
}

export async function probeContextWindow(cfg: ModelConfig): Promise<number> {
  const n = await probeContextWindowStrict(cfg)
  if (n > 0) return n
  return cfg.contextWindow > 0 ? cfg.contextWindow : DEFAULT_CONTEXT_WINDOW
}
