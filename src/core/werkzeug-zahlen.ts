// Welle 88: Messlatte - ein Satz Zähler je Lauf. NUR Zahlen: keine Inhalte, keine Pfade, keine Texte. Als Schlüssel dienen allein die festen
// Werkzeugnamen aus der Werkzeug-Liste; ein Name, den das Modell erfunden hat, zählt unter UNBEKANNT.
// Rein und ohne Node-Importe (wie telemetry.ts). Gezählt wird nur im Speicher (ein paar Additionen je Werkzeug-Aufruf bzw. Modellrunde);
// geschrieben wird einmal am Laufende (main/werkzeug-zahlen.ts) - nie je Token, kein Zeitgeber.

/** Art einer Kürzung: 'zeile' = Zeile bei 300 Zeichen gekappt (Zahl der Zeilen), 'zeilen' = Zeilen ausgelassen, 'zeichen' = Mitte am
 *  Zeichen-Limit entfernt, 'datei' = volle Ausgabe in eine Datei ausgelagert (jeweils Zahl der Vorgänge). */
export type KuerzArt = 'zeile' | 'zeilen' | 'zeichen' | 'datei'
export type KuerzZaehler = (art: KuerzArt, n: number) => void

/** Was Werkzeuge während des Laufs melden (ToolContext.zahlen). Fehlt = es wird nichts gezählt. */
export interface ZahlenSenke {
  kuerzung: KuerzZaehler
  /** read_file: so viele Zeilen wurden bei 300 Zeichen gekappt */
  leseZeilen(n: number): void
  /** write_file hat eine vorhandene Datei ganz neu geschrieben (bytes = geschriebene Größe) */
  neuGeschrieben(bytes: number): void
}

/** Ablehnungen, erkannt am festen eigenen Anfang des Ergebnisses. Welle 89: 'verlegt' = angenommen, aber anhand expected_hash an die gemeinte Stelle verlegt. */
export type AblehnungsArt = 'abgelehnt' | 'hashKonflikt' | 'unbekanntesTool' | 'hashPassteNicht' | 'nichtGeschrieben' | 'verlegt'

export interface WerkzeugZeile { aufrufe: number; fehler: number; ms: number; zeichen: number }

export interface WerkzeugZahlen {
  /** je Werkzeug: Aufrufe, Fehler (ok = false), Dauer in ms, Zeichen der Ausgabe ans Modell */
  werkzeuge: Record<string, WerkzeugZeile>
  /** je Änderungsweg (Werkzeug): Ablehnungen nach Art */
  ablehnungen: Record<string, Partial<Record<AblehnungsArt, number>>>
  /** geschriebene Tokens: Denken laut Server bzw. Schätzung; der Rest nach Zeichen auf Antworttext und Werkzeug-Argumente verteilt */
  token: { denken: number; antwort: number; argumente: number }
  /** write_file auf eine vorhandene Datei */
  neuGeschrieben: { anzahl: number; bytes: number }
  /** read_file: bei 300 Zeichen gekappte Zeilen */
  leseZeilenGekappt: number
  kuerzungen: Record<KuerzArt, number>
}

export const UNBEKANNT = '(unbekannt)'
const KUERZ: KuerzArt[] = ['zeile', 'zeilen', 'zeichen', 'datei']
const ARTEN: AblehnungsArt[] = ['abgelehnt', 'hashKonflikt', 'unbekanntesTool', 'hashPassteNicht', 'nichtGeschrieben', 'verlegt']

export function leereZahlen(): WerkzeugZahlen {
  return { werkzeuge: {}, ablehnungen: {}, token: { denken: 0, antwort: 0, argumente: 0 }, neuGeschrieben: { anzahl: 0, bytes: 0 }, leseZeilenGekappt: 0, kuerzungen: { zeile: 0, zeilen: 0, zeichen: 0, datei: 0 } }
}

const HASH_HINWEIS = /Hinweis: expected_hash \S+ passte nicht \(Bereich hat \S+\); da die Datei seit read_file unveraendert war, wurde trotzdem bearbeitet\.$/

/** Welle 89: fester Hinweis von edit_file/multi_edit nach einer verlegten Aenderung (edit_file.ts: verlegtHinweis). */
const VERLEGT_HINWEIS = /Bereich anhand expected_hash automatisch um [+-]?\d+ auf (Zeilen \d+-\d+|vor Zeile \d+) korrigiert/

