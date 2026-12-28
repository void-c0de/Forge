// Modell-Liste von llama-swap mit Cache und deutschen Fehlerobjekten (PLAN-W2 3.2). Kein Electron-Import (testbar).
import { readFileSync } from 'node:fs'
import { DEFAULT_CONTEXT_WINDOW, type ContextWindowSource, type ForgeError, type ModelConfig, type ModelInfo, type ModelsInfo } from '../core/types'
import { probeContextWindowStrict } from '../core/llm/openai-client'
import { setModellListe } from '../core/llm/engine'
import { leseDenkstufen } from '../core/llm/modell-liste'
import { resolveLlamaSwapPaths } from './server'
export { modelFallbackText } from '../core/model-fallback'

const CACHE_MS = 30_000
const TIMEOUT_MS = 3_000

interface Cache {
  models: ModelInfo[]
  fetchedAt: number
  key: string
  aliases?: Map<string, string>
  ids?: Set<string>
}
let cache: Cache | null = null

export function resetModelsCache(): void {
  cache = null
}

function base(cfg: ModelConfig): string {
  return cfg.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
}

/** Rohen Fehler in ein verstaendliches ForgeError-Objekt uebersetzen. autoStart: Forge startet den Server beim Senden selbst. */
export function toForgeError(e: unknown, baseUrl: string, autoStart = false): ForgeError {
  const err = e as Error & { status?: number; cause?: { code?: string; message?: string } }
  const detail = err?.message ?? String(e)
  const code = err?.cause?.code ?? ''
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || /timeout|abort/i.test(detail)) {
    return { code: 'timeout', message: `Der Modell-Server auf ${baseUrl} antwortet nicht rechtzeitig.`, hint: 'Vielleicht lädt gerade ein Modell. Kurz warten und erneut versuchen.', detail }
  }
  if (typeof err?.status === 'number') {
    if (err.status === 401 || err.status === 403) {
      return { code: 'auth', message: 'Der Schlüssel stimmt nicht. llama-swap erwartet hier „local“.', hint: 'Einstellungen → Modell → Schlüssel auf „local“ setzen.', detail }
    }
    if (err.status === 404) {
      return { code: 'not_found', message: `Unter ${baseUrl} antwortet zwar etwas, aber kein Modell-Server.`, hint: 'Adresse prüfen (Einstellungen → Modell): http://127.0.0.1:8080 ist der Server auf diesem PC.', detail }
    }
    if (err.status === 503 || err.status === 429) {
      return { code: 'busy', message: 'Der Modell-Server ist gerade beschäftigt (lädt oder wechselt ein Modell).', hint: 'Ein paar Sekunden warten.', detail }
    }
    return { code: 'http', message: `Der Modell-Server meldet einen Fehler (HTTP ${err.status}).`, hint: 'Einzelheiten stehen im Protokoll des Modell-Servers.', detail }
  }
  if (/parse URL|Invalid URL/i.test(detail) || /unknown scheme/i.test(err?.cause?.message ?? '')) {
    return { code: 'unknown', message: baseUrl.trim() ? `Die Adresse stimmt nicht: „${baseUrl}“.` : 'Es ist keine Adresse eingetragen.', hint: 'Sie beginnt mit http://, zum Beispiel http://127.0.0.1:8080.', detail }
  }
  if (code === 'ECONNREFUSED' || /ECONNREFUSED|fetch failed|ENOTFOUND|ECONNRESET|EHOSTUNREACH/i.test(detail + ' ' + code)) {
    return { code: 'unreachable', message: `Der Modell-Server läuft nicht (${baseUrl}).`, hint: autoStart ? 'Er startet von selbst, sobald du etwas sendest.' : 'Unten links auf „Modell-Server ist aus“ klicken und dort „Starten“ wählen.', detail: detail + (code ? ` [${code}]` : '') }
  }
  return { code: 'unknown', message: 'Die Modelle ließen sich nicht abfragen.', hint: 'Noch einmal prüfen. Hilft das nicht: ⋯ → Alle Befehle → Forge-Doktor.', detail }
}

