// Welle 33 B3: schlanker LSP-Client (JSON-RPC ueber stdio, "Content-Length"-Rahmen). Nur das, was Forge braucht: initialize,
// didOpen/didChange, publishDiagnostics, definition, references, shutdown. Jede Anfrage hat ein Zeitlimit; stirbt der Server,
// liefern alle offenen Anfragen null (stiller Rueckfall - der Agent arbeitet ohne Sprachserver weiter).
import { spawn, type ChildProcess } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { settingsSection } from './config'

export interface LspPosition { line: number; character: number }
export interface LspRange { start: LspPosition; end: LspPosition }
export interface LspLocation { uri: string; range: LspRange }
export interface LspTextEdit { range: LspRange; newText: string }
export interface LspDiagnostic { range: LspRange; severity?: number; message: string; source?: string; code?: string | number }

export interface LspSpawn {
  command: string
  args: string[]
  /** Windows .cmd-Shims (npm) brauchen cmd.exe */
  shell?: { file: string; args: string[] }
}

type Pending = { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }

export function fileUri(abs: string): string {
  return pathToFileURL(abs).href
}

export class LspClient {
  private proc: ChildProcess | null = null
  private buf = Buffer.alloc(0)
  private seq = 0
  private pending = new Map<number, Pending>()
  private diags = new Map<string, { items: LspDiagnostic[]; seq: number }>()
  private diagSeq = 0
  private waiters: { uri: string; after: number; resolve: (d: LspDiagnostic[] | null) => void; timer: ReturnType<typeof setTimeout> }[] = []
  private versions = new Map<string, number>()
  alive = false
  lastUsed = Date.now()

  /** Welle 34: init = initializationOptions und Einstellungen (workspace/configuration, didChangeConfiguration) je Projekt. */
  constructor(
    readonly name: string,
    private readonly sp: LspSpawn,
    private readonly root: string,
    private init: { initializationOptions?: Record<string, unknown>; settings?: Record<string, unknown> } = {}
  ) {}

  /** Startet den Server und fuehrt initialize aus. false = Start/Initialisierung fehlgeschlagen (Zeitlimit, Programm fehlt). */
  async start(timeoutMs = 15000): Promise<boolean> {
    try {
      const p = this.sp.shell
        ? spawn(this.sp.shell.file, [...this.sp.shell.args], { cwd: this.root, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: true })
        : spawn(this.sp.command, this.sp.args, { cwd: this.root, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
      this.proc = p
      this.alive = true
      p.on('error', () => this.dead())
      p.on('exit', () => this.dead())
      p.stdin?.on('error', () => this.dead())
      p.stdout?.on('data', (b: Buffer) => this.onData(b))
    } catch {
      this.dead()
      return false
    }
    const root = fileUri(this.root)
    const init = await this.request('initialize', {
      processId: process.pid,
      rootUri: root,
      rootPath: this.root,
      workspaceFolders: [{ uri: root, name: 'projekt' }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: false, dynamicRegistration: false },
          publishDiagnostics: { relatedInformation: false },
          definition: { linkSupport: false },
          references: {},
          rename: { prepareSupport: false }
        },
        workspace: { workspaceFolders: true, workspaceEdit: { documentChanges: true }, configuration: !!this.init.settings, didChangeConfiguration: { dynamicRegistration: false } }
      },
      initializationOptions: this.init.initializationOptions ?? {}
    }, timeoutMs)
    if (!init) {
      this.stop()
      return false
    }
    this.notify('initialized', {})
    if (this.init.settings) this.notify('workspace/didChangeConfiguration', { settings: this.init.settings })
    return true
  }

