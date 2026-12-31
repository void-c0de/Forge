// KV-Cache-Diagnose (llama.cpp, --parallel 1): Was wurde zuletzt an den Server geschickt, wie viel davon konnte er wiederverwenden,
// und warum musste er bei einem Fehltreffer den Kontext neu einlesen ("Modell verarbeitet den Kontext" dauert dann lange)?
//
// Ein Prompt wird so zerlegt, wie das Chat-Template ihn rendert: Modell, Template-Schalter (reasoning_effort steht im Systemprompt-
// Anfang), Systemprompt, Tool-Liste (steht im System-Block), dann jede Nachricht. Gespeichert werden nur Hashes + Token-Schaetzung.
// Der Server hat EINEN Cache-Platz (--parallel 1): jeder Zwischenaufruf (Lernen, Zusammenfassung, anderer Chat) belegt ihn.
import { createHash } from 'node:crypto'
import type { CachePrediction, RequestRecord } from '../types'
import { estimateTokens } from '../context/tokens'
import type { RamVerdict } from './engine'
import { nennenswert } from '../analyse'

export type PromptSegKind = 'model' | 'template' | 'system' | 'tools' | 'msg'

export interface PromptSeg {
  kind: PromptSegKind
  index: number // Nachrichten-Index im gesendeten messages-Array (msg/system), sonst -1
  hash: string
  tokens: number
  /** Welle 20: Rolle der Nachricht (nur kind 'msg'; fuer die Erkennung "Chat-Vorlage rendert neu"). Nicht Teil des Hashes. */
  role?: string
  /** Welle 72: genaue Ursache nennen koennen - Text des Systemprompts bzw. Werkzeuge (Name -> Pruefsumme). Nicht Teil des Hashes. */
  text?: string
  tools?: Record<string, string>
}

export interface SentPrompt {
  tag: string // wer hat gesendet: 'main:<sessionId>' (Agent) oder z. B. 'Lernen', 'Zusammenfassung'
  segs: PromptSeg[]
  at: number
  /** Anzeigename des Aufrufs, wenn er vom Absender abweicht (z. B. 'Vorwärmen' mit tag 'main:<id>'). */
  label?: string
  /** Request abgebrochen oder fehlgeschlagen: was auf dem Cache-Platz liegt, ist unklar (evtl. nur teilweise eingelesen). */
  aborted?: boolean
  /** Welle 27: letzter VOLLSTAENDIG gelaufener Eintrag auf dem Platz vor diesem (fuer abgebrochene Aufrufe; ohne eigene Kette). */
  base?: SentPrompt
  /** Welle 27: vorheriger vollstaendiger Eintrag desselben Absenders (ein abgebrochener Aufruf zaehlt nicht als gefuellt). */
  ownBefore?: SentPrompt
}

/** Messwerte des Servers zum Prompt (beide Varianten: llama.cpp-timings und OpenAI-usage). */
export interface PromptTimings {
  cacheTokens?: number
  promptEvalTokens?: number
  promptEvalMs?: number
  predictedTokens?: number
  predictedMs?: number
}

/** Ab so vielen unerwartet neu eingelesenen Tokens gilt eine Runde als Fehltreffer (darunter merkt man es kaum). */
export const CACHE_MISS_MIN_TOKENS = 1024
/** Erstes Token kommt so viel spaeter als das Einlesen dauerte -> der Server hat vorher das Modell geladen (llama-swap). */
export const MODEL_LOAD_GAP_MS = 5000

const h = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 16)

/**
 * Prompt in Segmente zerlegen (genau so normalisiert, wie er gesendet wird).
 * @param messages OpenAI-Nachrichten wie im Request-Body (toOpenAiMessages)
 * @param templateKey alle Template-Schalter, die den Prompt-ANFANG aendern (reasoning_effort). enable_thinking gehoert NICHT
 *        dazu: es haengt nur einen leeren Denkblock ans Ende.
 */
export function promptSegments(model: string, templateKey: string, messages: object[], tools?: object[]): PromptSeg[] {
  const segs: PromptSeg[] = [
    { kind: 'model', index: -1, hash: h(model), tokens: 0 },
    { kind: 'template', index: -1, hash: h(templateKey), tokens: 0 }
  ]
  const first = messages[0] as { role?: string } | undefined
  const hasSystem = first?.role === 'system'
  const sysText = hasSystem ? JSON.stringify(first) : ''
  const sys = (first as { content?: unknown } | undefined)?.content
  segs.push({ kind: 'system', index: hasSystem ? 0 : -1, hash: h(sysText), tokens: hasSystem ? estimateTokens(sysText) : 0, ...(hasSystem && typeof sys === 'string' ? { text: sys } : {}) })
  segs.push(toolSegment(tools))
  messages.forEach((m, i) => {
    if (i === 0 && hasSystem) return
    const t = JSON.stringify(m)
    const role = (m as { role?: unknown }).role
    segs.push({ kind: 'msg', index: i, hash: h(t), tokens: estimateTokens(t), ...(typeof role === 'string' ? { role } : {}) })
  })
  return segs
}

/** Werkzeug-Segment. Die Liste eines Chats ist immer dasselbe Array (Welle 72) - einmal gerechnet reicht. */
const toolSegs = new WeakMap<object[], PromptSeg>()
function toolSegment(tools?: object[]): PromptSeg {
  if (!tools?.length) return { kind: 'tools', index: -1, hash: h(''), tokens: 0 }
  let seg = toolSegs.get(tools)
  if (!seg) {
    const text = JSON.stringify(tools)
    const each: Record<string, string> = {}
    for (const t of tools) each[(t as { function?: { name?: string } }).function?.name ?? '?'] = h(JSON.stringify(t))
    seg = { kind: 'tools', index: -1, hash: h(text), tokens: estimateTokens(text), tools: each }
    toolSegs.set(tools, seg)
  }
  return seg
}

