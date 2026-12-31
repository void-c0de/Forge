// Welle 14: Hintergrund-Befehle (Dev-Server, Watcher, lange Builds und Tests). run_background startet einen Befehl, ohne auf
// sein Ende zu warten; read_output liest die NEUE Ausgabe seit dem letzten Lesen (begrenzter Puffer, inkrementell);
// stop_process beendet ihn samt Kindprozessen (Windows: taskkill /t /f, Linux/macOS: eigene Prozessgruppe, SIGKILL an die Gruppe).
// Jeder Lauf hat eine eigene Liste (BackgroundRegistry); am Laufende beendet der Agent alle, beim Beenden von Forge
// killAllBackground() (main/runs.ts shutdownRuns).
import { spawn, type ChildProcess } from 'node:child_process'
import type { BackgroundApi, BackgroundInfo, BackgroundRead, ToolContext, ToolDefinition, ToolResult } from '../types'
import { BACKGROUND_BUFFER_CHARS, BACKGROUND_LIMIT_MAX_MIN, BACKGROUND_MAX_PROCS, BACKGROUND_MAX_WAIT_SEC, BACKGROUND_NACHRICHT_MS } from '../types'
import { isWindows, windowsCmdExe } from '../platform'
import { killTree, posixShell, projectToolEnv, utf8Env } from './run_command'
import { orte, resolveForWrite } from './paths'
import { trimOutput } from './output'
import { ausgabeLeser, pythonUmgebung } from './ausgabe-kodierung'

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
/** Ausgabe lesbar machen: Farbcodes weg, Fortschrittsbalken (\r) als neue Zeile. */
export function cleanChunk(text: string): string {
  return text.replace(ANSI_RE, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

interface Proc {
  info: BackgroundInfo
  child: ChildProcess
  buf: string
  base: number // absolute Position von buf[0] (alles davor ist verworfen)
  total: number // insgesamt geschriebene Zeichen
  readPos: number // absolute Position des naechsten Lesens
  wake: Set<() => void> // wartende read()-Aufrufe
  closed: Promise<void>
  /** Welle 74: verschobener Befehl ist fertig, das Modell weiss es noch nicht. */
  offen: boolean
  /** Welle 87: vom Auftragsende beendet - dazu kommt kein Hinweis mehr. */
  still?: boolean
  /** Welle 87: nach der Hoechstdauer im Hintergrund beendet (steht im Hinweis). */
  zuLang?: boolean
  /** Welle 87: Zeitgeber der Hoechstdauer (nur 'limit'). */
  frist?: ReturnType<typeof setTimeout>
}

/** Welle 74: Adresse eines Entwicklungsservers in der Ausgabe („Local: http://localhost:5173/“). */
export function serverUrl(text: string): string | undefined {
  const m = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{2,5}(?:\/[^\s"'<>)\]]*)?/i.exec(text)
  return m?.[0].replace(/0\.0\.0\.0|\[::1?\]/, 'localhost').replace(/[.,;:]+$/, '')
}

/** Alle lebenden Listen (Beenden von Forge). */
const REGISTRIES = new Set<BackgroundRegistry>()

/** Beim Beenden von Forge: alle Hintergrund-Prozesse aller Laeufe beenden. Rueckgabe: Zahl der beendeten Prozesse. */
export function killAllBackground(): number {
  let n = 0
  for (const r of REGISTRIES) n += r.stopAll().length
  return n
}

export interface BackgroundOptions {
  maxProcs?: number
  bufferChars?: number
  /** Nur Tests: Plattform fuer den Start (Shell) und das Beenden (taskkill bzw. Prozessgruppe). */
  platform?: string
  /** Welle 74: Start, erkannte Adresse, Ende (fuer den Reiter „Hintergrund“) und neue Ausgabe (nur, wenn jemand zusieht). */
  onChange?: (info: BackgroundInfo, was: 'start' | 'url' | 'ende') => void
  onOutput?: (id: string, text: string) => void
  /** Welle 87, nur Tests: Hoechstdauer eines am Zeitlimit umgezogenen Befehls (ms). */
  limitMaxMs?: number
}

export class BackgroundRegistry implements BackgroundApi {
  private procs = new Map<string, Proc>()
  private seq = 0
  private readonly maxProcs: number
  private readonly cap: number
  private readonly platform: string

  constructor(private readonly o: BackgroundOptions = {}) {
    this.maxProcs = o.maxProcs ?? BACKGROUND_MAX_PROCS
    this.cap = o.bufferChars ?? BACKGROUND_BUFFER_CHARS
    this.platform = o.platform ?? process.platform
    REGISTRIES.add(this)
  }

  start(command: string, cwd: string): BackgroundInfo {
    const running = [...this.procs.values()].filter((p) => p.info.running).length
    if (running >= this.maxProcs) {
      throw new Error(`Höchstens ${this.maxProcs} Hintergrund-Prozesse gleichzeitig – beende erst einen mit stop_process (laufend: ${this.runningIds().join(', ')}).`)
    }
    const win = isWindows(this.platform)
    const sh = win ? null : posixShell()
    const proj = projectToolEnv(cwd, process.env, win)
    // Welle 91: wie run_command - UTF-8-Vorgabe für Python, wenn der Benutzer nichts Eigenes gesetzt hat
    const winEnv = win ? pythonUmgebung(proj ? proj.env : process.env, true) : process.env
    const posixCmd = !win && proj?.bins.length ? `export PATH="$FORGE_TOOLCHAIN_PATH:$PATH"; ${command}` : command
    const child = win
      ? // Pruefung Welle 15: cmd.exe mit vollem Pfad (Node durchsucht unter Windows zuerst den Projektordner = cwd)
        spawn(windowsCmdExe(), ['/d', '/s', '/c', `"${command}"`], {
          cwd,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          ...(winEnv !== process.env ? { env: winEnv } : {})
        })
      : // eigene Prozessgruppe (detached), damit stop_process auch Enkel (npm -> node) beendet
        spawn(sh!.file, sh!.args(posixCmd), {
          cwd,
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: utf8Env(proj?.bins.length ? { ...proj.env, FORGE_TOOLCHAIN_PATH: proj.bins.join(':') } : (proj ? proj.env : process.env))
        })
    return this.beobachte(command, child)
  }

  /** Welle 74: einen schon laufenden Befehl uebernehmen (der Benutzer schiebt den Schritt in den Hintergrund). output = was er bisher schrieb. */
  adopt(o: { command: string; child: ChildProcess; output: string; startedAt: number }): BackgroundInfo {
    return this.beobachte(o.command, o.child, { output: o.output, startedAt: o.startedAt })
  }

  /**
   * Welle 87: einen run_command uebernehmen, ohne dass der Benutzer ihn verschoben hat. 'limit' = er lief am Zeitlimit noch (Ergebnis kommt
   * als Hinweis, Hoechstdauer BACKGROUND_LIMIT_MAX_MIN); 'rest' = die Shell ist fertig, ein von ihr gestarteter Prozess haelt die Ausgabe
   * offen. Beide zaehlen wie vom Modell gestartet (runEnded). null = die Liste ist voll - dann bleibt es beim bisherigen Beenden.
   */
  uebernimm(o: { command: string; child: ChildProcess; output: string; startedAt: number }, art: 'limit' | 'rest'): BackgroundInfo | null {
    if (this.runningIds().length >= this.maxProcs) return null
    return this.beobachte(o.command, o.child, { output: o.output, startedAt: o.startedAt }, art)
  }

  private beobachte(command: string, child: ChildProcess, vor?: { output: string; startedAt: number }, art?: 'limit' | 'rest'): BackgroundInfo {
    const id = `bg${++this.seq}`
    const info: BackgroundInfo = { id, command, pid: child.pid ?? null, startedAt: vor?.startedAt ?? Date.now(), running: true, exitCode: null, ...(art ? { uebernommen: art } : vor ? { moved: true } : {}) }
    let resolveClosed: () => void = () => undefined
    const p: Proc = { info, child, buf: '', base: 0, total: 0, readPos: 0, wake: new Set(), closed: new Promise<void>((r) => (resolveClosed = r)), offen: false }
    const poke = (): void => { for (const w of [...p.wake]) w() }
    const append = (text: string): void => {
      const t = cleanChunk(text)
      if (!t) return
      p.buf += t
      p.total += t.length
      if (p.buf.length > this.cap) {
        const cut = p.buf.length - this.cap
        p.buf = p.buf.slice(cut)
        p.base += cut
      }
      if (!info.url && info.running) {
        const url = serverUrl(p.buf.slice(-t.length - 200))
        if (url) { info.url = url; this.o.onChange?.({ ...info }, 'url') }
      }
      this.o.onOutput?.(id, t)
      poke()
    }
    // Welle 91: Bytes selbst lesen (je Leitung ein Leser: Zeichen über zwei Blöcke, unter Windows die passende Kodierung je Zeile)
    for (const leitung of [child.stdout, child.stderr]) {
      if (!leitung) continue
      const leser = ausgabeLeser()
      leitung.on('data', (d: Buffer | string) => append(typeof d === 'string' ? d : leser.lies(d)))
      leitung.on('end', () => append(leser.ende()))
    }
    child.on('exit', (code) => { if (info.exitCode === null) info.exitCode = code })
    let done = false
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      if (info.exitCode === null) info.exitCode = code
      info.running = false
      info.endedAt = Date.now()
      if (p.frist) clearTimeout(p.frist)
      p.offen = info.moved === true || (info.uebernommen === 'limit' && !p.still)
      resolveClosed()
      poke()
      if (this.procs.has(id)) this.o.onChange?.({ ...info }, 'ende')
    }
    child.on('error', (e) => { append(`Startfehler: ${e.message}\n`); finish(-1) })
    child.on('close', (code) => finish(code))
    this.procs.set(id, p)
    if (art === 'limit') {
      // einmaliger Zeitgeber je umgezogenem Befehl, haelt Forge nicht am Leben und endet mit dem Prozess; ein Entwicklungsserver (Adresse) laeuft weiter
      p.frist = setTimeout(() => { if (info.running && !info.url) { p.zuLang = true; this.beenden(p) } }, this.o.limitMaxMs ?? BACKGROUND_LIMIT_MAX_MIN * 60_000)
      p.frist.unref?.()
    }
    if (vor) {
      append(vor.output)
      p.readPos = p.total // das Bisherige steht schon im Ergebnis des Schritts
    }
    this.o.onChange?.({ ...info }, 'start')
    return { ...info }
  }

  /** Welle 74: ganze gepufferte Ausgabe zum Ansehen (das Modell liest unabhaengig davon weiter). */
  tail(id: string, maxChars = 40_000): string {
    const p = this.procs.get(id)
    return p ? p.buf.slice(-maxChars) : ''
  }

  /** Welle 74: verschobene Befehle, die fertig sind - je ein Hinweis fuer das Modell (hinten an den Verlauf), jeder genau einmal. */
  notesPending(): boolean { return [...this.procs.values()].some((p) => p.offen) }
  takeNotes(maxLines = 120): string[] {
    const out: string[] = []
    for (const p of this.procs.values()) {
      if (!p.offen) continue
      const dropped = Math.max(0, p.base - p.readPos)
      const r: BackgroundRead = { info: { ...p.info }, output: p.buf.slice(Math.max(0, Math.max(p.readPos, p.base) - p.base)), dropped }
      p.readPos = p.total
      p.offen = false
      out.push(`${HARNESS_BG_DONE} ${formatRead(r, { maxOutputLines: maxLines }, p.zuLang ? { head: `Nach ${BACKGROUND_LIMIT_MAX_MIN} Minuten im Hintergrund beendet (Höchstdauer).` } : {})}`)
    }
    return out
  }

  /**
   * Welle 74: Auftrag zu Ende - beendet, was nur fuer ihn da war. Entwicklungsserver und Verschobenes laufen weiter. Welle 87: gestoppt =
   * der Benutzer hat den Auftrag angehalten - dann endet auch, was Forge selbst aus einem run_command uebernommen hat (uebernommen), selbst
   * wenn es eine Adresse genannt hat: Nach „Stoppen“ laeuft kein Befehl weiter, den nicht der Benutzer in den Hintergrund gelegt hat.
   */
  runEnded(gestoppt = false): BackgroundInfo[] {
    const out: BackgroundInfo[] = []
    for (const p of this.procs.values()) {
      if (!p.info.running) continue
      if (p.info.uebernommen) p.still = true // der Auftrag, der auf das Ergebnis wartete, ist vorbei: kein Hinweis mehr
      if (!(gestoppt && p.info.uebernommen) && (p.info.moved || p.info.url)) continue
      out.push({ ...p.info })
      this.beenden(p)
    }
    return out
  }

  private beenden(p: Proc): void {
    p.info.killed = true
    killTree(p.child, this.platform)
    // Welle 87: Bei 'rest' ist die Shell schon fertig. Laesst sich der fremde Prozess nicht beenden (eigene Sitzung; Windows: der Baum der
    // fertigen cmd.exe ist nicht mehr zu finden), hielte er den Eintrag fuer immer als „laeuft“ fest und belegte einen der Plaetze. Deshalb
    // die Leitungen schliessen: der Eintrag endet, und schreibt der Prozess noch einmal, bekommt er einen Schreibfehler.
    if (p.info.uebernommen === 'rest') { p.child.stdout?.destroy(); p.child.stderr?.destroy() }
  }

  private runningIds(): string[] {
    return [...this.procs.values()].filter((p) => p.info.running).map((p) => p.info.id)
  }

  private get(id: string): Proc {
    const p = this.procs.get(String(id).trim())
    if (!p) {
      const known = [...this.procs.keys()]
      throw new Error(`Unbekannter Hintergrund-Prozess „${id}“.${known.length ? ` Bekannt: ${known.join(', ')}.` : ' In diesem Auftrag wurde noch keiner gestartet (run_background).'}`)
    }
    return p
  }

  async read(id: string, o: { waitSec?: number; waitFor?: string; signal?: AbortSignal; wartet?: () => boolean } = {}): Promise<BackgroundRead> {
    const p = this.get(id)
    const waitFor = (o.waitFor ?? '').trim().toLowerCase()
    const waitMs = Math.max(0, Math.min(BACKGROUND_MAX_WAIT_SEC, Number(o.waitSec) || 0)) * 1000
    const fresh = (): string => p.buf.slice(Math.max(0, Math.max(p.readPos, p.base) - p.base))
    const satisfied = (): boolean => !p.info.running || (!!waitFor && fresh().toLowerCase().includes(waitFor))
    // Welle 87: wartet eine Nachricht des Benutzers, endet das Warten (sofort bzw. beim naechsten Nachsehen) - sie kommt vor der naechsten Runde hinein
    let nachricht = false
    if (waitMs > 0 && !satisfied() && !o.signal?.aborted && o.wartet?.()) nachricht = true
    if (waitMs > 0 && !satisfied() && !o.signal?.aborted && !nachricht) {
      await new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | null = null
        // nur waehrend dieses Wartens und nur, wenn es die Abfrage gibt - kein Zeitgeber im Leerlauf
        const schau = o.wartet ? setInterval(() => { if (o.wartet!()) { nachricht = !satisfied(); end() } }, BACKGROUND_NACHRICHT_MS) : null
        const end = (): void => {
          if (timer) clearTimeout(timer)
          if (schau) clearInterval(schau)
          p.wake.delete(check)
          o.signal?.removeEventListener('abort', end)
          resolve()
        }
        const check = (): void => { if (satisfied()) end() }
        timer = setTimeout(end, waitMs)
        p.wake.add(check)
        o.signal?.addEventListener('abort', end, { once: true })
      })
    }
    const dropped = Math.max(0, p.base - p.readPos)
    const output = fresh()
    p.readPos = p.total
    if (!p.info.running) p.offen = false // das Modell liest das Ende gerade selbst
    const r: BackgroundRead = { info: { ...p.info }, output, dropped }
    if (waitFor) r.matched = output.toLowerCase().includes(waitFor)
    if (nachricht) r.nachricht = true
    return r
  }

  /** Welle 74: warten, bis der Prozess zu Ende ist (oder signal abbricht). */
  async ende(id: string, signal?: AbortSignal): Promise<void> {
    const p = this.procs.get(id)
    if (!p?.info.running || signal?.aborted) return
    await Promise.race([p.closed, new Promise<void>((r) => signal?.addEventListener('abort', () => r(), { once: true }))])
  }

  async stop(id: string): Promise<BackgroundRead> {
    const p = this.get(id)
    if (p.info.running) {
      this.beenden(p)
      // Pipes schliessen sich mit dem Ende der Prozessgruppe; hoechstens 5 s warten
      await Promise.race([p.closed, new Promise((r) => setTimeout(r, 5000))])
    }
    return this.read(id)
  }

  list(): BackgroundInfo[] {
    return [...this.procs.values()].map((p) => ({ ...p.info }))
  }

  /** Alle laufenden Prozesse beenden (Laufende, Abbruch, Beenden von Forge). Rueckgabe: die beendeten. */
  stopAll(): BackgroundInfo[] {
    const out: BackgroundInfo[] = []
    for (const p of this.procs.values()) {
      if (!p.info.running) continue
      out.push({ ...p.info })
      this.beenden(p)
    }
    return out
  }

  /** Liste nicht mehr benoetigt (Lauf vorbei): alles beenden und aus der globalen Liste nehmen. */
  dispose(): BackgroundInfo[] {
    const stopped = this.stopAll()
    REGISTRIES.delete(this)
    return stopped
  }
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------
/** Welle 74: Anfang des Hinweises, dass ein verschobener Befehl fertig ist. */
export const HARNESS_BG_DONE = '[Harness] Im Hintergrund fertig:'
/** Welle 87: fester Satz, wenn read_output/run_background nicht zu Ende gewartet haben. */
export const WARTEN_BEENDET = 'Warten beendet: Eine Nachricht des Benutzers wartet.'
const NOT_AVAILABLE = 'Hintergrund-Prozesse sind hier nicht verfügbar.'
const fmtSec = (ms: number): string => `${(ms / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} s`
const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v)).trim()
function waitSecOf(v: unknown, fallback: number): number {
  const n = Number(v)
  return Math.max(0, Math.min(BACKGROUND_MAX_WAIT_SEC, Number.isFinite(n) && v !== undefined && v !== null && v !== '' ? n : fallback))
}