/** Ablehnung am festen Anfang des Ergebnisses (bzw. am festen Ende der ersten Zeile: „passte nicht“). null = keine. Speichert nichts. */
export function ablehnungsArt(output: string): AblehnungsArt | null {
  if (output.startsWith('Edit abgelehnt') || output.startsWith('multi_edit abgelehnt')) return 'abgelehnt'
  if (output.startsWith('Hash-Konflikt')) return 'hashKonflikt'
  if (output.startsWith('Unbekanntes Tool')) return 'unbekanntesTool'
  if (output.startsWith('Nicht geschrieben')) return 'nichtGeschrieben'
  if (output.startsWith('bearbeitet: ')) {
    const ende = output.indexOf('\n')
    const kopf = ende < 0 ? output : output.slice(0, ende)
    if (HASH_HINWEIS.test(kopf)) return 'hashPassteNicht'
    if (VERLEGT_HINWEIS.test(kopf)) return 'verlegt'
  }
  return null
}

/** Welche Werkzeuge welchen Anfang selbst schreiben (edit_file.ts, multi_edit.ts, write_file.ts). „Unbekanntes Tool“ gilt nur für fremde Namen. */
const ABLEHNER: Record<Exclude<AblehnungsArt, 'unbekanntesTool'>, readonly string[]> = {
  abgelehnt: ['edit_file', 'multi_edit'], hashKonflikt: ['edit_file', 'multi_edit'], hashPassteNicht: ['edit_file', 'multi_edit'], nichtGeschrieben: ['write_file'], verlegt: ['edit_file', 'multi_edit']
}

/** Geschriebene Tokens einer Modellrunde aufteilen. Summe = out. Denken höchstens out; der Rest nach Zeichenanteil. */
export function teileToken(out: number, denken: number, textZeichen: number, argZeichen: number): WerkzeugZahlen['token'] {
  const o = Math.max(0, Math.round(out) || 0)
  const d = Math.min(o, Math.max(0, Math.round(denken) || 0))
  const rest = o - d
  const t = Math.max(0, textZeichen)
  const a = Math.max(0, argZeichen)
  const argumente = t + a > 0 ? Math.round((rest * a) / (t + a)) : 0
  return { denken: d, antwort: rest - argumente, argumente }
}

const zahl = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0)

/** Nur Zahlen übernehmen (Datei von der Platte, fremde Felder fallen weg). Schlüssel der Werkzeuge: nur kurze Namen aus [a-z0-9_] bzw. UNBEKANNT. */
export function saubereZahlen(roh: unknown): WerkzeugZahlen {
  const z = leereZahlen()
  const r = (roh && typeof roh === 'object' ? roh : {}) as Record<string, unknown>
  const name = (k: string): boolean => k === UNBEKANNT || (/^[a-z0-9_]{1,40}$/.test(k) && !(k in Object.prototype)) // nie „constructor“/„__proto__“
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  for (const [k, v] of Object.entries(obj(r.werkzeuge))) {
    if (!name(k)) continue
    const w = obj(v)
    z.werkzeuge[k] = { aufrufe: zahl(w.aufrufe), fehler: zahl(w.fehler), ms: zahl(w.ms), zeichen: zahl(w.zeichen) }
  }
  for (const [k, v] of Object.entries(obj(r.ablehnungen))) {
    if (!name(k)) continue
    const a = obj(v)
    const zeile: Partial<Record<AblehnungsArt, number>> = {}
    for (const art of ARTEN) if (zahl(a[art])) zeile[art] = zahl(a[art])
    if (Object.keys(zeile).length) z.ablehnungen[k] = zeile
  }
  const t = obj(r.token)
  z.token = { denken: zahl(t.denken), antwort: zahl(t.antwort), argumente: zahl(t.argumente) }
  const n = obj(r.neuGeschrieben)
  z.neuGeschrieben = { anzahl: zahl(n.anzahl), bytes: zahl(n.bytes) }
  z.leseZeilenGekappt = zahl(r.leseZeilenGekappt)
  const k = obj(r.kuerzungen)
  for (const art of KUERZ) z.kuerzungen[art] = zahl(k[art])
  return z
}

/** a + b (neue Zahlen, a und b bleiben). */
export function addiereZahlen(a: WerkzeugZahlen, b: WerkzeugZahlen): WerkzeugZahlen {
  const z = saubereZahlen(a)
  const y = saubereZahlen(b)
  for (const [k, w] of Object.entries(y.werkzeuge)) {
    const alt = z.werkzeuge[k] ?? { aufrufe: 0, fehler: 0, ms: 0, zeichen: 0 }
    z.werkzeuge[k] = { aufrufe: alt.aufrufe + w.aufrufe, fehler: alt.fehler + w.fehler, ms: alt.ms + w.ms, zeichen: alt.zeichen + w.zeichen }
  }
  for (const [k, zeile] of Object.entries(y.ablehnungen)) {
    const alt = (z.ablehnungen[k] ??= {})
    for (const art of ARTEN) if (zeile[art]) alt[art] = (alt[art] ?? 0) + zeile[art]!
  }
  z.token = { denken: z.token.denken + y.token.denken, antwort: z.token.antwort + y.token.antwort, argumente: z.token.argumente + y.token.argumente }
  z.neuGeschrieben = { anzahl: z.neuGeschrieben.anzahl + y.neuGeschrieben.anzahl, bytes: z.neuGeschrieben.bytes + y.neuGeschrieben.bytes }
  z.leseZeilenGekappt += y.leseZeilenGekappt
  for (const art of KUERZ) z.kuerzungen[art] += y.kuerzungen[art]
  return z
}