  private dead(): void {
    if (!this.alive && !this.proc) return
    this.alive = false
    this.proc = null
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.resolve(null) }
    this.pending.clear()
    for (const w of this.waiters) { clearTimeout(w.timer); w.resolve(null) }
    this.waiters = []
  }

  private send(msg: object): void {
    if (!this.proc?.stdin || !this.alive) return
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }), 'utf8')
    try {
      this.proc.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]))
    } catch {
      this.dead()
    }
  }

  /** Welle 34: neue Einstellungen ohne Neustart (z. B. clangd compilationDatabaseChanges). */
  changeConfiguration(settings: Record<string, unknown>): void {
    this.notify('workspace/didChangeConfiguration', { settings })
  }

  notify(method: string, params: unknown): void {
    this.send({ method, params })
  }

  /** Anfrage mit Zeitlimit; null bei Zeitablauf, Fehlerantwort oder totem Server. */
  request(method: string, params: unknown, timeoutMs = 5000): Promise<unknown> {
    if (!this.alive) return Promise.resolve(null)
    this.lastUsed = Date.now()
    const id = ++this.seq
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve(null) }, timeoutMs)
      this.pending.set(id, { resolve, timer })
      this.send({ id, method, params })
    })
  }

  private onData(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk])
    for (;;) {
      const sep = this.buf.indexOf('\r\n\r\n')
      if (sep < 0) return
      const header = this.buf.subarray(0, sep).toString('ascii')
      const m = /Content-Length:\s*(\d+)/i.exec(header)
      if (!m) { this.buf = this.buf.subarray(sep + 4); continue }
      const len = Number(m[1])
      if (this.buf.length < sep + 4 + len) return
      const body = this.buf.subarray(sep + 4, sep + 4 + len).toString('utf8')
      this.buf = this.buf.subarray(sep + 4 + len)
      let msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown }
      try { msg = JSON.parse(body) } catch { continue }
      this.handle(msg)
    }
  }

  private handle(msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown }): void {
    if (msg.method && msg.id !== undefined) {
      // Anfrage des Servers (workspace/configuration, window/workDoneProgress/create ...): neutral beantworten
      const result = msg.method === 'workspace/configuration'
        ? ((msg.params as { items?: { section?: string }[] })?.items ?? []).map((it) => settingsSection(this.init.settings, it?.section))
        : null
      this.send({ id: msg.id, result })
      return
    }
    if (msg.method === 'textDocument/publishDiagnostics') {
      const p = msg.params as { uri: string; diagnostics: LspDiagnostic[] }
      const seq = ++this.diagSeq
      this.diags.set(p.uri, { items: p.diagnostics ?? [], seq })
      this.waiters = this.waiters.filter((w) => {
        if (w.uri !== p.uri || seq <= w.after) return true
        clearTimeout(w.timer)
        w.resolve(p.diagnostics ?? [])
        return false
      })
      return
    }
    if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!
      this.pending.delete(msg.id)
      clearTimeout(p.timer)
      p.resolve(msg.error ? null : (msg.result ?? null))
    }
  }

  /** Datei oeffnen bzw. neuen Inhalt melden und auf frische Diagnosen warten (null = keine in der Zeit). */
  async diagnostics(abs: string, text: string, languageId: string, timeoutMs = 4000): Promise<LspDiagnostic[] | null> {
    if (!this.alive) return null
    this.lastUsed = Date.now()
    const uri = fileUri(abs)
    const after = this.diagSeq
    const wait = new Promise<LspDiagnostic[] | null>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.resolve !== resolve)
        resolve(null)
      }, timeoutMs)
      this.waiters.push({ uri, after, resolve, timer })
    })
    this.sync(uri, text, languageId)
    return wait
  }

  /** Inhalt an den Server geben (didOpen beim ersten Mal, sonst didChange mit vollem Text). */
  sync(uri: string, text: string, languageId: string): void {
    const v = this.versions.get(uri)
    if (v === undefined) {
      this.versions.set(uri, 1)
      this.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text } })
    } else {
      this.versions.set(uri, v + 1)
      this.notify('textDocument/didChange', { textDocument: { uri, version: v + 1 }, contentChanges: [{ text }] })
    }
  }

  async definition(abs: string, text: string, languageId: string, pos: LspPosition, timeoutMs = 5000): Promise<LspLocation[] | null> {
    const uri = fileUri(abs)
    this.sync(uri, text, languageId)
    const r = await this.request('textDocument/definition', { textDocument: { uri }, position: pos }, timeoutMs)
    return normLocations(r)
  }

  async references(abs: string, text: string, languageId: string, pos: LspPosition, timeoutMs = 5000): Promise<LspLocation[] | null> {
    const uri = fileUri(abs)
    this.sync(uri, text, languageId)
    const r = await this.request('textDocument/references', { textDocument: { uri }, position: pos, context: { includeDeclaration: false } }, timeoutMs)
    return normLocations(r)
  }

  /** Welle 38: textDocument/rename -> WorkspaceEdit (uri -> TextEdit[]). null = nicht unterstuetzt/keine Antwort. */
  async rename(abs: string, text: string, languageId: string, pos: LspPosition, newName: string, timeoutMs = 6000): Promise<Record<string, LspTextEdit[]> | null> {
    const uri = fileUri(abs)
    this.sync(uri, text, languageId)
    const r = await this.request('textDocument/rename', { textDocument: { uri }, position: pos, newName }, timeoutMs)
    return normWorkspaceEdits(r)
  }

  /** Hoeflich beenden (shutdown/exit), kurz auf Prozessende warten (Windows-Ordnersperre), danach hart. */
  async stop(): Promise<void> {
    const p = this.proc
    if (!p) return
    if (this.alive) {
      await this.request('shutdown', null, 1500)
      this.notify('exit', null)
    }
    this.dead()
    if (p.exitCode === null) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => { try { p.kill() } catch { /* schon beendet */ } resolve() }, 300)
        t.unref?.()
        p.once('exit', () => { clearTimeout(t); resolve() })
      })
    }
  }
}

