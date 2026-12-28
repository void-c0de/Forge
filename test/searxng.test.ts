// SearXNG-Mitstart: Port offen -> nichts tun; Ordner fehlt -> nicht_gefunden; sonst pythonw ohne Fenster starten.
import { describe, expect, it, vi, beforeEach, onTestFinished } from 'vitest'
import { createServer, type Server } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
import { spawn } from 'node:child_process'
import { defaultSearxngDir, ensureSearxng, logSearxng, portOpen, searxngLaunch } from '../src/main/searxng'

const spawnMock = vi.mocked(spawn) as unknown as ReturnType<typeof vi.fn>

async function listen(): Promise<{ srv: Server; port: number }> {
  const srv = createServer()
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return { srv, port: (srv.address() as { port: number }).port }
}

describe('searxng', () => {
  beforeEach(() => spawnMock.mockReset())

  it('portOpen erkennt offenen und geschlossenen Port', async () => {
    const { srv, port } = await listen()
    expect(await portOpen(`http://127.0.0.1:${port}`)).toBe(true)
    srv.close()
    await new Promise((r) => setTimeout(r, 50))
    expect(await portOpen(`http://127.0.0.1:${port}`)).toBe(false)
  })

  it('laeuft bereits -> kein spawn', async () => {
    const { srv, port } = await listen()
    const r = await ensureSearxng(`http://127.0.0.1:${port}`, 'X:\gibt-es-nicht')
    srv.close()
    expect(r.reason).toBe('laeuft')
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('Ordner fehlt -> nicht_gefunden, kein spawn', async () => {
    const r = await ensureSearxng('http://127.0.0.1:1', 'X:\gibt-es-nicht')
    expect(r.reason).toBe('nicht_gefunden')
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('startet pythonw unsichtbar mit run_searxng.py (Windows)', async () => {
    const plat = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: 'win32' })
    onTestFinished(() => { Object.defineProperty(process, 'platform', plat) })
    const dir = mkdtempSync(join(tmpdir(), 'sx-'))
    mkdirSync(join(dir, 'venv', 'Scripts'), { recursive: true })
    writeFileSync(join(dir, 'venv', 'Scripts', 'pythonw.exe'), '')
    writeFileSync(join(dir, 'run_searxng.py'), '')
    spawnMock.mockReturnValue({ unref: vi.fn() })
    const r = await ensureSearxng('http://127.0.0.1:1', dir)
    expect(r.reason).toBe('gestartet')
    const [exe, args, opts] = spawnMock.mock.calls[0]
    expect(exe).toBe(join(dir, 'venv', 'Scripts', 'pythonw.exe'))
    expect(args).toEqual([join(dir, 'run_searxng.py')])
    expect(opts).toMatchObject({ windowsHide: true, detached: true, cwd: dir })
  })

  // ---- Linux-Port ----
  const asLinux = (): void => {
    const plat = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: 'linux' })
    onTestFinished(() => { Object.defineProperty(process, 'platform', plat) })
  }

  it('Linux: venv/bin/python + run_searxng.py, ohne Fenster-Optionen-Abhaengigkeit', async () => {
    asLinux()
    const dir = mkdtempSync(join(tmpdir(), 'sx-'))
    mkdirSync(join(dir, 'venv', 'bin'), { recursive: true })
    writeFileSync(join(dir, 'venv', 'bin', 'python'), '')
    writeFileSync(join(dir, 'run_searxng.py'), '')
    spawnMock.mockReturnValue({ unref: vi.fn() })
    const r = await ensureSearxng('http://127.0.0.1:1', { searxngDir: dir })
    expect(r.reason).toBe('gestartet')
    const [exe, args, opts] = spawnMock.mock.calls[0]
    expect(exe).toBe(join(dir, 'venv', 'bin', 'python'))
    expect(args).toEqual([join(dir, 'run_searxng.py')])
    expect(opts).toMatchObject({ detached: true, cwd: dir })
  })

  it('Linux: pip-Installation ohne Skript -> python -m searx.webapp mit SEARXNG_SETTINGS_PATH', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sx-'))
    mkdirSync(join(dir, '.venv', 'bin'), { recursive: true })
    writeFileSync(join(dir, '.venv', 'bin', 'python'), '')
    expect(searxngLaunch(dir, 'linux')).toBeNull() // weder Skript noch settings.yml
    writeFileSync(join(dir, 'settings.yml'), 'use_default_settings: true\n')
    expect(searxngLaunch(dir, 'linux')).toEqual({ exe: join(dir, '.venv', 'bin', 'python'), args: ['-m', 'searx.webapp'], env: { SEARXNG_SETTINGS_PATH: join(dir, 'settings.yml') } })
    // Windows-Layout zaehlt unter Linux nicht
    expect(searxngLaunch(dir, 'win32')).toBeNull()
  })

  it('Standardordner je Plattform; Windows-Pfad aus gemeinsamen Einstellungen wird unter Linux ignoriert', async () => {
    expect(defaultSearxngDir('win32', 'C:\\Users\\anna')).toBe('C:\\Users\\anna\\searxng')
    expect(defaultSearxngDir('linux', '/home/test')).toBe('/home/test/searxng')
    asLinux()
    const r = await ensureSearxng('http://127.0.0.1:1', { searxngDir: 'D:\\Programme\\searxng' })
    expect(r.reason).toBe('nicht_gefunden')
    expect(r.detail).not.toContain('D:')
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('abgeschaltet -> "aus", kein Portcheck, kein spawn; "nicht gefunden" nur einmal im Log', async () => {
    const r = await ensureSearxng('http://127.0.0.1:1', { searxngAutoStart: false, searxngDir: '/gibt/es/nicht' })
    expect(r).toEqual({ started: false, reason: 'aus' })
    expect(spawnMock).not.toHaveBeenCalled()
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    logSearxng('', { started: false, reason: 'nicht_gefunden', detail: '/x' })
    logSearxng('', { started: false, reason: 'nicht_gefunden', detail: '/x' })
    logSearxng('', { started: false, reason: 'laeuft' })
    expect(log).toHaveBeenCalledTimes(2)
    log.mockRestore()
  })
})
