// Vertrag der Vorschau (Reiter „Vorschau“): echte Seite, Zeitleiste, „Zeigen und ändern“. Gemeinsam fuer Main, Preload und Oberflaeche.
import type { ChatImage, ChatMessage } from './types'

/** Eigenes Schema fuer HTML-Dateien des Projekts: forge-seite://<Zufallswort>/<Pfad im Projektordner>. */
export const SEITE_SCHEMA = 'forge-seite'
/** Sitzung der Vorschau: nur im Speicher (kein "persist:"), getrennt von Forge und vom Pruef-Fenster. */
export const SEITE_PARTITION = 'forge-vorschau'

export interface VorschauZiel {
  /** seite = HTML-Datei aus einem Projektordner, server = Adresse auf diesem PC */
  art: 'seite' | 'server'
  url: string
  /** Text in der Adresszeile: "localhost:5173" bzw. "seite/index.html" */
  label: string
  /** nur seite: ganzer Pfad der Datei */
  pfad?: string
}

export interface Rechteck { x: number; y: number; w: number; h: number }

/** offen = nur gemerkt, wartet = kommt dran, arbeitet = Forge arbeitet daran, fertig = geaendert, zu = erledigt */
export type NotizStand = 'offen' | 'wartet' | 'arbeitet' | 'fertig' | 'zu'
export const NOTIZ_STAND: Record<NotizStand, string> = {
  offen: 'Gemerkt, noch nicht gesendet', wartet: 'Kommt als Nächstes dran', arbeitet: 'Forge arbeitet daran', fertig: 'Geändert. Passt es so?', zu: 'Erledigt'
}

/** Eine Stelle auf der Seite. Alles darin stammt von der Webseite und ist damit nicht vertrauenswuerdig. */
export interface Stelle {
  /** Selektor; fehlt bei einem Bereich ohne Element darunter */
  sel?: string
  /** verstaendlicher Name („Überschrift“, „Bereich um Stundenverlauf“) */
  n: string
  art: 'element' | 'bereich' | 'text'
  /** Lage auf der Seite (Seiten-Pixel, Rueckfall ohne Element) */
  doc: Rechteck
  /** Bereich: Lage relativ zum Element sel */
  rel?: Rechteck
  /** Elementname und Textanfang: findet das Element wieder, wenn der Selektor nach einer Aenderung nicht mehr passt */
  tag?: string
  t?: string
}

/** Genauere Angaben zur Stelle fuer das Modell (aus der Seite gelesen). */
export interface StelleInfo {
  text?: string
  html?: string
  stile?: Record<string, string>
  klasse?: string
  id?: string
  /** Quelldatei, wenn der Entwicklungsserver sie verraet; der Main-Prozess prueft, ob es sie gibt */
  quelle?: SeitenQuelle
  /** liegt die Stelle in einer eingebetteten Seite (iframe): deren Adresse */
  rahmen?: string
}
/** Was das Rahmenwerk der Seite ueber die Herkunft sagt. datei '' = nur der Name des Bausteins ist bekannt. */
export interface SeitenQuelle {
  datei: string
  zeile?: number
  name?: string
  /** Dateien der aeusseren Bausteine (Vue): die Stelle kann auch dort stehen */
  weitere?: string[]
  /** gehoert zu einem Element darum herum, die Zeile ist nur ungefaehr */
  nah?: boolean
  /** Stelle im ausgelieferten Skript (React ab 19.1) */
  gebaut?: { url: string; zeile: number; spalte: number }
}

/** Quellangabe aus der Seite: nur kurze Texte und Zahlen, alles andere faellt weg. */
export function quellePruefen(v: unknown): StelleInfo['quelle'] {
  const o = v as { datei?: unknown; zeile?: unknown; name?: unknown; nah?: unknown; weitere?: unknown; gebaut?: { url?: unknown; zeile?: unknown; spalte?: unknown } } | null
  if (!o || typeof o.datei !== 'string' || o.datei.length > 1000) return undefined
  const ganz = (n: unknown): number | undefined => { const z = Math.round(Number(n)); return z > 0 && z < 1e7 ? z : undefined }
  const name = typeof o.name === 'string' && o.name ? o.name.slice(0, 80) : undefined
  if (!o.datei && !name) return undefined
  const zeile = ganz(o.zeile)
  const weitere = Array.isArray(o.weitere) ? o.weitere.filter((x): x is string => typeof x === 'string' && !!x && x.length < 500).slice(0, 6) : []
  const g = o.gebaut && typeof o.gebaut === 'object' ? { url: o.gebaut.url, zeile: ganz(o.gebaut.zeile), spalte: ganz(o.gebaut.spalte) } : null
  return {
    datei: o.datei.slice(0, 400), ...(zeile ? { zeile } : {}), ...(name ? { name } : {}), ...(weitere.length ? { weitere } : {}), ...(o.nah === true ? { nah: true } : {}),
    ...(g && typeof g.url === 'string' && g.url.length < 1000 && g.zeile ? { gebaut: { url: g.url, zeile: g.zeile, spalte: g.spalte ?? 1 } } : {})
  }
}

