// Gemeinsame Daten Windows <-> Linux: reine Pfad-Zuordnung (core/paths/map.ts). Nur erfundene Testpfade.
import { describe, it, expect } from 'vitest'
import {
  delocalizeSettings, isForeignPath, isSafeFileName, localizeSettings, mapPath, mapPathList, mapRecordKeys, normPosix, normWin,
  pathStyle, ruleError, safeFileName, samePathMapped, validRules
} from '../src/core/paths/map'
import { DEFAULT_SETTINGS, SettingsSchema, type PathMapRule, type Settings } from '../src/core/types'

const RULES: PathMapRule[] = [
  { windows: 'C:\\', linux: '/mnt/windows' },
  { windows: 'E:\\', linux: '/mnt/daten/' },
  { windows: 'C:\\Users\\testnutzer\\Projekte', linux: '/home/testnutzer/projekte' }, // spezifischer als C:\
  { windows: '\\\\nas\\freigabe', linux: '/mnt/nas' }
]
const toLinux = (p: string): string => mapPath(p, RULES, 'linux')
const toWin = (p: string): string => mapPath(p, RULES, 'win32')

describe('pathStyle / Normalisierung', () => {
  it('erkennt Laufwerk, UNC und Linux-Pfade', () => {
    expect(pathStyle('C:\\x')).toBe('windows')
    expect(pathStyle('c:/x')).toBe('windows')
    expect(pathStyle('D:')).toBe('windows')
    expect(pathStyle('\\\\nas\\freigabe\\a')).toBe('windows')
    expect(pathStyle('/home/a')).toBe('posix')
    expect(pathStyle('relativ/pfad')).toBeNull()
    expect(pathStyle('')).toBeNull()
  })
  it('normalisiert Trenner, Schluss-Trenner und Laufwerksbuchstaben', () => {
    expect(normWin('c:/Users//a/')).toBe('C:\\Users\\a')
    expect(normWin('C:\\')).toBe('C:')
    expect(normWin('//nas/freigabe/')).toBe('\\\\nas\\freigabe')
    expect(normPosix('/mnt//daten/')).toBe('/mnt/daten')
    expect(normPosix('/')).toBe('/')
  })
  it('isForeignPath', () => {
    expect(isForeignPath('C:\\a', 'linux')).toBe(true)
    expect(isForeignPath('/a', 'win32')).toBe(true)
    expect(isForeignPath('C:\\a', 'win32')).toBe(false)
    expect(isForeignPath('rel', 'linux')).toBe(false)
  })
})

describe('mapPath Windows -> Linux', () => {
  it('Laufwerksbuchstaben', () => {
    expect(toLinux('C:\\Windows\\System32')).toBe('/mnt/windows/Windows/System32')
    expect(toLinux('E:\\Daten\\docs')).toBe('/mnt/daten/Daten/docs')
    expect(toLinux('C:\\')).toBe('/mnt/windows')
    expect(toLinux('C:')).toBe('/mnt/windows')
  })
  it('Gross-/Kleinschreibung und "/" auf der Windows-Seite egal', () => {
    expect(toLinux('c:\\windows\\x')).toBe('/mnt/windows/windows/x')
    expect(toLinux('e:/Daten/docs/')).toBe('/mnt/daten/Daten/docs')
  })
  it('laengste (spezifischste) Regel gewinnt', () => {
    expect(toLinux('C:\\Users\\testnutzer\\Projekte\\forge')).toBe('/home/testnutzer/projekte/forge')
    expect(toLinux('c:\\users\\TESTNUTZER\\projekte')).toBe('/home/testnutzer/projekte')
    expect(toLinux('C:\\Users\\testnutzer\\Downloads')).toBe('/mnt/windows/Users/testnutzer/Downloads')
  })
  it('nur an Pfadgrenzen (C:\\Users\\testnutzer\\ProjekteAlt ist nicht ...\\Projekte)', () => {
    expect(toLinux('C:\\Users\\testnutzer\\ProjekteAlt\\x')).toBe('/mnt/windows/Users/testnutzer/ProjekteAlt/x')
  })
  it('UNC', () => {
    expect(toLinux('\\\\nas\\freigabe\\buch.pdf')).toBe('/mnt/nas/buch.pdf')
    expect(toLinux('\\\\NAS\\Freigabe')).toBe('/mnt/nas')
    expect(toLinux('\\\\anderer\\freigabe\\x')).toBe('\\\\anderer\\freigabe\\x')
  })
  it('nicht passende Pfade bleiben unveraendert', () => {
    expect(toLinux('G:\\spiele\\x')).toBe('G:\\spiele\\x')
    expect(toLinux('/home/a')).toBe('/home/a') // schon Linux
    expect(toLinux('relativ\\pfad')).toBe('relativ\\pfad')
    expect(mapPath('C:\\x', [], 'linux')).toBe('C:\\x')
  })
})