/** Zustand eines Prozesses als eine Zeile. */
export function statusLine(info: BackgroundInfo, now = Date.now()): string {
  if (info.running) return `läuft seit ${fmtSec(now - info.startedAt)}`
  const dur = fmtSec((info.endedAt ?? now) - info.startedAt)
  return info.exitCode === null ? `beendet (abgebrochen) nach ${dur}` : `beendet mit exit ${info.exitCode} nach ${dur}`
}

/** Tool-Ausgabe zu einem Leseergebnis. */
export function formatRead(r: BackgroundRead, ctx: Pick<ToolContext, 'maxOutputLines'>, o: { head?: string; waitFor?: string; waitedSec?: number } = {}): string {
  const lines: string[] = []
  if (o.head) lines.push(o.head)
  lines.push(`${r.info.id} (${r.info.command}): ${statusLine(r.info)}`)
  if (o.waitFor) lines.push(r.matched ? `„${o.waitFor}“ in der Ausgabe gefunden.` : `„${o.waitFor}“ noch nicht in der Ausgabe${o.waitedSec ? ` (${o.waitedSec} s gewartet)` : ''}.`)
  if (r.dropped > 0) lines.push(`[… ${r.dropped.toLocaleString('de-DE')} Zeichen ältere Ausgabe verworfen (Puffer voll) …]`)
  lines.push(r.output.trim() ? `Neue Ausgabe:\n${trimOutput(r.output.replace(/\n+$/, ''), ctx.maxOutputLines)}` : '(keine neue Ausgabe)')
  if (r.nachricht) lines.push(WARTEN_BEENDET) // Welle 87: ganz hinten
  return lines.join('\n')
}

