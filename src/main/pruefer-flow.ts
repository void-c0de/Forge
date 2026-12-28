// Welle 19 Punkte 3-5: Ablaufsteuerung des unabhaengigen Pruefers im Hauptprozess (ohne Electron, mit Temp-Ordnern testbar).
// - Ausloeser: Knopf "Unabhängig prüfen" unter der Fertig-Karte (knopf), Stichwort in der Regeltabelle (stichwort, nach dem Lauf),
//   automatisch am Ende groesserer Auftraege (>= 3 Etappen oder >= 3 geaenderte Dateien, Einstellung agent.autoPruefer).
//   Welle 72: automatisch nur, wenn der Server den Chat sichern und wieder laden kann (autoPossible: --slot-save-path), und erst wenn der
//   Benutzer wirklich weg ist (waitAway). Kommt er zurueck oder startet ein Auftrag, endet die Pruefung - sie faengt NICHT von selbst
//   wieder an; der Knopf "Unabhängig prüfen" bleibt. Vorher startete und verdraengte sie den Chat immer wieder.
// - Stand je Chat (PrueferState): laeuft / frage (mehrdeutig -> Karte mit Frage) / fertig (Vertrauensbericht) / fehler.
//   Gespeichert unter <Daten>/pruefer/<sessionId>.json (nur Forge-Daten), gemeldet ueber IPC.PRUEFER_CHANGED (PC + App).
// - Fix-Laeufe des Entwickler-Agenten sind normale Laeufe im selben Chat; sie loesen selbst keine Pruefung aus.
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMessage, Mode, PrueferAnswer, PrueferChoice, PrueferQuestion, PrueferState, TrustReport } from '../core/types'
import { PLAN_IMPLEMENT_TEXT, PRUEFER_AUTO_MIN, PRUEFER_CHOICES, PRUEFER_DIR } from '../core/types'
import { parseDirectives } from '../core/prompts/directives'
import { todosFromPlanNote } from '../core/prompts/plan'
import { isLoopRetryInput } from '../core/review/loop-brake'
import { acceptPrueferTest, discardPrueferTest, tamperedTests } from '../core/verify/pruefer-manage'
import { isNotOwnMessage, visibleUserText } from '../core/prompts/harness-display'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { aufgabeMitZitat, eigeneWorte, type NachrichtZitate } from '../core/zitat'
import type { RunEndInfo } from './runs'

export interface PrueferRunFlowArgs {
  cwd: string
  task: string
  signal: AbortSignal
  onProgress: (text: string, round: number) => void
  ask: (q: PrueferQuestion) => Promise<PrueferAnswer>
  fix: (instruction: string) => Promise<{ ok: boolean; aborted?: boolean }>
  /** Gegenpruefung F5: Plan-Modus - nur berichten, kein Fix-Lauf. */
  reportOnly?: boolean
  /** Gegenpruefung F5: Modus "manuell" - einmal je Pruefung die Befehle zeigen und fragen. */
  approve?: (commands: string[]) => Promise<boolean>
  /** Welle 27: Chat der Pruefung (Slot sichern/laden, einmal Nachwaermen am Ende) und die vom Lauf geaenderten Dateien. */
  sessionId?: string
  changedFiles?: () => string[]
  /** Welle 39 Punkt 1: automatisch ausgeloest (nicht Knopf/Stichwort) - weicht allem anderen. */
  auto?: boolean
  /** Welle 72: automatische Pruefung beenden, weil das Modell anderweitig gebraucht wird (kein Neustart). false = sie laeuft weiter (der
   *  Benutzer hat schon eine Frage beantwortet) - dann nur pausieren. */
  yieldNow?: () => boolean
}

