// Welle 43: Verwaltung konfigurierter MCP-Server. Startet Server erst bei Bedarf (oder für die kurze Übersicht im runContext),
// hält Verbindungen über Runden hinweg offen, beendet inaktive stdio-Server nach Leerlauf und ändert NIE die statische Tool-Liste
// ALL_TOOLS (KV-Cache bleibt zu 100 % stabil).
import { McpClient, type McpCallResult, type McpResourceInfo, type McpServerConfig, type McpServerStatus, type McpToolInfo } from './client'

export const MCP_IDLE_MS = 10 * 60_000
const SUMMARY_MAX_CHARS = 1400
/** Welle 90: so lange wartet die Uebersicht vor einem Auftrag hoechstens auf alle Server zusammen (vorher bis zu 30 s je Server). */
export const MCP_SUMMARY_WAIT_MS = 3000
/** Welle 90: so lange merkt sich die Uebersicht einen Fehlschlag (kein neuer Versuch, keine Wartezeit). */
export const MCP_FAIL_MEMO_MS = 5 * 60_000
/** Welle 90: bis zu dieser Laenge steht ein Schema in einer Zeile, darueber eingerueckt (zeilenweise lesbar in der Auslagerungsdatei). */
const SCHEMA_ZEILE_MAX = 11_000
/** Welle 90 (Gegenprobe): bis zu dieser Laenge haengt das Schema an einer Fehlermeldung, darueber nur der Weg dorthin (kein Berg je Fehler). */
const SCHEMA_AM_FEHLER_MAX = 4000

