// Welle 19 Punkt 4: Anzeige des Vertrauensberichts (rein, ohne React). Gleich in mobile/src/lib/trust.ts (App).
import type { PrueferStatus, TrustLevel, TrustReport } from '../../../core/types'

/** Erklaerung je Einstufung (einfache Sprache). */
export const TRUST_HELP: Record<TrustLevel, string> = {
  belegt: 'Tests, die den Code nicht kannten (nur aus deiner Aufgabe geschrieben), laufen alle grün.',
  teilweise: 'Ein Teil der unabhängigen Tests ist grün – der Rest ist rot oder konnte nicht laufen.',
  kompiliert: 'Der Code baut bzw. startet, aber kein unabhängiger Test belegt das Verhalten.',
  ungeprueft: 'Es konnte nichts automatisch geprüft werden.',
  pruefer_fehler: 'Der Prüfer selbst ist gescheitert: kein einziger Test ist gelaufen. Das sagt nichts über deinen Code – die Ursache steht dabei.'
}

/** Welle 22: Kopfzeile des Berichts. Bei "pruefer_fehler" mit Ursache (roter Kopf), sonst "Vertrauensbericht: <Einstufung>". */
export function trustHeadline(r: TrustReport): string {
  if (r.level === 'pruefer_fehler') return `Prüfer konnte nicht testen – Ursache: ${r.cause ?? 'unbekannt'}`
  return `Vertrauensbericht: ${r.levelText}`
}

export function statusText(s: PrueferStatus): string {
  switch (s) {
    case 'gruen': return 'grün'
    case 'rot': return 'rot'
    case 'zeitlimit': return 'Zeitlimit'
    case 'nicht_ausgefuehrt': return 'nicht ausgeführt'
    case 'manipuliert': return 'manipuliert'
  }
}

export function verdictText(v: 'code_falsch' | 'test_falsch' | 'mehrdeutig'): string {
  return v === 'code_falsch' ? 'Code falsch' : v === 'test_falsch' ? 'Test falsch' : 'mehrdeutig'
}

/** Kennzahlen als kurze Zeilen. */
export function trustFacts(r: TrustReport): string[] {
  const out = [`${r.tests} unabhängige Testdatei(en): ${r.green} grün, ${r.red} rot`]
  if (r.cases) out.push(`${r.cases} beschriebene Fälle${r.edgeCases.length ? ` – Sonderfälle: ${r.edgeCases.join(', ')}` : ''}`)
  if (r.found || r.rounds) out.push(`${r.found} Fehler gefunden, ${r.fixed} behoben (${r.rounds} Runde${r.rounds === 1 ? '' : 'n'})`)
  // Gegenpruefung F3: alte Meldungen der strengen Projekt-Pruefungen getrennt (kein Befund dieses Auftrags)
  if (r.repaired?.length) out.push(`${r.repaired.length} Prüftest(s) technisch repariert und erneut ausgeführt (${[...new Set(r.repaired.map((x) => x.kind))].join(', ')})`)
  if (r.preexisting?.length) out.push(`Schon vorher rot (vor dem ersten Prüfer-Lauf, nicht behoben): ${r.preexisting.join(', ')}`)
  return out
}

// ---- Welle 33: kompakte Karte (minimiert als Standard, auf-/zuklappbar, schliessbar, wieder aufrufbar) ----
// Der Zustand je Sitzung und Bericht liegt nur in der Oberflaeche (localStorage) - er geht nie ans Modell.

/** zu = eine Zeile (Standard), offen = ganzer Bericht, geschlossen = nur Link „Vertrauensbericht anzeigen“. */
export type TrustView = 'zu' | 'offen' | 'geschlossen'

/** Eine Zeile fuer die minimierte Karte, z. B. „Vertrauensbericht: nur kompiliert · 0/1 grün · 6 selbst prüfen · 7 nicht geprüft“. */
export function trustLine(r: TrustReport): string {
  const parts = [r.level === 'pruefer_fehler' ? 'Prüfer konnte nicht testen' : `Vertrauensbericht: ${r.levelText}`, `${r.green}/${r.tests} grün`]
  if (r.red) parts.push(`${r.red} rot`)
  if (r.checklist.length) parts.push(`${r.checklist.length} selbst prüfen`)
  if (r.notChecked.length) parts.push(`${r.notChecked.length} nicht geprüft`)
  return parts.join(' · ')
}

/** Farbig markieren (bleibt trotzdem zu): rote Tests, manipulierte Tests oder Prüfer gescheitert. */
export function trustAlert(r: TrustReport): boolean {
  return r.red > 0 || r.level === 'pruefer_fehler' || r.files.some((f) => f.status === 'manipuliert' || f.status === 'rot')
}

const VIEW_KEY = 'forge.trustView'
const VIEW_MAX = 200
type ViewStore = Pick<Storage, 'getItem' | 'setItem'>
const listeners = new Set<() => void>()

function storage(): ViewStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function readViews(s: ViewStore | null): Record<string, TrustView> {
  try {
    const v = JSON.parse(s?.getItem(VIEW_KEY) ?? '{}') as Record<string, TrustView>
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/** Schluessel je Sitzung und Bericht (Zeitpunkt des Berichts). */
export const trustViewKey = (sessionId: string, reportAt: number): string => `${sessionId}:${reportAt}`

export function loadTrustView(key: string, s: ViewStore | null = storage()): TrustView {
  const v = readViews(s)[key]
  return v === 'offen' || v === 'geschlossen' ? v : 'zu'
}

export function saveTrustView(key: string, view: TrustView, s: ViewStore | null = storage()): void {
  const all = readViews(s)
  delete all[key]
  all[key] = view
  const keys = Object.keys(all)
  for (const k of keys.slice(0, Math.max(0, keys.length - VIEW_MAX))) delete all[k]
  try {
    s?.setItem(VIEW_KEY, JSON.stringify(all))
  } catch {
    /* Speicher voll/gesperrt - Zustand gilt dann nur bis zum Neuladen */
  }
  for (const l of listeners) l()
}

/** Aenderungen mitbekommen (z. B. Befehls-Palette „Vertrauensbericht“ oeffnet die Karte). */
export function onTrustView(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