export interface PrueferManagerDeps {
  stateDir: () => string
  broadcast: (s: PrueferState) => void
  getSession: (id: string) => { cwd: string; messages: ChatMessage[]; mode?: Mode }
  /** Gesamter Ablauf (Blind-Tester, Ausfuehrung, Schiedsrichter, Runden) - runPrueferFlow mit echtem Modell. */
  runFlow: (a: PrueferRunFlowArgs) => Promise<TrustReport>
  /** Fix-Lauf im Chat starten; liefert die runId. */
  startFix: (sessionId: string, instruction: string) => { runId: string }
  /** Auf das Ende eines Laufs warten. */
  waitRun: (runId: string, signal?: AbortSignal) => Promise<{ status: string } | undefined>
  /** Einstellung agent.autoPruefer (Standard an). */
  autoEnabled: () => boolean
  /** Welle 72: kann der Server den Chat dieser Unterhaltung sichern und wieder laden? Fehlt = ja (Tests). */
  autoPossible?: (sessionId: string) => boolean
  /** Welle 72: wartet, bis der Benutzer weg ist und sonst nichts rechnet. Fehlt = sofort. */
  waitAway?: (signal: AbortSignal) => Promise<void>
  /** Welle 72: Benutzer wieder da bzw. Modell anderweitig gebraucht -> stop() rufen. Rueckgabe: abmelden. */
  onReturn?: (stop: () => void) => () => void
  now?: () => number
}

const FIX_PREFIX = 'Der Blind-Tester von Forge hat Fehler im Code gefunden'
const safeId = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)

/** Ist die Nachricht ein Ausloeser des Pruefers bzw. ein Fix-Auftrag des Pruefers (zaehlt nicht als Aufgabe)? */
export function isPrueferMessage(text: string): boolean {
  const t = text.trim()
  return t.startsWith(FIX_PREFIX) || !!parseDirectives(t).pruefer
}