/** Location | Location[] | LocationLink[] -> Location[] */
export function normLocations(r: unknown): LspLocation[] | null {
  if (r === null || r === undefined) return null
  const arr = Array.isArray(r) ? r : [r]
  const out: LspLocation[] = []
  for (const x of arr as Record<string, unknown>[]) {
    if (x && typeof x.uri === 'string' && x.range) out.push({ uri: x.uri, range: x.range as LspRange })
    else if (x && typeof x.targetUri === 'string') out.push({ uri: x.targetUri, range: (x.targetSelectionRange ?? x.targetRange) as LspRange })
  }
  return out
}

/** WorkspaceEdit (changes | documentChanges) -> uri -> LspTextEdit[] */
export function normWorkspaceEdits(r: unknown): Record<string, LspTextEdit[]> | null {
  if (!r || typeof r !== 'object') return null
  const w = r as { changes?: Record<string, unknown>; documentChanges?: unknown[] }
  const out: Record<string, LspTextEdit[]> = {}
  const push = (uri: string, raw: unknown): void => {
    if (!uri || !Array.isArray(raw)) return
    const list = (out[uri] ??= [])
    for (const item of raw as Record<string, unknown>[]) {
      if (item && item.range && typeof item.newText === 'string') {
        list.push({ range: item.range as LspRange, newText: item.newText })
      }
    }
  }
  if (Array.isArray(w.documentChanges)) {
    for (const dc of w.documentChanges as Record<string, unknown>[]) {
      const td = dc?.textDocument as { uri?: unknown } | undefined
      if (td && typeof td.uri === 'string' && Array.isArray(dc.edits)) push(td.uri, dc.edits)
    }
  } else if (w.changes && typeof w.changes === 'object') {
    for (const [uri, edits] of Object.entries(w.changes)) push(uri, edits)
  }
  for (const k of Object.keys(out)) if (!out[k]!.length) delete out[k]
  return Object.keys(out).length ? out : null
}