/** Welle 72: genaue Stelle, an der sich der Prompt-Anfang geaendert hat (Werkzeug bzw. Zeile im Systemprompt). '' = nicht bestimmbar. */
export function prefixChangeDetail(prev: PromptSeg | undefined, cur: PromptSeg | undefined): string {
  if (!prev || !cur || prev.kind !== cur.kind) return ''
  if (cur.kind === 'tools' && prev.tools && cur.tools) {
    const a = prev.tools
    const b = cur.tools
    const parts = [
      ['neu', Object.keys(b).filter((n) => !(n in a))],
      ['weg', Object.keys(a).filter((n) => !(n in b))],
      ['geändert', Object.keys(b).filter((n) => n in a && a[n] !== b[n])]
    ].flatMap(([label, names]) => (names!.length ? [`${label as string} ${(names as string[]).slice(0, 6).join(', ')}${names!.length > 6 ? ` und ${names!.length - 6} weitere` : ''}`] : []))
    return parts.join('; ') || 'andere Reihenfolge'
  }
  if (cur.kind === 'system' && prev.text !== undefined && cur.text !== undefined) {
    const a = prev.text.split('\n')
    const b = cur.text.split('\n')
    const i = b.findIndex((l, k) => l !== a[k])
    const at = i < 0 ? b.length : i
    const line = (t: string | undefined): string => (t === undefined ? '(Ende)' : `„${t.trim().slice(0, 60)}${t.trim().length > 60 ? '…' : ''}“`)
    return `Zeile ${at + 1}: ${line(a[at])} → ${line(b[at])}`
  }
  return ''
}

export function totalTokens(segs: PromptSeg[]): number {
  return segs.reduce((s, x) => s + x.tokens, 0)
}

export interface PromptCompare {
  commonTokens: number // geschaetzte Tokens des gemeinsamen Praefixes
  prevTokens: number
  curTokens: number
  /** Erstes abweichendes Segment des NEUEN Prompts; null = der neue Prompt setzt den alten nur fort (Praefix vollstaendig gleich). */
  diverge: { kind: PromptSegKind; index: number; lostTokens: number; detail?: string } | null
}

/** Gemeinsames Praefix zweier Prompts (Segment fuer Segment). */
export function comparePrompts(prev: PromptSeg[], cur: PromptSeg[]): PromptCompare {
  let common = 0
  let i = 0
  while (i < prev.length && i < cur.length && prev[i].kind === cur[i].kind && prev[i].hash === cur[i].hash) {
    common += cur[i].tokens
    i++
  }
  const prevTokens = totalTokens(prev)
  const curTokens = totalTokens(cur)
  if (i >= prev.length) return { commonTokens: common, prevTokens, curTokens, diverge: null }
  const at = cur[i] ?? prev[i]
  const detail = prefixChangeDetail(prev[i], cur[i])
  return { commonTokens: common, prevTokens, curTokens, diverge: { kind: at.kind, index: at.index, lostTokens: Math.max(0, prevTokens - common), ...(detail ? { detail } : {}) } }
}

// ---- Register: zuletzt gesendeter Prompt je Server (der eine Cache-Platz) und je Absender ----
const slots = new Map<string, SentPrompt>()
const byTag = new Map<string, SentPrompt>()
/** Welle 72: Verlauf, der gerade auf dem Platz liegt (letzter Eintrag eines Chats 'main:<id>' bzw. einer Hintergrund-Aufgabe
 *  'bg:<id>'), je Server. Fortsetzungen ohne eigenen Verlauf (Kritiker, Lernen) lassen ihn stehen, ein fremder Prompt loescht ihn. */
const owners = new Map<string, SentPrompt>()
/** Gehoert der Absender zu einem eigenen Verlauf (Chat oder Hintergrund-Aufgabe)? */
export const isOwnerTag = (tag: string): boolean => tag.startsWith('main:') || tag.startsWith('bg:')
const TAG_LIMIT = 50

/** Welle 27 Punkt 6: Meldung je neuem Eintrag auf dem Platz. displaced = der Eintrag teilt das Praefix des vorigen nicht (fremd)
 *  bzw. (Welle 72) schneidet den Verlauf ab, der auf dem Platz lag - auch wenn System und Tools gleich sind. */
export interface SlotChange {
  server: string
  tag: string
  label?: string
  prevTag?: string
  displaced: boolean
}
const slotListeners = new Set<(c: SlotChange) => void>()
export function onSlotChange(cb: (c: SlotChange) => void): () => void {
  slotListeners.add(cb)
  return () => slotListeners.delete(cb)
}

/** Kopie ohne Verweise (keine wachsenden Ketten im Speicher). */
const flat = (e: SentPrompt | undefined): SentPrompt | undefined => (e ? { tag: e.tag, segs: e.segs, at: e.at, ...(e.label ? { label: e.label } : {}) } : undefined)

export function recordSentPrompt(server: string, tag: string, segs: PromptSeg[], label?: string): SentPrompt {
  const e: SentPrompt = { tag, segs, at: Date.now() }
  if (label) e.label = label
  const prev = slots.get(server)
  const base = prev ? (prev.aborted ? prev.base : flat(prev)) : undefined
  if (base) e.base = base
  const k = `${server}\u0000${tag}`
  const own = byTag.get(k)
  const ownBefore = own ? (own.aborted ? own.ownBefore : flat(own)) : undefined
  if (ownBefore) e.ownBefore = ownBefore
  slots.set(server, e)
  byTag.delete(k)
  byTag.set(k, e)
  while (byTag.size > TAG_LIMIT) byTag.delete(byTag.keys().next().value as string)
  const ref = base ?? prev
  const owner = owners.get(server)
  const ownerLost = !!owner && owner.tag !== tag && comparePrompts(owner.segs, segs).commonTokens < totalTokens(owner.segs) - CACHE_MISS_MIN_TOKENS
  const displaced = ownerLost || (!!ref && comparePrompts(ref.segs, segs).commonTokens < totalTokens(ref.segs) * 0.5)
  if (isOwnerTag(tag)) owners.set(server, flat(e)!)
  else if (displaced) owners.delete(server)
  const change: SlotChange = { server, tag, ...(label ? { label } : {}), ...(prev ? { prevTag: prev.tag } : {}), displaced }
  for (const l of slotListeners) {
    try { l(change) } catch { /* Anzeige ist optional */ }
  }
  return e
}
/** Request abgebrochen/fehlgeschlagen: Eintrag markieren (die Diagnose nennt dann diesen Aufruf als Grund). */
export function markSentAborted(e: SentPrompt): void {
  e.aborted = true
  for (const [k, o] of owners) if (o.tag === e.tag && o.segs === e.segs) owners.delete(k) // Welle 72: nur teilweise eingelesen
}
/** Welle 72: Absender des Verlaufs, der vollstaendig auf dem Platz liegt ('main:<id>' oder 'bg:<id>'); undefined = keiner/unklar. */
export function slotOwnerTag(server: string): string | undefined {
  return owners.get(server)?.tag
}
export function lastOnSlot(server: string): SentPrompt | undefined {
  return slots.get(server)
}
/** Zuletzt von diesem Absender an diesen Server VOLLSTAENDIG gesendet (Welle 27: ein abgebrochenes Vorwaermen zaehlt nicht als gefuellt). */
export function lastForTag(server: string, tag: string): SentPrompt | undefined {
  const e = byTag.get(`${server}\u0000${tag}`)
  return e?.aborted ? e.ownBefore : e
}
/** Welle 72: Verlauf ist zu Ende (Hintergrund-Aufgabe fertig) - was von ihm auf dem Platz liegt, muss niemand mehr sichern. */
export function releaseSlotOwner(tag: string): void {
  for (const [k, o] of owners) if (o.tag === tag) owners.delete(k)
}
/** Welle 72: Modell entladen/neu geladen - der Platz ist leer, was Forge sich gemerkt hat, gilt nicht mehr. */
export function forgetSlot(server: string): void {
  slots.delete(server)
  owners.delete(server)
}
/** Nur fuer Tests. */
export function resetKvRegistry(): void {
  slots.clear()
  byTag.clear()
  owners.clear()
  serverFehler.clear()
}

