// llama-swap-Server: Status erkennen, starten (nur wenn kein fremder Server laeuft), stoppen (PLAN-W2 3.3).
// Kein Electron-Import: Abhaengigkeiten (Einstellungen, Log-Ordner, Broadcast) werden injiziert, damit vitest
// das Modul mit gemocktem node:child_process testen kann. Im Test darf spawn NIE das echte Modul sein.
// Welle 13b: fremd ist ein Server nur, wenn er den Port der Basis-URL (:8080) belegt und nicht von Forge stammt (PID-Datei im
// Datenordner - ueberlebt einen Neustart von Forge). Andere Modellserver (anderer Port) verhindern weiter jeden Start (GPU-Regel).
// Erreichbarkeit ueber /health (llama-swap/llama-server), Rueckfall /v1/models.
// Welle 18 C: Stoppen beendet auch die llama-server-Kinder (Linux: Prozessgruppe + Nachfahren ueber /proc/*/stat, Windows taskkill /T);
// verwaiste llama-server (kein llama-swap laeuft, nicht auf dem Port der Basis-URL) stehen in orphanModelProcesses und lassen sich
// einzeln per PID beenden (killOrphan) - nie ueber Namen/Muster (kein pkill -f).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import type { ForgeError, ModelConfig, OrphanKillResult, OrphanModelProcess, ServerStartResult, ServerStatus, Settings } from '../core/types'
import { defaultLlamaSwapPaths } from '../core/types'
import { isWindows, windowsSystemTool } from '../core/platform'
import { isStrataCmd } from '../core/llm/engine'

// Welle 70: Strata rechnet in strata(.exe) bzw. strata-nemochonk(.exe), gestartet von "python strata.py serve" (dem Starter).
export const WATCHED_PROCESSES = ['llama-server.exe', 'llama-swap.exe', 'strata.exe', 'strata-nemochonk.exe']
/** Linux/macOS: dieselben Programme ohne .exe (ROCm-/Vulkan-Builds von llama.cpp heissen genauso). */
export const WATCHED_PROCESSES_UNIX = ['llama-server', 'llama-swap', 'strata', 'strata-nemochonk']
/** Ist das der llama-swap-Prozess (mit oder ohne .exe)? */
export function isSwapProcess(name: string): boolean {
  return name.replace(/\.exe$/i, '') === 'llama-swap'
}
/** Welle 70: Rechenprozess der Engine Strata (mit oder ohne .exe)? */
export function isStrataProcess(name: string): boolean {
  return /^strata(-nemochonk)?(\.exe)?$/i.test(name)
}
const PROBE_TIMEOUT_MS = 1_500
const START_TIMEOUT_MS = 60_000
/** Hinweis bei einem gescheiterten Start; der Pfad selbst steht in ServerStatus.logPath. */
const PROTOKOLL = 'Was schiefging, steht in der Protokolldatei.'
const POLL_MS = 1_000

export interface ServerDeps {
  getSettings: () => Pick<Settings, 'model' | 'server'>
  logDir: () => string
  onStatus?: (s: ServerStatus) => void
  /** Testbar: Sleep ersetzen. */
  sleep?: (ms: number) => Promise<void>
  /** Nach erfolgreichem llama-swap-Start aufgerufen (z. B. SearXNG mitstarten). Fehler werden verschluckt. */
  afterStart?: () => Promise<void> | void
  /** Programm oder Modellliste fehlt am erwarteten Ort: einmal suchen (Windows, programme-suchen.ts); danach gelten die Einstellungen neu. */
  suchen?: () => Promise<unknown>
  /** Testbar: /proc-Ordner fuer die Prozesserkennung unter Linux. */
  procDir?: string
  /** Welle 13b: PID-Datei (Datenordner) fuer den von Forge gestarteten llama-swap. Fehlt = keine Datei (Tests). */
  pidFile?: () => string
  /**
   * Welle 13b, testbar: PID, die auf dem Port lauscht. 0 = belegt, Besitzer nicht lesbar (anderer Benutzer); null = frei;
   * undefined = nicht feststellbar (Werkzeug fehlt). Fehlt = /proc/net/tcp, netstat, lsof.
   */
  portOwner?: (port: number) => Promise<number | null | undefined>
}

/**
 * Windows-Pfad (C:\..., \\Server) unter Linux/macOS - z. B. aus einer gemeinsamen settings.json im Dual-Boot.
 * Unter Windows gilt jede Einstellung wie bisher (nie "fremd").
 */
export function isForeignPlatformPath(p: string, platform: string = process.platform): boolean {
  if (platform === 'win32') return false
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')
}

/** Programm im PATH suchen (nur Linux/macOS, ohne externen Befehl). */
export function findOnPath(name: string, pathVar: string = process.env.PATH ?? ''): string | null {
  for (const d of pathVar.split(delimiter)) {
    if (!d) continue
    const p = join(d, name)
    try {
      if (statSync(p).isFile()) return p
    } catch {
      /* weiter */
    }
  }
  return null
}

/**
 * Wirksame Pfade zu llama-swap und Konfiguration: Einstellung, sonst Plattform-Standard.
 * Ein Pfad der jeweils anderen Plattform (Dual-Boot, gemeinsame Einstellungen) wird ignoriert.
 * Unter Linux/macOS: fehlt der Standard, wird llama-swap im PATH gesucht (z. B. /usr/local/bin/llama-swap).
 */
export function resolveLlamaSwapPaths(server: Pick<Settings['server'], 'exePath' | 'configPath'>, platform: string = process.platform): { exe: string; config: string } {
  const def = defaultLlamaSwapPaths(platform)
  const pick = (v: string, d: string): string => (v.trim() && !isForeignPlatformPath(v.trim(), platform) ? v.trim() : d)
  let exe = pick(server.exePath, def.exe)
  if (exe === def.exe && platform !== 'win32' && !existsSync(exe)) exe = findOnPath('llama-swap') ?? exe
  let config = pick(server.configPath, def.config)
  // Linux/macOS: liegt neben llama-swap eine llama-swap.yaml (wie unter Windows), diese bevorzugen
  if (config === def.config && platform !== 'win32' && !existsSync(config)) {
    const alt = join(dirname(def.config), 'llama-swap.yaml')
    if (existsSync(alt)) config = alt
  }
  return { exe, config }
}

