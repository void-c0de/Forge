// Welle 27 Teil D (Punkte 17, 18, 20): Engine-Werte LESEN statt raten - nur lesend, nie Server-Flags aendern.
// - GET /running (llama-swap): Feld cmd des geladenen Modells -> --cache-ram, --ctx-checkpoints, --checkpoint-min-step, --parallel,
//   --slot-save-path (+ -c, --ttl). Fehlt cmd (aeltere llama-swap), bleibt alles "unbekannt".
// - GET /upstream/<modell>/props (bzw. /props): Architektur-Hinweis, falls der Server ihn meldet.
// - RAM-Cache-Passung: wie viele Tokens (Hauptverlauf + Nebenaufruf) der RAM-Prompt-Cache halten kann, lernt Forge aus den Messwerten
//   (cache_n nach einem Nebenaufruf). Keine festen MiB/Token-Zahlen, keine Plattform-Annahme.
// - Template-Selbsttest (POST apply-template, ohne GPU) und Slot sichern/laden (nur mit --slot-save-path).
// Bewusst ohne Electron (mit dem Mock-Server testbar). Fehler: nie werfen (ausser ausdruecklich genannt).
import type { ModelConfig } from '../types'
import { familyEffortLevels, type ModelFamily } from './model-caps'
import { denkbild, VORLAGE_MAX_ZEICHEN, type Denkbild, type ListenStufen, type ModellProfil } from './modell-profil'

export interface EngineInfo {
  /** --cache-ram in MiB (0 = aus; fehlt = nicht gesetzt bzw. unbekannt). */
  cacheRamMiB?: number
  ctxCheckpoints?: number
  checkpointMinStep?: number
  parallel?: number
  slotSavePath?: string
  ctxSize?: number
  /** llama-swap ttl in Sekunden (Entladen nach Leerlauf), falls /running ihn meldet. */
  ttlSec?: number
  /** Architektur laut /props (z. B. "qwen35"), falls gemeldet. */
  arch?: string
  /** Welle 31: Bildverstaendnis laut /props (modalities.vision) bzw. --mmproj im Startbefehl. undefined = unbekannt. */
  vision?: boolean
  /** Welle 32: Template rendert den Denktext frueherer Antworten (/props chat_template_caps.supports_preserve_reasoning). undefined = unbekannt. */
  preserveReasoning?: boolean
  /** Welle 70: Engine ist Strata (Startbefehl "python strata.py serve"), nicht llama.cpp. fehlt = nein bzw. unbekannt. */
  strata?: boolean
  /** Modell laut /running geladen (false = entladen bzw. laedt gerade - der Cache ist dann leer). undefined = unbekannt. */
  loaded?: boolean
  /** Rohzeile cmd war vorhanden (sonst sind die Flag-Werte nur "nicht gemeldet"). */
  cmdKnown: boolean
  /** Welle 78: Modell-ID, zu der diese Werte gehoeren (ein Server kann mehrere Modelle laden). */
  modell?: string
  /** Welle 78: sicher llama-server (Startbefehl oder build_info) - nur dort heisst Denk-Budget 0 "gar nicht nachdenken". */
  llama?: boolean
  /** Welle 88: Stand des Servers laut /props build_info (kurze Kennung, z. B. "b6123-abc") - fuer den Lauf-Eintrag. */
  bau?: string
  /** Welle 78: Chat-Vorlage des Modells (/props chat_template), Grundlage des Modell-Profils. */
  vorlage?: string
  /** Welle 91: Wert von --spec-type im Startbefehl (z. B. "draft-mtp" = eingebaute Vorhersage-Stufe des Modells). fehlt = nicht angegeben. */
  specType?: string
  /** Welle 91: Genauigkeit des Server-Zwischenspeichers laut Startbefehl (--cache-type-k/-ctk, --cache-type-v/-ctv; z. B. "q8_0").
   *  fehlt = nicht angegeben (llama-server rechnet dann mit f16). */
  cacheTypK?: string
  cacheTypV?: string
  /** Welle 78: Vorgaben des Servers fuers Antworten (/props default_generation_settings.params) - nur Anzeige, Forge schickt nichts davon. */
  sampling?: Record<string, number>
  at: number
}

const num = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** Kommandozeile in Woerter (einfache Anfuehrungszeichen-Behandlung, Zeilenfortsetzung mit \ bzw. ^). */
function words(cmd: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  for (const m of cmd.replace(/\\\r?\n|\^\r?\n/g, ' ').matchAll(re)) out.push(m[1] ?? m[2] ?? m[3] ?? '')
  return out
}

/** Welle 70: Startbefehl der Engine Strata ("…/strata.py serve …" bzw. "strata serve …")? */
export function isStrataCmd(cmd: string): boolean {
  const w = words(cmd ?? '')
  return w.some((t, i) => /(^|[\\/])strata(\.py|\.exe|\.cmd)?$/i.test(t) && w[i + 1] === 'serve')
}

