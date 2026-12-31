// Welle 33 B3: Sprachserver (LSP) je Projekt - clangd, typescript-language-server, pyright-langserver, sofern installiert.
// Start erst bei Bedarf (erste Datei der Sprache), Ende nach Leerlauf, beim Beenden von Forge oder wenn mehr als MAX_CLIENTS laufen.
// Fehlt ein Server oder startet er nicht: stiller Rueckfall (null) - Forge arbeitet wie ohne LSP (Syntaxpruefung, Wortsuche).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { delimiter, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fileUri, LspClient, type LspDiagnostic, type LspLocation, type LspSpawn, type LspTextEdit } from './client'
import { isWindows, pathStartsWith, windowsCmdExe } from '../platform'
import { compileDbNote, inGeneratedDb, lspProjectSetup, generateCompileDb, type LspProjectSetup } from './config'

export interface LspServerSpec {
  id: string
  label: string
  /** Programmnamen im PATH (erster gefundener gilt) */
  programs: string[]
  args: string[]
  exts: string[]
  languageId: (ext: string) => string
}

export const LSP_SERVERS: LspServerSpec[] = [
  {
    id: 'clangd', label: 'clangd', programs: ['clangd'], args: ['--background-index=false', '--log=error', '--clang-tidy=false'],
    exts: ['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx'], languageId: (e) => (e === '.c' ? 'c' : 'cpp')
  },
  {
    id: 'typescript', label: 'typescript-language-server', programs: ['typescript-language-server'], args: ['--stdio'],
    exts: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'],
    languageId: (e) => (e === '.tsx' ? 'typescriptreact' : e === '.jsx' ? 'javascriptreact' : /\.[mc]?ts$/.test(e) ? 'typescript' : 'javascript')
  },
  { id: 'pyright', label: 'pyright', programs: ['pyright-langserver'], args: ['--stdio'], exts: ['.py', '.pyi'], languageId: () => 'python' },
  // Welle 66: Erweiterte Sprachserver (starten erst bei Bedarf, wenn auf dem PC installiert; fehlen sie -> stiller Rueckfall)
  { id: 'rust', label: 'rust-analyzer', programs: ['rust-analyzer'], args: [], exts: ['.rs'], languageId: () => 'rust' },
  { id: 'go', label: 'gopls', programs: ['gopls'], args: ['serve'], exts: ['.go'], languageId: () => 'go' },
  { id: 'csharp', label: 'csharp-ls', programs: ['csharp-ls'], args: [], exts: ['.cs'], languageId: () => 'csharp' },
  { id: 'luau', label: 'luau-lsp', programs: ['luau-lsp'], args: ['lsp'], exts: ['.luau'], languageId: () => 'luau' },
  { id: 'lua', label: 'lua-language-server', programs: ['lua-language-server'], args: [], exts: ['.lua'], languageId: () => 'lua' },
  { id: 'glsl', label: 'glsl_analyzer', programs: ['glsl_analyzer'], args: [], exts: ['.glsl', '.vert', '.frag', '.comp', '.geom', '.tesc', '.tese'], languageId: () => 'glsl' },
  { id: 'css', label: 'vscode-css-language-server', programs: ['vscode-css-language-server'], args: ['--stdio'], exts: ['.css', '.scss', '.less'], languageId: (e) => e.slice(1) },
  { id: 'html', label: 'vscode-html-language-server', programs: ['vscode-html-language-server'], args: ['--stdio'], exts: ['.html', '.htm'], languageId: () => 'html' },
  { id: 'json', label: 'vscode-json-language-server', programs: ['vscode-json-language-server'], args: ['--stdio'], exts: ['.json', '.jsonc'], languageId: (e) => (e === '.jsonc' ? 'jsonc' : 'json') },
  { id: 'bash', label: 'bash-language-server', programs: ['bash-language-server'], args: ['start'], exts: ['.sh', '.bash', '.zsh'], languageId: () => 'shellscript' }
]

