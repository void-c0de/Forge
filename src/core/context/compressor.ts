// Kontext-Kompression (SPEC 5)
import { DEFAULT_CONTEXT_WINDOW, FIND_SYMBOL_TOOL, HARNESS_LOOP_PREFIX, IMAGE_COMPRESSED, PRUEFER_FIX_PREFIX, VERIFY_NEUTRAL, imagePlaceholder, isVerifyTimeoutOutput, type ChatMessage, type ModelConfig, type ToolCall } from '../types'
import { estimateMessagesTokens } from './tokens'
import { chatCompletion } from '../llm/openai-client'
import { HARNESS_TAG } from '../prompts/harness-display'
import { ohneTitelTag } from '../title-tag'
import { langOf, outlineOfLines } from './outline'
import { aufgabeMitZitat } from '../zitat'
import { FILE_EDIT_TOOLS } from '../tools/edit-tools'
import { SKILL_GELADEN_PREFIX, skillGeladen, skillNameAus } from '../skills/wieder'

export const SUMMARY_PREFIX = '[Zusammenfassung des bisherigen Verlaufs]'
// Welle 13c: erledigte und offene Schritte plus naechster Schritt - nach der Kompression soll das Modell weiterarbeiten statt aufzuhoeren
export const SUMMARY_PROMPT =
  'Fasse den bisherigen Verlauf für die Fortsetzung der Aufgabe zusammen, mit diesen Überschriften: Ziel; Erledigte Schritte; Offene Schritte; Nächster Schritt; Geänderte Dateien; Offene Fehler und letztes verify-Ergebnis. Max 300 Wörter.'
/** Welle 13c: Ueberschrift des woertlich behaltenen Auftrags in der Zusammenfassung. */
export const SUMMARY_TASK_LABEL = 'Auftrag (wörtlich):'
/** So viele Zeichen des Auftrags bleiben woertlich erhalten (Anhaenge und Harness-Hinweise fallen weg). */
export const SUMMARY_TASK_MAX_CHARS = 4000

/** Reiner Auftragstext einer Nutzer-Nachricht: ohne angehaengte Dateien ("[Anhang: ...]") und Harness-Hinweise. */
export function taskTextOf(content: string): string {
  return gekuerzt(ohneZusatz(content))
}
const gekuerzt = (t: string): string => (t.length > SUMMARY_TASK_MAX_CHARS ? `${t.slice(0, SUMMARY_TASK_MAX_CHARS)} …` : t)
function ohneZusatz(content: string): string {
  let t = content
  for (const mark of ['\n\n[Anhang:', '\n\n[Harness]']) {
    const i = t.indexOf(mark)
    if (i >= 0) t = t.slice(0, i)
  }
  return t.trim()
}
/** Welle 74: dasselbe fuer eine Nachricht mit Zitaten - die eigenen Worte zuerst, das Zitierte kurz dahinter. */
export function auftragVon(m: Pick<ChatMessage, 'content' | 'zitate'>): string {
  return gekuerzt(aufgabeMitZitat(ohneZusatz(m.content), m.zitate))
}

/** Erste Auftrags-Nachricht (Nutzer, kein Harness-Text, keine fruehere Zusammenfassung) in einer Nachrichtenliste. */
function firstTask(messages: ChatMessage[]): string {
  const m = messages.find((x) => x.role === 'user' && !x.content.startsWith('[Harness]') && !x.content.startsWith(SUMMARY_PREFIX))
  return m ? auftragVon(m) : ''
}

