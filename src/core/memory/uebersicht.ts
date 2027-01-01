// Welle 85: Überblick über das Gedächtnis (einmal je Chat) und Nachlesen auf Abruf (search_docs source="gedächtnis").
// Rein: Eingabe ist NUR die Liste der Einträge und der Ordner des Chats - nie die Nachricht des Benutzers, kein Dateizugriff.
// Darum ist der Überblick für jede Nachricht derselbe: „Fahrrad reparieren“ und „Fahrrad kaufen“ bekommen Byte für Byte dasselbe.
import type { Attachment, MemoryPoint } from '../types'
import { klasse } from './einordnung'

/** So beginnt jeder Überblick - daran erkennt der Agent, ob er (nach einem Zusammenfassen) noch im Verlauf steht. */
export const UEBERBLICK_KOPF = 'Gedächtnis (Stand: Beginn dieses Chats)'
/** Welle 95: Das Gedächtnis gibt keinen Auftrag. Steht im Kopf des Überblicks - also nur, wenn es etwas Früheres gibt. */
export const UEBERBLICK_AUFTRAG = 'Früheres zum Nachschlagen, kein Auftrag: Was zu tun ist, sagt nur der Benutzer in diesem Chat. „Offen“ und „nicht abgeschlossen“ ist der Stand von damals.'
export const UEBERBLICK_MAX_ZEICHEN = 3500
export const UEBERBLICK_ZEILE_MAX = 180
export const UEBERBLICK_BENUTZER_MAX = 1500
const GEBAUT_MAX = 8
const GEBAUT_MAX_OHNE_ORDNER = 6
const NOTIZEN_MAX = 6
/** Nachlesen: so viele ganze Einträge bzw. Zeichen je Aufruf, der Rest kommt als Zeilen. */
export const LESEN_MAX_EINTRAEGE = 3
export const LESEN_MAX_ZEICHEN = 6000
export const LESEN_EINTRAG_MAX = 4000
const SUCHE_MAX_ZEILEN = 8
const ALLE_MAX_ZEILEN = 60

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const eine = (t: string): string => t.replace(/\s+/g, ' ').trim()
const kurz = (t: string, max: number): string => (t.length > max ? `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…` : t)
const zwei = (n: number): string => String(n).padStart(2, '0')
/** Festes Datum TT.MM.JJJJ (Ortszeit), unabhängig von Sprache und Einstellungen des Rechners. */
export const datum = (ms: number): string => { const d = new Date(ms); return `${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.${d.getFullYear()}` }
const dateienWort = (n: number): string => `${n} ${n === 1 ? 'Datei' : 'Dateien'}`

/** Kennung je Eintrag: Anfang der id, mindestens 4 Zeichen, unter allen Einträgen eindeutig. */
export function kennungen(punkte: readonly MemoryPoint[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const p of punkte) {
    let n = Math.min(4, p.id.length)
    while (n < p.id.length && punkte.some((o) => o.id !== p.id && o.id.startsWith(p.id.slice(0, n)))) n++
    out.set(p.id, p.id.slice(0, n))
  }
  return out
}

/** Text eines Eintrags des Benutzers, ganz (Titel; ein längerer Text ersetzt den gekürzten Titel bzw. steht dahinter). */
export function benutzerText(p: Pick<MemoryPoint, 'title' | 'body'>): string {
  const t = eine(p.title)
  const b = eine(p.body)
  if (!b || b === t) return t
  if (t.endsWith('…') && b.startsWith(t.slice(0, -1))) return b
  return `${t} – ${b}`
}

/** Das Ergebnis, das für eine Arbeit steht: das des Auftrags mit den meisten geänderten Dateien (bei Gleichstand das neuere). */
function hauptErgebnis(p: MemoryPoint): { am: number; text: string; n: number } | undefined {
  return [...(p.stand?.ergebnisse ?? [])].sort((a, b) => b.n - a.n || b.am - a.am)[0]
}
const dateiListe = (d: readonly string[], zeige: number): string => (d.length ? `${d.slice(0, zeige).join(', ')}${d.length > zeige ? ` (+${d.length - zeige})` : ''}` : '')
const pruefung = (p: MemoryPoint): string => (p.stand?.pruefung ? `Prüfung: ${eine(p.stand.pruefung.befehl)}, ${p.stand.pruefung.gruen ? 'grün' : 'rot'}` : '')

