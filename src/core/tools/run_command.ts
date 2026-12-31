import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { posix, win32 } from 'node:path'
import { isWindows, windowsCmdExe, windowsSystemTool } from '../platform'
import type { BackgroundInfo, ToolDefinition, ToolContext } from '../types'
import { BACKGROUND_LIMIT_MAX_MIN } from '../types'
import { orte, resolveForWrite } from './paths'
import { MAX_OUTPUT_CHARS, RUN_COMMAND_MAX_CHARS, trimOutput, exceedsLimit, cleanOutput, spillOutputLog, logNote, UI_FULL_MAX_CHARS } from './output'
import type { KuerzArt } from '../werkzeug-zahlen'
import { stepScope, type ShellUebergabe } from '../step-background'
import { dekodiere, offenesEnde, pythonUmgebung, systemSeiten } from './ausgabe-kodierung'

export interface CommandResult {
  code: number | null
  timedOut: boolean
  output: string
  durationMs: number
  /** Welle 87: am Zeitlimit in den Hintergrund umgezogen (nur run_command im Auftrag) - der Befehl laeuft unter dieser Kennung weiter. */
  background?: BackgroundInfo
  /**
   * Welle 87: Die Shell war fertig, ein von ihr gestarteter Prozess hielt die Ausgabe offen. Kennung („bg2“) = er steht in der
   * Hintergrund-Liste; 'beendet' = es gab keine Liste (oder sie war voll), er wurde beendet; 'laeuft' = er liess sich nicht beenden (Windows).
   */
  rest?: string
}

/** Welle 87: so lange bleibt es nach dem Ende der Shell still, bis der Schritt endet (ein fremder Prozess haelt die Ausgabe offen). */
export const STILLE_NACH_ENDE_MS = 150
/** Welle 87: von einer sehr langen Ausgabe bleiben der Anfang und das Ende (dort steht die Fehlerliste), die Mitte faellt weg. */
export const AUSGABE_KOPF_BYTES = 1_000_000
export const AUSGABE_ENDE_BYTES = 3_000_000

