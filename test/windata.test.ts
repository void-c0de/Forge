// Linux (Dual-Boot): Windows-Daten finden, Partitionen einbinden (gemockt), Nur-Lesen, Zusammenfuehren, Wiederfinden, fstab.
// Nur Temp-Ordner mit ERFUNDENEN Testdaten (Fake-Dateibaum simuliert /media/<du>/Windows/Users/anna/AppData/Roaming/Forge),
// lsblk/udisksctl/pkexec werden nie wirklich aufgerufen.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MemoryPoint, NtfsPartition } from '../src/core/types'
import {
  applyFstab, describeCandidate, driveRules, findForgeDirs, fstabPlan, isReadOnlyMount, mountCandidates, mountErrorHint, mountOf,
  mountPartition, mountPartitionAsync, parseLsblk, parseMounts, parseUdisksMount, relocateByAnchor, suggestDrives, systemLetter,
  windowsPartitions, winDirFor, type RunResult
} from '../src/main/windata'
import { countData, mergeLocalInto, upsertRules, addRulesToSettings } from '../src/main/datamerge'
import {
  clearPending, isWritable, markPending, readPending, readPointerInfo, resolveDataDir, writePointer, ROOTS_FILE
} from '../src/main/datadir'
import { MemoryStore, renderMarkdown } from '../src/core/memory/store'
import { isSafeFileName } from '../src/core/paths/map'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forge-windata-'))
})
afterEach(() => {
  try { chmodSync(root, 0o755) } catch { /* egal */ }
  rmSync(root, { recursive: true, force: true })
})

const pt = (id: string, title: string, over: Partial<MemoryPoint> = {}): MemoryPoint => ({
  id, title, body: `Erfundener Inhalt zu ${title}.`, tags: ['test'], links: [], project: null, createdAt: 1000, updatedAt: 1000, uses: 0, ...over
})

/** Erfundenen Forge-Datenordner anlegen (Wissenspunkte als index.json + .md, Chats, Einstellungen). */
function fakeForge(dir: string, points: MemoryPoint[], opts: { sessions?: string[]; settings?: unknown; projects?: string[] } = {}): void {
  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(join(dir, 'sessions'), { recursive: true })
  writeFileSync(join(dir, 'memory', 'index.json'), JSON.stringify({ version: 1, points }, null, 2))
  for (const p of points) writeFileSync(join(dir, 'memory', `${p.id}.md`), renderMarkdown(p))
  for (const s of opts.sessions ?? []) writeFileSync(join(dir, 'sessions', `${s}.json`), JSON.stringify({ id: s, title: 'Erfundener Chat', messages: [] }))
  if (opts.settings !== undefined) writeFileSync(join(dir, 'settings.json'), JSON.stringify(opts.settings, null, 2))
  if (opts.projects) writeFileSync(join(dir, 'projects.json'), JSON.stringify(opts.projects))
}

/** Fake-Mount: <root>/media/testnutzer/Windows mit Users/anna/AppData/Roaming/Forge. */
function fakeWindows(): { media: string; mount: string; forge: string } {
  const media = join(root, 'media', 'testnutzer')
  const mount = join(media, 'Windows')
  const forge = join(mount, 'Users', 'anna', 'AppData', 'Roaming', 'Forge')
  fakeForge(forge, [pt('aaaa0001', 'Windows-Testpunkt Alpha'), pt('aaaa0002', 'Windows-Testpunkt Beta', { tags: ['win'] })], {
    sessions: ['s-win-1', 's-win-2', 's-win-3'],
    settings: { model: { baseUrl: 'http://127.0.0.1:8080/v1' }, ui: { pinnedProjects: ['C:\\Users\\anna\\projekt', 'D:\\Spiele\\mod'] }, data: { pathMap: [], perOs: {} } },
    projects: ['C:\\Users\\anna\\projekt', 'D:\\Spiele\\mod']
  })
  mkdirSync(join(mount, 'Windows', 'System32'), { recursive: true })
  mkdirSync(join(mount, 'Users', 'Public'), { recursive: true })
  return { media, mount, forge }
}