/** Messwerte aus einem Chunk/einer Antwort lesen (robust, wenn Felder fehlen). */
export function parseTimings(chunk: unknown): PromptTimings | null {
  const c = chunk as {
    timings?: { cache_n?: unknown; prompt_n?: unknown; prompt_ms?: unknown; predicted_n?: unknown; predicted_ms?: unknown }
    usage?: { prompt_tokens?: unknown; prompt_tokens_details?: { cached_tokens?: unknown } | null } | null
  } | null
  if (!c || typeof c !== 'object') return null
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
  const out: PromptTimings = {}
  const t = c.timings
  if (t && typeof t === 'object') {
    out.cacheTokens = num(t.cache_n)
    out.promptEvalTokens = num(t.prompt_n)
    out.promptEvalMs = num(t.prompt_ms)
    out.predictedTokens = num(t.predicted_n)
    out.predictedMs = num(t.predicted_ms)
  }
  const cached = num(c.usage?.prompt_tokens_details?.cached_tokens)
  if (out.cacheTokens === undefined && cached !== undefined) out.cacheTokens = cached
  const pt = num(c.usage?.prompt_tokens)
  if (out.promptEvalTokens === undefined && out.cacheTokens !== undefined && pt !== undefined) out.promptEvalTokens = Math.max(0, pt - out.cacheTokens)
  return Object.values(out).some((v) => v !== undefined) ? out : null
}

/** Mehrere Teil-Messungen zusammenfuehren; definierte Werte aus b gewinnen. */
export function mergeTimings(a: PromptTimings | null, b: PromptTimings | null): PromptTimings | null {
  if (!a) return b
  if (!b) return a
  const out: PromptTimings = { ...a }
  for (const k of Object.keys(b) as (keyof PromptTimings)[]) if (b[k] !== undefined) out[k] = b[k]
  return out
}

// ---- Gruende ----
// (Kennungen: core/analyse.ts erkennt sie am Anfang; zu lesen bekommt man sie ueber grundInWorten)
export const REASON_STAGE = 'Etappe: frischer Kontext (gewollt)'
export const REASON_COMPRESSED = 'Kompression: Verlauf vorne gekürzt (gewollt, schafft Platz)'
export const REASON_AFTER_STAGES = 'Nach Etappen: wieder der volle Verlauf statt des Etappen-Kontexts (gewollt)'
export const REASON_FRESH = 'Fix-Lauf: frischer kleiner Kontext (gewollt)'
export const REASON_PIGGYBACK = 'Huckepack-Kompression: der Cache-Platz war ohnehin leer bzw. fremd belegt – Forge hat vorher gekürzt (gewollt)'
/** Welle 27 Punkt 7: Runde ohne Vorgaenger (erster Aufruf dieses Chats seit dem Start von Forge). */
export const REASON_FIRST = 'Erster Aufruf dieses Chats seit dem Start von Forge – Cache-Stand unbekannt'
/** Welle 27 Punkt 7: normaler Zuwachs (neue Nachrichten, Werkzeug-Ausgaben). */
export const REASON_APPEND = 'neue Nachrichten angehängt'

export const REASON_AFTER_FRESH = 'Nach dem Fix-Lauf: wieder der volle Verlauf (gewollt; der Fix-Lauf steht dort als Auftrag + Ergebnis)'

export type CacheHint = 'stage' | 'compressed' | 'after_stages' | 'fresh' | 'piggyback' | 'after_fresh'

/** Grund eines gewollten Neuaufbaus (Hinweis des Agenten). */
export function hintReason(hint: CacheHint): string {
  switch (hint) {
    case 'stage': return REASON_STAGE
    case 'compressed': return REASON_COMPRESSED
    case 'fresh': return REASON_FRESH
    case 'piggyback': return REASON_PIGGYBACK
    case 'after_fresh': return REASON_AFTER_FRESH
    default: return REASON_AFTER_STAGES
  }
}

/** Welle 27 Punkt 17: RAM-Cache-Pruefung (aus Engine-Werten und Messungen, siehe engine.ts). */
export interface RamCheck {
  verdict: (totalTokens: number) => RamVerdict
  note: (verdict: RamVerdict, mainTokens: number) => string
}

export interface CacheJudgeInput {
  tag: string
  cur: PromptSeg[]
  prevOwn?: SentPrompt // zuletzt von DIESEM Absender (Sitzung) gesendet
  prevSlot?: SentPrompt // zuletzt an den Server gesendet (egal von wem) - VOR diesem Request
  hint?: CacheHint
  timings: PromptTimings | null
  firstTokenMs?: number
  /** Welle 27: RAM-Cache-Pruefung (fehlt = unbekannt). */
  ram?: RamCheck
  /** Welle 27: Modell laut /running nicht geladen (ttl-Entladen, Neustart) - Grund; der Cache ist dann leer. */
  modelCold?: string
  /** Welle 32 Punkt 4: Hybrid-Modell (springt nur zu Checkpoints zurueck) und der Prompt weicht ab der vorigen Antwort vom Cache ab
   *  (Denktext nicht mitgeschickt) - geschaetzter Ruecksprung in Tokens. 0/fehlt = kein Ruecksprung erwartet. */
  checkpointRollback?: number
}

