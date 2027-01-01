// Vertrag aus SPEC.md Abschnitt 3 - einzige Quelle der Wahrheit fuer Typen.
import { z } from 'zod'
import { homeDir, hostPlatform, type HostPlatform } from './platform'
import type { NachrichtZitate, Zitat } from './zitat'
import type { TitleState } from './title'
import { STUFEN_WORT } from './llm/model-caps'
import { HOTFIX_MAX, type Ausgabe } from './ausgabe'

export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export interface ChatMessage {
  role: Role
  content: string
  reasoning?: string
  toolCalls?: ToolCall[]
  toolCallId?: string
  toolName?: string
  ok?: boolean // nur role === 'tool': Tool-Ergebnis (Anzeige nach Neuladen)
  attachments?: string[] // nur role === 'user': Dateinamen der angehaengten Referenzdateien (Anzeige)
  directives?: string[] // Welle 8: vom Harness erkannte Stichwoerter (Chip-Texte), nur role === 'user'
  tokens?: number
  createdAt: number
  // Welle 14 Teil 2: nur role 'user' - Auftrag, den diese Nachricht gestartet hat (Zurückspulen findet so die Dateien der Aufträge
  // ab Nachricht N). Geht nie ans Modell (toOpenAiMessages nimmt nur role/content/Tool-Felder) - KV-Cache unberuehrt.
  runId?: string
  // Welle 24: Lesebestaetigung, nur role 'user' (echte Benutzer-Nachricht). sent = angenommen/in der Warteschlange, read = das Modell
  // hat mit dem Einlesen begonnen (erster Einlese-Fortschritt bzw. erstes Token; Steuer-Nachricht: eingespeist), failed = Lauf-Start
  // fehlgeschlagen. Fehlt = gelesen (alte Chats). Geht nie ans Modell (toOpenAiMessages) - KV-Praefix unveraendert.
  delivery?: MessageDelivery
  // Welle 27 Punkt 1: Nachricht eines Fix-Laufs des Pruefers (frischer kleiner Kontext, runId des Fix-Laufs). Im Chat sichtbar wie
  // bisher; im Verlauf spaeterer Laeufe steht der Fix-Lauf nur als Auftrag + Ergebnis (deterministisch, hinten angehaengt).
  fixRun?: string
  // Welle 31: Bilder dieser Nutzer-Nachricht (nur role 'user'). Die Datei liegt unter <data>/attachments/<file> (nie base64 in der
  // Session-JSON). Gesendet als image_url (data:-URL) nur bei Modellen mit Bildverstaendnis, sonst Text-Platzhalter.
  images?: ChatImage[]
  // Welle 31: Bilder bei einer Kompression durch Platzhalter im Text ersetzt - images bleibt nur fuer die Anzeige, geht nie mehr ans Modell.
  imagesDropped?: boolean
  // Welle 42: Titel-Tag der ersten Antwort (<titel>…</titel>), aus content (bzw. reasoning, in: 'reasoning') herausgeschnitten -
  // Anzeige und Speicher sehen ihn nie. toOpenAiMessages setzt ihn beim Senden an genau dieser Stelle wieder ein, damit der Verlauf
  // byte-gleich zu dem ist, was das Modell erzeugt hat (KV-Cache-Praefix des naechsten Requests bleibt gueltig).
  // Welle 74: more = weitere Tags derselben Antwort.
  titleTag?: { at: number; text: string; in?: 'reasoning'; more?: { at: number; text: string; in?: 'reasoning' }[] }
  // Welle 74: versteckte Titel-Nachfrage des Harness (Frage und Antwort). Bleibt fuer immer im Verlauf (KV-Cache: nur angehaengt), erscheint aber
  // nirgends: Chat, Suche, Export, Zaehler, App. 'wieder' = Antwort, die nach einem Anstoss nur die vorige wiederholt (core/wiederholung.ts).
  hidden?: 'title' | 'wieder'
  // Welle 72: nur role 'user' - was der Harness dem Modell mit dieser Nachricht neu mitgeteilt hat (Modus, Pruefbefehl, Regeldateien …,
  // siehe prompts/prompt-start.ts). So kommt jede Aenderung genau einmal, auch nach Neustart, Abzweig oder Zurueckspulen. Geht nie ans Modell.
  promptState?: PromptState
  // Welle 95: nur role 'user' - Harness-Text, den das Modell als eigene Nachricht direkt VOR dieser bekommt (Teil „Projekt“: Ordner, Prüfbefehl,
  // Regeln des Projekts; prompts/system.ts buildProjektBlock). Steht als Feld hier und nicht als eigene Nachricht im Verlauf, damit die erste
  // Nachricht eines Chats die des Benutzers bleibt (Titel, Suche, Abzweig). toOpenAiMessages setzt ihn beim Senden ein; angezeigt wird er nie.
  vorab?: string
  // Welle 74: nur Anzeige, geht nie ans Modell. ms = Dauer (role 'tool': das Werkzeug, role 'assistant': das Nachdenken), extra =
  // Unterschied und Bilder des Schritts (core/step-extra.ts).
  ms?: number
  extra?: StepExtra
  // Welle 74: nur role 'user' - zitierte Stellen als Daten (core/zitat.ts). Als Text stehen sie schon vorn in content.
  zitate?: NachrichtZitate
  // Welle 84 (core/zwischen.ts), geht nie ans Modell. steerId: nur role 'user' - Kennung der Nachricht waehrend des Laufs (dieselbe wie im
  // Ereignis 'steer'; Folgeauftrag aus mehreren: alle, mit Leerzeichen getrennt), damit die wartende Blase genau durch diese ersetzt wird. zwischen: nur role 'assistant' - Antwort zwischendurch.
  steerId?: string
  zwischen?: import('./zwischen').ZwischenAntwort
  /** Welle 85: Auftrag vom Knopf „Weitermachen“ ('weiter') bzw. „Anders versuchen“ ('anders'). Geht nie ans Modell; so findet Forge die
   *  eigentliche Aufgabe am Merkmal statt an einem Wort (ein getipptes „weiter“ ist eine normale Nachricht). */
  fortsetzt?: 'weiter' | 'anders'
}

/** Welle 74: angefangene Nachrichten je Chat ('neu' = Startbild) - ueberleben den Neustart (main/entwuerfe.ts). ort/at/ordner: ein neuer Chat, den
 *  es nur als Zeile in der Leiste gibt (state/neuer-chat.ts) - sein Projekt, seit wann und selbst gewaehlte Ordner. */
export interface Entwurf { text?: string; zitate?: Zitat[]; /** angehaengte Dateien (volle Pfade) */ dateien?: string[]; /** „@“ im Text: Name → voller Pfad */ erwaehnt?: Record<string, string>; ort?: string; at?: number; ordner?: ProjectFolder[]; offen?: OffeneNachricht[] }
/** Welle 74: abgeschickte Nachricht, die noch nicht beim Modell ist (nicht zugestellt, eingereiht, wartend). dateien = volle Pfade, lauf = Auftrag,
 *  in dem sie wartet. Nach einem Neustart steht sie als „Nicht zugestellt“ im Chat (core/nachzuegler.ts). Nur Handy: bilder (schon am PC),
 *  sendeId (kam sie doch an, startet der PC nicht doppelt), fromPlan. */
export interface OffeneNachricht { text: string; at: number; zitate?: NachrichtZitate; dateien?: string[]; lauf?: string; bilder?: ChatImage[]; sendeId?: string; fromPlan?: boolean; /** Welle 85: Knopf „Weitermachen“ bzw. „Anders versuchen“ - gilt auch beim erneuten Senden, der Text allein ist kein Befehl */ fortsetzen?: 'weiter' | 'anders'; /** „/plan“: nur dieser Auftrag laeuft so, auch beim erneuten Senden */ einmal?: Mode }
export type Entwuerfe = Record<string, Entwurf>

// ---- Welle 74: Schritt-Zeilen ----
/** Eine Zeile im Unterschied eines Schritts; k '…' = ausgelassener Abstand. */
export interface StepDiffLine { k: ' ' | '-' | '+' | '…'; t: string; n?: number }
export interface StepDiff { path: string; kind: 'created' | 'modified'; added: number; removed: number; lines: StepDiffLine[]; more?: number }
/** Bild eines Schritts: file = <Daten>/attachments/<file> (wie Anhaenge), w/h = echte Aufloesung. */
export interface StepImage { name: string; file: string; w?: number; h?: number }
/** command = Befehl, den eine Pruefung ausgefuehrt hat (steht nicht in den Angaben des Aufrufs). */
export interface StepExtra {
  diffs?: StepDiff[]
  images?: StepImage[]
  command?: string
  /** Der Benutzer hat den Befehl in den Hintergrund verschoben: Kennung des Prozesses („bg1“). */
  background?: string
  /** Pruefbefehl, den das Modell vorschlug: gemerkt = Forge prueft damit ab jetzt dieses Projekt (Zeile „Gemerkt“), sonst verfallen. */
  pruefbefehl?: { befehl: string; gemerkt: boolean }
  /** Vor dieser Antwort wurde der Verlauf zusammengefasst bzw. von alten Werkzeug-Ausgaben befreit (Token vorher/nachher). */
  compressed?: { before: number; after: number; method: CompressMethod; text?: string }
}
/** Gemerkter Hinweis auf einen Gedaechtnis-Eintrag am Lauf (die Zeilen "Erinnert"/"Gemerkt" bleiben so nach einem Neustart). */
export interface MemoryRef { id: string; title: string }

/** Welle 72: bekannter Stand der prompt-relevanten Angaben eines Chats (Schluessel -> Wert bzw. Pruefsumme). */
export type PromptState = Record<string, string>

/**
 * Welle 72: eingefrorener Prompt-Anfang eines Chats. Beim ersten Auftrag gebaut und danach NIE neu berechnet - Tool-Liste und
 * Systemprompt sind damit von der ersten bis zur letzten Anfrage byte-gleich (egal ob Modus, Einstellungen, CLAUDE.md oder die
 * Forge-Version wechseln). Grund: ein Platz, eine Grafikkarte; jede Aenderung vorne heisst, den ganzen Chat neu einzulesen.
 */
export interface PromptStart {
  v: 1
  /** Plattform + Projektordner: nur bei einem Wechsel (Dual-Boot) wird neu gebaut. */
  key: string
  system: string
  /** OpenAI-"tools" genau wie gesendet. */
  tools: object[]
  /** Stand der Angaben, die in system stehen (Vergleich fuer den Hinweis "[Harness] Neu: …"). */
  state: PromptState
}

/** Welle 31: Bild einer Nutzer-Nachricht. file = "<sha256>.<ext>" unter <data>/attachments, tokens = Schaetzung (Kontextanzeige). */
export interface ChatImage {
  name: string
  file: string
  mime: string
  w?: number
  h?: number
  tokens: number
}
/** Welle 31: erlaubte Bildformate, Groessengrenze und laengste Kante nach dem Verkleinern. */
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp'] as const
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const IMAGE_MAX_EDGE = 1568
/** Bild-Tokens schaetzen: Patches a 28 px (Breite x Hoehe), ohne Groesse pauschal 1024. */
export function estimateImageTokens(w?: number, h?: number): number {
  if (!w || !h || !(w > 0) || !(h > 0)) return 1024
  return Math.max(1, Math.ceil(w / 28) * Math.ceil(h / 28))
}
/** Welle 31: Platzhalter statt eines Bildes (Modell ohne Bildverstaendnis, Kompression, Nebenaufrufe ohne Bilder). */
export const imagePlaceholder = (name: string, why: string): string => `[Bild: ${name} – ${why}]`
export const IMAGE_NOT_SENT = 'nicht gesendet, Modell ohne Bildverständnis'
export const IMAGE_COMPRESSED = 'beim Komprimieren entfernt'
export const IMAGE_NO_VISION_TEXT = 'aktuelles Modell versteht keine Bilder'

/** Welle 24: Zustell-Status einer Benutzer-Nachricht (Lesebestaetigung). */
export type MessageDelivery = 'sent' | 'read' | 'failed'

/** Denkstufe (reasoning_effort): woertlich das Wort, das das Modell selbst benutzt ("low", "xhigh", "max", ...). Welche es gibt, sagt die
 *  Modell-Liste des Servers bzw. die Chat-Vorlage (core/llm/modell-profil.ts), nie der Code. Welle 40: Qwen siehe core/llm/model-caps.ts. */
export type ReasoningEffort = string
/** Welle 40: Aufwand-Auswahl im Modell-Menue (je Chat bzw. Lauf): eine Denkstufe oder 'off' = kein Nachdenken (angezeigt wird das Wort des
 *  Modells dafuer, z. B. "none"). */
export type EffortChoice = ReasoningEffort | 'off'
// Welle 13c: nicht "write the final answer" - das lud nach dem Denkbudget zu reinem Text ohne Tool-Call ein (Lauf endete mittendrin)
export const REASONING_BUDGET_MESSAGE = ' Okay, my thinking budget is used up. I will stop thinking now and continue with the next tool call or the final answer.'

// ---- Welle 13b: Kontextfenster und Schwellen (Engine-Handoff: ein Slot, n_ctx 77824, Denkbudget 16384 vom Server) ----
/** Rueckfall, wenn der Server n_ctx nicht meldet (/upstream/<modell>/props bzw. /props). */
export const DEFAULT_CONTEXT_WINDOW = 77824
/** Reserve fuer Denken (bis 16k) und Antwort: Prompt-Grenze = n_ctx − Reserve. */
export const CONTEXT_RESERVE_TOKENS = 20000
/** Warnung (Ring gelb) so viele Tokens vor der Kompressionsgrenze. */
export const CONTEXT_WARN_GAP_TOKENS = 7000
/** Banner "Neuen Chat beginnen" so viele Tokens ueber der Kompressionsgrenze (bei 77824: ≈ 60k). */
export const CONTEXT_NEW_CHAT_OVER_TOKENS = 2000

export interface ContextLimits {
  contextWindow: number
  compressAt: number // automatische Kompression ab hier (Prompt-Tokens)
  warnAt: number // Ring gelb + Hinweis
  newChatAt: number // Vorschlag "Neuen Chat beginnen"
  compressPct: number // compressAt in % des Fensters (Anzeige, ContextStats.compressThresholdPct)
}

/**
 * Schwellen aus n_ctx (nicht als Prozent-Standard): Kompression ab n_ctx − 20000 (≈ 57k bei 77824), Warnung 7000 davor
 * (≈ 50k), Banner "Neuer Chat" ≈ 60k. overridePct (Einstellung agent.compressThresholdPct) gilt nur als ausdrueckliche
 * Ueberschreibung. Kleine Fenster: die Grenze liegt nie unter der Haelfte des Fensters.
 */
export function contextLimits(contextWindow: number, overridePct?: number): ContextLimits {
  const win = contextWindow > 0 ? contextWindow : DEFAULT_CONTEXT_WINDOW
  const compressAt = overridePct && overridePct > 0
    ? Math.max(1, Math.round((win * Math.min(100, overridePct)) / 100))
    : Math.max(Math.round(win * 0.5), win - CONTEXT_RESERVE_TOKENS)
  const warnAt = Math.max(Math.round(compressAt * 0.6), compressAt - CONTEXT_WARN_GAP_TOKENS)
  const newChatAt = Math.min(win, compressAt + CONTEXT_NEW_CHAT_OVER_TOKENS)
  return { contextWindow: win, compressAt, warnAt, newChatAt, compressPct: Math.round((compressAt / win) * 1000) / 10 }
}

/** Welle 13b: Version der Einstellungsdatei. 1 = alte Standards (Temperatur 0.2, 16384 Tokens, Denk-Budget 8192, Kompression 40 %).
 *  3 (Welle 13c) = Rundenlimit 40 -> 80 (zaehlt nur Modellrunden).
 *  4 (Welle 72) = Kritiker bei sauberem gruenem Test aus (agent.criticSkipGreen: alter Standard false -> true, einmalig). */
export const SETTINGS_VERSION = 4
export type UiTheme = 'dark' | 'light' | 'system'
export type UiAkzent = 'glut' | 'patina' | 'stahl'
/** Welle 13c: Standard-Rundenlimit (Modellrunden je Auftrag bzw. je Etappe). */
export const DEFAULT_MAX_TOOL_ROUNDS = 80
/** Welle 13c: Standard-Zeitlimit des Pruefbefehls (verify) in Sekunden - eigene Einstellung, unabhaengig vom Befehls-Timeout. */
export const DEFAULT_VERIFY_TIMEOUT_SEC = 600

/**
 * Alte Standardwerte einer settings.json (vor Welle 13b) auf die neuen Server-Vorgaben umstellen: nur Werte, die exakt dem alten
 * Standard entsprechen (vom Benutzer geaenderte Werte bleiben). Arbeitet auf dem rohen JSON vor der zod-Pruefung.
 */
export function migrateSettings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw
  const r = migrateLook(raw as Record<string, unknown>)
  const ver = typeof r.settingsVersion === 'number' ? r.settingsVersion : 1
  if (ver >= SETTINGS_VERSION) return r
  const out: Record<string, unknown> = { ...r, settingsVersion: SETTINGS_VERSION }
  if (ver < 2 && r.model && typeof r.model === 'object') {
    const m = { ...(r.model as Record<string, unknown>) }
    if (m.temperature === 0.2) delete m.temperature
    if (m.maxTokens === 16384) m.maxTokens = 32768
    if (m.reasoningBudget === 8192) m.reasoningBudget = 0
    out.model = m
  }
  if (r.agent && typeof r.agent === 'object') {
    const a = { ...(r.agent as Record<string, unknown>) }
    if (ver < 2 && a.compressThresholdPct === 40) delete a.compressThresholdPct
    // Welle 13c: altes Rundenlimit 40 (Standard) -> 80
    if (ver < 3 && a.maxToolRounds === 40) a.maxToolRounds = DEFAULT_MAX_TOOL_ROUNDS
    // Welle 72: Forge schreibt alle Standardwerte aus - ein altes "false" ist der alte Standard. Einmal umstellen; wer den Schalter
    // danach wieder ausmacht, behaelt seine Wahl (settingsVersion 4). Der automatische Pruefer (autoPruefer) braucht keinen neuen
    // Wert: ein ausgeschalteter bleibt aus, ein eingeschalteter startet nur noch bei Abwesenheit und mit Slot-Speicher (pruefer-wire).
    if (ver < 4 && a.criticSkipGreen === false) a.criticSkipGreen = true
    out.agent = a
  }
  return out
}

/** Welle 74: neue Schriftgroessen - der alte Standard 13 px entspricht jetzt 14 px. Nur bei Dateien von vorher (ohne ui.theme), damit eine
 *  spaeter bewusst gewaehlte 13 bleibt. Eigene Zahl statt settingsVersion, weil es nur das Aussehen betrifft. */
function migrateLook(r: Record<string, unknown>): Record<string, unknown> {
  const ui = r.ui as Record<string, unknown> | undefined
  if (!ui || typeof ui !== 'object' || ui.theme !== undefined || ui.fontSize !== 13) return r
  return { ...r, ui: { ...ui, fontSize: 14 } }
}

export interface ModelConfig {
  baseUrl: string
  apiKey: string
  model: string
  contextWindow: number
  // Welle 13b: nur gesendet, wenn ausdruecklich gesetzt (fehlt = Sampling-Vorgabe des Servers gilt). Lernaufrufe setzen 0.
  temperature?: number
  maxTokens: number
  // Denk-Budget pro Antwort (Tokens): wird als llama.cpp-Request-Feld reasoning_budget (+ reasoning_budget_message)
  // mitgeschickt. 0 oder fehlt = Feld nicht senden (Welle 13b: der Server gibt sein Budget vor, z. B. 16384).
  reasoningBudget?: number
  // Denk-Aufwand: reasoning_effort (top-level) + chat_template_kwargs.reasoning_effort. Fehlt = 'medium'.
  reasoningEffort?: ReasoningEffort
  // Welle 8: Nachdenken des Modells fuer Agentenlaeufe: 'auto' = Template-Standard, 'off' = enable_thinking=false
  // (schneller, weniger Grübeln; fuer Zusatzaufrufe wie Zusammenfassung ist es ohnehin aus). Fehlt = 'auto'.
  // 'adaptive' (Standard): Nachdenken nur in der ersten Runde einer Aufgabe/Etappe und nach dem Hinweis "Ansatz wechseln";
  // nach Tool-Ergebnissen, verify rot und einem Abschnitt am Token-Limit wird ohne Nachdenken weitergearbeitet.
  thinking?: 'auto' | 'adaptive' | 'off'
  // Welle 31: Modellfamilie (Einstellung). 'auto' = aus Modell-ID bzw. Architektur (/props) erkennen; 'qwen3' = wie bisher;
  // 'qwen4' = Qwen 4 (Denkstufen low/high/xhigh, medium wird high, Denken aus = reasoning_effort "none"). Fehlt = 'auto'.
  family?: 'auto' | 'qwen3' | 'qwen4'
  // Welle 31: Bildverstaendnis (Einstellung). 'auto' = vom Server erkennen (/props modalities.vision bzw. --mmproj). Fehlt = 'auto'.
  vision?: 'auto' | 'on' | 'off'
  // Welle 31 (nur Laufzeit, nie gespeichert): beim Laufstart aufgeloeste Familie ('qwen4' | 'default'; fehlt = 'default').
  wireFamily?: 'qwen4' | 'default'
  // Welle 31 (nur Laufzeit): Template-Selbsttest meldete effortEarly === false - bei Qwen 4 darf die Stufe dann je Runde wechseln
  // (Denken aus je Runde = "none"). Sonst bleibt der Chat-Wert in jedem Request gleich (KV-Cache).
  effortSwitchOk?: boolean
  // Welle 31 (nur Laufzeit): Modell versteht Bilder (aufgeloest aus Einstellung und Server). Fehlt = nein.
  visionOk?: boolean
  // Welle 32: Denktext frueherer Antworten im Verlauf mitschicken (reasoning_content). 'auto' = an bei Qwen 4, wenn das Template ihn
  // rendert (/props chat_template_caps.supports_preserve_reasoning); 'on'/'off' = immer/nie. Fehlt = 'auto'.
  keepReasoning?: 'auto' | 'on' | 'off'
  // Welle 32 (nur Laufzeit): aufgeloester Wert fuer diesen Chat (je Chat fest, KV-Cache). Fehlt = aus (Body wie bisher).
  reasoningKept?: boolean
  // Welle 72 (nur Laufzeit): Chat-Vorlage behaelt alten Denktext nur mit chat_template_kwargs.preserve_thinking (laut Selbsttest).
  preserveThinking?: boolean
  // Welle 72 (nur Laufzeit): Chat-Vorlage wirft alten Denktext bei jeder neuen Benutzer-Nachricht weg - Harness-Hinweise gehen dann als
  // Werkzeug-Ausgabe mit (openai-client toOpenAiMessages), sonst wuerde der ganze laufende Auftrag neu eingelesen.
  thinkingDrops?: boolean
  // Welle 72 (nur Laufzeit): Aufwand nur fuer DIESEN Auftrag, ohne die Stufe am Prompt-Anfang zu aendern (wirkt ueber das Denk-Budget).
  effortOnce?: EffortChoice
  // Welle 78 (nur Laufzeit, nicht bei Qwen): was in diesem Chat vorne im Prompt steht (Denkstufe, Nachdenken aus). Fehlt = aus Modell-Profil
  // und Einstellung.
  vorn?: import('./llm/modell-profil').ModellVorn
}

export interface UsageStats {
  promptTokens: number
  completionTokens: number
  // Denk-Tokens: Schaetzung aus der Laenge von reasoning_content (der Server zaehlt sie nicht getrennt).
  reasoningTokens?: number
  durationMs: number
  tokensPerSecond: number
  // KV-Cache-Messung (llama.cpp: timings.cache_n/prompt_n/prompt_ms bzw. usage.prompt_tokens_details.cached_tokens).
  // Fehlt = der Server liefert keine Angaben.
  cacheTokens?: number // aus dem Cache wiederverwendete Prompt-Tokens
  promptEvalTokens?: number // neu eingelesene Prompt-Tokens ("Kontext verarbeiten")
  promptEvalMs?: number // Dauer des Neueinlesens
  firstTokenMs?: number // Zeit vom Absenden bis zum ersten Token/Chunk (enthaelt ggf. das Laden des Modells)
}

export type Mode = 'auto' | 'manual' | 'accept_edits' | 'plan'