const LSBLK = JSON.stringify({
  blockdevices: [
    { name: 'nvme0n1', path: '/dev/nvme0n1', fstype: null, label: null, uuid: null, mountpoint: null, size: 1000204886016, type: 'disk', children: [
      { name: 'nvme0n1p1', path: '/dev/nvme0n1p1', fstype: 'vfat', label: null, uuid: 'AB12-CD34', mountpoint: '/boot/efi', size: 104857600, type: 'part' },
      { name: 'nvme0n1p3', path: '/dev/nvme0n1p3', fstype: 'ntfs', label: 'Windows', uuid: '01DA2B3C4D5E6F70', mountpoint: null, size: 500000000000, type: 'part' },
      { name: 'nvme0n1p4', path: '/dev/nvme0n1p4', fstype: 'ntfs', label: 'Wiederherstellung', uuid: '1111222233334444', mountpoint: null, size: 700000000, type: 'part' },
      { name: 'nvme0n1p5', path: '/dev/nvme0n1p5', fstype: 'ext4', label: null, uuid: 'e1e2', mountpoints: ['/'], size: 400000000000, type: 'part' }
    ] },
    { name: 'sda', path: '/dev/sda', fstype: null, size: 2000398934016, type: 'disk', children: [
      { name: 'sda1', path: '/dev/sda1', fstype: 'ntfs3', label: 'Daten', uuid: '5555666677778888', mountpoints: ['/media/testnutzer/Daten'], size: 2000000000000, type: 'part' },
      { name: 'sda2', path: '/dev/sda2', fstype: 'BitLocker', label: null, uuid: null, mountpoint: null, size: 3000000000, type: 'part' }
    ] }
  ]
})

describe('lsblk und Einhaengepunkte', () => {
  it('liest verschachtelte lsblk-Ausgabe, findet NTFS und BitLocker, mountpoint und mountpoints', () => {
    const all = parseLsblk(LSBLK)
    expect(all.map((p) => p.device)).toEqual(['/dev/nvme0n1p1', '/dev/nvme0n1p3', '/dev/nvme0n1p4', '/dev/nvme0n1p5', '/dev/sda1', '/dev/sda2'])
    const win = windowsPartitions(LSBLK)
    expect(win.map((p) => p.device)).toEqual(['/dev/nvme0n1p3', '/dev/nvme0n1p4', '/dev/sda1', '/dev/sda2'])
    expect(win.find((p) => p.device === '/dev/sda1')?.mountpoint).toBe('/media/testnutzer/Daten')
    expect(win.find((p) => p.device === '/dev/sda2')?.bitlocker).toBe(true)
    expect(win.find((p) => p.device === '/dev/nvme0n1p3')?.uuid).toBe('01DA2B3C4D5E6F70')
    expect(parseLsblk('kein json')).toEqual([])
  })

  it('/proc/self/mounts mit Leerzeichen, Nur-Lesen und laengster Einhaengepunkt', () => {
    const m = parseMounts('/dev/nvme0n1p5 / ext4 rw,relatime 0 0\n/dev/nvme0n1p3 /media/du/Windows\\040C ntfs3 ro,relatime,uid=1000 0 0\n')
    expect(m[1]!.mount).toBe('/media/du/Windows C')
    expect(mountOf('/media/du/Windows C/Users/x', m)?.device).toBe('/dev/nvme0n1p3')
    expect(isReadOnlyMount('/media/du/Windows C/Users/x', m)).toBe(true)
    expect(isReadOnlyMount('/home/du', m)).toBe(false)
  })
})

