import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import { readFileTool } from './read_file'
import { listFilesTool } from './list_files'
import { grepTool } from './grep'
import { writeFileTool } from './write_file'
import { editFileTool } from './edit_file'
import { runCommandTool } from './run_command'
import { runBackgroundTool, readOutputTool, stopProcessTool } from './background'
import { verifyTool } from './verify'
import { webSearchTool } from './web_search'
import { webFetchTool } from './web_fetch'
import { rememberTool } from './remember'
import { searchDocsTool } from './search_docs'
import { useSkillTool } from './use_skill'
import { setTasksTool } from './set_tasks'
import { outlineTool } from './outline'
import { savePageTool } from './save_page'
import { crawlSiteTool } from './crawl_site'
import { httpRequestTool } from './http_request'
import { echterOrt, orte, ToolError } from './paths'
import { ganzeAusgabe, trimOutput } from './output'
import type { KuerzArt } from '../werkzeug-zahlen'
import { githubSearchTool, githubReadTool, githubFetchRepoTool } from './github'
import { learnFromFileTool } from './learn_from_file'
import { keywordRulesTool } from './keyword_rules'
import { notesTool } from './notes'
import { findSymbolTool } from './find_symbol'
import { prueferGuard, prueferRestoredNote, restorePrueferTests, snapshotPrueferTests } from '../verify/pruefer-guard'
import { askUserTool } from './ask_user'
import { multiEditTool } from './multi_edit'
import { proposeVerifyTool } from './propose_verify'
import { mcpTool } from './mcp'
import { browserCheckTool } from './browser_check'
import { fragtNieBefehl } from '../permissions'

// Feste Reihenfolge (KV-Cache: die Tool-Liste ist Teil des Prompts und muss byte-stabil sein). Welle 14: Hintergrund-Tools direkt
// hinter run_command. Welle 21: ask_user am Ende (einmalige Praefix-Aenderung, danach wieder stabil). Welle 33/43/45: neue Tools nur
// hinten anhaengen (multi_edit, propose_verify, mcp, browser_check), damit alles davor byte-gleich bleibt.
// Welle 72: Ans Modell geht IMMER die ganze Liste - in jedem Modus, mit und ohne MCP/Browser/Notizblock. Die Liste steht ganz vorne im
// Prompt; ein einziges anderes Tool hiesse, den ganzen Chat neu einzulesen. Was gerade nicht geht, sagt der Aufruf (ToolContext.
// disabledTools, planRefusal).
export const ALL_TOOLS: ToolDefinition[] = [readFileTool, listFilesTool, grepTool, writeFileTool, editFileTool, runCommandTool, runBackgroundTool, readOutputTool, stopProcessTool, verifyTool, webSearchTool, webFetchTool, rememberTool, searchDocsTool, useSkillTool, outlineTool, setTasksTool, savePageTool, crawlSiteTool, githubSearchTool, githubReadTool, githubFetchRepoTool, httpRequestTool, learnFromFileTool, keywordRulesTool, notesTool, findSymbolTool, askUserTool, multiEditTool, proposeVerifyTool, mcpTool, browserCheckTool]

/** HTTP-Methoden, die nichts veraendern. */
const SAFE_HTTP = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Welle 72: Modus plan / „nur lesen“ - darf dieser Aufruf laufen? null = ja, sonst ein klarer Satz fuer das Modell. Erlaubt sind nur
 * lesende Aufrufe und das Internet zum Lesen; schreiben, Befehle, verify, Umbenennen, MCP-Aufrufe, JavaScript im Browser, Speichern von
 * Webseiten/Repos und veraendernde HTTP-Anfragen sind gesperrt. kind = Art DIESES Aufrufs (callKind bzw. mcp.isReadOnlyCall).
 */
export function planRefusal(def: ToolDefinition, args: Record<string, unknown>, kind: ToolDefinition['kind']): string | null {
  const mutatingHttp = def.name === 'http_request' && !SAFE_HTTP.has(String(args.method ?? 'GET').trim().toUpperCase())
  if ((kind === 'read' || kind === 'web') && !mutatingHttp) return null
  // Welle 88: Befehle, die nur anzeigen und im Projekt bleiben („git log -5“, „ls src“), darf auch ein Plan-Auftrag ausfuehren
  if (def.name === 'run_command' && fragtNieBefehl(String(args.command ?? ''), process.platform === 'win32')) return null
  const how = mutatingHttp
    ? 'erlaubt sind nur GET, HEAD und OPTIONS'
    : def.name === 'browser_check'
      ? 'erlaubt ist nur das Ansehen ohne eval'
      : def.name === 'find_symbol'
        ? 'erlaubt ist nur das Suchen ohne new_name'
        : def.name === 'run_command'
          ? 'erlaubt sind nur Befehle, die im Projekt etwas anzeigen (zum Beispiel git status, git log, git diff, ls)'
          : def.readActions?.length
            ? `erlaubt sind nur die Aktionen ${def.readActions.join('/')}`
            : 'erlaubt sind nur lesende Werkzeuge und die Web-Suche'
  return `Gesperrt: Dieser Auftrag darf nur lesen (Modus plan) – ${def.name} wurde nicht ausgeführt, ${how}. Beschreibe die Änderung stattdessen als Schritt im Plan bzw. in deiner Antwort.`
}

