// Welle 15: Electron-Seite des Updaters (src/main/updater-wire.ts) - Token verschluesselt per safeStorage (Attrappe), nie in
// settings.json, Rueckfall ohne Schluesselbund, IPC-Kanaele nur lokal (nicht im Fernzugriff), Einstellungen "updates"
// bleiben bei alten Absendern erhalten. Kein echter Token, kein Netz (fetch ist eine Attrappe mit 401).
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, existsSync, rmSync, statSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({
  dir: '',
  available: true,
  backend: 'gnome_libsecret',
  handlers: new Map<string, (...a: unknown[]) => unknown>(),
  sent: [] as { ch: string; payload: unknown }[],
  fetched: [] as string[]
}))
vi.mock('electron', () => {
  const xor = (b: Buffer): Buffer => Buffer.from(b.map((x) => x ^ 0x5a))
  return {
    app: { isPackaged: false, quit: () => undefined, relaunch: () => undefined },
    BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (ch: string, payload: unknown) => h.sent.push({ ch, payload }) } }] },
    ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => h.handlers.set(ch, fn) },
    safeStorage: {
      isEncryptionAvailable: () => h.available,
      getSelectedStorageBackend: () => h.backend,
      encryptString: (s: string) => Buffer.concat([Buffer.from('ENC:'), xor(Buffer.from(s, 'utf8'))]),
      decryptString: (b: Buffer) => {
        if (!b.subarray(0, 4).equals(Buffer.from('ENC:'))) throw new Error('kaputt')
        return xor(b.subarray(4)).toString('utf8')
      }
    }
  }
})
vi.mock('../src/main/settings', () => ({
  defaultDataDir: () => h.dir,
  loadSettings: () => ({ updates: { autoCheck: true } })
}))
vi.mock('../src/main/runs', () => ({ anyRunLive: () => false }))

import { readUpdateToken, writeUpdateToken, normalizeToken, registerUpdaterIpc, updater, resetUpdateTokenCache, sendTokenToDevice } from '../src/main/updater-wire'
import { IPC } from '../src/core/ipc-channels'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../src/main/remote'
import { SettingsSchema, type UpdateStatus } from '../src/core/types'

const TOKEN = 'github_pat_ERFUNDEN_wire_test_456'
const base = mkdtempSync(join(tmpdir(), 'forge-w15-wire-'))

beforeEach(() => {
  h.dir = mkdtempSync(join(base, 'd-'))
  h.available = true
  h.backend = 'gnome_libsecret'
  h.sent.length = 0
  h.fetched.length = 0
  resetUpdateTokenCache()
  vi.stubGlobal('fetch', async (url: string) => { h.fetched.push(String(url)); return new Response('{"message":"Bad credentials"}', { status: 401 }) })
})
afterAll(() => { vi.unstubAllGlobals(); rmSync(base, { recursive: true, force: true }) })

