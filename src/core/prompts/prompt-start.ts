// Welle 72: Prompt-Anfang je Chat einfrieren und Aenderungen hinten anhaengen (rein, ohne Dateizugriff - agent.ts liefert die Angaben).
//
// Warum: Das Modell laeuft auf EINEM Platz auf einer Grafikkarte. Aendert sich vorne im Prompt auch nur ein Zeichen (Tool-Liste,
// Modus, Pruefbefehl, CLAUDE.md …), liest es den ganzen Chat neu ein - bei Hybrid-Modellen immer alles (20 Sekunden und mehr).
// Darum: Systemprompt + Tool-Liste entstehen beim ersten Auftrag und bleiben. Was sich spaeter aendert, steht einmal in der naechsten
// Nachricht: kurze Angaben als "[Harness] Neu: …", geaenderte Regeldateien mit Inhalt im Laufkontext.
import { createHash } from 'node:crypto'
import { HARNESS_TAG } from './harness-display'
import { NO_VERIFY_PROMPT, type ChatMessage, type Mode, type PromptStart, type PromptState } from '../types'
import { normalizeLine, projectMemoryParts, stableAdditiveLines } from '../memory/project'
import type { RuleFile } from '../memory/rules'
import { ordnerNeuigkeiten } from '../ordner'

export const HARNESS_MODE_PREFIX = `${HARNESS_TAG} Modus`
export const HARNESS_NEW_PREFIX = `${HARNESS_TAG} Neu`
/** Bis zu so vielen Zeichen steht eine geaenderte Regeldatei ganz im Hinweis, sonst soll das Modell sie lesen. */
export const RULE_NOTE_MAX_CHARS = 4000

/** Alles, was im Prompt-Anfang steht bzw. welche Werkzeuge gerade gehen - gelesen zu Beginn jedes Auftrags. */
export interface PromptFacts {
  /** Pruefbefehl wie im Systemprompt; null = keiner. */
  verify: string | null
  readBudget: number
  stages: boolean
  directStyle: boolean
  /** Schaltbare Werkzeuge: Name -> an? */
  tools: Record<string, boolean>
  /** Wissensquellen-Liste und Skills (Text im Systemprompt). */
  extras: string
  /** FORGE.md des Projekts ('' = keine bzw. aus). */
  memory: string
  globalRules: string
  /** Welle 74: weitere Ordner des Projekts (ordnerStand: Name, Pfad, Recht je Zeile), '' = nur der Hauptordner. */
  folders?: string
  /** CLAUDE.md/AGENTS.md; readable = liegt im Projektordner (read_file kommt heran). */
  rules: (RuleFile & { readable: boolean })[]
}

/** Welle 85: Stand der Grundregeln im Systemprompt. Neue Chats haben ihn im Start-Stand; alte (ohne den Schlüssel) bekommen einmal REGELN_HINWEIS. */
export const REGELN_STAND = '85'
export const REGELN_HINWEIS = 'du entscheidest selbst, was der Benutzer meint und welche Werkzeuge du brauchst, auch bei Fragen; „## Fertig“ ist nicht mehr nötig – eine Antwort ohne Werkzeug-Aufruf beendet deinen Zug'
/** Welle 85: einmal je Chat, sobald der Titel feststeht (vom Modell gesetzt oder vom Benutzer vergeben) - dann zählt ein <titel> aus einer normalen
 *  Antwort ohnehin nie mehr (core/title.ts mitModellTitel). „Von dir aus“ lässt die versteckte Nachfrage und „Titel neu finden“ unberührt. */
export const TITEL_HINWEIS = 'der Chat hat seinen Titel – er ist nur das Schild in der Chat-Liste; schreib von dir aus keinen <titel> mehr'

/**
 * Welle 95 B: Start-Stand neuer Chats (Schlüssel „anfang“). Ihr Systemprompt hängt nicht mehr vom Ordner ab; Ordner, Prüfbefehl und
 * Projektregeln bekommt das Modell in „[Harness] Projekt …“ direkt vor der ersten Nachricht (Schlüssel „projekt“ an der Nachricht = für
 * welchen Ordner). Ältere Chats (ohne den Schlüssel) haben das alles weiter in ihrem eingefrorenen Systemprompt und bekommen den Teil nie.
 */
export const ANFANG_STAND = '95'
/** Schlüssel des Stands, die im Teil „Projekt“ stehen. */
const istProjektSchluessel = (k: string): boolean => k === 'verify' || k === 'forge' || k === 'learned' || k === 'folders' || k.startsWith('rule:')
/**
 * Stand der Angaben im Teil „Projekt“, so wie er jetzt gilt - dazu '' für alles, was `bekannt` noch kennt und es nicht mehr gibt. Wird der Teil
 * (wieder) geliefert, ist das der bekannte Stand: promptChanges meldet dann nichts doppelt.
 */
export function projektStand(f: PromptFacts, bekannt: PromptState = {}): PromptState {
  const jetzt = promptStateOf(f)
  const out: PromptState = {}
  for (const k of Object.keys(bekannt)) if (istProjektSchluessel(k)) out[k] = ''
  for (const k of ['verify', 'forge', 'learned', 'folders']) out[k] = jetzt[k] ?? ''
  for (const [k, v] of Object.entries(jetzt)) if (istProjektSchluessel(k)) out[k] = v
  return out
}