/** Zeitlimits (ms): Start inkl. initialize, Diagnosen nach einer Aenderung, Navigation, Leerlauf bis zum Beenden. */
export const LSP_START_MS = 15000
export const LSP_DIAG_MS = 4000
export const LSP_NAV_MS = 6000
export const LSP_IDLE_MS = 10 * 60_000
export const LSP_MAX_CLIENTS = 4
/** Hoechstens so viele Fehler an der Tool-Ausgabe (wie Welle 17: kurz). */
export const LSP_MAX_ERRORS = 3
const MAX_FILE_BYTES = 2 * 1024 * 1024
/**
 * Meldungen, die von der Umgebung abhaengen (fehlende Pakete/Header, kein venv/node_modules) statt vom Code: nicht an das Modell -
 * sonst jagt es Scheinfehlern nach. Echte fehlende Module meldet verify.
 */
const ENV_CODES = new Set(['pp_file_not_found', 'reportMissingImports', 'reportMissingModuleSource', '2307', '7016'])

/** Hat das Projekt selbst eine Compile-Datenbank? (Welle 34: sonst erzeugt Forge eine im Datenordner, siehe lsp/config.ts.) */
export function hasCompileDb(cwd: string): boolean {
  return ['compile_commands.json', 'compile_flags.txt', 'build/compile_commands.json'].some((f) => existsSync(join(cwd, f)))
}

/** Programm im PATH (Windows: .exe/.cmd/.bat). Kein Shell-Aufruf. */
export function whichProgram(name: string, env: NodeJS.ProcessEnv = process.env, win = isWindows()): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(win ? ';' : delimiter).filter(Boolean)
  const exts = win ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const d of dirs) {
    for (const e of exts) {
      const p = join(d, name + e)
      try {
        if (existsSync(p) && statSync(p).isFile()) return p
      } catch { /* weiter */ }
    }
  }
  return null
}

export function serverForFile(abs: string, servers: LspServerSpec[] = LSP_SERVERS): LspServerSpec | null {
  const e = extname(abs).toLowerCase()
  return servers.find((s) => s.exts.includes(e)) ?? null
}

export interface LspDiagResult { server: string; errors: LspDiagnostic[] }
export interface LspNavHit { file: string; line: number; text: string }
export interface LspRenameFile { abs: string; rel: string; edits: LspTextEdit[] }

/** Welle 89: Woran ein Fehler wiedererkannt wird - Code und erste Zeile der Meldung, nicht die Zeilennummer (Zeilen verschieben sich). */
export function lspSchluessel(d: Pick<LspDiagnostic, 'message' | 'code'>): string {
  return `${String(d.code ?? '')}|${d.message.split('\n')[0]}`
}

/**
 * Welle 89: Welche Zeilen des neuen Textes hat die Aenderung beruehrt (1-basiert, inklusiv)? Gleiche Zeilen vorn und hinten fallen weg.
 * vorher fehlt (neue Datei) = alles; nur geloescht = die Zeilen an der Naht; nichts geaendert = null.
 */
export function geaenderteZeilen(vorher: string | null | undefined, nachher: string): { from: number; to: number } | null {
  const zeilen = (t: string): string[] => {
    const l = t.replace(/\r\n/g, '\n').split('\n')
    if (l.length > 1 && l[l.length - 1] === '') l.pop()
    return l
  }
  const neu = zeilen(nachher)
  if (vorher === null || vorher === undefined) return { from: 1, to: Math.max(1, neu.length) }
  const alt = zeilen(vorher)
  let vorn = 0
  while (vorn < alt.length && vorn < neu.length && alt[vorn] === neu[vorn]) vorn++
  if (vorn === alt.length && vorn === neu.length) return null
  let hinten = 0
  while (hinten < alt.length - vorn && hinten < neu.length - vorn && alt[alt.length - 1 - hinten] === neu[neu.length - 1 - hinten]) hinten++
  const from = vorn + 1
  const to = neu.length - hinten
  // nur geloescht: die Zeile vor und nach der Naht
  return to >= from ? { from, to } : { from: Math.max(1, vorn), to: Math.max(1, Math.min(neu.length, vorn + 1)) }
}