describe('Update-Token (safeStorage)', () => {
  it('verschluesselt gespeichert, nicht im Klartext, Datei nur fuer den Benutzer', () => {
    const t = writeUpdateToken(`  ${TOKEN}  `)
    expect(t).toEqual({ value: TOKEN, encrypted: true })
    const p = join(h.dir, 'update-token.json')
    const raw = readFileSync(p, 'utf8')
    expect(raw).not.toContain(TOKEN)
    expect(JSON.parse(raw)).toMatchObject({ v: 1, mode: 'safeStorage' })
    if (process.platform !== 'win32') expect(statSync(p).mode & 0o077).toBe(0)
    expect(readUpdateToken().value).toBe(TOKEN)
  })

  it('Linux ohne Schluesselbund (basic_text) bzw. ohne Verschluesselung: gespeichert, aber als "nicht verschluesselt" gemeldet', () => {
    h.backend = 'basic_text'
    expect(writeUpdateToken(TOKEN)).toEqual({ value: TOKEN, encrypted: false })
    h.available = false
    expect(writeUpdateToken(TOKEN)).toEqual({ value: TOKEN, encrypted: false })
    expect(JSON.parse(readFileSync(join(h.dir, 'update-token.json'), 'utf8')).mode).toBe('plain')
  })

  it('nicht entschluesselbar (anderes System): unreadable statt Absturz; leer = loeschen; Eingabe wird geprueft', () => {
    const p = join(h.dir, 'update-token.json')
    writeFileSync(p, JSON.stringify({ v: 1, mode: 'safeStorage', data: Buffer.from('FREMD').toString('base64') }))
    resetUpdateTokenCache()
    expect(readUpdateToken()).toEqual({ value: '', encrypted: false, unreadable: true })
    writeUpdateToken('')
    expect(existsSync(p)).toBe(false)
    expect(readUpdateToken()).toEqual({ value: '', encrypted: false })
    expect(() => normalizeToken('github_pat_a b')).toThrow(/Leerzeichen/)
    expect(() => normalizeToken('x'.repeat(401))).toThrow(/zu lang/)
    expect(normalizeToken('   ')).toBe('')
  })

  it('Pruefung Welle 15: unsichtbare Zeichen aus dem Kopieren bzw. Umlaute werden abgelehnt (sonst irrefuehrend "keine Internetverbindung")', () => {
    expect(() => normalizeToken('github_pat_ERFUNDEN\u200bABC')).toThrow(/unsichtbare oder ungültige Zeichen/)
    expect(() => normalizeToken('github_pat_ERFÜNDEN')).toThrow(/unsichtbare oder ungültige Zeichen/)
    expect(normalizeToken(' github_pat_Erfunden_09 ')).toBe('github_pat_Erfunden_09')
    expect(() => writeUpdateToken('github_pat_\u200b')).toThrow()
    expect(existsSync(join(h.dir, 'update-token.json'))).toBe(false)
  })

  it('Pruefung Welle 15: auch ohne Schluesselbund liegt die Datei nie lesbar fuer andere (keine tmp-Reste)', () => {
    h.available = false
    writeUpdateToken(TOKEN)
    const p = join(h.dir, 'update-token.json')
    if (process.platform !== 'win32') expect(statSync(p).mode & 0o077).toBe(0)
    expect(readdirSync(h.dir)).toEqual(['update-token.json'])
  })
})

describe('IPC und Fernzugriff', () => {
  it('Kanaele registriert; setToken prueft sofort (hier 401 -> klare Meldung), Status nur an lokale Fenster, ohne Token-Wert', async () => {
    registerUpdaterIpc()
    for (const ch of [IPC.UPDATE_STATUS, IPC.UPDATE_CHECK, IPC.UPDATE_INSTALL, IPC.UPDATE_CANCEL, IPC.UPDATE_SET_TOKEN]) expect(h.handlers.has(ch)).toBe(true)
    const s = (await h.handlers.get(IPC.UPDATE_SET_TOKEN)!({}, { token: TOKEN })) as UpdateStatus
    expect(h.fetched.length).toBeGreaterThan(0)
    expect(h.fetched.every((u) => u.startsWith('https://api.github.com/repos/void-c0de/Forge/'))).toBe(true)
    expect(s.token.invalid).toBe(true)
    expect(s.message).toMatch(/^Der Zugang für Updates ist abgelaufen oder ungültig – neuen eintragen/)
    expect(h.sent.every((x) => x.ch === IPC.UPDATE_STATUS_CHANGED)).toBe(true)
    expect(JSON.stringify(h.sent)).not.toContain(TOKEN)
    // Entwicklungsumgebung (nicht gepackt): kein Austausch
    expect(() => h.handlers.get(IPC.UPDATE_INSTALL)!({}, { whenIdle: false })).toThrow()
    updater.stop()
  })

  it('Update-Kanaele sind NICHT ueber den Fernzugriff erreichbar und werden nicht an die App weitergeleitet', () => {
    for (const ch of [IPC.UPDATE_STATUS, IPC.UPDATE_CHECK, IPC.UPDATE_INSTALL, IPC.UPDATE_CANCEL, IPC.UPDATE_SET_TOKEN]) expect(ALLOWED_CALLS.has(ch)).toBe(false)
    expect(FORWARD_EVENTS.has(IPC.UPDATE_STATUS_CHANGED)).toBe(false)
  })

  it('Welle 15 (App): Token an genau ein Handy - nur der gespeicherte Token, nur ueber pushToDevice, Kanal nie im Fernzugriff', () => {
    const pushed: { id: string; ch: string; payload: unknown }[] = []
    const push = (id: string, ch: string, payload: unknown): { device: string } => { pushed.push({ id, ch, payload }); return { device: 'Testhandy' } }
    expect(() => sendTokenToDevice({ clientId: 'c1' }, push)).toThrow(/Kein Zugang für Updates eingetragen/)
    expect(() => sendTokenToDevice({}, push)).toThrow()
    writeUpdateToken(TOKEN)
    expect(sendTokenToDevice({ clientId: 'c1' }, push)).toEqual({ device: 'Testhandy' })
    expect(pushed).toHaveLength(1)
    expect(pushed[0].id).toBe('c1')
    expect(pushed[0].ch).toBe(IPC.UPDATE_TOKEN_PUSH)
    expect((pushed[0].payload as { token: string }).token).toBe(TOKEN)
    // Die App darf den Token nicht abrufen und er geht nie an alle Geraete
    expect(ALLOWED_CALLS.has(IPC.UPDATE_SEND_TOKEN)).toBe(false)
    expect(FORWARD_EVENTS.has(IPC.UPDATE_TOKEN_PUSH)).toBe(false)
    expect(h.sent.some((x) => JSON.stringify(x).includes(TOKEN))).toBe(false)
  })

  it('Einstellungen: Abschnitt "updates" mit automatischer Pruefung an (Standard); der Token steht nie darin', () => {
    const s = SettingsSchema.parse({})
    expect(s.updates).toEqual({ autoCheck: true })
    expect(JSON.stringify(s)).not.toMatch(/github_pat/)
    expect(SettingsSchema.parse({ updates: { autoCheck: false } }).updates.autoCheck).toBe(false)
  })
})

