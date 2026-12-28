// Vorschau-Seite anhalten, solange sie niemand sieht (Reiter zu, Fenster verdeckt oder minimiert): Chromium bremst ihre Zeitgeber dann nur,
// ein Takt von 10 ms liefe im verdeckten Fenster sogar ungebremst weiter. „Eingefroren“ laeuft in ihr gar nichts mehr; beim Zurueckkommen
// geht es an derselben Stelle weiter. Entladen wird sie von der Oberflaeche (components/panel/Seitenfenster.tsx).
import type { BrowserWindow, WebContents } from 'electron'
import type { Haenger } from './preview-haenger'

const ruht = new WeakSet<WebContents>()
/** Waechter je Seite: eine haengende laesst sich nicht anhalten, nur beenden. */
export const haengerVon = new WeakMap<WebContents, Haenger>()
/** Reihenfolge halten: anhalten und weiterlaufen lassen koennen dicht aufeinander folgen. */
const reihe = new WeakMap<WebContents, Promise<void>>()

async function setze(g: WebContents, an: boolean): Promise<void> {
  if (g.isDestroyed() || ruht.has(g) === an) return
  if (an) {
    if (await haengerVon.get(g)?.beendeWennStumm()) return
    if (g.isDestroyed() || g.isCrashed()) return
    if (!g.debugger.isAttached()) g.debugger.attach('1.3')
    // Hat die Seite im angehaltenen Zustand neu geladen, gilt sie Chromium noch als eingefroren, obwohl die neue laeuft: erst loesen, dann anhalten
    await g.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' })
    await g.debugger.sendCommand('Page.setWebLifecycleState', { state: 'frozen' })
    ruht.add(g)
  } else {
    ruht.delete(g)
    if (!g.debugger.isAttached()) g.debugger.attach('1.3')
    await g.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' })
    g.debugger.detach()
  }
}
export function haltAn(g: WebContents | null, an: boolean): Promise<void> {
  if (!g) return Promise.resolve()
  const p = (reihe.get(g) ?? Promise.resolve()).then(() => setze(g, an)).catch(() => undefined)
  reihe.set(g, p)
  return p
}
export const angehalten = (g: WebContents): boolean => ruht.has(g)

/** Laedt die Seite neu, waehrend sie niemand sieht (Forge hat eine Datei geaendert), darf die neue erst fertig laden: beim Zurueckkommen steht sie da. */
const NACH_LADEN_MS = 300
/** Wird sie nie fertig, ist trotzdem bald Ruhe. */
const LADEN_HOECHSTENS_MS = 5000
let aufnahmen = 0
export function beobachteSeite(g: WebContents): void {
  let uhr: ReturnType<typeof setTimeout> | undefined
  const nach = (ms: number): void => { clearTimeout(uhr); if (sollRuhen() && !ruht.has(g)) uhr = setTimeout(() => { if (sollRuhen() && !aufnahmen) void haltAn(g, true) }, ms) }
  g.on('did-navigate', () => { ruht.delete(g); nach(LADEN_HOECHSTENS_MS) }) // angehalten war die alte Seite, die neue laeuft
  g.on('did-stop-loading', () => nach(NACH_LADEN_MS))
  g.once('destroyed', () => clearTimeout(uhr))
}
/** Bild einer Seite, die niemand sieht: kurz weiterlaufen lassen, damit sie die Aenderung mitbekommt, danach wieder anhalten. */
export async function wachFuer<T>(g: WebContents, f: () => Promise<T>): Promise<T> {
  aufnahmen++
  try {
    if (ruht.has(g)) { await haltAn(g, false); await new Promise((r) => setTimeout(r, 1200)) }
    return await f()
  } finally { if (!--aufnahmen && sollRuhen()) void haltAn(g, true) }
}

/** an = die Oberflaeche will die Seite anhalten (Reiter zu, Fenster verdeckt), zu = ihr Reiter ist nicht zu sehen, fenster = Fenster weg. */
export const ruhe = { an: false, zu: false, fenster: false }
export const sollRuhen = (): boolean => ruhe.an || ruhe.fenster
/** Minimiert oder ausgeblendet weiss der Hauptprozess selbst; „verdeckt“ meldet die Oberflaeche. */
export function beobachteFenster(win: BrowserWindow, gast: () => WebContents | null): void {
  let uhr: ReturnType<typeof setTimeout> | undefined
  const weg = (): void => { clearTimeout(uhr); uhr = setTimeout(() => { ruhe.fenster = true; void haltAn(gast(), true) }, 5000) }
  const da = (): void => { clearTimeout(uhr); if (!ruhe.fenster) return; ruhe.fenster = false; void haltAn(gast(), sollRuhen()) }
  win.on('hide', weg); win.on('minimize', weg)
  win.on('show', da); win.on('restore', da); win.on('focus', da)
  win.once('closed', () => clearTimeout(uhr))
}
