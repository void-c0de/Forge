// Welle 20: Testprogramme, die ein Lauf per run_command im Projekt angelegt hat (a.out, *.o, *.exe …; Erkennung im Agenten,
// core/tools/stray-binaries.ts). Der Hauptprozess merkt sich je Lauf genau diese Dateien (aus dem Ereignis 'stray_files') und loescht
// sie nur auf Klick "Aufräumen" in der Fertig-Karte - nie automatisch. Geloescht wird nur, was im Projektordner liegt, weiterhin eine
// Binaer-/Objektdatei ist und vom Lauf gemeldet wurde (die Oberflaeche kann keine eigenen Pfade schicken). Nicht ueber den Fernzugriff.
import { rm } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { stillStrayBinary } from '../core/tools/stray-binaries'

export interface StrayCleanResult { removed: string[]; kept: string[] }

const MAX_RUNS = 50
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
const byRun = new Map<string, { cwd: string; paths: string[] }>()

/** Ereignis 'stray_files' eines Laufs verbuchen (paths = alle bisher gefundenen). */
export function recordStrayFiles(runId: string, cwd: string, paths: string[]): void {
  byRun.delete(runId)
  byRun.set(runId, { cwd, paths: [...new Set(paths.filter((p) => typeof p === 'string' && p))] })
  while (byRun.size > MAX_RUNS) byRun.delete(byRun.keys().next().value as string)
}

/** Noch offene Testprogramme eines Laufs (fuer Tests/Anzeige). */
export function strayFilesOf(runId: string): string[] {
  return [...(byRun.get(runId)?.paths ?? [])]
}

/** Innerhalb des Projektordners (kein "..", kein anderer Datentraeger)? */
function insideProject(cwd: string, rel: string): string | null {
  const abs = resolve(cwd, rel)
  const r = relative(resolve(cwd), abs)
  if (!r || r.startsWith('..') || isAbsolute(r)) return null
  return abs
}

/** Die gemeldeten Testprogramme des Laufs loeschen (nur Klick des Benutzers). */
export async function cleanStrayFiles(runId: string): Promise<StrayCleanResult> {
  const entry = byRun.get(runId)
  const removed: string[] = []
  const kept: string[] = []
  if (!entry) return { removed, kept }
  for (const rel of entry.paths) {
    const abs = insideProject(entry.cwd, rel)
    if (!abs || !(await stillStrayBinary(abs))) {
      kept.push(rel)
      continue
    }
    try {
      await rm(abs, { force: true })
      removed.push(rel)
    } catch {
      kept.push(rel)
    }
  }
  // Was nicht (mehr) da ist bzw. keine Binaerdatei mehr ist, bleibt nicht in der Liste
  byRun.set(runId, { cwd: entry.cwd, paths: [] })
  return { removed, kept }
}

/** Von main/ipc.ts aufgerufen: RUN_CLEAN_STRAY. */
export function registerStrayIpc(): void {
  void import('electron').then(({ ipcMain }) => {
    ipcMain.handle(IPC.RUN_CLEAN_STRAY, (_e, runId: unknown) => {
      if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) throw new Error('Ungültige Lauf-ID')
      return cleanStrayFiles(runId)
    })
  })
}