/** Welle 91: Pfad aus der Hinweiszeile einer ausgelagerten Ausgabe (logNote in tools/output.ts: "[Volle Ausgabe (N Zeilen): pfad – …"). */
const VOLLE_AUSGABE = /\[Volle Ausgabe \(\d+ Zeilen\): (\S+) – /g

export const KEEP_TOOL_ROUNDS = 4
const KEEP_TAIL = 6

/** Tool-Ausgaben aelter als die letzten keepRounds (Standard 4) Tool-Runden kuerzen; reasoning aelterer Nachrichten entfernen. */
export function dropToolOutputs(messages: ChatMessage[], keepRounds = KEEP_TOOL_ROUNDS): ChatMessage[] {
  const KEEP = Math.max(1, Math.floor(keepRounds))
  // Tool-Runde = Assistant-Nachricht mit toolCalls
  const roundStarts: number[] = []
  messages.forEach((m, i) => {
    if (m.role === 'assistant' && m.toolCalls?.length) roundStarts.push(i)
  })
  const cutoff = roundStarts.length > KEEP ? roundStarts[roundStarts.length - KEEP] : roundStarts.length ? roundStarts[0] : messages.length
  // Welle 31: Bilder in Nutzer-Nachrichten VOR den letzten KEEP Modellrunden (Assistent-Nachrichten) werden zu Text-Platzhaltern -
  // nur hier, am Komprimierungszeitpunkt. Die Bilddatei bleibt, die Anzeige im Chat zeigt sie weiter (gespeicherter Verlauf).
  const asst: number[] = []
  messages.forEach((m, i) => { if (m.role === 'assistant') asst.push(i) })
  const imageCutoff = asst.length >= KEEP ? asst[asst.length - KEEP] : 0
  const skillCalls = new Set(messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).filter((c) => c.name === 'use_skill').map((c) => c.id) : [])))
  return messages.map((m, i) => {
    if (i < imageCutoff && m.role === 'user' && m.images?.length && !m.imagesDropped) return withoutImages(m)
    if (i >= cutoff) return m
    if (m.role === 'tool' && !m.content.startsWith('[Ausgabe entfernt') && !m.content.startsWith(OUTLINE_PREFIX) && !m.content.startsWith(SKILL_GELADEN_PREFIX)) {
      // Welle 90: eine geladene Anleitung wird zu einer Zeile mit dem Namen (der Lauf haengt die Anleitung danach einmal wieder an)
      const skill = m.toolCallId && skillCalls.has(m.toolCallId) && m.ok !== false ? skillNameAus(m.content) : ''
      if (skill) return { ...m, content: skillGeladen(skill), tokens: undefined }
      const kept = readFileOutline(m.content)
      if (kept) return { ...m, content: kept, tokens: undefined }
      const lines = m.content.split('\n').length
      const ok = !/^(VERIFY (?:ZIEL )?ROT|TIMEOUT|exit [1-9-]|Hash-Konflikt|Datei nicht|Pfad außerhalb|Tool-Fehler|Unbekanntes)/.test(m.content)
      // Welle 91: lag die volle Ausgabe in einer Datei, bleibt der Pfad stehen (das Modell kann dort gezielt nachlesen)
      // der Hinweis von Forge haengt hinter der Ausgabe: der letzte Treffer gilt (davor kann ein gleicher Text aus dem Befehl stehen)
      const voll = [...m.content.matchAll(VOLLE_AUSGABE)].at(-1)?.[1]
      return { ...m, content: `[Ausgabe entfernt – ${lines} Zeilen, ${ok ? 'ok' : 'Fehler'}${voll ? ` – volle Ausgabe: ${voll}` : ''}]`, tokens: undefined }
    }
    if (m.role === 'assistant' && m.reasoning) {
      const copy = { ...m }
      delete copy.reasoning
      return copy
    }
    return m
  })
}

// ---- Welle 72: selten und tief komprimieren ----
/** Kopf der Zeilen, zu denen aeltere reine Lese-Runden bei einer Kompression zusammengezogen werden. */
export const READ_LOG_PREFIX = `${HARNESS_TAG} Früher gelesen (Inhalt gekürzt – bei Bedarf gezielt neu lesen)`
/** Werkzeuge, deren alte Aufrufe nur als Zeile "was wurde gelesen" uebrig bleiben muessen (der Inhalt liegt weiter auf der Platte). */
const FOLD_TOOLS = new Set(['read_file', 'list_files', 'grep', 'outline', 'search_docs', FIND_SYMBOL_TOOL])
/** Welle 91: Kopf der Zeilen, zu denen aeltere Runden schrumpfen, die nur grosse Dateien geschrieben haben. */
export const WRITE_LOG_PREFIX = `${HARNESS_TAG} Früher geschrieben (Inhalt gekürzt – die Dateien liegen im Projekt, bei Bedarf gezielt lesen)`
/** Welle 91: ab so vielen Zeichen Inhalt gilt ein write_file-Aufruf als gross. Kleinere Aufrufe und alle edit_file/multi_edit bleiben
 *  stehen - sie sind das Protokoll dessen, was geaendert wurde. */
