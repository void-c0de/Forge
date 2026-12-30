// Welle 74: Zahlen fuer den Reiter „Analyse“ - je Runde: was kam aus dem Cache, was war neu, was wurde noch einmal gelesen und warum. Grundlage sind
// die gemessenen Anfragen eines Auftrags (RunTelemetry.requests); gerechnet wird mit denselben Summen wie die Statuszeile (lauf-zahlen.ts).
// Fehlt ein Wert, bleibt er null - die Oberflaeche zeigt einen Strich. Rein, ohne Electron.
import { laufZahlen, type LaufZahlen } from './lauf-zahlen'
import type { RequestRecord, RunTelemetry } from './types'

export interface Runde {
  /** Auftrag, zu dem die Runde gehoert (1-basiert, in „dieser Chat“). */
  auftrag: number
  nummer: number
  gesamt: number
  cache: number
  neu: number
  doppelt: number
  /** ein bis zwei deutsche Saetze */
  grund: string
  /** Nebenaufruf (Kritiker, Lernen, Zusammenfassung). Fehlt = normale Runde. */
  neben?: string
  geschaetzt?: boolean
  ms?: number
}
export interface Zeiten { gesamt: number; lesen: number; denken: number; werkzeuge: number; schreiben: number; rest: number }
export interface Analyse {
  runden: Runde[]
  /** Runden, von denen nur noch die Summen da sind. */
  ohneEinzelwerte: number
  /** So oft wurde etwas unnoetig neu gelesen. null = nicht gemessen. */
  doppeltMal: number | null
  zahlen: LaufZahlen | null
  zeiten: Zeiten | null
}

/** Ab hier zaehlt „noch einmal gelesen“ (Analyse und Wartezeile); darunter ist es ein Rundungsfehler der Token-Schaetzung: 0. */
export const nennenswert = (doppelt: number, gesamt: number): number => (doppelt < 200 || doppelt < gesamt * 0.015 ? 0 : doppelt)

/** Name eines Zwischenaufrufs, wie ihn der Knopf nennt. */
const wofuer = (name: string): string => (name === 'Vorwärmen' ? 'Verlauf vorab einlesen' : name)