/** Welle 90: ganzes Schema eines Werkzeugs als gueltiges JSON (nie abgeschnitten; ueber der Ausgabegrenze lagert die Registry es aus). */
export function schemaText(tool: McpToolInfo): string {
  if (!tool.inputSchema) return `Werkzeug „${tool.name}“ hat kein Schema (keine Parameter).`
  const kurz = JSON.stringify(tool.inputSchema)
  return `Schema von „${tool.name}“:\n${kurz.length <= SCHEMA_ZEILE_MAX ? kurz : JSON.stringify(tool.inputSchema, null, 1)}`
}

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
  // Welle 90: Clients, die gerade verbinden (stopOne kann einen haengenden Start sofort beenden statt sein Zeitlimit abzuwarten)
  private starting = new Map<string, McpClient>()
  // Welle 90: Fehlschlaege der Uebersicht je Server (Stand der Einstellungen, Ablauf, Wortlaut der Zeile)
  private fehl = new Map<string, { sig: string; bis: number; text: string }>()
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
      this.fehl.clear() // Gegenprobe: Ausschalten und wieder Einschalten versucht es sofort neu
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
    // Gegenprobe: ein ausgeschalteter oder entfernter Server verliert den gemerkten Fehlschlag (Aus- und Einschalten = sofort neuer Versuch)
    for (const id of [...this.fehl.keys()]) if (!nextMap.get(id)?.enabled) this.fehl.delete(id)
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
    await this.starting.get(id)?.stop()
    const r = await p
    if (!('error' in r)) await r.client.stop()
  }

  /** Welle 90: gilt fuer diesen Server noch ein gemerkter Fehlschlag (gleiche Einstellungen, noch nicht abgelaufen)? */
  private gemerkt(cfg: McpServerConfig, now: number): string | null {
    const f = this.fehl.get(cfg.id)
    if (!f) return null
    if (f.sig === cfgSig(cfg) && now < f.bis) return f.text
    this.fehl.delete(cfg.id)
    return null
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
      // Ein Start, auf den hier nur gewartet wurde, ist gescheitert oder wurde beendet: nicht gleich noch einen Prozess starten
      // (sonst bliebe nach stopAll einer zurueck, den niemand mehr beendet)
      if ('error' in r || r.client.alive) return r
      if (this.live.get(cfg.id) === existing) this.live.delete(cfg.id)
    }
    const job = (async (): Promise<ActiveServer | { error: string }> => {
      const client = new McpClient(cfg, defaultCwd)
      this.starting.set(cfg.id, client)
      try {
        const started = await client.start(Math.max(5, cfg.timeoutSec ?? 30) * 1000)
        if (!started.ok) return { error: started.error }
        const [tools, resources] = await Promise.all([client.listTools(), client.listResources()])
        this.ensureTimer()
        this.fehl.delete(cfg.id) // verbunden: ein gemerkter Fehlschlag gilt nicht mehr
        return { cfg, cwd: defaultCwd, client, tools, resources }
      } finally {
        if (this.starting.get(cfg.id) === client) this.starting.delete(cfg.id)
      }
    })()
    this.sigs.set(cfg.id, cfgSig(cfg))
    this.live.set(cfg.id, job)
    const done = await job
    if ('error' in done && this.live.get(cfg.id) === job) {
      this.live.delete(cfg.id)
      this.sigs.delete(cfg.id)
    }
    return done
  }

  /**
   * Kompakte Übersicht für den runContext (nie im Systemprompt -> KV-Cache bleibt stabil).
   * Welle 90: alle Server verbinden gleichzeitig, zusammen wartet die Übersicht höchstens waitMs. Wer bis dahin nicht da ist oder
   * scheitert, steht als „nicht erreichbar“ da und wird MCP_FAIL_MEMO_MS lang nicht neu versucht (gleicher Wortlaut -> die Übersicht
   * geht nicht erneut ans Modell). Ein später Start läuft im Hintergrund zu Ende; gelingt er, steht der Server beim nächsten Auftrag da.
   * Ein ausdrücklicher Aufruf des Modells (list/call mit server) versucht es immer sofort.
   */
  async promptSummary(defaultCwd: string, now = Date.now(), waitMs = MCP_SUMMARY_WAIT_MS): Promise<string> {
    const list = this.enabledConfigs()
    if (!list.length) return ''
    const lines: string[] = ['Verfügbare MCP-Server (Details/Parameter per `mcp` action="list", Aufruf per action="call"):']
    let wecker: ReturnType<typeof setTimeout> | undefined
    const zuSpaet = new Promise<null>((resolve) => { wecker = setTimeout(() => resolve(null), waitMs) })
    const merke = (cfg: McpServerConfig, text: string): { error: string } => {
      this.fehl.set(cfg.id, { sig: cfgSig(cfg), bis: now + MCP_FAIL_MEMO_MS, text })
      return { error: text }
    }
    const alle = await Promise.all(list.map(async (cfg): Promise<ActiveServer | { error: string }> => {
      const alt = this.gemerkt(cfg, now)
      if (alt !== null) return { error: alt }
      const r = await Promise.race([this.connect(cfg, defaultCwd).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) })), zuSpaet])
      // Gegenprobe: nach der Wartezeit ist offen, ob der Server tot ist oder nur langsam startet - die Zeile behauptet nicht "nicht erreichbar"
      if (r === null) return merke(cfg, `antwortet noch nicht (${Math.max(1, Math.round(waitMs / 1000))} s gewartet, startet vielleicht noch) – ein Aufruf mit server="${cfg.id}" wartet darauf`)
      return 'error' in r ? merke(cfg, `nicht erreichbar – ${r.error.slice(0, 120)}`) : r
    }))
    clearTimeout(wecker)
    for (const [i, cfg] of list.entries()) {
      const r = alle[i]!
      if ('error' in r) {
        lines.push(`- ${cfg.name} (${cfg.id}): ${r.error}`)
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

  /** Welle 90: Server, die für eine Suche ohne server-Angabe gefragt werden (gemerkte Fehlschläge nicht), gleichzeitig verbunden. */
  private async erreichbare(defaultCwd: string): Promise<{ da: ActiveServer[]; ausgelassen: string[] }> {
    const now = Date.now()
    const all = this.enabledConfigs()
    const fragen = all.filter((cfg) => this.gemerkt(cfg, now) === null)
    const da = (await Promise.all(fragen.map((cfg) => this.connect(cfg, defaultCwd)))).filter((r): r is ActiveServer => !('error' in r))
    return { da, ausgelassen: all.filter((cfg) => !fragen.includes(cfg)).map((cfg) => cfg.id) }
  }

  /** Welle 90: ganzes Schema EINES Werkzeugs (`mcp` action="list" mit tool, server wahlweise). */
  private async describeTool(defaultCwd: string, serverRef: string | undefined, toolName: string): Promise<{ ok: boolean; output: string }> {
    const all = this.enabledConfigs()
    let target: ActiveServer
    if (serverRef?.trim()) {
      const cfg = this.findConfig(serverRef)
      if (!cfg) return { ok: false, output: `Unbekannter MCP-Server „${serverRef}“. Aktiv: ${all.map((s) => `${s.name} (${s.id})`).join(', ')}` }
      const r = await this.connect(cfg, defaultCwd)
      if ('error' in r) return { ok: false, output: `MCP-Server „${cfg.name}“ nicht erreichbar: ${r.error}` }
      target = r
    } else {
      const { da, ausgelassen } = await this.erreichbare(defaultCwd)
      const matches = da.filter((r) => r.tools.some((t) => t.name === toolName))
      if (matches.length > 1) return { ok: false, output: `Mehrere MCP-Server bieten „${toolName}“ an (${matches.map((m) => m.cfg.id).join(', ')}) – gib server an.` }
      if (!matches.length) return { ok: false, output: `Kein aktiver MCP-Server bietet das Tool „${toolName}“ an (nutze action="list").${nichtGefragt(ausgelassen)}` }
      target = matches[0]!
    }
    const tool = target.tools.find((t) => t.name === toolName)
    if (!tool) return { ok: false, output: `Der MCP-Server „${target.cfg.id}“ hat kein Werkzeug „${toolName}“. Werkzeuge dieses Servers: ${target.tools.map((t) => t.name).join(', ') || '(keine)'}` }
    const desc = tool.description?.trim() ? `\n${tool.description.trim()}` : ''
    return { ok: true, output: `Server ${target.cfg.name} (server="${target.cfg.id}"${target.cfg.readOnly ? ', readOnly' : ''}), Werkzeug ${tool.name}:${desc}\n\n${schemaText(tool)}` }
  }

  /** Liste für `mcp` mit action="list": je Werkzeug eine Zeile ohne Schema (Welle 90); mit toolRef das ganze Schema dieses Werkzeugs. */
  async describeForTool(defaultCwd: string, serverRef?: string, toolRef?: string): Promise<{ ok: boolean; output: string }> {
    const all = this.enabledConfigs()
    if (!all.length) return { ok: false, output: 'Keine MCP-Server aktiviert (Einstellungen → Wissen & Werkzeuge → MCP-Server).' }
    if (toolRef?.trim()) return this.describeTool(defaultCwd, serverRef, toolRef.trim())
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
        // Welle 90: hoechstens 12 Parameter in der Zeile (der Rest steht im Schema)
        const sig = props.length ? `(${props.slice(0, 12).map((p) => (reqSet.has(p) ? `${p}*` : p)).join(', ')}${props.length > 12 ? `, +${props.length - 12}` : ''})` : '()'
        // Welle 90: kein Schema mehr in der Liste (vorher nach 320 Zeichen mitten im JSON abgeschnitten) - das ganze gibt es auf Abruf
        return `  - ${t.name}${sig}${t.description ? `: ${t.description.replace(/\s+/g, ' ').trim().slice(0, 180)}` : ''}`
      })
      const rLines = r.resources.slice(0, 20).map((x) => `  - [Ressource] ${x.uri}${x.name ? ` (${x.name})` : ''}`)
      blocks.push([head, ...(tLines.length ? tLines : ['  (keine Tools)']), ...rLines].join('\n'))
    }
    return { ok: true, output: `${blocks.join('\n\n')}\n\nGanzes Schema eines Werkzeugs: mcp action="list" mit server und tool.` }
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
      // Welle 90: gleichzeitig verbinden; ein Server mit gemerktem Fehlschlag haelt die Suche nicht auf
      const { da, ausgelassen } = await this.erreichbare(defaultCwd)
      const matches = da.filter((r) => r.tools.some((t) => t.name === toolName))
      if (!matches.length) return { ok: false, output: `Kein aktiver MCP-Server bietet das Tool „${toolName}“ an (nutze action="list").${nichtGefragt(ausgelassen)}` }
      if (matches.length > 1) {
        return { ok: false, output: `Mehrere MCP-Server bieten „${toolName}“ an (${matches.map((m) => m.cfg.id).join(', ')}) – gib server an.` }
      }
      target = matches[0]!
    }
    const timeoutMs = Math.max(5, target.cfg.timeoutSec ?? 30) * 1000
    const res = await target.client.callTool(toolName, args, timeoutMs, signal)
    if (res.ok || signal?.aborted) return res
    // Welle 90: gescheitert - das Schema dieses Werkzeugs steht gleich dabei (keine eigene Runde zum Nachschlagen)
    const tool = target.tools.find((t) => t.name === toolName)
    const schema = tool ? schemaText(tool) : ''
    const dazu = tool
      ? schema.length <= SCHEMA_AM_FEHLER_MAX ? schema : `Schema von „${toolName}“ (${schema.length} Zeichen): mcp action="list" server="${target.cfg.id}" tool="${toolName}"`
      : `Der MCP-Server „${target.cfg.id}“ hat kein Werkzeug „${toolName}“. Werkzeuge dieses Servers: ${target.tools.map((t) => t.name).join(', ') || '(keine)'}`
    return { ...res, output: `${res.output}\n\n${dazu}` }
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

const nichtGefragt = (ids: string[]): string => (ids.length ? ` Nicht gefragt, weil gerade nicht erreichbar: ${ids.join(', ')} (mit server versucht Forge es sofort neu).` : '')

let shared: McpManager | null = null
export function sharedMcpManager(): McpManager {
  shared ??= new McpManager()
  return shared
}
export async function stopSharedMcp(): Promise<void> {
  if (shared) await shared.stopAll()
}