export interface RunOptions {
  runId: string
  sessionId: string
  cwd: string
  mode: Mode
  model: ModelConfig
  messages: ChatMessage[]
  userInput: string
  zitate?: NachrichtZitate // Welle 74: zitierte Stellen, die vorn in userInput stehen (core/zitat.ts)
  maxToolRounds: number // Welle 13c: Modellrunden je Auftrag bzw. je Etappe (Standard 80)
  commandTimeoutSec: number
  // Welle 13c: Zeitlimit des Pruefbefehls (verify) in Sekunden. Fehlt = commandTimeoutSec. Ueberschritten = eigener Status
  // VERIFY ZEITLIMIT (kein Rot: keine Reflexion, kein Fehler-Fingerabdruck, Abschluss erlaubt, verifyGreen false).
  verifyTimeoutSec?: number
  /** Gegenpruefung F4: false = gespeicherte Prueftests (.forge/pruefer/) laufen bei verify nicht mit (Einstellung agent.prueferRegression). */
  prueferRegression?: boolean
  maxOutputLines: number
  // Welle 13b: ausdrueckliche Ueberschreibung der Kompressions-Schwelle in % des Kontextfensters. Fehlt/0 = automatisch aus n_ctx
  // (Kompression ab n_ctx − CONTEXT_RESERVE_TOKENS, siehe contextLimits).
  compressThresholdPct?: number
  // Welle 16: zuletzt gemessenes n_ctx (engine-info.json) als Rueckfall vor DEFAULT_CONTEXT_WINDOW, wenn /props nicht antwortet;
  // onContextWindowMeasured meldet ein vom Server gelesenes n_ctx zum Merken. Beides fehlt = altes Verhalten.
  rememberedContextWindow?: number
  onContextWindowMeasured?: (nCtx: number) => void
  verifyCommand?: string
  // Welle 43: Entscheidung des Benutzers zum Pruefbefehl dieses Projekts (live gelesen). 'none' = „Ohne Prüfbefehl arbeiten“: keine
  // Hinweise an das Modell, Vorschlaege verfallen. Fehlt/null = noch nicht entschieden.
  verifyChoice?: () => VerifyChoice | null
  // Welle 74: der Pruefbefehl, den Forge sich fuer dieses Projekt still gemerkt hat, und was dort schon durchlief (core/verify/gemerkt.ts)
  pruefbefehl?: import('./verify/gemerkt').PruefbefehlApi
  // Welle 92: wie die Tests VOR diesem Auftrag standen (core/verify/vorher-rot.ts). Fehlt = wie bisher: rot bleibt rot.
  vorherRot?: VorherRotQuelle
  // Welle 14 Teil 2: Antwort true/false (ganz erlauben/ablehnen) oder PermissionDecision (nur ausgewaehlte Aenderungsbloecke)
  /** immer: auch fragen, wenn der Benutzer dieses Werkzeug fuer den ganzen Lauf erlaubt hat (ein Nur-lesen-Ordner ist betroffen). */
  askPermission?: (call: ToolCall, o?: { immer?: boolean }) => Promise<boolean | PermissionDecision>
  // Welle 21: Rueckfrage an den Benutzer (Tool ask_user). Wartet ohne Zeitlimit; null = nicht beantwortet (Stopp). Fehlt = das Tool
  // meldet "hier nicht moeglich" und das Modell entscheidet selbst (Bench, Tests, Vorwaermen).
  askUser?: (req: { askId: string; questions: AskQuestion[] }) => Promise<AskAnswer[] | null>
  // Welle 2: Einstellungen fuer web_search/web_fetch (optional, Standard = WebConfigSchema)
  web?: WebSettings
  // Phase 3: Gedaechtnis - relevante Punkte landen im Systemprompt, remember legt neue an.
  memory?: MemoryApi
  /**
   * Welle 72 (vorher beforeLlmCall): JEDER Modellaufruf dieses Laufs (Runden, Kritiker, Zusammenfassung, Lernen) laeuft durch diese
   * Schleuse. Hintergrund-Aufgaben holen sich hier den GPU-Slot; hat der Hauptchat Vorrang, wird nur dieser Aufruf abgebrochen
   * (inneres Signal) und spaeter wiederholt. optional = darf ausfallen (Lernen): nicht warten, nicht wiederholen. Fehlt = direkt.
   */
  llmGate?: LlmGate
  /** Welle 74: Prozesse dieses Chats (ueberleben den Auftrag, wenn es ein Entwicklungsserver ist oder der Benutzer sie verschoben hat).
   *  Fehlt = eigene Liste, die am Laufende beendet wird. */
  background?: import('./tools/background').BackgroundRegistry
  /** Welle 72: eigener Absender im KV-Cache-Register (Hintergrund-Aufgabe: 'bg:<id>'). Fehlt = Hauptchat 'main:<sessionId>'. Mit eigenem
   *  Absender gilt promptStart auch bei leerem Verlauf (die Aufgabe beginnt mit dem Prompt-Anfang ihres Chats). */
  cacheTag?: string
  // Welle 6: Wissensquellen (search_docs + Auto-Suche vor dem ersten Request), Skills (Liste im Systemprompt + use_skill),
  // Referenzdateien (werden an die Nutzer-Nachricht angehaengt).
  knowledge?: KnowledgeApi
  skills?: SkillsApi
  attachments?: Attachment[]
  // Welle 7
  autoVerify?: boolean // Standard true: Abschluss ohne gruenes verify -> Harness fuehrt verify selbst aus
  backup?: FileBackupApi // Sicherung vor der ersten Aenderung einer Datei (main/backups.ts)
  befehle?: BefehlsHaken // Welle 74: Zeitleiste der Vorschau sieht vor und nach einem Befehl nach den Dateien (main/preview-befehle.ts)
  /** Welle 91: Der Stand vor dem Auftrag (git-checkpoints.ts) entsteht neben der Modellanfrage. Vor dem ersten Schritt, der etwas aendern
   *  kann (Schreib-Werkzeug, Befehl, Hook, MCP), wartet der Agent einmal hierauf; Lesen wartet nicht. Wirft nie. */
  vorAenderung?: () => Promise<unknown>
  // Welle 8
  loopGuard?: boolean // Standard true: identisches Lesen abfangen + Lese-Budget
  repeatGuard?: boolean // Welle 78, Standard true: endlose Wiederholung innerhalb einer Antwort beenden (review/text-wiederholung.ts)
  readBudget?: number // Lesevorgaenge ohne Aenderung bis zum Hinweis "jetzt schreiben" (Standard 8, 0 = aus)
  stages?: boolean // Standard true: set_tasks verfuegbar, Etappen laufen mit frischem Kontext
  directives?: boolean // Standard true: Stichwoerter + Datei-Verweise in der Nutzer-Nachricht erkennen
  keywordRules?: CustomKeywordRule[] // eigene Stichwoerter des Benutzers (Einstellungen → Stichwörter), wirken in parseDirectives
  // Welle 9
  // Welle 33 B3: Sprachserver (clangd, typescript-language-server, pyright), wenn eingeschaltet. Fehlt = kein LSP.
  lsp?: import('./lsp/manager').LspManager
  // Welle 43: angebundene MCP-Server (stdio/HTTP) und Headless-Browser-Pruefung (browser_check). Fehlen = nicht aktiv.
  mcp?: import('./mcp/manager').McpManager
  browserCheck?: import('./tools/browser_check').BrowserCheckApi
  spillLogs?: boolean // Welle 33 B2: grosse run_command/verify-Ausgaben voll nach .forge/tmp/<id>.log (Standard true)
  syntaxCheck?: boolean // Standard true: nach write/edit sofort Syntax der Datei pruefen (g++ -fsyntax-only, esbuild, py_compile)
  // Welle 17: Abschluss-Build mit Linken (CMakeLists.txt/Makefile, Zeitlimit FINAL_BUILD_TIMEOUT_SEC). Im Kern fehlt = AUS,
  // Einstellung agent.finalBuild Standard AN
  finalBuild?: boolean
  errorContext?: boolean // Standard true: bei verify rot Datei:Zeile aus der Ausgabe ziehen und +-ERROR_CONTEXT_LINES Zeilen mitgeben
  /** Seit Welle 85 ohne Wirkung (Forge lernt nicht mehr von selbst; der Arbeitsstand kostet keinen Modellaufruf). Bleibt eine Ausgabe lang geduldet. */
  autoLearn?: boolean
  /** Welle 39/72: Auto-Lernen nur nach echtem rot -> gruen bzw. einer Korrektur des Benutzers mitten im Lauf (runs.ts: Standard an;
   *  nur ein ausdruecklich gewaehltes „Gründlich“ lernt auch aus Quellen und Waechter-Hinweisen). */
  autoLearnStrict?: boolean
  /** Welle 72 (Profil „Schnell“, vorher an autoLearnStrict gebunden): keine automatische Websuche bei rotem verify. */
  noErrorResearch?: boolean
  projectMemory?: boolean // Standard true: <cwd>/FORGE.md in den Systemprompt laden und gelernte Projektregeln dort nachtragen
  // Welle 11: Einstellungen fuer learn_from_file (URLs in Dateien folgen)
  learnOptions?: { followUrls: boolean; maxUrls: number }
  /** Welle 72: learn_from_file mitten im Lauf nur vormerken (gelernt wird nach dem Lauf, wenn der Benutzer weg ist). Fehlt = sofort. */
  queueLearn?: QueueLearn
  // Stichwoerter vom Modell: Tool keyword_rules liest/aendert settings.agent.keywordRules ueber diese API (Main). Fehlt = nicht verfuegbar.
  keywords?: KeywordRulesApi
  // Welle 12a: Qualitaet am Abschluss (je einzeln abschaltbar, damit der Bench zeigt, was hilft). Im Kern gilt: fehlt = AUS
  // (bestehende Tests/Skripte unveraendert); die Einstellungen (agent.criticReview/testGuard/reproFirst) haben Standard AN.
  criticReview?: boolean // Kritiker-Runde nach gruenem verify: Modell prueft ohne Tools Aufgabe + Diff, Befund -> neue Arbeitsrunde
  compactVerify?: boolean // Welle 35b: false = gruenes verify mit voller Ausgabe im Kontext (fehlt = an)
  directStyle?: boolean // Welle 35b: false = ohne Stil-/Buendel-Satz im Systemprompt (fehlt = an)
  modelTitle?: boolean // Welle 42: true = Titel-Regel im Systemprompt, <titel> der ersten Antwort wird ausgewertet (fehlt = aus)
  /** Welle 74: Braucht der Chat nach diesem Lauf noch einen Titel? Text der versteckten Nachfrage oder null. Gefragt wird nach dem gemeldeten
   *  Laufende, live (inzwischen umbenannt = null). Fehlt = nie (Hintergrund, Fix-Lauf, Tests). */
  titleAsk?: (lauf: { smallTalk: boolean; tools: boolean }) => string | null
  /** Welle 46b: RAM-Cache des Servers vertrauen - fehlt --cache-ram, gilt der llama-server-Standard 8192 MiB, und ein noch nicht
   *  gemessener RAM-Cache gilt nicht als "Platz kalt" (kein vorsorgliches Kuerzen in Runde 0). false = Verhalten vor Welle 46b. Fehlt = an. */
  ramCacheDefault?: boolean
  criticSkipGreen?: boolean // Welle 35: Kritiker ueberspringen, wenn verify gruen ist, keine Todos offen sind und der Diff keine Red-Flags hat
  testGuard?: boolean // Test-Waechter: weniger Tests, neue skip/only, geloeschte Tests, auskommentierte asserts -> Abschluss abgelehnt
  reproFirst?: boolean // Fix-Absicht (fix/broken/debug): erst roter Nachweis (verify target=...), dann rot->gruen, sonst kein Abschluss
  // Welle 12b: Denkweise + Arbeitsgedaechtnis (je einzeln abschaltbar; im Kern fehlt = AUS, Einstellungen Standard AN)
  effortHints?: boolean // Schwierigkeit schaetzen: leicht -> kurzes Denk-Budget, schwer -> Hinweis + Denken nach rot, 2x rot in Folge -> xhigh-Hinweis
  reflection?: boolean // nach verify rot: Hypothese/Beleg/Aenderung vor dem naechsten Edit; gleiche Hypothese zweimal -> Ansatz wechseln
  reflectionLearn?: boolean // seit Welle 85 ohne Wirkung (kein selbsttätiges Lernen mehr); bleibt eine Ausgabe lang geduldet
  notes?: boolean // Tool notes: Notizblock des Modells, ueberlebt Etappen und Kompression (Anzeige im Aufgaben-Panel)
  // Welle 12c: schneller pruefen, Code finden, aus frueheren Fehlern lernen (je einzeln abschaltbar; im Kern fehlt = AUS, Einstellungen Standard AN)
  tieredVerify?: boolean // gestufte Pruefung: verify des Modells prueft erst Typecheck geaenderter Dateien + betroffene Tests, volles verify beim Abschluss
  repoMap?: boolean // Repo-Karte (Symbolindex aus outline) + Tool find_symbol; kompakte Karte im Kontext bei grossen Projekten
  knownFixes?: boolean // Fehler-Fingerabdruck: verify rot mit bekanntem Fehler -> Hinweis "so wurde er schon geloest" aus dem Lernspeicher
  // KV-Cache-Diagnose: bisherige Cache-Liste der Sitzung (session.stats.cacheHistory), wird fortgeschrieben. Fehlt = leer.
  cacheHistory?: CacheRound[]
  // Welle 91: session.stats.serverFehlerGemeldet - der Befund „Server-Fehler“ wurde in diesem Chat schon genannt (dann nie wieder).
  serverFehlerGemeldet?: boolean
  // Welle 27 Punkt 1: Fix-Lauf des Pruefers - frischer kleiner Kontext (System + Tools + Auftrag mit Befunden und Umriss der
  // geaenderten Dateien) statt des ganzen Verlaufs. Die Nachrichten werden mit fixRun markiert.
  freshContext?: boolean
  // Welle 30 Punkt 1: waehrend des Wartens vor dem ersten Fortschritt alle ~2 s nur lesend GET /running bzw. /upstream/<m>/slots
  // abfragen ("Modell wird geladen", "Server rechnet noch an einem anderen Auftrag"). Fehlt = aus (Tests ohne Engine-Endpunkte).
  waitWatch?: boolean
  // Welle 30 Punkt 1: Wartephasen VOR dem Agenten (GPU-Slot, Vorbereitung im Main, Modell laedt) - landen in der ersten Cache-Runde.
  waitPhases?: WaitPhase[]
  // ---- Welle 14 ----
  // Steuern waehrend des Laufs: Nachrichten des Benutzers, die vor der naechsten Modellrunde als Benutzer-Hinweis eingespeist
  // werden (der Lauf bricht nicht ab). pending() = liegt etwas an (dann endet der Lauf nicht, sondern speist erst ein),
  // take() = alle anliegenden Nachrichten entnehmen. Fehlt = kein Steuern.
  steer?: SteerSource
  // Welle 84: Nachrichten waehrend des Laufs gleich beantworten und danach weiterarbeiten (core/zwischen.ts). Im Kern fehlt = AUS (Verhalten
  // wie Welle 14/63), Einstellung agent.zwischenantwort Standard AN.
  zwischenantwort?: boolean
  // Welle 84: Folgeauftrag aus wartenden Nachrichten - ihre Kennungen (mit Leerzeichen getrennt), landen als steerId an der Nachricht
  steerId?: string
  // Dauerhafte Freigaben pro Befehlsmuster und Projekt (Einstellungen agent.commandRules): true = Befehl ohne Rueckfrage
  // ausfuehren (run_command, run_background, verify mit target). Wird bei jedem Aufruf neu gefragt (live). Fehlt = keine Regeln.
  commandAllowed?: (command: string) => boolean
  // Plan -> Umsetzen: Text des Plans (letzte Antwort des Plan-Laufs). Der Agent legt daraus die Todo-Liste an (Schritte = Punkte).
  planText?: string
  /** Welle 85: Der Chat-Titel steht fest (vom Modell gesetzt oder vom Benutzer vergeben, core/title.ts titelStand). Dann bekommt der Chat einmal
   *  die Zeile „[Harness] Neu: der Chat hat seinen Titel …“. Fehlt = nichts. */
  titelSteht?: boolean
  /** Welle 85: Knopf „Weitermachen“ ('weiter') bzw. „Anders versuchen“ ('anders'). Nur dieses Feld stellt die offene Aufgabenliste und die
   *  ursprüngliche Aufgabe wieder her (bei 'anders' zusätzlich der Hinweis auf einen anderen Ansatz) - kein erkanntes Wort. */
  fortsetzen?: 'weiter' | 'anders'
  /** Welle 74: alle Ordner des Projekts (live gelesen); fehlt = nur cwd. */
  folders?: import('./ordner').OrdnerSatz
  /** Welle 74: Der Benutzer hat „Darf Forge in den Ordner … schauen?“ mit Ja beantwortet - ins Projekt (bzw. den Chat) aufnehmen.
   *  Danach muss folders.list() ihn enthalten. Fehlt = Forge fragt nicht, der Pfad bleibt gesperrt. */
  addFolder?: (f: ProjectFolder) => void
  /** Welle 74: Darf der Ordner ueberhaupt dazu (Laufwerke, Systemordner)? Satz, warum nicht, oder null. */
  folderRefusal?: (path: string) => string | null
  /** Welle 46c (Sandkasten): Projektordner fuer den Systemprompt (bleibt byte-gleich, KV-Cache), waehrend cwd der Worktree ist. */
  promptCwd?: string
  /** Welle 85: Chat ohne Projektordner (der Überblick zeigt dann „Ohne Projektordner gebaut“ mit Ort). */
  ohneOrdner?: boolean
  /** Welle 85: Chat, aus dem dieser abgezweigt wurde - sein Arbeitsstand steht wie der eigene nie im eigenen Überblick. */
  ursprungChat?: string
  /** Welle 46c: zusaetzlicher Hinweis im Laufkontext (nicht im Systemprompt), z. B. der Sandkasten-Ordner. */
  runNote?: string
  // ---- Welle 14 Teil 2: Regel-Hierarchie ----
  // Standard true: globale FORGE.md (globalRules), CLAUDE.md/AGENTS.md des Repos (stabil sortiert im Systemprompt) und FORGE.md in
  // Unterordnern (an die Tool-Ausgabe angehaengt, sobald ein Tool dort eine Datei liest/aendert). false = nur das Projektgedaechtnis.
  ruleFiles?: boolean
  // Inhalt der globalen FORGE.md im Forge-Datenordner (Main liest sie je Lauf; '' bzw. fehlt = keine). Gilt in jedem Projekt.
  globalRules?: string
  // ---- Welle 72: Prompt-Anfang je Chat eingefroren ----
  /** Gespeicherter Prompt-Anfang dieses Chats (Session.promptStart). Fehlt = noch keiner (der erste Auftrag baut ihn). */
  promptStart?: PromptStart
  /** Neu gebauter Prompt-Anfang zum Speichern (genau einmal je Chat). */
  onPromptStart?: (p: PromptStart) => void
  /** false = den Systemprompt bei jedem Auftrag neu bauen (Einstellung agent.chatPromptFreeze aus). Fehlt = eingefroren. */
  freezePrompt?: boolean
  // ---- Welle 14 Teil 3: Hooks ----
  // Vom Benutzer FREIGEGEBENE Hooks aus forge.json (Main prueft die Pruefsumme vor dem Lauf; Aenderungen an forge.json waehrend des
  // Laufs wirken nicht). Fehlt = keine Hooks. Nie Teil des Prompts (KV-Cache unberuehrt), Ergebnisse nur an Tool-Ausgaben angehaengt.
  hooks?: ForgeHooks
  // ---- Welle 60: Geschwindigkeit & Lauf-Roentgen ----
  // ---- Welle 61: Qwen 4 35B-A3B Turbo ----
  /** Adaptive Thinking-Bremse pro Runde (reasoning_budget: kurz beim Suchen, mittel beim Editieren, voll nach rotem verify). */
  adaptiveThinking?: boolean
}

/** Welle 60: Lauf-Roentgen (Zeit-Aufschluesselung pro Lauf fuer die Fertig-Karte). */
export interface RunTelemetry {
  totalMs: number
  prefillMs: number
  thinkingMs: number
  outputMs: number
  toolsMs: number
  verifyMs: number
  rounds: number
  toolCalls: number
  cacheHitPct?: number
  toolsOffered?: number
  scoutFiles?: number
  /** Welle 72: jede Anfrage an das Modell in diesem Lauf (Hauptrunden und Nebenaufrufe) mit Einlese-Menge und Grund. */
  requests?: RequestRecord[]
  // ---- Welle 74: Zahlen unter dem Eingabefeld (core/lauf-zahlen.ts); fehlt = nicht gemessen ----
  /** geschriebene Tokens aller Modellrunden (Denken + Antwort) */
  outTokens?: number
  /** erste Modellrunde: Zeit vom Absenden bis zum ersten Zeichen */
  firstTokenMs?: number
  /** Summen ueber ALLE Anfragen (requests behaelt nur die letzten): aus dem Cache, neu dazugekommen, unnoetig neu gelesen */
  cachedTokens?: number
  newTokens?: number
  rereadTokens?: number
}

/** Welle 74: Woraus der belegte Kontext besteht (Tokens, zusammen = usedTokens). */
export interface ContextParts {
  system: number
  tools: number
  files: number
  talk: number
}

/**
 * Welle 72: eine Modellanfrage - was musste neu eingelesen werden und warum? promptTokens = cachedTokens + newTokens + rereadTokens.
 * rereadTokens = Text, den der Server in diesem Chat schon einmal gelesen hatte und trotzdem noch einmal lesen musste (Ziel: 0).
 */
export interface RequestRecord {
  round: number // Modellrunde des Laufs (1-basiert); Nebenaufrufe tragen die Runde, nach der sie kamen
  promptTokens: number
  cachedTokens: number
  newTokens: number
  rereadTokens: number
  reason: string // deutscher Satz, z. B. "Tool-Liste geändert: neu keyword_rules"
  /** Nebenaufruf (z. B. "Kritiker", "Lernen", "Zusammenfassung"). Fehlt = normale Arbeitsrunde. */
  call?: string
  /** true = der Server liefert keine Messwerte, Zahlen aus dem Vergleich der Prompts geschaetzt. */
  estimated?: boolean
  /** Einlesezeit laut Server (ms). */
  ms?: number
}
/** So viele Anfragen merkt sich ein Lauf einzeln (die mit doppelt gelesenem Text bleiben, die unauffaelligen fallen zuerst weg). */
export const REQUEST_RECORDS_MAX = 80

// ---- Welle 21: Rueckfragen mit Antwort-Auswahl (Tool ask_user, Logik in core/ask.ts) ----
/** Eine Antwort-Moeglichkeit (Label kurz, Beschreibung ein Satz). "Sonstiges" fuegt Forge selbst hinzu. */
export interface AskOption {
  label: string
  description?: string
}
/** Welle 74: Recht eines Projektordners. Der erste Ordner (Hauptordner) darf immer geaendert werden. */
export type FolderAccess = 'lesen' | 'aendern'
export interface ProjectFolder {
  path: string
  access: FolderAccess
}
/** Ordner mit Anzeigenamen (eindeutig im Projekt); main = Hauptordner: dort baut Forge, dort laufen Befehle. */
export interface FolderInfo extends ProjectFolder {
  name: string
  main?: boolean
  /** Nur Anzeige: der Ordner ist gerade nicht erreichbar (Stick abgezogen, geloescht). */
  missing?: boolean
}
/** Projekt = Name + ein oder mehrere Ordner; path = Hauptordner (Schluessel wie in PROJECTS_LIST). */
export interface ProjectInfo {
  path: string
  name: string
  folders: FolderInfo[]
}

/** Eine Frage der Karte: Ueberschrift (kurz, Reiter), Fragetext, 2-4 Optionen, Einzel- oder Mehrfachauswahl, optional empfohlen. */
export interface AskQuestion {
  header: string
  question: string
  options: AskOption[]
  multiSelect: boolean
  /** Index der empfohlenen Option (fehlt = keine). */
  recommended?: number
  /** Welle 74: „Darf Forge in den Ordner … schauen?“ - eigene Karte mit vollem Pfad, ohne „Sonstiges“. */
  folder?: { name: string; path: string }
}
/** Antwort je Frage (gleiche Reihenfolge wie die Fragen): gewaehlte Optionen (Index) und Freitext "Sonstiges". */
export interface AskAnswer {
  selected: number[]
  other?: string
}

/** Welle 14 Teil 2: Antwort auf eine Berechtigungsfrage. hunks = IDs der angenommenen Aenderungsbloecke (EditPreview.hunks);
 *  fehlt = ganze Aenderung. Leere Liste = nichts angenommen (wie Ablehnen). Nur fuer write_file/edit_file mit Bloecken. */
export interface PermissionDecision {
  allow: boolean
  hunks?: number[]
}

/** Welle 14: eine Nachricht des Benutzers waehrend eines laufenden Auftrags (Steuern). attachments = gelesene Referenzdateien. */
export interface SteerMessage {
  id: string
  text: string
  attachments?: Attachment[]
  zitate?: NachrichtZitate // Welle 74
}
/** Welle 84: was eine wartende Nachricht zum Zeichnen braucht (Ereignis 'steer' und Schnappschuss fuer die App). */
export interface SteerAnzeige { zwischen?: true; at?: number; attachments?: string[]; images?: ChatImage[] }
export interface SteerSource {
  pending(): boolean
  take(): SteerMessage[]
}

/** Eigene Stichwoerter lesen/aendern (Main speichert in settings.agent.keywordRules und aktualisiert die Oberflaeche).
 *  add/update/remove werfen Error mit deutschem Text (ungueltige Regex, Dublette, max. 200, unbekannte id). */
export interface KeywordRulesApi {
  list(): CustomKeywordRule[]
  add(r: { pattern: string; label?: string; note: string; effect?: CustomKeywordEffect; regex?: boolean }): CustomKeywordRule
  update(id: string, patch: Partial<Omit<CustomKeywordRule, 'id'>>): CustomKeywordRule
  remove(id: string): CustomKeywordRule
}

export type CompressMethod = 'drop_tool_outputs' | 'summarize'

export type RunEvent =
  | { type: 'token'; runId: string; text: string; channel: 'content' | 'reasoning' }
  // Welle 42: Titel, den das Modell in seiner ersten Antwort per <titel>…</titel> vorgeschlagen hat (Main setzt ihn, ausser umbenannt)
  | { type: 'model_title'; runId: string; title: string } // Welle 74: nur Agent -> Hauptprozess (prueft und meldet dann title_changed)
  // Welle 74: versteckte Titel-Nachfrage nach dem Lauf - Frage und Antwort zusammen (nie halb). Der Hauptprozess ergaenzt sessionId.
  | { type: 'title_exchange'; runId: string; sessionId?: string; messages: ChatMessage[]; title: string; failed?: boolean }
  | { type: 'message'; runId: string; message: ChatMessage }
  | { type: 'tool_call'; runId: string; call: ToolCall }
  | { type: 'tool_result'; runId: string; callId: string; name: string; ok: boolean; output: string; durationMs: number; full?: string /* Welle 33: nur Oberflaeche */; extra?: StepExtra /* Welle 74 */ }
  // Welle 74: neue Ausgabe eines laufenden Befehls (hoechstens etwa 3 Meldungen je Sekunde; nur Anzeige, aufgeklappter Schritt)
  | { type: 'tool_output'; runId: string; callId: string; text: string }
  // Welle 74: Gedaechtnis-Eintraege, die dieser Lauf mitbekommen hat (Zeile "Erinnert"); tokens = ihre Groesse
  | { type: 'memory_applied'; runId: string; points: MemoryPoint[]; tokens?: number }
  // Welle 13c: timeout = Pruefbefehl hat das Zeitlimit ueberschritten (eigener Status, kein Rot; ok ist dann false)
  | { type: 'verify_result'; runId: string; ok: boolean; command: string; output: string; durationMs: number; attempt: number; neutral?: boolean; timeout?: boolean }
  | { type: 'context_stats'; runId: string; stats: ContextStats }
  // Welle 7: preview = Diff-Vorschau (alt/neu) fuer write_file/edit_file im Manuell-Modus (CORE-B fuellt sie, optional)
  // why (Welle 74): warum gefragt wird, wenn der Modus allein es nicht erklaert (ein Satz fuer die Karte)
  | { type: 'permission_request'; runId: string; call: ToolCall; preview?: EditPreview; why?: string }
  // Welle 7: Datei dieses Laufs geaendert/angelegt (nur nach erfolgreichem write_file/edit_file; run_command ist nicht erkennbar)
  | { type: 'file_changed'; runId: string; path: string; kind: 'created' | 'modified' }
  | { type: 'compressed'; runId: string; removedTokens: number; method: CompressMethod }
  // Welle 13c: reason = Endgrund bei incomplete (Toast je Grund, sichtbare Assistant-Nachricht), canContinue = "Weiter" anbieten
  // Welle 60: telemetry = Lauf-Roentgen (Prefill/Denken/Antwort/Tools/Verify/Cache)
  // Welle 85: standText = Worte des Modells für den Arbeitsstand (Anfang der letzten Antwort ohne Überschriften und Code; bei Etappen
  // „n von m Etappen fertig.“ plus die Zusammenfassung der letzten fertigen Etappe). Nie ein von Forge gebauter Endtext; fehlt, wenn es keinen gibt.
  | { type: 'done'; runId: string; status: 'success' | 'incomplete' | 'aborted'; finalMessage: string; verifyGreen: boolean; reason?: RunEndReason; canContinue?: boolean; telemetry?: RunTelemetry; standText?: string; zahlen?: import('./werkzeug-zahlen').WerkzeugZahlen /* Welle 88: Zaehler des Laufs, nur Zahlen - Main legt sie in werkzeug-zahlen.json ab, nie in den Chat */ }
  // Welle 85: eine Prüfung war rot und ist nach Änderungen grün - Tatsache für den Arbeitsstand (key = Fehler-Fingerabdruck, meldung = erste
  // Fehlerzeile, dateien = seit Rot geändert). Ersetzt das selbsttätige Lernen (kein Modellaufruf).
  | { type: 'behoben'; runId: string; key: string; meldung: string; dateien: string[] }
  // Welle 13b: canContinue = die Antwort des Modells brach ab, nachdem der Prompt schon eingelesen war (kein automatischer
  // Neuversuch) - die Oberflaeche bietet "Weiter" an (setzt die Aufgabe mit dem gespeicherten Verlauf fort).
  // Welle 72: telemetry auch beim fatalen Fehler (Messwerte bis dahin)
  // detail = Rohtext des Modell-Servers (nur unter „Einzelheiten“), message sagt es in Worten
  // Welle 79: hinweis = kein Fehler, nur ein Zwischenstand (ohne Warnzeichen); server = der Modell-Server kam nicht hoch („Ansehen“ öffnet den Doktor)
  | { type: 'error'; runId: string; message: string; detail?: string; fatal: boolean; hinweis?: boolean; server?: boolean; canContinue?: boolean; telemetry?: RunTelemetry; zahlen?: import('./werkzeug-zahlen').WerkzeugZahlen /* Welle 88, nur beim fatalen Fehler */ }
  // Welle 72: Messwerte nachgereicht - nach dem Laufende kamen noch Anfragen dazu (Lernen). Ersetzt die Werte aus 'done'.
  | { type: 'telemetry'; runId: string; telemetry: RunTelemetry }
  // Welle 13b: Wartezustand vor dem ersten Token. model_loading = Modell ist laut llama-swap (/running) nicht geladen;
  // prompt = Einlese-Fortschritt (llama.cpp return_progress: processed/total, cache = aus dem KV-Cache);
  // retry = Neuversuch nach Verbindungsabbruch (detail: Grund, attempt/max).
  // Welle 30 Punkt 1: ehrliche Wartezeile in Phasen. gpu_wait = wartet auf den GPU-Slot (holder = Bezeichnung des Halters,
  // preemptible = "Vorziehen" moeglich, ask = Frage "Prüfung pausieren und weiterarbeiten?"); prep = Vorbereitung vor dem Request
  // (detail = was gerade dauert, z. B. "props-Probe"); server_busy = /slots meldet is_processing fuer einen fremden Auftrag
  // (taskId, processed = n_prompt_tokens_processed); slot_check = nach einem Abbruch pruefen, ob der Server frei ist (hoechstens 5 s).
  | { type: 'wait_progress'; runId: string; phase: WaitPhaseKind; processed?: number; total?: number; cache?: number; attempt?: number; maxAttempts?: number; detail?: string; holder?: string; preemptible?: boolean; ask?: boolean; taskId?: number }
  // Welle 74: die laufende Antwort wurde unterbrochen (Chat vorne hat Vorrang) und beginnt spaeter noch einmal - gezeigten Text verwerfen
  | { type: 'round_restart'; runId: string }
  // Welle 74: Hinweis hinten an einen Chat angehaengt, in dem gerade nichts laeuft (verschobener Befehl ist fertig); runId ist leer
  | { type: 'note'; runId: string; sessionId: string; message: ChatMessage }
  // Phase 3: Der Agent hat sich einen neuen Wissenspunkt gemerkt (Tool remember).
  | { type: 'memory'; runId: string; point: MemoryPoint }
  // Welle 8: Live-Schritt waehrend der Tool-Call noch gestreamt wird (Name sofort, path/command sobald im Teil-JSON lesbar).
  // Verschwindet mit dem naechsten 'message'-Event (assistant). index = Position im aktuellen Zug.
  | { type: 'tool_pending'; runId: string; index: number; name: string; path?: string }
  // Welle 74: neues Stueck der Angaben (Teil-JSON), waehrend das Modell einen Werkzeug-Aufruf schreibt - z. B. Code in eine Datei. Nur fuer
  // die Anzeige im Fenster (Live-Code, Tok/s); aeltere Oberflaechen ignorieren es, an die App geht es nicht.
  | { type: 'tool_text'; runId: string; index: number; name: string; text: string }
  // Welle 8: Schleifen-Waechter hat eingegriffen (Anzeige als Hinweiszeile im Chat)
  | { type: 'loop_guard'; runId: string; kind: LoopGuardKind; detail: string }
  // Welle 20: run_command hat neue, ungetrackte Binaer-/Objektdateien im Projekt angelegt (a.out, *.o, *.exe …). paths = alle bisher
  // in diesem Lauf gefundenen (relativ, mit /). Die Fertig-Karte zeigt sie mit dem Knopf "Aufräumen" (nie automatisch geloescht).
  | { type: 'stray_files'; runId: string; paths: string[] }
  // Welle 8: Etappen (Aufgabenliste des Modells, jede Etappe laeuft mit frischem Kontext). Vollstaendige Liste bei jeder Aenderung.
  // Welle 13c: todo = leichte Todo-Liste des Modells (set_tasks todo=true) statt Etappen
  | { type: 'tasks'; runId: string; tasks: RunTask[]; todo?: boolean }
  // Welle 9: Syntaxpruefung direkt nach write_file/edit_file (nur diese Datei, Sekunden statt ganzer Build)
  | { type: 'syntax_check'; runId: string; path: string; ok: boolean; output: string; durationMs: number }
  // Welle 12b: Notizblock des Modells (Tool notes) hat sich geaendert - vollstaendiger Text (Anzeige im Aufgaben-Panel)
  | { type: 'notes'; runId: string; text: string }
  // Welle 14: Steuern waehrend des Laufs. pending = angenommen, wartet auf die naechste Runde (Main); injected = als
  // Benutzer-Hinweis eingespeist (Agent, die Nachricht folgt als 'message'); deferred = der Lauf endete vorher - die Nachricht
  // geht als neuer Auftrag in dieselbe Unterhaltung (Main). Welle 49: cancelled = vom Benutzer zurueckgezogen (Main); ein zweites
  // 'pending' mit derselben id = Text bearbeitet (Anzeige ersetzt den Text).
  // Welle 84: zwischen = Forge antwortet gleich darauf (die wartende Nachricht ist eine Blase im Chat, nicht die Zeile ueber dem Eingabefeld);
  // at, attachments (Dateinamen) und images zeichnen sie. Bei 'deferred' heisst zwischen: kein Hinweis, die Antwort kommt gleich danach.
  | ({ type: 'steer'; runId: string; id: string; text: string; state: 'pending' | 'injected' | 'deferred' | 'dropped' | 'cancelled'; zitate?: NachrichtZitate } & SteerAnzeige)
  // Welle 84: neuer Stand eines Wunsches (ChatMessage.zwischen.wuensche). Neue Wuensche kommen mit ihrer Nachricht, nie als eigenes Ereignis.
  | { type: 'wunsch'; runId: string; id: string; text: string; stand: import('./zwischen').WunschStand }
  // Welle 24: Lesebestaetigung - die Benutzer-Nachricht des Laufs (createdAt) hat einen neuen Zustell-Status (read/failed).
  // Main setzt ihn beim ersten Einlese-Fortschritt bzw. ersten Token (read) bzw. beim Fehlstart (failed) und speichert ihn.
  | { type: 'delivery'; runId: string; createdAt: number; state: MessageDelivery }
  // Welle 14 Teil 3: ein Hook aus forge.json ist gelaufen. target = Datei (afterEdit) bzw. Befehl (beforeCommand);
  // blocked = beforeCommand hat den Befehl gesperrt (Exit ≠ 0, Zeitlimit oder Startfehler). output gekuerzt.
  | { type: 'hook'; runId: string; event: HookEvent; command: string; ok: boolean; output: string; durationMs: number; target?: string; blocked?: boolean }
  // Welle 15 Punkt 8 (Plattform-Neutralitaet): die gewuenschte Modell-ID kennt der Server nicht (/v1/models) - der Lauf nutzt
  // "used" (vorhandenes/geladenes Modell). text = Hinweis fuer die Oberflaeche (deutsch). Aeltere Oberflaechen ignorieren es.
  | { type: 'model_fallback'; runId: string; wanted: string; used: string; text: string }
  // Welle 21: Rueckfrage des Modells (Tool ask_user) - der Lauf wartet ohne Zeitlimit auf die Antwort (Karte am PC, Sheet in der
  // App). askId ist je Lauf eindeutig; beantwortet = IPC.ASK_RESOLVED { runId, askId }. Aeltere Oberflaechen ignorieren es.
  | { type: 'ask_user'; runId: string; askId: string; questions: AskQuestion[] }

/**
 * Welle 13c: warum ein Lauf unvollstaendig endete. round_limit = Rundenlimit (Modellrunden), token_limit = Antwort mehrfach am
 * Token-Limit abgeschnitten, verify_red = verify nach mehreren Abschlussversuchen rot, guard = Waechter (Test-Waechter) lehnt
 * weiter ab, open_todos = Punkte der Todo-Liste (set_tasks todo) bzw. offene Notizblock-Punkte, no_answer = keine verwertbare
 * Antwort, tools_refused = Lauf ohne Tools, das Modell bestand auf Werkzeugen, stage_failed = eine Etappe blieb unvollstaendig,
 * compile_red = Welle 17: Kompilierfehler (Syntaxpruefung/Abschluss-Build) nach SYNTAX_MAX_REJECTIONS Ablehnungen ungeloest.
 * loop = Welle 18b: Schleifen-Bremse - fast derselbe fehlgeschlagene Schritt bzw. derselbe Gedankensatz LOOP_STOP_AT-mal ohne
 * Fortschritt (core/review/loop-brake.ts); der Lauf ist angehalten, der Benutzer waehlt Weiter / Anders versuchen / Stopp.
 */
export const RUN_END_REASONS = ['round_limit', 'token_limit', 'verify_red', 'guard', 'open_todos', 'no_answer', 'tools_refused', 'stage_failed', 'compile_red', 'loop'] as const
export type RunEndReason = (typeof RUN_END_REASONS)[number]

/** Welle 15 Punkt 8: woher das Kontextfenster stammt - server = n_ctx vom Server (/props), settings = Einstellung
 *  "Kontextfenster", estimated = Server hat n_ctx nicht gemeldet, Rueckfall DEFAULT_CONTEXT_WINDOW (Anzeige "geschätzt"). */