/**
 * Kurztext fuer die Tool-Ausgabe: hoechstens LSP_MAX_ERRORS Fehler mit Datei:Zeile:Spalte. Leer = keine Fehler.
 * Welle 89 (wo): verlangt werden nur die Fehler in den gerade geaenderten Zeilen (bereich) - und, ist das Ergebnis der vorigen Diagnose dieser
 * Datei bekannt (vorher = Schluessel jener Fehler), die Fehler, die es dort noch nicht gab. Alle uebrigen werden nur gezaehlt, ohne Aufforderung.
 * Ohne wo: wie bisher alle Fehler.
 */
export function formatLspDiagnostics(rel: string, r: LspDiagResult | null, prefix: string, wo?: { bereich: { from: number; to: number } | null; vorher?: readonly string[] | null }): string {
  if (!r || !r.errors.length) return ''
  let neu = r.errors
  let alt = 0
  if (wo) {
    const b = wo.bereich
    const innen = (d: LspDiagnostic): boolean => !!b && d.range.start.line + 1 <= b.to && (d.range.end?.line ?? d.range.start.line) + 1 >= b.from
    const rest = new Map<string, number>()
    for (const k of wo.vorher ?? []) rest.set(k, (rest.get(k) ?? 0) + 1)
    neu = r.errors.filter((d) => {
      if (innen(d)) return true
      if (!wo.vorher) return false // erste Diagnose dieser Datei: ausserhalb der Aenderung laesst sich alt und neu nicht trennen
      const n = rest.get(lspSchluessel(d)) ?? 0
      if (n > 0) rest.set(lspSchluessel(d), n - 1)
      return n === 0
    })
    alt = r.errors.length - neu.length
  }
  const schon = wo?.vorher ? ' (schon vor ihr da)' : ''
  if (!neu.length) return `\n\n${prefix} (${r.server}): kein Fehler in deiner Änderung, ${alt} Fehler außerhalb${schon}.`
  const shown = neu.slice(0, LSP_MAX_ERRORS).map((d) => `${rel}:${d.range.start.line + 1}:${d.range.start.character + 1}: ${d.message.split('\n')[0].slice(0, 240)}`)
  const more = neu.length > LSP_MAX_ERRORS ? `\n… (+${neu.length - LSP_MAX_ERRORS} weitere)` : ''
  const aussen = alt ? `\n${alt} weitere${alt === 1 ? 'r' : ''} Fehler außerhalb deiner Änderung${schon}.` : ''
  return `\n\n${prefix} (${r.server}): ${neu.length} Fehler\n${shown.join('\n')}${more}\nBehebe das mit edit_file/multi_edit, bevor du weitermachst.${aussen}`
}

export class LspManager {
  private clients = new Map<string, Promise<LspClient | null>>()
  private failed = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  /** Welle 34: Einstellungen je laufendem Server (Schluessel wie clients) und letzter Kurztext je Server (Doktor). */
  private setups = new Map<string, LspProjectSetup>()
  private notes = new Map<string, string>()
  private dataDirFn: (() => string | null) | null

  constructor(private readonly opts: { servers?: LspServerSpec[]; which?: (name: string) => string | null; idleMs?: number; dataDir?: () => string | null } = {}) {
    this.dataDirFn = opts.dataDir ?? null
  }

  /** Welle 34: Forge-Datenordner fuer erzeugte Sprachserver-Konfiguration (<data>/lsp/<projekt-hash>/). */
  setDataDir(fn: () => string | null): void {
    this.dataDirFn = fn
  }

  private dataDir(): string | null {
    try { return this.dataDirFn?.() ?? null } catch { return null }
  }

  /** Welle 34: Einstellungen, die ein Server fuer dieses Projekt bekaeme (ohne ihn zu starten). */
  setupFor(cwd: string, serverId: string): LspProjectSetup {
    return lspProjectSetup(serverId, cwd, this.dataDir())
  }

  private get servers(): LspServerSpec[] {
    return this.opts.servers ?? LSP_SERVERS
  }

  /** Installierte Server (fuer Doktor/Einstellungen). */
  installed(): { id: string; label: string; path: string | null; note?: string }[] {
    const which = this.opts.which ?? ((n: string) => whichProgram(n))
    return this.servers.map((s) => {
      const note = this.notes.get(s.id)
      return { id: s.id, label: s.label, path: s.programs.map((p) => which(p)).find(Boolean) ?? null, ...(note ? { note } : {}) }
    })
  }