const ok = (r: BackgroundRead): boolean => r.info.running || r.info.exitCode === 0

export const runBackgroundTool: ToolDefinition = {
  name: 'run_background',
  kind: 'exec',
  description: 'Startet einen Befehl im Hintergrund (Dev-Server, Watcher, lange Builds). Liefert id (bg1 …) und erste Ausgabe; weiter mit read_output, beenden mit stop_process. Dev-Server laufen danach weiter.',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string' },
      cwd: { type: 'string', description: 'Unterordner' },
      wait_sec: { type: 'integer', description: 'auf erste Ausgabe warten (Standard 3, max. 120)' },
      wait_for: { type: 'string', description: 'z. B. "listening"' }
    },
    required: ['command']
  },
  async run(args, ctx): Promise<ToolResult> {
    if (!ctx.background) return { ok: false, output: `run_background: ${NOT_AVAILABLE}` }
    const command = str(args.command)
    if (!command) return { ok: false, output: 'Leerer Befehl.' }
    const cwd = resolveForWrite(orte(ctx), args.cwd as string | undefined)
    let info: BackgroundInfo
    try {
      info = ctx.background.start(command, cwd)
    } catch (e) {
      return { ok: false, output: `run_background: ${(e as Error).message}` }
    }
    const waitFor = str(args.wait_for)
    const waitSec = waitSecOf(args.wait_sec, waitFor ? 30 : 3)
    const r = await ctx.background.read(info.id, { waitSec, waitFor, signal: ctx.signal, ...(ctx.nachrichtWartet ? { wartet: ctx.nachrichtWartet } : {}) })
    const head = `Hintergrund-Prozess ${info.id} gestartet${info.pid ? ` (PID ${info.pid})` : ''}.`
    const tail = r.info.running ? `\nWeiter: read_output id=${info.id} (neue Ausgabe; wait_for/wait_sec zum Warten), stop_process id=${info.id} zum Beenden.` : ''
    return { ok: ok(r), output: formatRead(r, ctx, { head, waitFor, waitedSec: waitSec }) + tail }
  }
}