// Welle 16: remembered = Server antwortet (noch) nicht, zuletzt gemessenes n_ctx dieses Modells auf dieser Plattform
// (<Datenordner>/engine-info.json, Anzeige "zuletzt gemessen") - Rueckfall-Reihenfolge Server -> zuletzt gemessen -> DEFAULT.
export type ContextWindowSource = 'server' | 'settings' | 'remembered' | 'estimated'

export interface ContextStats {
  contextWindow: number
  contextWindowSource?: ContextWindowSource // Welle 15 Punkt 8 (fehlt = alte Sitzung/unbekannt)
  usedTokens: number
  usedPct: number
  lastPromptTokens: number
  lastCompletionTokens: number
  // Denk-Tokens der letzten Antwort (geschaetzt aus reasoning_content), Teil von lastCompletionTokens.
  lastReasoningTokens?: number
  // Summe der Denk-Tokens und Zahl der Modellrunden ueber den ganzen Lauf (Messung).
  reasoningTokensTotal?: number
  rounds?: number
  tokensPerSecond: number
  lastResponseMs: number
  compressThresholdPct: number
  // Welle 13b: Schwellen in Tokens, aus n_ctx berechnet (contextLimits). Fehlt = alte Sitzung (Anzeige rechnet selbst).
  compressAtTokens?: number // automatische Kompression ab hier (n_ctx − 20000 Reserve fuer Denken + Antwort)
  warnAtTokens?: number // Ring gelb + Hinweis (Kompressionsgrenze − 7000)
  newChatAtTokens?: number // Banner "Neuen Chat beginnen"
  // KV-Cache-Diagnose der letzten Modellrunde (fehlt = Server liefert keine timings/cached_tokens)
  cacheTokens?: number // aus dem Cache wiederverwendet
  promptEvalTokens?: number // neu eingelesen
  promptEvalMs?: number // Zeit fuers Neueinlesen
  cacheHitPct?: number // cacheTokens / (cacheTokens + promptEvalTokens) * 100, gerundet
  lastCacheMissReason?: string // nur bei Fehltreffer der letzten Runde: Grund (deutsch)
  cacheTip?: string // nur bei Fehltreffer: was hilft (deutsch)
  cacheHistory?: CacheRound[] // letzte CACHE_HISTORY_MAX Runden der Sitzung (aelteste zuerst)
  /** Welle 91: der Befund „wahrscheinlich ein bekannter Fehler des Modell-Servers“ wurde in diesem Chat schon einmal genannt (höchstens einmal je Chat). */
  serverFehlerGemeldet?: boolean
  // Vor dem Request (Wartezeile "Verarbeitet Kontext"): Schaetzung aus dem Vergleich mit dem zuletzt gesendeten Prompt
  pendingCache?: CachePrediction
  /** Welle 74: Aufteilung des belegten Kontexts (fehlt = aelterer Stand) */
  parts?: ContextParts
}

/** Eine Modellrunde in der Cache-Liste des Kontext-Dialogs. */
/** Welle 30 Punkt 1: detail eines wait_progress, dessen Phase (model_loading/server_busy) vorbei ist - die Zeile faellt zurueck. */
export const WAIT_PHASE_END = 'ende'

/** Welle 30 Punkt 1: Phasen der Wartezeile (vor dem ersten Token). */
export type WaitPhaseKind = 'gpu_wait' | 'prep' | 'model_loading' | 'server_busy' | 'slot_check' | 'prompt' | 'retry'

/** Welle 30 Punkt 1: wie lange eine Wartephase gedauert hat (Untertitel der Wartezeile, Kontext-Dialog je Runde). */
export interface WaitPhase {
  phase: WaitPhaseKind
  /** Lesbarer Text, z. B. "Wartet auf Prüfer", "Vorbereitung (props-Probe)". */
  label: string
  ms: number
}

export interface CacheRound {
  /** Welle 30 Punkt 1: Wartephasen dieser Runde vor dem ersten Token (nur Phasen > 0,5 s). */
  phases?: WaitPhase[]
  at: number
  cacheTokens: number
  promptEvalTokens: number
  promptEvalMs: number
  cacheHitPct: number
  miss: boolean // deutlich mehr neu eingelesen als erwartet
  reason?: string // Grund bei Fehltreffer (oder bewusster Neuaufbau: Etappe/Kompression)
}

/** Prognose vor dem Request: so viel steht schon im Cache (Schaetzung), so viel muss neu eingelesen werden. */
export interface CachePrediction {
  reuseTokensEst: number
  newTokensEst: number
  reason?: string // bekannter Grund fuer einen Neuaufbau (Etappe, Kompression, Systemprompt/Tool-Liste/Verlauf vorne geaendert ...)
  /** Welle 83: so viel davon hatte das Modell in diesem Chat schon einmal gelesen (ganz) bzw. liest es jetzt noch einmal (doppelt). doppelt fehlt =
   *  unbekannt, was der Server noch hat (erster Aufruf nach dem Start von Forge) - dann entscheidet erst sein gemeldeter Fortschritt. */
  bekannt?: { ganz: number; doppelt?: number }
}

/** Welle 27 Punkte 17/18: Engine-Werte (nur lesend aus GET /running bzw. /props) und Template-Selbsttest - Kontext-Dialog, Doktor. */
/** Welle 39: Qualitaetsprofil je Chat/Lauf. 'gruendlich' = bisheriges Verhalten; 'schnell' = kein automatischer Pruefer, Kritiker
 *  entfaellt bei sauberem gruenem Test (criticSkipGreen), Auto-Lernen nur nach rot -> gruen (bzw. Korrektur des Benutzers). */
export type QualityProfile = 'schnell' | 'gruendlich'
export const QUALITY_PROFILES: readonly QualityProfile[] = ['schnell', 'gruendlich']

export interface EngineReport {
  /** Kurztext der Engine-Werte (--cache-ram, Checkpoints, --parallel, Slot-Speicher, Architektur). */
  summary: string
  /** Ergebnis des Template-Selbsttests (Denkstufe vorne? Runde N Praefix von N+1?). */
  template: string
  /** Gelernte RAM-Cache-Passung (lesbar), '' = noch nicht gemessen. */
  ram: string
  /** Welle 31: erkannte Modellfamilie und gesendete Denkstufe (lesbar). Fehlt = alte Main-Version. */
  model?: string
  /** Welle 39: /props chat_template_caps.supports_preserve_reasoning des geladenen Modells (undefined = unbekannt). */
  preserveReasoning?: boolean
  /** Welle 39: Hybrid-Modell (kann nur zu Checkpoints zurueckspringen). undefined = unbekannt. */
  hybrid?: boolean
  /** Welle 91: eingebaute Vorhersage-Stufe des Modells (MTP) laut Startbefehl (--spec-type draft-mtp). fehlt = nicht feststellbar. */
  mtp?: 'an' | 'aus'
  /** Welle 91: gelesener Wert von --spec-type (fehlt = nicht angegeben). */
  specType?: string
  /** Welle 91: Genauigkeit des Server-Zwischenspeichers laut Startbefehl (lesbar, z. B. "q8_0"). fehlt = nicht feststellbar. */
  cacheTyp?: string
  /** Welle 91: gröbste Stufe (q4) - nur dann warnen Doktor und Kontext-Fenster. */
  cacheTypGrob?: boolean
  /** Welle 91: Befund „wahrscheinlich ein bekannter Fehler des Modell-Servers“ (aus Messwerten, seit dem Start von Forge, für dieses
   *  Modell und diesen Server-Stand). fehlt = kein Befund. Die Schalter stehen so da, wie der Startbefehl sie nennt (fehlt = nicht angegeben). */
  cacheFehler?: { runden: number; serverStand?: string; ctxCheckpoints?: number; checkpointMinStep?: number }
}

/** Welle 91: Warnsatz zur gröbsten Stufe des Server-Zwischenspeichers (nur Doktor und Kontext-Fenster). */
export const CACHE_TYP_GROB_SATZ = 'Die Stufe q4 spart Speicher, kostet bei langen Chats und bei Werkzeug-Aufrufen aber Genauigkeit.'

/** Groesse der Cache-Liste je Sitzung (Kontext-Dialog). */
export const CACHE_HISTORY_MAX = 20

/** Welle 72: Schleuse fuer Modellaufrufe eines Laufs (RunOptions.llmGate). */
export type LlmGate = <T>(fn: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, o?: { optional?: boolean }) => Promise<T>
/** Welle 72: Dateien zum Lernen vormerken (learn_from_file im Lauf); Rueckgabe = wie viele Dateien jetzt warten. */
export type QueueLearn = (files: string[], options: LearnFileOptions) => number

/** Ergebnis von "Kontext vorwaermen" (RUN_PREWARM). skipped = nicht ausgefuehrt (aus, Lauf aktiv, Server aus, abgebrochen;
 *  Welle 72: 'later' = Chat nur geoeffnet, nichts gesendet - vorgewaermt wird erst beim Tippen). */
export interface PrewarmResult {
  ok: boolean
  skipped?: 'off' | 'busy' | 'server' | 'aborted' | 'later'
  /** Welle 72: nach so vielen Sekunden ohne Anfrage entlaedt llama-swap das Modell (ttl) - dann gilt „vorgewärmt“ nicht mehr. */
  ttlSec?: number
  promptTokens?: number
  cachedTokens?: number
  error?: string
  /** Welle 27 Punkt 16: der Cache-Platz hielt den Stand schon (kein Request noetig). */
  alreadyWarm?: boolean
}

export interface AgentCore {
  startRun(opts: RunOptions, onEvent: (e: RunEvent) => void): Promise<void>
  abort(runId: string): void
  /** Welle 47 "Jetzt senden": nur die laufende Modellanfrage abbrechen (nicht den Lauf); false = Lauf unbekannt/gestoppt. */
  interrupt?(runId: string): boolean
  /** Welle 72: Lernen nach dem gemeldeten Laufende abbrechen (neuer Auftrag wartet). */
  stopLearning?(runId: string): void
  compress(messages: ChatMessage[], model: ModelConfig, method: CompressMethod): Promise<ChatMessage[]>
  listModels(model: ModelConfig): Promise<string[]>
  probeContextWindow(model: ModelConfig): Promise<number>
}

export interface ToolResult {
  ok: boolean
  output: string
  // Phase 3: vom Tool remember gesetzt - der Agent sendet dann ein 'memory'-Event.
  memory?: MemoryPoint
  // Welle 85: vom Modell ganz gelesene Gedaechtnis-Eintraege (search_docs source="gedächtnis") - der Agent sendet dann 'memory_applied'.
  memoryRead?: MemoryPoint[]
  // Welle 33 B2: ungekuerzte Ausgabe NUR fuer die Oberflaeche (Tool-Karte/Terminal); das Modell bekommt output (gekuerzt + Log-Pfad).
  full?: string
  // Welle 38: von einem Mehrdatei-Tool (z. B. find_symbol mit new_name) geschriebene absolute Pfade.
  changedPaths?: string[]
  // Welle 74: nur Anzeige (Unterschied, Bilder) - siehe StepExtra
  extra?: StepExtra
}

export interface ToolContext {
  cwd: string
  // Welle 88: Zaehler des Laufs (nur Zahlen: Kuerzungen, neu geschriebene Dateien). Fehlt = es wird nichts gezaehlt.
  zahlen?: import('./werkzeug-zahlen').ZahlenSenke
  // Welle 74: alle Ordner des Projekts mit Recht (live). Fehlt = nur cwd.
  folders?: import('./ordner').OrdnerSatz
  // Welle 72: Werkzeuge, die gerade nicht verfuegbar sind (die Tool-Liste bleibt immer gleich) - Name -> klarer Satz fuer das Modell.
  disabledTools?: Record<string, string>
  commandTimeoutSec: number
  maxOutputLines: number
  verifyCommand: string | null
  signal: AbortSignal
  // Welle 74: laufende Ausgabe des aktuellen Befehls (nur Anzeige). Fehlt = keine Live-Ausgabe.
  onOutput?: (chunk: Buffer) => void
  // Kein Pruefbefehl: verify prueft die Syntax dieser (absoluten) Dateien und meldet VERIFY NEUTRAL. Fehlt = keine Dateien.
  changedFiles?: () => string[]
  // Welle 2 (Vertragsaenderung, nur Core/Main): Einstellungen der Web-Tools. Fehlt = Standardwerte (WebConfigSchema).
  web?: WebSettings
  // Phase 3: Gedaechtnis. Fehlt = remember nicht verfuegbar.
  memory?: MemoryApi
  // edit_file ohne Hash-Zwang: read_file merkt sich pro Datei (absoluter Pfad) den Hash des ganzen Inhalts beim letzten
  // Lesen; edit_file prueft dagegen. Fehlt = jeder Edit braucht einen passenden expected_hash (altes Verhalten).
  readCache?: Map<string, string>
  // Welle 27: Lese-Buch des Laufs (Bereichs-Dedup, Lese-Zaehler, edit_file-Ausschnitt als bekannt). Fehlt = jede Lesung liefert alles.
  readLedger?: import('./context/read-ledger').ReadLedger
  // Welle 11: learn_from_file braucht das Modell fuer die Lern-Aufrufe und die Lern-Einstellungen. Fehlt = Tool meldet "nicht verfuegbar".
  model?: ModelConfig
  learnOptions?: { followUrls: boolean; maxUrls: number }
  queueLearn?: QueueLearn // Welle 72: Dateien nur vormerken (siehe RunOptions.queueLearn)
  // Welle 8: set_tasks legt die Etappenliste hier ab (agent.ts liest sie nach dem Tool-Call aus). Fehlt = Tool meldet "nicht verfuegbar".
  tasksSink?: { set(tasks: RunTask[]): void }
  // Welle 6: Wissensquellen (search_docs) und Skills (use_skill). Fehlt = Tool meldet "nicht verfuegbar".
  knowledge?: KnowledgeApi
  skills?: SkillsApi
  // Stichwoerter vom Modell (keyword_rules). Fehlt = Tool meldet "nicht verfuegbar".
  keywords?: KeywordRulesApi
  // Welle 12b: Notizblock des Laufs (Tool notes). Fehlt = Tool meldet "nicht verfuegbar".
  notes?: NotesApi
  // Welle 13c: leichte Todo-Liste (set_tasks mit todo=true, wie TodoWrite): agent.ts prueft offene Punkte beim Abschluss.
  // Fehlt = set_tasks todo=true meldet "nicht verfuegbar" (z. B. innerhalb einer Etappe).
  todoSink?: { set(tasks: RunTask[]): void; get(): RunTask[] }
  // Welle 13c: Zeitlimit des Pruefbefehls (verify, gestufte Pruefung) in Sekunden. Fehlt = commandTimeoutSec.
  /** Welle 19: false = gespeicherte Prueftests (.forge/pruefer/) nicht bei verify mitlaufen lassen. Fehlt = an. */
  prueferRegression?: boolean
  /** Welle 35b: false = gruenes verify mit voller Ausgabe (Einstellung agent.compactVerify). Fehlt = eine Zeile. */
  compactVerify?: boolean
  verifyTimeoutSec?: number
  // Welle 14: Hintergrund-Prozesse dieses Laufs (run_background/read_output/stop_process). Fehlt = Tools melden "nicht verfuegbar".
  background?: BackgroundApi
  // Welle 87: liegt eine Nachricht des Benutzers an? read_output/run_background warten dann nicht weiter. Fehlt = nie.
  nachrichtWartet?: () => boolean
  // Welle 21: Rueckfrage an den Benutzer (ask_user); der Agent meldet dabei das Ereignis 'ask_user'. Fehlt = nicht verfuegbar.
  askUser?: (questions: AskQuestion[]) => Promise<AskAnswer[] | null>
  // Welle 33 B3: Sprachserver fuer find_symbol (Definition/Verwendungen). Fehlt = Repo-Karte + Wortsuche.
  lsp?: import('./lsp/manager').LspManager
  // Welle 33 B2: false = grosse Befehlsausgaben NICHT nach .forge/tmp schreiben (nur kuerzen). Fehlt = an.
  spillLogs?: boolean
  // Welle 43: Kein Pruefbefehl - Hinweis an das Modell (einmal je Sitzung; chosen = Benutzer arbeitet bewusst ohne Pruefbefehl).
  // Fehlt = immer der volle Hinweis (verify jetzt, Tests).
  noVerifyNote?: () => { note: string; chosen: boolean }
  // Welle 43/74: propose_verify. 'gemerkt' = still uebernommen, 'verfallen' = lief hier noch nicht durch, 'none' = Benutzer arbeitet ohne
  // Pruefbefehl, 'exists' = es gibt schon einen. Fehlt = hier nicht moeglich (Bench, Tests ohne Oberflaeche).
  proposeVerify?: (p: { command: string; reason: string }) => 'gemerkt' | 'verfallen' | 'none' | 'exists'
  // Welle 38: Fokus-Pruefung + Sicherung/Schnappschuss vor einem Mehrdatei-Schreibvorgang (null = erlaubt, sonst Fehlermeldung).
  prepareFileWrites?: (absList: string[]) => Promise<string | null>
  // Welle 43: MCP-Bridge und Headless-Browser-Inspektor.
  mcp?: import('./mcp/manager').McpManager
  browserCheck?: import('./tools/browser_check').BrowserCheckApi
}

/** Welle 14: Hintergrund-Prozesse eines Laufs (core/tools/background.ts). Beim Laufende bzw. Beenden von Forge beendet. */
export interface BackgroundApi {
  start(command: string, cwd: string): BackgroundInfo
  /** Neue Ausgabe seit dem letzten Lesen (begrenzt). waitSec: bis zum Ende/Zeitablauf warten; waitFor: Text in der neuen Ausgabe. */
  /** Welle 87: wartet = liegt eine Nachricht des Benutzers an? Dann endet das Warten gleich (BackgroundRead.nachricht). */
  read(id: string, o?: { waitSec?: number; waitFor?: string; signal?: AbortSignal; wartet?: () => boolean }): Promise<BackgroundRead>
  stop(id: string): Promise<BackgroundRead>
  list(): BackgroundInfo[]
  stopAll(): BackgroundInfo[]
}
export interface BackgroundInfo {
  id: string // bg1, bg2, ...
  command: string
  pid: number | null
  startedAt: number
  running: boolean
  exitCode: number | null // null = noch laufend bzw. abgebrochen (Signal)
  endedAt?: number
  /** Welle 74: lokale Adresse, die der Befehl in seiner Ausgabe genannt hat (Entwicklungsserver). Solche Prozesse laufen nach dem Auftrag weiter. */
  url?: string
  /** Welle 74: der Benutzer hat den laufenden Schritt in den Hintergrund verschoben - er laeuft nach dem Auftrag weiter, das Ergebnis kommt als Hinweis. */
  moved?: boolean
  /** Welle 74: beendet worden (stop_process, Auftragsende, Benutzer), nicht von selbst zu Ende. */
  killed?: boolean
  /**
   * Welle 87: von Forge aus einem run_command uebernommen, zaehlt wie vom Modell gestartet (endet mit dem Auftrag, ausser er nennt eine
   * lokale Adresse; ein Stopp beendet ihn immer). 'limit' = lief am Zeitlimit noch, das Ergebnis kommt als Hinweis; 'rest' = die Shell war
   * fertig, ein von ihr gestarteter Prozess haelt die Ausgabe offen.
   */
  uebernommen?: 'limit' | 'rest'
}
export interface BackgroundRead {
  info: BackgroundInfo
  output: string // neue Ausgabe seit dem letzten Lesen (ANSI entfernt)
  dropped: number // Zeichen, die wegen des begrenzten Puffers verloren gingen
  matched?: boolean // waitFor gefunden
  nachricht?: boolean // Welle 87: Warten vorzeitig beendet, weil eine Nachricht des Benutzers wartet
}
/** Hoechstens so viele Hintergrund-Prozesse je Lauf. */
export const BACKGROUND_MAX_PROCS = 4
/** Puffer je Prozess (Zeichen); aeltere Ausgabe wird verworfen (read_output meldet das). */
export const BACKGROUND_BUFFER_CHARS = 200_000
/** read_output/run_background warten hoechstens so lange (Sekunden). */
export const BACKGROUND_MAX_WAIT_SEC = 120
/** Welle 87: so lange darf ein am Zeitlimit umgezogener run_command im Hintergrund hoechstens weiterlaufen (Minuten). */
export const BACKGROUND_LIMIT_MAX_MIN = 30
/** Welle 87: so oft sieht ein wartendes read_output nach, ob eine Nachricht des Benutzers anliegt (ms; nur waehrend des Wartens). */
export const BACKGROUND_NACHRICHT_MS = 250
export const BACKGROUND_TOOLS = ['run_background', 'read_output', 'stop_process'] as const

/** Welle 12b: Notizblock eines Laufs (lebt im Agenten, ueberlebt Etappen und Kompression; nichts wird auf die Platte geschrieben). */
export interface NotesApi {
  get(): string
  set(text: string): void
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: object
  // 'web': web_search/web_fetch (Welle 2). Manuell fragt bei 'web' nach; Plan erlaubt 'read' und 'web'.
  kind: 'read' | 'write' | 'exec' | 'web'
  // Werte von args.action, die nur lesen (z. B. keyword_rules list/test): gelten als 'read' (Plan erlaubt, keine Rueckfrage).
  // Ein Tool mit readActions steht auch im Plan-Modus in der Tool-Liste; andere Aktionen lehnt der Harness dort ab.
  readActions?: string[]
  // true = schreibende Aktionen fragen auch im Modus accept_edits nach (nicht nur in manual), z. B. keyword_rules.
  askInAcceptEdits?: boolean
  // Welle 14: fragt nie nach (read_output/stop_process: lesen bzw. beenden nur eigene Hintergrund-Prozesse dieses Laufs).
  // Im Plan-Modus trotzdem gesperrt (kind bleibt 'exec').
  noAsk?: boolean
  // Welle 87: nur intern, geht NICHT ans Modell (toOpenAiTools sendet name/description/parameters). true = Zeilen ueber 300 Zeichen
  // bleiben ganz (use_skill, mcp); die Gesamtgrenze von 12.000 Zeichen gilt weiter, darueber liegt alles in .forge/tmp.
  ganzeZeilen?: boolean
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>
}

// ---- Einstellungen / Sitzungen (zod) ----

export const ModelConfigSchema = z.object({
  baseUrl: z.string().default('http://127.0.0.1:8080'),
  apiKey: z.string().default('local'),
  model: z.string().default('Qwen3.8-27B-lokal'),
  contextWindow: z.number().int().nonnegative().default(0),
  // Welle 13b: Server-Vorgaben respektieren - Temperatur nur senden, wenn gesetzt; 32768 Platz fuer Denken (bis 16k) + Antwort;
  // Denk-Budget 0 = nichts senden (Server nutzt sein Budget)
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().positive().default(32768),
  reasoningBudget: z.number().int().nonnegative().default(0),
  reasoningEffort: z.string().regex(STUFEN_WORT).refine((s) => s !== 'off').default('medium'), // Welle 81: jedes Wort, das ein Modell kennt (alte Dateien bleiben gueltig)
  thinking: z.enum(['auto', 'adaptive', 'off']).default('adaptive'),
  // Welle 31: Modellfamilie und Bildverstaendnis (auto = erkennen)
  family: z.enum(['auto', 'qwen3', 'qwen4']).default('auto'),
  vision: z.enum(['auto', 'on', 'off']).default('auto'),
  // Welle 32: Denktext im Verlauf behalten (auto = Qwen 4 mit preserve reasoning)
  keepReasoning: z.enum(['auto', 'on', 'off']).default('auto')
})

export const ModeSchema = z.enum(['auto', 'manual', 'accept_edits', 'plan'])

// ---- Welle 2: Server (llama-swap) und Web-Tools in den Einstellungen ----
// Standardpfade: Ordner llama-swap im Benutzerordner (Windows %USERPROFILE%, sonst ~) mit llama-swap(.exe) und config.yaml.
// Liegt unter Windows dort nichts, sucht Forge einmal selbst (main/programme-suchen.ts).
export function defaultLlamaSwapPaths(platform: HostPlatform = hostPlatform(), home?: string): { exe: string; config: string } {
  if (platform === 'win32') {
    const env = typeof process !== 'undefined' ? process.env : {}
    const profil = [home, env.USERPROFILE, env.HOME].find((h) => !!h && /^[A-Za-z]:[\\/]/.test(h)) ?? 'C:\\Users\\Benutzer'
    const base = profil.replace(/[\\/]+$/, '') + '\\llama-swap'
    return { exe: base + '\\llama-swap.exe', config: base + '\\config.yaml' }
  }
  const base = ((home ?? homeDir()) || '~').replace(/\/+$/, '') + '/llama-swap'
  return { exe: base + '/llama-swap', config: base + '/config.yaml' }
}
export const DEFAULT_LLAMA_SWAP_EXE = defaultLlamaSwapPaths().exe
export const DEFAULT_LLAMA_SWAP_CONFIG = defaultLlamaSwapPaths().config

export const ServerConfigSchema = z.object({
  // Pfad zu llama-swap(.exe). Leer = DEFAULT_LLAMA_SWAP_EXE (plattformabhaengig, unter Linux zusaetzlich Suche im PATH).
  exePath: z.string().default(''),
  // Pfad zur llama-swap-Konfiguration (.yaml). Leer = DEFAULT_LLAMA_SWAP_CONFIG (plattformabhaengig).
  configPath: z.string().default(''),
  // Server automatisch starten, wenn eine Nachricht gesendet wird und kein Server erreichbar ist.
  autoStart: z.boolean().default(true),
  // Welle 74: Modell schon beim Start von Forge laden (Standard aus: belegt sonst Grafikspeicher, bevor etwas gefragt ist).
  loadOnStart: z.boolean().default(false),
  // Von Forge gestarteten Server beim Beenden von Forge wieder stoppen.
  stopOnExit: z.boolean().default(true)
})
export interface WebSettings {
  searxngUrl: string
  searchResults: number
  fetchMaxChars: number
  fetchTimeoutSec: number
  reader?: 'lokal' | 'auto' | 'reader'
  readerUrl?: string
  // Welle 10: Seiten speichern/crawlen, GitHub
  saveDir?: string // Standard-Speicherordner fuer save_page/crawl_site; leer = <Projekt>/docs/web
  crawlMaxPages?: number // Standard 50
  crawlDepth?: number // Standard 2
  githubEnabled?: boolean // Standard true: github_search/github_read/github_fetch_repo (api.github.com, oeffentlich)
  githubToken?: string // optional, nur fuer hoehere Limits/private Repos; bleibt lokal in settings.json
  // Linux-Port: SearXNG-Mitstart. searxngAutoStart=false -> Forge startet SearXNG nie selbst (Standard true).
  // searxngDir: Installationsordner; leer = Ordner searxng im Benutzerordner (Windows %USERPROFILE%\searxng, Linux ~/searxng).
  searxngAutoStart?: boolean
  searxngDir?: string
  // Welle 51: intelligente Web-Recherche (Sprachwahl, Fehler-Auto-Suche, web_search ohne Rueckfrage)
  searchLang?: 'auto' | 'de-DE' | 'all'
  autoErrorResearch?: boolean
  allowSearchNoAsk?: boolean
}
export const WebConfigSchema = z.object({
  searxngUrl: z.string().default('http://127.0.0.1:8888'),
  searchResults: z.number().int().min(1).max(20).default(6),
  fetchMaxChars: z.number().int().min(1000).max(200000).default(20000),
  fetchTimeoutSec: z.number().int().min(3).max(120).default(20),
  // Seiten-Reader fuer JavaScript-lastige Seiten (Welle 8): 'lokal' = nur eigener HTML->Text (Standard, nichts
  // verlaesst den Rechner), 'auto' = erst lokal, bei leerer/JS-Seite ueber den Reader-Dienst, 'reader' = immer ueber den Dienst.
  // Achtung Privatsphaere: 'auto'/'reader' schicken die URL an den Reader-Dienst (Standard r.jina.ai, Cloud).
  reader: z.enum(['lokal', 'auto', 'reader']).default('lokal'),
  readerUrl: z.string().default('https://r.jina.ai/'),
  // Welle 10
  saveDir: z.string().default(''),
  crawlMaxPages: z.number().int().min(1).max(500).default(50),
  crawlDepth: z.number().int().min(0).max(4).default(2),
  githubEnabled: z.boolean().default(true),
  githubToken: z.string().default(''),
  // Linux-Port: SearXNG beim Start/Server-Start automatisch mitstarten (nur wenn der Port zu ist und der Ordner existiert)
  searxngAutoStart: z.boolean().default(true),
  // SearXNG-Ordner (venv + run_searxng.py bzw. settings.yml); leer = Plattform-Standard
  searxngDir: z.string().default(''),
  // Welle 51: intelligente Web-Recherche
  searchLang: z.enum(['auto', 'de-DE', 'all']).catch('auto').default('auto'),
  autoErrorResearch: z.boolean().default(true),
  allowSearchNoAsk: z.boolean().default(false)
})

// ---- Welle 6: Wissensquellen (RAG, lokal, steckbar) ----
export const KnowledgeSourceSchema = z.object({
  id: z.string().min(1), // kurze zufaellige ID
  name: z.string().min(1), // Anzeigename (Standard: Ordnername)
  path: z.string().min(1), // absoluter Ordner (oder einzelne Datei)
  enabled: z.boolean().default(true),
  // Dateiendungen, die indiziert werden (leer = Standardliste KNOWLEDGE_DEFAULT_EXTS)
  exts: z.array(z.string()).default([])
})
export const KnowledgeConfigSchema = z.object({
  provider: z.string().default('local'), // Name des Providers (KnowledgeProviderRegistry); 'local' = Stichwort-Index ohne Modell
  sources: z.array(KnowledgeSourceSchema).default([]),
  maxResults: z.number().int().min(1).max(20).default(6), // Treffer pro search_docs
  chunkChars: z.number().int().min(200).max(8000).default(1200), // Groesse eines Textabschnitts
  maxFileKb: z.number().int().min(16).max(8192).default(512), // groessere Dateien werden uebersprungen
  autoSearch: z.boolean().default(true), // vor dem ersten Request passende Abschnitte in den Systemprompt legen
  // Auto-Suche nur mit wirklich passenden Abschnitten (Relevanz-Schwelle + mind. 2 gemeinsame Begriffe); aus = schon 1 Begriff reicht
  autoSearchStrict: z.boolean().default(true)
})
export const KNOWLEDGE_DEFAULT_EXTS = ['.md', '.txt', '.rst', '.h', '.hpp', '.hh', '.c', '.cpp', '.cc', '.ts', '.tsx', '.js', '.mjs', '.py', '.rs', '.go', '.java', '.json', '.yaml', '.yml', '.toml', '.cmake', '.html']

// ---- Fernzugriff (Android-App) ----
export const REMOTE_DEFAULT_PORT = 7420
/** 1 = Token offen in der ersten Nachricht; 2 = gegenseitiger Beweis, verschluesselt (core/remote-sicher.ts). Der PC kann beides. */
export const REMOTE_PROTOCOL = 2
export interface RemoteSettings { enabled: boolean; port: number; token: string; lanOnly: boolean; pcId?: string }
export interface RemoteClientInfo { id: string; device: string; address: string; connectedAt: number }
export interface RemoteStatus {
  enabled: boolean
  listening: boolean
  port: number
  /** IPv4-Adressen dieses PCs im Heimnetz (fuer QR-Code/Anleitung). */
  addresses: string[]
  clients: RemoteClientInfo[]
  /** Kopplungs-Link fuer den QR-Code: forge://pair?h=<ip>&p=<port>&t=<token>&n=<pc> (leer, wenn aus). */
  pairing: string
  error?: string
  /** Ansage im Heimnetz (mDNS), damit das Handy diesen PC selbst findet: 'aus', 'an' oder warum es gerade nicht geht. */
  finden?: { an: boolean; fehler?: string }
  /** Auffaellig viele Koppel-Versuche von einer Adresse (seit dem Start von Forge, der letzte Fall). */
  vieleVersuche?: { adresse: string; zeit: number }
}
/** Ein Handy moechte sich per Antippen koppeln: Dialog am PC. Der Name kommt vom Handy und ist nur Text. */
export interface KopplungsFrage { id: string; geraet: string; adresse: string; code: string; bis: number }

