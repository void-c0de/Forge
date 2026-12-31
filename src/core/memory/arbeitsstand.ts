// Welle 85: Arbeitsstand - was ein Auftrag mit Änderungen hinterlässt. Forge hält es selbst fest, ohne Modellaufruf und nur aus Tatsachen des
// Laufs (geänderte Dateien, Prüfbefehl, offene Listenpunkte, gestarteter Prozess, rot → grün) plus den Worten des MODELLS zum Ergebnis.
// Die Worte des Benutzers liest hier nichts. Rein bis auf den Speicher (MemoryStore.schreibeStand) - der Hauptprozess ruft es am Laufende.
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { STAND_MAX_DATEIEN, STAND_MAX_ERGEBNIS_ZEICHEN, type Arbeitsstand, type MemoryPoint, type RunEndReason } from '../types'
import { isWeakTitle } from '../title'

const OFFEN_MAX = 5
const BEHOBEN_MAX = 5
const ERGEBNISSE_LETZTE = 3

export interface StandLauf {
  sessionId: string
  /** Chat, aus dem dieser abgezweigt wurde („Bearbeiten“, „Neu generieren“): sein Eintrag wird fortgeschrieben statt ein zweiter angelegt. */
  ursprungChat?: string
  /** Titel des Chats ('' bzw. „Neue Unterhaltung“ = noch keiner). */
  titel: string
  /** Hauptordner des Chats (bei einem Chat ohne Ordner: sein Arbeitsordner). */
  cwd: string
  ohneOrdner?: boolean
  /** Weitere Ordner des Chats: Dateien darin kommen als „name/pfad“. */
  ordner?: readonly { name: string; path: string }[]
  /** Geänderte Dateien, wie der Lauf sie meldet (Hauptordner relativ, weitere Ordner „name/pfad“). */
  dateien: readonly string[]
  status: 'success' | 'incomplete' | 'aborted' | 'error'
  endReason?: RunEndReason
  /** Worte des Modells zum Ergebnis (done.standText); fehlt = das alte Ergebnis bleibt stehen. */
  standText?: string
  pruefung?: { befehl: string; gruen: boolean }
  /** Nicht abgehakte Punkte der letzten Aufgabenliste; fehlt = der Auftrag hatte keine Liste (Altes bleibt). */
  offen?: readonly string[]
  /** Befehl des zuletzt gestarteten Hintergrund-Prozesses. */
  start?: string
  behoben?: readonly { key: string; meldung: string; dateien: string[] }[]
  am: number
}

export interface StandSpeicher {
  list(): MemoryPoint[]
  schreibeStand(input: { id?: string; title: string; project: string | null; sessionId: string; stand: Arbeitsstand; am?: number }): MemoryPoint | null
}

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const slash = (p: string): string => p.split(sep).join('/')

/** Tatsache, warum der letzte Auftrag nicht abschloss - für „Zuletzt nicht abgeschlossen (…)“. */
export function endeTatsache(l: Pick<StandLauf, 'status' | 'endReason' | 'pruefung'>): string | undefined {
  if (l.status === 'success') return undefined
  if (l.status === 'aborted') return 'abgebrochen'
  if (l.status === 'error') return 'mit Fehler beendet'
  if (l.endReason === 'verify_red' || l.endReason === 'compile_red' || (l.pruefung && !l.pruefung.gruen)) return 'Prüfung rot'
  if (l.endReason === 'round_limit') return 'Rundenlimit erreicht'
  if (l.endReason === 'token_limit') return 'Token-Limit erreicht'
  if (l.endReason === 'stage_failed') return 'Etappe nicht abgeschlossen'
  if (l.endReason === 'loop') return 'Schleife erkannt'
  if (l.endReason === 'open_todos') return 'offene Punkte'
  return 'nicht abgeschlossen'
}

/** Gemeinsamer Elternordner absoluter Dateipfade. */
function gemeinsamerOrdner(pfade: readonly string[]): string {
  let ort = dirname(pfade[0]!)
  for (const p of pfade.slice(1)) {
    while (relative(ort, p).startsWith('..') || isAbsolute(relative(ort, p))) {
      const hoch = dirname(ort)
      if (hoch === ort) break
      ort = hoch
    }
  }
  return ort
}

