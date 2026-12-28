// Welle 18 Paket A: Datei „Im Editor öffnen“ (Einstellung ui.editorCommand, Standard "code"). Sicher gegen Shell-Injection:
// - Der Befehl wird selbst in Woerter zerlegt (Anfuehrungszeichen fuer Pfade mit Leerzeichen) und OHNE Shell gestartet
//   (spawn mit shell:false, Argumente als Liste) - ein Dateiname mit ; & | $( ) ` " bleibt EIN Argument.
// - Das Programm wird vorher selbst ueber PATH zu einem absoluten Pfad aufgeloest (nie ein nackter Name: Windows suchte sonst
//   zuerst im Projektordner). Windows-Skripte (.cmd/.bat) liefen nur ueber cmd.exe - die werden nicht gestartet; fuer
//   VS Code wird statt bin\code.cmd die Code.exe daneben genommen.
// - Die Datei ist immer ein absoluter Pfad im Projekt (beginnt nie mit "-", also nie eine Option fuer den Editor).
// - Rueckfall: Standardprogramm des Systems (shell.openPath) - aber nie fuer Programme/Skripte (.exe, .bat, .sh, .desktop ...),
//   die wuerden damit ausgefuehrt; dann zeigt Forge die Datei im Ordner.
// Bewusst OHNE Electron-Import (testbar); den IPC-Kanal verdrahtet chat-comfort.ts.
import { accessSync, constants, statSync } from 'node:fs'
import { extname, join, isAbsolute, win32 } from 'node:path'

export interface EditorEnv {
  platform: string
  env: Record<string, string | undefined>
  /** Datei vorhanden (Linux zusaetzlich: ausfuehrbar)? */
  isFile(p: string): boolean
}

export function realEditorEnv(platform: string = process.platform, env: Record<string, string | undefined> = process.env): EditorEnv {
  return {
    platform,
    env,
    isFile: (p) => {
      try {
        if (!statSync(p).isFile()) return false
        if (platform !== 'win32') accessSync(p, constants.X_OK)
        return true
      } catch {
        return false
      }
    }
  }
}

/** Befehl in Woerter zerlegen: Leerraum trennt, "..." (und '...' am Wortanfang) halten zusammen; Backslashes bleiben (Windows-Pfade). */
export function tokenizeCommand(cmd: string): string[] {
  const out: string[] = []
  let cur = ''
  let has = false
  let quote: '"' | "'" | null = null
  for (const ch of cmd.trim()) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
      continue
    }
    if (ch === '"' || (ch === "'" && !has)) { quote = ch; has = true; continue }
    if (/\s/.test(ch)) {
      if (has) { out.push(cur); cur = ''; has = false }
      continue
    }
    cur += ch
    has = true
  }
  if (has) out.push(cur)
  return out
}

export interface PlaceholderValues { file: string; line?: number; dir: string }

const PLACEHOLDER_RE = /\{(datei|file|zeile|line|ordner|dir|projekt)\}/gi

export function hasPlaceholders(tokens: readonly string[]): { file: boolean; any: boolean } {
  let file = false
  let any = false
  for (const t of tokens) {
    for (const m of t.matchAll(PLACEHOLDER_RE)) {
      any = true
      if (/^(datei|file)$/i.test(m[1])) file = true
    }
  }
  return { file, any }
}

/** {datei}/{file} = absoluter Pfad, {zeile}/{line} = Zeile (sonst 1), {ordner}/{dir}/{projekt} = Projektordner - nur Text, keine Shell. */
export function substitutePlaceholders(token: string, v: PlaceholderValues): string {
  return token.replace(PLACEHOLDER_RE, (_m, k: string) => {
    const key = k.toLowerCase()
    if (key === 'datei' || key === 'file') return v.file
    if (key === 'zeile' || key === 'line') return String(v.line && v.line > 0 ? Math.floor(v.line) : 1)
    return v.dir
  })
}

/** VS Code und Abkoemmlinge: Zeile ueber --goto datei:zeile. */
const VSCODE_LIKE = /^(code|code-insiders|codium|vscodium|cursor|code - insiders)(\.exe|\.cmd)?$/i
export function isVsCodeLike(program: string): boolean {
  const b = program.split(/[\\/]/).pop() ?? program
  return VSCODE_LIKE.test(b)
}

/** VS Code unter Windows: bin\code.cmd -> Code.exe im Ordner darueber (ohne cmd.exe startbar). */
const WIN_VSCODE_EXE: Record<string, string[]> = {
  'code.cmd': ['Code.exe'],
  'code-insiders.cmd': ['Code - Insiders.exe'],
  'codium.cmd': ['VSCodium.exe'],
  'cursor.cmd': ['Cursor.exe']
}

