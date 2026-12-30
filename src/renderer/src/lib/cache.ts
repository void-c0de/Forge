// KV-Cache-Anzeige (Kontext-Ring, Kontext-Dialog, Wartezeile "Verarbeitet Kontext"): einheitliche Texte.
import type { CachePrediction, CacheRound, ContextStats } from '../../../core/types'
import { grundInWorten, nennenswert } from '../../../core/analyse'
import { tausend } from './tausend'

const num = (n: number): string => Math.round(n).toLocaleString('de-DE')
const sec = (ms: number): string => `${(ms / 1000).toFixed(1).replace('.', ',')} s`

/** "Cache 98 % · 412 neu (1,2 s)" fuer die letzte gemessene Runde; null = Server liefert keine Messwerte. */
export function cacheLine(st: Pick<ContextStats, 'cacheHitPct' | 'promptEvalTokens' | 'promptEvalMs'> | CacheRound | null | undefined): string | null {
  if (!st || typeof st.cacheHitPct !== 'number' || typeof st.promptEvalTokens !== 'number') return null
  return `Cache ${st.cacheHitPct} % · ${num(st.promptEvalTokens)} neu${st.promptEvalMs ? ` (${sec(st.promptEvalMs)})` : ''}`
}

/** Was der Server beim Einlesen meldet; fehlt es noch, gilt die Prognose. */
type Einlesen = { phase: string; total?: number; cache?: number } | null | undefined
const gemeldet = (e: Einlesen): { total: number; cache: number } | null => (e?.phase === 'prompt' && e.total && e.cache !== undefined ? { total: e.total, cache: e.cache } : null)

/** Welle 83: so viele Token liest das Modell gerade noch einmal, obwohl es sie in diesem Chat schon gelesen hatte; 0 = nichts Nennenswertes. */
export function nochEinmal(p: CachePrediction | null | undefined, e?: Einlesen): number {
  if (!p?.bekannt) return 0
  const g = gemeldet(e)
  if (!g) return p.bekannt.doppelt ?? 0
  const geschaetzt = p.reuseTokensEst + p.newTokensEst // die Schaetzung an die gezaehlten Token angleichen
  return nennenswert(Math.round(p.bekannt.ganz * (geschaetzt > 0 ? g.total / geschaetzt : 1) - g.cache), g.total)
}

/** Prognose bzw. gemeldete Zahlen fuer den Hilfetext der Wartezeile: "Neu zu lesen: etwa 412, aus dem Cache: 9,8 Tsd." */
export function pendingLine(p: CachePrediction | null | undefined, e?: Einlesen): string | null {
  const g = gemeldet(e)
  if (!p && !g) return null
  const doppelt = nochEinmal(p, e)
  return `Neu zu lesen: ${g ? tausend(Math.max(0, g.total - g.cache)) : `etwa ${tausend(p!.newTokensEst)}`}, aus dem Cache: ${tausend(g ? g.cache : p!.reuseTokensEst)}${doppelt ? `\nDavon schon einmal gelesen: etwa ${tausend(doppelt)}` : ''}`
}

/** Warum (noch einmal) gelesen wird, in Worten; null = es ist nur Neues dazugekommen. */
export function warumGelesen(p: CachePrediction | null | undefined, e?: Einlesen): string | null {
  if (p?.reason) return grundInWorten(p.reason)
  if (!nochEinmal(p, e)) return null
  return grundInWorten(p!.bekannt!.doppelt === undefined ? 'Erster Aufruf dieses Chats seit dem Start' : 'Der Server hat seinen Zwischenspeicher verworfen')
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
