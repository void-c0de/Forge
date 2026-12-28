// Welle 43: Verwaltung konfigurierter MCP-Server. Startet Server erst bei Bedarf (oder für die kurze Übersicht im runContext),
// hält Verbindungen über Runden hinweg offen, beendet inaktive stdio-Server nach Leerlauf und ändert NIE die statische Tool-Liste
// ALL_TOOLS (KV-Cache bleibt zu 100 % stabil).
import { McpClient, type McpCallResult, type McpResourceInfo, type McpServerConfig, type McpServerStatus, type McpToolInfo } from './client'

export const MCP_IDLE_MS = 10 * 60_000
const SUMMARY_MAX_CHARS = 1400

interface ActiveServer {
  cfg: McpServerConfig
  cwd: string
  client: McpClient
  tools: McpToolInfo[]
  resources: McpResourceInfo[]
}

function cfgSig(c: McpServerConfig): string {
  return JSON.stringify([c.id, c.name, c.enabled, c.transport, c.command, c.args, c.env, c.cwd, c.url, c.headers, c.readOnly, c.timeoutSec])
}

export class McpManager {
  private configs: McpServerConfig[] = []
  private enabledGlobal = true
  private live = new Map<string, Promise<ActiveServer | { error: string }>>()
  private sigs = new Map<string, string>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(initial: { enabled?: boolean; servers?: McpServerConfig[]; idleMs?: number } = {}) {
    this.enabledGlobal = initial.enabled !== false
    this.configs = [...(initial.servers ?? [])]
    this.idleMs = initial.idleMs ?? MCP_IDLE_MS
  }
  private readonly idleMs: number

  /** Konfiguration aktualisieren (z. B. nach Speichern in den Einstellungen). Geänderte/entfernte Server werden sauber neu gestartet. */
  async configure(o: { enabled?: boolean; servers?: McpServerConfig[] }): Promise<void> {
    const nextEnabled = o.enabled !== false
    const nextServers = [...(o.servers ?? [])]
    if (!nextEnabled) {
      this.enabledGlobal = false
      this.configs = nextServers
      await this.stopAll()
      return
    }
    this.enabledGlobal = true
    const nextMap = new Map(nextServers.map((s) => [s.id, s]))
    for (const [id] of [...this.live]) {
      const s = nextMap.get(id)
      if (!s || !s.enabled || cfgSig(s) !== this.sigs.get(id)) {
        await this.stopOne(id)
      }
    }
    this.configs = nextServers
  }

  hasEnabledServers(): boolean {
    return this.enabledGlobal && this.configs.some((s) => s.enabled)
  }

  enabledConfigs(): McpServerConfig[] {
    return this.enabledGlobal ? this.configs.filter((s) => s.enabled) : []
  }

  findConfig(ref: string): McpServerConfig | undefined {
    const q = ref.trim().toLowerCase()
    if (!q) return undefined
    const list = this.enabledConfigs()
    return list.find((s) => s.id.toLowerCase() === q) ?? list.find((s) => s.name.toLowerCase() === q)
  }

  /** Gilt dieser MCP-Aufruf als rein lesend (erlaubt im Plan-Modus und ohne Rückfrage im Manuell-Modus)? */
  isReadOnlyCall(args: Record<string, unknown>): boolean {
    const action = String(args.action ?? 'list')
    if (action === 'list' || action === 'read_resource') return true
    const srv = typeof args.server === 'string' ? this.findConfig(args.server) : undefined
    return srv?.readOnly === true
  }

