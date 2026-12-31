// Aus den Nachrichten eines Chats werden die Stuecke des Verlaufs: eigene Nachricht, Antworttext, EINE ruhige Zeile je Block von
// Schritten (alles zwischen zwei Texten, auch Nachdenken, "Erinnert", "Gemerkt"), Bilderreihe, Endzeile. Rein, ohne Seite.
// Woerter und Darstellung je Werkzeug kommen vom PC (components/schritte), hier stehen nur die Saetze der App.
import { emojifyOutsideCode } from '../../../src/core/emoji'
import { plainFinish } from '../../../src/core/run-end'
import { kopfVon } from '../../../src/renderer/src/components/schritte/verben'
import { befehlsKopf, beschreibe, denkDauer, ohneFertig, ohneHarness, pruefungVon, zustandVon, type Zustand } from '../../../src/renderer/src/components/schritte/sicht'
import { eigenerText, zitateGueltig, type NachrichtZitate } from '../../../src/core/zitat'
import { stageCards, stageCardText } from '../../../src/core/stage-cards'
import { notizAusName } from '../../../src/core/notizen'
import { SCREENSHOT_TAG, wieAngezeigt } from '../../../src/core/prompts/harness-display'
import { schnittVon, zeileFuer } from '../../../src/core/prompts/schnitt'
import { wunschZeilen, type WunschZeile } from '../../../src/core/zwischen'
import type { IconName } from '../components/Icon'
import { exactCallKey, repeatLabel } from './loop'
import { basename } from './format'
import { kuerzungZahlen, kuerzungZeile, type Kuerzung } from '../../../src/core/kuerzung'
import { isHarnessMessage, splitUserContent, SUMMARY_TAG } from './harness'
import type { ChatImage, ChatMessage, MemoryRef, RunTask, SessionRunRecord, StepExtra, StepImage, ToolCall } from './types'

export interface Schritt {
  key: string
  art: 'werkzeug' | 'denken' | 'erinnert' | 'gemerkt' | 'zusammen' | 'hinweis'
  symbol: IconName
  /** Satz mit `Code`: "`src/a.ts` gelesen". */
  satz: string
  /** Kurzes Ergebnis fuer die zweite Zeile, soweit ohne Rechnung bekannt. */
  zeile?: string
  schlecht?: boolean
  call?: ToolCall
  zustand?: Zustand
  aus?: string
  voll?: string
  ms?: number
  extra?: StepExtra
  text?: string
  refs?: MemoryRef[]
  /** Von Forge still gemerkter Pruefbefehl (art 'gemerkt'). */
  pruefbefehl?: string
  /** So oft lief (fast) derselbe Schritt nacheinander schief: eine Zeile statt vieler. */
  mal?: number
  /** Etappen-Stand zu diesem Zeitpunkt. */
  etappen?: { title: string; status: RunTask['status'] }[]
}
export type Stueck =
  /** mitten = Forge hat sie in einem laufenden Auftrag gelesen: Der geht danach weiter, hier beginnt kein neuer. */
  | { art: 'ich'; key: string; msg: ChatMessage; index: number; text: string; dateien: string[]; bilder: ChatImage[]; zitate?: NachrichtZitate; notiz?: Notiz; mitten?: true }
  | { art: 'text'; key: string; text: string; roh: string; index: number }
  | { art: 'gruppe'; key: string; schritte: Schritt[] }
  /** Ruhige Zeile: Die Antwort darueber hoert mitten im Satz auf. */
  | { art: 'schnitt'; key: string; text: string; /** Welle 84: Forge hat sich fuer eine Nachricht selbst unterbrochen */ still?: true }
  /** Welle 84: was aus einem Wunsch von zwischendurch wurde, unter der Antwort darauf. */
  | { art: 'wunsch'; key: string; zeilen: WunschZeile[] }
  | { art: 'bilder'; key: string; bilder: StepImage[] }
  | { art: 'ende'; key: string; ende: Ende }
/** Nachricht zu einer Stelle der Webseite (am PC in der Vorschau geschrieben). sel = wo sie ist, soweit bekannt. */
export interface Notiz { nr: number; name: string; seite?: string; sel?: string }
export interface Ende { runId: string; gut: boolean; text: string; zahl?: number; plus: number; minus: number; dateien: number; gemerkt?: MemoryRef[] }

