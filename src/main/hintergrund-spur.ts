// Welle 72/74: Spur fuer Auftraege im Hintergrund. Ein Cache-Platz, ein Modell: abwechselnd Hauptchat und Hintergrund hiesse, dass jeder den
// anderen verdraengt (alles neu einlesen). Darum rechnet der Hintergrund am Stueck, ein Auftrag nach dem anderen, und nur, wenn der
// Hauptchat Pause hat. Schickt der Benutzer etwas, bricht nur der laufende Modellaufruf ab und wird in der naechsten Pause wiederholt.
// Welle 74: Jeder Auftrag hat eine Weiche (vorne/hinten). „In den Hintergrund“ und „Zurückholen“ stellen nur sie um - der Agent laeuft
// ohne Neustart weiter: gleicher Verlauf, gleicher Prompt-Anfang, nichts wird doppelt gelesen.
// Bewusst ohne Electron (testbar).
import type { LlmGate } from '../core/types'
import { GateSkipped } from '../core/llm-gate'
import type { GpuSlot } from './gpu-slot'

export interface SpurZustand { status: 'running' | 'paused'; step: string }
export interface SpurDeps {
  gpuSlot: GpuSlot
  /** Wartet, bis der Hauptchat Pause hat (kein Auftrag, eine Weile nichts getippt). Fehlt = sofort. */
  waitMainIdle?: (signal: AbortSignal) => Promise<void>
  /** Zaehler der Auftraege im Hauptchat - aendert er sich, ist der Block vorbei (wieder auf eine Pause warten). */
  mainRuns?: () => number
  /** GPU-Slot gehalten, gleich kommt ein Modellaufruf: Chat auf dem Cache-Platz sichern bzw. laden. */
  onSlot?: (runId: string) => Promise<void>
  /** Kein Auftrag arbeitet mehr im Hintergrund (Hauptchat einmal nachwaermen). */
  onBlockEnd?: () => void
  onState?: (runId: string, z: SpurZustand) => void
  /** Ein unterbrochener Aufruf beginnt noch einmal: schon gezeigten Text verwerfen. */
  onRepeat?: (runId: string) => void
}

const VORRANG = 'Pausiert – dein Chat hat Vorrang'
const PAUSE = 'Wartet, bis dein Chat Pause hat'
const REIHE = 'Wartet – ein anderer Auftrag im Hintergrund ist zuerst dran'

/** Laufender Modellaufruf: abbrechen (wieder = danach noch einmal) und der mitgenommene GPU-Slot. */
interface Aufruf { c: AbortController; wieder: boolean; release: (() => void) | null }

export class HintergrundSpur {
  /** Wer an der Reihe ist. epoch = Stand von mainRuns(), fuer den die Pause schon abgewartet ist (-1 = noch nicht). */
  private turn: { id: string; epoch: number } | null = null
  private waiters: (() => void)[] = []

  constructor(readonly deps: SpurDeps) {}

  private epoch(): number { return this.deps.mainRuns?.() ?? 0 }

  /** Rechnet der Hintergrund gerade in seinem Block? Dann waermt Forge keinen anderen Chat vor. */
  blockActive(): boolean { return this.turn !== null && this.turn.epoch === this.epoch() }

  dran(id: string): boolean { return this.turn?.id === id && this.blockActive() }

  /** Aufruf geht ohne Pause in den Hintergrund ueber: der Auftrag ist an der Reihe, wenn es sonst keiner ist. */
  nimm(id: string): void { this.turn ??= { id, epoch: this.epoch() } }

  /** Unterbrochen: vor dem naechsten Aufruf wieder auf eine Pause warten. */
  unterbrochen(id: string): void { if (this.turn?.id === id) this.turn.epoch = -1 }

  async enter(id: string, signal: AbortSignal): Promise<void> {
    while (this.turn && this.turn.id !== id) {
      this.deps.onState?.(id, { status: 'paused', step: REIHE })
      await new Promise<void>((resolve, reject) => {
        const go = (): void => { signal.removeEventListener('abort', stop); resolve() }
        const stop = (): void => { this.waiters = this.waiters.filter((w) => w !== go); reject(new Error('abgebrochen')) }
        this.waiters.push(go)
        signal.addEventListener('abort', stop, { once: true })
      })
    }
    this.turn ??= { id, epoch: -1 }
    if (this.turn.epoch === this.epoch()) return
    for (;;) {
      const at = this.epoch()
      if (this.deps.waitMainIdle) {
        this.deps.onState?.(id, { status: 'paused', step: this.deps.gpuSlot.holder() === 'Auftrag' ? VORRANG : PAUSE })
        await this.deps.waitMainIdle(signal)
      }
      if (this.epoch() !== at) continue // inzwischen lief ein Auftrag
      this.turn = { id, epoch: at }
      return
    }
  }

  leave(id: string): void {
    if (this.turn?.id !== id) return
    const worked = this.turn.epoch >= 0
    this.turn = null
    const next = this.waiters.shift()
    if (next) next()
    else if (worked) this.deps.onBlockEnd?.()
  }