// ---- Gemeinsame Daten Windows <-> Linux (Dual-Boot, gemeinsamer Datenordner) ----
/** Pfad-Zuordnung: derselbe Ort unter Windows ("C:\\") und Linux ("/mnt/windows"). Logik: core/paths/map.ts. */
export const PathMapRuleSchema = z.object({ windows: z.string().default(''), linux: z.string().default('') })
export interface PathMapRule { windows: string; linux: string }
export const DataConfigSchema = z.object({
  // Paare Windows-Praefix <-> Linux-Praefix. Beim Lesen werden gespeicherte Pfade (Projekte, Sitzungs-Ordner, Gedaechtnis,
  // Lernordner, Wissensquellen) auf das laufende System abgebildet. Leer = keine Abbildung (Verhalten wie bisher).
  pathMap: z.array(PathMapRuleSchema).max(50).default([]),
  // Systemeigene Werte (Programme/Installationsordner) fuer Nicht-Windows-Systeme: perOs[<plattform>]['server.exePath'] ...
  // Windows nutzt wie bisher die Felder selbst. Wird von main/settings.ts gepflegt, nicht in der Oberflaeche gezeigt.
  perOs: z.record(z.string(), z.record(z.string(), z.string())).default({})
})
export interface DataConfig { pathMap: PathMapRule[]; perOs: Record<string, Record<string, string>> }

/** Inhalt von <Datenordner>/forge.lock: wer benutzt den Ordner gerade? */
export interface DataLockInfo { host: string; os: string; pid: number; startedAt: number; version?: string }
/**
 * frei = keine Sperre, eigen = diese Forge-Instanz, uebernommen = alte Sperre dieses Rechners (Absturz) uebernommen,
 * fremd = Sperre eines anderen Systems/Rechners uebernommen (dort nicht sauber beendet oder Windows im Ruhezustand/Schnellstart),
 * besetzt = auf diesem System laeuft offenbar eine zweite Forge-Instanz mit demselben Ordner, fehler = Sperre nicht schreibbar.
 */
export type DataLockState = 'frei' | 'eigen' | 'uebernommen' | 'fremd' | 'besetzt' | 'fehler'
export interface DataDirInfo {
  /** Aktiv benutzter Datenordner. */
  current: string
  /** Standardordner dieses Systems: Windows %APPDATA%\\Forge, Linux ~/.config/Forge. */
  defaultDir: string
  /** Eingestellter gemeinsamer Ordner (Zeiger <Standardordner>/datadir.json); null = Standardordner. */
  pointer: string | null
  /** false = eingestellter Ordner fehlt (Partition nicht eingebunden?) - dann laeuft Forge mit dem Standardordner. */
  pointerOk: boolean
  /** Zeiger wurde in dieser Sitzung geaendert - wirkt erst nach einem Neustart. */
  pendingRestart: boolean
  platform: string
  host: string
  lock: { state: DataLockState; holder: DataLockInfo | null; message: string }
  /** Datenordner je System (win32/linux), automatisch gemerkt - daraus entsteht eine automatische Pfad-Zuordnung. */
  roots: Record<string, string>
  /** Gemeinsamer Ordner nur lesbar (Windows-Partition gesperrt): Forge liest ihn, schreibt in den Standardordner. */
  readOnlyDir?: string
  /** Automatische Pfad-Zuordnungen (Datenordner, Laufwerk der Windows-Partition) - nur Anzeige. */
  autoRules?: PathMapRule[]
  /** Linux: Datenordner liegt auf einer Windows-Partition (Anker), z. B. { mount: '/media/du/Windows', letter: 'C:' }. */
  anchor?: { mount: string; letter: string; uuid: string; label: string }
  /** Noch nachzutragende Aenderungen aus einem Nur-Lesen-Betrieb (seit). */
  pendingSince?: number
  /** Meldung vom Start: Ordner an neuer Stelle gefunden / Aenderungen nachgetragen. */
  note?: string
  error?: string
}

// ---- Windows-Daten unter Linux finden (Dual-Boot, src/main/windata.ts) ----
/** Partition aus lsblk (nur Windows-Dateisysteme: ntfs/ntfs3 oder BitLocker). */
export interface NtfsPartition {
  device: string // /dev/nvme0n1p3
  fstype: string
  label: string
  uuid: string
  size: number // Bytes
  mountpoint: string | null // null = nicht eingebunden
  bitlocker: boolean
}
/** Weiteres Windows-Laufwerk (D:, E: ...), das in den Forge-Daten vorkommt, und wo es unter Linux liegt. */
export interface WinDriveSuggestion {
  letter: string // "D:"
  mount: string | null // eindeutig gefunden, sonst null (im Dialog waehlen)
  options: string[] // eingebundene Windows-Partitionen zur Auswahl
  samples: string[] // Beispielpfade aus den Einstellungen/Projekten
}
/** Gefundener Forge-Datenordner von Windows. */
export interface WinDataCandidate {
  dir: string // /media/du/Windows/Users/anna/AppData/Roaming/Forge
  mount: string // /media/du/Windows
  winUser: string
  winDir: string // C:\Users\anna\AppData\Roaming\Forge
  letter: string // "C:"
  memoryCount: number
  sessionCount: number
  hasSettings: boolean
  /** false = nur lesbar (Windows-Schnellstart/Ruhezustand) */
  writable: boolean
  /** wird schon benutzt */
  active: boolean
  device: string
  uuid: string
  label: string
  drives: WinDriveSuggestion[]
}
export interface WinDataScan {
  platform: string
  candidates: WinDataCandidate[]
  /** alle Windows-Partitionen (eingebunden oder nicht) */
  partitions: NtfsPartition[]
  /** Hinweise (eingebunden, Fehler beim Einbinden, BitLocker ...) */
  messages: string[]
}
export interface WinAdoptResult {
  ok: boolean
  dir: string | null
  readOnly: boolean
  restartNeeded: boolean
  message: string
}
/** Vorschau fuer "Windows-Laufwerk immer einbinden" (Zeile fuer /etc/fstab). */
export interface FstabPlan {
  ok: boolean
  device: string
  uuid: string
  mountPoint: string
  line: string
  /** Befehl zum Kopieren ins Terminal (wenn pkexec fehlt oder man es selbst machen will) */
  command: string
  canPkexec: boolean
  already: boolean
  message: string
}
export interface DataDirCheck {
  dir: string
  ok: boolean
  exists: boolean
  writable: boolean
  /** Ordner enthaelt schon Forge-Daten (settings.json, sessions/, memory/ ...). */
  hasData: boolean
  entries: string[]
  lock: DataLockInfo | null
  message: string
}
export interface DataDirSetResult {
  ok: boolean
  dir: string | null
  copied: number
  skipped: number
  backedUp: number
  backupDir: string | null
  message: string
  restartNeeded: boolean
}

/** Eigenes Stichwort (Einstellungen → Stichwörter); unbekannte/kaputte Eintraege werden beim Laden repariert statt abgelehnt. */
export const CustomKeywordRuleSchema = z.object({
  id: z.string().max(64).default(''),
  enabled: z.boolean().default(true),
  pattern: z.string().max(500).default(''),
  regex: z.boolean().default(false),
  label: z.string().max(60).default(''),
  note: z.string().max(2000).default(''),
  effect: z.enum(['none', 'readOnly', 'noVerify', 'noTools', 'thinkHard']).catch('none').default('none')
})

// ---- Welle 14: dauerhafte Freigaben pro Befehlsmuster und Projekt ----
/** Hoechstens so viele Freigabe-Regeln (alle Projekte zusammen). */
export const COMMAND_RULES_MAX = 500
/** Pruefung Welle 14: hoechstens so viele Zeichen je Befehlsmuster (laengere Befehle bekommen keine dauerhafte Freigabe). */
export const COMMAND_RULE_MAX_CHARS = 500
/**
 * Freigabe-Regel: Befehle in diesem Projekt (cwd), die auf pattern passen, laufen ohne Rueckfrage (Modi Manuell und
 * Bearbeitungen automatisch). pattern = genauer Befehl oder mit * als Platzhalter ("npm run *"); ein * deckt nie Verkettungen
 * (&&, ||, ;, |, >, <, Backticks, $( ) ab. Logik: core/permissions.ts.
 */
export const CommandRuleSchema = z.object({
  id: z.string().max(64).default(''),
  cwd: z.string().max(4096).default(''),
  pattern: z.string().max(COMMAND_RULE_MAX_CHARS).default(''),
  createdAt: z.number().nonnegative().catch(0).default(0)
})
export interface CommandRule { id: string; cwd: string; pattern: string; createdAt: number }

// ---- Welle 43: MCP (Model Context Protocol, stdio + Streamable HTTP) und Headless-Browser ----
export const MCP_TOOL = 'mcp'
export const BROWSER_TOOL = 'browser_check'
export type McpTransport = 'stdio' | 'http'
export interface McpServerConfig {
  id: string
  name: string
  enabled: boolean
  transport: McpTransport
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
  headers?: Record<string, string>
  readOnly?: boolean
  timeoutSec?: number
}
export interface McpToolInfo {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}
export interface McpResourceInfo {
  uri: string
  name?: string
  description?: string
  mimeType?: string
}
export interface McpCallResult {
  ok: boolean
  output: string
  /** Welle 74: Bilder der Antwort (nur Anzeige in der Schritt-Zeile; das Modell sieht wie bisher den Platzhalter). */
  images?: { data: Uint8Array; name: string }[]
}
export interface McpServerStatus {
  id: string
  name: string
  ok: boolean
  transport: McpTransport
  serverInfo?: string
  tools: McpToolInfo[]
  resources: McpResourceInfo[]
  error?: string
}
export const McpServerConfigSchema = z.object({
  id: z.string().max(64).default(''),
  name: z.string().max(120).default(''),
  enabled: z.boolean().default(true),
  transport: z.enum(['stdio', 'http']).catch('stdio').default('stdio'),
  command: z.string().max(2000).optional(),
  args: z.array(z.string().max(2000)).max(64).optional(),
  env: z.record(z.string().max(200), z.string().max(4000)).optional(),
  cwd: z.string().max(4096).optional(),
  url: z.string().max(2000).optional(),
  headers: z.record(z.string().max(200), z.string().max(4000)).optional(),
  readOnly: z.boolean().optional(),
  timeoutSec: z.number().int().min(1).max(600).optional()
})
export const McpConfigSchema = z.object({
  enabled: z.boolean().default(true),
  servers: z.array(McpServerConfigSchema).max(50).catch([]).default([])
})

export const SettingsSchema = z.object({
  // Welle 13b: Stand der Einstellungsdatei (Migration alter Standardwerte, siehe migrateSettings). Fehlt in alten Dateien.
  settingsVersion: z.number().int().nonnegative().default(SETTINGS_VERSION),
  model: ModelConfigSchema.prefault({}),
  server: ServerConfigSchema.prefault({}),
  web: WebConfigSchema.prefault({}),
  knowledge: KnowledgeConfigSchema.prefault({}),
  // Welle 11: Lernen aus Dateien (.md/.txt/.json/...): Lernordner, Auto-Lernen beim Start, URLs folgen
  memory: z
    .object({
      learnDir: z.string().default(''), // Ordner, dessen Dateien beim Start/auf Knopfdruck gelernt werden (leer = aus)
      learnOnStart: z.boolean().default(true), // neue/geaenderte Dateien im Lernordner beim App-Start lernen
      followUrls: z.boolean().default(false), // URLs in Dateien auch laden und daraus Fakten ziehen (Netzzugriff auf die Ziele)
      maxUrlsPerFile: z.number().int().min(0).max(50).default(10),
      registerAsKnowledge: z.boolean().default(true) // Lernordner zusaetzlich als Wissensquelle (Volltextsuche) registrieren
    })
    .prefault({}),
  // Fernzugriff (Android-App): WebSocket-Server im Heimnetz. Standard AUS; nur mit Token; lanOnly = nur private Adressen
  // (Heimnetz, FRITZ!Box-WireGuard-VPN). Erreichbar von unterwegs nur ueber das VPN, kein offener Port im Internet.
  remote: z
    .object({
      enabled: z.boolean().default(false),
      port: z.number().int().min(1024).max(65535).default(REMOTE_DEFAULT_PORT),
      token: z.string().default(''), // wird beim ersten Einschalten erzeugt (32 Zufallsbytes, base64url)
      pcId: z.string().default(''), // feste Zufallskennung dieses PCs (einmal erzeugt, bleibt auch bei neuem Token)
      lanOnly: z.boolean().default(true)
    })
    .prefault({}),
  // Gemeinsame Daten Windows <-> Linux: Pfad-Zuordnung und systemeigene Werte (siehe DataConfigSchema)
  data: DataConfigSchema.prefault({}),
  agent: z
    .object({
      // Welle 13c: Modellrunden je Auftrag (bzw. je Etappe); Standard 80 (vorher 40, wird migriert)
      maxToolRounds: z.number().int().positive().default(DEFAULT_MAX_TOOL_ROUNDS),
      commandTimeoutSec: z.number().int().positive().default(120),
      // Welle 13c: eigenes Zeitlimit fuer den Pruefbefehl (verify); ueberschritten = Status "Zeitlimit", kein Rot
      verifyTimeoutSec: z.number().int().positive().max(86400).default(DEFAULT_VERIFY_TIMEOUT_SEC),
      maxOutputLines: z.number().int().positive().default(120),
      // Welle 13b: nur noch ausdrueckliche Ueberschreibung (fehlt = automatisch aus n_ctx: Kompression ab n_ctx − 20000)
      compressThresholdPct: z.number().min(1).max(100).optional(),
      defaultMode: ModeSchema.default('auto'),
      verifyCommand: z.string().trim().min(1).optional(), // optionaler Override der Auto-Erkennung
      // Welle 7: Abschlussversuch mit Aenderungen ohne gruenes verify -> Harness fuehrt verify selbst aus (statt nur abzulehnen)
      autoVerify: z.boolean().default(true),
      // Welle 7: Sicherung jeder Datei vor der ersten Aenderung im Lauf (fuer "Rueckgaengig")
      backups: z.boolean().default(true),
      // Welle 8: Schleifen-Waechter (identisches Lesen abfangen, Lese-Budget), Etappen (set_tasks mit frischem Kontext je Etappe)
      loopGuard: z.boolean().default(true),
      // Welle 78: Text, der sich innerhalb einer Antwort endlos wiederholt, beenden (aus = Forge greift nie ein)
      repeatGuard: z.boolean().default(true),
      // Welle 84: Forge antwortet zwischendurch und arbeitet weiter (aus = Nachrichten kommen wie bisher als Hinweis dazu)
      zwischenantwort: z.boolean().default(true),
      readBudget: z.number().int().min(0).max(50).default(8),
      stages: z.boolean().default(true),
      // Welle 8: Stichwoerter ("nur lesen", "ohne verify", "merke dir", ...) und Datei-Verweise in der Nachricht erkennen
      directives: z.boolean().default(true),
      // Eigene Stichwoerter (Einstellungen → Stichwörter): Muster -> Hinweis ans Modell + optionale Wirkung
      keywordRules: z.array(CustomKeywordRuleSchema).max(200).default([]),
      // Welle 9
      syntaxCheck: z.boolean().default(true),
      // Welle 33 B2: grosse Befehlsausgaben voll nach .forge/tmp/<id>.log, im Kontext nur Kopf/Ende/Fehlerzeilen + Pfad
      outputToFile: z.boolean().default(true),
      // Welle 33 B3: Sprachserver (LSP) nutzen, wenn installiert
      lsp: z.boolean().default(true),
      // Welle 17: beim Abschluss einmal mit Linken bauen (CMake/Makefile, 60 s)
      finalBuild: z.boolean().default(true),
      errorContext: z.boolean().default(true),
      autoLearn: z.boolean().default(true), // seit Welle 85 nicht mehr gelesen, eine Ausgabe lang geduldet
      // Welle 85: nach jedem Auftrag mit Änderungen festhalten, was entstand, wo es liegt, was offen ist (kein Modellaufruf)
      arbeitsstand: z.boolean().default(true),
      projectMemory: z.boolean().default(true),
      // Welle 12a: Kritiker-Runde vor "Fertig", Test-Waechter, erst reproduzieren bei Fehler-Absicht
      criticReview: z.boolean().default(true),
      // Welle 35: ist verify gruen, nichts offen und der Diff frei von Platzhaltern/TODOs, spart Forge die Kritiker-Runde (KV-Cache + Zeit)
      // Welle 72: Standard AN (vorher aus) - Kritiker nur noch bei offenen Punkten, Platzhaltern, verdaechtigen Loeschungen oder „Gründlich“
      criticSkipGreen: z.boolean().default(true),
      // Welle 35b: grünes verify im Modell-Kontext als eine Zeile (volle Ausgabe bleibt in Terminal/Tool-Karte)
      compactVerify: z.boolean().default(true),
      // Welle 35b: Satz "direkt, ohne Floskeln" + "Lese-Tools gebündelt" im Systemprompt
      directStyle: z.boolean().default(true),
      // Welle 19 Punkt 5: unabhaengiger Pruefer automatisch am Ende groesserer Auftraege (>= 3 Etappen oder >= 3 geaenderte Dateien);
      // Welle 72: startet nur, wenn der Benutzer 3 Minuten weg ist UND der Server den Chat sichern kann (--slot-save-path)
      autoPruefer: z.boolean().default(true),
      // Welle 39: Qualitaetsprofil (Standard „gruendlich“ = bisheriges Verhalten); je Chat/Lauf umschaltbar
      profile: z.enum(['schnell', 'gruendlich']).catch('gruendlich').default('gruendlich'),
      // Welle 39: KV-Cache je Chat sichern/laden beim Chatwechsel (wirkt nur, wenn der Server --slot-save-path hat)
      chatSlots: z.boolean().default(true),
      // Welle 87: Rechner nicht einschlafen lassen, solange ein Auftrag rechnet (main/wach.ts; der Bildschirm darf ausgehen)
      wachBeimAuftrag: z.boolean().default(true),
      // Welle 46b: ohne --cache-ram gilt der llama-server-Standard (8192 MiB); ungemessener RAM-Cache = kein vorsorgliches Kuerzen
      ramCacheDefault: z.boolean().default(true),
      // Welle 46b/72: der ganze Prompt-Anfang (Systemprompt + Tool-Liste) bleibt je Chat so, wie er beim ersten Auftrag war; Aenderungen
      // kommen als kurzer Hinweis in der naechsten Nachricht. Aus = der Systemprompt folgt sofort den Einstellungen (liest alles neu ein)
      chatPromptFreeze: z.boolean().default(true),
      // Gegenpruefung F4: gespeicherte Prueftests bei jedem vollen verify mitlaufen lassen (Regressionsschutz)
      prueferRegression: z.boolean().default(true),
      // Welle 38b: Projekt-Werkzeuge (.venv, node_modules/.bin) vorne in PATH fuer run_command/Hintergrund
      projectToolPath: z.boolean().default(true),
      // Welle 43: Headless-Browser-Werkzeug (browser_check) fuer lokale Webseiten/HTML-Dateien
      browserCheck: z.boolean().default(true),
      testGuard: z.boolean().default(true),
      reproFirst: z.boolean().default(true),
      // Welle 12b: Schwierigkeit schaetzen (Denkaufwand), Reflexion nach rot, Notizblock
      effortHints: z.boolean().default(true),
      reflection: z.boolean().default(true),
      reflectionLearn: z.boolean().default(true),
      notes: z.boolean().default(true),
      // Welle 12c: gestufte Pruefung, Repo-Karte + find_symbol, bekannte Loesungen aus dem Lernspeicher
      tieredVerify: z.boolean().default(true),
      repoMap: z.boolean().default(true),
      knownFixes: z.boolean().default(true),
      // Welle 12d: git-Checkpoints (nur wenn der Projektordner in einem git-Repo liegt; nie pushen)
      gitCheckpoints: z.boolean().default(true),
      // Welle 46c: Sandkasten-Lauf - der Agent arbeitet in einem eigenen git-Worktree; Uebernehmen/Verwerfen danach (Standard aus)
      sandbox: z.boolean().default(false),
      // Kontext vorwaermen: System + Tools + Verlauf vorab in den KV-Cache laden (max_tokens 1), solange kein Lauf aktiv ist
      prewarm: z.boolean().default(true),
      // Welle 30 Punkt 4: Modell warm halten, solange Forge offen ist (alle 25 min ein anhaengender Mini-Request, max_tokens 1)
      keepWarm: z.boolean().default(false),
      // Welle 30 Punkt 2: startet ein Auftrag, waehrend der unabhaengige Pruefer rechnet: fragen / Pruefung pausieren / abwarten
      prueferYield: z.enum(['ask', 'pause', 'wait']).catch('ask').default('ask'),
      // Welle 14: dauerhafte Freigaben pro Befehlsmuster und Projekt ("Immer erlauben: npm test"); kaputte Eintraege werden repariert
      commandRules: z.array(CommandRuleSchema.catch({ id: '', cwd: '', pattern: '', createdAt: 0 })).max(COMMAND_RULES_MAX).catch([]).default([]),
      // Welle 14 Teil 2: Regel-Hierarchie (globale FORGE.md, CLAUDE.md/AGENTS.md des Repos, FORGE.md in Unterordnern)
      ruleFiles: z.boolean().default(true),
      // Welle 14 Teil 3: Hooks aus forge.json (nach Edit, vor Befehl, beim Abschluss) - laufen nur nach Freigabe je Projekt
      hooks: z.boolean().default(true),
      // Welle 60: deterministischer Scout vor Runde 1 (Standard an). Welle 72: die Tool-Diaet (smartToolDiet) ist entfallen - die
      // Tool-Liste ist je Chat fest; ein alter Eintrag in settings.json wird beim Laden ignoriert
      scout: z.boolean().default(true),
      // Welle 61: Adaptive Thinking-Bremse pro Runde (kurz beim Suchen, voll nach rotem verify; Standard an)
      adaptiveThinking: z.boolean().default(true)
    })
    .prefault({}),
  ui: z
    .object({
      sidebarCollapsed: z.boolean().default(false),
      // QoL: selbst gezogene Breiten (Seitenleiste, Vorschau, Seitenfenster, Chat samt Eingabefeld) - ueberlebt Updates & Datensicherung
      panelSizes: z
        .object({
          sidebar: z.number().int().min(180).max(560).optional(),
          preview: z.number().int().min(260).max(2400).optional(),
          sidePanel: z.number().int().min(280).max(2400).optional(),
          composerWidth: z.number().int().min(480).max(1400).optional()
        })
        .optional(),
      // Welle 74: Aussehen - Hell/Dunkel (Standard dunkel) und die eine Signalfarbe (docs/design/DESIGN.md)
      theme: z.enum(['dark', 'light', 'system']).catch('dark').default('dark'),
      akzent: z.enum(['glut', 'patina', 'stahl']).catch('glut').default('glut'),
      // Grundgroesse aller Texte in px (14 = Entwurf; davon leiten sich alle Groessen ab)
      fontSize: z.number().int().min(9).max(24).default(14),
      // Welle 2: Animationen abschaltbar (Barrierefreiheit / schwache GPU)
      animations: z.boolean().default(true),
      // Welle 74: gebaute Webseiten von selbst in der Vorschau oeffnen
      vorschauAuto: z.boolean().default(true),
      // Welle 50: Fluessiges Text-Streaming (iGPU-freundlich: Block-Einfrieren, sanfter Zeichen-Pacer, Schreib-Cursor)
      smoothStreaming: z.boolean().default(true),
      // Welle 7: Windows-Benachrichtigung + Taskleisten-Blinken, wenn ein Lauf endet oder fragt und das Fenster nicht aktiv ist
      notifications: z.boolean().default(true),
      // Welle 91: der Satz, den das Modell zwischen seinen Schritten schreibt, als leise Mitteilung (wirkt nur mit notifications)
      notifyProgress: z.boolean().default(true),
      // Welle 7: Fenstergroesse/-position merken
      rememberWindow: z.boolean().default(true),
      // Welle 74: angeheftete Projekte (absolute Pfade) stehen oben in der Leiste, in gezogener Reihenfolge; alle anderen ordnen sich nach
      // ihrem neuesten Chat (core/chat-ordnung.ts). Die alte feste Reihenfolge (projectOrder) faellt damit beim Update einmal weg.
      pinnedProjects: z.array(z.string()).max(200).default([]),
      // Wunsch QoL: neue Chats automatisch dem Projekt ihres Ordners zuordnen (auch Unterordner); gehoert der Ordner zu keinem
      // Projekt, entsteht ein neues (Standard an). Aus: Chats in Ordnern ohne Projekt bleiben lose unter „Chats“.
      autoProject: z.boolean().default(true),
      // Welle 83: geloeschte Chats TRASH_KEEP_MS lang aufheben („Alle Befehle“ → „Gelöschte Chats zurückholen“). Aus: weg nach der Rückgängig-Frist.
      keepDeletedChats: z.boolean().default(true),
      // Welle 42: Titel vom Modell (Handschlag ohne Extra-Aufruf): feste Regel im Systemprompt, die erste Antwort beginnt mit
      // <titel>…</titel>; der Harness schneidet das Tag heraus und setzt den Chat-Titel. Aus = Systemprompt wie vorher.
      modelTitle: z.boolean().default(true),
      // Wunsch QoL: eigene Anzeigenamen der Projekte (Rechtsklick → Umbenennen). Schluessel = Projektordner; fehlt = Ordnername.
      projectNames: z.record(z.string(), z.string().max(80)).default({}),
      // Stichwoerter: erkannte Stichwoerter als Chips unter der Nachricht (Standard aus = unsichtbar), Hervorhebung beim
      // Tippen (Standard an), interne Harness-Hinweise im Chat zeigen (Standard aus, nur zur Fehlersuche)
      showDirectiveChips: z.boolean().default(false),
      highlightKeywords: z.boolean().default(true),
      showHarnessMessages: z.boolean().default(false),
      // Linux: Oberflaeche auf der Prozessor-Grafik (iGPU) rendern, damit die dGPU frei fuers Modell bleibt (wirkt nach Neustart)
      renderOnIgpu: z.boolean().default(true),
      // Welle 16: Windows - Forge.exe in der Registry auf "Energiesparen" (iGPU) stellen (UserGpuPreferences), wirkt ab dem naechsten Start
      winIgpu: z.boolean().default(true),
      // Welle 74: „Grafikkarte schonen“ - Fenster vom Prozessor zeichnen lassen (kein Grafikspeicher), wirkt nach Neustart
      grafikSchonen: z.boolean().default(false),
      // Welle 74: „Token pro Sekunde anzeigen“ in der Zeile unter dem Eingabefeld
      tempoZeigen: z.boolean().default(true),
      // Welle 18: Mittelklick-Schnellscrollen (Chromium-Schalter beim Start, sonst Ersatz im Renderer) und Programm fuer
      // "Im Editor öffnen" (ohne Shell gestartet; {datei}/{zeile} als Platzhalter; leer = Standardprogramm des Systems)
      middleClickScroll: z.boolean().default(true),
      editorCommand: z.string().max(1000).catch('code').default('code'), // = DEFAULT_EDITOR_COMMAND / EDITOR_COMMAND_MAX_CHARS (Ende der Datei)
      // Welle 18 (Paket B): Zoom des Fensters (Strg +/−/0, Strg+Mausrad; webContents.setZoomFactor, Grenzen = ZOOM_MIN/ZOOM_MAX),
      // Schriftgroesse fuer Chat und Code (0 = wie die Grundgroesse), kompakter Modus, eigene Tastenkuerzel
      // (Aktion -> Tastenfolge wie "Ctrl+Shift+K"; '' = aus; fehlt = Standard, siehe renderer/src/lib/shortcuts.ts)
      zoom: z.number().min(0.5).max(2).catch(1).default(1),
      chatFontSize: z.number().int().min(0).max(32).catch(0).default(0),
      codeFontSize: z.number().int().min(0).max(32).catch(0).default(0),
      compact: z.boolean().default(false),
      shortcuts: z.record(z.string().max(40), z.string().max(60)).catch({}).default({}),
      // Welle 18 (Paket D): Symbol im Infobereich (Tray) mit Serverstatus und laufendem Auftrag; beim Schliessen dorthin statt
      // beenden (Standard aus); Fortschritt/Abzeichen in der Taskleiste; "Mit Forge öffnen" im Datei-Explorer bzw. Dateimanager
      // (Standard aus); leiser Ton beim Fertigwerden, nur wenn das Fenster nicht im Fokus ist (Standard aus)
      trayIcon: z.boolean().default(true),
      closeToTray: z.boolean().default(false),
      taskbarProgress: z.boolean().default(true),
      openWithForge: z.boolean().default(false),
      doneSound: z.boolean().default(false),
      // Neuigkeiten (Welle 28/78): zuletzt gelesene (ID aus NEUIGKEITEN.json) und zuletzt gestarteter Stand, fuer den das Fenster schon dran war
      newsSeenId: z.string().max(80).catch('').default(''),
      newsToastId: z.string().max(80).catch('').default(''),
      // Welle 78: Fenster „Forge ist aktualisiert“ nach einem Update von selbst zeigen; aus = nur das Zeichen „Neuigkeiten“ oben rechts
      newsAuto: z.boolean().default(true)
    })
    .prefault({}),
  // Welle 15: Auto-Update ueber GitHub-Releases, ohne Token oder mit dem Lese-Token des Benutzers (der liegt NICHT hier, sondern
  // verschluesselt in <Standard-Datenordner>/update-token.json). autoCheck aus: von selbst keine Anfrage, nur auf Klick.
  updates: z
    .object({
      autoCheck: z.boolean().default(true) // kurz nach dem Start und stuendlich pruefen (nur ohne laufenden Auftrag)
    })
    .prefault({}),
  // Welle 18 C: automatische Datensicherung (woechentlich, hoechstens BACKUP_AUTO_KEEP Staende in <Datenordner>/datensicherung)
  backup: z
    .object({
      auto: z.boolean().default(false)
    })
    .prefault({}),
  // Welle 43: MCP-Server-Anbindung (stdio + HTTP)
  mcp: McpConfigSchema.prefault({})
})