/** Welle 87: Ausgabe sammeln - hoechstens AUSGABE_KOPF_BYTES vom Anfang und AUSGABE_ENDE_BYTES vom Ende. Darunter Byte fuer Byte wie bisher. */
function ausgabeSammler(): { dazu: (b: Buffer) => void; text: () => string } {
  const kopf: Buffer[] = []
  let kopfN = 0
  let ende: Buffer[] = []
  let ab = 0 // erster noch gueltiger Eintrag in ende
  let endeN = 0
  let weg = 0
  return {
    dazu(b) {
      if (kopfN < AUSGABE_KOPF_BYTES) {
        const n = Math.min(b.length, AUSGABE_KOPF_BYTES - kopfN)
        kopf.push(n === b.length ? b : b.subarray(0, n))
        kopfN += n
        if (n === b.length) return
        b = b.subarray(n)
      }
      ende.push(b)
      endeN += b.length
      while (ende.length - ab > 1 && endeN - ende[ab]!.length >= AUSGABE_ENDE_BYTES) {
        endeN -= ende[ab]!.length
        weg += ende[ab]!.length
        ab++
      }
      if (ab > 1024 && ab > ende.length / 2) { ende = ende.slice(ab); ab = 0 }
    },
    text() {
      let e = Buffer.concat(ende.slice(ab))
      let fehlt = weg
      if (e.length > AUSGABE_ENDE_BYTES) { fehlt += e.length - AUSGABE_ENDE_BYTES; e = e.subarray(e.length - AUSGABE_ENDE_BYTES) }
      // Welle 91: unter Windows je Zeile die passende Kodierung (ausgabe-kodierung.ts); gefragt wird der Rechner erst, wenn es kein UTF-8 ist
      const seiten = isUtf8(e) && kopf.every((b) => isUtf8(b)) ? null : systemSeiten()
      if (!fehlt) return dekodiere(Buffer.concat([...kopf, e]), seiten)
      // an den Schnittstellen kein halbes Zeichen stehen lassen (sonst gälte die ganze Zeile als alte Kodierung)
      let k = Buffer.concat(kopf)
      k = k.subarray(0, k.length - offenesEnde(k))
      let i = 0
      while (i < 3 && i < e.length && (e[i]! & 0xc0) === 0x80) i++
      return `${dekodiere(k, seiten)}\n[… ${fehlt.toLocaleString('de-DE')} Bytes Ausgabe ausgelassen …]\n${dekodiere(e.subarray(i), seiten)}`
    }
  }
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
/**
 * Welle 87: opt.limitInHintergrund (nur run_command) - am Zeitlimit wird der Befehl nicht beendet, sondern zieht in die Hintergrund-Liste
 * des Auftrags um (CommandResult.background). Geht das nicht (kein Auftrag, Liste voll, Stopp), bleibt es beim TIMEOUT mit Beenden.
 */
export function runShell(command: string, cwd: string, timeoutSec: number, signal?: AbortSignal, env?: Record<string, string>, rootCwd?: string, onOutput?: (chunk: Buffer) => void, opt?: { limitInHintergrund?: boolean }): Promise<CommandResult> {
  const step = stepScope.getStore() // Welle 74: laeuft als Schritt eines Auftrags - laesst sich in den Hintergrund verschieben
  if (step?.moved) return Promise.resolve({ code: null, timedOut: false, output: '', durationMs: 0 }) // schon verschoben: nichts Weiteres starten
  return new Promise((resolvePromise) => {
    const t0 = Date.now()
    const isWin = isWindows()
    const sh = isWin ? null : posixShell()
    const baseEnv = env ? { ...process.env, ...env } : process.env
    const proj = projectToolEnv(cwd, baseEnv, isWin, rootCwd)
    // Welle 91: unter Windows die UTF-8-Vorgabe für Python mitgeben, wenn der Benutzer nichts Eigenes gesetzt hat
    const winEnv = isWin ? pythonUmgebung(proj ? proj.env : baseEnv) : null
    const mergedEnv = winEnv && winEnv !== process.env ? winEnv : proj ? proj.env : (env ? baseEnv : undefined)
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
    const sammler = ausgabeSammler() // Welle 87: Anfang und Ende behalten (vorher nur die ersten 4 MB)
    // Welle 87: Die Shell ist fertig, aber jemand haelt die Ausgabe offen (z. B. „server &“) - nach STILLE_NACH_ENDE_MS ohne Ausgabe endet der Schritt
    let beendet = false
    let exitCode: number | null = null
    let stille: ReturnType<typeof setTimeout> | null = null
    let bloecke = 0
    const onData = (b: Buffer): void => {
      bloecke++
      sammler.dazu(b)
      onOutput?.(b)
      if (stille) { clearTimeout(stille); stille = setTimeout(stilleVorbei, STILLE_NACH_ENDE_MS) }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    let timedOut = false
    let done = false
    const abhaengen = (): void => {
      child.stdout?.off('data', onData)
      child.stderr?.off('data', onData)
    }
    /**
     * Die Stille ist abgelaufen. Hat Forge selbst kurz gestockt, liegt das Ende der Ausgabe vielleicht schon bereit und ist nur noch nicht
     * gelesen (Zeitgeber laufen vor dem Lesen). Deshalb erst eine Leserunde abwarten: kam dabei Ausgabe oder sind beide Leitungen zu Ende,
     * haelt sie niemand offen - dann endet der Befehl gleich regulaer ueber „close“, mit der ganzen Ausgabe.
     */
    const zuEnde = (s: typeof child.stdout): boolean => !s || s.readableEnded || s.destroyed
    function stilleVorbei(): void {
      if (done) return
      const vorher = bloecke
      setImmediate(() => {
        if (done || bloecke !== vorher) return // Ausgabe kam: onData hat die Stille neu gestartet
        if (zuEnde(child.stdout) && zuEnde(child.stderr)) { stille = setTimeout(stilleVorbei, STILLE_NACH_ENDE_MS); return }
        restAbgeben()
      })
    }
    /** Shell fertig, ein fremder Prozess haelt die Leitungen: in die Hintergrund-Liste (dort sichtbar und beendbar), sonst beenden. Nie unbeaufsichtigt lassen. */
    function restAbgeben(): void {
      if (done) return
      const output = sammler.text()
      const info = step && !signal?.aborted && child.pid !== undefined ? step.background.uebernimm({ command, child, output, startedAt: t0 }, 'rest') : null
      loesen()
      abhaengen()
      let rest = info?.id
      if (!rest) {
        killTree(child) // Linux/macOS: ganze Prozessgruppe. Windows: geht nicht mehr, wenn die Shell schon fertig ist
        child.stdout?.resume() // Leitungen leeren statt schliessen: der fremde Prozess bekommt keinen Schreibfehler
        child.stderr?.resume()
        rest = isWin ? 'laeuft' : 'beendet'
      }
      resolvePromise({ code: exitCode, timedOut: false, output, durationMs: Date.now() - t0, rest })
    }
    const timer = setTimeout(() => {
      if (done) return
      if (beendet) return restAbgeben() // die Shell ist laengst fertig, nur ein fremder Prozess schreibt noch
      // Welle 87: run_command zieht am Zeitlimit in den Hintergrund um, statt beendet zu werden (nicht nach einem Stopp)
      if (opt?.limitInHintergrund && step && !signal?.aborted && child.pid !== undefined) {
        const output = sammler.text()
        const info = step.background.uebernimm({ command, child, output, startedAt: t0 }, 'limit')
        if (info) {
          loesen()
          abhaengen()
          resolvePromise({ code: null, timedOut: false, output, durationMs: Date.now() - t0, background: info })
          return
        }
      }
      timedOut = true
      killTree(child)
    }, timeoutSec * 1000)
    const onAbort = (): void => killTree(child)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort() // Stopp kam, bevor der Befehl lief
    const loesen = (): void => {
      done = true
      clearTimeout(timer)
      if (stille) clearTimeout(stille)
      stille = null
      signal?.removeEventListener('abort', onAbort)
      children.delete(child)
      if (step?.abgeben === abgeben) step.abgeben = null
    }
    const abgeben = (): ShellUebergabe | null => {
      if (done || child.pid === undefined) return null
      loesen()
      abhaengen()
      const output = sammler.text()
      resolvePromise({ code: null, timedOut: false, output, durationMs: Date.now() - t0 })
      return { command, child, output, startedAt: t0 }
    }
    if (step) step.abgeben = abgeben
    const finish = (code: number | null): void => {
      if (done) return
      loesen()
      resolvePromise({ code, timedOut, output: sammler.text(), durationMs: Date.now() - t0 })
    }
    child.on('error', (e) => {
      sammler.dazu(Buffer.from('Startfehler: ' + e.message))
      finish(-1)
    })
    child.on('exit', (code) => {
      if (done) return
      beendet = true
      exitCode = code
      stille = setTimeout(stilleVorbei, STILLE_NACH_ENDE_MS)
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
  const rest = r.rest ? '\n' + restSatz(r.rest) : '' // Welle 87: fester Satz, immer ganz hinten
  // Welle 88: Kuerzungen nur zaehlen (ctx.zahlen fehlt = nichts) - gezaehlt wird die Fassung, die wirklich ans Modell geht
  const z = ctx.zahlen
  const erst: [KuerzArt, number][] = []
  const trimmed = trimOutput(r.output, ctx.maxOutputLines, maxChars, false, z && ((art, n) => { erst.push([art, n]) }))
  const zaehleErst = (): void => { for (const [art, n] of erst) z?.kuerzung(art, n) }
  if (ctx.spillLogs === false || !exceedsLimit(r.output, ctx.maxOutputLines, maxChars)) { zaehleErst(); return { text: head + '\n' + trimmed + rest } }
  const clean = cleanOutput(r.output)
  const log = spillOutputLog(ctx.cwd, clean, 'befehl')
  const full = (head + '\n' + clean).slice(0, UI_FULL_MAX_CHARS)
  if (!log) { zaehleErst(); return { text: head + '\n' + trimmed + rest, full } }
  z?.kuerzung('datei', 1)
  // Hinweis zaehlt zur Grenze (Kontext waechst durch den Pfad nicht)
  const note = logNote(log, clean.split('\n').length)
  return { text: `${head}\n${trimOutput(r.output, ctx.maxOutputLines, Math.max(1000, maxChars - note.length - 1), false, z && ((art, n) => z.kuerzung(art, n)))}\n${note}${rest}`, full, log }
}

/** Welle 87: fester Satz - die Shell war fertig, ein von ihr gestarteter Prozess hielt die Ausgabe offen (CommandResult.rest). */
export function restSatz(rest: string): string {
  if (rest === 'beendet') return '[Der Befehl ist zu Ende. Ein von ihm gestarteter Prozess hielt die Ausgabe offen und wurde beendet. Für Dauerläufer: run_background.]'
  if (rest === 'laeuft') return '[Der Befehl ist zu Ende. Ein von ihm gestarteter Prozess läuft noch und wurde nicht beendet.]'
  return `[Der Befehl ist zu Ende. Ein von ihm gestarteter Prozess läuft noch und wurde nicht beendet: Er steht als ${rest} in der Hintergrund-Liste (read_output id=${rest}, stop_process id=${rest}).]`
}

/** Welle 87: Ergebnis von run_command, wenn der Befehl am Zeitlimit in den Hintergrund umgezogen ist (fester Satz + bisherige Ausgabe). */
export function limitText(id: string, timeoutSec: number, output: string, maxLines: number): string {
  const bisher = output.trim() ? `\nBisherige Ausgabe:\n${trimOutput(output.trimEnd(), maxLines, RUN_COMMAND_MAX_CHARS)}` : ''
  return `Zeitlimit von ${timeoutSec}s erreicht – der Befehl läuft als ${id} im Hintergrund weiter (höchstens ${BACKGROUND_LIMIT_MAX_MIN} Minuten, er endet spätestens mit dem Auftrag). Das Ergebnis bekommst du von selbst, sobald er fertig ist. Starte ihn nicht noch einmal. Bei Bedarf read_output id=${id} (wait_sec wartet aufs Ende) bzw. stop_process id=${id}.${bisher}`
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
    const r = await runShell(command, cwd, timeout, ctx.signal, undefined, ctx.cwd, ctx.onOutput, { limitInHintergrund: true })
    // Welle 87: am Zeitlimit umgezogen - kein Fehler, der Befehl laeuft weiter (extra.background: die Schritt-Zeile zeigt seinen Stand)
    if (r.background) return { ok: true, output: limitText(r.background.id, timeout, r.output, ctx.maxOutputLines), extra: { background: r.background.id } }
    const o = commandOutput(r, timeout, ctx, RUN_COMMAND_MAX_CHARS)
    return { ok: r.code === 0 && !r.timedOut, output: o.text, ...(o.full ? { full: o.full } : {}) }
  }
}