const KLARTEXT: [RegExp, string | ((m: RegExpExecArray) => string)][] = [
  [/^Nur neuer Text gelesen/, 'Nichts doppelt.'],
  [/^Neuer Chat: Systemprompt/, 'Der Chat beginnt: Anweisungen und Werkzeuge liest das Modell zum ersten Mal.'],
  [/^Etappe: frischer Kontext/, 'Eine neue Etappe beginnt mit leerem Gespräch. Das ist gewollt, dafür bleibt das Modell bei der Sache.'],
  [/^Kompression: Verlauf vorne gekürzt|^Verlauf vorne geändert/, 'Forge hat den Verlauf gekürzt, um Platz zu sparen. Alles, was danach kam, musste das Modell noch einmal lesen.'],
  [/^Nach Etappen: wieder/, 'Die Etappen sind fertig. Danach liest das Modell wieder den ganzen Chat.'],
  [/^Fix-Lauf: frischer/, 'Die Nachbesserung nach der Prüfung beginnt mit einem eigenen kleinen Gespräch. Das ist gewollt.'],
  [/^Huckepack-Kompression/, 'Das Modell musste ohnehin neu lesen. Forge hat den Verlauf vorher gekürzt, damit es schneller geht.'],
  [/^Nach dem Fix-Lauf/, 'Nach der Nachbesserung liest das Modell wieder den ganzen Chat.'],
  [/^Erster Aufruf dieses Chats seit dem Start/, 'Forge wurde neu gestartet. Der Chat lag nicht mehr im Gedächtnis des Modells.'],
  [/^Anderer Chat dazwischen/, 'Dazwischen war ein anderer Chat dran. Das Modell behält immer nur einen Chat im Gedächtnis, darum musste es diesen noch einmal lesen.'],
  [/^Forge-Zwischenaufruf \((.+?)\) hat den einzigen/, (m) => `Forge hat das Modell zwischendurch für etwas anderes gebraucht (${wofuer(m[1]!)}). Danach musste es den Chat noch einmal lesen.`],
  [/^Forge-Zwischenaufruf \((.+?)\) wurde abgebrochen/, (m) => `Eine Nebenaufgabe von Forge (${wofuer(m[1]!)}) wurde abgebrochen. Danach musste das Modell den Chat noch einmal lesen.`],
  [/^Modell neu geladen|^Modell war entladen/, 'Das Modell war zwischendurch entladen. Nach dem Laden kennt es nichts mehr und liest alles noch einmal.'],
  [/^Modell gewechselt/, 'Du hast das Modell gewechselt. Das neue kennt den Chat noch nicht.'],
  [/^Denkaufwand-Einstellung geändert/, 'Die Denk-Stufe wurde geändert. Sie steht ganz am Anfang, darum beginnt das Lesen von vorn.'],
  [/^Systemprompt geändert(?: \((.+)\))?/, (m) => `Die Anweisungen am Anfang haben sich geändert${m[1] ? ` (${m[1]})` : ''}. Darum beginnt das Lesen von vorn.`],
  [/^Tool-Liste geändert(?: \((.+)\))?/, (m) => `Die Liste der Werkzeuge hat sich geändert${m[1] ? ` (${m[1]})` : ''}. Darum beginnt das Lesen von vorn.`],
  [/^Chat-Vorlage hat die bisherigen Schritte/, 'Die Vorlage des Modells wirft alten Denktext weg, sobald du etwas Neues schreibst. Ab dort muss es noch einmal lesen.'],
  [/^Checkpoint-Rücksprung(?: ~([\d.]+) Tokens)?/, (m) => `Das Modell kann nur zu einem gespeicherten Zwischenstand zurück. Was danach kam, liest es noch einmal${m[1] ? ` (etwa ${m[1]} Token)` : ''}.`],
  [/^Der Server hat seinen Zwischenspeicher verworfen/, 'Der Modell-Server hat sein Gedächtnis verworfen, obwohl sich am Chat nichts geändert hat.'],
  [/^Nebenaufruf „(.+?)“ auf dem Chat-Verlauf/, 'Nur der kurze Auftrag dafür war neu.'],
  [/^Nebenaufruf „(.+?)“ mit eigenem Text/, 'Dafür brauchte Forge ein eigenes kurzes Gespräch. Danach liest das Modell den Chat noch einmal.']
]
/** Gespeicherter Grund in einfachen Worten; Unbekanntes bleibt woertlich stehen. */
export function grundInWorten(reason: string): string {
  const ab = /^Anfrage abgebrochen\. /.exec(reason)
  const r = ab ? reason.slice(ab[0].length) : reason
  for (const [re, t] of KLARTEXT) {
    const m = re.exec(r)
    if (m) return `${ab ? 'Diese Antwort wurde abgebrochen. ' : ''}${typeof t === 'string' ? t : t(m)}`
  }
  return reason
}

/** Was Forge nebenbei gefragt hat, in Worten fuer den Benutzer. */
const NEBEN: Readonly<Record<string, string>> = {
  Titel: 'Titel gefunden', Kritiker: 'noch einmal gegengelesen', Lernen: 'etwas gemerkt', 'Lernen aus Datei': 'aus einer Datei gelernt', Zusammenfassung: 'Verlauf zusammengefasst', Vorwärmen: 'vorab eingelesen'
}

const runde = (r: RequestRecord, auftrag: number): Runde => ({
  auftrag, nummer: r.round, gesamt: r.promptTokens, cache: r.cachedTokens, neu: r.newTokens, doppelt: r.rereadTokens, grund: grundInWorten(r.reason),
  ...(r.call ? { neben: NEBEN[r.call] ?? r.call } : {}), ...(r.estimated ? { geschaetzt: true } : {}), ...(r.ms !== undefined ? { ms: r.ms } : {})
})

function zeitenVon(l: readonly RunTelemetry[]): Zeiten | null {
  if (!l.length) return null
  const s = (f: (t: RunTelemetry) => number): number => l.reduce((a, t) => a + (f(t) || 0), 0)
  const z = { gesamt: s((t) => t.totalMs), lesen: s((t) => t.prefillMs), denken: s((t) => t.thinkingMs), werkzeuge: s((t) => t.toolsMs + t.verifyMs), schreiben: s((t) => t.outputMs) }
  return { ...z, rest: Math.max(0, z.gesamt - z.lesen - z.denken - z.werkzeuge - z.schreiben) }
}