export interface Quelle {
  messages: ChatMessage[]
  records?: Record<string, SessionRunRecord>
  /** Laufender Auftrag dieses Chats. */
  laufId?: string | null
  meta?: Record<string, { status: 'running' | 'ok' | 'error' | 'denied'; output?: string; durationMs?: number; full?: string; extra?: StepExtra }>
  /** Eintraege, die der laufende Auftrag mitbekommen hat (Zeile "Erinnert"). */
  erinnert?: { refs: MemoryRef[]; tokens?: number } | null
  /** Hinweise des laufenden Auftrags (Schleifen-Bremse, Durchsicht, Dateien mit Syntaxfehler). */
  hinweise?: { text: string; warnung: boolean; mehr?: string }[]
  /** Welle 91: Zeilen zum Zusammenfassen (gespeicherte und die eigene laufende), schon sortiert - src/core/kuerzung.ts kuerzungenVon. */
  kuerzungen?: readonly Kuerzung[]
}

// ---- Saetze ------------------------------------------------------------------------------------------------------------------------
const INF: Record<string, string> = {
  Gelesen: 'lesen', Überflogen: 'überfliegen', Geschrieben: 'schreiben', Geändert: 'ändern', Ausgeführt: 'ausführen', Geprüft: 'prüfen', Beendet: 'beenden', Umbenannt: 'umbenennen',
  'Ordner angesehen': 'ansehen', 'Im Hintergrund gestartet': 'im Hintergrund starten', 'Ausgabe gelesen': 'Ausgabe lesen', 'Webseite gelesen': 'lesen', 'Webseite gespeichert': 'speichern',
  'Von GitHub gelesen': 'von GitHub lesen', 'Von GitHub geholt': 'von GitHub holen', 'Skill geladen': 'laden', Screenshot: 'Screenshot machen', 'Seite angesehen': 'ansehen'
}
const HINTEN = new Set(['Gelesen', 'Überflogen', 'Geschrieben', 'Geändert', 'Ausgeführt', 'Geprüft', 'Beendet', 'Umbenannt'])
const kurz = (t: string, n = 180): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const zitat = (ziel: string, code?: boolean): string => (code ? `\`${ziel.replace(/`/g, '´')}\`` : `„${ziel}“`)

/** Vergangenheit: "`src/a.ts` geändert", "Nach `kopf(` gesucht", "Fehlgeschlagen: `x` lesen". */
export function satzWar(call: Pick<ToolCall, 'name' | 'arguments'>, z: Zustand = 'gut'): string {
  const k = kopfVon(call)
  const ziel = kurz(k.ziel)
  const d = zitat(ziel, k.klein)
  if ((z === 'fehler' && call.name !== 'verify') || z === 'abgelehnt' || z === 'abgebrochen') {
    const vor = z === 'abgelehnt' ? 'Nicht erlaubt' : z === 'abgebrochen' ? 'Abgebrochen' : 'Fehlgeschlagen'
    const inf = INF[k.war]
    if (/gesucht$/i.test(k.war)) return `${vor}: nach ${d} suchen`
    return ziel ? (inf ? `${vor}: ${d} ${inf}` : `${vor}: ${k.war}, ${d}`) : `${vor}: ${k.war}`
  }
  if (!ziel) return k.war
  if (k.war === 'Gesucht') return `Nach ${d} gesucht`
  if (/ gesucht$/.test(k.war)) return `${k.war.replace(/ gesucht$/, '')} nach ${d} gesucht`
  if (HINTEN.has(k.war)) return `${d} ${k.war.toLowerCase()}`
  if (k.war === 'Screenshot') return `Screenshot von ${d}`
  return `${k.war}: ${k.klein ? d : ziel}`
}
/** Gegenwart: "Liest `src/a.ts`", "Führt `npm test` aus". */
export function satzIst(call: Pick<ToolCall, 'name' | 'arguments'>): string {
  const k = kopfVon(call)
  const ziel = kurz(k.ziel, 120)
  if (!ziel) return k.ist
  const d = zitat(ziel, k.klein)
  if (/^Sucht/.test(k.ist)) return `${k.ist} nach ${d}`
  const m = /^(Führt|Benennt|Sieht) (aus|um|durch)$/.exec(k.ist)
  if (m) return `${m[1]} ${d} ${m[2]}`
  return k.klein && !/ /.test(k.ist) ? `${k.ist} ${d}` : `${k.ist}: ${k.klein ? d : ziel}`
}

