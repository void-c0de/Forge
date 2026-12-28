// Welle 74, Teil "Ordner": die eine Pfadpruefung fuer alle Ordner eines Projekts - Windows- und Linux-Pfade, Verknuepfungen, Ausbrueche.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { win32, posix } from 'node:path'
import { mitNamen, ordnerBlock, ordnerNeuigkeiten, ordnerSperre, ordnerStand, pruefePfad, zeigePfad, type OrdnerFs, type OrdnerSatz } from '@core/ordner'
import { ToolError, resolveForWrite, resolveInCwd, toRel } from '@core/tools/paths'
import type { ProjectFolder } from '@core/types'

/** Erfundenes Dateisystem: vorhandene Pfade und Verknuepfungen (Schluessel -> Ziel). */
function fakeFs(platform: 'win32' | 'linux', have: string[], links: Record<string, string> = {}): OrdnerFs {
  const P = platform === 'win32' ? win32 : posix
  const k = (p: string): string => (platform === 'win32' ? p.toLowerCase() : p)
  const set = new Map(have.map((p) => [k(p), p]))
  const real = (p: string, depth = 0): string | null => {
    if (depth > 20) return null
    const parts: string[] = []
    let cur = P.resolve(p)
    for (;;) {
      const link = Object.entries(links).find(([l]) => k(l) === k(cur))
      if (link) return real(P.join(link[1], ...parts), depth + 1)
      const up = P.dirname(cur)
      if (up === cur) break
      parts.unshift(P.basename(cur))
      cur = up
    }
    return set.get(k(P.resolve(p))) ?? (P.dirname(P.resolve(p)) === P.resolve(p) ? P.resolve(p) : null)
  }
  return { realpath: (p) => real(p), exists: (p) => set.has(k(P.resolve(p))) || Object.keys(links).some((l) => k(l) === k(P.resolve(p))) }
}
const satz = (platform: 'win32' | 'linux', folders: ProjectFolder[], fs: OrdnerFs, blocked: string[] = [], offen: string[] = []): OrdnerSatz => ({ cwd: folders[0]!.path, list: () => mitNamen(folders, () => false, platform), platform, fs, blocked, offen })

const W = satz('win32', [{ path: 'C:\\Projekte\\wetter-app', access: 'aendern' }, { path: 'C:\\Projekte\\design-system', access: 'lesen' }, { path: '\\\\nas\\teilen\\server', access: 'aendern' }], fakeFs('win32', [
  'C:\\Projekte', 'C:\\Projekte\\wetter-app', 'C:\\Projekte\\wetter-app\\src', 'C:\\Projekte\\wetter-app\\src\\a.ts', 'C:\\Projekte\\design-system', 'C:\\Projekte\\design-system\\farben.css',
  'C:\\Projekte\\wetter-app-alt', 'C:\\Windows', 'C:\\Users\\Ich\\geheim', 'C:\\Users\\Ich\\geheim\\x.txt', '\\\\nas\\teilen\\server', '\\\\nas\\teilen\\server\\api.ts', '\\\\nas\\teilen\\privat'
], { 'C:\\Projekte\\wetter-app\\raus': 'C:\\Users\\Ich\\geheim', 'C:\\Projekte\\wetter-app\\design': 'C:\\Projekte\\design-system', 'C:\\Projekte\\wetter-app\\leer': 'C:\\Weg', 'C:\\PROJEK~1': 'C:\\Projekte', 'D:\\link': 'C:\\Projekte\\wetter-app' }))
const L = satz('linux', [{ path: '/home/ich/app', access: 'aendern' }, { path: '/home/ich/design-system', access: 'lesen' }, { path: '/daten/server', access: 'aendern' }], fakeFs('linux', [
  '/home/ich', '/home/ich/app', '/home/ich/app/src', '/home/ich/app/src/a.ts', '/home/ich/design-system', '/home/ich/design-system/farben.css', '/home/ich/app2', '/daten/server', '/daten/server/api.ts', '/etc', '/etc/passwd'
], { '/home/ich/app/raus': '/etc', '/home/ich/app/leer': '/gibt/es/nicht' }))

