// Welle 74: Ruhe fuer das Modell. Ein sichtbares, untaetiges Forge zeichnet NICHTS (gemessen: Dauer-Animationen in Monitorfrequenz
// kosteten die Engine rund ein Viertel ihres Tempos, weil Grafik und Modell denselben Speicher benutzen). Darum gibt es keine endlose
// CSS-Animation mehr. Die Zeichen fuer „hier laeuft etwas" (Punkt, Laderad) wechseln ueber zwei Attribute am <html>-Element:
//   data-tick    0/1        Punkt hell/dunkel        (styles/base.css, „Lebenszeichen")
//   data-viertel 0..3       Laderad je eine Vierteldrehung weiter
// hoechstens zwei Wechsel je Sekunde, nur solange wirklich etwas laeuft und jemand zusieht (lib/takt.ts).
import { langsamAn, PULS_MS } from './takt'

/** Nach dieser Zeit ohne Eingabe blinkt auch der Strich im Eingabefeld nicht mehr (html[data-ruhig], styles/base.css). */
export const STRICH_RUHT_MS = 10_000
/** Blinkender Strich = zwei Bilder je Sekunde, auch wenn niemand tippt. Er bleibt stehen, bis wieder getippt oder geklickt wird. */
export function strichRuhe(root: HTMLElement): () => void {
  let zuletzt = performance.now()
  let timer: ReturnType<typeof setTimeout> | null = null
  const stellen = (ms: number): void => {
    timer = setTimeout(() => {
      timer = null
      const rest = STRICH_RUHT_MS - (performance.now() - zuletzt)
      if (rest > 50) stellen(rest)
      else root.dataset.ruhig = ''
    }, ms)
  }
  const wach = (): void => {
    zuletzt = performance.now()
    if ('ruhig' in root.dataset) delete root.dataset.ruhig
    if (timer === null) stellen(STRICH_RUHT_MS)
  }
  const arten = ['keydown', 'pointerdown', 'focusin'] as const
  arten.forEach((a) => window.addEventListener(a, wach, { passive: true }))
  wach()
  return () => { arten.forEach((a) => window.removeEventListener(a, wach)); if (timer !== null) clearTimeout(timer); delete root.dataset.ruhig }
}

/** Laeuft gerade etwas, das ein Lebenszeichen braucht? (irgendein Auftrag, ein Nebenaufruf des Modells, der startende Server; Welle 91: das
 *  Zusammenfassen des Verlaufs - seine Zeile im Chat zeigt das Laderad) */
export function brauchtPuls(s: { activeRunId: string | null; llmBusy?: boolean; runs?: { status: string }[]; serverStatus?: { state?: string } | null; kuerzend?: Record<string, { stand: string }> }): boolean {
  return !!s.activeRunId || s.llmBusy === true || !!s.runs?.some((r) => r.status === 'running' || r.status === 'queued') || s.serverStatus?.state === 'starting'
    || (!!s.kuerzend && Object.values(s.kuerzend).some((k) => k.stand === 'laeuft'))
}

/** Puls einschalten; Rueckgabe = aus (Attribute weg, kein Timer mehr). */
export function pulsAn(root: HTMLElement): () => void {
  let n = 0
  const setze = (): void => { root.dataset.tick = String(n % 2); root.dataset.viertel = String(n % 4) }
  setze()
  const aus = langsamAn(() => { n++; setze() }, PULS_MS)
  return () => { aus(); delete root.dataset.tick; delete root.dataset.viertel }
}
