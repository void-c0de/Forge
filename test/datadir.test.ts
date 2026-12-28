// Gemeinsamer Datenordner (src/main/datadir.ts): Zeiger, Pruefung, Sperre, Kopieren, Datenordner je System.
// Nur Temp-Ordner mit erfundenen Testdaten - niemals echte Forge-Daten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acquireLock, checkDir, copyData, isInside, localPath, localPaths, makeLockInfo, readLock, readPointer, readRoots, releaseLock,
  rememberRoot, resolveDataDir, rootsRule, sameLocalPath, setPathRulesProvider, writePointer, LOCK_FILE, POINTER_FILE
} from '../src/main/datadir'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forge-datadir-'))
})
afterEach(() => {
  setPathRulesProvider(null)
  rmSync(root, { recursive: true, force: true })
})

/** Erfundene Forge-Daten anlegen. */
function fakeData(dir: string): void {
  mkdirSync(join(dir, 'sessions'), { recursive: true })
  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(join(dir, 'knowledge'), { recursive: true })
  writeFileSync(join(dir, 'settings.json'), '{"ui":{"fontSize":14}}\n')
  writeFileSync(join(dir, 'projects.json'), '["C:\\\\test\\\\projekt"]\n')
  writeFileSync(join(dir, 'sessions', 'aaaa-1111.json'), '{"id":"aaaa-1111","title":"Testsitzung"}\n')
  writeFileSync(join(dir, 'memory', 'index.json'), '{"version":1,"points":[]}\n')
  writeFileSync(join(dir, 'memory', 'abc12345.md'), '# Testpunkt\n')
  writeFileSync(join(dir, 'knowledge', 'q1.json'), '{}\n')
  writeFileSync(join(dir, 'sessions', 'halb.json.tmp'), 'x') // halbe Schreibdatei - nicht kopieren
  // Chromium-Ordner (unter Windows im selben Ordner) - nicht kopieren
  mkdirSync(join(dir, 'GPUCache'), { recursive: true })
  writeFileSync(join(dir, 'GPUCache', 'data_0'), 'cache')
}

describe('Zeiger', () => {
  it('ohne Zeiger: Standardordner (altes Verhalten)', () => {
    expect(readPointer(root)).toBeNull()
    expect(resolveDataDir(root)).toEqual({ dir: root, pointer: null, pointerOk: true })
  })
  it('Zeiger auf vorhandenen Ordner', () => {
    const shared = join(root, 'gemeinsam')
    mkdirSync(shared)
    writePointer(root, shared)
    expect(readPointer(root)).toBe(shared)
    expect(resolveDataDir(root)).toEqual({ dir: shared, pointer: shared, pointerOk: true })
  })
  it('Zeiger auf fehlenden Ordner: Standardordner mit Warnung, Zeiger bleibt', () => {
    const missing = join(root, 'nicht-eingebunden')
    writePointer(root, missing)
    const r = resolveDataDir(root)
    expect(r.dir).toBe(root)
    expect(r.pointer).toBe(missing)
    expect(r.pointerOk).toBe(false)
    expect(r.error).toMatch(/nicht erreichbar/)
  })
  it('zuruecksetzen ueberschreibt nur, loescht nichts; kaputter/relativer Zeiger = Standard', () => {
    writePointer(root, join(root, 'x'))
    writePointer(root, null)
    expect(existsSync(join(root, POINTER_FILE))).toBe(true)
    expect(readPointer(root)).toBeNull()
    writeFileSync(join(root, POINTER_FILE), '{kaputt')
    expect(readPointer(root)).toBeNull()
    writeFileSync(join(root, POINTER_FILE), '{"dir":"relativ/ordner"}')
    expect(readPointer(root)).toBeNull()
  })
  it('Zeiger auf den Standardordner selbst = kein Zeiger', () => {
    writePointer(root, root)
    expect(readPointer(root)).toBeNull()
  })
})

