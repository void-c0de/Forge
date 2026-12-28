// „Zeigen und ändern“: Notizen gehoeren zum Chat und werden einzeln zu gewoehnlichen Nachrichten. Ist der Chat frei, startet die naechste
// wartende Notiz einen Auftrag; laeuft schon einer, reiht sie sich ein wie eine eingespeiste Nachricht. Am Ende des Auftrags steht seine
// kurze Antwort im Faden. Reiner Ablauf mit hereingereichten Diensten (test/w74-vorschau-notizen.test.ts); Verdrahtung: preview-wire.ts.
import { kurzAntwort, notizenNachStart, notizOp } from '../core/notizen'
import type { RunEvent } from '../core/types'
import type { NotizLauf, NotizOp, SeitenNotiz } from '../core/vorschau-types'

export interface NotizAblage { notizen: SeitenNotiz[]; nummer: number }
export interface NotizDienste {
  lies(sessionId: string): NotizAblage
  schreibe(sessionId: string, a: NotizAblage): void
  melde(sessionId: string, notizen: SeitenNotiz[]): void
  /** laufender bzw. wartender Auftrag dieses Chats */
  laeuft(sessionId: string): string | undefined
  /** Text und Dateien (Angaben zur Stelle, Bilder) fuer die Nachricht */
  packe(sessionId: string, n: SeitenNotiz): Promise<{ text: string; paths: string[] }>
  starte(sessionId: string, text: string, paths: string[], lauf: NotizLauf): string
  speise(runId: string, text: string, paths: string[]): string | null
}

export class NotizAblauf {
  /** Auftrag -> Notizen, an denen er arbeitet */
  private inArbeit = new Map<string, { sessionId: string; ids: number[]; dateien: boolean; eigen: boolean }>()
  /** eingereihte Notizen: Nummer der Steuer-Nachricht -> Notiz */
  private eingereiht = new Map<string, { sessionId: string; id: number; runId: string }>()
  private lauf = new Map<string, NotizLauf>()
  private packt = new Set<string>()
  constructor(private readonly d: NotizDienste) {}

  /** Liste fuer die Anzeige; nach einem Neustart haengt keine Notiz auf „arbeitet“ fest. */
  liste(sessionId: string): SeitenNotiz[] {
    const a = this.d.lies(sessionId)
    const neu = notizenNachStart(a.notizen, (n) => this.packt.has(sessionId) || [...this.inArbeit.values()].some((x) => x.sessionId === sessionId && x.ids.includes(n.id)) || [...this.eingereiht.values()].some((x) => x.sessionId === sessionId && x.id === n.id) || (n.st === 'wartet' && !!this.d.laeuft(sessionId)))
    if (neu.some((n, i) => n !== a.notizen[i])) this.d.schreibe(sessionId, { ...a, notizen: neu })
    return neu
  }
  private setze(sessionId: string, f: (l: SeitenNotiz[]) => SeitenNotiz[]): void {
    const a = this.d.lies(sessionId)
    const notizen = f(a.notizen)
    this.d.schreibe(sessionId, { ...a, notizen })
    this.d.melde(sessionId, notizen)
  }
  private stand(sessionId: string, ids: number[], f: (n: SeitenNotiz) => SeitenNotiz): void {
    this.setze(sessionId, (l) => l.map((n) => (ids.includes(n.id) ? f(n) : n)))
  }

  op(sessionId: string, op: NotizOp, lauf?: NotizLauf): SeitenNotiz[] {
    const a = this.d.lies(sessionId)
    const r = notizOp(a.notizen, a.nummer, op)
    this.d.schreibe(sessionId, r)
    if (lauf) this.lauf.set(sessionId, lauf)
    this.d.melde(sessionId, r.notizen)
    void this.weiter(sessionId)
    return r.notizen
  }

