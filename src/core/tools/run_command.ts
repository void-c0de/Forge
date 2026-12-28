import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { isWindows, windowsCmdExe, windowsSystemTool } from '../platform'
import type { ToolDefinition, ToolContext } from '../types'
import { orte, resolveForWrite } from './paths'
import { MAX_OUTPUT_CHARS, RUN_COMMAND_MAX_CHARS, trimOutput, exceedsLimit, cleanOutput, spillOutputLog, logNote, UI_FULL_MAX_CHARS } from './output'
import { stepScope, type ShellUebergabe } from '../step-background'

export interface CommandResult {
  code: number | null
  timedOut: boolean
  output: string
  durationMs: number
}

const children = new Set<ChildProcess>()

export function killAllChildren(): void {
  for (const c of children) killTree(c)
}

/** Welle 14: Befehl, der unter Windows einen Prozess samt Kindern beendet (taskkill /t /f; Pruefung Welle 15: voller Pfad). */
export function windowsKillCommand(pid: number, env?: Record<string, string | undefined>): { file: string; args: string[] } {
  return { file: windowsSystemTool('taskkill', env), args: ['/pid', String(pid), '/t', '/f'] }
}

export function killTree(c: ChildProcess, platform: string = process.platform): void {
  if (c.pid == null) return
  if (platform === 'win32') {
    if (c.exitCode !== null) return
    try {
      const k = windowsKillCommand(c.pid)
      spawn(k.file, k.args, { stdio: 'ignore', windowsHide: true })
    } catch {
      /* ignore */
    }
  } else {
    // Linux/macOS: der Befehl laeuft in eigener Prozessgruppe (detached) -> ganze Gruppe beenden, sonst laufen
    // Enkel (npm -> node, make -> g++) weiter und halten die Ausgabe-Pipes offen (Timeout wuerde nie greifen).
    // Auch wenn die Shell selbst schon beendet ist ("server &"): die Gruppe lebt weiter und haelt die Pipes offen.
    try {
      process.kill(-c.pid, 'SIGKILL')
    } catch {
      if (c.exitCode !== null) return
      try {
        c.kill('SIGKILL')
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Shell unter Linux/macOS: bash als Login-Shell (-lc), damit PATH-Erweiterungen aus ~/.profile (cargo, pipx, ROCm ...)
 * auch gelten, wenn Forge aus dem Startmenue/AppImage kommt. Fehlt bash: /bin/sh -c. Windows: cmd.exe (unveraendert).
 */
export function posixShell(exists: (p: string) => boolean = existsSync): { file: string; args: (command: string) => string[]; name: string } {
  for (const b of ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash']) {
    if (exists(b)) return { file: b, args: (c) => ['-lc', c], name: 'bash' }
  }
  return { file: '/bin/sh', args: (c) => ['-c', c], name: 'sh' }
}

/**
 * Welle 38: Lokale Projekt-Werkzeuge (.venv/venv Scripts bzw. bin, node_modules/.bin) automatisch an den Anfang von PATH stellen
 * und VIRTUAL_ENV setzen. Gibt null zurueck, wenn im Ordner keine lokale Toolchain existiert (dann bleibt process.env unberuehrt).
 */
/** Welle 38b: Schalter agent.projectToolPath (Standard an). false = PATH bleibt wie im System (kein .venv/node_modules/.bin vorne). */
let projectToolPathOn = true
export function setProjectToolPath(on: boolean): void {
  projectToolPathOn = on
}

export function projectToolEnv(
  cwd: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  win = isWindows(),
  rootCwd?: string,
  exists: (p: string) => boolean = existsSync
): { env: NodeJS.ProcessEnv; bins: string[] } | null {
  if (!projectToolPathOn) return null
  const pJoin = win ? win32.join : posix.join
  const dirs = rootCwd && rootCwd !== cwd ? [cwd, rootCwd] : [cwd]
  const bins: string[] = []
  let venvRoot: string | null = null
  const venvBinSub = win ? 'Scripts' : 'bin'
  for (const d of dirs) {
    for (const v of ['.venv', 'venv']) {
      const vr = pJoin(d, v)
      const vb = pJoin(vr, venvBinSub)
      if (exists(vb)) {
        if (!venvRoot) venvRoot = vr
        if (!bins.includes(vb)) bins.push(vb)
      }
    }
    const nb = pJoin(d, 'node_modules', '.bin')
    if (exists(nb) && !bins.includes(nb)) bins.push(nb)
  }
  if (!bins.length) return null
  const out: NodeJS.ProcessEnv = { ...baseEnv }
  const sep = win ? ';' : ':'
  const pathKey = Object.keys(out).find((k) => k.toLowerCase() === 'path') ?? (win ? 'Path' : 'PATH')
  const cur = out[pathKey] ?? ''
  const curEntries = cur.split(sep).filter(Boolean)
  const norm = (p: string): string => (win ? p.toLowerCase() : p)
  const fresh = bins.filter((b) => norm(curEntries[0] ?? '') !== norm(b))
  if (fresh.length) out[pathKey] = [...fresh, ...(cur ? [cur] : [])].join(sep)
  if (venvRoot && !out.VIRTUAL_ENV) out.VIRTUAL_ENV = venvRoot
  return { env: out, bins: fresh }
}

/** env (Welle 14 Teil 3, Hooks): zusaetzliche Umgebungsvariablen fuer diesen Befehl (z. B. FORGE_FILE). */
export function runShell(command: string, cwd: string, timeoutSec: number, signal?: AbortSignal, env?: Record<string, string>, rootCwd?: string, onOutput?: (chunk: Buffer) => void): Promise<CommandResult> {
  const step = stepScope.getStore() // Welle 74: laeuft als Schritt eines Auftrags - laesst sich in den Hintergrund verschieben
  if (step?.moved) return Promise.resolve({ code: null, timedOut: false, output: '', durationMs: 0 }) // schon verschoben: nichts Weiteres starten
  return new Promise((resolvePromise) => {
    const t0 = Date.now()
    const isWin = isWindows()
    const sh = isWin ? null : posixShell()
    const baseEnv = env ? { ...process.env, ...env } : process.env
    const proj = projectToolEnv(cwd, baseEnv, isWin, rootCwd)
    const mergedEnv = proj ? proj.env : (env ? baseEnv : undefined)
    // Unter Linux/macOS startet bash -lc /etc/profile (kann /usr/bin vor PATH schieben) -> Projekt-Bins nach dem Profil vorn halten
    const posixCmd = !isWin && proj?.bins.length ? `export PATH="$FORGE_TOOLCHAIN_PATH:$PATH"; ${command}` : command
    const posixEnv = !isWin
      ? utf8Env(proj?.bins.length ? { ...(mergedEnv ?? process.env), FORGE_TOOLCHAIN_PATH: proj.bins.join(':') } : (mergedEnv ?? process.env))
      : undefined
    // Pruefung Welle 15: cmd.exe mit vollem Pfad - sonst startete Node eine cmd.exe aus dem Projektordner (cwd wird zuerst durchsucht)
    const child = isWin
      ? spawn(windowsCmdExe(), ['/d', '/s', '/c', `"${command}"`], {
          cwd,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          ...(mergedEnv ? { env: mergedEnv } : {})
        })
      : // detached = eigene Prozessgruppe (fuer killTree); LC_ALL/LANG nur setzen, wenn nichts gesetzt ist -> UTF-8-Ausgabe
        spawn(sh!.file, sh!.args(posixCmd), { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: posixEnv })
    children.add(child)
    const chunks: Buffer[] = []
    let total = 0
    const onData = (b: Buffer): void => {
      if (total < 4_000_000) {
        chunks.push(b)
        total += b.length
      }
      onOutput?.(b)
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeoutSec * 1000)
    const onAbort = (): void => killTree(child)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort() // Stopp kam, bevor der Befehl lief
    let done = false
    const loesen = (): void => {
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      children.delete(child)
      if (step?.abgeben === abgeben) step.abgeben = null
    }
    const abgeben = (): ShellUebergabe | null => {
      if (done || child.pid === undefined) return null
      loesen()
      child.stdout?.off('data', onData)
      child.stderr?.off('data', onData)
      const output = Buffer.concat(chunks).toString('utf8')
      resolvePromise({ code: null, timedOut: false, output, durationMs: Date.now() - t0 })
      return { command, child, output, startedAt: t0 }
    }
    if (step) step.abgeben = abgeben
    const finish = (code: number | null): void => {
      if (done) return
      loesen()
      resolvePromise({ code, timedOut, output: Buffer.concat(chunks).toString('utf8'), durationMs: Date.now() - t0 })
    }
    child.on('error', (e) => {
      chunks.push(Buffer.from('Startfehler: ' + e.message))
      finish(-1)
    })
    child.on('close', (code) => finish(code))
  })
}

/** Ohne Sprachumgebung (z. B. Start aus einem Dienst) liefern Werkzeuge ASCII/Latin-1 - dann C.UTF-8 vorgeben. */
export function utf8Env(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.LC_ALL || env.LC_CTYPE || env.LANG) return env
  return { ...env, LANG: 'C.UTF-8' }
}

/** Shell-Hinweis fuer Tool-Beschreibung und Systemprompt. */
export function shellLabel(): string {
  return isWindows() ? 'cmd.exe' : posixShell().name
}

/** maxChars: run_command selbst RUN_COMMAND_MAX_CHARS (Welle 27), verify/gestufte Pruefung weiter MAX_OUTPUT_CHARS. */
export function formatCommandResult(r: CommandResult, timeoutSec: number, ctx: ToolContext, maxChars: number = MAX_OUTPUT_CHARS): string {
  return commandOutput(r, timeoutSec, ctx, maxChars).text
}

/**
 * Welle 33 B2: wie formatCommandResult; ueber der Grenze liegt die volle Ausgabe zusaetzlich in .forge/tmp/<id>.log (Pfad + Hinweis
 * im Text fuer das Modell), full = ungekuerzte Ausgabe fuer die Oberflaeche (Tool-Karte/Terminal), nie fuer das Modell.
 */
export function commandOutput(r: CommandResult, timeoutSec: number, ctx: ToolContext, maxChars: number = MAX_OUTPUT_CHARS): { text: string; full?: string; log?: string } {
  const head = r.timedOut ? `TIMEOUT nach ${timeoutSec}s` : `exit ${r.code} in ${r.durationMs}ms`
  const trimmed = trimOutput(r.output, ctx.maxOutputLines, maxChars)
  if (ctx.spillLogs === false || !exceedsLimit(r.output, ctx.maxOutputLines, maxChars)) return { text: head + '\n' + trimmed }
  const clean = cleanOutput(r.output)
  const log = spillOutputLog(ctx.cwd, clean, 'befehl')
  const full = (head + '\n' + clean).slice(0, UI_FULL_MAX_CHARS)
  if (!log) return { text: head + '\n' + trimmed, full }
  // Hinweis zaehlt zur Grenze (Kontext waechst durch den Pfad nicht)
  const note = logNote(log, clean.split('\n').length)
  return { text: `${head}\n${trimOutput(r.output, ctx.maxOutputLines, Math.max(1000, maxChars - note.length - 1))}\n${note}`, full, log }
}

export const runCommandTool: ToolDefinition = {
  name: 'run_command',
  kind: 'exec',
  // Windows-Text unveraendert (gleiche Tool-Liste = KV-Cache bleibt gueltig); Linux/macOS nennen die echte Shell.
  description: isWindows() ? 'Fuehrt einen Shell-Befehl im Projekt aus (cmd.exe unter Windows). Ausgabe gekuerzt.' : `Fuehrt einen Shell-Befehl im Projekt aus (${posixShell().name} unter ${process.platform === 'darwin' ? 'macOS' : 'Linux'}). Ausgabe gekuerzt.`,
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string' },
      timeout_sec: { type: 'integer', description: 'Sekunden' },
      cwd: { type: 'string', description: 'Unterordner' }
    },
    required: ['command']
  },
  async run(args, ctx) {
    const command = String(args.command ?? '').trim()
    if (!command) return { ok: false, output: 'Leerer Befehl.' }
    const requested = Number(args.timeout_sec ?? ctx.commandTimeoutSec) || ctx.commandTimeoutSec
    const timeout = Math.min(ctx.commandTimeoutSec, Math.max(1, requested))
    const cwd = resolveForWrite(orte(ctx), args.cwd as string | undefined)
    const r = await runShell(command, cwd, timeout, ctx.signal, undefined, ctx.cwd, ctx.onOutput)
    const o = commandOutput(r, timeout, ctx, RUN_COMMAND_MAX_CHARS)
    return { ok: r.code === 0 && !r.timedOut, output: o.text, ...(o.full ? { full: o.full } : {}) }
  }
}
