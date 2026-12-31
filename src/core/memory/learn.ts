// Lernspeicher: behobene Compiler-/Testfehler automatisch als Wissenspunkt merken.
// Ablauf im Agent-Kern: verify rot -> Aenderung(en) -> verify gruen => das Modell leitet in einem kurzen
// Zusatzaufruf (Temperatur 0, max. 150 Token) eine allgemeine Regel ab; sie wird mit Tags
// Sprache + Projekttyp + "compiler" gespeichert. Gleicher Kern-Fehlertext => bestehender Punkt wird aktualisiert.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ChatMessage, MemoryApi, MemoryPoint, ModelConfig, RunEvent } from '../types'
import { chatCompletion, ruhig } from '../llm/openai-client'
import { ohneTitelTag } from '../title-tag'
import { appendLearned } from './project'

// 400 statt 150: Sicherheitsreserve. Nachdenken wird fuer diesen Aufruf abgeschaltet (noThinking), sonst verbrauchte
// Qwen3.8 die 150 Token komplett in <think> und lieferte nie eine Regel.
export const LEARN_MAX_TOKENS = 400
export const LEARN_TAG = 'compiler'
export const ERROR_TAG_PREFIX = 'fehler:'

export interface ProjectKind {
  language: string // z. B. "c++", "typescript", "python"
  projectType: string // z. B. "cmake", "node", "pytest"
}

const EXT_LANG: Record<string, string> = {
  '.cpp': 'c++', '.cc': 'c++', '.cxx': 'c++', '.hpp': 'c++', '.hh': 'c++', '.h': 'c++',
  '.c': 'c',
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.cs': 'c#',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift'
}
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'target', '__pycache__', '.venv', 'venv', 'vendor'])

/** Haeufigste Quellsprache aus Dateiendungen (Wurzel + eine Ebene tiefer), Projekttyp aus Markern/verify-Befehl. */
export function detectProjectKind(cwd: string, verifyCommand: string | null | undefined): ProjectKind {
  const counts = new Map<string, number>()
  const scan = (dir: string, depth: number): void => {
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
      const p = join(dir, name)
      let isDir = false
      try {
        isDir = statSync(p).isDirectory()
      } catch {
        continue
      }
      if (isDir) {
        if (depth < 2) scan(p, depth + 1)
        continue
      }
      const lang = EXT_LANG[extname(name).toLowerCase()]
      if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1)
    }
  }
  scan(cwd, 0)
  let language = 'unbekannt'
  let best = 0
  for (const [l, n] of counts) {
    if (n > best) {
      best = n
      language = l
    }
  }
  const v = (verifyCommand ?? '').toLowerCase()
  const has = (f: string): boolean => existsSync(join(cwd, f))
  let projectType = 'unbekannt'
  if (/pytest|python/.test(v) || has('pyproject.toml') || has('pytest.ini')) projectType = 'pytest'
  else if (/cmake/.test(v) || has('CMakeLists.txt')) projectType = 'cmake'
  else if (/cargo/.test(v) || has('Cargo.toml')) projectType = 'cargo'
  else if (/npm|npx|pnpm|yarn|vitest|jest|tsc/.test(v) || has('package.json')) projectType = 'node'
  else if (/g\+\+|gcc|clang|mingw/.test(v)) projectType = 'g++'
  else if (/make/.test(v) || has('Makefile')) projectType = 'make'
  else if (/go\s/.test(v) || has('go.mod')) projectType = 'go'
  // Harness-Benchmarks (cpp_harness.py) sind Python-Aufrufer fuer C++-Projekte: Sprache zaehlt mehr als der Pruefbefehl.
  if (language === 'c++' && projectType === 'pytest' && /harness|g\+\+/.test(v)) projectType = 'g++'
  return { language, projectType }
}

