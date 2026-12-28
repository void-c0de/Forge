// KV-Cache-Anzeige (Kontext-Ring, Kontext-Dialog, Wartezeile "Verarbeitet Kontext"): einheitliche Texte.
import type { CachePrediction, CacheRound, ContextStats } from '../../../core/types'

const num = (n: number): string => Math.round(n).toLocaleString('de-DE')
const sec = (ms: number): string => `${(ms / 1000).toFixed(1).replace('.', ',')} s`

/** "Cache 98 % · 412 neu (1,2 s)" fuer die letzte gemessene Runde; null = Server liefert keine Messwerte. */
export function cacheLine(st: Pick<ContextStats, 'cacheHitPct' | 'promptEvalTokens' | 'promptEvalMs'> | CacheRound | null | undefined): string | null {
  if (!st || typeof st.cacheHitPct !== 'number' || typeof st.promptEvalTokens !== 'number') return null
  return `Cache ${st.cacheHitPct} % · ${num(st.promptEvalTokens)} neu${st.promptEvalMs ? ` (${sec(st.promptEvalMs)})` : ''}`
}

/** Prognose vor dem Request: "Cache ~98 % · ~412 neu". */
export function pendingLine(p: CachePrediction | null | undefined): string | null {
  if (!p) return null
  const all = p.reuseTokensEst + p.newTokensEst
  const pct = all > 0 ? Math.round((p.reuseTokensEst / all) * 100) : 0
  return `Cache ~${pct} % · ~${num(p.newTokensEst)} neu`
}

/** Durchschnittliche Cache-Quote der Liste (gewichtet nach Tokens), null = leer. */
export function avgHitPct(rounds: CacheRound[] | undefined): number | null {
  if (!rounds?.length) return null
  let c = 0
  let all = 0
  for (const r of rounds) {
    c += r.cacheTokens
    all += r.cacheTokens + r.promptEvalTokens
  }
  return all > 0 ? Math.round((c / all) * 100) : null
}

export function roundTime(at: number): string {
  return new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** Einordnung eines Fehltreffer-Grunds fuer Einsteiger (nur Hinweis - Forge aendert nie llama-swap/YAML/Server-Flags). */
export function missHint(reason: string): string | null {
  if (/^Forge-Zwischenaufruf/.test(reason)) return 'Einmalig: Forge hat den einzigen Cache-Platz kurz selbst anders belegt. Ab der nächsten Nachricht greift der Cache wieder – nichts einzustellen.'
  if (/^Engine hat den Cache verworfen/.test(reason)) return 'Forge hat den Verlauf nicht verändert und nichts dazwischen geschickt. Server-Einstellungen bitte nicht ändern – meist nutzt ein anderes Programm dasselbe Modell oder es war kurz entladen.'
  if (/^Chat-Vorlage hat/.test(reason)) return 'Einmalig: eine neue Nachricht nach Werkzeugschritten (z. B. neue Chat-Nachricht oder Steuern) lässt die Chat-Vorlage die Denkblöcke der vorigen Schritte weg. Ab der nächsten Runde greift der Cache wieder – nichts einzustellen.'
  if (/^Modell neu geladen/.test(reason)) return 'Das Modell war entladen und wurde neu geladen – der Cache war deshalb leer.'
  return null
}

export { num as fmtNum, sec as fmtSec }