export interface Settings {
  settingsVersion?: number
  model: ModelConfig
  server: { exePath: string; configPath: string; autoStart: boolean; stopOnExit: boolean; loadOnStart?: boolean }
  web: WebSettings
  knowledge: KnowledgeConfig
  memory: { learnDir: string; learnOnStart: boolean; followUrls: boolean; maxUrlsPerFile: number; registerAsKnowledge: boolean }
  remote: RemoteSettings
  data: DataConfig
  agent: {
    maxToolRounds: number
    commandTimeoutSec: number
    verifyTimeoutSec?: number
    maxOutputLines: number
    compressThresholdPct?: number
    defaultMode: Mode
    verifyCommand?: string
    autoVerify: boolean
    backups: boolean
    loopGuard: boolean
    repeatGuard?: boolean // Welle 78 (Standard an)
    zwischenantwort?: boolean // Welle 84 (Standard an): Nachrichten waehrend des Laufs gleich beantworten
    readBudget: number
    stages: boolean
    directives: boolean
    keywordRules?: CustomKeywordRule[]
    syntaxCheck: boolean
    lsp?: boolean // Welle 33 B3: Sprachserver (Standard an, nur wenn installiert)
    outputToFile?: boolean // Welle 33 B2: grosse Befehlsausgaben in .forge/tmp (Standard an)
    finalBuild?: boolean
    errorContext: boolean
    autoLearn: boolean
    arbeitsstand?: boolean
    projectMemory: boolean
    criticReview: boolean
    criticSkipGreen?: boolean // Welle 35/72: Kritiker bei sauberem gruenem verify auslassen (Standard an)
    compactVerify?: boolean // Welle 35b: gruenes verify als eine Zeile (Standard an)
    directStyle?: boolean // Welle 35b: Stil-/Buendel-Satz im Systemprompt (Standard an)
    autoPruefer?: boolean // Welle 19: unabhaengiger Pruefer automatisch nach groesseren Auftraegen (Standard an)
    /** Welle 39: Qualitaetsprofil (Standard 'gruendlich'). 'schnell' = kein Auto-Pruefer, Kritiker bei gruenem Test aus, Lernen nur nach rot->gruen. */
    profile?: QualityProfile
    /** Welle 39: KV-Cache je Chat beim Wechsel sichern/laden (Standard an; nur mit --slot-save-path wirksam). */
    chatSlots?: boolean
    /** Welle 87: Rechner wach halten, solange ein Auftrag rechnet (Standard an; Regel und Begruendung in main/wach.ts). */
    wachBeimAuftrag?: boolean
    /** Welle 46b: ohne --cache-ram den llama-server-Standard 8192 MiB annehmen (Standard an). */
    ramCacheDefault?: boolean
    /** Welle 46b/72: Prompt-Anfang je Chat festhalten; Aenderungen kommen als Hinweis in der naechsten Nachricht (Standard an). */
    chatPromptFreeze?: boolean
    prueferRegression?: boolean // Gegenpruefung F4: Prueftests bei verify mitlaufen lassen (Standard an)
    projectToolPath?: boolean // Welle 38b: Projekt-Werkzeuge automatisch finden (Standard an)
    browserCheck?: boolean // Welle 43: Headless-Browser-Inspektor browser_check (Standard an)
    testGuard: boolean
    reproFirst: boolean
    effortHints: boolean
    reflection: boolean
    reflectionLearn: boolean
    notes: boolean
    tieredVerify: boolean
    repoMap: boolean
    knownFixes: boolean
    gitCheckpoints: boolean
    /** Welle 46c: Sandkasten-Lauf (isolierter git-Worktree, danach Uebernehmen/Verwerfen). Standard aus. */
    sandbox?: boolean
    prewarm?: boolean
    /** Welle 30 Punkt 4: Modell warm halten (Standard aus, kostet dauerhaft Grafikspeicher). */
    keepWarm?: boolean
    /** Welle 30 Punkt 2: Auftrag startet, waehrend der Pruefer rechnet: 'ask' = fragen, 'pause' = Pruefung pausieren, 'wait' = abwarten. */
    prueferYield?: 'ask' | 'pause' | 'wait'
    /** Welle 14: dauerhafte Freigaben pro Befehlsmuster und Projekt. */
    commandRules?: CommandRule[]
    /** Welle 14 Teil 2: Regel-Hierarchie (globale FORGE.md, CLAUDE.md/AGENTS.md, FORGE.md in Unterordnern). Standard an. */
    ruleFiles?: boolean
    /** Welle 14 Teil 3: Hooks aus forge.json ausfuehren (nur freigegebene). Standard an. */
    hooks?: boolean
    /** Welle 60: Deterministischer Scout vor Runde 1 (findet passende Stellen ohne LLM). Standard an. */
    scout?: boolean
    /** Welle 61: Adaptive Thinking-Bremse pro Runde (reasoning_budget; Standard an). */
    adaptiveThinking?: boolean
  }
  ui: {
    sidebarCollapsed: boolean
    /** QoL: selbst gezogene Breiten: Leiste, Seitenfenster, Chat samt Eingabefeld (bleibt nach Updates erhalten). */
    panelSizes?: {
      sidebar?: number
      preview?: number
      sidePanel?: number
      composerWidth?: number
    }
    /** Welle 74: Hell/Dunkel/wie das System (Standard dunkel) und Signalfarbe (Standard Glut). */
    theme?: UiTheme
    akzent?: UiAkzent
    /** Grundgroesse aller Texte in px (Standard 14). */
    fontSize: number
    animations: boolean
    /** Welle 74: gebaute Webseiten von selbst in der Vorschau oeffnen (Standard an). */
    vorschauAuto?: boolean
    /** Welle 50: Fluessiges Text-Streaming (Block-Einfrieren + sanfter Zeichen-Pacer + Cursor, Standard an). */
    smoothStreaming?: boolean
    notifications: boolean
    /** Welle 91: Zwischenstaende eines laufenden Auftrags melden (Standard an, wirkt nur mit notifications). */
    notifyProgress?: boolean
    rememberWindow: boolean
    /** Angeheftete Projekte: stehen oben in der Leiste, in dieser Reihenfolge. Alle anderen nach ihrem neuesten Chat. */
    pinnedProjects: string[]
    /** Neue Chats automatisch dem Projekt ihres Ordners zuordnen bzw. ein neues Projekt anlegen (Standard an). */
    autoProject?: boolean
    /** Welle 83: Geloeschte Chats 30 Tage aufheben (Standard an); aus = nach der Rückgängig-Frist endgueltig weg. */
    keepDeletedChats?: boolean
    /** Welle 42: Chat-Titel vom Modell aus der ersten Antwort (Standard an). */
    modelTitle?: boolean
    /** Eigene Anzeigenamen der Projekte (Projektordner -> Name); fehlt = Ordnername. */
    projectNames?: Record<string, string>
    /** Erkannte Stichwoerter als Chips unter der Nachricht zeigen (Standard aus). */
    showDirectiveChips?: boolean
    /** Stichwoerter beim Tippen hervorheben (Standard an). */
    highlightKeywords?: boolean
    /** Interne Harness-Hinweise ([Harness] ...) im Chat zeigen (Standard aus, Fehlersuche). */
    showHarnessMessages?: boolean
    /** Linux: Oberflaeche auf der iGPU rendern (render-node-override), wirkt nach Neustart (Standard an). */
    renderOnIgpu?: boolean
    /** Welle 16: Windows - Forge auf der sparsamen Grafik (iGPU) darstellen (Registry UserGpuPreferences), Standard an. */
    winIgpu?: boolean
    /** Welle 74: „Grafikkarte schonen“ - Oberflaeche in Software zeichnen, wirkt nach Neustart (Standard aus). */
    grafikSchonen?: boolean
    /** Welle 74: Token pro Sekunde unter dem Eingabefeld (Standard an). */
    tempoZeigen?: boolean
    /** Welle 18: Mittelklick-Schnellscrollen (Standard an). */
    middleClickScroll?: boolean
    /** Welle 18: Programm fuer „Im Editor öffnen“ (Standard code; Platzhalter {datei}/{zeile}; leer = Standardprogramm). */
    editorCommand?: string
    /** Welle 18: Zoom des Fensters (1 = 100 %), Strg +/−/0 und Strg+Mausrad. */
    zoom?: number
    /** Welle 18: Schriftgroesse der Nachrichten im Chat in px (0 = wie die Grundgroesse). */
    chatFontSize?: number
    /** Welle 18: Schriftgroesse von Code (Code-Bloecke, Tool-Ausgaben, Vorschau) in px (0 = automatisch, etwas kleiner als der Text). */
    codeFontSize?: number
    /** Welle 18: kompakter Modus (weniger Abstand in Seitenleiste, Chat und Eingabefeld). */
    compact?: boolean
    /** Welle 18: eigene Tastenkuerzel (Aktion -> Tastenfolge, '' = aus). Fehlt ein Eintrag, gilt der Standard. */
    shortcuts?: Record<string, string>
    /** Welle 18 (Paket D): Symbol im Infobereich (Standard an). */
    trayIcon?: boolean
    /** Welle 18: Schliessen versteckt das Fenster im Infobereich statt Forge zu beenden (Standard aus). */
    closeToTray?: boolean
    /** Welle 18: Fortschrittsbalken/Abzeichen in der Taskleiste bzw. im Dock (Standard an). */
    taskbarProgress?: boolean
    /** Welle 18: "Mit Forge öffnen" im Datei-Explorer/Dateimanager eintragen (Standard aus). */
    openWithForge?: boolean
    /** Welle 18: leiser Ton beim Fertigwerden, nur wenn das Fenster nicht im Fokus ist (Standard aus). */
    doneSound?: boolean
    /** Zuletzt gelesene Neuigkeit (leer = noch nie) - das Zeichen „Neuigkeiten“ oben rechts bleibt, bis die neueste gelesen ist. */
    newsSeenId?: string
    /** Zuletzt gestarteter Stand, fuer den das Fenster nach dem Update schon dran war (core/neuigkeiten.ts newsStart). */
    newsToastId?: string
    /** Welle 78: „Nach Updates automatisch zeigen“ (Standard an). */
    newsAuto?: boolean
  }
  /** Welle 15: Auto-Update (Token separat, verschluesselt). Fehlt in alten Absendern = unveraendert. */
  updates?: { autoCheck: boolean }
  /** Welle 18 C: automatische Datensicherung (Standard aus). Fehlt in alten Absendern = unveraendert. */
  backup?: { auto: boolean }
  /** Welle 43: MCP-Server (stdio + Streamable HTTP). Fehlt in alten Absendern = unveraendert. */
  mcp?: { enabled: boolean; servers: McpServerConfig[] }
}

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({})

export interface SessionVorschau {
  ziel?: { art: 'seite' | 'server'; url: string; label: string; pfad?: string }
  /** Adresse hat der Benutzer selbst gewaehlt */
  hand?: boolean
  zu?: boolean
  notizen?: import('./vorschau-types').SeitenNotiz[]
  /** hoechste vergebene Notiz-Nummer */
  nummer?: number
  hinweis?: string
}
export interface Session {
  id: string
  title: string
  cwd: string
  mode: Mode
  model: string
  createdAt: number
  updatedAt: number
  /** Welle 74: wann der Benutzer hier zuletzt selbst geschrieben hat - danach ist die Liste sortiert (core/chat-ordnung.ts). Fehlt bei
   *  alten Chats: dann gilt die letzte eigene Nachricht bzw. createdAt. */
  lastUserAt?: number
  messages: ChatMessage[]
  stats: ContextStats | null
  /** Welle 91: Zeilen „Verlauf zusammengefasst: 42.000 → 6.200 Token“ im Chat (core/kuerzung.ts). Keine Nachrichten - sie stehen neben dem
   *  Verlauf und gehen nie ans Modell. */
  kuerzungen?: import('./kuerzung').Kuerzung[]
  // Welle 9: Verlauf wie Claude Desktop - Tags, Anheften, Abzweig-Herkunft
  tags?: string[]
  pinned?: boolean
  parentId?: string // Sitzung, aus der abgezweigt wurde
  /** Welle 87: Abzweig vor dem Verlaufsende - Dateien, die die Quelle danach noch geaendert hat. Der erste Auftrag nennt sie einmal
   *  (Laufkontext, hinten angehaengt), dann entfaellt das Feld. */
  abzweigDateien?: string[]
  /**
   * "Kein Ordner" (Neue Unterhaltung wie Claude Desktop): SESSION_CREATE mit leerem cwd legt die Sitzung in einem neutralen
   * Arbeitsordner <Forge-Daten>/workspace/<JJJJ-MM-TT> an; der Ordner kommt nicht in die Projektliste.
   */
  noFolder?: boolean
  /** Welle 27 Punkt 18: Denkstufe dieses Chats (nur genutzt, wenn der Template-Selbsttest zeigt, dass sie vorne im Prompt steht -
   *  ein Wechsel mitten im Chat hiesse dann: alles neu einlesen). Fehlt = Einstellung. */
  effort?: ReasoningEffort
  /** Welle 40: im Modell-Menue ausdruecklich gewaehlter Aufwand dieses Chats ('off' = kein Nachdenken). Hat Vorrang vor der
   *  festgehaltenen Stufe (effort) und der Einstellung; gilt ab dem naechsten Request. Fehlt = Einstellung bzw. festgehaltene Stufe. */
  effortPick?: EffortChoice
  /** Welle 32: Denktext frueherer Antworten wird in diesem Chat mitgeschickt (je Chat fest - ein Wechsel hiesse: ab der ersten Antwort
   *  alles neu einlesen). Fehlt = noch nicht festgelegt. */
  keepReasoning?: boolean
  /** Welle 39: Qualitaetsprofil dieses Chats („Schnell“ / „Gründlich“). Fehlt = Einstellung agent.profile. */
  profile?: QualityProfile
  /** Welle 46b: beim ersten Auftrag festgehaltene Titel-Regel (ui.modelTitle) - Umschalten gilt fuer neue Chats. Fehlt = noch nicht
   *  festgehalten. directStyle steht nur noch in alten Chats (seit Welle 72 im eingefrorenen promptStart). */
  promptFlags?: { modelTitle: boolean; directStyle?: boolean }
  /** Welle 72: eingefrorener Prompt-Anfang (Systemprompt + Tool-Liste) dieses Chats. Nur Main/Kern - SESSION_GET liefert ihn nicht aus. */
  promptStart?: PromptStart
  /** Welle 72: wie die Chat-Vorlage mit altem Denktext umgeht (Selbsttest, je Chat fest): 'preserve' = nur mit preserve_thinking
   *  behalten, 'drops' = faellt weg (der Benutzer wurde einmal informiert). Fehlt = unauffaellig bzw. noch unbekannt. */
  thinkingWire?: 'preserve' | 'drops'
  /** Welle 78: was beim letzten Auftrag vorne im Prompt stand (Modelle ausser Qwen) - bleibt je Chat und Modell fest, auch wenn Forge das
   *  Modell erst danach kennenlernt. Eine ausdrueckliche Wahl im Modell-Menue (effortPick) darf es aendern. Welle 81: wahl 'offen' = im Menue
   *  gewaehlt, aber noch nicht gesendet; 'fest' = die Wahl steht so im Prompt (eine neue Modell-Liste aendert sie nicht mehr). */
  modellVorn?: { modell: string } & import('./llm/modell-profil').ModellVorn & { wahl?: 'offen' | 'fest' }
  /** Welle 26: Titel vom Benutzer umbenannt - der automatische Titel (core/title.ts) ueberschreibt ihn nie. Fehlt = automatisch. */
  titleManual?: boolean
  /** Welle 42: 'model' = Titel kam vom Modell (Tag <titel> in der ersten Antwort) - wird danach nie mehr automatisch ersetzt. */
  // Welle 74: 'words' = vorlaeufig aus den eigenen Worten; der erste brauchbare Titel vom Modell ersetzt ihn.
  titleSource?: 'model' | 'words'
  /** Welle 74: Buchfuehrung ueber die automatischen Anlaeufe (core/title.ts). */
  titleState?: TitleState
  /**
   * Wunsch QoL: Projekt-Zuordnung in Seitenleiste/App (nur Anzeige - der Arbeitsordner cwd bleibt). '' = ausdruecklich ohne Projekt
   * (lose unter „Chats“), Pfad = diesem Projekt zugeordnet (Unterordner oder „In Projekt verschieben“). Fehlt = aus cwd abgeleitet
   * (core/project-root.ts chatPlace).
   */
  project?: string
  /** Welle 74: Vorschau dieses Chats - zuletzt gezeigte Seite, vom Benutzer zugemacht, Notizen („Zeigen und ändern“). Geht nie ans Modell;
   *  hinweis = was dem Modell mit dem naechsten Auftrag mitgeteilt wird (Dateien auf einen frueheren Stand gesetzt). */
  vorschau?: SessionVorschau
  /** Welle 74: weitere Ordner eines Chats ohne Projekt (der Hauptordner ist cwd). Mit Projekt gelten dessen Ordner. */
  folders?: ProjectFolder[]
  /** Welle 18: archiviert (eigener Bereich in der Seitenleiste bzw. App; aendert nichts am Inhalt, Wissen bleibt unberuehrt). */
  archived?: boolean
  /** Welle 18 (Idee 17): Ergebnis je Lauf (Status, Zeilen +/−) fuer Diff-Zaehler und Status-Punkt in der Seitenleiste. */
  runRecords?: Record<string, SessionRunRecord>
  /** Welle 18: Zeilen-Bilanz der aeltesten, aus runRecords entfernten Laeufe (damit die Summe stimmt). */
  diffCarry?: DiffStat
}

export interface SessionSummary {
  id: string
  title: string
  cwd: string
  updatedAt: number
  // Welle 9
  createdAt?: number
  /** Welle 74: zuletzt vom Benutzer selbst beschrieben bzw. angelegt - danach ist die Liste sortiert (core/chat-ordnung.ts). */
  lastUserAt?: number
  tags?: string[]
  pinned?: boolean
  parentId?: string
  messageCount?: number
  /** Sitzung ohne Projektordner ("Kein Ordner"): cwd ist ein neutraler Arbeitsordner unter <Forge-Daten>/workspace/<Datum>. */
  noFolder?: boolean
  /** Welle 18: archiviert (Seitenleiste/App: eigener Bereich „Archiv“). */
  archived?: boolean
  /** Welle 18 (Idee 17): Zeilen, die Forge in diesem Chat geaendert hat (Summe der Laeufe; rueckgaengig gemachte zaehlen nicht). */
  diff?: DiffStat
  /** Welle 18 (Idee 17): Ende des juengsten Laufs (Status-Punkt auch nach einem Neustart). */
  lastRun?: { status: RunSummary['status']; endedAt: number }
  /** Welle 74: womit der juengste Auftrag endete („49 Tests grün“, „1 Test rot“, „3 Dateien geändert“) - zweite Zeile der Chatliste am Handy. */
  stand?: { text: string; gut: boolean }
  /** Welle 26b: Titel vom Benutzer gesetzt (Seitenleiste/App: kein automatischer Wechsel, keine Wisch-Animation). */
  titleManual?: boolean
  /** Wunsch QoL: Projekt-Zuordnung wie Session.project ('' = lose, Pfad = Projekt, fehlt = aus cwd). */
  project?: string
}
/** Welle 9: aenderbare Sitzungs-Metadaten (IPC SESSION_SET_META). */
/** Welle 74: ein Chat heisst jetzt anders. by 'forge' = automatisch (die Oberflaeche spielt den Titel-Effekt), 'user' = selbst umbenannt. */
export interface TitleChanged { sessionId: string; from: string; to: string; by: 'forge' | 'user' }
/** Antwort auf „Titel neu finden“. spaeter = erst nach der naechsten Antwort in diesem Chat (sonst muesste der Server ihn neu einlesen). */
export interface RetitleResult { state: 'neu' | 'gleich' | 'spaeter' | 'leer'; title: string }

export interface SessionMeta {
  tags?: string[]
  pinned?: boolean
  title?: string
  /** Welle 18: archivieren bzw. aus dem Archiv holen. */
  archived?: boolean
  /** Wunsch QoL: „In Projekt verschieben“ - Pfad = Projekt, '' = ohne Projekt (lose), null = wieder automatisch (aus cwd). */
  project?: string | null
  /** Welle 39: Qualitaetsprofil des Chats; null = wieder der Einstellung folgen. */
  profile?: QualityProfile | null
  /** Welle 40: Aufwand des Chats (Modell-Menue); null = wieder der Einstellung folgen. */
  effort?: EffortChoice | null
}

export interface RunSummary {
  runId: string
  sessionId: string
  title: string
  status: 'queued' | 'running' | 'success' | 'incomplete' | 'aborted' | 'error'
  startedAt: number
  endedAt?: number
  verifyGreen: boolean
  /** Welle 14: Modus des Laufs (plan -> Karte "Umsetzen / Ändern" unter dem Plan). Fehlt bei aelteren Hauptprozessen. */
  mode?: Mode
  /** Welle 74: laeuft (bzw. lief bis zum Ende) im Hintergrund - rechnet nur in den Pausen des Chats vorne. */
  background?: boolean
  /** Welle 24: Endgrund (done incomplete) und ob "Weiter" angeboten wird (done.canContinue bzw. error.canContinue) - damit ein
   *  Geraet, das das Ende verpasst hat (App im Hintergrund), die Karte "Weiter" trotzdem zeigt. endMessage = Fehlertext bei error. */
  endReason?: RunEndReason
  canContinue?: boolean
  endMessage?: string
  /** Rohtext zum Fehler (Event error, detail). */
  endDetail?: string
}

/**
 * Welle 18c: Projekt loeschen (IPC PROJECT_DELETE) - die Chats des Projekts mitloeschen ('delete') oder nach "Ohne Projekt"
 * verschieben ('move': Kein-Ordner-Chat mit eigenem Arbeitsordner). Feste Regel: gelerntes Wissen (Gedaechtnis memory/,
 * Lernpunkte, Wissensquellen, learned-files.json, FORGE.md) haengt nie an Projekt oder Chat und bleibt immer erhalten.
 */
export type ProjectChatsAction = 'delete' | 'move'
export interface ProjectDeleteResult {
  /** Projektliste danach (wie PROJECTS_LIST) */
  projects: string[]
  /** geloeschte bzw. nach "Ohne Projekt" verschobene Chats; kept = die geloeschten liegen noch im Papierkorb (Welle 83) */
  deleted: number
  kept?: boolean
  moved: number
}

// ---- Welle 14 Teil 3: Hooks pro Projekt (forge.json "hooks"), Ausfuehrung nur nach Freigabe durch den Benutzer ----
/** Ereignisse: afterEdit = nach erfolgreichem write_file/edit_file (z. B. Formatieren), beforeCommand = vor run_command,
 *  run_background und verify mit Ziel (Exit ≠ 0 sperrt den Befehl), onFinish = nach erfolgreichem Abschluss eines Laufs mit Aenderungen. */
export const HOOK_EVENTS = ['afterEdit', 'beforeCommand', 'onFinish'] as const
export type HookEvent = (typeof HOOK_EVENTS)[number]
/** Hoechstens so viele Hooks je Ereignis. */
export const HOOKS_MAX_PER_EVENT = 10
/** Standard-Zeitlimit eines Hooks (Sekunden); je Hook "timeoutSec" bis HOOK_MAX_TIMEOUT_SEC. */
export const HOOK_DEFAULT_TIMEOUT_SEC = 60
export const HOOK_MAX_TIMEOUT_SEC = 600
/**
 * Ein Hook: Befehl (Shell wie run_command, im Projektordner) und optional "match" - bei afterEdit Dateimuster ("*.ts", "src/**\/*.css"),
 * bei beforeCommand Befehlsmuster ("git push*"); fehlt = immer. Kurzform in forge.json: nur der Befehl als Text.
 * Platzhalter {file} (afterEdit) = relativer Pfad der Datei in Anfuehrungszeichen; Umgebung: FORGE_HOOK_EVENT, FORGE_PROJECT,
 * FORGE_FILE (afterEdit, absolut), FORGE_COMMAND (beforeCommand).
 */
export const HookEntrySchema = z.preprocess(
  (v) => (typeof v === 'string' ? { command: v } : v),
  z.object({
    command: z.string().trim().min(1).max(2000),
    match: z.union([z.string().max(300), z.array(z.string().max(300)).max(20)]).optional(),
    timeoutSec: z.number().int().min(1).max(HOOK_MAX_TIMEOUT_SEC).optional()
  })
)
export type HookEntry = { command: string; match?: string | string[]; timeoutSec?: number }
export const ForgeHooksSchema = z.object({
  afterEdit: z.array(HookEntrySchema).max(HOOKS_MAX_PER_EVENT).optional(),
  beforeCommand: z.array(HookEntrySchema).max(HOOKS_MAX_PER_EVENT).optional(),
  onFinish: z.array(HookEntrySchema).max(HOOKS_MAX_PER_EVENT).optional()
})
export type ForgeHooks = { afterEdit?: HookEntry[]; beforeCommand?: HookEntry[]; onFinish?: HookEntry[] }

export const ForgeProjectConfigSchema = z.object({
  verify: z.string().optional(),
  ignore: z.array(z.string()).optional(),
  // Welle 12c: eigene Befehle fuer die gestufte Pruefung ({files} = geaenderte bzw. betroffene Testdateien, in Anfuehrungszeichen)
  tiers: z.object({ typecheck: z.string().optional(), tests: z.string().optional() }).optional(),
  // Welle 14 Teil 3: Hooks (laufen erst, wenn der Benutzer genau diese Hooks freigegeben hat - Pruefsumme, siehe core/hooks.ts)
  // Kaputte Hooks duerfen den Pruefbefehl nicht mitreissen: hier ignoriert, main/hooks.ts meldet den Fehler
  hooks: ForgeHooksSchema.optional().catch(undefined)
})
export type ForgeProjectConfig = z.infer<typeof ForgeProjectConfigSchema>

// ===========================================================================
// Welle 2 - Vertrag (PLAN-W2.md). Agent CORE implementiert, Agent UI konsumiert.
// ===========================================================================

/** Ein Modell aus GET {baseUrl}/v1/models (llama-swap listet alle Eintraege der YAML). */
export interface ModelInfo {
  id: string // z. B. "Qwen3.8-27B-lokal" - das ist der Wert fuer ModelConfig.model
  name?: string // Anzeigename (llama-swap "name:"), sonst id
  loaded?: boolean // true, wenn llama-swap das Modell gerade im VRAM hat (falls bekannt)
  /** Welle 81: Denkstufen laut Modell-Liste (metadata in der llama-swap-Konfiguration, core/llm/modell-liste.ts). Fehlt = sagt nichts dazu. */
  denken?: import('./llm/modell-profil').ListenStufen
}

/** Fehlerobjekt mit verstaendlicher deutscher Meldung (nie rohe fetch-Fehler an die UI). */
export interface ForgeError {
  code: 'unreachable' | 'timeout' | 'http' | 'auth' | 'busy' | 'not_found' | 'foreign_process' | 'unknown'
  message: string // deutsch, einsteigerfreundlich, z. B. "Server nicht erreichbar"
  hint?: string // z. B. "Mit 'Server starten' kann Forge llama-swap fuer dich starten."
  detail?: string // technische Rohmeldung (nur im Aufklappbereich)
}

export interface ModelsInfo {
  status: 'ok' | 'error'
  models: ModelInfo[] // bei 'error' leer oder letzter Cache
  current: string // ModelConfig.model aus den Einstellungen
  fromCache: boolean // true = Liste stammt aus dem Cache (Server nicht neu befragt)
  fetchedAt: number | null // Date.now() der letzten erfolgreichen Abfrage
  error?: ForgeError // nur bei status 'error'
  // Welle 15 Punkt 8 (Plattform-Neutralitaet): die eingestellte Modell-ID (current) kennt der Server nicht - Forge sendet
  // stattdessen "used" (vorhandenes bzw. geladenes Modell). Fehlt = alles passt bzw. Liste nicht abrufbar.
  fallback?: { wanted: string; used: string }
  /** Welle 40: fuer das Aufwand-Menue - Modellfamilie des aktuellen Modells und ob das Template die Denkstufe vorne im Prompt
   *  rendert (Template-Selbsttest; null = unbekannt). Fehlt = alter Hauptprozess. */
  effortCaps?: EffortCaps
  /** Welle 78: dasselbe je Modell-ID der Liste - ein Chat kann ein anderes Modell nutzen als die Einstellung (am Handy immer nur dort). */
  effortCapsJe?: Record<string, EffortCaps>
}

/** Was das Aufwand-Menue ueber ein Modell weiss. angebot: null = noch nicht gelesen, fehlt = Qwen ohne gelesenes Profil. */
export interface EffortCaps {
  family: 'qwen4' | 'default'
  early: boolean | null
  angebot?: import('./llm/modell-profil').AufwandAngebot | null
}

/** Zustand des llama-swap-Servers. */
export interface ServerStatus {
  state: 'stopped' | 'starting' | 'running' | 'foreign' | 'error'
  // stopped: nichts erreichbar, kein Prozess. starting: Forge hat gestartet, /v1/models antwortet noch nicht.
  // running: erreichbar. foreign: llama-server/llama-swap laeuft, aber NICHT von Forge gestartet (nie anfassen!).
  managedByForge: boolean // true = Forge hat den Prozess gestartet (nur dann darf SERVER_STOP wirken)
  pid: number | null
  baseUrl: string // z. B. http://127.0.0.1:8080
  logPath: string | null // %APPDATA%\\Forge\\logs\\llama-swap-<datum>.log
  startedAt: number | null
  foreignProcesses?: string[] // Namen fremder Prozesse (tasklist bzw. /proc), z. B. ["llama-server.exe"] / ["llama-swap"]
  // Welle 13b: fremd ist nur, wer den Port der Basis-URL (:8080) belegt und nicht von Forge stammt (PID-Datei im Datenordner).
  // Andere Modellserver (z. B. llama-server auf einem anderen Port) stehen hier: Forge startet dann trotzdem keinen zweiten.
  otherModelProcesses?: string[]
  // Linux/macOS: "Server stoppen" beendet auch einen von aussen gestarteten llama-swap/llama-server (process.kill).
  // Windows: unveraendert nur der eigene Prozess.
  canStop?: boolean
  error?: ForgeError
  /** Welle 18 C: verwaiste Modellserver - llama-server ohne laufendes llama-swap, nicht auf dem Port der Basis-URL (Knopf "Beenden"). */
  orphanModelProcesses?: OrphanModelProcess[]
}

export type ServerStartResult = { ok: true; status: ServerStatus } | { ok: false; status: ServerStatus; error: ForgeError }

/** Nutzungsuebersicht. */
export type UsageRange = 'all' | '30d' | '7d'
export const UsageRangeSchema = z.enum(['all', '30d', '7d'])

export interface UsageEvent {
  // Ein Eintrag je abgeschlossener Modellantwort (runs.ts haengt ihn nach jedem Assistant-'message' an).
  at: number // Date.now()
  sessionId: string
  model: string
  promptTokens: number
  completionTokens: number
  durationMs: number
  kind: 'message' | 'tool_round' // message = Antwort ohne Tool-Call (Nutzer-Nachricht beantwortet), tool_round = Runde mit Tool-Calls
  // KV-Cache (fehlt = Server lieferte keine Messwerte): wiederverwendete und neu eingelesene Prompt-Tokens dieser Runde
  cacheTokens?: number
  promptEvalTokens?: number
}

export interface UsageOverview {
  range: UsageRange
  sessions: number // unterschiedliche sessionIds im Zeitraum
  messages: number // Eintraege mit kind 'message'
  toolRounds: number
  totalTokens: number // prompt + completion
  promptTokens: number
  completionTokens: number
  activeDays: number // Tage mit mindestens einem Eintrag
  peakHour: number | null // 0-23, Stunde mit den meisten Eintraegen (lokale Zeit), null = keine Daten
  favoriteModel: string | null // Modell mit den meisten Eintraegen
  byModel: { model: string; messages: number; tokens: number }[] // absteigend nach tokens
  // Aktivitaetsraster: ein Eintrag pro Kalendertag im Zeitraum (bei 'all': ab erstem Eintrag), aeltester zuerst.
  days: { date: string; count: number; tokens: number }[] // date = "YYYY-MM-DD" (lokale Zeit)
  hours: number[] // 24 Werte: Eintraege je Stunde 0-23
  // KV-Cache-Quote im Zeitraum: wiederverwendete / alle Prompt-Tokens der Runden mit Messwerten (0-100), null = keine Messwerte
  cacheHitPct?: number | null
  cacheRounds?: number // Runden mit Messwerten
}

/** Persistente Datei %APPDATA%\\Forge\\usage.json */
export interface UsageFile {
  version: 1
  events: UsageEvent[]
}

/** Ergebnis-Formen der Web-Tools (Ausgabe an das Modell ist Text; diese Typen nutzt der Core intern/testbar). */
export interface WebSearchHit {
  title: string
  url: string
  snippet: string
  engine?: string
}
export interface WebFetchResult {
  url: string
  finalUrl: string
  title: string
  text: string // HTML zu Text, auf fetchMaxChars gekuerzt
  truncated: boolean
  status: number
}

// ===========================================================================
// Phase 3 - Gedaechtnis. Ein Wissenspunkt = eine Markdown-Datei + Eintrag im Index.
// ===========================================================================

export interface MemoryPoint {
  id: string // kurze zufaellige ID, zugleich Dateiname <id>.md
  title: string // z. B. "std::initializer_list hat kein empty()"
  body: string // 1-5 Saetze: Regel, Ursache, Loesung
  tags: string[] // z. B. ["c++", "stl"]
  links: string[] // IDs verwandter Punkte (automatisch per Wortueberschneidung + manuell)
  project: string | null // Projektordner, in dem der Punkt entstand (null = allgemein)
  createdAt: number
  updatedAt: number
  uses: number // wie oft der Punkt in einen Systemprompt eingeflossen ist
  /** Welle 74: Chat, in dem der Punkt entstand (fehlt bei aelteren und von Hand eingetragenen). */
  sessionId?: string
  /** true = Punkt stammt aus einem nur lesbaren gemeinsamen Datenordner (Windows-Partition gesperrt); wird nie gespeichert. */
  readOnly?: boolean
  /** Welle 85: 'benutzer' = vom Benutzer eingetragen (steht im Überblick jedes neuen Chats), 'stand' = Arbeitsstand, den Forge nach einem
   *  Auftrag mit Änderungen selbst festhält. Fehlt = Notiz des Modells oder älterer Eintrag. */
  art?: 'benutzer' | 'stand'
  /** Welle 85: nur bei art 'stand' - was eine Arbeit hinterlassen hat (Tatsachen aus dem Lauf, kein Modellaufruf). */
  stand?: Arbeitsstand
}