const WIN_SCRIPT = /\.(cmd|bat)$/i

export type ResolveResult = { ok: true; path: string } | { ok: false; reason: 'not-found' | 'script' | 'relative'; path?: string }

function winPathDirs(env: Record<string, string | undefined>): string[] {
  const raw = env['Path'] ?? env['PATH'] ?? env['path'] ?? ''
  return raw.split(';').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => d && win32.isAbsolute(d))
}
function posixPathDirs(env: Record<string, string | undefined>): string[] {
  return (env['PATH'] ?? '').split(':').filter((d) => d && d.startsWith('/'))
}

/** Bekannte Installationsorte, falls "code" nicht in PATH steht (Start aus dem Startmenue/Desktop mit knappem PATH). */
function knownLocations(name: string, e: EditorEnv): string[] {
  const n = name.toLowerCase().replace(/\.exe$/, '')
  if (n !== 'code') return []
  if (e.platform === 'win32') {
    const roots = [e.env['LOCALAPPDATA'] && win32.join(e.env['LOCALAPPDATA'], 'Programs'), e.env['ProgramFiles'] ?? e.env['PROGRAMFILES'], e.env['ProgramFiles(x86)'] ?? e.env['PROGRAMFILES(X86)']]
    return roots.filter((r): r is string => !!r).map((r) => win32.join(r, 'Microsoft VS Code', 'Code.exe'))
  }
  const home = e.env['HOME'] ?? ''
  return ['/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code', '/usr/share/code/bin/code', '/var/lib/flatpak/exports/bin/com.visualstudio.code', ...(home ? [`${home}/.local/share/flatpak/exports/bin/com.visualstudio.code`] : [])]
}

/** Windows: .cmd/.bat -> passende .exe (nur bekannte Editoren), sonst nicht startbar ohne Shell. */
function winFromScript(path: string, e: EditorEnv): ResolveResult {
  const exe = WIN_VSCODE_EXE[win32.basename(path).toLowerCase()]
  const dir = win32.dirname(path)
  if (exe && win32.basename(dir).toLowerCase() === 'bin') {
    for (const x of exe) {
      const cand = win32.join(win32.dirname(dir), x)
      if (e.isFile(cand)) return { ok: true, path: cand }
    }
  }
  return { ok: false, reason: 'script', path }
}

/** Programm zu einem absoluten Pfad aufloesen (eigene PATH-Suche, nie relativ zum Projektordner). */
export function resolveProgram(name: string, e: EditorEnv): ResolveResult {
  const win = e.platform === 'win32'
  const hasSep = win ? /[\\/]/.test(name) : name.includes('/')
  if (hasSep) {
    if (!(win ? win32.isAbsolute(name) : isAbsolute(name))) return { ok: false, reason: 'relative', path: name }
    if (win) {
      const cands = win32.extname(name) ? [name] : [name + '.exe', name]
      for (const c of cands) {
        if (!e.isFile(c)) continue
        return WIN_SCRIPT.test(c) ? winFromScript(c, e) : { ok: true, path: c }
      }
      return { ok: false, reason: 'not-found', path: name }
    }
    return e.isFile(name) ? { ok: true, path: name } : { ok: false, reason: 'not-found', path: name }
  }
  if (win) {
    const exts = win32.extname(name) ? [''] : ['.exe', '.com', '.cmd', '.bat']
    let script: string | null = null
    for (const d of winPathDirs(e.env)) {
      for (const x of exts) {
        const c = win32.join(d, name + x)
        if (!e.isFile(c)) continue
        if (WIN_SCRIPT.test(c)) {
          const r = winFromScript(c, e)
          if (r.ok) return r
          script = script ?? c
          continue
        }
        return { ok: true, path: c }
      }
    }
    for (const c of knownLocations(name, e)) if (e.isFile(c)) return { ok: true, path: c }
    return script ? { ok: false, reason: 'script', path: script } : { ok: false, reason: 'not-found' }
  }
  for (const d of posixPathDirs(e.env)) {
    const c = join(d, name)
    if (e.isFile(c)) return { ok: true, path: c }
  }
  for (const c of knownLocations(name, e)) if (e.isFile(c)) return { ok: true, path: c }
  return { ok: false, reason: 'not-found' }
}

export type EditorPlan =
  | { kind: 'spawn'; program: string; args: string[]; cwd: string; label: string }
  | { kind: 'system'; reason: string }

