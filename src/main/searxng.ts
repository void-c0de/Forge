// SearXNG (lokale Websuche, Port 8888) mit dem Modell-Server mitstarten.
// Native Installation (kein Docker):
//   Windows: %USERPROFILE%\searxng\run_searxng.py mit venv\Scripts\pythonw.exe (ohne Fenster).
//   Linux:   ~/searxng mit venv/bin/python und run_searxng.py, sonst "python -m searx.webapp" mit settings.yml.
// Laeuft SearXNG schon (Port offen), passiert nichts. Fehler brechen den Server-Start NIE ab.
// Abschaltbar ueber Einstellungen -> Web -> "SearXNG automatisch starten" (web.searxngAutoStart).
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import type { WebSettings } from '../core/types'

/** Standardordner: searxng im Benutzerordner. Liegt unter Windows dort nichts, sucht Forge einmal selbst (programme-suchen.ts). */
export function defaultSearxngDir(platform: string = process.platform, home: string = homedir()): string {
  return platform === 'win32' ? win32.join(home, 'searxng') : join(home, 'searxng')
}
export const DEFAULT_SEARXNG_DIR = defaultSearxngDir()

/** Ist unter url ein TCP-Port offen? (nur Host+Port der URL) */
export function portOpen(url: string, timeoutMs = 400): Promise<boolean> {
  let host = '127.0.0.1'
  let port = 8888
  try {
    const u = new URL(url)
    host = u.hostname || host
    port = Number(u.port) || port
  } catch {
    /* Standard */
  }
  return new Promise((resolve) => {
    const s = connect({ host, port })
    const done = (ok: boolean): void => {
      s.destroy()
      resolve(ok)
    }
    s.setTimeout(timeoutMs, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}

/** Antwortet unter url schon ein HTTP-Dienst (z. B. SearXNG als systemd-User-Dienst)? Jeder HTTP-Status zaehlt. */
export async function httpAlive(url: string, timeoutMs = 800, fetchFn: typeof fetch = fetch): Promise<boolean> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    await fetchFn(url, { method: 'GET', signal: ctl.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

export interface SearxngStartResult {
  started: boolean
  reason: 'laeuft' | 'gestartet' | 'nicht_gefunden' | 'fehler' | 'aus'
  detail?: string
}

/** Startbefehl im Ordner dir finden: Programm, Argumente, Umgebung. null = keine nutzbare Installation. */
export function searxngLaunch(dir: string, platform: string = process.platform): { exe: string; args: string[]; env?: Record<string, string> } | null {
  const script = join(dir, 'run_searxng.py')
  if (platform === 'win32') {
    const pyw = join(dir, 'venv', 'Scripts', 'pythonw.exe')
    return existsSync(pyw) && existsSync(script) ? { exe: pyw, args: [script] } : null
  }
  const py = [join(dir, 'venv', 'bin', 'python'), join(dir, '.venv', 'bin', 'python')].find((p) => existsSync(p))
  if (!py) return null
  if (existsSync(script)) return { exe: py, args: [script] }
  // pip-Installation ohne eigenes Startskript: searx.webapp mit settings.yml aus dem Ordner
  const settings = join(dir, 'settings.yml')
  if (existsSync(settings)) return { exe: py, args: ['-m', 'searx.webapp'], env: { SEARXNG_SETTINGS_PATH: settings } }
  return null
}

/** Ordner aus den Einstellungen; ein Windows-Pfad unter Linux (gemeinsame Einstellungen im Dual-Boot) zaehlt als leer. */
function dirFromSettings(raw: string | undefined, platform: string): string {
  const v = (raw ?? '').trim()
  if (!v) return ''
  const foreign = platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(v) // Windows: Einstellung gilt immer wie bisher
  return foreign ? '' : v
}

/**
 * Startet SearXNG unsichtbar, falls der Port zu ist. Gibt nur zurueck, was passiert ist.
 * Zweites Argument: Ordner (alt, Tests) oder die Web-Einstellungen (searxngAutoStart/searxngDir).
 */
export async function ensureSearxng(searxngUrl: string, dirOrWeb?: string | Partial<WebSettings>): Promise<SearxngStartResult> {
  const web = typeof dirOrWeb === 'object' ? dirOrWeb : undefined
  if (web?.searxngAutoStart === false) return { started: false, reason: 'aus' }
  // Zuerst per HTTP fragen (Linux: oft schon als systemd-User-Dienst aktiv), dann Port - laeuft er, NIE ein zweites starten
  if ((await httpAlive(searxngUrl)) || (await portOpen(searxngUrl))) return { started: false, reason: 'laeuft' }
  const dir = (typeof dirOrWeb === 'string' ? dirOrWeb : dirFromSettings(web?.searxngDir, process.platform)) || DEFAULT_SEARXNG_DIR
  const launch = searxngLaunch(dir)
  if (!launch) return { started: false, reason: 'nicht_gefunden', detail: dir }
  try {
    // detached + unref: SearXNG lebt unabhaengig von Forge weiter, eigenes Log in searxng.log.
    const cwd = launch.args[0] === '-m' ? dir : dirname(launch.args[0])
    const opts = launch.env ? { cwd, windowsHide: true, detached: true, stdio: 'ignore' as const, env: { ...process.env, ...launch.env } } : { cwd, windowsHide: true, detached: true, stdio: 'ignore' as const }
    const child = spawn(launch.exe, launch.args, opts)
    child.unref()
    return { started: true, reason: 'gestartet' }
  } catch (e) {
    return { started: false, reason: 'fehler', detail: (e as Error).message }
  }
}

/** Log-Zeile: "nicht gefunden" nur einmal pro Programmlauf melden (keine Meldungsflut bei jedem Serverstart). */
let notFoundLogged = false
export function logSearxng(prefix: string, r: SearxngStartResult): void {
  if (r.reason === 'nicht_gefunden') {
    if (notFoundLogged) return
    notFoundLogged = true
  }
  console.log(`[searxng] ${prefix}${r.reason}${r.detail ? ' ' + r.detail : ''}`)
}
