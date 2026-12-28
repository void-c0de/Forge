// Welle 74 (leicht): Der Server-Stand fuer die Anzeige (ServerManager.peek) startet keine Hilfsprogramme, solange sich nichts aendert.
// node:child_process ist gemockt - hier startet nie ein echter Prozess. Nur erfundene Testdaten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
import { execFile } from 'node:child_process'
import { ServerManager } from '../src/main/server'
import { DEFAULT_SETTINGS } from '../src/core/types'

const exec = vi.mocked(execFile) as unknown as ReturnType<typeof vi.fn>
let dir = '', antwortet = true, prozesse = '', baseUrl = 'http://127.0.0.1:8080'
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w74-last-'))
  Object.defineProperty(process, 'platform', { value: 'win32' })
  antwortet = true
  prozesse = '"llama-swap.exe","4711","Console","1","9.000 K"\r\n'
  baseUrl = 'http://127.0.0.1:8080'
  exec.mockReset().mockImplementation((cmd: string, _a: string[], _o: unknown, cb: (e: unknown, out: string) => void) =>
    cb(null, /tasklist/i.test(cmd) ? prozesse : antwortet ? '  TCP    127.0.0.1:8080         0.0.0.0:0              ABHÖREN         4711\r\n' : ''))
  vi.stubGlobal('fetch', vi.fn(async () => { if (!antwortet) throw new TypeError('fetch failed'); return new Response('{}', { status: 200 }) }))
})
afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})
const manager = (): ServerManager => new ServerManager({ getSettings: () => ({ model: { ...DEFAULT_SETTINGS.model, baseUrl }, server: { ...DEFAULT_SETTINGS.server } }), logDir: () => dir } as unknown as ConstructorParameters<typeof ServerManager>[0])

describe('Windows: Server-Stand ohne Dauerlast', () => {
  it('20 Abfragen im Leerlauf: tasklist/netstat laufen einmal, danach nie wieder', async () => {
    const m = manager()
    const a = await m.peek()
    expect(a.state).toBe('foreign')
    const n = exec.mock.calls.length
    expect(n).toBeGreaterThan(0)
    for (let i = 0; i < 20; i++) expect(await m.peek()).toEqual(a)
    expect(exec.mock.calls.length).toBe(n)
  })

  it('Server faellt aus bzw. die Adresse wechselt: einmal genau nachsehen', async () => {
    const m = manager()
    await m.peek()
    antwortet = false
    prozesse = ''
    const n = exec.mock.calls.length
    expect((await m.peek()).state).toBe('stopped')
    const n2 = exec.mock.calls.length
    expect(n2).toBeGreaterThan(n)
    await m.peek()
    expect(exec.mock.calls.length).toBe(n2)
    baseUrl = 'http://127.0.0.1:9999'
    await m.peek()
    expect(exec.mock.calls.length).toBeGreaterThan(n2)
  })

  it('genauer Stand (Server-Fenster, Starten) sieht immer nach', async () => {
    const m = manager()
    await m.status()
    const n = exec.mock.calls.length
    await m.status()
    expect(exec.mock.calls.length).toBeGreaterThan(n)
  })
})