/** Flag-Werte aus der llama-server-Kommandozeile (cmd aus GET /running). Unbekannte Flags werden ignoriert. */
export function parseEngineCmd(cmd: string): Omit<EngineInfo, 'at' | 'loaded' | 'arch' | 'cmdKnown' | 'vision' | 'preserveReasoning'> & { mmproj?: boolean } {
  const w = words(cmd ?? '')
  const val = (...names: string[]): string | undefined => {
    for (let i = 0; i < w.length; i++) {
      const t = w[i]!
      for (const n of names) {
        if (t === n) return w[i + 1]
        if (t.startsWith(n + '=')) return t.slice(n.length + 1)
      }
    }
    return undefined
  }
  const out: Omit<EngineInfo, 'at' | 'loaded' | 'arch' | 'cmdKnown' | 'vision' | 'preserveReasoning'> & { mmproj?: boolean } = {}
  // Welle 31: Bild-Projektor geladen (llama.cpp --mmproj/-mm bzw. --mmproj-url/-mmu) -> Modell versteht Bilder
  if (w.some((t) => /^(--mmproj(-url)?|-mmu?)(=|$)/.test(t)) && !w.includes('--no-mmproj')) out.mmproj = true
  const cr = num(val('--cache-ram', '-cram'))
  if (cr !== undefined) out.cacheRamMiB = cr
  const cc = num(val('--ctx-checkpoints', '--swa-checkpoints'))
  if (cc !== undefined) out.ctxCheckpoints = cc
  const ms = num(val('--checkpoint-min-step', '--ctx-checkpoint-min-step'))
  if (ms !== undefined) out.checkpointMinStep = ms
  const np = num(val('--parallel', '-np'))
  if (np !== undefined) out.parallel = np
  const sp = val('--slot-save-path')
  if (sp) out.slotSavePath = sp
  const c = num(val('--ctx-size', '-c'))
  if (c !== undefined) out.ctxSize = c
  // Welle 91: Text-Werte nur uebernehmen, wenn wirklich ein Wert folgt (nicht der naechste Schalter, nicht das Zeilenende)
  // Steht ein Schalter mehrfach da (llama-swap: Grundbefehl als Baustein, dahinter die Angaben des Modells), gilt bei llama-server
  // die letzte Angabe - also die letzte mit Wert lesen.
  const wort = (...names: string[]): string | undefined => {
    let out: string | undefined
    for (let i = 0; i < w.length; i++) {
      for (const n of names) {
        const roh = w[i] === n ? w[i + 1] : w[i]!.startsWith(n + '=') ? w[i]!.slice(n.length + 1) : undefined
        const v = roh?.trim().toLowerCase()
        if (v && !v.startsWith('-')) out = v.slice(0, 60)
      }
    }
    return out
  }
  const st = wort('--spec-type')
  if (st) out.specType = st
  const ctk = wort('--cache-type-k', '-ctk')
  if (ctk) out.cacheTypK = ctk
  const ctv = wort('--cache-type-v', '-ctv')
  if (ctv) out.cacheTypV = ctv
  return out
}

/** Welle 91: Ist die eingebaute Vorhersage-Stufe des Modells (MTP) laut Startbefehl eingeschaltet? Nur gelesen. undefined = nicht
 *  feststellbar (Startbefehl nicht gemeldet, andere Engine). 'an' sagt nichts darueber, ob die Modelldatei die Stufe enthaelt. */
export function mtpStand(e: Pick<EngineInfo, 'cmdKnown' | 'strata' | 'specType'> | undefined): 'an' | 'aus' | undefined {
  if (!e?.cmdKnown || e.strata) return undefined
  return (e.specType ?? '').split(',').some((t) => t.trim() === 'draft-mtp') ? 'an' : 'aus'
}

function base(cfg: Pick<ModelConfig, 'baseUrl'>): string {
  return cfg.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
}

async function getJson(url: string, apiKey: string, timeoutMs: number, signal?: AbortSignal): Promise<{ ok: true; data: unknown } | { ok: false; status?: number }> {
  const s = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: s })
    if (!res.ok) return { ok: false, status: res.status }
    return { ok: true, data: await res.json() }
  } catch {
    return { ok: false }
  }
}

/** Architektur-Hinweis aus einer props-Antwort (verschiedene Server-Staende), '' = nicht gemeldet. */
export function archFromProps(j: unknown): string {
  const o = (j ?? {}) as Record<string, unknown>
  const meta = (o.model_meta ?? o.metadata ?? {}) as Record<string, unknown>
  for (const v of [o['general.architecture'], o.architecture, o.arch, meta['general.architecture'], meta.arch]) {
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 40)
  }
  return ''
}

/** Welle 31: Bildverstaendnis aus einer props-Antwort (llama.cpp: modalities.vision). undefined = nicht gemeldet. */
export function visionFromProps(j: unknown): boolean | undefined {
  const m = ((j ?? {}) as { modalities?: unknown }).modalities
  if (m && typeof m === 'object' && typeof (m as { vision?: unknown }).vision === 'boolean') return (m as { vision: boolean }).vision
  return undefined
}

/** Welle 78: Vorlage aus einer props-Antwort. Hat das Modell eine eigene fuer Werkzeuge, gilt die (Forge schickt immer Werkzeuge mit). */
export function vorlageFromProps(j: unknown): string | undefined {
  const o = (j ?? {}) as { chat_template?: unknown; chat_template_tool_use?: unknown }
  const v = [o.chat_template_tool_use, o.chat_template].find((x) => typeof x === 'string' && x.trim()) as string | undefined
  return v && v.length <= VORLAGE_MAX_ZEICHEN ? v : undefined
}