class HttpStatusError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`)
  }
}

async function getJson<T>(url: string, apiKey: string, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: ctrl.signal })
    if (!res.ok) throw new HttpStatusError(res.status)
    return (await res.json()) as T
  } finally {
    clearTimeout(t)
  }
}

/** Was Forge aus llama-swap.yaml ueber die Modelle weiss: Anzeigenamen, Aliase (alias -> id) und alle IDs (auch unlisted). */
export interface YamlModels {
  names: Map<string, string>
  aliases: Map<string, string>
  ids: Set<string>
}

const unquote = (v: string): string => v.trim().replace(/^["']|["']$/g, '').trim()

/** llama-swap.yaml lesen (einfacher Zeilen-Parser, kein YAML-Paket): Modell-IDs, "name:", "aliases:" (Liste oder [a, b]). */
export function parseYamlModels(yaml: string): YamlModels {
  const out: YamlModels = { names: new Map(), aliases: new Map(), ids: new Set() }
  const lines = yaml.split(/\r?\n/)
  let inModels = false
  let currentId: string | null = null
  let aliasIndent = -1 // > -1: wir sind in der aliases-Liste des aktuellen Modells (Einrueckung der Zeile "aliases:")
  for (const raw of lines) {
    const line = raw.replace(/\s+#.*$/, '')
    if (!line.trim()) continue
    const indent = line.length - line.trimStart().length
    if (indent === 0) {
      inModels = /^models:\s*$/.test(line)
      currentId = null
      aliasIndent = -1
      continue
    }
    if (!inModels) continue
    if (indent === 2) {
      const m = /^\s{2}"?([^"\s:][^":]*?)"?\s*:\s*$/.exec(line)
      currentId = m ? m[1] : null
      if (currentId) out.ids.add(currentId)
      aliasIndent = -1
      continue
    }
    if (!currentId || indent < 4) continue
    if (aliasIndent >= 0) {
      // Gegenpruefung Welle 15: die Liste darf auch auf derselben Einrueckung wie "aliases:" stehen (gueltiges YAML)
      if (indent >= aliasIndent && /^\s*-\s*/.test(line)) {
        const a = unquote(line.replace(/^\s*-\s*/, ''))
        if (a) out.aliases.set(a, currentId)
        continue
      }
      if (indent <= aliasIndent) aliasIndent = -1
    }
    const al = /^(\s+)aliases\s*:\s*(.*)$/.exec(line)
    if (al) {
      const rest = al[2].trim()
      if (rest.startsWith('[')) {
        for (const a of rest.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(Boolean)) out.aliases.set(a, currentId)
      } else aliasIndent = al[1].length
      continue
    }
    const m = /^\s+name\s*:\s*"?(.*?)"?\s*$/.exec(line)
    if (m && m[1]) out.names.set(currentId, m[1])
  }
  return out
}

/** Anzeigenamen aus llama-swap.yaml lesen (einfacher Zeilen-Parser, kein YAML-Paket). */
export function parseYamlModelNames(yaml: string): Map<string, string> {
  return parseYamlModels(yaml).names
}

export function readYamlModels(configPath: string): YamlModels {
  try {
    return parseYamlModels(readFileSync(resolveLlamaSwapPaths({ exePath: '', configPath }).config, 'utf8'))
  } catch {
    return { names: new Map(), aliases: new Map(), ids: new Set() }
  }
}

export function readYamlModelNames(configPath: string): Map<string, string> {
  return readYamlModels(configPath).names
}

/** Ergebnis der Modellwahl: id = an den Server senden; fallbackFrom = eingestellte ID, die der Server nicht kennt. */
export interface ModelChoice {
  id: string
  fallbackFrom?: string
  /** Name laut Server, nur beim Ersatz-Modell (fuer die Meldung). */
  name?: string
}

/**
 * Welle 15 Punkt 8 (Plattform-Neutralitaet): Kennt der Server die eingestellte Modell-ID nicht (/v1/models), das vorhandene
 * Modell nehmen. Reihenfolge: exakt -> Alias/unlisted laut llama-swap.yaml (llama-swap nimmt sie an, listet sie aber nicht)
 * -> gleiche ID bis auf Gross/Klein -> geladenes Modell (/running) -> einziges Modell -> erstes der Liste.
 * Leere Liste = nichts bekannt -> eingestellte ID unveraendert (der Request meldet dann den echten Fehler).
 */
export function pickAvailableModel(wanted: string, models: ModelInfo[], known: { aliases?: Map<string, string>; ids?: Set<string> } = {}): ModelChoice {
  const w = wanted.trim()
  if (!models.length) return { id: wanted }
  if (w && models.some((m) => m.id === w)) return { id: w }
  if (w && (known.aliases?.has(w) || known.ids?.has(w))) return { id: w }
  const pick = (id: string): ModelChoice => (id === wanted ? { id } : { id, fallbackFrom: wanted })
  const ci = w ? models.find((m) => m.id.toLowerCase() === w.toLowerCase()) : undefined
  if (ci) return pick(ci.id)
  const loaded = models.find((m) => m.loaded)
  if (loaded) return pick(loaded.id)
  return pick(models[0].id)
}

/** Geladene Modelle laut llama-swap GET /running ({ running: [{ model, state }] }). Fehler -> leeres Set. */
export async function fetchRunning(cfg: ModelConfig): Promise<Set<string>> {
  try {
    const j = await getJson<{ running?: { model?: string; state?: string }[] }>(`${base(cfg)}/running`, cfg.apiKey, TIMEOUT_MS)
    const set = new Set<string>()
    for (const r of j.running ?? []) if (r.model && (!r.state || /ready|running|starting|loading/i.test(r.state))) set.add(r.model)
    return set
  } catch {
    return new Set()
  }
}

/**
 * Welle 13b: Ist das Modell geladen? GET /running (llama-swap). 'loading' = nicht (oder noch nicht fertig) geladen - der naechste
 * Request laedt es erst (bis ~60 s); 'unknown' = kein llama-swap/Fehler (dann nichts anzeigen).
 */
export async function modelLoadState(cfg: ModelConfig, timeoutMs = 1500): Promise<'loaded' | 'loading' | 'unknown'> {
  let j: { running?: { model?: string; state?: string }[] }
  try {
    j = await getJson<{ running?: { model?: string; state?: string }[] }>(`${base(cfg)}/running`, cfg.apiKey, timeoutMs)
  } catch {
    return 'unknown'
  }
  if (!Array.isArray(j?.running)) return 'unknown'
  const entry = j.running.find((r) => r.model === cfg.model)
  if (!entry) return 'loading'
  return !entry.state || /ready|running/i.test(entry.state) ? 'loaded' : 'loading'
}

export interface ModelsDeps {
  model: ModelConfig
  configPath: string
  /** „Server bei Bedarf starten“ ist an (nur fuer den Satz, wenn er nicht laeuft) */
  autoStart?: boolean
}

/** Welle 81: Denkstufen und Namen fuer den Rest von Forge bereitstellen - auch unter den Zweitnamen (aliases) aus der llama-swap-Konfiguration. */
function listeMerken(baseUrl: string, c: { models: ModelInfo[]; aliases?: Map<string, string> }): void {
  const zweit = [...(c.aliases ?? [])].flatMap(([id, von]) => c.models.filter((m) => m.id === von).map((m) => ({ ...m, id })))
  setModellListe(baseUrl, [...zweit, ...c.models])
}

export async function getModelsInfo(deps: ModelsDeps, refresh = false, now = Date.now()): Promise<ModelsInfo> {
  const key = `${deps.model.baseUrl}|${deps.model.apiKey}`
  if (!refresh && cache && cache.key === key && now - cache.fetchedAt < CACHE_MS) {
    listeMerken(deps.model.baseUrl, cache)
    return withFallback({ status: 'ok', models: cache.models, current: deps.model.model, fromCache: true, fetchedAt: cache.fetchedAt }, cache)
  }
  try {
    const j = await getJson<{ data?: { id: string; name?: string; meta?: unknown }[] }>(`${base(deps.model)}/v1/models`, deps.model.apiKey, TIMEOUT_MS)
    const yaml = readYamlModels(deps.configPath)
    const names = yaml.names
    const running = await fetchRunning(deps.model)
    const models: ModelInfo[] = (j.data ?? [])
      .filter((m) => typeof m?.id === 'string' && m.id)
      .map((m) => {
        const name = (typeof m.name === 'string' && m.name) || names.get(m.id)
        const mi: ModelInfo = { id: m.id, loaded: running.has(m.id) }
        if (name) mi.name = name
        const denken = leseDenkstufen(m) // Welle 81: Denkstufen aus der Modell-Liste
        if (denken) mi.denken = denken
        return mi
      })
    cache = { models, fetchedAt: now, key, aliases: yaml.aliases, ids: yaml.ids }
    listeMerken(deps.model.baseUrl, cache)
    return withFallback({ status: 'ok', models, current: deps.model.model, fromCache: false, fetchedAt: now }, cache)
  } catch (e) {
    const error = toForgeError(e, deps.model.baseUrl, deps.autoStart)
    const stale = cache && cache.key === key ? cache : null
    return { status: 'error', models: stale?.models ?? [], current: deps.model.model, fromCache: !!stale, fetchedAt: stale?.fetchedAt ?? null, error }
  }
}

/** Welle 15 Punkt 8: Hinweis, wenn die eingestellte Modell-ID auf dem Server fehlt (fallback = was Forge stattdessen sendet). */
function withFallback(info: ModelsInfo, c: Cache): ModelsInfo {
  const ch = pickAvailableModel(info.current, info.models, { aliases: c.aliases, ids: c.ids })
  return ch.fallbackFrom !== undefined ? { ...info, fallback: { wanted: ch.fallbackFrom, used: ch.id } } : info
}

/**
 * Welle 15 Punkt 8: Modell-ID fuer Auftrag, Vorwaermen, Zusammenfassen und Lernen. Fehlt die gewuenschte ID in /v1/models,
 * wird die Liste einmal frisch geholt (vielleicht gerade hinzugefuegt) und dann das vorhandene Modell genommen.
 * Wirft nie: Server nicht erreichbar -> gewuenschte ID unveraendert (der Request meldet den echten Fehler).
 */
export async function resolveModelId(deps: ModelsDeps, wanted: string = deps.model.model): Promise<ModelChoice> {
  try {
    const d = { ...deps, model: { ...deps.model, model: wanted } }
    let info = await getModelsInfo(d)
    if (info.status === 'ok' && info.fallback && info.fromCache) info = await getModelsInfo(d, true)
    if (info.status !== 'ok' || !info.fallback) return { id: wanted }
    const name = info.models.find((m) => m.id === info.fallback!.used)?.name
    return { id: info.fallback.used, fallbackFrom: info.fallback.wanted, ...(name ? { name } : {}) }
  } catch {
    return { id: wanted }
  }
}

/**
 * Welle 15 Punkt 8: Kontextfenster mit Quelle (Einstellungen → Verbindung → "Verbindung testen") - n_ctx vom Server
 * (/upstream/<modell>/props, /props), sonst die Einstellung, sonst (Welle 16) das zuletzt gemessene n_ctx, sonst
 * DEFAULT_CONTEXT_WINDOW als Schaetzung ("geschätzt"). mem fehlt = ohne Merken.
 */
export async function probeWindow(model: ModelConfig, timeoutMs = 4000, mem?: WindowMemory): Promise<{ contextWindow: number; source: ContextWindowSource }> {
  try {
    const n = await probeContextWindowStrict(model, timeoutMs)
    if (n > 0) {
      try { mem?.set(model.model, n) } catch { /* nur Komfort */ }
      return { contextWindow: n, source: 'server' }
    }
  } catch { /* Rueckfall */ }
  return fallbackWindow(model, mem)
}

/** Welle 16: gemerktes n_ctx je Plattform+Modell (main/engine-info.ts). */
export interface WindowMemory { get(model: string): number; set(model: string, nCtx: number): void }

/** Welle 16: Rueckfall ohne Server-Antwort - Einstellung, sonst zuletzt gemessen ("zuletzt gemessen"), sonst DEFAULT ("geschätzt"). */
export function fallbackWindow(model: ModelConfig, mem?: WindowMemory): { contextWindow: number; source: ContextWindowSource } {
  if (model.contextWindow > 0) return { contextWindow: model.contextWindow, source: 'settings' }
  let r = 0
  try { r = mem?.get(model.model) ?? 0 } catch { r = 0 }
  return r > 0 ? { contextWindow: r, source: 'remembered' } : { contextWindow: DEFAULT_CONTEXT_WINDOW, source: 'estimated' }
}