/** Ausloese-Satz ohne eigentliche Aufgabe? ("prüf das unabhängig", "kann ich dem trauen?") */
export function triggerOnly(text: string): boolean {
  const rest = text
    .replace(/pr(?:ü|ue)f(?:e|en|t)?\s+(?:\w+\s+){0,3}unabh(?:ä|ae)ngig\w*|unabh(?:ä|ae)ngig\w*\s+(?:\w+\s+){0,2}pr(?:ü|ue)f(?:en|ung)|kann ich \S+(?: \S+)? (?:ver)?trauen|teste?\s+(?:\w+\s+){0,3}richtig|richtig test\w*|check\w*\s+(?:\w+\s+){0,2}nochmal|nochmal\s+(?:\w+\s+){0,2}check\w*/gi, ' ')
    .replace(/\b(bitte|mal|jetzt|nochmal|das|es|ganze|alles|und|danke|forge)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return rest.length < 20
}

/** Gegenpruefung F2: Fortsetzung statt eigener Aufgabe ("weiter", "ja", "Weiter – anders versuchen", "Setze die Schritte oben um.")? */
export function isContinuationText(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (t.startsWith(PLAN_IMPLEMENT_TEXT)) return true
  if (isLoopRetryInput(t)) return true
  return (parseDirectives(t).intents ?? []).includes('confirm')
}

/** Hoechstens so viele spaetere Auftraege kommen zur ersten Aufgabe dazu (je TASK_LATER_MAX Zeichen). */
const TASK_LATER_COUNT = 5
const TASK_LATER_MAX = 1500

/** Original-Aufgabe (Welle 22): der ERSTE echte Benutzerauftrag des Chats im vollen Wortlaut (ohne Harness, ohne Pruefer-Ausloeser/
 *  Fix-Auftraege, ohne Fortsetzungen wie "weiter" - F2), dazu spaetere eigene Auftraege als Ergaenzung (neueste zuletzt).
 *  Wurde ein Plan umgesetzt, kommen dessen Schritte zum jeweiligen Auftrag. */
/** Welle 74: Aufgabe aus einer Nachricht mit Zitaten: die eigenen Worte zuerst. Zitierter Code (Datei, Änderungen, Schritte, Nachdenken) bleibt weg,
 *  denn der blinde Tester darf ihn nicht kennen, und nichts Zitiertes ist eine Anforderung. '' = nur zitiert, also keine Aufgabe. */
function aufgabeFuerPruefer(text: string, zitate: NachrichtZitate | undefined): string {
  return eigeneWorte(text, zitate) && aufgabeMitZitat(text, zitate, { hinweis: 'keine Anforderung', ohneInhalt: ['aenderung', 'datei', 'schritt', 'gedanke'] })
}
export function taskFromMessages(messages: readonly ChatMessage[]): string {
  const tasks: { text: string; plan: string[] }[] = []
  for (const m of messages) {
    if (m.role !== 'user' || isNotOwnMessage(m)) continue
    const ganz = visibleUserText(m.content).trim()
    const t = eigeneWorte(ganz, m.zitate) // ein zitiertes „weiter“ oder „prüf das“ gilt nicht
    if (!t) continue
    if (t.startsWith(FIX_PREFIX)) continue
    if (parseDirectives(t).pruefer && triggerOnly(t)) continue
    if (isContinuationText(t)) {
      const last = tasks[tasks.length - 1]
      if (last && !last.plan.length && t.startsWith(PLAN_IMPLEMENT_TEXT)) last.plan = (todosFromPlanNote(m.content) ?? []).map((x) => x.title)
      continue
    }
    tasks.push({ text: aufgabeFuerPruefer(ganz, m.zitate), plan: [] })
  }
  if (!tasks.length) return ''
  const fmt = (x: { text: string; plan: string[] }): string => (x.plan.length ? `${x.text}\n\nSchritte des Plans:\n${x.plan.map((p) => `- ${p}`).join('\n')}` : x.text)
  const [first, ...later] = tasks
  const rest = later.filter((x) => x.text !== first!.text).slice(-TASK_LATER_COUNT)
  if (!rest.length) return fmt(first!)
  const clipT = (s: string): string => (s.length > TASK_LATER_MAX ? s.slice(0, TASK_LATER_MAX) + ' …' : s)
  return `${fmt(first!)}\n\nSpätere Aufträge des Benutzers in diesem Chat (Ergänzungen, neueste zuletzt):\n${rest.map((x) => `- ${clipT(fmt(x)).replace(/\n/g, '\n  ')}`).join('\n')}`
}

const NON_CODE_EXT_RE = /\.(?:md|markdown|txt|rst|css|scss|less|svg|png|jpe?g|gif|webp|ico|lock)$/i

/** Ist die Datei reiner Text/Stil/Asset ohne ausführbare Logik? */
export function isNonCodeFile(relPath: string): boolean {
  const clean = relPath.trim().replace(/\\/g, '/')
  if (!clean) return true
  if (clean === 'STAND.md' || clean === 'NEUIGKEITEN.json' || clean === 'LICENSE') return true
  return NON_CODE_EXT_RE.test(clean)
}

/** Automatisch pruefen? (groesserer Auftrag, gruen beendet, kein Plan, kein Fix-Lauf des Pruefers) */
/** Welle 39 Punkt 6: Profil „Schnell“ = kein automatischer Pruefer (Knopf und Stichwort gehen weiter). */
/** Welle 43: Risiko-Bewusstsein – ohne echten Pruefbefehl (verifyNeutral & keine Prueftests) schon ab 1 Code-Datei absichern;
 *  reine Doku-/CSS-Aenderungen (ohne Code-Datei und < 3 Etappen) loesen keinen teuren Blind-Tester aus. */
export function autoTriggerDue(
  i: Pick<RunEndInfo, 'status' | 'verifyGreen' | 'mode' | 'stages' | 'files'> & {
    profile?: RunEndInfo['profile']
    changedFiles?: string[]
    verifyNeutral?: boolean
    hasPrueferTests?: boolean
  }
): boolean {
  if (i.status !== 'success' || !i.verifyGreen || i.mode === 'plan' || i.profile === 'schnell') return false
  if (i.stages >= PRUEFER_AUTO_MIN) return true
  if (Array.isArray(i.changedFiles) && i.changedFiles.length > 0) {
    const codeCount = i.changedFiles.filter((f) => !isNonCodeFile(f)).length
    if (codeCount === 0) return false
    if (i.verifyNeutral === true && !i.hasPrueferTests && codeCount >= 1) return true
    return codeCount >= PRUEFER_AUTO_MIN
  }
  if (i.verifyNeutral === true && !i.hasPrueferTests && i.files >= 1) return true
  return i.files >= PRUEFER_AUTO_MIN
}

/** Welle 72: Hinweis, wenn die automatische Pruefung dem Benutzer gewichen ist. */
export const AUTO_STOPPED_TEXT = 'Automatische Prüfung beendet, weil du wieder arbeitest. Mit „Unabhängig prüfen“ startest du sie selbst neu.'

interface Active {
  ctrl: AbortController
  /** Welle 72: automatische Pruefung, die dem Benutzer gewichen ist (kein Fehler, kein Neustart). */
  yielded?: boolean
  /** Welle 72: der Benutzer hat eine Frage der automatischen Pruefung beantwortet - ab dann ist sie seine Pruefung und weicht nicht mehr. */
  engaged?: boolean
  ask?: { id: string; resolve: (a: PrueferAnswer) => void }
}

/** Gegenpruefung F4: Karte "Prüftests wurden verändert" (ohne laufende Pruefung). */
interface TamperAsk {
  id: string
  cwd: string
  files: string[]
}

export class PrueferManager {
  private states = new Map<string, PrueferState>()
  private active = new Map<string, Active>()
  private fixRuns = new Set<string>()
  private runTasks = new Map<string, string>()
  private tamper = new Map<string, TamperAsk>()
  /** Zuletzt gemeldete manipulierte Dateien je Chat (nicht bei jedem Lauf erneut fragen). */
  private tamperSeen = new Map<string, string>()
  /** Welle 27 Punkt 1: vom letzten Lauf (plus Fix-Laeufen) geaenderte Dateien je Chat - fuer den Fix-Auftrag (Umriss). */
  private sessionFiles = new Map<string, Set<string>>()
  /** Welle 72: vorgemerkte automatische Pruefungen (warten auf die Abwesenheit des Benutzers). */
  private waiting = new Map<string, AbortController>()
  constructor(private d: PrueferManagerDeps) {}

  /** Welle 72: wartet eine automatische Pruefung auf die Abwesenheit des Benutzers? */
  isWaiting(sessionId: string): boolean {
    return this.waiting.has(sessionId)
  }

  /** Welle 72: rechnet gerade irgendeine Pruefung (dann waermt Forge nichts vor)? */
  anyRunning(): boolean {
    return this.active.size > 0
  }

  private cancelWaiting(sessionId: string): void {
    this.waiting.get(sessionId)?.abort()
    this.waiting.delete(sessionId)
  }

  /** Welle 72: automatisch pruefen, sobald der Benutzer weg ist. Bis dahin keine Anzeige - der Knopf bleibt benutzbar. */
  private startWhenAway(i: Pick<RunEndInfo, 'sessionId' | 'runId'>, task?: string): void {
    this.cancelWaiting(i.sessionId)
    const ctl = new AbortController()
    this.waiting.set(i.sessionId, ctl)
    void (async () => {
      try {
        await this.d.waitAway?.(ctl.signal)
      } catch { /* abgebrochen */ }
      if (this.waiting.get(i.sessionId) !== ctl) return
      this.waiting.delete(i.sessionId)
      if (!ctl.signal.aborted) this.start(i.sessionId, 'automatisch', { runId: i.runId, ...(task ? { task } : {}) })
    })()
  }

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private file(sessionId: string): string {
    return join(this.d.stateDir(), `${safeId(sessionId)}.json`)
  }

  private set(s: PrueferState): void {
    s.updatedAt = this.now()
    this.states.set(s.sessionId, s)
    try {
      mkdirSync(this.d.stateDir(), { recursive: true })
      writeFileAtomicSync(this.file(s.sessionId), JSON.stringify(s, null, 2))
    } catch {
      /* Anzeige reicht */
    }
    this.d.broadcast({ ...s })
  }

  /** Letzter Stand (Speicher, sonst Datei). Ein gespeicherter "laeuft"-Stand ohne aktiven Ablauf = unterbrochen. */
  state(sessionId: string): PrueferState | null {
    let s = this.states.get(sessionId) ?? null
    if (!s) {
      try {
        const p = this.file(sessionId)
        if (existsSync(p)) s = JSON.parse(readFileSync(p, 'utf8')) as PrueferState
      } catch {
        s = null
      }
      if (s) this.states.set(sessionId, s)
    }
    if (s && (s.phase === 'laeuft' || s.phase === 'frage') && !this.active.has(sessionId) && !(s.question?.kind === 'manipuliert' && this.tamper.get(sessionId)?.id === s.question.id)) {
      s = { ...s, phase: 'fehler', progress: 'Unterbrochen (Forge wurde beendet oder die Prüfung abgebrochen).', question: undefined }
      this.states.set(sessionId, s)
    }
    return s ? { ...s } : null
  }

  isRunning(sessionId: string): boolean {
    return this.active.has(sessionId)
  }

  isFixRun(runId: string): boolean {
    return this.fixRuns.has(runId)
  }

  /** Pruefung starten. task fehlt = aus dem Lauf (runId) bzw. der letzten echten Benutzernachricht. */
  start(sessionId: string, trigger: PrueferState['trigger'], o: { runId?: string; task?: string } = {}): { ok: boolean; error?: string } {
    if (this.active.has(sessionId)) return { ok: false, error: 'Für diesen Chat läuft schon eine unabhängige Prüfung.' }
    let session: { cwd: string; messages: ChatMessage[]; mode?: Mode }
    try {
      session = this.d.getSession(sessionId)
    } catch (e) {
      return { ok: false, error: `Chat nicht gefunden: ${(e as Error).message}` }
    }
    // F2: Fortsetzungen ("weiter", Plan umsetzen, Schleifen-Retry) sind keine Aufgabe -> urspruengliche Aufgabe aus dem Verlauf
    const usable = (t: string | undefined): string => (t && !isPrueferMessage(t) && !isContinuationText(t) ? t.trim() : '')
    const fromRun = o.runId ? this.runTasks.get(o.runId) : undefined
    // Welle 22: Grundlage ist immer der erste Benutzerauftrag des Chats (voller Wortlaut); der Auftrag des Laufs kommt dazu,
    // wenn er dort noch nicht steht
    const own = usable(o.task) || usable(fromRun)
    const hist = taskFromMessages(session.messages)
    const task = !hist ? own : !own || hist.includes(own) ? hist : `${hist}\n\nAktueller Auftrag:\n${own}`
    if (!task) return { ok: false, error: 'Keine Aufgabe gefunden, gegen die geprüft werden kann.' }
    const ctrl = new AbortController()
    const act: Active = { ctrl }
    this.cancelWaiting(sessionId) // Knopf bzw. Stichwort ersetzt eine noch wartende automatische Pruefung
    this.clearTamper(sessionId)
    this.active.set(sessionId, act)
    const base: PrueferState = { sessionId, trigger, phase: 'laeuft', progress: 'Unabhängige Prüfung startet …', round: 0, startedAt: this.now(), updatedAt: this.now(), ...(o.runId ? { runId: o.runId } : {}) }
    this.set(base)
    let cur = base
    const update = (patch: Partial<PrueferState>): void => {
      cur = { ...cur, ...patch }
      this.set(cur)
    }
    const ask = (q: PrueferQuestion): Promise<PrueferAnswer> =>
      new Promise<PrueferAnswer>((resolve) => {
        const done = (a: PrueferAnswer): void => {
          act.ask = undefined
          ctrl.signal.removeEventListener('abort', onAbort)
          const progress =
            q.kind === 'freigabe'
              ? a.choice === 'erlauben' ? 'Freigegeben – die Prüftests laufen …' : 'Nicht freigegeben – es wird nichts ausgeführt.'
              : a.choice === 'code' ? 'Antwort erhalten – der Code wird angepasst …' : 'Antwort erhalten – Test wird verworfen …'
          update({ phase: 'laeuft', question: undefined, progress })
          resolve(a)
        }
        const onAbort = (): void => done({ choice: 'skip' })
        ctrl.signal.addEventListener('abort', onAbort)
        act.ask = { id: q.id, resolve: (a) => { act.engaged = true; done(a) } }
        update({ phase: 'frage', question: q, progress: `Frage zu ${q.file}` })
      })
    const fix = async (instruction: string): Promise<{ ok: boolean; aborted?: boolean }> => {
      const { runId } = this.d.startFix(sessionId, instruction)
      this.fixRuns.add(runId)
      const s = await this.d.waitRun(runId, ctrl.signal)
      if (ctrl.signal.aborted) return { ok: false, aborted: true }
      return { ok: s?.status === 'success', aborted: s?.status === 'aborted' }
    }
    // F5: Plan-Modus = nur berichten (kein Fix-Lauf, der schreiben wuerde); Modus manuell = einmal je Pruefung freigeben
    const mode = session.mode
    const approve =
      mode === 'manual'
        ? async (commands: string[]): Promise<boolean> => {
            const a = await ask({
              id: `freigabe:${this.now()}`,
              kind: 'freigabe',
              file: PRUEFER_DIR,
              question: 'Darf Forge diese Befehle für die unabhängige Prüfung ausführen?',
              reason: 'Du arbeitest im Modus „manuell“. Die Tests hat der Prüfer selbst geschrieben; sie laufen mit deinen Rechten im Projektordner. Die Freigabe gilt nur für diese eine Prüfung.',
              excerpt: commands.join('\n') || '(keine Befehle)',
              commands
            })
            return a.choice === 'erlauben'
          }
        : undefined
    const files = this.sessionFiles
    // Welle 72: die automatische Pruefung weicht sofort und endgueltig, sobald der Benutzer wieder da ist
    // (nicht, waehrend sie auf seine Antwort wartet - sonst waere die Frage weg, bevor er sie lesen kann)
    const yieldNow = (): boolean => {
      if (this.active.get(sessionId) !== act || act.ask || act.engaged) return false
      act.yielded = true
      ctrl.abort()
      return true
    }
    const auto = trigger === 'automatisch'
    const offReturn = auto ? this.d.onReturn?.(() => void yieldNow()) : undefined
    void this.d
      .runFlow({ cwd: session.cwd, task, signal: ctrl.signal, ask, fix, sessionId, ...(auto ? { auto: true, yieldNow } : {}), changedFiles: () => [...(files.get(sessionId) ?? [])], onProgress: (text, round) => update({ progress: text, round }), ...(mode === 'plan' ? { reportOnly: true } : {}), ...(approve ? { approve } : {}) })
      .then((report) => (act.yielded ? update({ phase: 'fertig', progress: AUTO_STOPPED_TEXT, question: undefined }) : update({ phase: 'fertig', progress: report.summary, report, round: report.rounds, question: undefined })))
      .catch((e: Error) => (act.yielded ? update({ phase: 'fertig', progress: AUTO_STOPPED_TEXT, question: undefined }) : update({ phase: 'fehler', progress: `Prüfung fehlgeschlagen: ${e.message}`, question: undefined })))
      .finally(() => {
        offReturn?.()
        if (this.active.get(sessionId) === act) this.active.delete(sessionId)
      })
    return { ok: true }
  }

  answer(sessionId: string, questionId: string, choice: PrueferChoice, note?: string): boolean {
    if (!PRUEFER_CHOICES.includes(choice)) return false
    const t = this.tamper.get(sessionId)
    if (t && t.id === questionId) return this.answerTamper(sessionId, t, choice)
    const a = this.active.get(sessionId)
    if (!a?.ask || a.ask.id !== questionId) return false
    a.ask.resolve({ choice, ...(note?.trim() ? { note: note.trim().slice(0, 1000) } : {}) })
    return true
  }

  stop(sessionId: string): boolean {
    const a = this.active.get(sessionId)
    if (!a) return false
    a.ctrl.abort()
    return true
  }

  // ---- Gegenpruefung F4: Karte bei manipulierten Prueftests (kein Rot im verify, der Benutzer entscheidet) ----

  private clearTamper(sessionId: string): void {
    this.tamper.delete(sessionId)
  }

  /** Prueftests des Chat-Projekts von aussen geaendert/geloescht? Dann einmal je Stand eine Karte zeigen. true = Karte gezeigt. */
  checkTampered(sessionId: string): boolean {
    if (this.active.has(sessionId)) return false
    let cwd: string
    try {
      cwd = this.d.getSession(sessionId).cwd
    } catch {
      return false
    }
    let files: string[]
    try {
      files = tamperedTests(cwd)
    } catch {
      return false
    }
    const key = files.join('\n')
    if (!files.length) {
      this.tamperSeen.delete(sessionId)
      return false
    }
    if (this.tamperSeen.get(sessionId) === key) return false
    this.tamperSeen.set(sessionId, key)
    const t: TamperAsk = { id: `manipuliert:${this.now()}`, cwd, files }
    this.tamper.set(sessionId, t)
    const prev = this.state(sessionId)
    const rel = files.map((f) => `${PRUEFER_DIR}/${f}`)
    this.set({
      sessionId,
      trigger: prev?.trigger ?? 'knopf',
      phase: 'frage',
      round: 0,
      startedAt: this.now(),
      updatedAt: this.now(),
      progress: `${files.length} Prüftest(s) wurden außerhalb des Prüfers geändert oder gelöscht.`,
      ...(prev?.report ? { report: prev.report } : {}),
      question: {
        id: t.id,
        kind: 'manipuliert',
        file: rel[0]!,
        question: 'Prüftests wurden verändert – wie soll Forge damit umgehen?',
        reason: 'Das passiert z. B., wenn du einen Test von Hand löschst oder git die Zeilenenden ändert. Solange du nicht entscheidest, laufen diese Tests beim Prüfen nicht mit (kein Rot). Übernehmen = der aktuelle Stand gilt als neuer Prüftest; Verwerfen = Test entfernen.',
        excerpt: rel.join('\n'),
        commands: rel
      }
    })
    return true
  }

  private answerTamper(sessionId: string, t: TamperAsk, choice: PrueferChoice): boolean {
    this.tamper.delete(sessionId)
    let text: string
    if (choice === 'uebernehmen' || choice === 'code') {
      for (const f of t.files) acceptPrueferTest(t.cwd, f)
      text = `${t.files.length} Prüftest(s) übernommen – sie laufen wieder bei jeder Prüfung mit.`
    } else if (choice === 'verwerfen' || choice === 'test') {
      for (const f of t.files) discardPrueferTest(t.cwd, f, 'Benutzer: veränderten Prüftest verworfen')
      text = `${t.files.length} Prüftest(s) verworfen.`
    } else text = 'Später entscheiden – die veränderten Prüftests laufen bis dahin nicht mit (Einstellungen → Verhalten → Tests und zweite Prüfung).'
    if (choice !== 'skip') this.tamperSeen.delete(sessionId)
    const prev = this.states.get(sessionId)
    this.set({ ...(prev ?? { sessionId, trigger: 'knopf', round: 0, startedAt: this.now(), updatedAt: this.now() }), phase: 'fertig', progress: text, question: undefined } as PrueferState)
    return true
  }

  /** Laufende (alle Laeufe): Aufgabe merken, Stichwort- und automatischen Ausloeser pruefen. */
  onRunEnd(i: RunEndInfo): void {
    // Welle 27 Punkt 1: geaenderte Dateien merken (Fix-Lauf: dazu; sonst der Stand dieses Laufs)
    if (i.changedFiles?.length) {
      const set = this.fixRuns.has(i.runId) ? (this.sessionFiles.get(i.sessionId) ?? new Set<string>()) : new Set<string>()
      for (const f of i.changedFiles) set.add(f)
      this.sessionFiles.set(i.sessionId, set)
      if (this.sessionFiles.size > 200) this.sessionFiles.delete(this.sessionFiles.keys().next().value!)
    }
    if (this.fixRuns.has(i.runId)) return
    const ganz = visibleUserText(i.userInput).trim()
    const text = eigeneWorte(ganz, i.zitate) // Ausloeser und Fortsetzung stehen in den eigenen Worten, nie im Zitierten
    const aufgabe = aufgabeFuerPruefer(ganz, i.zitate)
    if (aufgabe && !isPrueferMessage(text) && !isContinuationText(text)) {
      this.runTasks.set(i.runId, aufgabe)
      if (this.runTasks.size > 200) this.runTasks.delete(this.runTasks.keys().next().value!)
    }
    this.cancelWaiting(i.sessionId) // Welle 72: neuer Lauf in diesem Chat - eine noch wartende Pruefung gilt nicht mehr
    if (this.active.has(i.sessionId) || i.status === 'aborted' || i.status === 'error') return
    // Welle 52: alten Pruefer-Hinweis (z. B. "Unterbrochen" / Fehler ohne Bericht) nach einem neueren Lauf aufraeumen,
    // damit er nicht nach jeder weiteren Ausgabe dauerhaft am Chat-Ende klebt.
    const prev = this.state(i.sessionId)
    if (prev && (prev.phase === 'fehler' || (prev.phase === 'fertig' && !prev.report)) && prev.runId !== i.runId) {
      this.states.delete(i.sessionId)
      try { if (existsSync(this.file(i.sessionId))) unlinkSync(this.file(i.sessionId)) } catch { /* egal */ }
    }
    // F4: veraenderte Prueftests -> Karte fuer den Benutzer (statt dauerhaft rotem verify)
    this.checkTampered(i.sessionId)
    if (parseDirectives(text).pruefer && i.mode !== 'plan') {
      // Stichwort: Aufgabe = diese Nachricht, wenn sie mehr als der Ausloese-Satz ist; sonst die vorige Aufgabe
      void this.start(i.sessionId, 'stichwort', triggerOnly(text) ? {} : { task: aufgabe, runId: i.runId })
      return
    }
    // Welle 72: ohne Slot-Speicher nie von selbst - die Pruefung verdraengte den Chat, danach laese das Modell alles neu ein
    if (this.d.autoEnabled() && autoTriggerDue(i) && this.d.autoPossible?.(i.sessionId) !== false) this.startWhenAway(i, isContinuationText(text) ? undefined : aufgabe || undefined)
  }
}
