// Welle 28: Neuigkeiten (Aenderungsprotokoll fuer den Benutzer). Quelle: NEUIGKEITEN.json im Repo, zur Build-Zeit eingebaut -
// kein Netz noetig. Die CI (scripts/release-manifest.mjs --neuigkeiten) legt dieselben Eintraege ins manifest.json, damit die
// Update-Karte die Stichpunkte der neueren Updates zeigen kann. Rein (kein DOM, kein Electron), App-Kopie: mobile/src/lib/neuigkeiten.ts
// (ein Test vergleicht beide).
import raw from '../../NEUIGKEITEN.json'
import { ausgabeText, type AusgabeOderBuild } from './ausgabe'

export interface NewsEntry {
  /** Eindeutig, z. B. "w28". */
  id: string
  /** Welle als Text ("28", "25b"); fehlt = nur id. */
  welle?: string
  /** JJJJ-MM-TT */
  datum: string
  titel: string
  /** Stichpunkte in einfacher Sprache (hoechstens NEWS_MAX_POINTS). */
  punkte: string[]
  /** Welle 78: Build-Nummer am PC (Windows) bzw. in der Handy-App. Der neueste Eintrag darf ohne sein: Er steckt im laufenden Build. */
  build?: number
  app?: number
  /** Welle 81: kleiner Patch zu diesem Build, am PC bzw. in der App („Build 115 - Hotfix 1“); fehlt = keiner. */
  hotfix?: number
  appHotfix?: number
  /** Genaue Nummer nicht mehr bekannt: spaetestens in diesem Build („bis Build 55“). */
  bisBuild?: number
  bisApp?: number
}

export const NEWS_MAX_POINTS = 8
/** So viele Eintraege zeigt der Dialog „Neuigkeiten“. */
export const NEWS_DIALOG_MAX = 10
/** So viele Eintraege legt die CI ins manifest.json. */
export const NEWS_MANIFEST_MAX = 30

/** So viele Updates stehen im Fenster offen unter dem neuesten; alle aelteren sind eingeklappt. */
export const NEWS_DAVOR = 3

const nummer = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1e9 ? v : undefined)
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** Einen Eintrag tolerant lesen (Manifest kommt aus dem Netz); kaputt = null. */
export function parseNewsEntry(v: unknown): NewsEntry | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const id = str(o['id'], 40)
  const titel = str(o['titel'], 200)
  const datum = str(o['datum'], 32) ?? ''
  if (!id || !titel || !Array.isArray(o['punkte'])) return null
  const punkte = o['punkte'].map((p) => str(p, 400)).filter((p): p is string => !!p).slice(0, NEWS_MAX_POINTS)
  if (!punkte.length) return null
  const welle = str(o['welle'], 20)
  const e: NewsEntry = { id, ...(welle ? { welle } : {}), datum, titel, punkte }
  for (const k of ['build', 'hotfix', 'app', 'appHotfix', 'bisBuild', 'bisApp'] as const) { const n = nummer(o[k]); if (n) e[k] = n }
  return e
}

/** Liste lesen: Array oder { eintraege: [...] }; doppelte IDs fallen weg (erste gilt). */
export function parseNewsList(v: unknown, max = 200): NewsEntry[] {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { eintraege?: unknown }).eintraege) ? (v as { eintraege: unknown[] }).eintraege : []
  const seen = new Set<string>()
  const out: NewsEntry[] = []
  for (const x of list) {
    const e = parseNewsEntry(x)
    if (!e || seen.has(e.id)) continue
    seen.add(e.id)
    out.push(e)
    if (out.length >= max) break
  }
  return out
}

/** Eingebaute Neuigkeiten (neueste zuerst). */
export const NEWS: readonly NewsEntry[] = parseNewsList(raw)
/** ID der neuesten eingebauten Neuigkeit = Stand dieses Builds. */
export const LATEST_NEWS_ID: string = NEWS[0]?.id ?? ''

/**
 * Welche Eintraege aus dem Manifest sind neuer als der eigene Stand? Die Liste ist neueste zuerst; alles VOR der eigenen ID ist neu.
 * Kennt das Manifest die eigene ID nicht (sehr alter Build, aus dem Verlauf gefallen), zaehlt das Datum (echt spaeter als das
 * eigene); ohne eigenes Datum alle. olderOmitted = es kann noch aeltere Neuerungen geben, die nicht in der Liste stehen.
 */
