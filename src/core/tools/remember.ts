// remember: legt einen Wissenspunkt im Gedaechtnis an (Phase 3). Aendert keine Projektdateien -> kind 'read' (keine Rueckfrage).
import type { ToolDefinition } from '../types'

// Privatsphaere-Regel: Das Gedaechtnis haelt kurze Notizen, nie Dateiinhalte 1:1.
// Ein Text mit Code-Zaun, vielen Zeilen oder ueberlangem Umfang ist ein Dump, keine Notiz.
// Welle 85: 1500 Zeichen und 15 Zeilen (vorher 600 und 6) - eine Notiz sagt jetzt auch, wo etwas liegt und was offen ist.
export const REMEMBER_MAX_BODY_CHARS = 1500
export const REMEMBER_MAX_BODY_LINES = 15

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
    'Hält etwas für spätere Chats fest: eine Eigenheit des Projekts, wie es weitergeht, einen Wunsch des Benutzers. Gleicher Titel im selben Projekt ersetzt den Eintrag. Keine Dateiinhalte.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Eine Zeile: was es ist und wann es hilft' },
      body: { type: 'string', description: 'Kurz: was, wo (Pfade), wie starten, was offen ist (max. 1500 Zeichen)' },
      immer: { type: 'boolean', description: 'true = Wunsch des Benutzers, der ab jetzt in jedem Chat gelten soll' }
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
      return { ok: false, output: `remember: body ${why}. Das Gedächtnis speichert kurze Notizen, keine Dateiinhalte oder Code-Dumps.` }
    }
    // tags steht nicht mehr im Schema, wird aber weiter angenommen (alte Chats haben die alte Werkzeugliste)
    const tags = Array.isArray(args.tags) ? args.tags.map(String) : []
    const immer = args.immer === true || args.immer === 'true'
    // immer = Wunsch des Benutzers: gilt überall und steht im Überblick jedes neuen Chats. Sonst: Notiz zu diesem Projekt.
    const point = ctx.memory.remember(immer ? { title, body, tags, project: null, art: 'benutzer' } : { title, body, tags, project: ctx.cwd })
    return { ok: true, output: immer ? `Gemerkt: ${point.title} – steht ab jetzt in jedem neuen Chat (${point.id})` : `Gemerkt: ${point.title} (${point.id})`, memory: point }
  }
}
