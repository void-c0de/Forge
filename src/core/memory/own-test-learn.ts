// Welle 20: Gewinner-Gedanke auch fuer EIGENE Tests. Im task8-Lauf fuehrte das Modell seinen eigenen Test (run_command: g++ … && ./t)
// elfmal rot aus, bis er gruen war - die Ursache war am Ende der Test selbst (Multi-Char-Literal '.rdat' statt ".rdat"). Gelernt wurde
// nichts: der Gewinner-Gedanke (reflection-learn.ts) entstand nur bei verify rot -> gruen, und je Etappe frisch.
// Dieser Tracker lebt fuer den ganzen Lauf (ueber Etappen hinweg) und beobachtet rote und gruene Testbefehle (run_command bzw.
// verify mit target). Wird ein Befehl, der mindestens zweimal rot war, nach einer Aenderung gruen, entsteht ohne Modellaufruf ein
// Wissenspunkt im selben Format wie beim Gewinner-Gedanken: Gewinner = Gedanke der Runde, deren Aenderung zum Gruen fuehrte;
// "Nicht die Ursache war" = Gedanken der fehlgeschlagenen Versuche dazwischen. Rein bis auf memory.remember/list.
import type { MemoryApi, MemoryPoint } from '../types'
import { callSignature, loopCommandOf, similarCall, type CallSig } from '../review/loop-brake'
import { parseReflection, sameHypothesis } from '../review/reflection'
import { coreErrorText, errorKey, findByErrorKey, isFormulatedRule, type ProjectKind } from './learn'
import { buildReflectionPoint, symptomLine, type ReflectionRecord } from './reflection-learn'

export const OWN_TEST_TAG = 'eigentest'
/** Erst ab so vielen roten Laeufen desselben Testbefehls lohnt ein Punkt (mindestens ein fehlgeschlagener Versuch). */
export const OWN_TEST_MIN_REDS = 2
const MAX_EPISODES = 8
const MAX_THOUGHT = 220

const cut = (t: string, n: number): string => {
  const s = t.replace(/\s+/g, ' ').trim()
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

/**
 * Gedanke einer Runde: die Hypothese einer Reflexion ("Hypothese: …"), sonst der erste Satz der Antwort, sonst die letzten Saetze
 * des Denktexts (dort steht meist die Entscheidung). Ohne Code-Bloecke; '' = nichts Brauchbares.
 */
export function ownTestThought(content: string, reasoning = ''): string {
  const r = parseReflection(`${content}\n${reasoning}`)
  if (r) return cut(r.hypothesis, MAX_THOUGHT)
  const clean = (t: string): string => t.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/〔[\s\S]*$/, ' ').replace(/\s+/g, ' ').trim()
  const sentences = (t: string): string[] => clean(t).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.split(' ').length >= 4)
  const c = sentences(content)
  if (c.length) return cut(c[0], MAX_THOUGHT)
  // Welle 57: reasoning nur uebernehmen, wenn der Satz deutsch formuliert ist wie eine Regel.
  // Englische Denk-Bruchstuecke ("But the second probe …", "No, that's not it… Actually, wait …") taugen nicht.
  const rs = sentences(reasoning).filter(isFormulatedRule)
  return rs.length ? cut(rs.slice(-2).join(' '), MAX_THOUGHT) : ''
}

export interface OwnTestObservation {
  name: string
  args: Record<string, unknown>
  ok: boolean
  output: string
  /** Gedanke der Runde (ownTestThought). */
  thought: string
  /** Beschreibung einer Aenderung in diesem Schritt (describeChange bzw. "Befehl: …"), '' = keine. */
  change?: string
  /** Nicht zaehlen (abgelehnt, Zeitlimit, zurueckgehalten …). */
  ignore?: boolean
}

interface Episode {
  sig: CallSig
  reds: string[]
  /** Gedanken der roten Versuche (ohne den ersten Lauf, der den Fehler nur zeigte). */
  tries: string[]
  changes: string[]
  /** Gedanke der Runde mit der letzten Aenderung seit dem letzten Rot. */
  lastChangeThought: string
  changedSinceRed: boolean
}

export interface OwnTestWin {
  command: string
  errorOutput: string
  winner: string
  wrong: string[]
  changes: string[]
}

