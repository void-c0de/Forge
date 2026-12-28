// Welle 74: Text des Modells gebuendelt an die Oberflaeche schicken. Bei 250 Tokens/s waeren es sonst 250 Nachrichten je Sekunde
// zwischen Hauptprozess und Fenster. Regeln:
//   - das erste Stueck geht sofort hinaus, danach hoechstens alle BUENDEL_MS eine Nachricht
//   - die Reihenfolge bleibt: jedes andere Ereignis desselben Auftrags schickt zuerst, was noch wartet (auch Ende und Abbruch)
//   - gleiche Nachbarn werden zusammengelegt, nichts geht verloren
// Reine Logik ohne Electron (Uhr und Wecker injizierbar).
import type { RunEvent } from './types'

/** Abstand der Nachrichten: rund alle eineinhalb Bilder (60 je Sekunde) eine. */
export const BUENDEL_MS = 24

type Wecker = { set(fn: () => void, ms: number): unknown; clear(t: unknown): void }
const ECHT: Wecker = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) }

/** Kleine, sehr haeufige Ereignisse, die warten duerfen. */
const klein = (e: RunEvent): boolean => e.type === 'token' || e.type === 'tool_text' || e.type === 'tool_pending'

/** Neues Ereignis an die Warteschlange haengen; gleiche Art wie das letzte = zusammenlegen (tool_pending: nur der letzte Stand). */
export function haengeAn(liste: RunEvent[], e: RunEvent): void {
  const l = liste[liste.length - 1]
  if (l && l.type === 'token' && e.type === 'token' && l.channel === e.channel) { liste[liste.length - 1] = { ...l, text: l.text + e.text }; return }
  if (l && l.type === 'tool_text' && e.type === 'tool_text' && l.index === e.index && l.name === e.name) { liste[liste.length - 1] = { ...l, text: l.text + e.text }; return }
  if (l && l.type === 'tool_pending' && e.type === 'tool_pending' && l.index === e.index) { liste[liste.length - 1] = e; return }
  liste.push(e)
}

export class StromBuendel {
  private readonly laeufe = new Map<string, { liste: RunEvent[]; zuletzt: number; wecker: unknown }>()

  constructor(
    private readonly raus: (e: RunEvent) => void,
    private readonly ms: number = BUENDEL_MS,
    private readonly jetzt: () => number = () => performance.now(),
    private readonly wecker: Wecker = ECHT
  ) {}

  nimm(e: RunEvent): void {
    if (!klein(e)) {
      this.leeren(e.runId)
      if (e.type === 'done' || (e.type === 'error' && e.fatal)) this.laeufe.delete(e.runId)
      this.raus(e)
      return
    }
    let l = this.laeufe.get(e.runId)
    if (!l) this.laeufe.set(e.runId, (l = { liste: [], zuletzt: -Infinity, wecker: null }))
    const t = this.jetzt()
    if (l.wecker === null && t - l.zuletzt >= this.ms) {
      l.zuletzt = t
      this.raus(e)
      return
    }
    haengeAn(l.liste, e)
    if (l.wecker === null) l.wecker = this.wecker.set(() => this.leeren(e.runId), Math.max(1, this.ms - (t - l.zuletzt)))
  }

  /** Alles Wartende eines Auftrags sofort schicken. */
  leeren(runId: string): void {
    const l = this.laeufe.get(runId)
    if (!l) return
    if (l.wecker !== null) { this.wecker.clear(l.wecker); l.wecker = null }
    if (!l.liste.length) return
    const liste = l.liste
    l.liste = []
    l.zuletzt = this.jetzt()
    for (const e of liste) this.raus(e)
  }
}
