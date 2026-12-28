// Text-Fallback-Parser fuer <tool_call><function=...> Bloecke (SPEC 4.2)
import type { ToolCall, ToolDefinition } from '../types'

export interface ParsedToolCalls {
  calls: ToolCall[]
  cleanedContent: string
  incomplete: boolean
  // Welle 13c: Bloecke, die wie ein Tool-Aufruf aussehen, aber nicht lesbar waren (bleiben als Text im cleanedContent)
  unreadable?: number
}

let counter = 0
export function nextCallId(): string {
  counter += 1
  return `call_${counter}`
}

function paramType(tool: ToolDefinition | undefined, key: string): string | undefined {
  const props = (tool?.parameters as { properties?: Record<string, { type?: string }> } | undefined)?.properties
  return props?.[key]?.type
}

function stripOuterNewlines(v: string): string {
  let s = v
  if (s.startsWith('\r\n')) s = s.slice(2)
  else if (s.startsWith('\n')) s = s.slice(1)
  if (s.endsWith('\r\n')) s = s.slice(0, -2)
  else if (s.endsWith('\n')) s = s.slice(0, -1)
  return s
}

function coerce(raw: string, type: string | undefined): unknown {
  if (type === 'string') return raw
  const t = raw.trim()
  if (type === 'integer' || type === 'number') {
    const n = Number(t)
    return Number.isFinite(n) && t !== '' ? n : raw
  }
  if (type === 'boolean') {
    if (t === 'true') return true
    if (t === 'false') return false
    return raw
  }
  // unbekannter Typ: JSON probieren, sonst String
  if (/^(-?\d+(\.\d+)?|true|false|null|\{[\s\S]*\}|\[[\s\S]*\])$/.test(t)) {
    try {
      return JSON.parse(t)
    } catch {
      return raw
    }
  }
  return raw
}

/** Welle 13c: Sieht der Text nach einem Tool-Aufruf im Text-Format aus (<tool_call>, <function=...>)? */
export function hasToolCallMarkup(text: string | undefined | null): boolean {
  return !!text && (text.includes('<tool_call>') || /<function=[^>\s]+>/.test(text))
}

/**
 * Welle 13c: Text-Fallback erweitert - <tool_call>-Bloecke, nackte <function=name>...</function>-Bloecke (ohne <tool_call>) und
 * JSON-Bloecke {"name": "<bekanntes Tool>", "arguments": {...}} (im ```json-Zaun oder als ganze Antwort). JSON nur fuer bekannte
 * Tool-Namen, damit Beispiel-JSON in einer Erklaerung kein Aufruf wird. Unvollstaendig = Block ohne Ende, unreadable = nicht lesbar.
 */
export function parseToolCallsFromText(content: string, tools: ToolDefinition[] = [], o: { json?: boolean } = {}): ParsedToolCalls {
  const base = parseTaggedToolCalls(content, tools)
  if (base.calls.length || base.incomplete) return base
  // nackte <function=...>-Bloecke (Qwen-Format ohne <tool_call>-Huelle)
  if (/<function=[^>\s]+>/.test(content)) {
    const calls: ToolCall[] = []
    let unreadable = 0
    let incomplete = false
    const cleaned = content.replace(/<function=([^>\s]+)>([\s\S]*?)(<\/function>|$)/g, (m, _n, _b, close) => {
      if (!close) { incomplete = true; return m }
      const p = parseBlock(m, tools)
      if (p) { calls.push({ id: nextCallId(), ...p }); return '' }
      unreadable++
      return m
    })
    return { calls, cleanedContent: cleaned.trim(), incomplete, unreadable: (base.unreadable ?? 0) + unreadable }
  }
  if (o.json !== false && tools.length) {
    const known = new Set(tools.map((t) => t.name))
    const calls: ToolCall[] = []
    const take = (raw: string): boolean => {
      try {
        const j = JSON.parse(raw) as { name?: unknown; arguments?: unknown; parameters?: unknown }
        if (!j || typeof j !== 'object' || typeof j.name !== 'string' || !known.has(j.name)) return false
        const a = j.arguments ?? j.parameters ?? {}
        const args = typeof a === 'string' ? (JSON.parse(a) as Record<string, unknown>) : (a as Record<string, unknown>)
        if (!args || typeof args !== 'object' || Array.isArray(args)) return false
        calls.push({ id: nextCallId(), name: j.name, arguments: args })
        return true
      } catch {
        return false
      }
    }
    const fenced = content.replace(/```(?:json)?\s*\n(\{[\s\S]*?\})\s*\n?```/g, (m, body: string) => (take(body.trim()) ? '' : m))
    if (calls.length) return { calls, cleanedContent: fenced.trim(), incomplete: false, unreadable: base.unreadable }
    const whole = content.trim()
    if (whole.startsWith('{') && whole.endsWith('}') && take(whole)) return { calls, cleanedContent: '', incomplete: false, unreadable: base.unreadable }
  }
  return base
}

function parseTaggedToolCalls(content: string, tools: ToolDefinition[]): ParsedToolCalls {
  const calls: ToolCall[] = []
  let cleaned = ''
  let pos = 0
  let incomplete = false
  let unreadable = 0
  const OPEN = '<tool_call>'
  const CLOSE = '</tool_call>'
  for (;;) {
    const start = content.indexOf(OPEN, pos)
    if (start < 0) {
      cleaned += content.slice(pos)
      break
    }
    const end = content.indexOf(CLOSE, start + OPEN.length)
    if (end < 0) {
      // Unvollstaendiger Block: als Text behalten
      incomplete = true
      cleaned += content.slice(pos)
      break
    }
    cleaned += content.slice(pos, start)
    const inner = content.slice(start + OPEN.length, end).trim()
    pos = end + CLOSE.length
    const parsed = parseBlock(inner, tools)
    if (parsed) calls.push({ id: nextCallId(), ...parsed })
    else {
      unreadable++
      cleaned += content.slice(start, pos)
    }
  }
  return { calls, cleanedContent: cleaned.trim(), incomplete, unreadable }
}

function parseBlock(inner: string, tools: ToolDefinition[]): { name: string; arguments: Record<string, unknown> } | null {
  // JSON-Variante
  if (inner.startsWith('{')) {
    try {
      const j = JSON.parse(inner) as { name?: string; arguments?: unknown; parameters?: unknown }
      if (j.name) {
        const a = j.arguments ?? j.parameters ?? {}
        return { name: j.name, arguments: typeof a === 'string' ? (JSON.parse(a) as Record<string, unknown>) : (a as Record<string, unknown>) }
      }
    } catch {
      return null
    }
  }
  const fm = /<function=([^>\s]+)>([\s\S]*?)<\/function>/.exec(inner)
  if (!fm) return null
  const name = fm[1]
  const tool = tools.find((t) => t.name === name)
  const args: Record<string, unknown> = {}
  const re = /<parameter=([^>\s]+)>([\s\S]*?)<\/parameter>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(fm[2]))) {
    args[m[1]] = coerce(stripOuterNewlines(m[2]), paramType(tool, m[1]))
  }
  return { name, arguments: args }
}