/** Welle 32 Punkt 4: Grund fuer einen Checkpoint-Ruecksprung (Wartezeile, Cache-Liste). */
export function checkpointReason(tokens: number): string {
  return `Checkpoint-Rücksprung ~${Math.round(tokens).toLocaleString('de-DE')} Tokens (Hybrid-Modell: der Server springt nur zu gespeicherten Zwischenständen zurück; der Denktext der vorigen Antwort wurde nicht mitgeschickt)`
}

/** Welle 27 Punkt 17: Messung fuer das Lernen der RAM-Cache-Passung (Hauptverlauf + Nebenaufruf, geschaetzte Tokens). */
export interface RamObservation {
  total: number
  fit: boolean
}

export interface CacheVerdict {
  cacheTokens: number
  promptEvalTokens: number
  promptEvalMs: number
  cacheHitPct: number
  miss: boolean
  reason?: string
  tip?: string
  ram?: RamObservation
  /** Welle 91: der Server hat verworfen, obwohl der Anfang unverändert war, kein Aufruf dazwischen lag, kein Kürzen gewollt war und
   *  das Modell nicht neu geladen wurde (einziger Fall, der für den Befund „Server-Fehler“ zählt). */
  verworfen?: boolean
}

// Welle 20: keine Tipps zu Server-Flags mehr (Engine-Handoff: die Server-Konfiguration fasst Forge nicht an und schlaegt sie auch
// nicht vor). Jeder Hinweis lautet nur "Server-Einstellungen nicht ändern; Ursache: …".
export const TIP_PREFIX = 'Server-Einstellungen nicht ändern; Ursache: '
/** Hinweis zu einem Fehltreffer: nie Server-Flags, nur die Ursache. */
export function causeTip(cause: string): string {
  return TIP_PREFIX + cause
}
const TIP_REUSE = causeTip('Forge hat den Verlauf vorne geändert (gekürzt bzw. eine Nachricht ersetzt) – einmalig, danach greift der Cache wieder.')
const TIP_RAM = causeTip('ein anderer Chat hat den einzigen Cache-Platz benutzt – einmalig, danach greift der Cache wieder.')
const TIP_SIDE = causeTip('Forge selbst hat den Platz kurz anders belegt (aus einer Datei gelernt, einen Verlauf vorab eingelesen, zusammengefasst o. Ä.) – einmalig, danach greift der Cache wieder.')
const TIP_ENGINE = causeTip('nicht bei Forge – der Verlauf war unverändert und kein Forge-Aufruf lag dazwischen (z. B. ein anderes Programm am selben Modell).')
export const REASON_TEMPLATE_PREFIX = 'Chat-Vorlage hat die bisherigen Schritte neu gerendert'
const TIP_TEMPLATE = causeTip('eine neue Nachricht in Benutzer-Rolle nach Werkzeugschritten (neue Chat-Nachricht, Steuern, Abschluss abgelehnt, Kritiker-Befund). Die Chat-Vorlage lässt dann die Denkblöcke der Schritte davor weg – einmalig, danach greift der Cache wieder. Eigene Hinweise hängt Forge deshalb an die Werkzeug-Ausgabe.')

/** Grund aus dem Vergleich mit dem eigenen letzten Prompt (Praefix vorne geaendert?) - null = Praefix unveraendert. */
export function prefixReason(cmp: PromptCompare | null): { reason: string; tip: string } | null {
  const d = cmp?.diverge
  if (!d) return null
  switch (d.kind) {
    case 'model':
      return { reason: 'Modell gewechselt', tip: causeTip('ein anderes Modell wurde gewählt (eigener Cache) – gewollt.') }
    case 'template':
      return { reason: 'Denkaufwand-Einstellung geändert (das Template schreibt sie an den Systemprompt-Anfang)', tip: causeTip('der Denkaufwand wurde gewechselt – in den Einstellungen nicht pro Nachricht ändern.') }
    case 'system':
      return {
        reason: `Systemprompt geändert${d.detail ? ` (${d.detail})` : ''}`,
        tip: causeTip('der Anfang des Prompts dieses Chats ist anders als vorher (Einstellung „Prompt je Chat festhalten“ aus oder Projektordner gewechselt) – danach greift der Cache wieder.')
      }
    case 'tools':
      return { reason: `Tool-Liste geändert${d.detail ? ` (${d.detail})` : ''}`, tip: causeTip('die Werkzeug-Liste dieses Chats ist anders als vorher – normalerweise bleibt sie im ganzen Chat gleich.') }
    default: {
      // Nur der letzte Teil (z. B. Kritiker-Auftrag, frisch erzeugte Antwort) wird ersetzt -> kein Fehltreffer im eigentlichen Sinn
      if (d.lostTokens < CACHE_MISS_MIN_TOKENS) return null
      return { reason: `Verlauf vorne geändert (Kompression/Ersetzung bei Nachricht ${d.index})`, tip: TIP_REUSE }
    }
  }
}

/**
 * Welle 27 Punkt 6: was liegt WIRKLICH auf dem Cache-Platz? Wiederverwendbare Tokens fuer cur gegen den letzten Eintrag des Platzes.
 * Ein abgebrochener Aufruf zaehlt nicht als gefuellt: sicher ist nur, was er mit dem Eintrag davor gemeinsam hatte (Untergrenze).
 */
export function slotReuse(prevSlot: SentPrompt | undefined, cur: PromptSeg[]): number | null {
  if (!prevSlot) return null
  const viaSlot = comparePrompts(prevSlot.segs, cur).commonTokens
  if (!prevSlot.aborted) return viaSlot
  const kept = prevSlot.base ? comparePrompts(prevSlot.base.segs, prevSlot.segs).commonTokens : 0
  return Math.min(viaSlot, kept)
}