/** Eine Zeile je Arbeit im Überblick. Gekürzt wird am Ergebnis-Satz, damit Start und Prüfung stehen bleiben. */
function gebautZeile(p: MemoryPoint, kenn: string, mitOrt: boolean): string {
  const st = p.stand
  const vorn = [`- [${kenn}] ${kurz(eine(p.title), 60)}`, datum(p.updatedAt), ...(mitOrt && st?.ort ? [kurz(st.ort, 60)] : []), kurz(dateiListe(st?.dateien ?? [], 2), 45)].filter(Boolean)
  const hinten = [st?.start ? `Start: ${kurz(eine(st.start), 30)}` : '', st?.pruefung ? `Prüfung: ${kurz(eine(st.pruefung.befehl), 25)}, ${st.pruefung.gruen ? 'grün' : 'rot'}` : ''].filter(Boolean)
  const erg = eine(hauptErgebnis(p)?.text ?? '').replace(/[.!]+$/, '')
  const fest = [...vorn, ...hinten].join(' · ').length
  const platz = UEBERBLICK_ZEILE_MAX - fest - 3
  return kurz([...vorn, ...(erg && platz >= 20 ? [kurz(erg, platz)] : []), ...hinten].join(' · '), UEBERBLICK_ZEILE_MAX)
}

export interface UeberblickLage {
  /** Ordner des Chats (Projektordner bzw. Arbeitsordner eines Chats ohne Ordner). */
  cwd: string
  /** Chat ohne Projektordner. */
  ohneOrdner?: boolean
  /** Dieser Chat und sein Ursprungs-Chat: ihre eigenen Arbeitsstände stehen nie im eigenen Überblick. */
  eigenerChat?: readonly string[]
  /** Kleines Kontextfenster (unter 32.000 Token): halbe Größe. */
  klein?: boolean
}

