// Welle 36: Versionswahl / Zurueckgehen auf einen aelteren Build. Geprueft gegen ein Mock-GitHub auf 127.0.0.1 (nur erfundene
// Daten, kein echter Token): versions.json lesen, Asset der gewaehlten Version (Release forge-<plattform>-b<build>) je Plattform,
// Festhalten (kein Angebot, solange festgehalten; Angebot nach "Neueste wieder zulassen"), dazu scripts/release-versions.mjs
// (Ausduennen auf die neuesten 15, versions.json) und die Workflows.
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  Updater, type UpdaterDeps, parseVersionIndex, pinActive, shouldOffer, pinAfterInstall, markInstalled, readPinFile, writePinFile
} from '../src/main/updater'
import { updateVersionTag, UPDATE_VERSIONS_KEEP, type UpdateStatus } from '../src/core/types'
import { versionRowTitle, versionConfirmText } from '../src/renderer/src/components/UpdateSettings'

const root = resolve(import.meta.dirname, '..')
const TOKEN = 'github_pat_ERFUNDEN_versionen_456'
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const shaOf = (n: number): string => (n.toString(16).padStart(2, '0')).repeat(20)

interface Build { build: number; file: Buffer }
interface Gh { server: Server; base: string; reqs: { path: string; auth?: string }[]; builds: Build[]; moving: string; fileName: string; platform: 'linux' | 'windows'; noIndex: boolean; badSha: boolean }

function manifestOf(g: Gh, b: Build): Record<string, unknown> {
  return {
    schemaVersion: 1, platform: g.platform, build: b.build, sha: shaOf(b.build), date: `2026-11-${String(b.build % 28 + 1).padStart(2, '0')}T10:00:00.000Z`,
    file: g.fileName, size: b.file.length, sha256: sha(b.file), changes: [`Erfundene Aenderung ${b.build}`], history: []
  }
}
function indexOf(g: Gh): Record<string, unknown> {
  const sorted = [...g.builds].sort((a, b) => b.build - a.build)
  return {
    schemaVersion: 1, platform: g.platform, keep: 15, updated: 'x',
    builds: sorted.map((b) => ({ ...manifestOf(g, b), title: `Erfundene Neuigkeit zu Build ${b.build}`, sha256: g.badSha && b.build === 41 ? 'f'.repeat(64) : sha(b.file), changes: [`Erfundene Aenderung ${b.build}`] }))
  }
}

async function startGh(platform: 'linux' | 'windows' = 'linux'): Promise<Gh> {
  const moving = platform === 'linux' ? 'forge-linux' : 'forge-windows'
  const fileName = platform === 'linux' ? 'Forge.AppImage' : 'Forge.exe'
  const g = { reqs: [], moving, fileName, platform, noIndex: false, badSha: false, builds: [40, 41, 42].map((n) => ({ build: n, file: Buffer.from(`ERFUNDENER-BUILD-${n}-`.repeat(500)) })) } as unknown as Gh
  // Asset-IDs: <build>1 = manifest.json, <build>2 = Datei, 9 = versions.json
  g.server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x')
    g.reqs.push({ path: url.pathname, auth: req.headers['authorization'] as string | undefined })
    const authed = req.headers['authorization'] === `Bearer ${TOKEN}`
    const rel = /^\/repos\/void-c0de\/Forge\/releases\/tags\/(.+)$/.exec(url.pathname)
    if (rel) {
      if (!authed) { res.writeHead(401); res.end('{}'); return }
      const tag = rel[1]
      const newest = Math.max(...g.builds.map((b) => b.build))
      const build = tag === g.moving ? newest : (() => { const m = new RegExp(`^${g.moving}-b(\\d+)$`).exec(tag); return m ? Number(m[1]) : 0 })()
      const b = g.builds.find((x) => x.build === build)
      if (!b) { res.writeHead(404); res.end('{"message":"Not Found"}'); return }
      const a = (id: string, name: string, size: number): Record<string, unknown> => ({ name, url: `${g.base}/repos/void-c0de/Forge/releases/assets/${id}`, size })
      const assets = [a(`${b.build}1`, 'manifest.json', 100), a(`${b.build}2`, g.fileName, b.file.length)]
      if (tag === g.moving && !g.noIndex) assets.push(a('9', 'versions.json', 100))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ html_url: `https://github.com/void-c0de/Forge/releases/tag/${tag}`, assets }))
      return
    }
    const as = /^\/repos\/void-c0de\/Forge\/releases\/assets\/(\d+)$/.exec(url.pathname)
    if (as) {
      if (!authed) { res.writeHead(401); res.end(); return }
      res.writeHead(302, { location: `${g.base}/signed/${as[1]}` })
      res.end()
      return
    }
    const sg = /^\/signed\/(\d+)$/.exec(url.pathname)
    if (sg) {
      if (req.headers['authorization']) { res.writeHead(400); res.end('Token darf hier nicht ankommen'); return }
      const id = sg[1]
      if (id === '9') { res.writeHead(200); res.end(JSON.stringify(indexOf(g))); return }
      const b = g.builds.find((x) => `${x.build}1` === id || `${x.build}2` === id)
      if (!b) { res.writeHead(404); res.end(); return }
      res.writeHead(200)
      res.end(id.endsWith('1') ? JSON.stringify(manifestOf(g, b)) : b.file)
      return
    }
    res.writeHead(404); res.end()
  })
  await new Promise<void>((r) => g.server.listen(0, '127.0.0.1', () => r()))
  g.base = `http://127.0.0.1:${(g.server.address() as { port: number }).port}`
  return g
}

