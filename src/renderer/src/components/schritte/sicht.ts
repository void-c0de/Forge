// Welle 74: Was eine Schritt-Zeile rechts als Ergebnis zeigt und was aufgeklappt darunter steht. Reine Logik ohne React: aus dem Aufruf und
// seiner Ausgabe (auch aus alten, gespeicherten Chats) wird eine lesbare Sicht. Nie rohes JSON, nie nichts - was keine eigene Darstellung
// hat, faellt auf "Angabe: Wert" zurueck (test/w74-schritte.test.tsx prueft das fuer alle Werkzeuge und alle Zustaende).
import { HARNESS_OFFEN_PREFIX, type RunTask, type StepDiff, type StepExtra, type StepImage, type ToolCall } from '../../../../core/types'
import { ORDNER_NEIN_TEXT, STEP_ABORTED_TEXT, STEP_STOPPED_TEXT } from './texte'
import { ASK_ANSWER_PREFIX, ASK_OTHER_LABEL, parseAskQuestions } from '../../../../core/ask'
import { tests } from '../../../../core/pruefstand'
import { FELD, feldName, gross, lesbar } from '../../../../core/angaben'
import { kopfVon, type Kopf } from './verben'

export { feldName, lesbar }

export type Zustand = 'wartet' | 'laeuft' | 'gut' | 'fehler' | 'abgelehnt' | 'abgebrochen'

export interface Treffer { nr: number; text: string; umgebung?: boolean }
export type Sicht =
  | { art: 'zeilen'; datei?: string; von: number; gesamt: number; zeilen: string[] }
  | { art: 'diff'; diffs: StepDiff[] }
  | { art: 'befehl'; befehl: string; stand: string; aus: string }
  | { art: 'treffer'; muster?: string; dateien: { name: string; treffer: Treffer[] }[] }
  | { art: 'frage'; fragen: { frage: string; optionen: string[]; gewaehlt: string[] }[] }
  | { art: 'web'; liste: { titel: string; adresse: string; text: string; doku?: { quelle: string; von: number; bis: number } }[] }
  | { art: 'seite'; titel: string; adresse: string; text: string; md?: boolean }
  | { art: 'angaben'; liste: { name: string; wert: string; klein?: boolean }[] }
  | { art: 'tabelle'; kopf: string[]; zeilen: string[][] }
  | { art: 'liste'; punkte: { text: string; stand?: RunTask['status'] }[] }
  | { art: 'text'; text: string; md?: boolean; ueber?: string; schlecht?: boolean }

export interface SchrittDaten {
  call: Pick<ToolCall, 'id' | 'name' | 'arguments'>
  zustand: Zustand
  /** Ausgabe fuers Modell (gekuerzt) bzw. voll, solange sie im Speicher liegt. */
  aus?: string
  voll?: string
  ms?: number
  extra?: StepExtra
  /** Etappen mit aktuellem Stand (nur der juengste Plan des Laufs). */
  etappen?: RunTask[]
  /** Verschobener Befehl (extra.background): sein Stand laut Hintergrund-Liste. */
  hintergrund?: { fertig: boolean; stand: string }
}

export interface Beschreibung {
  kopf: Kopf
  verb: string
  ergebnis: string
  ton?: 'gut' | 'schlecht'
  bilder: StepImage[]
  sichten: Sicht[]
  /** true = gar nicht zeigen (gruene Schnellpruefung, DESIGN "Pruefen und Plaudern"). */
  still?: boolean
}

// ---------------------------------------------------------------------------
// Zahlen und Zeiten
// ---------------------------------------------------------------------------
const de = (n: number): string => n.toLocaleString('de-DE')
export const mal = (n: number, eins: string, viele: string): string => `${de(n)} ${n === 1 ? eins : viele}`

/** "0,3 Sek.", "14 Sek.", "2 Min. 14 Sek.", "1 Std. 3 Min." */
export function dauer(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
  const s = ms / 1000
  if (s < 9.95) return `${s.toFixed(1).replace('.', ',')} Sek.`
  const r = Math.round(s)
  if (r < 60) return `${r} Sek.`
  if (r < 3600) return `${Math.floor(r / 60)} Min. ${r % 60} Sek.`
  return `${Math.floor(r / 3600)} Std. ${Math.floor((r % 3600) / 60)} Min.`
}
/** Nachdenken: ganze Sekunden, darunter nichts. */
export const denkDauer = (ms: number | undefined): string => (ms === undefined || ms < 1000 ? '' : dauer(Math.max(1, Math.round(ms / 1000)) * 1000).replace(',0 ', ' '))

export { pruefungVon, tests } from '../../../../core/pruefstand' // auch fuer die Chatliste (main/sessions.ts)

// ---------------------------------------------------------------------------
// Ausgabe zerlegen
// ---------------------------------------------------------------------------
/** Hinweise des Harness an das Modell ("[Harness] …") vom eigentlichen Ergebnis trennen: sie sind nicht fuer den Benutzer. */
export function ohneHarness(out: string): { text: string; hinweise: string[] } {
  const hinweise: string[] = []
  const bloecke = out.split(/\n(?=\[Harness\])/)
  const rest: string[] = []
  bloecke.forEach((b) => { if (/^\[Harness\]/.test(b)) hinweise.push(b.replace(/^\[Harness\]\s*/, '').trim()); else rest.push(b) })
  return { text: rest.join('\n').replace(/\s+$/, ''), hinweise }
}

