// Zustand der Oberflaeche ausserhalb der Daten: Fenster von unten (mit Unterseiten), kleines Fenster am Knopf, Meldung, grosses Bild.
// Eine Stelle fuer "Zurueck": zuerst schliesst sich, was obenauf liegt.
import { useSyncExternalStore } from 'react'
import type { IconName } from '../components/Icon'

export interface Seite {
  /** Name fuer den Vorleser und als Titel, wenn titel fehlt. */
  name: string
  titel?: React.ReactNode
  inhalt: React.ReactNode
  /** Eigene Kopfzeile statt Titel (Fotos). */
  kopf?: React.ReactNode
  /** Bleibt unten stehen, während der Inhalt rollt. */
  fuss?: React.ReactNode
  /** Von Anfang an ganz hoch. */
  voll?: boolean
  /** Ohne Abdunkeln: das Eingabefeld rutscht darueber und bleibt bedienbar (Fotos). */
  frei?: boolean
  hoehe?: string
  klasse?: string
}
export interface MenuePunkt { symbol: IconName; text: string; klein?: string; tun: () => void; rot?: boolean; aus?: boolean }
export interface Menue { an: DOMRect; punkte: (MenuePunkt | null)[]; unten: boolean }
export interface Meldung { nr: number; text: string; knopf?: string; tun?: () => void }
export interface GrossesBild { bilder: { name: string; datei?: string; url?: string }[]; i: number }

interface Ui { seiten: Seite[]; wie: '' | 'vor' | 'zur'; menue: Menue | null; meldung: Meldung | null; gross: GrossesBild | null }
let ui: Ui = { seiten: [], wie: '', menue: null, meldung: null, gross: null }
/** Meldung ohne Uhr: „Darf Forge das?“, waehrend etwas ueber dem Chat liegt. */
let bleibt: Meldung | null = null
const hoerer = new Set<() => void>()
function setze(p: Partial<Ui>): void {
  ui = { ...ui, ...p }
  if (bleibt && !chatVerdeckt()) { if (ui.meldung?.nr === bleibt.nr) ui.meldung = null; bleibt = null } // der Chat ist wieder zu sehen
  hoerer.forEach((f) => f())
}
export const uiStand = (): Ui => ui
export function useUi<T>(sel: (u: Ui) => T): T {
  return useSyncExternalStore((l) => { hoerer.add(l); return () => { hoerer.delete(l) } }, () => sel(ui), () => sel(ui))
}

export function fenster(s: Seite): void { setze({ seiten: [s], wie: '', menue: null }) }
/** Unterseite im selben Fenster (der Zurueck-Pfeil links fuehrt zurueck). */
export function weiter(s: Seite): void { setze({ seiten: [...ui.seiten, s], wie: 'vor' }) }
export function eineZurueck(): void { if (ui.seiten.length > 1) setze({ seiten: ui.seiten.slice(0, -1), wie: 'zur' }); else fensterZu() }
export function fensterZu(): void { if (ui.seiten.length) setze({ seiten: [], wie: '' }) }

/** Liegt etwas ueber dem Chat (Fenster von unten oder grosses Bild)? */
export const chatVerdeckt = (): boolean => !!ui.gross || ui.seiten.length > 0
/** Alles weg, was ueber der Seite liegt. */
export function allesZu(): void { setze({ gross: null, menue: null, seiten: [], wie: '' }) }

export function menue(knopf: Element, punkte: (MenuePunkt | null)[], unten = false): void { setze({ menue: { an: knopf.getBoundingClientRect(), punkte, unten } }) }
export function menueZu(): void { if (ui.menue) setze({ menue: null }) }

export function gross(bilder: GrossesBild['bilder'], i = 0): void { if (bilder.length) setze({ gross: { bilder, i } }) }
export function grossZu(): void { if (ui.gross) setze({ gross: null }) }

let nr = 0
let uhr: ReturnType<typeof setTimeout> | undefined
/** Wie lange eine Meldung steht: lange Texte laenger, mit Knopf mindestens 8 Sekunden. */
const dauer = (text: string, knopf?: string): number => Math.max(knopf ? 8000 : 0, Math.min(20_000, 2200 + Math.max(0, text.length - 40) * 60))
/** Kurze Meldung oben, auf Wunsch mit Knopf ("Rückgängig"). bleibt: ohne Uhr, solange etwas ueber dem Chat liegt (bleibendeWeg nimmt sie weg);
 *  kommt eine andere dazwischen, steht sie danach wieder da. */
export function melde(text: string, knopf?: string, tun?: () => void, o: { bleibt?: boolean } = {}): void {
  clearTimeout(uhr)
  const m: Meldung = { nr: ++nr, text, ...(knopf ? { knopf, tun } : {}) }
  if (o.bleibt) bleibt = m
  setze({ meldung: m })
  if (!o.bleibt) uhr = setTimeout(() => { if (ui.meldung?.nr === m.nr) setze({ meldung: bleibt }) }, dauer(text, knopf))
}
/** Weg mit der Meldung (angetippt). Lag darunter eine bleibende, steht die wieder da. */
export function meldungWeg(): void {
  clearTimeout(uhr)
  if (bleibt && ui.meldung?.nr === bleibt.nr) bleibt = null
  if (ui.meldung) setze({ meldung: bleibt })
}
/** Die bleibende Meldung hat sich erledigt. */
export function bleibendeWeg(): void { const b = bleibt; bleibt = null; if (b && ui.meldung?.nr === b.nr) setze({ meldung: null }) }

/** Zurueck-Taste und Zurueck-Geste: true = es war etwas offen und ist jetzt zu. */
export function schliesseOberstes(): boolean {
  if (ui.gross) { grossZu(); return true }
  if (ui.menue) { menueZu(); return true }
  if (ui.seiten.length) { eineZurueck(); return true }
  return false
}
/** Nur fuer Tests. */
export function uiVergessen(): void { clearTimeout(uhr); bleibt = null; ui = { seiten: [], wie: '', menue: null, meldung: null, gross: null } }