export function newerNews(list: readonly NewsEntry[], ownId: string, ownDate = ''): { entries: NewsEntry[]; olderOmitted: boolean } {
  if (!list.length) return { entries: [], olderOmitted: false }
  const i = ownId ? list.findIndex((e) => e.id === ownId) : -1
  if (i >= 0) return { entries: list.slice(0, i), olderOmitted: false }
  if (ownDate) {
    const entries = list.filter((e) => e.datum > ownDate)
    return { entries, olderOmitted: entries.length === list.length }
  }
  return { entries: [...list], olderOmitted: true }
}

/** Ist der Knopf „Neuigkeiten“ hervorgehoben? Ja, solange die neueste eingebaute Neuigkeit noch nicht geoeffnet wurde. */
export function newsHighlighted(latestId: string, seenId: string | undefined): boolean {
  return !!latestId && seenId !== latestId
}

/** Kleiner Hinweis beim ersten Start nach einem Update (einmal je Neuigkeit). null = keiner. */
export function newsToast(latestId: string, seenId: string | undefined, toastedId: string | undefined, latestTitle = ''): string | null {
  if (!newsHighlighted(latestId, seenId) || toastedId === latestId) return null
  return seenId ? 'Forge wurde aktualisiert – Neuigkeiten ansehen' : `Neu in Forge: ${latestTitle || 'Neuigkeiten'} – Neuigkeiten ansehen`
}

/** Datum fuer die Anzeige (18.10.2026); unbekannt = wie geliefert. */
export function fmtNewsDate(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : d
}

// ---------------------------------------------------------------------------
// Welle 78: das Fenster „Forge ist aktualisiert“. PC und Handy zeigen dasselbe; hier steht alles, was ohne Oberflaeche geht.

/** Wo gezeigt wird: am PC gilt die Nummer des Windows-Builds, am Handy die der App. */
export type NewsSeite = 'pc' | 'handy'
/** Wohin eine Stelle im Text fuehrt: zur Zeile mit „Jetzt suchen“ oder zur Zeile „Neuigkeiten“ (Einstellungen, System). */
export type NewsZiel = 'updateSuche' | 'neuigkeiten'
/** Ein Stueck Text; mit ziel ist es anklickbar. */
export interface NewsStueck { text: string; ziel?: NewsZiel }
export interface NewsPunkt {
  /** Kleines Schild davor („Handy“, „Windows“, „Vorschau“). */
  schild?: string
  /** Erster Satz (hell). */
  satz: NewsStueck[]
  /** Alles danach (ruhiger); leer = nur ein Satz. */
  rest: NewsStueck[]
}

const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const VERWEIS = 'Einstellungen unter System'
/** Nach diesen Abkuerzungen geht der Satz weiter: „z. B.“, „o. Ä.“, „bzw.“ */
const ABKUERZUNG = /(?:^|[^\p{L}])(?:\p{L}|bzw|ca|evtl|ggf|inkl|Nr|vgl)\.$/u

/** Stelle direkt nach dem ersten Satz; -1 = nur ein Satz. */
function satzEnde(t: string): number {
  for (const m of t.matchAll(/[.!?] (?=[A-ZÄÖÜ„])/g)) {
    const bis = t.slice(0, m.index + 1)
    const datum = /\d\.$/.test(bis) && MONATE.some((x) => t.startsWith(x, m.index + 2)) // „27. Dezember“
    if (!datum && !ABKUERZUNG.test(bis)) return m.index + 1
  }
  return -1
}

function stuecke(t: string, ziel: NewsZiel): NewsStueck[] {
  const i = t.indexOf(VERWEIS)
  if (i < 0) return t ? [{ text: t }] : []
  return [{ text: t.slice(0, i) }, { text: VERWEIS, ziel }, { text: t.slice(i + VERWEIS.length) }].filter((x) => x.text)
}

/** Stichpunkt zerlegen. teilen = false: alles in `satz` (die kleineren Listen heben den ersten Satz nicht hervor). */
export function newsPunkt(punkt: string, teilen = true): NewsPunkt {
  const m = /^(Handy|Windows|Webseiten-Vorschau): (.+)$/s.exec(punkt)
  const t = m ? m[2]! : punkt
  const ziel: NewsZiel = t.includes('Jetzt suchen') ? 'updateSuche' : 'neuigkeiten'
  const k = teilen ? satzEnde(t) : -1
  return {
    ...(m ? { schild: m[1] === 'Webseiten-Vorschau' ? 'Vorschau' : m[1]! } : {}),
    satz: stuecke(k > 0 ? t.slice(0, k) : t, ziel),
    rest: k > 0 ? stuecke(t.slice(k + 1), ziel) : []
  }
}

