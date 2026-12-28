// Welle 81: Denkstufen aus der Modell-Liste. Die Liste pflegt der Benutzer (bzw. sein Modell-Chat) in der llama-swap-Konfiguration, Forge
// liest sie nur. llama-swap reicht "metadata:" eines Modells in GET /v1/models unter meta.llamaswap durch:
//   metadata:
//     denkstufen: ["none", "low", "high", "max"]   # Reihenfolge = Anzeige, Werte gehen woertlich als reasoning_effort ans Modell
//     denkstufe_vorgabe: "high"                    # gilt ohne Angabe
//     denkstufe_aus: "none"                        # optional: welcher der Werte "nicht nachdenken" heisst
// Aendert sich das Format, dann nur hier. Unsinn wird uebergangen, geworfen wird nie.
import { STUFEN_WORT } from './model-caps'
import type { ListenStufen } from './modell-profil'

/** Mehr Stufen zeigt Forge nicht an (dahinter steckt dann ein Fehler in der Liste). */
export const STUFEN_HOECHSTENS = 12

const wort = (x: unknown): string | undefined => (typeof x === 'string' && STUFEN_WORT.test(x) ? x : undefined)
const objekt = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
/** Gueltige Woerter in ihrer Reihenfolge, jedes einmal. undefined = keine brauchbare Liste. */
const woerter = (x: unknown): string[] | undefined => {
  if (!Array.isArray(x)) return undefined
  const gut = [...new Set(x.map(wort).filter((w) => w !== undefined))].slice(0, STUFEN_HOECHSTENS)
  return gut.length || !x.length ? gut : undefined
}

/** Was ein Eintrag aus GET /v1/models ueber die Denkstufen sagt. undefined = nichts, dann gilt die Chat-Vorlage. */
export function leseDenkstufen(eintrag: unknown): ListenStufen | undefined {
  const m = objekt(objekt(objekt(eintrag).meta).llamaswap)
  // Ohne eigene Angabe: was llama-swap selbst nennt (eine leere Liste sagt dort nichts aus)
  const eigene = woerter(objekt(m.reasoning).efforts)
  const stufen = woerter(m.denkstufen) ?? (eigene?.length ? eigene : undefined)
  const passt = (x: unknown): string | undefined => { const w = wort(x); return w && (!stufen || stufen.includes(w)) ? w : undefined }
  const vorgabe = passt(m.denkstufe_vorgabe)
  const aus = passt(m.denkstufe_aus)
  return stufen || vorgabe || aus ? { ...(stufen ? { stufen } : {}), ...(vorgabe ? { vorgabe } : {}), ...(aus ? { aus } : {}) } : undefined
}