describe('Forge-Daten auf der Windows-Partition finden', () => {
  it('findet <Mount>/Users/<name>/AppData/Roaming/Forge (ohne Gross/Klein), ueberspringt Public, zaehlt Punkte und Chats', () => {
    const { media, mount, forge } = fakeWindows()
    // zweite Partition mit klein geschriebenem users-Ordner und ohne Forge-Daten
    mkdirSync(join(media, 'Daten', 'users', 'gast', 'appdata', 'roaming'), { recursive: true })
    const found = findForgeDirs(mountCandidates([media]))
    expect(found).toHaveLength(1)
    expect(found[0]!.winUser).toBe('anna')
    expect(found[0]!.mount).toBe(mount)
    const parts: NtfsPartition[] = [{ device: '/dev/nvme0n1p3', fstype: 'ntfs3', label: 'Windows', uuid: '01DA2B3C4D5E6F70', size: 5e11, mountpoint: mount, bitlocker: false }]
    const c = describeCandidate(found[0]!, parts, [], [], () => true)
    expect(c).toMatchObject({ memoryCount: 2, sessionCount: 3, hasSettings: true, writable: true, active: false, letter: 'C:', uuid: '01DA2B3C4D5E6F70', label: 'Windows' })
    expect(c.winDir).toBe('C:\\Users\\anna\\AppData\\Roaming\\Forge')
    expect(countData(forge)).toEqual({ memory: 2, sessions: 3 })
  })

  it('Laufwerksbuchstabe aus datadir-roots.json (Windows hat ihn sich gemerkt), sonst C:', () => {
    const { mount, forge } = fakeWindows()
    expect(systemLetter(forge)).toBe('C:')
    writeFileSync(join(forge, ROOTS_FILE), JSON.stringify({ win32: 'e:\\Users\\anna\\AppData\\Roaming\\Forge' }))
    expect(systemLetter(forge)).toBe('E:')
    expect(winDirFor(forge, mount, 'E:')).toBe('E:\\Users\\anna\\AppData\\Roaming\\Forge')
  })

  it('weiteres Laufwerk D: wird der Partition zugeordnet, auf der die Pfade wirklich liegen', () => {
    const { mount, forge } = fakeWindows()
    const daten = join(root, 'media', 'testnutzer', 'Daten')
    const leer = join(root, 'media', 'testnutzer', 'Leer')
    mkdirSync(join(daten, 'Spiele', 'mod'), { recursive: true })
    mkdirSync(leer, { recursive: true })
    const s = suggestDrives(forge, 'C:', mount, [{ mount: leer, label: 'Leer' }, { mount: daten, label: 'Daten' }])
    expect(s).toEqual([{ letter: 'D:', mount: daten, options: [leer, daten], samples: ['D:\\Spiele\\mod'] }])
    // nicht eindeutig (Pfad fehlt ueberall, zwei Partitionen) -> Auswahl im Dialog
    const s2 = suggestDrives(forge, 'C:', mount, [{ mount: leer, label: 'Leer' }, { mount: join(root, 'x'), label: 'X' }])
    expect(s2[0]!.mount).toBeNull()
    expect(driveRules('C:', mount, [{ letter: 'D:', mount: daten }, { letter: 'E:', mount: null }])).toEqual([
      { windows: 'C:\\', linux: mount },
      { windows: 'D:\\', linux: daten }
    ])
  })
})

