// Beobachten statt nachfragen: Baum (sichtbare Ordner) und Datei-Ansicht (offene Datei) melden hier, was sie sehen; der Hauptprozess bekommt
// EINEN Auftrag und meldet Aenderungen. Ist das Fenster verdeckt, wird nichts beobachtet; danach liest jeder einmal frisch.
import type { FolderScope, TreeChange } from '../../../core/ordner-types'
import { treeApi } from '../state/ordner'

type Dirs = { folder: number; dir: string }[]
let dirs: { scope: FolderScope; dirs: Dirs } | null = null
let datei: { scope: FolderScope; file: string } | null = null
let gesendet = 'null'
let geplant = false
const hoerer = new Set<(e: TreeChange | 'frisch') => void>()
let ab: (() => void) | null = null

function senden(): void {
  geplant = false
  const api = treeApi()
  if (!api) return
  const scope = dirs?.scope ?? datei?.scope
  // Baum und Datei koennen beim Wechsel des Chats kurz verschiedene Bereiche nennen - dann zaehlt der Baum
  const gleich = datei && JSON.stringify(datei.scope) === JSON.stringify(scope)
  const o = document.hidden || !scope ? null : { scope, dirs: dirs?.dirs ?? [], ...(gleich ? { file: datei!.file } : {}) }
  const k = JSON.stringify(o)
  if (k === gesendet) return
  gesendet = k
  void api.watch(o).catch(() => undefined)
}
function plane(): void { if (!geplant) { geplant = true; queueMicrotask(senden) } }
const sicht = (): void => { plane(); if (!document.hidden) hoerer.forEach((f) => f('frisch')) }

export function wacheOrdner(scope: FolderScope | null, d: Dirs): void { dirs = scope ? { scope, dirs: d } : null; plane() }
export function wacheDatei(scope: FolderScope | null, file: string): void { datei = scope && file ? { scope, file } : null; plane() }
/** 'frisch' = das Fenster ist wieder sichtbar, Verpasstes neu lesen. */
export function onWacht(f: (e: TreeChange | 'frisch') => void): () => void {
  hoerer.add(f)
  if (hoerer.size === 1) {
    ab = treeApi()?.onChanged((e) => hoerer.forEach((h) => h(e))) ?? null
    document.addEventListener('visibilitychange', sicht)
  }
  return () => {
    hoerer.delete(f)
    if (hoerer.size) return
    ab?.()
    ab = null
    document.removeEventListener('visibilitychange', sicht)
  }
}