describe('mapPath Linux -> Windows', () => {
  it('Einhaengepunkte', () => {
    expect(toWin('/mnt/windows/Users/a/b')).toBe('C:\\Users\\a\\b')
    expect(toWin('/mnt/windows')).toBe('C:\\')
    expect(toWin('/mnt/daten/Daten')).toBe('E:\\Daten')
    expect(toWin('/home/testnutzer/projekte/forge/src')).toBe('C:\\Users\\testnutzer\\Projekte\\forge\\src')
    expect(toWin('/mnt/nas/x/y')).toBe('\\\\nas\\freigabe\\x\\y')
  })
  it('Linux-Seite ist exakt (Gross/Klein, Pfadgrenzen)', () => {
    expect(toWin('/mnt/Windows/x')).toBe('/mnt/Windows/x')
    expect(toWin('/mnt/windowsalt/x')).toBe('/mnt/windowsalt/x')
    expect(toWin('/home/anderer/x')).toBe('/home/anderer/x')
    expect(toWin('C:\\schon\\windows')).toBe('C:\\schon\\windows')
  })
  it('Wurzel "/" als Linux-Seite', () => {
    expect(mapPath('/etc/hosts', [{ windows: 'Z:\\', linux: '/' }], 'win32')).toBe('Z:\\etc\\hosts')
    expect(mapPath('Z:\\etc\\hosts', [{ windows: 'Z:\\', linux: '/' }], 'linux')).toBe('/etc/hosts')
  })
})

describe('Hin- und Rueckweg verlustfrei', () => {
  const winPaths = ['C:\\Users\\testnutzer\\Projekte\\forge', 'C:\\Users\\testnutzer\\Downloads\\a b\\c.md', 'E:\\Daten\\docs', '\\\\nas\\freigabe\\x', 'C:\\', 'G:\\ohne\\regel']
  for (const p of winPaths) it(`Windows: ${p}`, () => expect(toWin(toLinux(p))).toBe(p))
  const linuxPaths = ['/mnt/windows/Users/x', '/mnt/daten/Daten/äöü ß', '/home/testnutzer/projekte/forge', '/mnt/nas/x', '/opt/ohne/regel']
  for (const p of linuxPaths) it(`Linux: ${p}`, () => expect(toLinux(toWin(p))).toBe(p))
  it('idempotent', () => {
    expect(toLinux(toLinux('C:\\a'))).toBe('/mnt/windows/a')
    expect(toWin(toWin('/mnt/windows/a'))).toBe('C:\\a')
  })
})

describe('Regeln pruefen', () => {
  it('ruleError', () => {
    expect(ruleError({ windows: 'C:\\', linux: '/mnt/c' })).toBeNull()
    expect(ruleError({ windows: '\\\\nas\\f', linux: '/mnt/nas' })).toBeNull()
    expect(ruleError({ windows: '', linux: '' })).toMatch(/Leere/)
    expect(ruleError({ windows: 'Projekte', linux: '/mnt/c' })).toMatch(/Windows-Seite/)
    expect(ruleError({ windows: 'C:\\', linux: 'mnt/c' })).toMatch(/Linux-Seite/)
  })
  it('ungueltige Regeln werden ignoriert', () => {
    expect(validRules([{ windows: 'x', linux: '/a' }, { windows: 'c:/', linux: '/mnt/c/' }])).toEqual([{ windows: 'C:', linux: '/mnt/c' }])
    expect(mapPath('C:\\a', [{ windows: 'C:', linux: 'kaputt' }], 'linux')).toBe('C:\\a')
  })
})

describe('Listen und Schluessel', () => {
  it('samePathMapped', () => {
    expect(samePathMapped('C:\\Users\\A', '/mnt/windows/Users/A', RULES, 'linux')).toBe(true)
    expect(samePathMapped('C:\\Users\\A', 'c:/users/a/', RULES, 'win32')).toBe(true)
    expect(samePathMapped('/home/a', '/home/A', RULES, 'linux')).toBe(false)
  })
  it('mapPathList entfernt Doppelte (gleicher Ort)', () => {
    expect(mapPathList(['C:\\Users\\a', '/mnt/windows/Users/a', 'E:\\x'], RULES, 'linux')).toEqual(['/mnt/windows/Users/a', '/mnt/daten/x'])
  })
  it('mapRecordKeys (learned-files.json)', () => {
    expect(mapRecordKeys({ 'C:\\notizen\\a.md': 1, '/opt/b.md': 2 }, RULES, 'linux')).toEqual({ '/mnt/windows/notizen/a.md': 1, '/opt/b.md': 2 })
  })
})