describe('Einbinden mit udisksctl (gemockt)', () => {
  const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '' })
  it('Erfolg ohne Passwortabfrage beim Start', () => {
    const calls: string[][] = []
    const r = mountPartition('/dev/nvme0n1p3', (cmd, args) => { calls.push([cmd, ...args]); return ok('Mounted /dev/nvme0n1p3 at /media/du/Windows.\n') }, false)
    expect(r).toMatchObject({ ok: true, mount: '/media/du/Windows', readOnly: false })
    expect(calls[0]).toEqual(['udisksctl', 'mount', '-b', '/dev/nvme0n1p3', '--no-user-interaction'])
  })
  it('Windows im Ruhezustand: zweiter Versuch nur lesend', async () => {
    const calls: string[][] = []
    const run = async (cmd: string, args: string[]): Promise<RunResult> => {
      calls.push(args)
      return args.includes('ro')
        ? ok('Mounted /dev/sda1 at /media/du/Daten')
        : { code: 1, stdout: '', stderr: 'Error mounting /dev/sda1: The disk contains an unclean file system (0, 0). Metadata kept in Windows cache, refused to mount.' }
    }
    const r = await mountPartitionAsync('/dev/sda1', run, true)
    expect(r).toMatchObject({ ok: true, mount: '/media/du/Daten', readOnly: true })
    expect(r.message).toMatch(/Schnellstart/)
    expect(calls[0]).not.toContain('--no-user-interaction')
    expect(calls[1]).toEqual(['mount', '-b', '/dev/sda1', '--options', 'ro'])
  })
  it('Fehlertexte auf Deutsch, ungueltiges Geraet wird nie ausgefuehrt', () => {
    expect(mountErrorHint('', 'ENOENT')).toMatch(/udisksctl/)
    expect(mountErrorHint('GDBus.Error:org.freedesktop.UDisks2.Error.NotAuthorizedCanObtain: Not authorized')).toMatch(/nicht erlaubt/)
    let called = false
    expect(mountPartition('/dev/sda1; rm -rf /', () => { called = true; return ok('') }, true).ok).toBe(false)
    expect(called).toBe(false)
    expect(parseUdisksMount('Mounted /dev/sdb1 at /run/media/du/USB')).toBe('/run/media/du/USB')
  })
})

describe('Datenordner wiederfinden (Anker per UUID)', () => {
  it('Partition jetzt unter /mnt/windows (nach „immer einbinden“) -> neuer Pfad', () => {
    const { forge } = fakeWindows()
    const newMount = join(root, 'media', 'testnutzer', 'Windows') // existiert wirklich (Fake)
    const info = { dir: '/media/alt/Windows/Users/anna/AppData/Roaming/Forge', anchor: { uuid: '01DA2B3C4D5E6F70', mount: '/media/alt/Windows', rel: 'Users/anna/AppData/Roaming/Forge', letter: 'C:' } }
    const dir = relocateByAnchor(info, {
      deviceOf: (u) => (u === '01DA2B3C4D5E6F70' ? '/dev/nvme0n1p3' : null),
      mountsText: () => `/dev/nvme0n1p3 ${newMount} ntfs3 rw 0 0\n`,
      run: () => { throw new Error('darf nicht einbinden - ist schon eingebunden') }
    })
    expect(dir).toBe(forge)
  })
  it('nicht eingebunden -> ohne Passwortabfrage einbinden; unbekannte UUID -> null', () => {
    const { mount, forge } = fakeWindows()
    const info = { dir: '/weg', anchor: { uuid: 'ABCD', mount: '/weg', rel: 'Users/anna/AppData/Roaming/Forge' } }
    const args: string[][] = []
    const dir = relocateByAnchor(info, { deviceOf: () => '/dev/sdz1', mountsText: () => '', run: (_c, a) => { args.push(a); return { code: 0, stdout: `Mounted /dev/sdz1 at ${mount}`, stderr: '' } } })
    expect(dir).toBe(forge)
    expect(args[0]).toContain('--no-user-interaction')
    expect(relocateByAnchor(info, { deviceOf: () => null, mountsText: () => '', run: () => ({ code: 1, stdout: '', stderr: '' }) })).toBeNull()
    expect(relocateByAnchor({ dir: '/weg' })).toBeNull() // ohne Anker: nie raten
  })
  it('resolveDataDir: fehlender Ordner wird ueber relocate gefunden; Zeiger samt Anker lesen/schreiben', () => {
    const { forge } = fakeWindows()
    const base = join(root, 'linux-standard')
    writePointer(base, '/media/alt/Forge', { uuid: 'U1', mount: '/media/alt', rel: 'Forge', letter: 'C:' })
    expect(readPointerInfo(base)?.anchor).toEqual({ uuid: 'U1', mount: '/media/alt', rel: 'Forge', letter: 'C:' })
    const r = resolveDataDir(base, { relocate: () => forge })
    expect(r).toMatchObject({ dir: forge, pointerOk: true, relocated: { from: '/media/alt/Forge', to: forge } })
    expect(resolveDataDir(base, { relocate: () => null })).toMatchObject({ dir: base, pointerOk: false })
  })
})

