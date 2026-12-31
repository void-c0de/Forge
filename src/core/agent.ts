// Agent-Schleife: Modell -> Tool-Calls -> Tool-Ergebnisse -> Modell ... (SPEC 3.2)
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { readFile } from 'node:fs/promises'
import type { AgentCore, PromptStart, RunTelemetry, PrewarmResult, Attachment, CacheRound, ChatImage, PromptState, WaitPhase, ChatMessage, CompressMethod, ContextStats, ContextWindowSource, Difficulty, EditPreview, ModelConfig, PermissionDecision, RunEndReason, RunEvent, RunOptions, RotBild, RunTask, SteerMessage, StepExtra, TestCount, ToolCall, ToolContext, ToolResult } from './types'
import { CACHE_HISTORY_MAX, WAIT_PHASE_END, DEFAULT_CONTEXT_WINDOW, contextLimits, FIND_SYMBOL_TOOL, MCP_TOOL, BROWSER_TOOL, REPOMAP_MIN_FILES, EFFORT_ESCALATE_RED_STREAK, HARNESS_NOTES_PREFIX, NOTES_TOOL, CRITIC_MAX_ROUNDS, HARNESS_TEST_GUARD_PREFIX, HARNESS_VERIFY_ID, HARNESS_CONTEXT_PREFIX, HARNESS_LOOP_PREFIX, HARNESS_REREAD_NOTE, HARNESS_STAGE_PREFIX, HARNESS_SYNTAX_PREFIX, HARNESS_LSP_PREFIX, HARNESS_HOOK_PREFIX, HARNESS_NO_TOOLS, READ_TOOLS, TASKS_TOOL, VERIFY_NEUTRAL, HARNESS_NUDGE, NUDGE_MAX, HARNESS_TODO_PREFIX, HARNESS_TOOLCALL_PREFIX, RUN_END_HEADING, isVerifyTimeoutOutput, HARNESS_STEER_NOTE, HARNESS_STEER_PREFIX, HARNESS_ZWISCHEN_NOTE, HARNESS_ZWISCHEN_MEHR, HARNESS_ZWISCHEN_WEITER, HARNESS_ZWISCHEN_PLAN, HARNESS_ZWISCHEN_OFFEN, HARNESS_PARTIAL_PREFIX, HARNESS_COMPILE_PREFIX, SYNTAX_MAX_REJECTIONS } from './types'
import { chatCompletion, chatCompletionWithRetry, requestScope, type SentRequest, isContinuableLlmError, isRetryableLlmError, pendingPathFromArgs, familyOf, listModels as llmListModels, probeContextWindow as llmProbe, probeContextWindowPatient as llmProbePatient, probeContextWindowStrict as llmProbeStrict, LlmHttpError, LlmStreamError, promptWasIngested, requestSegments, slotKey, contextOverflowInfo, type CompletionResult, type PromptProgress } from './llm/openai-client'
import { phaseLabel, watchWait } from './llm/wait-watch'
import { CACHE_MISS_MIN_TOKENS, comparePrompts, describeRequest, judgeCache, lastForTag, lastOnSlot, predictCache, slotReuse, onlyAppends, totalTokens, merkeServerFehler, vergissServerFehler, serverFehlerFolge, serverGesund, SERVER_FEHLER_RUNDEN, SERVER_FEHLER_GRUND, SERVER_FEHLER_TIPP, SERVER_FEHLER_HINWEIS, type CacheHint, type RamCheck } from './llm/kvcache'
import { effectiveCacheRamMiB, engineInfoFor, learnRamFit, ramFitFor, ramNote, ramVerdict } from './llm/engine'
import { HYBRID_CHECKPOINT_STEP, isHybridModel } from './llm/model-caps'
import { hasToolCallMarkup, parseToolCallsFromText } from './llm/toolcall-parser'
import { isTodoFlag, openTaskTitles, parseTasks } from './tools/set_tasks'
import { ALL_TOOLS, toOpenAiTools, dispatchTool, getTool, callKind, planRefusal, unbekanntesTool } from './tools/registry'
import { nachgereicht, RunTelemetryTracker } from './telemetry'
import { kontextTeile } from './lauf-zahlen'
import { adaptiveThinkingBudget } from './llm/thinking-budget'
import { buildFreshRetryNote, FRESH_RETRY_STREAK } from './verify/fresh-retry'
import { isFileEditTool } from './tools/edit-tools'
import { leseRoh, projektSkillOrdner, sichereNachAenderung, skillFormHinweis } from './skills/lernen'
import { mergeExtra, stepDiff } from './step-extra' // Welle 74: Unterschied je Schritt (nur Anzeige)
import { ASK_USER_TOOL } from './ask'
import { beginStep, liveOutput, STEP_ABORTED, STEP_STOPPED } from './step-control'
import { formatLspDiagnostics, geaenderteZeilen, lspSchluessel } from './lsp/manager'
import { askUserBridge } from './tools/ask_user'
import { keywordPermissionPreview } from './tools/keyword_rules'
import { echterOrt, resolveInCwd, toRel } from './tools/paths'
import { befehlUndNurLesen } from './tools/nur-lesen'
import { ordnerFragen } from './tools/ordner-frage'
import { heimatVon, imHauptordner, ordnerBlock, ordnerNeuigkeiten, ordnerSperre, ordnerStand, relIn, type Wurzel } from './ordner'
import { buildEditPreview, partialEditArgs } from './tools/preview'
import { leseText } from './tools/datei-text'
import { hashText } from './tools/hash'
import { detectVerifyCommand, verifyPromptForm, readForgeConfig, checkForgeJsonText, isBuildOrTestCommand } from './verify/detect'
import { HARNESS_NO_VERIFY_HEAD, NO_VERIFY_CHOSEN_PROMPT } from './types'
import { fullNoVerifyNote } from './tools/verify'
import { proposalOutput } from './tools/propose_verify'
// Welle 9 CORE-A: Fehlerstellen bei verify rot, Syntaxpruefung nach write/edit
import { parseErrorSites, formatErrorContext } from './verify/errorsites'
import { runErrorWebAssist } from './verify/web-assist'
import { syntaxCheck, finalBuildPlan, runFinalBuild, verifyCoversBuild, FINAL_BUILD_TIMEOUT_SEC } from './tools/syntax'
import { buildSystemPrompt } from './prompts/system'
import { nachfrageBeenden, TITEL_ANTWORT_TOKENS, TITEL_FRIST_MS, takeTitleTags, titelAusAntwort, TitleTagStream, withTitleTag, type TitelAntwort } from './title-tag'
import { Nachsprechen, nichtsNeues } from './wiederholung'
import { darfUnterbrechen, sagtZu, leseZeilen, mitZeilen, offeneWuensche, rundenphase, ZeilenFilter, ZWISCHEN_SAMMELN_MAX_MS, ZWISCHEN_SAMMELN_MS, ZWISCHEN_UNTERBRECHEN_MAX, type Wunsch, type WunschStand, type Zeilen } from './zwischen'
import { aufgabeMitZitat, eigeneWorte, zitateGueltig } from './zitat'
import { fehlerInWorten, fehlerKurz } from './llm/fehlertext'
import { SUMMARY_TAG } from './prompts/harness-display'
import { vermerkFuer, type Schnitt } from './prompts/schnitt'
// Welle 78: Bremse gegen Text, der sich innerhalb einer Antwort endlos wiederholt
import { gebremst, type GebremsteAntwort } from './llm/gebremst'
import { klingtFertig, WIEDERHOLUNG_ENDE, WIEDERHOLUNG_HALT, wiederholungsHinweis } from './review/text-wiederholung'
import { parseDirectives, directivesNote } from './prompts/directives'
import { isSmallTalk } from './title-plauderei'
import { githubOverview, parseRepoRef } from './tools/github'
import { DEFAULT_WEB } from './tools/web_search'
import { formatDocHits } from './tools/search_docs'
import { gedaechtnisBlock, immerNeuigkeiten, immerStand, UEBERBLICK_KOPF } from './memory/uebersicht'
import { knowledgePromptBlock } from './knowledge/index'
import { skillsPromptBlock } from './skills/index'
import { coreErrorText, describeChange, errorKey } from './memory/learn'
import { standVon } from './memory/standtext'
import { readProjectMemory, projectMemoryBlock } from './memory/project'
import { knownState, modeNote, promptChanges, promptStateOf, HARNESS_NEW_PREFIX, type PromptFacts } from './prompts/prompt-start'
import { estimateMessagesTokens, estimateMessageTokens, estimateTokens } from './context/tokens'
import { auftragVon, compactHistory, dropToolOutputs, summarize, taskTextOf, OUTLINE_PREFIX, KEEP_TOOL_ROUNDS } from './context/compressor'
import { normPathForCompare } from './platform'
// Welle 12a: Kritiker-Runde, Test-Waechter, erst reproduzieren
import { buildChangeDiff, criticFindingNote, criticPrompt, diffRedFlags, parseCriticVerdict, changeSummary, splitKnownChanges, CRITIC_THINK_BUDGET, type FileChange } from './review/critic'
import { checkTestGuard, deletedTestFilesByCommand, mergeBaseline, parseTestCount } from './verify/testguard'
import { nurVorherRot, rotBild, vergleichbar, vorherRotVermerk, vorherRotZusatz } from './verify/vorher-rot'
import { verifyTarget, verifyTimeoutOf } from './tools/verify'
// Welle 12b: Denkaufwand je Schwierigkeit, Reflexion nach rot, Notizblock
import { escalateNote } from './prompts/effort'
import { parseReflection, REFLECT_HELD_FINISH, REFLECT_MISSING, REFLECT_REQUEST, repeatedHypothesisNote, sameHypothesis } from './review/reflection'
import { notesBlock } from './tools/notes'
import { HARNESS_SKILL_PREFIX, SKILL_GELADEN_PREFIX, skillNameAus, skillsWieder } from './skills/wieder'
import { TOOL_OFF } from './tools/tool-off'
// Welle 12c: gestufte Pruefung, Repo-Karte + find_symbol, Fehler-Fingerabdruck -> bekannte Loesung
import { detectTiers, runTiers } from './verify/tiers'
import { trimOutput } from './tools/output'
import { ReadLedger, toolOutputInContext } from './context/read-ledger'
import { getRepoMap, markRepoFileDirty, repoMapBlock, REPOMAP_KOPF } from './context/repomap'
import { findKnownFix, knownFixNote } from './memory/fingerprint'
// Welle 14: Hintergrund-Prozesse je Lauf, dauerhafte Freigaben pro Befehlsmuster, Plan -> Umsetzen
import { BackgroundRegistry } from './tools/background'
import { inStep, movedText, type StepScope } from './step-background'
import { commandOfCall, fragtNieBefehl, isReadOnlyCommand } from './permissions'
import { parsePlanSteps, planNote, planTodos, todosFromPlanNote } from './prompts/plan'
// Welle 14 Teil 2: Regel-Hierarchie (globale FORGE.md, CLAUDE.md/AGENTS.md, FORGE.md in Unterordnern)
import { globalRulesBlock, repoRuleFiles, repoRulesBlock, subfolderRules, subRulesMarker, subRulesNote, hasSubRulesMarker } from './memory/rules'
// Welle 14 Teil 3: Hooks pro Projekt (forge.json, nur freigegebene - Main prueft die Pruefsumme)
import { afterEditNote, createHookRunner, hookBlockedOutput, hookCommandOf, type HookResult } from './hooks'
// Welle 18b: Schleifen-Bremse (fast derselbe fehlgeschlagene Schritt bzw. derselbe Gedankensatz ohne Fortschritt)
import { listProjectFiles, newStrayBinaries, strayNote } from './tools/stray-binaries'
import { messageKey, viewFor, type CompressedView, type CompressedViewStore, type CoveringMessage } from './verlaufs-stand'
export { messageKey, viewFor, type CompressedView, type CompressedViewStore } from './verlaufs-stand'
import { offeneAufrufeNachtragen } from './offene-aufrufe'
import { LoopBrake, LOOP_END_TAIL, LOOP_RETRY_NOTE, LOOP_SKIPPED, LOOP_STOP_AT, commandWrites, loopBrakeNote, loopCommandOf, loopRepeatNote, loopRepeatStopNote, loopStopNote, loopThoughts, normLoopPath, type LoopObservation } from './review/loop-brake'
import { gitWorkingTreeNote } from './git/working-tree'

export const HARNESS_REJECT_PREFIX = '[Harness] Abschluss nicht akzeptiert: verify ist nicht grün'
export const HARNESS_SAME_ERROR =
  '[Harness] Derselbe Fehler zum 3. Mal. Wechsle den Ansatz: Ursache zuerst mit Debug-Ausgabe/Lesen belegen, dann anders beheben.'
export const REJECTED_BY_USER = 'vom Benutzer abgelehnt'
// Welle 7: Auto-Verify - der Harness hat verify beim Abschlussversuch selbst ausgefuehrt, Ergebnis rot.
export const HARNESS_AUTO_VERIFY_RED = 'Der Harness hat verify beim Abschlussversuch selbst ausgeführt (Ergebnis oben). Behebe die Fehler, führe verify erneut aus und schließe dann ab.'
/** ID-Praefix fuer den verify-Aufruf, den der Harness selbst ausfuehrt (Auto-Verify). */
export { HARNESS_VERIFY_ID }
const MAX_REJECTIONS = 3
/** Welle 89: Nachlauf (Hook, Syntaxpruefung) nach einer Aenderung ueber mehrere Dateien - hoechstens so viele Dateien, davon so viele mit Fehlertext. */
export const NACHLAUF_MAX_DATEIEN = 20
const NACHLAUF_MAX_ROT = 3
/** Welle 12a: Dateien bis zu dieser Groesse werden vor der ersten Aenderung fuer Diff/Test-Waechter gemerkt. */
const SNAPSHOT_MAX_BYTES = 1_000_000
/** Welle 12a/85: Hinweis des Test-Wächters - als Tatsache, einmal je Auftrag; danach gilt die Entscheidung des Modells. */
export function testGuardNote(reasons: string[]): string {
  return `${HARNESS_TEST_GUARD_PREFIX}: ${reasons.join(' ')} War das gewünscht, schließ ab; sonst stell sie wieder her.`
}
// Welle 8: Standard-Lese-Budget (Lesevorgaenge ohne Aenderung bis zum Hinweis), wenn RunOptions.readBudget fehlt.
export const DEFAULT_READ_BUDGET = 8
/** Harness-Hinweis nach N Lesevorgaengen ohne Aenderung (Schleifen-Waechter read_budget). */
export function readBudgetNote(n: number): string {
  // Welle 13c: Tool-Call im selben Schritt verlangen (vorher lud "nenne in einem Satz" zu reinem Text ein -> Lauf endete)
  return `${HARNESS_LOOP_PREFIX}: ${n} Lesevorgänge ohne Änderung. Schreibe jetzt die nächste Datei (write_file/edit_file) oder lies gezielt nur die eine Stelle, die dir noch fehlt – rufe das Tool im selben Schritt auf (eine Antwort ohne Tool-Call beendet den Auftrag).`
}
/** Hinweiszeile, mit der der Harness eine Etappe startet (Welle 30: an den laufenden Verlauf angehaengt). */
export function stageNote(i: number, n: number, task: RunTask, done: RunTask[], o: { originalTask?: string; retry?: string; steer?: string[]; background?: string[]; wuensche?: string[] } = {}): string {
  const files = task.files.length ? task.files.join(', ') : 'keine Angabe'
  const prev = done.length ? done.map((d) => `${d.id} ${d.title}: ${d.summary ?? d.status}`).join(' | ') : 'keine'
  // Welle 13c: bei "weiter" die urspruengliche Aufgabe mitgeben (die Etappe sieht sonst nur "weiter"); zweiter Versuch mit Grund
  const orig = o.originalTask ? ` Ursprüngliche Aufgabe: ${o.originalTask}` : ''
  const retry = o.retry ? ` Zweiter Versuch. Im ersten Versuch: ${o.retry}.` : ''
  // Welle 14: Nachrichten des Benutzers waehrend des Laufs gelten auch fuer spaetere Etappen (frischer Kontext)
  const steer = o.steer?.length ? ` Hinweise des Benutzers während des Laufs: ${o.steer.join(' | ')}.` : ''
  // Pruefung Welle 14: Hintergrund-Prozesse laufen ueber Etappen weiter - die neue Etappe (frischer Kontext) soll sie kennen
  const bg = o.background?.length ? ` Laufende Hintergrund-Prozesse aus früheren Etappen: ${o.background.join(', ')} – weiter mit read_output bzw. stop_process, nicht noch einmal starten.` : ''
  // Welle 84: Wuensche von zwischendurch gehoeren zur Aufgabe - in der Etappe, zu der sie passen, spaetestens in der letzten
  const dazu = o.wuensche?.length ? ` Dazugekommene Wünsche des Benutzers, noch offen: ${o.wuensche.join(' | ')}. ${i === n ? 'Setze sie in dieser Etappe mit um' : 'Setze um, was zu dieser Etappe passt, der Rest folgt'} und nenne jeden umgesetzten mit „Erledigt: “ und denselben Wörtern.` : ''
  return `${HARNESS_STAGE_PREFIX} ${i}/${n}: ${task.title}. Dateien: ${files}. Erledigte Etappen: ${prev}.${orig}${steer}${dazu}${bg}${retry} Bearbeite nur diese Etappe (kein set_tasks) und prüf sie mit verify.`
}

