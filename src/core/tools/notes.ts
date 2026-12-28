// notes (Welle 12b Baustein 6): Notizblock des Modells - Arbeitsgedaechtnis fuer diesen Auftrag.
// Der Text lebt im Agenten (ctx.notes), ueberlebt Etappen (wird in jede Etappe gegeben) und Kontext-Kompression (wird danach erneut
// eingefuegt) und erscheint im Aufgaben-Panel. Aendert keine Projektdateien -> kind 'read' (keine Rueckfrage, auch im Plan-Modus).
import type { ToolDefinition } from '../types'
import { HARNESS_NOTES_PREFIX, NOTES_MAX_CHARS, NOTES_TOOL } from '../types'
import { TOOL_OFF } from './tool-off'

/** Harness-Block mit dem Notizblock (Etappen-Start, nach Kompression). Leer -> ''. */
export function notesBlock(text: string, why: string): string {
  const t = text.trim()
  return t ? `${HARNESS_NOTES_PREFIX} (${why}):\n${t}` : ''
}

export const notesTool: ToolDefinition = {
  name: NOTES_TOOL,
  kind: 'read',
  description:
    `Notizblock für diesen Auftrag (überlebt Etappen + Kompression, max. ${NOTES_MAX_CHARS} Zeichen, kein Code): append | set | read.`,
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['append', 'set', 'read'] },
      text: { type: 'string' }
    },
    required: ['action']
  },
  async run(args, ctx) {
    if (!ctx.notes) return { ok: false, output: TOOL_OFF[NOTES_TOOL]! }
    const action = String(args.action ?? 'read')
    const text = typeof args.text === 'string' ? args.text.trim() : ''
    const cur = ctx.notes.get()
    if (action === 'read') return { ok: true, output: cur ? `Notizblock (${cur.length}/${NOTES_MAX_CHARS} Zeichen):\n${cur}` : 'Notizblock ist leer.' }
    if (action !== 'append' && action !== 'set') return { ok: false, output: `${NOTES_TOOL}: action muss append, set oder read sein.` }
    if (!text && action === 'append') return { ok: false, output: `${NOTES_TOOL}: text fehlt.` }
    const next = action === 'set' ? text : cur ? `${cur}\n${text}` : text
    if (next.length > NOTES_MAX_CHARS) {
      return { ok: false, output: `${NOTES_TOOL}: Notizblock wäre ${next.length} Zeichen lang (max. ${NOTES_MAX_CHARS}). Fasse mit action=set kürzer zusammen.` }
    }
    ctx.notes.set(next)
    return { ok: true, output: next ? `Notizblock gespeichert (${next.length}/${NOTES_MAX_CHARS} Zeichen).` : 'Notizblock geleert.' }
  }
}
