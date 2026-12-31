// Welle 14: Plan -> Umsetzen. Aus dem Plan (Antwort eines Plan-Laufs, Markdown) werden die Schritte gelesen und als Todo-Liste
// (set_tasks todo=true) vorgegeben; der Abschluss gelingt erst, wenn alle Punkte abgehakt sind. Rein, ohne Node-Importe.
import type { RunTask } from '../types'
import { HARNESS_PLAN_PREFIX, RUN_END_HEADING, TASKS_MAX } from '../types'

/** Markdown-Zier aus einem Listenpunkt entfernen (Fettdruck, Code-Ticks, Links, Checkbox). */
function plainItem(s: string): string {
  return s
    .replace(/^\[[ xX]\]\s*/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Schritte eines Plans: nummerierte Punkte ("1. …", "2) …") der obersten Ebene, sonst Checkboxen ("- [ ] …"), sonst Ueberschriften
 * "### Schritt …", sonst Aufzaehlungspunkte der obersten Ebene. Code-Bloecke werden uebersprungen. Hoechstens TASKS_MAX Punkte
 * (der Rest wird im letzten Punkt zusammengefasst).
 */
export function parsePlanSteps(plan: string): string[] {
  const lines: string[] = []
  let inCode = false
  for (const l of plan.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(l)) { inCode = !inCode; continue }
    if (!inCode) lines.push(l)
  }
  // Pruefung Welle 14: nur die oberste Ebene - eingerueckte Unterpunkte ("   1. …" unter "2. …") sind keine eigenen Schritte
  const pick = (re: RegExp): string[] => {
    const hits = lines.map((l) => re.exec(l)).filter((m): m is RegExpExecArray => !!m && !!m[2])
    const top = Math.min(...hits.map((m) => m[1].length))
    return hits.filter((m) => m[1].length === top).map((m) => plainItem(m[2])).filter((x) => x.length > 1)
  }
  let steps = pick(/^( {0,3})\d+[.)]\s+(.+)$/)
  if (steps.length < 2) steps = pick(/^( {0,3})[-*+]\s+\[[ xX]\]\s+(.+)$/)
  if (steps.length < 2) steps = pick(/^()#{2,4}\s+(?:Schritt|Step|Etappe|Phase)\s*\d*[.:)]?\s*(.+)$/i)
  if (steps.length < 2) steps = pick(/^( {0,1})[-*+]\s+(.+)$/)
  steps = steps.map((s) => (s.length > 200 ? `${s.slice(0, 199)}…` : s))
  if (steps.length > TASKS_MAX) {
    const rest = steps.slice(TASKS_MAX - 1)
    steps = [...steps.slice(0, TASKS_MAX - 1), `Restliche Schritte ${TASKS_MAX}–${steps.length} des Plans: ${rest.join('; ')}`.slice(0, 200)]
  }
  return steps
}

/** Todo-Liste aus den Schritten (alle offen). */
export function planTodos(steps: readonly string[]): RunTask[] {
  return steps.map((title, i) => ({ id: `t${i + 1}`, title, files: [], status: 'open' as const }))
}

/** Harness-Hinweis an der Nachricht "Plan umsetzen" (unsichtbar fuer den Benutzer). Die Punkte stehen als "- t1: …" darin. */
export function planNote(tasks: readonly RunTask[]): string {
  if (!tasks.length) {
    return `${HARNESS_PLAN_PREFIX}: Setze den Plan oben Schritt für Schritt um. Hat er mehrere Schritte, lege zuerst mit set_tasks (todo=true) eine Todo-Liste an und hake erledigte Punkte ab.`
  }
  return `${HARNESS_PLAN_PREFIX}: Die Schritte des Plans oben stehen als Todo-Liste bereit:\n${tasks.map((t) => `- ${t.id}: ${t.title}`).join('\n')}\nArbeite sie der Reihe nach ab und hake jeden erledigten Punkt mit set_tasks (todo=true, vollständige Liste mit status) ab. Ein überflüssiger Schritt bekommt status done mit Begründung in ## Fertig. Abschluss erst, wenn alle Punkte erledigt sind.`
}

/** Todo-Liste aus einem frueheren Plan-Hinweis zurueckgewinnen ("weiter" nach einem unterbrochenen Umsetzen). null = keiner. */
export function todosFromPlanNote(content: string): RunTask[] | null {
  const at = content.indexOf(HARNESS_PLAN_PREFIX)
  if (at < 0) return null
  const tasks: RunTask[] = []
  for (const l of content.slice(at).split('\n')) {
    const m = /^- (t\d+): (.+)$/.exec(l)
    if (m) tasks.push({ id: m[1], title: m[2], files: [], status: 'open' })
  }
  return tasks.length ? tasks : null
}

/**
 * Plan-Text fuer "Umsetzen": letzte Antwort des Modells mit Inhalt (ohne Endgrund-Meldung). Leer = keiner. Welle 84: Eine kurze Antwort
 * zwischendurch (samt der Nachricht davor) ist nicht der Plan - er steht darueber.
 */
export function planFromMessages(messages: readonly { role: string; content: string; steerId?: string; zwischen?: unknown }[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'user' && m.steerId) continue
    if (m.role === 'user' && !m.content.startsWith('[')) return '' // eine neuere Nutzer-Nachricht ohne Antwort: kein Plan
    if (m.role !== 'assistant' || !m.content.trim()) continue
    if (m.content.trimStart().startsWith(RUN_END_HEADING)) continue
    if (m.zwischen && parsePlanSteps(m.content).length < 2) continue
    return m.content.trim()
  }
  return ''
}
