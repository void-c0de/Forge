import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ToolDefinition } from '../types'
import { orte, resolveForWrite, toRel } from './paths'
import { hashText, splitLines } from './hash'

export const writeFileTool: ToolDefinition = {
  name: 'write_file',
  kind: 'write',
  description: 'Schreibt eine Datei komplett (UTF-8), legt Ordner an. Fuer kleine Aenderungen edit_file verwenden.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'relativ zum Projekt' },
      content: { type: 'string', description: 'ganzer Inhalt' }
    },
    required: ['path', 'content']
  },
  async run(args, ctx) {
    const abs = resolveForWrite(orte(ctx), String(args.path ?? ''))
    const content = String(args.content ?? '')
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content, 'utf8')
    // Der geschriebene Inhalt ist dem Modell bekannt: edit_file ohne erneutes read_file erlauben.
    ctx.readCache?.set(abs, hashText(content))
    return { ok: true, output: `geschrieben: ${toRel(orte(ctx), abs)} (${splitLines(content).length} Zeilen)` }
  }
}
