// Gegenpruefung F4/F8: "Prüftests verwalten" - Liste, Verwerfen, Aenderung uebernehmen, alles zuruecksetzen (nur der Benutzer bzw.
// der Pruefer selbst, nie der Entwickler-Agent: der Schreibschutz in pruefer-guard.ts sperrt den Ordner fuer ihn).
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { PRUEFER_DIR } from '../types'
import type { PrueferTestInfo } from '../types'
import { fileIntact, prueferDir, readManifest, removeManifests, testHash, writeManifest, PRUEFER_MANIFEST } from './pruefer-guard'

const IGNORED = new Set([PRUEFER_MANIFEST, 'LIESMICH.txt'])

function folderFiles(cwd: string): string[] {
  try {
    return readdirSync(prueferDir(cwd)).filter((n) => !IGNORED.has(n) && statSync(join(prueferDir(cwd), n)).isFile())
  } catch {
    return []
  }
}

/** Alle Prueftests eines Projekts mit Zustand (ok / geaendert / fehlt / fremd), sortiert. */
export function listPrueferTests(cwd: string): PrueferTestInfo[] {
  const m = readManifest(cwd)
  const names = new Set([...Object.keys(m?.files ?? {}), ...folderFiles(cwd)])
  return [...names].sort().map((name) => {
    const known = !!m?.files[name]
    const exists = existsSync(join(prueferDir(cwd), name))
    const state: PrueferTestInfo['state'] = !known ? 'fremd' : !exists ? 'fehlt' : fileIntact(cwd, name, m) ? 'ok' : 'geaendert'
    return { name, file: `${PRUEFER_DIR}/${name}`, state }
  })
}

/** Namen der Tests, die als "manipuliert" gelten (geaendert, geloescht oder untergeschoben). */
export function tamperedTests(cwd: string): string[] {
  return listPrueferTests(cwd).filter((t) => t.state !== 'ok').map((t) => t.name)
}

const nameOf = (file: string): string => file.replace(/\\/g, '/').replace(PRUEFER_DIR + '/', '')

/** Test verwerfen (Harness bzw. Benutzer): Datei loeschen, aus dem Manifest nehmen, Grund merken. */
export function discardPrueferTest(cwd: string, file: string, reason: string): void {
  const name = nameOf(file)
  if (!name || name.includes('/') || name.includes('..') || IGNORED.has(name)) return
  const m = readManifest(cwd)
  if (m) {
    delete m.files[name]
    m.discarded = { ...(m.discarded ?? {}), [name]: reason.slice(0, 500) }
    writeManifest(cwd, m)
  }
  try {
    rmSync(join(prueferDir(cwd), name), { force: true })
  } catch {
    /* schon weg */
  }
}

/** Aenderung des Benutzers uebernehmen: aktuellen Inhalt als neuen Stand merken (fehlt die Datei: aus dem Manifest nehmen). */
export function acceptPrueferTest(cwd: string, file: string): boolean {
  const name = nameOf(file)
  if (!name || name.includes('/') || name.includes('..') || IGNORED.has(name)) return false
  const m = readManifest(cwd) ?? { task: '', createdAt: Date.now(), files: {} }
  const p = join(prueferDir(cwd), name)
  if (existsSync(p)) m.files[name] = testHash(readFileSync(p))
  else delete m.files[name]
  writeManifest(cwd, m)
  return true
}

/** Alles zuruecksetzen: alle Prueftests, Pruefsummen (auch die Kopie im Datenordner) und den Ausgangsstand loeschen. */
export function resetPrueferTests(cwd: string): void {
  try {
    rmSync(prueferDir(cwd), { recursive: true, force: true })
  } catch {
    /* Windows: Datei offen - Manifest trotzdem weg */
  }
  removeManifests(cwd)
}
