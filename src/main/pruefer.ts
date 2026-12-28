// Welle 19 Punkte 0-2: unabhaengige Pruefung eines Projekts (Hauptprozess).
// Ablauf: Profil erkennen -> --help einsammeln -> Blind-Tester (frischer Kontext, gleiches Modell, keine Werkzeuge, nur Aufgabe +
// oeffentliche Schnittstellen) ueber die GPU-Slot-Sperre -> danach die aktive Unterhaltung nachwaermen (KV-Cache) -> Tests in
// .forge/pruefer/ schreiben -> echt ausfuehren (Exit-Code/Ausgabe, Zeitlimit, strengste Pruefungen).
// Der Kern ist ohne Electron testbar (runBlindCheck mit eingespeistem Modellaufruf); runIndependentCheck verdrahtet Einstellungen.
import type { ChatMessage, ModelConfig, PrewarmResult, ProjectProfile, PrueferResult, TrustReport } from '../core/types'
import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { OWN_SLOT_FILE, slotFileName, type EngineInfo } from '../core/llm/engine'
import { runPrueferFlow } from '../core/verify/referee'
import type { PrueferRunFlowArgs } from './pruefer-flow'
import { detectProjectProfile } from '../core/verify/project-profile'
import { blindTesterMessages, extractPublicInterface, parseBlindTests, writeBlindTests, type BlindTestAnswer } from '../core/verify/blind-tester'
import { repairMessages, type RepairRequest } from '../core/verify/test-repair'
import { collectCliHelp, defaultRunEnv, plannedCommands, runPrueferTests, type RunEnv, type RunPrueferOptions } from '../core/verify/pruefer-run'
import { PRUEFER_DIR } from '../core/types'
import { chatCompletion } from '../core/llm/openai-client'
import { gebremst } from '../core/llm/gebremst'
import { runPreemptible } from './gpu-slot'

export interface BlindCheckDeps {
  /** Modellaufruf des Blind-Testers (frischer Kontext). Muss die GPU-Slot-Sperre selbst halten. */
  complete: (messages: ChatMessage[], signal?: AbortSignal) => Promise<string>
  /** Nach dem Nebenaufruf: aktive Unterhaltung nachwaermen. */
  rewarm?: () => void
  env?: RunEnv
  exec?: RunPrueferOptions['exec']
  timeoutSec?: number
  onProgress?: (text: string) => void
  /** Gegenpruefung F5 (Modus "manuell"): einmal je Pruefung die Befehle zeigen und fragen. Fehlt = ohne Rueckfrage.
   *  Mit Freigabe-Frage laeuft vorher nichts (auch kein --help). */
  approve?: (commands: string[]) => Promise<boolean>
}