const SAMPLING = ['temperature', 'top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty', 'frequency_penalty'] as const
export function samplingFromProps(j: unknown): Record<string, number> | undefined {
  const d = (j as { default_generation_settings?: { params?: unknown } } | null)?.default_generation_settings
  const p = (d?.params && typeof d.params === 'object' ? d.params : d ?? {}) as Record<string, unknown>
  const out: Record<string, number> = {}
  for (const k of SAMPLING) if (typeof p[k] === 'number' && Number.isFinite(p[k])) out[k] = Number((p[k] as number).toPrecision(4))
  return Object.keys(out).length ? out : undefined
}
/** Ein Satz fuer den Doktor, '' = der Server nennt keine Vorgaben. */
export function samplingText(s: Record<string, number> | undefined): string {
  if (!s) return ''
  const name: Record<string, string> = { temperature: 'Zufall', repeat_penalty: 'Strafe für Wiederholungen', presence_penalty: 'Strafe für bekannte Wörter', frequency_penalty: 'Strafe für häufige Wörter' }
  const wirkt = (k: string, v: number): boolean => (k === 'repeat_penalty' ? v !== 1 : /_penalty$/.test(k) ? v !== 0 : true)
  const teile = SAMPLING.filter((k) => s[k] !== undefined && wirkt(k, s[k]!)).map((k) => `${name[k] ?? k} ${String(s[k]).replace('.', ',')}`)
  return teile.length ? `Vorgaben des Modells laut Server: ${teile.join(', ')}` : ''
}

/** Welle 32: Rendert das Chat-Template den Denktext frueherer Antworten? (llama.cpp: chat_template_caps.supports_preserve_reasoning)
 *  undefined = nicht gemeldet. */
export function preserveReasoningFromProps(j: unknown): boolean | undefined {
  const caps = ((j ?? {}) as { chat_template_caps?: unknown }).chat_template_caps
  const v = caps && typeof caps === 'object' ? (caps as { supports_preserve_reasoning?: unknown }).supports_preserve_reasoning : undefined
  return typeof v === 'boolean' ? v : undefined
}

/**
 * Welle 32 / Welle 35: Denktext im Verlauf mitschicken? Einstellung on/off direkt; auto = bei jeder Modellfamilie an, sobald das
 * Chat-Template des Servers ihn rendert (/props supports_preserve_reasoning = true). Meldet der Server false, bleibt es aus; undefined =
 * noch unbekannt (Standard beim Senden: aus, Body bleibt byte-gleich wie bisher).
 */
export function keepReasoningFor(setting: 'auto' | 'on' | 'off' | undefined, _family: ModelFamily, engine: Pick<EngineInfo, 'preserveReasoning'> | undefined): boolean | undefined {
  if (setting === 'on') return true
  if (setting === 'off') return false
  return engine?.preserveReasoning
}

/** Welle 72: Umgang der Chat-Vorlage mit altem Denktext laut Selbsttest. undefined = unauffaellig bzw. nicht pruefbar. */
export function thinkingWireOf(t: Pick<TemplateTest, 'appendReasoning' | 'preserveHelps'> | undefined): 'preserve' | 'drops' | undefined {
  if (t?.appendReasoning !== false) return undefined
  return t.preserveHelps ? 'preserve' : 'drops'
}

/** Welle 31: Versteht das Modell Bilder? Einstellung on/off hat Vorrang, auto = Server (/props bzw. --mmproj). */
export function visionCapable(setting: 'auto' | 'on' | 'off' | undefined, engine: Pick<EngineInfo, 'vision'> | undefined): boolean {
  if (setting === 'on') return true
  if (setting === 'off') return false
  return engine?.vision === true
}

/** Engine-Werte vom Server lesen (GET /running + props). null = Server nicht erreichbar. */
export async function fetchEngineInfo(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, o: { timeoutMs?: number; signal?: AbortSignal; now?: () => number } = {}): Promise<EngineInfo | null> {
  const t = o.timeoutMs ?? 2500
  const runRes = await getJson(`${base(cfg)}/running`, cfg.apiKey, t, o.signal)
  // Welle 35: Netzwerk-/Verbindungsfehler schon bei /running -> Port antwortet gar nicht (unter Windows kostet jeder tote lokale
  // Connect ~2 s SYN-Retry; dann nicht noch /upstream/.../props und /props nacheinander abwarten). Nur bei HTTP-Antwort (z. B. 404
  // eines reinen llama-server ohne llama-swap) weiter /props abfragen.
  if (!runRes.ok && runRes.status === undefined) return null
  const running = runRes.ok ? runRes.data : null
  const info: EngineInfo = { cmdKnown: false, modell: cfg.model, at: (o.now ?? Date.now)() }
  const list = (running as { running?: unknown } | null)?.running
  if (Array.isArray(list)) {
    const e = list.find((r) => (r as { model?: unknown })?.model === cfg.model) as { state?: unknown; cmd?: unknown; ttl?: unknown } | undefined
    info.loaded = !!e && (typeof e.state !== 'string' || /ready|running/i.test(e.state))
    if (e && typeof e.cmd === 'string' && e.cmd.trim()) {
      const { mmproj, ...flags } = parseEngineCmd(e.cmd)
      Object.assign(info, flags)
      info.vision = mmproj === true
      if (isStrataCmd(e.cmd)) info.strata = true
      else if (/llama-server/i.test(e.cmd)) info.llama = true
      info.cmdKnown = true
    }
    if (e && typeof e.ttl === 'number' && e.ttl > 0) info.ttlSec = e.ttl
  }
  // Nur bei geladenem Modell (bzw. ohne llama-swap): /upstream/<modell>/props wuerde das Modell sonst laden (Grafikspeicher)
  for (const url of info.loaded === false ? [] : [`${base(cfg)}/upstream/${encodeURIComponent(cfg.model)}/props`, `${base(cfg)}/props`]) {
    const prRes = await getJson(url, cfg.apiKey, t, o.signal)
    if (!prRes.ok) {
      if (prRes.status === undefined) break
      continue
    }
    const j = prRes.data
    const a = archFromProps(j)
    if (a) info.arch = a
    const v = visionFromProps(j) // Welle 31: /props weiss es genauer als der Startbefehl
    if (v !== undefined) info.vision = v
    const pr = preserveReasoningFromProps(j) // Welle 32
    if (pr !== undefined) info.preserveReasoning = pr
    const vorlage = vorlageFromProps(j)
    if (vorlage) info.vorlage = vorlage
    const sampling = samplingFromProps(j)
    if (sampling) info.sampling = sampling
    const bau = (j as { build_info?: unknown } | null)?.build_info
    if (typeof bau === 'string' && bau.trim()) info.bau = bau.trim().slice(0, 40)
    if (typeof bau === 'string' && /^strata\b/i.test(bau)) { info.strata = true; delete info.llama }
    else if (typeof bau === 'string' && /^b\d+/.test(bau)) info.llama = true
    break
  }
  if (running === null && info.arch === undefined && info.vision === undefined && info.preserveReasoning === undefined && info.vorlage === undefined) return null
  return info
}

