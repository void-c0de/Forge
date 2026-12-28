// Welle 13b: ein GPU-Slot. llama.cpp laeuft mit --parallel 1 (ein Platz, ein KV-Cache): Auftraege, Lernen aus Dateien,
// Zusammenfassen (Kontext komprimieren) und Vorwaermen duerfen nie gleichzeitig rechnen - sonst verdraengen sie sich gegenseitig
// den Cache bzw. warten im Server hintereinander, ohne dass Forge es weiss.
// Welle 30 Punkt 2: Vorrang statt reiner Reihenfolge - Auftrag > Pruefer-Fix/Zusammenfassen > Pruefer > Lernen > Vor-/Nachwaermen >
// Warmhalten. Wartende mit hoeherem Vorrang kommen zuerst dran (gleicher Vorrang: wer zuerst wartet). Ein Halter mit onPreempt kann
// verdraengt werden: Lernen und Waermen weichen einem Auftrag sofort (autoYield), den Pruefer pausiert nur preempt() (Frage/Einstellung).
// Bewusst ohne Electron-Import (testbar).

/** Vorrang je Bezeichnung (hoeher = wichtiger). Unbekannte Bezeichnungen = wie Lernen. */
export const GPU_PRIORITY: Readonly<Record<string, number>> = {
  Auftrag: 50,
  'Prüfer-Fix': 40,
  Zusammenfassen: 40,
  'Prüfer': 30,
  Hintergrund: 25,
  Lernen: 20,
  'Vorwärmen': 10,
  'Nachwärmen': 10,
  Warmhalten: 0
}
/** Halter unter diesem Vorrang weichen einem hoeheren sofort (wenn sie onPreempt angeben). Der Pruefer (30) fragt erst. */
export const AUTO_YIELD_BELOW = 30

export function gpuPriority(label: string): number {
  return GPU_PRIORITY[label] ?? GPU_PRIORITY.Lernen
}

export interface AcquireOptions {
  /** Vorrang (fehlt = aus der Bezeichnung). */
  priority?: number
  /** Verdraengen: der Halter bricht seine Arbeit ab und gibt den Slot frei (fehlt = nicht verdraengbar). */
  onPreempt?: () => void
}

export interface GpuHolderInfo {
  label: string
  priority: number
  since: number
  /** Kann verdraengt werden (pausieren/abbrechen). */
  preemptible: boolean
}

export interface GpuSlot {
  /** Wartet auf den Slot. Rueckgabe: freigeben (mehrfacher Aufruf harmlos). Abbruch ueber signal -> Fehler 'abgebrochen'. */
  acquire(label: string, signal?: AbortSignal, o?: AcquireOptions): Promise<() => void>
  /** Slot sofort nehmen, wenn frei und niemand wartet; sonst null. */
  tryAcquire(label: string, o?: AcquireOptions): (() => void) | null
  /** Wer haelt den Slot gerade (Bezeichnung) - null = frei. */
  holder(): string | null
  /** Welle 30: Halter mit Vorrang, seit wann, verdraengbar? null = frei. */
  holderInfo(): GpuHolderInfo | null
  /** Welle 30: Halter verdraengen (onPreempt aufrufen). false = frei bzw. nicht verdraengbar. */
  preempt(): boolean
  /** Wie viele warten. */
  waiting(): number
  /** fn mit gehaltenem Slot ausfuehren. */
  run<T>(label: string, fn: () => Promise<T>, signal?: AbortSignal, o?: AcquireOptions): Promise<T>
  /** Welle 30: Zuhoerer bei jedem Halterwechsel (Wartezeile "Wartet auf …"). Rueckgabe: abmelden. */
  onChange(fn: (h: GpuHolderInfo | null) => void): () => void
}

interface Waiter {
  label: string
  priority: number
  seq: number
  o?: AcquireOptions
  grant: () => void
}

