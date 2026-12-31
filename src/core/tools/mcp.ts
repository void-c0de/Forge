// Welle 43: Einheitliches MCP-Bridge-Werkzeug. Statt dutzende externe MCP-Schemas direkt in ALL_TOOLS zu kippen (was den
// Systemprompt um tausende Tokens aufbläht und bei Server-Änderungen den KV-Cache zerstört), bleibt genau EIN kompaktes Tool
// am Ende von ALL_TOOLS stabil.
import type { ToolDefinition } from '../types'
import { MCP_TOOL } from '../types'
import { TOOL_OFF } from './tool-off'
import { saveStepImages } from '../step-extra'
import { jsonUmbrechen } from './output'

export const mcpTool: ToolDefinition = {
  name: MCP_TOOL,
  kind: 'exec',
  readActions: ['list', 'read_resource'],
  ganzeZeilen: true, // Welle 87: Antworten und Schemas kommen ohne Zeilenkappung an
  description:
    'MCP-Bridge (stdio/HTTP): list zeigt Server/Tools/Schemas; call ruft ein MCP-Tool auf; read_resource liest eine URI.',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'call', 'read_resource'] },
      server: { type: 'string', description: 'Server-ID/Name' },
      tool: { type: 'string' },
      arguments: { type: 'object' },
      uri: { type: 'string' }
    },
    required: ['action']
  },
  async run(args, ctx) {
    if (!ctx.mcp) return { ok: false, output: TOOL_OFF[MCP_TOOL]! }
    const action = String(args.action ?? 'list')
    const server = typeof args.server === 'string' ? args.server : undefined
    if (action === 'list') {
      // Welle 90: mit tool das ganze Schema dieses Werkzeugs, sonst je Werkzeug eine Zeile
      return ctx.mcp.describeForTool(ctx.cwd, server, typeof args.tool === 'string' ? args.tool : undefined)
    }
    if (action === 'read_resource') {
      const uri = String(args.uri ?? '').trim()
      if (!uri) return { ok: false, output: 'uri fehlt für action="read_resource".' }
      return ctx.mcp.readResource(ctx.cwd, server, uri, ctx.signal)
    }
    if (action === 'call') {
      const tool = String(args.tool ?? '').trim()
      if (!tool) return { ok: false, output: 'tool fehlt für action="call" (nutze erst action="list").' }
      const rawArgs = args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>)
        : {}
      const { images: raw, ...res } = await ctx.mcp.call(ctx.cwd, server, tool, rawArgs, ctx.signal)
      const images = saveStepImages(raw) // Welle 74: Bilder des Werkzeugs klein in der Schritt-Zeile (nur Anzeige)
      // Welle 87: eine Antwort als einzeiliges JSON umbrechen (je Eintrag eine Zeile) - sonst griffe weder die Zeilengrenze noch read_file mit Bereich
      return { ...res, output: jsonUmbrechen(res.output), ...(images.length ? { extra: { images } } : {}) }
    }
    return { ok: false, output: `Unbekannte MCP-Aktion „${action}“ (erlaubt: list, call, read_resource).` }
  }
}