/** tasklist-CSV auswerten: Namen/PIDs der ueberwachten Prozesse. */
export function parseTasklist(csv: string): { name: string; pid: number }[] {
  const out: { name: string; pid: number }[] = []
  for (const line of csv.split(/\r?\n/)) {
    const m = /^"([^"]+)","(\d+)"/.exec(line.trim())
    if (!m) continue
    const name = m[1].toLowerCase()
    if (WATCHED_PROCESSES.includes(name)) out.push({ name, pid: Number(m[2]) })
  }
  return out
}

/**
 * Linux: /proc/<pid>/comm (Programmname, max. 15 Zeichen) und als Rueckfall argv[0] aus /proc/<pid>/cmdline.
 * Kein externer Befehl noetig, funktioniert auf jeder Distribution. procDir ist fuer Tests austauschbar.
 */
export function listProcProcesses(procDir = '/proc'): { name: string; pid: number }[] {
  const out: { name: string; pid: number }[] = []
  let entries: string[] = []
  try {
    entries = readdirSync(procDir)
  } catch {
    return out
  }
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue
    let name = ''
    try {
      name = readFileSync(join(procDir, e, 'comm'), 'utf8').trim()
    } catch {
      continue // Prozess schon weg oder kein Zugriff
    }
    if (!WATCHED_PROCESSES_UNIX.includes(name)) {
      // comm kann bei umbenannten Starter-Skripten abweichen: argv[0] pruefen (Pfad -> Dateiname)
      try {
        const argv0 = readFileSync(join(procDir, e, 'cmdline'), 'utf8').split('\0')[0] ?? ''
        name = argv0.split('/').pop() ?? ''
      } catch {
        continue
      }
    }
    if (!WATCHED_PROCESSES_UNIX.includes(name)) continue
    // Zombies (<defunct>, Zustand Z) laufen nicht mehr - nicht als "fremder Server" zaehlen
    try {
      const stat = readFileSync(join(procDir, e, 'stat'), 'utf8')
      if (/\)\s+Z\b/.test(stat)) continue
    } catch { /* kein stat (Test-Ordner) -> zaehlt */ }
    out.push({ name, pid: Number(e) })
  }
  return out
}

/** `ps -A -o pid=,comm=` auswerten (macOS/BSD ohne /proc). */
export function parsePs(text: string): { name: string; pid: number }[] {
  const out: { name: string; pid: number }[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line)
    if (!m) continue
    const name = m[2].split('/').pop() ?? ''
    if (WATCHED_PROCESSES_UNIX.includes(name)) out.push({ name, pid: Number(m[1]) })
  }
  return out
}

export function listProcesses(procDir = '/proc'): Promise<{ name: string; pid: number }[]> {
  if (!isWindows()) {
    if (existsSync(procDir)) return Promise.resolve(listProcProcesses(procDir))
    return new Promise((resolve) => {
      try {
        execFile('ps', ['-A', '-o', 'pid=,comm='], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? [] : parsePs(String(stdout))))
      } catch {
        resolve([])
      }
    })
  }
  return new Promise((resolve) => {
    try {
      execFile(windowsSystemTool('tasklist'), ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        resolve(err ? [] : parseTasklist(String(stdout)))
      })
    } catch {
      resolve([])
    }
  })
}

function base(cfg: ModelConfig): string {
  return cfg.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
}

/**
 * Welle 13b: Server erreichbar? Erst GET /health (llama-swap und llama-server antworten sofort, auch waehrend ein Modell laedt),
 * bei fehlendem Endpunkt (HTTP-Fehler) Rueckfall /v1/models. Netzwerkfehler = nicht erreichbar (kein zweiter Versuch).
 */
export async function reachable(cfg: ModelConfig, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  const get = async (path: string): Promise<boolean> => {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(`${base(cfg)}${path}`, { headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal: ctrl.signal })
      return res.ok
    } finally {
      clearTimeout(t)
    }
  }
  try {
    if (await get('/health')) return true
  } catch {
    return false
  }
  try {
    return await get('/v1/models')
  } catch {
    return false
  }
}

/**
 * Welle 13b: Modell bereit? GET /upstream/<modell>/health (llama-swap leitet an den llama-server des Modells weiter und laedt es
 * bei Bedarf). Mit Geduld: bis timeoutMs je Versuch, attempts Versuche. Kein llama-swap (404) -> true (nichts zu pruefen).
 */
export async function modelHealthy(cfg: ModelConfig, o: { attempts?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void>; signal?: AbortSignal } = {}): Promise<boolean> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let i = 0; i < (o.attempts ?? 3); i++) {
    if (o.signal?.aborted) return false // Pruefung 13b: Auftrag abgebrochen - nicht weiter auf das Modell warten
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 60_000)
    const onAbort = (): void => ctrl.abort()
    o.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await fetch(`${base(cfg)}/upstream/${encodeURIComponent(cfg.model)}/health`, { headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal: ctrl.signal })
      if (res.ok || res.status === 404) return true
    } catch {
      /* naechster Versuch */
    } finally {
      clearTimeout(t)
      o.signal?.removeEventListener('abort', onAbort)
    }
    if (o.signal?.aborted) return false
    await sleep(1000)
  }
  return false
}

/** Port der Basis-URL (ohne Angabe 8080, wie listenAddress). */
export function portOf(baseUrl: string): number {
  try {
    const u = new URL(baseUrl)
    return Number(u.port || '8080')
  } catch {
    return 8080
  }
}