/** Welle 91: Standard von llama-server, wenn --cache-type-k/-v fehlen. */
export const LLAMA_CACHE_TYP_STANDARD = 'f16'
/** Welle 91: Genauigkeit des Server-Zwischenspeichers als Anzeigetext; grob = eine der beiden Angaben ist eine 4-Bit-Stufe (q4_0, q4_1,
 *  iq4_nl). Nur gelesen. undefined = nicht feststellbar (Startbefehl nicht gemeldet, andere Engine). */
export function cacheGenauigkeit(e: Pick<EngineInfo, 'cmdKnown' | 'strata' | 'cacheTypK' | 'cacheTypV'> | undefined): { text: string; grob: boolean } | undefined {
  if (!e?.cmdKnown || e.strata) return undefined
  const { cacheTypK: k, cacheTypV: v } = e
  if (!k && !v) return { text: `volle Genauigkeit (im Startbefehl nichts angegeben, llama-server rechnet dann mit ${LLAMA_CACHE_TYP_STANDARD})`, grob: false }
  const std = `${LLAMA_CACHE_TYP_STANDARD} (Standard)`
  return { text: k === v ? k! : `Schlüssel ${k ?? std}, Werte ${v ?? std}`, grob: [k, v].some((t) => /q4/.test(t ?? '')) }
}

// ---- Register (je Server = ein Cache-Platz) ----
const engines = new Map<string, EngineInfo>()
export function setEngineInfo(server: string, e: EngineInfo): void {
  engines.set(server, e)
}
export function engineInfoFor(server: string): EngineInfo | undefined {
  return engines.get(server)
}

// ---- Punkt 17: RAM-Cache-Passung aus Messungen ----
/** fitMax = groesste Summe (Hauptverlauf + Nebenaufruf) in Tokens, die nach einem Nebenaufruf wiederhergestellt wurde;
 *  failMin = kleinste Summe, bei der der Hauptverlauf verdraengt war. */
export interface RamFit {
  fitMax?: number
  failMin?: number
  /** --cache-ram, fuer den die Werte gelten (aendert er sich, gelten sie nicht mehr). */
  cacheRamMiB?: number
}
export type RamVerdict = 'fits' | 'evicts' | 'unknown'

const fits = new Map<string, RamFit>()
let fitListener: ((server: string, f: RamFit) => void) | null = null
/** Gelernte Werte von aussen setzen (Main: engine-info.json beim Start) bzw. Aenderungen melden lassen. */
export function setRamFit(server: string, f: RamFit): void {
  fits.set(server, { ...f })
}
export function ramFitFor(server: string): RamFit | undefined {
  return fits.get(server)
}
export function onRamFitLearned(cb: ((server: string, f: RamFit) => void) | null): void {
  fitListener = cb
}
export function resetEngineRegistry(): void {
  engines.clear()
  fits.clear()
  profile.clear()
  listen.clear()
}