/** Erste echte Fehlerzeile aus einer verify-Ausgabe (ohne Kopfzeile, Pfade, Zeilennummern) - Kern fuer die Dedup. */
export function coreErrorText(verifyOutput: string): string {
  const lines = verifyOutput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^VERIFY (ROT|GRÜN)/.test(l) && !/^\$ /.test(l) && !/^\[exit/.test(l))
  const strong = lines.find((l) => STRONG_ERROR_RE.test(l))
  return normalizeErrorLine(strong ?? lines[0] ?? '')
}

/** Zeilen, die nach einem echten Fehler aussehen (Welle 12c: auch fuer weitere Fingerabdruecke einer Ausgabe). */
export const STRONG_ERROR_RE = /\b(error|fehler|failed|assert|exception|traceback|panic|cannot|undefined|not found|no member|invalid)\b/i

/**
 * Welle 57: Mindestqualitaet fuer Gelerntes (FORGE.md „## Gelernt"). Ein Eintrag gilt nur als
 * Regel, wenn er deutsch ist wie die uebrigen Regeln (ueberwiegend deutsche Funktionswoerter)
 * und keine Denk-Bruchstuecke, Messzeilen oder Trennlinien enthaelt. Englische Saetze
 * („But the second probe …") sind reasoning, keine Regel -> ablehnen.
 */