const TEST_TOOLS = new Set(['run_command', 'verify'])

/** Ein Lauf = ein Tracker (ueber alle Etappen). */
export class OwnTestTracker {
  private episodes: Episode[] = []

  /** Werkzeugschritt verbuchen. Rueckgabe: abgeschlossene Episode (Testbefehl nach >= 2x rot jetzt gruen) oder null. */
  observe(o: OwnTestObservation): OwnTestWin | null {
    if (o.ignore) return null
    const cmd = TEST_TOOLS.has(o.name) ? loopCommandOf(o.name, o.args) : ''
    if (o.change) {
      for (const e of this.episodes) {
        if (!e.changes.includes(o.change)) e.changes.push(o.change)
        e.lastChangeThought = o.thought || e.lastChangeThought
        e.changedSinceRed = true
      }
    }
    if (!cmd) return null
    const sig = callSignature(o.name, o.args)
    const i = this.episodes.findIndex((e) => similarCall(e.sig, sig))
    if (!o.ok) {
      if (i < 0) {
        this.episodes.push({ sig, reds: [o.output], tries: [], changes: [], lastChangeThought: '', changedSinceRed: false })
        if (this.episodes.length > MAX_EPISODES) this.episodes.shift()
        return null
      }
      const e = this.episodes[i]
      e.sig = sig
      e.reds.push(o.output)
      const t = e.changedSinceRed ? e.lastChangeThought || o.thought : o.thought
      if (t && !e.tries.some((x) => sameHypothesis(x, t))) e.tries.push(t)
      e.changedSinceRed = false
      return null
    }
    if (i < 0) return null
    const e = this.episodes.splice(i, 1)[0]
    if (e.reds.length < OWN_TEST_MIN_REDS || !e.changes.length) return null
    const winner = (e.changedSinceRed ? e.lastChangeThought : '') || o.thought
    if (!winner) return null
    const wrong = e.tries.filter((t) => !sameHypothesis(t, winner))
    return { command: cut(stripCmd(cmd), 160), errorOutput: e.reds[e.reds.length - 1], winner, wrong, changes: e.changes.slice(-6) }
  }
}

/** Erste Zeile des Befehls ohne absolute Pfade (Privatsphaere wie im Gewinner-Gedanken). */
function stripCmd(cmd: string): string {
  return cmd.split('\n')[0].replace(/[A-Za-z]:[\\/][^\s'"()]+/g, '<pfad>').replace(/(^|\s)\/(?:[\w.-]+\/)+([\w.-]*)/g, '$1$2').trim()
}

/** Wissenspunkt aus einer Episode (Format des Gewinner-Gedankens, Tags reflexion + fingerprint + eigentest). */
export function buildOwnTestPoint(win: OwnTestWin, kind: ProjectKind, existing?: MemoryPoint): { title: string; body: string; tags: string[] } | null {
  const key = errorKey(win.errorOutput)
  const records: ReflectionRecord[] = [
    ...win.wrong.map((h) => ({ hypothesis: h, evidence: '', change: '', key })),
    { hypothesis: win.winner, evidence: symptomLine(win.errorOutput) || coreErrorText(win.errorOutput) || win.command, change: win.changes.join('; '), key }
  ]
  const files = win.changes.map((c) => /^(\S+) (?:neu geschrieben|Zeilen)/.exec(c)?.[1] ?? '').filter(Boolean)
  const p = buildReflectionPoint(records, win.errorOutput, [...new Set(files)], kind, existing)
  if (!p) return null
  return { title: p.title, body: `${p.body}\nEigener Test: ${win.command}`, tags: [...new Set([...p.tags, OWN_TEST_TAG])] }
}

/** Speichern (gleicher Fehler-Fingerabdruck -> vorhandener Punkt wird aktualisiert). */
export function learnOwnTest(memory: MemoryApi, kind: ProjectKind, win: OwnTestWin, project: string | null): MemoryPoint | null {
  const existing = findByErrorKey(memory, errorKey(win.errorOutput))
  const p = buildOwnTestPoint(win, kind, existing)
  if (!p) return null
  return memory.remember({ ...p, tags: [...new Set([...(existing?.tags ?? []), ...p.tags])], project })
}