  /** Name des zustaendigen Servers fuer eine Datei, wenn installiert (sonst null). */
  serverName(abs: string): string | null {
    const s = serverForFile(abs, this.servers)
    if (!s) return null
    const which = this.opts.which ?? ((n: string) => whichProgram(n))
    return s.programs.some((p) => which(p)) ? s.label : null
  }

  private spawnSpec(s: LspServerSpec, extra: string[] = []): LspSpawn | null {
    const which = this.opts.which ?? ((n: string) => whichProgram(n))
    const path = s.programs.map((p) => which(p)).find(Boolean)
    if (!path) return null
    const args = [...s.args, ...extra]
    if (isWindows() && /\.(cmd|bat)$/i.test(path)) {
      return { command: path, args, shell: { file: windowsCmdExe(), args: ['/d', '/s', '/c', `"${[`"${path}"`, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' ')}"`] } }
    }
    return { command: path, args }
  }

  /** Startargumente, die ein Server fuer dieses Projekt bekaeme (Tests/Doktor). */
  spawnArgs(cwd: string, serverId: string): string[] | null {
    const spec = this.servers.find((s) => s.id === serverId)
    if (!spec) return null
    const setup = this.setupFor(cwd, serverId)
    return setup.usable ? this.spawnSpec(spec, setup.args)?.args ?? null : null
  }

  private async client(cwd: string, abs: string): Promise<{ c: LspClient; spec: LspServerSpec } | null> {
    const spec = serverForFile(abs, this.servers)
    if (!spec) return null
    const key = `${cwd}\u0000${spec.id}`
    if (this.failed.has(key)) return null
    let p = this.clients.get(key)
    if (p) {
      const c = await p
      if (c?.alive) return { c, spec }
      this.clients.delete(key)
    }
    const setup = lspProjectSetup(spec.id, cwd, this.dataDir())
    if (!setup.usable) return null // clangd ohne Datenbank und ohne Datenordner: wie ohne Server (spaeter erneut pruefen)
    const sp = this.spawnSpec(spec, setup.args)
    if (!sp) {
      this.failed.add(key)
      return null
    }
    await this.evict()
    this.setups.set(key, setup)
    if (setup.note) this.notes.set(spec.id, setup.note)
    const c = new LspClient(spec.label, sp, cwd, { initializationOptions: setup.initializationOptions, settings: setup.settings })
    p = c.start(LSP_START_MS).then((ok) => (ok ? c : null))
    this.clients.set(key, p)
    const ready = await p
    if (!ready) {
      this.clients.delete(key)
      this.setups.delete(key)
      this.failed.add(key) // nicht bei jedem Edit erneut versuchen (Neustart von Forge versucht es wieder)
      return null
    }
    this.ensureTimer()
    return { c: ready, spec }
  }

  private async evict(): Promise<void> {
    if (this.clients.size < LSP_MAX_CLIENTS) return
    let oldest: { key: string; c: LspClient } | null = null
    for (const [key, p] of this.clients) {
      const c = await p
      if (c && (!oldest || c.lastUsed < oldest.c.lastUsed)) oldest = { key, c }
    }
    if (oldest) {
      this.clients.delete(oldest.key)
      this.setups.delete(oldest.key)
      await oldest.c.stop()
    }
  }