// ---- Welle 78: Modell-Profile (je Server und Modell-ID) ----
const profile = new Map<string, ModellProfil>()
const profilKey = (cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): string => `${base(cfg)}|${cfg.model}`
export function setModellProfil(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>, p: ModellProfil | null): void {
  if (p) profile.set(profilKey(cfg), p)
  else profile.delete(profilKey(cfg))
}
/** Was dieses Modell kann; undefined = noch nicht vom Server gelesen. */
export function modellProfilOf(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): ModellProfil | undefined {
  return profile.get(profilKey(cfg))
}
// ---- Welle 81: Denkstufen aus der Modell-Liste (je Server und Modell-ID) ----
const listen = new Map<string, { name?: string; denken?: ListenStufen }>()
/** Die ganze Liste eines Servers uebernehmen; was nicht mehr darin steht, gilt nicht mehr. */
export function setModellListe(baseUrl: string, modelle: readonly { id: string; name?: string; denken?: ListenStufen }[]): void {
  for (const k of [...listen.keys()]) if (k.startsWith(`${base({ baseUrl })}|`)) listen.delete(k)
  for (const m of modelle) if (m.denken || m.name) listen.set(profilKey({ baseUrl, model: m.id }), { ...(m.name ? { name: m.name } : {}), ...(m.denken ? { denken: m.denken } : {}) })
}
/** Welche Denkstufen dieses Modell hat: Liste vor Vorlage. undefined = noch nichts bekannt. */
export function denkbildOf(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): Denkbild | undefined {
  const p = modellProfilOf(cfg), e = engineOf(cfg)
  return denkbild(p, listen.get(profilKey(cfg))?.denken, e?.strata || e?.llama ? e.strata === true : p?.strata === true)
}
/** Nennt die Modell-Liste die Stufen dieses Modells? */
export function stufenAusListe(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): boolean {
  return !!listen.get(profilKey(cfg))?.denken?.stufen
}
/** So nennt der Server dieses Modell, sonst seine ID. */
export function modellNameOf(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): string {
  return listen.get(profilKey(cfg))?.name ?? cfg.model
}
/** Zuletzt gelesene Werte, aber nur, wenn sie zu DIESEM Modell gehoeren: hinter llama-swap laufen Modelle mit verschiedenen Engines. */
export function engineOf(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): EngineInfo | undefined {
  const e = engines.get(base(cfg))
  return e?.modell === undefined || e.modell === cfg.model ? e : undefined
}
/** Architektur dieses Modells: laut Server, sonst die gemerkte. */
export function archFor(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>): string | undefined {
  return engineOf(cfg)?.arch ?? modellProfilOf(cfg)?.arch
}
/** Heisst Denk-Budget 0 bei diesem Modell "gar nicht nachdenken"? (llama-server ja, Strata: "keine Grenze", sonst unbekannt = nein)
 *  gemerkt = auch glauben, was beim letzten Mal galt (Menue: das Modell ist gerade nicht geladen). */
export function nullIstAus(cfg: Pick<ModelConfig, 'baseUrl' | 'model'>, gemerkt = false): boolean {
  const e = engineOf(cfg)
  if (e?.llama || e?.strata) return !e.strata
  return gemerkt && modellProfilOf(cfg)?.llama === true
}

/** Messung verbuchen: total Tokens (Hauptverlauf + Nebenaufruf), fit = Hauptverlauf kam aus dem RAM-Cache zurueck. */
export function learnRamFit(server: string, total: number, fit: boolean, cacheRamMiB?: number): RamFit {
  let f = fits.get(server) ?? {}
  if (cacheRamMiB !== undefined && f.cacheRamMiB !== undefined && f.cacheRamMiB !== cacheRamMiB) f = {} // anderes --cache-ram: neu lernen
  const n = { ...f, ...(cacheRamMiB !== undefined ? { cacheRamMiB } : {}) }
  const t = Math.round(total)
  if (fit) {
    n.fitMax = Math.max(n.fitMax ?? 0, t)
    if (n.failMin !== undefined && n.failMin <= n.fitMax) delete n.failMin // widerspruechlich (z. B. Checkpoint-Abstand): neuere Messung zaehlt
  } else {
    n.failMin = Math.min(n.failMin ?? Infinity, t)
    if (n.fitMax !== undefined && n.fitMax >= n.failMin) delete n.fitMax
  }
  fits.set(server, n)
  try { fitListener?.(server, { ...n }) } catch { /* nur Komfort */ }
  return n
}

/**
 * Welle 46b: llama-server legt den RAM-Prompt-Cache auch OHNE --cache-ram an - Standard 8192 MiB (llama.cpp common/arg.cpp
 * cache_ram_mib). Nur --cache-ram 0 schaltet ihn aus, -1 = ohne Grenze. Bisher galt "Flag fehlt" als "kein RAM-Cache" (falsch).
 */
export const LLAMA_CACHE_RAM_DEFAULT_MIB = 8192

/** Wirksamer --cache-ram in MiB: gesetzter Wert; fehlt das Flag bei bekanntem Startbefehl, der llama.cpp-Standard (8192, abschaltbar
 *  ueber assumeDefault = false, Einstellung agent.ramCacheDefault). undefined = unbekannt (Startbefehl nicht gemeldet). */
export function effectiveCacheRamMiB(engine: Pick<EngineInfo, 'cacheRamMiB' | 'cmdKnown' | 'strata'> | undefined, assumeDefault = true): number | undefined {
  if (engine?.cacheRamMiB !== undefined) return engine.cacheRamMiB
  // Welle 72: der Standard 8192 MiB gilt nur fuer llama-server. Strata meldet keinen RAM-Cache - also auch keinen annehmen.
  if (engine?.strata) return undefined
  return engine?.cmdKnown && assumeDefault ? LLAMA_CACHE_RAM_DEFAULT_MIB : undefined
}

/** Passt eine Summe in den RAM-Cache? Strata ohne gemeldeten RAM-Cache (Welle 72): nur eine echte Messung zaehlt, sonst verdraengt.
 *  --cache-ram 0 (bzw. ohne assumeDefault: Flag fehlt bei bekanntem cmd) -> verdraengt;
 *  sonst aus Messungen. */
export function ramVerdict(engine: EngineInfo | undefined, fit: RamFit | undefined, total: number, assumeDefault = true): RamVerdict {
  const ram = effectiveCacheRamMiB(engine, assumeDefault)
  if (engine?.strata && ram === undefined) return fit?.fitMax !== undefined && total <= fit.fitMax ? 'fits' : 'evicts'
  if (engine?.cmdKnown && !(ram !== undefined && ram !== 0)) return 'evicts'
  if (!fit) return 'unknown'
  if (fit.cacheRamMiB !== undefined && ram !== undefined && fit.cacheRamMiB !== ram) return 'unknown'
  if (fit.failMin !== undefined && total >= fit.failMin) return 'evicts'
  if (fit.fitMax !== undefined && total <= fit.fitMax) return 'fits'
  return 'unknown'
}