/** JJJJ-MM-TT zerlegt - nur Text, kein Date (sonst rutscht der Tag je nach Zeitzone). null = kein gueltiges Datum. */
function tagVon(d: string): { jahr: string; monat: string; tag: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  const monat = m && MONATE[Number(m[2]) - 1]
  return m && monat ? { jahr: m[1]!, monat, tag: Number(m[3]) } : null
}

/** „27. Dezember“; unbekannt = wie geliefert. */
export function newsTag(datum: string): string {
  const t = tagVon(datum)
  return t ? `${t.tag}. ${t.monat}` : datum
}

/**
 * „Build 113, 27. Dezember“, „Build 113 - Hotfix 1, 27. Dezember“ bzw. „bis Build 55, 18. Oktober“. eigenerBuild (der laufende Build, 0 = selbst gebaut) nur beim neuesten
 * Eintrag mitgeben: Er springt ein, solange dort noch keine Nummer steht. Ohne Nummer bleibt das Datum.
 */
export function newsZeile(e: NewsEntry, seite: NewsSeite, eigenerBuild: AusgabeOderBuild = 0): string {
  const genau = seite === 'pc' ? e.build && { build: e.build, hotfix: e.hotfix } : e.app && { build: e.app, hotfix: e.appHotfix }
  const bis = seite === 'pc' ? e.bisBuild : e.bisApp
  const nr = genau || (bis ? undefined : eigenerBuild)
  return [nr && (typeof nr === 'number' || nr.build > 0) ? ausgabeText(nr) : bis ? `bis Build ${bis}` : '', newsTag(e.datum)].filter(Boolean).join(', ')
}

/** Aufteilung im Fenster: das neueste gross, die drei davor offen, der Rest unter „Ältere Updates“. */
export function newsAufteilen(liste: readonly NewsEntry[] = NEWS): { neu: NewsEntry | undefined; davor: NewsEntry[]; aeltere: NewsEntry[] } {
  return { neu: liste[0], davor: liste.slice(1, 1 + NEWS_DAVOR), aeltere: liste.slice(1 + NEWS_DAVOR) }
}

/** Nach Monat gruppiert („Dezember 2026“), Reihenfolge bleibt. */
export function newsMonate(liste: readonly NewsEntry[]): { monat: string; eintraege: NewsEntry[] }[] {
  const gruppen = new Map<string, NewsEntry[]>()
  for (const e of liste) {
    const t = tagVon(e.datum)
    const monat = t ? `${t.monat} ${t.jahr}` : 'Ohne Datum'
    const g = gruppen.get(monat)
    if (g) g.push(e); else gruppen.set(monat, [e])
  }
  return [...gruppen].map(([monat, eintraege]) => ({ monat, eintraege }))
}

/** Zwei Schreibweisen je Text: „größe“ -> „groesse“ und „grosse“. So findet auch, wer ohne Umlaute tippt. */
const UMSCHRIFT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue' }
function falten(s: string): [string, string] {
  const t = s.normalize('NFC').toLowerCase().replace(/ß/g, 'ss')
  return [t.replace(/[äöü]/g, (c) => UMSCHRIFT[c]!), t.replace(/[äöü]/g, (c) => UMSCHRIFT[c]![0]!)]
}

/** Suche in Titel und Punkten: Alle Woerter muessen vorkommen, Gross/Klein egal, Umlaute tolerant. Leer = alles. */
export function newsSuche(liste: readonly NewsEntry[], suche: string): NewsEntry[] {
  const worte = suche.split(/\s+/).filter(Boolean).map(falten)
  if (!worte.length) return [...liste]
  return liste.filter((e) => {
    const [lang, kurz] = falten([e.titel, ...e.punkte].join(' '))
    return worte.every(([l, k]) => lang.includes(l) || kurz.includes(k))
  })
}

/** Gemerkter Stand, so wie er in settings.ui steht (am Handy im App-Speicher). */
export interface NewsStand {
  /** Zuletzt gelesene Neuigkeit. */
  newsSeenId?: string
  /** Zuletzt gestarteter Stand, fuer den das Fenster bzw. der Hinweis schon kam. */
  newsToastId?: string
  /** „Nach Updates automatisch zeigen“ (Standard an). */
  newsAuto?: boolean
}

