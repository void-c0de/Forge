// Welle 30 Punkt 1: ehrliche Wartezeile - worauf wartet ein Request, solange noch kein Einlese-Fortschritt kam?
// Nur LESEND und nur waehrend des Wartens vor dem ersten Fortschritt (danach sofort Schluss):
// - GET /running (llama-swap): Modell nicht "ready" -> "Modell wird geladen".
// - GET /upstream/<modell>/slots (llama-swap; ohne llama-swap /slots): ein Slot mit is_processing, obwohl unser Request seit
//   ueber 2 s keinen Fortschritt meldet -> "Server rechnet noch an einem anderen Auftrag" (fremde id_task, ggf. mit
//   n_prompt_tokens_processed). /upstream/... wird NUR abgefragt, wenn /running das Modell als geladen meldet (sonst wuerde
//   llama-swap es laden).
// Keine Server-Einstellungen, keine weiteren Anfragen. Bewusst ohne Electron (mit dem Mock-Server testbar). Wirft nie.
import type { ModelConfig, WaitPhase, WaitPhaseKind } from '../types'
import { modellNameOf } from './engine'

export type ModelRunState = 'ready' | 'loading' | 'unknown'

export interface SlotsState {
  busy: boolean
  taskId?: number
  processed?: number
  total?: number
}

function base(cfg: Pick<ModelConfig, 'baseUrl'>): string {
  return cfg.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
}

async function getJson(url: string, apiKey: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  const s = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: s })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** Modellzustand laut llama-swap (GET /running). 'unknown' = kein llama-swap bzw. nicht erreichbar. */
export async function fetchModelRunState(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, timeoutMs = 1500, signal?: AbortSignal): Promise<ModelRunState> {
  return (await fetchModelRunInfo(cfg, timeoutMs, signal)).state
}

/** Welle 32 Punkt 3: Zustand plus Grund, warum das Modell (neu) geladen wird ('' = nicht feststellbar). */
export async function fetchModelRunInfo(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, timeoutMs = 1500, signal?: AbortSignal, ttlSec?: number): Promise<{ state: ModelRunState; reason: string }> {
  let j: unknown
  try {
    j = await getJson(`${base(cfg)}/running`, cfg.apiKey, timeoutMs, signal)
  } catch {
    return { state: 'unknown', reason: '' }
  }
  const list = (j as { running?: unknown } | null)?.running
  if (!Array.isArray(list)) return { state: 'unknown', reason: '' }
  const e = list.find((r) => (r as { model?: unknown })?.model === cfg.model) as { state?: unknown } | undefined
  const state: ModelRunState = !e ? 'loading' : typeof e.state !== 'string' || /ready|running/i.test(e.state) ? 'ready' : 'loading'
  return { state, reason: state === 'loading' ? modelLoadReason(list, cfg.model, ttlSec, (id) => modellNameOf({ baseUrl: cfg.baseUrl, model: id })) : '' }
}

/**
 * Welle 32 Punkt 3: Grund fuer "Modell wird geladen" aus der /running-Liste - ein anderes Modell ist (noch) geladen = Wechsel von X;
 * gar keins = entladen (llama-swap ttl nach Leerlauf bzw. Neustart). '' = nur unser Modell startet gerade (Grund unbekannt).
 */
