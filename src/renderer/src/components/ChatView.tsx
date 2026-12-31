import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { kuerzungenJeItem, kuerzungenVon, type Kuerzung } from '../../../core/kuerzung'
import type { ChatMessage } from '../../../preload/api'
import { HARNESS_VERIFY_ID, type ContextStats, type MemoryRef, type StepExtra } from '../../../core/types'
import { cacheLine, nochEinmal, pendingLine, warumGelesen } from '../lib/cache'
import { tausend } from '../lib/tausend'
import { liestEin, marksSummary, ownClock, waitKurz, waitText, type WaitMark } from '../lib/waitphases'
import { haeltAuf, wartetAuf } from '../lib/warteschlange'
import { offenerSchritt } from '../lib/offener-schritt'
import { isHarnessMessage, isLocalNotice, splitUserContent, wieAngezeigt, LOCAL_NOTICE_TAG } from '../../../core/prompts/harness-display'
import { useStore, clearJump, editFailed, openSession, toast, type WaitProgress } from '../state/store'
import { LoopNotes } from './TaskList'
import { useOrdnerNeu } from '../state/ordner'
import { BenutzerBilder, Endzeile, ErinnertZeile, EtappenZeile, GemerktZeile, HookZeilen, Nachgedacht, ohneFertig, OrdnerZeilen, pruefungVon, Schritte, SyntaxZeilen, ZusammengefasstZeile, KuerzungZeile, type Pruefung } from './schritte'
import { LiveAntwort, LiveArbeit, auswahlUebernehmen } from './LiveAntwort'
import { Halt } from '../lib/halt'
import { useSekunden } from '../lib/takt'
import Markdown, { copyText } from './Markdown'
import { emojifyOutsideCode } from '../../../core/emoji'
import { HighlightedText } from './Highlight'
import { ExactPre } from './ExactText'
import Welcome from './Welcome'
import PrueferCard, { isPrueferNotice, isStalePrueferNotice } from './PrueferCard'
import { animOn } from '../lib/anim'
import JumpToEnd, { newSinceBottom } from './JumpToEnd'
import { AttachmentChips } from './Composer'
import type { ToolCall } from '../../../preload/api'
import type { ToolMeta } from '../state/store'
import ZitatBlock from './zitat/Block'
import { eigenerText, zitateGueltig } from '../../../core/zitat'
// Welle 7 (CORE-C): Bearbeiten/Kopieren/Neu generieren, Diff in der Berechtigungskarte, Aenderungen eines Laufs
import { plainFinish } from '../../../core/run-end'
import { UserActions, AssistantActions, EditBox, editTarget, regenerateTarget, forkAndSend, RewindBox, DeliveryStatus, RunEditBox, runEditFrom } from './MessageActions'
import { stageCards, stageCardsByEntry } from '../../../core/stage-cards'
import { Chevron, Icon } from './ui/Icon'
import { schnittVon, type Schnitt as SchnittArt } from '../../../core/prompts/schnitt'
import { Schnitt } from './schritte/Schnitt'
import { Wunschzeilen } from './schritte/Wunsch'
import { useWartendeBlasen, VorleseZeile, WartendeBlasen } from './WartendeBlasen'
import { istScreenshot, NotizKarte, notizVon, ScreenshotZeile } from './vorschau/NotizKarte'

/**
 * Pruefung Welle 14 Teil 3: Index der Treffer-Nachricht in der ANGEZEIGTEN Unterhaltung. Der Treffer stammt aus dem gespeicherten
 * Verlauf; lokale Hinweiszeilen (nicht gespeichert) verschieben die Indizes - dann ueber createdAt + Rolle die naechstgelegene suchen.
 */
export function resolveJumpIndex(messages: Pick<ChatMessage, 'role' | 'createdAt'>[], messageIndex: number, createdAt?: number): number {
  if (!createdAt || messages[messageIndex]?.createdAt === createdAt) return messageIndex
  let best = -1
  messages.forEach((m, i) => {
    if (m.createdAt === createdAt && (m.role === 'user' || m.role === 'assistant') && (best < 0 || Math.abs(i - messageIndex) < Math.abs(best - messageIndex))) best = i
  })
  return best >= 0 ? best : messageIndex
}

/** Welle 14 Teil 3: Position (Index in session.messages) des Eintrags, der die Nachricht enthaelt (Schrittgruppen fassen zusammen). */
export function jumpItemIndex(itemIndices: number[], target: number): number | null {
  let best: number | null = null
  for (const i of itemIndices) if (i <= target && (best === null || i > best)) best = i
  return best
}

/** Nutzer-Nachricht mit Anhaengen: Bilder klein, Chips der Dateinamen, der Rohtext der Anhaenge bleibt eingeklappt.
 *  wartet (Welle 84): noch nicht im Verlauf, der Rohtext fehlt noch - seine Zeile steht schon da, damit die Blase gleich hoch bleibt. */