/** /proc/net/tcp bzw. tcp6: Socket-Inodes, die auf port lauschen (st = 0A = LISTEN). */
export function listenInodes(tcpText: string, port: number): string[] {
  const out: string[] = []
  const hexPort = port.toString(16).toUpperCase().padStart(4, '0')
  for (const line of tcpText.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/)
    if (f.length < 10) continue
    const local = f[1] ?? ''
    if (local.slice(local.lastIndexOf(':') + 1).toUpperCase() !== hexPort) continue
    if (f[3] !== '0A') continue
    if (f[9] && f[9] !== '0') out.push(f[9])
  }
  return out
}

/** Welle 18 C: /proc/net/tcp bzw. tcp6 - alle lauschenden Sockets (st = 0A) als [inode, port]. */
export function listenSockets(tcpText: string): [string, number][] {
  const out: [string, number][] = []
  for (const line of tcpText.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/)
    if (f.length < 10 || f[3] !== '0A' || !f[9] || f[9] === '0') continue
    const local = f[1] ?? ''
    const port = parseInt(local.slice(local.lastIndexOf(':') + 1), 16)
    if (Number.isFinite(port) && port > 0) out.push([f[9], port])
  }
  return out
}

/**
 * Welle 18 C, Linux: Ports, auf denen die angefragten PIDs lauschen (Socket-Inodes aus /proc/<pid>/fd gegen /proc/net/tcp{,6}).
 * Fehlt der Zugriff auf die fds (anderer Benutzer), Rueckfall auf "--port N" aus /proc/<pid>/cmdline. Ohne Treffer kein Eintrag.
 */
export function procListenPorts(procDir: string, pids: readonly number[]): Map<number, number[]> {
  const inodePort = new Map<string, number>()
  for (const f of ['tcp', 'tcp6']) {
    try {
      for (const [inode, port] of listenSockets(readFileSync(join(procDir, 'net', f), 'utf8'))) inodePort.set(inode, port)
    } catch {
      /* Datei fehlt */
    }
  }
  const out = new Map<number, number[]>()
  for (const pid of pids) {
    const ports = new Set<number>()
    try {
      for (const fd of readdirSync(join(procDir, String(pid), 'fd'))) {
        try {
          const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(join(procDir, String(pid), 'fd', fd)))
          if (m && inodePort.has(m[1])) ports.add(inodePort.get(m[1])!)
        } catch {
          /* fd schon zu */
        }
      }
    } catch {
      /* kein Zugriff auf die fds */
    }
    if (!ports.size) {
      const p = cmdlinePort(procDir, pid)
      if (p) ports.add(p)
    }
    if (ports.size) out.set(pid, [...ports].sort((a, b) => a - b))
  }
  return out
}

/** Linux: "--port N" bzw. "--port=N" aus /proc/<pid>/cmdline (llama-server); null = keine Angabe/nicht lesbar. */
export function cmdlinePort(procDir: string, pid: number): number | null {
  try {
    const args = readFileSync(join(procDir, String(pid), 'cmdline'), 'utf8').split('\0')
    for (let i = 0; i < args.length; i++) {
      const eq = /^--port=(\d+)$/.exec(args[i])
      const v = eq ? eq[1] : args[i] === '--port' ? args[i + 1] : undefined
      const n = Number(v)
      if (v !== undefined && Number.isInteger(n) && n > 0 && n < 65536) return n
    }
  } catch {
    /* nicht lesbar */
  }
  return null
}

/** Welle 18 C, Windows: `netstat -ano` - alle lauschenden TCP-Ports je PID (Gegenadresse ...:0, wie parseNetstat). */
export function parseNetstatListeners(text: string): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+\S*:(\d+)\s+(\S+)\s+\S+\s+(\d+)\s*$/i.exec(line)
    if (!m || !/:0$/.test(m[2])) continue
    const pid = Number(m[3])
    const port = Number(m[1])
    const list = out.get(pid) ?? []
    if (!list.includes(port)) list.push(port)
    out.set(pid, list.sort((a, b) => a - b))
  }
  return out
}

/** Linux: PID, die einen dieser Sockets haelt (/proc/<pid>/fd/* -> socket:[inode]); null = nicht gefunden/kein Zugriff. */
export function pidOfInodes(procDir: string, inodes: string[]): number | null {
  if (!inodes.length) return null
  const want = new Set(inodes.map((i) => `socket:[${i}]`))
  let pids: string[] = []
  try {
    pids = readdirSync(procDir).filter((e) => /^\d+$/.test(e))
  } catch {
    return null
  }
  for (const pid of pids) {
    let fds: string[]
    try {
      fds = readdirSync(join(procDir, pid, 'fd'))
    } catch {
      continue // fremder Benutzer / Prozess weg
    }
    for (const fd of fds) {
      try {
        if (want.has(readlinkSync(join(procDir, pid, 'fd', fd)))) return Number(pid)
      } catch {
        /* fd schon zu */
      }
    }
  }
  return null
}

/** Linux: wer lauscht auf port? null = niemand, 0 = belegt, aber Besitzer nicht lesbar (z. B. anderer Benutzer). */
export function linuxPortOwner(port: number, procDir = '/proc'): number | null {
  let inodes: string[] = []
  let any = false
  for (const f of ['tcp', 'tcp6']) {
    try {
      inodes = inodes.concat(listenInodes(readFileSync(join(procDir, 'net', f), 'utf8'), port))
      any = true
    } catch {
      /* Datei fehlt */
    }
  }
  if (!any || !inodes.length) return null
  return pidOfInodes(procDir, inodes) ?? 0
}

/**
 * Windows: `netstat -ano -p TCP` - "TCP 127.0.0.1:8080 0.0.0.0:0 LISTENING 1234" -> 1234. Der Zustandstext ist je Sprache anders
 * (ABHÖREN, im Konsolen-Zeichensatz oft verstuemmelt) - lauschend erkennt man die Zeile an der Gegenadresse ...:0.
 */
export function parseNetstat(text: string, port: number): number | null {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+\S*:(\d+)\s+(\S+)\s+\S+\s+(\d+)\s*$/i.exec(line)
    if (m && Number(m[1]) === port && /:0$/.test(m[2])) return Number(m[3])
  }
  return null
}