  private ensureTimer(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.stopIdle(), 60_000)
    this.timer.unref?.()
  }

  async stopIdle(now = Date.now()): Promise<void> {
    for (const [id, p] of [...this.live]) {
      const r = await p
      if ('error' in r || !r.client.alive || now - r.client.lastUsed > this.idleMs) {
        await this.stopOne(id)
      }
    }
  }

  private async stopOne(id: string): Promise<void> {
    const p = this.live.get(id)
    this.live.delete(id)
    this.sigs.delete(id)
    if (!p) return
    const r = await p
    if (!('error' in r)) await r.client.stop()
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.live.keys()]) await this.stopOne(id)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async connect(cfg: McpServerConfig, defaultCwd: string): Promise<ActiveServer | { error: string }> {
    const existing = this.live.get(cfg.id)
    if (existing && this.sigs.get(cfg.id) === cfgSig(cfg)) {
      const r = await existing
      if (!('error' in r) && r.client.alive) return r
      this.live.delete(cfg.id)
    }
    const job = (async (): Promise<ActiveServer | { error: string }> => {
      const client = new McpClient(cfg, defaultCwd)
      const started = await client.start(Math.max(5, cfg.timeoutSec ?? 30) * 1000)
      if (!started.ok) return { error: started.error }
      const [tools, resources] = await Promise.all([client.listTools(), client.listResources()])
      this.ensureTimer()
      return { cfg, cwd: defaultCwd, client, tools, resources }
    })()
    this.sigs.set(cfg.id, cfgSig(cfg))
    this.live.set(cfg.id, job)
    const done = await job
    if ('error' in done) {
      this.live.delete(cfg.id)
      this.sigs.delete(cfg.id)
    }
    return done
  }

  /** Kompakte Übersicht für den runContext (nie im Systemprompt -> KV-Cache bleibt stabil). */
  async promptSummary(defaultCwd: string): Promise<string> {
    const list = this.enabledConfigs()
    if (!list.length) return ''
    const lines: string[] = ['Verfügbare MCP-Server (Details/Parameter per `mcp` action="list", Aufruf per action="call"):']
    for (const cfg of list) {
      const r = await this.connect(cfg, defaultCwd)
      if ('error' in r) {
        lines.push(`- ${cfg.name} (${cfg.id}): nicht erreichbar – ${r.error.slice(0, 120)}`)
        continue
      }
      const toolNames = r.tools.slice(0, 20).map((t) => t.name).join(', ')
      const more = r.tools.length > 20 ? `, +${r.tools.length - 20}` : ''
      const resNote = r.resources.length ? ` · ${r.resources.length} Ressource(n)` : ''
      lines.push(`- ${cfg.name} (server="${cfg.id}"${cfg.readOnly ? ', nur lesen' : ''}): ${toolNames || '(keine Tools)'}${more}${resNote}`)
    }
    const text = lines.join('\n')
    return text.length > SUMMARY_MAX_CHARS ? text.slice(0, SUMMARY_MAX_CHARS - 1) + '…' : text
  }

  /** Detaillierte Liste für `mcp` mit action="list". */
  async describeForTool(defaultCwd: string, serverRef?: string): Promise<{ ok: boolean; output: string }> {
    const all = this.enabledConfigs()
    if (!all.length) return { ok: false, output: 'Keine MCP-Server aktiviert (Einstellungen → Wissen & Werkzeuge → MCP-Server).' }
    const targets = serverRef?.trim() ? [this.findConfig(serverRef)].filter((x): x is McpServerConfig => !!x) : all
    if (!targets.length) {
      return { ok: false, output: `Unbekannter MCP-Server „${serverRef}“. Aktiv: ${all.map((s) => `${s.name} (${s.id})`).join(', ')}` }
    }
    const blocks: string[] = []
    for (const cfg of targets) {
      const r = await this.connect(cfg, defaultCwd)
      if ('error' in r) {
        blocks.push(`Server ${cfg.name} (${cfg.id}): FEHLER – ${r.error}`)
        continue
      }
      const head = `Server ${cfg.name} (server="${cfg.id}"${r.client.serverTitle ? `, ${r.client.serverTitle}` : ''}${cfg.readOnly ? ', readOnly' : ''}):`
      const tLines = r.tools.map((t) => {
        const props = t.inputSchema && typeof t.inputSchema === 'object' && t.inputSchema.properties && typeof t.inputSchema.properties === 'object'
          ? Object.keys(t.inputSchema.properties as Record<string, unknown>)
          : []
        const reqSet = new Set(Array.isArray(t.inputSchema?.required) ? (t.inputSchema.required as unknown[]).map(String) : [])
        const sig = props.length ? `(${props.map((p) => (reqSet.has(p) ? `${p}*` : p)).join(', ')})` : '()'
        const schema = t.inputSchema ? ` · Schema: ${JSON.stringify(t.inputSchema).slice(0, 320)}` : ''
        return `  - ${t.name}${sig}${t.description ? `: ${t.description.replace(/\s+/g, ' ').trim().slice(0, 180)}` : ''}${schema}`
      })
      const rLines = r.resources.slice(0, 20).map((x) => `  - [Ressource] ${x.uri}${x.name ? ` (${x.name})` : ''}`)
      blocks.push([head, ...(tLines.length ? tLines : ['  (keine Tools)']), ...rLines].join('\n'))
    }
    return { ok: true, output: blocks.join('\n\n') }
  }

  /** MCP-Tool aufrufen; fehlt server, wird der eindeutige Server gesucht, der diesen Toolnamen anbietet. */
  async call(
    defaultCwd: string,
    serverRef: string | undefined,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<McpCallResult> {
    const all = this.enabledConfigs()
    if (!all.length) return { ok: false, output: 'Keine MCP-Server aktiviert (Einstellungen → Wissen & Werkzeuge → MCP-Server).' }
    let target: ActiveServer | null = null
    if (serverRef?.trim()) {
      const cfg = this.findConfig(serverRef)
      if (!cfg) return { ok: false, output: `Unbekannter MCP-Server „${serverRef}“. Aktiv: ${all.map((s) => `${s.name} (${s.id})`).join(', ')}` }
      const r = await this.connect(cfg, defaultCwd)
      if ('error' in r) return { ok: false, output: `MCP-Server „${cfg.name}“ nicht erreichbar: ${r.error}` }
      target = r
    } else {
      const matches: ActiveServer[] = []
      for (const cfg of all) {
        const r = await this.connect(cfg, defaultCwd)
        if (!('error' in r) && r.tools.some((t) => t.name === toolName)) matches.push(r)
      }
      if (!matches.length) return { ok: false, output: `Kein aktiver MCP-Server bietet das Tool „${toolName}“ an (nutze action="list").` }
      if (matches.length > 1) {
        return { ok: false, output: `Mehrere MCP-Server bieten „${toolName}“ an (${matches.map((m) => m.cfg.id).join(', ')}) – gib server an.` }
      }
      target = matches[0]!
    }
    const timeoutMs = Math.max(5, target.cfg.timeoutSec ?? 30) * 1000
    return target.client.callTool(toolName, args, timeoutMs, signal)
  }

  async readResource(defaultCwd: string, serverRef: string | undefined, uri: string, signal?: AbortSignal): Promise<McpCallResult> {
    const all = this.enabledConfigs()
    if (!all.length) return { ok: false, output: 'Keine MCP-Server aktiviert.' }
    const cfg = serverRef?.trim() ? this.findConfig(serverRef) : all.length === 1 ? all[0] : undefined
    if (!cfg) return { ok: false, output: `Bitte server angeben (${all.map((s) => s.id).join(', ')}).` }
    const r = await this.connect(cfg, defaultCwd)
    if ('error' in r) return { ok: false, output: `MCP-Server „${cfg.name}“ nicht erreichbar: ${r.error}` }
    const timeoutMs = Math.max(5, cfg.timeoutSec ?? 30) * 1000
    return r.client.readResource(uri, timeoutMs, signal)
  }

  /** Einzelnen Server für die Einstellungs-Ansicht („Testen“) kurz prüfen und wieder schließen. */
  static async testServer(cfg: McpServerConfig, cwd = process.cwd()): Promise<McpServerStatus> {
    const client = new McpClient(cfg, cwd)
    try {
      const st = await client.start(Math.max(5, cfg.timeoutSec ?? 15) * 1000)
      if (!st.ok) return { id: cfg.id, name: cfg.name, ok: false, transport: cfg.transport, tools: [], resources: [], error: st.error }
      const [tools, resources] = await Promise.all([client.listTools(8000), client.listResources(5000)])
      return {
        id: cfg.id,
        name: cfg.name,
        ok: true,
        transport: cfg.transport,
        ...(client.serverTitle ? { serverInfo: client.serverTitle } : {}),
        tools,
        resources
      }
    } finally {
      await client.stop()
    }
  }
}

let shared: McpManager | null = null
export function sharedMcpManager(): McpManager {
  shared ??= new McpManager()
  return shared
}
export async function stopSharedMcp(): Promise<void> {
  if (shared) await shared.stopAll()
}