type Sorte = 'pen' | 'term' | 'check' | 'file' | 'search' | 'cam' | 'globe' | 'plug'
const SORTE: Record<string, Sorte> = {
  write_file: 'pen', edit_file: 'pen', multi_edit: 'pen', run_command: 'term', run_background: 'term', verify: 'check', read_file: 'file', outline: 'file', list_files: 'file', read_output: 'file',
  grep: 'search', find_symbol: 'search', search_docs: 'search', web_search: 'search', github_search: 'search', web_fetch: 'globe', save_page: 'globe', crawl_site: 'globe', github_read: 'globe', http_request: 'globe', mcp: 'plug'
}
const WORT: Record<Sorte, [string, string]> = {
  pen: ['Datei geändert', 'Dateien geändert'], term: ['Befehl', 'Befehle'], check: ['Prüfung', 'Prüfungen'], file: ['Datei gelesen', 'Dateien gelesen'], search: ['Suche', 'Suchen'],
  cam: ['Screenshot', 'Screenshots'], globe: ['Webseite gelesen', 'Webseiten gelesen'], plug: ['Werkzeug benutzt', 'Werkzeuge benutzt']
}
const FOLGE: Sorte[] = ['pen', 'term', 'check', 'file', 'search', 'cam', 'globe', 'plug']

/** Der eine Satz einer Gruppe: hoechstens zwei Arten, dahinter wie viele fehlschlugen. Was du nicht erlaubt hast, zaehlt weder als getan noch
 *  als Fehler. */
export function gruppenSatz(g: Schritt[]): { text: string; symbol: IconName; schlecht: number } {
  const zahl = new Map<Sorte, number>()
  const dateien = new Set<string>()
  let schlecht = 0
  const nein = g.filter((s) => s.zustand === 'abgelehnt')
  const neinZahl = nein.reduce((n, s) => n + (s.mal ?? 1), 0)
  if (neinZahl && nein.length === g.filter((s) => s.call).length) return { text: nein.length === 1 ? nein[0]!.satz : `${neinZahl} Schritte nicht erlaubt`, symbol: nein[0]!.symbol, schlecht: 0 }
  for (const s of g) {
    if (s.zustand === 'abgelehnt') continue
    if (s.schlecht) schlecht += s.mal ?? 1
    const bilder = s.extra?.images?.length ?? 0
    const sorte: Sorte | undefined = !s.call ? (s.symbol === 'cam' && bilder ? 'cam' : undefined) : s.call.name === 'browser_check' ? 'cam' : SORTE[s.call.name]
    if (!sorte) continue
    if (sorte === 'pen') { const p = String(s.call!.arguments?.['path'] ?? s.key).replace(/\\/g, '/').toLowerCase(); if (dateien.has(p)) continue; dateien.add(p) }
    zahl.set(sorte, (zahl.get(sorte) ?? 0) + (sorte === 'cam' ? Math.max(1, bilder) : s.mal ?? 1))
  }
  const da = FOLGE.filter((k) => zahl.has(k))
  const teile = da.slice(0, 2).map((k) => `${zahl.get(k)} ${WORT[k][zahl.get(k)! > 1 ? 1 : 0]}`)
  if (teile.length === 1 && da[0] === 'term') teile[0] += ' ausgeführt'
  const sonst = g.find((s) => s.call && s.zustand !== 'abgelehnt') ?? g.find((s) => s.art === 'gemerkt') ?? g.find((s) => s.art === 'zusammen') ?? g.find((s) => s.art === 'denken') ?? g[0]
  const text = teile.join(', ') || (sonst?.art === 'denken' ? 'Nachgedacht' : sonst?.art === 'erinnert' ? 'Erinnert' : sonst ? sonst.satz : 'Nachgedacht')
  const dazu = [schlecht && teile.length ? `${schlecht} fehlgeschlagen` : '', neinZahl ? `${neinZahl} nicht erlaubt` : ''].filter(Boolean).join(', ')
  return { text: dazu ? `${text} (${dazu})` : text, symbol: (da[0] ?? sonst?.symbol ?? 'think') as IconName, schlecht }
}

