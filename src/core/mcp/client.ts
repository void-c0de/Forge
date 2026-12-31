// Welle 43: Schlanker, vollständiger MCP-Client (Model Context Protocol, JSON-RPC 2.0) ohne externe Abhängigkeiten.
// Unterstützt beide Standard-Transporte:
// 1) stdio (lokale Prozesse wie npx/uvx/python/Binaries; versteht Newline-JSON laut MCP-Spezifikation UND Content-Length-Frames)
// 2) http (Streamable HTTP POST mit JSON- und text/event-stream-Antworten sowie Mcp-Session-Id).
import { isLocalUrl } from '../local-url'
import { spawn, type ChildProcess } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { isWindows, windowsCmdExe } from '../platform'
import type { McpTransport, McpServerConfig, McpToolInfo, McpResourceInfo, McpCallResult, McpServerStatus } from '../types'

export type { McpTransport, McpServerConfig, McpToolInfo, McpResourceInfo, McpCallResult, McpServerStatus }

type Pending = {
  resolve: (v: { ok: true; result: unknown } | { ok: false; code?: number; error: string }) => void
  timer: ReturnType<typeof setTimeout>
  onAbort?: () => void
  signal?: AbortSignal
}

const PROTOCOL_VERSION = '2024-11-05'
const STDERR_TAIL_MAX = 1500

export class McpClient {
  private proc: ChildProcess | null = null
  private buf = Buffer.alloc(0)
  private seq = 0
  private pending = new Map<number, Pending>()
  private useContentLength = false
  private stderrTail = ''
  private sessionId: string | null = null
  alive = false
  lastUsed = Date.now()
  serverTitle = ''

  constructor(
    readonly cfg: McpServerConfig,
    private readonly rootCwd: string
  ) {}

