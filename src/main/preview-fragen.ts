// Hinweise und Fragen einer Seite in der Vorschau (alert, confirm, prompt, drucken): Electron wuerde dafuer ein Fenster vor alles stellen.
// Hier werden sie zu einer ruhigen Zeile im Reiter. Ein Hinweis haelt die Seite nicht an; bei einer Frage wartet sie (nur ihr eigener
// Prozess) auf die Antwort des Benutzers. Die Seite ist fremd: Text gekuerzt und ohne Steuerzeichen, Dauerfeuer wird gebremst, und ihre
// Fragen lassen sich bis zum Neuladen abstellen. Ohne Electron (test/w74-vorschau-fragen.test.ts).
import type { SeitenFrage, VorschauEreignis } from '../core/vorschau-types'

export const TEXT_MAX = 2000
/** So viele Meldungen je Sekunde gehen sofort durch, danach wartet die Seite jedes Mal kurz. */
export const SOFORT_JE_SEKUNDE = 12
export const BREMSE_MS = 400
type Antwort = (ok: boolean, text: string) => void

/** Umbrueche bleiben, Steuer- und Richtungszeichen nicht. */
export const saubererText = (t: unknown): string => String(t ?? '').slice(0, TEXT_MAX * 2).replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : c === '\t' ? ' ' : '')).trim().slice(0, TEXT_MAX)

export class SeitenFragen {
  private offen = new Map<number, Antwort>()
  private nr = 0
  private stumm = false
  /** Die Seite wird gerade verlassen: eine in einer Schleife fragt sonst sofort wieder. */
  private geht = false
  /** Zaehlt die Seiten: was die vorige noch sagen wollte, gilt nicht mehr. */
  private seite = 0
  private gestellt = 0
  private zeiten: number[] = []
  constructor(private readonly melde: (e: VorschauEreignis) => void) {}

  /** Eine Seite in einer Schleife soll weder Forge noch den Rechner beschaeftigen: ihr Prozess schlaeft zwischen zwei Meldungen. */
  private gebremst(f: () => void): void {
    const jetzt = Date.now()
    this.zeiten = this.zeiten.filter((t) => jetzt - t < 1000)
    this.zeiten.push(jetzt)
    if (this.zeiten.length <= SOFORT_JE_SEKUNDE) f()
    else setTimeout(f, BREMSE_MS)
  }

  kommt(art: 'alert' | SeitenFrage['art'] | 'drucken', text: unknown, vorgabe: unknown, antwort: Antwort): void {
    const t = saubererText(text)
    const s = this.seite
    if (art === 'alert' || art === 'drucken') {
      this.gebremst(() => { if (s === this.seite) this.melde({ was: 'hinweis', text: t, ...(art === 'drucken' ? { drucken: true } : {}) }); antwort(true, '') })
      return
    }
    this.gebremst(() => {
      if (this.stumm || this.geht || s !== this.seite) return antwort(false, '')
      const id = ++this.nr
      this.gestellt++
      this.offen.set(id, antwort)
      this.melde({ was: 'frage', frage: { id, art, text: t, ...(art === 'prompt' ? { vorgabe: saubererText(vorgabe) } : {}), ...(this.gestellt > 2 ? { oft: true } : {}) } })
    })
  }
  antworte(id: number, ok: boolean, text = '', stumm = false): void {
    if (stumm) this.stumm = true
    const f = this.offen.get(id)
    this.offen.delete(id)
    f?.(ok, ok ? text.slice(0, 20_000) : '')
  }
  /** Seite wird verlassen, neu geladen oder zugemacht: niemand antwortet mehr, also gilt „Abbrechen“. */
  alleAb(neueSeite = false): void {
    const l = [...this.offen]
    this.offen.clear()
    for (const [id, f] of l) { f(false, ''); this.melde({ was: 'frageWeg', id }) }
    if (neueSeite) { this.seite++; this.stumm = false; this.geht = false; this.gestellt = 0 }
  }
  /** Ein Wechsel der Seite beginnt (true) bzw. ist geplatzt (false). */
  wechselt(ja: boolean): void { this.geht = ja; if (ja) this.alleAb() }
  get wartet(): boolean { return this.offen.size > 0 }
}
