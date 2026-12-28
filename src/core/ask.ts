// Welle 21: Rueckfragen mit Antwort-Auswahl (wie Claude Desktop). Reine Logik ohne Node-Importe - genutzt vom Tool ask_user
// (core/tools/ask_user.ts), von der Karte am PC (renderer AskCard) und, als Kopie, von der Android-App (mobile/src/lib/ask.ts).
//   - Fragen des Modells lesen und bereinigen (1-4 Fragen, je 2-4 Optionen; "Sonstiges" nennt das Modell nicht, Forge fuegt es an)
//   - Auswahl aendern (Einzel-/Mehrfachauswahl), pruefen, ob gesendet werden kann
//   - Antwort als Tool-Ergebnis formulieren ("Frage 1 (Ueberschrift): A, C; Sonstiges: …")
import type { AskAnswer, AskOption, AskQuestion } from './types'

export const ASK_USER_TOOL = 'ask_user'
export const ASK_MAX_QUESTIONS = 4
export const ASK_MAX_OPTIONS = 4
/** Beschriftung der immer vorhandenen Freitext-Option. */
export const ASK_OTHER_LABEL = 'Sonstiges'
/** Anfang des Tool-Ergebnisses mit der Antwort. */
export const ASK_ANSWER_PREFIX = 'Antwort des Benutzers'
/** Tool-Ergebnis, wenn der Lauf waehrend der Frage gestoppt wurde. */
export const ASK_ABORTED = 'Die Rückfrage wurde nicht beantwortet – der Benutzer hat den Auftrag gestoppt.'
/** Tool-Ergebnis ohne Rueckfrage-Kanal (Bench, Tests, Vorwaermen). */
export const ASK_UNAVAILABLE = 'Rückfragen sind hier nicht möglich. Entscheide selbst die sinnvollste Möglichkeit, nenne deine Annahme kurz und arbeite weiter.'

const HEADER_MAX = 40
const QUESTION_MAX = 400
const LABEL_MAX = 80
const DESC_MAX = 240
const OTHER_MAX = 2000

/** Option, die das Modell selbst als "Sonstiges"/"Andere" anbietet - fuegt Forge immer selbst an. */
function isOtherLabel(label: string): boolean {
  return /^(sonstiges?|sonstige antwort|andere[rs]?|anderes?|etwas anderes|other|others|freitext|eigene antwort)\b[\s.:…-]*$/i.test(label.trim())
}

const RECOMMENDED_RE = /\s*[([]\s*(empfohlen|recommended)\s*[)\]]\s*$/i

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
}

function bool(v: unknown): boolean {
  return v === true || v === 1 || (typeof v === 'string' && /^(true|ja|1|yes)$/i.test(v.trim()))
}

/** JSON aus dem Text-Fallback ("questions" als Zeichenkette) lesen; sonst unveraendert. */
function maybeJson(v: unknown): unknown {
  if (typeof v !== 'string') return v
  const t = v.trim()
  if (!t.startsWith('[') && !t.startsWith('{')) return v
  try {
    return JSON.parse(t)
  } catch {
    return v
  }
}

/**
 * Fragen des Modells bereinigen. Liefert die Fragen oder einen deutschen Fehlertext fuer das Modell.
 * Nachsichtig: questions auch als JSON-Text bzw. eine einzelne Frage direkt in den Argumenten; Optionen auch als Text;
 * mehr als 4 Fragen/Optionen werden gekuerzt; "Sonstiges" vom Modell faellt weg; "(empfohlen)" am Label markiert die Empfehlung.
 */
export function parseAskQuestions(args: Record<string, unknown>): AskQuestion[] | string {
  let raw = maybeJson(args.questions)
  if (raw === undefined && (args.question !== undefined || args.options !== undefined)) raw = [args]
  if (raw && !Array.isArray(raw) && typeof raw === 'object') raw = [raw]
  if (!Array.isArray(raw) || raw.length === 0) return 'questions muss eine Liste mit 1–4 Fragen sein, jede mit header, question und 2–4 options.'
  const out: AskQuestion[] = []
  for (let i = 0; i < Math.min(raw.length, ASK_MAX_QUESTIONS); i++) {
    const q = (maybeJson(raw[i]) ?? {}) as Record<string, unknown>
    if (typeof q !== 'object') return `Frage ${i + 1} ist kein Objekt mit header, question und options.`
    const question = clip(str(q.question) || str(q.text) || str(q.frage), QUESTION_MAX)
    if (!question) return `Frage ${i + 1} hat keinen Fragetext (question).`
    const header = clip(str(q.header) || str(q.title) || str(q.ueberschrift) || `Frage ${i + 1}`, HEADER_MAX)
    const optsRaw = maybeJson(q.options ?? q.choices ?? q.optionen ?? q.answers)
    const list = Array.isArray(optsRaw) ? optsRaw : typeof optsRaw === 'string' ? optsRaw.split(/\s*[|;\n]\s*/) : []
    const options: AskOption[] = []
    let recommended: number | undefined
    for (const o of list) {
      const obj = (typeof o === 'object' && o ? o : { label: str(o) }) as Record<string, unknown>
      let label = str(obj.label) || str(obj.title) || str(obj.name)
      const rec = RECOMMENDED_RE.test(label) || bool(obj.recommended)
      label = clip(label.replace(RECOMMENDED_RE, ''), LABEL_MAX)
      if (!label || isOtherLabel(label) || options.some((x) => x.label.toLowerCase() === label.toLowerCase())) continue
      const description = clip(str(obj.description) || str(obj.beschreibung), DESC_MAX)
      if (rec && recommended === undefined) recommended = options.length
      options.push(description ? { label, description } : { label })
    }
    // Welle 74: eine einzige brauchbare Moeglichkeit genuegt (oft "Ja" plus "Andere", und "Andere" ergaenzt Forge selbst) - die Frage
    // erscheint damit und mit dem Freitext. Vorher sah der Benutzer dafuer einen roten Schritt statt der Frage.
    if (!options.length) return `Frage ${i + 1} („${header}“) braucht 2–4 Antwort-Möglichkeiten (options) – „${ASK_OTHER_LABEL}“ mit Freitext fügt Forge selbst hinzu.`
    const kept = options.slice(0, ASK_MAX_OPTIONS)
    // Empfehlung auch als Label oder Index (1-basiert wie in der Anzeige, 0 ebenfalls akzeptiert)
    const r = q.recommended
    if (recommended === undefined && r !== undefined && r !== null && r !== false && r !== '') {
      const byLabel = kept.findIndex((x) => x.label.toLowerCase() === str(r).replace(RECOMMENDED_RE, '').trim().toLowerCase())
      const n = typeof r === 'number' ? r : /^\d+$/.test(str(r).trim()) ? Number(str(r).trim()) : NaN
      recommended = byLabel >= 0 ? byLabel : Number.isInteger(n) ? (n >= 1 && n <= kept.length ? n - 1 : n === 0 ? 0 : undefined) : undefined
    }
    out.push({ header, question, options: kept, multiSelect: bool(q.multiSelect ?? q.multi_select ?? q.multiple), ...(recommended !== undefined && recommended < kept.length ? { recommended } : {}) })
  }
  return out
}

