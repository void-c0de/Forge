// Pruefung Dual-Boot/Linux-Port: Rundweg Windows -> Linux -> Windows, Windows ohne Regel unveraendert, run_command-Zeitlimit
// mit Hintergrundprozessen (bash). Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { delocalizeSettings, localizeSettings, mapPath } from '../src/core/paths/map'
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '../src/core/types'
import { runShell } from '../src/core/tools/run_command'
import { resolveLlamaSwapPaths } from '../src/main/server'

const RULES = [{ windows: 'C:\\', linux: '/mnt/windows' }]

function winRaw(): Settings {
  const s = SettingsSchema.parse({}) as Settings
  s.server.exePath = 'C:\\ki\\llama-swap.exe'
  s.server.configPath = 'C:\\ki\\llama-swap.yaml'
  s.web.searxngDir = 'D:\\searxng'
  s.web.saveDir = 'D:\\web'
  s.knowledge.sources = [{ id: 'a', name: 'SDK', path: 'C:\\SDK\\include', enabled: true, provider: 'local' } as never]
  s.memory.learnDir = 'C:\\Users\\test\\Lernen'
  s.ui.pinnedProjects = ['C:\\Users\\test\\proj', 'D:\\ohneRegel']
  s.data = { pathMap: RULES, perOs: {} }
  return s
}

describe('Rundweg Einstellungen', () => {
  it('Windows -> Linux (unveraendert gespeichert) -> Windows: verlustfrei', () => {
    const raw = winRaw()
    const winView = localizeSettings(raw, 'win32')
    const lin = localizeSettings(raw, 'linux')
    expect(lin.server.exePath).toBe('')
    expect(lin.knowledge.sources[0]!.path).toBe('/mnt/windows/SDK/include')
    const raw2 = delocalizeSettings(lin, raw, 'linux')
    const winView2 = localizeSettings(raw2, 'win32')
    expect(winView2.server).toEqual(winView.server)
    expect(winView2.web.searxngDir).toBe('D:\\searxng')
    expect(winView2.web.saveDir).toBe('D:\\web')
    expect(winView2.knowledge.sources[0]!.path).toBe('C:\\SDK\\include')
    expect(winView2.memory.learnDir).toBe('C:\\Users\\test\\Lernen')
    expect(winView2.ui.pinnedProjects).toEqual(['C:\\Users\\test\\proj', 'D:\\ohneRegel'])
  })
  it('Linux-Werte bleiben nach Windows-Speichern erhalten', () => {
    const raw = winRaw()
    const lin = localizeSettings(raw, 'linux')
    lin.server.exePath = '/opt/llama-swap'
    const raw2 = delocalizeSettings(lin, raw, 'linux')
    const win = localizeSettings(raw2, 'win32')
    const raw3 = delocalizeSettings(win, raw2, 'win32')
    expect(localizeSettings(raw3, 'linux').server.exePath).toBe('/opt/llama-swap')
    expect(raw3.server.exePath).toBe('C:\\ki\\llama-swap.exe')
  })
  it('Windows ohne Zuordnung: Einstellungen unveraendert (ausser data)', () => {
    const raw = SettingsSchema.parse({ server: { exePath: 'C:\\x.exe' }, ui: { pinnedProjects: ['C:\\a', 'c:\\A'] } }) as Settings
    const v = localizeSettings(raw, 'win32')
    expect(v.server.exePath).toBe('C:\\x.exe')
    expect(v.ui.pinnedProjects).toEqual(raw.ui.pinnedProjects)
    const back = delocalizeSettings(v, raw, 'win32')
    expect({ ...back, data: undefined }).toEqual({ ...raw, data: undefined })
  })
  it('mapPath Rundweg mit Klein-Laufwerk und Schluss-Trenner', () => {
    const l = mapPath('c:\\Users\\test\\proj\\', RULES, 'linux')
    expect(l).toBe('/mnt/windows/Users/test/proj')
    expect(mapPath(l, RULES, 'win32')).toBe('C:\\Users\\test\\proj')
    expect(mapPath('/mnt/windows2/x', RULES, 'win32')).toBe('/mnt/windows2/x')
  })
})

describe('Windows-Regression (vorgetaeuscht)', () => {
  it('llama-swap-Pfade unter Windows: im Benutzerordner', () => {
    const vorher = process.env['USERPROFILE']
    try {
      process.env['USERPROFILE'] = 'C:\\Users\\anna'
      expect(resolveLlamaSwapPaths({ exePath: '', configPath: '' }, 'win32')).toEqual({
        exe: 'C:\\Users\\anna\\llama-swap\\llama-swap.exe', config: 'C:\\Users\\anna\\llama-swap\\config.yaml'
      })
    } finally { if (vorher === undefined) delete process.env['USERPROFILE']; else process.env['USERPROFILE'] = vorher }
    expect(resolveLlamaSwapPaths({ exePath: '/home/x', configPath: '' }, 'win32').exe).toBe('/home/x')
    expect(DEFAULT_SETTINGS.server.exePath).toBe('')
  })
})

describe('run_command unter bash', () => {
  it('Zeitlimit beendet auch Hintergrund-Enkel, die die Ausgabe offen halten', async () => {
    if (process.platform === 'win32') return
    const cwd = await mkdtemp(join(tmpdir(), 'forge-rv-'))
    const t0 = Date.now()
    const r = await Promise.race([
      runShell('sleep 30 & echo gestartet', cwd, 1),
      new Promise<null>((res) => setTimeout(() => res(null), 8000))
    ])
    expect(r, 'runShell haengt').not.toBeNull()
    expect(r!.output).toContain('gestartet')
    expect(Date.now() - t0).toBeLessThan(8000)
  }, 15000)
  it('bash-Syntax und Umlaute', async () => {
    if (process.platform === 'win32') return
    const cwd = await mkdtemp(join(tmpdir(), 'forge-rv-'))
    const r = await runShell('a=(1 2 3); echo "${#a[@]} Größe"; [[ -d . ]] && echo ok', cwd, 10)
    expect(r.code).toBe(0)
    expect(r.output).toContain('3 Größe')
    expect(r.output).toContain('ok')
  })
  it('Abbruch beendet die ganze Gruppe', async () => {
    if (process.platform === 'win32') return
    const cwd = await mkdtemp(join(tmpdir(), 'forge-rv-'))
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 300)
    const t0 = Date.now()
    await runShell('sleep 20 | cat', cwd, 60, ac.signal)
    expect(Date.now() - t0).toBeLessThan(5000)
  })
})