/** Mehrere Auftraege zusammenfassen: Summen nur, wenn sie bei allen gemessen sind. */
function zusammen(l: readonly RunTelemetry[]): RunTelemetry | null {
  if (l.length < 2) return l[0] ?? null
  const s = (f: (t: RunTelemetry) => number | undefined): number | undefined => {
    let a = 0
    for (const t of l) { const v = f(t); if (v === undefined) return undefined; a += v }
    return a
  }
  const lesen = (k: 'cachedTokens' | 'newTokens' | 'rereadTokens') => (t: RunTelemetry): number | undefined => t[k] ?? (t.requests?.length ? t.requests.reduce((a, r) => a + r[k], 0) : t.rounds ? undefined : 0)
  const [cachedTokens, newTokens, rereadTokens] = [s(lesen('cachedTokens')), s(lesen('newTokens')), s(lesen('rereadTokens'))]
  const outTokens = s((t) => t.outTokens ?? (t.rounds ? undefined : 0))
  return {
    totalMs: s((t) => t.totalMs)!, prefillMs: s((t) => t.prefillMs)!, thinkingMs: s((t) => t.thinkingMs)!, outputMs: s((t) => t.outputMs)!, toolsMs: s((t) => t.toolsMs)!, verifyMs: s((t) => t.verifyMs)!,
    rounds: s((t) => t.rounds)!, toolCalls: s((t) => t.toolCalls)!,
    ...(outTokens !== undefined ? { outTokens } : {}),
    ...(cachedTokens !== undefined && newTokens !== undefined && rereadTokens !== undefined ? { cachedTokens, newTokens, rereadTokens } : {})
  }
}

/** Auswertung eines oder mehrerer Auftraege (aelteste zuerst). */
export function analysiere(laeufe: readonly RunTelemetry[]): Analyse {
  const l = laeufe.filter((t) => t.rounds > 0 || t.requests?.length)
  const runden = l.flatMap((t, i) => (t.requests ?? []).map((r) => runde(r, i + 1)))
  const haupt = runden.filter((r) => !r.neben).length
  const alle = l.reduce((a, t) => a + t.rounds, 0)
  const doppelt = l.reduce((a, t) => a + (t.rereadTokens ?? 0), 0)
  return {
    runden, ohneEinzelwerte: Math.max(0, alle - haupt),
    doppeltMal: runden.length || l.some((t) => t.rereadTokens !== undefined) ? Math.max(runden.filter((r) => r.doppelt > 0).length, doppelt > 0 ? 1 : 0) : null,
    zahlen: laufZahlen(zusammen(l)), zeiten: zeitenVon(l)
  }
}

export function ueberschrift(a: Analyse): string {
  const pct = a.zahlen?.cachePct
  if (pct == null) return 'Noch nicht gemessen'
  const n = a.doppeltMal
  return `${pct} % aus dem Cache${n === null ? '' : `, ${n === 0 ? 'nichts' : n === 1 ? 'einmal' : `${n} Mal`} unnötig neu gelesen`}`
}
const de = (n: number): string => Math.round(n).toLocaleString('de-DE')
/** Satz unter den Balken zur gewaehlten Runde: Anfang (fett) und Rest. */
export function rundeInWorten(r: Runde): { kopf: string; text: string } {
  const etwa = r.geschaetzt ? 'etwa ' : ''
  return {
    kopf: r.neben ? `Nach Runde ${r.nummer} (${r.neben}):` : `Runde ${r.nummer}:`,
    text: r.doppelt > 0 ? `${etwa}${de(r.doppelt)} Token erneut gelesen. ${r.grund}` : `${etwa}${de(r.neu)} neue Token gelesen, ${de(r.cache)} aus dem Cache. ${r.grund}`
  }
}

// ---- Weitergeben ----
const feld = (v: string | number | undefined): string => { const s = v === undefined ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
/** Tabelle je Runde (Semikolon und BOM: Excel auf Deutsch oeffnet sie ohne Umwege). */
export function alsCsv(a: Analyse): string {
  const kopf = ['Auftrag', 'Runde', 'Art', 'Token gesamt', 'Aus dem Cache', 'Neu', 'Erneut gelesen', 'Lesezeit in ms', 'Geschätzt', 'Grund']
  const z = a.runden.map((r) => [r.auftrag, r.nummer, r.neben ?? 'Runde', r.gesamt, r.cache, r.neu, r.doppelt, r.ms, r.geschaetzt ? 'ja' : 'nein', r.grund])
  return `\uFEFF${[kopf, ...z].map((x) => x.map(feld).join(';')).join('\r\n')}\r\n`
}