export function modelLoadReason(list: unknown[], model: string, ttlSec?: number, name = (id: string): string => id): string {
  const others = list
    .map((r) => (r as { model?: unknown })?.model)
    .filter((m): m is string => typeof m === 'string' && !!m && m !== model)
  if (others.length) return `Wechsel von ${others.slice(0, 2).map(name).join(', ')}`
  if (list.some((r) => (r as { model?: unknown })?.model === model)) return ''
  return ttlSec && ttlSec > 0 ? `war entladen – ttl ${ttlSec} s Leerlauf bzw. Neustart` : 'war entladen – ttl bzw. Neustart'
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Slot-Zustand aus einer /slots-Antwort (Liste der Slots; verschiedene llama.cpp-Staende). null = nicht lesbar. */
export function parseSlots(j: unknown): SlotsState | null {
  const list = Array.isArray(j) ? j : Array.isArray((j as { slots?: unknown })?.slots) ? (j as { slots: unknown[] }).slots : null
  if (!list) return null
  const busy = list.find((s) => (s as { is_processing?: unknown })?.is_processing === true || (s as { state?: unknown })?.state === 1) as Record<string, unknown> | undefined
  if (!busy) return { busy: false }
  const nt = (busy.next_token ?? {}) as Record<string, unknown>
  const out: SlotsState = { busy: true }
  const task = num(busy.id_task)
  if (task !== undefined) out.taskId = task
  const processed = num(busy.n_prompt_tokens_processed) ?? num(nt.n_prompt_tokens_processed) ?? num((busy.prompt_progress as Record<string, unknown> | undefined)?.processed)
  const total = num(busy.n_prompt_tokens) ?? num(nt.n_prompt_tokens)
  if (processed !== undefined) out.processed = processed
  if (total !== undefined) out.total = total
  return out
}

/** GET /upstream/<modell>/slots (viaUpstream) bzw. /slots. null = nicht lesbar (Endpunkt aus, Fehler). */
export async function fetchSlotsState(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, viaUpstream: boolean, timeoutMs = 1500, signal?: AbortSignal): Promise<SlotsState | null> {
  const url = viaUpstream ? `${base(cfg)}/upstream/${encodeURIComponent(cfg.model)}/slots` : `${base(cfg)}/slots`
  try {
    return parseSlots(await getJson(url, cfg.apiKey, timeoutMs, signal))
  } catch {
    return null
  }
}

/** Ist der Server gerade frei? 'unknown' = nicht feststellbar. Fragt /upstream nur bei geladenem Modell (llama-swap). */
export async function serverFree(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, timeoutMs = 1500): Promise<boolean | 'unknown'> {
  const st = await fetchModelRunState(cfg, timeoutMs)
  if (st === 'loading') return true // nichts geladen = nichts rechnet (der Request laedt das Modell)
  const slots = await fetchSlotsState(cfg, st === 'ready', timeoutMs)
  return slots ? !slots.busy : 'unknown'
}

/** Text einer Wartephase (gemeinsam fuer Agent, Main und Kontext-Dialog), mit denselben Worten wie die Wartezeile (lib/waitphases.ts). */
export function phaseLabel(phase: WaitPhaseKind, detail?: string): string {
  switch (phase) {
    case 'gpu_wait': return `Wartet auf ${detail || 'das Modell'}`
    case 'prep': return detail === 'Server-Start' ? 'Modell-Server startet' : `Vorbereitung${detail ? ` (${detail})` : ''}`
    case 'model_loading': return detail ? `Modell wird geladen (${detail})` : 'Modell wird geladen'
    case 'server_busy': return 'Der Modell-Server arbeitet an einem anderen Auftrag'
    case 'slot_check': return 'Prüft, ob der Server frei ist'
    case 'prompt': return 'Verlauf eingelesen'
    default: return 'Neuer Versuch'
  }
}

export interface WaitWatchEvent {
  phase: 'model_loading' | 'server_busy' | null // null = Phase vorbei (z. B. Modell jetzt geladen, fremder Auftrag fertig)
  /** bei phase null: welche Phase vorbei ist */
  ended?: 'model_loading' | 'server_busy'
  taskId?: number
  processed?: number
  total?: number
  /** Welle 32: Grund fuer model_loading (z. B. "Wechsel von X", "war entladen – ttl …"); fehlt = unbekannt. */
  reason?: string
}

export interface WaitWatch {
  /** Erster Fortschritt bzw. Antwort/Ende: Abfragen sofort beenden (mehrfach harmlos). */
  stop(): void
  /** Dauer der beobachteten Phasen (> 0,5 s). */
  phases(): WaitPhase[]
}

/**
 * Waehrend des Wartens alle intervalMs abfragen: /running (Modell laedt?) und - bei geladenem Modell bzw. ohne llama-swap - /slots
 * (fremder Auftrag?). Startet die erste Abfrage nach intervalMs (ein normaler Request meldet bis dahin schon Fortschritt).
 * Ein beschaeftigter Slot gilt als fremd, solange dieselbe id_task bleibt; wechselt sie, rechnet vermutlich unser Request (Phase aus).
 */
export function watchWait(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, onPhase: (e: WaitWatchEvent) => void, o: { intervalMs?: number; now?: () => number } = {}): WaitWatch {
  const interval = o.intervalMs ?? 2000
  const now = o.now ?? Date.now
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const ctl = new AbortController()
  let cur: { phase: 'model_loading' | 'server_busy'; at: number; reason?: string } | null = null
  const done: WaitPhase[] = []
  let foreignTask: number | undefined
  let sawBusy = false
  let llamaSwap: boolean | undefined

  const close = (): void => {
    if (!cur) return
    const ms = now() - cur.at
    if (ms > 500) done.push({ phase: cur.phase, label: phaseLabel(cur.phase, cur.reason), ms })
    cur = null
  }
  const set = (e: WaitWatchEvent): void => {
    if (stopped) return
    if ((cur?.phase ?? null) !== e.phase) {
      const prev = cur?.phase
      close()
      if (e.phase) cur = { phase: e.phase, at: now(), ...(e.reason ? { reason: e.reason } : {}) }
      onPhase(e.phase === null && prev ? { ...e, ended: prev } : e)
    } else if (e.phase === 'server_busy') onPhase(e) // Fortschritt des fremden Auftrags aktualisieren
  }
  const tick = async (): Promise<void> => {
    timer = null
    if (stopped) return
    try {
      const info = await fetchModelRunInfo(cfg, 1500, ctl.signal)
      const st = info.state
      if (stopped) return
      if (st !== 'unknown') llamaSwap = true
      if (st === 'loading') set({ phase: 'model_loading', ...(info.reason ? { reason: info.reason } : {}) })
      else {
        const slots = await fetchSlotsState(cfg, st === 'ready' || llamaSwap === true, 1500, ctl.signal)
        if (stopped) return
        if (slots?.busy && (!sawBusy || slots.taskId === foreignTask)) {
          sawBusy = true
          foreignTask = slots.taskId
          set({ phase: 'server_busy', ...(slots.taskId !== undefined ? { taskId: slots.taskId } : {}), ...(slots.processed !== undefined ? { processed: slots.processed } : {}), ...(slots.total !== undefined ? { total: slots.total } : {}) })
        } else set({ phase: null })
      }
    } catch { /* nur Anzeige */ }
    if (!stopped) timer = setTimeout(() => void tick(), interval)
  }
  timer = setTimeout(() => void tick(), interval)
  return {
    stop() {
      if (stopped) return
      stopped = true
      if (timer) clearTimeout(timer)
      timer = null
      ctl.abort()
      close()
    },
    phases: () => [...done]
  }
}
