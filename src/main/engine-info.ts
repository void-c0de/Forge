// Welle 16: zuletzt gemessene Kontextgroesse (n_ctx) je Plattform und Modell in <Datenordner>/engine-info.json.
// Antwortet der Server beim Kaltstart (~17 s unter Windows) noch nicht auf /props, rechnet Forge mit diesem Wert statt mit
// DEFAULT_CONTEXT_WINDOW (Anzeige "zuletzt gemessen"). Rueckfall: Server -> zuletzt gemessen -> DEFAULT_CONTEXT_WINDOW.
// Schluessel mit Plattform, weil der Datenordner zwischen Windows und Linux geteilt sein kann (Dual-Boot) und dort ein anderes
// n_ctx gilt. Bewusst OHNE Electron (mit Temp-Ordnern testbar). Fehler: nie werfen.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJson } from './datadir'
import type { RamFit } from '../core/llm/engine'
import { profilLesbar, type ModellProfil } from '../core/llm/modell-profil'

export const ENGINE_INFO_FILE = 'engine-info.json'

interface EngineInfoFile {
  contextWindows?: Record<string, { nCtx: number; at: string }>
  /** Welle 27 Punkt 17: gelernte RAM-Cache-Passung je Plattform und Modell (aus Messungen, keine festen Zahlen). */
  ramFits?: Record<string, RamFit & { at: string }>
  /** Welle 32: Template rendert den Denktext frueherer Antworten (/props chat_template_caps.supports_preserve_reasoning) - gemerkt,
   *  damit auch der erste Auftrag nach dem Entladen (props noch nicht lesbar) gleich entscheidet. */
  preserveReasoning?: Record<string, { value: boolean; at: string }>
  /** Welle 78: Modell-Profile (was die Chat-Vorlage beim Nachdenken kann) - damit schon die erste Anfrage nach einem Neustart stimmt. */
  profile?: Record<string, ModellProfil>
}

export const engineKey = (platform: string, model: string): string => `${platform}|${model}`

function read(dir: string): EngineInfoFile {
  try {
    const j = JSON.parse(readFileSync(join(dir, ENGINE_INFO_FILE), 'utf8')) as unknown
    return j && typeof j === 'object' ? (j as EngineInfoFile) : {}
  } catch {
    return {}
  }
}

/** Zuletzt gemessenes n_ctx fuer dieses Modell auf dieser Plattform; 0 = unbekannt. */
export function rememberedContextWindow(dir: string, model: string, platform: string = process.platform): number {
  if (!dir || !model) return 0
  const v = read(dir).contextWindows?.[engineKey(platform, model)]?.nCtx
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
}

/** Vom Server gemeldetes n_ctx merken (nur bei Aenderung schreiben). */
export function rememberContextWindow(dir: string, model: string, nCtx: number, platform: string = process.platform, now: () => Date = () => new Date()): void {
  try {
    if (!dir || !model || !(nCtx > 0) || !Number.isFinite(nCtx)) return
    const n = Math.floor(nCtx)
    const cur = read(dir)
    const key = engineKey(platform, model)
    if (cur.contextWindows?.[key]?.nCtx === n) return
    writeJson(join(dir, ENGINE_INFO_FILE), { ...cur, contextWindows: { ...(cur.contextWindows ?? {}), [key]: { nCtx: n, at: now().toISOString() } } })
  } catch {
    /* nur Komfort - ohne Datei gilt DEFAULT_CONTEXT_WINDOW */
  }
}

/** Welle 27 Punkt 17: gelernte RAM-Cache-Passung (undefined = noch nichts gemessen). */
export function rememberedRamFit(dir: string, model: string, platform: string = process.platform): RamFit | undefined {
  if (!dir || !model) return undefined
  const v = read(dir).ramFits?.[engineKey(platform, model)]
  if (!v || typeof v !== 'object') return undefined
  const out: RamFit = {}
  if (typeof v.fitMax === 'number' && v.fitMax > 0) out.fitMax = v.fitMax
  if (typeof v.failMin === 'number' && v.failMin > 0) out.failMin = v.failMin
  if (typeof v.cacheRamMiB === 'number' && v.cacheRamMiB >= 0) out.cacheRamMiB = v.cacheRamMiB
  return Object.keys(out).length ? out : undefined
}

export function rememberRamFit(dir: string, model: string, fit: RamFit, platform: string = process.platform, now: () => Date = () => new Date()): void {
  try {
    if (!dir || !model) return
    const cur = read(dir)
    const key = engineKey(platform, model)
    const old = cur.ramFits?.[key]
    if (old && old.fitMax === fit.fitMax && old.failMin === fit.failMin && old.cacheRamMiB === fit.cacheRamMiB) return
    writeJson(join(dir, ENGINE_INFO_FILE), { ...cur, ramFits: { ...(cur.ramFits ?? {}), [key]: { ...fit, at: now().toISOString() } } })
  } catch {
    /* nur Komfort */
  }
}

/** Welle 32: gemerkter Wert supports_preserve_reasoning (undefined = nie gemeldet). */
export function rememberedPreserveReasoning(dir: string, model: string, platform: string = process.platform): boolean | undefined {
  if (!dir || !model) return undefined
  const v = read(dir).preserveReasoning?.[engineKey(platform, model)]?.value
  return typeof v === 'boolean' ? v : undefined
}

export function rememberPreserveReasoning(dir: string, model: string, value: boolean, platform: string = process.platform, now: () => Date = () => new Date()): void {
  try {
    if (!dir || !model) return
    const cur = read(dir)
    const key = engineKey(platform, model)
    if (cur.preserveReasoning?.[key]?.value === value) return
    writeJson(join(dir, ENGINE_INFO_FILE), { ...cur, preserveReasoning: { ...(cur.preserveReasoning ?? {}), [key]: { value, at: now().toISOString() } } })
  } catch {
    /* nur Komfort */
  }
}

/** Welle 78: gemerktes Modell-Profil (undefined = nie gelesen oder aeltere Fassung). */
export function rememberedProfil(dir: string, model: string, platform: string = process.platform): ModellProfil | undefined {
  return dir && model ? profilLesbar(read(dir).profile?.[engineKey(platform, model)]) : undefined
}

/** null = vergessen (die Vorlage hat sich geaendert und die neue ist nicht lesbar). */
export function rememberProfil(dir: string, model: string, profil: ModellProfil | null, platform: string = process.platform): void {
  try {
    if (!dir || !model) return
    const cur = read(dir)
    const key = engineKey(platform, model)
    const { [key]: alt, ...rest } = cur.profile ?? {}
    if (JSON.stringify(alt ?? null) === JSON.stringify(profil)) return
    writeJson(join(dir, ENGINE_INFO_FILE), { ...cur, profile: profil ? { ...rest, [key]: profil } : rest })
  } catch {
    /* nur Komfort */
  }
}

/** Kleines Objekt fuer Agent/IPC: an einen Datenordner gebunden. */
export function engineMemory(dir: () => string): { get(model: string): number; set(model: string, nCtx: number): void } {
  return {
    get: (model) => { try { return rememberedContextWindow(dir(), model) } catch { return 0 } },
    set: (model, nCtx) => { try { rememberContextWindow(dir(), model, nCtx) } catch { /* egal */ } }
  }
}