/** Welle 22 Punkt 1: C/C++-Testdateien bekommen die Endung der Projektsprache (C++-Projekt -> .cpp, nie .c mit gcc -std=c11). */
export function normalizeTestNames(files: BlindTestAnswer['files'], profile: ProjectProfile): BlindTestAnswer['files'] {
  const taken = new Set(files.map((f) => f.name))
  return files.map((f) => {
    let name = f.name
    if (profile.primary === 'cpp' && /\.c$/i.test(name)) name = name.replace(/\.c$/i, '.cpp')
    else if (profile.primary === 'c' && /\.(cpp|cc|cxx)$/i.test(name) && !/\bstd::|#\s*include\s*<c[a-z]+>|\bnamespace\b/.test(f.content)) name = name.replace(/\.(cpp|cc|cxx)$/i, '.c')
    if (name !== f.name && taken.has(name)) return f
    taken.add(name)
    return { ...f, name }
  })
}

/** Signaturen der Schnittstelle als Text (fuer die Reparatur-Runde). */
function signaturesText(cwd: string, profile: ProjectProfile, task: string): string {
  try {
    return extractPublicInterface(cwd, profile, [], task).signatures.map((s) => `${s.file}:\n${s.lines.join('\n')}`).join('\n\n')
  } catch {
    return ''
  }
}

/** Welle 22 Punkt 3: Reparatur-Runde des Blind-Testers (frischer Kontext, gleiches Modell, keine Werkzeuge). */
export function blindRepairer(cwd: string, task: string, complete: BlindCheckDeps['complete'], env?: RunEnv, signal?: AbortSignal, rewarm?: () => void): (req: RepairRequest) => Promise<string> {
  return async (req) => {
    const profile = detectProjectProfile(cwd, { ...(env ? { find: env.find, win: env.win } : {}), task })
    try {
      return await complete(repairMessages(task, req.file, req.content, req.output, req.failure, signaturesText(cwd, profile, task), profile), signal)
    } finally {
      rewarm?.()
    }
  }
}

/** Kern der unabhaengigen Pruefung (Punkte 0-2). Nie fatal: Fehler stehen in result.error. */
export async function runBlindCheck(cwd: string, task: string, deps: BlindCheckDeps, signal?: AbortSignal): Promise<PrueferResult> {
  // Welle 22: Aufgabe fliesst in die Spracherkennung ("C++17") und die Spezifikationsdateien ein
  const profile = detectProjectProfile(cwd, { ...(deps.env ? { find: deps.env.find, win: deps.env.win } : {}), task })
  const base: PrueferResult = { profile, testFiles: [], cases: [], checklist: [], results: [] }
  deps.onProgress?.('Projekt erkannt – öffentliche Schnittstellen werden gesammelt …')
  // F5: --help nur ohne Freigabe-Pflicht (collectCliHelp selbst nur bei kind=cli)
  const help = deps.approve ? [] : await collectCliHelp(cwd, profile, { env: deps.env, exec: deps.exec, signal }).catch(() => [])
  const iface = extractPublicInterface(cwd, profile, help, task)
  let answer: string
  deps.onProgress?.('Blind-Tester schreibt Tests (nur aus Aufgabe und Schnittstellen) …')
  try {
    answer = await deps.complete(blindTesterMessages(task, iface, profile), signal)
  } catch (e) {
    return { ...base, error: `Blind-Tester nicht erreichbar: ${(e as Error).message}` }
  } finally {
    // KV-Cache: der Pruefer-Prompt hat den einzigen Cache-Platz belegt -> aktive Unterhaltung nachwaermen
    deps.rewarm?.()
  }
  const parsed = parseBlindTests(answer)
  parsed.files = normalizeTestNames(parsed.files, profile)
  base.cases = parsed.cases
  base.checklist = parsed.checklist
  if (parsed.files.length) base.testFiles = writeBlindTests(cwd, task, parsed.files)
  if (deps.approve) {
    const env = deps.env ?? defaultRunEnv()
    deps.onProgress?.('Warte auf deine Freigabe der Prüfbefehle …')
    const ok = await deps.approve(plannedCommands(cwd, profile, env)).catch(() => false)
    if (!ok || signal?.aborted) return { ...base, declined: true, error: `Die Ausführung wurde nicht freigegeben (Modus „manuell“) – die Tests liegen ungeprüft in ${PRUEFER_DIR}/.` }
  }
  if (!parsed.files.length) {
    // Aeltere Prueftests laufen trotzdem (Regressionsschutz)
    const results = await runPrueferTests(cwd, profile, { env: deps.env, exec: deps.exec, timeoutSec: deps.timeoutSec, signal, onProgress: deps.onProgress })
    return { ...base, results, error: 'Der Blind-Tester hat keine Testdatei im verlangten Format geliefert.' }
  }
  deps.onProgress?.(`${parsed.files.length} Testdatei(en) geschrieben – Ausführung läuft …`)
  base.results = await runPrueferTests(cwd, profile, { env: deps.env, exec: deps.exec, timeoutSec: deps.timeoutSec, signal, onProgress: deps.onProgress })
  return base
}

/** Modellaufruf des Blind-Testers bzw. Schiedsrichters: eigener Absender (cacheTag), keine Werkzeuge, mindestens 8192 Antwort-Tokens. */
export function blindCompleter(model: ModelConfig, hold: <T>(fn: (inner?: AbortSignal) => Promise<T>, signal?: AbortSignal) => Promise<T>, tag = 'Prüfer', label = 'Unabhängiger Prüfer', bremse = true): BlindCheckDeps['complete'] {
  return (messages, signal) =>
    hold(async (inner) => {
      // Welle 30 Punkt 2: inner = Signal des GPU-Slots (Pruefung pausiert, weil ein Auftrag Vorrang hat - der Aufruf wird nachgeholt)
      const r = await gebremst(bremse, { model: { ...model, maxTokens: Math.max(model.maxTokens ?? 0, 8192) }, messages, signal: inner ?? signal, cacheTag: tag, cacheLabel: label, noImages: true }, {}, chatCompletion)
      return r.content
    }, signal)
}

// ---- Welle 27 Punkte 2, 16, 20: Pruefer gebuendelt, Hauptslot sichern/laden, genau einmal nachwaermen ----
export interface SlotKeeperDeps {
  /** Engine-Werte (nur mit --slot-save-path wird gesichert). */
  engine: () => EngineInfo | undefined
  save: (file: string) => Promise<boolean>
  restore: (file: string) => Promise<boolean>
  /** GPU-Slot-Sperre halten (Sichern/Laden duerfen nie neben einem Modellaufruf laufen). */
  hold: <T>(fn: () => Promise<T>) => Promise<T>
  /** Hauptverlauf nachwaermen (wartet auf den Slot, bricht bei einem neuen Auftrag ab); nach dem Laden zeigt cache_n, ob es geklappt hat. */
  warm: () => Promise<PrewarmResult>
  /** Eigene Slot-Datei loeschen (nur forge-*.bin). */
  cleanup: (file: string) => void
  /** Sitzungen, fuer die Sichern/Laden nicht geklappt hat (bleibt fuer die Sitzung aus). */
  disabled: Set<string>
  /** Laeuft inzwischen ein Auftrag? Dann nichts laden (er belegt den Platz ohnehin). */
  busy: () => boolean
  /** Welle 72: liegt der Chat ueberhaupt auf dem Platz? Fehlt = ja. nein = nichts zu sichern (sonst laege ein fremder Stand in der Datei). */
  holds?: () => boolean
}

/** Mindestanteil aus dem Cache nach dem Laden, sonst gilt Sichern/Laden fuer die Sitzung als gescheitert. */
export const SLOT_RESTORE_MIN_HIT = 0.8

/**
 * Pruefer-Ablauf mit gesichertem Hauptslot: vorher (nur mit --slot-save-path) /slots/0?action=save, danach restore + Nachwaermen,
 * Erfolg ueber cache_n (sonst fuer die Sitzung abschalten). Ohne Flag: am Ende genau einmal nachwaermen (statt nach jedem Nebenaufruf).
 */
export async function withSavedSlot<T>(sessionId: string, d: SlotKeeperDeps, body: () => Promise<T>): Promise<{ result: T; restored: boolean | null; warm: PrewarmResult | null }> {
  const file = slotFileName(sessionId)
  const canSave = !!d.engine()?.slotSavePath && !d.disabled.has(sessionId) && d.holds?.() !== false
  let saved = false
  if (canSave) {
    try { saved = await d.hold(() => d.save(file)) } catch { saved = false }
    if (!saved) d.disabled.add(sessionId)
  }
  let result: T | undefined
  let err: unknown = null
  try {
    result = await body()
  } catch (e) {
    err = e
  }
  const finish = (x: { restored: boolean | null; warm: PrewarmResult | null }): { result: T; restored: boolean | null; warm: PrewarmResult | null } => {
    if (err) throw err
    return { result: result as T, ...x }
  }
  if (d.busy()) {
    // ein Auftrag belegt den Platz ohnehin - nichts laden
    if (saved) d.cleanup(file)
    return finish({ restored: null, warm: null })
  }
  let restored: boolean | null = null
  if (saved) {
    try { restored = await d.hold(() => d.restore(file)) } catch { restored = false }
  }
  let warm: PrewarmResult | null = null
  try { warm = await d.warm() } catch { warm = null }
  if (saved) {
    const hit = warm?.ok && !warm.alreadyWarm && (warm.promptTokens ?? 0) > 0 ? (warm.cachedTokens ?? 0) / warm.promptTokens! : warm?.alreadyWarm ? 1 : 0
    if (!restored || (warm?.ok && hit < SLOT_RESTORE_MIN_HIT)) {
      restored = false
      d.disabled.add(sessionId)
    }
    d.cleanup(file)
  }
  return finish({ restored, warm })
}

/** Eigene Slot-Datei im --slot-save-path loeschen (nur forge-*.bin, nur wenn der Ordner hier erreichbar ist). Wirft nie. */
export function cleanupSlotFile(dir: string | undefined, file: string): void {
  try {
    if (!dir || !OWN_SLOT_FILE.test(file)) return
    const p = join(dir, file)
    if (existsSync(p)) unlinkSync(p)
  } catch { /* Ordner fremd/nicht erreichbar */ }
}

const slotSaveDisabled = new Set<string>()

/** Welle 19 Punkte 3-4: kompletter Ablauf mit echtem Modell (Blind-Tester, Ausfuehrung, Schiedsrichter, Fix-Runden, Bericht).
 *  Jeder Modellaufruf haelt die GPU-Slot-Sperre; nach Blind-Tester und Schiedsrichter wird die aktive Unterhaltung nachgewaermt. */
export async function runPrueferFlowLive(a: PrueferRunFlowArgs): Promise<TrustReport> {
  const { loadSettings } = await import('./settings')
  const { chatSlots, ensureModelServer, gpuSlot, rewarmSession, refreshEngine, isRunBusy, sessionModelId, currentModelId } = await import('./runs')
  const { slotAction } = await import('../core/llm/engine')
  const { resolveModelId } = await import('./models')
  const { getSession } = await import('./sessions')
  const sessionPromptTokens = (id: string): number => {
    try { return promptTokensOf(getSession(id).stats) } catch { return 0 }
  }
  const settings = loadSettings()
  // Welle 32 Punkt 3: Modell des geprueften Chats (sonst des aktuellen) - nie ein anderes, sonst tauscht llama-swap das Modell
  const wanted = sessionModelId(a.sessionId) || currentModelId(settings.model.model)
  a.onProgress('Modellserver wird geprüft …', 0)
  const srv = await ensureModelServer((t) => a.onProgress(t, 0), { ...settings.model, model: wanted }, a.signal)
  const model = { ...settings.model, model: (await resolveModelId({ model: settings.model, configPath: settings.server?.configPath ?? '' }, wanted)).id }
  const fail = async (): Promise<string> => {
    throw new Error(srv.ok ? '' : srv.error)
  }
  const engine = srv.ok && a.sessionId ? await refreshEngine(model).catch(() => null) : null
  // Welle 72: automatisch nur mit Slot-Speicher (Ausloeser prueft es schon; hier noch einmal mit frisch gelesenen Engine-Werten)
  if (a.auto && a.sessionId && !autoPrueferPossible(a.sessionId, engine)) throw new Error(NO_AUTO_TEXT)
  // Welle 30 Punkt 2: verdraengbar - startet ein Auftrag, fragt Forge "Prüfung pausieren und weiterarbeiten?" (bzw. Einstellung);
  // pausiert = dieser Modellaufruf bricht ab und wird nach dem Auftrag neu gestellt.
  // Welle 72: die automatische Pruefung hat den niedrigsten Vorrang (sie verdraengt nicht einmal das Waermen) und endet, sobald irgendetwas
  // anderes das Modell braucht - sie faengt nie von selbst wieder an.
  const hold = <T,>(fn: (inner?: AbortSignal) => Promise<T>, s?: AbortSignal): Promise<T> =>
    runPreemptible(gpuSlot, 'Prüfer', (inner) => fn(inner), s, {
      ...(a.auto ? { priority: AUTO_PRUEFER_PRIORITY } : {}),
      onPause: () => {
        if (a.auto && a.yieldNow?.()) throw new Error('Prüfung beendet')
        a.onProgress('Pausiert – ein Auftrag hat Vorrang. Die Prüfung geht danach weiter …', 0)
      }
    })
  const bremse = settings.agent.repeatGuard !== false // Welle 78
  const blind = srv.ok ? blindCompleter(model, hold, undefined, undefined, bremse) : fail
  const judge = srv.ok ? blindCompleter(model, hold, 'Schiedsrichter', 'Schiedsrichter des Prüfers', bremse) : fail
  const env = defaultRunEnv()
  // Welle 27 Punkt 2: kein Nachwaermen zwischen Blind-Tester, Reparatur und Schiedsrichtern (gebuendelt) - der Fix-Lauf hat einen
  // frischen kleinen Kontext (Punkt 1); am Ende genau einmal zurueck zum Hauptverlauf (Punkt 16), ggf. per Slot-Laden (Punkt 20)
  const flow = (): Promise<TrustReport> => runPrueferFlow({
    cwd: a.cwd,
    task: a.task,
    signal: a.signal,
    onProgress: a.onProgress,
    ask: a.ask,
    fix: a.fix,
    win: env.win,
    ...(a.changedFiles ? { changedFiles: a.changedFiles } : {}),
    check: () => runBlindCheck(a.cwd, a.task, { complete: blind, env, onProgress: (t) => a.onProgress(t, 0), ...(a.approve ? { approve: a.approve } : {}) }, a.signal),
    ...(a.reportOnly ? { reportOnly: true } : {}),
    rerun: () => runPrueferTests(a.cwd, detectProjectProfile(a.cwd, { find: env.find, win: env.win, task: a.task }), { env, signal: a.signal }),
    judge: (messages) => judge(messages, a.signal),
    ...(srv.ok ? { repair: blindRepairer(a.cwd, a.task, blind, env, a.signal) } : {})
  })
  if (!srv.ok || !a.sessionId) return flow()
  // Welle 72: gesichert und zurueckgeholt wird der Chat, der WIRKLICH auf dem Platz liegt (der Benutzer kann inzwischen einen anderen offen
  // haben) - sonst landete ein fremder Stand in der Sicherung dieses Chats
  const owner = chatSlots.onSlotFor(model)
  const onSlot = owner && !owner.startsWith('bg:') ? owner : undefined
  return savedSlotFlow(onSlot ?? a.sessionId)
  async function savedSlotFlow(sessionId: string): Promise<TrustReport> {
    const r = await withSavedSlot(sessionId, {
      holds: () => onSlot !== undefined,
      engine: () => engine ?? undefined,
      save: (file) => slotAction(model, 'save', file),
      restore: (file) => slotAction(model, 'restore', file),
      hold: (fn) => gpuSlot.run('Prüfer', fn),
      warm: () => {
        // Welle 39 Punkt 1: ehrlich - ohne Slot-Sicherung wird der ganze Hauptverlauf neu eingelesen
        const saved = !!engine?.slotSavePath && !slotSaveDisabled.has(sessionId) && onSlot !== undefined
        // Welle 72: von selbst gestartet und der Chat lag gar nicht auf dem Platz -> nichts einlesen, gewaermt wird beim Tippen
        if (a.auto && !saved) return Promise.resolve({ ok: false, skipped: 'later' as const })
        const n = saved ? 0 : sessionPromptTokens(sessionId)
        a.onProgress(saved ? 'Hauptverlauf wird aus der Slot-Sicherung wieder geladen …' : `Hauptverlauf wird wieder geladen – ohne Slot-Sicherung liest der Server ihn ganz neu ein${n ? ` (~${n.toLocaleString('de-DE')} Tokens)` : ''} …`, 0)
        return rewarmSession(sessionId, { force: true })
      },
      cleanup: (file) => cleanupSlotFile(engine?.slotSavePath, file),
      disabled: slotSaveDisabled,
      busy: isRunBusy
    }, flow)
    return withReloadNote(r.result, r.restored, r.warm)
  }
}

/** Welle 72: Vorrang der automatischen Pruefung - unter dem Waermen (10), ueber dem Warmhalten (0). */
export const AUTO_PRUEFER_PRIORITY = 5
const NO_AUTO_TEXT = 'Der Modell-Server kann den Chat gerade nicht sichern (--slot-save-path). Automatisch prüft Forge dann nicht – mit „Unabhängig prüfen“ startest du die Prüfung selbst.'

/**
 * Welle 72: darf der Pruefer fuer diesen Chat von selbst laufen? Nur, wenn der Server den Cache-Platz sichern und wieder laden kann
 * (--slot-save-path) und das fuer diesen Chat auch geklappt hat. Sonst verdraengt die Pruefung den Chat und die naechste Nachricht muss
 * den ganzen Verlauf neu einlesen - dann bietet der fertige Auftrag nur den Knopf „Unabhängig prüfen“ an.
 */
export function autoPrueferPossible(sessionId: string, engine: Pick<EngineInfo, 'slotSavePath'> | null | undefined, disabled: ReadonlySet<string> = slotSaveDisabled): boolean {
  return !!engine?.slotSavePath && !disabled.has(sessionId)
}

/** Welle 39 Punkt 1: Kosten des Nachladens im Bericht nennen (nur ohne geladene Slot-Sicherung und wenn neu eingelesen wurde). */
export function withReloadNote(report: TrustReport, restored: boolean | null, warm: PrewarmResult | null): TrustReport {
  if (restored === true || !warm?.ok || warm.alreadyWarm) return report
  const read = Math.max(0, (warm.promptTokens ?? 0) - (warm.cachedTokens ?? 0))
  if (read < 1024) return report
  return { ...report, summary: `${report.summary} (Danach wurde dein Chat neu in den Zwischenspeicher geladen: ~${read.toLocaleString('de-DE')} Tokens neu eingelesen.)` }
}

/** Letzte Prompt-Groesse eines Chats (Anzeige der Nachlade-Kosten). 0 = unbekannt. */
export function promptTokensOf(stats: { lastPromptTokens?: number; usedTokens?: number } | null | undefined): number {
  return Math.max(0, Math.round(stats?.lastPromptTokens || stats?.usedTokens || 0))
}
