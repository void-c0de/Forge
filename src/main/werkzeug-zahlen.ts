// Welle 88: Messlatte - Zähler der Läufe in <Datenordner>/werkzeug-zahlen.json. NUR Zahlen (core/werkzeug-zahlen.ts): keine Inhalte,
// keine Pfade, keine Texte. Geschrieben wird genau einmal je Laufende (kleine Datei, atomar) - nie je Token, kein Zeitgeber.
// Kein Electron-Import: der Pfad wird hereingereicht (testbar).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { addiereZahlen, leereZahlen, saubereZahlen, type LaufStand, type WerkzeugZahlen } from '../core/werkzeug-zahlen'

export const ZAHLEN_DATEI = 'werkzeug-zahlen.json'

/** summe = alle Läufe seit `seit`, letzter = nur der jüngste Lauf (damit liest der Benchmark die Zahlen genau eines Laufs). */
export interface ZahlenDatei {
  version: 1
  laeufe: number
  seit: number
  zuletzt: number
  summe: WerkzeugZahlen
  letzter: WerkzeugZahlen
}

export function leseZahlen(dir: string): ZahlenDatei {
  const leer: ZahlenDatei = { version: 1, laeufe: 0, seit: 0, zuletzt: 0, summe: leereZahlen(), letzter: leereZahlen() }
  const p = join(dir, ZAHLEN_DATEI)
  if (!existsSync(p)) return leer
  try {
    const j = JSON.parse(readFileSync(p, 'utf8')) as Partial<ZahlenDatei> | null
    if (!j || typeof j !== 'object') return leer
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0)
    return { version: 1, laeufe: n(j.laeufe), seit: n(j.seit), zuletzt: n(j.zuletzt), summe: saubereZahlen(j.summe), letzter: saubereZahlen(j.letzter) }
  } catch {
    return leer // kaputte Datei: neu anfangen, nie den Lauf stören
  }
}

/** Zähler eines beendeten Laufs dazuzählen. Wirft nie (Messwerte dürfen keinen Lauf stören); false = nicht geschrieben. */
export function verbucheZahlen(dir: string, lauf: WerkzeugZahlen | undefined, jetzt = Date.now()): boolean {
  if (!lauf) return false
  try {
    const alt = leseZahlen(dir)
    const letzter = saubereZahlen(lauf)
    const neu: ZahlenDatei = { version: 1, laeufe: alt.laeufe + 1, seit: alt.seit || jetzt, zuletzt: jetzt, summe: addiereZahlen(alt.summe, letzter), letzter }
    writeFileAtomicSync(join(dir, ZAHLEN_DATEI), JSON.stringify(neu))
    return true
  } catch {
    return false
  }
}

// ---- Stand je Lauf (Server, Denkstufe, Build, Commit): beim Start gemerkt, am Laufende einmal abgeholt ----
const staende = new Map<string, LaufStand>()
const MERK_MAX = 50

export function merkeLaufStand(runId: string, stand: LaufStand): void {
  staende.set(runId, stand)
  if (staende.size > MERK_MAX) staende.delete(staende.keys().next().value!) // nie abgeholt (Abbruch vor dem Start): nicht anwachsen
}

export function nimmLaufStand(runId: string): LaufStand {
  const s = staende.get(runId) ?? {}
  staende.delete(runId)
  return s
}
