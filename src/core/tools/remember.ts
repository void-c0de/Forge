// remember: legt einen Wissenspunkt im Gedaechtnis an (Phase 3). Aendert keine Projektdateien -> kind 'read' (keine Rueckfrage).
import type { ToolDefinition } from '../types'

// Privatsphaere-Regel: Der Lernspeicher haelt nur Regeln, nie Dateiinhalte 1:1.
// Ein Text mit Code-Zaun, vielen Zeilen oder ueberlangem Umfang ist ein Dump, keine Regel.
export const REMEMBER_MAX_BODY_CHARS = 600
export const REMEMBER_MAX_BODY_LINES = 6

/** Grund, warum ein body kein Wissenspunkt sein darf; null = in Ordnung. */
export function rejectBodyReason(body: string): string | null {
  const lines = body.split(/\r?\n/).filter((l) => l.trim())
  if (/```/.test(body)) return 'enthält einen Code-Block (```)'
  if (lines.length > REMEMBER_MAX_BODY_LINES) return `hat ${lines.length} Zeilen (max. ${REMEMBER_MAX_BODY_LINES})`
  if (body.length > REMEMBER_MAX_BODY_CHARS) return `ist ${body.length} Zeichen lang (max. ${REMEMBER_MAX_BODY_CHARS})`
  return null
}

export const rememberTool: ToolDefinition = {
  name: 'remember',
  kind: 'read',
  description:
    'Merkt sich dauerhaft (über Sitzungen) einen gelernten Fakt oder eine behobene Fehlerursache. Nicht für Triviales, keine Dateiinhalte.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Regel in einem Satz' },
      body: { type: 'string', description: '1–3 Sätze: Symptom, Ursache, Lösung (max. 600 Zeichen)' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Schlagworte' }
    },
    required: ['title', 'body']
  },
  async run(args, ctx) {
    if (!ctx.memory) return { ok: false, output: 'remember: Gedächtnis ist in diesem Lauf nicht verfügbar.' }
    const title = String(args.title ?? '').trim()
    const body = String(args.body ?? '').trim()
    if (!title || !body) return { ok: false, output: 'remember: title und body sind Pflicht.' }
    const why = rejectBodyReason(body)
    if (why) {
      return { ok: false, output: `remember: body ${why}. Das Gedächtnis speichert nur kurze Regeln (1–3 Sätze), keine Dateiinhalte oder Code-Dumps.` }
    }
    const tags = Array.isArray(args.tags) ? args.tags.map(String) : []
    const point = ctx.memory.remember({ title, body, tags, project: ctx.cwd })
    return { ok: true, output: `Gemerkt: ${point.title} (${point.id}, Verweise: ${point.links.length})`, memory: point }
  }
}