const gb = (mib: number): string => (mib >= 1024 ? `${(mib / 1024).toFixed(mib % 1024 ? 1 : 0).replace('.', ',')} GB` : `${mib} MiB`)
const kTok = (t: number): string => (t >= 1000 ? `${Math.round(t / 1000)}k` : String(Math.round(t)))
/** Lesbarer Zusatz zum Grund ("RAM-Cache 2 GB zu klein für 50k"). */
export function ramNote(engine: EngineInfo | undefined, verdict: RamVerdict, mainTokens: number, assumeDefault = true): string {
  const r = effectiveCacheRamMiB(engine, assumeDefault)
  const ram = r !== undefined && r > 0 ? r : undefined // -1 = ohne Grenze (keine Groesse nennen)
  // Welle 72: Strata meldet keinen RAM-Cache - keine erfundene Groesse und kein llama-server-Schalter nennen
  if (engine?.strata && r === undefined && verdict !== 'fits') return `Strata meldet keinen RAM-Cache – der Verlauf (${kTok(mainTokens)}) wird neu eingelesen`
  if (verdict === 'evicts') return ram ? `RAM-Cache ${gb(ram)} zu klein für ${kTok(mainTokens)}` : r !== undefined && r < 0 ? `RAM-Cache zu klein für ${kTok(mainTokens)}` : 'kein RAM-Cache (--cache-ram) – der Verlauf wird verdrängt'
  if (verdict === 'fits') return ram ? `aus dem RAM-Cache (${gb(ram)}) wiederhergestellt` : 'aus dem RAM-Cache wiederhergestellt'
  return ram ? `ob der RAM-Cache (${gb(ram)}) ${kTok(mainTokens)} hält, ist noch nicht gemessen` : 'RAM-Cache unbekannt'
}

/** Gelernte RAM-Cache-Passung lesbar ('' = noch nichts gemessen). */
export function ramFitText(f: RamFit | undefined): string {
  if (!f || (f.fitMax === undefined && f.failMin === undefined)) return ''
  const parts: string[] = []
  if (f.fitMax !== undefined) parts.push(`bis ~${kTok(f.fitMax)} Tokens (Verlauf + Nebenaufruf) kam der Verlauf aus dem RAM-Cache zurück`)
  if (f.failMin !== undefined) parts.push(`ab ~${kTok(f.failMin)} Tokens wurde er verdrängt`)
  return `RAM-Cache gemessen: ${parts.join(', ')}.`
}

/** Kurztext der Engine-Werte fuer Doktor und Kontext-Dialog. */
export function engineSummary(e: EngineInfo | undefined): string {
  if (!e) return 'Engine-Werte unbekannt (Server nicht erreichbar).'
  const parts: string[] = []
  if (e.arch) parts.push(`Architektur ${e.arch}`)
  if (e.vision !== undefined) parts.push(e.vision ? 'versteht Bilder' : 'ohne Bildverständnis')
  if (!e.cmdKnown) parts.push('Startbefehl nicht gemeldet (llama-swap /running ohne cmd)')
  else {
    if (e.strata && e.cacheRamMiB === undefined) parts.push('Strata (kein RAM-Cache gemeldet)') // Welle 72
    else parts.push(`--cache-ram ${e.cacheRamMiB !== undefined ? (e.cacheRamMiB < 0 ? 'ohne Grenze' : gb(e.cacheRamMiB)) : `nicht gesetzt (llama-server-Standard ${gb(LLAMA_CACHE_RAM_DEFAULT_MIB)})`}`)
    if (e.ctxCheckpoints !== undefined) parts.push(`--ctx-checkpoints ${e.ctxCheckpoints}`)
    if (e.checkpointMinStep !== undefined) parts.push(`--checkpoint-min-step ${e.checkpointMinStep}`)
    parts.push(`--parallel ${e.parallel ?? 1}`)
    parts.push(e.slotSavePath ? `--slot-save-path gesetzt` : 'kein --slot-save-path')
  }
  if (e.ttlSec) parts.push(`ttl ${e.ttlSec} s`)
  if (e.loaded === false) parts.push('Modell gerade nicht geladen')
  return parts.join(' · ')
}

// ---- Punkt 18: Template-Selbsttest (POST apply-template, rechnet nichts auf der GPU) ----
export interface TemplateTest {
  at: number
  model: string
  /** reasoning_effort aendert den Text weit vorne (vor dem Ende des Systemprompts) -> Stufe je Chat fest halten. */
  effortEarly: boolean | null
  /** Zeichenposition der ersten Abweichung zwischen den Stufen (-1 = keine). */
  effortDiffAt: number
  /** Runde N ist exaktes Praefix von Runde N+1 (ohne Denktext im Verlauf). */
  appendPrefix: boolean | null
  /** Welle 72: dasselbe MIT Denktext (reasoning_content) und einer neuen Benutzer-Nachricht danach - so laeuft es im echten Chat (Kritiker,
   *  Steuern, naechster Auftrag). false = die Vorlage wirft alten Denktext weg, der Server liest den letzten Auftrag jedes Mal neu. */
  appendReasoning?: boolean | null
  /** Welle 72: mit chat_template_kwargs.preserve_thinking=true bleibt der Denktext stehen (nur geprueft, wenn appendReasoning false ist). */
  preserveHelps?: boolean
  /** Welle 72: die Vorlage gibt mitgeschickten Denktext ueberhaupt aus (dann lohnt es sich, ihn mitzuschicken). */
  reasoningShown?: boolean
  /** Endpunkt fehlt (404) bzw. Fehler - Test uebersprungen. */
  skipped?: string
  /** Welle 31: gepruefte Stufen (die fuer die Familie wirklich gesendet werden) und Familie. */
  levels?: string[]
  family?: ModelFamily
  /** Welle 31: Stufen, die der Server mit 4xx abgelehnt hat (Befund, kein Absturz). */
  rejected?: string[]
}