/** Zweite Zeile eines Schritts im Fenster ("148 Zeilen", "+14 −8", "49 grün, 3,1 Sekunden"). Rechnet erst, wenn das Fenster offen ist. */
export function schrittErgebnis(s: Schritt): { text: string; ton?: 'gut' | 'schlecht' } {
  if (!s.call || s.zustand === undefined) return { text: s.zeile ?? '' }
  if (s.mal) return { text: repeatLabel(s.mal, s.call.name), ton: 'schlecht' }
  const b = beschreibe({ call: s.call, zustand: s.zustand, aus: s.aus, voll: s.voll, ms: s.ms, extra: s.extra })
  if (s.zustand === 'fehler' && s.call.name !== 'verify' && s.aus) {
    const { aus } = befehlsKopf(ohneHarness(s.aus).text)
    const erste = aus.split('\n').map((l) => l.trim()).find((l) => l && !/^(exit \d+|Fehler:?)$/i.test(l))
    return { text: b.ergebnis || kurz(erste ?? '', 140), ton: 'schlecht' }
  }
  const n = s.extra?.images?.length ?? 0
  return { text: b.ergebnis || (n ? `${n} ${n === 1 ? 'Bild' : 'Bilder'}` : ''), ton: b.ton }
}

// ---- Verlauf -----------------------------------------------------------------------------------------------------------------------
const AENDERT = new Set(['write_file', 'edit_file', 'multi_edit'])
const ARBEIT = new Set([...AENDERT, 'verify'])

function schrittVon(c: ToolCall, erg: ChatMessage | undefined, meta: NonNullable<Quelle['meta']>[string] | undefined, aktiv: boolean): Schritt | null {
  const aus = erg?.content ?? meta?.output
  const z = zustandVon({ aus, ok: erg?.ok, aktiv, wartet: false, meta: meta?.status })
  const extra = erg?.extra ?? meta?.extra
  if ((c.name === 'verify' || c.name === 'propose_verify') && (aus || z === 'laeuft') && (z === 'laeuft' ? c.name === 'propose_verify' : beschreibe({ call: c, zustand: z, aus, extra }).still)) return null
  // Still gemerkter Pruefbefehl: dieselbe Zeile wie am PC
  if (c.name === 'propose_verify' && extra?.pruefbefehl?.gemerkt) return { key: c.id, art: 'gemerkt', symbol: 'mark', satz: `Gemerkt: \`${extra.pruefbefehl.befehl}\` prüft dieses Projekt`, pruefbefehl: extra.pruefbefehl.befehl }
  return { key: c.id, art: 'werkzeug', symbol: kopfVon(c).symbol as IconName, satz: z === 'laeuft' ? satzIst(c) : satzSchritt(c, z, extra), schlecht: z === 'fehler' || z === 'abgelehnt', call: c, zustand: z, aus, voll: meta?.full, ms: erg?.ms ?? meta?.durationMs, extra }
}
/** Was erst das Ergebnis verraet: der Pruefbefehl und mehrere Bilder. */
function satzSchritt(c: ToolCall, z: Zustand, extra: StepExtra | undefined): string {
  if (c.name === 'verify' && extra?.command && !String(c.arguments?.['target'] ?? '')) return `${zitat(kurz(extra.command.split('\n')[0]!), true)} geprüft`
  const s = satzWar(c, z)
  return (extra?.images?.length ?? 0) > 1 ? s.replace(/^Screenshot von/, 'Screenshots von') : s
}
export const erinnertSchritt = (key: string, refs: MemoryRef[], tokens?: number): Schritt => ({
  key, art: 'erinnert', symbol: 'mark', satz: `Erinnert: ${refs[0]!.title}`, refs, zeile: `${refs.length} ${refs.length === 1 ? 'Eintrag' : 'Einträge'}${tokens ? `, ${tokens.toLocaleString('de-DE')} Token` : ''}`
})
const endText = (r: SessionRunRecord | undefined, pr: { text: string; gut: boolean } | null, n: number): Pick<Ende, 'text' | 'gut' | 'zahl'> => {
  if (r?.status === 'aborted') return { text: 'Angehalten', gut: false }
  if (r?.status === 'error') return { text: 'Mit einem Fehler beendet', gut: false }
  if (r?.status === 'incomplete') return { text: 'Nicht ganz fertig geworden', gut: false }
  if (pr) { const m = /^(\d+) (.*)$/.exec(pr.text); return m ? { zahl: Number(m[1]), text: m[2]!, gut: pr.gut } : { text: pr.text, gut: pr.gut } }
  return { zahl: n, text: n === 1 ? 'Datei geändert' : 'Dateien geändert', gut: true }
}