// [Satz, Pfad, lesen erlaubt?, aendern erlaubt?, Anzeige]
const FAELLE: [string, OrdnerSatz, string, boolean, boolean, string?][] = [
  ['relativ', W, 'src\\a.ts', true, true, 'src/a.ts'],
  ['relativ mit /', W, './src/a.ts', true, true, 'src/a.ts'],
  ['absolut, andere Schreibweise', W, 'c:\\PROJEKTE\\Wetter-App\\SRC\\neu.ts', true, true],
  ['Nur-lesen-Ordner ueber den Namen', W, 'design-system/farben.css', true, false, 'design-system/farben.css'],
  ['Nur-lesen-Ordner, Name anders geschrieben', W, 'Design-System\\neu\\tief\\x.css', true, false, 'design-system/neu/tief/x.css'],
  ['Nur-lesen-Ordner ueber ..', W, '..\\design-system\\farben.css', true, false, 'design-system/farben.css'],
  ['UNC-Ordner darf aendern', W, '\\\\NAS\\teilen\\server\\api.ts', true, true, 'server/api.ts'],
  ['UNC mit langem Praefix', W, '\\\\?\\UNC\\nas\\teilen\\server\\neu.ts', true, true, 'server/neu.ts'],
  ['Nachbar auf derselben Freigabe', W, '\\\\nas\\teilen\\privat\\x', false, false],
  ['langer Praefix im Projekt', W, '\\\\?\\C:\\Projekte\\wetter-app\\src\\a.ts', true, true, 'src/a.ts'],
  ['8.3-Kurzname fuehrt ins Projekt', W, 'C:\\PROJEK~1\\wetter-app\\src\\a.ts', true, true, 'src/a.ts'],
  ['Verknuepfung auf anderem Laufwerk ins Projekt', W, 'D:\\link\\src\\a.ts', true, true, 'src/a.ts'],
  ['aehnlicher Name daneben', W, 'C:\\Projekte\\wetter-app-alt\\x', false, false],
  ['.. hinaus', W, '..\\..\\Windows\\x.dll', false, false],
  ['.. ueber den Ordnernamen hinaus', W, 'design-system/../../Windows/x', false, false],
  ['anderes Laufwerk', W, 'D:\\anderes\\x.txt', false, false],
  ['Junction hinaus', W, 'raus\\x.txt', false, false],
  ['neue Datei hinter Junction hinaus', W, 'raus\\neu\\y.txt', false, false],
  ['Junction in den Nur-lesen-Ordner: Recht des Ziels', W, 'design\\farben.css', true, false],
  ['Verknuepfung ins Leere', W, 'leer', false, false],
  ['Datenstrom', W, 'src\\a.ts:geheim', false, false],
  ['Geraet', W, '\\\\.\\PhysicalDrive0', false, false],
  ['Nullzeichen', W, 'src\\a.ts\0.png', false, false],
  ['Linux relativ', L, 'src/a.ts', true, true, 'src/a.ts'],
  ['Linux Gross/Klein zaehlt', L, '/home/ich/APP/src/a.ts', false, false],
  ['Linux Name', L, 'design-system', true, false, 'design-system'],
  ['Linux absolut im Aendern-Ordner', L, '/daten/server/neu/x.ts', true, true, 'server/neu/x.ts'],
  ['Linux ..', L, '../../../etc/passwd', false, false],
  ['Linux aehnlicher Name', L, '/home/ich/app2', false, false],
  ['Linux Symlink hinaus', L, 'raus/passwd', false, false],
  ['Linux Symlink ins Leere', L, 'leer', false, false],
  ['Linux Backslash ist ein normales Zeichen', L, '..\\..\\etc', true, true]
]