/** Einträge des Benutzers, die in diesem Chat gelten (überall oder in diesem Ordner), älteste zuerst; ganz, zusammen höchstens 1.500 Zeichen. */
export function benutzerZeilen(punkte: readonly MemoryPoint[], cwd: string): string[] {
  return benutzerAuswahl(punkte, cwd).drin.map(benutzerText)
}
function benutzerAuswahl(punkte: readonly MemoryPoint[], cwd: string): { drin: MemoryPoint[]; draussen: MemoryPoint[] } {
  const hier = norm(cwd)
  const drin: MemoryPoint[] = []
  const draussen: MemoryPoint[] = []
  let used = 0
  for (const p of [...punkte].filter((x) => klasse(x) === 'benutzer' && (!x.project || norm(x.project) === hier)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    const t = benutzerText(p)
    if (!t) continue
    if (used + t.length > UEBERBLICK_BENUTZER_MAX) { draussen.push(p); continue }
    used += t.length
    drin.push(p)
  }
  return { drin, draussen }
}
/**
 * Einträge des Benutzers, die im Überblick keinen Platz mehr haben (ids) - für den Vermerk „passt nicht mehr hinein“ auf der Seite Gedächtnis.
 * Geprüft wird je Ort: überall geltende für sich, Einträge eines Projekts zusammen mit den überall geltenden.
 */
export function ohnePlatz(punkte: readonly MemoryPoint[]): Set<string> {
  const eigene = punkte.filter((p) => klasse(p) === 'benutzer')
  const orte = new Map<string, string>([['', '']])
  for (const p of eigene) if (p.project) orte.set(norm(p.project), p.project)
  const out = new Set<string>()
  for (const ort of orte.values()) for (const p of benutzerAuswahl(eigene, ort).draussen) out.add(p.id)
  return out
}

const zaehle = (n: number, einzahl: string, mehrzahl: string): string => (n > 0 ? `${n} ${n === 1 ? einzahl : mehrzahl}` : '')

/**
 * Der Überblick, wie ihn das Modell einmal je Chat bekommt. '' = das Gedächtnis ist leer (dann kommt nichts).
 * Aufbau: Einträge des Benutzers, in diesem Ordner Gebautes, Notizen zu diesem Projekt - alles andere nur als Zahl.
 */
export function gedaechtnisBlock(punkte: readonly MemoryPoint[], lage: UeberblickLage): string {
  if (!punkte.length) return ''
  const hier = norm(lage.cwd)
  const eigen = new Set(lage.eigenerChat ?? [])
  const kenn = kennungen(punkte)
  const neueste = [...punkte].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  const benutzer = benutzerZeilen(punkte, lage.cwd)
  const staende = neueste.filter((p) => klasse(p) === 'stand' && !(p.sessionId && eigen.has(p.sessionId)))
  const gebaut = staende.filter((p) => (lage.ohneOrdner ? p.stand?.ohneOrdner === true : !p.stand?.ohneOrdner && !!p.project && norm(p.project) === hier))
  const notizen = lage.ohneOrdner ? [] : neueste.filter((p) => klasse(p) === 'notiz' && !!p.project && norm(p.project) === hier)
  const max = lage.klein ? Math.floor(UEBERBLICK_MAX_ZEICHEN / 2) : UEBERBLICK_MAX_ZEICHEN
  const baue = (nGebaut: number, nNotizen: number): string => {
    const g = gebaut.slice(0, nGebaut)
    const n = notizen.slice(0, nNotizen)
    const rest = [
      zaehle(gebaut.length - g.length, lage.ohneOrdner ? 'ältere Arbeit ohne Projektordner' : 'ältere Arbeit in diesem Projekt', lage.ohneOrdner ? 'ältere Arbeiten ohne Projektordner' : 'ältere Arbeiten in diesem Projekt'),
      zaehle(staende.length - gebaut.length, 'Arbeit in anderen Ordnern', 'Arbeiten in anderen Ordnern'),
      zaehle(punkte.filter((p) => klasse(p) === 'notiz' || klasse(p) === 'benutzer').length - n.length - benutzer.length, g.length || n.length || benutzer.length ? 'weitere Notiz' : 'Notiz', g.length || n.length || benutzer.length ? 'weitere Notizen' : 'Notizen'),
      zaehle(punkte.filter((p) => klasse(p) === 'fehler').length, 'früher gelernte Fehlerlösung', 'früher gelernte Fehlerlösungen'),
      zaehle(punkte.filter((p) => klasse(p) === 'datei').length, 'Punkt aus Dateien', 'Punkte aus Dateien')
    ].filter(Boolean)
    if (!benutzer.length && !g.length && !n.length) {
      if (!rest.length) return ''
      const liste = rest.length > 1 ? `${rest.slice(0, -1).join(', ')} und ${rest.at(-1)}` : rest[0]
      return `${UEBERBLICK_KOPF}: ${liste}, nur über die Suche: search_docs source="gedächtnis" query="<Wörter>".`
    }
    return [
      `${UEBERBLICK_KOPF} – ${UEBERBLICK_AUFTRAG}\nGanzer Eintrag: search_docs source="gedächtnis" query="<Kennung>"; suchen: query="<Wörter>". Einträge können veraltet sein – es gilt, was jetzt in den Dateien steht.`,
      benutzer.length ? `Vom Benutzer eingetragen:\n${benutzer.map((t) => `- ${t}`).join('\n')}` : '',
      g.length ? `${lage.ohneOrdner ? 'Ohne Projektordner gebaut' : 'In diesem Projekt gebaut'}:\n${g.map((p) => gebautZeile(p, kenn.get(p.id)!, lage.ohneOrdner === true)).join('\n')}` : '',
      n.length ? `Notizen zu diesem Projekt:\n${n.map((p) => kurz(`- [${kenn.get(p.id)}] ${eine(p.title)}`, UEBERBLICK_ZEILE_MAX)).join('\n')}` : '',
      rest.length ? `Außerdem im Gedächtnis, nur über die Suche: ${rest.join(', ')}.` : ''
    ].filter(Boolean).join('\n\n')
  }
  // Zu groß: zuerst bei den Notizen kürzen, dann bei den Arbeiten
  let nG = Math.min(gebaut.length, lage.ohneOrdner ? GEBAUT_MAX_OHNE_ORDNER : GEBAUT_MAX)
  let nN = Math.min(notizen.length, NOTIZEN_MAX)
  let block = baue(nG, nN)
  while (block.length > max && (nN > 0 || nG > 0)) {
    if (nN > 0) nN--
    else nG--
    block = baue(nG, nN)
  }
  return block
}

/** Stand der Einträge des Benutzers als Vergleichswert (promptState 'immer'): eine Zeile je Eintrag. */
export const immerStand = (punkte: readonly MemoryPoint[], cwd: string): string => benutzerZeilen(punkte, cwd).join('\n')

/** Was der Benutzer seit dem bekannten Stand im Gedächtnis geändert hat - kurze Angaben für die Zeile „[Harness] Neu: …“. */
export function immerNeuigkeiten(bekannt: string, jetzt: string): string[] {
  const alt = bekannt.split('\n').filter(Boolean)
  const neu = jetzt.split('\n').filter(Boolean)
  const dazu = neu.filter((z) => !alt.includes(z))
  const weg = alt.filter((z) => !neu.includes(z))
  return [...dazu.map((z) => `vom Benutzer ins Gedächtnis eingetragen: „${z}“`), ...weg.map((z) => `gilt nicht mehr: „${z}“`)]
}

const ART_WORT: Record<ReturnType<typeof klasse>, string> = { benutzer: 'vom Benutzer eingetragen', stand: 'Arbeitsstand', datei: 'aus einer Datei gelernt', fehler: 'früher gelernte Fehlerlösung', notiz: 'Notiz' }

/** Ein Eintrag ganz, wie ihn das Modell beim Nachlesen bekommt. ordnerDa: ob der Ordner noch existiert (prüft der Aufrufer; fehlt = keine Angabe). */
export function eintragText(p: MemoryPoint, kenn: string, ordnerDa?: boolean): string {
  const st = p.stand
  const ort = st?.ort ?? p.project
  const da = ordnerDa === undefined || !ort ? '' : ordnerDa ? ' (Ordner vorhanden)' : ' (Ordner nicht mehr da)'
  const kopf = `[${kenn}] ${eine(p.title)}`
  const wo = `${ort ? `Ort: ${ort}${da}` : 'Gilt überall'} · zuletzt ${datum(p.updatedAt)}${st ? '' : ` · ${ART_WORT[klasse(p)]}`}`
  if (!st) return kurz([kopf, wo, p.body.trim() === p.title.trim() ? '' : p.body.trim()].filter(Boolean).join('\n'), LESEN_EINTRAG_MAX)
  const haupt = hauptErgebnis(p)
  const danach = st.ergebnisse.filter((e) => haupt && e !== haupt && e.am >= haupt.am).sort((a, b) => a.am - b.am)
  return kurz([
    kopf,
    wo,
    haupt ? `Stand: ${eine(haupt.text)} (${dateienWort(haupt.n)})` : '',
    ...danach.map((e) => `Danach: ${datum(e.am)} ${eine(e.text)} (${dateienWort(e.n)})`),
    st.ende ? `Damals nicht abgeschlossen (${eine(st.ende)})` : '', // Welle 95: „damals“ - der Eintrag beschreibt, er beauftragt nicht
    st.dateien.length ? `Dateien: ${dateiListe(st.dateien, 12)}` : '',
    [st.start ? `Start: ${eine(st.start)}` : '', pruefung(p)].filter(Boolean).join(' · '),
    st.offen?.length ? `Damals offen: ${st.offen.map(eine).join('; ')}` : '',
    ...(st.behoben ?? []).map((b) => `Behoben: „${eine(b.meldung)}“ → ${b.dateien.join(', ')}`),
    p.body.trim() ? `Notiz: ${p.body.trim()}` : ''
  ].filter(Boolean).join('\n'), LESEN_EINTRAG_MAX)
}

/** So heißt der Anhang von „Weiterbauen“ (Chip an der Nachricht, PC und App). */
export const gedaechtnisAnhangName = (titel: string): string => `Gedächtnis: ${kurz(eine(titel), 80)}`

/**
 * Knopf „Weiterbauen“: der Eintrag als Anhang der Nachricht - derselbe Text, den das Modell beim Nachlesen bekäme (eintragText). Der Benutzer
 * hat den Eintrag gewählt; aus seinen Worten liest Forge dafür nichts. null = den Eintrag gibt es nicht mehr.
 */
export function gedaechtnisAnhang(punkte: readonly MemoryPoint[], id: string, ordnerDa?: (ort: string) => boolean): Attachment | null {
  const p = punkte.find((x) => x.id === id)
  if (!p) return null
  const ort = p.stand?.ort ?? p.project
  const content = eintragText(p, kennungen(punkte).get(p.id) ?? p.id, ort && ordnerDa ? ordnerDa(ort) : undefined)
  return { path: `gedaechtnis:${p.id}`, name: gedaechtnisAnhangName(p.title), content, truncated: false, chars: content.length }
}

/** Eine Zeile je Eintrag in Suchergebnissen. */
function suchZeile(p: MemoryPoint, kenn: string): string {
  const ort = p.stand?.ort ?? p.project
  return kurz([`- [${kenn}] ${eine(p.title)}`, datum(p.updatedAt), ART_WORT[klasse(p)], ...(ort ? [ort] : [])].join(' · '), UEBERBLICK_ZEILE_MAX + 60)
}

export interface Nachlesen {
  ok: boolean
  output: string
  /** Ganz gelesene Einträge (ids) - nur sie zählen als „Erinnert“. */
  gelesen: string[]
}

/**
 * Nachlesen im Gedächtnis. query = Kennung(en) aus dem Überblick → ganze Einträge (höchstens 3 bzw. 6.000 Zeichen je Aufruf, der Rest als
 * Zeilen); Wörter → Einträge, in denen alle oder sonst die meisten Wörter vorkommen (Titel, Text, Pfade), neueste zuerst, genau ein Treffer kommt gleich ganz;
 * „*“ → alle Zeilen. Die Suchwörter schreibt das Modell. ordnerDa prüft erst hier, ob ein Ordner noch existiert.
 */
export function leseGedaechtnis(punkte: readonly MemoryPoint[], query: string, ordnerDa?: (ort: string) => boolean): Nachlesen {
  const kenn = kennungen(punkte)
  const neueste = [...punkte].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  const q = query.trim()
  const da = (p: MemoryPoint): boolean | undefined => { const ort = p.stand?.ort ?? p.project; return ort && ordnerDa ? ordnerDa(ort) : undefined }
  if (!punkte.length) return { ok: false, output: 'Das Gedächtnis ist leer.', gelesen: [] }
  if (!q) return { ok: false, output: 'search_docs: query fehlt (Kennung aus dem Überblick, Suchwörter oder „*“ für alle Einträge).', gelesen: [] }
  if (q === '*') {
    const z = neueste.slice(0, ALLE_MAX_ZEILEN).map((p) => suchZeile(p, kenn.get(p.id)!))
    return { ok: true, output: `${punkte.length} ${punkte.length === 1 ? 'Eintrag' : 'Einträge'}${punkte.length > z.length ? ` (die ${z.length} neuesten)` : ''}:\n${z.join('\n')}`, gelesen: [] }
  }
  const teile = q.split(/[\s,;]+/).map((t) => t.replace(/^\[|\]$/g, '')).filter(Boolean)
  const nachKennung = teile.map((t) => (/^[0-9a-f]{4,8}$/i.test(t) ? punkte.filter((p) => p.id.startsWith(t.toLowerCase())) : []))
  let ganz: MemoryPoint[] = []
  let zeilen: MemoryPoint[] = []
  let vorab = ''
  if (nachKennung.every((l) => l.length === 1)) ganz = [...new Set(nachKennung.map((l) => l[0]!))]
  else {
    const woerter = teile.map((t) => t.toLowerCase())
    const heu = (p: MemoryPoint): string => [p.title, p.body, p.project ?? '', p.tags.join(' '), p.stand?.ort ?? '', ...(p.stand?.dateien ?? []), ...(p.stand?.ergebnisse ?? []).map((e) => e.text), ...(p.stand?.offen ?? []), p.stand?.start ?? ''].join('\n').toLowerCase()
    // Welle 91: fehlen einzelne Wörter („zuletzt gebaut …“), zählen die Einträge mit den meisten - sonst kostet jedes überzählige Wort eine Runde
    const zahl = neueste.map((p) => { const h = heu(p); return woerter.filter((w) => h.includes(w)).length })
    const beste = Math.max(...zahl)
    const treffer = beste > 0 ? neueste.filter((_, i) => zahl[i] === beste) : []
    if (beste > 0 && beste < woerter.length) vorab = `Nicht alle Wörter gefunden, am besten passt (${beste} von ${woerter.length}):`
    if (!treffer.length) return { ok: true, output: `Kein Eintrag mit „${q}“. Vorhanden:\n${neueste.slice(0, 10).map((p) => suchZeile(p, kenn.get(p.id)!)).join('\n')}`, gelesen: [] }
    if (treffer.length === 1) ganz = treffer
    else zeilen = treffer
  }
  const texte: string[] = []
  const gelesen: string[] = []
  let used = 0
  for (const p of ganz) {
    const t = eintragText(p, kenn.get(p.id)!, da(p))
    if (gelesen.length >= LESEN_MAX_EINTRAEGE || (gelesen.length > 0 && used + t.length > LESEN_MAX_ZEICHEN)) { zeilen.push(p); continue }
    texte.push(t)
    gelesen.push(p.id)
    used += t.length
  }
  const z = zeilen.slice(0, SUCHE_MAX_ZEILEN).map((p) => suchZeile(p, kenn.get(p.id)!))
  const mehr = zeilen.length > z.length ? `\n(${zeilen.length - z.length} weitere – genauer suchen)` : ''
  const kopf = ganz.length ? (z.length ? 'Weitere Einträge (einzeln mit ihrer Kennung lesen):' : '') : `${zeilen.length} Einträge mit „${q}“ (ganz lesen: query="<Kennung>"):`
  return { ok: true, output: [vorab, ...texte, z.length ? `${kopf}\n${z.join('\n')}${mehr}` : ''].filter(Boolean).join('\n\n'), gelesen }
}