/** Gehoert die Nachricht zu einer Notiz auf der Webseite? Der Anhang nennt Seite und Stelle (src/core/notizen.ts notizAngaben). */
function notizVon(dateien: readonly string[], anhaenge: readonly { name: string; body: string }[]): Notiz | undefined {
  for (const d of [...dateien, ...anhaenge.map((a) => a.name)]) {
    const n = notizAusName(basename(d))
    if (!n) continue
    const t = anhaenge.find((a) => notizAusName(a.name)?.id === n.id)?.body ?? ''
    const seite = /^Seite: (.+?)(?: \(.*\))?$/m.exec(t)?.[1], sel = /^\| Selektor: (.+)$/m.exec(t)?.[1]
    return { nr: n.id, name: n.n, ...(seite ? { seite } : {}), ...(sel ? { sel } : {}) }
  }
  return undefined
}

/** Eigene Nachricht als Stueck: im Verlauf und, solange Forge sie noch nicht gelesen hat, am Ende des Chats (Welle 84). */
export function eigenes(m: ChatMessage, i: number, key = `u${i}`): Extract<Stueck, { art: 'ich' }> {
  const p = splitUserContent(m.content)
  const zitate = zitateGueltig(p.text, m.zitate) ? m.zitate : undefined // stehen als Block darueber
  const eigen = eigenerText(p.text, zitate)
  const dateien = m.attachments?.length ? m.attachments : p.attachments.map((a) => a.name)
  const notiz = notizVon(dateien, p.attachments)
  return {
    // Der Ausschnitt an einer Notiz ist nur fuer das Modell; ein eigenes Bild gehoert zur Nachricht
    art: 'ich', ...(zitate ? { zitate } : {}), ...(notiz ? { notiz } : {}), key, msg: m, index: i, bilder: (m.images ?? []).filter((b) => !notiz || !/^Ausschnitt \d+\./.test(b.name)), dateien: dateien.filter((d) => !notizAusName(basename(d))),
    text: emojifyOutsideCode(m.images?.length ? eigen.replace(/\n*\[Bild: [^\]\n]* – beim Komprimieren entfernt\]/g, '') : eigen)
  }
}

