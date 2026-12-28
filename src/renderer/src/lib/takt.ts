// Welle 74: EIN Takt fuer das ganze Fenster. Alles, was sich bewegt (laufender Text, Rollen, Ziehen), meldet sich hier an.
//   - hoechstens 60 Schlaege je Sekunde, auf jedem Bildschirm. Bei 240 Hz wird NICHT jedes Bild angefordert und verworfen (das hielte
//     die Grafik wach), sondern dazwischen geschlafen: ein Timer, dann genau ein requestAnimationFrame.
//   - meldet sich niemand an oder ist das Fenster verdeckt, laeuft nichts.
// Dazu der langsame Takt (halbe Sekunde und mehr) fuer Lebenszeichen und mitlaufende Sekunden - ebenfalls nur, solange jemand zusieht.
import { useSyncExternalStore } from 'react'

export const TAKT_MS = 1000 / 60
/** Lebenszeichen laufender Schritte: hoechstens zwei sichtbare Wechsel je Sekunde. */
export const PULS_MS = 500

type Schlag = (jetzt: number, dt: number) => void
const abos = new Set<Schlag>()
/** Zaehler fuer Tests und Messung (scripts/leistung.mjs). */
export const taktStand = { schlaege: 0 }

let timer: ReturnType<typeof setTimeout> | null = null
let bild: number | null = null
let soll = 0
let zuletzt = 0
let vorigesBild = 0
let periode = TAKT_MS // kuerzester Abstand zweier Bilder dieses Bildschirms

const verdeckt = (): boolean => typeof document !== 'undefined' && document.hidden === true
const kannBild = typeof requestAnimationFrame === 'function'

/** Wie lange bis zum naechsten Weckruf? Etwas vor dem Sollzeitpunkt, damit genau dieses Monitorbild noch erreicht wird (rein, testbar). */
export function warteBis(sollZeit: number, jetzt: number, bildPeriode: number): number {
  const vorlauf = Math.min(10, Math.max(1.5, bildPeriode * 0.6))
  return Math.max(0, sollZeit - vorlauf - jetzt)
}

function schlag(ts: number): void {
  bild = null
  if (!abos.size || verdeckt()) return
  const jetzt = Math.max(ts, 0)
  const abstand = jetzt - vorigesBild
  if (abstand > 1.5 && abstand < periode) periode = abstand
  vorigesBild = jetzt
  if (jetzt < soll - periode * 0.5 - 0.5) { anfordern(); return } // ein Bild zu frueh (schneller Bildschirm)
  const dt = zuletzt ? Math.min(250, Math.max(1, jetzt - zuletzt)) : TAKT_MS
  zuletzt = jetzt
  // Festes Raster statt „letztes Bild + 16,7": so bleiben es im Mittel genau 60, auch bei 144 Hz
  soll = Math.max(soll + TAKT_MS, jetzt + TAKT_MS * 0.4)
  taktStand.schlaege++
  for (const f of [...abos]) f(jetzt, dt)
  if (abos.size) planen()
}
function anfordern(): void {
  if (bild !== null) return
  if (kannBild) bild = requestAnimationFrame(schlag)
  else { bild = 0; timer = setTimeout(() => { timer = null; schlag(performance.now()) }, TAKT_MS) }
}
function planen(): void {
  if (timer !== null || bild !== null || verdeckt()) return
  const ms = warteBis(soll, performance.now(), periode)
  if (ms < 1) anfordern()
  else timer = setTimeout(() => { timer = null; anfordern() }, ms)
}
function halt(): void {
  if (timer !== null) { clearTimeout(timer); timer = null }
  if (bild !== null) { if (kannBild) cancelAnimationFrame(bild); bild = null }
  zuletzt = 0
}

/** Bei jedem Schlag aufrufen, bis die Rueckgabe aufgerufen wird. Innerhalb eines Schlags darf man sich abmelden. */
export function taktAn(f: Schlag): () => void {
  abos.add(f)
  if (abos.size === 1) { soll = Math.max(soll, performance.now()); zuletzt = 0 }
  planen()
  return () => { abos.delete(f); if (!abos.size) halt() }
}
/** Ersatz fuer ein einzelnes requestAnimationFrame: beim naechsten Schlag (hoechstens 60 je Sekunde statt Monitortakt). */
let einmalId = 0
const einmal = new Map<number, () => void>()
export function naechsterSchlag(f: (jetzt: number) => void): number {
  const id = ++einmalId
  const ab = taktAn((t) => { ab(); einmal.delete(id); f(t) })
  einmal.set(id, ab)
  return id
}
export function schlagAbsagen(id: number): void { einmal.get(id)?.(); einmal.delete(id) }
export const taktLaeuft = (): boolean => timer !== null || bild !== null

// ---- langsamer Takt ------------------------------------------------------------------------------------------------------------
interface Langsam { f: () => void; ms: number; faellig: number }
const langsame = new Set<Langsam>()
let lTimer: ReturnType<typeof setTimeout> | null = null
function lPlanen(): void {
  if (lTimer !== null) { clearTimeout(lTimer); lTimer = null }
  if (!langsame.size || verdeckt()) return
  let min = Infinity
  for (const l of langsame) min = Math.min(min, l.faellig)
  lTimer = setTimeout(() => {
    lTimer = null
    const t = performance.now()
    for (const l of [...langsame]) if (t >= l.faellig - 5) { l.faellig = Math.max(l.faellig + l.ms, t + l.ms / 2); l.f() }
    lPlanen()
  }, Math.max(10, min - performance.now()))
}
/** Hoechstens alle ms (mindestens PULS_MS) aufrufen, solange das Fenster zu sehen ist. Alle teilen sich einen Timer. */
export function langsamAn(f: () => void, ms: number = PULS_MS): () => void {
  const l: Langsam = { f, ms: Math.max(PULS_MS, ms), faellig: 0 }
  // gemeinsames Raster: gleiche Abstaende wecken gemeinsam, nicht einzeln
  l.faellig = (Math.floor(performance.now() / l.ms) + 1) * l.ms
  langsame.add(l)
  lPlanen()
  return () => { langsame.delete(l); lPlanen() }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (verdeckt()) { halt(); if (lTimer !== null) { clearTimeout(lTimer); lTimer = null } return }
    if (abos.size) { soll = performance.now(); planen() }
    for (const l of langsame) l.f() // mitlaufende Sekunden sofort richtig zeigen
    lPlanen()
  })
}

/** Mitlaufende Sekunden („seit 14 Sek."): zeichnet nur, solange an = true und das Fenster zu sehen ist. */
export function useSekunden(an = true): number {
  return useSyncExternalStore(an ? abonniereSekunde : nichts, jetztSekunde, jetztSekunde)
}
const jetztSekunde = (): number => Math.floor(Date.now() / 1000)
const abonniereSekunde = (f: () => void): (() => void) => langsamAn(f, 1000)
const nichts = (): (() => void) => () => undefined