/** Welle 78: dasselbe Ergebnis aus dem Modell-Profil (oertlich gerendert) - fuer Server ohne apply-template (Strata) und alle Modelle, deren
 *  Stufen der Selbsttest nicht kennt. */
export function testAusProfil(p: ModellProfil, model: string): TemplateTest {
  // Zeigt die Vorlage nie Denktext, kann sie auch keinen wegwerfen (dann liegt es an etwas anderem, das sagt schon appendPrefix)
  const appendReasoning = p.zeigtDenktext || p.anhaengenDenktext === null ? p.anhaengenDenktext : true
  return {
    at: 0, model, effortEarly: p.stufeVorne, effortDiffAt: -1, appendPrefix: p.anhaengen, appendReasoning,
    ...(p.preserveHilft !== undefined ? { preserveHelps: p.preserveHilft } : {}), reasoningShown: p.zeigtDenktext,
    ...(p.stufen.length ? { levels: p.stufen } : {})
  }
}

const firstDiff = (a: string, b: string): number => {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a.charCodeAt(i) !== b.charCodeAt(i)) return i
  return a.length === b.length ? -1 : n
}

/** Gerenderter Prompt; rejected = der Server lehnte die Anfrage mit 4xx ab (Welle 31: z. B. unbekannte Denkstufe). */
async function applyTemplateRaw(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, body: object, timeoutMs: number): Promise<{ prompt: string | null; rejected?: boolean }> {
  for (const url of [`${base(cfg)}/upstream/${encodeURIComponent(cfg.model)}/apply-template`, `${base(cfg)}/apply-template`]) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
      if (res.status === 404) continue
      if (!res.ok) return { prompt: null, ...(res.status >= 400 && res.status < 500 ? { rejected: true } : {}) }
      const j = (await res.json()) as { prompt?: unknown }
      return { prompt: typeof j.prompt === 'string' ? j.prompt : null }
    } catch {
      /* naechste URL */
    }
  }
  return { prompt: null }
}

/**
 * Template-Selbsttest mit erfundenen Nachrichten (keine Chatdaten): rendert dieselbe Unterhaltung mit allen drei Denkstufen und
 * Runde N gegen Runde N+1. 404/Fehler -> skipped (still).
 */
