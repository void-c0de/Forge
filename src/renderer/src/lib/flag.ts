// Welle 28: kleiner eigener Schalter (offen/zu) fuer Dialoge, die nicht im zentralen Store stehen muessen
// (Funktionen, Neuigkeiten). useSyncExternalStore - kein zusaetzlicher Zustand in state/store.ts.
import { useSyncExternalStore } from 'react'

export interface Flag {
  get(): boolean
  set(v: boolean): void
  use(): boolean
}

export function createFlag(initial = false): Flag {
  let v = initial
  const subs = new Set<() => void>()
  const subscribe = (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb) } }
  return {
    get: () => v,
    set(next) { if (next === v) return; v = next; for (const s of [...subs]) s() },
    use: () => useSyncExternalStore(subscribe, () => v, () => v)
  }
}
