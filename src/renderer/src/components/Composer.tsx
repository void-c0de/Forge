// Eingabefeld: haelt Text, Anhaenge und Vorschlagslisten zusammen. Die Teile stehen in components/eingabe/: Textfeld (Hoehe, Verkleinern),
// Dock (Hinweis, Etappen, Karten darueber), Menues (Knoepfe), Statuszeile (Zahlen darunter), Wartend, Anhaenge.
// Tippen bleibt leicht: Dock und Statuszeile zeichnen dabei nicht neu, der Entwurf geht erst in einer Pause in den Store.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  useStore, getState, send, abortRun, consumeComposerInsert, toast, enqueue, newSession, compress, compressAbort, anyRunActive, selectModel, saveSettings, setDraft, sendOnce, runVerifyNow, exportSession,
  addLocalHarnessMessage, openKeywordHelp, learnFiles, requestPrewarm, checkWarm, startInit, steerActiveRun, steuereOderReihe, insertIntoComposer, startBgTask
} from '../state/store'
import { startbildText } from '../state/neuer-chat'
import { getApi } from '../state/api'
import { neuBei } from '../../../core/chat-ordnung'
import { antwortZiel, useAntwortZiel } from '../state/anfragen'
import { isVerifyTimeoutOutput } from '../../../core/types'
import { kuerzenGesperrt } from '../../../core/kuerzung'
import { basename } from '../lib/paths'
import {
  slashQuery, filterCommands, parseSlashCommand, completeCommand, mentionAt, applyMention, applySymbolMention, extractMentions, joinCwd,
  lastOwnMessage, trimOutput, type SlashCommand
} from '../lib/commands'
import SlashMenu from './SlashMenu'
import FileMention, { type GewaehlteDatei } from './FileMention'
import { dazu, gezogeneOrdner, useBereich, ZIEH_DATEI } from '../state/ordner'
import { erwaehnung } from '../lib/baum'
import EmojiMenu from './EmojiMenu'
import { applyEmoji, emojiQueryAt, emojifyOutsideCode, searchEmoji, type EmojiEntry } from '../../../core/emoji'
import { inlineFileBlock, insertBlocks, mergeAttachmentPaths, parseFileUriList, planDrop, isBinaryFile, isSendableImage, anhangSatz, NO_VISION_REASON } from '../lib/dropfiles'
import type { PromptTemplate } from '../../../core/types'
import { TemplatePicker } from './TemplateMenu'
import { autoValues, fillTemplate, findTemplate, insertTemplateText, matchTemplates, templateQuery } from '../lib/templates'
import { useTemplates, loadTemplates, getTemplates } from '../state/templates'
import { expandPastes, inlinePaste, insertPaste, isLargePaste, livePastes, removePaste, type PastedText } from '../lib/pastechips'
import { AttachmentChips, GedaechtnisChip, PasteChips } from './eingabe/Anhaenge'
import { setzeWeiterbau, useWeiterbau } from '../state/weiterbauen'
import { fileBase64, ipcFehler as errMsg } from '../lib/bilddazu'
import { anhaengeVon, haengeAn, MAX_ATTACHMENTS, setzeAnhaenge, useAnhaenge } from '../state/anhaenge'
import { holeZitateZurueck, nimmZitate, NEUER_CHAT, useZitate, zitatBilder, zitateVon, zitatOrt, zurueckInsFeld } from '../state/zitate'
import type { NachrichtZitate } from '../../../core/zitat'
import { offeneBlaseUebernehmen } from './zitat/Zitieren'
import Zitatkarten from './zitat/Karten'
import Dock from './eingabe/Dock'
import ChatBreite from './eingabe/ChatBreite'
import Statuszeile from './eingabe/Statuszeile'
import Textfeld from './eingabe/Textfeld'
import { KopieKnopf, ModellMenue, ModusMenue, PlusMenue, SendeKnoepfe } from './eingabe/Menues'
import { SprechKarte, SprechKnopf, SprechZeile } from './eingabe/Sprechen'
import { meldeSprechFeld, useSprechen } from '../state/sprache'
import { sprachEinsatz } from '../../../core/sprache'

export { AttachmentChips, ImageThumb, PasteChips } from './eingabe/Anhaenge'
export { SteerList, STEER_CANCEL_TIP, STEER_EDIT_TIP, STEER_NOW_TIP } from './eingabe/Wartend'
export { MODES } from '../lib/modus'

/** Einfuegetexte je Unterhaltung (bleiben beim Wechsel der Unterhaltung wie der Entwurf erhalten, nur im Arbeitsspeicher). */
const pasteStore = new Map<string, PastedText[]>()
const ENTWURF_MS = 300
/** Stand die Schreibmarke zuletzt im Eingabefeld? (Das Feld wird beim Wechsel des Chats neu gebaut und verliert sie dabei.) */
let hatteFokus = false
if (typeof document !== 'undefined') document.addEventListener('focusin', (e) => { hatteFokus = e.target instanceof HTMLTextAreaElement && !!e.target.closest('.composer .feld') })
const NO_PASTES: PastedText[] = []

/**
 * Welle 31: Einfuegen (Strg+V) mit Dateien - 'text' = normal als Text einfuegen (Bild aus dem Browser mit Text daneben, Modell ohne
 * Bildverstaendnis), 'all' = alle Dateien uebernehmen (Bilder werden bei faehigem Modell gespeichert, sonst abgelehnt), 'nonImages' =
 * nur die Nicht-Bilder, null = keine Dateien.
 */