/** Kopf einer Befehlsausgabe ("exit 0 in 3100ms", "TIMEOUT nach 60s", "VERIFY ROT (exit 1)") lesen und abtrennen. */
export function befehlsKopf(out: string): { code: number | null; ms?: number; zeitlimit?: boolean; aus: string } {
  const lines = out.split('\n')
  let code: number | null = null
  let ms: number | undefined
  let zeitlimit = false
  let i = 0
  for (; i < lines.length; i++) {
    const l = lines[i]
    const e = /^exit (-?\d+|null) in (\d+)ms/.exec(l)
    if (e) { code = e[1] === 'null' ? null : Number(e[1]); ms = Number(e[2]); i++; break }
    if (/^TIMEOUT nach /.test(l)) { zeitlimit = true; i++; break }
    const k = /^VERIFY .*?exit (-?\d+)(?: in (\d+)ms)?/.exec(l)
    if (k) { code = Number(k[1]); if (k[2]) ms = Number(k[2]); continue }
    if (/^VERIFY /.test(l)) { if (/ZEITLIMIT/.test(l)) zeitlimit = true; continue }
    break
  }
  return { code, ms, zeitlimit, aus: lines.slice(i).join('\n').replace(/^\n+/, '').replace(/\s+$/, '') }
}

const KLEIN = new Set(['path', 'command', 'cwd', 'pattern', 'glob', 'url', 'uri', 'symbol', 'old_text', 'new_content', 'content', 'target', 'eval', 'selector', 'dir', 'repo'])
export function angaben(args: Record<string, unknown> | undefined, ohne: readonly string[] = []): Sicht | null {
  const liste = Object.entries(args ?? {}).filter(([k, v]) => !ohne.includes(k) && v !== undefined && v !== '' && FELD[k] !== '')
    .map(([k, v]) => (k === '_raw' ? { name: 'Unvollständig', wert: 'Das Modell hat die Angaben nicht zu Ende geschrieben.' } : { name: feldName(k), wert: lesbar(v), klein: KLEIN.has(k) }))
  return liste.length ? { art: 'angaben', liste } : null
}

/** Text, der JSON ist, als Tabelle bzw. Angaben zeigen (Antworten von MCP-Werkzeugen und Web-Schnittstellen). null = kein JSON. */
export function ausJson(text: string): Sicht | null {
  const t = text.trim()
  if (!/^[[{]/.test(t)) return null
  let v: unknown
  try { v = JSON.parse(t) } catch { return null }
  const objekte = Array.isArray(v) ? v : Object.values(v as object).length === 1 && Array.isArray(Object.values(v as object)[0]) ? Object.values(v as object)[0] as unknown[] : null
  if (objekte && objekte.length && objekte.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
    const kopf = [...new Set(objekte.flatMap((x) => Object.keys(x as object)))].slice(0, 12)
    return { art: 'tabelle', kopf, zeilen: objekte.map((x) => kopf.map((k) => lesbar((x as Record<string, unknown>)[k], 1))) }
  }
  if (Array.isArray(v)) return { art: 'liste', punkte: v.length ? v.map((x) => ({ text: lesbar(x, 1) })) : [{ text: 'Leere Liste' }] }
  const e = Object.entries(v as Record<string, unknown>)
  return { art: 'angaben', liste: e.length ? e.map(([k, x]) => ({ name: gross(k.replace(/_/g, ' ')), wert: lesbar(x), klein: typeof x === 'object' })) : [{ name: 'Antwort', wert: 'leer' }] }
}

/** Tabelle aus Textzeilen mit " | " bzw. Markdown-Tabelle. null = keine. */
function ausTabelle(text: string): Sicht | null {
  const z = text.trim().split('\n').map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim())).filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c)))
  return z.length > 1 && z[0].length > 1 && z.every((r) => r.length === z[0].length) ? { art: 'tabelle', kopf: z[0], zeilen: z.slice(1) } : null
}

function trefferListe(out: string): { dateien: { name: string; treffer: Treffer[] }[]; anzahl: number; rest: string[] } {
  const dateien = new Map<string, Treffer[]>()
  const rest: string[] = []
  let anzahl = 0
  for (const l of out.split('\n')) {
    if (l === '--' || !l.trim()) continue
    const t = /^(.+?):(\d+): ?(.*)$/.exec(l)
    const u = t ? null : /^(.+?)-(\d+)- ?(.*)$/.exec(l)
    const m = t ?? u
    if (!m) { rest.push(l); continue }
    if (t) anzahl++
    const liste = dateien.get(m[1]) ?? []
    liste.push({ nr: Number(m[2]), text: m[3], ...(u ? { umgebung: true } : {}) })
    dateien.set(m[1], liste)
  }
  return { dateien: [...dateien].map(([name, treffer]) => ({ name, treffer })), anzahl, rest }
}