/** Geänderte Dateien nach dem Ordner gruppieren, in dem sie wirklich liegen (Hauptordner oder weiterer Ordner des Chats). */
export function nachOrdner(l: Pick<StandLauf, 'cwd' | 'ordner' | 'dateien'>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const dazu = (ordner: string, rel: string): void => { const d = out.get(ordner) ?? []; if (!d.includes(rel)) d.push(rel); out.set(ordner, d) }
  for (const p of l.dateien) {
    const f = (l.ordner ?? []).filter((o) => norm(o.path) !== norm(l.cwd)).find((o) => p === o.name || p.startsWith(`${o.name}/`))
    if (f) dazu(f.path, p.slice(f.name.length + 1) || '.')
    else dazu(l.cwd, p)
  }
  return out
}

function fortgeschrieben(alt: Arbeitsstand | undefined, l: StandLauf, dateien: string[], mehr: Partial<Arbeitsstand> = {}): Arbeitsstand {
  const ergebnisse = [...(alt?.ergebnisse ?? [])]
  const text = (l.standText ?? '').replace(/\s+/g, ' ').trim().slice(0, STAND_MAX_ERGEBNIS_ZEICHEN)
  if (text) ergebnisse.push({ am: l.am, text, n: dateien.length })
  // behalten: das Ergebnis des Auftrags mit den meisten Dateien und die letzten drei
  const groesstes = [...ergebnisse].sort((a, b) => b.n - a.n || b.am - a.am)[0]
  const behalten = ergebnisse.filter((e, i) => e === groesstes || i >= ergebnisse.length - ERGEBNISSE_LETZTE)
  const ende = endeTatsache(l)
  const offen = l.offen ? l.offen.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, OFFEN_MAX) : alt?.offen
  const behoben = [...(l.behoben ?? []).map((b) => ({ ...b, am: l.am })), ...(alt?.behoben ?? [])].filter((b, i, a) => a.findIndex((x) => x.key === b.key) === i).slice(0, BEHOBEN_MAX)
  const start = l.start?.trim() || alt?.start
  const pruefung = l.pruefung ?? alt?.pruefung
  return {
    auto: alt?.auto !== false,
    ...mehr,
    dateien: [...dateien, ...(alt?.dateien ?? []).filter((d) => !dateien.includes(d))].slice(0, STAND_MAX_DATEIEN),
    ergebnisse: behalten,
    ...(ende ? { ende } : {}),
    ...(start ? { start } : {}),
    ...(pruefung ? { pruefung } : {}),
    ...(offen?.length ? { offen: [...offen] } : {}),
    ...(behoben.length ? { behoben } : {})
  }
}

/** Name eines neuen Eintrags: der Chat-Titel; hat der Chat noch keinen, die ersten 60 Zeichen des Ergebnisses, sonst die erste Datei. */
function name(l: StandLauf, dateien: string[]): string {
  const t = l.titel.trim()
  if (t && !isWeakTitle(t)) return t
  const erg = (l.standText ?? '').replace(/\s+/g, ' ').trim()
  return erg ? erg.slice(0, 60).trim() : dateien[0] ?? 'Arbeit'
}

/**
 * Arbeitsstand nach einem Auftrag schreiben. Zuordnung nur aus Tatsachen, je Ordner, in dem die geänderten Dateien liegen:
 *  a) es gibt einen Eintrag dieses Chats oder seines Ursprungs-Chats für den Ordner → fortschreiben (Abzweige machen keine Doppelten)
 *  b) sonst: liegen ALLE jetzt geänderten Dateien schon in der Dateiliste eines Eintrags dieses Ordners → den neuesten solchen fortschreiben,
 *     sein Name bleibt (kleine Nacharbeit aus einem anderen Chat verdrängt die große Arbeit nicht und macht keine zweite Karte)
 *  c) sonst ein neuer Eintrag.
 * Chats ohne Ordner: ein Eintrag je Chat, mit dem gemeinsamen Elternordner seiner Dateien als Ort; b gilt dort nicht über Chats hinweg.
 * Rückgabe: neu angelegte Einträge (nur sie erscheinen als Zeile „Gemerkt“ im Chat) und alle geschriebenen.
 */