/** Zähler eines Laufs. bekannt = Namen der Werkzeug-Liste (fehlt = jeder Name gilt, außer das Ergebnis sagt „Unbekanntes Tool“). */
export class ZahlenSammler implements ZahlenSenke {
  private z = leereZahlen()
  private bekannt?: Set<string>

  setzeBekannt(namen: readonly string[]): void {
    this.bekannt = new Set(namen)
  }

  werkzeug(name: string, ok: boolean, ms: number, output: string): void {
    // Unbekannt ist ein Name, der nicht in der Werkzeug-Liste steht (ohne Liste: wenn das Ergebnis genau diesen Namen als unbekannt nennt).
    // Namen, die es an jedem Objekt gibt („constructor“, „__proto__“), sind nie ein Schlüssel.
    const fremd = name in Object.prototype || (this.bekannt ? !this.bekannt.has(name) : output.startsWith(`Unbekanntes Tool: ${name}. `))
    const k = fremd ? UNBEKANNT : name
    // Eine Ablehnung zählt nur bei dem Werkzeug, das diesen Anfang selbst schreibt - eine Suche oder Liste, deren erste Zeile zufällig so
    // anfängt (Dateiname „Hash-Konflikt.md“), ist keine.
    const roh = ablehnungsArt(output)
    const art = roh && (roh === 'unbekanntesTool' ? fremd : !fremd && ABLEHNER[roh].includes(name)) ? roh : null
    const w = (this.z.werkzeuge[k] ??= { aufrufe: 0, fehler: 0, ms: 0, zeichen: 0 })
    w.aufrufe++
    if (!ok) w.fehler++
    w.ms += Math.max(0, Math.round(ms) || 0)
    w.zeichen += output.length
    if (art) {
      const a = (this.z.ablehnungen[k] ??= {})
      a[art] = (a[art] ?? 0) + 1
    }
  }

  runde(out: number, denken: number, textZeichen: number, argZeichen: number): void {
    const t = teileToken(out, denken, textZeichen, argZeichen)
    this.z.token.denken += t.denken
    this.z.token.antwort += t.antwort
    this.z.token.argumente += t.argumente
  }

  kuerzung = (art: KuerzArt, n: number): void => {
    if (n > 0 && art in this.z.kuerzungen) this.z.kuerzungen[art] += Math.round(n)
  }

  leseZeilen = (n: number): void => {
    if (n > 0) this.z.leseZeilenGekappt += Math.round(n)
  }

  neuGeschrieben = (bytes: number): void => {
    this.z.neuGeschrieben.anzahl++
    this.z.neuGeschrieben.bytes += Math.max(0, Math.round(bytes) || 0)
  }

  stand(): WerkzeugZahlen {
    return saubereZahlen(this.z)
  }
}

// ---- Stand des Laufs für den Lauf-Eintrag (vier kurze Felder) ----
export interface LaufStand { serverStand?: string; denkstufe?: string; forgeBuild?: string; commit?: string }
const kurz = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[^\w.+:-]/g, '').slice(0, max) : '')

/** Kurze Kennungen (höchstens 40 Zeichen, nur Buchstaben, Ziffern und . _ + : -). Leeres fällt weg. */
export function laufStand(o: { serverBau?: unknown; denkstufe?: unknown; build?: unknown; hotfix?: unknown; commit?: unknown }): LaufStand {
  const s: LaufStand = {}
  const server = kurz(o.serverBau, 40)
  if (server) s.serverStand = server
  const stufe = kurz(o.denkstufe, 20)
  if (stufe) s.denkstufe = stufe
  if (typeof o.build === 'number' && Number.isFinite(o.build)) s.forgeBuild = `${Math.round(o.build)}${typeof o.hotfix === 'number' && o.hotfix > 0 ? '.' + Math.round(o.hotfix) : ''}`
  const commit = kurz(o.commit, 40)
  if (commit) s.commit = commit
  return s
}