describe('checkDir', () => {
  it('fehlender, relativer und leerer Ordner', () => {
    expect(checkDir('relativ').ok).toBe(false)
    expect(checkDir(join(root, 'fehlt')).exists).toBe(false)
    const empty = join(root, 'leer')
    mkdirSync(empty)
    const c = checkDir(empty)
    expect(c).toMatchObject({ ok: true, exists: true, writable: true, hasData: false, entries: [], lock: null })
    expect(readdirSync(empty)).toEqual([]) // Schreibtest hinterlaesst nichts
  })
  it('Ordner mit Forge-Daten und Sperre', () => {
    const d = join(root, 'daten')
    fakeData(d)
    acquireLock(d, { host: 'TEST-PC', os: 'win32', pid: 4242, startedAt: 0 })
    const c = checkDir(d)
    expect(c.hasData).toBe(true)
    expect(c.entries).toEqual(expect.arrayContaining(['settings.json', 'sessions', 'memory', 'knowledge', 'projects.json']))
    expect(c.lock?.host).toBe('TEST-PC')
    expect(c.message).toMatch(/Gesperrt von „TEST-PC“ \(Windows\)/)
  })
})

describe('Sperrdatei', () => {
  const me = { host: 'linux-box', os: 'linux', pid: 1000, startedAt: 1, bootAt: 5_000_000 }
  it('frei -> eigen -> freigeben', () => {
    expect(acquireLock(root, me).state).toBe('frei')
    expect(readLock(root)).toMatchObject({ host: 'linux-box', os: 'linux', pid: 1000 })
    expect(acquireLock(root, me).state).toBe('eigen')
    expect(releaseLock(root, me)).toBe(true)
    expect(existsSync(join(root, LOCK_FILE))).toBe(false)
  })
  it('fremde Sperre wird beim Freigeben nicht entfernt', () => {
    acquireLock(root, { host: 'WIN-PC', os: 'win32', pid: 7, startedAt: 1 })
    expect(releaseLock(root, me)).toBe(false)
    expect(readLock(root)?.host).toBe('WIN-PC')
  })
  it('anderes System (Windows nicht sauber beendet/Ruhezustand) -> fremd, uebernommen mit Warnung', () => {
    acquireLock(root, { host: 'WIN-PC', os: 'win32', pid: 7, startedAt: Date.UTC(2026, 9, 1) })
    const r = acquireLock(root, me)
    expect(r.state).toBe('fremd')
    expect(r.holder?.host).toBe('WIN-PC')
    expect(r.message).toMatch(/Ruhezustand\/Schnellstart/)
    expect(readLock(root)?.host).toBe('linux-box')
  })
  it('gleiches System, Prozess tot (Absturz) -> uebernommen', () => {
    acquireLock(root, { ...me, pid: 999 })
    const r = acquireLock(root, me, { isAlive: () => false })
    expect(r.state).toBe('uebernommen')
    expect(r.message).toMatch(/nicht sauber beendet/)
    expect(readLock(root)?.pid).toBe(1000)
  })
  it('gleiches System, Prozess lebt -> besetzt (nicht ueberschrieben), force uebernimmt', () => {
    acquireLock(root, { ...me, pid: 999 })
    const r = acquireLock(root, me, { isAlive: () => true })
    expect(r.state).toBe('besetzt')
    expect(readLock(root)?.pid).toBe(999)
    expect(acquireLock(root, me, { force: true, isAlive: () => true }).state).toBe('uebernommen')
    expect(readLock(root)?.pid).toBe(1000)
  })
  it('gleiche PID nach Neustart des Systems ist eine alte Sperre', () => {
    acquireLock(root, { ...me, pid: 999, bootAt: 1_000 })
    expect(acquireLock(root, { ...me, pid: 999 }, { isAlive: () => true }).state).toBe('uebernommen')
  })
  it('makeLockInfo beschreibt diesen Prozess', () => {
    const i = makeLockInfo('0.1.0')
    expect(i.pid).toBe(process.pid)
    expect(i.os).toBe(process.platform)
    expect(i.version).toBe('0.1.0')
  })
})