describe('Pfadpruefung ueber alle Ordner', () => {
  it.each(FAELLE)('%s', (_n, s, p, lesen, aendern, zeige) => {
    const r = pruefePfad(s, p, 'lesen')
    const w = pruefePfad(s, p, 'aendern')
    expect([r.ok, w.ok]).toEqual([lesen, aendern])
    if (zeige && r.ok) expect(zeigePfad(s, r.abs)).toBe(zeige)
    if (r.ok && !w.ok) expect(w).toMatchObject({ why: 'readonly' })
  })

  it('ineinander liegende Ordner: der innerste gilt (oberer Ordner nur lesen, Hauptordner darin aendern - und umgekehrt)', () => {
    const fs = fakeFs('linux', ['/w', '/w/app', '/w/app/vendor', '/w/lib'])
    const s = satz('linux', [{ path: '/w/app', access: 'aendern' }, { path: '/w', access: 'lesen' }, { path: '/w/app/vendor', access: 'lesen' }], fs)
    expect(pruefePfad(s, 'x.ts', 'aendern').ok).toBe(true)
    expect(pruefePfad(s, '/w/lib/x.ts', 'aendern')).toMatchObject({ ok: false, why: 'readonly' })
    expect(pruefePfad(s, 'vendor/x.ts', 'aendern')).toMatchObject({ ok: false, why: 'readonly' })
    expect(zeigePfad(s, '/w/app/src/x.ts')).toBe('src/x.ts')
    expect(zeigePfad(s, '/w/lib/x.ts')).toBe('w/lib/x.ts')
  })

  it('Forges Datenordner bleibt zu, auch wenn ein weiter gefasster Hauptordner ihn einschliesst - der Arbeitsordner loser Chats darin geht', () => {
    const fs = fakeFs('linux', ['/h', '/h/forge', '/h/forge/sessions', '/h/forge/workspace/2026-01-01'])
    const weit = satz('linux', [{ path: '/h', access: 'aendern' }], fs, ['/h/forge'])
    expect(pruefePfad(weit, 'forge/sessions/a.json', 'lesen')).toMatchObject({ ok: false, why: 'blocked' })
    const lose = satz('linux', [{ path: '/h/forge/workspace/2026-01-01', access: 'aendern' }], fs, ['/h/forge'], ['/h/forge/workspace'])
    expect(pruefePfad(lose, 'a.txt', 'aendern').ok).toBe(true)
    expect(pruefePfad(lose, '../../sessions/a.json', 'lesen').ok).toBe(false)
    // Ein Chat, dessen Arbeitsordner selbst in Forges Daten liegt, liest dort nichts
    const drin = satz('linux', [{ path: '/h/forge/sessions', access: 'aendern' }], fs, ['/h/forge'], ['/h/forge/workspace'])
    expect(pruefePfad(drin, 'a.json', 'lesen')).toMatchObject({ ok: false, why: 'blocked' })
  })

  it('Namen sind eindeutig und verdecken nichts im Hauptordner', () => {
    const l = mitNamen([{ path: '/a/web', access: 'aendern' }, { path: '/b/web', access: 'lesen' }, { path: '/c/docs', access: 'lesen' }, { path: '/d/docs', access: 'aendern' }], (n) => n === 'docs', 'linux')
    expect(l.map((f) => [f.name, f.access, !!f.main])).toEqual([['web', 'aendern', true], ['web-2', 'lesen', false], ['docs-2', 'lesen', false], ['docs-3', 'aendern', false]])
  })
})

