// Die Nummern von Forge, fuer PC und Handy gleich: „Build 115“, danach „Build 115 - Hotfix 1“, „Build 115 - Hotfix 2“ und so weiter.
// Ein grosses Update erhoeht build und setzt hotfix auf 0, ein kleiner Patch erhoeht nur hotfix. Gezaehlt wird in build/ausgabe.json
// (scripts/ausgabe.mjs). Aeltere Angaben kennen nur build: Fehlt hotfix, ist es 0. Rein, ohne Importe.

export interface Ausgabe { build: number; hotfix?: number }
/** Viele Stellen kennen nur die Build-Nummer: Eine blosse Zahl ist der Build ohne Hotfix. */
export type AusgabeOderBuild = Ausgabe | number

/** So viele Hotfixe je Build: Am Handy steckt die Nummer in zwei Stellen des versionCode (build * 100 + hotfix). */
export const HOTFIX_MAX = 99

const alsAusgabe = (a: AusgabeOderBuild): Ausgabe => (typeof a === 'number' ? { build: a } : a)

/** groesser 0: a ist neuer, kleiner 0: b ist neuer, 0: gleich. Erst zaehlt der Build, dann der Hotfix. */
export function vergleicheAusgabe(a: AusgabeOderBuild, b: AusgabeOderBuild): number {
  const x = alsAusgabe(a), y = alsAusgabe(b)
  return x.build - y.build || (x.hotfix ?? 0) - (y.hotfix ?? 0)
}

/** „Build 115 - Hotfix 1“, ohne Hotfix nur „Build 115“. */
export function ausgabeText(a: AusgabeOderBuild): string {
  const { build, hotfix } = alsAusgabe(a)
  return `Build ${build}${hotfix ? ` - Hotfix ${hotfix}` : ''}`
}