  weiche(id: string, hinten = false): Weiche { return new Weiche(this, id, hinten) }
}

export class Weiche {
  /** „Zurückholen“ ist bestellt: der laufende Aufruf darf zu Ende rechnen, statt sich vom eigenen Auftrag verdraengen zu lassen. */
  kommtVor = false
  private jetzt: Aufruf | null = null
  private wechsel = new AbortController()

  constructor(private readonly spur: HintergrundSpur, private readonly id: string, private hintenJetzt: boolean) {}

  get hinten(): boolean { return this.hintenJetzt }

  readonly gate: LlmGate = async (fn, signal, o) => {
    for (;;) {
      if (signal.aborted) throw new Error('abgebrochen')
      const r = this.hintenJetzt ? await this.hintenRufen(fn, signal, o?.optional === true) : await this.rufen({ c: new AbortController(), wieder: false, release: null }, fn, signal, o?.optional === true)
      if (r) return r.wert
    }
  }

  /** Ein Aufruf. null = unterbrochen, noch einmal. */
  private async rufen<T>(a: Aufruf, fn: (s: AbortSignal) => Promise<T>, signal: AbortSignal, optional: boolean): Promise<{ wert: T } | null> {
    this.jetzt = a
    try {
      return { wert: await fn(AbortSignal.any([signal, a.c.signal])) }
    } catch (e) {
      if (!a.wieder || signal.aborted) throw e
      if (optional) throw new GateSkipped()
      // Nur dieser Aufruf wurde unterbrochen - in der naechsten Pause noch einmal (die Schritte davor bleiben). Auch wenn kein Auftrag,
      // sondern z. B. der Pruefer dran ist: der Block ist vorbei, sonst wechselten sich beide Aufruf fuer Aufruf ab
      this.spur.unterbrochen(this.id)
      if (this.hintenJetzt) this.spur.deps.onState?.(this.id, { status: 'paused', step: VORRANG })
      this.spur.deps.onRepeat?.(this.id)
      return null
    } finally {
      if (this.jetzt === a) this.jetzt = null
      a.release?.()
    }
  }

  private verdraengt(a: Aufruf): () => void {
    return () => { if (!this.kommtVor) { a.wieder = true; a.c.abort() } }
  }

  private async hintenRufen<T>(fn: (s: AbortSignal) => Promise<T>, signal: AbortSignal, optional: boolean): Promise<{ wert: T } | null> {
    const { gpuSlot, onSlot, onState } = this.spur.deps
    // Lernen darf ausfallen: nie dafuer auf den Hauptchat warten oder ihn aufhalten
    if (optional && !(this.spur.dran(this.id) && gpuSlot.holder() === null)) throw new GateSkipped()
    const wechsel = this.wechsel.signal
    const warten = AbortSignal.any([signal, wechsel])
    const a: Aufruf = { c: new AbortController(), wieder: false, release: null }
    try {
      await this.spur.enter(this.id, warten)
      const holder = gpuSlot.holder()
      if (holder) onState?.(this.id, { status: 'paused', step: holder === 'Auftrag' ? VORRANG : `Wartet auf das Modell (${holder})` })
      a.release = await gpuSlot.acquire('Hintergrund', warten, { onPreempt: this.verdraengt(a) })
    } catch (e) {
      if (wechsel.aborted && !signal.aborted) return null // zurueckgeholt: vorne weiter
      throw e
    }
    if (!this.spur.blockActive()) { a.release(); return null } // waehrend des Wartens lief ein Auftrag: erst wieder auf die Pause warten
    try { await onSlot?.(this.id) } catch { /* ohne gesicherten Stand liest der Server neu */ }
    if (!signal.aborted) onState?.(this.id, { status: 'running', step: 'Denkt nach' })
    return this.rufen(a, fn, signal, optional)
  }

  /** In den Hintergrund. Der Aufrufer hat den GPU-Slot des Auftrags gerade freigegeben: ein laufender Aufruf nimmt ihn mit, bis jemand ihn braucht. */
  nachHinten(): void {
    this.hintenJetzt = true
    this.kommtVor = false
    const a = this.jetzt
    if (!a) return
    a.release = this.spur.deps.gpuSlot.tryAcquire('Hintergrund', { onPreempt: this.verdraengt(a) })
    if (a.release) this.spur.nimm(this.id)
    else { a.wieder = true; a.c.abort() }
  }

  /** Nach vorne. Der Aufrufer haelt den GPU-Slot schon als „Auftrag“. */
  nachVorne(): void {
    this.hintenJetzt = false
    this.kommtVor = false
    this.wechsel.abort()
    this.wechsel = new AbortController()
    this.spur.leave(this.id)
  }

  /** Der Auftrag wartet auf den Benutzer (Frage, Erlaubnis) oder ist zu Ende: der naechste darf rechnen. */
  platzMachen(): void { this.spur.leave(this.id) }
}