/**
 * Plan fuer „Im Editor öffnen“: Programm + Argumentliste (ohne Shell) bzw. Rueckfall auf das Standardprogramm mit Grund.
 * Ohne Platzhalter: VS Code bekommt --goto datei:zeile, andere Editoren die Datei als letztes Argument.
 */
export function planEditorLaunch(o: { command: string; file: string; line?: number; cwd: string }, e: EditorEnv): EditorPlan {
  const tokens = tokenizeCommand(o.command ?? '')
  if (!tokens.length) return { kind: 'system', reason: 'Kein Editor-Befehl eingestellt – Forge nutzt das Standardprogramm des Systems.' }
  const [prog, ...rest] = tokens
  const r = resolveProgram(prog, e)
  if (!r.ok) {
    const why = r.reason === 'script'
      ? `„${prog}“ ist ein Windows-Skript (.cmd/.bat) – Forge startet Editoren ohne Eingabeaufforderung. Bitte den Pfad zur .exe eintragen.`
      : r.reason === 'relative'
        ? `Editor-Befehl „${prog}“: bitte einen vollen Pfad oder nur den Programmnamen angeben.`
        : `Editor „${prog}“ nicht gefunden.`
    return { kind: 'system', reason: `${why} Mit dem Standardprogramm geöffnet. Ändern: Einstellungen → Allgemein → Dateien öffnen mit.` }
  }
  const v: PlaceholderValues = { file: o.file, line: o.line, dir: o.cwd }
  const ph = hasPlaceholders(rest)
  let args = rest.map((t) => substitutePlaceholders(t, v))
  if (!ph.file) {
    if (isVsCodeLike(r.path) && o.line && o.line > 0) args = [...args, '--goto', `${o.file}:${Math.floor(o.line)}`]
    else args = [...args, o.file]
  }
  return { kind: 'spawn', program: r.path, args, cwd: o.cwd, label: prog.split(/[\\/]/).pop() || prog }
}

/** Dateitypen, die das Standardprogramm AUSFUEHREN wuerde (Windows-Skripthost, Verknuepfungen, Starter) - nie per openPath. */
const RUNNABLE_EXTS = new Set([
  '.exe', '.com', '.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ws', '.msi', '.msc', '.msp',
  '.scr', '.lnk', '.url', '.hta', '.cpl', '.jar', '.reg', '.pif', '.appref-ms', '.application', '.gadget', '.scf', '.inf', '.sys', '.dll',
  '.desktop', '.sh', '.bash', '.zsh', '.run', '.appimage', '.bin', '.elf', '.out', '.command', '.app', '.deb', '.rpm', '.flatpakref'
])
export function isRunnableFile(path: string): boolean {
  const ext = extname(path).toLowerCase() || win32.extname(path).toLowerCase()
  return RUNNABLE_EXTS.has(ext)
}

/** Kindprozess-Umgebung: ELECTRON_RUN_AS_NODE wuerde Code.exe & Co. als nacktes Node starten. */
export function editorChildEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') out[k] = v
  return out
}

export interface SpawnLike {
  (program: string, args: string[], opts: { cwd: string; detached: boolean; stdio: 'ignore'; shell: false; windowsHide: boolean; env: Record<string, string> }): {
    once(ev: 'spawn' | 'error', fn: (e?: Error) => void): unknown
    unref(): void
  }
}

/** Editor starten (losgeloest, ohne Shell). ok=false mit Meldung, wenn das Programm nicht startet. */
export function launchEditor(plan: Extract<EditorPlan, { kind: 'spawn' }>, spawnFn: SpawnLike, env: Record<string, string | undefined> = process.env, timeoutMs = 4000): Promise<{ ok: boolean; message?: string }> {
  return new Promise((res) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (r: { ok: boolean; message?: string }): void => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      res(r)
    }
    try {
      const child = spawnFn(plan.program, plan.args, { cwd: plan.cwd, detached: true, stdio: 'ignore', shell: false, windowsHide: false, env: editorChildEnv(env) })
      child.once('spawn', () => { try { child.unref() } catch { /* egal */ } finish({ ok: true }) })
      child.once('error', (e) => finish({ ok: false, message: `Editor „${plan.label}“ startet nicht (${(e as NodeJS.ErrnoException | undefined)?.code ?? e?.message ?? 'Fehler'}).` }))
      // Sehr alte Node-Versionen kennen 'spawn' nicht: ohne Fehler binnen kurzer Zeit gilt der Start als gelungen
      timer = setTimeout(() => finish({ ok: true }), timeoutMs)
    } catch (e) {
      finish({ ok: false, message: `Editor „${plan.label}“ startet nicht (${(e as Error).message}).` })
    }
  })
}
