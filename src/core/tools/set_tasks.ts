// set_tasks (Welle 8, Etappen): Das Modell legt bei grossen Aufgaben einmal am Anfang eine Etappenliste an.
// Der Harness (agent.ts) beendet danach die laufende Schleife und bearbeitet jede Etappe mit frischem Kontext.
// Welle 13c: mit todo=true eine leichte Todo-Liste (wie TodoWrite, auch fuer kleine Aufgaben): kein Etappen-Wechsel, das Modell
// hakt die Punkte selbst ab (set_tasks erneut mit status), offene Punkte verhindern den Abschluss (agent.ts).
// Aendert keine Projektdateien -> kind 'read' (keine Rueckfrage im Manuell-Modus).
import type { RunTask, RunTaskStatus, ToolDefinition } from '../types'
import { TASKS_MAX, TASKS_TOOL } from '../types'

/** Status-Angabe des Modells -> RunTaskStatus (deutsch/englisch, wie TodoWrite). Unbekannt/fehlt = open. */
export function parseTaskStatus(raw: unknown): RunTaskStatus {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (/^(done|completed?|erledigt|fertig|ok|x|✓|✔)$/.test(s)) return 'done'
  if (/^(running|in_progress|active|aktiv|läuft|laeuft|in_arbeit|doing)$/.test(s)) return 'running'
  if (/^(failed|fehlgeschlagen|abgebrochen|cancelled|canceled|skipped|entfällt|entfaellt)$/.test(s)) return 'failed'
  return 'open'
}

/** Normalisiert die Modell-Eingabe zu RunTask[]; Fehlertext statt Liste bei ungueltiger Eingabe. withStatus: status uebernehmen (Todo-Liste). */
export function parseTasks(raw: unknown, withStatus = false): RunTask[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'tasks muss eine nicht-leere Liste von {title, files} sein.'
  if (raw.length > TASKS_MAX) return `Höchstens ${TASKS_MAX} Etappen (du hast ${raw.length}). Fasse kleine Schritte zusammen.`
  const tasks: RunTask[] = []
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i] as Record<string, unknown> | string | null
    const title = (typeof t === 'string' ? t : String(t?.title ?? '')).trim()
    if (!title) return `Etappe ${i + 1} hat keinen title.`
    const filesRaw = typeof t === 'object' && t ? t.files : undefined
    const files = (Array.isArray(filesRaw) ? filesRaw : typeof filesRaw === 'string' ? filesRaw.split(/[,;\s]+/) : [])
      .map((f) => String(f).trim().replace(/\\/g, '/'))
      .filter(Boolean)
    const status = withStatus && typeof t === 'object' && t ? parseTaskStatus(t.status) : 'open'
    tasks.push({ id: `t${i + 1}`, title: title.slice(0, 200), files, status })
  }
  return tasks
}

/** Offene Punkte einer Todo-Liste (open/running) als kurze Zeilen. */
export function openTaskTitles(tasks: readonly RunTask[] | null | undefined): string[] {
  return (tasks ?? []).filter((t) => t.status === 'open' || t.status === 'running').map((t) => `${t.id} ${t.title}${t.status === 'running' ? ' (in Arbeit)' : ''}`)
}

/** Ist todo=true gesetzt (auch "true"/1 aus dem Text-Fallback)? */
export function isTodoFlag(v: unknown): boolean {
  return v === true || v === 1 || (typeof v === 'string' && /^(true|ja|1|yes)$/i.test(v.trim()))
}

export const setTasksTool: ToolDefinition = {
  name: TASKS_TOOL,
  kind: 'read',
  description:
    `Teilt große Aufgaben (3+ Dateien) einmal am Anfang in Etappen (max. ${TASKS_MAX}, je eigener Kontext). Mit todo=true leichte Todo-Liste: Punkte per status=done abhaken (offene Punkte sperren Abschluss).`,
  parameters: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Schritt-Titel' },
            files: { type: 'array', items: { type: 'string' } },
            status: { type: 'string', enum: ['open', 'running', 'done'] }
          },
          required: ['title']
        }
      },
      todo: { type: 'boolean', description: 'true = Todo-Liste statt Etappen' }
    },
    required: ['tasks']
  },
  async run(args, ctx) {
    if (isTodoFlag(args.todo)) {
      if (!ctx.todoSink) {
        return { ok: false, output: `${TASKS_TOOL}: Die Todo-Liste ist hier nicht verfügbar (innerhalb einer Etappe oder im Plan-Modus). Bearbeite die Aufgabe direkt.` }
      }
      const parsed = parseTasks(args.tasks, true)
      if (typeof parsed === 'string') return { ok: false, output: `${TASKS_TOOL}: ${parsed}` }
      ctx.todoSink.set(parsed)
      const mark = (s: RunTaskStatus): string => (s === 'done' ? '[x]' : s === 'running' ? '[~]' : s === 'failed' ? '[-]' : '[ ]')
      const open = openTaskTitles(parsed)
      const lines = parsed.map((t) => `${mark(t.status)} ${t.id}: ${t.title}`)
      return {
        ok: true,
        output: `Todo-Liste gespeichert (${parsed.length - open.length}/${parsed.length} erledigt):\n${lines.join('\n')}\n${open.length ? 'Arbeite den nächsten offenen Punkt ab und hake ihn danach mit set_tasks (todo=true, status done) ab. Offene Punkte verhindern den Abschluss.' : 'Alle Punkte erledigt – prüfe mit verify und schließe mit ## Fertig ab.'}`
      }
    }
    if (!ctx.tasksSink) {
      return { ok: false, output: `${TASKS_TOOL}: Etappen sind in diesem Lauf nicht verfügbar (Einstellung aus, Plan-Modus oder bereits in einer Etappe). Bearbeite die Aufgabe direkt.` }
    }
    const parsed = parseTasks(args.tasks)
    if (typeof parsed === 'string') return { ok: false, output: `${TASKS_TOOL}: ${parsed}` }
    ctx.tasksSink.set(parsed)
    const lines = parsed.map((t) => `${t.id}: ${t.title}${t.files.length ? ` (${t.files.join(', ')})` : ''}`)
    return { ok: true, output: `${parsed.length} Etappen angelegt. Der Harness bearbeitet sie jetzt nacheinander mit frischem Kontext:\n${lines.join('\n')}` }
  }
}