  private ensureTimer(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.stopIdle(), 60_000)
    this.timer.unref?.()
  }

  /** Server beenden, die laenger als idleMs nicht gebraucht wurden. */
  async stopIdle(now = Date.now()): Promise<void> {
    const idle = this.opts.idleMs ?? LSP_IDLE_MS
    for (const [key, p] of [...this.clients]) {
      const c = await p
      if (!c || !c.alive || now - c.lastUsed > idle) {
        this.clients.delete(key)
        this.setups.delete(key)
        await c?.stop()
      }
    }
  }

  /** Alle Server eines Projekts (cwd) oder alle beenden. */
  async stopAll(cwd?: string): Promise<void> {
    for (const [key, p] of [...this.clients]) {
      if (cwd && !key.startsWith(`${cwd}\u0000`)) continue
      this.clients.delete(key)
      this.setups.delete(key)
      const c = await p
      await c?.stop()
    }
    if (!cwd) {
      this.failed.clear()
      if (this.timer) clearInterval(this.timer)
      this.timer = null
    }
  }

  running(): number {
    return this.clients.size
  }

  private readText(abs: string): string | null {
    try {
      if (statSync(abs).size > MAX_FILE_BYTES) return null
      return readFileSync(abs, 'utf8')
    } catch {
      return null
    }
  }

  /** Fehler (severity 1) einer Datei nach einer Aenderung; null = kein Server/keine Antwort in der Zeit. */
  async diagnostics(cwd: string, abs: string, timeoutMs = LSP_DIAG_MS): Promise<LspDiagResult | null> {
    const text = this.readText(abs)
    if (text === null) return null
    const cl = await this.client(cwd, abs)
    if (!cl) return null
    this.refreshGenerated(cwd, abs, cl.c, cl.spec)
    const d = await cl.c.diagnostics(abs, text, cl.spec.languageId(extname(abs).toLowerCase()), timeoutMs)
    if (!d) return null
    return { server: cl.spec.label, errors: d.filter((x) => (x.severity ?? 1) === 1 && !ENV_CODES.has(String(x.code ?? ''))) }
  }

  /**
   * Welle 34: neue C/C++-Datei bzw. neuer Ordner -> erzeugte compile_commands.json im Datenordner aktualisieren und clangd die
   * Befehle ohne Neustart melden (clangd-Erweiterung compilationDatabaseChanges ueber workspace/didChangeConfiguration).
   */
  private refreshGenerated(cwd: string, abs: string, c: LspClient, spec: LspServerSpec): void {
    const key = `${cwd}\u0000${spec.id}`
    const setup = this.setups.get(key)
    const g = setup?.generated
    if (!g || inGeneratedDb(g, abs)) return
    const dd = this.dataDir()
    if (!dd) return
    let fresh
    try { fresh = generateCompileDb(cwd, dd) } catch { return }
    const changes: Record<string, { workingDirectory: string; compilationCommand: string[] }> = {}
    for (const e of fresh.entries) changes[e.file] = { workingDirectory: e.directory, compilationCommand: e.arguments }
    c.changeConfiguration({ compilationDatabaseChanges: changes })
    const note = compileDbNote(fresh)
    this.setups.set(key, { ...setup, generated: fresh, note })
    this.notes.set(spec.id, note)
  }

  private async nav(kind: 'definition' | 'references', cwd: string, abs: string, line: number, character: number): Promise<{ server: string; hits: LspNavHit[] } | null> {
    const text = this.readText(abs)
    if (text === null) return null
    const cl = await this.client(cwd, abs)
    if (!cl) return null
    const lang = cl.spec.languageId(extname(abs).toLowerCase())
    const pos = { line: line - 1, character }
    const locs = kind === 'definition' ? await cl.c.definition(abs, text, lang, pos, LSP_NAV_MS) : await cl.c.references(abs, text, lang, pos, LSP_NAV_MS)
    if (!locs) return null
    return { server: cl.spec.label, hits: locationsToHits(cwd, locs) }
  }

  definition(cwd: string, abs: string, line: number, character: number): Promise<{ server: string; hits: LspNavHit[] } | null> {
    return this.nav('definition', cwd, abs, line, character)
  }

  references(cwd: string, abs: string, line: number, character: number): Promise<{ server: string; hits: LspNavHit[] } | null> {
    return this.nav('references', cwd, abs, line, character)
  }

  /** Welle 38: Projektweite Umbenennung (textDocument/rename). Synchronisiert vorab Kandidaten-Dateien derselben Sprache. */
  async rename(cwd: string, abs: string, line: number, character: number, newName: string, relatedAbsFiles: string[] = []): Promise<{ server: string; files: LspRenameFile[] } | null> {
    const text = this.readText(abs)
    if (text === null) return null
    const cl = await this.client(cwd, abs)
    if (!cl) return null
    this.refreshGenerated(cwd, abs, cl.c, cl.spec)
    for (const f of relatedAbsFiles.slice(0, 80)) {
      if (f === abs) continue
      const ext = extname(f).toLowerCase()
      if (!cl.spec.exts.includes(ext)) continue
      const ft = this.readText(f)
      if (ft !== null) cl.c.sync(fileUri(f), ft, cl.spec.languageId(ext))
    }
    const raw = await cl.c.rename(abs, text, cl.spec.languageId(extname(abs).toLowerCase()), { line: line - 1, character }, newName, LSP_NAV_MS)
    if (!raw) return null
    const root = resolve(cwd)
    const files: LspRenameFile[] = []
    for (const [uri, edits] of Object.entries(raw)) {
      if (!edits.length) continue
      let fAbs: string
      try { fAbs = fileURLToPath(uri) } catch { continue }
      if (!pathStartsWith(fAbs, root)) continue
      files.push({ abs: fAbs, rel: relative(cwd, fAbs).replace(/\\/g, '/'), edits })
    }
    files.sort((a, b) => a.rel.localeCompare(b.rel))
    return files.length ? { server: cl.spec.label, files } : null
  }
}