/** Gelesene Stelle: Kopf "src/a.ts (Zeilen 33-41 von 148)", Zeilen "033|text". */
function gelesen(out: string): Sicht[] {
  return out.split(/\n\n---\n\n/).flatMap((teil): Sicht[] => {
    const z = teil.split('\n')
    const k = /^(.+?) \(Zeilen? (\d+)(?:-(\d+))? von (\d+)/.exec(z[0])
    const zeilen: string[] = []
    let von = 0
    for (const l of z) {
      const m = /^\s*(\d+)\|(.*)$/.exec(l)
      if (m) { if (!zeilen.length) von = Number(m[1]); zeilen.push(m[2]) }
    }
    if (zeilen.length) return [{ art: 'zeilen', ...(k ? { datei: k[1] } : {}), von, gesamt: k ? Number(k[4]) : von + zeilen.length - 1, zeilen }]
    return teil.trim() ? [{ art: 'text', text: teil.trim() }] : []
  })
}

const nummeriert = (out: string): { titel: string; rest: string[] }[] => {
  const liste: { titel: string; rest: string[] }[] = []
  for (const l of out.split('\n')) {
    const m = /^\d+\. (.*)$/.exec(l)
    if (m) liste.push({ titel: m[1], rest: [] })
    else if (liste.length && /^\s+\S/.test(l)) liste[liste.length - 1].rest.push(l.trim())
    else if (liste.length && !l.trim()) break
  }
  return liste
}

/** Antwort des Benutzers wieder den Fragen zuordnen ("Frage 1 (Datenbank): SQLite; Sonstiges: …"). */
function frageSicht(args: Record<string, unknown>, out: string | undefined): { sicht: Sicht | null; kurz: string } {
  const fragen = parseAskQuestions(args ?? {})
  if (typeof fragen === 'string') return { sicht: null, kurz: '' }
  const antwort = out?.startsWith(ASK_ANSWER_PREFIX) ? out : ''
  const kurz: string[] = []
  const liste = fragen.map((q, i) => {
    const zeile = new RegExp(`^Frage ${i + 1} \\([^\\n]*?\\): (.*)$`, 'm').exec(antwort)?.[1] ?? ''
    const eigen = new RegExp(`(?:^|; )${ASK_OTHER_LABEL}: (.*)$`).exec(zeile)?.[1]
    const rest = eigen !== undefined ? zeile.replace(new RegExp(`(?:^|; )${ASK_OTHER_LABEL}: .*$`), '') : zeile
    const gewaehlt = q.options.map((o) => o.label).filter((l) => `, ${rest}, `.includes(`, ${l}, `))
    if (eigen) gewaehlt.push(eigen)
    if (gewaehlt.length) kurz.push(gewaehlt.join(', '))
    return { frage: q.question, optionen: [...q.options.map((o) => o.label), ...(eigen ? [eigen] : [])], gewaehlt }
  })
  return { sicht: { art: 'frage', fragen: liste }, kurz: kurz.join(' · ') }
}

// ---------------------------------------------------------------------------
// Ein Schritt
// ---------------------------------------------------------------------------
const EDITS = new Set(['write_file', 'edit_file', 'multi_edit', 'find_symbol'])

/** Alte Chats ohne gespeicherten Unterschied: Zeilenzahlen aus dem Satz des Werkzeugs, Text aus den Angaben. */
function aenderungAusText(call: SchrittDaten['call'], out: string): { ergebnis: string; sichten: Sicht[] } {
  const a = (call.arguments ?? {}) as Record<string, unknown>
  const m = /(\d+)(?: Zeilen)? entfernt, (\d+) eingef(?:ue|ü)gt/.exec(out)
  const g = /^geschrieben: .*\((\d+) Zeilen\)/m.exec(out)
  const ergebnis = m ? [Number(m[2]) ? `+${m[2]}` : '', Number(m[1]) ? `−${m[1]}` : ''].filter(Boolean).join(' ') : g ? `+${g[1]}` : ''
  const neu = (t: string, k: '+' | '-', ab: number): StepDiff['lines'] => t.replace(/\n$/, '').split('\n').slice(0, 160).map((x, i) => ({ k, t: x, n: ab + i }))
  const teile = Array.isArray(a.edits) ? a.edits as Record<string, unknown>[] : [a]
  const lines = teile.flatMap((e, i): StepDiff['lines'] => {
    const ab = Number(e.start_line) || 1
    const inhalt = e.new_content ?? e.content
    return [...(i ? [{ k: '…' as const, t: '' }] : []), ...(typeof e.old_text === 'string' && e.old_text ? neu(e.old_text, '-', ab) : []), ...(typeof inhalt === 'string' && inhalt ? neu(inhalt, '+', ab) : [])]
  })
  const sichten: Sicht[] = lines.length ? [{ art: 'diff', diffs: [{ path: String(a.path ?? ''), kind: call.name === 'write_file' ? 'created' : 'modified', added: m ? Number(m[2]) : 0, removed: m ? Number(m[1]) : 0, lines }] }] : []
  return { ergebnis, sichten }
}

/** Fehlertext ohne vorangestellten Werkzeugnamen. */
const fehlerText = (name: string, t: string): string => t.replace(new RegExp(`^${name}(?: [a-z]+)?: `), '').trim()

export function beschreibe(d: SchrittDaten): Beschreibung {
  const { call, zustand } = d
  const a = (call.arguments ?? {}) as Record<string, unknown>
  const kopf = kopfVon(call)
  const laeuft = zustand === 'laeuft'
  const roh = d.voll ?? d.aus ?? ''
  const { text: out, hinweise } = ohneHarness(roh)
  const b: Beschreibung = { kopf, verb: laeuft || zustand === 'wartet' ? kopf.ist : kopf.war, ergebnis: '', bilder: d.extra?.images ?? [], sichten: [] }
  const dazu = (s: Sicht | null | undefined): void => { if (s) b.sichten.push(s) }
  if (d.extra?.background) { // in den Hintergrund verschoben: was daraus wurde, steht im Reiter „Hintergrund“ (stand = von dort)
    const fertig = d.hintergrund?.fertig === true
    const befehl = d.extra.command ?? String(a.command ?? '')
    b.kopf = { ...kopf, symbol: 'bg', ziel: befehl.split('\n')[0]!, klein: true }
    b.verb = fertig ? 'Lief im Hintergrund' : d.hintergrund ? 'Läuft im Hintergrund' : 'In den Hintergrund verschoben'
    b.ergebnis = fertig ? d.hintergrund!.stand : ''
    const bisher = /\nBisherige Ausgabe:\n([\s\S]*)$/.exec(out)?.[1]
    dazu({ art: 'angaben', liste: [{ name: 'Befehl', wert: befehl }, { name: 'Stand', wert: d.hintergrund?.stand ?? 'Lief neben dem Auftrag weiter' }, { name: 'Wo', wert: 'Seitenfenster, Reiter Hintergrund' }] })
    if (bisher) dazu({ art: 'befehl', befehl: 'Ausgabe bis dahin', stand: '', aus: bisher })
    return b
  }
  const bekannt = hinweise.some((h) => /bereits unverändert gelesen|steht unverkürzt oben|schon gelesen/i.test(h)) && !out
  const syntax = hinweise.find((h) => /^Syntaxprüfung ROT/.test(h))
  const lsp = hinweise.find((h) => /^Sprachserver/.test(h))

  const pb = d.extra?.pruefbefehl
  if (pb && (call.name === 'propose_verify' || zustand === 'gut')) {
    const gemerkt: Sicht = { art: 'angaben', liste: [{ name: 'Befehl', wert: pb.befehl, klein: true }, { name: 'Wofür', wert: 'Damit prüft Forge jede Änderung in diesem Projekt, bevor es einen Auftrag abschließt.' }] }
    if (call.name === 'propose_verify') { // still uebernommen oder verfallen: nur das Uebernommene steht im Verlauf
      if (!pb.gemerkt) { b.still = true; return b }
      b.kopf = { ...kopf, symbol: 'mark', ziel: `\`${pb.befehl}\` prüft dieses Projekt`, klein: false }
      b.verb = 'Gemerkt'
      dazu(gemerkt)
      return b
    }
    // forge.json mit nur „verify“: Forge schreibt sie nicht, das steht auch so da
    b.verb = 'Nicht angelegt'
    b.ergebnis = pb.gemerkt ? 'Prüfbefehl gemerkt' : ''
    dazu({ art: 'text', text: pb.gemerkt ? 'Forge hat keine Datei geschrieben, sondern sich den Prüfbefehl gemerkt.' : 'Forge hat keine Datei geschrieben. Den Prüfbefehl eines Projekts wählt es selbst, und dieser lief hier noch nicht durch.' })
    if (pb.gemerkt) dazu(gemerkt)
    return b
  }

  if (call.name === 'verify') {
    kopf.ziel ||= d.extra?.command ?? ''
    const t = tests(roh)
    const k = befehlsKopf(out)
    const zeitlimit = /^VERIFY (?:ZIEL )?ZEITLIMIT/.test(roh)
    const neutral = /^VERIFY NEUTRAL/.test(roh)
    if (zustand === 'gut' && (/^VERIFY STUFEN GRÜN/.test(roh) || neutral)) b.still = true
    if (neutral) kopf.ziel ||= 'Syntax der geänderten Dateien'
    if (zustand === 'gut' && t?.rot) { b.ton = 'schlecht'; b.ergebnis = `${t.rot} rot` }
    else if (zustand === 'gut') { b.ton = 'gut'; b.ergebnis = t ? `${t.gut} grün` : 'ohne Fehler' }
    else if (zeitlimit) b.ergebnis = 'Zeitlimit erreicht'
    else if (zustand === 'fehler') { b.ton = 'schlecht'; b.ergebnis = t?.rot ? `${t.rot} rot` : k.code ? `Fehler ${k.code}` : 'Fehler' }
    if (roh) dazu({ art: 'befehl', befehl: kopf.ziel || 'Prüfung', stand: stand(zustand, k, d.ms, t?.rot), aus: prueftext(neutral ? out : k.aus) || (zustand === 'gut' ? (t ? `${t.gut} bestanden${t.rot ? `, ${t.rot} rot` : ''}` : 'Keine Ausgabe') : 'Keine Ausgabe') })
  } else if (call.name === 'run_command') {
    const k = befehlsKopf(out)
    const t = tests(k.aus)
    // Rote Tests gehen vor: hinter „| tail“ endet der Befehl selbst mit 0
    if (zustand === 'gut' && t?.rot) { b.ton = 'schlecht'; b.ergebnis = `${t.rot} rot` }
    else if (zustand === 'gut') b.ergebnis = t ? `${t.gut} grün` : 'ohne Fehler'
    else if (zustand === 'fehler') { b.ton = 'schlecht'; b.ergebnis = t?.rot ? `${t.rot} rot` : k.zeitlimit ? 'Zeitlimit erreicht' : k.code !== null ? `Fehler ${k.code}` : 'Fehler' }
    if (roh) dazu({ art: 'befehl', befehl: String(a.command ?? ''), stand: stand(zustand, k, d.ms, t?.rot), aus: k.aus || 'Keine Ausgabe' })
  } else if (call.name === 'run_background' || call.name === 'read_output' || call.name === 'stop_process') {
    const m = /^(bg\w*) \((.+)\): (.+)$/m.exec(out)
    const neu = /Neue Ausgabe:\n([\s\S]*)$/.exec(out)?.[1]
    if (m && zustand === 'gut') b.ergebnis = m[3].replace(/^läuft seit .*/, 'läuft')
    if (m || call.name === 'run_background') dazu({ art: 'befehl', befehl: m?.[2] ?? String(a.command ?? ''), stand: m?.[3] ?? '', aus: neu ?? out.split('\n').filter((l) => l !== m?.[0]).join('\n').trim() })
    else if (out) dazu({ art: 'text', text: fehlerText(call.name, out) })
    if (call.name === 'run_background' && zustand === 'gut') dazu({ art: 'angaben', liste: [{ name: 'Wo', wert: 'Seitenfenster, Reiter Hintergrund' }] })
  } else if (zustand === 'fehler' || zustand === 'abgelehnt' || zustand === 'abgebrochen') {
    // Fehler: was versucht wurde und warum es nicht ging
    if (call.name === 'ask_user') dazu(frageSicht(a, out).sicht)
    else dazu(angaben(a, ['content', 'new_content', 'old_text', 'edits']))
  } else if (d.extra?.diffs?.length && EDITS.has(call.name)) {
    const ds = d.extra.diffs
    if (call.name === 'write_file' && ds[0].kind === 'created') { kopf.war = 'Neu angelegt'; b.verb = laeuft ? 'Legt an' : 'Neu angelegt'; kopf.symbol = 'file' }
    else if (call.name === 'write_file') { b.verb = kopf.war = 'Geändert' }
    const plus = ds.reduce((s, x) => s + x.added, 0)
    const minus = ds.reduce((s, x) => s + x.removed, 0)
    b.ergebnis = [plus ? `+${plus}` : '', minus ? `−${minus}` : ''].filter(Boolean).join(' ') || 'ohne Unterschied'
    dazu({ art: 'diff', diffs: ds })
  } else if ((call.name === 'write_file' || call.name === 'edit_file' || call.name === 'multi_edit') && roh) {
    const x = aenderungAusText(call, out)
    b.ergebnis = x.ergebnis
    x.sichten.forEach(dazu)
  } else if (roh) inhalt(d, a, out, b, dazu)

  if (bekannt && zustand === 'gut') { b.ergebnis = 'schon bekannt'; b.sichten = []; dazu({ art: 'text', text: 'Diesen Inhalt hatte Forge in diesem Auftrag schon gelesen. Er steht weiter oben und wurde nicht noch einmal geladen.' }) }
  if (syntax) { b.ergebnis = 'Syntaxfehler'; b.ton = 'schlecht'; dazu({ art: 'text', ueber: 'Syntaxfehler nach der Änderung', text: syntax.replace(/^Syntaxprüfung ROT \(([^)]*)\):\n?/, '').replace(/\nBehebe das sofort[\s\S]*$/, '').trim(), schlecht: true }) }
  if (lsp) dazu({ art: 'text', ueber: 'Der Sprachserver meldet', text: lsp.replace(/^Sprachserver[^\n]*?:\s*/, '').trim() })

  // Zustand in Worten, wo kein eigenes Ergebnis steht
  if (zustand === 'wartet') b.ergebnis = 'wartet auf dich'
  else if (zustand === 'abgelehnt') { b.ergebnis = 'abgelehnt'; b.ton = undefined; dazu({ art: 'text', text: out.startsWith(ORDNER_NEIN_TEXT) ? 'Du wolltest nicht, dass Forge in diesen Ordner schaut.' : 'Du hast diesen Schritt nicht erlaubt.' }) }
  else if (zustand === 'abgebrochen') { b.ergebnis = 'abgebrochen'; b.ton = undefined; dazu({ art: 'text', text: roh.includes(STEP_ABORTED_TEXT) && roh.includes(STEP_STOPPED_TEXT) ? 'Du hast den Auftrag angehalten, während dieser Schritt lief.' : roh.includes(STEP_ABORTED_TEXT) ? 'Du hast nur diesen Schritt abgebrochen, der Auftrag lief weiter.' : 'Der Auftrag endete, bevor dieser Schritt fertig war.' }) }
  else if (zustand === 'fehler') {
    if (!b.ergebnis) { b.ergebnis = 'Fehler'; b.ton = 'schlecht' }
    if (!['verify', 'run_command', 'run_background', 'read_output', 'stop_process'].includes(call.name)) dazu({ art: 'text', text: fehlerText(call.name, out) || 'Der Schritt ist ohne Meldung fehlgeschlagen.', schlecht: true })
  } else if (laeuft) {
    b.ergebnis = ''
    b.ton = undefined
    if (!b.sichten.length) {
      dazu(call.name === 'ask_user' ? frageSicht(a, undefined).sicht : call.name === 'run_command' || call.name === 'verify' ? null : angaben(a, ['content', 'new_content', 'old_text', 'edits']))
      if (!b.sichten.length) dazu({ art: 'angaben', liste: [{ name: kopf.ist, wert: kopf.ziel || 'läuft' }, { name: 'Stand', wert: 'Läuft noch, das Ergebnis erscheint hier' }] })
    }
  }
  if (!b.sichten.length) {
    dazu(angaben(a) ?? { art: 'angaben', liste: [{ name: kopf.war, wert: kopf.ziel || 'ohne Angaben' }] })
    if (out) dazu(ausJson(out) ?? { art: 'text', text: out })
  }
  return b
}