export const WRITE_FOLD_MIN_CHARS = 1500
const WRITE_OK = 'geschrieben: '
/** Grosser, gelungener write_file-Aufruf? (Die Ausgabe nennt Pfad und Zeilenzahl: "geschrieben: pfad (N Zeilen)".) */
function grossGeschrieben(c: ToolCall, r: ChatMessage): boolean {
  const inhalt = c.arguments?.content
  return c.name === 'write_file' && typeof inhalt === 'string' && inhalt.length >= WRITE_FOLD_MIN_CHARS && r.content.startsWith(WRITE_OK)
}
/** Zeichen fuer Umrisse in den Lese-Zeilen einer Kompression (neueste zuerst). */
const READ_LOG_OUTLINE_CHARS = 2400

/** Eine Lese-Zeile: Werkzeug, Ziel und Bereich; outline = Deklarationen der gelesenen Stelle ('' = keine). */
function readLogEntry(call: ToolCall, output: string): { head: string; outline: string } {
  const a = call.arguments ?? {}
  const m = READ_HEAD.exec(output.split('\n', 1)[0] ?? '')
  if (call.name === 'read_file' && m) {
    const rows = output.split('\n').slice(1).flatMap((l) => {
      const x = /^(\d+)\|(.*)$/.exec(l)
      return x ? [{ n: Number(x[1]), text: x[2]! }] : []
    })
    const names = outlineOfLines(rows, langOf(m[1]!), 12).map((l) => l.replace(/^0*(\d+)\| */, '$1: ').replace(/\s*\{\s*$/, '').slice(0, 60))
    return { head: `read_file ${m[1]} Zeilen ${m[2]}-${m[3]} von ${m[4]}`, outline: names.join('; ') }
  }
  const files = Array.isArray(a.files) ? a.files.map((f) => String((f as { path?: unknown } | null)?.path ?? '')).filter(Boolean).join(', ') : ''
  const what = [a.pattern ?? a.query ?? a.name, a.path ?? files].filter((x) => typeof x === 'string' && x).join(' in ')
  return { head: `${call.name}${what ? ` ${String(what).slice(0, 160)}` : ''}`, outline: '' }
}

/**
 * Kompression in EINEM tiefen Schritt (Welle 72), ohne Modellaufruf: Nur die juengsten Tool-Runden bis keepTokens bleiben ganz (immer
 * mindestens die letzte - die hat das Modell noch nicht gesehen). Aeltere Ausgaben werden gekuerzt (dropToolOutputs), und aeltere reine
 * Lese-Runden schrumpfen auf eine Zeile je Datei. Frueher blieben nach jeder Kompression ~75 % stehen, und nach wenigen Runden kam die
 * naechste - jedes Mal musste das Modell den halben Verlauf neu einlesen. Auftraege, Aenderungen, Befehle, Pruefergebnisse und Antworten
 * bleiben an ihrem Platz.
 */
export function compactHistory(messages: ChatMessage[], keepTokens: number): ChatMessage[] {
  const starts = messages.flatMap((m, i) => (m.role === 'assistant' && m.toolCalls?.length ? [i] : []))
  if (!starts.length) return dropToolOutputs(messages, 1)
  let keep = 1
  for (let used = estimateMessagesTokens(messages.slice(starts[starts.length - 1])); keep < starts.length; keep++) {
    used += estimateMessagesTokens(messages.slice(starts[starts.length - 1 - keep], starts[starts.length - keep]))
    if (used > keepTokens) break
  }
  const cutoff = starts[starts.length - keep]!
  const short = dropToolOutputs(messages, keep)
  const out: ChatMessage[] = []
  const log: { at: number; art: 'lesen' | 'schreiben'; entries: { head: string; outline: string }[]; createdAt: number }[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!
    const calls = i < cutoff && m.role === 'assistant' ? m.toolCalls ?? [] : []
    const results = messages.slice(i + 1, i + 1 + calls.length)
    const passt = calls.length > 0 && m.content.trim().length <= 160 && results.length === calls.length &&
      calls.every((c, k) => results[k]!.role === 'tool' && results[k]!.toolCallId === c.id && results[k]!.ok !== false)
    // Welle 91: eine Runde faltet nur, wenn sie ganz aus Lesen oder ganz aus grossen Schreib-Aufrufen besteht
    const art: 'lesen' | 'schreiben' | '' = !passt ? '' : calls.every((c) => FOLD_TOOLS.has(c.name) && !c.arguments?.new_name) ? 'lesen' : calls.every((c, k) => grossGeschrieben(c, results[k]!)) ? 'schreiben' : ''
    if (!art) {
      // Hinweise des Schleifen-Waechters zu laengst vergangenem Lesen sind ueberholt
      if (!(i < cutoff && m.role === 'user' && m.content.startsWith(HARNESS_LOOP_PREFIX))) out.push(short[i]!)
      continue
    }
    let group = log[log.length - 1]
    if (!group || group.at !== out.length || group.art !== art) log.push((group = { at: out.length, art, entries: [], createdAt: m.createdAt }))
    if (m.content.trim()) group.entries.push({ head: `(${m.content.trim().replace(/\s+/g, ' ')})`, outline: '' })
    calls.forEach((c, k) => group.entries.push(art === 'schreiben' ? { head: results[k]!.content.split('\n', 1)[0]!.slice(0, 240), outline: '' } : readLogEntry(c, results[k]!.content)))
    i += calls.length
  }
  let room = READ_LOG_OUTLINE_CHARS
  for (const g of [...log].reverse()) {
    const lines = [...g.entries].reverse().map((e) => {
      if (!e.outline || e.outline.length > room) return `- ${e.head}`
      room -= e.outline.length
      return `- ${e.head} – ${e.outline}`
    }).reverse()
    out.splice(g.at, 0, { role: 'user', content: `${g.art === 'schreiben' ? WRITE_LOG_PREFIX : READ_LOG_PREFIX}:\n${lines.join('\n')}`, createdAt: g.createdAt })
  }
  return out
}

/** Welle 31: Nutzer-Nachricht ohne gesendete Bilder, stattdessen "[Bild: name – beim Komprimieren entfernt]" im Text. images bleibt
 *  fuer die Anzeige (und damit die Datei) erhalten, imagesDropped sorgt dafuer, dass sie nie mehr ans Modell gehen. */
export function withoutImages(m: ChatMessage): ChatMessage {
  return { ...m, content: [m.content, ...(m.images ?? []).map((x) => imagePlaceholder(x.name, IMAGE_COMPRESSED))].filter(Boolean).join('\n\n'), tokens: undefined, imagesDropped: true }
}

/** Praefix gekuerzter read_file-Ausgaben (Vertrag fuer den Schleifen-Waechter). */
export const OUTLINE_PREFIX = '[Ausgabe gekürzt'
const READ_HEAD = /^(.+) \(Zeilen (\d+)-(\d+) von (\d+)\)$/
const KEEP_OUTLINE = 25

/** read_file-Ausgabe -> "[Ausgabe gekürzt – pfad Zeilen a-b von N]" + Umriss; sonst null. */
export function readFileOutline(content: string): string | null {
  const all = content.split('\n')
  const h = READ_HEAD.exec(all[0] ?? '')
  if (!h) return null
  const [, path, a, b, n] = h
  const lines: { n: number; text: string }[] = []
  for (const l of all.slice(1)) {
    const mm = /^(\d+)\|(.*)$/.exec(l)
    if (mm) lines.push({ n: Number(mm[1]), text: mm[2] })
  }
  const outline = outlineOfLines(lines, langOf(path), KEEP_OUTLINE)
  const body = outline.length ? outline.join('\n') : '(keine Deklarationen erkannt)'
  return `${OUTLINE_PREFIX} – ${path} Zeilen ${a}-${b} von ${n}]\nUmriss:\n${body}`
}

/** Welle 69: Platz fuer die Zusammenfassung (vorher 1024 - reichte nicht, wenn das Modell trotz noThinking nachdachte). */
const SUMMARY_MAX_TOKENS = 4096

/** Welle 87: „/komprimieren <Text>“ - so viele Zeichen des Wunsches gehen hoechstens an die Anweisung. */
export const SUMMARY_FOKUS_MAX = 300
/** Welle 87: der Wunsch des Benutzers woertlich als ein Satz hinter der Anweisung ('' = keiner; dann bleibt die Anweisung Byte fuer Byte wie bisher). */
export function fokusSatz(fokus?: string): string {
  const t = (fokus ?? '').trim().slice(0, SUMMARY_FOKUS_MAX)
  return t ? ` Achte besonders auf: ${t}` : ''
}

/** Ein Zusammenfassungs-Aufruf (ohne Nachdenken). Leere Antwort = Fehler: sonst ersetzte ein leerer Text den ganzen Verlauf. */
async function summarizeText(text: string, model: ModelConfig, signal?: AbortSignal, fokus = ''): Promise<string> {
  const res = await chatCompletion(
    {
      model: { ...model, maxTokens: Math.min(model.maxTokens, SUMMARY_MAX_TOKENS) },
      messages: [
        { role: 'system', content: 'Du fasst Verlaeufe eines Coding-Agenten knapp zusammen.', createdAt: Date.now() },
        { role: 'user', content: `${SUMMARY_PROMPT}${fokus}\n\n---\n${text}`, createdAt: Date.now() }
      ],
      signal,
      noThinking: true,
      reasoningBudget: 0,
      cacheTag: 'Zusammenfassung'
    },
    {}
  )
  return brauchbar(ohneTitelTag(res.content).trim(), res.finishReason)
}

/** Welle 91: darunter ist eine Antwort im Lauf keine Zusammenfassung (ein Satz wie „Alles erledigt.“ ersetzte sonst den ganzen Verlauf). */
export const SUMMARY_MIN_CHARS = 40
/** Text einer Zusammenfassung oder Fehler: leer oder vom Server nach der Token-Grenze abgeschnitten (Endgrund „length“); mit mindest
 *  auch winzig - nur dort, wo danach das kostenlose Kuerzen einspringt (automatisches Kuerzen im Lauf). */
function brauchbar(text: string, endgrund: string | null, mindest = false): string {
  if (!text) throw new Error('Zusammenfassung war leer')
  if (endgrund === 'length') throw new Error('Zusammenfassung wurde abgeschnitten')
  if (mindest && text.length < SUMMARY_MIN_CHARS) throw new Error('Zusammenfassung war zu kurz')
  return text
}

/** Welle 27 Punkt 14: Anweisung, die an den Verlauf angehaengt wird (Zusammenfassung als Fortsetzung - Hauptpraefix im Cache). */
export const SUMMARY_HARNESS_PREFIX = `${HARNESS_TAG} Zusammenfassung des Verlaufs (nur Text, KEIN Tool-Aufruf)`

/** Zusammenfassung als Fortsetzung der Unterhaltung: prefix = genau der zuletzt gesendete Verlauf, gleiche Tools (tool_choice none). */
async function summarizeConversation(conv: { prefix: ChatMessage[]; tools?: object[] }, model: ModelConfig, signal?: AbortSignal, fokus = '', mindest = false): Promise<string> {
  const res = await chatCompletion(
    {
      model: { ...model, maxTokens: Math.min(model.maxTokens, SUMMARY_MAX_TOKENS) },
      messages: [...conv.prefix, { role: 'user', content: `${SUMMARY_HARNESS_PREFIX}:\n${SUMMARY_PROMPT} Halte dich nur an den Verlauf oben.${fokus}`, createdAt: Date.now() }],
      ...(conv.tools?.length ? { tools: conv.tools, toolChoice: 'none' as const } : {}),
      signal,
      noThinking: true,
      reasoningBudget: 0,
      cacheTag: 'Zusammenfassung'
    },
    {}
  )
  return brauchbar(ohneTitelTag(res.content.replace(/<tool_call>[\s\S]*$/, '')).trim(), res.finishReason, mindest)
}

/** Zeichen-Budget je Zusammenfassungs-Aufruf: etwa 60 % des Kontextfensters (Rest fuer Prompt/Antwort). Unbekanntes Fenster -> 77824 (Welle 13b). */
export function summaryChunkChars(model: ModelConfig): number {
  const win = model.contextWindow > 0 ? model.contextWindow : DEFAULT_CONTEXT_WINDOW
  return Math.max(8000, Math.floor(win * 0.6 * 3.5))
}

/** Alle Nachrichten ausser Systemprompt und den letzten 6 durch Modell-Zusammenfassung ersetzen.
 *  Welle 8 Fix: der Verlauf wird vorher ohne alte Tool-Ausgaben gebildet und bei Bedarf STUECKWEISE zusammengefasst
 *  (jeder Aufruf passt ins Kontextfenster), sonst lehnt der Server mit "exceeds the available context size" ab.
 *  Welle 13c: der Auftrag (o.task, sonst die erste Auftrags-Nachricht) bleibt woertlich in der Zusammenfassung erhalten.
 *  Welle 87: o.fokus = Wunsch des Benutzers aus „/komprimieren <Text>“ (ein Satz hinter der Anweisung).
 *  Welle 91: o.ohneZweitaufruf = scheitert die Zusammenfassung als Fortsetzung (o.conversation), wirft summarize, statt es mit eigenem
 *  Prompt noch einmal zu versuchen (automatisches Kuerzen im Lauf; der Knopf „Zusammenfassen“ behaelt den zweiten Versuch). */
export async function summarize(messages: ChatMessage[], model: ModelConfig, signal?: AbortSignal, o: { task?: string; conversation?: { prefix: ChatMessage[]; tools?: object[] }; fokus?: string; ohneZweitaufruf?: boolean } = {}): Promise<ChatMessage[]> {
  const fokus = fokusSatz(o.fokus)
  const sys = messages.filter((m) => m.role === 'system')
  const rest = dropToolOutputs(messages).filter((m) => m.role !== 'system')
  if (rest.length <= KEEP_TAIL) return messages
  const head = rest.slice(0, rest.length - KEEP_TAIL)
  const tail = rest.slice(rest.length - KEEP_TAIL)
  // Verlauf als Text, Tool-Verweise ohne Antwort vermeiden
  const parts = head.map((m) => {
    const tc = m.toolCalls?.length ? ' ' + JSON.stringify(m.toolCalls.map((c) => ({ name: c.name, args: c.arguments }))) : ''
    return `${m.role.toUpperCase()}: ${m.content.slice(0, 4000)}${tc}`
  })
  const limit = summaryChunkChars(model)
  // Welle 27 Punkt 14: als Fortsetzung des Verlaufs (liest nur die Anweisung neu ein); scheitert das, eigener Prompt wie bisher
  let viaConv = ''
  if (o.conversation?.prefix.length) {
    try {
      viaConv = await summarizeConversation(o.conversation, model, signal, fokus, o.ohneZweitaufruf)
    } catch (e) {
      // Welle 91: am laufenden Verlauf kein zweiter Aufruf mit fremdem Systemprompt - er wuerfe den Chat vom einzigen Cache-Platz
      if (signal?.aborted || o.ohneZweitaufruf) throw e
    }
  }
  const chunks: string[] = []
  let cur = ''
  for (const p of parts) {
    const piece = p.length > limit ? p.slice(0, limit) : p
    if (cur && cur.length + piece.length + 2 > limit) {
      chunks.push(cur)
      cur = ''
    }
    cur += (cur ? '\n\n' : '') + piece
  }
  if (cur) chunks.push(cur)
  let text: string
  if (viaConv) text = viaConv
  else if (chunks.length === 1) text = await summarizeText(chunks[0], model, signal, fokus)
  else {
    const partial: string[] = []
    for (let i = 0; i < chunks.length; i++) partial.push(`Teil ${i + 1}/${chunks.length}:\n${await summarizeText(chunks[i], model, signal, fokus)}`)
    const joined = partial.join('\n\n')
    text = joined.length > limit ? await summarizeText(joined.slice(0, limit), model, signal, fokus) : await summarizeText(joined, model, signal, fokus)
  }
  // Auftrag woertlich behalten - ausser er steht ohnehin noch im behaltenen Ende des Verlaufs
  const task = o.task !== undefined ? taskTextOf(o.task) : firstTask(head)
  const taskInTail = !!task && tail.some((m) => m.role === 'user' && auftragVon(m) === task)
  const taskBlock = task && !taskInTail ? `${SUMMARY_TASK_LABEL}\n${task}\n\n` : ''
  // Tail darf nicht mit einer Tool-Nachricht ohne zugehoerigen Assistant beginnen
  let safeTail = tail
  while (safeTail.length && safeTail[0].role === 'tool') safeTail = safeTail.slice(1)
  // Welle 91: Dateien, Pruefung und Worte des Benutzers aus dem ungekuerzten Teil, den die Zusammenfassung ersetzt
  const ganz = messages.filter((m) => m.role !== 'system')
  const fest = tatsachen(ganz.slice(0, ganz.length - safeTail.length), task)
  const summary: ChatMessage = { role: 'user', content: `${SUMMARY_PREFIX}\n${taskBlock}${text}${fest ? `\n\n${fest}` : ''}`, createdAt: Date.now() }
  return [...sys, summary, ...safeTail]
}

// ---- Welle 91 (Schritt 24): Tatsachen der Zusammenfassung liefert Forge ----
/** Ueberschriften der Teile, die Forge selbst hinter den Text des Modells haengt (auch zum Weitertragen beim naechsten Zusammenfassen). */
export const SUMMARY_FILES_LABEL = 'Geänderte Dateien (von Forge ermittelt):'
export const SUMMARY_VERIFY_LABEL = 'Letzte Prüfung (von Forge ermittelt):'
export const SUMMARY_USER_LABEL = 'Frühere Nachrichten des Benutzers (wörtlich):'
/** So viele Zeichen bleiben je Nachricht des Benutzers und fuer alle zusammen woertlich; so viele Dateien stehen hoechstens in der Liste. */
export const SUMMARY_USER_MAX_EACH = 1500
export const SUMMARY_USER_MAX_TOTAL = 6000
const SUMMARY_FILES_MAX = 60
/** So steht der Auftrag eines frueheren Laufs unter den Nachrichten des Benutzers, wenn inzwischen ein neuer Auftrag laeuft. */
export const SUMMARY_FRUEHER_LABEL = 'Früherer Auftrag (erster Absatz):'
const DANACH_GEAENDERT = ' – danach wurden noch Dateien geändert'
const WORT = '\n» '

const pfadGleich = (p: string): string => p.trim().replace(/\\/g, '/').replace(/^\.\//, '')
/** Zeile unter einer Ueberschrift bzw. die "- "-Zeilen darunter aus einer frueheren Zusammenfassung. */
function teilAus(text: string, label: string): string[] {
  const i = text.indexOf(`\n${label}`)
  if (i < 0) return []
  const rest = text.slice(i + 1 + label.length)
  const erste = rest.split('\n', 1)[0]!.trim()
  if (erste) return [erste]
  return rest.slice(1).split('\n\n', 1)[0]!.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))
}

