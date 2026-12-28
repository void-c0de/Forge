import { readFile } from 'node:fs/promises'
import type { ToolDefinition } from '../types'
import { orte, resolveInCwd, toRel } from './paths'
import { langOf, outlineOf } from '../context/outline'

export const outlineTool: ToolDefinition = {
  name: 'outline',
  kind: 'read',
  description:
    'Umriss einer Datei: Zeilennummern + Signaturen (Funktionen, Klassen, Typen, #include). Billig – vor read_file nutzen.',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string', description: 'relativ zum Projekt' } },
    required: ['path']
  },
  async run(args, ctx) {
    const abs = resolveInCwd(orte(ctx), String(args.path ?? ''))
    const rel = toRel(orte(ctx), abs)
    let text: string
    try {
      text = await readFile(abs, 'utf8')
    } catch (e) {
      return { ok: false, output: `Datei nicht lesbar: ${rel} (${(e as Error).message})` }
    }
    const total = text.split('\n').length
    const lines = outlineOf(text, langOf(rel), 79)
    if (!lines.length) return { ok: true, output: `${rel} (${total} Zeilen): keine Deklarationen erkannt, nutze read_file mit Zeilenbereich.` }
    return { ok: true, output: [`${rel} (${total} Zeilen) Umriss:`, ...lines].join('\n') }
  }
}