describe('Nur lesbar (Windows-Schnellstart/Ruhezustand)', () => {
  it('nicht schreibbarer gemeinsamer Ordner -> Standardordner zum Schreiben, Ordner nur lesend, klare Meldung', () => {
    const { forge } = fakeWindows()
    const base = join(root, 'linux-standard')
    writePointer(base, forge)
    const r = resolveDataDir(base, { checkWritable: () => false })
    expect(r.dir).toBe(base)
    expect(r.readOnlyDir).toBe(forge)
    expect(r.error).toMatch(/nur lesbar/)
    expect(r.error).toMatch(/powercfg \/h off/)
    // Windows/ohne Pruefung: wie bisher
    expect(resolveDataDir(base).dir).toBe(forge)
  })

  it('echter Schreibschutz per chmod (nur ohne root-Rechte pruefbar)', () => {
    const { forge } = fakeWindows()
    chmodSync(forge, 0o555)
    const root0 = typeof process.getuid === 'function' && process.getuid() === 0
    if (process.platform === 'win32' || root0) {
      chmodSync(forge, 0o755)
      return // root schreibt trotz chmod; der Bind-Mount-Test in windata-e2e.test.ts deckt das echt ab
    }
    expect(isWritable(forge)).toBe(false)
    const base = join(root, 'linux-standard')
    writePointer(base, forge)
    expect(resolveDataDir(base, { checkWritable: isWritable }).readOnlyDir).toBe(forge)
    chmodSync(forge, 0o755)
  })

  it('Wissenspunkte des nur lesbaren Ordners erscheinen in Liste und Abruf; Neues landet lokal, Loeschen meldet klar', () => {
    const { forge } = fakeWindows()
    const local = join(root, 'linux-standard', 'memory')
    const store = new MemoryStore(() => local, undefined, () => [join(forge, 'memory')])
    const list = store.list()
    expect(list.map((p) => p.title).sort()).toEqual(['Windows-Testpunkt Alpha', 'Windows-Testpunkt Beta'])
    expect(list.every((p) => p.readOnly)).toBe(true)
    expect(store.recall('Windows-Testpunkt Alpha', null).map((p) => p.title)).toContain('Windows-Testpunkt Alpha')
    // gleicher Titel -> eigene Kopie mit derselben id (spaeter Update statt Dublette)
    const upd = store.remember({ title: 'Windows-Testpunkt Alpha', body: 'Neu unter Linux ergaenzt.' })
    expect(upd.id).toBe('aaaa0001')
    expect(upd.readOnly).toBeUndefined()
    store.remember({ title: 'Linux-Testpunkt Gamma', body: 'Nur lokal.' })
    expect(store.list()).toHaveLength(3)
    expect(() => store.delete('aaaa0002')).toThrow(/nur lesbar/)
    // gemeinsamer Ordner unveraendert, lokaler Index ohne readOnly-Kennzeichen
    expect(JSON.parse(readFileSync(join(forge, 'memory', 'index.json'), 'utf8')).points).toHaveLength(2)
    const own = JSON.parse(readFileSync(join(local, 'index.json'), 'utf8')).points as MemoryPoint[]
    expect(own.map((p) => p.title).sort()).toEqual(['Linux-Testpunkt Gamma', 'Windows-Testpunkt Alpha'])
    expect(own.some((p) => 'readOnly' in p)).toBe(false)
  })

  it('Nachtragen vermerken: fruehester Beginn bleibt, Regeln werden ergaenzt, loeschen', () => {
    const base = join(root, 'b')
    mkdirSync(base)
    markPending(base, '/media/x/Forge', 5000)
    markPending(base, '/media/x/Forge', 9000, [{ windows: 'C:\\', linux: '/media/x' }])
    expect(readPending(base)).toEqual({ target: '/media/x/Forge', since: 5000, rules: [{ windows: 'C:\\', linux: '/media/x' }] })
    clearPending(base)
    expect(readPending(base)).toBeNull()
  })
})