export function createGpuSlot(now: () => number = Date.now): GpuSlot {
  let current: (GpuHolderInfo & { onPreempt?: () => void; preempted: boolean }) | null = null
  let token = 0
  let seq = 0
  const queue: Waiter[] = []
  const listeners = new Set<(h: GpuHolderInfo | null) => void>()

  const info = (): GpuHolderInfo | null => (current ? { label: current.label, priority: current.priority, since: current.since, preemptible: !!current.onPreempt && !current.preempted } : null)
  const changed = (): void => {
    const h = info()
    for (const fn of listeners) {
      try { fn(h) } catch { /* Zuhoerer-Fehler nie fatal */ }
    }
  }

  const take = (label: string, o?: AcquireOptions): (() => void) => {
    current = { label, priority: o?.priority ?? gpuPriority(label), since: now(), preemptible: !!o?.onPreempt, onPreempt: o?.onPreempt, preempted: false }
    const mine = ++token
    let released = false
    changed()
    return () => {
      if (released || token !== mine) return
      released = true
      current = null
      const next = queue.shift()
      if (next) next.grant()
      else changed()
    }
  }

  /** In die Warteschlange einsortieren: hoeherer Vorrang vorne, gleicher Vorrang in Ankunftsreihenfolge. */
  const enqueue = (w: Waiter): void => {
    const at = queue.findIndex((x) => x.priority < w.priority)
    if (at < 0) queue.push(w)
    else queue.splice(at, 0, w)
  }

  /** Halter mit niedrigerem Vorrang, der von selbst weicht (Lernen, Waermen), sofort verdraengen. */
  const autoYield = (priority: number): void => {
    if (current && current.onPreempt && !current.preempted && current.priority < AUTO_YIELD_BELOW && current.priority < priority) preemptNow()
  }

  const preemptNow = (): boolean => {
    if (!current?.onPreempt || current.preempted) return false
    current.preempted = true
    try { current.onPreempt() } catch { /* Abbruch-Fehler nie fatal */ }
    changed()
    return true
  }

  const slot: GpuSlot = {
    acquire(label, signal, o) {
      if (signal?.aborted) return Promise.reject(new Error('abgebrochen'))
      if (current === null && queue.length === 0) return Promise.resolve(take(label, o))
      const priority = o?.priority ?? gpuPriority(label)
      return new Promise((resolve, reject) => {
        const w: Waiter = {
          label,
          priority,
          seq: ++seq,
          o,
          grant: () => {
            signal?.removeEventListener('abort', onAbort)
            resolve(take(label, o))
          }
        }
        const onAbort = (): void => {
          const i = queue.indexOf(w)
          if (i >= 0) queue.splice(i, 1)
          reject(new Error('abgebrochen'))
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        enqueue(w)
        autoYield(priority)
      })
    },
    tryAcquire(label, o) {
      return current === null && queue.length === 0 ? take(label, o) : null
    },
    holder: () => current?.label ?? null,
    holderInfo: info,
    preempt: preemptNow,
    waiting: () => queue.length,
    async run(label, fn, signal, o) {
      const release = await slot.acquire(label, signal, o)
      try {
        return await fn()
      } finally {
        release()
      }
    },
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }
  }
  return slot
}

/**
 * Welle 30 Punkt 2: fn mit gehaltenem Slot, verdraengbar. Wird der Halter verdraengt (onPreempt), bricht fn ueber das innere
 * Signal ab, der Slot geht an den Wartenden mit Vorrang, und fn wird danach neu gestartet ("wird nachgeholt") - hoechstens
 * maxRestarts-mal. onPause meldet jede Pause (Anzeige). Abbruch von aussen (signal) beendet sofort.
 */
export async function runPreemptible<T>(slot: GpuSlot, label: string, fn: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, o: { maxRestarts?: number; onPause?: (n: number) => void; priority?: number; gate?: (signal?: AbortSignal) => Promise<void> } = {}): Promise<T> {
  const max = o.maxRestarts ?? 5
  for (let n = 0; ; n++) {
    // Welle 39 Punkt 1: gate = vor jedem (Neu-)Start warten, z. B. bis der Benutzer eine Weile nichts tippt (aufgeschobener Pruefer)
    if (o.gate) await o.gate(signal)
    const inner = new AbortController()
    const onOuter = (): void => inner.abort()
    signal?.addEventListener('abort', onOuter, { once: true })
    let preempted = false
    let release: (() => void) | null = null
    try {
      release = await slot.acquire(label, signal, { ...(o.priority !== undefined ? { priority: o.priority } : {}), onPreempt: n < max ? () => { preempted = true; inner.abort() } : undefined })
      return await fn(inner.signal)
    } catch (e) {
      if (!preempted || signal?.aborted) throw e
      o.onPause?.(n + 1)
    } finally {
      release?.()
      signal?.removeEventListener('abort', onOuter)
    }
  }
}