const hash = (t: string): string => createHash('sha1').update(t).digest('hex').slice(0, 12)
const learnedKeys = (lines: readonly string[]): string => lines.map((l) => hash(normalizeLine(l))).join(' ')
const toolParams = (tools: readonly object[]): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const t of tools) {
    const f = (t as { function?: { name?: string; parameters?: unknown } }).function
    if (f?.name) out[f.name] = JSON.stringify(f.parameters ?? {})
  }
  return out
}

/** Vergleichbarer Stand der Angaben (klein: Regeldateien nur als Pruefsumme). mode: ein neuer Chat beginnt immer mit "auto". */
export function promptStateOf(f: PromptFacts): PromptState {
  const mem = projectMemoryParts(f.memory)
  const s: PromptState = {
    mode: 'auto', regeln: REGELN_STAND, verify: f.verify ?? '', budget: String(f.readBudget), stages: String(f.stages), style: String(f.directStyle),
    extras: f.extras, forge: mem.head ? hash(mem.head) : '', learned: learnedKeys(mem.learned), global: f.globalRules.trim() ? hash(f.globalRules) : ''
  }
  if (f.folders) s.folders = f.folders
  for (const [name, on] of Object.entries(f.tools)) s[`tool:${name}`] = String(on)
  for (const r of f.rules) s[`rule:${r.name}`] = hash(r.text)
  return s
}

/** Letzter Stand, den das Modell in diesem Chat kennt: Prompt-Anfang plus alle Hinweise in den Nachrichten danach. */
export function knownState(start: PromptStart, messages: readonly ChatMessage[]): PromptState {
  return messages.reduce<PromptState>((s, m) => (m.promptState ? { ...s, ...m.promptState } : s), { ...start.state })
}

export interface PromptChanges {
  /** Eine kurze Zeile fuer die Nutzer-Nachricht ("[Harness] Neu: …"), '' = nichts. */
  note: string
  /** Bloecke fuer den Laufkontext (Inhalt geaenderter Regeldateien, neu gelernte Zeilen, neue Wissensquellen/Skills). */
  blocks: string[]
  /** Neuer Stand der mitgeteilten Schluessel (ChatMessage.promptState), leer = nichts. */
  state: PromptState
}

/** Hinweis zu einer Regeldatei. had = eine frühere Fassung ist dem Modell bekannt; readPath = mit read_file erreichbar. */
function ruleBlock(title: string, text: string, had: boolean, readPath: string | null): string {
  if (!text.trim()) return `${title} gibt es nicht mehr – Regeln daraus gelten nicht mehr.`
  const what = had ? 'seit Beginn dieser Unterhaltung geändert, die Fassung oben gilt nicht mehr' : 'seit Beginn dieser Unterhaltung neu'
  if (text.length > RULE_NOTE_MAX_CHARS && readPath) return `${title} – ${what} (${text.length} Zeichen). Lies die Datei mit read_file path="${readPath}", bevor du weiterarbeitest, und beachte sie.`
  return `${title} – ${what}. Jetzt gilt (beachte es):\n${text}`
}

/** Was hat sich gegenueber dem bekannten Stand geaendert? Deterministisch; jede Aenderung wird genau einmal gemeldet. */
/** Welle 85: Werkzeuge, deren geänderte Parameter in alten Chats NICHT angekündigt werden (der Stand wird still gesetzt). remember: der neue
 *  Parameter „immer“ - ungeprüft, ob der Server ihn gegen die eingefrorene Liste annimmt; dort entsteht eine normale Notiz. */
const PARAMS_STILL = new Set(['remember'])

/** mehr = weitere kurze Angaben für dieselbe Zeile „[Harness] Neu: …“ (Welle 85: was der Benutzer im Gedächtnis geändert hat).
 *  o.titel = der Chat-Titel steht fest und der Chat kennt die Titel-Regel; o.fix = Prüfer-Fix-Lauf (bekommt weder den Regel- noch den Titel-Hinweis). */