export function stuecke(q: Quelle): Stueck[] {
  const raus: Stueck[] = []
  const ergebnisse = new Map<string, ChatMessage>()
  for (const m of q.messages) if (m.role === 'tool' && m.toolCallId) ergebnisse.set(m.toolCallId, m)
  let gruppe: Schritt[] = []
  let gruppenKey = ''
  let runId: string | undefined
  let lauf: { name: string; aus?: string; ok?: boolean; pfad?: string; extra?: StepExtra }[] = []
  const karten = new Map<number, Schritt[]>()
  for (const c of stageCards(q.messages)) karten.set(c.at, [...(karten.get(c.at) ?? []), { key: c.key, art: 'hinweis', symbol: 'list', satz: stageCardText(c), schlecht: !c.ok, etappen: c.tasks }])
  const dazu = (key: string, s: Schritt): void => {
    if (!gruppe.length) gruppenKey = key
    // Genau derselbe Schritt immer wieder rot: eine Zeile mit der Zahl dahinter
    const v = gruppe[gruppe.length - 1]
    if (v?.call && s.call && v.schlecht && s.schlecht && exactCallKey(v.call.name, v.call.arguments) === exactCallKey(s.call.name, s.call.arguments)) { gruppe[gruppe.length - 1] = { ...s, key: v.key, mal: (v.mal ?? 1) + 1 }; return }
    gruppe.push(s)
  }
  const gruppeZu = (): void => {
    if (!gruppe.length) return
    raus.push({ art: 'gruppe', key: `g${gruppenKey}`, schritte: gruppe })
    const bilder = gruppe.flatMap((s) => s.extra?.images ?? [])
    if (bilder.length) raus.push({ art: 'bilder', key: `b${gruppenKey}`, bilder })
    gruppe = []
  }
  const laufZu = (key: string, letzter: boolean): void => {
    gruppeZu()
    if (letzter && q.laufId) return // arbeitet noch
    const r = runId ? q.records?.[runId] : undefined
    const dateien = new Set(lauf.filter((s) => AENDERT.has(s.name) && s.ok !== false).map((s) => (s.pfad ?? '').replace(/\\/g, '/').toLowerCase()))
    const pr = pruefungVon(lauf)
    let plus = r?.added ?? 0, minus = r?.removed ?? 0
    if (!r) for (const s of lauf) for (const d of s.extra?.diffs ?? []) { plus += d.added; minus += d.removed }
    if (runId && (dateien.size || pr || (r && r.status !== 'success' && lauf.length) || r?.learned?.length)) {
      const arbeit = !!(dateien.size || pr || (r && r.status !== 'success'))
      if (r?.learned?.length) for (const m of r.learned) raus.push({ art: 'gruppe', key: `m${key}-${m.id}`, schritte: [{ key: m.id, art: 'gemerkt', symbol: 'mark', satz: `Gemerkt: ${m.title}`, refs: [m] }] })
      if (arbeit) raus.push({ art: 'ende', key: `e${key}`, ende: { runId, ...endText(r, pr, dateien.size), plus, minus, dateien: dateien.size } })
    }
    // Nach „Anhalten“ sagt es die letzte Zeile des Auftrags; gibt es keine (reine Antwort), steht es ruhig darunter
    if (gestoppt && !(r?.status === 'aborted' && raus[raus.length - 1]?.art === 'ende')) raus.push({ art: 'schnitt', key: `x${key}`, text: 'Angehalten' })
    gestoppt = false
    lauf = []
  }
  let gestoppt = false
  let start = -1
  const nachricht = (roh: ChatMessage, i: number): void => {
    const m = wieAngezeigt(roh)
    if (m.hidden) return // versteckte Titel-Nachfrage
    if (m.role === 'user') {
      if (m.images?.length && m.content.startsWith(SCREENSHOT_TAG)) { // vom Benutzer am PC aus der Vorschau in den Chat gelegt
        const r = runId ? q.records?.[runId] : undefined
        if (start >= 0 && r && !(runId === q.laufId) && r.endedAt <= m.createdAt) { laufZu(`${start}`, false); start = -1; runId = undefined }
        const wo = m.content.slice(SCREENSHOT_TAG.length).trim()
        dazu(`s${i}`, { key: `s${i}`, art: 'hinweis', symbol: 'cam', satz: wo ? `Screenshot von ${zitat(kurz(wo), true)}` : 'Screenshot', zeile: 'Von dir in den Chat gelegt', extra: { images: m.images.map((b) => ({ name: b.name, file: b.file, ...(b.w && b.h ? { w: b.w, h: b.h } : {}) })) } })
        return
      }
      if (isHarnessMessage(m)) return
      // Wie am PC: Eine Nachricht ohne eigene Lauf-Nummer gehoert zum Auftrag davor, er las sie zwischendurch. Gerade abgeschickt hat sie
      // auch noch keine, traegt aber schon einen Zustellstatus. War der Auftrag da schon zu Ende, gehoert sie nicht dazu („update forge“ speichert
      // der PC ganz ohne beides).
      const war = runId && runId !== q.laufId ? q.records?.[runId] : undefined
      const mitten = !!runId && (m.runId ? m.runId === runId : !m.delivery && !(war && war.endedAt < m.createdAt))
      if (mitten) gruppeZu()
      else {
        if (start >= 0) laufZu(`${start}`, false); else gruppeZu()
        start = i
        runId = m.runId
      }
      if (m.content.startsWith(SUMMARY_TAG)) { dazu(`z${i}`, { key: `z${i}`, art: 'zusammen', symbol: 'pack', satz: 'Verlauf zusammengefasst', text: m.content.slice(SUMMARY_TAG.length).trim() }); return }
      raus.push({ ...eigenes(m, i), ...(mitten ? { mitten } : {}) })
      if (mitten) return // „Erinnert“ steht schon am Anfang des Auftrags
      const r = runId ? q.records?.[runId] : undefined
      const e = runId && runId === q.laufId ? q.erinnert : null
      const refs = r?.applied?.length ? r.applied : e?.refs
      if (refs?.length) dazu(`k${i}`, erinnertSchritt(`k${i}`, refs, r?.appliedTokens ?? e?.tokens))
      return
    }
    if (m.role !== 'assistant') return
    if (m.extra?.compressed) { const c = m.extra.compressed; dazu(`c${i}`, { key: `c${i}`, art: 'zusammen', symbol: 'pack', satz: 'Verlauf zusammengefasst', zeile: kuerzungZahlen(c.before, c.after), text: c.text }) }
    if (m.reasoning?.trim()) dazu(`r${i}`, { key: `r${i}`, art: 'denken', symbol: 'think', satz: 'Nachgedacht', zeile: denkDauer(m.ms), text: m.reasoning.trim() })
    if (m.content.trim()) {
      const gearbeitet = lauf.some((s) => ARBEIT.has(s.name)) || !!m.toolCalls?.some((c) => ARBEIT.has(c.name))
      const text = ohneFertig(plainFinish(m.content, gearbeitet) ?? m.content).replace(/^(?:[✅✔🎉]\uFE0F?\s*)+\n/u, '').trim()
      if (text) { gruppeZu(); raus.push({ art: 'text', key: `t${i}`, text, roh: m.content, index: i }) }
    }
    // Welle 84: der Wunsch steht direkt unter der Antwort; schreibt das Modell nur die Zeile dafuer, steht sie allein da
    const wuensche = wunschZeilen(m, q.laufId)
    if (wuensche.length) { gruppeZu(); raus.push({ art: 'wunsch', key: `w${i}`, zeilen: wuensche }) }
    const schnitt = schnittVon(roh)
    if (schnitt === 'stopp') gestoppt = true
    else if (schnitt) { gruppeZu(); raus.push({ art: 'schnitt', key: `x${i}`, text: zeileFuer(schnitt), ...(m.zwischen?.still ? { still: true } : {}) }) }
    for (const c of m.toolCalls ?? []) {
      const erg = ergebnisse.get(c.id)
      const s = schrittVon(c, erg, q.meta?.[c.id], !!q.laufId)
      lauf.push({ name: c.name, aus: erg?.content, ok: erg?.ok, pfad: String(c.arguments?.['path'] ?? ''), extra: erg?.extra })
      if (s && s.zustand !== 'laeuft') dazu(c.id, s)
    }
  }
  q.messages.forEach((m, i) => { nachricht(m, i); for (const k of karten.get(i) ?? []) dazu(k.key, k) })
  if (q.laufId) (q.hinweise ?? []).forEach((h, i) => dazu(`h${i}`, { key: `h${i}`, art: 'hinweis', symbol: h.warnung ? 'warn' : 'info', satz: h.text, text: h.mehr }))
  if (start >= 0 || gruppe.length) laufZu(`${start}`, true)
  // Welle 91: Zeile zum Zusammenfassen - vor der ersten eigenen Nachricht, die nach dem Befehl kam, sonst am Ende des Chats. Der ganze Satz
  // („Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer“) steht in der Zeile selbst; angetippt zeigt sie die Zusammenfassung.
  for (const k of q.kuerzungen ?? []) {
    const z = kuerzungZeile(k)
    const st: Stueck = { art: 'gruppe', key: `kz-${k.id}`, schritte: [{ key: `kz-${k.id}`, art: 'zusammen', symbol: k.stand === 'fehler' ? 'warn' : 'pack', satz: k.stand === 'laeuft' ? `${z.verb} …` : z.satz, ...(k.stand === 'fehler' ? { schlecht: true } : {}), ...(k.text ? { text: k.text } : {}) }] }
    const i = raus.findIndex((x) => x.art === 'ich' && x.index >= k.nach)
    if (i < 0) raus.push(st); else raus.splice(i, 0, st)
  }
  return raus
}