function stand(z: Zustand, k: ReturnType<typeof befehlsKopf>, ms: number | undefined, rot = 0): string {
  const wie = z === 'gut' && rot ? mal(rot, 'Test rot', 'Tests rot') : z === 'gut' ? 'Ohne Fehler' : k.zeitlimit ? 'Zeitlimit erreicht' : z === 'abgebrochen' ? 'Abgebrochen' : k.code ? `Fehler ${k.code}` : z === 'fehler' ? 'Fehler' : ''
  return [wie, dauer(k.ms ?? ms)].filter(Boolean).join(' · ')
}
/** "VERIFY …"-Zeilen sind fuer das Modell; die Oberflaeche nennt das Pruefen beim Namen. */
const prueftext = (t: string): string => t.split('\n').filter((l) => !/^VERIFY (GRÜN|ROT|ZIEL|ZEITLIMIT|STUFEN)\b[^a-z]*$/.test(l)).map((l) => l.replace(/^VERIFY NEUTRAL:?\s*/, '').replace(/\bverify\b/g, 'Prüfung')).join('\n').trim()

/** Inhalt erfolgreicher Schritte ohne Unterschied und ohne Befehl. */
function inhalt(d: SchrittDaten, a: Record<string, unknown>, out: string, b: Beschreibung, dazu: (s: Sicht | null | undefined) => void): void {
  const name = d.call.name
  switch (name) {
    case 'read_file': {
      const s = gelesen(out)
      const n = s.reduce((x, y) => x + (y.art === 'zeilen' ? y.zeilen.length : 0), 0)
      const umriss = /\((\d+) Zeilen\) – Umriss statt Volltext/.exec(out)
      b.ergebnis = n ? mal(n, 'Zeile', 'Zeilen') : umriss ? `Umriss von ${mal(Number(umriss[1]), 'Zeile', 'Zeilen')}` : ''
      if (umriss) dazu(umrissSicht(out))
      else if (s.length === 1 && s[0].art === 'zeilen') dazu({ ...s[0], datei: undefined }) // eine Datei: sie steht schon in der Zeile
      else s.forEach(dazu)
      return
    }
    case 'outline': {
      const n = /\((\d+) Zeilen\)/.exec(out)
      b.ergebnis = n ? mal(Number(n[1]), 'Zeile', 'Zeilen') : ''
      dazu(umrissSicht(out))
      return
    }
    case 'list_files': {
      const z = out.split('\n').filter((l) => l.trim() && !l.startsWith('…') && l !== '(leer)')
      b.ergebnis = z.length ? mal(z.length, 'Eintrag', 'Einträge') : 'leer'
      dazu({ art: 'text', text: z.length ? out : 'Der Ordner ist leer.' })
      return
    }
    case 'grep': {
      const t = trefferListe(out)
      b.ergebnis = mal(t.anzahl, 'Treffer', 'Treffer')
      if (t.dateien.length) dazu({ art: 'treffer', muster: String(a.pattern ?? ''), dateien: t.dateien })
      if (t.rest.length || !t.dateien.length) dazu({ art: 'text', text: t.anzahl ? t.rest.join('\n').replace(/^… \((.*)\)$/gm, '$1') : `Nichts gefunden für „${String(a.pattern ?? '')}“.` })
      return
    }
    case 'find_symbol': {
      const t = trefferListe(out)
      b.ergebnis = a.new_name ? (/\((\d+ Stellen?)/.exec(out)?.[1] ?? '') : mal(t.anzahl, 'Fundstelle', 'Fundstellen')
      if (t.dateien.length) dazu({ art: 'treffer', muster: `\\b${String(a.name ?? '').split(/::|\./).pop()?.replace(/[^\w$~]/g, '') ?? ''}\\b`, dateien: t.dateien })
      else dazu({ art: 'text', text: out })
      return
    }
    case 'web_search': {
      const l = nummeriert(out).map((x) => ({ titel: x.titel, adresse: x.rest[0] ?? '', text: x.rest.slice(1).join(' ') }))
      b.ergebnis = mal(l.length, 'Ergebnis', 'Ergebnisse')
      if (l.length) dazu({ art: 'web', liste: l })
      const auszug = out.indexOf('--- Auszug [')
      if (auszug >= 0) dazu({ art: 'text', ueber: 'Mitgelesen', text: out.slice(auszug).replace(/^--- Auszug \[\d+\]: (.*?) ---$/gm, '$1') })
      if (!l.length) dazu({ art: 'text', text: out })
      return
    }
    case 'web_fetch': {
      const t = /^Titel: (.*)$/m.exec(out)?.[1] ?? ''
      const u = /^URL: (.*)$/m.exec(out)?.[1] ?? String(a.url ?? '')
      const text = out.slice(out.indexOf('\n\n') + 2)
      b.ergebnis = `${de(Math.max(1, Math.round(text.length / 3.5 / 100)) * 100)} Token`
      dazu({ art: 'seite', titel: t || u, adresse: u, text })
      return
    }
    case 'http_request': {
      const kopfzeilen = out.slice(0, out.indexOf('\n\n') < 0 ? undefined : out.indexOf('\n\n')).split('\n')
      const koerper = out.indexOf('\n\n') < 0 ? '' : out.slice(out.indexOf('\n\n') + 2)
      b.ergebnis = /Status: (\d+)/.exec(out)?.[1] ?? ''
      dazu({ art: 'angaben', liste: kopfzeilen.slice(1).map((l) => { const i = l.indexOf(': '); return i > 0 ? { name: l.slice(0, i) === 'Body' ? 'Antwort' : l.slice(0, i), wert: l.slice(i + 2) } : { name: 'Antwort', wert: l } }) })
      if (koerper.trim()) dazu(ausJson(koerper) ?? { art: 'text', text: koerper })
      return
    }
    case 'github_search': {
      const l = nummeriert(out)
      b.ergebnis = mal(l.length, 'Treffer', 'Treffer')
      dazu(l.length ? { art: 'web', liste: l.map((x) => { const [t, ...r] = x.titel.split(' – '); return { titel: t, adresse: r.join(' – '), text: x.rest.join('\n') } }) } : { art: 'text', text: out })
      return
    }
    case 'github_read': {
      const zeilen = out.split('\n').slice(1).filter((l) => /^\d+: /.test(l) || /^\d+:$/.test(l))
      if (zeilen.length > 1) {
        const von = Number(/^(\d+):/.exec(zeilen[0])![1])
        b.ergebnis = mal(zeilen.length, 'Zeile', 'Zeilen')
        dazu({ art: 'zeilen', von, gesamt: von + zeilen.length - 1, zeilen: zeilen.map((l) => l.replace(/^\d+: ?/, '')) })
      } else dazu({ art: 'text', text: out })
      return
    }
    case 'search_docs': {
      const re = /^\d+\. (.+?)\/(.+?):(\d+)-(\d+) \(Score ([\d,.]+)\)$/gm
      const koepfe = [...out.matchAll(re)]
      b.ergebnis = koepfe.length ? mal(koepfe.length, 'Treffer', 'Treffer') : ''
      if (koepfe.length) dazu({ art: 'web', liste: koepfe.map((m, i) => ({ titel: m[2], adresse: `${m[1]}, Zeilen ${m[3]}–${m[4]}`, doku: { quelle: m[1], von: Number(m[3]), bis: Number(m[4]) }, text: out.slice(m.index + m[0].length, koepfe[i + 1]?.index ?? out.length).trim() })) })
      else dazu({ art: 'text', text: out })
      return
    }
    case 'use_skill': {
      const t = out.replace(/^# Skill: .*\n+/, '')
      b.ergebnis = `${de(Math.max(1, Math.round(t.length / 3.5 / 10)) * 10)} Token`
      dazu({ art: 'text', text: t, md: true })
      return
    }
    case 'ask_user': {
      const f = frageSicht(a, out)
      b.ergebnis = f.kurz
      dazu(f.sicht ?? { art: 'text', text: out })
      return
    }
    case 'set_tasks': {
      const plan = Array.isArray(a.tasks) ? (a.tasks as unknown[]).map((t) => (typeof t === 'string' ? { title: t } : (t ?? {}) as { title?: unknown; status?: unknown })) : []
      const e = d.etappen
      const punkte: { text: string; stand?: RunTask['status'] }[] = e?.length ? e.map((t) => ({ text: t.title, stand: t.status })) : plan.map((t) => ({ text: String(t.title ?? ''), ...(t.status === 'done' || t.status === 'running' ? { stand: t.status as RunTask['status'] } : {}) })).filter((t) => t.text)
      const fertig = punkte.filter((p) => p.stand === 'done').length
      if (fertig || (e && e.some((t) => t.status !== 'open'))) b.ergebnis = `${fertig} von ${punkte.length} fertig`
      dazu(punkte.length ? { art: 'liste', punkte } : { art: 'text', text: out })
      return
    }
    case 'notes': {
      const t = String(a.text ?? '').trim() || out.replace(/^Notizblock \(.*?\):\n/, '')
      dazu({ art: 'text', text: t || out })
      return
    }
    case 'remember':
      dazu({ art: 'text', text: String(a.body ?? out) })
      return
    case 'propose_verify': {
      dazu(angaben(a)) // aus der Zeit vor Welle 74
      dazu({ art: 'text', text: fehlerText(name, out).replace(/\bverify\b/g, 'Prüfung') })
      return
    }
    case 'mcp': {
      const args = (a.arguments && typeof a.arguments === 'object' ? a.arguments : {}) as Record<string, unknown>
      dazu({ art: 'angaben', liste: [...(a.server ? [{ name: 'Server', wert: String(a.server) }] : []), ...Object.entries(args).map(([k, v]) => ({ name: gross(k.replace(/_/g, ' ')), wert: lesbar(v), klein: true })), ...(a.uri ? [{ name: 'Adresse', wert: String(a.uri), klein: true }] : [])] })
      const rest = out.replace(/\[MCP-Bild: [^\]]*\]\n?/g, '').trim()
      const s = rest ? ausJson(rest) ?? ausTabelle(rest) : null
      if (s?.art === 'tabelle') b.ergebnis = mal(s.zeilen.length, 'Zeile', 'Zeilen')
      if (rest) dazu(s ?? { art: 'text', text: rest, md: true })
      if (b.sichten[0]?.art === 'angaben' && !b.sichten[0].liste.length) b.sichten.shift()
      return
    }
    case 'browser_check': {
      const f = /WARNUNG \((\d+) Konsolenfehler/.exec(out)
      b.ergebnis = f ? mal(Number(f[1]), 'Fehler', 'Fehler') : b.bilder.length ? '' : 'ohne Fehler'
      if (f) b.ton = 'schlecht'
      dazu({ art: 'text', text: out.replace(/^BROWSER \w+(?: \([^)]*\))?: /, '').replace(/^Screenshot gespeichert: .*$/m, '').trim() })
      return
    }
    case 'learn_from_file': {
      const p = out.split('\n').filter((l) => l.startsWith('- '))
      b.ergebnis = p.length ? mal(p.length, 'Punkt', 'Punkte') : ''
      dazu(p.length ? { art: 'liste', punkte: p.map((l) => ({ text: l.slice(2) })) } : { art: 'text', text: out })
      return
    }
    default: {
      // Eine Art ohne eigene Darstellung: Angaben und Ergebnis, nie JSON
      dazu(angaben(a, ['content', 'new_content']))
      dazu(ausJson(out) ?? { art: 'text', text: out })
    }
  }
}

function umrissSicht(out: string): Sicht {
  const z = out.split('\n').slice(1).filter((l) => l.trim() && !/^\(?Hinweis|Datei hat \d+ Zeilen/.test(l))
  const t = z.map((l) => /^\s*(?:Zeile )?(\d+)(?:-\d+)?[:|]?\s+(.*)$/.exec(l))
  return z.length && t.filter(Boolean).length > z.length / 2
    ? { art: 'treffer', dateien: [{ name: '', treffer: t.flatMap((m) => (m ? [{ nr: Number(m[1]), text: m[2] }] : [])) }] }
    : { art: 'text', text: z.join('\n') || out }
}

/** Aenderungen an den Ordnern des Projekts, wie sie das Modell erfahren hat (core/ordner.ts ordnerNeuigkeiten): dazu, anderes Recht, weg. */
export interface OrdnerZeile { verb: 'Ordner dabei' | 'Ordner geändert' | 'Ordner entfernt'; name: string; pfad: string; recht: string }
export function ordnerZeilen(aus: string | undefined): OrdnerZeile[] {
  if (!aus?.includes('der Ordner „')) return []
  const kurz = (r: string): string => (r === 'nur lesen' ? r : 'darf ändern')
  return [...aus.matchAll(/der Ordner „([^“]+)“ (?:gehört jetzt dazu: (.+?) \((nur lesen|darf geändert werden)\), Pfade darin|\((.+?)\): (nur lesen|darf geändert werden)|\((.+?)\) gehört nicht mehr dazu)/g)].map((m): OrdnerZeile =>
    m[2] ? { verb: 'Ordner dabei', name: m[1]!, pfad: m[2], recht: kurz(m[3]!) } : m[4] ? { verb: 'Ordner geändert', name: m[1]!, pfad: m[4], recht: kurz(m[5]!) } : { verb: 'Ordner entfernt', name: m[1]!, pfad: m[6]!, recht: '' })
}

/** Zustand eines Aufrufs aus gespeicherter Ausgabe (alte Chats ohne ok-Kennzeichen inbegriffen). */
export function zustandVon(o: { aus?: string; ok?: boolean; aktiv: boolean; wartet: boolean; meta?: 'running' | 'ok' | 'error' | 'denied' }): Zustand {
  if (o.wartet) return 'wartet'
  if (o.aus === undefined) return o.meta === 'ok' ? 'gut' : o.aktiv ? 'laeuft' : 'abgebrochen'
  if (/^vom Benutzer abgelehnt/i.test(o.aus) || o.meta === 'denied' || o.aus.startsWith(ORDNER_NEIN_TEXT)) return 'abgelehnt' // auch „Nein“ in der Ordner-Frage
  // Welle 86: nachgetragenes Ergebnis nach Stopp oder Absturz - wie bisher ohne Ergebnis: „Der Auftrag endete, bevor dieser Schritt fertig war.“
  if (o.aus.includes(STEP_ABORTED_TEXT) || o.aus.startsWith(HARNESS_OFFEN_PREFIX)) return 'abgebrochen'
  if (o.ok !== undefined) return o.ok ? 'gut' : 'fehler'
  if (o.meta) return o.meta === 'error' ? 'fehler' : 'gut'
  return /^(VERIFY (?:ZIEL )?ROT|Fehler\b|Tool-Fehler|Unbekanntes Tool|Datei nicht (?:lesbar|gelesen)|Edit abgelehnt|exit [1-9]|TIMEOUT)/.test(o.aus) ? 'fehler' : 'gut'
}

/** Antwort ohne "## Fertig"-Gerippe: das Wort und die Pruefzeile stehen schon in der Endzeile. */
export function ohneFertig(content: string): string {
  return content.replace(/^##\s*Fertig[ \t]*\n*/im, '')
    .split('\n').filter((l) => !/^\s*[-*]\s*\**(?:Prüfbefehl|Geprüft|Prüfung|verify)\**\s*:/i.test(l)).join('\n')
    .replace(/^\s*[-*]\s*\**Geändert\**\s*:\s*(?:nichts|keine[^\n]*)\s*$/gim, '')
    .replace(/^\s*[-*]\s*\**Ergebnis\**\s*:\s*/gim, '\n').trim()
}