export function promptChanges(known: PromptState, f: PromptFacts, start: Pick<PromptStart, 'tools'>, currentTools: readonly object[], mehr: readonly string[] = [], o: { titel?: boolean; fix?: boolean } = {}): PromptChanges {
  const now = promptStateOf(f)
  const state: PromptState = {}
  const short: string[] = []
  const blocks: string[] = []
  const changed = (k: string): boolean => {
    if ((known[k] ?? '') === (now[k] ?? '')) return false
    state[k] = now[k] ?? ''
    return true
  }
  // Alter Chat (Anfang von vor Welle 85): einmal sagen, was sich an den Grundregeln geändert hat - der eingefrorene Anfang bleibt Byte für Byte
  if (!o.fix && changed('regeln')) short.push(REGELN_HINWEIS)
  if (changed('verify')) short.push(`der Prüfbefehl ist jetzt: ${f.verify ?? NO_VERIFY_PROMPT}`)
  if (changed('budget')) short.push(f.readBudget > 0 ? `höchstens ${f.readBudget} Lesevorgänge hintereinander, dann schreiben` : 'es gibt kein Lese-Budget mehr')
  if (changed('stages')) short.push(`Etappen (set_tasks) sind jetzt ${f.stages ? 'an' : 'aus'}`)
  if (changed('style')) short.push(f.directStyle ? 'arbeite ab jetzt direkt, ohne Floskeln, und bündle unabhängige Lese-Tools in einer Antwort' : 'die Vorgabe „knapp und direkt“ gilt nicht mehr')
  if (changed('folders')) short.push(...ordnerNeuigkeiten(known.folders ?? '', f.folders ?? ''))
  for (const [name, on] of Object.entries(f.tools)) if (changed(`tool:${name}`)) short.push(name === 'lsp' ? `der Sprachserver (LSP) ist jetzt ${on ? 'an' : 'aus'}` : `das Werkzeug ${name} ist jetzt ${on ? 'verfügbar' : 'aus'}`)
  // Neue Forge-Version mitten im Chat: die Tool-Liste bleibt, geaenderte Parameter kommen als Hinweis
  const cur = toolParams(currentTools)
  for (const [name, params] of Object.entries(toolParams(start.tools))) {
    const next = cur[name] ?? ''
    const k = `params:${name}`
    if (next === (k in known ? known[k] : params)) continue
    state[k] = next
    if (next && PARAMS_STILL.has(name)) continue
    short.push(next ? `das Werkzeug ${name} hat jetzt diese Parameter: ${next}` : `das Werkzeug ${name} gibt es nicht mehr`)
  }

  short.push(...mehr)
  if (o.titel && !o.fix && !('titel' in known)) {
    state.titel = '1'
    short.push(TITEL_HINWEIS)
  }

  if (changed('global')) blocks.push(ruleBlock('Globale Regeln (FORGE.md im Forge-Datenordner)', f.globalRules.trim(), !!known.global, null))
  const mem = projectMemoryParts(f.memory)
  if (changed('forge')) blocks.push(ruleBlock('Projektgedächtnis (FORGE.md)', mem.head, !!known.forge, 'FORGE.md'))
  if (changed('learned')) {
    const before = new Set((known.learned ?? '').split(' ').filter(Boolean))
    const added = mem.learned.filter((l) => !before.has(hash(normalizeLine(l))))
    if (added.length) blocks.push(`Projektgedächtnis (FORGE.md) – seit Beginn dieser Unterhaltung neu gelernt (beachte es):\n${added.join('\n')}`)
  }
  const names = new Set([...f.rules.map((r) => r.name), ...Object.keys(known).filter((k) => k.startsWith('rule:') && known[k]).map((k) => k.slice(5))])
  for (const name of [...names].sort()) {
    if (!changed(`rule:${name}`)) continue
    const r = f.rules.find((x) => x.name === name)
    blocks.push(ruleBlock(`Projektregeln aus ${name}`, r?.text ?? '', !!known[`rule:${name}`], r?.readable ? name : null))
  }
  if (changed('extras')) {
    const add = stableAdditiveLines(known.extras ?? '', f.extras)
    if (add.snapshot === f.extras) blocks.push(f.extras.trim() ? `Wissensquellen/Skills – seit Beginn dieser Unterhaltung geändert, jetzt gilt:\n${f.extras}` : 'Wissensquellen/Skills – seit Beginn dieser Unterhaltung alle ausgeschaltet.')
    else if (add.added.length) blocks.push(`Wissensquellen/Skills – seit Beginn dieser Unterhaltung neu hinzugekommen:\n${add.added.join('\n')}`)
  }
  return { note: short.length ? `${HARNESS_NEW_PREFIX}: ${short.join('; ')}.` : '', blocks, state }
}

/**
 * Hinweis zum Modus dieses Auftrags. plan/„nur lesen“ steht in JEDER betroffenen Nachricht (once = nur dieser Auftrag, Stichwort),
 * die anderen Modi nur beim Wechsel; auto ohne Vorgeschichte braucht keinen Hinweis.
 */
export function modeNote(mode: Mode, last: string | undefined, once = false): string {
  if (mode === 'plan') {
    return once
      ? `${HARNESS_MODE_PREFIX}: nur lesen (gilt nur für diesen Auftrag). Ändern, Befehle und verify sind gesperrt. Beantworte die Frage oder schreib einen nummerierten Plan.`
      : `${HARNESS_MODE_PREFIX}: plan (nur lesen). Ändern, Befehle und verify sind gesperrt. Beantworte die Frage oder schreib einen nummerierten Plan.`
  }
  if ((last ?? 'auto') === mode) return ''
  if (mode === 'manual') return `${HARNESS_MODE_PREFIX}: manual. Änderungen, Befehle und Internet gibt der Benutzer einzeln frei.`
  if (mode === 'accept_edits') return `${HARNESS_MODE_PREFIX}: accept_edits. Dateiänderungen sind freigegeben; Befehle und Internet gibt der Benutzer einzeln frei.`
  return `${HARNESS_MODE_PREFIX}: auto. Du kannst wieder ändern und ausführen.`
}