/** roh = der Befehl oder Pfad, den das Modell gerade noch schreibt (es gibt den Aufruf noch nicht). */
export interface Gerade { text: string; call?: ToolCall; roh?: string }
/** Hier beginnt ein Auftrag (nicht: eine Nachricht, die er zwischendurch gelesen hat). */
const beginnt = (s: Stueck): boolean => s.art === 'ich' && !s.mitten
/** Letztes Stueck des Auftrags runId (dahinter steht der Bericht der unabhaengigen Pruefung); null = Auftrag nicht (mehr) im Verlauf. */
export function endeVon(l: readonly Stueck[], runId: string | undefined): string | null {
  const i = runId ? l.findIndex((s) => s.art === 'ich' && s.msg.runId === runId) : -1
  if (i < 0) return null
  let e = i
  while (l[e + 1] && !beginnt(l[e + 1]!)) e++
  return l[e]!.key
}

type Antworttext = Extract<Stueck, { art: 'text' }>
/** Antwort, zu der eine Schrittgruppe gehoert: der Text direkt danach, sonst der letzte Text desselben Auftrags („Antwort kopieren“). */
export function antwortZu(l: readonly Stueck[], gruppe: string): Antworttext | null {
  const i = l.findIndex((s) => s.key === gruppe)
  if (i < 0) return null
  for (let k = i + 1; k < l.length && !beginnt(l[k]!); k++) if (l[k]!.art === 'text') return l[k] as Antworttext
  for (let k = i - 1; k >= 0 && !beginnt(l[k]!); k--) if (l[k]!.art === 'text') return l[k] as Antworttext
  return null
}
/** Die Antwort jedes Auftrags (sein letzter Text), neueste zuerst. */
export function antworten(l: readonly Stueck[]): Antworttext[] {
  const raus: Antworttext[] = []
  let da = false
  for (let i = l.length - 1; i >= 0; i--) {
    const s = l[i]!
    if (beginnt(s)) da = false
    else if (s.art === 'text' && !da) { raus.push(s); da = true }
  }
  return raus
}