/**
 * Welle 74: haengt dieser Verlauf nur an das an, was auf dem Platz liegt? Dann liest der Server nichts zweimal. true = die letzte Anfrage auf dem
 * Platz ist vollstaendig der Anfang von cur (dahinter steht hoechstens die Antwort, die er selbst geschrieben hat, bzw. noch nie
 * Gelesenes) oder cur ist ganz in ihr enthalten (z. B. danach kam noch ein Kritiker-Hinweis).
 */
export function onlyAppends(slot: SentPrompt | undefined, cur: PromptSeg[]): boolean {
  if (!slot || slot.aborted) return false
  let i = 0
  while (i < slot.segs.length && i < cur.length && slot.segs[i]!.kind === cur[i]!.kind && slot.segs[i]!.hash === cur[i]!.hash) i++
  return i === slot.segs.length || i === cur.length
}

/** Prognose vor dem Request (Wartezeile). Welle 27: rechnet mit dem echten Slot-Inhalt (fremd/abgebrochen -> ~0 % mit Grund). */
export function predictCache(input: Omit<CacheJudgeInput, 'timings' | 'firstTokenMs'> & Pick<DescribeInput, 'historyCount'>, calibration = 1): CachePrediction {
  const curTokens = totalTokens(input.cur)
  const base = input.prevOwn ? comparePrompts(input.prevOwn.segs, input.cur) : null
  const ownReuse = base ? base.commonTokens : 0
  let reuse = ownReuse
  let reason: string | undefined = input.hint ? hintReason(input.hint) : prefixReason(base)?.reason
  const onSlot = slotReuse(input.prevSlot, input.cur)
  if (input.modelCold) {
    reuse = 0
    reason ??= input.modelCold
  } else if (onSlot !== null && input.prevSlot!.tag !== input.tag && !base) {
    reuse = onSlot // erster Aufruf dieses Chats: nur das, was der fremde Eintrag mit uns teilt (z. B. System + Tools)
  } else if (onSlot !== null && onSlot >= ownReuse - Math.max(CACHE_MISS_MIN_TOKENS, ownReuse * 0.1)) {
    // Welle 30 Punkt 7: immer gegen das, was WIRKLICH auf dem Platz liegt (letzter Request, egal von welchem Absender) - z. B. ein
    // frischer Kontext nach langem Verlauf teilt nur System + Tools: ehrlich ~14 % statt der Quote gegen den eigenen Vorgaenger
    reuse = onSlot
  } else if (onSlot !== null) {
    // Unser Stand ist vom Platz verdraengt (fremder bzw. abgebrochener Aufruf). Kommt er aus dem RAM-Cache zurueck?
    const other = input.prevSlot!
    const mainTokens = input.prevOwn ? totalTokens(input.prevOwn.segs) : ownReuse
    const foreign = other.tag !== input.tag
    const verdict: RamVerdict = foreign && input.ram ? input.ram.verdict(mainTokens + totalTokens(other.segs)) : 'unknown'
    const note = foreign && input.ram ? input.ram.note(verdict, mainTokens) : ''
    if (verdict !== 'fits') reuse = onSlot
    if (!reason) {
      const r = other.aborted ? abortedReason(other).reason : slotReason(other).reason
      reason = note ? `${r} – ${note}` : r
    }
  } else if (!reason && input.prevSlot?.aborted && input.prevSlot.tag !== input.tag) {
    reason = abortedReason(input.prevSlot).reason
  }
  // Welle 32 Punkt 4: eigener Vorgaenger auf dem Platz, Praefix nur angehaengt - beim Hybrid-Modell trotzdem bis zum letzten
  // Checkpoint zurueck (der Denktext der vorigen Antwort liegt im Cache, fehlt aber im neuen Prompt)
  const rollback = input.checkpointRollback ?? 0
  if (rollback > 0 && !input.modelCold && !input.hint && base && !base.diverge && input.prevSlot?.tag === input.tag && reuse > 0) {
    const back = Math.min(reuse, rollback)
    reuse -= back
    reason ??= checkpointReason(back * calibration)
  }
  const pred: CachePrediction = {
    reuseTokensEst: Math.round(reuse * calibration),
    newTokensEst: Math.round(Math.max(0, curTokens - reuse) * calibration)
  }
  if (reason) pred.reason = reason
  const ganz = schonGelesen(input, 1, 0)
  if (ganz > 0) {
    const unklar = !input.prevOwn && !input.prevSlot && !input.modelCold
    pred.bekannt = { ganz: Math.round(ganz * calibration), ...(unklar ? {} : { doppelt: nennenswert(Math.round(schonGelesen(input, 1, reuse) * calibration), curTokens * calibration) }) }
  }
  return pred
}

/** Text im Request, den das Modell in diesem Chat schon einmal gelesen hatte und der hinter dem liegt, was der Zwischenspeicher deckt (Token). */
function schonGelesen(i: Pick<DescribeInput, 'cur' | 'prevOwn' | 'historyCount'>, scale: number, cached: number): number {
  const seen = new Set((i.prevOwn?.segs ?? []).map((s) => `${s.kind}|${s.hash}`))
  let at = 0
  let n = 0
  for (const s of i.cur) {
    const from = at * scale
    at += s.tokens
    if (seen.has(`${s.kind}|${s.hash}`) || (!i.prevOwn && (i.historyCount ?? 0) > 1 && s.index < i.historyCount!)) n += Math.max(0, at * scale - Math.max(from, cached))
  }
  return n
}

/** Liegt auf dem Cache-Platz ein FREMDER Prompt (anderer Absender, der unser Praefix nicht teilt)? Ein Kritiker-Aufruf, der den
 *  Verlauf nur fortsetzt, teilt das Praefix und verdraengt nichts. */
function slotForeign(input: Pick<CacheJudgeInput, 'prevSlot' | 'tag' | 'cur'>, own: PromptCompare | null): boolean {
  if (!own || !input.prevSlot || input.prevSlot.tag === input.tag) return false
  const slot = comparePrompts(input.prevSlot.segs, input.cur)
  return slot.commonTokens < own.commonTokens * 0.5
}

/** Anzeigename eines Slot-Eintrags ('Lernen', 'Vorwärmen', 'Zusammenfassung', 'Lernen aus Datei' ...). */
function slotName(e: SentPrompt): string {
  return e.label ?? (e.tag.startsWith('bg:') ? 'Hintergrund-Aufgabe' : e.tag)
}

