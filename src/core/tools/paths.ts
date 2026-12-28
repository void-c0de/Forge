// Pfadaufloesung der Werkzeuge: erlaubt sind nur die Ordner des Projekts (Welle 74: mehrere, siehe core/ordner.ts).
import { lstatSync, realpathSync } from 'node:fs'
import type { FolderAccess } from '../types'
import { aufloesen, echterPfad, fremdeFreigabe, pruefePfad, zeigePfad, type OrdnerFs, type OrdnerPruefung, type Wurzel } from '../ordner'

export class ToolError extends Error {}

/** Echtes Dateisystem: .native loest unter Windows auch 8.3-Kurznamen und die Schreibweise auf. */
export const echtesFs: OrdnerFs = {
  realpath: (p) => { try { return realpathSync.native(p) } catch { return null } },
  exists: (p) => { try { lstatSync(p); return true } catch { return false } }
}

/** Alle Ordner des Laufs, sonst nur der Arbeitsordner. */
export const orte = (ctx: { cwd: string; folders?: Wurzel }): Wurzel => ctx.folders ?? ctx.cwd

export function pfadInfo(w: Wurzel, p: string | undefined, access: FolderAccess = 'lesen'): OrdnerPruefung {
  return pruefePfad(w, p, access, typeof w === 'string' ? echtesFs : w.fs ?? echtesFs)
}

/** Wohin fuehrt der Pfad wirklich (Verknuepfungen und Ordnernamen aufgeloest)? null = nicht feststellbar. Nur zum Vergleichen, keine Erlaubnis. */
export function echterOrt(w: Wurzel, p: string): string | null {
  const abs = aufloesen(w, p)
  if (abs === null || fremdeFreigabe(w, abs)) return abs
  return echterPfad(abs, typeof w === 'string' ? echtesFs : w.fs ?? echtesFs, typeof w === 'string' ? undefined : w.platform)
}

/** Absoluter Pfad zum Lesen; ausserhalb der Ordner: ToolError. */
export function resolveInCwd(w: Wurzel, p: string | undefined): string {
  const r = pfadInfo(w, p)
  if (!r.ok) throw new ToolError(r.message)
  return r.abs
}

/** Absoluter Pfad zum Schreiben, Aendern, Loeschen oder fuer Befehle: nur Hauptordner und Ordner mit „Darf ändern“. */
export function resolveForWrite(w: Wurzel, p: string | undefined): string {
  const r = pfadInfo(w, p, 'aendern')
  if (!r.ok) throw new ToolError(r.message)
  return r.abs
}

export function toRel(w: Wurzel, abs: string): string {
  return zeigePfad(w, abs)
}