/** Was gerade passiert, als ein Satz ("Führt `npm test` aus"). null = es laeuft Antworttext. */
export function geradeSatz(o: {
  messages: ChatMessage[]; laeuft: Record<string, { status: string }>; liveStep: { name: string; path?: string } | null; liveContent: boolean; liveReasoning: boolean
  warten?: string; frage?: boolean; erlaubnis?: boolean; wartetAufLauf?: boolean
}): Gerade | null {
  if (o.erlaubnis) return { text: 'Wartet auf deine Erlaubnis' }
  if (o.frage) return { text: 'Wartet auf deine Antwort' }
  for (let i = o.messages.length - 1; i >= 0 && i > o.messages.length - 40; i--) {
    const m = o.messages[i]!
    if (m.hidden) continue
    if (m.role === 'user') break
    if (m.role !== 'assistant') continue
    const offen = m.toolCalls?.find((c) => o.laeuft[c.id]?.status === 'running' && !o.messages.some((x, k) => k > i && x.toolCallId === c.id))
    if (offen) return { text: satzIst(offen), call: offen }
    break
  }
  if (o.liveStep) return { text: satzIst({ name: o.liveStep.name, arguments: pfadAls(o.liveStep) }), ...(o.liveStep.path ? { roh: o.liveStep.path } : {}) }
  if (o.liveContent) return null
  if (o.warten) return { text: o.warten }
  return { text: o.wartetAufLauf ? 'Wartet, bis der PC frei ist' : 'Denkt nach' }
}
const pfadAls = (s: { name: string; path?: string }): Record<string, unknown> => {
  if (!s.path) return {}
  const k = s.name === 'run_command' || s.name === 'run_background' ? 'command' : s.name === 'grep' ? 'pattern' : s.name === 'web_search' || s.name === 'search_docs' ? 'query' : s.name === 'web_fetch' ? 'url' : s.name === 'verify' ? 'target' : s.name === 'remember' ? 'title' : 'path'
  return { [k]: s.path }
}
