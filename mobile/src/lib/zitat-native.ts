// „Zitieren“ in der Auswahl-Leiste von Android (ForgeWebView.java, ForgeZitatPlugin.java). Gibt es den Eintrag nicht (Browser, Geraet mit eigener
// Leiste), bleibt der runde Knopf unter der Markierung (components/ZitatKnopf.tsx).
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

interface ForgeZitatApi {
  /** Darf der Eintrag gerade erscheinen? (Chat offen, Schreibmarke nicht im Eingabefeld, nichts ausserhalb des Verlaufs markiert) */
  setze(o: { an: boolean }): Promise<void>
  addListener(ev: 'zitieren' | 'leiste', cb: () => void): Promise<PluginListenerHandle>
}
const ForgeZitat = registerPlugin<ForgeZitatApi>('ForgeZitat')

export const zitatNativ = (): boolean => { try { return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('ForgeZitat') } catch { return false } }

/** zitieren: Eintrag angetippt. leiste: Android zeigt die Leiste mit unserem Eintrag. fremd: Markierung ausserhalb des Verlaufs. Liefert das Abmelden. */
export function hoereNativ(zitieren: () => void, leiste: () => void, fremd: () => boolean): () => void {
  if (!zitatNativ()) return () => undefined
  const griffe = [ForgeZitat.addListener('zitieren', zitieren), ForgeZitat.addListener('leiste', leiste)]
  let zuletzt: boolean | null = null
  const melde = (): void => {
    const e = document.activeElement
    const an = !(e instanceof HTMLElement && e.matches('textarea, input, [contenteditable]')) && !fremd()
    if (an === zuletzt) return
    zuletzt = an
    void ForgeZitat.setze({ an }).catch(() => undefined)
  }
  const spaeter = (): void => { setTimeout(melde, 0) }
  melde()
  document.addEventListener('focusin', melde)
  document.addEventListener('focusout', spaeter)
  document.addEventListener('selectionchange', melde)
  return () => {
    document.removeEventListener('focusin', melde)
    document.removeEventListener('focusout', spaeter)
    document.removeEventListener('selectionchange', melde)
    void ForgeZitat.setze({ an: false }).catch(() => undefined)
    for (const g of griffe) void g.then((h) => h.remove()).catch(() => undefined)
  }
}