export async function runTemplateTest(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model' | 'wireFamily'>, tools: object[] = [], o: { timeoutMs?: number; now?: () => number } = {}): Promise<TemplateTest> {
  const t = o.timeoutMs ?? 5000
  const sys = 'Selbsttest von Forge. Du bist ein Testassistent.'
  const round1: object[] = [
    { role: 'system', content: sys },
    { role: 'user', content: 'Lies bitte die Datei beispiel.txt.' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_t1', type: 'function', function: { name: 'read_file', arguments: '{"path":"beispiel.txt"}' } }] },
    { role: 'tool', tool_call_id: 'call_t1', content: '1|Hallo Welt' }
  ]
  const round2: object[] = [
    ...round1,
    { role: 'assistant', content: 'Die Datei enthält „Hallo Welt“.' },
    { role: 'user', content: 'Danke, das reicht.' }
  ]
  const at = (o.now ?? Date.now)()
  // Welle 31: geprueft werden die Stufen, die fuer die Familie wirklich gesendet werden (Qwen 4: low/high/xhigh/none; "none" ohne
  // reasoning_effort in chat_template_kwargs - genau wie chatCompletion). Standard: low/medium/xhigh wie bisher.
  const family: ModelFamily = cfg.wireFamily === 'qwen4' ? 'qwen4' : 'default'
  const levels = familyEffortLevels(family)
  const body = (messages: object[], effort: string, preserve: boolean): object => {
    const kwargs = { ...(family === 'qwen4' && effort === 'none' ? {} : { reasoning_effort: effort }), ...(preserve ? { preserve_thinking: true } : {}) }
    return { messages, ...(tools.length ? { tools } : {}), add_generation_prompt: false, ...(Object.keys(kwargs).length ? { chat_template_kwargs: kwargs } : {}), reasoning_effort: effort }
  }
  const rejected: string[] = []
  const render = async (messages: object[], effort: string, preserve = false): Promise<string | null> => {
    const r = await applyTemplateRaw(cfg, body(messages, effort, preserve), t)
    if (r.rejected && !rejected.includes(effort)) rejected.push(effort)
    return r.prompt
  }
  const extra = (): Partial<TemplateTest> => (family === 'qwen4' ? { levels, family, ...(rejected.length ? { rejected: [...rejected] } : {}) } : rejected.length ? { rejected: [...rejected] } : {})
  const [first, ref, ...more] = levels as [string, string, ...string[]]
  const low = await render(round1, first)
  if (low === null) return { at, model: cfg.model, effortEarly: null, effortDiffAt: -1, appendPrefix: null, skipped: rejected.length ? `Stufe ${first} vom Server abgelehnt` : 'apply-template nicht verfügbar', ...extra() }
  const med = await render(round1, ref)
  const others: (string | null)[] = []
  for (const l of more) others.push(await render(round1, l))
  const r2 = await render(round2, ref)
  // Welle 72: mit Denktext in der Antwort und einer neuen Benutzer-Nachricht dahinter
  const think = (m: object, text: string): object => ((m as { role?: string }).role === 'assistant' ? { ...m, reasoning_content: text } : m)
  const r1t = round1.map((m) => think(m, 'Ich lese zuerst die Datei.'))
  const r2t = [...r1t, ...round2.slice(round1.length).map((m) => think(m, 'Der Inhalt ist klar.'))]
  let reasoningShown = false
  const appendsWith = async (preserve: boolean): Promise<boolean | null> => {
    const a = await render(r1t, ref, preserve)
    if (a?.includes('Ich lese zuerst die Datei.')) reasoningShown = true
    const b = a === null ? null : await render(r2t, ref, preserve)
    return a === null || b === null ? null : b.startsWith(a)
  }
  const appendReasoning = await appendsWith(false)
  const preserveHelps = appendReasoning === false ? (await appendsWith(true)) === true : undefined
  const diffs = [med, ...others].filter((x): x is string => x !== null).map((x) => firstDiff(low, x)).filter((d) => d >= 0)
  const diffAt = diffs.length ? Math.min(...diffs) : -1
  // "weit vorne" = vor dem Ende des Systemprompts im gerenderten Text (dort steht der ganze Verlauf dahinter)
  const sysEnd = low.indexOf(sys) >= 0 ? low.indexOf(sys) + sys.length : Math.floor(low.length / 2)
  return {
    at,
    model: cfg.model,
    effortEarly: med === null && others.every((x) => x === null) ? null : diffAt >= 0 && diffAt <= sysEnd,
    effortDiffAt: diffAt,
    appendPrefix: med === null || r2 === null ? null : r2.startsWith(med),
    appendReasoning,
    ...(preserveHelps !== undefined ? { preserveHelps } : {}),
    reasoningShown,
    ...extra()
  }
}

/** Kurztext des Selbsttests (Doktor, Kontext-Dialog). */
export function templateTestText(r: TemplateTest | undefined): string {
  if (!r) return 'Template-Selbsttest noch nicht gelaufen.'
  if (r.skipped) return `Template-Selbsttest übersprungen (${r.skipped}).`
  const e = r.effortEarly === null ? 'Denkstufe: nicht prüfbar' : r.effortEarly ? 'Denkstufe steht vorne im Prompt – Forge hält sie je Chat fest (ein Wechsel hieße: alles neu einlesen)' : 'Denkstufe ändert den Prompt-Anfang nicht'
  const a = r.appendReasoning === false && r.preserveHelps
    ? 'Anhängen verändert frühere Runden nicht, weil Forge die Vorlage bittet, den Denktext zu behalten (preserve_thinking)'
    : r.appendReasoning === false
      ? 'Achtung: Anhängen verändert frühere Runden – die Vorlage wirft alten Denktext bei jeder neuen Nachricht weg, der letzte Auftrag wird dann neu eingelesen'
      : r.appendPrefix === null ? 'Anhängen: nicht prüfbar' : r.appendPrefix ? 'Anhängen verändert frühere Runden nicht (Runde N ist Präfix von N+1)' : 'Achtung: Anhängen verändert frühere Runden (Runde N ist kein Präfix von N+1)'
  const lv = r.levels?.length ? ` Geprüfte Stufen: ${r.levels.join('/')}.` : ''
  const rj = r.rejected?.length ? ` Vom Server abgelehnt: ${r.rejected.map((x) => `Stufe ${x}`).join(', ')}.` : ''
  return `${e}. ${a}.${lv}${rj}`
}

const tests = new Map<string, TemplateTest>()
export function templateTestFor(key: string): TemplateTest | undefined {
  return tests.get(key)
}
export function setTemplateTest(key: string, r: TemplateTest): void {
  tests.set(key, r)
}

// ---- Punkt 20: Slot sichern/laden (nur mit --slot-save-path) ----
/** Eigener Dateiname je Sitzung (nur [a-z0-9-], Praefix forge-). */
export function slotFileName(sessionId: string): string {
  return `forge-${sessionId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60) || 'slot'}.bin`
}
export const OWN_SLOT_FILE = /^forge-[a-z0-9-]+\.bin$/

/** POST /upstream/<modell>/slots/0?action=save|restore {filename}. true = Server hat es angenommen. Wirft nie. */
export async function slotAction(cfg: Pick<ModelConfig, 'baseUrl' | 'apiKey' | 'model'>, action: 'save' | 'restore', filename: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<boolean> {
  if (!OWN_SLOT_FILE.test(filename)) return false
  const s = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? 120_000)]) : AbortSignal.timeout(o.timeoutMs ?? 120_000)
  for (const url of [`${base(cfg)}/upstream/${encodeURIComponent(cfg.model)}/slots/0?action=${action}`, `${base(cfg)}/slots/0?action=${action}`]) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ filename }), signal: s })
      if (res.status === 404) continue
      return res.ok
    } catch {
      if (o.signal?.aborted) return false
    }
  }
  return false
}