describe('Quelltext-Pruefungen', () => {
  const read = (p: string): string => readFileSync(join(import.meta.dirname, '..', p), 'utf8')
  it('settings.ts behaelt "updates", wenn ein alter Absender ihn nicht kennt; remote.ts uebernimmt ihn nie aus der App', () => {
    expect(read('src/main/settings.ts')).toMatch(/!\('updates' in s\)\) s = \{ \.\.\.\(s as object\), updates: current\.updates \}/)
    expect(read('src/main/remote.ts')).toContain("n['updates'] = cur['updates']")
  })
  it('index.ts startet die Pruefung nicht im E2E-Modus und stoppt sie beim Beenden', () => {
    const t = read('src/main/index.ts')
    expect(t).toMatch(/\.\.\.\(e2e \? \[\] : \[[^\]]*startUpdater\(\)/) // Welle 74: kurz nach dem Start (afterStart)
    expect(t).toContain('updater.stop()')
  })
  it('Pruefung Welle 15: Hilfsskript mit helperSpawnOptions (unsichtbar, nicht losgeloest), Fehler/Exit abgefangen', () => {
    const t = read('src/main/updater-wire.ts')
    expect(t).toContain('spawn(cmd, args, helperSpawnOptions(cleanChildEnv(process.env, env), cwd))')
    expect(t).toContain("child.once('error', reject)")
    expect(t).toContain("child.once('exit', (code) => resolve(code))")
    expect(t).not.toMatch(/detached: true/)
  })
  it('CLAUDE.md Regel 5 nennt die Ausnahme Update-Pruefung', () => {
    expect(read('CLAUDE.md')).toMatch(/Update-Pruefung bei GitHub \(auch ohne Token, abschaltbar/)
  })
  it('PC und Handy nennen sich bei GitHub gleich und nur „Forge-Updater“ (so steht es in den Hilfetexten und in SPEC.md)', () => {
    expect(read('src/main/updater.ts')).toContain("'User-Agent': 'Forge-Updater'")
    expect(read('mobile/android/app/src/main/java/de/forge/remote/ForgeUpdatePlugin.java')).toContain('UA = "Forge-Updater"')
  })
})
