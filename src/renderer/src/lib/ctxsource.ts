// Welle 15 Punkt 8 (Plattform-Neutralitaet): woher das Kontextfenster stammt und was Forge mit einer fehlenden Modell-ID macht -
// Texte fuer Kontext-Anzeige, Kontext-Dialog und "Verbindung testen" (Einstellungen → Verbindung).
import { DEFAULT_CONTEXT_WINDOW, type ContextWindowSource } from '../../../core/types'

/** Kurzer Zusatz hinter der Zahl: "geschätzt", "zuletzt gemessen" (Welle 16), "aus der Einstellung" oder nichts (vom Server bzw. unbekannt). */
export function windowSourceTag(source: ContextWindowSource | undefined): string {
  if (source === 'estimated') return 'geschätzt'
  if (source === 'remembered') return 'zuletzt gemessen'
  if (source === 'settings') return 'aus der Einstellung'
  return ''
}

/** Erklaerung (Tooltip/Hinweiszeile) zur Herkunft des Kontextfensters. '' = vom Server gemeldet bzw. unbekannt. */
export function windowSourceHint(source: ContextWindowSource | undefined): string {
  if (source === 'estimated') return `Geschätzt: Der Modell-Server hat seine Kontextgröße (n_ctx) nicht gemeldet – Forge rechnet vorläufig mit ${DEFAULT_CONTEXT_WINDOW.toLocaleString('de-DE')} Token. Stimmt das nicht, unter Einstellungen → Modell → „Kontextfenster“ den echten Wert eintragen.`
  if (source === 'remembered') return 'Zuletzt gemessen: Der Modell-Server antwortet gerade (noch) nicht – z. B. weil er das Modell nach dem Start lädt. Forge rechnet mit der Kontextgröße (n_ctx), die dieser Server für dieses Modell zuletzt gemeldet hat, und liest sie nach der ersten Antwort neu.'
  if (source === 'settings') return 'Aus der Einstellung „Kontextfenster“ (Einstellungen → Modell). 0 = Forge fragt den Server.'
  return ''
}

/** "77.824 Token (geschätzt)" bzw. "unbekannt". */
export function windowText(win: number, source: ContextWindowSource | undefined, unit = ' Token'): string {
  if (!win) return 'unbekannt'
  const tag = windowSourceTag(source)
  return `${win.toLocaleString('de-DE')}${unit}${tag ? ` (${tag})` : ''}`
}

/** Ergebnis von "Verbindung testen". */
export function probeText(r: { contextWindow: number; source?: ContextWindowSource; modelFallback?: { text: string } }): string {
  const base = `Verbunden · Kontextfenster ${windowText(r.contextWindow, r.source)}`
  return r.modelFallback ? `${base} · ${r.modelFallback.text}` : base
}