describe('copyData', () => {
  it('kopiert nur Forge-Daten, nie .tmp oder Chromium-Ordner; Quelle bleibt', () => {
    const from = join(root, 'alt')
    const to = join(root, 'neu')
    fakeData(from)
    const r = copyData(from, to)
    expect(r).toMatchObject({ copied: 6, skipped: 0, backedUp: 0, backupDir: null })
    expect(readFileSync(join(to, 'sessions', 'aaaa-1111.json'), 'utf8')).toContain('Testsitzung')
    expect(existsSync(join(to, 'memory', 'abc12345.md'))).toBe(true)
    expect(existsSync(join(to, 'sessions', 'halb.json.tmp'))).toBe(false)
    expect(existsSync(join(to, 'GPUCache'))).toBe(false)
    expect(existsSync(join(from, 'settings.json'))).toBe(true)
  })
  it('ohne overwrite: vorhandene Zieldateien bleiben unveraendert', () => {
    const from = join(root, 'alt')
    const to = join(root, 'neu')
    fakeData(from)
    mkdirSync(to)
    writeFileSync(join(to, 'settings.json'), '{"ziel":true}')
    const r = copyData(from, to)
    expect(r.skipped).toBe(1)
    expect(readFileSync(join(to, 'settings.json'), 'utf8')).toBe('{"ziel":true}')
  })
  it('mit overwrite: zuerst Sicherung, dann ersetzen; Gleiches wird uebersprungen', () => {
    const from = join(root, 'alt')
    const to = join(root, 'neu')
    fakeData(from)
    copyData(from, to)
    writeFileSync(join(to, 'settings.json'), '{"ziel":true}')
    const r = copyData(from, to, { overwrite: true, now: new Date(2026, 9, 13, 8, 5, 9) })
    expect(r.backedUp).toBe(1)
    expect(r.copied).toBe(1)
    expect(r.skipped).toBe(5)
    expect(r.backupDir).toBe(join(to, 'sicherung-20261013-080509'))
    expect(readFileSync(join(r.backupDir!, 'settings.json'), 'utf8')).toBe('{"ziel":true}')
    expect(readFileSync(join(to, 'settings.json'), 'utf8')).toContain('fontSize')
  })
  it('lehnt gleichen oder verschachtelten Ordner ab', () => {
    const from = join(root, 'alt')
    fakeData(from)
    expect(() => copyData(from, from)).toThrow(/derselbe/)
    expect(() => copyData(from, join(from, 'unter'))).toThrow(/nicht im alten/)
    expect(isInside(join(root, 'a', 'b'), join(root, 'a'))).toBe(true)
    expect(isInside(join(root, 'ab'), join(root, 'a'))).toBe(false)
  })
})

describe('Datenordner je System (automatische Regel)', () => {
  it('merkt sich den Pfad je System und baut die Regel erst mit beiden', () => {
    rememberRoot(root, 'linux')
    expect(rootsRule(readRoots(root))).toBeNull()
    const roots = { ...readRoots(root), win32: 'D:\\ForgeDaten' }
    writeFileSync(join(root, 'datadir-roots.json'), JSON.stringify(roots))
    expect(rootsRule(readRoots(root))).toEqual({ windows: 'D:\\ForgeDaten', linux: root })
  })
})

describe('Pfad-Zuordnung zur Laufzeit', () => {
  it('ohne Versorgung unveraendert (Tests, alte Aufrufer)', () => {
    expect(localPath('C:\\x')).toBe('C:\\x')
  })
  it('mit Regeln aus den Einstellungen', () => {
    setPathRulesProvider(() => [{ windows: 'C:\\', linux: '/mnt/windows' }])
    if (process.platform === 'win32') {
      expect(localPath('/mnt/windows/x')).toBe('C:\\x')
    } else {
      expect(localPath('C:\\x\\y')).toBe('/mnt/windows/x/y')
      expect(localPaths(['C:\\x', '/mnt/windows/x'])).toEqual(['/mnt/windows/x'])
      expect(sameLocalPath('C:\\x', '/mnt/windows/x')).toBe(true)
    }
  })
  it('Fehler der Versorgung = keine Abbildung', () => {
    setPathRulesProvider(() => {
      throw new Error('kaputt')
    })
    expect(localPath('C:\\x')).toBe('C:\\x')
  })
})