export const readOutputTool: ToolDefinition = {
  name: 'read_output',
  kind: 'exec',
  noAsk: true,
  description: 'Neue Ausgabe eines Hintergrund-Prozesses seit dem letzten Lesen; wait_sec wartet aufs Ende, wait_for auf einen Text.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'z. B. bg1' },
      wait_sec: { type: 'integer', description: 'max. 120' },
      wait_for: { type: 'string' }
    },
    required: ['id']
  },
  async run(args, ctx): Promise<ToolResult> {
    if (!ctx.background) return { ok: false, output: `read_output: ${NOT_AVAILABLE}` }
    const waitFor = str(args.wait_for)
    const waitSec = waitSecOf(args.wait_sec, waitFor ? 30 : 0)
    try {
      const r = await ctx.background.read(str(args.id), { waitSec, waitFor, signal: ctx.signal, ...(ctx.nachrichtWartet ? { wartet: ctx.nachrichtWartet } : {}) })
      return { ok: ok(r), output: formatRead(r, ctx, { waitFor, waitedSec: waitSec }) }
    } catch (e) {
      return { ok: false, output: `read_output: ${(e as Error).message}` }
    }
  }
}

export const stopProcessTool: ToolDefinition = {
  name: 'stop_process',
  kind: 'exec',
  noAsk: true,
  description: 'Beendet einen Hintergrund-Prozess (run_background) samt Kindprozessen und liefert die letzte Ausgabe. id "alle" beendet alle.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string', description: 'z. B. bg1 oder "alle"' } },
    required: ['id']
  },
  async run(args, ctx): Promise<ToolResult> {
    const bg = ctx.background
    if (!bg) return { ok: false, output: `stop_process: ${NOT_AVAILABLE}` }
    const id = str(args.id)
    try {
      if (/^(alle|all|\*)$/i.test(id)) {
        const running = bg.list().filter((x) => x.running)
        if (!running.length) return { ok: true, output: 'Kein Hintergrund-Prozess läuft.' }
        const outs: string[] = []
        for (const x of running) outs.push(formatRead(await bg.stop(x.id), ctx, { head: `${x.id} beendet.` }))
        return { ok: true, output: outs.join('\n\n') }
      }
      const was = bg.list().find((x) => x.id === id)?.running
      const r = await bg.stop(id)
      return { ok: true, output: formatRead(r, ctx, { head: was ? `${r.info.id} beendet.` : `${r.info.id} war schon beendet.` }) }
    } catch (e) {
      return { ok: false, output: `stop_process: ${(e as Error).message}` }
    }
  }
}