/** Wendet LSP-TextEdits (UTF-16-Offsets, 0-basierte Zeilen) auf einen Dateiinhalt an; null bei ueberlappenden Bereichen. */
export function applyLspTextEdits(text: string, edits: LspTextEdit[]): { text: string; count: number } | null {
  if (!edits.length) return { text, count: 0 }
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lf = text.replace(/\r\n/g, '\n')
  const lineStarts: number[] = [0]
  for (let i = 0; i < lf.length; i++) if (lf.charCodeAt(i) === 10) lineStarts.push(i + 1)
  const offsetOf = (line: number, character: number): number => {
    if (line <= 0) return Math.min(lineStarts.length > 1 ? lineStarts[1]! - 1 : lf.length, Math.max(0, character))
    if (line >= lineStarts.length) return lf.length
    const start = lineStarts[line]!
    const end = line + 1 < lineStarts.length ? lineStarts[line + 1]! - 1 : lf.length
    return Math.min(end, start + Math.max(0, character))
  }
  const spans = edits.map((e) => {
    const a = offsetOf(e.range.start.line, e.range.start.character)
    const b = offsetOf(e.range.end.line, e.range.end.character)
    return { from: Math.min(a, b), to: Math.max(a, b), newText: e.newText.replace(/\r\n/g, '\n') }
  })
  spans.sort((x, y) => y.from - x.from || y.to - x.to)
  for (let i = 1; i < spans.length; i++) {
    if (spans[i]!.to > spans[i - 1]!.from) return null
  }
  let cur = lf
  for (const s of spans) cur = cur.slice(0, s.from) + s.newText + cur.slice(s.to)
  return { text: eol === '\r\n' ? cur.replace(/\n/g, '\r\n') : cur, count: spans.length }
}

/** LSP-Orte -> Datei (relativ, /), Zeile (1-basiert), Zeilentext. Orte ausserhalb des Projekts behalten den absoluten Pfad. */
export function locationsToHits(cwd: string, locs: LspLocation[]): LspNavHit[] {
  const cache = new Map<string, string[] | null>()
  const out: LspNavHit[] = []
  for (const l of locs) {
    let abs: string
    try { abs = fileURLToPath(l.uri) } catch { continue }
    if (!cache.has(abs)) {
      try { cache.set(abs, readFileSync(abs, 'utf8').split('\n')) } catch { cache.set(abs, null) }
    }
    const rel = relative(cwd, abs)
    const file = (rel.startsWith('..') ? abs : rel).replace(/\\/g, '/')
    const line = l.range.start.line + 1
    out.push({ file, line, text: (cache.get(abs)?.[line - 1] ?? '').replace(/\r$/, '').trim() })
  }
  return out
}

/** Spalte (0-basiert) des Wortes name in der Zeile; -1 = nicht gefunden. */
export function symbolColumn(lineText: string, name: string): number {
  const re = new RegExp(`(?<![\\w$])${name.replace(/[$]/g, '\\$')}(?![\\w$])`)
  const m = re.exec(lineText)
  return m ? m.index : -1
}

let shared: LspManager | null = null
/** Ein Manager fuer die ganze App (main/runs.ts); Tests bauen eigene. */
export function sharedLspManager(): LspManager {
  shared ??= new LspManager()
  return shared
}
export async function stopSharedLsp(): Promise<void> {
  if (shared) await shared.stopAll()
}
