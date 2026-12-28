// Hinterlegung der erkannten Stichwoerter im Eingabefeld, ohne die Tasten zu bremsen: Der Text liegt in EINEM Textknoten, die Marken sind
// Bereiche darauf (CSS Custom Highlight API) - kein Element je Wort, nichts wird umgebaut. Beim Tippen wandern vorhandene Marken mit
// (nur das geaenderte Stueck wird ersetzt), gesucht wird erst in einer Pause und je Text nur einmal.
import { directiveSpans } from '../../../core/prompts/directive-patterns'
import type { CustomKeywordRule } from '../../../core/types'
import { unterschied } from './feldhoehe'

const NAME = 'stichwort'
export const PAUSE_MS = 140

type Marken = { set(name: string, h: unknown): void; delete(name: string): void }
const register = (): Marken | null => (typeof CSS !== 'undefined' && (CSS as unknown as { highlights?: Marken }).highlights) || null
const Bereiche = (): (new (...r: Range[]) => unknown) | null => (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight ?? null

export class StichwortMarken {
  private uhr: ReturnType<typeof setTimeout> | null = null
  private gesucht: string | null = null

  constructor(private readonly knoten: Text) {}

  /** Neuer Text (nur das geaenderte Stueck), danach in einer Pause neu suchen. regeln = null: nicht hervorheben. */
  setze(text: string, regeln: readonly CustomKeywordRule[] | undefined | null): void {
    if (this.knoten.data !== text) {
      const u = unterschied(this.knoten.data, text)
      this.knoten.replaceData(u.start, u.weg, u.dazu)
    } else if (this.gesucht === text) return
    if (this.uhr) clearTimeout(this.uhr)
    this.uhr = null
    this.gesucht = null
    if (!text || regeln === null) { register()?.delete(NAME); return }
    this.uhr = setTimeout(() => this.suche(regeln), PAUSE_MS)
  }

  private suche(regeln: readonly CustomKeywordRule[] | undefined): void {
    this.uhr = null
    const reg = register()
    const H = Bereiche()
    const text = this.knoten.data
    this.gesucht = text
    if (!reg || !H) return
    const spans = directiveSpans(text, regeln as CustomKeywordRule[] | undefined)
    if (!spans.length) { reg.delete(NAME); return }
    reg.set(NAME, new H(...spans.map((s) => {
      const r = document.createRange()
      r.setStart(this.knoten, s.start)
      r.setEnd(this.knoten, s.end)
      return r
    })))
  }

  /** Regeln geaendert: beim naechsten setze() neu suchen. */
  vergiss(): void { this.gesucht = null }

  ende(): void {
    if (this.uhr) clearTimeout(this.uhr)
    register()?.delete(NAME)
  }
}