const DE_WORD_RE = /\b(der|die|das|dem|den|des|ein|eine|einer|einem|einen|ist|sind|war|waren|nicht|kein|keine|und|oder|auch|nur|schon|muss|muessen|soll|sollte|kann|koennen|wird|werden|wurde|wurden|ohne|mit|fuer|dann|als|wie|aber|dass|weil|wenn|dieser|diese|dieses|jeder|jede|immer|nie|mehr|weniger|sehr|eigene|eigener|meiner|deiner|unser|eure)\b/gi
const EN_THINK_RE = /\b(the|but|let|actually|wait|that'?s|this|these|those|here|there|should|would|could|doesn|isn|aren|was|were|been|being|has|have|had|ok(?:ay)?|hmm|now|then|so|just|really)\b/gi

export function isFormulatedRule(t: string): boolean {
  const s = t.replace(/\s+/g, ' ').trim()
  // Ausnahme: echte Fehlerzeilen („error: summe liefert falschen Wert") sind Titel- und Symptomtauglich.
  if (STRONG_ERROR_RE.test(s) && /^(error|fehler|failed|assert|exception|traceback|panic)\b/i.test(s)) return true
  if (s.length < 12) return false
  if (s.split(' ').length < 4) return false
  if (/^(exit|duration|tests?|time)\b/i.test(s)) return false // reine Messzeilen wie „exit in 1428ms"
  if (s.includes('⎯')) return false // Trennlinien wie „⎯⎯ failed suites ⎯⎯"
  const de = (s.match(DE_WORD_RE)?.length ?? 0)
  const en = (s.match(EN_THINK_RE)?.length ?? 0)
  return de >= 2 && en === 0
}

/** Fehlerzeile normalisieren: ohne Pfade, Dateinamen, Zeilen-/Spaltennummern, klein, max. 200 Zeichen (Fingerabdruck). */
export function normalizeErrorLine(raw: string): string {
  return raw
    .replace(/[A-Za-z]:[\\/][^\s:'"()]+/g, '')
    .replace(/(\.{0,2}\/)?[\w.-]+(\/[\w.-]+)+/g, '')
    .replace(/[\w.-]+\.(cpp|cc|hpp|h|ts|tsx|js|py|rs|go)\b/gi, '')
    .replace(/\b\d+(:\d+)?\b/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:]+|[\s:]+$/g, '')
    .toLowerCase()
    .slice(0, 200)
}

export function errorKey(verifyOutput: string): string {
  return createHash('sha256').update(coreErrorText(verifyOutput)).digest('hex').slice(0, 12)
}

export interface LearnInput {
  errorOutput: string // letzte rote verify-Ausgabe
  changes: string[] // kurze Beschreibungen der Aenderungen seit dem roten verify (Datei + neue Zeilen)
}

/**
 * KV-Cache (llama.cpp --parallel 1 = EIN Cache-Platz): Lernaufruf als FORTSETZUNG der Unterhaltung senden. prefix = genau das,
 * was der naechste echte Request vorne hat (Systemprompt + Verlauf), tools = dieselbe Tool-Liste (tool_choice "none").
 * Dann verlaengert der Lernaufruf den Cache, statt ihn mit einem kurzen eigenen Prompt zu ueberschreiben. Fehlt = eigener Prompt.
 */
export interface LearnConversation {
  prefix: ChatMessage[]
  tools?: object[]
}

/** Harness-Anweisung, die hinter den Verlauf gehaengt wird (die Rolle steht dann nicht im Systemprompt). */
export const LEARN_HARNESS_PREFIX = '[Harness] Lernspeicher (nur Text, KEIN Tool-Aufruf, Aufgabe ist abgeschlossen)'

/** Lern-Request bauen: mit Unterhaltung -> Praefix + Harness-Nachricht + gleiche Tools/tool_choice none; sonst System + User. */
export function learnMessages(system: string, user: string, conv?: LearnConversation): { messages: ChatMessage[]; tools?: object[]; toolChoice?: 'none' } {
  const now = Date.now()
  if (!conv?.prefix.length) {
    return { messages: [{ role: 'system', content: system, createdAt: now }, { role: 'user', content: user, createdAt: now }] }
  }
  const messages: ChatMessage[] = [...conv.prefix, { role: 'user', content: `${LEARN_HARNESS_PREFIX}:\n${system}\n\n${user}`, createdAt: now }]
  return conv.tools?.length ? { messages, tools: conv.tools, toolChoice: 'none' } : { messages }
}

const RULE_SYSTEM =
  'Du leitest aus einem behobenen Compiler- oder Testfehler EINE kurze, allgemeine Regel ab (max. 2 Sätze, Deutsch, ' +
  'ohne Projektpfade, ohne Dateinamen, ohne Einleitung). Beispiel: "std::initializer_list hat kein empty()/operator[] – ' +
  'size()==0 und Iteration verwenden." Antworte nur mit der Regel. Ist der Fehler zu projektspezifisch oder unklar, antworte mit KEINE.'

/** Fragt das Modell nach der Regel (Temperatur 0, max. 150 Token). null = keine brauchbare Regel. */
export async function deriveRule(model: ModelConfig, input: LearnInput, signal?: AbortSignal, conv?: LearnConversation): Promise<string | null> {
  const err = input.errorOutput.split(/\r?\n/).slice(0, 25).join('\n').slice(0, 2500)
  const diff = input.changes.join('\n').slice(0, 2500)
  const res = await chatCompletion(
    {
      model: { ...ruhig(model), maxTokens: LEARN_MAX_TOKENS },
      ...learnMessages(RULE_SYSTEM, `Fehlertext:\n${err}\n\nBehebende Änderung:\n${diff}\n\nRegel:`, conv),
      signal,
      stream: false,
      noThinking: true,
      reasoningBudget: 0,
      noImages: !conv?.prefix.length, // Welle 69: als Fortsetzung gleiche Bilder wie im Verlauf (sonst passt der KV-Cache nicht)
      cacheTag: 'Lernen'
    },
    {}
  )
  return cleanRule(ohneTitelTag(res.content))
}

export function cleanRule(text: string): string | null {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  t = t.replace(/^(regel|rule)\s*:\s*/i, '').replace(/^["„“']+|["“”']+$/g, '').trim()
  // Privatsphaere: keine Projektpfade im Lernspeicher (Laufwerks- und Unix-Pfade entfernen).
  t = t.replace(/[A-Za-z]:[\\/][^\s'"()]+/g, '').replace(/(?:^|\s)\/(?:[\w.-]+\/)+[\w.-]*/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t || /^keine\b/i.test(t) || t.length < 12) return null
  // max. 2 Saetze
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [t]
  t = sentences.slice(0, 2).join('').replace(/\s+/g, ' ').trim()
  return t.slice(0, 300)
}

export function learnTags(kind: ProjectKind, key: string): string[] {
  return [kind.language, kind.projectType, LEARN_TAG, ERROR_TAG_PREFIX + key]
}

/** Vorhandenen Punkt mit gleichem Kern-Fehlertext finden (Tag fehler:<key>). */
export function findByErrorKey(memory: MemoryApi, key: string): MemoryPoint | undefined {
  const list = memory.list?.() ?? []
  return list.find((p) => p.tags.includes(ERROR_TAG_PREFIX + key))
}

export interface LearnResult {
  point: MemoryPoint
  merged: boolean
}

/**
 * Regel ableiten und speichern. Rueckgabe null, wenn das Modell keine Regel liefert oder das Gedaechtnis fehlt.
 * Gleicher Kern-Fehlertext => bestehender Punkt wird unter seinem Titel aktualisiert (Dedup).
 */
export async function learnFromFix(
  memory: MemoryApi,
  model: ModelConfig,
  kind: ProjectKind,
  input: LearnInput,
  project: string | null,
  signal?: AbortSignal,
  conv?: LearnConversation
): Promise<LearnResult | null> {
  const rule = await deriveRule(model, input, signal, conv)
  if (!rule) return null
  const key = errorKey(input.errorOutput)
  const core = coreErrorText(input.errorOutput)
  const existing = findByErrorKey(memory, key)
  const [first] = rule.split(/(?<=[.!?])\s+/)
  const title = (existing?.title ?? first ?? rule).replace(/[.!?]+$/, '').slice(0, 120)
  const body = `${rule}\nFehlerkern: ${core || '-'}`
  const point = memory.remember({ title, body, tags: learnTags(kind, key), project })
  return { point, merged: !!existing }
}

/** Kurzbeschreibung einer Datei-Aenderung fuer die Regelableitung. */
export function describeChange(toolName: string, args: Record<string, unknown>): string | null {
  const path = String(args.path ?? '')
  if (toolName === 'edit_file') {
    const nc = String(args.new_content ?? '').split(/\r?\n/).slice(0, 12).join('\n')
    const loc = typeof args.old_text === 'string' && args.old_text ? 'Block (old_text)' : `Zeilen ${args.start_line}-${args.end_line}`
    return `${path} ${loc} ersetzt durch:\n${nc}`
  }
  if (toolName === 'multi_edit') {
    const edits = Array.isArray(args.edits) ? (args.edits as Record<string, unknown>[]) : []
    const parts = edits.slice(0, 4).map((e) => {
      const loc = typeof e?.old_text === 'string' && e.old_text ? 'Block (old_text)' : `Zeilen ${e?.start_line}-${e?.end_line}`
      return `${loc} ersetzt durch:\n${String(e?.new_content ?? '').split(/\r?\n/).slice(0, 6).join('\n')}`
    })
    return `${path} ${edits.length} Änderungen:\n${parts.join('\n')}`
  }
  if (toolName === 'find_symbol' && typeof args.new_name === 'string' && args.new_name.trim()) {
    return `Symbol „${String(args.name ?? '')}“ umbenannt in „${args.new_name.trim()}“`
  }
  if (toolName === 'write_file') {
    const c = String(args.content ?? '').split(/\r?\n/).slice(0, 12).join('\n')
    return `${path} neu geschrieben (Anfang):\n${c}`
  }
  if (toolName === 'run_command') return `Befehl: ${String(args.command ?? '')}`
  return null
}

// ---- Welle 9 (CORE-B): Auto-Lernen am Laufende ----
// Nach einem erfolgreichen Lauf leitet ein kurzer Zusatzaufruf (ohne Nachdenken, max. 400 Token) 0-2 projektspezifische
// Regeln ab ("REGEL: ..." oder "KEINE"). Gespeichert wird per memory.remember UND (wenn an) in <cwd>/FORGE.md.

export const AUTO_LEARN_TAGS = ['gelernt', 'lauf']
const AUTO_LEARN_OVERLAP = 0.7

export interface RunLearnInput {
  task: string // Nutzer-Aufgabe
  changedFiles: string[] // relative Pfade
  redOutputs: string[] // rote verify-/Syntax-Ausgaben in Reihenfolge
  fixChanges: string[] // Aenderungen nach dem ersten roten Ergebnis
  harnessNotes: string[] // Waechter-/Harness-Hinweise (Schleifen, Cutoff, Abschluss abgelehnt)
  finalMessage: string
  // Welle 10: gelesene Quellen (web_fetch/save_page/search_docs/github_read/http_request) mit Textausschnitt -> FAKT-Zeilen
  sources?: { ref: string; excerpt: string }[]
  verified?: boolean // letzter verify in diesem Lauf gruen -> Fakten gelten als verifiziert
}

export interface RunLearnOptions {
  projectMemory?: boolean // true = zusaetzlich in FORGE.md (appendLearned)
  cwd?: string
  signal?: AbortSignal
  conversation?: LearnConversation // KV-Cache: als Fortsetzung der Unterhaltung senden (siehe LearnConversation)
}

const RUN_RULE_SYSTEM =
  'Du bist der Lernspeicher eines Coding-Agenten. Aus dem Protokoll eines abgeschlossenen Laufs leitest du 0 bis 2 ' +
  'WIEDERVERWENDBARE, projektspezifische Erkenntnisse ab (Build-/Testbefehl, API-Eigenheit, Falle, die einen Fehler ' +
  'verursacht hat, und wie sie behoben wurde). Keine Aufgabenbeschreibung, kein "Aufgabe erledigt", nichts Triviales. ' +
  'Wurden Quellen gelesen (Doku, Webseiten, GitHub, API-Antworten), ziehe zusätzlich 0 bis 3 konkrete, nachprüfbare FAKTEN ' +
  'daraus, die beim Programmieren helfen (Signaturen, Konstanten, Offsets, Strukturfelder, Versionsunterschiede, Pflichtreihenfolgen) ' +
  '- nur, was wörtlich in der Quelle steht, nie geraten, mit Quellenangabe. ' +
  'Format strikt, eine Zeile je Eintrag, Deutsch, ein Satz:\nREGEL: <Erkenntnis>\nFAKT: <Aussage> (Quelle: <ref>)\nGibt es nichts Neues, antworte nur: KEINE'

function cut(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + ' …' : s
}

/** Zeilen "FAKT: <Aussage> (Quelle: <ref>)" (max. 3). Ohne Quellenangabe wird die Zeile verworfen (nie geraten). */
export function parseRunFacts(text: string): { fact: string; source: string }[] {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '')
  const out: { fact: string; source: string }[] = []
  for (const line of t.split(/\r?\n/)) {
    const m = /^\s*[-*]?\s*(?:\*\*)?FAKT(?:\*\*)?\s*:\s*(.+?)\s*\((?:Quelle|Source)\s*:\s*([^)]+)\)\s*\.?\s*$/i.exec(line)
    if (!m) continue
    const fact = m[1].replace(/^["„“'*]+|["“”'*]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 300)
    const source = m[2].trim().slice(0, 200)
    if (fact.split(/\s+/).length >= 4 && source) out.push({ fact, source })
    if (out.length >= 3) break
  }
  return out
}

/** Zeilen "REGEL: ..." aus der Modellantwort (max. 2); "KEINE" oder nichts Brauchbares => []. */
export function parseRunRules(text: string): string[] {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '')
  const out: string[] = []
  for (const line of t.split(/\r?\n/)) {
    const m = /^\s*[-*]?\s*(?:\*\*)?REGEL(?:\*\*)?\s*:\s*(.+)$/i.exec(line)
    if (!m) continue
    // eigene Bereinigung statt cleanRule: dessen Satz-Split zerlegt Dateinamen wie "a.txt"
    const r = m[1]
      .replace(/^["„“'*]+|["“”'*]+$/g, '')
      .replace(/[A-Za-z]:[\\/][^\s'"()]+/g, '')
      .replace(/(?:^|\s)\/(?:[\w.-]+\/)+[\w.-]*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300)
    if (r && !/^keine\b/i.test(r) && isUsefulRule(r)) out.push(r)
    if (out.length >= 2) break
  }
  return out
}

/** Filter: >= 6 Woerter, nicht nur Dateinamen, nicht "Aufgabe erledigt"-artig. */
export function isUsefulRule(rule: string): boolean {
  const ws = rule.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  if (ws.length < 6) return false
  const nonFile = ws.filter((w) => !/^[\w./\\-]+\.[a-z0-9]{1,5}[,.;:]?$/i.test(w))
  if (nonFile.length < 4) return false
  if (/\b(aufgabe|auftrag|task)\b.{0,30}\b(erledigt|abgeschlossen|erfolgreich|fertig|umgesetzt)\b/i.test(rule)) return false
  if (/^(die |alle )?(tests?|verify|prüfung|pruefung)\s+(ist|sind|war|waren)\s+(jetzt\s+)?(grün|gruen|erfolgreich)/i.test(rule)) return false
  return true
}

/** Wortueberschneidung (Anteil der Woerter der kleineren Menge). */
export function ruleOverlap(a: string, b: string): number {
  const wa = new Set(a.toLowerCase().split(/[^\p{L}\p{N}_+#]+/u).filter((w) => w.length >= 3))
  const wb = new Set(b.toLowerCase().split(/[^\p{L}\p{N}_+#]+/u).filter((w) => w.length >= 3))
  if (!wa.size || !wb.size) return 0
  let n = 0
  for (const w of wa) if (wb.has(w)) n++
  return n / Math.min(wa.size, wb.size)
}

export function buildRunLearnPrompt(input: RunLearnInput): string {
  const parts = [`Aufgabe:\n${cut(input.task.trim(), 800)}`]
  parts.push(`Geänderte Dateien: ${input.changedFiles.slice(0, 20).join(', ') || '-'}`)
  if (input.redOutputs.length) {
    const reds = input.redOutputs.slice(-3).map((o) => o.split(/\r?\n/).slice(0, 15).join('\n')).join('\n---\n')
    parts.push(`Rote Prüfungen (verify/Syntax):\n${cut(reds, 2500)}`)
  }
  if (input.fixChanges.length) parts.push(`Was danach half:\n${cut(input.fixChanges.slice(-6).join('\n'), 1800)}`)
  if (input.harnessNotes.length) parts.push(`Harness-Hinweise:\n${cut(input.harnessNotes.slice(-6).join('\n'), 1000)}`)
  if (input.sources?.length) {
    const src = input.sources.slice(-6).map((s) => `[${s.ref}]\n${cut(s.excerpt.replace(/\s+/g, ' ').trim(), 900)}`).join('\n---\n')
    parts.push(`Gelesene Quellen (${input.verified ? 'Ergebnis danach mit verify grün bestätigt' : 'nicht per verify bestätigt'}):\n${src}`)
  }
  parts.push(`Abschlussmeldung:\n${cut(input.finalMessage.trim(), 800)}`)
  parts.push(input.sources?.length ? 'Einträge (REGEL: … / FAKT: … (Quelle: …) oder KEINE):' : 'Regeln (REGEL: … oder KEINE):')
  return parts.join('\n\n')
}

/**
 * Zusatzaufruf am Laufende (Temperatur 0, ohne Nachdenken, max. LEARN_MAX_TOKENS). Speichert neue Regeln (Dedup gegen
 * memory.list() per Wortueberschneidung >= 0,7) und traegt sie bei projectMemory in FORGE.md nach. Rueckgabe: neue Punkte.
 */
export async function learnFromRun(
  memory: MemoryApi,
  model: ModelConfig,
  kind: ProjectKind,
  input: RunLearnInput,
  project: string | null,
  opts: RunLearnOptions = {}
): Promise<MemoryPoint[]> {
  const res = await chatCompletion(
    {
      model: { ...ruhig(model), maxTokens: LEARN_MAX_TOKENS },
      ...learnMessages(RUN_RULE_SYSTEM, buildRunLearnPrompt(input), opts.conversation),
      signal: opts.signal,
      stream: false,
      noThinking: true,
      reasoningBudget: 0,
      noImages: !opts.conversation?.prefix.length, // Welle 69: als Fortsetzung gleiche Bilder wie im Verlauf (KV-Cache)
      cacheTag: 'Lernen'
    },
    {}
  )
  const antwort = ohneTitelTag(res.content)
  const rules = parseRunRules(antwort)
  const facts = input.sources?.length ? parseRunFacts(antwort) : []
  const existing = memory.list?.() ?? []
  const out: MemoryPoint[] = []
  // Fakten aus Quellen: Titel = Aussage, Body mit Quelle + Verifikationsstand, Tags fakt/quelle:<host>/verifiziert|unverifiziert
  for (const f of facts) {
    if (existing.some((p) => ruleOverlap(f.fact, p.title) >= AUTO_LEARN_OVERLAP)) continue
    if (out.some((p) => ruleOverlap(f.fact, p.title) >= AUTO_LEARN_OVERLAP)) continue
    const host = (/^https?:\/\/([^/\s]+)/.exec(f.source)?.[1] ?? f.source.split(/[\s/:]/)[0] ?? 'quelle').toLowerCase().slice(0, 40)
    const title = f.fact.replace(/[.!?]+$/, '').slice(0, 120)
    const body = `${f.fact}\nQuelle: ${f.source}\nStand: ${input.verified ? 'per verify bestätigt' : 'aus der Quelle übernommen, noch nicht per verify bestätigt'}\nAus Lauf: ${cut(input.task.replace(/\s+/g, ' ').trim(), 160)}`
    const tags = [kind.language, kind.projectType, 'fakt', `quelle:${host}`, input.verified ? 'verifiziert' : 'unverifiziert'].filter((t) => t && t !== 'unbekannt')
    out.push(memory.remember({ title, body, tags, project }))
    if (opts.projectMemory && opts.cwd) appendLearned(opts.cwd, `${title} (Quelle: ${f.source})`)
  }
  for (const rule of rules) {
    if (existing.some((p) => ruleOverlap(rule, p.title) >= AUTO_LEARN_OVERLAP)) continue
    if (out.some((p) => ruleOverlap(rule, p.title) >= AUTO_LEARN_OVERLAP)) continue
    const title = rule.replace(/[.!?]+$/, '').slice(0, 120)
    const body = `${rule}\nAus Lauf: ${cut(input.task.replace(/\s+/g, ' ').trim(), 160)}${input.changedFiles.length ? `\nDateien: ${input.changedFiles.slice(0, 6).join(', ')}` : ''}`
    const tags = [kind.language, kind.projectType, ...AUTO_LEARN_TAGS].filter((t) => t && t !== 'unbekannt')
    out.push(memory.remember({ title, body, tags, project }))
    if (opts.projectMemory && opts.cwd) appendLearned(opts.cwd, title)
  }
  return out
}

/** Sammelt waehrend eines Laufs alles, was learnFromRun braucht (aus den RunEvents, ohne Eingriff in die Schleife). */
export class RunLearnLog {
  changedFiles = new Set<string>()
  redOutputs: string[] = []
  fixChanges: string[] = []
  harnessNotes: string[] = []
  modelRemembered = false
  learnedPoints = 0
  sources: { ref: string; excerpt: string }[] = []
  lastVerifyOk: boolean | null = null
  /** Welle 39: Nachrichten des Benutzers mitten im Lauf (Steuern = Korrektur des Modells). */
  userCorrections = 0
  private pendingWrites = new Map<string, string>()
  private pendingReads = new Map<string, string>()

  observe(e: RunEvent): void {
    switch (e.type) {
      case 'file_changed':
        this.changedFiles.add(e.path)
        break
      case 'verify_result':
        if (e.neutral) break // kein Pruefbefehl: weder Fehler noch Nachweis
        if (!e.ok) this.redOutputs.push(e.output)
        this.lastVerifyOk = e.ok
        break
      case 'syntax_check':
        if (!e.ok) this.redOutputs.push(`Syntax ${e.path}: ${e.output}`)
        break
      case 'loop_guard':
        this.harnessNotes.push(`Schleifen-Wächter (${e.kind}): ${e.detail}`)
        break
      case 'tool_call': {
        if (e.call.name === 'remember') this.modelRemembered = true
        const d = describeChange(e.call.name, e.call.arguments)
        if (d) this.pendingWrites.set(e.call.id, d)
        // Quellen-Lesen: Verweis merken, Ausschnitt kommt mit dem Ergebnis
        const a = e.call.arguments
        if (e.call.name === 'web_fetch' || e.call.name === 'save_page' || e.call.name === 'http_request') this.pendingReads.set(e.call.id, String(a.url ?? ''))
        else if (e.call.name === 'search_docs') this.pendingReads.set(e.call.id, `Wissensquelle: ${String(a.source ?? 'alle')} / ${String(a.query ?? '')}`)
        else if (e.call.name === 'github_read') this.pendingReads.set(e.call.id, `github:${String(a.repo ?? '')}${a.path ? '/' + String(a.path) : ''}`)
        break
      }
      case 'tool_result': {
        const d = this.pendingWrites.get(e.callId)
        this.pendingWrites.delete(e.callId)
        if (d && e.ok && this.redOutputs.length && e.name !== 'run_command') this.fixChanges.push(d)
        const ref = this.pendingReads.get(e.callId)
        this.pendingReads.delete(e.callId)
        if (ref && e.ok && e.output.length > 80) this.sources.push({ ref, excerpt: e.output.slice(0, 1500) })
        if (this.sources.length > 12) this.sources.splice(0, this.sources.length - 12)
        break
      }
      case 'memory':
        this.learnedPoints++
        break
      case 'steer':
        // Welle 84: „Wie weit bist du?“ ist keine Korrektur - sonst lernte Forge nach jeder Zwischenfrage
        if (e.state === 'injected' && !(e.zwischen && e.text.includes('?'))) this.userCorrections++
        break
      case 'message':
        if (e.message.role === 'user' && e.message.content.startsWith('[Harness]') && !e.message.content.startsWith('[Harness] Etappe') && !e.message.content.startsWith('[Harness] Kontext')) {
          this.harnessNotes.push(e.message.content.split(/\r?\n/)[0].slice(0, 200))
        }
        break
    }
  }

  /** Welle 39: der Lauf hat wirklich etwas behoben (rot -> gruen: rote Pruefung, danach Aenderung, zuletzt gruen). */
  fixedRedToGreen(): boolean {
    return this.redOutputs.length > 0 && this.fixChanges.length > 0 && this.lastVerifyOk === true
  }

  /**
   * Lernen lohnt (nie doppelt): Welle 39 - nicht mehr nach jedem Routine-Lauf (vorher reichten 2 geaenderte Dateien), sondern nur,
   * wenn etwas behoben wurde (rot -> gruen), der Benutzer das Modell mitten im Lauf korrigiert hat, ein Waechter/Kritiker eingreifen
   * musste (Problem mit Aenderung) oder Quellen gelesen wurden (Fakten). strict (Profil „Schnell“): nur rot -> gruen bzw. Korrektur.
   */
  shouldLearn(strict = false): boolean {
    if (this.learnedPoints > 0) return false
    if (this.fixedRedToGreen() || (this.userCorrections > 0 && this.changedFiles.size > 0)) return true
    if (strict) return false
    // Quellen gelesen: Fakten lernen lohnt auch ohne Aenderung (reine Recherche-Laeufe)
    if (this.sources.length > 0 && !this.modelRemembered) return true
    if (!this.changedFiles.size) return false
    return this.redOutputs.length > 0 || this.harnessNotes.length > 0
  }

  toInput(task: string, finalMessage: string): RunLearnInput {
    return {
      task, changedFiles: [...this.changedFiles], redOutputs: this.redOutputs, fixChanges: this.fixChanges, harnessNotes: this.harnessNotes, finalMessage,
      sources: this.sources.length ? [...this.sources] : undefined,
      verified: this.lastVerifyOk === true && this.changedFiles.size > 0
    }
  }
}
