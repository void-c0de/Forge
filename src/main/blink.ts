// Welle 18 Paket A: Mittelklick-Schnellscrollen ueber den Blink-Schalter MiddleClickAutoscroll (wie in Chrome unter Windows:
// Mittelklick -> Anker, Maus vom Anker wegbewegen = scrollen, Tempo nach Abstand). Geprueft im gebauten Electron 44 unter xvfb:
// mit Schalter scrollt Chromium selbst (kein auxclick), ohne Schalter passiert nichts - dann uebernimmt der Ersatz im Renderer
// (src/renderer/src/lib/autoscroll.ts). Bewusst OHNE Electron-Import (testbar); index.ts ruft applyBlinkFeatures vor app.whenReady().
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readPointerInfo } from './datadir'

export const MIDDLE_CLICK_FEATURE = 'MiddleClickAutoscroll'

/** Teil von Electrons app.commandLine, den wir brauchen (im Test ein einfaches Objekt). */
export interface CommandLineLike {
  getSwitchValue(name: string): string
  appendSwitch(name: string, value?: string): void
}

/**
 * Blink-Merkmale zusammenfuehren: vorhandene Werte (z. B. von --enable-blink-features=... beim Start oder einem anderen Modul)
 * bleiben erhalten, nichts doppelt. appendSwitch ersetzt den Wert des Schalters - ohne Zusammenfuehren ginge ein Merkmal verloren.
 */
export function mergeBlinkFeatures(existing: string | undefined, add: readonly string[]): string {
  const parts = (existing ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  for (const f of add) if (f && !parts.includes(f)) parts.push(f)
  return parts.join(',')
}

/**
 * Schalter ui.<key> synchron aus settings.json lesen (vor app.whenReady, ohne Sperre/Umzug-Logik): gemeinsamer Datenordner ueber
 * den Zeiger datadir.json, wenn er existiert, sonst der Standardordner. Fehlt/kaputt -> Standardwert.
 */
export function readUiFlag(baseDir: string, key: string, fallback: boolean): boolean {
  let dir = baseDir
  try {
    const ptr = readPointerInfo(baseDir)?.dir
    if (ptr && statSync(ptr).isDirectory()) dir = ptr
  } catch {
    /* Standardordner */
  }
  const file = join(dir, 'settings.json')
  if (!existsSync(file)) return fallback
  try {
    const v = (JSON.parse(readFileSync(file, 'utf8')) as { ui?: Record<string, unknown> })?.ui?.[key]
    return typeof v === 'boolean' ? v : fallback
  } catch {
    return fallback
  }
}

/**
 * Mittelklick-Schnellscrollen einschalten, wenn ui.middleClickScroll an ist (Standard an). FORGE_BLINK_AUTOSCROLL=0 laesst den
 * Schalter weg (Fehlersuche/Test des Ersatz-Scrollens im Renderer). Liefert den neuen Wert von enable-blink-features bzw. null.
 */
export function applyBlinkFeatures(cmd: CommandLineLike, baseDir: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env['FORGE_BLINK_AUTOSCROLL'] === '0') return null
  if (!readUiFlag(baseDir, 'middleClickScroll', true)) return null
  const next = mergeBlinkFeatures(cmd.getSwitchValue('enable-blink-features'), [MIDDLE_CLICK_FEATURE])
  cmd.appendSwitch('enable-blink-features', next)
  return next
}