export function planPaste(files: { name: string; type: string }[], hasText: boolean, vision: boolean): 'text' | 'all' | 'nonImages' | null {
  if (!files.length) return null
  const nonImages = files.filter((f) => !isBinaryFile(f.name, f.type) || !f.type.startsWith('image/'))
  if (vision && files.some((f) => isSendableImage(f.name, f.type))) return 'all'
  if (!nonImages.length && hasText) return 'text'
  return nonImages.length ? 'nonImages' : 'all'
}

/** Einfuegen ins Eingabefeld: anhaengen (Zitat) bzw. voranstellen (Pruefung Welle 14: "/plan " wirkt nur am Anfang). */
export function mergeComposerInsert(cur: string, insert: { text: string; prepend?: boolean; inline?: boolean }): string {
  if (insert.prepend) return insert.text && !cur.trimStart().startsWith(insert.text.trim()) ? insert.text + cur.trimStart() : cur
  if (insert.inline) return (cur.trim() ? cur.replace(/\s*$/, '') + ' ' : '') + insert.text
  return (cur.trim() ? cur.replace(/\s*$/, '') + '\n\n' : '') + insert.text
}

export default function Composer(): React.JSX.Element {
  const [text, setTextRaw] = useState('')
  // Welle 6: absolute Pfade der angehaengten Referenzdateien (werden mit der Nachricht gesendet, dann geleert).
  const bau = useWeiterbau() // Welle 85: Eintrag aus „Weiterbauen“
  const { dateien: attachments, erwaehnt: mentions } = useAnhaenge() // je Chat gemerkt (state/anhaenge.ts)
  const setAttachments = (v: readonly string[] | ((cur: readonly string[]) => readonly string[])): void => setzeAnhaenge({ dateien: typeof v === 'function' ? v(anhaengeVon().dateien) : v })
  const setMentions = (f: (cur: Readonly<Record<string, string>>) => Record<string, string>): void => setzeAnhaenge({ erwaehnt: f(anhaengeVon().erwaehnt) })
  // Welle 7: per "@datei" gewaehlte Dateien (relativer Pfad -> absoluter Pfad): nur noch im Text vorhandene werden angehaengt.
  // QoL: grosse Einfuegetexte (Platzhalter im Text -> voller Text beim Senden), je Unterhaltung gemerkt
  const [pastes, setPastesRaw] = useState<PastedText[]>(NO_PASTES)
  const pastesRef = useRef(pastes)
  pastesRef.current = pastes
  const setPastes = useCallback((next: PastedText[]): void => {
    pastesRef.current = next
    setPastesRaw(next)
    pasteStore.set(getState().session?.id ?? getState().entwurf ?? '', next)
  }, [])
  const [caret, setCaret] = useState(0)
  // Hervorgehobener Eintrag in /-Menue bzw. @-Liste; "closedFor" = Text, bei dem Esc das Menue geschlossen hat.
  const [menuIndex, setMenuIndex] = useState(0)
  const [menuClosedFor, setMenuClosedFor] = useState<string | null>(null)
  const activeRunId = useStore((s) => s.activeRunId)
  const sessionId = useStore((s) => s.session?.id ?? null)
  const draftCwd = useStore((s) => s.draftCwd)
  const msgCount = useStore((s) => s.session?.messages.length ?? 0)
  const ziel = useAntwortZiel()
  const zitate = useZitate() // Welle 74: Karten ueber dem Text
  const bereich = useBereich()
  // Welle 72: Unterhaltung geoeffnet bzw. Lauf beendet -> nur nachsehen, ob der Stand schon im KV-Cache liegt (es wird nichts gesendet;
  // vorher las jedes Anklicken eines alten Chats ihn ganz ein und verdraengte den aktuellen). Vorgewaermt wird beim Tippen (onChange).
  useEffect(() => { if (!activeRunId) checkWarm() }, [sessionId, draftCwd, activeRunId, msgCount])
  const ta = useRef<HTMLTextAreaElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  // Text setzen; als Entwurf des Chats landet er erst in einer Tipp-Pause im Store (jede Aenderung dort laesst die ganze Oberflaeche
  // nachrechnen). Beim Wechsel des Chats und beim Verlassen sofort. textRef statt Updater-Funktion, damit nichts waehrend des Renderns passiert.
  const textRef = useRef(text)
  textRef.current = text
  const entwurf = useRef<{ sid: string; text: string; uhr: ReturnType<typeof setTimeout> } | null>(null)
  const merken = useCallback((): void => {
    const e = entwurf.current
    if (!e) return
    clearTimeout(e.uhr)
    entwurf.current = null
    const voll = expandPastes(e.text, livePastes(e.text, pastesRef.current)) // nach einem Neustart gibt es die Platzhalter nicht mehr
    if (e.sid === NEUER_CHAT) startbildText(e.text, voll) // ab jetzt hat der neue Chat eine Zeile in der Leiste
    else setDraft(e.sid, e.text, voll)
  }, [])
  const setText = useCallback((v: string | ((cur: string) => string)): void => {
    const next = typeof v === 'function' ? v(textRef.current) : v
    textRef.current = next
    setTextRaw(next)
    const sid = getState().session?.id ?? getState().entwurf ?? NEUER_CHAT
    if (entwurf.current) clearTimeout(entwurf.current.uhr)
    entwurf.current = { sid, text: next, uhr: setTimeout(merken, next ? ENTWURF_MS : 0) }
  }, [merken])
  useEffect(() => {
    window.addEventListener('pagehide', merken)
    return () => { window.removeEventListener('pagehide', merken); merken() }
  }, [merken])

  // Schreibmarke: im neuen Chat gleich da; nach dem ersten Senden (das Feld wird dabei neu gebaut) dort, wo sie war
  useEffect(() => {
    if (!sessionId || hatteFokus) ta.current?.focus({ preventScroll: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const focusEnd = (pos?: number): void => {
    setTimeout(() => {
      const el = ta.current
      if (!el) return
      el.focus()
      const p = pos ?? el.value.length
      el.selectionStart = el.selectionEnd = p
      setCaret(p)
    }, 0)
  }

  // Entwurf je Chat: beim Wechsel der Unterhaltung den gemerkten Text laden (Anhaenge und Zitate wechseln von selbst mit).
  const ort = useStore((s) => s.session?.id ?? s.entwurf) // Chat bzw. neuer Chat, in dem noch nichts abgeschickt wurde
  const prevSession = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (prevSession.current === ort) return
    merken() // was eben noch getippt wurde, gehoert zum vorigen
    const draft = ort ? getState().drafts[ort] ?? '' : ''
    const eben = prevSession.current === null && !sessionId && draft === textRef.current // auf dem Startbild getippt: nur die Zeile kam dazu
    prevSession.current = ort
    if (eben) return
    textRef.current = draft
    setTextRaw(draft)
    const keep = pasteStore.get(ort ?? '') ?? NO_PASTES
    pastesRef.current = keep
    setPastesRaw(keep)
    setMenuClosedFor(null)
    setCaret(draft.length)
  }, [ort])

  // ---- Welle 96: Sprechen statt tippen. Der erkannte Text kommt an die Schreibmarke (Markiertes wird ersetzt), vorhandener Text bleibt.
  // Eingesetzt wird wie getippt (insertText): so nimmt Strg Z ihn in einem Schritt wieder heraus. Abgeschickt wird nie von selbst.
  const spricht = useSprechen((s) => s.phase !== 'ruhe')
  useEffect(() => meldeSprechFeld((erkannt) => {
    const el = ta.current
    if (!el) return
    el.focus({ preventScroll: true })
    const a = Math.min(el.selectionStart ?? el.value.length, el.value.length)
    const b = Math.max(a, Math.min(el.selectionEnd ?? a, el.value.length))
    const stueck = sprachEinsatz(el.value.slice(0, a), el.value.slice(b), erkannt)
    if (!stueck) return
    el.setSelectionRange(a, b)
    let drin = false
    try { drin = typeof document.execCommand === 'function' && document.execCommand('insertText', false, stueck) } catch { drin = false }
    if (!drin) { setText(el.value.slice(0, a) + stueck + el.value.slice(b)); focusEnd(a + stueck.length) } // ohne insertText (Tests): direkt setzen
  }), [setText]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Welle 14 Teil 3: Textdateien ziehen/einfuegen ----
  const [dragOver, setDragOver] = useState(false)
  /** Stelle eines gerade getippten „@“ (dann ist der Dateibaum darueber offen). */
  const [mentionTyped, setMentionTyped] = useState<number | null>(null)
  // Welle 31: versteht das aktuelle Modell Bilder? (Main: Einstellung + /props bzw. --mmproj; ohne Main = nein)
  const visionRef = useRef(false)
  const refreshVision = async (): Promise<boolean> => {
    try {
      const f = getApi().files2.vision
      visionRef.current = f ? (await f()) === true : false
    } catch { visionRef.current = false }
    return visionRef.current
  }
  useEffect(() => { void refreshVision() }, [])
  /** Pfade anhaengen (wie die Büroklammer), hoechstens MAX_ATTACHMENTS. */
  const addPaths = (paths: string[]): void => {
    const r = mergeAttachmentPaths([...anhaengeVon().dateien], paths, MAX_ATTACHMENTS)
    setAttachments(r.next)
    if (r.overflow) toast(`Höchstens ${MAX_ATTACHMENTS} Dateien pro Nachricht – ${r.overflow} weggelassen.`, 'error')
  }
  /** Gezogene/eingefuegte Dateien: mit Pfad -> Anhang, ohne Pfad (z. B. aus dem Browser) -> Text ins Eingabefeld. */
  const handleFiles = async (files: File[], dirs: boolean[] = []): Promise<void> => {
    const api = getApi()
    // Welle 31: Bilder nur bei einem Modell mit Bildverstaendnis (sonst Ablehnung wie bisher)
    const vision = files.some((f) => isSendableImage(f.name, f.type)) ? await refreshVision() : false
    const plan = planDrop(files.map((f, i) => ({ name: f.name, path: api.files2.pathFor?.(f) ?? '', size: f.size, type: f.type, isDir: dirs[i] === true })), undefined, vision)
    const rejected = [...plan.rejected]
    if (plan.attach.length) addPaths(plan.attach)
    // Welle 31: Bilder ohne Pfad (Zwischenablage, Browser) als Datei speichern lassen und wie eine Datei anhaengen
    for (const i of plan.images) {
      try {
        const save = api.files2.saveImage
        if (!save) throw new Error('nicht verfügbar')
        const r = await save({ name: files[i].name, base64: await fileBase64(files[i]) })
        addPaths([r.path])
      } catch (e) {
        rejected.push({ name: files[i].name || 'Bild', reason: errMsg(e) })
      }
    }
    // Pruefung Welle 15: erst alle Dateien lesen, dann in der Reihenfolge der Auswahl an EINER Cursorposition einfuegen (vorher
    // las jede Datei die noch alte Cursorposition des Feldes - zwei eingefuegte Dateien standen in umgekehrter Reihenfolge)
    const pos = ta.current?.selectionStart ?? textRef.current.length
    const blocks: string[] = []
    for (const i of plan.inline) {
      try {
        const content = await files[i].text()
        if (content.includes('\u0000')) { rejected.push({ name: files[i].name, reason: 'keine Textdatei' }); continue }
        blocks.push(inlineFileBlock(files[i].name, content))
      } catch (e) {
        rejected.push({ name: files[i].name, reason: `nicht lesbar (${(e as Error).message})` })
      }
    }
    if (blocks.length) {
      const r = insertBlocks(textRef.current, Math.min(pos, textRef.current.length), blocks)
      setText(r.text)
      focusEnd(r.caret)
    }
    if (rejected.length) toast(rejected.map((x) => `${x.name}: ${x.reason}`).join(' · '), 'error')
  }
  const handleFilesRef = useRef(handleFiles)
  handleFilesRef.current = handleFiles
  /** Dateien eines Drop-Ereignisses (Ordner erkennen, damit sie nicht als leere Datei ankommen). */
  const dropTransfer = (dt: DataTransfer): void => {
    // Welle 74: Datei aus dem Dateibaum -> @-Erwaehnung; Ordner aus dem Explorer -> gehoert dann zum Chat bzw. Projekt
    const ausBaum = dt.getData(ZIEH_DATEI)
    if (ausBaum) {
      const f = JSON.parse(ausBaum) as { path: string; abs: string }
      if (/\s/.test(f.path)) { insertIntoComposer(erwaehnung(f.path), { inline: true }); addPaths([f.abs]) } else insertIntoComposer(erwaehnung(f.path), { inline: true, mention: { rel: f.path, abs: f.abs } })
      return
    }
    const ordner = gezogeneOrdner(dt)
    if (ordner.length) void dazu(ordner.map((path) => ({ path })))
    const items = Array.from(dt.items ?? []).filter((it) => it.kind === 'file')
    const dirs = items.map((it) => { try { return it.webkitGetAsEntry?.()?.isDirectory === true } catch { return false } })
    const files = Array.from(dt.files ?? [])
    if (files.length > ordner.length) void handleFilesRef.current(files.filter((_, i) => !dirs[i]), [])
  }
  const dropRef = useRef(dropTransfer)
  dropRef.current = dropTransfer
  // Dateien irgendwo ins Fenster ziehen = ins Eingabefeld (Chromium wuerde sie sonst als Seite oeffnen). Nur echte Dateien
  // ("Files"), das Umsortieren der Projekte in der Seitenleiste (Text) bleibt unberuehrt.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types ?? []).some((t) => t === 'Files' || t === ZIEH_DATEI)
    const over = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      setDragOver(true)
      if (t) clearTimeout(t)
      t = setTimeout(() => setDragOver(false), 250)
    }
    const drop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (t) clearTimeout(t)
      setDragOver(false)
      if (e.dataTransfer) dropRef.current(e.dataTransfer)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); if (t) clearTimeout(t) }
  }, [])
  /** Einfuegen (Strg+V): kopierte Dateien anhaengen; reiner Text bleibt normaler Text. */
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const cd = e.clipboardData
    const files = Array.from(cd.files ?? [])
    const plain = cd.getData('text/plain')
    const vision = visionRef.current // Welle 31: zuletzt gelesene Faehigkeit (Einfuegen muss sofort entscheiden)
    const plan = planPaste(files.map((f) => ({ name: f.name, type: f.type })), !!plain, vision)
    if (plan === 'text') return // Bild aus dem Browser kopiert (mit Text daneben, Modell ohne Bildverstaendnis): Text normal einfuegen
    if (plan) {
      e.preventDefault()
      void handleFilesRef.current(plan === 'all' ? files : files.filter((f) => !isBinaryFile(f.name, f.type) || !f.type.startsWith('image/')))
      return
    }
    // Linux: aus dem Dateimanager kopierte Dateien kommen als file://-Liste
    const paths = parseFileUriList(cd.getData('text/uri-list') || plain)
    if (paths?.length) {
      e.preventDefault()
      const ok = paths.filter((p) => !isBinaryFile(p) || (vision && isSendableImage(p)))
      if (ok.length < paths.length) toast(vision ? 'Binärdateien wurden nicht angehängt (nur Textdateien und Bilder).' : `Binärdateien und Bilder wurden nicht angehängt (nur Textdateien; ${NO_VISION_REASON}).`, 'error')
      if (ok.length) addPaths(ok)
      return
    }
    // QoL: grosser Text (ab 25 Zeilen oder ueber 2000 Zeichen) -> Chip statt Textwand; gesendet wird er unveraendert
    if (plain && isLargePaste(plain)) {
      e.preventDefault()
      const el = e.currentTarget
      const r = insertPaste(textRef.current, el.selectionStart ?? textRef.current.length, el.selectionEnd ?? textRef.current.length, plain, livePastes(textRef.current, pastesRef.current))
      setPastes(r.pastes)
      setText(r.text)
      focusEnd(r.caret)
    }
  }

  const pickFiles = async (): Promise<void> => {
    try {
      let picked = await getApi().files2.pick()
      // Welle 31: Bilder nur bei einem Modell mit Bildverstaendnis
      if (picked.some((p) => isSendableImage(p)) && !(await refreshVision())) {
        const imgs = picked.filter((p) => isSendableImage(p))
        toast(`${imgs.map((p) => basename(p)).join(', ')}: ${NO_VISION_REASON}`, 'error')
        picked = picked.filter((p) => !isSendableImage(p))
      }
      if (!picked.length) return
      setAttachments((cur) => {
        const next = [...cur, ...picked.filter((p) => !cur.includes(p))]
        if (next.length > MAX_ATTACHMENTS) toast(`Höchstens ${MAX_ATTACHMENTS} Dateien pro Nachricht – die übrigen wurden weggelassen.`, 'error')
        return next.slice(0, MAX_ATTACHMENTS)
      })
    } catch (e) {
      toast(`Datei anhängen fehlgeschlagen: ${(e as Error).message}`, 'error')
    }
  }

  // Strg+. (Abbrechen) laeuft seit Welle 18 ueber die zentralen Tastenkuerzel (lib/shortcuts.ts, eigene Belegung moeglich)

  // Einfuegen aus der Auswahl-Leiste (Zitat + Antwort)
  const insert = useStore((s) => s.composerInsert)
  useEffect(() => {
    if (!insert) return
    if (insert.text) setText((cur) => mergeComposerInsert(cur, insert))
    if (insert.dateien?.length) haengeAn(insert.dateien) // Welle 74: zurueckgekommene Nachricht
    // Welle 41: @-Erwaehnung aus dem Rechtsklick-Menue - die Datei geht beim Senden wie bei „@“-Auswahl als Anhang mit
    const m = insert.mention
    if (m) setMentions((cur) => ({ ...cur, [m.rel]: m.abs }))
    consumeComposerInsert()
    focusEnd()
  }, [insert, setText])

  // ---- /-Befehle ----
  const sq = slashQuery(text)
  const slashOpen = sq !== null && menuClosedFor !== text
  const slashItems = slashOpen ? filterCommands(sq) : []
  // ---- Welle 18: /vorlage <anfrage> -> Auswahlliste der Vorlagen ----
  const templates = useTemplates()
  useEffect(() => { void loadTemplates() }, [])
  const tq = !slashOpen ? templateQuery(text) : null
  const templateOpen = tq !== null && menuClosedFor !== text
  const templateItems = templateOpen ? matchTemplates(templates, tq) : []
  // ---- @datei ----
  const mention = !slashOpen && !templateOpen ? mentionAt(text, caret) : null
  // Der Baum oeffnet sich, wenn man ein „@“ tippt - nicht, wenn die Schreibmarke nur an einer vorhandenen Erwaehnung vorbeikommt
  const mentionOpen = mention !== null && mentionTyped === mention.start && menuClosedFor !== text
  // ---- :emoji: (Kurzcode ab 2 Zeichen -> Vorschlagsliste; nur offen, wenn etwas passt) ----
  const emojiQ = !slashOpen && !templateOpen && !mentionOpen ? emojiQueryAt(text, caret) : null
  const emojiItems = emojiQ && menuClosedFor !== text ? searchEmoji(emojiQ.query) : []
  const emojiOpen = emojiQ !== null && emojiItems.length > 0
  const menuKey = slashOpen ? `s:${sq}` : templateOpen ? `t:${tq}` : mentionOpen ? `m:${mention.query}` : emojiOpen ? `e:${emojiQ.query}` : ''
  useEffect(() => { setMenuIndex(0) }, [menuKey])

  /** Welle 18: Vorlage einfuegen - Platzhalter {datei}/{projekt}/{datum} fuellen, den ersten offenen markieren (drueberschreiben). */
  const applyTemplate = (t: PromptTemplate, mode: 'replace' | 'append'): void => {
    const st = getState()
    const { text: filled, open } = fillTemplate(t.text, autoValues({ previewPath: st.preview && !st.previewError ? st.preview.path : null, cwd: st.session?.cwd ?? st.draftCwd }))
    const r = insertTemplateText(textRef.current, filled, mode)
    setText(r.text)
    setMenuClosedFor(null)
    setTimeout(() => {
      const el = ta.current
      if (!el) return
      el.focus()
      const sel = r.select ?? { start: r.text.length, end: r.text.length }
      el.setSelectionRange(sel.start, sel.end)
      setCaret(sel.end)
    }, 0)
    if (open.length) toast(`Vorlage „${t.name}“ eingefügt – Platzhalter ${open.map((p) => `{${p}}`).join(', ')} ausfüllen (der erste ist markiert).`)
  }

  const pickCommand = (cmd: SlashCommand): void => {
    const next = completeCommand(cmd)
    if (next.endsWith(' ')) { setText(next); focusEnd(next.length); return }
    void runCommand(next)
  }

  const pickFile = (f: GewaehlteDatei): void => {
    if (!mention) return
    setMentionTyped(null)
    // Pfad mit Leerzeichen: eine Erwaehnung endete am ersten - er steht dann in Anfuehrungszeichen da, die Datei haengt trotzdem an
    const leer = !f.symbol && /\s/.test(f.path)
    const r = f.symbol ? applySymbolMention(text, mention, caret, f.symbol.name, f.path)
      : leer ? { text: `${text.slice(0, mention.start)}${erwaehnung(f.path)} ${text.slice(caret)}`, caret: mention.start + erwaehnung(f.path).length + 1 }
      : applyMention(text, mention, caret, f.path, false)
    setText(r.text)
    if (leer) addPaths([f.abs])
    else setMentions((cur) => ({ ...cur, [f.path]: f.abs }))
    focusEnd(r.caret)
  }

  const pickEmoji = (e: EmojiEntry): void => {
    if (!emojiQ) return
    const r = applyEmoji(text, emojiQ, caret, e.emoji)
    setText(r.text)
    focusEnd(r.caret)
  }

  /** Alle Anhaenge dieser Nachricht: Buero-Klammer-Dateien + per @ gewaehlte, die noch im Text stehen (max. 8). */
  const collectAttachments = (dazu: readonly string[] = [], frei = MAX_ATTACHMENTS): string[] => {
    const inText = extractMentions(text)
    const fromMentions = Object.entries(mentions).filter(([rel]) => inText.includes(rel)).map(([, abs]) => abs)
    const all = [...new Set([...attachments, ...fromMentions, ...dazu])]
    if (all.length > frei) toast(`Höchstens ${MAX_ATTACHMENTS} Dateien pro Nachricht – die übrigen wurden weggelassen.`, 'error')
    return all.slice(0, Math.max(0, frei))
  }
  /** Welle 74: Zitate dieses Chats vor den Text setzen (samt dem, was in der offenen Blase steht) und die Anhaenge einsammeln. */
  const mitZitat = (eigen: string): { text: string; files: string[]; zitate?: NachrichtZitate; zurueck: (roh: string, eingefuegt: PastedText[]) => void } => {
    offeneBlaseUebernehmen()
    const sid = zitatOrt(getState())
    const z = nimmZitate(eigen || (zitateVon().length ? '' : anhangSatz(attachments)))
    const bilder = zitatBilder(z.liste).length
    const files = collectAttachments(z.dateien, MAX_ATTACHMENTS - bilder)
    // Kam nirgends an: alles zurueck an seinen Chat - auch wenn man inzwischen woanders ist oder schon weitergeschrieben hat
    const zurueck = (roh: string, eingefuegt: PastedText[]): void => {
      holeZitateZurueck(sid, z.liste)
      const platz = zitatOrt(getState()) === sid && !pastesRef.current.length // sonst mit vollem Text statt der Platzhalter
      if (platz) setPastes(eingefuegt)
      zurueckInsFeld(sid, platz ? roh : fullTextVon(roh, eingefuegt), undefined, files)
    }
    return { text: z.text, files, ...(z.zitate ? { zitate: z.zitate } : {}), zurueck }
  }

  const clearInput = (): void => { setText(''); setzeAnhaenge({ dateien: [], erwaehnt: {} }); setPastes(NO_PASTES) }
  /** Text fuer das Senden: Platzhalter der Einfuegetexte durch den vollen Text ersetzen. */
  const fullTextVon = (t: string, p: PastedText[]): string => expandPastes(t, livePastes(t, p))
  const fullText = (t: string): string => fullTextVon(t, pastesRef.current)

  /** „/neu“ bleibt im Projekt dieses Chats bzw. des neuen Chats, der gerade offen ist. */
  const neuerOrt = (): string | null => { const { session, draftCwd } = getState(); return session ? neuBei(session) : draftCwd }
  /** Welle 79: „/usr/bin fehlt …“ ist kein Befehl, sondern eine Nachricht. */
  const trotzdem = useRef<() => void>(() => undefined)
  /** Befehl ausfuehren. Liefert true, wenn das Eingabefeld danach geleert werden soll. */
  const runCommand = async (raw: string): Promise<boolean> => {
    const cmd = parseSlashCommand(raw)
    if (!cmd) return false
    if (!cmd.known) { toast(`Unbekannter Befehl „/${cmd.name}“ – tippe / für die Liste der Befehle.`, 'error', { action: { label: 'Trotzdem senden', run: () => { if (textRef.current.trim() === raw.trim()) trotzdem.current(); else ta.current?.focus() } } }); return false }
    switch (cmd.name) {
      case 'neu':
        clearInput()
        await newSession(neuerOrt())
        return true
      case 'plan': {
        if (!cmd.arg) { toast('Bitte Aufgabe angeben: /plan <Aufgabe> – sie wird nur geplant, nicht umgesetzt.', 'error'); return false }
        const keep = pastesRef.current
        const m = mitZitat(emojifyOutsideCode(fullText(cmd.arg)))
        clearInput()
        const ok = await sendOnce(m.text, 'plan', m.files, m.zitate)
        if (!ok) m.zurueck(raw, keep)
        return ok
      }
      case 'verify': {
        clearInput()
        const r = await runVerifyNow()
        // Pruefung 13c: Zeitlimit ist kein Rot (eigener Status)
        if (r) addLocalHarnessMessage(`Prüfbefehl „${r.command}“ ${r.ok ? 'grün' : isVerifyTimeoutOutput(r.output) ? 'Zeitlimit (kein Rot)' : 'rot'}${r.output.trim() ? ` – ${trimOutput(r.output, 12, 1200)}` : ''}`)
        return true
      }
      case 'komprimieren': {
        // Welle 91: Läuft gerade ein Auftrag, sagt ein Hinweis, warum es jetzt nicht geht - der getippte Text bleibt dann stehen.
        // Sonst steht sofort die Zeile „Fasst den Verlauf zusammen“ im Chat; gewartet wird hier nicht (das Feld ist gleich wieder frei).
        if (anyRunActive()) { toast(kuerzenGesperrt('summarize'), 'info'); return false }
        clearInput()
        void compress('summarize', cmd.arg) // Welle 87: Text dahinter = worauf die Zusammenfassung besonders achten soll
        return true
      }
      case 'modell': {
        // Name laut Server oder ID, beides geht
        const models = getState().models.map((id) => ({ id, name: getState().modelsInfo?.models.find((m) => m.id === id)?.name ?? id }))
        const liste = models.map((m) => m.name).join(', ') || '(keine Liste geladen)'
        if (!cmd.arg) { toast(`Modell wechseln: /modell <name>. Verfügbar: ${liste}`); return false }
        const q = cmd.arg.toLowerCase()
        const passt = (f: (s: string) => boolean): (typeof models)[number] | undefined => models.find((m) => f(m.id.toLowerCase()) || f(m.name.toLowerCase()))
        const hit = passt((s) => s === q) ?? passt((s) => s.includes(q))
        if (!hit) { toast(`Modell „${cmd.arg}“ nicht gefunden. Verfügbar: ${liste}`, 'error'); return false }
        clearInput()
        await selectModel(hit.id)
        toast(`Modell: ${hit.name}`, 'success')
        return true
      }
      case 'stichwoerter':
        clearInput()
        openKeywordHelp(true)
        return true
      case 'denken': {
        const st = getState().settings
        const cur = st.model.thinking ?? 'adaptive'
        const arg = cmd.arg.toLowerCase()
        const label = (v: string): string => (v === 'off' ? 'aus (schneller)' : v === 'auto' ? 'automatisch (immer denken)' : 'adaptiv (erste Runde denken, dann handeln)')
        if (!arg) { toast(`Nachdenken: ${label(cur)}. Ändern: /denken adaptiv | aus | auto`); return false }
        const next = arg === 'aus' ? 'off' : arg === 'auto' ? 'auto' : arg === 'adaptiv' ? 'adaptive' : null
        if (!next) { toast('Bitte „adaptiv“, „aus“ oder „auto“ angeben: /denken adaptiv | aus | auto', 'error'); return false }
        clearInput()
        await saveSettings({ ...st, model: { ...st.model, thinking: next } })
        toast(`Nachdenken: ${label(next)}`, 'success')
        return true
      }
      case 'skill':
        if (!cmd.arg) { toast('Bitte Skill angeben: /skill <name> – die Liste steht in den Einstellungen unter „Skills“.', 'error'); return false }
        setText(`Nutze den Skill ${cmd.arg}: `)
        focusEnd()
        return false
      case 'lernen': {
        clearInput()
        const cwd = getState().session?.cwd ?? ''
        await learnFiles(cmd.arg ? [joinCwd(cwd, cmd.arg.replace(/^["'`]|["'`]$/g, ''))] : undefined)
        return true
      }
      case 'export':
        clearInput()
        await exportSession()
        return true
      case 'init':
        // Welle 14 Teil 2: Vorschlag fuer FORGE.md (Dialog) - geschrieben wird erst nach Freigabe
        clearInput()
        await startInit()
        return true
      case 'vorlage': {
        // Welle 18: ohne Namen die Auswahlliste oeffnen, mit Namen die passende Vorlage einfuegen
        await loadTemplates()
        if (!cmd.arg) { setText('/vorlage '); setMenuClosedFor(null); focusEnd('/vorlage '.length); return false }
        const t = findTemplate(getTemplates(), cmd.arg)
        if (!t) { toast(`Keine Vorlage „${cmd.arg}“. Anlegen: Text ins Feld schreiben, Rechtsklick, „Als Vorlage speichern …“.`, 'error'); return false }
        applyTemplate(t, 'replace')
        return false
      }
      case 'bg': {
        if (!cmd.arg) { toast('Bitte Aufgabe angeben: /bg <Aufgabe> – läuft im Hintergrund, Hauptchat bleibt frei.', 'error'); return false }
        const keep = pastesRef.current
        const m = mitZitat(emojifyOutsideCode(fullText(cmd.arg)))
        clearInput()
        const ok = await startBgTask(m.text, { attachments: m.files, zitate: m.zitate })
        if (!ok) m.zurueck(raw, keep)
        return ok
      }
      default:
        return false
    }
  }

  /** f liefert false, wenn die Nachricht nirgends ankam: Text, Anhaenge und Zitate stehen dann wieder im Feld. */
  const starten = (f: (text: string, files: string[], zitate?: NachrichtZitate) => void | Promise<boolean>): void => {
    const keep = pastesRef.current
    const t = text.trim()
    if (parseSlashCommand(t)?.known) { toast('Befehle gehen nur mit Enter.'); return }
    const m = mitZitat(emojifyOutsideCode(fullText(t))) // :joy: -> 😂 (nicht in Code)
    if (!m.text) return
    clearInput()
    void Promise.resolve(f(m.text, m.files, m.zitate)).then((ok) => { if (ok === false) m.zurueck(t, keep) })
  }
  const submit = (): void => {
    const t = text.trim()
    offeneBlaseUebernehmen()
    if (!t && !zitateVon().length && !attachments.length) { ta.current?.focus(); return }
    // Forge wartet auf eine Antwort: der Text ist die Antwort (Dateien gehen als Hinweis an den Auftrag hinterher)
    const z = antwortZiel()
    if (z) {
      const m = mitZitat(emojifyOutsideCode(fullText(t)))
      const files = [...zitatBilder(m.zitate?.liste ?? []), ...m.files]
      clearInput()
      z.antworte(m.text)
      if (files.length) void steerActiveRun('Diese Dateien gehören zu meiner Antwort.', files)
      return
    }
    if (t.startsWith('/')) { void runCommand(t); return }
    // waehrend eines Laufs speist send() die Nachricht in den laufenden Auftrag ein (kein Abbruch)
    senden()
  }
  const senden = (): void => starten((full, files, zitate) => void send(full, files, undefined, zitate ? { zitate } : undefined))
  trotzdem.current = senden
  /** Text als eigenen Auftrag nebenher starten, der Chat bleibt frei. */
  const submitBg = (): void => {
    if (!text.trim() && !zitate.length && !attachments.length) { toast('Schreib erst ins Feld, was im Hintergrund laufen soll.'); ta.current?.focus(); return }
    starten((full, files, zitate) => startBgTask(full, { attachments: files, zitate }))
  }
  /** Fuer NACH dem laufenden Auftrag einreihen. */
  const queueLater = (): void => {
    const sid = getState().session?.id
    if (sid) starten((full, files, zitate) => enqueue(sid, full, files, zitate))
  }
  /** Sofort einspeisen - unterbricht nur die laufende Antwort des Modells. */
  const steerNowSubmit = (): void => {
    if (!getState().activeRunId || !getState().session) return submit()
    starten((full, files, zitate) => void steuereOderReihe(full, files, true, zitate))
  }
  /** „+“ → Datei aus dem Ordner / Befehle: das Zeichen ins Feld setzen, die Liste geht dann von selbst auf. */
  const zeichen = (z: '@' | '/'): void => {
    const cur = textRef.current
    const next = z === '/' ? (cur.startsWith('/') ? cur : `/${cur}`) : `${cur}${cur && !/\s$/.test(cur) ? ' ' : ''}@`
    if (z === '@') setMentionTyped(next.length - 1)
    setMenuClosedFor(null)
    setText(next)
    focusEnd(z === '/' ? 1 : next.length)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    const menuItems = slashOpen ? slashItems.length : templateOpen ? templateItems.length : mentionOpen ? 0 : emojiOpen ? emojiItems.length : 0
    if (slashOpen || templateOpen || mentionOpen || emojiOpen) {
      if (e.key === 'Escape') { e.preventDefault(); setMenuClosedFor(text); return }
      if (menuItems > 0) {
        if (e.key === 'ArrowDown') { e.preventDefault(); setMenuIndex((i) => (i + 1) % menuItems); return }
        if (e.key === 'ArrowUp') { e.preventDefault(); setMenuIndex((i) => (i - 1 + menuItems) % menuItems); return }
        if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && (templateOpen || emojiOpen))) {
          e.preventDefault()
          if (slashOpen) pickCommand(slashItems[Math.min(menuIndex, menuItems - 1)])
          else if (templateOpen) applyTemplate(templateItems[Math.min(menuIndex, menuItems - 1)], 'replace')
          else pickEmoji(emojiItems[Math.min(menuIndex, menuItems - 1)])
          return
        }
        if (e.key === 'Tab' && slashOpen) {
          e.preventDefault()
          const next = completeCommand(slashItems[Math.min(menuIndex, menuItems - 1)])
          setText(next)
          focusEnd(next.length)
          return
        }
      }
    }
    // Welle 91: Esc im Eingabefeld bricht ein laufendes Zusammenfassen ab (läuft keines, tut es nichts und Esc geht seinen gewohnten Weg)
    if (e.key === 'Escape' && compressAbort()) { e.preventDefault(); return }
    // Pfeil hoch im leeren Feld: zur Karte darueber, sonst die letzte eigene Nachricht zurueckholen
    const zeilen = e.key === 'ArrowUp' && !text ? document.querySelectorAll<HTMLElement>('.dock-karten .ao:not(:disabled)') : null
    if (zeilen?.length) { e.preventDefault(); zeilen[zeilen.length - 1]!.focus(); return }
    if (e.key === 'ArrowUp' && !text && getState().session) {
      const last = lastOwnMessage(getState().session!.messages)
      if (last) { e.preventDefault(); setText(last); focusEnd(last.length) }
      return
    }
    const strg = e.ctrlKey || e.metaKey
    if (strg && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'u') { e.preventDefault(); void pickFiles(); return }
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    if (strg && e.shiftKey && activeRunId) { e.preventDefault(); steerNowSubmit(); return }
    if (e.altKey && activeRunId) { e.preventDefault(); queueLater(); return }
    if (strg && !text.trim().startsWith('/')) { e.preventDefault(); submitBg(); return }
    if (!e.shiftKey) { e.preventDefault(); submit() }
  }

  const laeuft = activeRunId !== null
  const platzhalter = ziel?.platzhalter ?? (laeuft ? 'Hinweis an den laufenden Auftrag' : 'Auftrag oder Frage')

  return (
    <div className="composer">
      <Dock />
      <SprechKarte />
      <div className={`box${dragOver ? ' drop' : ''}`} ref={boxRef}>
        <ChatBreite box={boxRef} />
        <Zitatkarten />
        {bau && !laeuft && <GedaechtnisChip titel={bau.titel} onRemove={() => setzeWeiterbau(null)} />}
        <AttachmentChips paths={attachments} onRemove={(p) => setAttachments((cur) => cur.filter((x) => x !== p))} />
        <PasteChips
          pastes={livePastes(text, pastes)}
          onRemove={(p) => { setText(removePaste(textRef.current, p)); setPastes(pastesRef.current.filter((x) => x.id !== p.id)); focusEnd() }}
          onInline={(p) => { setText(inlinePaste(textRef.current, p)); setPastes(pastesRef.current.filter((x) => x.id !== p.id)); focusEnd() }}
        />
        {slashOpen && <SlashMenu query={sq} index={menuIndex} onPick={pickCommand} onHover={setMenuIndex} />}
        {templateOpen && <TemplatePicker query={tq} items={templateItems} index={menuIndex} onPick={(t) => applyTemplate(t, 'replace')} onHover={setMenuIndex} />}
        {emojiOpen && <EmojiMenu query={emojiQ.query} items={emojiItems} index={menuIndex} onPick={pickEmoji} onHover={setMenuIndex} />}
        {mentionOpen && <FileMention anchor={boxRef} query={mention.query} onPick={pickFile} onClose={() => { setMenuClosedFor(text); setMentionTyped(null); ta.current?.focus() }} />}
        <Textfeld
          feld={ta} kasten={boxRef} value={text} placeholder={platzhalter} aria-label={platzhalter}
          onChange={(e) => {
            const v = e.target.value
            const at = (e.target.selectionStart ?? 0) - 1
            if (v.length > text.length && v[at] === '@') setMentionTyped(at)
            setText(v)
            if (!laeuft) requestPrewarm()
            setCaret(e.target.selectionStart ?? v.length)
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="row">
          {spricht ? <SprechZeile /> : (
            <>
              <PlusMenue dateien={() => void pickFiles()} datei={() => zeichen('@')} befehle={() => zeichen('/')} hintergrund={submitBg} kannDatei={bereich.folders.length > 0} />
              <ModusMenue />
              <KopieKnopf />
              <span className="sp" />
              <ModellMenue />
            </>
          )}
          <SprechKnopf />
          <SendeKnoepfe laeuft={laeuft} hatText={!!text.trim() || zitate.length > 0 || attachments.length > 0} name={ziel?.knopf} senden={submit} jetzt={steerNowSubmit} einreihen={queueLater} stopp={() => void abortRun()} />
        </div>
      </div>
      <Statuszeile />
    </div>
  )
}
