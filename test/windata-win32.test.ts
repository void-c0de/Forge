// Windows-Verhalten bleibt unveraendert (process.platform = 'win32' simuliert): kein Wiederfinden ueber die Partition,
// kein Nur-Lesen-Betrieb, kein Nachtragen, keine Einbinde-Befehle - der Datenordner wird bestimmt wie vor dem Dual-Boot-Ausbau.
// Nur Temp-Ordner und erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ appData: '', relocate: 0, merge: 0 }))
vi.mock('electron', () => ({
  app: { getPath: () => h.appData, on: () => undefined, whenReady: () => new Promise(() => undefined) },
  powerMonitor: { on: () => undefined }
}))
vi.mock('../src/main/windata', () => ({ relocateByAnchor: () => { h.relocate++; return null } }))
vi.mock('../src/main/datamerge', () => ({
  mergeLocalInto: () => { h.merge++; throw new Error('darf unter Windows nicht laufen') },
  mergeSummary: () => '',
  addRulesToSettings: () => { h.merge++; return false }
}))

const realPlatform = process.platform
let root = ''
beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  vi.resetModules()
  h.relocate = 0
  h.merge = 0
  root = mkdtempSync(join(tmpdir(), 'forge-win32-'))
  h.appData = join(root, 'Roaming')
})
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
  rmSync(root, { recursive: true, force: true })
})

const base = (): string => join(h.appData, 'Forge')

describe('Windows (simuliert): Datenordner wie bisher', () => {
  it('ohne Zeiger: %APPDATA%\\Forge, kein Nur-Lesen, keine Partitionssuche', async () => {
    const s = await import('../src/main/settings')
    expect(s.dataDir()).toBe(base())
    expect(s.readOnlyDataDir()).toBeNull()
    const st = s.dataDirState()
    expect(st.anchor).toBeNull()
    expect(st.resolved.readOnlyDir).toBeUndefined()
    expect(h.relocate + h.merge).toBe(0)
  })

  it('Zeiger mit Anker (von Linux geschrieben) auf fehlenden Ordner: Standardordner mit Meldung, KEIN Wiederfinden/Einbinden', async () => {
    mkdirSync(base(), { recursive: true })
    const missing = join(root, 'Daten', 'ForgeDaten')
    writeFileSync(join(base(), 'datadir.json'), JSON.stringify({ dir: missing, anchor: { uuid: '1234-ABCD', mount: '/mnt/windows', rel: 'Users/test/AppData/Roaming/Forge', letter: 'C:' } }))
    const s = await import('../src/main/settings')
    expect(s.dataDir()).toBe(base())
    const st = s.dataDirState()
    expect(st.resolved.pointerOk).toBe(false)
    expect(st.resolved.error).toBeTruthy()
    expect(st.anchor).toBeNull()
    expect(h.relocate).toBe(0)
  })

  it('Zeiger auf vorhandenen Ordner: wird benutzt; eine (fremde) Nachtrag-Datei bleibt unangetastet, nichts wird zusammengefuehrt', async () => {
    const shared = join(root, 'Gemeinsam')
    mkdirSync(join(shared, 'memory'), { recursive: true })
    mkdirSync(base(), { recursive: true })
    writeFileSync(join(base(), 'datadir.json'), JSON.stringify({ dir: shared }))
    const pending = JSON.stringify({ target: shared, since: 1 })
    writeFileSync(join(base(), 'nachtragen.json'), pending)
    const s = await import('../src/main/settings')
    expect(s.dataDir()).toBe(shared)
    expect(s.readOnlyDataDir()).toBeNull()
    expect(readFileSync(join(base(), 'nachtragen.json'), 'utf8')).toBe(pending)
    expect(h.relocate + h.merge).toBe(0)
    // Einstellungen landen wie bisher im gemeinsamen Ordner (atomar, UTF-8)
    s.saveSettings(s.loadSettings())
    expect(existsSync(join(shared, 'settings.json'))).toBe(true)
    expect(existsSync(join(base(), 'settings.json'))).toBe(false)
  })
})