describe('Einstellungen aufbereiten/zurueckfuehren', () => {
  const winSaved = (): Settings =>
    SettingsSchema.parse({
      ...DEFAULT_SETTINGS,
      server: { ...DEFAULT_SETTINGS.server, exePath: 'C:\\ki\\llama-swap.exe', configPath: 'C:\\ki\\llama-swap.yaml' },
      web: { ...DEFAULT_SETTINGS.web, saveDir: 'G:\\web' },
      knowledge: { ...DEFAULT_SETTINGS.knowledge, sources: [{ id: 'q1', name: 'Doku', path: 'E:\\Daten\\docs', enabled: true, exts: [] }] },
      memory: { ...DEFAULT_SETTINGS.memory, learnDir: 'C:\\notizen' },
      ui: { ...DEFAULT_SETTINGS.ui, pinnedProjects: ['C:\\Users\\testnutzer\\Projekte\\forge'] },
      data: { pathMap: RULES, perOs: {} }
    }) as Settings

  it('Windows: unveraendert (wie bisher)', () => {
    const s = winSaved()
    const loc = localizeSettings(s, 'win32')
    expect(loc).toEqual(s)
    expect(delocalizeSettings(loc, s, 'win32')).toEqual(s)
  })

  it('Linux: Pfade abgebildet, systemeigene Felder leer, nicht abbildbarer Speicherordner leer', () => {
    const loc = localizeSettings(winSaved(), 'linux')
    expect(loc.knowledge.sources[0]!.path).toBe('/mnt/daten/Daten/docs')
    expect(loc.memory.learnDir).toBe('/mnt/windows/notizen')
    expect(loc.ui.pinnedProjects).toEqual(['/home/testnutzer/projekte/forge'])
    expect(loc.server.exePath).toBe('')
    expect(loc.server.configPath).toBe('')
    expect(loc.web.saveDir).toBe('')
  })

  it('Linux speichert eigene Werte unter perOs, Windows-Werte bleiben erhalten; Wechsel hin und her verlustfrei', () => {
    const raw = winSaved()
    const loc = localizeSettings(raw, 'linux')
    loc.server.exePath = '/home/testnutzer/llama-swap/llama-swap'
    loc.ui.fontSize = 15
    const savedLinux = delocalizeSettings(loc, raw, 'linux')
    expect(savedLinux.server.exePath).toBe('C:\\ki\\llama-swap.exe')
    expect(savedLinux.server.configPath).toBe('C:\\ki\\llama-swap.yaml')
    expect(savedLinux.web.saveDir).toBe('G:\\web')
    expect(savedLinux.data.perOs['linux']!['server.exePath']).toBe('/home/testnutzer/llama-swap/llama-swap')
    expect(savedLinux.ui.fontSize).toBe(15)
    // Linux liest wieder: eigener Wert
    expect(localizeSettings(savedLinux, 'linux').server.exePath).toBe('/home/testnutzer/llama-swap/llama-swap')
    // Windows liest: Linux-Pfade zurueckgebildet, Windows-Werte unveraendert
    const winLoc = localizeSettings(savedLinux, 'win32')
    expect(winLoc.server.exePath).toBe('C:\\ki\\llama-swap.exe')
    expect(winLoc.knowledge.sources[0]!.path).toBe('E:\\Daten\\docs')
    expect(winLoc.memory.learnDir).toBe('C:\\notizen')
    expect(winLoc.ui.pinnedProjects).toEqual(['C:\\Users\\testnutzer\\Projekte\\forge'])
    expect(winLoc.web.saveDir).toBe('G:\\web')
    // Windows speichert: perOs.linux bleibt
    const savedWin = delocalizeSettings(winLoc, savedLinux, 'win32')
    expect(savedWin.data.perOs['linux']!['server.exePath']).toBe('/home/testnutzer/llama-swap/llama-swap')
    expect(localizeSettings(savedWin, 'linux').server.exePath).toBe('/home/testnutzer/llama-swap/llama-swap')
  })

  it('reine Linux-Installation ohne Windows-Werte', () => {
    const loc = localizeSettings(DEFAULT_SETTINGS, 'linux')
    loc.server.configPath = '/home/x/llama-swap/config.yaml'
    const saved = delocalizeSettings(loc, null, 'linux')
    expect(saved.server.configPath).toBe('')
    expect(localizeSettings(saved, 'linux').server.configPath).toBe('/home/x/llama-swap/config.yaml')
  })

  it('automatische Regel (Datenordner) greift zusaetzlich', () => {
    const s = winSaved()
    s.memory.learnDir = 'D:\\ForgeDaten\\lernen'
    const loc = localizeSettings(s, 'linux', [{ windows: 'D:\\ForgeDaten', linux: '/mnt/d/ForgeDaten' }])
    expect(loc.memory.learnDir).toBe('/mnt/d/ForgeDaten/lernen')
  })
})

describe('Dateinamen fuer beide Systeme', () => {
  it('safeFileName', () => {
    expect(safeFileName('a:b*c?.md')).toBe('a_b_c_.md')
    expect(safeFileName('CON')).toBe('_CON')
    expect(safeFileName('nul.txt')).toBe('_nul.txt')
    expect(safeFileName('name. ')).toBe('name')
    expect(safeFileName('')).toBe('datei')
  })
  it('von Forge erzeugte Namen sind schon sicher', () => {
    for (const n of ['3f2a9c1e-1234-4abc-9def-0123456789ab.json', 'a1b2c3d4.md', 'index.json', '2026-10-13', 'llama-swap-20261013-101500.log', 'learned-files.json', 'forge.lock', 'datadir-roots.json']) {
      expect(isSafeFileName(n)).toBe(true)
    }
  })
})
