// Welle 18 (Idee 17): Zeilen-Bilanz einer Aenderung (+ hinzugefuegt / − entfernt) fuer den Diff-Zaehler je Chat in der
// Seitenleiste. Rein; nutzt dasselbe Zeilen-Diff wie Berechtigungskarte und Aenderungspanel (diffLines).
import type { DiffStat } from '../types'
import { diffLines, splitDiffLines } from './hunks'

/** Zeilen-Bilanz alt -> neu. '' = Datei gab es nicht (neu angelegt) bzw. gibt es nicht mehr (geloescht). */
export function countLineChanges(before: string, after: string): DiffStat {
  if (before === after) return { added: 0, removed: 0 }
  if (!before) return { added: splitDiffLines(after).length, removed: 0 }
  if (!after) return { added: 0, removed: splitDiffLines(before).length }
  let added = 0
  let removed = 0
  for (const d of diffLines(before, after)) {
    if (d.kind === '+') added++
    else if (d.kind === '-') removed++
  }
  return { added, removed }
}

/** Zwei Bilanzen addieren (fehlend = 0). */
export function addDiff(a: DiffStat | null | undefined, b: DiffStat | null | undefined): DiffStat {
  return { added: (a?.added ?? 0) + (b?.added ?? 0), removed: (a?.removed ?? 0) + (b?.removed ?? 0) }
}