// ---- Welle 13c: Abschluss-Semantik ("hoert nicht mehr mittendrin auf") ----
/** Abschlussmeldung "## Fertig" (auch "# Fertig", "### Erledigt", "**Fertig**", "## Done") am Zeilenanfang. */
export function isFinishClaim(content: string): boolean {
  if (/^\s{0,3}(?:#{1,6}\s*|\*\*\s*)Fertig(?![\p{L}])/imu.test(content)) return true
  // Pruefung Welle 13c: "### Erledigt" neben "### Offen"/"### Nächste Schritte" ist ein Zwischenstand, kein Abschluss (sonst endete
  // der Lauf nach einem Fortschrittsbericht wieder mittendrin). "## Fertig" (Format aus dem Systemprompt) gilt immer.
  if (!/^\s{0,3}(?:#{1,6}\s*(?:Erledigt|Abgeschlossen|Done)(?![\p{L}])|\*\*\s*(?:Erledigt|Done)(?![\p{L}]))/imu.test(content)) return false
  return !/^\s{0,3}(?:#{1,6}\s*|\*\*\s*)(?:Noch\s+)?(?:Offen\w*|N(?:ä|ae)chste[nr]?\s+Schritte?|Next\s+steps?|Remaining|TODO|To-?dos?)(?![\p{L}])/imu.test(content)
}
// Pruefung Welle 13c: "sie/ihr/oder/welche" allein machen eine Frage nicht zur Rueckfrage - "Warum gibt sie null zurück?", "Liegt es
// am Cache oder am Parser?", "Welche Datei ist betroffen?" sind Selbstfragen mitten in der Arbeit (der Lauf endete sonst wieder mittendrin).
const ASK_WORDS = /(?:^|[^\p{L}])(?:du|dir|dich|dein\w*|euch|soll(?:en)? (?:ich|wir)|darf ich|möchtest|moechtest|willst|wünschst|wuenschst|bevorzugst|magst|meinst|hättest|haettest|würdest|wuerdest|you|your|should i|shall i|do you|would you)(?![\p{L}])/iu
/** Hoefliche Anrede "Sie/Ihnen/Ihr..." (gross geschrieben, nicht am Satzanfang: "Möchten Sie ...?", "..., oder wollen Sie ...?"). */
const ASK_FORMAL = /[\p{L}\p{N},]\s+(?:Sie|Ihnen|Ihre?[mnrs]?)(?![\p{L}])/u
/**
 * Echte Rueckfrage an den Benutzer: der letzte Satz der Antwort endet mit "?" und richtet sich an den Benutzer (du/Sie, "soll ich",
 * "welche ... oder ..."). Rhetorische Fragen mitten im Arbeitstext ("Was ist die Ursache? Ich prüfe ...") zaehlen nicht.
 */
export function isUserQuestion(content: string): boolean {
  const lines = content.replace(/```[\s\S]*?```/g, ' ').split('\n').map((l) => l.replace(/[*_`>]+/g, '').trim()).filter(Boolean)
  const last = lines[lines.length - 1] ?? ''
  if (!/\?[\s)"“”'»\p{Extended_Pictographic}️]*$/u.test(last)) return false
  // letzter Satz (ab dem vorigen Satzende)
  const sentence = last.split(/(?<=[.!:])\s+/).pop() ?? last
  return ASK_WORDS.test(sentence) || ASK_FORMAL.test(sentence)
}
/** Kuendigt die Antwort weitere Arbeit an ("Ich schaue mir das an", "Als Nächstes …")? Dann ist sie kein Ende. */
const ANNOUNCES = /(?:^|[^\p{L}])(?:ich (?:werde|schaue|sehe|pr(?:ü|ue)fe|lese|suche|beginne|starte|mache|passe|(?:ä|ae)ndere|baue|erstelle|behebe|lege|teste|beende|f(?:ü|ue)hre|k(?:ü|ue)mmere)|schau(?:e)? ich|(?:ä|ae)ndere ich|als n(?:ä|ae)chstes|zuerst|im n(?:ä|ae)chsten schritt|let me|i(?:'|’)?ll|i will|next,? i)(?![\p{L}])/iu
/** Welle 85: offene Punkte der eigenen Liste - einmal je Auftrag als Tatsache; danach gilt die Entscheidung des Modells. */
export function openTodoNote(items: string[]): string {
  return `${HARNESS_TODO_PREFIX}: In deiner Liste noch offen: ${items.join('; ')}. Sind sie erledigt, hake sie ab; bleiben sie offen, sag es dem Benutzer.`
}
/** Hinweis bei unvollstaendigem/unlesbarem Tool-Aufruf (Text-Fallback oder abgeschnittene JSON-Argumente). */
export function toolCallIssueNote(what: string): string {
  return `${HARNESS_TOOLCALL_PREFIX}: ${what} Rufe das Tool erneut vollständig auf. Große Dateien in Teilen schreiben: erst write_file mit dem Anfang, dann weitere Teile mit edit_file anhängen.`
}
/** Welle 17: rote Kompilier-Stelle beim Abschluss (geaenderte Datei inkl. einbindender Dateien, oder der Abschluss-Build). */
export interface CompileRedItem { label: string; brief: string; flags?: string }
/** Welle 17: Harness-Ablehnung beim Abschluss, solange eine geaenderte Datei nicht kompiliert (gekuerzte Meldung je Stelle). */
export function compileRejectNote(items: CompileRedItem[], n: number, max = SYNTAX_MAX_REJECTIONS): string {
  const list = items.map((x) => `- ${x.label}`).join('\n')
  const body = items.slice(0, 3).map((x) => `### ${x.label}\n${x.brief.slice(0, 2500)}`).join('\n\n')
  return `${HARNESS_COMPILE_PREFIX}: Abschluss nicht akzeptiert (${n}/${max}) – diese Stellen kompilieren noch nicht:\n${list}\n\n${body}\n\nBehebe die Fehler jetzt mit edit_file (nächster Tool-Call im selben Schritt).`
}
/** Gegenpruefung F1: "geprüft mit -std=c++20 (aus CMakeLists.txt)" - verschiedene Flags der roten Stellen, leer ohne C/C++. */
export function compileFlagsNote(items: CompileRedItem[]): string {
  const f = [...new Set(items.map((x) => x.flags).filter((x): x is string => !!x))]
  return f.length ? `geprüft mit ${f.join(' bzw. ')}` : ''
}
/** Welle 13c: Endgrund (sichtbar als Assistant-Nachricht, Toast je Grund). */
export function runEndText(reason: RunEndReason, detail = ''): string {
  const d = detail ? ` ${detail}` : ''
  switch (reason) {
    case 'round_limit': return `Das Rundenlimit ist erreicht${d} – die Aufgabe ist noch nicht fertig.`
    case 'token_limit': return `Die Antwort des Modells wurde mehrfach am Token-Limit abgeschnitten${d}. Tipp: „Längste Antwort“ erhöhen (Einstellungen → Modell) oder die Aufgabe kleiner schneiden.`
    case 'verify_red': return `Die Prüfung ist nach mehreren Abschlussversuchen weiter nicht grün${d}.`
    case 'guard': return `Der Test-Wächter hat den Abschluss mehrfach abgelehnt${d}.`
    case 'open_todos': return `Punkte der Todo-Liste sind noch offen${d}.`
    case 'no_answer': return `Das Modell hat keine verwertbare Antwort geliefert${d}.`
    case 'tools_refused': return `Ein eigenes Stichwort sperrt Werkzeuge für diesen Auftrag; das Modell wollte trotzdem welche benutzen${d}.`
    case 'stage_failed': return `Eine Etappe wurde nicht abgeschlossen${d}.`
    case 'compile_red': return `⚠ Kompilierfehler ungelöst${d} – der Code baut so nicht. Forge hat den Abschluss ${SYNTAX_MAX_REJECTIONS}× abgelehnt.`
    case 'loop': return detail === WIEDERHOLUNG_ENDE ? detail : `Schleife erkannt${d}: Das Modell hat ${LOOP_STOP_AT}× fast denselben fehlgeschlagenen Schritt ohne Fortschritt ausgeführt – Forge hat den Auftrag angehalten.`
  }
}
/** Befehle mit Wirkung auf DIESEN Auftrag (eigenes Stichwort „nur lesen“, „Prüfbefehl: …“). Welle 72: sie wirken nur zur Laufzeit
 *  (Tool-Sperre, Pruefbefehl) und stehen als Hinweis an der Nachricht - der Prompt-Anfang bleibt unberuehrt. */
export function runDirectiveOpts<T extends Pick<RunOptions, 'mode' | 'verifyCommand'>>(opts: T, d: { readOnly?: boolean; verifyCommand?: string }): T {
  return { ...opts, mode: d.readOnly ? 'plan' : opts.mode, verifyCommand: d.verifyCommand ?? opts.verifyCommand }
}
/** Welle 18b: Prewarm eines leeren Chats - feste kurze Nutzer-Nachricht, sonst wirft die Jinja-Vorlage "No user query found in
 *  messages" (HTTP 500). Das Praefix bis zum Ende der Tools bleibt identisch zum naechsten echten Request. */
export const PREWARM_PLACEHOLDER = 'Hallo'
/**
 * Urspruengliche Aufgabe beim Knopf „Weitermachen“: letzte echte Nutzer-Nachricht im Verlauf, die selbst keine Fortsetzung ist (Merkmal
 * `fortsetzt` an der Nachricht, Welle 85: kein Wortvergleich mehr - ein getipptes „weiter“ ist eine normale Nachricht). Leer = keine gefunden.
 */
export function originalTaskFrom(messages: readonly ChatMessage[]): string {
  const i = originalTaskIndex(messages)
  if (i < 0) return ''
  const t = auftragVon(messages[i])
  // Pruefung Welle 14: "Umsetzen" - die eigentliche Aufgabe sind die Schritte des Plans (sonst saehen Kritiker und Etappen bei
  // "weiter" nur "Setze die Schritte oben um.")
  const plan = todosFromPlanNote(messages[i].content)
  return plan ? `${t}\n\nSchritte des Plans:\n${plan.map((x) => `- ${x.title}`).join('\n')}` : t
}
/** Index der urspruenglichen Aufgabe (siehe originalTaskFrom); -1 = keine. */
function originalTaskIndex(messages: readonly ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'user' || m.content.startsWith('[')) continue
    // Welle 14: Nachricht waehrend des Laufs (Steuern) ist keine eigene Aufgabe
    if (isSteerMessage(m.content)) continue
    if (!taskTextOf(m.content)) continue
    if (m.fortsetzt) continue // Knopf „Weitermachen“/„Anders versuchen“ setzt fort, ist keine eigene Aufgabe
    return i
  }
  return -1
}
/**
 * Pruefung Welle 13c: offene Todo-Liste der urspruenglichen Aufgabe bei "weiter" - letzter erfolgreicher Aufruf set_tasks mit
 * todo=true seit der urspruenglichen Aufgabe (auch ueber mehrere "weiter" hinweg). Sonst galt die Liste nach "weiter" nicht mehr und
 * ein "## Fertig" mit offenen Punkten wurde angenommen. null = keine Liste bzw. alle Punkte erledigt.
 */
export function resumedTodoList(messages: readonly ChatMessage[]): RunTask[] | null {
  const from = originalTaskIndex(messages)
  if (from < 0) return null
  for (let i = messages.length - 1; i > from; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' || !m.toolCalls?.length) continue
    for (let k = m.toolCalls.length - 1; k >= 0; k--) {
      const c = m.toolCalls[k]
      if (c.name !== TASKS_TOOL || !isTodoFlag(c.arguments?.todo)) continue
      const res = messages.slice(i + 1).find((x) => x.role === 'tool' && x.toolCallId === c.id)
      if (!res || res.ok === false) continue
      const t = parseTasks(c.arguments.tasks, true)
      if (typeof t === 'string') continue
      return openTaskTitles(t).length ? t : null
    }
  }
  // Welle 14: "Plan umsetzen" ohne eigenes set_tasks - die Todo-Liste aus dem Plan-Hinweis der Aufgabe gilt weiter
  return todosFromPlanNote(messages[from].content)
}
/** Welle 14: Nutzer-Nachricht, die waehrend eines Laufs eingespeist wurde (Steuern)? */
export function isSteerMessage(content: string): boolean {
  return content.includes(`\n\n${HARNESS_STEER_PREFIX}`)
}
/** Welle 14/63: Nutzer-Nachricht fuer eine Steuer-Nachricht (Text + unsichtbarer Harness-Hinweis + Anhaenge). */
export function steerMessage(s: SteerMessage, resumeHint?: string, zwischen?: 'antwort' | 'mehr' | 'start'): ChatMessage {
  const names = (s.attachments ?? []).filter((a) => !a.image).map((a) => a.name)
  const images = imagesOf(s.attachments)
  const raw = s.text.trim()
  const baseNote = zwischen && zwischen !== 'start' // Welle 84: gleich beantworten, dann weiterarbeiten ('start': es lief noch keine Runde)
    ? zwischen === 'mehr' ? HARNESS_ZWISCHEN_MEHR : `${HARNESS_ZWISCHEN_NOTE}${resumeHint ? `\n(Letzter Schritt: ${resumeHint})` : ''}`
    : HARNESS_STEER_NOTE // Welle 85: ein Satz für alles - ob es eine Frage ist, entscheidet das Modell
  return msg('user', userInputWithAttachments(`${raw}\n\n${baseNote}`, s.attachments ?? []), { ...(names.length ? { attachments: names } : {}), ...(images.length ? { images } : {}), ...(zitateGueltig(raw, s.zitate) ? { zitate: s.zitate } : {}), ...(zwischen ? { steerId: s.id } : {}) })
}
/** Welle 31: Bild-Anhaenge (gespeichert unter <data>/attachments) als ChatMessage.images. */
export function imagesOf(attachments: Attachment[] = []): ChatImage[] {
  return attachments.flatMap((a) => (a.image ? [a.image] : []))
}
/** Schluessel fuer den reread-Waechter: Tool-Name + Argumente (Schluessel sortiert, damit die Reihenfolge egal ist). */
export function readKey(name: string, args: Record<string, unknown>): string {
  const sorted = Object.keys(args)
    .sort()
    .reduce<Record<string, unknown>>((o, k) => ((o[k] = args[k]), o), {})
  return `${name} ${JSON.stringify(sorted)}`
}
/** Tool-Ausgabe durch Kompression verkuerzt (dropToolOutputs: "[Ausgabe entfernt", Umriss: "[Ausgabe gekürzt")? */
export function isShortenedToolOutput(content: string): boolean {
  return content.startsWith('[Ausgabe entfernt') || content.startsWith(OUTLINE_PREFIX) || content.startsWith(SKILL_GELADEN_PREFIX)
}
const READ_TOOL_SET = new Set<string>(READ_TOOLS)

/** Welle 13b: Einlese-Fortschritt als wait_progress-Event, gedrosselt (erste Meldung, dann je vollem Prozent hoechstens alle
 *  PROGRESS_MIN_MS, das Ende immer). */
export const PROGRESS_MIN_MS = 250
export function progressEmitter(runId: string, emit: (e: RunEvent) => void, now: () => number = Date.now): (p: PromptProgress) => void {
  let lastAt = -Infinity
  let lastPct = -1
  return (p) => {
    const pct = Math.floor((p.processed / Math.max(1, p.total)) * 100)
    const done = p.processed >= p.total
    const t = now()
    if (!done && (pct === lastPct || t - lastAt < PROGRESS_MIN_MS)) return
    if (done && lastPct === 100) return
    lastAt = t
    lastPct = done ? 100 : pct
    emit({ type: 'wait_progress', runId, phase: 'prompt', processed: p.processed, total: p.total, cache: p.cache })
  }
}

/** Welle 72: selten und tief komprimieren - jede Kompression aendert den Verlauf vorne, das Modell liest ihn danach neu ein. Ziel: hoechstens
 *  45 % der Schwelle in EINEM Schritt; davon bleiben die juengsten Tool-Runden bis COMPRESS_KEEP_SHARE der Schwelle ganz. Bleibt es auch
 *  danach ueber COMPRESS_SUMMARIZE_ABOVE und liegt das am aelteren Verlauf (mindestens COMPRESS_OLD_SHARE der Schwelle: lange Texte
 *  statt Tool-Ausgaben), wird zusammengefasst - sonst kaeme gleich die naechste. */
export const COMPRESS_TARGET_FACTOR = 0.45
export const COMPRESS_KEEP_SHARE = 0.12
/** Welle 91: so viele gescheiterte Zusammenfassungen je Lauf, danach kuerzt Forge nur noch ohne Modell. */
export const ZUSAMMENFASSUNG_MAX_FEHL = 2
export const COMPRESS_SUMMARIZE_ABOVE = 0.7
export const COMPRESS_OLD_SHARE = 0.25
/** Welle 30 Punkt 3: Vorarbeit ab dieser Dauer steht in der Wartezeile (mit Grund). */
export const PREP_SLOW_MS = 2000
/** Welle 30 Punkt 6: Etappenwechsel ab diesem Anteil der Kompressionsschwelle -> einmal komprimieren (sonst nur an der Schwelle). */
export const STAGE_COMPRESS_NEAR = 0.85
/** Welle 27 Punkt 15: Huckepack-Kompression ab so vielen Tokens (darunter lohnt das Kuerzen nicht) und ihr Ziel. */
export const PIGGYBACK_MIN_TOKENS = 25000
export const PIGGYBACK_TARGET_TOKENS = 15000
/** Schluessel der gespeicherten Nachrichten, die eine Request-Nachricht darstellt (zusammengefasster Fix-Lauf: mehrere). */
export function coverKeys(m: ChatMessage): string[] {
  return (m as CoveringMessage).covers ?? [messageKey(m)]
}
const FIX_COLLAPSE_MAX = 3000
const clipText = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)} …` : t)
/** Ueberschrift des zusammengefassten Fix-Lauf-Ergebnisses im Verlauf spaeterer Laeufe. */
export const FIX_RESULT_HEADING = '[Ergebnis des Fix-Laufs]'
/**
 * Welle 27 Punkt 1: Nachrichten eines Fix-Laufs (fixRun) im Verlauf spaeterer Laeufe als Auftrag + Ergebnis (zwei Nachrichten).
 * Deterministisch (gleiche Eingabe -> byte-gleiche Ausgabe), nur hinten angehaengt - der Hauptverlauf vorne bleibt unberuehrt.
 */
export function collapseFixRuns(messages: readonly ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  for (let i = 0; i < messages.length; ) {
    const id = messages[i].fixRun
    if (!id) {
      out.push(messages[i])
      i++
      continue
    }
    let j = i
    while (j < messages.length && messages[j].fixRun === id) j++
    const group = messages.slice(i, j)
    const task = group.find((m) => m.role === 'user')
    const final = [...group].reverse().find((m) => m.role === 'assistant' && !m.toolCalls?.length && m.content.trim())
    const keys = group.map(messageKey)
    const user: CoveringMessage = { role: 'user', content: clipText(taskTextOf(task?.content ?? 'Fix-Lauf des Prüfers'), FIX_COLLAPSE_MAX), createdAt: group[0].createdAt, covers: keys.slice(0, 1) }
    const result: CoveringMessage = { role: 'assistant', content: `${FIX_RESULT_HEADING}\n${clipText(final?.content.trim() ?? 'Der Fix-Lauf endete ohne Abschlussmeldung.', FIX_COLLAPSE_MAX)}`, createdAt: group[group.length - 1].createdAt, covers: keys.slice(1) }
    out.push(user, result)
    i = j
  }
  return out
}
const VIEW_LIMIT = 20
/** Map mit hoechstens VIEW_LIMIT Eintraegen (aelteste fliegen raus). */
function capSet<V>(m: Map<string, V>, k: string, v: V): void {
  m.delete(k)
  m.set(k, v)
  while (m.size > VIEW_LIMIT) m.delete(m.keys().next().value as string)
}

interface LoopResult {
  status: 'success' | 'incomplete' | 'stages'
  finalMessage: string
  verifyGreen: boolean
  tasks?: RunTask[]
  // Welle 13c: Endgrund bei incomplete (sichtbar + Toast), Aenderung in dieser Schleife (Etappe gilt nur mit Aenderung als
  // erledigt), Denkstufe am Ende (fuer "weiter"/Fragen im naechsten Lauf)
  reason?: RunEndReason
  reasonDetail?: string
  changed?: boolean
  level?: Difficulty
}
/** Welle 13c: Tool-Argumente, die der Client nicht als JSON lesen konnte ({ _raw: '...' }, z. B. am Token-Limit abgeschnitten). */
export function isRawArgs(args: Record<string, unknown> | undefined): boolean {
  return !!args && typeof args._raw === 'string' && Object.keys(args).length === 1
}

interface RunState {
  /** Welle 92: einmal am Ende des Auftrags (Stand der Tests fuer den naechsten Auftrag merken). */
  vorherMerken?: () => void
  controller: AbortController
  aborted: boolean
  // Welle 14: Hintergrund-Prozesse dieses Laufs (beim Laufende beendet)
  background: BackgroundRegistry
  // Welle 47 "Jetzt senden": Abbruch NUR der laufenden Modellanfrage (nicht des Laufs); interruptWanted = eine wartende Steuer-
  // Nachricht soll sofort hinein (gilt bis zum naechsten Einspeisen; laeuft gerade ein Tool, wird direkt danach eingespeist)
  round: AbortController | null
  interruptWanted: boolean
  /** Welle 84: eine Nachricht wartet; ab bis darf die Modellanfrage unterbrochen werden (davor koennte noch eine kommen). null = nichts bestellt. */
  ruf: { seit: number; bis: number } | null
  /** Welle 84: Wuensche des Benutzers von zwischendurch; vorlaeufig = in einer Abschlussmeldung genannt, die noch nicht angenommen ist. */
  wuensche: (Wunsch & { vorlaeufig?: WunschStand })[]
  // Welle 60/72: Lauf-Roentgen (Zeiten, jede Modellanfrage mit Einlese-Grund) - geht mit JEDEM Laufende hinaus, auch Stopp und Fehler
  telemetry: RunTelemetryTracker
  /** Welle 72: was der Lauf ueber die gerade laufende Hauptanfrage weiss (Kompression, Modell kalt, Verlauf vor dem Lauf). */
  sending: { hint?: CacheHint; modelCold?: string; historyCount?: number }
  /** Welle 72: Abbruch NUR des Lernens nach dem gemeldeten Laufende (stopLearning - ein neuer Auftrag wartet). */
  learning?: AbortController
  /** Welle 74: die versteckte Titel-Nachfrage laeuft noch - ein neuer Auftrag wartet hoechstens TITEL_WEICHEN_MS auf sie (stopLearning). */
  naming?: AbortController
  /** Welle 72: Laufende schon gemeldet - ein Abbruch waehrend des Lernens danach meldet nichts mehr. */
  ended?: boolean
  /** Welle 72: Messwerte, wie sie mit dem Laufende hinausgingen (Anfragen danach reicht 'telemetry' nach). */
  reported?: RunTelemetry
  late?: boolean
}

export function normalizeVerifyOutput(out: string): string {
  return out
    .replace(/\d+(\.\d+)?\s*(ms|s|sec|sekunden|seconds)\b/gi, 'T')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, 'T')
    .replace(/[A-Za-z]:[\\/][^\s:'"()]+/g, 'P')
    .replace(/(\.{0,2}\/)?[\w.-]+(\/[\w.-]+)+/g, 'P')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
}

export function hashVerifyOutput(out: string): string {
  return createHash('sha256').update(normalizeVerifyOutput(out)).digest('hex').slice(0, 16)
}

function msg(role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  const m: ChatMessage = { role, content, createdAt: Date.now(), ...extra }
  m.tokens = estimateMessageTokens(m)
  return m
}

// Welle 6 (CORE-C): Sprache fuer den Code-Block eines Anhangs, nach Dateiendung (leer = ohne Angabe).
const ATTACHMENT_LANGS: Record<string, string> = {
  h: 'c', c: 'c', hpp: 'cpp', hh: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', ts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx',
  py: 'python', rs: 'rust', go: 'go', java: 'java', cs: 'csharp', kt: 'kotlin', swift: 'swift', rb: 'ruby', php: 'php', lua: 'lua',
  sh: 'bash', bash: 'bash', ps1: 'powershell', bat: 'bat', cmd: 'bat', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml',
  html: 'html', css: 'css', scss: 'scss', sql: 'sql', md: 'markdown', txt: 'text', csv: 'csv', ini: 'ini', cmake: 'cmake', glsl: 'glsl', hlsl: 'hlsl'
}
export function attachmentLang(name: string): string {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  return ATTACHMENT_LANGS[ext] ?? ''
}
/** Haengt die Referenzdateien an die Nutzer-Eingabe: "[Anhang: name]" + Code-Block; der Verlauf speichert den vollen Text. */
export function userInputWithAttachments(userInput: string, attachments: Attachment[] = []): string {
  return attachments.reduce((t, a) => {
    if (a.image) return t // Welle 31: Bilder gehen als ChatMessage.images ans Modell (image_url), nicht als Text
    const fence = attachmentFence(a.content)
    return `${t}\n\n[Anhang: ${a.name}]${a.truncated ? ` (gekürzt auf ${a.content.length} Zeichen)` : ''}\n${fence}${attachmentLang(a.name)}\n${a.content}\n${fence}`
  }, userInput)
}
/** Code-Zaun, der laenger ist als jede Backtick-Folge im Inhalt (z. B. Markdown-Doku mit eigenen ```-Bloecken). */
export function attachmentFence(content: string): string {
  let longest = 0
  for (const m of content.matchAll(/`{3,}/g)) longest = Math.max(longest, m[0].length)
  return '`'.repeat(Math.max(3, longest + 1))
}

/** Absoluter Zielpfad eines write_file/edit_file-Aufrufs, null wenn ausserhalb des Projekts (das Tool meldet den Fehler). */
function fileTarget(cwd: Wurzel, p: unknown): string | null {
  try {
    return resolveInCwd(cwd, String(p ?? ''))
  } catch {
    return null
  }
}

/** Welle 14 Teil 2: Tools, deren path-Argument einen Unterordner "betritt" (dessen FORGE.md wird eingeblendet). */
const SUBRULE_TOOLS = new Set(['read_file', 'write_file', 'edit_file', 'multi_edit', 'list_files', 'outline', 'grep'])

/** Zielt ein Schreibaufruf auf forge.json im Projektordner? */
function isForgeJson(orte: Wurzel, cwd: string, p: unknown): boolean {
  if (typeof p !== 'string' || !p.trim()) return false
  const abs = echterOrt(orte, p)
  return !!abs && normPathForCompare(abs) === normPathForCompare(echterOrt(cwd, 'forge.json') ?? '')
}

/** Ungueltiger write_file-Inhalt fuer forge.json -> Fehlertext mit exaktem Format; null = gueltig. */
function forgeJsonError(content: unknown): string | null {
  const c = checkForgeJsonText(typeof content === 'string' ? content : '', { requireVerify: true })
  return c.ok ? null : c.error
}
/** Welle 43: forge.json des Modells mit NUR "verify" -> statt der Berechtigungskarte dieselbe Karte wie propose_verify. */
function forgeJsonOnlyVerify(content: unknown): string | null {
  const c = checkForgeJsonText(typeof content === 'string' ? content : '', { requireVerify: true })
  return c.ok && Object.keys(c.config).every((k) => k === 'verify') ? c.config.verify?.trim() || null : null
}
function forgeJsonVerify(content: unknown): string | null {
  const c = checkForgeJsonText(typeof content === 'string' ? content : '', { requireVerify: true })
  return c.ok ? c.config.verify ?? null : null
}

export class ForgeAgent implements AgentCore {
  private runs = new Map<string, RunState>()
  // Welle 72: eingefrorener Prompt-Anfang je Sitzung, solange der Host keinen gespeicherten mitgibt (RunOptions.promptStart)
  private promptStarts = new Map<string, PromptStart>()
  // komprimierter Verlauf des letzten Laufs je Sitzung
  private compressedViews = new Map<string, CompressedView>()
  // Welle 43: Sitzungen, die den Hinweis „Kein Prüfbefehl festgelegt“ schon bekommen haben (hoechstens einmal je Sitzung)
  private noVerifyNoted = new Set<string>()
  private viewStore: CompressedViewStore | null = null
  // Kalibrierung (echte Prompt-Tokens / Schaetzung) je Sitzung: sonst startet jeder Lauf mit Faktor 1 und eine ueberschaetzende
  // Schaetzung loest gleich beim ersten Request der naechsten Nachricht eine unnoetige Kompression aus (= kompletter Neuaufbau).
  private calibrations = new Map<string, number>()
  // Sitzungen, deren letzter Lauf in Etappen (bzw. Welle 27: als Fix-Lauf mit frischem Kontext) endete: der naechste Lauf sendet
  // wieder den vollen Verlauf (gewollter Neuaufbau).
  private afterStages = new Map<string, CacheHint>()
  // Welle 91: je Sitzung - wie viele Runden in Folge der Server ohne erkennbaren Grund fast nichts wiederverwendet hat (und wann zuletzt)
  private serverFehler = new Map<string, { folge: number; at: number; gemeldet?: boolean }>()
  // Welle 13c: Denkstufe des letzten Laufs je Sitzung ("weiter"/Fragen uebernehmen sie; nach Neustart aus dem Verlauf gelesen)

  /** Welle 39 Punkt 3: komprimierte Staende dauerhaft halten (nach einem Neustart dasselbe Praefix wie vorher). */
  setViewStore(store: CompressedViewStore | null): void {
    this.viewStore = store
  }

  /** Komprimierter Stand: Speicher, sonst (nach einem Neustart) aus dem dauerhaften Speicher. */
  private viewOf(sessionId: string): CompressedView | undefined {
    let v = this.compressedViews.get(sessionId)
    if (!v && this.viewStore) {
      try { v = this.viewStore.load(sessionId) } catch { v = undefined }
      if (v) capSet(this.compressedViews, sessionId, v)
    }
    return v
  }

  private putView(sessionId: string, view: CompressedView): void {
    capSet(this.compressedViews, sessionId, view)
    try { this.viewStore?.save(sessionId, view) } catch { /* nur Komfort */ }
  }

  abort(runId: string): void {
    const r = this.runs.get(runId)
    if (!r) return
    r.aborted = true
    r.controller.abort()
  }

  /**
   * Welle 47 "Jetzt senden": die laufende Modellanfrage (Streaming) dieses Laufs unterbrechen, damit eine wartende Steuer-Nachricht
   * sofort eingespeist wird. Der Lauf selbst laeuft weiter (kein Abbruch, kein done). Laeuft gerade ein Tool (oder eine andere
   * Vorbereitung), wird nichts abgebrochen - die Nachricht geht direkt danach, vor der naechsten Modellanfrage, hinein.
   * false = Lauf unbekannt bzw. schon gestoppt.
   */
  interrupt(runId: string): boolean {
    const r = this.runs.get(runId)
    if (!r || r.aborted) return false
    r.interruptWanted = true
    r.round?.abort()
    return true
  }

  /**
   * Welle 84 „Zwischendurch antworten“: eine Nachricht des Benutzers wartet. Unterbrochen wird nicht hier, sondern beim naechsten Stueck Text,
   * das vom Modell kommt - nur dann steht fest, dass es gerade nachdenkt oder Zwischentext schreibt (core/zwischen.ts rundenphase).
   */
  zwischenruf(runId: string): void {
    const r = this.runs.get(runId)
    if (!r || r.aborted) return
    const jetzt = Date.now()
    const seit = r.ruf?.seit ?? jetzt
    r.ruf = { seit, bis: Math.min(jetzt + ZWISCHEN_SAMMELN_MS, seit + ZWISCHEN_SAMMELN_MAX_MS) }
  }

  async listModels(model: ModelConfig): Promise<string[]> {
    return llmListModels(model)
  }

  async probeContextWindow(model: ModelConfig): Promise<number> {
    return llmProbe(model)
  }

  async compress(messages: ChatMessage[], model: ModelConfig, method: CompressMethod): Promise<ChatMessage[]> {
    return method === 'drop_tool_outputs' ? dropToolOutputs(messages) : summarize(messages, model)
  }

  /**
   * Welle 72: Knopf "Zusammenfassen" - wie die automatische Kompression als Fortsetzung des Chats (gleiches Praefix: System + Tools +
   * Verlauf, nur die Anweisung ist neu). Nur, wenn der Platz den Verlauf wirklich haelt und er noch ins Fenster passt; sonst waere der
   * ganze Verlauf neu einzulesen - dann der bisherige eigene Prompt (gekuerzter Verlauf). opts = dieselben Lauf-Optionen wie beim Vorwaermen.
   * Welle 87: zusammengefasst wird, was das Modell zuletzt bekam (sentHistory - ein frueherer Stand bleibt die Grundlage); das Ergebnis
   * ist nur fuer setView gedacht, der gespeicherte Chat bleibt. fokus = Wunsch aus „/komprimieren <Text>“.
   */
  async compressChat(opts: RunOptions, signal?: AbortSignal, fokus?: string): Promise<ChatMessage[]> {
    let conversation: { prefix: ChatMessage[]; tools?: object[] } | undefined
    const history = this.sentHistory(opts)
    try {
      const { system, openAiTools } = await this.prefixParts(opts)
      const prefix = [system, ...history]
      const segs = requestSegments({ model: opts.model, messages: prefix, tools: openAiTools })
      const total = totalTokens(segs)
      const win = opts.model.contextWindow || opts.rememberedContextWindow || 0
      if ((slotReuse(lastOnSlot(slotKey(opts.model)), segs) ?? 0) >= total * 0.8 && (!win || total < win * 0.9)) conversation = { prefix, tools: openAiTools }
    } catch { /* eigener Prompt */ }
    return summarize(history, opts.model, signal, { ...(conversation ? { conversation } : {}), ...(fokus ? { fokus } : {}) })
  }

  /** Welle 87: der Verlauf, wie ihn das Modell hinter dem Systemprompt bekommt (gekuerzter Stand, falls er noch zum Chat passt). */
  sentHistory(o: Pick<RunOptions, 'sessionId' | 'messages'>): ChatMessage[] {
    return this.historyFor(o).history
  }

  /**
   * Welle 87: Stand nur fuers Modell setzen (Knopf „Zusammenfassen“ / „Alte Ausgaben entfernen“) - derselbe Weg wie die Automatik.
   * covered = die gespeicherten Nachrichten, die replacement darstellt. Passen ihre Schluessel spaeter nicht mehr (Chat gekuerzt oder
   * zurueckgespult), wird der Stand nicht benutzt (historyFor) - der gespeicherte Chat selbst wird hier nie angefasst.
   */
  setView(sessionId: string, covered: readonly ChatMessage[], replacement: ChatMessage[]): void {
    this.putView(sessionId, { covered: covered.map(messageKey), replacement })
  }

  /**
   * Welle 72: Lernen nach dem gemeldeten Laufende abbrechen (ein neuer Auftrag wartet). Der Lauf selbst ist schon fertig. Welle 74: eine
   * laufende Titel-Nachfrage darf ihre Sekunde zu Ende bringen; haengt der Server, faellt sie nach TITEL_WEICHEN_MS weg.
   */
  stopLearning(runId: string): void {
    const s = this.runs.get(runId)
    s?.learning?.abort()
    if (s?.naming) nachfrageBeenden(s.naming)
  }

  async startRun(opts: RunOptions, onEvent: (e: RunEvent) => void): Promise<void> {
    const state: RunState = { controller: new AbortController(), aborted: false, background: opts.background ?? new BackgroundRegistry(), round: null, interruptWanted: false, ruf: null, wuensche: [], telemetry: new RunTelemetryTracker(), sending: {} }
    this.runs.set(opts.runId, state)
    const runId = opts.runId
    // Welle 14: Hintergrund-Prozesse vor dem Laufende beenden (Fertig, unvollstaendig, Abbruch, Fehler) und sichtbar melden
    const stopBackground = (): void => {
      const stopped = opts.background ? opts.background.runEnded(state.aborted) : state.background.dispose() // Welle 87: Stopp beendet auch Umgezogenes
      if (stopped.length) onEvent({ type: 'error', runId, message: `Hintergrund-Prozesse am Auftragsende beendet: ${stopped.map((x) => `${x.id} (${x.command})`).join(', ')}`, fatal: false, hinweis: true })
    }
    // Welle 86: letzte Antwort mit Werkzeug-Aufrufen samt den Ergebnissen dahinter - fuer das Nachtragen bei Stopp oder Fehler
    let runde: ChatMessage[] = []
    const emit = (e: RunEvent): void => {
      if (e.type === 'message') {
        if (e.message.role !== 'tool') runde = e.message.toolCalls?.length ? [e.message] : []
        else if (runde.length) runde.push(e.message)
      }
      if (e.type === 'done' || (e.type === 'error' && e.fatal)) {
        state.vorherMerken?.() // Welle 92: dem naechsten Auftrag sagen, wie die Tests jetzt stehen
        // Welle 84: Auftrag zu Ende - was das Modell dazu nicht gesagt hat, bleibt neutral („Kam dazu“), nie „Erledigt“
        for (const w of state.wuensche) if (w.stand === 'offen') { w.stand = 'dazu'; onEvent({ type: 'wunsch', runId, id: w.id, text: w.text, stand: 'dazu' }) }
        stopBackground()
        state.ended = true
        state.reported = state.telemetry.finish()
        e = { ...e, telemetry: state.reported, zahlen: state.telemetry.zahlenStand() } // Welle 88: Zaehler nur hier, nie in den Zwischenstaenden
      }
      onEvent(e)
    }
    // Welle 72: jede Modellanfrage dieses Laufs verbuchen - auch die Nebenaufrufe (Kritiker, Lernen, Zusammenfassung)
    const mainTag = opts.cacheTag ?? `main:${opts.sessionId}`
    const onRequest = (r: SentRequest): void => {
      const main = r.tag === mainTag
      const prevOwn = main ? r.prevOwn : lastForTag(r.server, mainTag)
      state.telemetry.recordRequest(describeRequest({ mainTag, tag: r.tag, cur: r.segments, prevSlot: r.prevSlot, timings: r.timings, firstTokenMs: r.firstTokenMs, aborted: r.aborted, ...(prevOwn ? { prevOwn } : {}), ...(main ? state.sending : {}) }))
      if (state.ended) state.late = true
    }
    try {
      await requestScope.run(onRequest, () => this.loop(opts, state, emit))
    } catch (e) {
      // Welle 86: Stopp oder Fehler mitten in einer Runde - jeder Aufruf ohne Ergebnis bekommt hinten eine Werkzeug-Nachricht
      // (core/offene-aufrufe.ts), damit der Verlauf fuer den naechsten Auftrag vollstaendig ist. Nur angehaengt, nie davor.
      if (!state.ended) for (const m of offeneAufrufeNachtragen(runde)) emit({ type: 'message', runId, message: m })
      if (state.ended) {
        // Welle 72: Fehler/Abbruch erst beim Lernen nach dem Laufende - der Auftrag ist schon fertig gemeldet
      } else if (state.aborted) {
        emit({ type: 'done', runId, status: 'aborted', finalMessage: '', verifyGreen: false })
      } else if (contextOverflowInfo(e)) {
        // Gegenpruefung F11: Kontext-Ueberlauf auch nach Kompression und Neuversuch - Endgrund mit "Weiter" (das echte n_ctx ist gemerkt)
        emit({ type: 'error', runId, message: 'Der Verlauf ist auch nach dem Komprimieren zu groß für das Kontextfenster des Modell-Servers. Mit „Weitermachen“ setzt Forge mit stärker gekürztem Verlauf fort – oder starte einen neuen Chat.', detail: (e as Error).message, fatal: true, canContinue: true })
      } else if (isContinuableLlmError(e)) {
        // Welle 13b: Verbindung/Server - sichtbare Meldung mit "Weiter" (der Verlauf bis hierher ist gespeichert)
        // Pruefung 13b: "Neuversuche gescheitert" nur, wenn die Fehlerart ueberhaupt neu versucht wird (nicht z. B. bei einem
        // Fehler-Chunk "Kontext zu gross" des Servers)
        const why = promptWasIngested(e)
          ? ' Der Kontext war schon eingelesen – Forge versucht es darum nicht automatisch erneut.'
          : isRetryableLlmError(e) ? ' Auch die automatischen Neuversuche sind gescheitert.' : ''
        const w = fehlerInWorten((e as Error).message)
        emit({ type: 'error', runId, message: `${w.text}${why} Mit „Weitermachen“ setzt Forge die Aufgabe an dieser Stelle fort.`, ...(w.roh ? { detail: w.roh } : {}), fatal: true, canContinue: true })
      } else {
        const w = e instanceof LlmHttpError || e instanceof LlmStreamError ? fehlerInWorten(e.message) : { text: `Fehler: ${(e as Error).message}` }
        emit({ type: 'error', runId, message: w.text, ...(w.roh ? { detail: w.roh } : {}), fatal: true })
      }
    } finally {
      // Welle 72: gelernt wird erst nach dem Laufende - diese Anfragen gehoeren trotzdem in die Messwerte des Laufs
      if (state.late && state.reported) onEvent({ type: 'telemetry', runId, telemetry: { ...state.reported, ...nachgereicht(state.telemetry) } })
      if (opts.background) opts.background.runEnded(state.aborted)
      else state.background.dispose()
      // Welle 85: im Gedächtnis gelesene Einträge einmal als „benutzt“ sichern (Lesen selbst schreibt nichts auf die Platte)
      try { opts.memory?.sichern?.() } catch { /* Zähler ist nicht kritisch */ }
      this.runs.delete(runId)
    }
  }

  /**
   * Prompt-Anfang eines Laufs: Systemprompt + Tool-Liste. EINZIGE Quelle fuer run() und prewarm(). Welle 72: beim ersten Auftrag eines
   * Chats gebaut, danach nur noch wiederverwendet (PromptStart) - unabhaengig von Modus, Stichwoertern und Einstellungen. opts sind
   * die Optionen OHNE Stichwoerter dieses Auftrags. facts = aktueller Stand (fuer den Hinweis "[Harness] Neu: …").
   */
  private async prefixParts(opts: RunOptions): Promise<{ facts: PromptFacts; start: PromptStart; fresh: boolean; detected: ReturnType<typeof detectVerifyCommand> | null; system: ChatMessage; openAiTools: object[] }> {
    // Welle 27 Punkt 5: Systemprompt mit fester Form des Pruefbefehls (node --check/py_compile: ohne Dateiliste), echter Befehl zur Laufzeit
    const erkannt = opts.verifyCommand ? null : detectVerifyCommand(opts.cwd)
    // Welle 74: nichts eingetragen und nichts erkannt -> der Befehl, den Forge sich gemerkt hat
    const gemerkt = erkannt && !erkannt.command && opts.verifyChoice?.() !== 'none' ? opts.pruefbefehl?.gemerkt() : null
    const detected = gemerkt ? { command: gemerkt, source: 'gemerkt' as const } : erkannt
    // Welle 46c: Sandkasten = gleicher Schluessel, gleiche Regeldateien und gleicher Text wie das Projekt (von git ignorierte Dateien
    // fehlen im Worktree - das ist keine Aenderung, die man dem Modell melden duerfte)
    const cwd = opts.promptCwd ?? opts.cwd
    // Welle 43: „Ohne Prüfbefehl arbeiten“ (Entscheidung des Benutzers) -> eigener statischer Satz statt der Anleitung
    const verify = (detected && verifyPromptForm(detected.source)) ?? opts.verifyCommand ?? detected?.command ?? (opts.verifyChoice?.() === 'none' ? NO_VERIFY_CHOSEN_PROMPT : null)
    const rulesOn = opts.ruleFiles !== false
    const facts: PromptFacts = {
      verify,
      readBudget: opts.loopGuard !== false ? Math.max(0, Math.floor(opts.readBudget ?? DEFAULT_READ_BUDGET)) : 0,
      stages: opts.stages !== false,
      directStyle: opts.directStyle !== false,
      tools: { [MCP_TOOL]: !!opts.mcp?.hasEnabledServers(), [BROWSER_TOOL]: !!opts.browserCheck, [NOTES_TOOL]: opts.notes === true, [FIND_SYMBOL_TOOL]: opts.repoMap === true, lsp: !!opts.lsp },
      extras: [knowledgePromptBlock(opts), skillsPromptBlock(opts)].filter(Boolean).join('\n\n'),
      memory: opts.projectMemory !== false ? readProjectMemory(cwd) : '',
      globalRules: rulesOn ? opts.globalRules ?? '' : '',
      folders: opts.folders ? ordnerStand(opts.folders.list()) : '', // Welle 74: weitere Ordner (nur Name, Pfad, Recht)
      rules: rulesOn ? repoRuleFiles(cwd).map((r) => ({ ...r, readable: dirname(r.path) === resolvePath(cwd) })) : []
    }
    const key = `${process.platform}|${cwd}`
    // Leerer Chat: neu bauen. Hintergrund-Aufgabe (cacheTag): eigener leerer Verlauf, aber derselbe Anfang wie ihr Chat
    const saved = opts.freezePrompt === false || (!opts.messages.length && !opts.cacheTag) ? undefined : opts.promptStart ?? this.promptStarts.get(opts.sessionId)
    const reuse = saved?.v === 1 && saved.key === key && Array.isArray(saved.tools) && saved.tools.length > 0 && !!saved.system
    const start: PromptStart = reuse ? saved : {
      v: 1,
      key,
      system: buildSystemPrompt(cwd, verify, '', [facts.extras, ordnerBlock(facts.folders ?? '')].filter(Boolean).join('\n\n'), {
        stages: facts.stages, projectMemory: projectMemoryBlock(facts.memory),
        // Welle 14 Teil 2: Regel-Hierarchie - globale FORGE.md und CLAUDE.md/AGENTS.md in fester Reihenfolge
        globalRules: globalRulesBlock(facts.globalRules), repoRules: repoRulesBlock(facts.rules), directStyle: facts.directStyle, modelTitle: opts.modelTitle === true
      }),
      tools: toOpenAiTools(ALL_TOOLS),
      state: promptStateOf(facts)
    }
    return { facts, start, fresh: !reuse, detected, system: msg('system', start.system), openAiTools: start.tools }
  }

  /** Verlauf, wie er hinter dem Systemprompt gesendet wird (komprimierter Stand des letzten Laufs, falls noch passend). */
  private historyFor(opts: Pick<RunOptions, 'sessionId' | 'messages'>): { view: CompressedView | undefined; viewOk: boolean; history: ChatMessage[] } {
    const view = viewFor(this.viewOf(opts.sessionId), opts.messages) // Welle 87: auch, wenn nur das woertlich behaltene Ende fehlt
    const viewOk = !!view
    // Welle 27 Punkt 1: Fix-Laeufe des Pruefers nur als Auftrag + Ergebnis
    const history = viewOk ? [...view!.replacement, ...collapseFixRuns(opts.messages.slice(view!.covered.length))] : collapseFixRuns(opts.messages)
    return { view, viewOk, history }
  }

  /**
   * Kontext vorwaermen: schickt genau den Praefix des naechsten echten Requests (System + Tools + bisheriger Verlauf, gleiche
   * chat_template_kwargs ueber chatCompletion) mit max_tokens 1 und cache_prompt. Danach muss beim Senden nur die neue Nachricht
   * eingelesen werden. Abbrechbar ueber signal (llama.cpp hat nur einen Slot - ein echter Lauf hat Vorrang).
   */
  async prewarm(opts: RunOptions, signal?: AbortSignal, o: { onlyIfCold?: boolean; checkOnly?: boolean } = {}): Promise<PrewarmResult> {
    try {
      const { system, openAiTools } = await this.prefixParts(opts)
      const { history } = this.historyFor(opts)
      if (signal?.aborted) return { ok: false, skipped: 'aborted' }
      // Welle 18b: leerer Chat (keine Benutzer-Nachricht) -> feste Platzhalter-Nachricht, sonst HTTP 500 der Jinja-Vorlage
      // ("No user query found in messages"). System + Tools bleiben byte-gleich, nur das Ende weicht vom echten Request ab.
      const messages = history.some((m) => m.role === 'user') ? [system, ...history] : [system, ...history, msg('user', PREWARM_PLACEHOLDER)]
      if (o.onlyIfCold) {
        // Welle 27 Punkt 16: haelt der Platz den Stand schon (letzter vollstaendiger Request = dieses Praefix), nichts senden
        const segs = requestSegments({ model: opts.model, messages, tools: openAiTools })
        const onSlot = slotReuse(lastOnSlot(slotKey(opts.model)), segs)
        if (onSlot !== null && onSlot >= totalTokens(segs) - CACHE_MISS_MIN_TOKENS) return { ok: true, alreadyWarm: true, promptTokens: totalTokens(segs) }
        if (o.checkOnly) return { ok: false, skipped: 'later' } // Welle 72: Chat nur geoeffnet - nichts senden
      }
      const res = await chatCompletion({ model: { ...opts.model, maxTokens: 1 }, messages, tools: openAiTools, signal, cacheTag: `main:${opts.sessionId}`, cacheLabel: 'Vorwärmen' })
      return { ok: true, promptTokens: res.usage?.promptTokens, cachedTokens: res.timings?.cacheTokens }
    } catch (e) {
      return signal?.aborted ? { ok: false, skipped: 'aborted' } : { ok: false, error: (e as Error).message }
    }
  }

  /**
   * Welle 74: versteckte Titel-Nachfrage: eine Harness-Nachricht und die kurze Antwort, nur hinten angehaengt. Beide bleiben fuer immer im
   * Verlauf (ChatMessage.hidden) - die naechste Anfrage setzt genau dort fort, wo der Server steht, es wird also nichts neu eingelesen.
   * null = nicht gefragt: der Platz haelt diesen Verlauf nicht (dann hiesse fragen: neu einlesen) oder der Benutzer hat gestoppt.
   * Ruft das Modell stattdessen ein Werkzeug auf oder schweigt, bleibt nichts im Verlauf (messages leer, title ''). failed = gefragt, aber der
   * Server lehnte ab oder antwortete nicht rechtzeitig: auch das zaehlt als Versuch, sonst folgte auf jeden Auftrag die naechste Nachfrage.
   * neuerAuftrag = einer wartet schon zu lange (nachfrageBeenden).
   */
  async titleExchange(o: { model: ModelConfig; prefix: ChatMessage[]; tools: object[]; text: string; cacheTag: string; signal?: AbortSignal; neuerAuftrag?: AbortSignal }): Promise<TitelAntwort | null> {
    if (!onlyAppends(lastOnSlot(slotKey(o.model)), requestSegments({ model: o.model, messages: o.prefix, tools: o.tools }))) return null
    const ask = msg('user', o.text, { hidden: 'title' })
    try {
      // Ohne Nachdenken: aendert nur das Ende der Anfrage (enable_thinking bzw. Denk-Budget 0), nie den Anfang
      const res = await chatCompletion({ model: { ...o.model, maxTokens: TITEL_ANTWORT_TOKENS }, messages: [...o.prefix, ask], tools: o.tools, toolChoice: 'none', noThinking: true, reasoningBudget: 0, signal: AbortSignal.any([...[o.signal, o.neuerAuftrag].filter((x) => x !== undefined), AbortSignal.timeout(TITEL_FRIST_MS)]), cacheTag: o.cacheTag, cacheLabel: 'Titel' })
      const title = titelAusAntwort(res.content, res.reasoning)
      if (res.toolCalls.length || !res.content.trim()) return { messages: [], title }
      // Die ganze Antwort steht im titleTag (geht so byte-gleich zurueck), content ist leer: nichts davon ist je zu sehen
      const answer = msg('assistant', '', { hidden: 'title', titleTag: { at: 0, text: res.content }, ...(res.reasoning ? { reasoning: res.reasoning } : {}) })
      return { messages: [ask, answer], title }
    } catch {
      return o.signal?.aborted ? null : { messages: [], title: '', failed: true } // Titel ist nur Komfort - der naechste Lauf fragt wieder
    }
  }

  /** Welle 74: dieselbe Nachfrage ausserhalb eines Laufs („Titel neu finden“). opts wie beim Vorwaermen (gleicher Anfang, gleicher Verlauf). */
  async titleExchangeFor(opts: RunOptions, text: string, neuerAuftrag?: AbortSignal): Promise<TitelAntwort | null> {
    const { system, openAiTools } = await this.prefixParts(opts)
    return this.titleExchange({ model: opts.model, prefix: [system, ...this.historyFor(opts).history], tools: openAiTools, text, cacheTag: `main:${opts.sessionId}`, neuerAuftrag })
  }

  private async loop(opts: RunOptions, state: RunState, emit: (e: RunEvent) => void): Promise<void> {
    const runId = opts.runId
    // Welle 74: Zitate stehen vorn in der Nachricht. Stichwoerter, Gedaechtnis und Erkennung sehen nur, was der Benutzer selbst schreibt
    // ('' = nur zitiert); als Aufgabe (Kritiker, Etappen, Zusammenfassung) stehen seine Worte vorn und das Zitierte kurz dahinter.
    const gesendet = opts.userInput
    const zitate = zitateGueltig(gesendet, opts.zitate) ? opts.zitate : undefined
    const aufgabe = aufgabeMitZitat(gesendet, zitate)
    if (zitate) opts = { ...opts, userInput: eigeneWorte(gesendet, zitate) }
    const signal = state.controller.signal
    const orte: Wurzel = opts.folders ?? opts.cwd // Welle 74: alle Ordner des Projekts (live)
    const base = opts // Welle 72: Stand ohne Stichwoerter dieses Auftrags - nur er bestimmt den Prompt-Anfang
    let readOnlyOnce = false
    // Welle 8: Stichwoerter + Datei-Verweise in der Nutzer-Nachricht (deterministisch, vor dem ersten Modellaufruf)
    let attachments = opts.attachments ?? []
    let note = ''
    let labels: string[] = []
    let noVerify = false
    let noTools = false // Wissensfrage/Abbruch/eigene Regel: Tool-Aufrufe werden abgelehnt (Tool-Liste bleibt gleich -> KV-Cache)
    let noToolsLabel = ''
    // Welle 30 Punkt 3: Vorarbeit vor dem ersten Request mit Zeitmessung - dauert ein Schritt ueber PREP_SLOW_MS, steht er mit Grund in
    // der Wartezeile ("Vorbereitung (Wissenssuche) …") und in der ersten Cache-Runde (Kontext-Dialog)
    const prepPhases: WaitPhase[] = []
    const timedPrep = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
      const t0 = Date.now()
      const timer = setTimeout(() => emit({ type: 'wait_progress', runId, phase: 'prep', detail: label }), PREP_SLOW_MS)
      try {
        return await fn()
      } finally {
        clearTimeout(timer)
        const ms = Date.now() - t0
        if (ms > PREP_SLOW_MS) prepPhases.push({ phase: 'prep', label: phaseLabel('prep', label), ms })
      }
    }
    if (opts.directives !== false) {
      const d = parseDirectives(opts.userInput, opts.keywordRules)
      // Wissensquelle gezielt (#Name): genauer Name, id oder ein Namensanfang, der auf GENAU EINE eingeschaltete Quelle passt („#Vulkan“ für
      // „Vulkan SDK“). Treffer zur Aufgabe als Anhang; passt nichts oder mehreres, passiert nichts („#ff8800“ meldet nichts).
      if (d.knowledge?.length && opts.knowledge) {
        const sources = opts.knowledge.listSources().filter((x) => x.enabled !== false)
        const resolved: string[] = []
        for (const ref of d.knowledge) {
          const anfang = sources.filter((x) => x.name.toLowerCase().startsWith(ref))
          const src = sources.find((x) => x.name.toLowerCase() === ref) ?? sources.find((x) => x.id.toLowerCase() === ref) ?? (anfang.length === 1 ? anfang[0] : undefined)
          if (!src || resolved.includes(src.name)) continue
          resolved.push(src.name)
          try {
            const kn = opts.knowledge
            const hits = await timedPrep('Wissenssuche', () => kn.search(opts.userInput.slice(0, 2000), 6, src.id))
            if (hits.length) attachments = [...attachments, { path: `wissen:${src.id}`, name: `Wissen: ${src.name}`, content: formatDocHits(hits), truncated: false, chars: 0 }]
          } catch { /* Quelle nicht lesbar -> ohne Treffer */ }
        }
        d.knowledge = resolved.length ? resolved : undefined
        d.labels = d.labels.concat(resolved.map((n) => `Wissen: ${n}`))
      } else if (d.knowledge?.length) d.knowledge = undefined
      // Welle 10: GitHub-Repo (github:owner/repo): README + Dateibaum als Anhang, Fehler -> Chip
      if (d.github?.length) {
        const ghCfg = opts.web ?? DEFAULT_WEB
        const ok: string[] = []
        const bad: string[] = []
        for (const g of d.github.slice(0, 3)) {
          const ref = parseRepoRef(g)
          if (!ref || ghCfg.githubEnabled === false) { bad.push(g); continue }
          try {
            const content = await timedPrep('GitHub', () => githubOverview(ref, ghCfg, signal))
            attachments = [...attachments, { path: `github:${g}`, name: `GitHub: ${g}`, content, truncated: false, chars: content.length }]
            ok.push(g)
          } catch { bad.push(g) }
        }
        d.github = ok.length ? ok : undefined
        d.labels = d.labels.filter((l) => !l.startsWith('GitHub:')).concat(ok.map((g) => `GitHub: ${g}`), bad.map((g) => ghCfg.githubEnabled === false ? `GitHub aus: ${g}` : `GitHub nicht erreichbar: ${g}`))
      }
      note = directivesNote(d)
      labels = d.labels
      noVerify = !!d.noVerify
      noTools = !!d.noTools
      noToolsLabel = d.noToolsLabel ?? ''
      readOnlyOnce = !!d.readOnly && opts.mode !== 'plan'
      opts = {
        ...runDirectiveOpts(opts, d),
        autoVerify: d.noVerify ? false : opts.autoVerify,
        model: d.thinking ? { ...opts.model, thinking: d.thinking } : opts.model
      }
    }
    // Praefix (System + Tools) aus EINER Funktion - dieselbe nutzt prewarm(), damit der Vorwaerm-Request byte-identisch ist
    const pre = await timedPrep('Systemprompt/Regeln', () => this.prefixParts(base))
    const { system, openAiTools, facts } = pre
    if (pre.fresh) {
      capSet(this.promptStarts, opts.sessionId, pre.start)
      try { opts.onPromptStart?.(pre.start) } catch { /* nicht gespeichert: nach einem Neustart einmal neu gebaut */ }
    }
    // Text-Fallback fuer Tool-Aufrufe: alle Tools, die es in dieser Version (noch) gibt
    const tools = openAiTools.flatMap((t) => getTool((t as { function: { name: string } }).function.name) ?? [])
    // Laufzeit-Werte (mit Stichwoertern dieses Auftrags); im Plan-Modus kein Lese-Budget und keine Etappen (Lesen ist dort der Zweck)
    const planMode = opts.mode === 'plan'
    const oneOffVerify = opts.verifyCommand !== base.verifyCommand
    const verifyAtStart = opts.verifyCommand ?? pre.detected?.command ?? null
    const verifyDynamic = !oneOffVerify && !!pre.detected && verifyPromptForm(pre.detected.source) !== null
    const readBudget = opts.loopGuard !== false && !planMode ? Math.max(0, Math.floor(opts.readBudget ?? DEFAULT_READ_BUDGET)) : 0
    const stagesOn = opts.stages !== false && !planMode
    const notesOn = facts.tools[NOTES_TOOL] === true
    const repoMapOn = facts.tools[FIND_SYMBOL_TOOL] === true
    const mcpOn = facts.tools[MCP_TOOL] === true
    const rulesOn = opts.ruleFiles !== false
    // Kein Pruefbefehl beim Start: eine forge.json mit "verify", die im Lauf dazukommt (Freigabe der Modell-Aenderung oder Karte
    // "Kein Pruefbefehl"), gilt ab dem naechsten verify - der Systemprompt bleibt unveraendert (KV-Cache), erst der naechste Lauf nennt ihn
    let verifyCommand = verifyAtStart
    let verifyAnnounce: string | null = null // Welle 43: im Lauf festgelegt -> einmal am naechsten verify-Ergebnis nennen
    // Welle 74: von Forge gemerkt (nicht vom Benutzer eingetragen, nicht im Projekt erkannt) -> laeuft nur nach Modus und Befehlsregeln
    let verifyGemerkt = !opts.verifyCommand && pre.detected?.source === 'gemerkt'
    let gemerktNein = false // Benutzer hat ihn in diesem Lauf abgelehnt: nicht von selbst noch einmal
    const verifyFromForgeJson = (): string | null => {
      if (verifyAtStart) return verifyCommand
      const eigen = readForgeConfig(opts.cwd)?.verify?.trim() || null
      const v = eigen ?? (opts.verifyChoice?.() === 'none' ? null : opts.pruefbefehl?.gemerkt()) ?? null
      if (v !== verifyCommand) {
        verifyCommand = v
        verifyGemerkt = !!v && !eigen
        verifyAnnounce = eigen
        if (eigen) emit({ type: 'loop_guard', runId, kind: 'tiered', detail: `Prüfbefehl aus forge.json übernommen: ${v}`.slice(0, 300) })
      }
      return verifyCommand
    }
    // Welle 43: Hinweis „Kein Prüfbefehl festgelegt“ hoechstens einmal je Sitzung (auch nach Neustart: steht er im Verlauf, nicht
    // nochmal); bei „Ohne Prüfbefehl arbeiten“ gar nicht
    const noteKey = opts.sessionId
    if (opts.messages.some((m) => m.role === 'tool' && typeof m.content === 'string' && m.content.includes(HARNESS_NO_VERIFY_HEAD))) this.noVerifyNoted.add(noteKey)
    const noVerifyNote = (): { note: string; chosen: boolean } => {
      if (opts.verifyChoice?.() === 'none') return { note: '', chosen: true }
      if (this.noVerifyNoted.has(noteKey)) return { note: '', chosen: false }
      if (this.noVerifyNoted.size > 500) this.noVerifyNoted.clear()
      this.noVerifyNoted.add(noteKey)
      return { note: fullNoVerifyNote(opts.cwd), chosen: false }
    }
    // Welle 43/74: Vorschlag des Modells (propose_verify, forge.json mit nur "verify"): still uebernommen oder verfallen. Nur mit einem Host,
    // der die Entscheidung kennt (RunOptions.verifyChoice) - Bench/Tests ohne Oberflaeche behalten den alten Weg.
    const proposeVerify = opts.verifyChoice
      ? (p: { command: string; reason: string }): 'gemerkt' | 'verfallen' | 'none' | 'exists' => {
          if (opts.verifyCommand || detectVerifyCommand(opts.cwd).command || opts.pruefbefehl?.gemerkt()) return 'exists'
          if (opts.verifyChoice?.() === 'none') return 'none'
          return opts.mode !== 'plan' && opts.pruefbefehl?.vorschlag(p.command) ? 'gemerkt' : 'verfallen'
        }
      : undefined
    // Welle 13b: die Tool-Definitionen sind Teil des Prompts (der Server zaehlt sie mit) - auch in der Schaetzung beruecksichtigen
    const toolsTokens = estimateTokens(JSON.stringify(openAiTools))
    const loopGuardOn = opts.loopGuard !== false
    // Welle 85: Plauder-Merker NUR für den Titel (kein Titel bei „hallo“, „test“) - er sperrt nichts und schaltet keinen Hinweis
    const titelPlauderei = !zitate && isSmallTalk(opts.userInput) // „ja“ zu einer zitierten Stelle ist ein Auftrag
    let noToolRounds = 0
    let haenger = 0 // Welle 78: so oft endete eine Antwort in endloser Wiederholung, seit zuletzt etwas gelang
    // Welle 72: was sich seit dem letzten bekannten Stand geaendert hat (Pruefbefehl, Regeldateien, gelernte Zeilen, Schalter), genau
    // einmal mitteilen - kurz an der Nachricht, laengere Inhalte im Laufkontext.
    // Fix-Lauf (frischer Kontext): er sieht den Verlauf nicht, also alles seit dem Prompt-Anfang - und fuer den Chat zaehlt das nicht.
    const known = opts.freshContext ? pre.start.state : knownState(pre.start, opts.messages)
    // Welle 85: Überblick über das Gedächtnis - einmal je Chat, hinter der ersten Nachricht (Schlüssel „beginn“). Eingabe ist nur die Liste der
    // Einträge und der Ordner, nie die Nachricht: was Forge beilegt, hängt nicht von den Worten des Benutzers ab. Berechnet wird er NUR hier,
    // wenn er auch geliefert wird - nie in prefixParts (Vorwärmen und Titel-Nachfrage bleiben Zeichen für Zeichen gleich). Alte Chats bekommen
    // ihn einmal an der nächsten Nachricht; Prüfer-Fix-Läufe bekommen keinen.
    const ueberblick = (): string => {
      if (!opts.memory) return ''
      try {
        return gedaechtnisBlock(opts.memory.list(), { cwd: opts.promptCwd ?? opts.cwd, ohneOrdner: opts.ohneOrdner === true, eigenerChat: [opts.sessionId, ...(opts.ursprungChat ? [opts.ursprungChat] : [])], klein: opts.model.contextWindow > 0 && opts.model.contextWindow < 32000 })
      } catch { return '' }
    }
    const immerJetzt = (): string => { try { return opts.memory ? immerStand(opts.memory.list(), opts.promptCwd ?? opts.cwd) : '' } catch { return '' } }
    const beginnNeu = !opts.freshContext && !('beginn' in known)
    const beginnBlock = beginnNeu ? ueberblick() : ''
    // Danach meldet Forge im laufenden Chat nur noch, was der BENUTZER im Gedächtnis ändert (Schlüssel „immer“); mit dem Überblick wird der
    // Stand still mitgesetzt, damit nichts doppelt kommt.
    const immer = opts.freshContext ? '' : immerJetzt()
    const immerNeu = beginnNeu || opts.freshContext || !('immer' in known) || known.immer === immer ? [] : immerNeuigkeiten(known.immer ?? '', immer)
    // Welle 42/74: Chat mit Titel-Regel im Systemprompt oder einer Titel-Nachfrage im Verlauf
    const titleWanted = opts.modelTitle === true || opts.messages.some((m) => m.hidden === 'title')
    // Welle 85: steht der Titel fest, einmal je Chat sagen, dass kein <titel> mehr nötig ist (nie im Prüfer-Fix-Lauf)
    const hinweisOpts = { titel: opts.titelSteht === true && titleWanted, fix: opts.freshContext === true }
    const news = promptChanges(known, facts, pre.start, toOpenAiTools(ALL_TOOLS), immerNeu, hinweisOpts)
    const modeText = modeNote(opts.mode, known.mode, readOnlyOnce)
    const promptState: PromptState = opts.freshContext ? {} : { ...news.state, ...(modeText && (known.mode ?? 'auto') !== opts.mode ? { mode: opts.mode } : {}) }
    if (beginnNeu) Object.assign(promptState, { beginn: '1', immer })
    else if (!opts.freshContext && (known.immer ?? '') !== immer) promptState.immer = immer
    // Welle 12c/85: kompakte Repo-Karte (nur grosse Projekte) in der Kontext-Nachricht, nie im Systemprompt. Sie kommt genau einmal, sobald es
    // sie gibt (ab REPOMAP_MIN_FILES Quelldateien) - also auch in einem Chat, der klein anfing (Schlüssel „karte“).
    const karte = async (): Promise<string> => {
      try { return repoMapBlock(await timedPrep('Repo-Karte', () => getRepoMap(opts.cwd)), REPOMAP_MIN_FILES) } catch { return '' }
    }
    const mapBlock = repoMapOn && !('karte' in known) ? await karte() : ''
    if (mapBlock && !opts.freshContext) promptState.karte = '1'
    // Git-Zeile nur zusammen mit dem Überblick (einmal je Chat), im Fix-Lauf wie bisher
    const gitZeile = async (): Promise<string> => {
      try { return await timedPrep('Git-Status', () => gitWorkingTreeNote(opts.cwd)) } catch { return '' }
    }
    const gitBlock = beginnNeu || opts.freshContext ? await gitZeile() : ''
    // MCP-Server-Liste: nur wenn sie sich geändert hat (Schlüssel „mcp“)
    let mcpBlock = ''
    if (mcpOn && opts.mcp) {
      let liste = ''
      try { liste = await timedPrep('MCP-Server', () => opts.mcp!.promptSummary(opts.cwd)) } catch { liste = '' }
      const stand = liste ? createHash('sha1').update(liste).digest('hex').slice(0, 12) : ''
      if ((known.mcp ?? '') !== stand) {
        mcpBlock = liste
        if (!opts.freshContext) promptState.mcp = stand
      }
    }
    const runContext = [
      beginnBlock,
      ...news.blocks,
      gitBlock,
      mcpBlock,
      mapBlock,
      opts.runNote ?? '' // Welle 46c: z. B. Sandkasten-Ordner (nur Laufkontext, Systemprompt bleibt gleich)
    ].filter(Boolean).join('\n\n')
    const ctxMsg = runContext ? msg('user', `${HARNESS_CONTEXT_PREFIX}:\n${runContext}`) : null
    // Welle 85: seit dem letzten roten verify geänderte Dateien (null = nichts ist rot) - für die Tatsache „behoben“ im Arbeitsstand
    let seitRot: Set<string> | null = null
    // Welle 60: Lauf-Roentgen (misst Prefill/Denken/Antwort/Tools/Verify/Cache je Lauf)
    const telemetry = state.telemetry
    telemetry.setMeta({ toolsOffered: tools.length, toolNames: ALL_TOOLS.map((t) => t.name) })
    const emitRaw = emit
    // KV-Cache: alle Nachrichten dieses Laufs (genau die, die die Sitzung speichert) -> Praefix der Titel-Nachfrage
    const runMessages: ChatMessage[] = []
    const fresh = opts.freshContext === true
    emit = (e: RunEvent): void => {
      if (e.type === 'file_changed') seitRot?.add(e.path)
      if (e.type === 'tool_result') telemetry.recordTool(e.name, e.durationMs, e.ok, e.output)
      // Welle 27 Punkt 1: Nachrichten des Fix-Laufs markieren (spaetere Laeufe sehen ihn nur als Auftrag + Ergebnis)
      if (e.type === 'message' && fresh) e.message.fixRun = runId
      if (e.type === 'message') runMessages.push(e.message)
      emitRaw(e)
    }
    // KV-Cache: Etappen nutzen DENSELBEN Systemprompt und dieselbe Tool-Liste (set_tasks meldet dort "nicht verfügbar") - sonst
    // waere schon der System-Block anders und nach dem Lauf muesste die naechste Nachricht den ganzen Verlauf neu einlesen.
    const systemStage = system
    const cacheTag = opts.cacheTag ?? `main:${opts.sessionId}` // Welle 72: Hintergrund-Aufgabe = eigener Absender ('bg:<id>')
    /** Welle 72: Modellaufruf durch die Schleuse des Aufrufers (Hintergrund: GPU-Slot, Vorrang des Hauptchats); ohne Schleuse direkt. */
    const gated = <T,>(fn: (s: AbortSignal) => Promise<T>, s: AbortSignal = signal, o?: { optional?: boolean }): Promise<T> => (opts.llmGate ? opts.llmGate(fn, s, o) : fn(s))
    // Welle 27 Punkt 17: Engine-Werte (GET /running, vom Main beim Laufstart gelesen) und gelernte RAM-Cache-Passung je Server+Modell
    const serverKey = slotKey(opts.model)
    const fitKey = `${serverKey}|${opts.model.model}`
    // Welle 46b: ohne --cache-ram gilt der llama-server-Standard (8192 MiB) - abschaltbar (agent.ramCacheDefault)
    const ramDefault = opts.ramCacheDefault !== false
    const ram: RamCheck = {
      verdict: (t) => ramVerdict(engineInfoFor(serverKey), ramFitFor(fitKey), t, ramDefault),
      note: (v, m) => ramNote(engineInfoFor(serverKey), v, m, ramDefault)
    }
    let modelColdUsed = false
    /** Welle 27 Punkt 15: haelt der Cache-Platz den Hauptverlauf bekanntermassen NICHT (fremder/abgebrochener Aufruf ohne Rueckweg
     *  aus dem RAM-Cache, Modell entladen)? Unbekannt (z. B. nach einem Neustart von Forge) = nein. */
    const slotKnownCold = (msgs: ChatMessage[]): boolean => {
      if (modelColdReason()) return true
      const slot = lastOnSlot(serverKey)
      const own = lastForTag(serverKey, cacheTag)
      if (!slot || !own || slot.tag === cacheTag && !slot.aborted) return false
      const cur = requestSegments({ model: opts.model, messages: msgs, tools: openAiTools })
      const onSlot = slotReuse(slot, cur) ?? 0
      const ownCommon = comparePrompts(own.segs, cur).commonTokens
      if (onSlot >= ownCommon * 0.5) return false
      // Welle 46b: hat der Server bekanntermassen einen RAM-Cache (--cache-ram > 0, -1 oder fehlt = Standard 8192 MiB), heisst "noch nicht
      // gemessen" ('unknown') nicht "kalt" - sonst kuerzte piggyback in Runde 0 alte Tool-Ausgaben, zerstoerte den moeglichen Treffer
      // aus dem RAM-Cache und Forge lernte die Passung nie (der Hinweis 'piggyback' ueberspringt die Messung)
      const v = ram.verdict(totalTokens(own.segs) + totalTokens(slot.segs))
      const ramOn = ramDefault && (effectiveCacheRamMiB(engineInfoFor(serverKey), true) ?? 0) !== 0
      return ramOn ? v === 'evicts' : v !== 'fits'
    }
    /** Modell laut /running nicht geladen (ttl-Entladen bzw. Neustart): der Cache ist leer - Grund fuer den ersten Request. */
    const modelColdReason = (): string | undefined => (!modelColdUsed && engineInfoFor(serverKey)?.loaded === false ? 'Modell war entladen (llama-swap ttl bzw. Neustart) – der Cache ist leer' : undefined)
    /** Welle 32 Punkt 4: Hybrid-Modell und die letzte Antwort im Verlauf hat Denktext, der NICHT mitgeschickt wird - der Server muss
     *  bis zum letzten Checkpoint zurueck (Abstand laut --checkpoint-min-step, sonst Rueckfall). 0 = kein Ruecksprung erwartet. */
    const checkpointRollback = (msgs: ChatMessage[]): number => {
      if (opts.model.reasoningKept === true) return 0
      let last: ChatMessage | undefined
      for (let i = msgs.length - 1; i >= 0 && !last; i--) if (msgs[i]!.role === 'assistant') last = msgs[i]
      if (!last?.reasoning) return 0
      const eng = engineInfoFor(serverKey)
      if (!isHybridModel(familyOf(opts.model), eng?.arch)) return 0
      return eng?.checkpointMinStep && eng.checkpointMinStep > 0 ? eng.checkpointMinStep : HYBRID_CHECKPOINT_STEP
    }
    let cacheHistory: CacheRound[] = (opts.cacheHistory ?? []).slice(-CACHE_HISTORY_MAX)
    // Welle 6 (CORE-C): Anhaenge in die Nutzer-Nachricht; message.attachments traegt nur die Namen (Anzeige als Chips).
    const attNames = attachments.filter((a) => !a.image).map((a) => a.name)
    const attImages = imagesOf(attachments) // Welle 31: Bilder der Nachricht (Anzeige als Vorschaubild, Request als image_url)
    // Nach roten Prüfungen in Folge darf das Modell wieder voll nachdenken (nur wenn es überhaupt nachdenkt); der Plan-Modus bleibt unberührt
    const effortOn = opts.effortHints === true && opts.model.thinking !== 'off' && !noTools && opts.mode !== 'plan'
    // Welle 14: Plan -> Umsetzen - Schritte des Plans als Todo-Liste (nicht im Plan-Modus/ohne Tools)
    const planOn = !!opts.planText?.trim() && opts.mode !== 'plan' && !noTools
    const planSeed: RunTask[] | null = planOn ? planTodos(parsePlanSteps(opts.planText!)) : null
    // Welle 85: Fortsetzen ist ein Befehl (Knopf „Weitermachen“ bzw. „Anders versuchen“, RunOptions.fortsetzen), kein erkanntes Wort. Nur er
    // stellt die offene Aufgabenliste und die ursprüngliche Aufgabe wieder her; bei 'anders' kommt der Hinweis auf einen anderen Ansatz dazu.
    const loopRetry = opts.fortsetzen === 'anders'
    const continuation = !!opts.fortsetzen
    // Welle 13c: Aufgabe fuer Kritiker, Etappen und Zusammenfassung - beim Knopf „Weitermachen“ die urspruengliche Aufgabe aus dem Verlauf
    const originalTask = continuation ? originalTaskFrom(opts.messages) : ''
    // Welle 14: let - Nachrichten waehrend des Laufs (Steuern) werden fuer Kritiker/Zusammenfassung angehaengt
    let taskText = originalTask ? `${originalTask}\n\n(Fortsetzung: ${aufgabe.trim()})` : planOn ? `${aufgabe}\n\nPlan:\n${opts.planText!.trim().slice(0, 4000)}` : aufgabe
    /** Welle 78: Bremse gegen endlose Wiederholung (abschaltbar in den Einstellungen). */
    const bremseAn = (): boolean => opts.repeatGuard !== false
    // Pruefung Welle 13c: offene Todo-Liste der urspruenglichen Aufgabe gilt bei "weiter" weiter (nicht im Plan-Modus/ohne Tools)
    const resumedTodos = continuation && opts.mode !== 'plan' && !noTools ? resumedTodoList(opts.messages) : null
    const noteAll = [modeText, news.note, note, loopRetry ? LOOP_RETRY_NOTE : '', planOn ? planNote(planSeed ?? []) : ''].filter(Boolean).join('\n\n')
    const userText = noteAll ? `${gesendet}\n\n${noteAll}` : gesendet
    // Welle 14 Teil 2: runId an der Auftrags-Nachricht (Zurueckspulen findet so die Dateien der Auftraege ab Nachricht N; geht nie ans Modell)
    const userMsg = msg('user', userInputWithAttachments(userText, attachments), { ...(attNames.length ? { attachments: attNames } : {}), ...(attImages.length ? { images: attImages } : {}), ...(zitate ? { zitate } : {}), ...(labels.length ? { directives: labels } : {}), ...(Object.keys(promptState).length ? { promptState } : {}), ...(opts.fortsetzen ? { fortsetzt: opts.fortsetzen } : {}), runId, ...(opts.steerId ? { steerId: opts.steerId } : {}) })
    emit({ type: 'message', runId, message: userMsg })
    if (ctxMsg) emit({ type: 'message', runId, message: ctxMsg })
    const taskMsgs = ctxMsg ? [userMsg, ctxMsg] : [userMsg]
    // Welle 42/74: Titel-Handschlag. Mit der Regel im Systemprompt (oder einer Titel-Nachfrage im Verlauf) wird ein <titel>-Tag IMMER aus
    // Anzeige und Speicher geschnitten. Gemeldet wird jeder gefundene Titel (model_title); ob er gilt, entscheidet der Hauptprozess
    // (core/title.ts: nur solange der Titel vorlaeufig ist). Pruefer-Fix-Laeufe (frischer Kontext) und Plauderei melden nie einen.

    // Kontextfenster: aus den Einstellungen, sonst vom Server (/upstream/<modell>/props, dann /props). Laedt llama-swap das Modell
    // gerade erst, antwortet props nicht rechtzeitig -> vorlaeufig 77824 (Welle 13b), nach der ersten Antwort mit Geduld erneut lesen.
    let ctxKnown = opts.model.contextWindow > 0
    // Welle 15 Punkt 8: Herkunft fuer die Anzeige ("geschätzt", wenn der Server n_ctx nicht meldet)
    let ctxSource: ContextWindowSource = ctxKnown ? 'settings' : 'server'
    // Welle 32 Punkt 2: ist n_ctx fuer Modell + Plattform gemerkt, sofort damit rechnen und nur im Hintergrund nachpruefen - die
    // props-Probe blockiert (bis 4 s, bei ladendem Modell) nur noch, wenn nichts gemerkt ist.
    const rememberedCtx = !ctxKnown && (opts.rememberedContextWindow ?? 0) > 0 ? opts.rememberedContextWindow! : 0
    // Hintergrund-Pruefung (0 = nicht gemeldet); wird nach der ersten Antwort abgeholt statt eine zweite Probe zu starten
    const bgProbe: Promise<number> | null = rememberedCtx ? llmProbeStrict(opts.model).catch(() => 0) : null
    let contextWindow = ctxKnown ? opts.model.contextWindow : rememberedCtx ? 0 : await timedPrep('props-Probe', () => llmProbeStrict(opts.model))
    // Welle 16: vom Server gelesenes n_ctx merken; antwortet er nicht, zuerst das zuletzt gemessene, dann DEFAULT_CONTEXT_WINDOW
    const measured = (n: number): void => { try { opts.onContextWindowMeasured?.(n) } catch { /* nur Komfort */ } }
    // Welle 32: Denktext wird mitgeschickt -> zaehlt bei der Token-Schaetzung mit
    const keptOpt = { reasoning: opts.model.reasoningKept === true }
    if (contextWindow > 0) { if (!ctxKnown) measured(contextWindow); ctxKnown = true }
    else if ((opts.rememberedContextWindow ?? 0) > 0) { contextWindow = opts.rememberedContextWindow!; ctxSource = 'remembered' }
    else { contextWindow = DEFAULT_CONTEXT_WINDOW; ctxSource = 'estimated' }
    let ctxProbed = ctxKnown // Kaltstart: nach der ersten Antwort genau einmal geduldig nachfragen
    // Welle 13b: Schwellen aus n_ctx (Kompression ab n_ctx − 20000, Warnung, "Neuer Chat"); compressThresholdPct nur als Ueberschreibung
    let limits = contextLimits(contextWindow, opts.compressThresholdPct)
    const ctx: ToolContext = {
      cwd: opts.cwd,
      ...(opts.folders ? { folders: opts.folders } : {}),
      commandTimeoutSec: opts.commandTimeoutSec,
      verifyTimeoutSec: opts.verifyTimeoutSec, // Welle 13c: eigenes Zeitlimit fuer verify (fehlt = Befehls-Timeout)
      compactVerify: opts.compactVerify, // Welle 35b
      prueferRegression: opts.prueferRegression, // Gegenpruefung F4: Prueftests bei verify mitlaufen lassen (fehlt = an)
      maxOutputLines: opts.maxOutputLines,
      lsp: opts.lsp, // Welle 33 B3: find_symbol mit Sprachserver (fehlt = Repo-Karte + Wortsuche)
      mcp: mcpOn ? opts.mcp : undefined, // Welle 43: MCP-Bridge
      browserCheck: opts.browserCheck, // Welle 43: Headless-Browser
      spillLogs: opts.spillLogs, // Welle 33 B2: grosse Befehlsausgaben in .forge/tmp (fehlt = an)
      // Welle 27 Punkt 5: node --check/py_compile - Dateiliste bei jedem verify neu (neue Datei -> Systemprompt bleibt gleich)
      get verifyCommand() { return verifyDynamic ? (detectVerifyCommand(opts.cwd).command ?? verifyCommand) : verifyFromForgeJson() },
      signal,
      web: opts.web,
      memory: opts.memory,
      model: opts.model, // Welle 11: learn_from_file
      learnOptions: opts.learnOptions,
      ...(opts.queueLearn ? { queueLearn: opts.queueLearn } : {}), // Welle 72: Dateien nur vormerken
      keywords: opts.keywords,
      knowledge: opts.knowledge, // Welle 72: search_docs/use_skill meldeten sonst immer "nicht verfügbar"
      skills: opts.skills,
      // Welle 72: die Tool-Liste ist immer gleich - was gerade aus ist, sagt der Aufruf
      disabledTools: Object.fromEntries(Object.entries(TOOL_OFF).filter(([name]) => facts.tools[name] === false)),
      readCache: new Map(),
      zahlen: state.telemetry.senke(), // Welle 88: Kuerzungen und neu geschriebene Dateien zaehlen (nur Zahlen)
      // Welle 27: Lese-Buch (Bereichs-Dedup, Lese-Zaehler) - gehoert zum Schleifen-Waechter, mit ihm abschaltbar
      readLedger: opts.loopGuard !== false ? new ReadLedger() : undefined,
      changedFiles: () => [...fileKinds.keys()],
      background: state.background, // Welle 14: run_background/read_output/stop_process
      nachrichtWartet: () => !!opts.steer?.pending(), // Welle 87: read_output wartet nicht weiter, wenn der Benutzer schreibt
      askUser: askUserBridge(runId, emit, opts.askUser), // Welle 21: Rueckfrage ask_user (Lauf wartet, Ereignis 'ask_user')
      noVerifyNote, // Welle 43
      proposeVerify
    }
    // Welle 74: Pfad in einem fremden Ordner -> fragen statt ablehnen; neue Ordner stehen einmal an der naechsten Tool-Ausgabe
    const ordner = ordnerFragen({ folders: opts.folders, ask: ctx.askUser, add: opts.addFolder, signal,
      // Sandkasten: der Prompt nennt den Projektordner, gearbeitet wird in der Kopie - danach nicht fragen
      refusal: (p) => opts.promptCwd && opts.promptCwd !== opts.cwd && relIn(opts.promptCwd, p) !== null ? 'Dieser Auftrag arbeitet in einer Kopie des Projekts – nutze Pfade relativ zum Arbeitsordner.' : (opts.folderRefusal ?? ((x: string) => ordnerSperre(x, { env: process.env })))(p) })
    let ordnerBekannt = facts.folders ?? ''
    const ordnerNeu = (): PromptState | null => {
      const jetzt = opts.folders ? ordnerStand(opts.folders.list()) : ''
      if (jetzt === ordnerBekannt) return null
      const text = ordnerNeuigkeiten(ordnerBekannt, jetzt).join('; ')
      ordnerBekannt = jetzt
      return text ? { folders: jetzt, text } : null
    }
    // Welle 14 Teil 3: freigegebene Hooks (nicht im Plan-Modus/ohne Tools - dort wird nichts geaendert oder ausgefuehrt)
    const hookRunner = opts.hooks && opts.mode !== 'plan' && !noTools ? createHookRunner(opts.hooks, opts.cwd) : null
    const emitHook = (r: HookResult): void => {
      emit({ type: 'hook', runId, event: r.event, command: r.command, ok: r.ok, output: r.output, durationMs: r.durationMs, ...(r.target ? { target: r.target } : {}), ...(r.blocked ? { blocked: true } : {}) })
    }
    // beforeCommand: Tool-Ausgabe, wenn ein Hook den Befehl sperrt; null = darf laufen (oder kein Befehl/keine Hooks)
    // Welle 91: Der Stand vor dem Auftrag entsteht neben der Modellanfrage (sie geht sofort hinaus). Erst vor dem ersten Schritt, der
    // etwas ändern kann, wird einmal darauf gewartet - ein Stopp beendet das Warten sofort.
    let standDa: Promise<void> | null = null
    const standAbwarten = async (): Promise<void> => {
      if (!opts.vorAenderung) return
      standDa ??= Promise.race([
        Promise.resolve().then(() => opts.vorAenderung!()).then(() => undefined, () => undefined),
        new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r(), { once: true })))
      ])
      await standDa
      if (state.aborted) throw new Error('abgebrochen')
    }
    const hookBlock = async (name: string, args: Record<string, unknown>): Promise<string | null> => {
      const command = hookRunner?.has('beforeCommand') ? hookCommandOf(name, args) : null
      if (!command) return null
      await standAbwarten() // Welle 91: ein Hook ist ein Befehl des Benutzers - er kann etwas ändern
      const r = await hookRunner!.beforeCommand(command, signal)
      for (const x of r.results) emitHook(x)
      return r.blocked ? hookBlockedOutput(r.blocked) : null
    }
    // onFinish: nach erfolgreichem Abschluss mit Aenderungen (Ergebnis nur fuer den Benutzer, der Lauf ist zu Ende)
    const finishHooks = async (changedSomething: boolean): Promise<void> => {
      if (!changedSomething || !hookRunner?.has('onFinish') || state.aborted) return
      const results = await hookRunner.onFinish([...fileKinds.keys()].map((f) => toRel(orte, f)), signal)
      for (const r of results) emitHook(r)
      if (state.aborted) throw new Error('abgebrochen')
    }
    // Welle 12b: Notizblock des Laufs (nur im Speicher; ueberlebt Etappen und Kompression)
    let notesText = ''
    if (notesOn) ctx.notes = { get: () => notesText, set: (t) => { notesText = t; emit({ type: 'notes', runId, text: t }) } }
    // Welle 90: im laufenden Auftrag geladene Skills (Name -> Ausgabe von use_skill, zuletzt geladen hinten) - nach einem Kuerzen des
    // Verlaufs haengt Forge sie einmal wieder an (nur im Speicher, wie der Notizblock)
    const skillsGeladen = new Map<string, string>()
    // Welle 92: am Auftragsende je geladenem Skill einmal zaehlen - gruene Pruefung bzw. nicht fertig geworden (sonst nur „geladen“)
    const emitVorSkills = emit
    emit = (e) => {
      if (e.type === 'done' && skillsGeladen.size && opts.skills?.zaehle && (e.verifyGreen || e.status === 'incomplete')) {
        for (const name of [...skillsGeladen.keys()].filter((k) => !k.includes('/'))) { try { opts.skills.zaehle(name, opts.cwd, e.verifyGreen ? 'gruen' : 'rot') } catch { /* nur Zahlen */ } }
      }
      emitVorSkills(e)
    }
    // Welle 91: so oft ist die Zusammenfassung in diesem Lauf gescheitert (ab ZUSAMMENFASSUNG_MAX_FEHL nur noch kostenloses Kuerzen)
    let zusammenfassungFehl = 0
    const reflectOn = opts.reflection === true && opts.mode !== 'plan'
    // Welle 12c: gestufte Pruefung (nur das verify des Modells; Auto-Verify beim Abschluss ist immer das volle verify),
    // bekannte Loesungen aus dem Lernspeicher (je Punkt hoechstens einmal pro Lauf)
    const tieredOn = opts.tieredVerify === true && opts.mode !== 'plan' && !noVerify
    const knownFixesOn = opts.knownFixes === true && !!opts.memory && opts.mode !== 'plan'
    const shownFixes = new Set<string>()

    // Welle 7: Dateien dieses Laufs (absoluter Pfad -> Art beim ersten Schreibversuch) fuer Sicherung + file_changed
    const fileKinds = new Map<string, 'created' | 'modified'>()
    // Welle 30 Punkt 1: Wartephasen vor dem ersten Request (Main: GPU-Slot, Vorbereitung, Modell laedt; Agent: Vorarbeit) - genau
    // einmal, in der ersten Cache-Runde des Laufs
    let startPhasesTaken = false
    const takeStartPhases = (): WaitPhase[] => {
      if (startPhasesTaken) return []
      startPhasesTaken = true
      return [...(opts.waitPhases ?? []), ...prepPhases]
    }
    let calibration = this.calibrations.get(opts.sessionId) ?? 1
    // Etappen im letzten Lauf: der erste Request dieses Laufs nennt den Neuaufbau als gewollt (falls kein Vorwaermen dazwischen lag)
    let afterStagesHint: CacheHint | undefined = fresh ? undefined : this.afterStages.get(opts.sessionId)
    if (!fresh) this.afterStages.delete(opts.sessionId)
    const stats: ContextStats = {
      contextWindow,
      contextWindowSource: ctxSource,
      usedTokens: 0,
      usedPct: 0,
      lastPromptTokens: 0,
      lastCompletionTokens: 0,
      tokensPerSecond: 0,
      lastResponseMs: 0,
      compressThresholdPct: limits.compressPct,
      compressAtTokens: limits.compressAt,
      warnAtTokens: limits.warnAt,
      newChatAtTokens: limits.newChatAt,
      ...(opts.serverFehlerGemeldet ? { serverFehlerGemeldet: true } : {}) // Welle 91: höchstens einmal je Chat
    }
    const applyLimits = (): void => {
      limits = contextLimits(contextWindow, opts.compressThresholdPct)
      stats.contextWindow = contextWindow
      stats.contextWindowSource = ctxSource
      stats.compressThresholdPct = limits.compressPct
      stats.compressAtTokens = limits.compressAt
      stats.warnAtTokens = limits.warnAt
      stats.newChatAtTokens = limits.newChatAt
    }
    const alwaysAllowed = new Set<string>()
    /** Darf der nur gemerkte Pruefbefehl laufen? Modus und Befehlsregeln entscheiden wie bei jedem anderen Befehl; sonst fragt Forge. */
    const gemerktDarf = async (call: ToolCall): Promise<boolean> => {
      if (!verifyGemerkt || !verifyCommand || opts.mode === 'auto' || alwaysAllowed.has('verify') || opts.commandAllowed?.(verifyCommand)) return true
      const frage: ToolCall = { ...call, arguments: { target: verifyCommand } }
      emit({ type: 'permission_request', runId, call: frage })
      const a = opts.askPermission ? await opts.askPermission(frage) : false
      return typeof a === 'boolean' ? a : a.allow === true
    }
    let inStages = false // true waehrend der Etappen (dort ist set_tasks nicht verfuegbar)

    // Welle 12a: Laufweiter Stand fuer Kritiker, Test-Waechter und rot->gruen-Nachweis (ueber Etappen hinweg)
    const criticOn = opts.criticReview === true && opts.mode !== 'plan'
    const testGuardOn = opts.testGuard === true && opts.mode !== 'plan'
    const snapshots = new Map<string, string | null>() // absoluter Pfad -> Inhalt vor der ersten Aenderung (null = neu)
    const deletedByCommand: string[] = []
    let compressedNote: NonNullable<StepExtra['compressed']> | null = null // Welle 74
    let testBaseline: TestCount | null = null
    let lastTestCount: TestCount | null = null
    let runWroteFiles = false // Pruefung Welle 12: write_file/edit_file erfolgreich (nicht nur ein Befehl wie "npm test")
    // Welle 92: schon vorher rote Tests zaehlen nicht gegen den Auftrag (verify/vorher-rot.ts). vorherBild: undefined = noch nicht
    // gefragt (hoechstens EINMAL je Auftrag, erst bei der ersten Ablehnung am Abschluss), null = unbekannt -> rot bleibt rot.
    // letztePruefung = letztes volles, ungekuerztes verify, seit dem nichts geaendert wurde (fuer den naechsten Auftrag gemerkt).
    let vorherBild: { befehl: string; bild: RotBild | null } | undefined
    let letztePruefung: { befehl: string; ausgabe: string; ok: boolean; fremd: boolean } | null = null
    let laufGeaendert = false
    let vorherVermerkt: string | null = null
    // Gegenprobe: so wenige Tests waren in DIESEM Auftrag bei einem vollen verify schon rot (0 = war gruen, null = unbekannt). Sind es
    // jetzt mehr, ist das Rot waehrend des Auftrags entstanden - dann gibt es kein „schon vorher rot“ (auch wenn die Kopie es so zeigt).
    let wenigsteRote: number | null = null
    // Am Ende des Auftrags: dem naechsten Auftrag sagen, wie die Tests jetzt stehen. Rote Tests nur, wenn sie nicht von diesem
    // Auftrag stammen (er hat nichts geaendert oder sie waren nachweislich schon vorher rot); sonst gilt der Stand als unbekannt.
    state.vorherMerken = () => {
      delete state.vorherMerken
      try {
        const p = letztePruefung
        const taugt = !!p && (p.ok || p.fremd || !laufGeaendert)
        opts.vorherRot?.merken(taugt ? { befehl: p!.befehl, bild: rotBild(p!.ausgabe, p!.ok) } : null, laufGeaendert)
      } catch { /* nur der Gratis-Fall des naechsten Auftrags entfaellt */ }
    }
    /** Aenderungen des Laufs (vorher/jetzt) aus den Schnappschuessen. */
    const currentChanges = async (): Promise<FileChange[]> => {
      const out: FileChange[] = []
      for (const [abs, before] of snapshots) {
        let after: string | null = null
        try { after = await readFile(abs, 'utf8') } catch { after = null }
        if (after !== before) out.push({ path: toRel(orte, abs), before, after })
      }
      return out
    }
    const backupBeforeWrite = async (target: string): Promise<void> => {
      if (fileKinds.has(target)) return
      fileKinds.set(target, existsSync(target) ? 'modified' : 'created')
      if ((criticOn || testGuardOn) && !snapshots.has(target)) {
        try {
          const buf = await readFile(target)
          if (buf.length <= SNAPSHOT_MAX_BYTES) snapshots.set(target, buf.toString('utf8'))
        } catch { snapshots.set(target, null) }
      }
      if (opts.backup) {
        try {
          opts.backup.before(runId, target)
        } catch (e) {
          emit({ type: 'error', runId, message: `Sicherung von ${toRel(orte, target)} fehlgeschlagen: ${(e as Error).message}`, fatal: false })
        }
      }
    }
    ctx.prepareFileWrites = async (absList: string[]): Promise<string | null> => {
      for (const abs of absList) await backupBeforeWrite(abs)
      return null
    }

    // Welle 20: in diesem Lauf von run_command angelegte Testprogramme/Objektdateien im Projekt (relativ, ueber Etappen hinweg)
    const strayFiles = new Set<string>()

    // Welle 13c: Hinweise "Kein Tool-Call" je Lauf (max. NUDGE_MAX, zurueck bei Fortschritt: Aenderung oder gruenes verify)
    let nudges = 0
    let toolsUsed = false // Welle 73: hat dieser Lauf schon etwas getan?
    let aufrufeGesamt = 0 // Welle 85: Werkzeug-Aufrufe des Modells in diesem Lauf (Etappen: lief im Versuch überhaupt eines?)
    // Welle 17: Kompilier-Riegel. Letzte Syntaxpruefung je geaenderter Datei (nur rote; gruen/uebersprungen loescht den Eintrag),
    // gilt fuer den ganzen Lauf (auch ueber Etappen). Abschluss-Build: Stand (Aenderungszaehler) des letzten Builds.
    const syntaxRed = new Map<string, { abs: string; brief: string; flags?: string }>()
    // Welle 89: Ergebnis der letzten Sprachserver-Diagnose je Datei (nur Schluessel der Fehler) - damit alte Fehler nicht wieder verlangt werden
    const lspVorher = new Map<string, string[]>()
    // Welle 89: fortlaufende Nummer der Modell-Antwort im ganzen Lauf - die Rundennummer beginnt je Etappe neu, der Verlauf bleibt aber stehen
    let antwortNr = 0
    let mutations = 0
    let movedVerify: { id: string; at: number; t0: number } | null = null // Welle 74: vom Benutzer in den Hintergrund verschobene volle Pruefung
    let lastFinalBuild: { at: number; red: CompileRedItem | null } | null = null
    const finalBuildOn = opts.finalBuild === true && opts.mode !== 'plan' && !noVerify && !noTools
    // Welle 14: eingespeiste Nachrichten des Benutzers (Steuern) - fuer spaetere Etappen (frischer Kontext)
    const steerLog: string[] = []
    // Welle 84 „Zwischendurch antworten“ (core/zwischen.ts). offen = eingespeist, aber noch unbeantwortet; fertig = Schlussantwort, die schon
    // dastand, als die Nachricht kam; direkt = seit der Nachricht lief noch kein Aufruf; ende = das Modell hat auf die Nachricht hin abgeschlossen; aktiv = in diesem Chat kennt das Modell die Zeilen „Kommt dazu: …“ schon
    const zwischenOn = opts.zwischenantwort === true
    const zw = { offen: [] as string[], fertig: '', erinnert: false, unterbrochen: 0, direkt: false, ende: false, aktiv: zwischenOn && opts.messages.some((m) => m.zwischen), arbeit: false, modellSprach: false }
    // Wuensche aus frueheren Auftraegen dieses Chats, zu denen das Modell nichts gesagt hat: nennt es einen jetzt als umgesetzt, gilt das. Bei
    // „Weitermachen“ gehoert, was seit der urspruenglichen Aufgabe dazukam, weiter zur Aufgabe.
    if (zwischenOn) {
      const ab = continuation ? originalTaskIndex(opts.messages) : -1
      const weiter = new Set(ab < 0 ? [] : offeneWuensche(opts.messages, ab).map((w) => w.id))
      state.wuensche = offeneWuensche(opts.messages, 0).slice(-20).map((w) => ({ ...w, stand: weiter.has(w.id) ? 'offen' as const : 'dazu' as const }))
    }
    /** Wartet eine Nachricht, die in diesen Lauf gehoert? Ohne Werkzeuge (Gruss, Wissensfrage) beantwortet sie der naechste Auftrag gleich danach. */
    const steerWartet = (): boolean => !!opts.steer?.pending() && !(zwischenOn && noTools && !state.interruptWanted)
    const setzeStand = (w: Wunsch, stand: WunschStand): void => {
      if (w.stand === stand) return
      w.stand = stand
      emit({ type: 'wunsch', runId, id: w.id, text: w.text, stand })
    }
    /** Was das Modell zu den Wuenschen sagt. In einer Abschlussmeldung gilt „Erledigt“ erst, wenn der Abschluss angenommen ist. */
    const merkeStand = (z: Pick<Zeilen, 'stand'>, imAbschluss: boolean): void => {
      for (const x of z.stand) {
        const w = state.wuensche.find((y) => y.id === x.id)
        if (!w) continue
        if (imAbschluss) w.vorlaeufig = x.stand
        else { delete w.vorlaeufig; setzeStand(w, x.stand) }
      }
    }
    const wuenscheAbschliessen = (angenommen: boolean): void => {
      for (const w of state.wuensche) {
        const v = w.vorlaeufig
        delete w.vorlaeufig
        if (v && (angenommen || v === 'nicht')) setzeStand(w, v)
      }
    }
    const offeneTexte = (): string[] => state.wuensche.filter((w) => w.stand === 'offen').map((w) => w.text)
    /** Aufgabe samt offener Wuensche (Gegenlesen, Zusammenfassung). */
    const aufgabeJetzt = (nennen = false): string => {
      const l = offeneTexte()
      return l.length ? `${taskText}\n\n(Dazugekommene Wünsche des Benutzers, gehören zur Aufgabe: ${l.join(' | ')}.${nennen ? ' Nenne jeden umgesetzten mit „Erledigt: “ und denselben Wörtern, sonst „Nicht geschafft: “.' : ''})` : taskText
    }
    // Alle Tool-Call-IDs der Unterhaltung - auch die von Runden, die eine Kompression aus dem Request genommen hat (sonst bekaeme ein
    // neuer Aufruf dieselbe ID und der Lese-Waechter hielte die alte, gekuerzte Ausgabe fuer die neue)
    const callIds = new Set<string>(opts.messages.flatMap((m) => (m.toolCalls ?? []).map((c) => c.id)))
    // Rundenschleife (Modell -> Tools -> Modell ...). Laeuft einmal fuer den ganzen Lauf oder - nach set_tasks - je Etappe mit
    // fortgesetztem Verlauf (Welle 30). Alles Rundenlokale (verify-Stand, Ablehnungen, Waechter-Zaehler) lebt hier drin.
    // view: Verlauf beginnt (nach dem Systemprompt) mit headLen Nachrichten, die den komprimierten Stand der gespeicherten Nachrichten
    // covered darstellen (fehlt = alles unkomprimiert; in Etappen wird nichts fuer den naechsten Lauf gemerkt).
    // retryOf: zweiter Versuch einer Etappe, deren erster Versuch Dateien geaendert hat (Welle 13c) - die Aenderungen liegen schon auf der
    // Platte, also gilt der Stand als geaendert und ungeprueft (Abschluss erst nach gruenem verify)
    // Welle 30 Punkt 6: Stand der letzten Rundenschleife (Verlauf, komprimierter Kopf) - die naechste Etappe setzt ihn fort
    type LoopAnchor = { promptTokens: number; count: number; last: ChatMessage }
    type LoopState = { messages: ChatMessage[]; headLen: number; covered: string[]; anchor: LoopAnchor | null }
    let loopState = null as LoopState | null
    const runLoop = async (initial: ChatMessage[], stage?: RunTask, view?: { headLen: number; covered: string[]; anchor?: LoopAnchor | null }, retryOf?: { changed: boolean }): Promise<LoopResult> => {
      let messages = initial
      let headLen = view?.headLen ?? 0
      let covered = view?.covered ?? []
      // Welle 30 Punkt 6: die Etappe setzt den Verlauf fort - die letzte Server-Zaehlung gilt weiter (gleiche Nachrichten-Objekte)
      let anchor: LoopAnchor | null = view?.anchor ?? null
      try {
      // KV-Cache-Diagnose: Fix-Lauf = frischer Kontext (gewollter Neuaufbau), nach einer Kompression ebenso. Welle 30 Punkt 6:
      // Etappen setzen den Verlauf fort (haengen nur an) - kein gewollter Neuaufbau mehr
      let cacheHint: CacheHint | undefined = fresh && !inStages ? 'fresh' : undefined
      // Welle 30 Punkt 6: erste Runde einer Etappe - ist die Kompressionsschwelle fast erreicht, hier EINMAL komprimieren
      const stageStart = !!stage
      let criticRounds = 0 // Welle 12a: Kritiker-Runden dieser Aufgabe/Etappe
      // Welle 12b: Schwierigkeit dieser Aufgabe/Etappe (nach EFFORT_ESCALATE_RED_STREAK x rot in Folge -> schwer), Reflexion nach rot
      let level: Difficulty = 'mittel'
      let redStreak = 0
      // Welle 64: Einmaliger Feststeck-Web-Stupser (auch ohne verify, wenn run_command scheitert oder das Modell kreist)
      let pendingEffort: ChatMessage | null = null
      let pendingReflect: ChatMessage | null = null
      let pendingHypo: ChatMessage | null = null
      let reflectPending = false // nach verify rot: drei Zeilen noch nicht geliefert
      let reflectAskedRound = -1 // Runde, in der verify rot war (erst Antworten DANACH muessen reflektieren)
      let reflectBlocked = false // Aenderungen fuer dieses Rot schon einmal zurueckgehalten (danach nicht mehr)
      let heldUnwritten = false // zurueckgehaltene Aenderung, seitdem nichts geschrieben (Abschluss dann einmal ablehnen)
      let hypotheses: string[] = [] // Hypothesen seit dem letzten gruenen verify
      let thinkAfterRed = false // schwere Aufgabe: nach jedem roten verify wieder nachdenken (adaptiv)
      let round = 0
      let changed = !!retryOf?.changed // Datei geaendert seit letztem gruenem verify
      let everChanged = !!retryOf?.changed
      let changedSinceVerify = !!retryOf?.changed // Datei geaendert seit dem letzten verify (egal ob gruen oder rot)
      let lastVerifyOk: boolean | null = null
      let lastVerifyOutput = 'noch nicht ausgeführt'
      let lastVerifyNeutral = false // letztes verify war NEUTRAL (kein Pruefbefehl, nur Syntax)
      let verifyAttempt = 0
      // Welle 13c: Ablehnungen getrennt gezaehlt (vorher ein gemeinsamer Zaehler ohne Reset): Token-Limit, verify nicht gruen,
      // Waechter (Test-Waechter, offene Punkte). Zurueck auf 0 nach gruenem verify oder einer neuen Aenderung; Reflexion zaehlt nicht.
      let tokenRejections = 0
      let verifyRejections = 0
      let waechterGenannt = false
      let todoRejected = 0 // offene Punkte schon einmal genannt (danach entscheidet der Kritiker, falls an)
      let syntaxRejects = 0 // Welle 17: Kompilier-Riegel, eigener Zaehler (max. SYNTAX_MAX_REJECTIONS, kein Reset bei Fortschritt)
      let lastVerifyTimeout = false // letztes verify: Zeitlimit (eigener Status, kein Rot)
      const onProgress = (): void => {
        tokenRejections = 0
        verifyRejections = 0
        todoRejected = 0
        nudges = 0
      }
      let sameErrorCount = 0
      let lastErrorHash = ''
      // Lernspeicher: rote verify-Ausgabe + Aenderungen bis zum naechsten gruenen verify
      let lastRedOutput: string | null = null
      let fixChanges: string[] = []
      // Welle 9 CORE-A: Fehlerstellen-Nachricht (Datei:Zeile +-Kontext) des letzten roten verify, geht nach den tool-Nachrichten der Runde ans Modell
      let pendingErrorContext: ChatMessage | null = null
      // Welle 12c: bekannte Loesung zum roten verify (nach den Fehlerstellen); gestufte Pruefung: Dateien seit dem letzten vollen
      // verify (relativ), Aenderung seit der letzten Schnellpruefung, Schnellstufen gruen ohne volles verify danach
      let pendingKnownFix: ChatMessage | null = null
      // Welle 51: leise Web-Kurzsuche bei API-/Versions- oder wiederholten Build-Fehlern
      let pendingWebAssist: ChatMessage | null = null
      const webAssistQueried = new Set<string>()
      const tierFiles = new Set<string>()
      let changedSinceTier = false
      let tierGreen = false
      // Welle 8: Schleifen-Waechter. seenReads: Schluessel -> Tool-Call-ID der Erstlesung (+ Datei-Hash bei read_file).
      const seenReads = new Map<string, { callId: string; hash?: string }>()
      let readsSinceChange = 0
      // Welle 18b: Schleifen-Bremse je Rundenschleife (Etappe = frischer Stand). Gedankensaetze der aktuellen Runde fuer den Vergleich.
      const brake = loopGuardOn && !noTools ? new LoopBrake() : null
      let roundThoughts: string[] = []
      /** Beobachtung fuer die Bremse: Pfade absolut im Projekt (gleiche Datei = gleicher Schluessel), lesende Befehle, Ablehnungen des
       *  Benutzers, zurueckgehaltene Aenderungen, Zeitlimits und NEUTRAL-verify zaehlen nicht. */
      const brakeObservation = (call: ToolCall, name: string, ok: boolean, output: string, wrote: string | null): LoopObservation => {
        const args = call.arguments ?? {}
        const cmd = loopCommandOf(name, args)
        const base = cmd && typeof args.cwd === 'string' && args.cwd.trim() ? resolvePath(opts.cwd, args.cwd) : opts.cwd
        const pathKey = (p: string): string => normPathForCompare(resolvePath(base, normLoopPath(p)))
        const neutral = output.startsWith(VERIFY_NEUTRAL)
        const timeout = isVerifyTimeoutOutput(output)
        const readOnly = name === 'run_command' && isReadOnlyCommand(cmd)
        const skip = output === REJECTED_BY_USER || output === REFLECT_MISSING || output === HARNESS_NO_TOOLS || isRawArgs(args) || timeout || (name === 'verify' && neutral && ok)
        const writes = [...(wrote ? [wrote] : []), ...(name === 'run_command' && !readOnly ? commandWrites(cmd) : [])]
        const tDef = getTool(name)
        const isReadTool = READ_TOOL_SET.has(name) && (!tDef || callKind(tDef, args) === 'read')
        // Welle 23: "gleicher Schritt, gleiches Ergebnis" zaehlt auch lesende Befehle (readelf, xxd …); Lese-Tools behandelt der Lese-Waechter
        const repeatIgnore = skip || isReadTool || output === HARNESS_REREAD_NOTE || output.startsWith(HARNESS_LOOP_PREFIX)
        return { round, name, args, ok, output, thoughts: roundThoughts, writes, green: name === 'verify' && ok && !neutral && !timeout, ignore: skip || readOnly, repeatIgnore, pathKey }
      }
      let stagedTasks: RunTask[] | null = null
      // Welle 27: Lese-Buch prueft gegen DIESEN Verlauf (Etappe = frisch; nach Kompression gekuerzte Ausgaben zaehlen nicht)
      ctx.readLedger?.setContextCheck((id) => toolOutputInContext(messages, id))
      ctx.tasksSink = stagesOn && !inStages ? { set: (t) => (stagedTasks = t) } : undefined
      // Welle 13c: leichte Todo-Liste (set_tasks todo=true) - nicht innerhalb einer Etappe (dort ist die Etappe der Punkt)
      // Welle 14: "Plan umsetzen" - Schritte des Plans als Todo-Liste (nur im ersten Durchlauf, nicht in Etappen)
      const seed = resumedTodos ?? planSeed
      let todoList: RunTask[] | null = !stage && !inStages && seed?.length ? seed.map((t) => ({ ...t, files: [...t.files] })) : null
      if (todoList) emit({ type: 'tasks', runId, tasks: todoList.map((x) => ({ ...x, files: [...x.files] })), todo: true })
      ctx.todoSink = !inStages && opts.mode !== 'plan'
        ? { set: (t) => { todoList = t; emit({ type: 'tasks', runId, tasks: t.map((x) => ({ ...x, files: [...x.files] })), todo: true }) }, get: () => todoList ?? [] }
        : undefined
      /** Offene Punkte: Todo-Liste (open/running) und Notizblock ("- [ ]", "TODO"). In Etappen nicht den Notizblock: er gilt fuer den
       *  ganzen Lauf und nennt oft Punkte spaeterer Etappen (die Etappenliste fuehrt dort der Harness). */
      const openItems = (): string[] => openTaskTitles(todoList) // Welle 85: der Notizblock wird nicht mehr nach „TODO“ durchsucht

      // Welle 13b: echte Tokenzahl - usage.prompt_tokens der letzten Antwort (gesendeter Prompt inkl. Systemprompt und Tools) plus
      // (Welle 72: kalibrierte) Schaetzung der seither angehaengten Nachrichten. Nach einer Kompression (Verlauf vorne anders) gilt wieder die kalibrierte Schaetzung.
      const updateStats = (): void => {
        const a = anchor
        const ok = !!a && messages.length >= a.count && messages[a.count - 1] === a.last
        stats.usedTokens = ok ? a!.promptTokens + Math.round(estimateMessagesTokens(messages.slice(a!.count), keptOpt) * calibration) : Math.round((estimateMessagesTokens(messages, keptOpt) + toolsTokens) * calibration)
        stats.usedPct = Math.min(100, Math.round((stats.usedTokens / Math.max(1, contextWindow)) * 1000) / 10)
      }

      // verify-Ergebnis verbuchen (Modell-Aufruf und Auto-Verify des Harness teilen diese Logik)
      // partial = rote Schnellstufe der gestuften Pruefung (kein volles verify: keine Testanzahl, kein rot->gruen-Nachweis)
      /** Verschobene Pruefung zu Ende? Dann gilt ihr Ergebnis wie jedes andere - ausser seither wurde etwas geaendert (dann prueft Forge neu). */
      const verschobenePruefung = async (warten: boolean): Promise<void> => {
        if (!movedVerify) return
        const { id, at, t0 } = movedVerify
        if (warten) {
          emit({ type: 'tool_pending', runId, index: 0, name: 'verify' })
          await state.background.ende(id, signal)
          if (state.aborted) throw new Error('abgebrochen')
        }
        const p = state.background.list().find((x) => x.id === id)
        if (p?.running) return
        movedVerify = null
        if (p && at === mutations && !p.killed) await recordVerify(p.exitCode === 0, state.background.tail(id), t0)
      }
      const recordVerify = async (ok: boolean, output: string, t0: number, partial = false): Promise<void> => {
        verifyAttempt++
        tierGreen = false
        if (!partial) tierFiles.clear()
        lastVerifyOk = ok
        lastVerifyOutput = output
        changedSinceVerify = false
        // Welle 92: nur ein volles verify des Pruefbefehls mit ganzer Ausgabe taugt fuer den Vergleich mit dem Stand vor dem Auftrag
        letztePruefung = !partial && verifyCommand && (ok ? output.startsWith('VERIFY GRÜN') : output.startsWith('VERIFY ROT (exit ')) ? { befehl: verifyCommand, ausgabe: output, ok, fremd: false } : null
        if (letztePruefung) {
          const rote = ok ? 0 : parseTestCount(output)?.failed
          if (typeof rote === 'number') wenigsteRote = wenigsteRote === null ? rote : Math.min(wenigsteRote, rote)
        }
        // Welle 13c: Zeitlimit = eigener Status, kein Rot (keine Reflexion, kein Fingerabdruck, keine Repro-/Test-Waechter-Werte)
        lastVerifyTimeout = !partial && isVerifyTimeoutOutput(output)
        if (lastVerifyTimeout) {
          lastVerifyNeutral = false
          emit({ type: 'verify_result', runId, ok: false, command: verifyCommand ?? '', output, durationMs: Date.now() - t0, attempt: verifyAttempt, timeout: true })
          return
        }
        if (ok) {
          // Pruefung Welle 13c: Fortschritt nur, wenn seit dem letzten gruenen verify etwas geaendert wurde - sonst setzte ein
          // wiederholtes verify ohne Aenderung Hinweise und Ablehnungen (offene Punkte, Waechter) immer wieder auf 0 (Schleife bis zum
          // Rundenlimit statt Ende mit Grund)
          if (changed) onProgress()
          changed = false
        }
        // Kein Pruefbefehl: NEUTRAL (nur Syntax) - kein Rot: keine Reflexion, kein Fingerabdruck, kein Repro-/Test-Waechter-Stand
        const neutral = !partial && output.startsWith(VERIFY_NEUTRAL)
        lastVerifyNeutral = neutral
        if (neutral) {
          emit({ type: 'verify_result', runId, ok, command: '', output, durationMs: Date.now() - t0, attempt: verifyAttempt, neutral: true })
          return
        }
        emit({ type: 'verify_result', runId, ok, command: verifyCommand ?? '', output, durationMs: Date.now() - t0, attempt: verifyAttempt })
        // Welle 12a: Testanzahl fuer den Test-Waechter, volles verify fuer den rot->gruen-Nachweis
        if (testGuardOn && !partial) {
          lastTestCount = parseTestCount(output)
          testBaseline = mergeBaseline(testBaseline, lastTestCount)
        }
        // Welle 12b: rote Serie -> Denkaufwand hoch (Hinweis + Nachdenken), Reflexion verlangen; gruen setzt alles zurueck
        if (ok) {
          redStreak = 0
          reflectPending = false
          hypotheses = []
        } else {
          redStreak++
          if (effortOn) {
            if (redStreak % EFFORT_ESCALATE_RED_STREAK === 0) {
              level = 'schwer'
              const errLine = output.split(/\r?\n/).find((l) => /error|fail|×|assertion|exception/i.test(l)) ?? ''
              const freshNote = redStreak >= FRESH_RETRY_STREAK
                ? `\n\n${buildFreshRetryNote({ streak: redStreak, originalTask: originalTask || aufgabe, lastErrorLine: errLine, recentFiles: fixChanges })}`
                : ''
              pendingEffort = msg('user', escalateNote(redStreak) + freshNote)
              emit({ type: 'loop_guard', runId, kind: 'effort', detail: `Denkaufwand erhöht: ${redStreak}× rot in Folge (Frischer Ansatz)` })
            } else if (level === 'schwer') thinkAfterRed = true
          }
          if (reflectOn) {
            reflectPending = true
            reflectAskedRound = round
            reflectBlocked = false
            pendingReflect = msg('user', REFLECT_REQUEST)
          }
        }
        if (!ok) {
          if (lastRedOutput === null) { fixChanges = []; seitRot = new Set() }
          lastRedOutput = output
          // Welle 9 CORE-A: Datei:Zeile aus der Ausgabe ziehen und die Stellen mit Kontext mitgeben (kein Suchen, kein Lesen)
          if (opts.errorContext !== false) {
            try {
              const ctxText = formatErrorContext(parseErrorSites(output, opts.cwd), opts.cwd)
              pendingErrorContext = ctxText ? msg('user', ctxText) : null
            } catch {
              pendingErrorContext = null
            }
          }
          // Welle 12c: gleicher (oder sehr aehnlicher) Fehler schon einmal geloest -> gelernte Loesung als Hinweis
          if (knownFixesOn) {
            try {
              const fix = findKnownFix(opts.memory, output, opts.cwd, shownFixes)
              if (fix) {
                shownFixes.add(fix.point.id)
                pendingKnownFix = msg('user', knownFixNote(fix))
                emit({ type: 'loop_guard', runId, kind: 'known_fix', detail: fix.point.title.slice(0, 200) })
              }
            } catch { /* Lernspeicher nicht lesbar -> ohne Hinweis */ }
          }
          // Welle 51: bei API-/Versions-Fehlern oder ab 2. rotem verify in Folge kurz bei SearXNG nachschlagen (max. ~3,5 s, nie fatal)
          if (opts.mode !== 'plan' && opts.web?.autoErrorResearch === true && opts.noErrorResearch !== true) {
            try {
              const assist = await runErrorWebAssist({
                verifyOutput: output,
                cwd: opts.cwd,
                repeated: redStreak >= 2,
                web: opts.web,
                alreadyQueried: webAssistQueried,
                signal
              })
              if (assist) pendingWebAssist = msg('user', assist.text)
            } catch { /* Web-Assist ist optional und bricht verify nie ab */ }
          }
        } else {
          // Welle 85: rot -> Änderung -> grün ist eine Tatsache für den Arbeitsstand (Fingerabdruck der Meldung, erste Fehlerzeile, die seit
          // Rot geänderten Dateien). Kein Modellaufruf mehr, der daraus eine Regel ableitet.
          const dateien: string[] = seitRot ? [...(seitRot as Set<string>)] : []
          if (lastRedOutput !== null && dateien.length) {
            const meldung = coreErrorText(lastRedOutput).slice(0, 200)
            if (meldung) emit({ type: 'behoben', runId, key: errorKey(lastRedOutput), meldung, dateien: dateien.slice(0, 20) })
          }
          lastRedOutput = null
          fixChanges = []
          seitRot = null
        }
      }
      // Gleiche-Fehler-Erkennung: liefert beim 3. gleichen roten verify den Hinweis zum Ansatzwechsel
      const sameErrorHint = (ok: boolean, output: string): ChatMessage | null => {
        if (ok || output.startsWith(VERIFY_NEUTRAL) || isVerifyTimeoutOutput(output)) {
          sameErrorCount = 0
          lastErrorHash = ''
          return null
        }
        const h = hashVerifyOutput(output)
        sameErrorCount = h === lastErrorHash ? sameErrorCount + 1 : 1
        lastErrorHash = h
        if (sameErrorCount === 3) {
          sameErrorCount = 0
          return msg('user', HARNESS_SAME_ERROR)
        }
        return null
      }
      // Welle 14 Teil 2: FORGE.md der Unterordner, die ein Tool "betritt" (Pfad-Argument von read_file, write_file, edit_file,
      // list_files, outline, grep). Steht die Einblendung schon im aktuellen Kontext (bzw. in dieser Ausgabe), nicht noch einmal.
      const subfolderRulesFor = (name: string, args: Record<string, unknown>, out: string): string => {
        if (!SUBRULE_TOOLS.has(name) || typeof args.path !== 'string' || !args.path.trim()) return ''
        const abs = fileTarget(orte, args.path)
        if (!abs) return ''
        let isDir = name === 'list_files'
        try { isDir = statSync(abs).isDirectory() } catch { /* neue/geloeschte Datei: Ordner der Datei */ }
        const notes: string[] = []
        for (const r of subfolderRules(opts.cwd, abs, isDir)) {
          const marker = subRulesMarker(r.rel)
          // Pruefung Welle 15 Punkt 8: Windows/macOS - Gross/Klein egal (sonst dieselbe FORGE.md doppelt)
          if (hasSubRulesMarker(out, marker) || messages.some((m) => hasSubRulesMarker(m.content, marker))) continue
          notes.push(subRulesNote(r.rel, r.text))
        }
        return notes.length ? `\n\n${notes.join('\n\n')}` : ''
      }
      // Welle 8 reread-Waechter: identischer Lesevorgang, dessen Ausgabe noch unverkuerzt im Verlauf steht -> nicht ausfuehren.
      // read_file: nur wenn die Datei seit dem Lesen unveraendert ist (Hash des aktuellen Inhalts = Hash beim Lesen).
      const rereadHit = async (name: string, args: Record<string, unknown>, key: string): Promise<boolean> => {
        const prev = seenReads.get(key)
        if (!prev) return false
        if (name === 'read_file' && args.git_diff !== true) {
          const abs = fileTarget(orte, args.path)
          if (!abs) return false
          if (!prev.hash) {
            // Welle 9 Lese-Diaet: Umriss-Lesungen haben keinen Hash; identischer Umriss im Verlauf zaehlt trotzdem als Wiederholung
            const oldOutline = messages.find((m) => m.role === 'tool' && m.toolCallId === prev.callId)
            return !!oldOutline && oldOutline.content.includes('Umriss statt Volltext') && !isShortenedToolOutput(oldOutline.content)
          }
          let cur: string
          try {
            cur = hashText(await leseText(abs)) // Welle 86: wie read_file in der Kodierung der Datei
          } catch {
            return false
          }
          if (cur !== prev.hash) return false
        }
        const old = messages.find((m) => m.role === 'tool' && m.toolCallId === prev.callId)
        return !!old && !isShortenedToolOutput(old.content)
      }

      // Welle 8 adaptives Denken: erste Runde denkt (Zusammenhaenge), danach handeln; nach "Ansatz wechseln" wieder denken.
      let thinkNext = true
      let forceNoThink = false
      let emptyRetries = 0
      let titelNur = '' // Welle 85: Titeltext einer Antwort, die nur aus dem Titel-Tag bestand
      // Welle 13c: der Benutzer hat in der letzten Tool-Runde eine Freigabe abgelehnt - eine Antwort ohne Tool-Call gilt dann als
      // Abschluss (das Modell hoert auf, weil der Benutzer es so will; kein Hinweis "Kein Tool-Call")
      let userRefused = false
      // Welle 74: Antwort, nach der das Modell zuletzt angestossen wurde (wiederholt es sie nur, ist der Lauf fertig)
      let angestossen = ''
      let nurGeantwortet = false // Welle 84: angestossen wurde nach einer Antwort zwischendurch - dieselbe Antwort noch einmal ist kein Abschluss

      const pushHarness = (m: ChatMessage): void => {
        messages.push(m)
        emit({ type: 'message', runId, message: m })
      }
      // Welle 14: Steuern waehrend des Laufs - anliegende Nachrichten des Benutzers vor der naechsten Modellrunde einspeisen
      // (als Nutzer-Nachricht mit unsichtbarem Harness-Hinweis, nur angehaengt -> KV-Cache bleibt). Der Lauf bricht nicht ab.
      const injectSteer = (): number => {
        for (const t of state.background.takeNotes(opts.maxOutputLines)) pushHarness(msg('user', t)) // Welle 74: verschobener Befehl ist fertig
        if (zwischenOn && !steerWartet()) {
          if (!opts.steer?.pending()) state.interruptWanted = false // „Jetzt senden“, dann doch zurueckgezogen
          return 0
        }
        const items = (opts.steer?.take() ?? []).filter((x) => x.text.trim() || x.attachments?.length)
        state.interruptWanted = false // Welle 47: alles Wartende ist jetzt drin - "Jetzt senden" ist erfuellt
        state.ruf = null
        if (zwischenOn && items.length) {
          zw.erinnert = false
          if (zw.modellSprach) zw.aktiv = true
          angestossen = '' // die Antwort darauf steht immer da, auch wenn sie wie die vorige klingt
          nurGeantwortet = false
        }
        for (const [i, it] of items.entries()) {
          const text = it.text.trim()
          const lastStep = [...messages].reverse().find((m) => m.role === 'assistant' && m.toolCalls?.length)?.toolCalls?.at(-1)
          const lastArg = lastStep ? String(lastStep.arguments?.path ?? lastStep.arguments?.command ?? lastStep.arguments?.query ?? '').trim().slice(0, 80) : ''
          const resumeHint = lastStep ? `${lastStep.name}${lastArg ? ` ${lastArg}` : ''}` : undefined
          // Welle 84: bevor das Modell in diesem Auftrag etwas geschrieben hat, gehoert die Nachricht einfach zum Auftrag
          const art = !zwischenOn ? undefined : !zw.modellSprach || noTools ? 'start' : i < items.length - 1 ? 'mehr' : 'antwort'
          pushHarness(steerMessage(it, resumeHint, art))
          if (art && art !== 'start') { zw.offen.push(it.id); zw.direkt = true }
          emit({ type: 'steer', runId, id: it.id, text, state: 'injected', ...(zwischenOn ? { zwischen: true as const } : {}) })
          const hinweis = aufgabeMitZitat(text, it.zitate)
          steerLog.push(hinweis.slice(0, 500))
          taskText += `\n\n(Hinweis des Benutzers während des Laufs: ${hinweis.slice(0, 2000)})`
        }
        if (items.length) {
          nudges = 0 // neue Anweisung: Hinweise "Kein Tool-Call" wieder voll
          thinkNext = true // neue Anweisung: einmal nachdenken (adaptiv)
          brake?.reset() // Welle 18b: neue Anweisung des Benutzers = neue Lage, die Serie beginnt von vorn
          haenger = 0
        }
        return items.length
      }
      // Harness-Nachrichten nach einem verify bzw. am Ende einer Runde. Reihenfolge: Fehlerstellen -> (12b) Reflexion ->
      // Denkaufwand -> gleiche Hypothese -> "Derselbe Fehler zum 3. Mal". Nachdenken wieder an, wenn ein Ansatzwechsel ansteht.
      const flushPending = (sameErr: ChatMessage | null): void => {
        if (pendingErrorContext) { pushHarness(pendingErrorContext); pendingErrorContext = null }
        if (pendingKnownFix) { pushHarness(pendingKnownFix); pendingKnownFix = null }
        if (pendingWebAssist) { pushHarness(pendingWebAssist); pendingWebAssist = null }
        if (pendingReflect) { pushHarness(pendingReflect); pendingReflect = null }
        if (pendingEffort) { pushHarness(pendingEffort); pendingEffort = null; thinkNext = true }
        if (thinkAfterRed) { thinkAfterRed = false; thinkNext = true }
        if (pendingHypo) { pushHarness(pendingHypo); pendingHypo = null; thinkNext = true }
        if (sameErr) { pushHarness(sameErr); thinkNext = true }
      }
      /**
       * Welle 92: Ist das letzte volle verify NUR wegen Tests rot, die schon vor dem Auftrag rot waren? null = kein Vergleich moeglich
       * (rot bleibt rot). Fragt die Quelle hoechstens einmal je Auftrag - das kann EINEN Prueflauf in einer Wegwerf-Kopie kosten.
       * Bei „nur vorher rot“ steht einmal ein sichtbarer Vermerk im Verlauf (hinten angehaengt).
       */
      const vorherRot = async (): Promise<{ nurVorher: boolean; bekannt: string[] } | null> => {
        const p = letztePruefung
        if (!opts.vorherRot || !p || p.ok || lastVerifyOk !== false || lastVerifyNeutral || lastVerifyTimeout || changedSinceVerify || p.ausgabe !== lastVerifyOutput) return null
        // Gegenprobe: Lagen ohne Aussagekraft - dann auch kein Prueflauf in einer Kopie
        const jetzt = rotBild(p.ausgabe, false)
        if (!vergleichbar(p.befehl, p.ausgabe) || (wenigsteRote !== null && (!jetzt.zahl || jetzt.zahl.failed > wenigsteRote))) return null
        if (!vorherBild) {
          emit({ type: 'tool_pending', runId, index: 0, name: 'verify', path: 'Stand vor dem Auftrag' })
          // Stopp wirkt sofort: die Quelle raeumt im Hintergrund auf (ihr Ergebnis braucht dann niemand mehr)
          let stopp = (): void => {}
          const gestoppt = new Promise<null>((r) => { stopp = () => r(null); if (signal.aborted) r(null); else signal.addEventListener('abort', stopp, { once: true }) })
          const bild = await Promise.race([opts.vorherRot.ermitteln(p.befehl, { timeoutSec: verifyTimeoutOf(ctx), signal }).catch(() => null), gestoppt])
          signal.removeEventListener('abort', stopp)
          if (state.aborted) throw new Error('abgebrochen')
          vorherBild = { befehl: p.befehl, bild }
        }
        if (vorherBild.befehl !== p.befehl) return null
        const u = nurVorherRot(vorherBild.bild, jetzt)
        if (u.nurVorher) {
          p.fremd = true
          if (vorherVermerkt !== p.ausgabe) {
            vorherVermerkt = p.ausgabe
            const vermerk = msg('assistant', vorherRotVermerk(u.bekannt))
            messages.push(vermerk)
            emit({ type: 'message', runId, message: vermerk })
          }
        }
        return u
      }
      // Welle 12a: Qualitaets-Tor vor dem Abschluss. null = neue Arbeitsrunde (Nachricht ist angehaengt).
      // Reihenfolge: rot->gruen-Nachweis (billig) -> Test-Waechter (deterministisch) -> offene Punkte (13c) -> Kritiker-Runde (Modellaufruf).
      // gate: 'verified' = verify gruen/neutral nach der letzten Aenderung, 'unverified' = keine Aenderung bzw. "ohne verify",
      // 'timeout' = verify hat das Zeitlimit ueberschritten (kein Rot, Abschluss mit verifyGreen false).
      // Welle 17: rote Kompilier-Stellen beim Abschluss. Rote Eintraege werden neu geprueft (ein Fix in einer anderen Datei - z. B.
      // der einbindenden .cpp - loest sie so auch), danach einmal der Abschluss-Build (nur nach Aenderungen seit dem letzten Build).
      const compileRed = async (gate: 'verified' | 'unverified' | 'timeout'): Promise<CompileRedItem[]> => {
        const red: CompileRedItem[] = []
        // Gegenpruefung F1: verify hat den echten Build (cmake --build build ...) nach der letzten Aenderung gruen ausgefuehrt ->
        // rote Einzel-Syntaxpruefungen (andere Flags/Standard als das Projekt) zaehlen nicht mehr, der echte Build hat Vorrang
        if (syntaxRed.size && gate === 'verified' && !lastVerifyNeutral && lastVerifyOk === true && !changed && !tierGreen) {
          const plan = finalBuildPlan(opts.cwd)
          if (plan && verifyCoversBuild(verifyCommand, plan)) {
            emit({ type: 'loop_guard', runId, kind: 'compile', detail: `Prüfung (${plan.core}) ist nach der letzten Änderung grün – rote Syntaxprüfung verworfen (${[...syntaxRed.keys()].join(', ')})`.slice(0, 300) })
            syntaxRed.clear()
            return red
          }
        }
        let rechecks = 0
        for (const [rel, e] of [...syntaxRed]) {
          if (state.aborted) throw new Error('abgebrochen')
          if (!existsSync(e.abs)) { syntaxRed.delete(rel); continue }
          // viele rote Dateien: nur die ersten 3 neu pruefen (Zeit: je bis 15 s + 60 s einbindende Dateien), der Rest gilt mit der letzten Meldung weiter als rot
          if (++rechecks > 3) { red.push({ label: rel, brief: e.brief, flags: e.flags }); continue }
          const s0 = Date.now()
          const sc = await syntaxCheck(e.abs, heimatVon(orte, e.abs), undefined, signal, { dependents: true })
          if (state.aborted) throw new Error('abgebrochen')
          if (sc.skipped || sc.ok) { syntaxRed.delete(rel); if (!sc.skipped) emit({ type: 'syntax_check', runId, path: rel, ok: true, output: sc.output, durationMs: Date.now() - s0 }); continue }
          const brief = sc.brief ?? sc.output.slice(0, 2000)
          syntaxRed.set(rel, { abs: e.abs, brief, flags: sc.flags })
          red.push({ label: rel, brief, flags: sc.flags })
        }
        if (red.length || !finalBuildOn || !everChanged) return red
        const plan = finalBuildPlan(opts.cwd)
        if (!plan) return red
        // verify hat denselben Build nach der letzten Aenderung schon gruen ausgefuehrt -> kein zweiter Build
        if (gate === 'verified' && !lastVerifyNeutral && verifyCoversBuild(verifyCommand, plan)) return red
        if (lastFinalBuild?.at === mutations) return lastFinalBuild.red ? [lastFinalBuild.red] : red
        emit({ type: 'tool_pending', runId, index: 0, name: 'run_command', path: `Abschluss-Build: ${plan.command}` })
        const b = await runFinalBuild(opts.cwd, plan, FINAL_BUILD_TIMEOUT_SEC, signal)
        if (state.aborted) throw new Error('abgebrochen')
        const label = `Abschluss-Build (${plan.command})`
        if (b.status === 'skipped') {
          emit({ type: 'loop_guard', runId, kind: 'compile', detail: b.note })
          lastFinalBuild = { at: mutations, red: null }
          return red
        }
        emit({ type: 'syntax_check', runId, path: label, ok: b.status === 'ok', output: b.output || `${plan.command}: ok`, durationMs: b.durationMs })
        lastFinalBuild = { at: mutations, red: b.status === 'red' ? { label, brief: b.brief } : null }
        return lastFinalBuild.red ? [lastFinalBuild.red] : red
      }
      const finishGate = async (content: string, gate: 'verified' | 'unverified' | 'timeout' = 'verified', o: { skipTodos?: boolean } = {}): Promise<LoopResult | null> => {
        const verified = gate === 'verified'
        // Welle 17: harter Kompilier-Riegel (vor allen anderen Waechtern). Echte Rueckfrage an den Benutzer blockiert er nicht.
        if (!o.skipTodos) {
          const red = await compileRed(gate)
          if (red.length) {
            const files = red.map((x) => x.label).join(', ')
            if (syntaxRejects >= SYNTAX_MAX_REJECTIONS) {
              // Gegenpruefung F1: Endgrund nennt Standard/Flags der Pruefung (falscher Standard ist so sofort sichtbar)
              const flagNote = compileFlagsNote(red)
              emit({ type: 'loop_guard', runId, kind: 'compile', detail: `Kompilierfehler ungelöst – Abschluss nach ${SYNTAX_MAX_REJECTIONS} Ablehnungen mit Warnung (${files})`.slice(0, 300) })
              return { status: 'incomplete', finalMessage: `${content}\n\n⚠ Kompilierfehler ungelöst: ${files}${flagNote ? `\n${flagNote}` : ''}`, verifyGreen: false, reason: 'compile_red', reasonDetail: `(${files.slice(0, 240)}${flagNote ? `; ${flagNote}` : ''})`, changed: everChanged }
            }
            syntaxRejects++
            emit({ type: 'loop_guard', runId, kind: 'compile', detail: `Abschluss abgelehnt (${syntaxRejects}/${SYNTAX_MAX_REJECTIONS}): ${files}`.slice(0, 300) })
            pushHarness(msg('user', compileRejectNote(red, syntaxRejects)))
            return null
          }
        }
        if (verified && testGuardOn && !lastVerifyNeutral) {
          const changes = await currentChanges()
          const gone = deletedByCommand.filter((f) => { const abs = fileTarget(orte, f); return !abs || !existsSync(abs) })
          const g = checkTestGuard({ baseline: testBaseline, current: lastTestCount, changes, deletedByCommand: gone })
          if (!g.ok) {
            emit({ type: 'loop_guard', runId, kind: 'test_guard', detail: g.reasons.join(' ') })
            // Welle 85: einmal als Tatsache; bleibt das Modell dabei, endet der Auftrag mit sichtbarem Vermerk
            if (!waechterGenannt) {
              waechterGenannt = true
              pushHarness(msg('user', testGuardNote(g.reasons)))
              return null
            }
            const vermerk = msg('assistant', `Test-Wächter: ${g.reasons.join(' ')}`)
            messages.push(vermerk)
            emit({ type: 'message', runId, message: vermerk })
          }
        }
        // Welle 13c/85: offene Punkte der Todo-Liste - einmal je Auftrag als Tatsache nennen; danach prueft der Kritiker (auch ohne Diff),
        // ob die Aufgabe trotzdem fertig ist. Ohne Kritiker gilt die Entscheidung des Modells: der Auftrag endet mit „Offen: …“, nie als fertig.
        const open = o.skipTodos ? [] : openItems()
        if (open.length && todoRejected === 0) {
          todoRejected++
          emit({ type: 'loop_guard', runId, kind: 'todo', detail: open.join(' | ').slice(0, 200) })
          pushHarness(msg('user', openTodoNote(open)))
          return null
        }
        // Pruefung Welle 12: ohne sichtbaren Diff (nur Befehle wie "npm test" bei einer Frage) keine Kritiker-Runde - der Kritiker
        // haette nichts zu pruefen und koennte eine Frage in eine Arbeitsrunde verwandeln (Welle 13c: ausser es sind Punkte offen)
        // Diff-Pruefung nur nach gruenem verify (wie bisher); bei offenen Punkten auch ohne verify/Diff
        const criticChanges = criticOn && criticRounds < CRITIC_MAX_ROUNDS && (verified || open.length) ? await currentChanges() : []
        const redFlags = criticChanges.length ? diffRedFlags(criticChanges) : []
        // Welle 35: ist verify gruen, nichts offen und der Diff frei von Platzhaltern/TODOs, spart criticSkipGreen die Zusatzrunde
        const skipCleanGreen = opts.criticSkipGreen === true && verified && !open.length && !redFlags.length
        // Pruefung Welle 13c: bei offenen Punkten den Diff mitgeben, auch ohne gruenes verify (sonst stand dort "kein Diff verfügbar")
        // Welle 72: Aenderungen, die noch oben im Verlauf stehen, nur mit Dateinamen nennen (das Modell hat sie gerade geschrieben)
        const mine = new Set(runMessages.map((m) => m.toolCalls)) // nur Aufrufe DIESES Laufs (Kompression kopiert Nachrichten, die Aufruf-Liste bleibt dieselbe)
        const editPaths = messages.flatMap((m) => (m.toolCalls && mine.has(m.toolCalls) ? m.toolCalls : [])).filter((c) => isFileEditTool(c.name)).map((c) => ({ name: c.name, path: String(c.arguments?.path ?? '') }))
        const split = !skipCleanGreen && criticChanges.length && (verified || open.length)
          ? splitKnownChanges(criticChanges, editPaths, (a, b) => !!a && normPathForCompare(resolvePath(opts.cwd, a)) === normPathForCompare(resolvePath(opts.cwd, b)))
          : { known: [], unknown: [] }
        const criticDiff = split.unknown.length ? buildChangeDiff(split.unknown) : ''
        const criticKnown = split.known.map(changeSummary)
        if (!skipCleanGreen && (criticDiff || criticKnown.length || (open.length && criticOn && criticRounds < CRITIC_MAX_ROUNDS))) {
          criticRounds++
          // Etappe: nur diese Etappe pruefen - spaetere Etappen der Gesamtaufgabe sind kein Mangel (sonst arbeitet Etappe 1 alles ab)
          const task = stage
            ? `Etappe: ${stage.title}${stage.files.length ? ' – ' + stage.files.join(', ') : ''}\nPrüfe NUR diese Etappe. Punkte der Gesamtaufgabe, die zu späteren Etappen gehören, sind KEIN Mangel.\n\nGesamtaufgabe (nur zur Einordnung):\n${aufgabeJetzt()}`
            : aufgabeJetzt()
          const cm = msg('user', criticPrompt(task, criticDiff, redFlags, criticRounds, CRITIC_MAX_ROUNDS, open, criticKnown))
          emit({ type: 'tool_pending', runId, index: 0, name: 'critic', path: 'eigene Änderungen' }) // UI: "Prüft eigene Änderungen …"
          let verdict: ReturnType<typeof parseCriticVerdict>
          let answer = ''
          let answerTag: ChatMessage['titleTag']
          try {
            // Gleiche Tool-Liste wie sonst (KV-Cache); Tool-Aufrufe in der Antwort zaehlen als "kein Urteil". Denken an (adaptiv).
            // Welle 72: mit Denk-Budget wie die uebrigen Runden (eigene Vorgabe des Benutzers gewinnt, wenn sie kleiner ist)
            const own = opts.model.reasoningBudget ?? 0
            const r = await gated((s) => gebremst(bremseAn(), { model: opts.model, messages: [...messages, cm], tools: openAiTools, signal: s, noThinking: opts.model.thinking === 'adaptive' ? false : undefined, reasoningBudget: own > 0 ? Math.min(own, CRITIC_THINK_BUDGET) : CRITIC_THINK_BUDGET, cacheTag: 'Kritiker' }, {}, chatCompletion)) // Welle 69: Bilder bleiben im Verlauf (KV-Cache)
            if (state.aborted) throw new Error('abgebrochen')
            const cut = takeTitleTags(r.content.replace(/<tool_call>[\s\S]*$/, '').trim(), '') // gleicher Systemprompt: auch hier kann ein Titel-Tag stehen
            answer = cut.content
            answerTag = cut.titleTag
            verdict = r.toolCalls.length || r.content.includes('<tool_call>') ? { ok: true, findings: '', unclear: true } : parseCriticVerdict(answer)
          } catch (e) {
            if (state.aborted) throw e
            emit({ type: 'error', runId, message: `Kritiker-Runde übersprungen (${fehlerKurz(e)})`, fatal: false })
            verdict = { ok: true, findings: '', unclear: true }
          }
          emit({ type: 'loop_guard', runId, kind: 'critic', detail: verdict.ok ? (verdict.unclear ? 'kein eindeutiges Urteil – Abschluss angenommen' : 'keine Mängel gefunden') : verdict.findings.split('\n')[0].slice(0, 200) })
          if (!verdict.ok) {
            // Befund: Pruefauftrag + Antwort + Arbeitsauftrag bleiben im Verlauf (gueltige Reihenfolge user/assistant/user)
            pushHarness(cm)
            pushHarness(msg('assistant', answer, answerTag ? { titleTag: answerTag } : {}))
            pushHarness(msg('user', criticFindingNote(verdict.findings)))
            thinkNext = true
            return null
          }
        } else if (open.length) {
          // offene Punkte, kein Kritiker: das Modell wusste davon und bleibt dabei - unvollstaendig mit sichtbarem Grund ("Weiter" moeglich)
          return { status: 'incomplete', finalMessage: content, verifyGreen: false, reason: 'open_todos', reasonDetail: `(Offen: ${open.join('; ').slice(0, 300)})`, changed: everChanged }
        }
        const green = gate === 'verified' ? true : gate === 'timeout' ? false : lastVerifyOk === true && !changed
        return { status: 'success', finalMessage: content, verifyGreen: green, changed: everChanged }
      }
      for (round = 0; round < opts.maxToolRounds; round++) {
        antwortNr++
        if (state.aborted) throw new Error('abgebrochen')
        // Lauf ohne Tools: besteht das Modell zweimal auf Werkzeugen, endet der Lauf (statt bis maxToolRounds zu kreisen)
        if (noTools && noToolRounds >= 2) {
          // sichtbar im Chat (nicht nur als Toast): eine Antwort-Nachricht des Laufs
          const text = `Dein Stichwort „${noToolsLabel}“ sperrt Werkzeuge für diesen Auftrag; das Modell wollte trotzdem welche benutzen.`
          const m = msg('assistant', text)
          messages.push(m)
          emit({ type: 'message', runId, message: m })
          return { status: 'incomplete', finalMessage: text, verifyGreen: false, reason: 'tools_refused', changed: everChanged }
        }
        // Welle 14: Nachrichten des Benutzers waehrend des Laufs vor dieser Runde einspeisen
        await verschobenePruefung(false)
        injectSteer()
        // Welle 84: unterbrochen, aber die Nachricht wurde gerade noch zurueckgezogen - nie mit einer Antwort des Modells am Ende weiterfragen
        if (zwischenOn && messages[messages.length - 1]?.role === 'assistant' && !messages[messages.length - 1]!.toolCalls?.length) pushHarness(msg('user', opts.mode === 'plan' ? HARNESS_ZWISCHEN_PLAN : HARNESS_ZWISCHEN_WEITER))
        // Leere Antwort (nur Denktext) -> einmal ohne Nachdenken wiederholen (nur Request-Feld, Prompt-Praefix bleibt -> KV-Cache)
        const retryNoThink = forceNoThink
        const noThinking = retryNoThink ? true : opts.model.thinking === 'adaptive' ? !thinkNext : undefined
        forceNoThink = false
        thinkNext = false
        // Kompression vor dem Request (Welle 13b: ab n_ctx − 20000 Prompt-Tokens, Reserve fuer Denken + Antwort)
        // Gegenpruefung F11: force = der Server hat "Kontext zu gross" gemeldet (echtes Fenster kleiner als angenommen) -> sofort
        // komprimieren, auch unter der Schwelle; Ziel dann deutlich unter dem tatsaechlich gesendeten Stand
        // Welle 27 Punkt 15: piggyback = der Platz ist ohnehin leer/fremd - nur alte Tool-Ausgaben kuerzen (kein Modellaufruf), Ziel klein
        const compressNow = async (force = false, piggyback = false, early = false): Promise<void> => {
          // Welle 61: Hybrid-Append-Only-Schutz (Qwen 4 35B-A3B) - unterhalb der echten Schwelle keine vorzeitige
          // In-Place-Kompression, damit Hybrid-KV-Checkpoints nicht unnoetig verworfen werden.
          if (early && !force && !piggyback && isHybridModel(familyOf(opts.model)) && stats.usedTokens < limits.compressAt) {
            return
          }
          const before = stats.usedTokens
          // Gespeicherte Nachrichten, die dieser Request darstellt (fuer den naechsten Lauf: denselben komprimierten Stand wieder nehmen)
          const coveredNow = [...covered, ...messages.slice(1 + headLen).flatMap(coverKeys)]
          const target = piggyback ? PIGGYBACK_TARGET_TOKENS : force ? Math.min(limits.compressAt * COMPRESS_TARGET_FACTOR, before * 0.5) : limits.compressAt * COMPRESS_TARGET_FACTOR
          const orig = messages
          anchor = null // Verlauf vorne geaendert: die letzte Server-Zaehlung passt nicht mehr
          let method: CompressMethod = 'drop_tool_outputs'
          if (piggyback) {
            for (const keep of [KEEP_TOOL_ROUNDS, 2, 1]) {
              messages = dropToolOutputs(orig, keep)
              updateStats()
              if (stats.usedTokens < target) break
            }
          } else {
            messages = compactHistory(orig, limits.compressAt * COMPRESS_KEEP_SHARE)
            updateStats()
          }
          if (piggyback && stats.usedTokens > before * 0.9) {
            // nichts Nennenswertes zu kuerzen: Verlauf unveraendert lassen
            messages = orig
            updateStats()
            return
          }
          const lastRound = messages.map((m) => m.role === 'assistant' && !!m.toolCalls?.length).lastIndexOf(true)
          const oldTokens = estimateMessagesTokens(messages.slice(1, lastRound < 0 ? undefined : lastRound))
          const stillFull = stats.usedTokens >= limits.compressAt || (stats.usedTokens >= limits.compressAt * COMPRESS_SUMMARIZE_ABOVE && oldTokens >= limits.compressAt * COMPRESS_OLD_SHARE)
          // Welle 91: nach zwei Fehlschlaegen im Lauf kein weiterer Versuch - ausser im Notfall (der Server meldet "Kontext zu gross")
          if (!piggyback && (force ? stats.usedTokens >= target : stillFull && zusammenfassungFehl < ZUSAMMENFASSUNG_MAX_FEHL)) {
            // Welle 13c: Zusammenfassung kann scheitern (Server, Zeitlimit) - dann nur Tool-Ausgaben kuerzen statt den Lauf zu beenden.
            // Der Auftrag bleibt woertlich in der Zusammenfassung (bei "weiter" die urspruengliche Aufgabe).
            // Welle 27 Punkt 14: die Zusammenfassung haengt sich an den Verlauf an (Hauptpraefix liegt im Cache) - nicht bei force
            // (der Server hat "Kontext zu gross" gemeldet, der volle Verlauf passt nicht mehr)
            try {
              messages = await gated((s) => summarize(orig, opts.model, s, { task: aufgabeJetzt(true), ...(force ? {} : { conversation: { prefix: orig, tools: openAiTools }, ohneZweitaufruf: true }) }))
              method = 'summarize'
            } catch (e) {
              if (state.aborted || signal.aborted) throw e
              zusammenfassungFehl++
              messages = compactHistory(orig, limits.compressAt * COMPRESS_KEEP_SHARE)
              emit({ type: 'error', runId, message: `Zusammenfassung fehlgeschlagen (${fehlerKurz(e)}) – nur alte Tool-Ausgaben gekürzt.`, fatal: false })
            }
            updateStats()
          }
          // Welle 12b: Notizblock nach der Kompression erneut einfuegen (ersetzt einen frueheren Notizblock-Hinweis)
          const reinsertNotes = notesOn && notesText.trim()
          if (reinsertNotes) messages = messages.filter((m) => !(m.role === 'user' && m.content.startsWith(HARNESS_NOTES_PREFIX)))
          // Welle 90: dasselbe fuer geladene Skills, deren Ausgabe nicht mehr ganz im Verlauf steht
          const ohneSkills = skillsGeladen.size ? messages.filter((m) => !(m.role === 'user' && m.content.startsWith(HARNESS_SKILL_PREFIX))) : messages
          // Gegenprobe: hoechstens die Haelfte des Platzes bis zur Kuerz-Schwelle - sonst kuerzt die Anleitung selbst gleich wieder
          const skillPlatz = Math.floor(((limits.compressAt - stats.usedTokens) / Math.max(1, calibration) - (reinsertNotes ? estimateTokens(notesText) : 0)) * 0.5 * 3.5)
          const skillText = skillsGeladen.size ? skillsWieder(skillsGeladen, ohneSkills, skillPlatz) : ''
          if (skillText) messages = ohneSkills
          covered = coveredNow
          headLen = messages.length - 1
          // Welle 30 Punkt 6: auch in Etappen (sie setzen den Verlauf fort) - der naechste Lauf nimmt denselben komprimierten Stand
          if (!fresh) this.putView(opts.sessionId, { covered, replacement: messages.slice(1) })
          cacheHint = piggyback ? 'piggyback' : 'compressed'
          if (reinsertNotes) {
            pushHarness(msg('user', notesBlock(notesText, 'nach Kontext-Kompression erneut eingefügt')))
            updateStats()
          }
          if (skillText) {
            pushHarness(msg('user', skillText))
            updateStats()
          }
          // Welle 72: die Zusammenfassung ersetzt auch die Hinweise zu Modus und geaenderten Angaben - einmal gesammelt neu nennen
          if (method === 'summarize') {
            const n = promptChanges(pre.start.state, facts, pre.start, toOpenAiTools(ALL_TOOLS), [], hinweisOpts)
            // Welle 85: Überblick und Repo-Karte stehen nicht im Start-Stand - nach dem Zusammenfassen kommen sie frisch berechnet nach
            // (nur wenn die Zusammenfassung sie wirklich verdrängt hat - ein kurzer Verlauf bleibt, wie er ist, und bekäme sie sonst doppelt)
            const steht = (kopf: string): boolean => messages.some((m) => m.role === 'user' && m.content.startsWith(HARNESS_CONTEXT_PREFIX) && m.content.includes(kopf))
            const nach = [opts.freshContext || steht(UEBERBLICK_KOPF) ? '' : ueberblick(), ...n.blocks, repoMapOn && !steht(REPOMAP_KOPF) ? await karte() : ''].filter(Boolean)
            const text = [modeNote(opts.mode, 'auto', readOnlyOnce), n.note, nach.length ? `${HARNESS_CONTEXT_PREFIX}:\n${nach.join('\n\n')}` : ''].filter(Boolean).join('\n\n')
            if (text) {
              pushHarness(msg('user', text))
              updateStats()
            }
          }
          emit({ type: 'compressed', runId, removedTokens: Math.max(0, before - stats.usedTokens), method })
          stats.parts = kontextTeile(messages, toolsTokens, stats.usedTokens)
          // Welle 74: Zeile "Verlauf zusammengefasst" vor der naechsten Antwort (nur Anzeige)
          const kept = method === 'summarize' ? messages.find((m) => m.role === 'user' && m.content.startsWith(SUMMARY_TAG))?.content.slice(SUMMARY_TAG.length).trim().slice(0, 6000) : undefined
          compressedNote = { before: compressedNote?.before ?? before, after: stats.usedTokens, method, ...(kept ? { text: kept } : {}) }
          emit({ type: 'context_stats', runId, stats: { ...stats } })
        }
        updateStats()
        if (stats.usedTokens >= limits.compressAt) await compressNow()
        else if (round === 0 && stageStart && stats.usedTokens >= limits.compressAt * STAGE_COMPRESS_NEAR) {
          // Welle 30 Punkt 6: Etappenwechsel kurz vor der Schwelle - jetzt einmal komprimieren (statt in der Etappe mittendrin)
          await compressNow(false, false, true)
        }
        else if (round === 0 && !stage && !fresh && !inStages && stats.usedTokens > PIGGYBACK_MIN_TOKENS && slotKnownCold(messages)) {
          // Welle 27 Punkt 15: der Platz haelt den Hauptverlauf ohnehin nicht mehr (Pruefer/Lernen dazwischen, Modell entladen) -
          // das Neu-Einlesen ist faellig, also vorher kuerzen (kostet dann z. B. 15k statt 50k Tokens)
          await compressNow(false, true)
        }

        // KV-Cache-Diagnose: Prognose fuer die Wartezeile ("~412 neu", bekannter Grund fuer einen Neuaufbau)
        const prevOwn = lastForTag(slotKey(opts.model), cacheTag)
        const curSegs = requestSegments({ model: opts.model, messages, tools: openAiTools })
        if (afterStagesHint && !stage) {
          const h = afterStagesHint
          afterStagesHint = undefined
          // Nach Etappen kommt wieder der volle Verlauf - nur ein Hinweis, wenn der Cache-Platz nicht schon vorgewaermt ist
          if (!cacheHint && prevOwn && comparePrompts(prevOwn.segs, curSegs).diverge) cacheHint = h
        }
        const rollbackSent = checkpointRollback(messages) // Welle 32 Punkt 4: fuer Prognose und Deutung derselbe Wert
        stats.pendingCache = predictCache(
          { tag: cacheTag, cur: curSegs, prevOwn, prevSlot: lastOnSlot(slotKey(opts.model)), hint: cacheHint, ram, modelCold: modelColdReason(), checkpointRollback: rollbackSent, historyCount: round === 0 && !stage ? messages.length - taskMsgs.length : 0 },
          calibration
        )
        stats.parts = kontextTeile(messages, toolsTokens, stats.usedTokens)
        emit({ type: 'context_stats', runId, stats: { ...stats } })
        // Welle 13b: Einlese-Fortschritt (gedrosselt) und Neuversuche ohne Retry nach dem Einlesen. Denk-Budget gibt der Server vor
        // (Schwierigkeit "leicht" wirkt nur noch ueber den Hinweis zum Denkaufwand, nicht ueber ein Budget).
        const progressRaw = progressEmitter(runId, emit)
        // Welle 30 Punkt 1: bis zum ersten Fortschritt nur lesend /running und /slots abfragen (Modell laedt? fremder Auftrag?)
        const watch = opts.waitWatch ? watchWait(opts.model, (w) => emit({ type: 'wait_progress', runId, phase: w.phase ?? w.ended ?? 'server_busy', ...(w.phase ? (w.reason ? { detail: w.reason } : {}) : { detail: WAIT_PHASE_END }), ...(w.taskId !== undefined ? { taskId: w.taskId } : {}), ...(w.processed !== undefined ? { processed: w.processed } : {}), ...(w.total !== undefined ? { total: w.total } : {}) })) : null
        const progress: typeof progressRaw = (p) => { watch?.stop(); progressRaw(p) }
        // Welle 42: das Titel-Tag schon im Strom ausblenden (Anzeige am PC und in der App)
        let tagC: TitleTagStream | null = null
        let tagR: TitleTagStream | null = null
        let thinkFrom = 0
        let thinkTo = 0
        let nachsprechen: Nachsprechen | null = null
        let zeilenC: ZeilenFilter | null = null
        const tokenOut = (text: string, channel: 'content' | 'reasoning'): void => {
          const z = channel === 'content' && zeilenC ? zeilenC.push(text) : text // Welle 84: „Kommt dazu: …“ steht nie roh da
          const t = channel === 'content' && nachsprechen ? nachsprechen.push(z) : z
          if (!t) return
          if (channel === 'reasoning') { thinkTo = Date.now(); thinkFrom ||= thinkTo }
          emit({ type: 'token', runId, text: t, channel })
        }
        // Welle 47 "Jetzt senden": eigener Abbruch nur fuer diese Modellanfrage + bisher gestreamter Text (fuer die unterbrochene Antwort)
        let roundCtl: AbortController | null = null
        let partC = ''
        let partR = ''
        // Welle 84: wartet eine Nachricht, wird diese Anfrage beim naechsten Stueck Gedanke oder Zwischentext beendet. Aufruf, Antwort, Schluss-
        // antwort und reines Gespraech laufen zu Ende; das steht fuer den Rest der Runde fest (rufRuht).
        let aufrufKommt = false
        let rufRuht = false
        let selbstUnterbrochen = false
        // Welle 85: „reines Gespräch“ liest Forge an der Form ab, nie an den Worten des Benutzers: in diesem Auftrag lief noch kein Werkzeug und
        // die Antwort hat begonnen, ohne Arbeit anzukündigen (pruefeRuf). Nachdenken davor lässt sich weiter unterbrechen.
        const gespraech = noTools || (!toolsUsed && !stage && !planOn && !continuation && !zw.arbeit && opts.mode !== 'plan')
        const pruefeRuf = (ctl: AbortController): void => {
          if (rufRuht || !zwischenOn || !state.ruf || Date.now() < state.ruf.bis || ctl.signal.aborted || zw.unterbrochen >= ZWISCHEN_UNTERBRECHEN_MAX || !steerWartet()) return
          const phase = rundenphase({
            content: partC, reasoning: partR, gespraech: noTools || (gespraech && !!partC.trim() && !ANNOUNCES.test(partC)), aufruf: aufrufKommt || hasToolCallMarkup(partC) || hasToolCallMarkup(partR) || /^\s*(?:```(?:json)?\s*)?\{/.test(partC),
            textIstSchluss: opts.mode === 'plan' || userRefused, antwortOffen: zw.offen.length > 0
          }, isFinishClaim)
          if (phase === 'liest') return
          if (!darfUnterbrechen(phase)) { rufRuht = true; return }
          zw.unterbrochen++
          selbstUnterbrochen = true
          ctl.abort()
        }
        const send = async (): Promise<GebremsteAntwort> => {
          state.sending = { hint: cacheHint, modelCold: modelColdReason(), historyCount: round === 0 && !stage ? messages.length - taskMsgs.length : 0 }
          const ctl = new AbortController()
          roundCtl = ctl
          state.round = ctl
          // Welle 72: durch die Schleuse - eine unterbrochene Hintergrund-Runde stellt genau diesen Aufruf spaeter noch einmal
          return gated((s) => sendOnce(ctl, s), AbortSignal.any([signal, ctl.signal]))
        }
        const sendOnce = async (ctl: AbortController, turnSignal: AbortSignal): Promise<GebremsteAntwort> => {
          tagC = titleWanted ? new TitleTagStream() : null
          tagR = titleWanted ? new TitleTagStream(true) : null
          nachsprechen = angestossen ? new Nachsprechen(angestossen) : null
          zeilenC = zw.aktiv ? new ZeilenFilter(state.wuensche) : null
          partC = ''
          partR = ''
          aufrufKommt = false
          rufRuht = false
          state.round = ctl
          try {
            // Welle 61: Adaptive Thinking-Bremse pro Runde (nur reasoning_budget, KV-Cache bleibt 100 % stabil)
            const roundBudget = adaptiveThinkingBudget({
              enabled: opts.adaptiveThinking === true,
              round,
              hasEdited: everChanged,
              verifyRedStreak: redStreak,
              noThinking,
              baseBudget: opts.model.reasoningBudget,
              reasoningEffort: opts.model.reasoningEffort,
              thinkHard: opts.model.thinking === 'auto', // Welle 69: "gründlich nachdenken" bzw. Einstellung "immer" -> ungebremst
              once: opts.model.effortOnce
            })
            return await gebremst(
              bremseAn(),
              { model: opts.model, messages, tools: openAiTools, signal: turnSignal, noThinking, cacheTag, ...(retryNoThink ? { reasoningBudget: 0 } : roundBudget ? { reasoningBudget: roundBudget } : {}) },
              {
                onContent: (t) => { watch?.stop(); partC += t; tokenOut(tagC ? tagC.push(t) : t, 'content'); pruefeRuf(ctl) },
                onReasoning: (t) => { watch?.stop(); partR += t; tokenOut(tagR ? tagR.push(t) : t, 'reasoning'); pruefeRuf(ctl) },
                // Welle 8: Live-Schritt ("Schreibt main.cpp …") schon waehrend der Tool-Call gestreamt wird
                onToolCallDelta: (i, name, args) => { watch?.stop(); aufrufKommt = true; if (!turnSignal.aborted) emit({ type: 'tool_pending', runId, index: i, name, path: pendingPathFromArgs(args) }) },
                onToolCallText: (i, name, text) => { aufrufKommt = true; if (!turnSignal.aborted) emit({ type: 'tool_text', runId, index: i, name, text }) }, // Welle 74: Live-Code und Tok/s
                onProgress: progress
              },
              (req, cb) => chatCompletionWithRetry(req, cb, (info) => {
                const sec = Math.max(1, Math.round(info.delayMs / 1000))
                emit({ type: 'wait_progress', runId, phase: 'retry', attempt: info.attempt, maxAttempts: info.maxAttempts, detail: info.reason })
                emit({ type: 'error', runId, message: `${fehlerInWorten(info.reason).text} Neuer Versuch ${info.attempt}/${info.maxAttempts} in ${sec} s …`, detail: info.reason, fatal: false, hinweis: true })
              })
            )
          } finally {
            if (state.round === ctl) state.round = null
            // offen gebliebener Rest (z. B. „<ti“ am Stromende) ist kein Titel - zeigen; ein Tag ohne Ende zaehlt bis hierher
            if (tagC) tokenOut((tagC as TitleTagStream).flush(), 'content')
            if (zeilenC) { const rest = (zeilenC as ZeilenFilter).flush(); zeilenC = null; tokenOut(rest, 'content') }
            if (tagR) tokenOut((tagR as TitleTagStream).flush(), 'reasoning')
          }
        }
        // Welle 47: "Jetzt senden" kam nach dem Einspeisen, aber vor dieser Anfrage -> gar nicht erst senden, sofort einspeisen
        if (state.interruptWanted && steerWartet()) {
          watch?.stop()
          delete stats.pendingCache
          continue
        }
        const interruptedNow = (): boolean => !state.aborted && !signal.aborted && !!(roundCtl as AbortController | null)?.signal.aborted
        let res: GebremsteAntwort
        try {
          try {
            res = await send().finally(() => watch?.stop())
          } catch (e) {
            // Gegenpruefung F11: Kontext-Ueberlauf (HTTP 400 / Fehler-Chunk "exceeds the available context size") - echtes n_ctx aus der
            // Meldung merken, sofort komprimieren und genau einmal neu senden. Scheitert auch das: Endgrund mit "Weiter" (run()).
            const ov = state.aborted || signal.aborted ? null : contextOverflowInfo(e)
            if (!ov) throw e
            const realCtx = ov.nCtx > 0 && ov.nCtx < contextWindow ? ov.nCtx : 0
            if (realCtx) {
              contextWindow = realCtx
              ctxSource = 'server'
              ctxKnown = true
              ctxProbed = true
              applyLimits()
              measured(realCtx)
            }
            emit({ type: 'error', runId, message: `Kontext zu groß für den Modell-Server${realCtx ? ` (echtes Kontextfenster ${realCtx} Tokens)` : ''} – Forge fasst den Verlauf zusammen und sendet einmal neu.`, detail: (e as Error).message, fatal: false, hinweis: true })
            if (ov.promptTokens > 0 && ov.promptTokens > stats.usedTokens) stats.usedTokens = ov.promptTokens
            await compressNow(true)
            if (state.aborted) throw new Error('abgebrochen')
            res = await send()
          }
        } catch (e) {
          // Welle 74/77: Stopp oder abgerissene Verbindung mitten in der Antwort - was schon zu lesen war (auch ein Gedanke), bleibt genauso
          // als unterbrochene Antwort im Verlauf stehen: das Fenster verliert nichts, und „Weitermachen“ faengt nicht von vorn an
          const schnitt: Schnitt = interruptedNow() ? 'nachricht' : state.aborted || signal.aborted ? 'stopp' : 'abriss'
          if (schnitt !== 'nachricht' && !partC.trim() && !partR.trim()) throw e
          // Welle 47 "Jetzt senden": nur diese Modellanfrage wurde unterbrochen, der Lauf geht weiter. Der bis hierher gestreamte
          // Text bleibt als unterbrochene Antwort (sichtbar markiert) im Verlauf: nur ANHAENGEN haelt den KV-Praefix gueltig
          // (Hybrid-Modelle koennen nur bis zu Checkpoints zurueck - Verwerfen/Umschreiben hiesse neu einlesen). Halbe Tool-Calls
          // fallen weg (ohne Ergebnis waere der Verlauf ungueltig). Die naechste Runde speist die Nachricht als Nutzer-Nachricht ein.
          delete stats.pendingCache
          let c = partC
          let r = partR
          let tt: ChatMessage['titleTag']
          if (titleWanted) {
            const t = takeTitleTags(c, r)
            c = t.content
            r = t.reasoning
            tt = t.titleTag
            if (t.title && !fresh && !titelPlauderei) emit({ type: 'model_title', runId, title: t.title })
          }
          if (zw.aktiv) { // Welle 84: auch in der halben Antwort steht die Zeile nie roh da
            const z = leseZeilen(c, state.wuensche)
            c = z.text
            tt = mitZeilen(tt, z.stuecke)
            // gilt nur, wenn der Lauf gut endet - und nur fuer Zeilen, die zu Ende geschrieben sind („Erledigt: Knopf“ ging vielleicht mit „fehlt noch“ weiter)
            merkeStand(partC.endsWith('\n') ? z : leseZeilen(partC.slice(0, partC.lastIndexOf('\n') + 1), state.wuensche), true)
          }
          zw.modellSprach = true
          if (c.trim() || r.trim()) {
            const m = msg('assistant', `${c}${vermerkFuer(schnitt)}`, { reasoning: r || undefined, ...(tt ? { titleTag: tt } : {}), ...(selbstUnterbrochen && schnitt === 'nachricht' ? { zwischen: { runId, auf: [], still: true as const } } : {}) })
            messages.push(m)
            emit({ type: 'message', runId, message: m })
          } else {
            // Welle 75: es gab nur einen halben Werkzeug-Aufruf - die Anzeige muss trotzdem erfahren, dass diese Runde weg ist
            emit({ type: 'round_restart', runId })
          }
          if (schnitt !== 'nachricht') throw e
          continue
        }
        if (state.aborted) throw new Error('abgebrochen')

        let content = res.content
        let calls: ToolCall[] = res.toolCalls
        // Welle 13c: Text-Fallback erweitert - <tool_call>, nackte <function=...>- und JSON-Bloecke in der Antwort, <tool_call> auch im
        // Denktext (der Aufruf landete im <think>-Teil); ein unvollstaendiger/unlesbarer Aufruf ergibt einen Hinweis statt Abschluss
        let callIssue = ''
        if (!calls.length) {
          const fromContent = parseToolCallsFromText(content, tools)
          if (fromContent.calls.length) {
            calls = fromContent.calls
            content = fromContent.cleanedContent
          } else {
            if (fromContent.incomplete || fromContent.unreadable) {
              callIssue = fromContent.incomplete ? 'Dein Tool-Aufruf war unvollständig (Block ohne Ende, vermutlich abgeschnitten).' : 'Dein Tool-Aufruf war nicht lesbar (Format).'
              content = fromContent.cleanedContent
            }
            if (hasToolCallMarkup(res.reasoning)) {
              const fromThink = parseToolCallsFromText(res.reasoning, tools, { json: false })
              if (fromThink.calls.length) {
                calls = fromThink.calls
                callIssue = ''
              } else if (!callIssue && !content.trim() && (fromThink.incomplete || fromThink.unreadable)) {
                callIssue = 'Dein Tool-Aufruf stand nur im Denkteil und war unvollständig – schreibe ihn als echten Tool-Call.'
              }
            }
          }
          if (callIssue) emit({ type: 'error', runId, message: 'Die Antwort kam unvollständig an. Forge versucht es noch einmal.', fatal: false, hinweis: true })
        }
        // Welle 42: Titel-Tag (auch in einer Tool-Runde oder im Denkteil) herausschneiden; die Nachricht merkt sich Stueck + Position
        // (titleTag), toOpenAiMessages setzt es beim Senden wieder ein -> Praefix byte-gleich zur Modellausgabe
        let reasoning = res.reasoning
        let titleTag: ChatMessage['titleTag']
        let cutTitleFromContent = ''
        if (titleWanted) {
          const t = takeTitleTags(content, reasoning)
          if (t.titleTag && t.content !== content) cutTitleFromContent = t.title
          content = t.content
          reasoning = t.reasoning
          titleTag = t.titleTag
          if (t.title && !fresh && !titelPlauderei) emit({ type: 'model_title', runId, title: t.title })
        }
        // Welle 84: Zeilen fuer Forge („Kommt dazu: …“, „Erledigt: …“) herausnehmen; titleTag merkt sich auch sie (Praefix bleibt byte-gleich)
        const zeilen = zw.aktiv ? leseZeilen(content, state.wuensche) : null
        if (zeilen?.stuecke.length) {
          content = zeilen.text
          titleTag = mitZeilen(titleTag, zeilen.stuecke)
        }
        const neueWuensche: Wunsch[] = (zeilen?.neu ?? []).map((text, i) => ({ id: `${runId}-w${state.wuensche.length + i + 1}`, text, stand: 'offen' as const }))
        // Tool-Call-IDs muessen im gesamten Verlauf eindeutig sein (Server wiederholen IDs, Text-Fallback zaehlt pro Antwort).
        if (calls.length) {
          const used = callIds
          calls = calls.map((c) => {
            let id = c.id || 'call_0'
            let n = 1
            while (used.has(id)) id = `${c.id || 'call'}_${n++}`
            used.add(id)
            return id === c.id ? c : { ...c, id }
          })
        }
        // Welle 13c: abgeschnitten = finish_reason "length" oder gar keiner (Stream ohne regulaeres Ende) - kein Abschluss
        const cutOff = !calls.length && (res.finishReason === 'length' || !res.finishReason)
        // Welle 85: Eine Antwort ohne Tool-Call beendet den Zug. Weiter geht es nur aus messbaren Gründen (abgeschnitten, leer, Aufruf kaputt,
        // endlose Wiederholung, eine Nachricht wartet, geändert und noch nicht grün geprüft) - und vorerst noch, wenn die Antwort Arbeit bloß
        // ankündigt (Hinweis "Kein Tool-Call", max. NUDGE_MAX je Lauf; gelesen wird nur die Antwort des Modells).
        if (calls.length) {
          toolsUsed = true
          aufrufeGesamt += calls.length
          zw.fertig = ''
          zw.direkt = false // es hat weitergearbeitet: ein spaeteres „## Fertig“ ist ein gewoehnlicher Abschluss, mit Pruefung
        }
        zw.modellSprach = true
        // Welle 85: ob eine Antwort ohne Aufruf einfach eine Antwort ist, liest Forge nur an der Antwort des Modells ab (kündigt sie Arbeit an?),
        // nie an den Worten des Benutzers
        // … und daran, ob es nur seine Antwort von zwischendurch noch einmal sagt (dann ist die Arbeit noch offen)
        const nochmalDasselbe = nurGeantwortet && !!angestossen && nichtsNeues(content, angestossen)
        const plainChat = !zw.arbeit && !ANNOUNCES.test(content) && !nochmalDasselbe
        const freeAnswer = opts.mode === 'plan' || noTools || userRefused || plainChat
        // Welle 43/85: Die Antwort besteht nur aus <titel>…</titel>. Für alle gleich (ohne die Worte des Benutzers zu deuten): erst der eine
        // Neuversuch ohne Nachdenken (emptyRetries, unten); ist auch der leer, wird der Titeltext zur Antwort. Ein Bau-Auftrag endet so nicht
        // mit dem Titel als Antwort.
        if (!calls.length && !cutOff && !content.trim() && cutTitleFromContent) titelNur = cutTitleFromContent
        if (!calls.length && !cutOff && !content.trim() && titelNur && emptyRetries >= 1) content = titelNur
        // Welle 84: Text ohne Aufruf auf eine Nachricht von zwischendurch. antwortNur = die Antwort selbst, der Auftrag geht danach weiter;
        // stand die Schlussantwort schon da (zw.fertig) und kam nichts Neues dazu, ist er damit fertig.
        const meldetFertig = !calls.length && !cutOff && isFinishClaim(content)
        const antwortNur = zw.offen.length > 0 && !calls.length && !cutOff && !callIssue && !res.festgefahren && !meldetFertig && (!!content.trim() || neueWuensche.length > 0)
        // Bittet die Nachricht um Arbeit oder sagt das Modell selbst „mache ich noch“, ist der Auftrag damit nicht fertig - sonst bliebe es beim Versprechen.
        const nachFertig = antwortNur && !!zw.fertig && !neueWuensche.length && !ANNOUNCES.test(content) && !sagtZu(content)
        const claim = !calls.length && !cutOff && (meldetFertig || nachFertig || (!antwortNur && isUserQuestion(content)))
        // Welle 78: Der Text hat sich endlos wiederholt, Forge hat diese Antwort beendet und auf ein Mal gekuerzt (gebremst.ts). War sie davor
        // schon fertig (Abschluss, Rueckfrage oder eine ganze Antwort beim Plaudern), gilt sie; stand davor ein Aufruf als Text, laeuft er. Sonst
        // (fest) geht es unten mit einem Hinweis weiter.
        const fest = !!res.festgefahren && !calls.length && !claim && !(freeAnswer && klingtFertig(content) && (!toolsUsed || klingtFertig(res.festgefahren.davor)))
        const empty = !calls.length && !cutOff && !fest && !content.trim() && !zeilen?.stuecke.length
        // Welle 74: die verschobene Pruefung laeuft noch - vor dem Abschluss auf sie warten, statt sie noch einmal zu starten
        if (movedVerify && !calls.length && !cutOff && !fest) await verschobenePruefung(true)
        // Welle 14: Antwort ohne Tool-Call, waehrend eine Nachricht des Benutzers wartet -> kein Abschluss, erst einspeisen
        const steerWaiting = !calls.length && !cutOff && (steerWartet() || state.background.notesPending())
        // Welle 84: Forge deutet die Nachricht nicht. Ob der Auftrag damit enden soll, entscheidet das Modell: Schliesst es als Antwort auf eine
        // Nachricht gleich mit „## Fertig“ ab (ohne Aufruf dazwischen), endet der Lauf damit - ohne Pruefung und ohne Nachhaken. Hart anhalten
        // tut der Stopp-Knopf.
        const aufhoeren = !steerWaiting && zw.offen.length > 0 && zw.direkt && meldetFertig
        const zwischenWeiter = antwortNur && !nachFertig && !aufhoeren && !steerWaiting
        // Antwort ohne Text und ohne Tool-Call (z. B. alles im Denkteil): nie still enden - einmal ohne Denken neu (Request-Feld,
        // Prompt-Praefix bleibt -> KV-Cache)
        if (empty && !callIssue && emptyRetries < 1) {
          emptyRetries++
          forceNoThink = true
          emit({ type: 'error', runId, message: 'Die Antwort war leer. Forge versucht es noch einmal.', fatal: false, hinweis: true })
          continue
        }
        // Welle 74: nach dem Anstoss im Kern dieselbe Antwort - sie gilt. Weiter angestossen wird, wer Arbeit nur ankuendigt oder in diesem
        // Lauf noch gar nichts getan hat; auch dann erscheint die Wiederholung nicht.
        const wieder = !!angestossen && !calls.length && !cutOff && !callIssue && nichtsNeues(content, angestossen) && !(claim && everChanged)
        const nudgeNow = !calls.length && !cutOff && !fest && !steerWaiting && !zwischenWeiter && !aufhoeren && nudges < NUDGE_MAX && ((!!callIssue && !noTools) || (!freeAnswer && !claim))
        // leer auch nach dem Neuversuch: sichtbarer Satz und Ende „keine Antwort“ (mit Knopf Weitermachen)
        const emptyFinal = empty && !nudgeNow && !steerWaiting
        if (emptyFinal) content = 'Das Modell hat keine Antwort geliefert. Bitte die Nachricht noch einmal senden.' // Denktext bleibt im "Überlegt"-Teil
        // Welle 7 Auto-Verify: Abschlussversuch nach Aenderungen ohne gruenes verify -> der Harness fuehrt verify selbst aus.
        // Der Aufruf haengt an der Abschluss-Antwort (wie ein Tool-Call des Modells), damit der Verlauf gueltig bleibt
        // (assistant mit tool_calls -> tool-Nachricht). Nur wenn seit dem letzten verify etwas geaendert wurde (sonst waere
        // das Ergebnis dasselbe) und ein Pruefbefehl bekannt ist. Welle 13c: nur bei einem echten Abschlussversuch (kein Hinweis).
        const autoVerify =
          !calls.length &&
          !cutOff &&
          !fest &&
          !nudgeNow &&
          !steerWaiting &&
          !zwischenWeiter &&
          !aufhoeren &&
          !emptyFinal &&
          opts.mode !== 'plan' &&
          opts.autoVerify !== false &&
          everChanged &&
          !(lastVerifyOk === true && !changed) &&
          (lastVerifyOk === null || changedSinceVerify) &&
          !(verifyGemerkt && gemerktNein)
        let autoCall: ToolCall | null = null
        if (autoVerify) {
          const used = callIds
          let id = `${HARNESS_VERIFY_ID}_${verifyAttempt + 1}`
          let k = 1
          while (used.has(id)) id = `${HARNESS_VERIFY_ID}_${verifyAttempt + 1}_${k++}`
          used.add(id)
          autoCall = { id, name: 'verify', arguments: {} }
        }
        // Die Wiederholung steht nur im Verlauf fuers Modell (wie ein Titel-Tag aus dem Text genommen), nie auf dem Schirm
        if (wieder) titleTag = { at: 0, text: withTitleTag(content, titleTag), ...(titleTag ? { more: [titleTag, ...(titleTag.more ?? [])].filter((x) => x.in === 'reasoning').map(({ at, text }) => ({ at, text, in: 'reasoning' as const })) } : {}) }
        const assistant = msg('assistant', wieder ? '' : res.festgefahren ? `${content}${vermerkFuer('wiederholt')}` : content, {
          ...(wieder && !autoCall && !compressedNote ? { hidden: 'wieder' as const } : {}),
          reasoning: reasoning || undefined,
          ...(reasoning && thinkFrom && thinkTo > thinkFrom ? { ms: thinkTo - thinkFrom } : {}), // Welle 74: Dauer des Nachdenkens (Zeile "Nachgedacht")
          toolCalls: calls.length ? calls : autoCall ? [autoCall] : undefined,
          ...(compressedNote ? { extra: { compressed: compressedNote } } : {}),
          ...(titleTag ? { titleTag } : {}),
          ...(zwischenOn && ((zw.offen.length && content.trim()) || neueWuensche.length) ? { zwischen: { runId, auf: [...zw.offen], ...(neueWuensche.length ? { wuensche: neueWuensche.map((w) => ({ ...w })) } : {}) } } : {})
        })
        if (assistant.zwischen) { zw.offen = []; zw.unterbrochen = 0 }
        if (neueWuensche.length) { state.wuensche.push(...neueWuensche); zw.fertig = ''; zw.arbeit = true }
        compressedNote = null
        messages.push(assistant)
        emit({ type: 'message', runId, message: assistant })
        if (zeilen) merkeStand(zeilen, meldetFertig)
        // Welle 13c: nach jeder Runde mit Inhalt wieder ein Neuversuch bei leerer Antwort erlaubt
        if (calls.length || content.trim()) { emptyRetries = 0; titelNur = '' }

        // Welle 12b: Reflexion nach rot lesen (Antwort + Denktext); gleiche Hypothese wie ein frueherer roter Versuch -> Ansatz wechseln
        if (reflectOn && reflectPending && round > reflectAskedRound) {
          const r = parseReflection(`${content}\n${res.reasoning}`)
          if (r) {
            reflectPending = false
            const prev = hypotheses.find((h) => sameHypothesis(h, r.hypothesis))
            hypotheses.push(r.hypothesis)
            if (prev) {
              pendingHypo = msg('user', repeatedHypothesisNote(prev))
              emit({ type: 'loop_guard', runId, kind: 'hypothesis', detail: r.hypothesis.slice(0, 200) })
            }
          }
        }
        // Aenderungen dieser Antwort zurueckhalten, wenn die drei Zeilen fehlen (einmal je rotem verify)
        const reflectGate = reflectOn && reflectPending && !reflectBlocked && round > reflectAskedRound
        let reflectHeld = false

        // KV-Cache-Diagnose: Messwerte deuten (Fehltreffer + Grund), Liste der letzten Runden fortschreiben
        delete stats.pendingCache
        const verdict = judgeCache({ tag: cacheTag, cur: res.segments, prevOwn, prevSlot: res.prevSlot, hint: cacheHint, timings: res.timings, firstTokenMs: res.firstTokenMs, ram, modelCold: modelColdReason(), checkpointRollback: rollbackSent })
        cacheHint = undefined
        modelColdUsed = true // Welle 27: "Modell entladen" gilt nur fuer den ersten Request des Laufs
        // Welle 27 Punkt 17: RAM-Cache-Passung aus der Messung lernen (Hauptverlauf + Nebenaufruf passte bzw. wurde verdraengt)
        if (verdict?.ram) {
          try { learnRamFit(fitKey, verdict.ram.total, verdict.ram.fit, effectiveCacheRamMiB(engineInfoFor(serverKey), ramDefault)) } catch { /* nur Anzeige */ }
        }
        // Welle 91: Liest der Server bei einem Modell mit Rückspring-Punkten mehrmals hintereinander fast alles neu, obwohl der Anfang
        // unverändert war? Dann einmal je Chat beim Namen nennen und für den Doktor merken. Nur Zahlen, nur lesen.
        {
          const eng = engineInfoFor(serverKey)
          const jetzt = Date.now()
          const vor = this.serverFehler.get(opts.sessionId)
          const folge = serverFehlerFolge(vor?.folge ?? 0, verdict, { hybrid: isHybridModel(familyOf(opts.model), eng?.arch), strata: eng?.strata, ...(vor ? { pauseMs: jetzt - vor.at } : {}), ttlSec: eng?.ttlSec, ctxCheckpoints: eng?.ctxCheckpoints })
          // gemeldet: auch im Arbeitsspeicher merken - falls der gespeicherte Stand des Chats den Merker (noch) nicht zurückreicht
          const schon = stats.serverFehlerGemeldet === true || vor?.gemeldet === true
          capSet(this.serverFehler, opts.sessionId, { folge, at: jetzt, ...(schon || (verdict && folge >= SERVER_FEHLER_RUNDEN) ? { gemeldet: true } : {}) })
          if (verdict && folge >= SERVER_FEHLER_RUNDEN) {
            merkeServerFehler(fitKey, { at: jetzt, runden: folge, ...(eng?.bau ? { bau: eng.bau } : {}) })
            stats.serverFehlerGemeldet = true
            if (!schon) {
              verdict.reason = SERVER_FEHLER_GRUND
              verdict.tip = SERVER_FEHLER_TIPP
              emit({ type: 'error', runId, message: SERVER_FEHLER_HINWEIS, fatal: false, hinweis: true, server: true })
            }
          } else if (serverGesund(verdict)) vergissServerFehler(fitKey)
        }
        if (verdict) {
          stats.cacheTokens = verdict.cacheTokens
          stats.promptEvalTokens = verdict.promptEvalTokens
          stats.promptEvalMs = verdict.promptEvalMs
          stats.cacheHitPct = verdict.cacheHitPct
          if (verdict.miss && verdict.reason) {
            stats.lastCacheMissReason = verdict.reason
            stats.cacheTip = verdict.tip
          } else {
            delete stats.lastCacheMissReason
            delete stats.cacheTip
          }
          const round: CacheRound = { at: Date.now(), cacheTokens: verdict.cacheTokens, promptEvalTokens: verdict.promptEvalTokens, promptEvalMs: verdict.promptEvalMs, cacheHitPct: verdict.cacheHitPct, miss: verdict.miss }
          if (verdict.reason) round.reason = verdict.reason
          // Welle 30 Punkt 1: wie lange jede Wartephase dieser Runde gedauert hat (erste Runde: auch GPU-Slot, Vorbereitung)
          const phases = [...takeStartPhases(), ...(watch?.phases() ?? [])]
          if (verdict.promptEvalMs > 500) phases.push({ phase: 'prompt', label: phaseLabel('prompt'), ms: verdict.promptEvalMs })
          if (phases.length) round.phases = phases
          cacheHistory = [...cacheHistory, round].slice(-CACHE_HISTORY_MAX)
          stats.cacheHistory = cacheHistory
        }
        // Stats
        if (res.usage) {
          const est = estimateMessagesTokens(messages.slice(0, -1), keptOpt) + toolsTokens
          if (res.usage.promptTokens > 0 && est > 0) {
            calibration = Math.min(2, Math.max(0.5, res.usage.promptTokens / est))
            capSet(this.calibrations, opts.sessionId, calibration)
          }
          // Welle 13b: Anker fuer die echte Tokenzahl (gesendete Nachrichten = alle ausser dieser Antwort)
          anchor = res.usage.promptTokens > 0 && messages.length > 1 ? { promptTokens: res.usage.promptTokens, count: messages.length - 1, last: messages[messages.length - 2] } : null
          stats.lastPromptTokens = res.usage.promptTokens
          stats.lastCompletionTokens = res.usage.completionTokens
          stats.lastReasoningTokens = res.usage.reasoningTokens ?? 0
          stats.reasoningTokensTotal = (stats.reasoningTokensTotal ?? 0) + (res.usage.reasoningTokens ?? 0)
          stats.rounds = (stats.rounds ?? 0) + 1
          stats.tokensPerSecond = res.usage.tokensPerSecond
          stats.lastResponseMs = res.usage.durationMs
        }
        // Welle 60: Lauf-Roentgen fuer diese Modellrunde erfassen
        {
          const totalRoundMs = res.usage?.durationMs ?? 0
          const prefillMs = verdict?.promptEvalMs ?? Math.min(totalRoundMs, res.firstTokenMs ?? 0)
          const genMs = Math.max(0, totalRoundMs - prefillMs)
          const rTok = res.usage?.reasoningTokens ?? 0
          const cTok = res.usage?.completionTokens ?? 0
          const rShare = cTok > 0 && rTok > 0
            ? Math.min(1, rTok / cTok)
            : (res.reasoning.length + content.length > 0 ? res.reasoning.length / (res.reasoning.length + content.length) : 0)
          const thinkingMs = Math.round(genMs * rShare)
          const outputMs = Math.max(0, genMs - thinkingMs)
          telemetry.recordLlmRound({
            prefillMs,
            thinkingMs,
            outputMs,
            cacheTokens: verdict?.cacheTokens,
            promptTokens: verdict ? verdict.cacheTokens + verdict.promptEvalTokens : undefined,
            outTokens: res.usage?.completionTokens,
            firstTokenMs: res.firstTokenMs,
            // Welle 88: geschriebene Tokens getrennt nach Denken, Antworttext und Werkzeug-Argumenten (nur Zahlen)
            reasoningTokens: rTok,
            textChars: content.length,
            argChars: res.toolCalls.reduce((n, c) => n + c.name.length + JSON.stringify(c.arguments ?? {}).length, 0)
          })
        }
        const bgCtx = !ctxKnown && bgProbe ? await bgProbe : 0
        if (bgCtx > 0) {
          // Welle 32 Punkt 2: Hintergrund-Pruefung hat n_ctx geliefert - merken und (falls anders als gemerkt) uebernehmen
          ctxKnown = true
          ctxProbed = true
          ctxSource = 'server'
          measured(bgCtx)
          if (bgCtx !== contextWindow) contextWindow = bgCtx
          applyLimits()
        }
        if (!ctxKnown && !ctxProbed) {
          // Welle 13b: Kaltstart - Modell ist jetzt geladen, mit Geduld nachfragen (einmal je Lauf)
          ctxProbed = true
          const n = await llmProbePatient(opts.model, { attempts: 3, timeoutMs: 8000, pauseMs: 1000, signal })
          if (n > 0) {
            contextWindow = n
            ctxKnown = true
            ctxSource = 'server'
            measured(n)
            applyLimits()
          }
        }
        updateStats()
        stats.parts = kontextTeile(messages, toolsTokens, stats.usedTokens)
        emit({ type: 'context_stats', runId, stats: { ...stats } })
        emit({ type: 'telemetry', runId, telemetry: { ...telemetry.zwischenstand(), requests: telemetry.finish().requests } }) // Reiter „Analyse“: Balken je Runde schon waehrend des Laufs

        // Antwort am Token-Limit abgeschnitten (Denkmodell hat das Budget beim Nachdenken verbraucht) bzw. ohne finish_reason:
        // kein Abschluss, sondern Hinweis und neue Runde. Eigener Zaehler (Welle 13c), damit es nicht endlos laeuft.
        if (cutOff) {
          tokenRejections++
          if (tokenRejections > MAX_REJECTIONS) {
            return { status: 'incomplete', finalMessage: 'Antwort mehrfach am Token-Limit abgeschnitten („Längste Antwort“ in den Einstellungen erhöhen).', verifyGreen: false, reason: 'token_limit', reasonDetail: `(Längste Antwort: ${opts.model.maxTokens} Token)`, changed: everChanged }
          }
          const why = res.finishReason === 'length' ? `am Token-Limit (${opts.model.maxTokens}) abgeschnitten` : 'ohne regulären Abschluss beendet (abgeschnitten)'
          const nudge = msg(
            'user',
            `${HARNESS_REJECT_PREFIX}: Deine Antwort wurde ${why}, bevor ein Tool-Call kam. Denke kürzer und rufe sofort Tools auf (write/edit/verify), eine Datei pro Schritt. Große Dateien in Teilen schreiben (write_file + edit_file).`
          )
          messages.push(nudge)
          emit({ type: 'message', runId, message: nudge })
          emit({ type: 'error', runId, message: res.finishReason === 'length' ? 'Die Antwort war zu lang und wurde abgeschnitten. Forge macht weiter.' : 'Die Antwort kam unvollständig an. Forge versucht es noch einmal.', fatal: false, hinweis: true })
          thinkNext = false
          continue
        }

        // Welle 78: beim 1. und 2. Mal nur ein Hinweis (jedes Mal ein anderer), der Auftrag laeuft weiter. Erst das 3. Mal, ohne dass dazwischen
        // etwas gelang, haelt an. Wartet eine Nachricht des Benutzers, ist sie der naechste Schritt.
        if (fest && !steerWaiting) {
          const denken = res.festgefahren!.denken
          pushHarness(msg('user', wiederholungsHinweis(++haenger, { denken, gespraech: noTools || !toolsUsed || opts.mode === 'plan' })))
          if (haenger >= WIEDERHOLUNG_HALT) return { status: 'incomplete', finalMessage: WIEDERHOLUNG_ENDE, verifyGreen: false, reason: 'loop', reasonDetail: WIEDERHOLUNG_ENDE, changed: everChanged }
          if (denken) forceNoThink = true // nur das Nachdenken dieser Runde endet
          if (content.trim() && !wieder) angestossen = content // sagt das Modell gleich noch einmal dasselbe, erscheint es nicht doppelt
          flushPending(null)
          continue
        }

        // Welle 14: Nachricht des Benutzers wartet - nicht abschliessen, naechste Runde speist sie ein
        if (steerWaiting) {
          angestossen = ''
          if (zwischenOn && (meldetFertig || (freeAnswer && !antwortNur && !!content.trim()))) zw.fertig = content // sie bleibt das Ergebnis, auch wenn danach nur noch eine Antwort kommt
          flushPending(null)
          continue
        }
        if (aufhoeren) {
          zw.ende = true
          return { status: 'success', finalMessage: content, verifyGreen: lastVerifyOk === true && !changed, changed: everChanged }
        }
        // Welle 84: nur geantwortet, die Arbeit ist noch offen - unsichtbar weiter, ohne Hinweis und ohne dass es als Anstoss zaehlt
        if (zwischenWeiter) {
          angestossen = content // sagt das Modell es gleich noch einmal, erscheint es nicht doppelt
          nurGeantwortet = true
          pushHarness(msg('user', opts.mode === 'plan' ? HARNESS_ZWISCHEN_PLAN : HARNESS_ZWISCHEN_WEITER))
          flushPending(null)
          continue
        }
        // Welle 13c/85: Hinweis statt Abschluss - nur bei unlesbarem Tool-Aufruf oder wenn die Antwort Arbeit bloß ankündigt
        if (nudgeNow) {
          nudges++
          emit({ type: 'loop_guard', runId, kind: 'nudge', detail: `${callIssue ? 'Tool-Aufruf unvollständig' : 'Arbeit angekündigt, aber kein Tool-Call'} – Hinweis ${nudges}/${NUDGE_MAX}` })
          if (!callIssue && !wieder) { angestossen = content; nurGeantwortet = false }
          pushHarness(msg('user', callIssue && !noTools ? toolCallIssueNote(callIssue) : HARNESS_NUDGE))
          flushPending(null)
          continue
        }

        // Abschlussversuch (keine Tool-Calls)
        if (!calls.length) {
          const abschluss = nachFertig ? zw.fertig : content // Welle 84: die Schlussantwort stand schon vor der Nachricht da
          if (emptyFinal) {
            return { status: 'incomplete', finalMessage: abschluss, verifyGreen: false, reason: 'no_answer', changed: everChanged }
          }
          if (heldUnwritten) {
            // Pruefung Welle 12: zurueckgehaltene Aenderung nie nachgeholt -> nicht still als "fertig" enden (einmal je Zurueckhalten).
            // Welle 13c: zaehlt nicht als Ablehnung (heldUnwritten gilt nur einmal, keine Schleife)
            heldUnwritten = false
            pushHarness(msg('user', REFLECT_HELD_FINISH))
            continue
          }
          if (opts.mode === 'plan' || noTools) {
            return { status: 'success', finalMessage: abschluss, verifyGreen: lastVerifyOk === true && !changed, changed: everChanged }
          }
          // Echte Rueckfrage an den Benutzer: offene Punkte blockieren sie nicht (der naechste Lauf setzt fort)
          const skipTodos = !isFinishClaim(abschluss) && isUserQuestion(abschluss)
          if (!everChanged || noVerify) {
            const g = await finishGate(abschluss, 'unverified', { skipTodos })
            if (g) return g
            continue
          }
          const verifiedGreen = lastVerifyOk === true && !changed
          if (verifiedGreen) {
            const g = await finishGate(abschluss, 'verified', { skipTodos })
            if (g) return g
            continue
          }
          // Welle 13c: verify mit Zeitlimit (kein Rot) und seitdem nichts geaendert -> Abschluss erlaubt (verifyGreen false)
          if (lastVerifyTimeout && !changedSinceVerify) {
            const g = await finishGate(abschluss, 'timeout', { skipTodos })
            if (g) return g
            continue
          }
          if (autoCall) {
            // Auto-Verify: tool_call/tool_result/verify_result wie bei einem Modellaufruf
            // Welle 74: ein nur gemerkter Pruefbefehl laeuft nach denselben Regeln wie jeder Befehl (fragt also, wenn der Modus fragt)
            if (!(await gemerktDarf(autoCall))) {
              gemerktNein = true
              const nein = msg('tool', REJECTED_BY_USER, { toolCallId: autoCall.id, toolName: 'verify', ok: false })
              messages.push(nein)
              emit({ type: 'message', runId, message: nein })
              const g = await finishGate(abschluss, 'unverified', { skipTodos })
              if (g) return g
              continue
            }
            const t0 = Date.now()
            emit({ type: 'tool_call', runId, call: autoCall })
            await standAbwarten() // Welle 91
            const handle = beginStep(runId, autoCall.id, signal)
            const live = liveOutput((text) => emit({ type: 'tool_output', runId, callId: autoCall!.id, text }))
            const r = await inStep({ runId, callId: autoCall.id, background: state.background, abgeben: null, fest: 'Das ist die letzte Prüfung vor dem Ende. Verschieb stattdessen den ganzen Auftrag in den Hintergrund.' }, () => dispatchTool('verify', {}, { ...ctx, signal: handle.signal, onOutput: live.onOutput })).finally(() => { live.stop(); handle.end() })
            if (handle.aborted()) { r.ok = false; r.output += `\n\n${STEP_ABORTED}` }
            if (state.aborted) throw new Error('abgebrochen')
            await recordVerify(r.ok, r.full ?? r.output, t0)
            if (r.ok && !r.output.startsWith(VERIFY_NEUTRAL)) brake?.reset() // Welle 18b: verify gruen = Fortschritt
            if (r.ok) haenger = 0
            emit({ type: 'tool_result', runId, callId: autoCall.id, name: 'verify', ok: r.ok, output: r.output, durationMs: Date.now() - t0, ...(r.full ? { full: r.full } : {}), ...(verifyCommand ? { extra: { command: verifyCommand } } : {}) })
            const toolMsg = msg('tool', r.output, { toolCallId: autoCall.id, toolName: 'verify', ok: r.ok, ms: Date.now() - t0, ...(verifyCommand ? { extra: { command: verifyCommand } } : {}) })
            messages.push(toolMsg)
            emit({ type: 'message', runId, message: toolMsg })
            const hint = sameErrorHint(r.ok, r.output)
            if (r.ok) {
              const g = await finishGate(abschluss, 'verified', { skipTodos })
              if (g) return g
              continue
            }
            if (lastVerifyTimeout) {
              const g = await finishGate(abschluss, 'timeout', { skipTodos })
              if (g) return g
              continue
            }
            // Welle 92: nur schon vorher rote Tests rot -> das zaehlt nicht gegen den Auftrag
            const vr = await vorherRot()
            if (vr?.nurVorher) {
              const g = await finishGate(abschluss, 'verified', { skipTodos })
              if (g) return g
              continue
            }
            verifyRejections++
            if (verifyRejections > MAX_REJECTIONS) {
              return { status: 'incomplete', finalMessage: abschluss, verifyGreen: false, reason: 'verify_red', reasonDetail: `(Stand: ${r.output.split('\n')[0]})`, changed: everChanged }
            }
            const reject = msg('user', `${HARNESS_REJECT_PREFIX} (Stand: ${r.output.split('\n')[0]}). ${HARNESS_AUTO_VERIFY_RED}${vr?.bekannt.length ? vorherRotZusatz(vr.bekannt) : ''}`)
            messages.push(reject)
            emit({ type: 'message', runId, message: reject })
            // Welle 9 CORE-A: Fehlerstellen des Auto-Verify (+ Welle 12b Reflexion/Denkaufwand), dann ggf. Ansatzwechsel
            flushPending(hint)
            continue
          }
          // Welle 92: das letzte volle verify war rot und seither ist nichts geaendert - nur schon vorher rote Tests zaehlen nicht
          const vr = lastVerifyOk === false && !tierGreen && !changedSinceVerify ? await vorherRot() : null
          if (vr?.nurVorher) {
            const g = await finishGate(abschluss, 'verified', { skipTodos })
            if (g) return g
            continue
          }
          const stand = tierGreen ? 'nur die Schnellprüfung ist grün, das volle verify fehlt noch' : lastVerifyOk === null ? 'noch nie ausgeführt' : lastVerifyOk ? 'grün, aber danach erneut geändert' : lastVerifyOutput.split('\n')[0]
          verifyRejections++
          if (verifyRejections > MAX_REJECTIONS) {
            return { status: 'incomplete', finalMessage: abschluss, verifyGreen: false, reason: 'verify_red', reasonDetail: `(Stand: ${stand})`, changed: everChanged }
          }
          const reject = msg(
            'user',
            `${HARNESS_REJECT_PREFIX} (Stand: ${stand}). Führe das Tool verify aus und behebe Fehler, bevor du abschließt.${vr?.bekannt.length ? vorherRotZusatz(vr.bekannt) : ''}`
          )
          messages.push(reject)
          emit({ type: 'message', runId, message: reject })
          flushPending(null) // Welle 12b: z. B. Hinweis "gleiche Hypothese" aus dieser Antwort
          continue
        }

        // Tool-Calls ausfuehren
        if (noTools) noToolRounds++
        userRefused = false
        angestossen = ''
        nurGeantwortet = false
        let pendingHint: ChatMessage | null = null
        // Welle 18b: Gedanken- bzw. Zwischentext-Saetze dieser Runde (gleicher Gedankensatz zaehlt als Wiederholung)
        roundThoughts = brake ? loopThoughts(content, res.reasoning) : []
        // Welle 60: Reine, zustandslose Lese-Tools (list_files, grep, outline, search_docs, use_skill, find_symbol lesend)
        // bei >= 2 Aufrufen in einer Runde parallel vorstarten; Reihenfolge der Ergebnisse bleibt 100 % deterministisch.
        const parallelReads = new Map<string, Promise<ToolResult>>()
        if (calls.length >= 2 && !noTools) {
          for (const c of calls) {
            if (isRawArgs(c.arguments)) continue
            const isStatelessRead =
              c.name === 'list_files' ||
              c.name === 'grep' ||
              c.name === 'outline' ||
              c.name === 'search_docs' ||
              c.name === 'use_skill' ||
              (c.name === FIND_SYMBOL_TOOL && !(typeof c.arguments.new_name === 'string' && c.arguments.new_name.trim()))
            if (isStatelessRead && !ordner.offen(c.name, c.arguments, 'read')) parallelReads.set(c.id, dispatchTool(c.name, c.arguments, ctx))
          }
        }
        for (const call of calls) {
          if (state.aborted) throw new Error('abgebrochen')
          const def = getTool(call.name)
          let hookBlockOut: string | null = null
          let ordnerNein: string | null = null
          let planBlock: string | null = null
          // manual: fragt bei write, exec und web; accept_edits: bei exec und web; auto: nie
          const t0 = Date.now()
          let ok = false
          let moved = false // Welle 74: der Benutzer hat diesen Schritt in den Hintergrund verschoben
          let output = ''
          let wrote: string | null = null // Welle 18b: erfolgreich geschriebene Datei (write_file/edit_file) fuer die Schleifen-Bremse
          let fullOut: { base: string; full: string } | null = null // Welle 33 B2: ungekuerzte Ausgabe nur fuer die Oberflaeche
          let extra: StepExtra | undefined // Welle 74: Unterschied und Bilder nur fuer die Schritt-Zeile
          const effectiveKind = def
            ? def.name === MCP_TOOL && opts.mcp?.isReadOnlyCall(call.arguments)
              ? 'read'
              : callKind(def, call.arguments)
            : 'exec'
          if (!def) {
            output = unbekanntesTool(call.name) // Welle 87: mit den erlaubten Namen
          } else if (noTools) {
            // Smalltalk/Wissensfrage/Abbruch: nichts ausfuehren, das Modell soll direkt antworten
            output = HARNESS_NO_TOOLS
            emit({ type: 'tool_call', runId, call })
          } else if (isRawArgs(call.arguments)) {
            // Welle 13c: Argumente waren kein gueltiges JSON (meist am Token-Limit abgeschnitten) - nicht ausfuehren, Hinweis
            output = toolCallIssueNote(`Die Argumente deines Aufrufs von ${call.name} waren unvollständig bzw. kein gültiges JSON (vermutlich abgeschnitten).`)
            emit({ type: 'tool_call', runId, call })
            emit({ type: 'loop_guard', runId, kind: 'nudge', detail: `Tool-Aufruf ${call.name} abgeschnitten – Datei in Teilen schreiben` })
          } else if (ctx.disabledTools?.[def.name]) {
            // Welle 72: gerade ausgeschaltet - klare Antwort, ohne vorher nach einer Freigabe zu fragen
            output = ctx.disabledTools[def.name]!
            emit({ type: 'tool_call', runId, call })
          } else if (planMode && (planBlock = planRefusal(def, call.arguments, effectiveKind)) !== null) {
            output = planBlock
          } else if (reflectGate && (isFileEditTool(def.name) || (def.name === FIND_SYMBOL_TOOL && effectiveKind === 'write'))) {
            // Welle 12b: nach verify rot ohne Hypothese/Beleg/Aenderung -> Aenderung nicht ausfuehren (vor jeder Rueckfrage)
            output = REFLECT_MISSING
            reflectHeld = true
            emit({ type: 'tool_call', runId, call })
          } else if (hookRunner && (hookBlockOut = await hookBlock(def.name, call.arguments)) !== null) {
            // Welle 14 Teil 3: beforeCommand-Hook sperrt den Befehl (vor jeder Rueckfrage, nichts wird ausgefuehrt)
            output = hookBlockOut
            emit({ type: 'tool_call', runId, call })
          } else if ((ordnerNein = await ordner.klaeren(def.name, call.arguments, effectiveKind)) !== null) {
            // Welle 74: Pfad ausserhalb der Ordner und kein Ja (bzw. nur lesen) - vor der Freigabe-Frage, nichts wird ausgefuehrt
            if (state.aborted) throw new Error('abgebrochen')
            output = ordnerNein
            if (ordner.neinGesagt()) userRefused = true // die Antwort danach gilt wie nach jeder abgelehnten Frage
            emit({ type: 'tool_call', runId, call })
          } else {
            const kind = effectiveKind
            // verify ohne target fragt nie; verify mit target fuehrt einen beliebigen Befehl aus -> fragt wie run_command (Welle 12a)
            const plainVerify = def.name === 'verify' && !verifyTarget(call.arguments) && !(verifyFromForgeJson() && verifyGemerkt)
            // Welle 51: optional web_search ohne Rueckfrage erlauben (web_fetch bleibt geschuetzt)
            const webSearchFree = def.name === 'web_search' && opts.web?.allowSearchNoAsk === true
            // Welle 74: der Befehl nennt einen Ordner, der nur zum Lesen da ist, und es ist nicht klar, was er dort tut -> in jedem Modus fragen,
            // auch nach „im ganzen Lauf erlauben“ (nur eine Regel fuer genau diesen Befehl erspart die Frage)
            const nurLesen = kind === 'exec' ? befehlUndNurLesen(orte, def.name, call.arguments) : null
            // Welle 88: „git status“, „ls src“ … zeigen nur an und bleiben im Projekt - dafuer fragt Forge in keinem Modus
            const zeigtNur = def.name === 'run_command' && fragtNieBefehl(String(call.arguments.command ?? ''), process.platform === 'win32')
            const needsAsk = nurLesen?.art === 'unklar' || !def.noAsk && !webSearchFree && !zeigtNur && (
              (opts.mode === 'manual' && kind !== 'read' && !plainVerify) ||
              (opts.mode === 'accept_edits' && (kind === 'exec' || kind === 'web' || (kind === 'write' && !!def.askInAcceptEdits)) && !plainVerify))
            // Welle 14: dauerhafte Freigabe pro Befehlsmuster und Projekt ("Immer erlauben: npm test") -> ohne Rueckfrage
            // Gemerkter Pruefbefehl: die Frage nennt den Befehl, Freigaben gelten fuer ihn wie fuer jeden anderen
            const askCall = def.name === 'verify' && !verifyTarget(call.arguments) && verifyGemerkt && verifyCommand ? { ...call, arguments: { target: verifyCommand } } : call
            const command = needsAsk && opts.commandAllowed ? commandOfCall(askCall) : null
            const ruleAllowed = !!command && opts.commandAllowed!(command)
            let allowed = true
            // Kein Pruefbefehl beim Start: forge.json legt der Benutzer an (Karte im Chat) - schreibt das Modell sie trotzdem, immer fragen
            // (auch nach einer Freigabe im Lauf). write_file mit ungueltigem Inhalt: gar nicht erst fragen, exaktes Format zurueck.
            const forgeJsonWrite = !verifyAtStart && isFileEditTool(def.name) && isForgeJson(orte, opts.cwd, call.arguments.path)
            const forgeJsonBad = forgeJsonWrite && def.name === 'write_file' ? forgeJsonError(call.arguments.content) : null
            // Welle 43/74: forge.json mit nur "verify" -> wie propose_verify (gemerkt oder verfallen), die Datei wird nicht geschrieben
            const routedVerify = forgeJsonWrite && !forgeJsonBad && def.name === 'write_file' && proposeVerify ? forgeJsonOnlyVerify(call.arguments.content) : null
            if (forgeJsonWrite && !forgeJsonBad && !routedVerify) {
              const v = def.name === 'write_file' ? forgeJsonVerify(call.arguments.content) : null
              emit({ type: 'error', runId, message: `Das Modell möchte forge.json anlegen/ändern${v ? ` (Prüfbefehl: ${v.slice(0, 200)})` : ' (Prüfbefehl)'}. Nur freigeben, wenn der Befehl stimmt – er gilt dann sofort in diesem Lauf. Sonst ablehnen und unter Einstellungen → Verhalten → Prüfbefehl selbst festlegen.`, fatal: false })
            }
            // Welle 14 Teil 2: nur ausgewaehlte Aenderungsbloecke angenommen (Berechtigungskarte) -> geaenderte Argumente + Hinweis
            let partial: { args: Record<string, unknown>; abs: string; note: string; acceptedCount: number; total: number } | null = null
            if (!forgeJsonBad && !routedVerify && (forgeJsonWrite || (needsAsk && !alwaysAllowed.has(def.name) && !ruleAllowed))) {
              // Welle 7: Diff-Vorschau fuer write_file/edit_file (Fehler -> ohne Vorschau)
              let preview: EditPreview | undefined
              if (isFileEditTool(def.name)) {
                // Welle 89: die Vorschau rechnet wie das Werkzeug - dazu muss das Lese-Buch wissen, zu welcher Antwort dieser Aufruf gehoert
                if (ctx.readLedger) ctx.readLedger.current = { callId: call.id, step: round + 1, antwort: antwortNr }
                try {
                  preview = await buildEditPreview(call, orte, ctx.readLedger)
                } catch {
                  preview = undefined
                } finally {
                  if (ctx.readLedger) ctx.readLedger.current = null
                }
              } else if (def.name === 'keyword_rules') {
                preview = keywordPermissionPreview(call.arguments, opts.keywords)
              }
              const why = nurLesen?.art === 'unklar' ? `Der Befehl nennt den Ordner „${nurLesen.folder.name}“. Der ist nur zum Lesen da, und Forge kann nicht sicher sehen, ob der Befehl dort etwas ändert.` : ''
              emit({ type: 'permission_request', runId, call: askCall, ...(preview ? { preview } : {}), ...(why ? { why } : {}) })
              const answer: boolean | PermissionDecision = opts.askPermission ? await (why || forgeJsonWrite ? opts.askPermission(askCall, { immer: true }) : opts.askPermission(askCall)) : false
              allowed = typeof answer === 'boolean' ? answer : answer.allow === true
              // Welle 14 Teil 2: Teilannahme (nur einige Bloecke). Leere Auswahl = abgelehnt; alle Bloecke = ganz erlaubt.
              const picked = typeof answer === 'object' && allowed && Array.isArray(answer.hunks) && isFileEditTool(def.name) ? answer.hunks : null
              if (picked && preview?.hunks?.length) {
                const valid = preview.hunks.filter((h) => picked.includes(h.id)).map((h) => h.id)
                if (valid.length === 0) allowed = false
                else if (valid.length < preview.hunks.length) {
                  if (ctx.readLedger) ctx.readLedger.current = { callId: call.id, step: round + 1, antwort: antwortNr } // Welle 89: wie bei der Vorschau
                  partial = await partialEditArgs(call, orte, valid, preview.hunks, ctx.readLedger).finally(() => { if (ctx.readLedger) ctx.readLedger.current = null })
                  // Datei inzwischen anders o. Ae.: nichts Unerwuenschtes schreiben - lieber ablehnen und Bescheid geben
                  if (!partial) {
                    allowed = false
                    emit({ type: 'error', runId, message: `Die Auswahl der Änderungsblöcke für ${String(call.arguments.path ?? '')} ließ sich nicht anwenden – die Änderung wurde nicht geschrieben.`, fatal: false })
                  }
                }
              }
            }
            const isRead = READ_TOOL_SET.has(def.name) && kind === 'read'
            const key = isRead ? readKey(def.name, call.arguments) : ''
            if (forgeJsonBad) {
              ok = false
              output = forgeJsonBad
              emit({ type: 'tool_call', runId, call })
            } else if (routedVerify && proposeVerify) {
              ok = true
              const r = proposeVerify({ command: routedVerify, reason: '' })
              output = `forge.json nicht geschrieben – den Prüfbefehl merkt sich Forge selbst.\n${proposalOutput(r, routedVerify)}`
              extra = { pruefbefehl: { befehl: routedVerify, gemerkt: r === 'gemerkt' } }
              emit({ type: 'tool_call', runId, call })
            } else if (!allowed) {
              output = REJECTED_BY_USER
              userRefused = true
            } else if (loopGuardOn && isRead && (await rereadHit(def.name, call.arguments, key))) {
              // Welle 8: identisches Lesen -> Kurzantwort statt Tool (Inhalt steht unverkuerzt oben im Verlauf)
              ok = true
              output = opts.mode === 'plan' ? HARNESS_REREAD_NOTE.replace(/Nutze ihn und schreibe jetzt.*$/, 'Nutze ihn für den Plan.') : HARNESS_REREAD_NOTE
              readsSinceChange++
              const rAbs = def.name === 'read_file' ? fileTarget(orte, call.arguments.path) : null
              if (rAbs) ctx.readLedger?.countRead(rAbs) // Welle 27: Lese-Zaehler je Datei (ganzer Lauf)
              emit({ type: 'tool_call', runId, call })
              emit({ type: 'loop_guard', runId, kind: 'reread', detail: `${def.name} ${String(call.arguments.path ?? call.arguments.pattern ?? call.arguments.query ?? '')}`.trim() })
            } else {
              emit({ type: 'tool_call', runId, call })
              // Welle 91: alles außer Lesen und Web kann im Ordner etwas ändern (MCP auch, wenn der Server den Aufruf „lesend“ nennt)
              if (kind === 'write' || kind === 'exec' || def.name === MCP_TOOL) await standAbwarten()
              // Welle 7: vor dem ersten Schreibversuch je Datei sichern (fuer "Rueckgaengig")
              const target = isFileEditTool(def.name) ? fileTarget(orte, call.arguments.path) : null
              if (target) await backupBeforeWrite(target)
              // Welle 92: SKILL.md eines Projekt-Skills (nur am Pfad erkannt) - Stand vorher Byte fuer Byte merken (fuer die Versionskopie)
              const skillOrdner = target ? projektSkillOrdner(opts.cwd, target) : ''
              const skillVorher = skillOrdner ? leseRoh(target!) : null
              // Welle 12c: verify des Modells nach Aenderungen -> erst die Schnellstufen (Typecheck/Lint, betroffene Tests); das volle
              // verify folgt beim Abschluss bzw. beim naechsten verify ohne weitere Aenderung
              const tiers = tieredOn && def.name === 'verify' && !verifyTarget(call.arguments) && changedSinceTier && tierFiles.size
                ? detectTiers(opts.cwd, verifyCommand, [...tierFiles])
                : []
              // Keine Stufe lief wirklich (alle Werkzeuge fehlen) -> gleich das volle verify
              // Welle 74: der Benutzer kann den laufenden Befehl in den Hintergrund verschieben (step-background.ts)
              const step: StepScope = { runId, callId: call.id, background: state.background, abgeben: null }
              const tierRun = tiers.length ? await inStep(step, () => runTiers(tiers, ctx, verifyCommand)) : null
              const tiered = !!tierRun && tierRun.ran.length > 0
              // Welle 20: Projektordner vor einem aendernden run_command merken (neue a.out/*.o/*.exe danach erkennen)
              const strayBefore = def.name === 'run_command' && opts.mode !== 'plan' && !isReadOnlyCommand(String(call.arguments.command ?? '')) ? await listProjectFiles(opts.cwd).catch(() => null) : null
              // Welle 74: die Zeitleiste der Vorschau merkt sich vorher, wie die Dateien aussehen - ein Befehl sagt nicht, was er aendert
              const befehl = opts.mode === 'plan' || !opts.befehle ? null
                : def.name === 'verify' ? verifyCommand ?? null : def.name === 'run_command' || def.name === 'run_background' ? String(call.arguments.command ?? '') : null
              const befehlAendert = befehl !== null && !isReadOnlyCommand(befehl)
              if (befehlAendert) await opts.befehle!.vorher(runId).catch(() => undefined)
              if (ctx.readLedger) ctx.readLedger.current = { callId: call.id, step: round + 1, antwort: antwortNr }
              const prefetched = !tierRun && !partial ? parallelReads.get(call.id) : undefined
              // Welle 74: Stand vor dem Schritt (Unterschied in der Schritt-Zeile), eigener Abbruch und Live-Ausgabe je Schritt
              const textBefore = target ? await leseText(target).catch(() => null) : null
              const handle = beginStep(runId, call.id, signal)
              const live = liveOutput((text) => emit({ type: 'tool_output', runId, callId: call.id, text }))
              const raw: ToolResult = tierRun && tiered ? { ok: tierRun.ok, output: trimOutput(tierRun.output, Math.max(ctx.maxOutputLines, 420), undefined, false, ctx.zahlen?.kuerzung) } : await (prefetched ?? inStep(step, () => dispatchTool(call.name, partial ? partial.args : call.arguments, { ...ctx, signal: handle.signal, onOutput: live.onOutput }))).finally(() => { if (ctx.readLedger) ctx.readLedger.current = null; live.stop(); handle.end() })
              if (befehlAendert) await opts.befehle!.nachher(runId, befehl).catch(() => undefined)
              // Welle 87: am Zeitlimit umgezogen (run_command) - lief nicht regulaer durch, zaehlt hier wie verschoben
              moved = !!step.moved || (def.name === 'run_command' && !!raw.extra?.background)
              const r: ToolResult = step.moved ? { ok: true, output: movedText(step.moved, ctx.maxOutputLines), extra: { background: step.moved.info.id } } : raw
              if (step.moved && def.name === 'verify' && !tiers.length && !verifyTarget(call.arguments)) movedVerify = { id: step.moved.info.id, at: mutations, t0 }
              if (handle.aborted()) { r.ok = false; r.output += `\n\n${STEP_ABORTED}` } else if (signal.aborted && !r.ok && def.name !== ASK_USER_TOOL) r.output += `\n\n${STEP_STOPPED}` // die Rueckfrage sagt es selbst
              const checked = def.name === 'verify' ? verifyTarget(call.arguments) || (tierRun && tiered ? tierRun.ran.map((t) => t.command).join(' && ') : verifyCommand) : null
              extra = mergeExtra(r.extra, checked ? { command: checked } : undefined)
              if (tiered) changedSinceTier = false
              ok = r.ok
              output = r.output
              const skill = ok && def.name === 'use_skill' ? skillNameAus(output) : ''
              if (skill) { skillsGeladen.delete(skill); skillsGeladen.set(skill, output) } // Welle 90
              if (skill && !skill.includes('/')) { try { opts.skills?.zaehle?.(skill, opts.cwd, 'geladen') } catch { /* nur Zahlen */ } } // Welle 92
              // Welle 74: regulaer durchgelaufen (im Hauptordner) - nur solche Befehle darf das Modell als Pruefbefehl nennen
              if (ok && !moved && (def.name === 'run_command' || def.name === 'verify') && !(typeof call.arguments.cwd === 'string' && call.arguments.cwd.trim() && call.arguments.cwd.trim() !== '.')) {
                const lief = commandOfCall(call)
                if (lief) opts.pruefbefehl?.gelaufen(lief)
              }
              if (r.full) fullOut = { base: r.output, full: r.full }
              if (verifyAnnounce && def.name === 'verify' && !verifyTarget(call.arguments)) {
                output += `\n[Harness] Prüfbefehl „${verifyAnnounce}“ vom Benutzer festgelegt – gilt ab jetzt für verify.`
                verifyAnnounce = null
              }
              if (partial && ok) {
                // Das Modell kennt den neuen Inhalt nicht genau: Lesespeicher fuer die Datei verwerfen (edit_file verlangt erst read_file)
                ctx.readCache?.delete(partial.abs)
                output += `\n\n${HARNESS_PARTIAL_PREFIX}: ${partial.note}`
                emit({ type: 'loop_guard', runId, kind: 'partial', detail: `${toRel(orte, partial.abs)}: ${partial.acceptedCount} von ${partial.total} Änderungsblöcken übernommen` })
              }
              // Welle 20: neue Testprogramme/Objektdateien im Projekt -> Hinweis an der Tool-Ausgabe, Liste fuer die Fertig-Karte
              if (strayBefore) {
                const fresh = (await newStrayBinaries(opts.cwd, strayBefore).catch(() => [] as string[])).filter((f) => !strayFiles.has(f))
                if (fresh.length) {
                  for (const f of fresh) strayFiles.add(f)
                  output += `\n\n${strayNote(fresh)}`
                  emit({ type: 'stray_files', runId, paths: [...strayFiles] })
                }
              }
              // Welle 14 Teil 2: FORGE.md in Unterordnern beim "Betreten" (nur angehaengt; einmal je Kontext, nach Kompression erneut)
              if (ok && rulesOn) output += subfolderRulesFor(def.name, call.arguments, output)
              // freigegebene forge.json (Lauf ohne Pruefbefehl): Inhalt pruefen; gueltig -> Pruefbefehl gilt ab dem naechsten verify
              if (forgeJsonWrite && ok && target) {
                let text = ''
                try { text = await readFile(target, 'utf8') } catch { /* gleich ungueltig */ }
                const c = checkForgeJsonText(text, { requireVerify: true })
                if (!c.ok) output += `\n\n${c.error}`
                else {
                  const v = verifyFromForgeJson()
                  verifyAnnounce = null // steht schon hier
                  output += `\n\n[Harness] forge.json freigegeben: Prüfbefehl „${v}“ gilt ab sofort – rufe jetzt verify auf (ohne target).`
                }
              }
              // Welle 92: geaenderte SKILL.md - die alte Fassung bleibt als Kopie in .versionen; Maengel der Form stehen hier (nur dann ein Anhang)
              if (skillOrdner && target && ok) {
                sichereNachAenderung(target, skillVorher)
                const form = skillFormHinweis(await leseText(target).catch(() => ''), skillOrdner)
                if (form) output += `\n\n${form}`
              }
              const multiTargets = !target && ok && r.changedPaths?.length ? r.changedPaths : null
              if (target && ok) {
                runWroteFiles = true
                wrote = target
                emit({ type: 'file_changed', runId, path: toRel(orte, target), kind: fileKinds.get(target) ?? 'modified' })
                if (imHauptordner(orte, target)) {
                  tierFiles.add(toRel(orte, target))
                  if (repoMapOn) markRepoFileDirty(opts.cwd, toRel(orte, target))
                }
              } else if (multiTargets) {
                runWroteFiles = true
                wrote = multiTargets[0]!
                for (const p of multiTargets) {
                  emit({ type: 'file_changed', runId, path: toRel(orte, p), kind: fileKinds.get(p) ?? 'modified' })
                  if (!imHauptordner(orte, p)) continue
                  tierFiles.add(toRel(orte, p))
                  if (repoMapOn) markRepoFileDirty(opts.cwd, toRel(orte, p))
                }
              }
              // Welle 14 Teil 3: afterEdit-Hooks (z. B. Formatieren) - vor der Syntaxpruefung, damit sie den formatierten Stand prueft
              if (target && ok && hookRunner?.has('afterEdit') && imHauptordner(orte, target)) { // Hooks stehen in der forge.json des Hauptordners
                const fileHash = async (): Promise<string | null> => { try { return hashText(await readFile(target, 'utf8')) } catch { return null } }
                const before = await fileHash()
                const results = await hookRunner.afterEdit(toRel(orte, target), target, signal)
                for (const r of results) emitHook(r)
                if (results.length) {
                  const changedByHook = before !== (await fileHash())
                  if (changedByHook) ctx.readCache?.delete(target) // Inhalt dem Modell nicht mehr genau bekannt -> edit_file verlangt read_file
                  output += afterEditNote(results, changedByHook)
                }
                if (state.aborted) throw new Error('abgebrochen')
              }
              if (target && ok) {
                const d = stepDiff(toRel(orte, target), textBefore, await leseText(target).catch(() => textBefore ?? ''))
                if (d) extra = mergeExtra(extra, { diffs: [d] })
              }
              // Welle 9 CORE-A: Syntaxpruefung nur dieser Datei direkt nach write_file/edit_file (Fehler in Sekunden statt nach dem Build)
              if (target && ok && opts.syntaxCheck !== false) {
                const s0 = Date.now()
                // Welle 17: Header -> auch die direkt einbindenden .c/.cpp (hoechstens 10); Modell bekommt die gekuerzte Meldung (brief)
                const sc = await syntaxCheck(target, heimatVon(orte, target), undefined, signal, { dependents: true })
                const rel = toRel(orte, target)
                if (sc.skipped || sc.ok) syntaxRed.delete(rel)
                else syntaxRed.set(rel, { abs: target, brief: sc.brief ?? sc.output.slice(0, 2000), flags: sc.flags })
                if (!sc.skipped) {
                  emit({ type: 'syntax_check', runId, path: rel, ok: sc.ok, output: sc.output, durationMs: Date.now() - s0 })
                  const dep = sc.dependents
                  const depNote = dep && dep.checked.length ? `, eingebunden in ${dep.checked.length} Datei${dep.checked.length === 1 ? '' : 'en'} geprüft${dep.more ? `, +${dep.more} nicht geprüft` : ''}` : ''
                  output += sc.ok
                    ? `\n${HARNESS_SYNTAX_PREFIX} ok (${sc.tool}${depNote})`
                    : `\n\n${HARNESS_SYNTAX_PREFIX} ROT (${sc.tool}):\n${(sc.brief ?? sc.output).slice(0, 2000)}\nBehebe das sofort mit edit_file, bevor du weitermachst.`
                }
              }
              // Welle 89: Umbenennen ueber mehrere Dateien (find_symbol mit new_name) - Hook und Syntaxpruefung je Datei wie bei jeder anderen
              // Aenderung, hoechstens NACHLAUF_MAX_DATEIEN Dateien im Hauptordner, Ergebnis als EIN Anhang. Vorher wurden die Dateien nur gemeldet.
              if (multiTargets && (hookRunner?.has('afterEdit') || opts.syntaxCheck !== false)) {
                const imProjekt = multiTargets.filter((p) => imHauptordner(orte, p))
                const zeilen: string[] = []
                const hookOk = new Map<string, number>()
                const vomHook: string[] = []
                const synOk: string[] = []
                const rot: string[] = []
                let synTool = ''
                for (const p of imProjekt.slice(0, NACHLAUF_MAX_DATEIEN)) {
                  const rel = toRel(orte, p)
                  if (hookRunner?.has('afterEdit')) {
                    const fileHash = async (): Promise<string | null> => { try { return hashText(await readFile(p, 'utf8')) } catch { return null } }
                    const before = await fileHash()
                    const results = await hookRunner.afterEdit(rel, p, signal)
                    for (const h of results) {
                      emitHook(h)
                      if (h.skipped) zeilen.push(`${HARNESS_HOOK_PREFIX} „${h.command}“ (${rel}): ${h.output}`)
                      else if (h.ok) hookOk.set(h.command, (hookOk.get(h.command) ?? 0) + 1)
                      else zeilen.push(`${HARNESS_HOOK_PREFIX} „${h.command}“ meldet bei ${rel} einen Fehler (${h.timedOut ? 'Zeitlimit' : `exit ${h.code ?? '?'}`}):\n${h.output}\nBehebe das, wenn es deine Änderung betrifft.`)
                    }
                    if (results.length && before !== (await fileHash())) {
                      ctx.readCache?.delete(p) // Inhalt dem Modell nicht mehr genau bekannt -> edit_file verlangt read_file
                      vomHook.push(rel)
                    }
                    if (state.aborted) throw new Error('abgebrochen')
                  }
                  if (opts.syntaxCheck !== false) {
                    const s0 = Date.now()
                    const sc = await syntaxCheck(p, heimatVon(orte, p), undefined, signal)
                    if (sc.skipped || sc.ok) syntaxRed.delete(rel)
                    else syntaxRed.set(rel, { abs: p, brief: sc.brief ?? sc.output.slice(0, 2000), flags: sc.flags })
                    if (!sc.skipped) {
                      emit({ type: 'syntax_check', runId, path: rel, ok: sc.ok, output: sc.output, durationMs: Date.now() - s0 })
                      if (sc.ok) { synOk.push(rel); synTool = sc.tool }
                      else rot.push(rot.length < NACHLAUF_MAX_ROT ? `${HARNESS_SYNTAX_PREFIX} ROT (${sc.tool}) in ${rel}:\n${(sc.brief ?? sc.output).slice(0, 1200)}` : `${HARNESS_SYNTAX_PREFIX} ROT (${sc.tool}) in ${rel}`)
                    }
                    if (state.aborted) throw new Error('abgebrochen')
                  }
                }
                const dateien = (n: number): string => `${n} Datei${n === 1 ? '' : 'en'}`
                const kopf = [...hookOk].map(([c, n]) => `${HARNESS_HOOK_PREFIX} „${c}“: ok (${dateien(n)})`)
                if (vomHook.length) zeilen.push(`${HARNESS_HOOK_PREFIX}: vom Hook verändert (z. B. formatiert): ${vomHook.join(', ')} – lies sie mit read_file neu, bevor du sie weiter änderst.`)
                if (synOk.length) zeilen.push(`${HARNESS_SYNTAX_PREFIX} ok (${dateien(synOk.length)}, ${synTool})`)
                if (rot.length) zeilen.push(...rot, 'Behebe das sofort mit edit_file, bevor du weitermachst.')
                const mehr = imProjekt.length - NACHLAUF_MAX_DATEIEN
                if (mehr > 0) zeilen.push(`… ${dateien(mehr)} darüber hinaus nicht nachgeprüft (höchstens ${NACHLAUF_MAX_DATEIEN} je Aufruf).`)
                if (kopf.length || zeilen.length) output += `\n\n[Harness] Nachlauf für ${dateien(imProjekt.length).replace(' ', ' geänderte ')}:\n${[...kopf, ...zeilen].join('\n')}`
              }
              // Welle 33 B3: Sprachserver-Diagnosen (Typfehler, unbekannte Namen ...) - nur wenn die Syntax nicht schon rot ist, hoechstens
              // 3 Fehler, nur bei Fehlern ein Anhang. Kein Server/keine Antwort in der Zeit -> nichts (stiller Rueckfall).
              if (target && ok && opts.lsp && imHauptordner(orte, target) && !syntaxRed.has(toRel(orte, target))) {
                try {
                  const d = await opts.lsp.diagnostics(opts.cwd, target)
                  // Welle 89: verlangt werden nur Fehler in den geaenderten Zeilen (und ab der zweiten Aenderung der Datei solche, die es bei
                  // der vorigen Diagnose noch nicht gab); alte Fehler der Datei werden nur gezaehlt. Dieselbe eine Anfrage wie bisher.
                  if (d?.errors.length) output += formatLspDiagnostics(toRel(orte, target), d, HARNESS_LSP_PREFIX, { bereich: geaenderteZeilen(textBefore, await leseText(target).catch(() => '')), vorher: lspVorher.get(target) })
                  if (d) lspVorher.set(target, d.errors.map(lspSchluessel))
                } catch { /* ohne LSP weiter */ }
                if (state.aborted) throw new Error('abgebrochen')
              }
              if (r.memory) emit({ type: 'memory', runId, point: r.memory })
              // Welle 85: Zeile „Erinnert“ nur für das, was das Modell wirklich ganz gelesen hat
              if (r.memoryRead?.length) emit({ type: 'memory_applied', runId, points: r.memoryRead, tokens: estimateTokens(r.output) })
              if (isRead) {
                // outline ist billig (nur Signaturen) und genau das gewuenschte Verhalten -> zaehlt nicht ins Lese-Budget
                if (def.name !== 'outline') readsSinceChange++
                if (ok) {
                  const abs = def.name === 'read_file' && call.arguments.git_diff !== true ? fileTarget(orte, call.arguments.path) : null
                  seenReads.set(key, { callId: call.id, hash: abs ? ctx.readCache?.get(abs) : undefined })
                }
              }
              const mayChangeFiles = (kind === 'write' && def.name !== 'keyword_rules') || (def.name === 'run_command' && !isReadOnlyCommand(String(call.arguments.command ?? '')))
              // Welle 92: fuer den naechsten Auftrag vorsichtig - auch ein gescheiterter Befehl kann Dateien geaendert haben
              if (mayChangeFiles) { laufGeaendert = true; letztePruefung = null }
              if (mayChangeFiles && ok) {
                heldUnwritten = false
                mutations++ // Welle 17: Abschluss-Build nur nach Aenderungen seit dem letzten Build
                onProgress() // Welle 13c: neue Aenderung = Fortschritt (Ablehnungen und Hinweise wieder bei 0)
                // Welle 12a: Nachweis-Stand und per Befehl geloeschte Testdateien (nicht die in diesem Lauf angelegten)
                if (testGuardOn && def.name === 'run_command') {
                  for (const f of deletedTestFilesByCommand(String(call.arguments.command ?? ''))) {
                    const abs = fileTarget(orte, f)
                    if (!abs || fileKinds.get(abs) !== 'created') deletedByCommand.push(f)
                  }
                }
                changed = true
                everChanged = true
                changedSinceVerify = true
                changedSinceTier = true
                tierGreen = false
                readsSinceChange = 0
                // grep/list_files/outline/search_docs haben keinen Datei-Hash: nach einer Aenderung duerfen sie erneut laufen
                for (const [k, v] of seenReads) if (v.hash === undefined) seenReads.delete(k)
                if (lastRedOutput !== null) {
                  const d = describeChange(def.name, call.arguments)
                  if (d) fixChanges.push(d)
                }
              }
              if (def.name === 'verify' && !moved) {
                // Welle 12a: verify target=<befehl> ist ein gezielter Nachweis, kein volles verify
                const tgt = verifyTarget(call.arguments)
                if (tgt) {
                  // Kein Pruefbefehl: ein gruener Build-/Testbefehl als Ziel ist der Nachweis (wie ein neutrales gruenes verify - Test-
                  // Waechter und rot->gruen-Nachweis bleiben wie bei NEUTRAL aussen vor; Kompilier-Riegel und Abschluss-Build gelten weiter)
                  if (ok && !verifyFromForgeJson() && !isVerifyTimeoutOutput(output) && isBuildOrTestCommand(tgt)) {
                    await recordVerify(true, `${VERIFY_NEUTRAL} – kein Prüfbefehl; Nachweis: ${output}`, t0)
                    output += `\n[Harness] Kein Prüfbefehl – dieser grüne Build/Test zählt als Nachweis für den Abschluss.`
                  }
                } else if (tiered) {
                  // Welle 12c: Schnellstufe rot = verify rot (Fehlerstellen, Reflexion ...); gruen zaehlt NICHT als volles verify
                  if (!ok) await recordVerify(false, output, t0, true)
                  else tierGreen = true
                  emit({ type: 'loop_guard', runId, kind: 'tiered', detail: ok ? `Schnellprüfung grün (${(tierRun?.ran ?? tiers).map((t) => t.label).join(', ')}) – alles andere am Ende` : `Schnellprüfung rot (${output.split('\n')[0].replace(/^VERIFY ROT \(|\)$/g, '')}) – volles verify übersprungen` })
                } else await recordVerify(ok, fullOut?.full ?? output, t0)
              }
            }
          }
          // Welle 18b: Schleifen-Bremse - fast derselbe fehlgeschlagene Schritt bzw. derselbe Gedankensatz ohne Fortschritt. Ab 3 ein
          // Hinweis AN DER TOOL-AUSGABE (nie im Praefix -> KV-Cache bleibt), ab 6 haelt der Lauf an und der Benutzer entscheidet.
          const rawOutput = output
          let loopStop: { label: string; repeat: boolean } | null = null
          if (brake) {
            const v = brake.observe(brakeObservation(call, def?.name ?? call.name, ok, output, wrote))
            if (v.action !== 'none') {
              // Welle 23: gleicher Schritt mit gleichem Ergebnis (gruen oder rot) -> eigener Hinweis "Nutze das Ergebnis"
              const rep = v.kind === 'repeat'
              output += `\n\n${v.action === 'stop' ? (rep ? loopRepeatStopNote(v.count) : loopStopNote(v.count)) : rep ? loopRepeatNote(v.count) : loopBrakeNote(v.count)}`
              emit({ type: 'loop_guard', runId, kind: 'loop', detail: v.detail.slice(0, 300) })
              thinkNext = true // Spezifikation neu lesen, Test pruefen: dafuer darf das Modell wieder nachdenken (adaptiv)
              if (v.action === 'stop') loopStop = { label: v.label, repeat: rep }
            }
          }
          const durationMs = Date.now() - t0
          if (ok) haenger = 0 // Welle 78: ein gelungener Schritt ist Fortschritt
          const neu = ordnerNeu()
          if (neu) output += `\n\n${HARNESS_NEW_PREFIX}: ${neu.text}.`
          // Welle 33 B2: Oberflaeche bekommt die volle Ausgabe (mit allen Anhaengen wie Bremsen-/Syntax-Hinweisen), das Modell output
          const full = fullOut && output.startsWith(fullOut.base) ? fullOut.full + output.slice(fullOut.base.length) : undefined
          emit({ type: 'tool_result', runId, callId: call.id, name: call.name, ok, output, durationMs, ...(full ? { full } : {}), ...(extra ? { extra } : {}) })
          const toolMsg = msg('tool', output, { toolCallId: call.id, toolName: call.name, ok, ms: durationMs, ...(extra ? { extra } : {}), ...(neu ? { promptState: { folders: neu.folders } } : {}) })
          messages.push(toolMsg)
          emit({ type: 'message', runId, message: toolMsg })

          // Gleiche-Fehler-Erkennung (auf der Ausgabe ohne Bremsen-Hinweis, sonst waere jeder 3. Fehler ein "neuer")
          if (def?.name === 'verify' && rawOutput !== REJECTED_BY_USER && !verifyTarget(call.arguments)) {
            const hint = sameErrorHint(ok, rawOutput)
            if (hint) pendingHint = hint
          }
          if (loopStop !== null) {
            // Welle 18b: Lauf anhalten. Restliche Aufrufe dieser Runde nicht ausfuehren - jeder Tool-Call bekommt trotzdem eine
            // Antwort, damit der Verlauf fuer "Weiter" gueltig bleibt (assistant mit tool_calls -> je eine tool-Nachricht).
            for (const rest of calls.slice(calls.indexOf(call) + 1)) {
              emit({ type: 'tool_call', runId, call: rest })
              emit({ type: 'tool_result', runId, callId: rest.id, name: rest.name, ok: false, output: LOOP_SKIPPED, durationMs: 0 })
              const skipped = msg('tool', LOOP_SKIPPED, { toolCallId: rest.id, toolName: rest.name, ok: false })
              messages.push(skipped)
              emit({ type: 'message', runId, message: skipped })
            }
            return { status: 'incomplete', finalMessage: `Schleife erkannt: ${LOOP_STOP_AT}× ${loopStop.repeat ? 'derselbe Schritt mit demselben Ergebnis' : 'fast derselbe fehlgeschlagene Schritt'} (${loopStop.label}).`, verifyGreen: false, reason: 'loop', reasonDetail: `(${loopStop.label.slice(0, 300)})`, changed: everChanged }
          }
        }
        if (reflectHeld) {
          heldUnwritten = true
          reflectBlocked = true
          emit({ type: 'loop_guard', runId, kind: 'reflection', detail: 'Änderung zurückgehalten – erst Hypothese/Beleg/Änderung' })
        }
        // Welle 9 CORE-A: Fehlerstellen des verify dieser Runde (nach allen tool-Nachrichten, vor dem Ansatzwechsel-Hinweis);
        // Ansatz wechseln: dafuer darf das Modell wieder nachdenken (flushPending setzt thinkNext)
        flushPending(pendingHint)
        // Welle 84: das Modell hat weitergearbeitet, ohne zu antworten - einmal erinnern (haengt an der Tool-Ausgabe, keine Runde extra)
        if (zw.offen.length && !zw.erinnert && !steerWartet()) {
          zw.erinnert = true
          pushHarness(msg('user', HARNESS_ZWISCHEN_OFFEN))
        }
        // Pruefung Welle 13c: Tool-Aufruf am Token-Limit abgeschnitten (Argumente kein JSON) zaehlt wie eine abgeschnittene Antwort -
        // sonst versuchte das Modell dieselbe zu grosse Datei bis zum Rundenlimit (je Runde bis Max. Tokens) erneut
        if (!noTools && (res.finishReason === 'length' || !res.finishReason) && calls.some((c) => isRawArgs(c.arguments))) {
          tokenRejections++
          if (tokenRejections > MAX_REJECTIONS) {
            return { status: 'incomplete', finalMessage: 'Tool-Aufruf mehrfach am Token-Limit abgeschnitten (Datei in Teilen schreiben oder „Längste Antwort“ erhöhen).', verifyGreen: false, reason: 'token_limit', reasonDetail: `(Längste Antwort: ${opts.model.maxTokens} Token)`, changed: everChanged }
          }
        }
        // Welle 8: set_tasks erfolgreich -> Schleife beenden, der Lauf wechselt in den Etappen-Modus (Welle 30: Etappen setzen den Verlauf fort)
        if (stagedTasks) return { status: 'stages', finalMessage: '', verifyGreen: false, tasks: stagedTasks }
        // Welle 8: Lese-Budget erreicht -> Harness-Hinweis "jetzt schreiben", Zaehler zurueck (naechster Hinweis nach weiteren N Lesungen)
        if (readBudget > 0 && readsSinceChange >= readBudget) {
          const note = msg('user', readBudgetNote(readsSinceChange))
          emit({ type: 'loop_guard', runId, kind: 'read_budget', detail: `${readsSinceChange} Lesevorgänge ohne Änderung` })
          readsSinceChange = 0
          messages.push(note)
          emit({ type: 'message', runId, message: note })
        }
      }
      return { status: 'incomplete', finalMessage: `Maximale Modellrunden (${opts.maxToolRounds}) erreicht.`, verifyGreen: lastVerifyOk === true && !changed, reason: 'round_limit', reasonDetail: `(${opts.maxToolRounds} Modellrunden${stage ? ' in dieser Etappe' : ''})`, changed: everChanged }
      } finally {
        loopState = { messages, headLen, covered, anchor }
      }
    }

    // KV-Cache: hat der letzte Lauf dieser Sitzung den Verlauf komprimiert, denselben komprimierten Stand wieder nehmen (sonst
    // waere der Verlauf vorne wieder unkomprimiert -> Fehltreffer, und die Schwelle loeste sofort die naechste Kompression aus)
    // Welle 27 Punkt 1: Fix-Lauf mit frischem kleinem Kontext (nur System + Tools + Auftrag); danach sendet der naechste Lauf wieder
    // den vollen Verlauf (gewollt, der Fix-Lauf steht dort als Auftrag + Ergebnis)
    const { view, viewOk, history } = fresh ? { view: undefined, viewOk: false, history: [] as ChatMessage[] } : this.historyFor(opts)
    if (fresh) capSet(this.afterStages, opts.sessionId, 'after_fresh')
    const first = await runLoop([system, ...history, ...taskMsgs], undefined, viewOk ? { headLen: view!.replacement.length, covered: view!.covered } : undefined)
    wuenscheAbschliessen(first.status === 'success')
    // Welle 74: versteckte Titel-Nachfrage gleich nach dem Laufende, solange genau dieser Verlauf auf dem Platz liegt. Ein neuer Auftrag
    // (stopLearning) laesst ihr TITEL_WEICHEN_MS: sie dauert etwa eine Sekunde und bliebe sonst halb im Speicher des Servers.
    // Welle 85: sie ist die EINZIGE Modellanfrage nach dem Laufende - gelernt wird nicht mehr von selbst (kein learnFromFix/learnFromRun).
    const askTitle = async (): Promise<void> => {
      const text = opts.titleAsk && !fresh && !state.aborted ? opts.titleAsk({ smallTalk: titelPlauderei, tools: toolsUsed }) : null
      if (!text) return
      const prefix = [system, ...this.historyFor({ sessionId: opts.sessionId, messages: [...opts.messages, ...runMessages] }).history]
      if ((estimateMessagesTokens(prefix, keptOpt) + toolsTokens) * calibration >= limits.compressAt) return // der naechste Lauf komprimiert ohnehin
      // Im Hintergrund faellt sie aus, wenn der Hauptchat gerade rechnet (optional) - dann nach dem naechsten Auftrag
      state.naming = new AbortController()
      const neuerAuftrag = state.naming.signal
      const r = await gated((s) => this.titleExchange({ model: opts.model, prefix, tools: openAiTools, text, cacheTag, signal: s, neuerAuftrag }), signal, { optional: true }).catch(() => null)
      delete state.naming
      if (!r) return
      runMessages.push(...r.messages)
      emitRaw({ type: 'title_exchange', runId, messages: r.messages, title: r.title, ...(r.failed ? { failed: true } : {}) })
    }
    const learnThenDone = async (done: () => void): Promise<void> => {
      done()
      if (zwischenOn && opts.steer?.pending()) return // Welle 84: gleich folgt der Auftrag mit der wartenden Nachricht - nichts dazwischen
      await askTitle()
    }
    // Welle 13c: Endgrund sichtbar - bei incomplete eine Assistant-Nachricht mit dem Grund (Toast je Grund, Knopf "Weiter")
    const endNotice = (reason: RunEndReason, detail?: string): void => {
      // Welle 18b: Schleife -> drei Wege (Karte "Schleife erkannt" am PC und in der App)
      const tail = reason === 'loop' ? LOOP_END_TAIL : 'Mit „Weitermachen“ setzt Forge die Aufgabe an dieser Stelle fort.'
      const m = msg('assistant', `${RUN_END_HEADING}\n${runEndText(reason, detail)}\n\n${tail}`)
      emit({ type: 'message', runId, message: m })
    }
    if (first.status !== 'stages') {
      if (first.status === 'incomplete') {
        const reason = first.reason ?? 'round_limit'
        if (reason !== 'tools_refused') endNotice(reason, first.reasonDetail)
        await learnThenDone(() => emit({ type: 'done', runId, status: 'incomplete', finalMessage: first.finalMessage, verifyGreen: first.verifyGreen, reason, canContinue: reason !== 'tools_refused' }))
        return
      }
      // Welle 14 Teil 3: onFinish-Hooks nach erfolgreichem Abschluss mit Aenderungen
      if (first.status === 'success') await finishHooks(runWroteFiles || !!first.changed)
      const status = first.status
      // Welle 85: standText = Anfang der letzten Antwort des Modells (ohne Überschriften und Code) - nur bei Erfolg, nie ein Text von Forge
      const standText = status === 'success' ? standVon(first.finalMessage) : ''
      await learnThenDone(() => emit({ type: 'done', runId, status, finalMessage: first.finalMessage, verifyGreen: first.verifyGreen, ...(standText ? { standText } : {}) }))
      return
    }

    // Welle 8 Etappen; maxToolRounds gilt je Etappe. Welle 30 Punkt 6: KEIN frischer Kontext mehr - jede Etappe setzt den Verlauf
    // fort, der Etappen-Hinweis wird angehaengt (der KV-Cache haelt alles davor; ein Hybrid-Modell koennte nur zu Checkpoints
    // zurueckspringen, ein frischer Kontext hiess jedes Mal: alles neu einlesen). Wachstum bremst das sparsame Lesen (Welle 27),
    // komprimiert wird an der Schwelle bzw. einmal beim Etappenwechsel kurz davor. Der naechste Lauf sendet denselben Verlauf weiter.
    inStages = true
    const tasks = first.tasks ?? []
    const emitTasks = (): void => emit({ type: 'tasks', runId, tasks: tasks.map((t) => ({ ...t, files: [...t.files] })) })
    emitTasks()
    let allGreen = true
    let stagesChanged = false // Pruefung Welle 14 Teil 3: onFinish nur, wenn eine Etappe wirklich etwas geaendert hat
    // Welle 85: Worte des Modells zur zuletzt fertigen Etappe, davor die Tatsache „n von m Etappen fertig“ (nie die Endtexte von Forge)
    let letzteEtappe = ''
    const etappenStand = (): { standText?: string } => {
      const fertig = tasks.filter((t) => t.status === 'done').length
      return fertig ? { standText: `${fertig} von ${tasks.length} Etappen fertig. ${letzteEtappe}`.trim() } : {}
    }
    for (let i = 0; i < tasks.length; i++) {
      if (state.aborted) throw new Error('abgebrochen')
      const task = tasks[i]
      task.status = 'running'
      emitTasks()
      // Welle 13c: Etappe gilt nur MIT Aenderung als erledigt; scheitert sie (oder meldet sie "fertig" ohne Aenderung), einmal neu
      // versuchen (Grund im angehaengten Hinweis). Bei "weiter" bekommt sie die urspruengliche Aufgabe.
      let r: LoopResult = { status: 'incomplete', finalMessage: '', verifyGreen: false }
      let retry = ''
      let firstChanged = false
      let ohneAufruf = false
      for (let attempt = 0; attempt < 2; attempt++) {
        if (state.aborted) throw new Error('abgebrochen')
        const bgRunning = state.background.list().filter((x) => x.running).map((x) => `${x.id} (${x.command.slice(0, 120)})`)
        const stageText = [stageNote(i + 1, tasks.length, task, tasks.slice(0, i), { originalTask: originalTask || undefined, retry: attempt ? retry : undefined, steer: steerLog.length ? [...steerLog] : undefined, background: bgRunning.length ? bgRunning : undefined, wuensche: offeneTexte() }), notesOn ? notesBlock(notesText, 'aus früheren Etappen') : '']
          .filter(Boolean).join('\n\n')
        const hint = msg('user', stageText)
        emit({ type: 'message', runId, message: hint })
        const prev = loopState as LoopState | null // in runLoop gesetzt (TS sieht die Zuweisung im Abschluss nicht)
        const aufrufeVorher = aufrufeGesamt
        r = await runLoop([...(prev?.messages ?? [systemStage, ...taskMsgs]), hint], task, prev ? { headLen: prev.headLen, covered: prev.covered, anchor: prev.anchor } : undefined, attempt ? { changed: firstChanged } : undefined)
        wuenscheAbschliessen(r.status === 'success')
        if (zw.ende) { // Welle 84: das Modell hat auf eine Nachricht hin abgeschlossen - die uebrigen Etappen bleiben offen
          task.status = 'open'
          emitTasks()
          await finishHooks(runWroteFiles || stagesChanged)
          const schluss = r
          await learnThenDone(() => emit({ type: 'done', runId, status: 'success', finalMessage: schluss.finalMessage, verifyGreen: schluss.verifyGreen && allGreen, ...etappenStand() }))
          return
        }
        // Welle 27 Punkt 3: Lernen (rot -> gruen) erst am Laufende gebuendelt - nicht zwischen den Etappen mit eigenem Prompt
        ohneAufruf = aufrufeGesamt === aufrufeVorher && !r.changed
        if (r.status === 'success' && (r.changed || (attempt > 0 && !ohneAufruf))) break
        if (r.reason === 'loop') break // Welle 18b: Schleife erkannt -> der Benutzer entscheidet (kein zweiter Versuch)
        if (attempt === 0) {
          firstChanged = !!r.changed
          retry = r.status === 'success' ? (ohneAufruf ? 'kein Werkzeug-Aufruf und keine geänderte Datei' : 'keine geänderte Datei') : r.reason ? runEndText(r.reason, r.reasonDetail) : r.finalMessage.replace(/\s+/g, ' ').trim().slice(0, 200) || 'nicht abgeschlossen'
          emit({ type: 'error', runId, message: `Etappe ${i + 1}/${tasks.length} (${task.title}): ${retry} – zweiter Versuch`, fatal: false })
        }
      }
      const summary = r.finalMessage.replace(/\s+/g, ' ').trim().slice(0, 300)
      if (r.status === 'success' && !ohneAufruf) {
        task.status = 'done'
        task.summary = `${r.changed ? '' : '(ohne Änderung) '}${summary || 'erledigt'}`
        letzteEtappe = standVon(r.finalMessage)
        if (r.changed) stagesChanged = true
        if (!r.verifyGreen) allGreen = false
        emitTasks()
        continue
      }
      // Welle 85: zwei Versuche ohne einen Werkzeug-Aufruf und ohne Änderung - die Etappe bleibt offen (nie „erledigt“ nach bloßen Ankündigungen)
      const nurText = r.status === 'success'
      task.status = nurText ? 'open' : 'failed'
      task.summary = summary || 'nicht abgeschlossen'
      emitTasks()
      const doneList = tasks.filter((t) => t.status === 'done').map((t) => `- ${t.id} ${t.title}: ${t.summary}`)
      const why = nurText ? '\nGrund: In zwei Versuchen gab es keinen Werkzeug-Aufruf und keine geänderte Datei.' : r.reason ? `\nGrund: ${runEndText(r.reason, r.reasonDetail)}` : ''
      const loopEnd = r.reason === 'loop' // Welle 18b: Schleife in einer Etappe -> Grund 'loop' (Karte "Schleife erkannt")
      const abortText = `## Abgebrochen – Etappe ${i + 1}/${tasks.length} nicht abgeschlossen: ${task.title}${why}\n${r.finalMessage}\n\nErledigte Etappen: ${doneList.length}/${tasks.length}${doneList.length ? '\n' + doneList.join('\n') : ''}\nOffen: ${tasks.filter((t) => t.status === 'open' && t !== task).map((t) => t.title).join(', ') || 'keine'}. ${loopEnd ? LOOP_END_TAIL : 'Mit „Weitermachen“ setzt Forge mit dieser und den offenen Etappen fort.'}`
      const abortMsg = msg('assistant', abortText)
      emit({ type: 'message', runId, message: abortMsg })
      await learnThenDone(() => emit({ type: 'done', runId, status: 'incomplete', finalMessage: abortText, verifyGreen: false, reason: loopEnd ? 'loop' : 'stage_failed', canContinue: true, ...etappenStand() }))
      return
    }
    const finishText = `## Fertig – ${tasks.length} Etappen\n${tasks.map((t) => `- ${t.id} ${t.title}: ${t.summary ?? ''}`).join('\n')}`
    const finishMsg = msg('assistant', finishText)
    emit({ type: 'message', runId, message: finishMsg })
    // Welle 14 Teil 3: onFinish nach Etappen mit Aenderungen (im zweiten Versuch gilt eine Etappe auch ohne Aenderung als erledigt)
    await finishHooks(runWroteFiles || stagesChanged)
    await learnThenDone(() => emit({ type: 'done', runId, status: 'success', finalMessage: finishText, verifyGreen: allGreen, ...etappenStand() }))
  }
}