export function schreibeArbeitsstand(speicher: StandSpeicher, l: StandLauf): { neu: MemoryPoint[]; alle: MemoryPoint[] } {
  const neu: MemoryPoint[] = []
  const alle: MemoryPoint[] = []
  if (!l.dateien.length) return { neu, alle }
  const staende = speicher.list().filter((p) => p.art === 'stand' && !p.readOnly).sort((a, b) => b.updatedAt - a.updatedAt)
  const eigen = new Set([l.sessionId, ...(l.ursprungChat ? [l.ursprungChat] : [])])
  const schreibe = (alt: MemoryPoint | undefined, project: string | null, dateien: string[], titel: string, mehr: Partial<Arbeitsstand> = {}): void => {
    const stand = fortgeschrieben(alt?.stand, l, dateien, mehr)
    const p = speicher.schreibeStand({ ...(alt ? { id: alt.id } : {}), title: titel, project, sessionId: l.sessionId, stand, am: l.am })
    if (!p) return
    alle.push(p)
    if (!alt) neu.push(p)
  }
  if (l.ohneOrdner) {
    const gruppen = nachOrdner(l)
    const absolut = [...gruppen].flatMap(([ordner, d]) => d.map((rel) => resolve(ordner, rel)))
    const alt = staende.find((p) => p.stand?.ohneOrdner && !!p.sessionId && eigen.has(p.sessionId))
    // Ort = gemeinsamer Elternordner aller Dateien dieses Chats (auch der früheren)
    const frueher = alt?.stand?.ort ? alt.stand.dateien.map((d) => resolve(alt.stand!.ort!, d)) : []
    const ort = gemeinsamerOrdner([...absolut, ...frueher])
    const rel = (abs: string): string => slash(relative(ort, abs))
    const vorher: Arbeitsstand | undefined = alt?.stand ? { ...alt.stand, dateien: frueher.map(rel) } : undefined
    const folgt = alt?.sessionId === l.sessionId && !!l.titel.trim() && !isWeakTitle(l.titel)
    schreibe(alt ? { ...alt, stand: vorher } : undefined, null, absolut.map(rel), alt ? (folgt ? l.titel : alt.title) : name(l, absolut.map(rel)), { ohneOrdner: true, ort })
    return { neu, alle }
  }
  for (const [ordner, dateien] of nachOrdner(l)) {
    const hier = staende.filter((p) => !p.stand?.ohneOrdner && !!p.project && norm(p.project) === norm(ordner))
    const eigener = hier.find((p) => !!p.sessionId && eigen.has(p.sessionId))
    if (eigener) {
      // a) der Name folgt dem Chat-Titel nur beim eigenen Chat (nicht beim Abzweig) und nur, solange der Benutzer ihn nicht geändert hat
      const folgt = eigener.sessionId === l.sessionId && l.titel.trim() && !isWeakTitle(l.titel)
      schreibe(eigener, ordner, dateien, folgt ? l.titel : eigener.title)
      continue
    }
    const nacharbeit = hier.find((p) => dateien.every((d) => p.stand?.dateien.includes(d)))
    if (nacharbeit) schreibe(nacharbeit, ordner, dateien, nacharbeit.title) // b)
    else schreibe(undefined, ordner, dateien, name(l, dateien)) // c)
  }
  return { neu, alle }
}

/** Der Chat hat einen neuen Titel: seine Arbeitsstände heißen mit, solange ihr Name noch vom Chat-Titel stammt. Das Datum bleibt. */
export function folgeTitel(speicher: StandSpeicher, sessionId: string, titel: string): MemoryPoint[] {
  const t = titel.trim()
  if (!t || isWeakTitle(t)) return []
  const out: MemoryPoint[] = []
  for (const p of speicher.list()) {
    if (p.art !== 'stand' || p.readOnly || p.sessionId !== sessionId || !p.stand || p.stand.auto === false || p.title === t) continue
    const neu = speicher.schreibeStand({ id: p.id, title: t, project: p.project, sessionId, stand: p.stand, am: p.updatedAt })
    if (neu) out.push(neu)
  }
  return out
}

/** Soll dieser Auftrag einen Arbeitsstand hinterlassen? Nur mit geänderten Dateien; nie im Plan-Modus, im Prüfer-Fix-Lauf oder wenn ausgeschaltet. */
export function standGewuenscht(l: { files: number; mode: string; fresh?: boolean; an: boolean }): boolean {
  return l.an && l.files > 0 && l.mode !== 'plan' && !l.fresh
}
