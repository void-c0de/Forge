// save_page: laedt eine Webseite wie web_fetch und speichert sie als Markdown-Datei (Welle 10). Schreibt Dateien -> kind 'write'.
import type { ToolDefinition } from '../types'
import { webConfig } from './web_search'
import { describeLoadError, fileNameFor, loadPage, pageToMarkdown, resolveSaveDir, writePage } from './web_save'
import { ToolError } from './paths'
import { orte, toRel } from './paths'

export const savePageTool: ToolDefinition = {
  name: 'save_page',
  kind: 'write',
  description:
    'Speichert eine Webseite als Markdown (Standard docs/web). register=true: als Wissensquelle (search_docs). Ganze Bereiche: crawl_site.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'http(s)-URL' },
      dir: { type: 'string', description: 'Zielordner, leer = Standard' },
      name: { type: 'string', description: 'Dateiname ohne Endung' },
      reader: { type: 'string', enum: ['lokal', 'reader'] },
      register: { type: 'boolean' }
    },
    required: ['url']
  },
  async run(args, ctx) {
    const url = String(args.url ?? '').trim()
    if (!url) return { ok: false, output: 'save_page: url fehlt.' }
    const cfg = webConfig(ctx)
    try {
      const dir = resolveSaveDir(ctx, args.dir === undefined ? undefined : String(args.dir))
      const { result, via } = await loadPage(url, cfg, String(args.reader ?? '') === 'reader', ctx.signal)
      const md = pageToMarkdown(result, url, { fromReader: via === 'reader' })
      const name = fileNameFor(url, result.title, dir, args.name === undefined ? undefined : String(args.name))
      const abs = writePage(dir, name, md)
      const lines = [`gespeichert: ${abs} (${md.length} Zeichen${via === 'reader' ? ', über Seiten-Reader' : ''})`]
      if (args.register === true) {
        if (!ctx.knowledge?.addSource) lines.push('Wissensquelle: nicht verfügbar (Wissensquellen in dieser Sitzung aus).')
        else {
          const st = await ctx.knowledge.addSource({ path: dir })
          lines.push(st.error ? `Wissensquelle „${st.name}“: ${st.error}` : `Wissensquelle „${st.name}“ registriert (${toRel(orte(ctx), dir)}).`)
        }
      }
      lines.push('', 'Anfang:', md.slice(0, 300))
      return { ok: true, output: lines.join('\n') }
    } catch (e) {
      if (e instanceof ToolError) return { ok: false, output: `save_page: ${e.message}` }
      return { ok: false, output: `Seite konnte nicht gespeichert werden: ${describeLoadError(e, url, cfg.fetchTimeoutSec)}` }
    }
  }
}
