// Welle 41: Rechtsklick-Menue fuer Dateien im Chat - Pfadpruefung (rein, ohne Electron, in test/w41-file-menu.test.tsx geprueft).
//
// Der Pfad kommt aus dem Chat (Tool-Karten, Modelltext, Anhaenge) und ist damit NICHT vertrauenswuerdig. Oeffnen und "im Ordner
// zeigen" gibt es nur fuer Dateien im Arbeitsordner der Sitzung oder in Forges eigenem Anhang-Ordner (<Daten>/attachments).
// Relative Pfade zaehlen nur relativ zum Arbeitsordner. Windows: Gross/Klein egal (path.win32.relative), andere Laufwerke = draussen.
// Verknuepfungen (Symlinks), die aus dem Ordner hinauszeigen, werden abgelehnt (realpath von Datei und Wurzel vergleichen).
import { posix, win32 } from 'node:path'
import { pruefePfad, zeigePfad, type OrdnerSatz } from './ordner'

export interface FileGuardInput {
  path: string
  cwd: string
  /** Welle 74: alle Ordner des Projekts (dann gilt core/ordner.ts); fehlt = nur cwd. */
  folders?: OrdnerSatz
  /** Weitere erlaubte Wurzeln (nur fuer absolute Pfade), z. B. <Daten>/attachments. */
  extraRoots?: string[]
  platform?: NodeJS.Platform
  /** realpath des Systems; null = existiert nicht. Ohne: keine Symlink-Pruefung (nur lexikalisch). */
  realpath?: (p: string) => string | null
}

export type FileGuardResult =
  | { ok: true; abs: string; rel: string | null; root: string; exists: boolean }
  | { ok: false; reason: string }

const lib = (platform?: NodeJS.Platform): typeof posix => (platform === 'win32' ? win32 : posix)

/** Relativer Pfad von root zu target ('' = root selbst) oder null, wenn target ausserhalb liegt. */
export function relInside(root: string, target: string, platform?: NodeJS.Platform): string | null {
  const P = lib(platform)
  const rel = P.relative(P.resolve(root), P.resolve(target))
  if (rel === '') return ''
  if (P.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + P.sep) || rel.startsWith('../')) return null
  return rel
}

/** Zeilenangabe "datei.ts:12" bzw. "datei.ts:10-20" abtrennen (wie im Chat angezeigt). Windows-Laufwerk "C:" bleibt. */
export function stripLineRef(ref: string): string {
  return ref.trim().replace(/:(\d+)(?:-\d+)?$/, '')
}

export function guardFilePath(i: FileGuardInput): FileGuardResult {
  const P = lib(i.platform)
  const raw = stripLineRef(i.path ?? '')
  if (!raw || raw.includes('\0') || raw.length > 4096) return { ok: false, reason: 'Kein gültiger Dateipfad.' }
  if (!i.cwd) return { ok: false, reason: 'Dieser Chat hat keinen Arbeitsordner.' }
  if (i.folders) {
    const z = pruefePfad(i.folders, raw, 'lesen', i.realpath ? { realpath: i.realpath, exists: (p) => i.realpath!(p) !== null } : undefined)
    if (z.ok) return { ok: true, abs: z.abs, rel: zeigePfad(i.folders, z.abs), root: z.folder.path, exists: i.realpath ? i.realpath(z.abs) !== null : true }
    if (z.why === 'blocked' && !(i.extraRoots ?? []).some((r) => z.abs && relInside(r, z.abs, i.platform) !== null)) return { ok: false, reason: z.message }
  }
  const absolute = P.isAbsolute(raw)
  const abs = absolute ? P.resolve(raw) : P.resolve(i.cwd, raw)
  // Relative Pfade nur im Arbeitsordner; absolute auch in den Zusatz-Wurzeln (Forge-Anhaenge)
  const roots = [i.cwd, ...(absolute ? (i.extraRoots ?? []).filter(Boolean) : [])]
  const root = roots.find((r) => relInside(r, abs, i.platform) !== null)
  if (root === undefined) return { ok: false, reason: 'Die Datei liegt außerhalb des Projektordners – Forge öffnet sie nicht.' }
  let exists = true
  if (i.realpath) {
    const real = i.realpath(abs)
    exists = real !== null
    if (real !== null) {
      const realRoot = i.realpath(root) ?? root
      if (relInside(realRoot, real, i.platform) === null) return { ok: false, reason: 'Die Datei ist eine Verknüpfung, die aus dem Projektordner hinauszeigt – Forge öffnet sie nicht.' }
    }
  }
  const relCwd = root === i.cwd ? relInside(i.cwd, abs, i.platform) : null
  return { ok: true, abs, rel: relCwd === null ? null : relCwd.split(P.sep).join('/') || '.', root, exists }
}