export interface NotizAntwort { me?: boolean; t: string; at?: number; img?: ChatImage }
export interface SeitenNotiz extends Stelle {
  id: number
  text: string
  st: NotizStand
  at: number
  /** Seite, auf der die Stelle liegt (Pfad der Adresse), und ihr Name in der Adresszeile */
  ort: string
  seite: string
  img?: ChatImage
  /** Ausschnitt der Seite zu der Zeit, als die Notiz entstand */
  foto?: ChatImage
  info?: StelleInfo
  re: NotizAntwort[]
  /** Nachschlag aus dem Faden, der noch gesendet wird */
  last?: string
  runId?: string
  /** false = der Auftrag hat keine Datei geaendert (nur geantwortet) */
  geaendert?: boolean
}

/** Ein Stand in der Zeitleiste. „Vorher“ hat die id 'vorher', der letzte Punkt ist „Jetzt“. */
export interface VorschauPunkt { id: string; t: string; at: number; runId?: string; /** es gibt ein Bild von diesem Stand */ bild?: boolean }

export interface VorschauStand {
  ziel: VorschauZiel | null
  /** in diesem Chat vom Benutzer zugemacht: nicht mehr von selbst oeffnen */
  zu: boolean
  notizen: SeitenNotiz[]
  punkte: VorschauPunkt[]
  /** HTML-Seiten im Projekt, wenn noch keine offen ist */
  seiten: string[]
}

/** Was die Vorschau fuer einen Punkt zeigt: eine Seite in diesem Stand, ein damals gemachtes Bild oder einen Satz. */
export type PunktAnsicht = { url: string } | { bild: string } | { satz: string }

export interface NotizEntwurf { stelle: Stelle; text: string; ort: string; seite: string; img?: ChatImage; foto?: ChatImage; info?: StelleInfo; senden: boolean }
/** Wie ein Auftrag aus der Vorschau laufen soll (Modus und Modell des offenen Chats). */
export interface NotizLauf { mode?: string; model?: string }
export type NotizOp =
  | { op: 'neu'; notiz: NotizEntwurf }
  | { op: 'text'; id: number; text: string }
  | { op: 'marke'; id: number; stelle: Stelle; foto?: ChatImage; info?: StelleInfo; ort?: string; text?: string; img?: ChatImage }
  | { op: 'nach'; id: number; text: string }
  | { op: 'stand'; staende: Record<number, NotizStand> }
  | { op: 'weg'; id: number }
  | { op: 'zurueck'; notiz: SeitenNotiz; platz: number }
  | { op: 'senden'; ids?: number[] }

/** Frage der Seite (confirm, prompt): die Seite wartet auf die Antwort. Text und Vorgabe stammen von der Webseite. */
export interface SeitenFrage { id: number; art: 'confirm' | 'prompt'; text: string; vorgabe?: string; /** sie fragt staendig: „Nicht mehr fragen“ anbieten */ oft?: boolean }

export type HaengerStand = 'ja' | 'nein' | /** beendet, wird gerade neu geholt */ 'geholt' | /** beendet, niemand sieht sie */ 'beendet' | /** beendet, weil sie Forge mit Konsolenzeilen zuschüttete */ 'laerm'