/** Leere Antworten (je Frage nichts gewaehlt). */
export function emptyAskAnswers(questions: readonly AskQuestion[]): AskAnswer[] {
  return questions.map(() => ({ selected: [] }))
}

/** Option an-/abwaehlen: Einzelauswahl ersetzt (und leert "Sonstiges"), Mehrfachauswahl schaltet um. */
export function toggleAskOption(q: AskQuestion, a: AskAnswer, index: number): AskAnswer {
  if (index < 0 || index >= q.options.length) return a
  if (!q.multiSelect) return { selected: [index] }
  const has = a.selected.includes(index)
  const selected = has ? a.selected.filter((x) => x !== index) : [...a.selected, index].sort((x, y) => x - y)
  return { ...a, selected }
}

/** Freitext "Sonstiges" setzen: bei Einzelauswahl ersetzt er die gewaehlte Option. */
export function setAskOther(q: AskQuestion, a: AskAnswer, text: string): AskAnswer {
  const other = text.slice(0, OTHER_MAX)
  return q.multiSelect ? { ...a, other } : { selected: other.trim() ? [] : a.selected, other }
}

/** Ist die Frage beantwortet (Option gewaehlt oder Freitext)? */
export function askAnswered(a: AskAnswer | undefined): boolean {
  return !!a && (a.selected.length > 0 || !!a.other?.trim())
}

/** Alle Fragen beantwortet? (Senden erst dann.) */
export function askComplete(questions: readonly AskQuestion[], answers: readonly AskAnswer[]): boolean {
  return questions.length > 0 && questions.every((_, i) => askAnswered(answers[i]))
}

/** Antworten von aussen (IPC, App) pruefen: je Frage gueltige Indizes, Freitext gekuerzt. Fehlende Fragen = leer. */
export function sanitizeAskAnswers(questions: readonly AskQuestion[], raw: unknown): AskAnswer[] {
  const list = Array.isArray(raw) ? raw : []
  return questions.map((q, i) => {
    const a = (list[i] ?? {}) as { selected?: unknown; other?: unknown }
    const sel = Array.isArray(a.selected) ? a.selected.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < q.options.length) : []
    const uniq = [...new Set(sel)].sort((x, y) => x - y)
    const selected = q.multiSelect ? uniq : uniq.slice(0, 1)
    const other = typeof a.other === 'string' ? a.other.trim().slice(0, OTHER_MAX) : ''
    return other ? { selected, other } : { selected }
  })
}

/** Antwort als Tool-Ergebnis fuer das Modell, z. B. "Frage 1 (Datenbank): PostgreSQL; Sonstiges: mit Migrationen". */
export function formatAskAnswer(questions: readonly AskQuestion[], answers: readonly AskAnswer[]): string {
  const lines = questions.map((q, i) => {
    const a = answers[i] ?? { selected: [] }
    const parts: string[] = []
    const picked = a.selected.filter((x) => x >= 0 && x < q.options.length).map((x) => q.options[x].label)
    if (picked.length) parts.push(picked.join(', '))
    if (a.other?.trim()) parts.push(`${ASK_OTHER_LABEL}: ${a.other.trim().replace(/\s*\n\s*/g, ' / ')}`)
    return `Frage ${i + 1} (${q.header}): ${parts.length ? parts.join('; ') : 'keine Angabe – entscheide selbst sinnvoll'}`
  })
  return `${ASK_ANSWER_PREFIX}:\n${lines.join('\n')}\nArbeite mit diesen Antworten weiter (keine erneute Bestätigung nötig).`
}

/** Kurztext fuer Benachrichtigungen ("Datenbank: Welche Datenbank …"). */
export function askNotifyText(questions: readonly AskQuestion[]): string {
  const q = questions[0]
  if (!q) return ''
  const t = `${q.header}: ${q.question}`
  return (t.length > 140 ? t.slice(0, 139) + '…' : t) + (questions.length > 1 ? ` (+${questions.length - 1} weitere)` : '')
}

/** Tastatur der Karte: Ziffer 1-4 -> Option (0-basiert), sonst null. Die Freitext-Option ist Ziffer options.length + 1. */
export function askKeyIndex(key: string, q: AskQuestion): number | null {
  if (!/^[1-9]$/.test(key)) return null
  const n = Number(key) - 1
  return n <= q.options.length ? n : null
}