describe.skipIf(process.platform === 'win32')('Linux-Daten zusammenfuehren (nichts verlieren, keine Dubletten)', () => {
  function linuxData(): string {
    const local = join(root, 'home', '.config', 'Forge')
    fakeForge(local, [
      pt('bbbb0001', 'Linux-Testpunkt Gamma', { updatedAt: 3000 }),
      pt('cccc0001', 'windows-testpunkt alpha', { body: 'Neuere Linux-Fassung.', tags: ['linux'], updatedAt: 5000 }), // gleicher Titel, andere id
      pt('aaaa0002', 'Windows-Testpunkt Beta', { body: 'Aeltere Fassung.', updatedAt: 500 }) // gleiche id, aelter
    ], {
      sessions: ['s-lin-1', 's-win-1'],
      settings: { model: { baseUrl: 'http://127.0.0.1:9999/v1' }, server: { exePath: '' }, data: { pathMap: [], perOs: { linux: { 'server.exePath': '/home/du/llama-swap/llama-swap' } } } },
      projects: ['/home/du/projekt-linux']
    })
    writeFileSync(join(local, 'sessions', 's-win-1.json'), '{"id":"s-win-1","title":"Linux-Fassung soll NICHT ueberschreiben"}')
    return local
  }

  it('fuegt hinzu, aktualisiert neuere, behaelt aeltere, sichert vorher; Quelle bleibt unveraendert', () => {
    const { mount, forge } = fakeWindows()
    const local = linuxData()
    const before = readFileSync(join(local, 'memory', 'index.json'), 'utf8')
    const r = mergeLocalInto(local, forge, { rules: [{ windows: 'C:\\', linux: mount }], backupLocal: true, platform: 'linux', now: new Date(2026, 0, 2, 3, 4, 5) })
    expect(r).toMatchObject({ memoryAdded: 1, memoryUpdated: 2, memorySkipped: 0, projectsAdded: 1, settingsUpdated: true })
    const pts = JSON.parse(readFileSync(join(forge, 'memory', 'index.json'), 'utf8')).points as MemoryPoint[]
    expect(pts.map((p) => p.title)).toEqual(['Windows-Testpunkt Alpha', 'Windows-Testpunkt Beta', 'Linux-Testpunkt Gamma'])
    const alpha = pts.find((p) => p.id === 'aaaa0001')!
    expect(alpha.body).toBe('Neuere Linux-Fassung.')
    expect(alpha.tags.sort()).toEqual(['linux', 'test'])
    expect(pts.find((p) => p.id === 'aaaa0002')!.body).toBe('Erfundener Inhalt zu Windows-Testpunkt Beta.') // Windows war neuer
    expect(readFileSync(join(forge, 'memory', 'bbbb0001.md'), 'utf8')).toContain('# Linux-Testpunkt Gamma')
    expect(readFileSync(join(forge, 'memory', 'aaaa0001.md'), 'utf8')).toContain('Neuere Linux-Fassung.')
    // Chats: fehlende kopiert, vorhandene unveraendert
    expect(existsSync(join(forge, 'sessions', 's-lin-1.json'))).toBe(true)
    expect(readFileSync(join(forge, 'sessions', 's-win-1.json'), 'utf8')).toContain('Erfundener Chat')
    // Einstellungen: Windows gewinnt, Linux-Programmpfad + Laufwerks-Zuordnung kommen dazu
    const s = JSON.parse(readFileSync(join(forge, 'settings.json'), 'utf8'))
    expect(s.model.baseUrl).toBe('http://127.0.0.1:8080/v1')
    expect(s.data.perOs.linux['server.exePath']).toBe('/home/du/llama-swap/llama-swap')
    expect(s.data.pathMap).toEqual([{ windows: 'C:\\', linux: mount }])
    expect(JSON.parse(readFileSync(join(forge, 'projects.json'), 'utf8'))).toEqual(['C:\\Users\\anna\\projekt', 'D:\\Spiele\\mod', '/home/du/projekt-linux'])
    // Sicherungen: Zieldateien vorher, Linux-Ordner daneben komplett
    expect(r.targetBackupDir).toBe(join(forge, 'sicherung-20260102-030405'))
    expect(JSON.parse(readFileSync(join(r.targetBackupDir!, 'memory', 'index.json'), 'utf8')).points).toHaveLength(2)
    expect(JSON.parse(readFileSync(join(r.targetBackupDir!, 'settings.json'), 'utf8')).data.pathMap).toEqual([])
    expect(r.localBackupDir).toBe(join(root, 'home', '.config', 'Forge-Sicherung-20260102-030405'))
    expect(existsSync(join(r.localBackupDir!, 'memory', 'index.json'))).toBe(true)
    expect(readFileSync(join(local, 'memory', 'index.json'), 'utf8')).toBe(before)
    // Nochmal: nichts mehr zu tun (keine Dubletten)
    const again = mergeLocalInto(local, forge, { platform: 'linux', rules: [{ windows: 'C:\\', linux: mount }] })
    expect(again).toMatchObject({ memoryAdded: 0, memoryUpdated: 0, settingsUpdated: false, projectsAdded: 0, copied: 0 })
    // Mit dem echten Speicher lesbar
    expect(new MemoryStore(() => join(forge, 'memory')).list()).toHaveLength(3)
  })

  it('gleicher Titel, andere id: Verweise neuer Linux-Punkte zeigen danach auf den Windows-Punkt (nicht verloren)', () => {
    const { forge } = fakeWindows()
    const local = join(root, 'home2', '.config', 'Forge')
    fakeForge(local, [
      pt('cccc0002', 'Windows-Testpunkt Alpha', { updatedAt: 1 }), // derselbe Punkt wie aaaa0001 (Titel), aelter
      pt('dddd0001', 'Linux-Testpunkt Delta', { links: ['cccc0002'], updatedAt: 7000 })
    ])
    mergeLocalInto(local, forge, { platform: 'linux' })
    const pts = JSON.parse(readFileSync(join(forge, 'memory', 'index.json'), 'utf8')).points as MemoryPoint[]
    expect(pts.filter((p) => p.title === 'Windows-Testpunkt Alpha')).toHaveLength(1)
    expect(pts.find((p) => p.id === 'dddd0001')!.links).toEqual(['aaaa0001'])
  })

  it('Nachtragen (since): nur seitdem geaenderte Punkte und Dateien', () => {
    const { forge } = fakeWindows()
    const local = linuxData()
    const r = mergeLocalInto(local, forge, { since: 4000, platform: 'linux' })
    expect(r.memoryAdded + r.memoryUpdated).toBe(1) // nur der Punkt mit updatedAt 5000
    expect(JSON.parse(readFileSync(join(forge, 'memory', 'index.json'), 'utf8')).points.map((p: MemoryPoint) => p.title)).not.toContain('Linux-Testpunkt Gamma')
    const r2 = mergeLocalInto(local, forge, { since: Date.now() + 60_000, platform: 'linux' })
    expect(r2.copied).toBe(0)
  })

  it('Pfad-Zuordnung: neuer Linux-Ort vor den alten, hoechstens 3 je Laufwerk, direkt in settings.json', () => {
    let r = upsertRules([{ windows: 'c:\\', linux: '/media/du/Windows' }], [{ windows: 'C:\\', linux: '/mnt/windows' }])
    expect(r.list).toEqual([{ windows: 'C:\\', linux: '/mnt/windows' }, { windows: 'c:\\', linux: '/media/du/Windows' }])
    r = upsertRules(r.list, [{ windows: 'C:\\', linux: '/mnt/windows' }])
    expect(r.changed).toBe(false)
    for (const m of ['/a', '/b', '/c']) r = upsertRules(r.list, [{ windows: 'C:\\', linux: m }])
    expect(r.list.map((x) => x.linux)).toEqual(['/c', '/b', '/a'])
    const { forge } = fakeWindows()
    expect(addRulesToSettings(forge, [{ windows: 'C:\\', linux: '/mnt/windows' }])).toBe(true)
    expect(JSON.parse(readFileSync(join(forge, 'settings.json'), 'utf8')).data.pathMap).toEqual([{ windows: 'C:\\', linux: '/mnt/windows' }])
  })

  it('Dateinamen im gemeinsamen Ordner sind auch unter Windows gueltig', () => {
    const { forge } = fakeWindows()
    mergeLocalInto(linuxData(), forge, { backupLocal: true, platform: 'linux' })
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [e.name, ...walk(join(d, e.name))] : [e.name]))
    for (const n of walk(forge)) expect(isSafeFileName(n), n).toBe(true)
  })
})