function slotReason(other: SentPrompt): { reason: string; tip: string } {
  if (other.tag.startsWith('main:') && !other.label) return { reason: 'Anderer Chat dazwischen – der einzige Cache-Platz (--parallel 1) wurde überschrieben', tip: TIP_RAM }
  return { reason: `Forge-Zwischenaufruf (${slotName(other)}) hat den einzigen Cache-Platz (--parallel 1) belegt`, tip: TIP_SIDE }
}

function abortedReason(other: SentPrompt): { reason: string; tip: string } {
  return { reason: `Forge-Zwischenaufruf (${slotName(other)}) wurde abgebrochen – der Cache-Platz war danach unvollständig`, tip: TIP_SIDE }
}

/**
 * Welle 20: Chat-Vorlagen mit Denkbloecken (Qwen) rendern Assistent-Schritte NACH der letzten Benutzer-Nachricht mit <think>-Block,
 * davor ohne. Kommt eine neue Nachricht in Benutzer-Rolle hinter Assistent-/Werkzeugschritten dazu, aendert sich der gerenderte Prompt
 * ab dem ersten dieser Schritte - obwohl die Nachrichten selbst (JSON, Hash) gleich sind. Der Server liest dann ab dort neu ein.
 * Rueckgabe: geschaetzte Tokens bis einschliesslich der vorigen Benutzer-Nachricht und Index des ersten neu gerenderten Schritts;
 * null = trifft nicht zu (Praefix geaendert, keine neue Benutzer-Nachricht oder vorher keine Schritte nach der letzten).
 */
export function templateRerender(prev: PromptSeg[], cur: PromptSeg[]): { keepTokens: number; fromIndex: number } | null {
  if (comparePrompts(prev, cur).diverge) return null
  if (!cur.slice(prev.length).some((s) => s.kind === 'msg' && s.role === 'user')) return null
  let lastUser = -1
  prev.forEach((s, i) => { if (s.kind === 'msg' && s.role === 'user') lastUser = i })
  if (lastUser < 0) return null
  const first = prev.findIndex((s, i) => i > lastUser && s.kind === 'msg' && s.role === 'assistant')
  if (first < 0) return null
  return { keepTokens: totalTokens(prev.slice(0, lastUser + 1)), fromIndex: prev[first].index }
}

/**
 * Nach der Antwort: Messwerte deuten. Fehltreffer = deutlich mehr neu eingelesen als nach dem Vergleich mit dem eigenen letzten Prompt
 * zu erwarten war. Grund (Reihenfolge): bewusster Neuaufbau (Etappe/Kompression) -> Praefix vorne geaendert -> Zwischenaufruf auf dem
 * Cache-Platz -> Chat-Vorlage rendert neu (Welle 20) -> Modell neu geladen (erstes Token kam viel spaeter als das Einlesen dauerte) -> Engine hat den Cache verworfen.
 * null = der Server liefert keine Messwerte.
 */
export function judgeCache(input: CacheJudgeInput): CacheVerdict | null {
  const t = input.timings
  if (!t || t.cacheTokens === undefined || t.promptEvalTokens === undefined) return null
  const cacheTokens = t.cacheTokens
  const evalTokens = t.promptEvalTokens
  const total = cacheTokens + evalTokens
  const v: CacheVerdict = {
    cacheTokens,
    promptEvalTokens: evalTokens,
    promptEvalMs: Math.round(t.promptEvalMs ?? 0),
    cacheHitPct: total > 0 ? Math.round((cacheTokens / total) * 100) : 100,
    miss: false
  }
  // Ohne eigenen Vorgaenger (erster Aufruf der Sitzung seit Programmstart) ist alles neu - kein Fehltreffer
  if (!input.prevOwn && !input.hint) {
    if (evalTokens >= CACHE_MISS_MIN_TOKENS) v.reason = input.modelCold ?? REASON_FIRST // Welle 27 Punkt 7: Grund je Runde
    return v
  }
  const curEst = totalTokens(input.cur)
  const scale = curEst > 0 && total > 0 ? total / curEst : 1
  const base = input.prevOwn ? comparePrompts(input.prevOwn.segs, input.cur) : null
  const rollback = !input.hint && base && !base.diverge && input.prevSlot?.tag === input.tag ? Math.min(base.commonTokens, input.checkpointRollback ?? 0) : 0
  const expectedNew = input.hint ? total : (Math.max(0, curEst - (base?.commonTokens ?? 0)) + rollback) * scale
  const tolerance = Math.max(CACHE_MISS_MIN_TOKENS, total * 0.1)
  const unexpected = evalTokens > expectedNew + tolerance
  if (input.hint) {
    // Gewollter Neuaufbau: in der Liste markieren, aber nicht gelb (kein Fehler)
    if (evalTokens >= CACHE_MISS_MIN_TOKENS) v.reason = hintReason(input.hint)
    return v
  }
  const pr = prefixReason(base)
  if (pr && evalTokens >= CACHE_MISS_MIN_TOKENS) {
    v.miss = true
    v.reason = pr.reason
    v.tip = pr.tip
    return v
  }
  // Welle 27 Punkt 17: lag ein fremder Aufruf dazwischen, sagt cache_n, ob der Hauptverlauf aus dem RAM-Cache zurueckkam
  const foreign = slotForeign(input, base)
  let ramNoteText = ''
  if (foreign && base && input.prevOwn && base.commonTokens >= 2 * CACHE_MISS_MIN_TOKENS) {
    const expectedReuse = base.commonTokens * scale
    const slotKeep = comparePrompts(input.prevSlot!.segs, input.cur).commonTokens * scale
    const mainTokens = totalTokens(input.prevOwn.segs)
    const sum = mainTokens + totalTokens(input.prevSlot!.segs)
    if (cacheTokens >= expectedReuse * 0.7) v.ram = { total: sum, fit: true }
    else if (cacheTokens <= slotKeep + Math.max(CACHE_MISS_MIN_TOKENS, expectedReuse * 0.2)) v.ram = { total: sum, fit: false }
    if (v.ram && input.ram) ramNoteText = input.ram.note(v.ram.fit ? 'fits' : 'evicts', mainTokens)
  }
  if (!unexpected || evalTokens < CACHE_MISS_MIN_TOKENS) {
    if (evalTokens >= CACHE_MISS_MIN_TOKENS && rollback > 0 && !foreign) { v.reason = checkpointReason(rollback * scale); return v } // Welle 32
    if (evalTokens >= CACHE_MISS_MIN_TOKENS) v.reason = ramNoteText && v.ram?.fit ? `${REASON_APPEND} (${ramNoteText})` : REASON_APPEND // Welle 27 Punkt 7
    return v
  }
  v.miss = true
  const rerender = input.prevOwn ? templateRerender(input.prevOwn.segs, input.cur) : null
  if (foreign) {
    const r = slotReason(input.prevSlot!)
    v.reason = ramNoteText ? `${r.reason} – ${ramNoteText}` : r.reason
    v.tip = r.tip
  } else if (input.prevSlot?.aborted) {
    const r = abortedReason(input.prevSlot)
    v.reason = r.reason
    v.tip = r.tip
  } else if (rerender && Math.abs(cacheTokens - rerender.keepTokens * scale) <= tolerance) {
    // Welle 20: JSON-Verlauf gleich, aber eine neue Benutzer-Nachricht hinter Werkzeugschritten - der Server hat (etwa) genau bis zur
    // vorigen Benutzer-Nachricht wiederverwendet. Das ist die Chat-Vorlage (Denkbloecke), nicht die Engine. cache 0 bleibt Engine.
    v.reason = `${REASON_TEMPLATE_PREFIX} (neue Benutzer-Nachricht nach Werkzeugschritten, ab Nachricht ${rerender.fromIndex})`
    v.tip = TIP_TEMPLATE
  } else if (input.modelCold || (input.firstTokenMs !== undefined && input.firstTokenMs - (t.promptEvalMs ?? 0) > MODEL_LOAD_GAP_MS && cacheTokens === 0)) {
    v.reason = 'Modell neu geladen (llama-swap hat es entladen oder getauscht) – Cache war leer'
    v.tip = causeTip('das Modell war entladen bzw. wurde getauscht (z. B. Wechsel zwischen Modellen) – einmalig nach dem Laden.')
  } else {
    // Nur noch hier: der letzte Request auf dem Platz (eigener oder Zwischenaufruf) hatte dasselbe Praefix und lief durch
    v.reason = 'Engine hat den Cache verworfen (Präfix unverändert, kein Forge-Zwischenaufruf dazwischen)'
    v.tip = TIP_ENGINE
    // Welle 91: für den Befund „Server-Fehler“ zählt die Runde nur, wenn nachweislich der eigene Aufruf zuletzt auf dem Platz lag. Ein
    // anderer Chat oder Zwischenaufruf mit demselben Systemprompt gilt oben nicht als fremd, verdrängt bei Modellen mit
    // Rückspring-Punkten aber trotzdem alles; ist der Platz unbekannt (Modell neu geladen), weiß Forge es nicht.
    if (input.prevSlot?.tag === input.tag) v.verworfen = true
  }
  return v
}