/**
 * Was Forge aus dem zusammengefassten Teil sicher weiss, als Text hinter der Zusammenfassung ('' = nichts): mit write_file, edit_file
 * oder multi_edit gelungen geaenderte Dateien, das letzte verify-Ergebnis und die Nachrichten des Benutzers woertlich (ohne den Auftrag,
 * der schon oben steht). Aus den Aufrufen gerechnet, kein Modell. Eine fruehere Zusammenfassung in alt traegt ihre Angaben weiter.
 */
export function tatsachen(alt: ChatMessage[], auftrag = ''): string {
  const dateien = new Map<string, string>()
  const merke = (p: string): void => { if (p.trim() && !p.startsWith('… ')) dateien.set(pfadGleich(p), pfadGleich(p)) }
  const aufruf = new Map(alt.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => [c.id, c] as const) : [])))
  let pruefung = ''
  let worte: string[] = []
  for (const m of alt) {
    if (m.role === 'user' && m.content.startsWith(SUMMARY_PREFIX)) {
      teilAus(m.content, SUMMARY_FILES_LABEL).forEach(merke)
      pruefung = teilAus(m.content, SUMMARY_VERIFY_LABEL)[0] ?? pruefung
      const i = m.content.indexOf(`\n${SUMMARY_USER_LABEL}`)
      if (i >= 0) worte = m.content.slice(i).split(WORT).slice(1)
      // Gegenprobe: der Auftrag eines frueheren Laufs stand nur unter „Auftrag (wörtlich)“ und fiele beim naechsten Zusammenfassen weg.
      // Wo er endet, steht nicht im Text (er kann Leerzeilen haben) - sicher sind nur seine Worte bis zur ersten Leerzeile.
      const kopf = `${SUMMARY_PREFIX}\n${SUMMARY_TASK_LABEL}\n`
      const frueher = m.content.startsWith(kopf) ? m.content.slice(kopf.length).split('\n\n', 1)[0]!.trim() : ''
      if (frueher && frueher !== auftrag.split('\n\n', 1)[0]!.trim()) worte.push(`${SUMMARY_FRUEHER_LABEL} ${frueher.length > SUMMARY_USER_MAX_EACH ? `${frueher.slice(0, SUMMARY_USER_MAX_EACH)} …` : frueher}`)
    } else if (m.role === 'user' && m.content.startsWith(WRITE_LOG_PREFIX)) {
      for (const l of m.content.split('\n')) {
        const x = /^- geschrieben: (.+) \(\d+ Zeilen\)/.exec(l)
        if (x) merke(x[1]!)
      }
    } else if (m.role === 'user' && (m.fixRun || m.content.trimStart().startsWith(PRUEFER_FIX_PREFIX))) {
      // Gegenprobe: der Fix-Auftrag des Pruefers ist ein Text von Forge, kein Wort des Benutzers
    } else if (m.role === 'user' && !m.content.startsWith(HARNESS_TAG)) {
      const t = auftragVon(m)
      // der laufende Auftrag steht schon oben (auch wenn dort Hinweise aus dem Lauf dahinter haengen)
      if (t && t !== auftrag && !auftrag.startsWith(`${t}\n`)) worte.push(t.length > SUMMARY_USER_MAX_EACH ? `${t.slice(0, SUMMARY_USER_MAX_EACH)} …` : t)
    } else if (m.role === 'tool') {
      const c = m.toolCallId ? aufruf.get(m.toolCallId) : undefined
      if (c && FILE_EDIT_TOOLS.has(c.name) && m.ok !== false && typeof c.arguments?.path === 'string') {
        merke(c.arguments.path)
        if (pruefung && !pruefung.endsWith(DANACH_GEAENDERT)) pruefung += DANACH_GEAENDERT
      } else if (c?.name === 'verify' && m.content.startsWith('VERIFY')) {
        const stand = isVerifyTimeoutOutput(m.content) ? 'ohne Ergebnis' : m.content.startsWith(VERIFY_NEUTRAL) ? 'neutral' : m.ok === false ? 'rot' : 'grün'
        pruefung = `${stand} – ${m.content.split('\n', 1)[0]!.slice(0, 200)}`
      } else if (c?.name === 'verify' && m.content.startsWith('[Ausgabe entfernt')) {
        // Gegenprobe: die Kopfzeile ist schon weg - nur sagen, was der Rest hergibt (Zeitlimit und „kein Prüfbefehl“ sind kein Rot/Grün)
        pruefung = `${m.content.includes(', Fehler') ? 'rot' : m.ok === false ? 'nicht grün' : 'ohne Fehler'} (Ausgabe schon gekürzt)`
      }
      // jeder andere verify-Text (unterbrochen, abgelehnt, in den Hintergrund verschoben) ist kein Ergebnis: das letzte echte gilt weiter
    }
  }
  const teile: string[] = []
  if (dateien.size) {
    const alle = [...dateien.values()]
    const mehr = alle.length > SUMMARY_FILES_MAX ? [`… und ${alle.length - SUMMARY_FILES_MAX} weitere`] : []
    teile.push(`${SUMMARY_FILES_LABEL}\n${[...alle.slice(0, SUMMARY_FILES_MAX), ...mehr].map((p) => `- ${p}`).join('\n')}`)
  }
  if (pruefung) teile.push(`${SUMMARY_VERIFY_LABEL} ${pruefung}`)
  if (worte.length) {
    // die neuesten zuerst bedienen, ausgegeben wird in der Reihenfolge des Chats
    let frei = SUMMARY_USER_MAX_TOTAL
    let ab = worte.length
    while (ab > 0 && worte[ab - 1]!.length + WORT.length <= frei) frei -= worte[--ab]!.length + WORT.length
    const ohne = ab > 0 ? ` (${ab} ältere ohne Platz)` : ''
    if (ab < worte.length) teile.push(`${SUMMARY_USER_LABEL}${ohne}${worte.slice(ab).map((w) => `${WORT}${w}`).join('')}`)
  }
  return teile.join('\n\n')
}

export function tokensOf(messages: ChatMessage[]): number {
  return estimateMessagesTokens(messages)
}

const sameMessage = (a: ChatMessage, b: ChatMessage): boolean =>
  a.role === b.role && a.createdAt === b.createdAt && a.content === b.content && (a.toolCallId ?? '') === (b.toolCallId ?? '')

/**
 * Welle 13b (N6): Ergebnis einer manuellen Kompression mit dem aktuellen Verlauf zusammenfuehren. Nachrichten, die waehrend des
 * Zusammenfassens hinten dazukamen (z. B. ein Lauf vom Handy), bleiben erhalten. null = der Verlauf hat sich vorne geaendert -
 * dann nichts ueberschreiben.
 */
export function mergeCompressed(original: ChatMessage[], compressed: ChatMessage[], current: ChatMessage[]): ChatMessage[] | null {
  if (current.length < original.length) return null
  for (let i = 0; i < original.length; i++) if (!sameMessage(original[i], current[i])) return null
  return [...compressed, ...current.slice(original.length)]
}