  async start(timeoutMs = 15_000): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.cfg.transport === 'http') {
      const url = (this.cfg.url ?? '').trim()
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Ungültige MCP-HTTP-URL (http:// oder https:// erwartet).' }
      if (!isLocalUrl(url)) return { ok: false, error: 'Nur lokale MCP-Server erlaubt (localhost, 127.0.0.1, Heimnetz) – Forge macht keine Cloud-Aufrufe.' }
      this.alive = true
    } else {
      const cmd = (this.cfg.command ?? '').trim()
      if (!cmd) return { ok: false, error: 'Kein Startbefehl (command) für den stdio-MCP-Server angegeben.' }
      const args = this.cfg.args ?? []
      const workdir = this.cfg.cwd?.trim() || this.rootCwd
      const env = this.cfg.env && Object.keys(this.cfg.env).length ? { ...process.env, ...this.cfg.env } : process.env
      try {
        const winShim = isWindows() && (/\.(cmd|bat)$/i.test(cmd) || /^(npx|npm|pnpm|yarn|uvx)$/i.test(cmd))
        const p = winShim
          ? spawn(
              windowsCmdExe(),
              ['/d', '/s', '/c', `"${[`"${cmd}"`, ...args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a))].join(' ')}"`],
              { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: true }
            )
          : spawn(cmd, args, { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
        this.proc = p
        this.alive = true
        p.on('error', (e) => {
          this.stderrTail = `${this.stderrTail}\n${e.message}`.trim().slice(-STDERR_TAIL_MAX)
          this.dead()
        })
        p.on('exit', () => this.dead())
        p.stdin?.on('error', () => this.dead())
        p.stdout?.on('data', (b: Buffer) => this.onStdout(b))
        p.stderr?.on('data', (b: Buffer) => {
          this.stderrTail = (this.stderrTail + b.toString('utf8')).slice(-STDERR_TAIL_MAX)
        })
      } catch (e) {
        this.dead()
        return { ok: false, error: `Start fehlgeschlagen: ${(e as Error).message}` }
      }
    }

    const init = await this.request(
      'initialize',
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { roots: { listChanged: false } },
        clientInfo: { name: 'Forge', version: '1.0.0' }
      },
      timeoutMs
    )
    if (!init.ok) {
      const detail = this.stderrTail.trim() ? ` (${this.stderrTail.trim().split('\n').slice(-3).join(' | ')})` : ''
      await this.stop()
      return { ok: false, error: `MCP-Initialisierung fehlgeschlagen: ${init.error}${detail}` }
    }
    const info = (init.result as { serverInfo?: { name?: string; version?: string } } | null)?.serverInfo
    if (info?.name) this.serverTitle = `${info.name}${info.version ? ` ${info.version}` : ''}`
    await this.notify('notifications/initialized', {})
    return { ok: true }
  }

  private dead(): void {
    if (!this.alive && !this.proc) return
    this.alive = false
    this.proc = null
    const tail = this.stderrTail.trim()
    const msg = tail ? `MCP-Server beendet: ${tail.split('\n').slice(-2).join(' | ')}` : 'MCP-Server wurde beendet.'
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      if (p.onAbort) p.signal?.removeEventListener('abort', p.onAbort)
      p.resolve({ ok: false, error: msg })
    }
    this.pending.clear()
  }

  private sendStdio(msg: Record<string, unknown>): void {
    if (!this.proc?.stdin || !this.alive) return
    const json = JSON.stringify({ jsonrpc: '2.0', ...msg })
    try {
      if (this.useContentLength) {
        const body = Buffer.from(json, 'utf8')
        this.proc.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]))
      } else {
        this.proc.stdin.write(json + '\n', 'utf8')
      }
    } catch {
      this.dead()
    }
  }

  private onStdout(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk])
    for (;;) {
      if (!this.buf.length) return
      // Entferne fuehrende Leerzeilen zwischen Nachrichten
      let lead = 0
      while (lead < this.buf.length && (this.buf[lead] === 10 || this.buf[lead] === 13)) lead++
      if (lead > 0) this.buf = this.buf.subarray(lead)
      if (!this.buf.length) return

      const head = this.buf.subarray(0, Math.min(32, this.buf.length)).toString('ascii')
      if (/^Content-Length:/i.test(head)) {
        this.useContentLength = true
        const sep = this.buf.indexOf('\r\n\r\n')
        if (sep < 0) return
        const hdr = this.buf.subarray(0, sep).toString('ascii')
        const m = /Content-Length:\s*(\d+)/i.exec(hdr)
        if (!m) { this.buf = this.buf.subarray(sep + 4); continue }
        const len = Number(m[1])
        if (this.buf.length < sep + 4 + len) return
        const body = this.buf.subarray(sep + 4, sep + 4 + len).toString('utf8')
        this.buf = this.buf.subarray(sep + 4 + len)
        this.dispatchRaw(body)
        continue
      }

      const nl = this.buf.indexOf(10) // '\n'
      if (nl < 0) return
      const line = this.buf.subarray(0, nl).toString('utf8').replace(/\r$/, '').trim()
      this.buf = this.buf.subarray(nl + 1)
      if (line.startsWith('{')) this.dispatchRaw(line)
    }
  }

  private dispatchRaw(raw: string): void {
    let msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code?: number; message?: string } }
    try { msg = JSON.parse(raw) } catch { return }
    this.handleMessage(msg)
  }

  private handleMessage(msg: { id?: number | string; method?: string; result?: unknown; error?: { code?: number; message?: string } }): void {
    if (msg.method && msg.id !== undefined) {
      // Server-Anfragen (ping, roots/list) direkt beantworten
      let result: unknown = {}
      if (msg.method === 'roots/list') {
        try {
          result = { roots: [{ uri: pathToFileURL(this.rootCwd).href, name: 'projekt' }] }
        } catch {
          result = { roots: [] }
        }
      }
      if (this.cfg.transport === 'stdio') this.sendStdio({ id: msg.id, result })
      return
    }
    const id = typeof msg.id === 'number' ? msg.id : Number(msg.id)
    if (Number.isFinite(id) && this.pending.has(id)) {
      const p = this.pending.get(id)!
      this.pending.delete(id)
      clearTimeout(p.timer)
      if (p.onAbort) p.signal?.removeEventListener('abort', p.onAbort)
      if (msg.error) {
        p.resolve({ ok: false, code: msg.error.code, error: msg.error.message || 'MCP-Fehler' })
      } else {
        p.resolve({ ok: true, result: msg.result ?? null })
      }
    }
  }

  async notify(method: string, params: unknown): Promise<void> {
    if (!this.alive) return
    if (this.cfg.transport === 'http') {
      try {
        await fetch(this.cfg.url!, {
          method: 'POST',
          headers: this.httpHeaders(),
          body: JSON.stringify({ jsonrpc: '2.0', method, params }),
          signal: AbortSignal.timeout(5000)
        })
      } catch { /* Benachrichtigung ist optional */ }
      return
    }
    this.sendStdio({ method, params })
  }

  private httpHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      ...(this.cfg.headers ?? {})
    }
  }

  async request(
    method: string,
    params: unknown,
    timeoutMs = 30_000,
    signal?: AbortSignal
  ): Promise<{ ok: true; result: unknown } | { ok: false; code?: number; error: string }> {
    if (!this.alive) return { ok: false, error: 'MCP-Server nicht verbunden.' }
    this.lastUsed = Date.now()
    const id = ++this.seq
    if (this.cfg.transport === 'http') return this.requestHttp(id, method, params, timeoutMs, signal)

    return new Promise((resolve) => {
      const onAbort = (): void => {
        this.pending.delete(id)
        clearTimeout(timer)
        this.sendStdio({ method: 'notifications/cancelled', params: { requestId: id, reason: 'aborted' } })
        resolve({ ok: false, error: 'Aufruf abgebrochen.' })
      }
      const timer = setTimeout(() => {
        this.pending.delete(id)
        signal?.removeEventListener('abort', onAbort)
        resolve({ ok: false, error: `Zeitlimit (${Math.round(timeoutMs / 1000)} s) bei MCP-${method}.` })
      }, timeoutMs)
      if (signal?.aborted) {
        clearTimeout(timer)
        resolve({ ok: false, error: 'Aufruf abgebrochen.' })
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, { resolve, timer, onAbort, signal })
      this.sendStdio({ id, method, params })
    })
  }

  private async requestHttp(
    id: number,
    method: string,
    params: unknown,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<{ ok: true; result: unknown } | { ok: false; code?: number; error: string }> {
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
    try {
      const res = await fetch(this.cfg.url!, {
        method: 'POST',
        headers: this.httpHeaders(),
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: sig
      })
      const sid = res.headers.get('mcp-session-id')
      if (sid) this.sessionId = sid
      if (!res.ok) {
        const txt = (await res.text().catch(() => '')).slice(0, 300)
        return { ok: false, code: res.status, error: `HTTP ${res.status}${txt ? `: ${txt}` : ''}` }
      }
      const ct = (res.headers.get('content-type') ?? '').toLowerCase()
      const raw = await res.text()
      if (ct.includes('text/event-stream')) {
        for (const line of raw.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue
          const data = line.slice(5).trim()
          if (!data.startsWith('{')) continue
          try {
            const msg = JSON.parse(data) as { id?: number | string; result?: unknown; error?: { code?: number; message?: string } }
            if (Number(msg.id) === id || msg.result !== undefined || msg.error !== undefined) {
              if (msg.error) return { ok: false, code: msg.error.code, error: msg.error.message || 'MCP-Fehler' }
              return { ok: true, result: msg.result ?? null }
            }
          } catch { /* naechste Zeile */ }
        }
        return { ok: false, error: 'Keine JSON-RPC-Antwort im MCP-SSE-Strom.' }
      }
      const msg = JSON.parse(raw) as { result?: unknown; error?: { code?: number; message?: string } }
      if (msg.error) return { ok: false, code: msg.error.code, error: msg.error.message || 'MCP-Fehler' }
      return { ok: true, result: msg.result ?? null }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  }

  async listTools(timeoutMs = 10_000): Promise<McpToolInfo[]> {
    const out: McpToolInfo[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page++) {
      const r = await this.request('tools/list', cursor ? { cursor } : {}, timeoutMs)
      if (!r.ok) break
      const data = (r.result ?? {}) as { tools?: unknown[]; nextCursor?: unknown }
      for (const raw of data.tools ?? []) {
        const t = raw as { name?: unknown; description?: unknown; inputSchema?: unknown }
        if (t && typeof t.name === 'string' && t.name.trim()) {
          out.push({
            name: t.name.trim(),
            ...(typeof t.description === 'string' ? { description: t.description } : {}),
            ...(t.inputSchema && typeof t.inputSchema === 'object' ? { inputSchema: t.inputSchema as Record<string, unknown> } : {})
          })
        }
      }
      if (typeof data.nextCursor === 'string' && data.nextCursor) cursor = data.nextCursor
      else break
    }
    return out
  }

  async listResources(timeoutMs = 8_000): Promise<McpResourceInfo[]> {
    const r = await this.request('resources/list', {}, timeoutMs)
    if (!r.ok) return []
    const data = (r.result ?? {}) as { resources?: unknown[] }
    const out: McpResourceInfo[] = []
    for (const raw of data.resources ?? []) {
      const x = raw as { uri?: unknown; name?: unknown; description?: unknown; mimeType?: unknown }
      if (x && typeof x.uri === 'string' && x.uri.trim()) {
        out.push({
          uri: x.uri.trim(),
          ...(typeof x.name === 'string' ? { name: x.name } : {}),
          ...(typeof x.description === 'string' ? { description: x.description } : {}),
          ...(typeof x.mimeType === 'string' ? { mimeType: x.mimeType } : {})
        })
      }
    }
    return out
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs = 30_000, signal?: AbortSignal): Promise<McpCallResult> {
    const r = await this.request('tools/call', { name, arguments: args }, timeoutMs, signal)
    if (!r.ok) return { ok: false, output: `MCP-Fehler (${this.cfg.name}/${name}): ${r.error}` }
    const res = (r.result ?? {}) as { content?: unknown[]; structuredContent?: unknown; isError?: boolean }
    const parts: string[] = []
    const images: NonNullable<McpCallResult['images']> = []
    for (const item of res.content ?? []) {
      const c = item as { type?: string; text?: string; mimeType?: string; data?: string; resource?: { uri?: string; text?: string } }
      if (!c || typeof c !== 'object') continue
      if (c.type === 'text' && typeof c.text === 'string') parts.push(c.text)
      else if (c.type === 'image') {
        parts.push(`[MCP-Bild: ${c.mimeType ?? 'image/*'}, ${Math.round(((c.data ?? '').length * 3) / 4)} Bytes]`)
        if (typeof c.data === 'string' && c.data && images.length < 12) images.push({ data: Buffer.from(c.data, 'base64'), name: `${this.cfg.name} · ${name}` }) // Welle 74: Bild fuer die Schritt-Zeile
      }
      else if (c.type === 'resource' && c.resource) {
        parts.push(typeof c.resource.text === 'string' ? `${c.resource.uri ?? 'resource'}:\n${c.resource.text}` : `[MCP-Ressource: ${c.resource.uri ?? ''}]`)
      } else parts.push(JSON.stringify(c))
    }
    if (!parts.length && res.structuredContent !== undefined) {
      parts.push(JSON.stringify(res.structuredContent, null, 2))
    }
    const text = parts.join('\n').trim() || '(leere MCP-Antwort)'
    return { ok: res.isError !== true, output: text, ...(images.length ? { images } : {}) }
  }

  async readResource(uri: string, timeoutMs = 15_000, signal?: AbortSignal): Promise<McpCallResult> {
    const r = await this.request('resources/read', { uri }, timeoutMs, signal)
    if (!r.ok) return { ok: false, output: `MCP-Ressource nicht lesbar (${uri}): ${r.error}` }
    const res = (r.result ?? {}) as { contents?: unknown[] }
    const parts: string[] = []
    for (const item of res.contents ?? []) {
      const c = item as { uri?: string; text?: string; blob?: string; mimeType?: string }
      if (typeof c?.text === 'string') parts.push(c.text)
      else if (typeof c?.blob === 'string') parts.push(`[Binärdaten ${c.mimeType ?? ''}, ${Math.round((c.blob.length * 3) / 4)} Bytes]`)
    }
    return { ok: true, output: parts.join('\n').trim() || '(leer)' }
  }

  async stop(): Promise<void> {
    const p = this.proc
    const sid = this.sessionId
    this.dead()
    if (this.cfg.transport === 'http' && sid && this.cfg.url) {
      try {
        await fetch(this.cfg.url, { method: 'DELETE', headers: { ...(this.cfg.headers ?? {}), 'Mcp-Session-Id': sid }, signal: AbortSignal.timeout(1500) })
      } catch { /* optional laut MCP-Spec */ }
    }
    if (p) {
      try { p.stdin?.end() } catch { /* ignore */ }
      if (p.exitCode === null) {
        await new Promise<void>((resolve) => {
          // nach dem Beenden kurz auf das Ende warten: unter Windows bleibt sonst der Arbeitsordner gesperrt
          let ende: ReturnType<typeof setTimeout> | undefined
          const t = setTimeout(() => { try { p.kill() } catch { /* schon beendet */ } ende = setTimeout(resolve, 1000) }, 250)
          p.once('exit', () => { clearTimeout(t); clearTimeout(ende); resolve() })
        })
      }
    }
  }
}