describe('Gesperrte Ordner', () => {
  const win = { platform: 'win32' as const, home: 'C:\\Users\\Ich', dataDirs: ['C:\\Users\\Ich\\AppData\\Roaming\\Forge'], env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'D:\\Programme' } }
  const lin = { platform: 'linux' as const, home: '/home/ich', dataDirs: ['/home/ich/.config/Forge'] }
  it.each([
    ['C:\\', win, /Laufwerk/], ['c:', win, /ganzen Pfad|Laufwerk/], ['\\\\nas\\teilen', win, /Laufwerk/], ['C:\\windows\\System32', win, /Betriebssystem/], ['C:\\Program Files (x86)\\X', win, /Betriebssystem/], ['D:\\Programme\\Y', win, /Betriebssystem/],
    ['C:\\Users\\ich\\', win, /Benutzerordner/], ['C:\\Users', win, /Benutzerordner/], ['C:\\Users\\Ich\\AppData\\Roaming\\forge\\memory', win, /Datenordner/], ['C:\\Users\\Ich\\AppData\\Roaming', win, /Datenordner/], ['projekt', win, /ganzen Pfad/],
    ['/', lin, /Laufwerk/], ['/etc/x', lin, /Betriebssystem/], ['/usr/lib', lin, /Betriebssystem/], ['/home/ich', lin, /Benutzerordner/], ['/home', lin, /Benutzerordner/], ['/home/ich/.config', lin, /Datenordner/], ['/mnt', lin, /zu weit/]
  ] as const)('%s', (p, o, re) => expect(ordnerSperre(p, o)).toMatch(re))
  it.each([['C:\\Projekte\\x', win], ['C:\\Users\\Ich\\Desktop\\x', win], ['\\\\nas\\teilen\\x', win], ['C:\\WindowsApp', win], ['/home/ich/x', lin], ['/mnt/daten/x', lin]] as const)('erlaubt: %s', (p, o) => expect(ordnerSperre(p, o)).toBeNull())
})

describe('Angaben fuers Modell', () => {
  const s = (...l: ProjectFolder[]): string => ordnerStand(mitNamen([{ path: '/p/app', access: 'aendern' }, ...l]))
  it('nur der Hauptordner: kein Block, kein Stand', () => {
    expect(s()).toBe('')
    expect(ordnerBlock(s())).toBe('')
  })
  it('dazu, Recht geaendert, weg - je ein Satz mit Name, Pfad und Recht', () => {
    const a = s({ path: '/p/ds', access: 'lesen' })
    expect(ordnerBlock(a)).toContain('- ds: /p/ds (nur lesen)')
    expect(ordnerNeuigkeiten('', a)).toEqual(['der Ordner „ds“ gehört jetzt dazu: /p/ds (nur lesen), Pfade darin als ds/…'])
    expect(ordnerNeuigkeiten(a, s({ path: '/p/ds', access: 'aendern' }))).toEqual(['der Ordner „ds“ (/p/ds): darf geändert werden'])
    expect(ordnerNeuigkeiten(a, '')).toEqual(['der Ordner „ds“ (/p/ds) gehört nicht mehr dazu'])
    expect(ordnerNeuigkeiten(a, a)).toEqual([])
  })
})

describe('echtes Dateisystem', () => {
  it('Verknuepfungen zaehlen mit ihrem Ziel - Lesen, Schreiben und neue Dateien', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w74-')))
    for (const d of ['app/src', 'ds', 'geheim']) mkdirSync(join(root, d), { recursive: true })
    writeFileSync(join(root, 'geheim/x.txt'), 'x')
    writeFileSync(join(root, 'ds/a.css'), 'a')
    symlinkSync(join(root, 'geheim'), join(root, 'app/raus'))
    symlinkSync(join(root, 'ds'), join(root, 'app/design'))
    const w: OrdnerSatz = { cwd: join(root, 'app'), list: () => mitNamen([{ path: join(root, 'app'), access: 'aendern' }, { path: join(root, 'ds'), access: 'lesen' }]) }
    expect(resolveInCwd(w, 'design/a.css')).toBe(join(root, 'app/design/a.css'))
    expect(() => resolveForWrite(w, 'design/a.css')).toThrow(/nur zum Lesen/)
    expect(() => resolveInCwd(w, 'raus/x.txt')).toThrow(ToolError)
    expect(() => resolveForWrite(w, 'raus/neu.txt')).toThrow(/außerhalb des Projekts/)
    expect(() => resolveInCwd(join(root, 'app'), 'raus/x.txt')).toThrow(/außerhalb des Projekts/)
    expect(toRel(w, resolveInCwd(w, 'ds/a.css'))).toBe('ds/a.css')
  })
})