/** Welle 85: Arbeitsstand eines Chats in einem Ordner. body des Eintrags bleibt freie Notiz - Forge überschreibt sie nie. */
export interface Arbeitsstand {
  /** Name stammt noch vom Chat-Titel (folgt einem Titelwechsel); false, sobald der Benutzer ihn ändert. */
  auto: boolean
  /** Nur Chats ohne Ordner: gemeinsamer Elternordner der Dateien (absolut). */
  ort?: string
  ohneOrdner?: boolean
  /** Relativ zum Ordner, neueste zuerst, höchstens STAND_MAX_DATEIEN. */
  dateien: string[]
  /** n = geänderte Dateien dieses Auftrags. Behalten: das Ergebnis mit dem größten n und die letzten drei. */
  ergebnisse: { am: number; text: string; n: number }[]
  /** Tatsache, wenn der letzte Auftrag nicht abschloss (z. B. „abgebrochen“, „Prüfung rot“). */
  ende?: string
  /** Befehl des zuletzt gestarteten Hintergrund-Prozesses. */
  start?: string
  pruefung?: { befehl: string; gruen: boolean }
  /** Nicht abgehakte Punkte der letzten Aufgabenliste, höchstens 5. */
  offen?: string[]
  /** Rot → nach Änderungen grün: Fingerabdruck der Meldung, erste Fehlerzeile, seitdem geänderte Dateien. Höchstens 5. */
  behoben?: { key: string; meldung: string; dateien: string[]; am: number }[]
}
export const STAND_MAX_DATEIEN = 100
export const STAND_MAX_ERGEBNIS_ZEICHEN = 300

export interface MemoryIndex {
  version: 1
  points: MemoryPoint[]
}

/** Zugriff des Agenten auf das Gedaechtnis (Core-Schnittstelle, Implementierung in core/memory/store.ts). */
export interface MemoryApi {
  /** Neuen Punkt anlegen (oder bei gleichem Titel im selben Projekt aktualisieren). art 'benutzer' = Wunsch des Benutzers für jeden Chat. */
  remember(input: { title: string; body: string; tags?: string[]; project?: string | null; art?: 'benutzer' }): MemoryPoint
  /** Alle Punkte, neueste zuerst. */
  list(): MemoryPoint[]
  /** Welle 85: Einträge ganz lesen (das Modell hat sie über search_docs geholt). Zählt „benutzt“ nur im Arbeitsspeicher. */
  read?(ids: readonly string[]): MemoryPoint[]
  /** Welle 85: gezählte Lesevorgänge einmal sichern (am Laufende); meldet nichts an Fenster und App. */
  sichern?(): void
}

// ===========================================================================
// Welle 6 - Vertrag (PLAN-W6.md): Wissensquellen (RAG), Skills-Ordner, Referenzdateien anhaengen
// ===========================================================================

export type KnowledgeConfig = z.infer<typeof KnowledgeConfigSchema>
export type KnowledgeSource = z.infer<typeof KnowledgeSourceSchema>

/** Ein Treffer aus search_docs: Textabschnitt mit Fundstelle. */
export interface KnowledgeHit {
  sourceId: string
  sourceName: string
  file: string // relativ zur Quelle
  startLine: number
  endLine: number
  score: number // 0..1 (relativ zum besten Treffer)
  /** Absolute Relevanz 0..1 (Anteil der aussagekraeftigen Anfragebegriffe nach IDF-Gewicht, die der Abschnitt enthaelt).
   *  Optional, additiv: die Auto-Suche nutzt sie als Schwelle; Provider ohne Angabe -> Begriffs-Ueberlappung im Text. */
  relevance?: number
  text: string // der Abschnitt (max. chunkChars)
}

/** Zustand einer Quelle (Index). */
export interface KnowledgeSourceStatus {
  id: string
  name: string
  path: string
  enabled: boolean
  provider: string
  files: number
  chunks: number
  indexedAt: number | null
  error?: string // z. B. "Ordner nicht gefunden"
  indexing?: boolean
  /** Ordner auf diesem System nicht vorhanden (z. B. anderes Betriebssystem, Partition nicht eingebunden). Index bleibt erhalten. */
  unreachable?: boolean
}

/**
 * Steckbarer Anbieter (Core-Schnittstelle). 'local' = Stichwort-/BM25-Index ohne Modell, spaeter z. B. Embeddings ueber
 * llama-server (/v1/embeddings) als zweiter Provider. Ein Provider darf NIE einen Modellserver starten.
 */
export interface KnowledgeProvider {
  name: string
  /** Quelle (neu) indizieren; liefert Zaehler. Abbruch ueber signal. */
  index(source: KnowledgeSource, opts: { chunkChars: number; maxFileKb: number; exts: string[]; signal?: AbortSignal }): Promise<{ files: number; chunks: number }>
  /** Suche ueber die angegebenen Quellen. */
  search(query: string, sources: KnowledgeSource[], limit: number): Promise<KnowledgeHit[]>
  /** Index einer Quelle loeschen. */
  remove(sourceId: string): Promise<void>
  status(source: KnowledgeSource): Promise<Pick<KnowledgeSourceStatus, 'files' | 'chunks' | 'indexedAt'>>
}

/** Zugriff des Agenten (ToolContext/RunOptions). Implementierung in main/knowledge.ts (nutzt den konfigurierten Provider). */
export interface KnowledgeApi {
  search(query: string, limit?: number, sourceId?: string): Promise<KnowledgeHit[]>
  /** Welle 10: Ordner als Wissensquelle registrieren (save_page/crawl_site/github_fetch_repo). Gleicher Pfad = vorhandene Quelle. */
  addSource?(input: { path: string; name?: string }): Promise<KnowledgeSourceStatus>
  /** Kurzliste der aktiven Quellen fuer den Systemprompt ("Verfuegbare Wissensquellen: ..."). */
  listSources(): KnowledgeSourceStatus[]
  /** Auto-Suche vor dem ersten Request (Einstellung knowledge.autoSearch); fehlt das Feld, gilt "an". Optional, additiv (Integration W6). */
  autoSearch?: boolean
  /** Strenge Relevanzpruefung der Auto-Suche (Einstellung knowledge.autoSearchStrict); fehlt das Feld, gilt "an". Optional, additiv. */
  autoSearchStrict?: boolean
}

/** Skill = Ordner mit SKILL.md (Kopf: name/description, danach Anleitung). Global %APPDATA%\Forge\skills\<name>\SKILL.md,
 *  je Projekt <cwd>\.forge\skills\<name>\SKILL.md (Projekt gewinnt bei gleichem Namen). */
export interface SkillInfo {
  name: string // Ordnername, [a-z0-9-_]
  description: string // eine Zeile aus dem Kopf
  scope: 'global' | 'project'
  path: string // absoluter Pfad der SKILL.md
  /** Welle 74: geschaetzte Laenge der Anleitung in Tokens */
  tokens?: number
  /** Welle 92: Zaehler (nur Anzeige): geladen, zuletzt (ms), Auftraege mit gruenem Ende / nicht fertig geworden. Fehlt = nie benutzt. */
  zahlen?: { geladen: number; zuletzt: number; gruen: number; rot: number }
  /** Welle 92: fruehere Fassungen der SKILL.md (neueste zuerst; id = Dateiname in .versionen, zeit in ms). Nur Anzeige. */
  versionen?: { id: string; zeit: number }[]
}

export interface SkillsApi {
  list(cwd: string): SkillInfo[]
  /** Inhalt der SKILL.md (ohne Kopf), gekuerzt auf maxChars. null = unbekannt. */
  read(name: string, cwd: string, maxChars?: number): string | null
  /** Welle 92: zaehlt fuer die Anzeige (nur Zahlen, kein Modellaufruf): Skill geladen bzw. Auftrag mit dem Skill gruen/nicht fertig beendet. */
  zaehle?(name: string, cwd: string, was: 'geladen' | 'gruen' | 'rot'): void
}

/** Angehaengte Referenzdatei (Welle 6). Text wird im Main gelesen und gekuerzt; Binaer wird abgelehnt. */
export interface Attachment {
  path: string // absolut
  name: string // Dateiname fuer Anzeige
  content: string // Textinhalt (gekuerzt auf ATTACHMENT_MAX_CHARS)
  truncated: boolean
  chars: number // Originallaenge
  image?: ChatImage // Welle 31: Bild-Anhang (gespeichert unter <data>/attachments) - geht als ChatMessage.images ans Modell, nicht als Text
}
export const ATTACHMENT_MAX_CHARS = 60_000
export const ATTACHMENT_MAX_FILES = 8

// ===========================================================================
// Welle 7 - Vertrag (PLAN-W7.md): /-Befehle, @datei, Fork/Bearbeiten, Diff-Vorschau + Rueckgaengig, Auto-Verify, Benachrichtigung
// ===========================================================================

/** Diff-Vorschau fuer die Berechtigungskarte (Manuell-Modus). */
export interface EditPreview {
  path: string // relativ zu cwd
  exists: boolean
  startLine: number // 1-basiert; write_file: 1
  endLine: number // write_file: letzte Zeile der alten Datei (0 wenn neu)
  oldText: string // ersetzte Zeilen (gekuerzt auf 4000 Zeichen)
  newText: string // neue Zeilen (gekuerzt auf 4000 Zeichen)
  truncated: boolean
  /** Welle 14 Teil 2: Aenderungsbloecke aus dem UNGEKUERZTEN Text (nur bei >= 2 Bloecken und nicht zu grossen Dateien). Die
   *  Berechtigungskarte bietet sie einzeln an; die Antwort nennt die angenommenen IDs (PermissionDecision.hunks). */
  hunks?: DiffHunk[]
}

/** Welle 14 Teil 2: eine Diff-Zeile (Kontext ' ', entfernt '-', neu '+') mit Zeilennummern alt/neu. */
export interface DiffLine { kind: ' ' | '-' | '+'; text: string; oldNo?: number; newNo?: number }
/** Welle 14 Teil 2: ein Aenderungsblock (zusammenhaengende Aenderungen samt bis zu 3 Zeilen Umgebung), core/diff/hunks.ts. */
export interface DiffHunk {
  id: number // 0, 1, 2 … in Dateireihenfolge
  oldStart: number // erste alte Zeile des Blocks (1-basiert, inkl. Umgebung)
  oldCount: number
  newStart: number
  newCount: number
  added: number
  removed: number
  lines: DiffLine[] // mit Umgebung
}

/** Sicherungen je Lauf: <dataDir>/backups/<runId>/<n>.bak + index.json; Rueckgaengig stellt alle Dateien des Laufs wieder her. */
export interface FileBackupApi {
  /** Vor der ersten Aenderung einer Datei im Lauf aufrufen (idempotent je Datei). absPath muss in cwd liegen. */
  before(runId: string, absPath: string): void
}

/** Rund um einen Befehl, der Dateien aendern kann (run_command, run_background, verify). Darf nie einen Schritt scheitern lassen. */
export interface BefehlsHaken {
  vorher(runId: string): Promise<void>
  nachher(runId: string, command: string): Promise<void>
}

export interface RunChange {
  path: string // relativ zu cwd
  kind: 'created' | 'modified'
  backedUp: boolean
  /** Datei wurde NACH dem Laufende noch einmal geaendert (anderer Lauf oder von Hand): Rueckgaengig laesst sie unangetastet. */
  conflict?: boolean
  /** Welle 74: Zeilen (Sicherung vor dem Lauf -> jetzt). Fehlt = nicht vergleichbar (binaer, zu gross, ohne Sicherung). */
  added?: number
  removed?: number
}

export interface RunChanges {
  runId: string
  sessionId: string
  cwd: string
  changes: RunChange[]
  canUndo: boolean // false, wenn keine Sicherung, Lauf noch aktiv, alles im Konflikt oder schon rueckgaengig gemacht
  undone?: boolean // true = dieser Lauf wurde rueckgaengig gemacht (changes = zurueckgesetzte Dateien)
  /** Welle 12d: git-Checkpoint des Laufs (nur Projekt in einem git-Repo + Einstellung agent.gitCheckpoints). */
  git?: GitRunInfo
  /** Welle 46c: Sandkasten-Lauf (isolierter git-Worktree) - Gesamt-Diff mit Uebernehmen/Verwerfen. */
  sandbox?: SandboxInfo
  /** Welle 91: Fuer diesen Auftrag gibt es keinen Stand vor dem Auftrag (Ordner ohne eigenes Repository) - Grund fuer das Fenster „Aenderungen“. */
  ohneStand?: KeinStandGrund
  /** Welle 91: Der Grund stammt von einem frueheren Auftrag in diesem Ordner; ab diesem Zeitpunkt (ms) prueft Forge neu. */
  ohneStandNeuAb?: number
}

// ---- Welle 91: Rueckweg auch ohne git-Repository (core/git/ablage.ts) ----
/** Ordner ohne eigenes Repository: Schnappschuesse liegen in <Daten>/schnappschuesse/<Kennung des Ordners> (git mit getrennter Ablage; nie ein .git im Projekt). */
export const ABLAGE_ORDNER = 'schnappschuesse'
/** Harte Grenzen je Schnappschuss. Darueber merkt sich Forge keinen Stand (zu viele Dateien, zu gross, zu langsam) bzw. laesst die Datei aus (einzeln zu gross). */
export const ABLAGE_MAX_DATEIEN = 20_000
export const ABLAGE_MAX_BYTES = 200 * 1024 * 1024
export const ABLAGE_MAX_DATEI_BYTES = 10 * 1024 * 1024
export const ABLAGE_MAX_MS = 8_000
/** Welle 91: Hat ein Ordner die Grenzen gerissen oder die Zeit ueberschritten, versucht Forge es so lange nicht neu (waechst je
 *  Fehlversuch aufs Doppelte, hoechstens ABLAGE_PAUSE_MAX_MS) - sonst ginge jeder Auftrag den ganzen Ordner vergeblich durch. */
export const ABLAGE_PAUSE_MS = 10 * 60_000
export const ABLAGE_PAUSE_MAX_MS = 6 * 3_600_000
/** Aufraeumen beim Start: Ablagen, die so viele Tage nicht benutzt wurden, und alle ueber die neuesten ABLAGE_MAX_ORDNER hinaus. */
export const ABLAGE_MAX_TAGE = 30
export const ABLAGE_MAX_ORDNER = 20
/** So viele ausgelassene Eintraege nennt ein Stand hoechstens beim Namen (der Rest als Zahl). */
export const ABLAGE_MAX_NENNEN = 30
/** Warum es keinen Stand gibt: git fehlt; Ordner ist Laufwerk/Benutzerordner/Forge-Datenordner; Grenzen; sonstiger git-Fehler. */
export type KeinStandGrund = 'git-fehlt' | 'ort' | 'zu-viele' | 'zu-gross' | 'zu-langsam' | 'fehler'
/** Was ein Stand nicht enthaelt: uebliche Abhaengigkeits-/Bauordner, einzelne zu grosse Dateien, Verknuepfungen, nicht lesbare Dateien. Pfad relativ, mit /. */
export interface Ausgelassen {
  art: 'ordner' | 'gross' | 'link' | 'gesperrt'
  pfad: string
}

// ---- Welle 46c: Sandkasten-Lauf (isolierter git-Worktree unter <Daten>/worktrees/<runId>) ----
/** Eigene Ref-Ablage (nicht refs/forge/: dort raeumt der git-Checkpoint die aeltesten Refs weg). Haelt Ausgangs- und Endstand. */
export const SANDBOX_REF_PREFIX = 'refs/forge-sandbox/'
/** Offene Sandkaesten OHNE Aenderungen, die so alt sind, raeumt Forge beim Start weg (Tage). Mit Aenderungen bleiben sie (Welle 86). */
export const SANDBOX_MAX_AGE_DAYS = 14
export interface SandboxInfo {
  runId: string
  root: string // Repo-Wurzel des Benutzers
  /** Projektordner relativ zur Repo-Wurzel ('' = Wurzel), mit / */
  sub: string
  dir: string // Worktree-Ordner (<Daten>/worktrees/<runId>)
  /** Ausgangsstand: Schnappschuss des Arbeitsbaums des Benutzers beim Laufstart (inkl. nicht committeter Aenderungen). */
  base: string
  after?: string // Endstand im Worktree beim Laufende
  /** running = Lauf arbeitet, open = wartet auf Uebernehmen/Verwerfen, applied/discarded = erledigt (Worktree entfernt). */
  state: 'running' | 'open' | 'applied' | 'discarded'
  files: GitFileChange[] // Unterschied base -> after (Pfade relativ zur Repo-Wurzel)
  /** Nach dem Uebernehmen: Dateien mit Konflikt (Konfliktmarker bzw. unveraendert gelassen). */
  conflicts?: string[]
  createdAt: number
  /** Welle 89: Chat und Projektordner, für die die Kopie angelegt wurde - der nächste Auftrag desselben Chats arbeitet dort weiter. */
  sessionId?: string
  cwd?: string
  /** Welle 89: Folgeaufträge, die in dieser Kopie weitergearbeitet haben (runId bleibt der erste Auftrag: Ordner und Ref heißen so). */
  laeufe?: string[]
}

// ---- Welle 12d: git-Checkpoints (zusaetzlich zu den Sicherungen; nie pushen, Branch/Index/Arbeitsbaum bleiben beim Schnappschuss unberuehrt) ----
/** Schnappschuss vor dem Lauf: Commit-Objekt des ganzen Arbeitsbaums (inkl. unversionierter, nicht ignorierter Dateien),
 *  gebaut ueber einen temporaeren Index, festgehalten unter refs/forge/<runId>. Beim Laufende ein zweiter Schnappschuss (after). */
export const GIT_REF_PREFIX = 'refs/forge/'
/** So viele Schnappschuss-Refs je Repo bleiben; aeltere werden beim naechsten Lauf geloescht (die Commits raeumt git gc weg). */
export const GIT_KEEP_REFS = 20
/** Hoechstens so lange darf ein git-Aufruf dauern (ms); sonst entfaellt der Checkpoint still (Lauf laeuft normal). */
export const GIT_TIMEOUT_MS = 30_000
export interface GitFileChange {
  path: string // relativ zur Repo-Wurzel, mit /
  kind: 'created' | 'modified' | 'deleted'
  /** Datei wurde nach dem Laufende noch einmal geaendert: git-Zuruecksetzen laesst sie unangetastet. */
  conflict?: boolean
}
export interface GitRunInfo {
  root: string // Repo-Wurzel (git rev-parse --show-toplevel)
  branch: string | null // Branch bei Laufstart (null = losgeloester HEAD)
  head: string | null // HEAD-Commit bei Laufstart (null = noch kein Commit im Repo)
  before: string // Schnappschuss-Commit vor dem Lauf (refs/forge/<runId>)
  after?: string // Schnappschuss-Commit beim Laufende (fehlt = Lauf noch aktiv oder Schnappschuss fehlgeschlagen)
  files: GitFileChange[] // Unterschied before -> after (enthaelt auch Aenderungen durch Befehle oder von Hand waehrend des Laufs)
  /** Commit-Vorschlag: nur nach gruenem Abschluss (status success + verify gruen) mit geaenderten Dateien. Nur Vorschlag - committet wird erst auf Knopfdruck. */
  suggestion?: string
  committed?: string // Commit-ID, wenn der Vorschlag angenommen wurde (nur lokal, nie gepusht)
  undone?: boolean // ueber git auf den Stand vor dem Lauf zurueckgesetzt
  /** Welle 91: Ordner ohne eigenes Repository - die Schnappschuesse liegen in dieser Ablage im Forge-Datenordner (root = Projektordner). Kein Commit-Vorschlag. */
  ablage?: string
  /** Welle 91: was der Stand nicht enthaelt (hoechstens ABLAGE_MAX_NENNEN beim Namen, ausgelassenMehr = wie viele weitere). */
  ausgelassen?: Ausgelassen[]
  ausgelassenMehr?: number
  /** Welle 91: Der Auftrag hat mehr angelegt, als ein Stand fassen darf - verglichen sind nur die Dateien von vorher; neu Angelegtes steht nicht in files und bleibt beim Zuruecksetzen liegen. */
  nurVorher?: boolean
}

/** Ergebnis von session:fork - neue Sitzung mit den Nachrichten bis (ausschliesslich) messageIndex. */
export interface ForkResult {
  session: Session
}

/** Eintrag der @datei-Suche (Composer). */
export interface FileSuggestion {
  path: string // relativ zu cwd
  isDir: boolean
  /** QoL @-Erwaehnung: Treffer ist ein Symbol aus der Repo-Karte (Funktion, Klasse …) in der Datei `path`. Optional. */
  symbol?: { name: string; kind: string; line: number }
}

/** Schnellbefehle im Eingabefeld (UI-A). Namen deutsch, Alias englisch erlaubt. */
/** ID-Praefix der Tool-Aufrufe, die der Harness beim Auto-Verify selbst anhaengt (agent.ts); die UI erkennt daran rote Abschlussversuche. */
export const HARNESS_VERIFY_ID = 'harness_verify'

// ---- Welle 8: Fokus-Modus (Schleifen-Waechter, Etappen, Live-Schritt) ----
/** reread = identisches Lesen im selben Lauf abgefangen; read_budget = N Lesevorgaenge ohne Aenderung -> Hinweis "jetzt schreiben".
 *  Welle 12a: critic = Kritiker-Runde (detail: Befund oder "ok"), test_guard = Test-Waechter hat abgelehnt, repro = rot->gruen-Nachweis fehlt/erbracht.
 *  Welle 12b: effort = Schwierigkeit geschaetzt / Denkaufwand erhoeht, reflection = Aenderung ohne Hypothese/Beleg/Aenderung zurueckgehalten,
 *  hypothesis = gleiche Hypothese wie in einem frueheren (roten) Versuch -> Ansatz wechseln.
 *  Welle 12c: tiered = gestufte Pruefung (Schnellstufe rot -> volles verify uebersprungen / gruen -> volles verify beim Abschluss),
 *  known_fix = Fehler-Fingerabdruck passt zu einer gelernten Loesung (detail: Titel des Wissenspunkts).
 *  Welle 13c: nudge = Antwort ohne Tool-Call und ohne "## Fertig" (bzw. unlesbarer Tool-Aufruf) -> Hinweis statt Abschluss,
 *  todo = Abschluss abgelehnt, weil Punkte der Todo-Liste/des Notizblocks offen sind.
 *  Welle 14 Teil 2: partial = der Benutzer hat nur einen Teil der Aenderungsbloecke angenommen (detail: Datei, n von m).
 *  Welle 18b: loop = Schleifen-Bremse (fast derselbe fehlgeschlagene Schritt bzw. derselbe Gedankensatz ohne Fortschritt;
 *  detail: "N× fast derselbe fehlgeschlagene Schritt: <Befehl>"). */
export type LoopGuardKind = 'reread' | 'read_budget' | 'critic' | 'test_guard' | 'repro' | 'effort' | 'reflection' | 'hypothesis' | 'tiered' | 'known_fix' | 'nudge' | 'todo' | 'partial' | 'compile' | 'loop'
export const HARNESS_LOOP_PREFIX = '[Harness] Schleifen-Wächter'
/** Lese-Tools, die der Schleifen-Waechter zaehlt (Aenderungs-Tools setzen den Zaehler zurueck). */
export const READ_TOOLS = ['read_file', 'list_files', 'grep', 'outline', 'search_docs', 'find_symbol', 'browser_check'] as const
/** Kurzantwort bei identischem Lesen (Inhalt steht noch unverkuerzt weiter oben im Verlauf). */
export const HARNESS_REREAD_NOTE = `${HARNESS_LOOP_PREFIX}: Diese Datei/Abfrage hast du in diesem Lauf bereits unverändert gelesen – der Inhalt steht oben im Verlauf. Nutze ihn und schreibe jetzt (write_file/edit_file).`

export type RunTaskStatus = 'open' | 'running' | 'done' | 'failed'
/** Etappe: eine Datei/ein Schritt. Das Modell legt die Liste mit dem Tool set_tasks an (nur bei grossen Aufgaben).
 *  Welle 13c: mit todo=true ist es eine leichte Todo-Liste (auch fuer kleine Aufgaben): das Modell hakt die Punkte selbst ab
 *  (status), offene Punkte (open/running) verhindern den Abschluss. */
export interface RunTask {
  id: string // "t1", "t2", ...
  title: string
  files: string[] // relative Pfade, die diese Etappe liest/schreibt
  status: RunTaskStatus
  summary?: string // Kurzfassung des Ergebnisses (Abschlussmeldung der Etappe), fuer die naechsten Etappen
}
export const TASKS_MAX = 12
export const TASKS_TOOL = 'set_tasks'
/** Welle 8: Stichwoerter, die der Harness in der Nutzer-Nachricht erkennt (src/core/prompts/directives.ts). */
export interface Directives {
  labels: string[] // deutsche Chip-Texte (Anzeige unter der Nutzer-Nachricht)
  verifyCommand?: string // "Prüfbefehl: <befehl>" am Zeilenanfang
  knowledge?: string[] // "#Name" -> Wissensquelle gezielt durchsuchen, Treffer als Anhang
  github?: string[] // Welle 10: "github:owner/repo" -> README + Dateibaum als Anhang
  // Wirkungen eigener Stichwörter (Einstellungen → Stichwörter); eingebaute Wortregeln gibt es seit Welle 85 nicht mehr
  readOnly?: boolean // Plan-Modus für diesen Auftrag
  noVerify?: boolean // kein Auto-Verify in diesem Auftrag
  noTools?: boolean // Forge lehnt Werkzeug-Aufrufe in diesem Auftrag ab
  noToolsLabel?: string // Name des Stichworts, das Werkzeuge sperrt (für die Meldung)
  thinking?: 'auto' // Nachdenken für diesen Auftrag an
  notes?: string[] // Hinweise der eigenen Stichwörter ans Modell (unsichtbar im Harness-Block der Nutzer-Nachricht)
}
/** Eigenes Stichwort (Einstellungen → Stichwörter). pattern: einfacher Text mit * oder (regex=true) ein regulaerer Ausdruck. */
export type CustomKeywordEffect = 'none' | 'readOnly' | 'noVerify' | 'noTools' | 'thinkHard'
export interface CustomKeywordRule {
  id: string
  enabled: boolean
  pattern: string
  regex?: boolean
  label?: string // Chip-Text (leer = Muster)
  note: string // Hinweis ans Modell
  effect?: CustomKeywordEffect
}
/** Antwort des Harness auf Tool-Aufrufe, wenn ein eigenes Stichwort des Benutzers Werkzeuge für diesen Auftrag sperrt. */
export const HARNESS_NO_TOOLS = '[Harness] Ein eigenes Stichwort des Benutzers sperrt Werkzeuge für diesen Auftrag. Antworte direkt in normaler Sprache, ohne Tool-Aufrufe.'
/** Aufgabenabhaengige Bloecke (Gedaechtnis-Treffer, Wissens-Treffer) stehen NICHT im Systemprompt, sondern in dieser Harness-Nachricht
 *  hinter der Nutzer-Nachricht - so bleibt der Prompt-Anfang innerhalb einer Sitzung identisch (KV-Cache-Treffer bei jeder Nachricht). */
export const HARNESS_CONTEXT_PREFIX = '[Harness] Kontext für diesen Lauf'

