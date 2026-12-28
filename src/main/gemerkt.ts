// Was sich die Oberflaeche selbst merkt (localStorage: zuletzt offener Chat, Seitenfenster …), gleich auf die Platte schreiben. Chromium laesst
// sich damit sonst bis zu einer Minute Zeit; nach einem Absturz oder Stromausfall ginge dann der falsche Chat auf.
import { session } from 'electron'

export const GEMERKT_NACH_MS = 1000
let uhr: ReturnType<typeof setTimeout> | null = null
export function sichereGemerktes(): void {
  if (uhr) clearTimeout(uhr)
  uhr = null
  try { session.defaultSession.flushStorageData() } catch { /* nur Bequemlichkeit */ }
}
/** Die Oberflaeche hat sich etwas gemerkt; mehrere kurz nacheinander ergeben ein Schreiben. */
export function sichereGemerktesBald(): void { uhr ??= setTimeout(sichereGemerktes, GEMERKT_NACH_MS) }