/** Art eines konkreten Aufrufs: lesende Aktion (readActions) zaehlt als 'read'; find_symbol mit new_name als 'write'; browser_check mit eval als 'exec'. */
export function callKind(def: ToolDefinition, args: Record<string, unknown>): ToolDefinition['kind'] {
  if (def.name === 'find_symbol' && typeof args.new_name === 'string' && args.new_name.trim() !== '') return 'write'
  if (def.name === 'browser_check' && typeof args.eval === 'string' && args.eval.trim() !== '') return 'exec'
  return def.readActions?.includes(String(args.action ?? '')) ? 'read' : def.kind
}

export function getTool(name: string): ToolDefinition | undefined {
  return ALL_TOOLS.find((t) => t.name === name)
}

/** OpenAI "tools"-Feld */
export function toOpenAiTools(tools: ToolDefinition[]): object[] {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters }
  }))
}

/** Welle 87: Antwort auf einen Werkzeugnamen, den es nicht gibt - mit den erlaubten Namen, damit der naechste Aufruf sitzt. */
export function unbekanntesTool(name: string): string {
  return `Unbekanntes Tool: ${name}. Erlaubte Namen: ${ALL_TOOLS.map((t) => t.name).join(', ')}`
}

/** Fuehrt ein Tool aus; Fehler werden in ok:false umgewandelt, Ausgabe begrenzt. */
export async function dispatchTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const tool = getTool(name)
  if (!tool) return { ok: false, output: unbekanntesTool(name) }
  const off = ctx.disabledTools?.[name]
  if (off) return { ok: false, output: off }
  // Welle 19: Tests des unabhaengigen Pruefers (.forge/pruefer/) sind fuer den Entwickler-Agenten schreibgeschuetzt
  const locked = prueferGuard({ name: tool.name, kind: callKind(tool, args) }, args, ctx.cwd, { cwd: echterOrt(ctx.cwd, '.') ?? ctx.cwd, ziel: (p) => echterOrt(orte(ctx), p) })
  if (locked) return { ok: false, output: locked }
  // Welle 33: Befehle (Formatierer ueber das ganze Projekt, Skripte) koennen Prueftests ueber Umwege aendern - danach zurueckschreiben
  const snap = callKind(tool, args) === 'exec' ? snapshotPrueferTests(ctx.cwd) : null
  try {
    const r = await tool.run(args, ctx)
    const restored = restorePrueferTests(snap, `${name}${typeof args.command === 'string' ? ` „${args.command.trim().slice(0, 120)}“` : ''}`)
    // Lese-Tools duerfen bis 400 Zeilen liefern (read_file), Exec-Tools sind schon gekuerzt.
    // Welle 87: use_skill und mcp behalten lange Zeilen (ganzeZeilen); alle anderen bleiben Byte fuer Byte wie bisher.
    const maxLines = Math.max(ctx.maxOutputLines, 420)
    // Welle 88: nur zaehlen, wie oft gekuerzt wurde (ctx.zahlen fehlt = nichts) - die Ausgabe bleibt gleich
    const zaehle = ctx.zahlen && ((art: KuerzArt, n: number): void => { ctx.zahlen!.kuerzung(art, n); if (art === 'zeile' && tool.name === 'read_file') ctx.zahlen!.leseZeilen(n) })
    const text = tool.ganzeZeilen ? ganzeAusgabe(r.output, maxLines, ctx.cwd, tool.name === 'use_skill' ? 'skill' : tool.name, ctx.spillLogs !== false, zaehle) : trimOutput(r.output, maxLines, undefined, false, zaehle)
    const out: ToolResult = { ok: r.ok, output: text + prueferRestoredNote(restored) }
    if (r.memory) out.memory = r.memory
    if (r.memoryRead) out.memoryRead = r.memoryRead
    if (r.full) out.full = r.full
    if (r.changedPaths) out.changedPaths = r.changedPaths
    if (r.extra) out.extra = r.extra
    return out
  } catch (e) {
    restorePrueferTests(snap, name)
    if (e instanceof ToolError) return { ok: false, output: e.message }
    return { ok: false, output: 'Tool-Fehler: ' + (e as Error).message }
  }
}