function defaultPortOwner(port: number, procDir: string): Promise<number | null | undefined> {
  if (!isWindows() && existsSync(join(procDir, 'net'))) return Promise.resolve(linuxPortOwner(port, procDir))
  if (!isWindows() && procDir !== '/proc') return Promise.resolve(null) // Test-/proc ohne net: niemand
  return new Promise((resolve) => {
    try {
      if (isWindows()) {
        // Pruefung 13b: ohne "-p TCP" - sonst fehlen IPv6-Sockets ([::]:8080, z. B. llama-swap mit listen ":8080"); netstat
        // schreibt auch fuer IPv6 "TCP", UDP-Zeilen passen nicht zum Muster
        execFile(windowsSystemTool('netstat'), ['-ano'], { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? undefined : parseNetstat(String(stdout ?? ''), port)))
      } else {
        execFile('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { timeout: 5000 }, (err, stdout) => {
          const pid = Number(String(stdout ?? '').trim().split(/\s+/)[0])
          resolve(Number.isFinite(pid) && pid > 0 ? pid : null)
        })
      }
    } catch {
      resolve(undefined)
    }
  })
}

/** Linux: Elternprozess je PID aus /proc/<pid>/stat (Feld nach dem Programmnamen in Klammern). */
export function procParents(procDir = '/proc'): Map<number, number> {
  const out = new Map<number, number>()
  let entries: string[] = []
  try {
    entries = readdirSync(procDir).filter((e) => /^\d+$/.test(e))
  } catch {
    return out
  }
  for (const e of entries) {
    try {
      const stat = readFileSync(join(procDir, e, 'stat'), 'utf8')
      const rest = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/)
      const ppid = Number(rest[1])
      if (Number.isFinite(ppid)) out.set(Number(e), ppid)
    } catch {
      /* weg */
    }
  }
  return out
}

/** Alle Nachfahren von pid (Kinder, Enkel ...) laut Elterntabelle. */
export function descendantsOf(pid: number, parents: Map<number, number>): number[] {
  const out: number[] = []
  const queue = [pid]
  while (queue.length) {
    const cur = queue.shift()!
    for (const [child, parent] of parents) {
      if (parent === cur && child !== pid && !out.includes(child)) {
        out.push(child)
        queue.push(child)
      }
    }
  }
  return out
}

/** Inhalt der PID-Datei (von Forge gestarteter llama-swap). */
export interface ServerPidInfo {
  pid: number
  port: number
  startedAt: number
  exe: string
  // Pruefung 13b: System, auf dem Forge den Server gestartet hat. Dual-Boot mit gemeinsamem Datenordner: eine unter Windows
  // geschriebene PID darf unter Linux nie einen fremden Prozess mit zufaellig gleicher PID zu "eigen" machen (Stoppen/Beenden).
  platform?: string
}

export function listenAddress(baseUrl: string): string {
  try {
    const u = new URL(baseUrl)
    return `127.0.0.1:${u.port || '8080'}`
  } catch {
    return '127.0.0.1:8080'
  }
}

function stamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Ist der Prozess (bzw. seine Gruppe) noch da? Signal 0 prueft nur. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Linux/macOS: Prozessgruppe sanft beenden (SIGTERM - llama-swap faehrt dann seine llama-server selbst herunter),
 * nach bis zu 5 s hart (SIGKILL). Gruppe = -pid, weil llama-swap mit detached in eigener Gruppe laeuft.
 */
async function stopProcessGroup(child: ChildProcess, pid: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  const signalGroup = (sig: NodeJS.Signals): void => {
    try {
      process.kill(-pid, sig)
    } catch {
      /* Gruppe schon weg */
    }
  }
  signalGroup('SIGTERM')
  for (let i = 0; i < 25; i++) {
    if (child.exitCode !== null || child.signalCode !== null || !alive(-pid)) return
    await sleep(200)
  }
  signalGroup('SIGKILL')
}

export class ServerManager {
  private child: ChildProcess | null = null
  private childPids = new Set<number>()
  private adoptedPid: number | null = null // Welle 13b: llama-swap aus der PID-Datei (von Forge gestartet, Forge neu gestartet)
  private logPath: string | null = null
  private startedAt: number | null = null
  private lastError: ForgeError | undefined
  private starting: Promise<ServerStartResult> | null = null
  private sleep: (ms: number) => Promise<void>
  /** Welle 74: letzter genauer Stand und woran er haengt (peek). */
  private last: { key: string; status: ServerStatus } | null = null