// ---- Welle 91: Befund „wahrscheinlich ein bekannter Fehler des Modell-Servers“ (nur aus Zahlen, nie aus Wörtern) ----
// Modelle mit Rückspring-Punkten (Hybrid, z. B. Qwen 3.5/3.6/3.8) können im Zwischenspeicher nur zu gespeicherten Punkten zurück.
// Mehrere llama.cpp-Stände verwerfen diese Punkte fälschlich; dann liest der Server bei jeder Nachricht den ganzen Chat neu.
/** So viele Runden in Folge müssen es sein. */
export const SERVER_FEHLER_RUNDEN = 3
/** Erst ab dieser Chat-Größe (Token) ist „fast nichts wiederverwendet“ eine Aussage. */
export const SERVER_FEHLER_MIN_TOKENS = 4 * CACHE_MISS_MIN_TOKENS
/** Anfang des Wortlauts (Hinweis im Chat, Grund im Kontext-Fenster, Doktor). */
export const SERVER_FEHLER_SATZ = 'Wahrscheinlich ein bekannter Fehler des Modell-Servers'
export const SERVER_FEHLER_GRUND = `${SERVER_FEHLER_SATZ}: Er hat ${SERVER_FEHLER_RUNDEN}-mal hintereinander fast den ganzen Chat neu gelesen, obwohl sich am Anfang nichts geändert hat`
export const SERVER_FEHLER_TIPP = causeTip('wahrscheinlich nicht Forge und nicht deine Einstellungen, sondern der Modell-Server selbst (er verwirft bei diesem Modelltyp seine Rücksprung-Punkte). Ein neuerer Stand von llama.cpp kann das beheben; Einzelheiten stehen im Doktor.')
export const SERVER_FEHLER_HINWEIS = `${SERVER_FEHLER_SATZ}: Er liest bei jeder Nachricht fast den ganzen Chat neu, obwohl sich am Anfang nichts geändert hat – deshalb die langen Wartezeiten. Einzelheiten stehen im Doktor. Forge ändert nichts am Server.`

export interface ServerFehlerLage {
  /** Modell mit Rückspring-Punkten (isHybridModel); unbekannt = false. */
  hybrid: boolean
  /** Engine Strata (anderer Zwischenspeicher) - nie ein Befund. */
  strata?: boolean
  /** Zeit seit der vorigen gezählten Runde dieses Chats und Entlade-Zeit von llama-swap: nach einer längeren Pause war das Modell
   *  vielleicht entladen - diese Runde zählt dann nicht. */
  pauseMs?: number
  ttlSec?: number
  /** --ctx-checkpoints laut Startbefehl (fehlt = nicht angegeben). 0 = Rückspring-Punkte abgeschaltet: dann liest der Server bei
   *  diesem Modelltyp immer alles neu - eine Einstellung, kein Fehler, also nie ein Befund. */
  ctxCheckpoints?: number
}

/** Neue Zahl der Runden in Folge, in denen der Server ohne erkennbaren Grund fast nichts wiederverwendet hat. Jede andere Runde
 *  (Treffer, anderer Grund, keine Messwerte, kleiner Chat, anderer Modelltyp) setzt auf 0. */
