// projects.json: die Liste der Projektordner, zuletzt benutzte vorn. Ist die Datei beschaedigt, kommt sie zur Seite; haelt sie gerade ein
// anderes Programm offen, wird sie nicht ueberschrieben: Die Aenderung bleibt im Speicher und wird nachgetragen (sichere-datei.ts).
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { Gesperrt, legBeiseite, liesText, merkeHinweis } from './sichere-datei'

type Aenderung = (liste: string[]) => string[]
const NEUER_VERSUCH_MS = 2000
/** Kurzes Warten auf eine gesperrte Datei, damit Klicks nicht haengen. */
const GEDULD_MS = 300

export class ProjektListe {
  private wartend: Aenderung[] = []
  private uhr: ReturnType<typeof setTimeout> | null = null
  /** zuletzt gelesen: gilt, solange die Datei gesperrt ist */
  private zuletzt: { pfad: string; liste: string[] } | null = null
  constructor(private readonly dir: () => string) {}
  private pfad(): string { return join(this.dir(), 'projects.json') }

  /** Wirft Gesperrt. */
  private lies(geduldMs: number): string[] {
    const p = this.pfad()
    const text = liesText(p, geduldMs)
    let liste: string[] = []
    if (text !== null) {
      try {
        const j = JSON.parse(text) as unknown
        if (!Array.isArray(j)) throw new Error('keine Liste')
        liste = j.filter((x): x is string => typeof x === 'string')
      } catch {
        merkeHinweis(`Die Liste deiner Projekte war beschädigt. Projekte mit Chats sind noch da, leere bitte neu öffnen. Die alte Datei liegt hier: ${legBeiseite(p)}`)
      }
    }
    this.zuletzt = { pfad: p, liste }
    return liste
  }
  alle(): string[] {
    let liste: string[]
    try { liste = this.lies(0) } catch (e) { if (!(e instanceof Gesperrt)) throw e; liste = this.zuletzt?.pfad === this.pfad() ? this.zuletzt.liste : [] }
    return this.wartend.reduce((l, f) => f(l), liste)
  }
  aendere(f: Aenderung): string[] {
    this.wartend.push(f)
    try { this.schreibe(GEDULD_MS) } catch (e) { if (!(e instanceof Gesperrt)) throw e; this.spaeter() }
    return this.alle()
  }
  private schreibe(geduldMs: number): void {
    const alt = this.lies(geduldMs)
    const neu = this.wartend.splice(0).reduce((l, f) => f(l), alt)
    writeFileAtomicSync(this.pfad(), JSON.stringify(neu, null, 2), { flush: true })
  }
  private spaeter(): void {
    if (this.uhr) return
    this.uhr = setTimeout(() => {
      this.uhr = null
      if (this.wartend.length) try { this.schreibe(0) } catch { if (this.wartend.length) this.spaeter() }
    }, NEUER_VERSUCH_MS)
    this.uhr.unref?.()
  }
}