  constructor(private deps: ServerDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  get managedPid(): number | null {
    return this.child?.pid ?? this.adoptedPid
  }

  private portOwner(port: number): Promise<number | null | undefined> {
    return this.deps.portOwner ? this.deps.portOwner(port) : defaultPortOwner(port, this.deps.procDir ?? '/proc')
  }

  // ---- PID-Datei (Datenordner) ----
  private readPidFile(): ServerPidInfo | null {
    const f = this.deps.pidFile?.()
    if (!f) return null
    try {
      const j = JSON.parse(readFileSync(f, 'utf8')) as ServerPidInfo
      return j && typeof j.pid === 'number' && j.pid > 0 ? j : null
    } catch {
      return null
    }
  }
  private writePidFile(info: ServerPidInfo): void {
    const f = this.deps.pidFile?.()
    if (!f) return
    try {
      mkdirSync(dirname(f), { recursive: true })
      writeFileSync(f, JSON.stringify(info))
    } catch {
      /* ohne PID-Datei: nach einem Neustart von Forge gilt der Server als fremd */
    }
  }
  private removePidFile(pid?: number): void {
    const f = this.deps.pidFile?.()
    if (!f) return
    const cur = this.readPidFile()
    if (pid !== undefined && cur && cur.pid !== pid) return
    try { rmSync(f, { force: true }) } catch { /* egal */ }
  }

  /** Welle 13b: lebt der llama-swap aus der PID-Datei noch (und ist es wirklich llama-swap)? Sonst Datei entfernen. */
  private adopt(procs: { name: string; pid: number }[], port: number): number | null {
    const info = this.readPidFile()
    if (!info) return null
    if (info.platform && info.platform !== process.platform) return null // anderes System (Dual-Boot): nicht anfassen
    const isSwap = procs.some((p) => p.pid === info.pid && isSwapProcess(p.name))
    if (info.port === port && isSwap && alive(info.pid)) return info.pid
    this.removePidFile(info.pid) // Prozess weg oder PID inzwischen anders vergeben
    return null
  }

  /** PIDs, die zu Forges Server gehoeren: llama-swap + (Linux) alle Nachfahren (llama-server). */
  private ownSet(ownPid: number | null, parents: Map<number, number>): Set<number> {
    const set = new Set<number>(this.childPids)
    if (ownPid !== null) {
      set.add(ownPid)
      for (const d of descendantsOf(ownPid, parents)) set.add(d)
    }
    return set
  }

  /** Woran sich ohne Hilfsprogramme erkennen laesst, dass sich am Server etwas geaendert hat. */
  private key(up: boolean, orphans: OrphanModelProcess[] | undefined): string {
    const child = this.child !== null && this.child.exitCode === null && this.child.signalCode === null
    return JSON.stringify([this.deps.getSettings().model.baseUrl, up, child, this.adoptedPid !== null && alive(this.adoptedPid), this.lastError?.message ?? '', (orphans ?? []).filter((o) => alive(o.pid)).length])
  }

  /**
   * Welle 74: Stand fuer die laufende Anzeige (Leiste, Infobereich). Fragt nur, ob der Server antwortet und die bekannten Prozesse noch
   * leben; tasklist/netstat laufen erst, wenn sich dabei etwas geaendert hat. Vor dem Starten/Stoppen und im geoeffneten Server-Fenster
   * zaehlt der genaue Stand (status).
   */
  async peek(): Promise<ServerStatus> {
    if (this.last) {
      const up = await reachable(this.deps.getSettings().model)
      if (this.last && this.key(up, this.last.status.orphanModelProcesses) === this.last.key) return this.last.status
    }
    return this.status()
  }

  async status(): Promise<ServerStatus> {
    const { status, up } = await this.look()
    this.last = { key: this.key(up, status.orphanModelProcesses), status }
    return status
  }

  private async look(): Promise<{ status: ServerStatus; up: boolean }> {
    const s = this.deps.getSettings()
    const procDir = this.deps.procDir ?? '/proc'
    const port = portOf(s.model.baseUrl)
    const procs = await listProcesses(this.deps.procDir)
    const childAlive = this.child !== null && this.child.exitCode === null
    this.adoptedPid = childAlive ? null : this.adopt(procs, port)
    const ownPid = childAlive ? this.child!.pid ?? null : this.adoptedPid
    const own = childAlive || this.adoptedPid !== null
    const [up, listener] = await Promise.all([reachable(s.model), this.portOwner(port)])
    const linux = !isWindows() && existsSync(procDir)
    const parents = linux ? procParents(procDir) : new Map<number, number>()
    const mine = this.ownSet(ownPid, parents)
    // listener: PID > 0, 0 = belegt von einem fremden Benutzer (nicht lesbar), null = frei, undefined = nicht feststellbar
    const listenerForeign = typeof listener === 'number' && !mine.has(listener)
    const portBusy = up || typeof listener === 'number'
    const listenerPid = typeof listener === 'number' && listener > 0 ? listener : null
    // Andere Modellserver: nicht von Forge, nicht der Port-Besitzer samt Kindern. Ohne Elterntabelle (Windows): laeuft Forges
    // Server, zaehlt nur llama-swap(.exe) - seine llama-server sind Kinder, deren PID Forge nicht kennt.
    const listenerTree = new Set<number>(listenerPid !== null ? [listenerPid, ...descendantsOf(listenerPid, parents)] : [])
    // Welle 70: Strata lauscht im Python-Starter, nicht in strata.exe. Ohne Elterntabelle (Windows) gehoert strata.exe vermutlich zum
    // Server auf der Basis-URL, wenn dort ein unbekanntes Programm lauscht - dann nie als "verwaist" anbieten.
    const strataOfListener = !linux && listenerPid !== null && !procs.some((p) => p.pid === listenerPid)
    const others = procs.filter((p) => !mine.has(p.pid) && !listenerTree.has(p.pid) && (linux || !own || isSwapProcess(p.name)) && !(strataOfListener && isStrataProcess(p.name)))
    // Welle 18 C: verwaist = llama-server, waehrend KEIN llama-swap laeuft (sein llama-swap ist abgestuerzt/beendet), und nicht der
    // Server auf dem Port der Basis-URL (der ist "fremd" und wird bewusst benutzt). Nur exakte Prozessnamen, nur einzelne PIDs.
    const orphans = procs.some((p) => isSwapProcess(p.name)) ? [] : others.filter((p) => !isSwapProcess(p.name))
    const orphanList = orphans.length ? await this.describeOrphans(orphans, linux, procDir) : []
    const common = {
      managedByForge: own,
      pid: ownPid,
      baseUrl: s.model.baseUrl,
      logPath: this.logPath,
      startedAt: own ? this.startedAt ?? this.readPidFile()?.startedAt ?? null : null,
      canStop: own || (!isWindows() && listenerPid !== null),
      ...(others.length ? { otherModelProcesses: [...new Set(others.map((p) => p.name))] } : {}),
      ...(orphanList.length ? { orphanModelProcesses: orphanList } : {})
    }
    const listenerName = (): string => {
      const p = procs.find((x) => x.pid === listenerPid)
      if (p) return p.name
      if (listenerPid !== null) return `${procName(listenerPid, procDir) ?? 'Prozess'} (PID ${listenerPid})`
      if (listener === 0) return `Prozess eines anderen Benutzers auf ${s.model.baseUrl}`
      return 'unbekannter Server auf ' + s.model.baseUrl
    }
    if (own) {
      // Port gehoert jemand anderem (z. B. eigener Start scheiterte am belegten Port): fremd
      if (listenerForeign) return { status: { state: 'foreign', ...common, foreignProcesses: [listenerName()] }, up }
      if (up) return { status: { state: 'running', ...common }, up }
      if (this.lastError) return { status: { state: 'error', ...common, error: this.lastError }, up }
      return { status: { state: 'starting', ...common }, up }
    }
    // Fremd nur, wenn der Port belegt ist (Server antwortet oder ein Prozess lauscht) und die PID nicht von Forge stammt
    if (portBusy) return { status: { state: 'foreign', ...common, foreignProcesses: [listenerName()] }, up }
    if (this.lastError) return { status: { state: 'error', ...common, error: this.lastError }, up }
    return { status: { state: 'stopped', ...common }, up }
  }

  private emit(s: ServerStatus): void {
    this.deps.onStatus?.(s)
  }

  /** Welle 18 C: verwaiste Server mit Port (Linux /proc, Windows netstat; Fehler = ohne Port). */
  private async describeOrphans(list: { name: string; pid: number }[], linux: boolean, procDir: string): Promise<OrphanModelProcess[]> {
    let ports = new Map<number, number[]>()
    try {
      if (linux) ports = procListenPorts(procDir, list.map((p) => p.pid))
      else if (isWindows()) ports = await windowsListenPorts()
    } catch {
      /* ohne Port anzeigen */
    }
    return list.map((p) => {
      const port = ports.get(p.pid)?.[0]
      return port ? { pid: p.pid, name: p.name, port } : { pid: p.pid, name: p.name }
    })
  }

  /**
   * Welle 18 C: verwaisten Modellserver beenden (Knopf "Beenden" mit Rueckfrage). Nur eine PID, die JETZT als verwaist erkannt
   * ist (exakter Name llama-server, kein llama-swap laeuft, nicht auf dem Port der Basis-URL) - nie per Name/Muster (kein pkill -f).
   * Welle 70: bei Strata den Python-Starter samt Kindern beenden - er wuerde strata.exe sonst bei der naechsten Anfrage neu starten.
   * Linux/macOS: SIGTERM, dann SIGKILL (samt eigenen Kindern); Windows: taskkill /PID <pid> /T /F.
   */
  async killOrphan(pid: number): Promise<OrphanKillResult> {
    const before = await this.status()
    const o = before.orphanModelProcesses?.find((x) => x.pid === pid)
    if (!Number.isInteger(pid) || pid <= 0 || !o) {
      return { ok: false, message: 'Dieser Prozess ist (inzwischen) kein verwaister Modell-Server – nichts beendet.', status: before }
    }
    const target = isStrataProcess(o.name) ? (await strataHost(pid, this.deps.procDir ?? '/proc')) ?? pid : pid
    if (isWindows()) await taskkillTree(target)
    else await this.killTree(target, false)
    const after = await this.status()
    this.emit(after)
    const still = after.orphanModelProcesses?.some((x) => x.pid === pid) ?? false
    const what = `${o.name} (PID ${o.pid}${o.port ? `, Port ${o.port}` : ''})`
    return still
      ? { ok: false, message: `${what} ließ sich nicht beenden – vermutlich gehört er einem anderen Benutzer. Bitte selbst beenden (${isWindows() ? 'Task-Manager' : 'Systemmonitor'}).`, status: after }
      : { ok: true, message: `${what} beendet – der Grafikspeicher ist wieder frei.`, status: after }
  }

  async start(): Promise<ServerStartResult> {
    if (this.starting) return this.starting
    this.starting = this.doStart().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async doStart(): Promise<ServerStartResult> {
    const s = this.deps.getSettings()
    const cur = await this.status()
    if (cur.state === 'foreign') {
      const error: ForgeError = {
        code: 'foreign_process',
        message: `Ein Modell-Server läuft bereits auf ${listenAddress(s.model.baseUrl)} (${(cur.foreignProcesses ?? []).join(', ')}), aber nicht von Forge gestartet. Forge startet keinen zweiten – zwei Modelle gleichzeitig können den PC abstürzen lassen.`,
        hint: 'Nutze den laufenden Server oder beende ihn zuerst selbst.'
      }
      return { ok: false, status: cur, error }
    }
    if (cur.state === 'running' || cur.state === 'starting') return { ok: true, status: cur }
    // GPU-Regel: laeuft irgendwo ein anderer llama-server/llama-swap (anderer Port), startet Forge keinen zweiten Modellserver
    if (cur.otherModelProcesses?.length) {
      const error: ForgeError = {
        code: 'foreign_process',
        message: `Ein anderer Modell-Server läuft bereits (${cur.otherModelProcesses.join(', ')}), nicht von Forge gestartet und nicht auf ${listenAddress(s.model.baseUrl)}. Forge startet keinen zweiten – zwei Modelle gleichzeitig können den PC abstürzen lassen.`,
        // Welle 18 C: verwaister llama-server (sein llama-swap laeuft nicht mehr) - "Beenden" steht im Doktor und im Server-Fenster
        hint: cur.orphanModelProcesses?.length
          ? `Er läuft ohne llama-swap und ist vermutlich übrig geblieben (${orphanText(cur.orphanModelProcesses)}). Mit „Ansehen“ und dann „Beenden“ gibt Forge den Grafikspeicher frei.`
          : 'Beende den anderen Server zuerst selbst oder stelle die Adresse auf ihn um (Einstellungen → Modell).'
      }
      return { ok: false, status: cur, error }
    }

    let { exe, config } = resolveLlamaSwapPaths(s.server)
    if (this.deps.suchen && !(existsSync(exe) && existsSync(config))) {
      await this.deps.suchen()
      ;({ exe, config } = resolveLlamaSwapPaths(this.deps.getSettings().server))
    }
    const win = isWindows()
    for (const [what, p] of [
      [win ? 'llama-swap.exe' : 'llama-swap', exe],
      [win ? 'llama-swap.yaml' : 'llama-swap-Konfiguration (config.yaml)', config]
    ] as const) {
      if (!existsSync(p)) {
        this.lastError = { code: 'not_found', message: `${what} nicht gefunden: ${p}.`, hint: 'Den Pfad stellst du unter Einstellungen → Modell → Server ein.' }
        const st = await this.status()
        this.emit(st)
        return { ok: false, status: st, error: this.lastError }
      }
    }

    const dir = this.deps.logDir()
    mkdirSync(dir, { recursive: true })
    this.logPath = join(dir, `llama-swap-${stamp()}.log`)
    const fd = openSync(this.logPath, 'a')
    this.lastError = undefined
    // Flags laut llama-swap README: -config <datei>, -listen <host:port>
    const args = ['-config', config, '-listen', listenAddress(s.model.baseUrl)]
    let child: ChildProcess
    try {
      // Windows unveraendert. Linux/macOS: eigene Prozessgruppe (detached), damit stop() llama-swap UND die von ihm
      // gestarteten llama-server zusammen beenden kann (kill(-pid)). Kein unref: Forge behaelt den Prozess im Blick.
      child = win
        ? spawn(exe, args, { windowsHide: true, detached: false, stdio: ['ignore', fd, fd] })
        : spawn(exe, args, { detached: true, stdio: ['ignore', fd, fd] })
    } catch (e) {
      closeSync(fd)
      this.lastError = { code: 'unknown', message: 'llama-swap konnte nicht gestartet werden.', detail: (e as Error).message, hint: PROTOKOLL }
      const st = await this.status()
      this.emit(st)
      return { ok: false, status: st, error: this.lastError }
    }
    this.child = child
    this.adoptedPid = null
    if (child.pid) this.childPids.add(child.pid)
    this.startedAt = Date.now()
    // Welle 13b: PID-Datei - nach einem Neustart von Forge ist dieser Server weiter "eigen" (stoppbar, nicht fremd)
    if (child.pid) this.writePidFile({ pid: child.pid, port: portOf(s.model.baseUrl), startedAt: this.startedAt, exe, platform: process.platform })
    try {
      await this.deps.afterStart?.()
    } catch {
      /* Zusatzdienst ist optional */
    }
    child.on('error', (e) => {
      this.lastError = { code: 'unknown', message: 'llama-swap ist mit einem Fehler abgebrochen.', detail: e.message, hint: PROTOKOLL }
    })
    child.on('exit', (code) => {
      try {
        closeSync(fd)
      } catch {
        /* schon zu */
      }
      if (child.pid) this.removePidFile(child.pid)
      if (this.child === child) {
        if (code && code !== 0 && !this.lastError) {
          this.lastError = { code: 'unknown', message: `Der Modell-Server hat sich beendet (Code ${code}).`, hint: PROTOKOLL }
        }
        this.child = null
        void this.status().then((st) => this.emit(st))
      }
    })
    this.emit(await this.status())

    // Welle 13b: mit Geduld auf /health warten (Rueckfall /v1/models); das Modell selbst laedt llama-swap beim ersten Auftrag
    const t0 = Date.now()
    while (Date.now() - t0 < START_TIMEOUT_MS) {
      if (this.child !== child) break
      if (await reachable(s.model)) {
        const st = await this.status()
        this.emit(st)
        return { ok: true, status: st }
      }
      await this.sleep(POLL_MS)
    }
    if (this.child === child) {
      this.lastError = { code: 'timeout', message: `Der Modell-Server antwortet nach ${START_TIMEOUT_MS / 1000} Sekunden noch nicht.`, hint: PROTOKOLL }
    }
    const st = await this.status()
    this.emit(st)
    return { ok: false, status: st, error: this.lastError ?? { code: 'unknown', message: 'Start fehlgeschlagen.', hint: PROTOKOLL } }
  }

  async stop(): Promise<ServerStatus> {
    const child = this.child
    if (!child) {
      // PID-Datei pruefen (Forge neu gestartet, eigener llama-swap laeuft noch)
      const adopted = this.adoptedPid ?? (this.deps.pidFile ? this.adopt(await listProcesses(this.deps.procDir), portOf(this.deps.getSettings().model.baseUrl)) : null)
      if (adopted !== null) {
        // Welle 13b: von Forge gestartet (PID-Datei), Forge inzwischen neu gestartet - wie den eigenen Prozess beenden
        await this.stopPid(adopted)
        this.removePidFile(adopted)
        this.adoptedPid = null
      } else if (!isWindows()) {
        // Linux/macOS: auch einen von aussen gestarteten Server beenden - aber nur den auf dem Port. Windows unveraendert.
        await this.stopForeign()
      }
      const st = await this.status()
      this.emit(st)
      return st
    }
    const pid = child.pid
    // Welle 18 C: Kinder (llama-server) vor dem Beenden merken - danach haengen sie an init und waeren nicht mehr zuzuordnen
    const tree = pid && !isWindows() ? this.descendants(pid) : []
    try {
      child.kill()
    } catch {
      /* ignorieren */
    }
    if (isWindows() && pid) {
      await taskkillTree(pid) // /T: samt llama-server-Kindern
    } else if (pid) {
      await stopProcessGroup(child, pid, this.sleep)
      // Welle 18 C: llama-server, die llama-swap in eine eigene Prozessgruppe gelegt hat, ueberleben das Signal an die Gruppe
      await this.killLeftovers(tree)
    }
    if (pid) this.removePidFile(pid)
    this.child = null
    this.lastError = undefined
    const st = await this.status()
    this.emit(st)
    return st
  }

  /** Eigener Prozess ohne ChildProcess-Objekt (aus der PID-Datei): Windows taskkill /T, sonst Prozessgruppe + Nachfahren. */
  private async stopPid(pid: number): Promise<void> {
    if (isWindows()) {
      await taskkillTree(pid)
      return
    }
    await this.killTree(pid, true)
  }

  /** Linux: alle Nachfahren laut /proc/<pid>/stat (ohne /proc, z. B. macOS: keine). */
  private descendants(pid: number): number[] {
    const procDir = this.deps.procDir ?? '/proc'
    if (!existsSync(procDir)) return []
    return descendantsOf(pid, procParents(procDir))
  }

  /** Welle 18 C: noch lebende Prozesse (gemerkte Kinder) beenden - SIGTERM, bis 3 s warten, dann SIGKILL. Exakte PIDs, keine Muster. */
  private async killLeftovers(pids: readonly number[]): Promise<void> {
    const left = pids.filter((p) => alive(p))
    if (!left.length) return
    const kill = (p: number, sig: NodeJS.Signals): void => {
      try { process.kill(p, sig) } catch { /* schon weg / kein Recht */ }
    }
    for (const p of left) kill(p, 'SIGTERM')
    for (let i = 0; i < 15 && left.some((p) => alive(p)); i++) await this.sleep(200)
    for (const p of left) if (alive(p)) kill(p, 'SIGKILL')
  }

  /**
   * Linux/macOS: Prozess samt Nachfahren beenden. Erst SIGTERM an den Prozess (llama-swap faehrt seine llama-server selbst
   * herunter), bis 5 s warten, dann SIGTERM an verbliebene Nachfahren, nach weiteren 3 s SIGKILL an alles Verbliebene.
   * group = auch die Prozessgruppe (-pid) signalisieren (von Forge mit detached gestartet).
   */
  private async killTree(pid: number, group: boolean): Promise<void> {
    const kill = (p: number, sig: NodeJS.Signals): void => {
      try { process.kill(p, sig) } catch { /* schon weg / kein Recht */ }
    }
    const procDir = this.deps.procDir ?? '/proc'
    const tree = descendantsOf(pid, procParents(procDir)) // vor dem Beenden merken (danach haengen die Kinder an init)
    if (group) kill(-pid, 'SIGTERM')
    kill(pid, 'SIGTERM')
    for (let i = 0; i < 25 && alive(pid); i++) await this.sleep(200)
    for (const p of tree) kill(p, 'SIGTERM')
    for (let i = 0; i < 15 && tree.some((p) => alive(p)); i++) await this.sleep(200)
    if (group) kill(-pid, 'SIGKILL')
    for (const p of [pid, ...tree]) if (alive(p)) kill(p, 'SIGKILL')
  }

  /**
   * Welle 13b: Linux/macOS - nur den Prozess beenden, der auf dem Port der Basis-URL lauscht (samt seinen llama-server-Kindern).
   * Andere Modellserver (anderer Port, z. B. fuer ein anderes Programm) bleiben unberuehrt.
   */
  private async stopForeign(): Promise<void> {
    const port = portOf(this.deps.getSettings().model.baseUrl)
    const owner = await this.portOwner(port)
    if (typeof owner !== 'number' || owner <= 0) return // niemand oder Besitzer nicht lesbar (anderer Benutzer)
    await this.killTree(owner, false)
  }

  /** App-Ende: nur eigenen Prozess stoppen, wenn gewuenscht (auch den aus der PID-Datei uebernommenen). */
  async shutdown(): Promise<void> {
    if ((this.child || this.adoptedPid !== null) && this.deps.getSettings().server.stopOnExit) await this.stop()
  }
}

/** Linux: Programmname aus /proc/<pid>/comm (null = nicht lesbar). */
function procName(pid: number, procDir: string): string | null {
  try {
    return readFileSync(join(procDir, String(pid), 'comm'), 'utf8').trim() || null
  } catch {
    return null
  }
}

/** Welle 18 C: "llama-server PID 4711 auf Port 5800, …" fuer Meldungen. */
export function orphanText(list: readonly OrphanModelProcess[]): string {
  return list.map((o) => `${o.name} PID ${o.pid}${o.port ? ` auf Port ${o.port}` : ''}`).join(', ')
}

/** Welle 70: Ausgabe "<PID>\t<Befehlszeile>" des Elternprozesses; PID nur, wenn es wirklich der Strata-Starter ist. */
export function parseStrataHost(text: string): number | null {
  const m = /^\s*(\d+)\t(.+?)\s*$/m.exec(text)
  const pid = Number(m?.[1])
  return m && Number.isInteger(pid) && pid > 0 && isStrataCmd(m[2]) ? pid : null
}

/** Welle 70: Python-Starter ("strata.py serve") ueber strata(.exe); null = nicht gefunden (dann nur den Prozess selbst beenden). */
function strataHost(pid: number, procDir: string): Promise<number | null> {
  if (!isWindows()) {
    try {
      const parent = procParents(procDir).get(pid)
      if (!parent || parent <= 1) return Promise.resolve(null)
      const args = readFileSync(join(procDir, String(parent), 'cmdline'), 'utf8').split('\0').filter(Boolean)
      return Promise.resolve(parseStrataHost(`${parent}\t${args.map((a) => `"${a}"`).join(' ')}`))
    } catch {
      return Promise.resolve(null)
    }
  }
  const script =
    `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}';` +
    `if($p){$h=Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)";if($h){[string]$h.ProcessId+[char]9+$h.CommandLine}}`
  return new Promise((resolve) => {
    try {
      execFile(windowsSystemTool('WindowsPowerShell\\v1.0\\powershell'), ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 }, (err, stdout) =>
        resolve(err ? null : parseStrataHost(String(stdout)))
      )
    } catch {
      resolve(null)
    }
  })
}

/** Windows: Prozess samt Kindern beenden (System32\taskkill.exe /PID <pid> /T /F, ohne Shell). */
function taskkillTree(pid: number): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      execFile(windowsSystemTool('taskkill'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => resolve())
    } catch {
      resolve()
    }
  })
}

/** Welle 18 C, Windows: lauschende Ports je PID aus System32\netstat.exe -ano (Fehler = leer). */
function windowsListenPorts(): Promise<Map<number, number[]>> {
  return new Promise((resolve) => {
    try {
      execFile(windowsSystemTool('netstat'), ['-ano'], { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? new Map() : parseNetstatListeners(String(stdout ?? ''))))
    } catch {
      resolve(new Map())
    }
  })
}
