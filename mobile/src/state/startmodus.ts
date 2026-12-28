// Womit beginnt ein neuer Chat? Mit der Einstellung des PCs „Neue Chats starten in“, nicht mit dem, was zuletzt in einem anderen Chat galt.
import { CH, type Mode } from '../lib/types'
import { call, getState, set } from './store'
import { einstellung } from './taten'

const MODI: readonly string[] = ['auto', 'accept_edits', 'manual', 'plan']

/** Kamen die Einstellungen nicht ueber die jetzige Verbindung, erst holen. Sagt der PC nichts, fragt Forge lieber nach. */
export async function startModus(): Promise<Mode> {
  let st = getState().pcSettings
  if (!st || getState().pcSettingsSeit !== getState().connectedAt) {
    try {
      const neu = await call<Record<string, unknown> | null>(CH.SETTINGS_GET)
      if (neu && typeof neu === 'object') { st = neu; set((s) => ({ pcSettings: neu, pcSettingsSeit: s.connectedAt })) }
    } catch { /* dann gilt der letzte bekannte Stand */ }
  }
  const m = einstellung<string>(st, 'agent.defaultMode')
  return m && MODI.includes(m) ? (m as Mode) : 'manual'
}