  /** Naechste wartende Notiz losschicken: starten, wenn der Chat frei ist, sonst an den laufenden Auftrag geben - immer nur eine. */
  async weiter(sessionId: string): Promise<void> {
    if (this.packt.has(sessionId)) return
    const wartet = (): SeitenNotiz | undefined => this.d.lies(sessionId).notizen.find((n) => n.st === 'wartet' && ![...this.eingereiht.values()].some((x) => x.sessionId === sessionId && x.id === n.id))
    let n = wartet()
    if (!n) return
    const live = this.d.laeuft(sessionId)
    // Ein Auftrag aus einer Notiz bekommt keine zweite dazu: jede Notiz soll ihre eigene Antwort haben
    if (live && (this.inArbeit.get(live)?.eigen || [...this.eingereiht.values()].some((x) => x.runId === live))) return
    this.packt.add(sessionId)
    try {
      const { text, paths } = await this.d.packe(sessionId, n)
      const id = n.id
      n = this.d.lies(sessionId).notizen.find((x) => x.id === id)
      if (!n || n.st !== 'wartet') return
      const jetzt = this.d.laeuft(sessionId)
      const sid = jetzt ? this.d.speise(jetzt, text, paths) : null
      if (jetzt && sid) { this.eingereiht.set(sid, { sessionId, id, runId: jetzt }); return }
      if (jetzt) return // geht gerade nicht hinein: nach seinem Ende
      const runId = this.d.starte(sessionId, text, paths, this.lauf.get(sessionId) ?? {})
      this.inArbeit.set(runId, { sessionId, ids: [id], dateien: false, eigen: true })
      this.stand(sessionId, [id], ({ last: _l, ...x }) => ({ ...x, st: 'arbeitet', runId }))
    } catch (e) {
      const id = n?.id
      if (id !== undefined) this.stand(sessionId, [id], (x) => ({ ...x, st: 'offen', re: [...x.re, { t: `Nicht gesendet: ${(e as Error).message}`, at: Date.now() }] }))
    } finally {
      this.packt.delete(sessionId)
    }
    void this.weiter(sessionId)
  }

  /** Beschreibung der Notiz, an der dieser Auftrag arbeitet (Name in der Zeitleiste). */
  nameFuer(runId: string): string | null {
    const x = this.inArbeit.get(runId)
    return x ? this.d.lies(x.sessionId).notizen.find((n) => n.id === x.ids.at(-1))?.n ?? null : null
  }

  ereignis(e: RunEvent): void {
    if (e.type === 'file_changed') { const x = this.inArbeit.get(e.runId); if (x) x.dateien = true; return }
    if (e.type === 'steer') {
      const s = this.eingereiht.get(e.id)
      if (!s || e.state === 'pending') return
      this.eingereiht.delete(e.id)
      if (e.state === 'injected') return this.arbeitet(e.runId, s.sessionId, s.id)
      if (e.state === 'deferred') {
        // Der Auftrag war schon zu Ende: runs.ts startet gleich einen neuen mit dieser Nachricht
        setTimeout(() => {
          const neu = this.d.laeuft(s.sessionId)
          if (neu) this.arbeitet(neu, s.sessionId, s.id)
          else this.stand(s.sessionId, [s.id], (n) => ({ ...n, st: 'offen' }))
        }, 0)
        return
      }
      this.stand(s.sessionId, [s.id], (n) => ({ ...n, st: 'offen' })) // gestoppt bzw. zurueckgezogen
      return
    }
    const ende = e.type === 'done' || (e.type === 'error' && e.fatal)
    if (!ende) return
    const x = this.inArbeit.get(e.runId)
    this.inArbeit.delete(e.runId)
    const sessionId = x?.sessionId
    if (x && sessionId) {
      if (e.type === 'done' && e.status !== 'aborted') {
        const t = kurzAntwort(e.finalMessage)
        this.stand(sessionId, x.ids, (n) => ({ ...n, st: 'fertig', geaendert: x.dateien, ...(t ? { re: [...n.re, { t, at: Date.now() }] } : {}) }))
      } else this.stand(sessionId, x.ids, (n) => ({ ...n, st: 'offen', ...(e.type === 'error' ? { re: [...n.re, { t: `Fehler: ${e.message.slice(0, 200)}`, at: Date.now() }] } : {}) }))
    }
    // Der naechste Auftrag dieses Chats darf erst los, wenn runs.ts diesen abgeschlossen hat
    const wo = sessionId ? [sessionId] : [...this.lauf.keys()]
    setTimeout(() => { for (const s of wo) void this.weiter(s) }, 30)
  }
  private arbeitet(runId: string, sessionId: string, id: number): void {
    const x = this.inArbeit.get(runId) ?? { sessionId, ids: [], dateien: false, eigen: false }
    x.ids.push(id)
    this.inArbeit.set(runId, x)
    this.stand(sessionId, [id], ({ last: _l, ...n }) => ({ ...n, st: 'arbeitet', runId }))
  }
}