function UserBubble({ msg, wartet = false }: { msg: ChatMessage; wartet?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  // Erkannte Stichwoerter (Chips) und der Harness-Block sind standardmaessig unsichtbar (Einstellungen → Stichwörter)
  const showChips = useStore((s) => s.settings.ui?.showDirectiveChips === true)
  const showHarness = useStore((s) => s.settings.ui?.showHarnessMessages === true)
  const parts = splitUserContent(msg.content)
  const notiz = notizVon(msg)
  if (notiz) return <NotizKarte msg={msg} notiz={notiz} />
  // Welle 31: Platzhalter der Kompression nicht anzeigen - das Bild selbst steht weiter darunter
  // Emoji-Kurzcodes (:joy:) als Emoji zeigen - auch in aelteren Nachrichten; Code (`…`, ```) bleibt unveraendert
  // Welle 74: Zitate stehen als Block darueber, ihre Bilder gehoeren zu ihnen
  const zitate = zitateGueltig(parts.text, msg.zitate) ? msg.zitate : undefined
  const eigen = eigenerText(parts.text, zitate)
  const text = emojifyOutsideCode(msg.images?.length ? eigen.replace(/\n*\[Bild: [^\]\n]* – beim Komprimieren entfernt\]/g, '') : eigen)
  const blocks = parts.attachments
  const amZitat = new Set(zitate?.liste.flatMap((z) => z.bilder ?? []))
  const uebrige = msg.images?.filter((b) => !amZitat.has(b.file))
  const pics = uebrige?.length ? (
    <BenutzerBilder bilder={uebrige} />
  ) : null
  const vorweg = zitate ? <ZitatBlock zitate={zitate} allein={!text.trim()} /> : null
  const names = msg.attachments?.length ? msg.attachments : blocks.map((b) => b.name.replace(/\s*\(gekürzt auf \d+ Zeichen\)$/, ''))
  const chips = showChips && msg.directives?.length ? <div className="directive-chips" title="Von Forge erkannte Stichwörter in deiner Nachricht (siehe /stichwörter). Ausblenden: Einstellungen → Verhalten → Stichwörter.">{msg.directives.map((d, i) => <span key={i} className="directive-chip">{d}</span>)}</div> : null
  const harness = showHarness && parts.harness.length ? <div className="harness-inline muted small" title="Unsichtbarer Hinweis von Forge an das Modell (Einstellungen → Verhalten → Stichwörter anzeigen)">{parts.harness.join('\n\n')}</div> : null
  if (names.length === 0 && blocks.length === 0) return <div className="bubble">{vorweg}<HighlightedText text={text} />{pics}{chips}{harness}</div>
  const chars = blocks.reduce((a, b) => a + b.body.length, 0)
  return (
    <div className="bubble with-attach">
      {vorweg}
      <HighlightedText text={text} />
      {pics}
      <AttachmentChips paths={names} />
      {chips}
      {harness}
      {wartet && blocks.length === 0 && <div className="attach-raw"><div className="reasoning-head attach-toggle"><span className="leer"><Chevron open={false} /></span>{names.length === 1 ? 'Anhang' : `${names.length} Anhänge`}</div></div>}
      {blocks.length > 0 && (
        <div className="attach-raw">
          <button type="button" className="reasoning-head attach-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <Chevron open={open} />
            {blocks.length === 1 ? 'Anhang' : `${blocks.length} Anhänge`} · {chars.toLocaleString('de-DE')} Zeichen {open ? 'ausblenden' : 'anzeigen'}
          </button>
          {open && blocks.map((b, i) => (
            <div key={i} className="attach-block">
              <div className="attach-block-name mono">{b.name}</div>
              <ExactPre text={b.body} limit={4000} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const wartendeBlase = (m: ChatMessage): React.JSX.Element => <UserBubble msg={m} wartet />

const KEINE_KUERZUNG = new Map<number, Kuerzung[]>()

interface Item {
  key: string
  index: number // Position der (ersten) Nachricht in session.messages (fuer Abzweig/Bearbeiten)
  msg: ChatMessage
  toolOutputs: Record<string, string> // callId -> output
  toolOk: Record<string, boolean> // callId -> ok (aus der Tool-Nachricht)
  toolExtra: Record<string, { extra?: StepExtra; ms?: number }> // Welle 74: callId -> Unterschied, Bilder, Dauer
  // Zwischenschritte: Nachdenken/Text eines zusammengefassten Tool-Zugs, vor dem Schritt mit dieser callId angezeigt
  notes: Record<string, StepNote>
  // Welle 47: Ziel von „Neu generieren" (vorab berechnet, damit die Zeile nicht den ganzen Verlauf braucht)
  regen: ReturnType<typeof regenerateTarget>
  worked?: boolean // Welle 73: seit der letzten Nachricht des Benutzers wurde etwas geändert oder geprüft
  schnitt?: SchnittArt // hoert mitten im Satz auf
}
export interface StepNote { reasoning?: string; text?: string; ms?: number; compressed?: StepExtra['compressed'] }

// Assistant-Nachrichten mit Tool-Calls und die zugehoerigen tool-Nachrichten zusammenfassen.
/** Werkzeuge, nach denen ein Abschluss etwas zu melden hat. */
const WORK_TOOLS = new Set(['write_file', 'edit_file', 'multi_edit', 'verify'])
export function buildItems(messages: ChatMessage[], showHarness = false): Item[] {
  const items: Item[] = []
  const byCall = new Map<string, string>()
  const okByCall = new Map<string, boolean>()
  const extraByCall = new Map<string, { extra?: StepExtra; ms?: number }>()
  for (const m of messages) if (m.role === 'tool' && m.toolCallId) { byCall.set(m.toolCallId, m.content); if (typeof m.ok === 'boolean') okByCall.set(m.toolCallId, m.ok); if (m.extra || m.ms !== undefined) extraByCall.set(m.toolCallId, { extra: m.extra, ms: m.ms }) }
  let worked = false
  messages.forEach((roh, i) => {
    const m = wieAngezeigt(roh)
    if (m.role === 'tool' || m.role === 'system' || m.hidden) return // hidden: versteckte Titel-Nachfrage
    if (m.role === 'user' && !isHarnessMessage(m) && !isLocalNotice(m)) worked = false
    if (m.toolCalls?.some((c) => WORK_TOOLS.has(c.name))) worked = true
    // Reine Harness-Nachrichten (Kontext, Waechter, Ablehnungen) sind fuer das Modell - standardmaessig unsichtbar
    if (isHarnessMessage(m)) {
      if (istScreenshot(m) || showHarness) items.push({ key: `h${i}`, index: i, msg: m, toolOutputs: {}, toolOk: {}, toolExtra: {}, notes: {}, regen: null })
      return
    }
    if (isLocalNotice(m)) {
      items.push({ key: `n${i}`, index: i, msg: m, toolOutputs: {}, toolOk: {}, toolExtra: {}, notes: {}, regen: null }); return
    }
    const toolOutputs: Record<string, string> = {}
    const toolOk: Record<string, boolean> = {}
    const toolExtra: Item['toolExtra'] = {}
    for (const c of m.toolCalls ?? []) { const o = byCall.get(c.id); if (o !== undefined) toolOutputs[c.id] = o; const k = okByCall.get(c.id); if (k !== undefined) toolOk[c.id] = k; const x = extraByCall.get(c.id); if (x) toolExtra[c.id] = x }
    // Aufeinanderfolgende stumme Tool-Zuege zu einer Schrittgruppe zusammenfassen (wie Claude Desktop).
    // Welle 53: Sobald das Modell echten Text an den Benutzer schreibt (m.content.trim()), NICHT in die Schrittgruppe
    // einziehen – sonst geht eine direkte Aufforderung/Antwort optisch wie eine Denk-Notiz unter.
    const prev = items[items.length - 1]
    if (m.role === 'assistant' && !m.content.trim() && !m.zwischen?.wuensche?.length && (m.toolCalls?.length ?? 0) > 0 && prev && prev.msg.role === 'assistant' && (prev.msg.toolCalls?.length ?? 0) > 0) {
      prev.msg = { ...prev.msg, toolCalls: [...(prev.msg.toolCalls ?? []), ...(m.toolCalls ?? [])] }
      Object.assign(prev.toolOutputs, toolOutputs)
      Object.assign(prev.toolOk, toolOk)
      Object.assign(prev.toolExtra, toolExtra)
      if (m.reasoning || m.extra?.compressed) prev.notes[m.toolCalls![0].id] = { ...(m.reasoning ? { reasoning: m.reasoning } : {}), ...(m.ms !== undefined ? { ms: m.ms } : {}), ...(m.extra?.compressed ? { compressed: m.extra.compressed } : {}) }
      return
    }
    const regen = m.role === 'assistant' && m.content.trim() ? regenerateTarget(messages, i) : null
    items.push({ key: `m${i}`, index: i, msg: m, toolOutputs, toolOk, toolExtra, notes: {}, regen, ...(worked ? { worked } : {}), ...(schnittVon(roh) ? { schnitt: schnittVon(roh) } : {}) })
  })
  return items
}

// ---------------------------------------------------------------------------
// Welle 47: lange Chats. Eintraege, die sich nicht geaendert haben, behalten ihr Objekt (gleiche Referenz) - die gemerkten
// Zeilen (React.memo) zeichnen dann nicht neu. Neu gebaute Schrittgruppen und der nach dem Lauf neu geladene Verlauf liefern
// neue Objekte mit gleichem Inhalt; die werden hier inhaltlich verglichen.
// ---------------------------------------------------------------------------
function sameRecord<T>(a: Record<string, T>, b: Record<string, T>, eq: (x: T, y: T) => boolean = (x, y) => x === y): boolean {
  if (a === b) return true
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) if (!(k in b) || !eq(a[k], b[k])) return false
  return true
}
const extras = (m: ChatMessage): string => JSON.stringify([m.attachments, m.directives, m.images, m.imagesDropped, m.fixRun, m.toolCallId, m.toolName, m.ok, m.ms, m.zitate, m.steerId, m.zwischen])
function sameCall(a: ToolCall, b: ToolCall): boolean {
  return a === b || (a.id === b.id && a.name === b.name && JSON.stringify(a.arguments) === JSON.stringify(b.arguments))
}
/** Welle 47: gleiche Anzeige? (gleiches Objekt oder gleicher Inhalt der angezeigten Felder) */
export function sameMessage(a: ChatMessage, b: ChatMessage): boolean {
  if (a === b) return true
  if (a.role !== b.role || a.content !== b.content || a.reasoning !== b.reasoning || a.createdAt !== b.createdAt || a.delivery !== b.delivery || a.runId !== b.runId) return false
  const ca = a.toolCalls ?? []
  const cb = b.toolCalls ?? []
  if (ca.length !== cb.length) return false
  for (let i = 0; i < ca.length; i++) if (!sameCall(ca[i], cb[i])) return false
  return extras(a) === extras(b)
}
function sameItem(a: Item, b: Item): boolean {
  return a.key === b.key && a.index === b.index && a.worked === b.worked && a.schnitt === b.schnitt && sameMessage(a.msg, b.msg) && sameRecord(a.toolOutputs, b.toolOutputs) && sameRecord(a.toolOk, b.toolOk) && sameRecord(a.toolExtra, b.toolExtra, (x, y) => x.ms === y.ms && (x.extra === y.extra || JSON.stringify(x.extra) === JSON.stringify(y.extra))) &&
    sameRecord(a.notes, b.notes, (x, y) => x.reasoning === y.reasoning && x.text === y.text && x.ms === y.ms && x.compressed?.before === y.compressed?.before) &&
    (a.regen === b.regen || (!!a.regen && !!b.regen && a.regen.forkAt === b.regen.forkAt && a.regen.text === b.regen.text))
}
/** Welle 47: neue Eintragsliste mit den alten Objekten, wo sich nichts geaendert hat. */
export function stabilizeItems(prev: Map<string, Item>, next: Item[]): { items: Item[]; map: Map<string, Item> } {
  const map = new Map<string, Item>()
  const items = next.map((it) => {
    const old = prev.get(it.key)
    const keep = old && sameItem(old, it) ? old : it
    map.set(keep.key, keep)
    return keep
  })
  return { items, map }
}
export { buildItems as buildChatItems }

/** Welle 13b/30: Text der Wartezeile aus dem Wartezustand (Phase: GPU-Slot, Vorbereitung, Modell laedt, Server belegt, Einlesen,
 *  Neuversuch); null = Standardtext. */
export function progressText(p: WaitProgress | null | undefined): string | null {
  return waitText(p)
}

/** Wartezeile statt "Arbeitet …": was Forge gerade macht, Prozent und Zeit. Alle Zahlen, der Grund und die Vorstufen stehen im Hilfetext (Maus
 *  oder Tab). Liest das Modell etwas noch einmal, das es schon kannte, steht das in der Signalfarbe da (Welle 83). */
export function WaitingLine({ since, tokens, stats, progress, marks }: { since: number | null; tokens: number; stats?: ContextStats | null; progress?: WaitProgress | null; marks?: WaitMark[]; runId?: string | null }): React.JSX.Element {
  useSekunden() // laufen im gemeinsamen Takt mit (lib/takt.ts)
  const now = Date.now() // dieselbe Sekunde wie „Arbeitet seit …“ darunter
  const clockFrom = ownClock(progress) ? progress!.at : since
  const sec = clockFrom ? Math.max(0, Math.floor((now - clockFrom) / 1000)) : 0
  const p = progress?.phase
  const woanders = p === 'gpu_wait' || p === 'model_loading' || p === 'server_busy' || p === 'slot_check'
  const liest = !!since && (!progress || (p === 'prompt' && (progress.processed ?? 0) < (progress.total ?? Infinity)))
  const pending = since ? stats?.pendingCache : undefined
  const nochmal = liest && nochEinmal(pending, progress) > 0
  const text = waitKurz(progress, nochmal) ?? (since ? liestEin(nochmal) : 'Arbeitet …')
  const genau = p === 'prompt' && progress?.total ? `${tausend(Math.min(progress.processed ?? 0, progress.total))} von ${tausend(progress.total)} Token gelesen` : waitText(progress) ?? (since && tokens > 0 ? `Verlauf: ${tausend(tokens)} Token` : null)
  // Zwischenspeicher: vor dem Request die Prognose, sobald der Server meldet, seine Zahlen, sonst die letzte gemessene Runde
  const cache = !since || woanders ? null : pendingLine(pending, progress) ?? (cacheLine(stats) ? `Letzte Runde: ${cacheLine(stats)}` : null)
  const vorstufen = marks?.length ? marksSummary(marks) : ''
  const tip = [
    [genau !== text ? genau : null, cache].filter(Boolean).join('\n'),
    woanders ? null : warumGelesen(pending, progress),
    sec >= 90 && p !== 'prompt' && !woanders ? 'Dauert länger: Das Modell lädt oder liest den ganzen Verlauf noch einmal. Ein neuer Chat ist schneller.' : null, // mit Fortschritt bzw. bekannter Phase sieht man, worauf gewartet wird
    since && stats?.cacheTip ? `Tipp: ${stats.cacheTip}` : null,
    vorstufen ? `Davor: ${vorstufen}` : null
  ].filter(Boolean).join('\n\n') || (since ? 'Bevor das Modell antwortet, liest es alles Neue. Muss es etwas noch einmal lesen, dauert es länger.' : '')
  return (
    <div className={`msg assistant working${nochmal ? ' cache-miss' : ''}`} {...(tip ? { role: 'group', 'aria-label': text, title: tip, tabIndex: 0, 'data-hilfe': '' } : {})}>
      <span className="spinner" /> <span className="muted wait-text">{text}</span>{' '}{clockFrom ? <span className="wait-uhr">{`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}</span> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Lange Chats (Welle 47, neu gefasst in Welle 74): (1) der laufende Text geht an React vorbei (LiveAntwort), (2) jede Zeile ist gemerkt
// (React.memo, stabile Eintraege und Props) und zeichnet nur neu, wenn sich ihre eigenen Daten aendern, (3) im Dokument stehen beim
// Oeffnen nur die letzten Eintraege; aeltere kommen beim Hochscrollen in kleinen Stuecken dazu (Suche und Sprung holen sie sich selbst).
// ---------------------------------------------------------------------------
/** So viele Eintraege stehen beim Oeffnen im Chat, so viele kommen beim Hochscrollen auf einmal dazu. */
export const CHAT_START = 40
export const CHAT_NACHSCHUB = 12
/** Wird unten mehr als das angezeigt, faellt der aeltere Teil wieder weg (jeder Eintrag kostet Speicher; mit 150 wuchs das Fenster um rund 20 MB). */
export const CHAT_WINDOW = 60
const EMPTY_META: Record<string, ToolMeta> = {}
const EMPTY_IDS: Set<string> = new Set()
/** Nur fuer Tests: wie oft Zeilen gezeichnet wurden (je Nachricht im Verlauf). */
export const chatRenderStats = { rows: 0, byKey: new Map<string, number>() }

interface RowProps {
  item: Item
  idx: number
  isLast: boolean
  sessionId: string
  busy: boolean
  activeRunId: string | null
  startRun?: string
  endRun?: string
  editing: boolean
  rewinding: boolean
  /** Welle 49: Nachricht gehoert zum laufenden Auftrag - "Bearbeiten" geht auch waehrend des Laufs (stoppt ihn dann). */
  editInRun?: boolean
  setEditing: (i: number | null) => void
  setRewinding: (i: number | null) => void
  /** Welle 74: Lauf, zu dem diese Zeile gehoert (fuer Etappen-Stand und „Schritt abbrechen“), und Ergebnis seiner letzten Pruefung. */
  runId?: string
  pruefung?: Pruefung
  /** idx, wenn der Vertrauensbericht unter diese Zeile gehoert, sonst null */
  prueferAt: number | null
  showHarness: boolean
  toolMeta: Record<string, ToolMeta>
  pendingIds: Set<string>
  rememberTitles: Set<string>
  /** nur fuer die letzte Zeile: letzter Lauf nicht erfolgreich */
  lastRunBad: boolean
}

const KEINE_REFS: MemoryRef[] = []
/** Beim Lernen am Ende (oder zwischendurch) gemerkte Eintraege eines Laufs, ohne die per Schritt gemerkten - die haben ihre eigene Zeile.
 *  Nach einem Neustart aus der gespeicherten Unterhaltung. */
function useGelernt(runId: string | undefined, rememberTitles: Set<string>): MemoryRef[] {
  const notes = useStore((s) => (runId ? s.memoryNotes[runId] : undefined))
  const rec = useStore((s) => (runId ? s.session?.runRecords?.[runId]?.learned : undefined))
  return useMemo(() => {
    const alle = notes ?? rec
    return alle ? alle.filter((p, i) => !rememberTitles.has(p.title) && alle.findIndex((x) => x.id === p.id) === i).map((p) => ({ id: p.id, title: p.title })) : KEINE_REFS
  }, [notes, rec, rememberTitles])
}

/** Alles, was am Ende eines Laufs unter seiner letzten Nachricht steht: Fehler der Schnellpruefung und Hooks, die Endzeile, Gelerntes. */
function LaufEnde({ runId, sessionId, activeRunId, busy, pruefung, showHarness, rememberTitles, antwort, regen }: { runId: string; sessionId: string; activeRunId: string | null; busy: boolean; pruefung?: Pruefung; showHarness: boolean; rememberTitles: Set<string>; antwort?: string; regen?: (() => void) | null }): React.JSX.Element {
  const loop = useStore((s) => s.loopNotes[runId])
  const syntax = useStore((s) => s.syntaxNotes[runId])
  const hooks = useStore((s) => s.hookNotes[runId])
  const gelernt = useGelernt(runId, rememberTitles)
  const fertig = runId !== activeRunId
  return (
    <>
      {fertig && loop && <LoopNotes showHarness={showHarness} notes={loop} />}
      {fertig && <SyntaxZeilen notes={syntax} />}
      {fertig && <HookZeilen notes={hooks} />}
      {fertig && <Endzeile runId={runId} sessionId={sessionId} pruefung={pruefung} busy={busy}
        mehr={antwort ? [
          { id: 'kopieren', icon: 'clip', label: 'Antwort kopieren', run: () => void copyText(antwort).then((ok) => { if (!ok) toast('Kopieren nicht möglich.', 'error') }) },
          ...(regen ? [{ id: 'neu', icon: 'again' as const, label: 'Neu generieren', disabled: busy, hint: 'Schickt die letzte Nachricht noch einmal. Diese Antwort bleibt in einem Abzweig erhalten.', run: regen }] : [])
        ] : []}
        sonst={antwort ? <AssistantActions content={antwort} disabled={busy} onRegenerate={regen ?? null} /> : null} />}
      {gelernt.map((p) => <GemerktZeile key={p.id} id={p.id} titel={p.title} />)}
    </>
  )
}

function ChatRowImpl(props: RowProps): React.JSX.Element {
  const { item, sessionId } = props
  chatRenderStats.rows++
  chatRenderStats.byKey.set(item.key, (chatRenderStats.byKey.get(item.key) ?? 0) + 1)
  const { msg, index } = item
  if (msg.role === 'user' && msg.content.startsWith('[Zusammenfassung des bisherigen Verlaufs]')) {
    return (
      <div data-mi={index}>
        <ZusammengefasstZeile text={msg.content.replace(/^\[Zusammenfassung des bisherigen Verlaufs\]\s*/, '')} />
      </div>
    )
  }
  if (istScreenshot(msg)) return <div data-mi={index}><ScreenshotZeile msg={msg} /></div>
  if (msg.role === 'user') return <UserRow {...props} session={{ id: sessionId }} />
  return <AssistantRow {...props} session={{ id: sessionId }} />
}
/** Welle 47: eine Zeile des Verlaufs; zeichnet nur neu, wenn sich ihre eigenen Daten aendern. */
const ChatRow = React.memo(ChatRowImpl)

function UserRow({ item, idx, session, busy, activeRunId, startRun, endRun, editing, rewinding, editInRun, setEditing, setRewinding, showHarness, rememberTitles, pruefung }: RowProps & { session: { id: string } }): React.JSX.Element {
  const { msg, index } = item
  const harness = isHarnessMessage(msg) || isLocalNotice(msg)
  const erinnert = useStore((s) => (startRun ? s.appliedRules[startRun] ?? s.session?.runRecords?.[startRun]?.applied : undefined))
  const erinnertTokens = useStore((s) => (startRun ? s.appliedTokens[startRun] ?? s.session?.runRecords?.[startRun]?.appliedTokens : undefined))
  const queued = useStore((s) => msg.delivery === 'sent' && s.runs.some((r) => r.sessionId === session.id && r.status === 'queued' && (!msg.runId || r.runId === msg.runId)))
  void idx
  return (
    <div data-mi={index}>
      <div className={`msg ${harness ? 'harness' : 'user'}`}>
        {harness ? <div className="bubble"><span>{isLocalNotice(msg) ? msg.content.slice(LOCAL_NOTICE_TAG.length).trimStart() : msg.content}</span></div> : editing && busy && editInRun ? (
          <div className="w7-msg-wrap">
            <UserBubble msg={msg} />
            <RunEditBox sessionId={session.id} messageIndex={index} msg={msg} runId={activeRunId} onDone={() => setEditing(null)} />
          </div>
        ) : editing && !busy ? (
          <EditBox
            initial={editTarget(msg).text}
            zitate={editTarget(msg).zitate}
            hasAttachments={editTarget(msg).anhaenge}
            onCancel={() => setEditing(null)}
            onSubmit={async (text) => { if (await forkAndSend(session.id, index, editTarget(msg).compose(emojifyOutsideCode(text)), editTarget(msg).zitate)) setEditing(null) }}
          />
        ) : (
          <div className="w7-msg-wrap">
            <UserBubble msg={msg} />
            <div className={`w7-msg-foot${msg.delivery === 'failed' ? ' failed' : ''}`}>
              <UserActions content={editTarget(msg).ganz} disabled={busy} editInRun={busy && !!editInRun} onEdit={() => setEditing(index)} onRewind={() => setRewinding(index)}
                {...(msg.delivery === 'failed' && !msg.runId ? { zurueck: () => editFailed(msg.createdAt) } : {})} />
              <DeliveryStatus msg={msg} queued={queued} />
            </div>
          </div>
        )}
      </div>
      {!harness && rewinding && !busy && <RewindBox sessionId={session.id} messageIndex={index} msg={msg} onDone={() => setRewinding(null)} />}
      <OrdnerZeilen text={msg.content} />
      {startRun && erinnert && <ErinnertZeile punkte={erinnert} tokens={erinnertTokens} />}
      {endRun && <LaufEnde runId={endRun} sessionId={session.id} activeRunId={activeRunId} busy={busy} pruefung={pruefung} showHarness={showHarness} rememberTitles={rememberTitles} />}
    </div>
  )
}

function AssistantRow({ item, idx, isLast, session, busy, activeRunId, endRun, runId, pruefung, prueferAt, showHarness, toolMeta, pendingIds, rememberTitles, lastRunBad }: RowProps & { session: { id: string } }): React.JSX.Element {
  const { msg, index, toolOutputs, toolOk, toolExtra, notes } = item
  const calls = msg.toolCalls ?? []
  const plan = calls.some((c) => c.name === 'set_tasks')
  const etappen = useStore((s) => (plan && runId ? s.tasks[runId] : undefined))
  // Welle 7: Ein Abschlussversuch, den die eigene Pruefung rot zurueckgewiesen hat (harness_verify-Aufruf ohne ok), bleibt unveraendert
  // stehen; ebenso die Nachricht am Ende eines Laufs, der nicht mit success endete.
  const autoVerifyRed = calls.some((c) => c.id.startsWith(HARNESS_VERIFY_ID) && toolOk[c.id] !== true)
  const endRunFailed = useStore((s) => !!endRun && s.runs.some((r) => r.runId === endRun && r.status !== 'success' && r.status !== 'running' && r.status !== 'queued'))
  const isDone = /^##\s*Fertig/im.test(msg.content) && !autoVerifyRed && !endRunFailed && !(isLast && activeRunId) && !(isLast && lastRunBad)
  // Welle 73/74: "## Fertig" ist nur ein Zeichen fuer den Harness - gezeigt wird der Text; das Ergebnis steht in der Endzeile
  // Laeuft der Auftrag noch (die Pruefung danach dauert), steht die Antwort schon genauso da wie am Ende - die Ueberschrift blitzt nicht auf
  const gleichFertig = isLast && !!activeRunId && /^##\s*Fertig/i.test(msg.content)
  const text = isDone ? plainFinish(msg.content, item.worked === true) ?? ohneFertig(msg.content) : gleichFertig ? ohneFertig(msg.content) : msg.content
  const regen = item.regen
  const neu = regen ? () => void forkAndSend(session.id, regen.forkAt, regen.text, regen.zitate) : null
  return (
    <div className="msg assistant" data-mi={index}>
      {msg.extra?.compressed && <ZusammengefasstZeile vorher={msg.extra.compressed.before} nachher={msg.extra.compressed.after} text={msg.extra.compressed.text} />}
      {msg.reasoning && <Nachgedacht text={msg.reasoning} ms={msg.ms} />}
      {text.trim() && <div className="antwort"><Markdown source={text} /></div>}
      <Wunschzeilen msg={msg} laufId={activeRunId} />
      {item.schnitt && <Schnitt art={item.schnitt} lauf={endRun} laeuft={isLast && !!activeRunId} still={!!msg.zwischen?.still} />}
      {calls.length > 0 && (
        <Schritte calls={calls} toolOutputs={toolOutputs} toolOk={toolOk} toolExtra={toolExtra} toolMeta={toolMeta} pendingIds={pendingIds} aktiv={isLast && !!activeRunId} laufId={isLast && activeRunId ? activeRunId : runId ?? null} notes={notes} etappen={etappen} />
      )}
      {/* Aktionen nur an der letzten Antwort eines Laufs: im „⋯“ der Endzeile, sonst beim Darueberfahren darunter */}
      {msg.content.trim() && !runId && !(isLast && activeRunId) && <AssistantActions content={msg.content} disabled={busy} onRegenerate={neu} />}
      {endRun && <LaufEnde runId={endRun} sessionId={session.id} activeRunId={activeRunId} busy={busy} pruefung={pruefung} showHarness={showHarness} rememberTitles={rememberTitles} antwort={msg.content.trim() ? msg.content : undefined} regen={neu} />}
      {prueferAt === idx && <PrueferCard sessionId={session.id} />}
    </div>
  )
}

/** Wartezeile des offenen Auftrags - abonniert ihren Stand selbst (aendert sich beim Einlesen mehrmals je Sekunde). */
function LiveWarten({ runId, stats }: { runId: string; stats: ContextStats | null | undefined }): React.JSX.Element | null {
  const waitSince = useStore((s) => s.waitSince)
  const waitProgress = useStore((s) => s.waitProgress) // Welle 13b: Modell laedt / Einlese-Fortschritt
  const waitMarks = useStore((s) => s.waitMarks) // Welle 30: Dauer je Wartephase
  // Laeuft ein Schritt, sagt seine Zeile schon, was gerade passiert: kein zweites "Arbeitet …" darunter
  const schrittLaeuft = useStore((s) => offenerSchritt(s.session?.messages))
  const schlange = useStore((s) => wartetAuf(s.runs, s.sessions, runId, s.permissions, s.asks)) // noch keine Anfrage unterwegs: kein „verarbeitet“, keine Uhr
  const fragt = useStore((s) => haeltAuf(s.runs, runId, s.permissions, s.asks)) // Welle 77: dort wartet Forge auf den Benutzer
  if (schlange && fragt) return <div className="msg assistant working"><Icon name="ask" /> <button type="button" className="link-btn" title="Öffnet den Chat. Solange er auf dich wartet, kommt hier nichts dran." onClick={() => void openSession(fragt)}>{schlange}</button></div>
  if (schlange) return <div className="msg assistant working"><Icon name="clock" /> <span className="muted">{schlange}</span></div>
  if (schrittLaeuft && !waitSince && !progressText(waitProgress)) return null
  return <WaitingLine since={waitSince} tokens={stats?.usedTokens ?? 0} stats={stats} progress={waitProgress} marks={waitMarks} runId={runId} />
}
const liveWarten = (o: { runId: string; stats: ContextStats | null | undefined }): React.JSX.Element => <LiveWarten {...o} />

const KEINE_NACHRICHTEN: ChatMessage[] = []
/** Lauf ohne bekannte Stelle: steht noch etwas von ihm da (juenger als sein Anfang) oder die Nachricht, mit der er gescheitert ist? */
const nochImVerlauf = (letzte: ChatMessage | undefined, beginn: number): boolean => !!letzte && (letzte.createdAt >= beginn || letzte.delivery === 'failed')
const endByEnd = (endByIdx: Map<number, string>, runId: string): number => { for (const [i, id] of endByIdx) if (id === runId) return i; return -1 }

export default function ChatView(): React.JSX.Element {
  const session = useStore((s) => s.session)
  // Nur ob live etwas laeuft (aendert sich selten) - der Text laeuft an React vorbei (LiveAntwort)
  const hasLive = useStore((s) => s.liveText || s.liveDenkt)
  const streamingAny = useStore((s) => s.liveText || s.liveDenkt || !!s.liveStep)
  const activeRunId = useStore((s) => s.activeRunId)
  const toolMeta = useStore((s) => s.toolMeta)
  const permissions = useStore((s) => s.permissions)
  const asks = useStore((s) => s.asks) // Welle 21: Rueckfragen (ask_user)
  const bgTasks = useStore((s) => s.bgTasks)
  const runs = useStore((s) => s.runs)
  const memoryNotes = useStore((s) => s.memoryNotes)
  const runStartAt = useStore((s) => s.runStartAt)
  const kuerzend = useStore((s) => (s.session ? s.kuerzend[s.session.id] : undefined))
  const tasksByRun = useStore((s) => s.tasks)
  const loopNotes = useStore((s) => s.loopNotes)
  const runNotes = useStore((s) => s.runNotes) // Welle 12b: Notizblock je Lauf
  const syntaxNotes = useStore((s) => s.syntaxNotes)
  const hookNotes = useStore((s) => s.hookNotes) // Welle 14 Teil 3
  const jumpTo = useStore((s) => s.jumpTo)
  const continueOffer = useStore((s) => (s.session ? s.continueOffer[s.session.id] : undefined))
  const scrollRef = useRef<HTMLDivElement>(null)
  const inhaltRef = useRef<HTMLDivElement>(null)
  const fussRef = useRef<HTMLDivElement>(null)
  const haltRef = useRef<Halt | null>(null)
  // Welle 18: unten? (Knopf "Zum Ende springen") und Zahl der Eintraege, als man zuletzt unten war (Zaehler "neu")
  const [atBottom, setAtBottom] = useState(true)
  const [seenAtBottom, setSeenAtBottom] = useState(0)
  // Welle 7: Index (in session.messages) der Nutzer-Nachricht, die gerade bearbeitet wird
  const [editing, setEditing] = useState<number | null>(null)
  // Welle 14 Teil 2: Index der Nutzer-Nachricht, bis zu der zurueckgespult werden soll (Vorschau + Bestaetigung offen)
  const [rewinding, setRewinding] = useState<number | null>(null)
  useEffect(() => { setEditing(null); setRewinding(null) }, [session?.id])

  const showHarness = useStore((s) => s.settings.ui?.showHarnessMessages === true)
  // Welle 47: unveraenderte Eintraege behalten ihr Objekt (siehe stabilizeItems) - Grundlage fuer die gemerkten Zeilen
  const itemCache = useRef<{ sid?: string; map: Map<string, Item> }>({ map: new Map() })
  const items = useMemo(() => {
    const built = buildItems(session?.messages ?? [], showHarness)
    const prev = itemCache.current.sid === session?.id ? itemCache.current.map : new Map<string, Item>()
    const res = stabilizeItems(prev, built)
    itemCache.current = { sid: session?.id, map: res.map }
    return res.items
  }, [session?.messages, session?.id, showHarness])
  // Welle 18: neue Unterhaltung = unten; solange man unten ist, gilt alles als gesehen
  const offen = !!session
  useLayoutEffect(() => {
    const [el, inhalt, fuss] = [scrollRef.current, inhaltRef.current, fussRef.current]
    if (!el || !inhalt || !fuss) return
    const h = new Halt(el, inhalt, fuss, setAtBottom)
    haltRef.current = h
    return () => { haltRef.current = null; h.ende() }
  }, [offen])
  useEffect(() => { if (atBottom) setSeenAtBottom(items.length) }, [atBottom, items.length])
  const lastRun = useMemo(() => runs.find((r) => r.sessionId === session?.id), [runs, session?.id])
  // Lauf <-> Chat-Position: Ein Lauf beginnt bei der Benutzer-Nachricht mit createdAt === runStartAt[runId] und endet vor dem
  // naechsten Lauf-Anfang. Automatisch gelernte Regeln (Event 'memory' ohne remember-Aufruf) erscheinen am Lauf-Ende,
  // Laeufe ohne bekannte Position (z. B. nach Neuladen) am Chat-Ende.
  const startByCreated = useMemo(() => {
    const m = new Map<number, string>()
    for (const id of Object.keys(runStartAt)) if (!m.has(runStartAt[id])) m.set(runStartAt[id], id)
    return m
  }, [runStartAt])
  const runLayout = useMemo(() => {
    const startByIdx = new Map<number, string>()
    items.forEach(({ msg }, i) => {
      if (msg.role !== 'user' || isHarnessMessage(msg) || isLocalNotice(msg)) return
      // Welle 74: alte Chats (nach einem Neustart) ueber die gespeicherte Lauf-Nummer der Nachricht
      const runId = startByCreated.get(msg.createdAt) ?? msg.runId
      if (runId && ![...startByIdx.values()].includes(runId)) startByIdx.set(i, runId)
    })
    // Welle 74: gerade abgeschickt - die Nachricht hat noch keine Lauf-Nummer. Sie gehoert dem laufenden Auftrag, nie mehr dem vorigen
    // (sonst rutschte dessen Endzeile unter die neue Nachricht).
    const eigene = (i: number): boolean => items[i].msg.role === 'user' && !isHarnessMessage(items[i].msg) && !isLocalNotice(items[i].msg)
    let frei = items.length - 1
    while (frei >= 0 && !eigene(frei)) frei--
    const letzteFrei = frei >= 0 && !startByIdx.has(frei) && (activeRunId ? ![...startByIdx.values()].includes(activeRunId) : frei === items.length - 1) ? frei : -1
    if (letzteFrei >= 0) startByIdx.set(letzteFrei, activeRunId ?? '')
    const endByIdx = new Map<number, string>()
    const starts = [...startByIdx.entries()].sort((a, b) => a[0] - b[0])
    starts.forEach(([idx, runId], k) => { const end = k + 1 < starts.length ? starts[k + 1][0] - 1 : items.length - 1; endByIdx.set(Math.max(end, idx), runId) })
    // Welle 74: zu jeder Zeile ihr Lauf, zu jedem Lauf das Ergebnis seiner letzten Pruefung (Endzeile)
    const runByIdx: (string | undefined)[] = []
    const pruefungen = new Map<string, Pruefung>()
    for (const [idx, runId] of starts) {
      const ende = endByEnd(endByIdx, runId)
      const schritte: { name: string; aus?: string; ok?: boolean }[] = []
      for (let i = idx; i <= ende; i++) {
        runByIdx[i] = runId
        const it = items[i]
        for (const c of it.msg.toolCalls ?? []) if (c.name === 'verify') schritte.push({ name: c.name, aus: it.toolOutputs[c.id], ok: it.toolOk[c.id] })
      }
      pruefungen.set(runId, pruefungVon(schritte))
    }
    if (letzteFrei >= 0 && !activeRunId) { startByIdx.delete(letzteFrei); for (const [i, id] of endByIdx) if (id === '') endByIdx.delete(i) }
    const titles: string[] = []
    for (const { msg } of items) for (const c of msg.toolCalls ?? []) if (c.name === 'remember') titles.push(String(c.arguments?.title ?? ''))
    return { startByIdx, endByIdx, runByIdx, pruefungen, titlesKey: titles.join('\u0000') }
  }, [items, startByCreated, activeRunId])
  // Welle 47: gleiche Titel -> gleiches Set (sonst zeichneten alle Zeilen bei jeder Nachricht neu)
  const rememberTitles = useMemo(() => new Set(runLayout.titlesKey ? runLayout.titlesKey.split('\u0000') : []), [runLayout.titlesKey])
  const unplaced = useMemo(() => {
    const placed = new Set(runLayout.startByIdx.values())
    // Nur Laeufe DIESER Unterhaltung (sonst erschienen "Neu gemerkt"-Karten anderer Chats in jedem neuen Chat).
    const sid = session?.id
    return Object.keys(memoryNotes).filter((id) => { if (placed.has(id)) return false; const r = runs.find((x) => x.runId === id); return !r || r.sessionId === sid })
      .flatMap((id) => (memoryNotes[id] ?? []).filter((p) => !rememberTitles.has(p.title)))
  }, [runLayout, memoryNotes, runs, session?.id, rememberTitles])

  // Ordner, die gerade dazukamen: die Zeile steht sofort da. Mit der naechsten Nachricht erfaehrt es das Modell, dann steht sie dort.
  const ordnerOffen = useOrdnerNeu()
  const ordnerNeu = useMemo(() => ordnerOffen.filter((t) => !(session?.messages ?? []).some((m) => m.content.includes(t))), [ordnerOffen, session?.messages])

  // Welle 47: Etappen-Karten (aus dem gespeicherten Verlauf - auch nach dem Neuladen) und Etappen-Pille des laufenden Auftrags
  const cardsAll = useMemo(() => stageCards(session?.messages ?? []), [session?.messages])
  const cardsByItem = useMemo(() => stageCardsByEntry(cardsAll, items.map((it) => it.index)), [cardsAll, items])

  // Welle 33: Vertrauensbericht beim Lauf, den er prueft (unter dessen Fertig-Karte); ohne bekannte Position am Ende
  const prueferSt = useStore((s) => (session ? s.pruefer[session.id] : undefined))
  const prueferIdx = useMemo(() => prueferIndex(runLayout.endByIdx, items.map((it) => it.msg.role), prueferSt?.runId), [runLayout, items, prueferSt?.runId])
  // Welle 33: neuer Bericht, waehrend man weiter oben liest -> kein Hochspringen, nur Hinweis am Knopf „Zum Ende springen“
  const reportAt = prueferSt?.report?.at ?? 0
  const [seenReport, setSeenReport] = useState(reportAt)
  useEffect(() => { if (atBottom) setSeenReport(reportAt) }, [atBottom, reportAt])
  useEffect(() => { setSeenReport(reportAt) }, [session?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Ausschnitt: beim Oeffnen nur die letzten CHAT_START Eintraege (schnell da), beim Hochscrollen kommen die aelteren von selbst dazu.
  // Der Anfang bleibt fest, bis man wieder unten ist und sehr viel angezeigt wird - sonst verschwaende oben etwas unter dem Lesenden.
  // Welle 77: auch dann nicht, solange ein Sprung in diesen Chat aussteht (er blendet gerade Aeltere ein) oder oben ein Feld offen ist, in dem
  // schon etwas steht („Bearbeiten“, „Zurückspulen“) - mit der Zeile ginge der Text verloren.
  const ausschnitt = useRef<{ sid?: string; start: number }>({ start: 0 })
  const [, neuZeichnen] = useState(0)
  if (ausschnitt.current.sid !== session?.id) ausschnitt.current = { sid: session?.id, start: Math.max(0, items.length - CHAT_START) }
  else if (atBottom && jumpTo?.sessionId !== session?.id && editing === null && rewinding === null && items.length - ausschnitt.current.start > CHAT_WINDOW) ausschnitt.current.start = items.length - CHAT_START
  else if (ausschnitt.current.start > Math.max(0, items.length - 1)) ausschnitt.current.start = Math.max(0, items.length - CHAT_START) // Verlauf gekuerzt (Zurueckspulen)
  const start = ausschnitt.current.start
  const setzeStart = useCallback((n: number): void => { ausschnitt.current.start = Math.max(0, n); neuZeichnen((x) => x + 1) }, [])
  const restoreRef = useRef<{ h: number; top: number } | null>(null)
  useLayoutEffect(() => {
    // Aeltere sind dazugekommen: was im Bild war, bleibt an seiner Stelle
    const r = restoreRef.current
    const el = scrollRef.current
    restoreRef.current = null
    if (r && el) { el.scrollTop = r.top + (el.scrollHeight - r.h); el.style.overflowAnchor = '' }
    haltRef.current?.neuMessen()
    haltRef.current?.mit()
  }, [start])
  // Anderer Chat: ganz unten anfangen
  useLayoutEffect(() => { haltRef.current?.vonVorn() }, [session?.id])
  // Neues im Verlauf: mitziehen, wenn man unten ist (der laufende Text zieht selbst mit, siehe lib/halt.ts)
  useLayoutEffect(() => { auswahlUebernehmen(scrollRef.current); haltRef.current?.mit() }, [items, permissions, asks, tasksByRun, loopNotes, runNotes, syntaxNotes, hookNotes, continueOffer])
  // Welle 84: eigene Nachricht an den laufenden Auftrag - ans Ende, sobald sie als Blase dasteht. Liest Forge sie, bleibt alles stehen, wo es ist.
  const blasen = useWartendeBlasen(session?.messages ?? KEINE_NACHRICHTEN)
  const letzteHier = [...blasen].reverse().find((n) => n.hier)?.id
  const gezeigt = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (!letzteHier || gezeigt.current === letzteHier) return
    gezeigt.current = letzteHier
    haltRef.current?.zumEnde(false)
  }, [letzteHier])
  // Eigene neue Nachricht: wieder ans Ende, auch wenn man gerade weiter oben gelesen hat
  const eigene = useRef({ sid: session?.id, n: 0 })
  useLayoutEffect(() => {
    const letzte = items[items.length - 1]
    const frisch = eigene.current.sid === session?.id && items.length > eigene.current.n && letzte?.msg.role === 'user' && !letzte.msg.runId && !letzte.msg.steerId && !isHarnessMessage(letzte.msg) && !isLocalNotice(letzte.msg)
    eigene.current = { sid: session?.id, n: items.length }
    if (frisch) haltRef.current?.vonVorn()
  }, [items, session?.id])

  // Welle 14 Teil 3: Sprung aus der Volltextsuche - nach dem Mitscrollen (Reihenfolge der Effekte) zur Nachricht, kurz hervorheben
  useEffect(() => {
    if (!jumpTo || !session || jumpTo.sessionId !== session.id) return
    const el = scrollRef.current
    if (jumpTo.messageIndex < 0) { haltRef.current?.loesen(); clearJump(); return } // Welle 74: das Zitat scrollt selbst
    const at = jumpItemIndex(items.map((it) => it.index), resolveJumpIndex(session.messages, jumpTo.messageIndex, jumpTo.createdAt))
    // Welle 47: Ziel liegt vor dem angezeigten Ausschnitt -> erst Aeltere einblenden; der Effekt laeuft danach erneut
    const pos = at === null ? -1 : items.findIndex((it) => it.index === at)
    if (pos >= 0 && pos < start) { haltRef.current?.loesen(); setzeStart(pos - 20); return }
    const node = el && at !== null ? el.querySelector<HTMLElement>(`[data-mi="${at}"]`) : null
    clearJump()
    if (!node) return
    haltRef.current?.loesen()
    node.scrollIntoView({ block: 'center' })
    if (jumpTo.leise) return
    node.classList.add('jump-flash')
    setTimeout(() => node.classList.remove('jump-flash'), 2200)
  }, [jumpTo, items, session, start, setzeStart])

  const aeltere = (n: number): void => {
    const el = scrollRef.current
    // Mitten im Scrollen haelt Chromium die sichtbare Stelle selbst fest (scroll anchoring) - ohne das laufende Scrollen abzubrechen. Ganz oben
    // tut es das nicht: dann rechnen wir selbst.
    if (el && el.scrollTop < 1) { restoreRef.current = { h: el.scrollHeight, top: el.scrollTop }; el.style.overflowAnchor = 'none' }
    haltRef.current?.loesen()
    setzeStart(start - n)
  }
  // Nah am oberen Rand: rechtzeitig aeltere dazuholen, in kleinen Stuecken (kein Haenger beim Scrollen)
  const onScroll = (): void => {
    const el = scrollRef.current
    if (el && start > 0 && !atBottom && !restoreRef.current && el.scrollTop < el.clientHeight * 1.5) aeltere(CHAT_NACHSCHUB)
  }
  // "Zum Ende springen" - weich (wenn Animationen an und es nicht weit ist), danach scrollt der Chat wieder automatisch mit
  const jumpToEnd = (): void => {
    const el = scrollRef.current
    if (el) haltRef.current?.zumEnde(animOn() && el.scrollHeight - el.scrollTop < el.clientHeight * 4)
  }
  if (!session) {
    return (
      <div className="chat empty">
        <div className="empty-hint">
          <Welcome />
        </div>
      </div>
    )
  }

  // Welle 91: Zeilen zum Zusammenfassen stehen hinter der Nachricht, nach der der Befehl kam (gespeicherte und die eigene laufende)
  const kuerzZeilen = kuerzungenVon(session.kuerzungen, kuerzend, session.messages.length)
  const kuerzNach = kuerzZeilen.length ? kuerzungenJeItem(kuerzZeilen, items.map((it) => it.index)) : KEINE_KUERZUNG
  const myPermissions = permissions.filter((p) => p.runId === activeRunId || runs.find((r) => r.runId === p.runId)?.sessionId === session.id)
  const pendingIds = new Set(myPermissions.map((p) => p.call.id))
  // Welle 74: auch die Fragen der Hintergrund-Aufgaben dieses Chats (runId = Kennung der Aufgabe)
  const myAsks = asks.filter((p) => p.runId === activeRunId || (runs.find((r) => r.runId === p.runId) ?? bgTasks.find((t) => t.id === p.runId))?.sessionId === session.id)
  // Welle 7: Abzweig/Neu generieren nur, wenn in dieser Unterhaltung gerade nichts laeuft
  const busy = !!activeRunId
  const lastFinished = lastRun && lastRun.status !== 'running' && lastRun.status !== 'queued' ? lastRun : undefined
  // Letzter Lauf ohne bekannte Stelle im Verlauf (z. B. Nachricht aus einer aelteren Version): Endzeile ganz unten
  // - aber nur, wenn der Lauf noch zum Verlauf gehoert: nach „Zurückspulen“ ist seine Nachricht weg, dann auch seine Endzeile
  const lastOhneOrt = !busy && lastFinished && ![...runLayout.endByIdx.values()].includes(lastFinished.runId) && runStartAt[lastFinished.runId] === undefined && nochImVerlauf(items[items.length - 1]?.msg, lastFinished.startedAt) ? lastFinished.runId : null

  // Welle 79: nach einem Neustart kennt der Hauptprozess den Auftrag nicht mehr - warum die Nachricht nicht ankam (z. B. Modell-Server kam nicht
  // hoch), steht noch am Chat
  const letzteMsg = items[items.length - 1]?.msg
  const vorNeustart = !busy && !lastRun && letzteMsg?.delivery === 'failed'
    ? Object.entries(session.runRecords ?? {}).filter(([id, r]) => r.status === 'error' && !!r.endMessage && r.endedAt >= letzteMsg.createdAt && !session.messages.some((m) => m.runId === id)).sort((a, b) => b[1].endedAt - a[1].endedAt)[0]?.[0]
    : undefined
  const endeUnten = lastOhneOrt ?? vorNeustart

  // Welle 47: Bericht unter einer ausgeblendeten (aelteren) Antwort -> am Ende zeigen
  // Welle 52: reine Fehler-/Unterbrochen-Hinweise nie nach neuen Ausgaben ans Ende ziehen
  const hidePruefer = isStalePrueferNotice(prueferSt, { busy, lastRunId: lastFinished?.runId, lastRunStartedAt: lastFinished?.startedAt })
    || (isPrueferNotice(prueferSt) && prueferIdx !== null && prueferIdx < start)
  const prueferAt = hidePruefer ? null : (prueferIdx !== null && prueferIdx < start ? null : prueferIdx)
  // Welle 49: ab hier gehoeren die Nachrichten zum laufenden Auftrag ("Bearbeiten" stoppt ihn und kuerzt den Verlauf)
  const editFrom = busy ? runEditFrom(items.map((it) => it.msg), [...runLayout.startByIdx.entries()].find(([, id]) => id === activeRunId)?.[0]) : -1
  const rowMeta = (it: Item): Record<string, ToolMeta> => ((it.msg.toolCalls ?? []).some((c) => toolMeta[c.id]) ? toolMeta : EMPTY_META)
  const rowPending = (it: Item): Set<string> => (pendingIds.size && (it.msg.toolCalls ?? []).some((c) => pendingIds.has(c.id)) ? pendingIds : EMPTY_IDS)
  const lastRunBad = !!(lastRun && lastRun.status !== 'success')

  return (
    <div className="chat" ref={scrollRef} onScroll={onScroll}>
      <div className="chat-inner" ref={inhaltRef}>
        {items.length === 0 && !activeRunId && !hasLive && (
          <Welcome />
        )}
        {kuerzNach.get(-1)?.map((k) => <KuerzungZeile key={k.id} k={k} />)}
        {start > 0 && (
          <button type="button" className="btn small chat-older" onClick={() => aeltere(CHAT_WINDOW)} title={`Ältere Nachrichten kommen beim Hochscrollen von selbst dazu. Klick lädt bis zu ${CHAT_WINDOW} auf einmal. Die Suche springt auch zu ausgeblendeten Nachrichten.`}>
            Ältere Nachrichten anzeigen ({start.toLocaleString('de-DE')} weitere)
          </button>
        )}
        {items.slice(start).map((it, k) => {
          const idx = start + k
          const isLast = idx === items.length - 1
          const cards = cardsByItem.get(idx)
          return (
            <React.Fragment key={it.key}>
            <ChatRow
              item={it} idx={idx} isLast={isLast} sessionId={session.id} busy={busy} activeRunId={activeRunId}
              startRun={runLayout.startByIdx.get(idx)} endRun={runLayout.endByIdx.get(idx)}
              editing={editing === it.index} rewinding={rewinding === it.index} editInRun={editFrom >= 0 && idx >= editFrom} setEditing={setEditing} setRewinding={setRewinding}
              runId={runLayout.runByIdx[idx]} pruefung={runLayout.endByIdx.has(idx) ? runLayout.pruefungen.get(runLayout.endByIdx.get(idx)!) : undefined}
              prueferAt={prueferAt === idx ? prueferAt : null} showHarness={showHarness} toolMeta={rowMeta(it)} pendingIds={rowPending(it)}
              rememberTitles={rememberTitles} lastRunBad={isLast && lastRunBad}
            />
            {cards?.map((c) => <div key={c.key} data-stage-card={c.key}><EtappenZeile card={c} /></div>)}
            {kuerzNach.get(idx)?.map((k) => <KuerzungZeile key={k.id} k={k} />)}
            </React.Fragment>
          )
        })}
        {unplaced.map((p) => <GemerktZeile key={`auto-${p.id}`} id={p.id} titel={p.title} />)}
        {ordnerNeu.length > 0 && <OrdnerZeilen text={ordnerNeu.join('\n')} />}
        {endeUnten && <Endzeile runId={endeUnten} sessionId={session.id} busy={busy} />}
        {!hidePruefer && prueferAt === null && <PrueferCard sessionId={session.id} />}
        {activeRunId && loopNotes[activeRunId] && <LoopNotes showHarness={showHarness} notes={loopNotes[activeRunId]} />}
        {activeRunId && <SyntaxZeilen notes={syntaxNotes[activeRunId]} />}
        {activeRunId && <HookZeilen notes={hookNotes[activeRunId]} />}
        <LiveAntwort runId={activeRunId} klein={blasen.length > 0} />
        <LiveArbeit activeRunId={activeRunId} blocked={myPermissions.length > 0 || myAsks.length > 0} stats={session.stats} warten={liveWarten} dazwischen={<WartendeBlasen liste={blasen} zeichne={wartendeBlase} />} />
      </div>
      <VorleseZeile key={session.id} messages={session.messages} wartend={blasen.length} />
      <div ref={fussRef} className="chat-polster" aria-hidden="true" />
      <JumpToEnd visible={!atBottom} newCount={newSinceBottom(items.length, seenAtBottom, atBottom)} streaming={!!activeRunId && streamingAny} note={!atBottom && reportAt && reportAt !== seenReport ? 'Prüfbericht da' : ''} onJump={jumpToEnd} />
    </div>
  )
}

/** Welle 33: Position (Index in items) des Vertrauensberichts = letzte Antwort des geprueften Laufs; null = am Chat-Ende. */
export function prueferIndex(endByIdx: Map<number, string>, roles: string[], runId: string | undefined): number | null {
  if (!runId) return null
  for (const [idx, id] of endByIdx) if (id === runId && roles[idx] === 'assistant') return idx
  return null
}