let dir: string
let gh: Gh
let pin: number
let quits: number
let relaunched: string[]
let spawned: { env: Record<string, string> }[]

function deps(over: Partial<UpdaterDeps> = {}): UpdaterDeps {
  return {
    current: { version: '0.1.0', build: 42, sha: shaOf(42), commit: 'x', builtAt: '' },
    platform: 'linux', packaged: true, env: { APPIMAGE: join(dir, 'Forge.AppImage'), PORTABLE_EXECUTABLE_FILE: join(dir, 'Forge.exe') },
    token: () => ({ value: TOKEN, encrypted: true }), autoCheck: () => true, isBusy: () => false, onStatus: (_s: UpdateStatus) => undefined,
    tempDir: () => dir, spawnHelper: async (_c, _a, env) => { spawned.push({ env }); return 0 }, relaunch: (p) => { relaunched.push(p) }, quit: () => { quits++ },
    apiBase: gh.base, pid: 4242, waitPollMs: 20,
    pinnedBuild: () => pin, setPinnedBuild: (b) => { pin = b },
    ...over
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w36-'))
  pin = 0; quits = 0; relaunched = []; spawned = []
  gh = await startGh()
  writeFileSync(join(dir, 'Forge.AppImage'), 'LAUFENDE-VERSION')
  writeFileSync(join(dir, 'Forge.exe'), 'LAUFENDE-VERSION')
})
afterEach(async () => {
  await new Promise<void>((r) => gh.server.close(() => r()))
  rmSync(dir, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
describe('versions.json lesen (rein)', () => {
  it('nimmt gueltige Eintraege, verwirft kaputte/doppelte, sortiert neueste zuerst, ignoriert unbekannte Felder', () => {
    const l = parseVersionIndex({
      schemaVersion: 1, platform: 'linux', zukunft: true, builds: [
        { build: 40, sha: shaOf(40), date: 'd', title: 'Alt', unbekannt: 1 },
        { build: 42, title: 'Neu', changes: ['A'] },
        { build: 42, title: 'Doppelt' },
        { build: -1 }, 'kaputt', null, { build: 41, title: 5 }
      ]
    }, 'linux')
    expect(l?.map((e) => e.build)).toEqual([42, 41, 40])
    expect(l?.[0].title).toBe('Neu')
    expect(l?.[1].title).toBe('') // falscher Typ -> leer statt Fehler
    expect(l?.[2]).not.toHaveProperty('unbekannt')
  })
  it('andere Plattform oder kein Index -> null', () => {
    expect(parseVersionIndex({ schemaVersion: 1, platform: 'windows', builds: [] }, 'linux')).toBeNull()
    expect(parseVersionIndex({ foo: 1 }, 'linux')).toBeNull()
    expect(parseVersionIndex(null, 'linux')).toBeNull()
  })
  it('"aktuell installiert" nach Build-Nummer oder Commit', () => {
    const l = parseVersionIndex({ schemaVersion: 1, platform: 'linux', builds: [{ build: 42, sha: shaOf(42) }, { build: 41, sha: shaOf(41) }] }, 'linux')!
    expect(markInstalled(l, { build: 41, sha: '' }).map((e) => e.installed)).toEqual([false, true])
    expect(markInstalled(l, { build: 7, sha: shaOf(42).slice(0, 7) }).map((e) => e.installed)).toEqual([true, false])
    expect(markInstalled(l, { build: 0, sha: '' }).every((e) => !e.installed)).toBe(true)
  })
  it('Tag je Plattform', () => {
    expect(updateVersionTag('linux', 57)).toBe('forge-linux-b57')
    expect(updateVersionTag('windows', 3)).toBe('forge-windows-b3')
    expect(updateVersionTag('android', 9)).toBe('forge-remote-b9')
  })
})

describe('Festhalten (rein)', () => {
  it('pinActive / shouldOffer / pinAfterInstall', () => {
    expect(pinActive(0, 40)).toBe(false)
    expect(pinActive(40, 40)).toBe(true)
    expect(pinActive(40, 39)).toBe(true)
    expect(pinActive(40, 41)).toBe(false) // von Hand neuer installiert -> veraltet
    expect(pinActive(40, 0)).toBe(false) // eigener Build
    const m = { build: 42, sha: shaOf(42) }
    expect(shouldOffer(m, { build: 40, sha: shaOf(40) }, 40)).toBe(false)
    expect(shouldOffer(m, { build: 40, sha: shaOf(40) }, 0)).toBe(true)
    expect(pinAfterInstall(40, 42)).toBe(40)
    expect(pinAfterInstall(42, 42)).toBe(0)
  })
  it('Pin-Datei je System (andere Plattform zaehlt nicht, 0 loescht)', () => {
    const p = join(dir, 'update-pin.json')
    expect(readPinFile(p, 'linux')).toBe(0)
    writePinFile(p, 'linux', 40)
    expect(readPinFile(p, 'linux')).toBe(40)
    expect(readPinFile(p, 'windows')).toBe(0)
    writeFileSync(p, 'kaputt')
    expect(readPinFile(p, 'linux')).toBe(0)
    writePinFile(p, 'linux', 0)
    expect(existsSync(p)).toBe(false)
  })
})

describe('Versionsliste und Installation gegen Mock-GitHub', () => {
  it('ohne Token, Projekt privat: eine Anfrage ohne Anmeldung, dann der Hinweis auf den Zugang', async () => {
    const u = new Updater(deps({ token: () => ({ value: '', encrypted: false }) }))
    await expect(u.listVersions()).rejects.toThrow(/braucht Forge gerade noch deinen Zugang zu GitHub/)
    expect(gh.reqs.map((r) => r.auth)).toEqual([undefined])
    expect(u.status().lastResult).toBe('ohne-token')
  })

  it('eine Abfrage des Releases + versions.json; Token nie an den Download-Server', async () => {
    const u = new Updater(deps())
    const l = await u.listVersions()
    expect(l.builds.map((b) => [b.build, b.installed])).toEqual([[42, true], [41, false], [40, false]])
    expect(l.newestBuild).toBe(42)
    expect(l.builds[1].title).toBe('Erfundene Neuigkeit zu Build 41')
    expect(gh.reqs.map((r) => r.path)).toEqual(['/repos/void-c0de/Forge/releases/tags/forge-linux', '/repos/void-c0de/Forge/releases/assets/9', '/signed/9'])
    expect(gh.reqs.filter((r) => r.path.startsWith('/signed/')).every((r) => !r.auth)).toBe(true)
  })

  it('altes Release ohne versions.json: leere Liste mit Hinweis', async () => {
    gh.noIndex = true
    const l = await new Updater(deps()).listVersions()
    expect(l.builds).toEqual([])
    expect(l.message).toMatch(/noch keine Versionsliste/)
  })

  it('Linux: aelteren Build waehlen -> Datei aus forge-linux-b40, AppImage ersetzt, Neustart, festgehalten', async () => {
    const u = new Updater(deps())
    await u.listVersions()
    expect(() => u.install({ whenIdle: false, build: 42 })).toThrow(/bereits installiert/)
    expect(() => u.install({ whenIdle: false, build: 39 })).toThrow(/nicht \(mehr\) in der Versionsliste/)
    const s = u.install({ whenIdle: false, build: 40 })
    expect(s.installingBuild).toBe(40)
    await u.whenSettled()
    expect(readFileSync(join(dir, 'Forge.AppImage')).equals(gh.builds[0].file)).toBe(true)
    expect(gh.reqs.some((r) => r.path === '/repos/void-c0de/Forge/releases/tags/forge-linux-b40')).toBe(true)
    expect(relaunched).toEqual([join(dir, 'Forge.AppImage')])
    expect(quits).toBe(1)
    expect(pin).toBe(40)
  })

  it('Windows: gewaehlter Build wird neben die Forge.exe geladen, Hilfsskript ersetzt', async () => {
    await new Promise<void>((r) => gh.server.close(() => r()))
    gh = await startGh('windows')
    const u = new Updater(deps({ platform: 'win32', apiBase: gh.base }))
    await u.listVersions()
    u.install({ whenIdle: false, build: 41 })
    await u.whenSettled()
    expect(gh.reqs.some((r) => r.path === '/repos/void-c0de/Forge/releases/tags/forge-windows-b41')).toBe(true)
    expect(spawned).toHaveLength(1)
    expect(spawned[0].env.FORGE_UPD_DST).toBe(join(dir, 'Forge.exe'))
    expect(readFileSync(spawned[0].env.FORGE_UPD_SRC).equals(gh.builds[1].file)).toBe(true)
    expect(pin).toBe(41)
  })

  it('neuesten Build waehlen hebt das Festhalten auf', async () => {
    pin = 40
    const u = new Updater(deps({ current: { version: '0.1.0', build: 40, sha: shaOf(40), commit: 'x', builtAt: '' } }))
    await u.listVersions()
    u.install({ whenIdle: false, build: 42 })
    await u.whenSettled()
    expect(quits).toBe(1)
    expect(pin).toBe(0)
  })

  it('Pruefsumme in versions.json passt nicht zur manifest.json -> nichts ersetzt, Festhalten unveraendert', async () => {
    gh.badSha = true
    const u = new Updater(deps())
    await u.listVersions()
    u.install({ whenIdle: false, build: 41 })
    await u.whenSettled()
    const s = u.status()
    expect(s.phase).toBe('error')
    expect(s.message).toMatch(/Prüfsummen/)
    expect(s.installingBuild).toBeUndefined()
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('LAUFENDE-VERSION')
    expect(quits).toBe(0)
    expect(pin).toBe(0)
  })

  it('festgehalten: keine Angebote (auch nicht beim manuellen Pruefen), nach "Neueste wieder zulassen" wieder', async () => {
    pin = 40
    const u = new Updater(deps({ current: { version: '0.1.0', build: 40, sha: shaOf(40), commit: 'x', builtAt: '' } }))
    let s = await u.check()
    expect(s.available).toBeNull()
    expect(s.lastResult).toBe('aktuell')
    expect(s.pinnedBuild).toBe(40)
    expect(s.message).toMatch(/festgehalten/)
    s = await u.unpin()
    expect(pin).toBe(0)
    expect(s.pinnedBuild).toBeUndefined()
    expect(s.available?.build).toBe(42)
    expect(s.lastResult).toBe('neu')
    u.stop()
  })

  it('veraltetes Festhalten (von Hand neuer installiert) wird beim Start vergessen und bremst nichts', async () => {
    pin = 40
    const u = new Updater(deps({ current: { version: '0.1.0', build: 41, sha: shaOf(41), commit: 'x', builtAt: '' } }))
    const s = await u.check()
    expect(s.available?.build).toBe(42)
    u.start()
    u.stop()
    expect(pin).toBe(0)
  })
})

describe('Oberflaeche: Texte der Versionswahl', () => {
  const e = { build: 40, sha: '', date: '2026-11-13T10:00:00.000Z', file: '', size: 0, sha256: '', title: 'Erfundene Neuigkeit', changes: [], installed: false }
  it('Zeile mit Build, Datum und Ueberschrift; Rueckfall auf Commit-Betreff', () => {
    expect(versionRowTitle(e)).toMatch(/^Build 40 · 13\.11\.2026.* · Erfundene Neuigkeit$/)
    expect(versionRowTitle({ ...e, title: '', changes: ['Erster Betreff'], date: '' })).toBe('Build 40 · Erster Betreff')
  })
  it('Rueckfrage warnt vor aelterer Version, neueren Einstellungen und dem Festhalten', () => {
    const t = versionConfirmText(e, 42, 42)
    expect(t).toMatch(/ÄLTERE Version/)
    expect(t).toMatch(/Einstellungen, Chats und Daten bleiben erhalten/)
    expect(t).toMatch(/festgehalten/)
    expect(versionConfirmText({ ...e, build: 42 }, 42, 40)).not.toMatch(/festgehalten|ÄLTERE/)
  })
})

// ---------------------------------------------------------------------------
interface VersionsModule {
  planVersions(o: Record<string, unknown>): { index: { platform: string; builds: { build: number; title: string; sha256: string }[] }; prune: string[] }
  parseBuildTag(moving: string, tag: string): number | null
  entryFromManifest(m: Record<string, unknown>): Record<string, unknown>
  main(argv: string[]): unknown
  KEEP_DEFAULT: number
}
let vm: VersionsModule
beforeAll(async () => {
  vm = (await import(pathToFileURL(join(root, 'scripts', 'release-versions.mjs')).href)) as VersionsModule
})

describe('scripts/release-versions.mjs', () => {
  const man = (build: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    schemaVersion: 1, platform: 'linux', build, sha: shaOf(build % 200), date: '2026-11-20T10:00:00.000Z', file: 'Forge.AppImage', size: 10, sha256: 'a'.repeat(64),
    changes: ['Betreff A', 'Betreff B'], history: [], neuigkeiten: { eintraege: [{ id: 'w36', datum: '2026-11-20', titel: 'Erfundene Welle', punkte: ['x'] }] }, ...over
  })
  it('Standard behaelt so viele wie der Client erwartet', () => {
    expect(vm.KEEP_DEFAULT).toBe(UPDATE_VERSIONS_KEEP)
  })
  it('Tags erkennen: nur <moving>-b<zahl>', () => {
    expect(vm.parseBuildTag('forge-linux', 'forge-linux-b57')).toBe(57)
    expect(vm.parseBuildTag('forge-linux', 'forge-linux')).toBeNull()
    expect(vm.parseBuildTag('forge-linux', 'forge-windows-b57')).toBeNull()
    expect(vm.parseBuildTag('forge-linux', 'forge-linux-b057')).toBeNull()
    expect(vm.parseBuildTag('forge-linux', 'forge-linux-b5x')).toBeNull()
  })
  it('Eintrag: Ueberschrift aus der neuesten Neuigkeit, sonst erster Betreff', () => {
    expect(vm.entryFromManifest(man(5))).toMatchObject({ build: 5, title: 'Erfundene Welle', newsId: 'w36', changes: ['Betreff A', 'Betreff B'] })
    expect(vm.entryFromManifest(man(5, { neuigkeiten: undefined }))).toMatchObject({ title: 'Betreff A' })
  })
  it('duennt auf die neuesten 15 aus, aktueller Build immer dabei, fremde Tags bleiben', () => {
    const tags = ['forge-linux', 'forge-windows', 'forge-windows-b3', ...Array.from({ length: 20 }, (_, i) => `forge-linux-b${i + 1}`)]
    const prev = Array.from({ length: 20 }, (_, i) => ({ build: i + 1, title: `Alt ${i + 1}`, sha256: 'b'.repeat(64) }))
    const p = vm.planVersions({ moving: 'forge-linux', manifest: man(21), prevBuilds: prev, tags, keep: 15 })
    expect(p.index.builds.map((b) => b.build)).toEqual([21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7])
    expect(p.index.builds[0].title).toBe('Erfundene Welle')
    expect(p.index.builds[1].title).toBe('Alt 20') // aus der vorigen versions.json uebernommen
    expect(p.prune).toEqual(['forge-linux-b6', 'forge-linux-b5', 'forge-linux-b4', 'forge-linux-b3', 'forge-linux-b2', 'forge-linux-b1'])
    expect(p.prune.some((t) => t.startsWith('forge-windows'))).toBe(false)
  })
  it('Neu-Lauf eines alten Baus: der aktuelle bleibt, dafuer faellt der aelteste weg', () => {
    const tags = Array.from({ length: 15 }, (_, i) => `forge-linux-b${i + 10}`)
    const p = vm.planVersions({ moving: 'forge-linux', manifest: man(3), tags, keep: 15 })
    expect(p.index.builds).toHaveLength(15)
    expect(p.index.builds.map((b) => b.build)).toContain(3)
    expect(p.prune).toEqual(['forge-linux-b10'])
  })
  it('Tag-Liste unbekannt: vorige versions.json gilt; Eintraege ohne Daten bleiben minimal', () => {
    const p = vm.planVersions({ moving: 'forge-linux', manifest: man(8), prevBuilds: [{ build: 7, title: 'Sieben' }], tags: null, keep: 15 })
    expect(p.index.builds.map((b) => b.build)).toEqual([8, 7])
    expect(p.prune).toEqual([])
    const q = vm.planVersions({ moving: 'forge-linux', manifest: man(8), prevBuilds: [], tags: ['forge-linux-b2'], keep: 15 })
    expect(q.index.builds[1]).toMatchObject({ build: 2, title: '' })
  })
  it('CLI schreibt versions.json, die der Updater liest, und die Loeschliste', () => {
    const d = mkdtempSync(join(tmpdir(), 'forge-w36-cli-'))
    try {
      writeFileSync(join(d, 'manifest.json'), JSON.stringify(man(17)))
      writeFileSync(join(d, 'prev.json'), JSON.stringify({ schemaVersion: 1, platform: 'linux', builds: [{ build: 16, title: 'Sechzehn' }] }))
      writeFileSync(join(d, 'tags.txt'), ['forge-linux', ...Array.from({ length: 16 }, (_, i) => `forge-linux-b${i + 1}`)].join('\n') + '\n')
      vm.main(['--moving', 'forge-linux', '--manifest', join(d, 'manifest.json'), '--prev', join(d, 'prev.json'), '--tags', join(d, 'tags.txt'), '--keep', '15', '--out', join(d, 'versions.json'), '--prune-out', join(d, 'prune.txt')])
      const parsed = parseVersionIndex(JSON.parse(readFileSync(join(d, 'versions.json'), 'utf8')), 'linux')
      expect(parsed?.map((b) => b.build)).toEqual([17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3])
      expect(parsed?.[1].title).toBe('Sechzehn')
      expect(readFileSync(join(d, 'prune.txt'), 'utf8')).toBe('forge-linux-b2\nforge-linux-b1\n')
      expect(() => vm.main(['--moving', 'forge-windows', '--manifest', join(d, 'manifest.json')])).toThrow(/passt nicht/)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
})

describe('Workflows: Build-Releases und versions.json', () => {
  for (const [wf, tag, file] of [['windows', 'forge-windows', 'dist/Forge.exe'], ['linux', 'forge-linux', 'Forge.AppImage'], ['android', 'forge-remote', 'Forge-Remote.apk']] as const) {
    it(`${wf}.yml: wanderndes Release bleibt, dazu ${tag}-b<Build>, versions.json und Ausduennen`, () => {
      const y = readFileSync(join(root, '.github', 'workflows', `${wf}.yml`), 'utf8')
      expect(y).toContain(`BTAG="${tag}-b$FORGE_BUILD"`)
      expect(y).toMatch(new RegExp(`gh release create "\\$BTAG" ${file.replace(/[./]/g, (c) => `\\${c}`)}( \\$SETUP)? manifest\\.json .*--prerelease --latest=false`))
      expect(y).toContain(`gh release download ${tag} -p versions.json -O prev-versions.json || true`)
      expect(y).toContain(`node scripts/release-versions.mjs --moving ${tag} --manifest manifest.json --prev prev-versions.json --tags release-tags.txt --keep 3`)
      expect(y).toMatch(new RegExp(`gh release create ${tag} \\S+( \\$SETUP)? manifest\\.json versions\\.json --target`))
      expect(y).toContain('done < prune-tags.txt')
      // Reihenfolge: Build-Release vor dem wandernden, Ausduennen erst ganz am Ende
      expect(y.indexOf('gh release create "$BTAG"')).toBeLessThan(y.indexOf(`gh release create ${tag} `))
      expect(y.indexOf(`gh release create ${tag} `)).toBeLessThan(y.indexOf('done < prune-tags.txt'))
    })
  }
})