export function serverFehlerFolge(bisher: number, v: CacheVerdict | null, lage: ServerFehlerLage): number {
  if (!v?.verworfen || !lage.hybrid || lage.strata || lage.ctxCheckpoints === 0) return 0
  const total = v.cacheTokens + v.promptEvalTokens
  if (total < SERVER_FEHLER_MIN_TOKENS || v.cacheTokens > total * 0.1) return 0
  if (lage.ttlSec && lage.pauseMs !== undefined && lage.pauseMs >= lage.ttlSec * 1000) return 0
  return bisher + 1
}

/** Großer Treffer in einem großen Chat: der Server verwendet wieder - ein gemerkter Befund gilt nicht mehr. */
export function serverGesund(v: CacheVerdict | null): boolean {
  if (!v || v.miss) return false
  const total = v.cacheTokens + v.promptEvalTokens
  return total >= SERVER_FEHLER_MIN_TOKENS && v.cacheTokens >= total * 0.5
}

/** Gemerkter Befund je Server und Modell (nur im Arbeitsspeicher, für die Doktor-Zeile). bau = Server-Stand, bei dem er auftrat. */
export interface ServerFehlerBefund { at: number; runden: number; bau?: string }
const serverFehler = new Map<string, ServerFehlerBefund>()
export function merkeServerFehler(key: string, b: ServerFehlerBefund): void {
  serverFehler.set(key, b)
}
export function serverFehlerFor(key: string): ServerFehlerBefund | undefined {
  return serverFehler.get(key)
}
export function vergissServerFehler(key: string): void {
  serverFehler.delete(key)
}

// ---- Welle 72: je Anfrage ein Eintrag "was wurde neu gelesen und warum" (Lauf-Roentgen, Session.runRecords) ----
export const REASON_ONLY_NEW = 'Nur neuer Text gelesen (neue Nachrichten und Werkzeug-Ausgaben).'
export const REASON_NEW_CHAT = 'Neuer Chat: Systemprompt und Werkzeuge werden zum ersten Mal gelesen.'

export interface DescribeInput {
  /** Absender des Hauptverlaufs ('main:<sessionId>') und dieser Anfrage. */
  mainTag: string
  tag: string
  cur: PromptSeg[]
  /** Letzte vollstaendige Anfrage des Hauptverlaufs davor. */
  prevOwn?: SentPrompt
  /** Was davor auf dem Cache-Platz lag. */
  prevSlot?: SentPrompt
  timings: PromptTimings | null
  hint?: CacheHint
  modelCold?: string
  firstTokenMs?: number
  /** Nachrichten vorne im Request, die schon vor diesem Lauf im Chat standen (fuer den ersten Aufruf nach einem Neustart von Forge). */
  historyCount?: number
  /** Anfrage wurde abgebrochen bzw. vom Server abgelehnt (Zahlen: bis dahin gelesen). */
  aborted?: boolean
}

/**
 * Eine Anfrage in Zahlen und einem deutschen Satz: aus dem Cache / wirklich neu / doppelt gelesen. "Doppelt" ist Text, der in der vorigen
 * Anfrage dieses Chats schon stand und hinter der Stelle liegt, bis zu der der Server seinen Cache nutzen konnte.
 */
export function describeRequest(i: DescribeInput): Omit<RequestRecord, 'round'> {
  const est = totalTokens(i.cur)
  const measured = i.timings?.cacheTokens !== undefined && i.timings.promptEvalTokens !== undefined
  const total = measured ? i.timings!.cacheTokens! + i.timings!.promptEvalTokens! : est
  const scale = est > 0 && total > 0 ? total / est : 1
  const cached = measured ? i.timings!.cacheTokens! : i.modelCold ? 0 : Math.min(est, slotReuse(i.prevSlot, i.cur) ?? 0)
  const reread = nennenswert(Math.min(Math.round(schonGelesen(i, scale, cached)), total - cached), total)
  const base = i.prevOwn ? comparePrompts(i.prevOwn.segs, i.cur) : null
  const out: Omit<RequestRecord, 'round'> = {
    promptTokens: Math.round(total), cachedTokens: Math.round(cached), newTokens: Math.max(0, Math.round(total - cached - reread)), rereadTokens: reread, reason: `${i.aborted ? 'Anfrage abgebrochen. ' : ''}${requestReason(i, base, reread, cached)}`
  }
  if (i.tag !== i.mainTag) out.call = i.tag
  if (!measured) out.estimated = true
  if (i.timings?.promptEvalMs !== undefined) out.ms = Math.round(i.timings.promptEvalMs)
  return out
}

const sentence = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`

function requestReason(i: DescribeInput, base: PromptCompare | null, reread: number, cached: number): string {
  const side = i.tag !== i.mainTag
  if (side && base && base.commonTokens < base.prevTokens * 0.5) return `Nebenaufruf „${i.tag}“ mit eigenem Text – er belegt den einzigen Cache-Platz, danach muss der Chat neu gelesen werden.`
  if (i.hint && !side) return sentence(hintReason(i.hint))
  const front = prefixReason(base)
  if (front && reread > 0) return sentence(front.reason)
  if (reread === 0) return side ? `Nebenaufruf „${i.tag}“ auf dem Chat-Verlauf – nur sein kurzer Auftrag ist neu.` : base || (i.historyCount ?? 0) > 1 ? REASON_ONLY_NEW : REASON_NEW_CHAT
  if (i.modelCold) return sentence(i.modelCold)
  if (!i.prevOwn) return sentence(REASON_FIRST)
  if (i.prevSlot?.aborted) return sentence(abortedReason(i.prevSlot).reason)
  if (slotForeign(i, base)) return sentence(slotReason(i.prevSlot!).reason)
  if (cached === 0 && i.firstTokenMs !== undefined && i.firstTokenMs - (i.timings?.promptEvalMs ?? 0) > MODEL_LOAD_GAP_MS) return 'Modell neu geladen (llama-swap hat es entladen oder getauscht) – der Cache war leer.'
  const re = templateRerender(i.prevOwn.segs, i.cur)
  if (re) return `${REASON_TEMPLATE_PREFIX}: Sie wirft alten Denktext bei einer neuen Benutzer-Nachricht weg (ab Nachricht ${re.fromIndex}).`
  return 'Der Server hat seinen Zwischenspeicher verworfen – der Verlauf war unverändert und kein Forge-Aufruf lag dazwischen.'
}