describe('fstab-Zeile fuer „Windows-Laufwerk immer einbinden“', () => {
  const part: NtfsPartition = { device: '/dev/nvme0n1p3', fstype: 'ntfs', label: 'Windows', uuid: '01DA2B3C4D5E6F70', size: 5e11, mountpoint: '/media/du/Windows', bitlocker: false }
  it('Vorschau: UUID, ntfs3, uid/gid, nofail, x-gvfs-show; Befehl zum Kopieren mit Sicherung', () => {
    const p = fstabPlan(part, true, 1000, 1000, '# leer\n', true)
    expect(p.ok).toBe(true)
    expect(p.mountPoint).toBe('/mnt/windows')
    expect(p.line).toBe('UUID=01DA2B3C4D5E6F70  /mnt/windows  ntfs3  uid=1000,gid=1000,umask=022,windows_names,nofail,x-gvfs-show  0  0')
    expect(p.command).toContain('sudo cp -p /etc/fstab /etc/fstab.forge-sicherung')
    expect(p.command).toContain('sudo tee -a /etc/fstab')
    expect(fstabPlan({ ...part, label: 'Meine Daten!' }, false, 1000, 1000, '', true).mountPoint).toBe('/mnt/meine-daten')
    const already = fstabPlan(part, true, 1000, 1000, 'UUID=01DA2B3C4D5E6F70 /win ntfs3 defaults 0 0\n', true)
    expect(already).toMatchObject({ ok: false, already: true })
    expect(fstabPlan({ ...part, uuid: '' }, true, 1000, 1000, '', true).ok).toBe(false)
    expect(fstabPlan({ ...part, bitlocker: true }, true, 1000, 1000, '', true).ok).toBe(false)
  })
  it('Eintragen ueber pkexec mit geprueften Argumenten (gemockt), Abbruch der Passwortabfrage', async () => {
    const p = fstabPlan(part, true, 1000, 1000, '', true)
    const calls: { cmd: string; args: string[] }[] = []
    const r = await applyFstab(p, async (cmd, args) => { calls.push({ cmd, args }); return { code: 0, stdout: 'Eingetragen.\n', stderr: '' } })
    expect(r.ok).toBe(true)
    expect(calls[0]!.cmd).toBe('pkexec')
    expect(calls[0]!.args.slice(0, 2)).toEqual(['/bin/sh', '-c'])
    expect(calls[0]!.args[2]).toContain('cp -p /etc/fstab "/etc/fstab.forge-sicherung-')
    expect(calls[0]!.args.slice(3)).toEqual(['forge-fstab', '01DA2B3C4D5E6F70', '/mnt/windows', p.line])
    const no = await applyFstab(p, async () => ({ code: 126, stdout: '', stderr: '' }))
    expect(no).toMatchObject({ ok: false })
    expect(no.message).toMatch(/nichts geändert/)
    expect((await applyFstab({ ...p, line: p.line + "'; reboot" }, async () => ({ code: 0, stdout: '', stderr: '' }))).ok).toBe(false)
  })
})