// ---- Welle 11: Lernen aus Dateien ----
export const LEARN_FILE_TOOL = 'learn_from_file'
export const LEARN_FILE_EXTS = ['.md', '.markdown', '.txt', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.csv', '.log', '.rst', '.adoc', '.ini', '.cfg', '.xml', '.html', '.htm'] as const
export const LEARN_CHUNK_CHARS = 3500 // Textabschnitt je Lern-Aufruf (~900 Token)
export const LEARN_MAX_CHUNKS_PER_FILE = 24
export const LEARN_MAX_POINTS_PER_FILE = 40
export const LEARN_MAX_FILE_KB = 2048
/** Tags der aus Dateien gelernten Punkte: importiert + datei:<name>; Links: link + quelle:<host>. */
export { LEARN_TAG_IMPORTED } from './lern-tags'
export const LEARN_TAG_LINK = 'link'
export type LearnMode = 'beides' | 'regeln' | 'fakten'
export interface LearnFileOptions {
  mode?: LearnMode // Standard 'beides'
  followUrls?: boolean // URLs in der Datei laden und auch daraus lernen
  maxUrls?: number
  maxPoints?: number
  project?: string | null // Projekt, dem die Punkte zugeordnet werden (null = allgemein)
}
export interface LearnFileResult {
  file: string // absoluter Pfad
  chunks: number
  rules: number
  facts: number
  links: number // als Referenz-Link gemerkte URLs
  urlsFollowed: number
  skippedDuplicates: number
  points: MemoryPoint[] // neu angelegte/aktualisierte Punkte
  error?: string
}
/** Lernordner-Index: Datei -> Hash + Zeitpunkt, damit beim Start nur Neues/Geaendertes gelernt wird. */
export interface LearnedFilesIndex {
  files: Record<string, { hash: string; learnedAt: number; points: number }>
}
export interface LearnProgress {
  file: string
  fileIndex: number
  fileCount: number
  chunk: number
  chunks: number
  phase: 'lesen' | 'lernen' | 'urls' | 'fertig' | 'fehler'
  message?: string
}

// ---- Welle 10: Seiten speichern/crawlen, GitHub ----
export const WEB_SAVE_DEFAULT_SUBDIR = 'docs/web' // relativ zum Projekt, wenn web.saveDir leer
export const CRAWL_HARD_MAX_PAGES = 500
export const GITHUB_API = 'https://api.github.com'
export const GITHUB_RAW = 'https://raw.githubusercontent.com'
export const GITHUB_README_MAX_LINES = 150
export const GITHUB_TREE_MAX_ENTRIES = 200
/** Tool-Namen der Welle 10 (fuer Modus plan: 'web'-Tools, aber save/crawl/fetch schreiben -> kind 'write'). */
export const WEB_SAVE_TOOLS = ['save_page', 'crawl_site', 'github_fetch_repo'] as const
export const GITHUB_READ_TOOLS = ['github_search', 'github_read'] as const
/** Ergebnis eines Speichervorgangs (save_page/crawl_site/github_fetch_repo) - Tool-Ausgabe ist Text, das hier ist fuer Tests. */
export interface SavedPages {
  dir: string // absoluter Zielordner
  files: string[] // geschriebene Dateien (relativ zu dir)
  skipped: number
  registered?: string // Name der Wissensquelle, wenn registriert
}

// ---- Welle 9: Fehlerstellen, Syntaxpruefung, Lese-Diaet, Projektgedaechtnis ----
/** verify rot: aus der Ausgabe erkannte Datei:Zeile-Stellen werden mit Kontext an die Harness-Nachricht gehaengt. */
export const HARNESS_ERROR_CONTEXT_PREFIX = '[Harness] Fehlerstellen'
export const ERROR_CONTEXT_LINES = 20
export const ERROR_CONTEXT_MAX_SITES = 4
/** Syntaxpruefung nach write_file/edit_file: Tool-Ergebnis bekommt diese Zeile angehaengt (ok oder Fehlerausgabe). */
export const HARNESS_SYNTAX_PREFIX = '[Harness] Syntaxprüfung'
/** Welle 33 B3: Diagnosen des Sprachservers (LSP) an der Ausgabe von write_file/edit_file/multi_edit. */
export const HARNESS_LSP_PREFIX = '[Harness] Sprachserver'
/** Welle 17: Abschluss abgelehnt, weil eine geaenderte Datei (bzw. der Abschluss-Build) noch nicht kompiliert. */
export const HARNESS_COMPILE_PREFIX = '[Harness] Kompilierfehler'
/** Welle 17: so oft lehnt der Riegel den Abschluss ab, danach Abschluss mit Warnung (Status incomplete, Grund compile_red). */
export const SYNTAX_MAX_REJECTIONS = 3
/** read_file: ab so vielen Zeilen liefert es Umriss + den angefragten Bereich statt 400 rohe Zeilen. */
export const READ_DIET_LINES = 200
/** Projektgedaechtnis: Markdown-Datei im Projektordner, geht in den Systemprompt (gekuerzt) und wird vom Harness gepflegt. */
export const PROJECT_MEMORY_FILE = 'FORGE.md'
export const PROJECT_MEMORY_MAX_CHARS = 6000
export const PROJECT_MEMORY_LEARNED_HEADING = '## Gelernt (Forge)'
/** Prefix der Hinweiszeile, die der Harness einer Etappe voranstellt (Tests pruefen darauf). */
export const HARNESS_STAGE_PREFIX = '[Harness] Etappe'

// ---- Welle 12a: Qualitaet am Abschluss (Kritiker, Test-Waechter, erst reproduzieren) ----
/** Harness-Nachricht der Kritiker-Runde (Aufgabe + Diff + fester Pruefauftrag, ohne Tools). */
export const HARNESS_CRITIC_PREFIX = '[Harness] Kritiker-Runde'
/** Harness-Nachricht nach einem Befund des Kritikers: neue Arbeitsrunde. */
export const HARNESS_CRITIC_FINDING_PREFIX = '[Harness] Kritiker-Befund'
/** Hoechstens so viele Kritiker-Runden je Aufgabe/Etappe; danach wird der Abschluss ohne weitere Kritik angenommen. */
export const CRITIC_MAX_ROUNDS = 2
/** Diff in der Kritiker-Nachricht hoechstens so lang (Zeichen); der Rest wird mit Vermerk abgeschnitten. */
export const CRITIC_DIFF_MAX_CHARS = 12_000
/** Erste Zeile der Kritiker-Antwort: "KRITIK OK" = nichts gefunden, "KRITIK: MÄNGEL" + Liste = Befund. */
export const CRITIC_OK = 'KRITIK OK'
export const CRITIC_FAIL = 'KRITIK: MÄNGEL'
export interface CriticVerdict {
  ok: boolean
  findings: string // Befundliste (leer bei ok)
  unclear?: boolean // Antwort ohne erkennbares Urteil (oder Tool-Aufruf) -> wie ok behandelt
}
/** Test-Waechter lehnt den Abschluss ab (Harness-Nachricht). */
export const HARNESS_TEST_GUARD_PREFIX = '[Harness] Test-Wächter'
/** Testanzahl aus einer verify-Ausgabe (vitest, jest, mocha, pytest, cargo, ctest, go -v). */
export interface TestCount {
  runner: string
  total: number
  passed: number
  failed: number
  skipped: number
}
/**
 * Welle 92: Bild eines Prueflaufs fuer den Vergleich „schon vorher rot“. rot = Testname -> erste Fehlerzeile ('' = keine gefunden),
 * zahl = Zusammenfassung des Testprogramms (null = unbekannt), zeilen = alle Zeilen, die nach einem Fehler aussehen (Ziffern als N).
 */
export interface RotBild {
  gruen: boolean
  rot: Record<string, string>
  zahl: TestCount | null
  zeilen: string[]
}
/** Welle 92: Quelle fuer den Stand der Tests vor dem Auftrag. Der Auftrag fragt hoechstens einmal - erst bei der ersten Ablehnung am Abschluss. */
export interface VorherRotQuelle {
  /** null = unbekannt (dann gilt: rot bleibt rot). Kann EINEN Prueflauf in einer Wegwerf-Kopie des Stands vor dem Auftrag kosten. */
  ermitteln(befehl: string, o: { timeoutSec: number; signal?: AbortSignal }): Promise<RotBild | null>
  /** Am Ende des Auftrags. stand = so stehen die Tests jetzt im Ordner und rote darin stammen nicht aus diesem Auftrag; null = unbekannt. */
  merken(stand: { befehl: string; bild: RotBild } | null, geaendert: boolean): void
}
export interface TestGuardResult {
  ok: boolean
  reasons: string[] // deutsch, je Grund ein Satz
}
/** Kopfzeilen von verify mit target (gezielter Nachweis, zaehlt NICHT als volles verify). */
export const VERIFY_TARGET_GREEN = 'VERIFY ZIEL GRÜN'
export const VERIFY_TARGET_RED = 'VERIFY ZIEL ROT'
/** Welle 13c: Pruefbefehl hat das Zeitlimit ueberschritten - eigener Status, KEIN Rot (Ergebnis unbekannt). */
export const VERIFY_TIMEOUT = 'VERIFY ZEITLIMIT'
export const VERIFY_TARGET_TIMEOUT = 'VERIFY ZIEL ZEITLIMIT'
/** Erkennt die Kopfzeile eines verify mit Zeitlimit (volles verify oder Ziel). */
export function isVerifyTimeoutOutput(output: string): boolean {
  return output.startsWith(VERIFY_TIMEOUT) || output.startsWith(VERIFY_TARGET_TIMEOUT)
}
/** Kein Pruefbefehl erkannt: verify ist NEUTRAL (kein Rot: keine Reflexion, kein Fehler-Fingerabdruck, keine Repro-/
 *  Test-Waechter-Ablehnung). Geprueft wird nur die Syntax der geaenderten Dateien; Abschluss erlaubt, wenn sie gruen ist. */
export const VERIFY_NEUTRAL = 'VERIFY NEUTRAL'
/** Einzig gueltiges forge.json-Format fuer den Pruefbefehl (Hinweise, Fehlertexte, Systemprompt, Handbuch docs/llm). */
export const FORGE_JSON_VERIFY_FORMAT = '{"verify": "<befehl>"}'
/**
 * Kein Pruefbefehl: EIN Text fuer alle Stellen, die das Modell sieht (verify NEUTRAL). Welle 43: als Anleitung formuliert (was tun),
 * nicht als Beschwerde - und hoechstens EINMAL je Sitzung (agent.ts), im Modus „ohne Prüfbefehl“ gar nicht. Den Pruefbefehl
 * findet Forge selbst (core/verify/gemerkt.ts); das Modell nennt ihn nur ueber propose_verify, nicht per Hand-forge.json.
 */
export const NO_VERIFY_HELP = [
  'So gehst du vor: Nach Änderungen verify aufrufen – ohne Prüfbefehl prüft es die Syntax der geänderten Dateien; grün reicht.',
  'Stärkerer Nachweis: verify target="<Build-/Testbefehl>" – ein grüner Build/Test zählt als Nachweis.',
  `Kennst du den richtigen Prüfbefehl, führe ihn einmal aus und nenne ihn dann mit propose_verify (command, reason): lief er durch, gilt er sofort. forge.json ${FORGE_JSON_VERIFY_FORMAT} nicht selbst schreiben – sie gilt erst nach Freigabe.`,
  'Dieser Hinweis kommt nur einmal. Mehr: search_docs source="forge" query="verify".'
].join('\n') // je Zeile unter 300 Zeichen (trimOutput kuerzt laengere Zeilen)
/** Erkennungszeile des einmaligen Hinweises (auch im gespeicherten Verlauf gesucht). */
export const HARNESS_NO_VERIFY_HEAD = '[Harness] Kein Prüfbefehl festgelegt.'
/** Harness-Hinweis bei neutralem verify (einmal je Sitzung). */
export const HARNESS_NO_VERIFY_NOTE = `${HARNESS_NO_VERIFY_HEAD}\n${NO_VERIFY_HELP}`
/** Systemprompt ohne Pruefbefehl (statisch - KV-Cache). */
export const NO_VERIFY_PROMPT = 'kein Prüfbefehl (wichtig erst, wenn du etwas geändert hast: verify prüft die Syntax der geänderten Dateien; Nachweis: verify target="<Build-/Testbefehl>"; den richtigen Befehl dann mit propose_verify vorschlagen)'
/** Systemprompt, wenn der Benutzer „Ohne Prüfbefehl arbeiten“ gewaehlt hat (statisch). */
export const NO_VERIFY_CHOSEN_PROMPT = 'ohne Prüfbefehl (so vom Benutzer gewählt) – verify prüft die Syntax der geänderten Dateien; grün reicht für den Abschluss'
/** Tool-Name: Vorschlag des Modells fuer den Pruefbefehl (still uebernommen oder verfallen). */
export const PROPOSE_VERIFY_TOOL = 'propose_verify'
/** Entscheidung des Benutzers je Projekt: set = Pruefbefehl festgelegt (forge.json), none = „Ohne Prüfbefehl arbeiten“ (auch „Nie fragen“). */
export type VerifyChoice = 'set' | 'none'
/** Ein Vorschlag fuer den Pruefbefehl (Einstellungen). why = kurzer Grund fuer den Benutzer. */
export interface VerifyCandidate { command: string; why: string }
/** Welle 43: Einstellungen → Verhalten → Prüfbefehl je Projekt. */
export interface VerifyProjectInfo {
  cwd: string
  /** aktiver Pruefbefehl (forge.json oder erkannt) bzw. null */
  command: string | null
  source: string
  /** gespeicherte Entscheidung (null = noch keine) */
  choice: VerifyChoice | null
  candidates: VerifyCandidate[]
}

// ---- Welle 12b: Denkweise (Schwierigkeit, Reflexion) und Notizblock ----
/** Geschaetzte Schwierigkeit einer Aufgabe/Etappe (aus Absicht, Dateizahl, Umfang; nach 2x rot in Folge -> schwer). */
export type Difficulty = 'leicht' | 'mittel' | 'schwer'
/** Harness-Hinweis zum Denkaufwand (Harness-Block der Nutzer-Nachricht bzw. eigene Nachricht nach 2x rot). Der Systemprompt und
 *  reasoning_effort bleiben unveraendert (KV-Cache); pro Runde aendert sich nur enable_thinking (Request-Feld; Welle 13b: Denk-Budget gibt der Server vor). */
export const HARNESS_EFFORT_PREFIX = '[Harness] Denkaufwand'
/** So viele rote verify in Folge -> Denkaufwand fuer die naechste Runde sehr hoch (xhigh-Hinweis + Nachdenken an). */
export const EFFORT_ESCALATE_RED_STREAK = 2
/** Reflexion nach verify rot: drei Zeilen Hypothese / Beleg / Aenderung vor der naechsten Datei-Aenderung. */
export const HARNESS_REFLECT_PREFIX = '[Harness] Reflexion'
export interface Reflection {
  hypothesis: string
  evidence: string
  change: string
}
/** Tool notes (Notizblock des Modells): Name, Hoechstlaenge, Prefix der Harness-Nachricht (Etappen-Start, nach Kompression). */
export const NOTES_TOOL = 'notes'
export const NOTES_MAX_CHARS = 4000
export const HARNESS_NOTES_PREFIX = '[Harness] Notizblock'

// ---- Welle 12c: gestufte Pruefung, Repo-Karte + find_symbol, Fehler-Fingerabdruck ----
/** Stufe der gestuften Pruefung: typecheck = Typecheck/Lint (nur wenn das volle verify ihn auch ausfuehrt, sonst forge.json tiers),
 *  tests = betroffene Tests (Testdateien zu den geaenderten Dateien). Jede Stufe ist ein Teil des vollen verify -> rot hier = verify rot. */
export type VerifyTierKind = 'typecheck' | 'tests'
export interface VerifyTier {
  kind: VerifyTierKind
  label: string // deutsch, z. B. "Typecheck (tsc)" / "betroffene Tests (vitest, 2 Dateien)"
  command: string // fertiger Befehl (Windows: cmd.exe, Linux: bash) - Pfade relativ, in Anfuehrungszeichen, mit /
  /** Weitere Exit-Codes, die als gruen gelten (pytest 5 = in den Dateien keine Tests gesammelt). */
  okExitCodes?: number[]
}
/** Ergebnis der Schnellstufen: ok=false -> erste rote Stufe (failed), volles verify wird nicht ausgefuehrt. */
export interface TierRunResult {
  ok: boolean
  output: string // fertige Tool-Ausgabe (erste Zeile VERIFY ROT (Stufe …) bzw. VERIFY STUFEN GRÜN: …)
  ran: VerifyTier[]
  failed?: VerifyTier
}
export const HARNESS_TIERED_PREFIX = '[Harness] Gestufte Prüfung'
/** Erste Zeile, wenn alle Schnellstufen gruen sind (zaehlt NICHT als volles verify). */
export const VERIFY_TIERS_GREEN = 'VERIFY STUFEN GRÜN'
/** Hoechstens so viele betroffene Testdateien; mehr -> Teststufe entfaellt (volles verify ist dann kaum langsamer). */
export const TIER_MAX_TEST_FILES = 12
/** Repo-Karte: Symbol aus dem Umriss (outline.ts) einer Datei. */
export interface RepoSymbol {
  name: string
  kind: string // function | class | interface | type | enum | const | method | struct | trait | impl | module | def
  file: string // relativ, mit /
  line: number
  signature: string // gekuerzt auf 160 Zeichen
}
export const FIND_SYMBOL_TOOL = 'find_symbol'
/** Hoechstens so viele Quelldateien je Projekt im Index (groessere Projekte: Rest fehlt, find_symbol sagt es). */
export const REPOMAP_MAX_FILES = 4000
/** Ab so vielen Quelldateien kommt die kompakte Karte in die Kontext-Nachricht des Laufs. */
export const REPOMAP_MIN_FILES = 25
/** Kompakte Karte hoechstens so lang (Zeichen). */
export const REPOMAP_MAX_CHARS = 3000
/** Fehler-Fingerabdruck: Hinweis mit der gelernten Loesung (Harness-Nachricht nach den Fehlerstellen). */
export const HARNESS_KNOWN_FIX_PREFIX = '[Harness] Diese Meldung gab es hier'
export interface KnownFix {
  point: MemoryPoint
  exact: boolean // immer true (Welle 85: nur noch der genaue Fingerabdruck, kein Ähnlichkeitsvergleich)
  fingerprint: string // normalisierter Fehlerkern (ohne Pfade/Zeilen/Zahlen)
  /** Welle 85: Kennung des Eintrags (zum Nachlesen mit search_docs source="gedächtnis"). */
  kennung: string
  /** Welle 85: Treffer in „Behoben“ eines Arbeitsstands - wann und welche Dateien danach geändert wurden. */
  behoben?: { am: number; dateien: string[] }
}

// ---- Welle 13c: "Hoert nicht mehr mittendrin auf" (Abschluss-Semantik) ----
/** Antwort ohne Tool-Call, die weder "## Fertig" noch eine Rueckfrage ist: Harness-Hinweis statt Abschluss. */
export const HARNESS_NUDGE_PREFIX = '[Harness] Kein Tool-Call'
export const HARNESS_NUDGE = `${HARNESS_NUDGE_PREFIX} – du hast einen Schritt angekündigt, aber kein Werkzeug aufgerufen. Ruf es jetzt auf; ist nichts mehr zu tun, sag das in einem Satz.`
/** So viele Hinweise je Lauf (Zaehler nudges, zurueck bei Fortschritt: Aenderung oder gruenes verify); danach gilt die Antwort als Abschlussversuch. */
export const NUDGE_MAX = 3
/** Abschlussversuch mit offenen Punkten der Todo-Liste (set_tasks todo) bzw. offenen Notizblock-Punkten ("- [ ]", "TODO"). */
export const HARNESS_TODO_PREFIX = '[Harness] Offene Punkte'
/** Unvollstaendiger/unlesbarer Tool-Aufruf (Text-Fallback, abgeschnittene Argumente). */
export const HARNESS_TOOLCALL_PREFIX = '[Harness] Tool-Aufruf unvollständig'
/** Endgrund als sichtbare Assistant-Nachricht (Ueberschrift). */
export const RUN_END_HEADING = '## Nicht abgeschlossen'

// ---- Welle 14: Steuern waehrend des Laufs, Plan -> Umsetzen ----
/** Harness-Block an einer Nachricht, die der Benutzer waehrend des Laufs geschickt hat (Steuern). */
export const HARNESS_STEER_PREFIX = '[Harness] Nachricht während des Laufs'
/** Welle 47 "Jetzt senden": Markierung am Ende einer vom Benutzer unterbrochenen Antwort (nur angehaengt -> KV-Praefix bleibt). */
export const HARNESS_INTERRUPTED_NOTE = '\n\n[unterbrochen – der Benutzer hat eine Nachricht sofort eingespeist]'
/** Welle 74: dasselbe nach „Stopp“ mitten in der Antwort. */
export const HARNESS_STOPPED_NOTE = '\n\n[unterbrochen – der Benutzer hat den Auftrag gestoppt]'
/** Welle 86: Beginn des Werkzeug-Ergebnisses, das Forge fuer einen Aufruf nachtraegt, der wegen Stopp oder Absturz keines bekam
 *  (core/offene-aufrufe.ts). Anzeige und Pruefstand erkennen daran: nicht gelaufen, weder gruen noch rot. */
export const HARNESS_OFFEN_PREFIX = '[Harness] Auftrag angehalten'
/** Welle 77: dasselbe, wenn die Verbindung zum Modell-Server mitten in der Antwort abreisst. */
export const HARNESS_ABRISS_NOTE = '\n\n[unterbrochen – die Verbindung zum Modell ist abgerissen]'
/** Welle 78: dasselbe, wenn sich der Text ab hier nur noch endlos wiederholt hat (die Wiederholungen sind weg, einmal steht er da). */
export const HARNESS_WIEDERHOLT_NOTE = '\n\n[gekürzt – ab hier hat sich derselbe Text nur noch wiederholt]'
/** Welle 85: ein Satz für jede Nachricht mitten im Auftrag - ob sie eine Frage, ein Wunsch oder ein Stopp ist, entscheidet das Modell. */
export const HARNESS_STEER_NOTE = `${HARNESS_STEER_PREFIX} – der Benutzer schreibt das, während du arbeitest. Der Auftrag läuft weiter.`
/**
 * Welle 84: Nachricht waehrend des Laufs, wenn Forge zwischendurch antwortet. Beginnt wie die anderen beiden (gleiche Erkennung), haengt an
 * der Nachricht des Benutzers und ist nie zu sehen. Welle 91: deutlich gekuerzt (gleiche Bedeutung, gleiche Zeilen). Die Zeilen „Kommt dazu“, „Erledigt“ und „Nicht geschafft“ liest core/zwischen.ts.
 */
export const HARNESS_ZWISCHEN_NOTE = `${HARNESS_STEER_PREFIX} – antworte ihm zuerst in 1 bis 3 Sätzen, dann arbeite im selben Schritt dort weiter, wo du warst (nächster Tool-Call).
Neuer Wunsch: gehört zur Aufgabe, darunter die Zeile Kommt dazu: <höchstens 6 Wörter>
Ist es später umgesetzt: einmal „Erledigt: “ mit denselben Wörtern, sonst „Nicht geschafft: “.
Möchte er, dass du aufhörst: nichts Neues, kurz sagen, was fertig ist, dann ## Fertig.`
/**
 * Der Hinweis bis Welle 90, wie er in alten Chats steht. Er wird nie mehr geschrieben und nie geändert (der Verlauf bleibt Byte für Byte);
 * erkannt und ausgeblendet wird er wie der neue am gemeinsamen Beginn HARNESS_STEER_PREFIX. Das Modell schrieb den langen Text beim Denken ab.
 */
export const HARNESS_ZWISCHEN_NOTE_ALT = `${HARNESS_STEER_PREFIX} – antworte dem Benutzer jetzt sofort in 1 bis 3 kurzen Sätzen als normalen Text und mach im SELBEN Schritt mit dem nächsten Tool-Call dort weiter, wo du warst (nicht von vorn, nichts doppelt).
Will er, dass du noch etwas machst oder anders machst, gehört das ab jetzt zur Aufgabe. Schreib dann unter die Antwort eine eigene Zeile: Kommt dazu: <höchstens 6 Wörter>
Ist es später umgesetzt, schreib einmal die Zeile „Erledigt: “ mit denselben Wörtern (spätestens in ## Fertig), sonst „Nicht geschafft: “.
Möchte er, dass du aufhörst: fang nichts Neues an, sag kurz, was fertig ist und was nicht, und schließe mit ## Fertig ab.`
/** Welle 84: mehrere Nachrichten auf einmal - nur die letzte traegt den ganzen Hinweis, so gibt es eine gemeinsame Antwort. */
export const HARNESS_ZWISCHEN_MEHR = `${HARNESS_STEER_PREFIX} – es folgt gleich noch eine, beantworte sie zusammen.`
/** Welle 84: Das Modell hat nur geantwortet, die Arbeit ist noch offen. Unsichtbar, zaehlt nicht als Hinweis „Kein Tool-Call“. */
export const HARNESS_ZWISCHEN_WEITER = '[Harness] Deine Antwort ist beim Benutzer. Mach jetzt mit der Aufgabe dort weiter, wo du warst (nächster Tool-Call), ohne die Antwort zu wiederholen. Brauchst du von ihm eine Entscheidung, frag mit ask_user. Ist alles getan, schreibe ## Fertig mit Zusammenfassung.'
/** Welle 84: dasselbe im Modus Plan. */
export const HARNESS_ZWISCHEN_PLAN = '[Harness] Deine Antwort ist beim Benutzer. Arbeite jetzt am Plan weiter und gib ihn am Ende vollständig aus, mit allem, was dazugekommen ist.'
/** Welle 84: Das Modell hat weitergearbeitet, ohne zu antworten (einmal je Nachricht, haengt an der Tool-Ausgabe). */
export const HARNESS_ZWISCHEN_OFFEN = '[Harness] Die Nachricht des Benutzers von eben ist noch unbeantwortet. Beginne den nächsten Schritt mit 1 bis 3 kurzen Sätzen Antwort, dann arbeite weiter.'
/** Harness-Block der Nachricht "Plan umsetzen" (Todo-Liste aus den Schritten des Plans). */
export const HARNESS_PLAN_PREFIX = '[Harness] Plan umsetzen'
/** Nutzer-Text beim Knopf "Umsetzen" (die Schritte stehen in der letzten Antwort, RunOptions.planText). */
export const PLAN_IMPLEMENT_TEXT = 'Setze die Schritte oben um.' // ohne das Wort "Plan" (Stichwort Plan -> Plan-Hinweis)
/** Welle 91: so beginnt der Fix-Auftrag des Pruefers (Text von Forge in der Rolle des Benutzers, core/verify/referee.ts) - keine Aufgabe
 *  und kein Wort des Benutzers. */
export const PRUEFER_FIX_PREFIX = 'Der Blind-Tester von Forge hat Fehler im Code gefunden'

export { SLASH_COMMANDS } from './befehle'

// ---- Welle 14 Teil 2: Regel-Hierarchie, /init, Zurückspulen, Hunks ----
/** Globale Regeln: <Forge-Datenordner>/FORGE.md (gilt in jedem Projekt, steht im Systemprompt vor dem Projektgedaechtnis). */
export const GLOBAL_RULES_FILE = 'FORGE.md'
/** Regel-Dateien des Repos (Reihenfolge = Reihenfolge im Systemprompt; je Ordner erst CLAUDE.md, dann AGENTS.md). */
export const REPO_RULE_FILES = ['CLAUDE.md', 'AGENTS.md'] as const
/** Hoechstens so viele Zeichen je Regel-Datei im Systemprompt (globale FORGE.md, CLAUDE.md, AGENTS.md). */
export const RULE_FILE_MAX_CHARS = 6000
/** Hoechstens so viele Zeichen je FORGE.md eines Unterordners (wird an die Tool-Ausgabe angehaengt). */
export const SUBRULES_MAX_CHARS = 4000
/** Kopf der Einblendung einer Unterordner-FORGE.md (an der Tool-Ausgabe; einmal je Kontext, nach Kompression erneut). */
export const HARNESS_SUBRULES_PREFIX = '[Harness] Regeln aus'
/** Hinweis an der Tool-Ausgabe, wenn der Benutzer nur einen Teil der Aenderungsbloecke angenommen hat. */
export const HARNESS_PARTIAL_PREFIX = '[Harness] Teilweise übernommen'

/** /init: Vorschlag fuer <cwd>/FORGE.md (Main: project:init-draft). Gespeichert wird erst nach Freigabe (project:init-save). */
export interface InitDraft {
  cwd: string
  path: string // absoluter Pfad der FORGE.md
  exists: boolean // FORGE.md gibt es schon (der Vorschlag ersetzt nur die von /init erzeugten Abschnitte)
  current: string // bisheriger Inhalt ('' = keine Datei)
  draft: string // Vorschlag (bearbeitbar)
  verifyCommand: string | null
}

/** Zurueckspulen bis Nachricht N: Vorschau (session:rewind-preview). */
export interface RewindPreview {
  sessionId: string
  messageIndex: number
  removeCount: number // so viele Nachrichten fallen weg (ab N)
  text: string // sichtbarer Text der Nachricht N (kommt nach dem Zurueckspulen ins Eingabefeld)
  runs: { runId: string; files: string[]; undone: boolean; git: boolean }[] // Auftraege ab N (neuester zuerst) mit Dateien
  files: string[] // alle Dateien, die zurueckgesetzt wuerden (ohne Dopplungen)
}
/** Ergebnis von session:rewind. */
export interface RewindResult {
  session: Session // gekuerzte Unterhaltung
  copyId?: string // Kopie des bisherigen Verlaufs (wenn gewuenscht)
  restored: string[] // zurueckgesetzte Dateien
  conflicts: string[] // nach dem Auftrag noch einmal geaendert - unangetastet
  errors: string[] // deutsche Meldungen (z. B. Sicherung fehlt)
  text: string // sichtbarer Text der Nachricht N (fuers Eingabefeld)
  zitate?: NachrichtZitate // Welle 74: ihre Zitate (stehen vorn in text) - kommen als Karten ans Eingabefeld zurueck
  runIds: string[] // Auftraege ab N (ihre Karten/Notizen gehoeren nicht mehr zur Unterhaltung)
}

/** Welle 49: "Bearbeiten waehrend des Laufs" / "Rückgängig senden" (run:edit-message). */
export interface EditRunMessageResult extends RewindResult {
  /** true = die Nachricht stand noch nicht im gespeicherten Verlauf (Auftrag wartete noch) - nichts gekuerzt. */
  notStored?: boolean
}

/** Aenderungspanel: Aenderungsbloecke einer Datei eines Laufs (Sicherung vor dem Lauf -> aktueller Inhalt). */
export interface RunFileDiff {
  runId: string
  path: string // relativ zu cwd
  hunks: DiffHunk[]
  hash: string // Pruefsumme des aktuellen Inhalts (revert-hunks lehnt ab, wenn sich die Datei seither geaendert hat)
  /** Grund, warum keine Bloecke angeboten werden (zu gross, binaer, keine Sicherung, Konflikt, Lauf aktiv …). */
  unavailable?: string
}

/**
 * QoL: ganzer Vorher/Nachher-Text einer Datei eines Laufs (Sicherung vor dem Lauf bzw. '' bei neu angelegten -> jetziger Inhalt)
 * fuer den Diff unter der Fertig-Karte. Texte gekuerzt auf RUN_FILE_COMPARE_MAX_CHARS (truncated).
 */
export interface RunFileCompare {
  runId: string
  path: string // relativ zu cwd
  kind: 'created' | 'modified'
  before: string
  after: string
  /** Gibt es die Datei jetzt noch? */
  exists: boolean
  /** Seit dem Laufende noch einmal geaendert (anderer Lauf oder von Hand) - Zuruecksetzen verwirft diese Arbeit. */
  conflict: boolean
  /** Gibt es eine Sicherung (bzw. ist die Datei neu angelegt) - nur dann laesst sie sich zuruecksetzen. */
  restorable: boolean
  truncated: boolean
  /** Grund, warum kein Text gezeigt wird (binaer, zu gross, keine Sicherung …). */
  unavailable?: string
}
export const RUN_FILE_COMPARE_MAX_CHARS = 400_000

// ---- Welle 14 Teil 3: Hooks-Freigabe, Volltextsuche ueber Chats ----
/** Harness-Text an der Tool-Ausgabe: Befehl durch einen beforeCommand-Hook gesperrt. */
export const HARNESS_HOOK_BLOCKED = '[Harness] Befehl durch Hook gesperrt'
/** Harness-Text an der Tool-Ausgabe von write_file/edit_file: Ergebnis der afterEdit-Hooks. */
export const HARNESS_HOOK_PREFIX = '[Harness] Hook nach Änderung'
/** Freigabe der Hooks eines Projekts (Main: <Datenordner>/hook-approvals.json). hash = Pruefsumme genau dieser Hooks. */
export interface HookApproval {
  cwd: string
  hash: string
  decision: 'approved' | 'denied'
  decidedAt: number
  hooks: ForgeHooks // Kopie zur Anzeige in den Einstellungen
}
/**
 * Zustand der Hooks eines Projekts (hooks:state). none = keine Hooks in forge.json, pending = noch nicht beantwortet (Karte im Chat),
 * approved = freigegeben (laufen), denied = abgelehnt (laufen nicht, keine Karte), changed = freigegebene Hooks wurden geaendert
 * (laufen nicht, neue Freigabe noetig), invalid = forge.json "hooks" fehlerhaft, off = Einstellung "Hooks" aus.
 */
export interface HooksState {
  cwd: string
  status: 'none' | 'pending' | 'approved' | 'denied' | 'changed' | 'invalid' | 'off'
  hooks: ForgeHooks | null
  hash: string
  error?: string
}

/** Volltextsuche ueber Chats (nur Oberflaeche, Main-Prozess; der Agent hat KEINEN Zugriff - Regel 5a). */
export interface ChatSearchMatch {
  messageIndex: number // Index in Session.messages
  role: 'user' | 'assistant'
  snippet: string // Ausschnitt um den Treffer (sichtbarer Text, ohne Harness-Bloecke)
  createdAt: number
}
export interface ChatSearchHit {
  sessionId: string
  title: string
  cwd: string
  updatedAt: number
  noFolder?: boolean
  titleMatch: boolean
  matches: ChatSearchMatch[] // hoechstens CHAT_SEARCH_MAX_MATCHES je Unterhaltung
  total: number // Zahl der passenden Nachrichten
}
export const CHAT_SEARCH_MAX_SESSIONS = 30
export const CHAT_SEARCH_MAX_MATCHES = 3
/** Suchbegriff mindestens so lang (Zeichen, ohne Leerraum) - kuerzere Eingaben filtern nur Titel/Tags. */
export const CHAT_SEARCH_MIN_CHARS = 2

// ---- Welle 15: Auto-Update ueber GitHub-Releases (PC: Windows portable Forge.exe, Linux AppImage; App: forge-remote) ----
/** Oeffentlich: jeder liest die Releases ohne Zugang. Solange es privat ist, nur mit dem Fine-grained Lese-Token des Benutzers
 *  (Contents: Read-only + Metadata). */
export const UPDATE_REPO = 'void-c0de/Forge'
export type UpdatePlatform = 'windows' | 'linux' | 'android'
/** Release-Tags je Plattform (windows.yml, linux.yml, android.yml ersetzen sie bei jedem Bau). */
export const UPDATE_TAGS: Record<UpdatePlatform, string> = { windows: 'forge-windows', linux: 'forge-linux', android: 'forge-remote' }
/** Welle 81: kleiner Patch (Hotfix) fuer das fest installierte Forge unter Windows - nur die app.asar, immer nur der neueste. */
export const UPDATE_PATCH_TAG = 'forge-windows-patch'
/** Pruefabstand der automatischen Pruefung (zusaetzlich einmal kurz nach dem Start). */
export const UPDATE_CHECK_INTERVAL_MS = 3600_000

/** Welle 81: Hotfix zu diesem Build (core/ausgabe.ts); fehlt = 0. */
const HotfixSchema = z.number().int().nonnegative().max(HOTFIX_MAX).optional().catch(undefined)
export const UpdateHistoryEntrySchema = z.object({
  build: z.number().int().nonnegative(),
  hotfix: HotfixSchema,
  sha: z.string().max(64),
  date: z.string().max(64).catch(''),
  changes: z.array(z.string().max(2000)).max(200).catch([])
})
/** manifest.json eines Releases (scripts/release-manifest.mjs). */
export const UpdateManifestSchema = z.object({
  schemaVersion: z.number().int().positive(),
  platform: z.enum(['windows', 'linux', 'android']),
  build: z.number().int().positive(),
  hotfix: HotfixSchema,
  sha: z.string().regex(/^[0-9a-f]{7,40}$/i),
  date: z.string().max(64).catch(''),
  file: z.string().min(1).max(200).regex(/^[^/\\]+$/),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  changes: z.array(z.string().max(2000)).max(200).catch([]).default([]),
  history: z.array(UpdateHistoryEntrySchema).max(50).catch([]).default([]),
  // Welle 28: Neuigkeiten aus NEUIGKEITEN.json (neueste zuerst, scripts/release-manifest.mjs --neuigkeiten). Fehlt in alten
  // Manifesten - dann zeigt die Update-Karte wie bisher die Commit-Betreffs.
  neuigkeiten: z.object({ eintraege: z.array(z.unknown()).max(100).catch([]) }).optional().catch(undefined),
  // Welle 74 (Windows): Forge-Setup.exe desselben Builds. `file` bleibt die einzelne Forge.exe - Versionen vor Welle 74 kennen nur sie.
  installer: z.object({ file: z.string().min(1).max(200).regex(/^[^/\\]+$/), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/i) }).optional().catch(undefined)
})
export type UpdateManifest = z.infer<typeof UpdateManifestSchema>
/** Welle 74: Installationsdatei neben der einzelnen Forge.exe (Windows). */
export type UpdateInstaller = NonNullable<UpdateManifest['installer']>
/**
 * Welle 81: Angaben zu einem kleinen Patch - ein Manifest, das im Text des Releases UPDATE_PATCH_TAG steht (scripts/patch.mjs). `file` ist die
 * mit brotli gepackte app.asar, `asar` dieselbe Datei entpackt. Passt nur zu genau diesem build und dieser huelle (scripts/huelle.mjs).
 */