/** Rang einer ID („w26b“ nach „w26“); keine Wellen-ID = null. */
function rang(id: string): number | null {
  const m = /^w(\d+)([a-z]?)$/.exec(id)
  return m ? Number(m[1]) * 100 + (m[2] ? m[2].charCodeAt(0) - 96 : 0) : null
}
/** Der gemerkte Stand ist neuer als dieses Forge: Der Benutzer ist auf einen alten Build zurueckgegangen. */
function zurueckgegangen(s: NewsStand, liste: readonly NewsEntry[]): boolean {
  const eigener = rang(liste[0]?.id ?? '')
  return [s.newsSeenId, s.newsToastId].some((id) => {
    if (!id || eigener === null || liste.some((e) => e.id === id)) return false
    const r = rang(id)
    return r !== null && r > eigener
  })
}

/**
 * Gehoert das Zeichen „Neuigkeiten“ nach oben rechts? Ja, solange das neueste Update nicht gelesen ist. Nie beim allerersten Start und
 * nie nach dem Zurueckgehen auf einen alten Build. Solange das Fenster offen ist, blendet die Oberflaeche es aus.
 */
export function newsZeichen(s: NewsStand, liste: readonly NewsEntry[] = NEWS): boolean {
  return !!liste.length && !!(s.newsSeenId || s.newsToastId) && s.newsSeenId !== liste[0]!.id && !zurueckgegangen(s, liste)
}

/**
 * Entscheidung beim Start. fensterAuf: Fenster von selbst oeffnen. zeichen: sofort das Zeichen zeigen (nie beides). merken: gleich in
 * settings.ui bzw. im App-Speicher ablegen, noch bevor das Fenster offen ist - dann kommt es kein zweites Mal; null = nichts zu merken.
 */
export function newsStart(s: NewsStand, liste: readonly NewsEntry[] = NEWS): { fensterAuf: boolean; zeichen: boolean; merken: { newsSeenId?: string; newsToastId: string } | null } {
  const neueste = liste[0]?.id
  // Allererster Start: Es gibt kein „vorher“, also auch nichts Neues.
  if (neueste && !s.newsSeenId && !s.newsToastId) return { fensterAuf: false, zeichen: false, merken: { newsSeenId: neueste, newsToastId: neueste } }
  const ungelesen = newsZeichen(s, liste)
  if (!neueste || !ungelesen || s.newsToastId === neueste) return { fensterAuf: false, zeichen: ungelesen, merken: null }
  const fensterAuf = s.newsAuto !== false
  // Nie geoeffnet: Der letzte gestartete Stand gilt ab jetzt als bekannt, sonst waere er nach dem Merken verloren.
  return { fensterAuf, zeichen: !fensterAuf, merken: { ...(s.newsSeenId ? {} : { newsSeenId: s.newsToastId }), newsToastId: neueste } }
}

/** „Alles klar“, Klick auf das Zeichen oder „Ansehen“: was dann zu merken ist. null = schon gelesen (oder alter Build: nicht zurueckdrehen). */
export function newsGelesen(s: NewsStand, liste: readonly NewsEntry[] = NEWS): { newsSeenId: string; newsToastId: string } | null {
  const neueste = liste[0]?.id
  if (!neueste || s.newsSeenId === neueste || zurueckgegangen(s, liste)) return null
  return { newsSeenId: neueste, newsToastId: neueste }
}

/**
 * Was ist seit dem letzten Mal dazugekommen? VOR newsGelesen fragen. anzahl: neue Updates. grenze: Index in der Liste, vor dem „Ab hier
 * kennst du alles schon“ steht; null = keine Linie (nichts Neues, Stand unbekannt, oder die Stelle liegt schon unter „Ältere Updates“).
 */
export function newsSeit(s: NewsStand, liste: readonly NewsEntry[] = NEWS): { anzahl: number; grenze: number | null } {
  const bekannt = s.newsSeenId || s.newsToastId
  const anzahl = Math.max(0, liste.findIndex((e) => e.id === bekannt))
  return { anzahl, grenze: anzahl >= 1 && anzahl <= NEWS_DAVOR ? anzahl : null }
}

/** Kopf des Fensters. erneut = zum Nachlesen aus den Einstellungen geoeffnet. */
export function newsKopf(o: { seite: NewsSeite; eigenerBuild?: AusgabeOderBuild; anzahl?: number; erneut?: boolean }, liste: readonly NewsEntry[] = NEWS): { titel: string; zeile: string } {
  const zeile = liste[0] ? newsZeile(liste[0], o.seite, o.eigenerBuild) : ''
  const seit = !o.erneut && (o.anzahl ?? 0) > 1 ? `${o.anzahl} Updates seit dem letzten Mal` : ''
  return { titel: o.erneut ? 'Neuigkeiten' : 'Forge ist aktualisiert', zeile: [zeile, seit].filter(Boolean).join('. ') }
}