export type VorschauEreignis =
  | { was: 'ziel'; sessionId: string; ziel: VorschauZiel; neu: boolean }
  | { was: 'verlauf'; sessionId: string; punkte: VorschauPunkt[] }
  | { was: 'notizen'; sessionId: string; notizen: SeitenNotiz[] }
  | { was: 'laden'; sessionId: string; /** ein Entwicklungsserver mit eigenem Nachladen braucht kein Neuladen */ art: 'datei' | 'server' }
  | { was: 'gesperrt'; url: string }
  /** Server im Internet, von denen die Seite Teile nachladen wollte; leer = keine (mehr). Geholt wurde nichts (main/preview-netz.ts) */
  | { was: 'fehltNetz'; hosts: string[] }
  /** alert() bzw. drucken: nur eine Zeile, die Seite laeuft weiter */
  | { was: 'hinweis'; text: string; drucken?: boolean }
  | { was: 'frage'; frage: SeitenFrage }
  | { was: 'frageWeg'; id: number }
  /** ja = die Seite antwortet seit Sekunden nicht, nein = doch wieder; geholt, beendet, laerm: ihr Prozess wurde beendet (main/preview-haenger.ts) */
  | { was: 'haengt'; stand: HaengerStand }
  | { was: 'taste'; key: string; code: string; ctrl: boolean; shift: boolean; alt: boolean; meta: boolean }

export interface VorschauApi {
  /** 'webview' = echtes Fenster; 'rahmen' = gewoehnlicher Browser mit erfundenen Seiten (nur Entwicklung) */
  art: 'webview' | 'rahmen'
  stand(sessionId: string): Promise<VorschauStand>
  /** Adresse oder HTML-Datei oeffnen (nur dieser PC bzw. Projektordner). fehler = warum nicht, extern = im Browser geht es */
  oeffne(o: { sessionId: string; adresse: string }): Promise<{ ziel?: VorschauZiel; fehler?: string; extern?: string }>
  zu(o: { sessionId: string; zu: boolean }): Promise<void>
  punkt(o: { sessionId: string; id: string }): Promise<PunktAnsicht>
  /** Ausschnitt (Pixel der Seite) bzw. ganze sichtbare Seite aufnehmen */
  foto(o: { sessionId: string; rect?: Rechteck; name?: string; zweck?: 'chat' | 'notiz' | 'verlauf' }): Promise<{ image: ChatImage; path: string } | null>
  zurueck(o: { sessionId: string; id: string }): Promise<{ name: string; dateien: string[]; konflikte: string[]; rueck: string }>
  zurueckWeg(o: { sessionId: string; rueck: string }): Promise<{ dateien: string[]; konflikte: string[] }>
  notiz(o: { sessionId: string; op: NotizOp; lauf?: NotizLauf }): Promise<SeitenNotiz[]>
  /** Diese Adresse bzw. die offene Seite im gewoehnlichen Browser oeffnen (nur auf Klick) */
  extern(o: { sessionId?: string; url?: string }): Promise<void>
  /** Screenshot als Zeile in den Chat legen; wartet = steht erst nach dem laufenden Auftrag im gespeicherten Verlauf */
  aufnahme(o: { sessionId: string }): Promise<{ msg: ChatMessage; wartet: boolean } | null>
  /** Antwort auf eine Frage der Seite (id 0 = alles Offene ablehnen, vor dem Neuladen); stumm = weitere Fragen bis zum Neuladen gleich ablehnen */
  antwort(o: { id: number; ok: boolean; text?: string; stumm?: boolean }): Promise<void>
  /** Seite anhalten bzw. weiterlaufen lassen (Reiter zu, Fenster verdeckt); zu = ihr Reiter ist nicht zu sehen, also gibt es auch kein Bild */
  ruhe(o: { an: boolean; zu: boolean }): Promise<void>
  onEreignis(cb: (e: VorschauEreignis) => void): () => void
}

/** Loopback-Adresse (dieser PC)? Heimnetz-Adressen zaehlen nicht: die Vorschau zeigt nur, was hier laeuft. */
export function istDieserPc(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
}

/** Darf die Vorschau diese Adresse laden? seiten = bekannte Zufallswoerter des eigenen Schemas. */
export function vorschauAdresseOk(raw: string, seiten: (token: string) => boolean): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.username || u.password) return false
  if (u.protocol === `${SEITE_SCHEMA}:`) return seiten(u.hostname)
  if (u.protocol === 'http:' || u.protocol === 'https:') return istDieserPc(u.hostname)
  return raw === 'about:blank'
}

/** Darf die Seite das nachladen (Bilder, Skripte, Verbindungen)? */
export function vorschauAnfrageOk(raw: string, seiten: (token: string) => boolean): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (['data:', 'blob:', 'about:', 'devtools:'].includes(u.protocol)) return true
  if (u.protocol === `${SEITE_SCHEMA}:`) return seiten(u.hostname)
  return ['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol) && istDieserPc(u.hostname)
}