export const UpdatePatchSchema = UpdateManifestSchema.extend({
  hotfix: z.number().int().positive().max(HOTFIX_MAX),
  huelle: z.string().regex(/^[0-9a-f]{16}$/),
  size: z.number().int().positive().max(64 * 1024 * 1024),
  asar: z.object({ size: z.number().int().positive().max(256 * 1024 * 1024), sha256: z.string().regex(/^[0-9a-f]{64}$/i) })
})
export type UpdatePatch = z.infer<typeof UpdatePatchSchema>

/** Eigene Version (aus dem Build: FORGE_BUILD/FORGE_HOTFIX/FORGE_SHA der GitHub-Action; lokal gebaut = Build 0). huelle: scripts/huelle.mjs. */
export interface UpdateBuildInfo { version: string; build: number; hotfix?: number; sha: string; commit: string; builtAt: string; huelle?: string }

/** Ein verfuegbares Update (neuerer Build im Release der eigenen Plattform). */
export interface UpdateOffer {
  build: number
  /** Welle 81: Hotfix zu diesem Build; fehlt = 0. */
  hotfix?: number
  sha: string
  date: string
  file: string
  size: number
  /** Aenderungen seit dem eigenen Build (neueste zuerst; aus dem Verlauf des Manifests). */
  changes: string[]
  /** Der eigene Build ist aelter als der Verlauf reicht - es gab noch mehr Aenderungen. */
  olderOmitted: boolean
  /** Welle 28: Neuigkeiten (Stichpunkte) aller Updates, die neuer als der eigene Stand sind (neueste zuerst). Fehlt bzw. leer =
   *  altes Manifest oder nichts Neues fuer den Benutzer - dann gilt die Commit-Liste (changes). */
  news?: { id: string; welle?: string; datum: string; titel: string; punkte: string[]; build?: number; hotfix?: number; app?: number; appHotfix?: number; bisBuild?: number; bisApp?: number }[]
  /** Welle 28: es gab noch aeltere Neuigkeiten, die nicht im Manifest stehen. */
  newsOlderOmitted?: boolean
  /** Release-Seite auf GitHub (Browser, mit GitHub-Anmeldung). */
  releaseUrl: string
}

/** Welle 36: so viele Builds je Plattform bleiben als eigenes Release erhalten (Versionswahl, scripts/release-versions.mjs). */
export const UPDATE_VERSIONS_KEEP = 3
/** Welle 36: unveraenderliches Release eines einzelnen Builds, z. B. forge-linux-b57 (neben dem wandernden forge-linux). */
export function updateVersionTag(platform: UpdatePlatform, build: number): string {
  return `${UPDATE_TAGS[platform]}-b${build}`
}
/** Welle 36: ein Eintrag der versions.json (Asset im wandernden Release; scripts/release-versions.mjs). */
export const UpdateVersionEntrySchema = z.object({
  build: z.number().int().positive(),
  sha: z.string().max(64).catch(''),
  date: z.string().max(64).catch(''),
  file: z.string().max(200).catch(''),
  size: z.number().int().nonnegative().catch(0),
  sha256: z.string().max(64).catch(''),
  /** Ueberschrift der neuesten Neuigkeit dieses Builds (NEUIGKEITEN.json), sonst erster Commit-Betreff. */
  title: z.string().max(300).catch(''),
  newsId: z.string().max(80).catch('').optional(),
  changes: z.array(z.string().max(2000)).max(20).catch([]).default([])
})
export type UpdateVersionEntry = z.infer<typeof UpdateVersionEntrySchema>
/** Welle 36: versions.json - die behaltenen Builds einer Plattform (neueste zuerst). Unbekannte Felder werden ignoriert. */
export const UpdateVersionIndexSchema = z.object({
  schemaVersion: z.number().int().positive(),
  platform: z.enum(['windows', 'linux', 'android']),
  builds: z.array(z.unknown()).max(200).catch([])
})
/** Welle 36: Antwort von update:versions (Einstellungen → Updates → "Version auswählen"). */
export interface UpdateVersionList {
  /** Neueste zuerst; installed = dieser Build laeuft gerade. */
  builds: (UpdateVersionEntry & { installed: boolean })[]
  /** Neuester Build im Index (0 = Liste leer). */
  newestBuild: number
  /** Festgehaltener Build (0 = keiner). */
  pinnedBuild: number
  /** Hinweis, z. B. "Liste gibt es erst ab dem naechsten Build". */
  message?: string
}

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'verifying' | 'waiting' | 'installing' | 'error'

/** Zustand des Updaters (Main -> Oberflaeche, nur lokale Fenster - nie ueber den Fernzugriff). */
export interface UpdateStatus {
  current: UpdateBuildInfo
  platform: 'windows' | 'linux' | 'andere'
  /** Entwicklungsumgebung (npm run dev / nicht gepackt): kein Austausch, nur ein Hinweis. */
  dev: boolean
  autoCheck: boolean
  /** Token des Benutzers: nie der Wert selbst, nur ob einer da ist. encrypted = Windows-Anmeldung bzw. Schluesselbund;
   *  invalid = GitHub hat ihn abgelehnt (401: abgelaufen oder ungueltig); expiresAt = Ablaufdatum laut GitHub. */
  token: { set: boolean; encrypted: boolean; invalid?: boolean; expiresAt?: string; unreadable?: boolean }
  /** GitHub hat zuletzt ohne Zugang geantwortet (Projekt oeffentlich): ein fehlender, abgelehnter oder unlesbarer Token ist egal. */
  ohneZugang?: boolean
  phase: UpdatePhase
  available: UpdateOffer | null
  /** Zeitpunkt der letzten Pruefung (ms), 0 = noch nie. */
  lastCheckAt: number
  /** ohne-token = ohne Zugang gefragt, GitHub zeigt das Projekt nicht (privat); warten = Abfragelimit ohne Zugang. Beides ist kein Fehler. */
  lastResult: 'none' | 'aktuell' | 'neu' | 'fehler' | 'ohne-token' | 'warten'
  /** Klartext zum letzten Ergebnis bzw. Fehler (Deutsch). */
  message?: string
  progress?: { received: number; total: number }
  /** Welle 74: Forge laeuft als einzelne Forge.exe (entpackt sich bei jedem Start) und kann sich fest installieren. anbieten = noch nicht
   *  gefragt; laeuft = wird gerade geladen/installiert; patch = es gibt diesen kleinen Patch, er geht aber nur mit einem fest installierten Forge. */
  umzug?: { anbieten: boolean; laeuft?: boolean; patch?: Ausgabe }
  /** Kann diese Installation sich selbst austauschen? (Windows: Installation oder einzelne Forge.exe, Linux: AppImage, nicht im Entwicklungsmodus) */
  canInstall: boolean
  installHint?: string
  /** Datei, die ersetzt wird (Forge.exe bzw. AppImage). */
  target?: string
  /** Nach dem laufenden Auftrag installieren (Frage "Nach dem Auftrag aktualisieren?" mit Ja beantwortet). */
  afterRun?: boolean
  /** Welle 36: gewaehlte (aeltere) Version ist festgehalten - die automatische Pruefung bietet neuere Builds nicht an. */
  pinnedBuild?: number
  /** Welle 36: gerade wird diese gewaehlte Version geladen/installiert ("Version auswählen"). */
  installingBuild?: number
}

// ---- Welle 18 Paket A: Chat-Komfort (Editor, Vorlagen) ----
/** Standard fuer ui.editorCommand: Visual Studio Code ("code" im PATH; Windows: Code.exe neben bin\code.cmd). */
export const DEFAULT_EDITOR_COMMAND = 'code'
export const EDITOR_COMMAND_MAX_CHARS = 1000

/** Welle 41: Rechtsklick-Menue fuer Dateien - Ergebnis der Pruefung (file:menuStat). allowed=false: nur Pfad kopieren. */
export interface FileMenuInfo {
  allowed: boolean
  /** Grund (Deutsch), warum Oeffnen/Zeigen nicht geht (ausserhalb des Projekts, Verknuepfung nach draussen ...). */
  reason?: string
  abs?: string
  /** Pfad relativ zum Arbeitsordner mit "/" (null = liegt in Forges Anhang-Ordner, nicht im Projekt). */
  rel?: string | null
  exists: boolean
  isDir: boolean
}
export type FileMenuAction = 'open' | 'reveal'
export interface FileMenuActionResult { ok: boolean; message?: string }

/** Ergebnis von file:openInEditor: editor = eigener Editor gestartet, system = Standardprogramm des Systems (Rueckfall). */
export interface OpenInEditorResult {
  ok: boolean
  via: 'editor' | 'system' | 'none'
  /** Klartext (Deutsch), z. B. warum auf das Standardprogramm ausgewichen wurde. */
  message?: string
}

/** Vorlagen: <Datenordner>/templates.json - gespeicherte Auftraege mit Name und Text (Platzhalter wie {datei}). */
export const TEMPLATES_FILE = 'templates.json'
export const TEMPLATES_MAX = 200
export const TEMPLATE_NAME_MAX_CHARS = 80
export const TEMPLATE_TEXT_MAX_CHARS = 20000
export const PromptTemplateSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(TEMPLATE_NAME_MAX_CHARS),
  text: z.string().max(TEMPLATE_TEXT_MAX_CHARS),
  createdAt: z.number().nonnegative().catch(0).default(0),
  updatedAt: z.number().nonnegative().catch(0).default(0)
})
export interface PromptTemplate { id: string; name: string; text: string; createdAt: number; updatedAt: number }

// ---- Welle 18 (Paket B): Bedienung - Zoom, Tastenkuerzel, Archiv, Loeschen mit Rueckgaengig, Diff-Zaehler je Chat ----
/** Zoom-Grenzen (muessen zu SettingsSchema.ui.zoom passen) und Stufen wie im Browser (Strg +/−, Strg+Mausrad). */
export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 2
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const
/** Zeilen-Bilanz: hinzugefuegte und entfernte Zeilen. */
export interface DiffStat { added: number; removed: number }
/** Ergebnis eines Laufs in seiner Sitzung: Status beim Laufende und Zeilen der mit write_file/edit_file geaenderten Dateien
 *  (Sicherung vor dem Lauf -> Stand beim Laufende; rueckgaengig gemacht = 0). */
export interface SessionRunRecord {
  status: RunSummary['status']
  endedAt: number
  added: number
  removed: number
  /** Welle 79: warum der Lauf mit Fehler endete (höchstens RUN_END_MESSAGE_MAX Zeichen). */
  endMessage?: string
  /** Welle 72: Messwerte des Laufs (Zeiten, Anfragen mit Einlese-Grund) - fuer jeden Laufstatus, ueberlebt einen Neustart. */
  telemetry?: RunTelemetry
  /** Welle 74: Gedaechtnis-Eintraege, die der Lauf mitbekommen (applied) bzw. gelernt hat (learned). */
  applied?: MemoryRef[]
  appliedTokens?: number
  learned?: MemoryRef[]
  // Welle 88 (Messlatte): womit der Lauf lief - kurze Kennungen, fehlt = unbekannt. Das Modell steht in der Nutzungsdatei.
  /** Stand des Modellservers (build_info, z. B. "b6123-abc") */
  serverStand?: string
  /** gesendete Denkstufe ("off" = ohne Nachdenken) */
  denkstufe?: string
  /** Forge-Build, mit Hotfix als "120.2" */
  forgeBuild?: string
  commit?: string
}
export const RUN_END_MESSAGE_MAX = 600
/** So viele der juengsten Laeufe behalten die Liste der einzelnen Anfragen (aeltere nur die Summen) - haelt die Chat-Datei klein. */
export const SESSION_REQUEST_RUNS_MAX = 10
/** So viele Laeufe merkt sich eine Sitzung einzeln; die Zeilen aelterer wandern in Session.diffCarry. */
export const SESSION_RUN_RECORDS_MAX = 100
/** Welle 83: So lange liegen geloeschte Chats im Papierkorb (ui.keepDeletedChats). */
export const TRASH_KEEP_MS = 30 * 86_400_000
/** Ein geloeschter Chat, den man noch zurueckholen kann. project = wohin er zurueckkommt ('' = „Ohne Projekt“). */
export interface TrashedChat { id: string; title: string; project: string; deletedAt: number; purgeAt: number }
/** Loeschen mit "Rueckgaengig": so lange zeigt die Oberflaeche den Knopf (Toast). Der Hauptprozess loescht erst danach endgueltig. */
export const TRASH_UNDO_MS = 10_000
/** Puffer des Hauptprozesses nach TRASH_UNDO_MS, damit ein Klick in der letzten Sekunde noch wirkt. */
export const TRASH_PURGE_GRACE_MS = 2_000
/** Welle 74: Antwort des Hauptprozesses, wenn in dem Chat noch ein Auftrag laeuft (das Fenster bietet dann „Stoppen und löschen“ an). */
export const CHAT_LAEUFT = 'Hier läuft noch ein Auftrag.'
// ---- Welle 18 C: Einsteiger und robust (Forge-Doktor, verwaister Modellserver, Fortsetzen nach Absturz, Datensicherung) ----
/** Verwaister Modellserver: llama-server ohne laufendes llama-swap, nicht auf dem Port der Basis-URL. name = exakter Prozessname. */
export interface OrphanModelProcess { pid: number; name: string; port?: number }
/** Ergebnis von server:killOrphan (nur genau diese PID, nur wenn sie gerade als verwaist erkannt ist). */
export interface OrphanKillResult { ok: boolean; message: string; status: ServerStatus }

/** Forge-Doktor: Ampel je Punkt - ok = gruen, warn = gelb, error = rot, info = neutral (nichts zu tun). */
export type DoctorLevel = 'ok' | 'warn' | 'error' | 'info'
export type DoctorGroup = 'werkzeuge' | 'server' | 'dienste' | 'system'
/** Knopf an einem Punkt: verwaisten Server beenden (mit Rueckfrage), Server starten, Einstellungen (Abschnitt tab) oeffnen. */
export interface DoctorAction { kind: 'kill-orphan' | 'start-server' | 'open-settings'; label: string; pid?: number; tab?: string }
export interface DoctorItem {
  id: string
  group: DoctorGroup
  label: string
  level: DoctorLevel
  /** Was Forge gefunden hat (Version, Pfad, Zustand) */
  detail: string
  /** "Was tun?" - einsteigerfreundliche Anleitung */
  fix?: string
  action?: DoctorAction
}
/** level: rot = mindestens ein Punkt rot, gelb = mindestens einer gelb, sonst gruen. */
export interface DoctorReport { at: number; level: 'gruen' | 'gelb' | 'rot'; summary: string; items: DoctorItem[] }

/** Auftrag, der beim letzten Beenden von Forge noch lief (Markierung im Datenordner): absturz = unerwartet beendet, beendet = Forge geschlossen. */
export interface InterruptedRun { runId: string; sessionId: string; title: string; startedAt: number; reason: 'absturz' | 'beendet'; detectedAt: number }

/** Datensicherung (.zip): Chats, Wissen, Einstellungen ohne Token, Vorlagen und Freigaben. Liest und schreibt nur der Main-Prozess. */
export const BACKUP_FORMAT = 'forge-datensicherung'
/** Beschreibung im Zip (erster Eintrag). */
export const BACKUP_MANIFEST = 'forge-sicherung.json'
/** Ordner der automatischen Sicherungen im Datenordner. */
export const BACKUP_DIR = 'datensicherung'
/** Hoechstens so viele automatische Staende (und so viele Sicherungen "vor dem Import"). */
export const BACKUP_AUTO_KEEP = 5
/** Abstand der automatischen Sicherung. */
export const BACKUP_AUTO_INTERVAL_MS = 7 * 24 * 3600_000
export type BackupImportMode = 'merge' | 'replace'
export interface BackupCounts {
  sessions: number
  projects: number
  memory: number
  learnedFiles: number
  skills: number
  templates: number
  commandRules: number
  hookApprovals: number
  settings: boolean
  globalRules: boolean
}
export interface BackupManifest {
  format: string
  version: number
  createdAt: number
  app: { version: string; build: number; hotfix?: number; commit: string }
  platform: string
  host: string
  auto: boolean
  counts: BackupCounts
}
/** Vorschau vor dem Import (nur Zaehlungen, keine Inhalte). sameSessions = Chats, die es hier schon gibt. */
export interface BackupPreview { file: string; name: string; size: number; manifest: BackupManifest; counts: BackupCounts; localSessions: number; sameSessions: number; warnings: string[] }
export interface BackupFileInfo { file: string; name: string; size: number; createdAt: number; kind: 'auto' | 'vor-import' }
export interface BackupListing { dir: string; auto: boolean; files: BackupFileInfo[]; lastAutoAt: number; nextAutoAt: number | null }
export interface BackupExportResult { file: string; size: number; counts: BackupCounts; message: string }
export interface BackupImportResult {
  ok: boolean
  mode: BackupImportMode
  message: string
  /** Sicherung des bisherigen Stands (vor dem Import), null = keine noetig/moeglich */
  safetyBackup: string | null
  restartNeeded: boolean
  /** neu bzw. ersetzt uebernommene Chats */
  sessions: number
  /** hinzugefuegte/aktualisierte (Zusammenfuehren) bzw. uebernommene (Ersetzen) Wissenspunkte */
  memory: number
}

// ---- Welle 18 (Paket D): Hintergrund - Infobereich, Taskleiste, "Mit Forge öffnen" (src/main/background-wire.ts) ----
/** Befehl vom Hauptprozess an die lokalen Fenster (nie ueber den Fernzugriff): openFolder = Ordner aus "Mit Forge öffnen"
 *  abholen (APP_TAKE_OPEN_FOLDER), openSession = Unterhaltung zeigen (Klick auf den laufenden Auftrag im Infobereich). */
export type AppCommand = { kind: 'openFolder' } | { kind: 'openSession'; sessionId: string }
/** Ergebnis von APP_TAKE_OPEN_FOLDER (einmalig abholen): path = neuer Chat-Entwurf in diesem Ordner, error = Ordner fehlt. */
export type OpenFolderTake = { path: string } | { error: string } | null
/** Zustand von "Mit Forge öffnen" fuer die Einstellungen. available = diese Installation kann es (gebaute App, Windows/Linux). */
export interface OpenWithStatus {
  platform: string
  available: boolean
  enabled: boolean
  installed: boolean
  /** Wo eingetragen: ["Explorer"] bzw. Dateimanager ["Dateien (Nautilus)", "Dolphin", "Nemo"]. */
  targets: string[]
  /** Deutsche Zeile fuer die Einstellungen. */
  message: string
}

// ---- Welle 19 (Punkte 0-2): Unabhaengiger Pruefer - Projekt-Profil, Blind-Tester, Ausfuehrung (src/core/verify/pruefer-*.ts) ----
/** Sprache eines Projekts (Erkennung aus Build-Dateien und Endungen). */
export type ProjectLang = 'c' | 'cpp' | 'python' | 'javascript' | 'typescript' | 'go' | 'rust' | 'java' | 'csharp' | 'bash' | 'config'
/** Projektart: bestimmt, welche Testarten der Blind-Tester schreibt. gui = GUI, Spiel oder Hardware (nur Logik pruefbar). */
export type ProjectKind = 'bibliothek' | 'cli' | 'web-server' | 'skript' | 'config' | 'gui'
/** Fehlendes Werkzeug mit Installationsbefehl je Plattform (nie still ueberspringen). */
export interface MissingTool {
  tool: string
  /** Wofuer es gebraucht wird (deutsch, z. B. "C-Tests kompilieren"). */
  purpose: string
  apt: string
  winget: string
}
export interface ProjectProfile {
  languages: ProjectLang[]
  /** Hauptsprache (bestimmt die Testsprache des Blind-Testers). null = nichts erkannt. */
  primary: ProjectLang | null
  buildSystems: string[] // cmake, make, npm, pip, cargo, go, maven, gradle, dotnet
  testFrameworks: string[] // vitest, jest, mocha, pytest, unittest, cargo-test, go-test, junit, xunit, nunit, mstest, ctest, bats
  kind: ProjectKind
  /** Einstiegspunkte (relativ, '/'-getrennt). */
  entryPoints: string[]
  /** Wie der Blind-Tester Tests schreibt (Endung + Werkzeug, deutsch). */
  testStyle: { ext: string; framework: string; hint: string } | null
  /** Werkzeuge fuer Tests und strengste Pruefungen, die auf diesem Rechner fehlen. */
  missingTools: MissingTool[]
  /** Welle 22: C++-Standard fuer Prueftests (z. B. "-std=c++17"), aus Aufgabe/Spezifikation; fehlt = compile_commands/CMake/C++17. */
  cxxStd?: string
  /** Welle 22: woher Sprache bzw. Standard stammen (deutsch, z. B. "C++17 laut AUFGABE.md"). */
  langNote?: string
}
/** Ein vom Blind-Tester geschriebener Fall (fuer den Vertrauensbericht). */
export interface PrueferCase {
  name: string
  expectation: string
}
/** Ein Schritt der echten Ausfuehrung (nur Exit-Code und Ausgabe zaehlen, nie eine Modell-Einschaetzung). */
export interface PrueferStep {
  label: string
  command: string
  code: number | null
  timedOut: boolean
  output: string
  durationMs: number
  /** Welle 22: Bau-Schritt (Kompilieren/Buendeln/Syntax) - scheitert er, ist kein Test gelaufen. */
  build?: boolean
}
export type PrueferStatus = 'gruen' | 'rot' | 'zeitlimit' | 'nicht_ausgefuehrt' | 'manipuliert'
/** Ergebnis je Testdatei bzw. Projekt-Pruefung (file = '(projekt)' fuer tsc/clippy/go vet/...). */
export interface PrueferFileResult {
  file: string
  status: PrueferStatus
  steps: PrueferStep[]
  /** Grund bei nicht_ausgefuehrt/manipuliert (deutsch). */
  reason?: string
  missing?: MissingTool[]
  /** Gegenpruefung F10: Compiler-Warnungen (C/C++/Java, ohne -Werror kompiliert) - getrennt berichtet, kein Rot. */
  warnings?: string[]
  /** Gegenpruefung F3: strenge Projekt-Pruefung war schon vor dem ersten Pruefer-Lauf rot, keine neuen Meldungen -> kein Befund. */
  preexisting?: boolean
  /** Gegenpruefung F3: nur die neuen Meldungen (gegenueber dem Ausgangsstand) - gehen an den Fix-Lauf. */
  newLines?: string[]
  /** Gegenpruefung F9: Ergebnis aus dem Zwischenspeicher (Test und Projektdateien unveraendert). */
  cached?: boolean
}
/** Gegenpruefung F4: Eintrag der Liste "Prüftests verwalten". */
export interface PrueferTestInfo {
  name: string
  file: string // relativ, z. B. .forge/pruefer/test_x.py
  /** ok = unveraendert; geaendert = Inhalt anders als beim Anlegen; fehlt = geloescht; fremd = nicht vom Pruefer angelegt. */
  state: 'ok' | 'geaendert' | 'fehlt' | 'fremd'
}
/** Ergebnis einer unabhaengigen Pruefung (Blind-Tester + Ausfuehrung). */
export interface PrueferResult {
  profile: ProjectProfile
  testFiles: string[] // relativ zum Projekt, unter .forge/pruefer/
  cases: PrueferCase[]
  /** "Nicht automatisch pruefbar" (GUI, Hardware, Optik). */
  checklist: string[]
  results: PrueferFileResult[]
  /** Fehler vor der Ausfuehrung (Modell nicht erreichbar, keine Tests in der Antwort ...). */
  error?: string
  /** Gegenpruefung F5: Modus "manuell" - der Benutzer hat die Ausfuehrung abgelehnt. */
  declined?: boolean
}
/** Ordner der Prueftests (fuer den Entwickler-Agenten schreibgeschuetzt). */
export const PRUEFER_DIR = '.forge/pruefer'

// ---- Welle 19 (Punkte 3-5): Schiedsrichter, Vertrauensbericht, Ausloeser (src/core/verify/referee.ts, src/main/pruefer-flow.ts) ----
/** Urteil des Schiedsrichters (dritter frischer Kontext) ueber einen roten Prueftest. */
export type RefereeKind = 'code_falsch' | 'test_falsch' | 'mehrdeutig'
export interface RefereeVerdict {
  file: string // relativ, z. B. .forge/pruefer/test_x.py
  verdict: RefereeKind
  reason: string // Begruendung (deutsch)
  question?: string // nur mehrdeutig: Frage an den Benutzer
  round: number
}
/** Einstufung des Vertrauensberichts. */
export type TrustLevel = 'belegt' | 'teilweise' | 'kompiliert' | 'ungeprueft' | 'pruefer_fehler'
export const TRUST_LEVEL_TEXT: Record<TrustLevel, string> = {
  belegt: 'durch unabhängige Tests belegt',
  teilweise: 'teilweise belegt',
  kompiliert: 'nur kompiliert/gestartet',
  ungeprueft: 'ungeprüft',
  pruefer_fehler: 'Prüfer konnte nicht testen'
}
/** Vertrauensbericht (Karte am PC und in der App, einfache Sprache). */
export interface TrustReport {
  task: string
  at: number
  level: TrustLevel
  levelText: string
  /** Ein bis zwei Saetze fuer Einsteiger. */
  summary: string
  /** Ausgefuehrte Prueftest-Dateien (ohne Projekt-Pruefungen). */
  tests: number
  green: number
  red: number
  /** Beschriebene Faelle des Blind-Testers und die davon abgedeckten Sonder-/Grenzfaelle. */
  cases: number
  edgeCases: string[]
  /** Vom Schiedsrichter als Code-Fehler eingestuft bzw. danach gruen. */
  found: number
  fixed: number
  rounds: number
  verdicts: RefereeVerdict[]
  discarded: { file: string; reason: string }[]
  /** Was nicht geprueft werden konnte und warum (inkl. fehlender Werkzeuge mit Installationsbefehl). */
  notChecked: { what: string; why: string }[]
  /** "Nicht automatisch pruefbar" - muss ein Mensch ansehen. */
  checklist: string[]
  files: { file: string; status: PrueferStatus; reason?: string; warnings?: number }[]
  /** Gegenpruefung F3: strenge Projekt-Pruefungen, die schon vor dem ersten Pruefer-Lauf rot waren (kein Befund, nur Hinweis). */
  preexisting?: string[]
  /** Warum der Ablauf vorzeitig endete. nur_bericht = Plan-Modus (kein Fix-Lauf); nicht_freigegeben = Modus manuell, abgelehnt. */
  stopped?: 'max_runden' | 'schleife' | 'abgebrochen' | 'fix_fehlgeschlagen' | 'nur_bericht' | 'nicht_freigegeben'
  error?: string
  /** Welle 22: nur bei level "pruefer_fehler" - konkrete Ursache, warum kein einziger Test gelaufen ist (deutsch). */
  cause?: string
  /** Welle 22: technisch reparierte Prueftests (Endung, Compiler, Standard, Include ...) - repariert und erneut ausgefuehrt. */
  repaired?: { file: string; kind: string; how: string }[]
}
/** Frage an den Benutzer bei "mehrdeutig" (Karte am PC und in der App). */
export interface PrueferQuestion {
  id: string
  file: string
  question: string
  reason: string
  /** Auszug aus Test und Fehlermeldung (gekuerzt). */
  excerpt: string
  /** Art der Karte (fehlt = Frage des Schiedsrichters). freigabe = Modus manuell, Befehle vor der Ausfuehrung erlauben (F5);
   *  manipuliert = Prueftests wurden von aussen geaendert/geloescht (F4), der Benutzer entscheidet. */
  kind?: 'freigabe' | 'manipuliert'
  /** freigabe: Befehle, die ausgefuehrt wuerden; manipuliert: betroffene Dateien. */
  commands?: string[]
}
/** Antwort: code = so soll es sein, Code anpassen; test = Test ist falsch, verwerfen; skip = zurueckstellen (Test wird verworfen).
 *  Gegenpruefung F4/F5: erlauben/ablehnen (freigabe), uebernehmen/verwerfen (manipuliert; skip = so lassen). */
export type PrueferChoice = 'code' | 'test' | 'skip' | 'erlauben' | 'ablehnen' | 'uebernehmen' | 'verwerfen'
export const PRUEFER_CHOICES: readonly PrueferChoice[] = ['code', 'test', 'skip', 'erlauben', 'ablehnen', 'uebernehmen', 'verwerfen']
export interface PrueferAnswer {
  choice: PrueferChoice
  note?: string
}
/** Stand der unabhaengigen Pruefung je Chat (IPC.PRUEFER_CHANGED, gespeichert unter <Daten>/pruefer/<sessionId>.json). */
export interface PrueferState {
  sessionId: string
  /** Auftrag, unter dessen Fertig-Karte die Pruefung gestartet wurde (fehlt bei Stichwort/automatisch ohne Bezug). */
  runId?: string
  trigger: 'knopf' | 'stichwort' | 'automatisch'
  phase: 'laeuft' | 'frage' | 'fertig' | 'fehler'
  progress: string
  round: number
  question?: PrueferQuestion
  report?: TrustReport
  startedAt: number
  updatedAt: number
}
/** Hoechstens so viele Schiedsrichter-/Fix-Runden. */
export const PRUEFER_MAX_ROUNDS = 3
/** Automatisch pruefen ab so vielen Etappen bzw. geaenderten Dateien. */
export const PRUEFER_AUTO_MIN = 3

// ---- Welle 53: Hintergrund-Aufgaben (wie bei Claude Code, lokal mit Hauptchat-Vorrang) ----
export type BgTaskStatus = 'queued' | 'running' | 'paused' | 'done' | 'error' | 'aborted'
/** 'auftrag' = Auftrag des Agenten (id = runId, sessionId = sein Chat), 'befehl' = verschobener Befehl, 'server' = Entwicklungsserver. */
export type BgTaskKind = 'auftrag' | 'befehl' | 'server'
export interface BgTaskInfo {
  id: string
  /** Welle 74. Fehlt = 'auftrag' (aeltere Eintraege). */
  kind?: BgTaskKind
  sessionId: string
  cwd: string
  /** Auftrag bzw. Befehl im Wortlaut */
  prompt: string
  title: string
  status: BgTaskStatus
  startedAt: number
  finishedAt?: number
  /** Aktueller Schritt / letzte Aktivitaet */
  step: string
  /** Kurze Ergebnis-Zusammenfassung am Ende */
  result?: string
  error?: string
  /** true = laeuft isoliert im git-Worktree (Diff uebernehmen/verwerfen via ChangesPanel mit runId=id) */
  sandboxed: boolean
  verifyGreen?: boolean
  changedFiles?: number
  /** Welle 74: kam aus dem Vordergrund („In den Hintergrund“) - „Zurückholen“ statt „Ausgabe“. */
  moved?: boolean
  /** Welle 74: wartet auf den Benutzer (Erlaubnis bzw. Antwort auf eine Frage). */
  waiting?: 'erlaubnis' | 'frage'
  /** Welle 74: Adresse eines Entwicklungsservers. */
  url?: string
  exitCode?: number | null
  /** Welle 74: Forge wurde beendet, waehrend das lief. */
  interrupted?: boolean
}
