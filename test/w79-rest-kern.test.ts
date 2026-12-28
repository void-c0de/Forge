// Welle 79, kleine Mängel, Hauptprozess: gemeinsame Frist im Papierkorb, Doktor ohne nutzlosen Knopf und ohne doppelten Pfad. Erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', handlers: new Map<string, (...a: unknown[]) => unknown>() }))
vi.mock('electron', () => ({
  app: { on: () => undefined }, ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => { h.handlers.set(ch, fn) } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }
}))
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => ({ ui: {} }), saveSettings: (s: unknown) => s
}))
vi.mock('../src/main/runs', () => ({ listRuns: () => [], isSessionRunBusy: () => false }))
vi.mock('../src/main/services', () => ({ broadcast: () => undefined }))
vi.mock('../src/main/backups', () => ({ backupStore: () => null, finishRunBackup: () => undefined, onRunFilesChanged: () => undefined, attachBackupStore: () => undefined }))

import { IPC } from '../src/core/ipc-channels'
import { TRASH_PURGE_GRACE_MS, TRASH_UNDO_MS, type ServerStatus } from '../src/core/types'
import { serverItem } from '../src/main/doctor'
import { createSession, trashedSessionIds } from '../src/main/sessions'
import { registerSessionExtrasIpc } from '../src/main/session-extras'

beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-w79-')) })
afterEach(() => { vi.useRealTimers(); rmSync(h.dir, { recursive: true, force: true }) })

describe('Papierkorb: ein „Rückgängig“ für alle', () => {
  it('kommt ein weiterer Chat dazu, bekommen die wartenden wieder die volle Frist; danach sind beide weg', () => {
    vi.useFakeTimers()
    registerSessionExtrasIpc()
    const trash = h.handlers.get(IPC.SESSION_TRASH)!, restore = h.handlers.get(IPC.SESSION_RESTORE)!
    const [a, b] = [createSession(h.dir, 'auto', 'm'), createSession(h.dir, 'auto', 'm')]
    trash({}, a.id)
    vi.advanceTimersByTime(TRASH_UNDO_MS - 1000)
    trash({}, b.id)
    vi.advanceTimersByTime(TRASH_UNDO_MS)
    expect(trashedSessionIds().sort()).toEqual([a.id, b.id].sort())
    expect(restore({}, a.id)).toMatchObject({ id: a.id })
    vi.advanceTimersByTime(TRASH_PURGE_GRACE_MS + 10)
    expect(trashedSessionIds()).toEqual([])
    expect(() => restore({}, b.id)).toThrow(/^Der Chat ist schon endgültig gelöscht/)
  })
})

describe('Doktor: Modell-Server erreichbar', () => {
  const st: ServerStatus = { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: '/erfunden/logs/a.log', startedAt: null }
  const einstellungen = { kind: 'open-settings', tab: 'server' }
  it('fehlt Programm oder Konfiguration, führt der Knopf in die Einstellungen statt zu starten', () => {
    for (const s of [{ ...st }, { ...st, state: 'error' as const, error: { code: 'not_found' as const, message: 'nicht gefunden', hint: 'Pfad prüfen.' } }]) for (const auto of [true, false]) {
      const i = serverItem(s, auto, true)
      expect(i.action).toMatchObject(einstellungen)
      expect(i.fix).toBe('Erst das Programm bzw. die Konfiguration eintragen, siehe oben.')
    }
    expect(serverItem(st, true).action).toMatchObject({ kind: 'start-server' })
    expect(serverItem(st, true).fix).toContain('die Zeile „Modell-Server ist aus“ unten links')
  })
  it('der Pfad zum Protokoll steht genau einmal da', () => {
    const fix = (hint: string): string => serverItem({ ...st, state: 'error', error: { code: 'unknown', message: 'x', hint } }, true).fix!
    expect(fix('Was schiefging, steht in der Protokolldatei.')).toBe('Was schiefging, steht in der Protokolldatei. Protokoll: /erfunden/logs/a.log')
    expect(fix('Log: /erfunden/logs/a.log')).toBe('Log: /erfunden/logs/a.log')
  })
})
