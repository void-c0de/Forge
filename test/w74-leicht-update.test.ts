// Welle 74 (leicht): Windows fest installiert (Forge-Setup.exe) - Update ueber das Setup, Umstieg von der einzelnen Forge.exe, Rueckfall,
// Versionswahl ueber beide Wege, Weiterleitung beim Start (installation.ts). Gegen ein erfundenes GitHub auf 127.0.0.1; nichts wird
// wirklich installiert (das prueft test/w74-leicht-setup-win.test.ts mit der echten Datei unter Windows).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { z } from 'zod'
import { Updater, readPinFile, windowsSetupScript, writePinFile, type UpdaterDeps } from '../src/main/updater'
import { cleanChildEnv, installArt, installationMerken, installZiel, startWeiche, UNINSTALLER, type WeicheLage } from '../src/main/installation'
import { winMenuKeys } from '../src/main/open-with'
import { GPU_PREF_KEY } from '../src/main/gpu-win'
// @ts-expect-error Skript ohne Typen
import { buildManifest } from '../scripts/release-manifest.mjs'
// @ts-expect-error Skript ohne Typen
import { planVersions } from '../scripts/release-versions.mjs'

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const sha40 = (n: number): string => n.toString(16).padStart(40, '0')
type Release = Record<string, Buffer>
let dir = '', server: Server, base = '', releases: Record<string, Release>, spawned: Record<string, string>[], quits: number, code: number

/** Release so, wie es die Action baut: Forge.exe (alter Name), ab Build 50 zusaetzlich Forge-Setup.exe. */
const release = (build: number, setup = build >= 50): Release => {
  const exe = Buffer.from(`EINZELDATEI-${build}-`.repeat(500)), inst = Buffer.from(`SETUP-${build}-`.repeat(300))
  const manifest = buildManifest({ platform: 'windows', file: 'Forge.exe', size: exe.length, sha256: sha(exe), build, sha: sha40(build), changes: ['Erfunden'], prev: null, installer: setup ? { file: 'Forge-Setup.exe', size: inst.length, sha256: sha(inst) } : null })
  return { 'Forge.exe': exe, ...(setup ? { 'Forge-Setup.exe': inst } : {}), 'manifest.json': Buffer.from(JSON.stringify(manifest)) }
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w74-upd-'))
  mkdirSync(join(dir, 'daten'))
  mkdirSync(join(dir, 'temp'))
  spawned = []
  quits = 0
  code = 0
  releases = { 'forge-windows': release(60), 'forge-windows-b55': release(55), 'forge-windows-b40': release(40) }
  releases['forge-windows']['versions.json'] = Buffer.from(JSON.stringify(planVersions({ moving: 'forge-windows', manifest: JSON.parse(String(releases['forge-windows']['manifest.json'])), prevBuilds: [55, 40].map((b) => { const m = JSON.parse(String(releases[`forge-windows-b${b}`]['manifest.json'])); return { build: b, sha: m.sha, date: '', file: m.file, size: m.size, sha256: m.sha256, title: '', changes: [] } }), tags: null }).index))
  server = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url!, 'http://x').pathname)
    const tag = /\/releases\/tags\/(.+)$/.exec(p)?.[1]
    if (tag) {
      const r = releases[tag]
      if (!r) { res.writeHead(404); return void res.end('{}') }
      return void res.end(JSON.stringify({ html_url: 'https://github.com/void-c0de/Forge/releases', assets: Object.entries(r).map(([name, b]) => ({ name, size: b.length, url: `${base}/repos/void-c0de/Forge/releases/assets/${tag}/${name}` })) }))
    }
    const a = /\/assets\/([^/]+)\/(.+)$/.exec(p)
    const b = a && releases[a[1]]?.[a[2]]
    if (!b) { res.writeHead(404); return void res.end() }
    res.end(b)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
afterEach(async () => {
  await new Promise((r) => server.close(r))
  rmSync(dir, { recursive: true, force: true })
})
const daten = (): string => join(dir, 'daten')
const ziel = (): string => join(dir, 'Programs', 'forge', 'Forge.exe')
const pin = (): string => join(daten(), 'update-pin.json')
function mk(art: 'einzeldatei' | 'installiert', build: number, over: Partial<UpdaterDeps> = {}): Updater {
  if (art === 'installiert') { mkdirSync(join(dir, 'Programs', 'forge'), { recursive: true }); writeFileSync(join(dir, 'Programs', 'forge', UNINSTALLER), 'x') }
  const exe = art === 'installiert' ? ziel() : join(dir, 'temp-entpackt', 'Forge.exe')
  return new Updater({
    current: { version: '0.1.0', build, sha: sha40(build), commit: '', builtAt: '' }, platform: 'win32', packaged: true, execPath: exe, dataDir: daten,
    env: { LOCALAPPDATA: dir, ...(art === 'einzeldatei' ? { PORTABLE_EXECUTABLE_FILE: join(dir, 'Alt', 'Forge.exe') } : {}) },
    token: () => ({ value: 'erfunden', encrypted: true }), autoCheck: () => true, isBusy: () => false, onStatus: () => undefined, tempDir: () => join(dir, 'temp'),
    spawnHelper: async (_c, _a, env) => { spawned.push(env); return code }, relaunch: () => undefined, quit: () => { quits++ }, apiBase: base, pid: 42,
    pinnedBuild: () => readPinFile(pin(), 'windows'), setPinnedBuild: (b) => writePinFile(pin(), 'windows', b),
    umzugGefragt: () => existsSync(join(daten(), 'umzug.json')), setUmzugGefragt: () => writeFileSync(join(daten(), 'umzug.json'), '{}'),
    ...over
  })
}
const skript = (): string => readFileSync(spawned[0].FORGE_UPD_SCRIPT, 'utf8')

describe('Versionen vor Welle 74 aktualisieren sich weiter', () => {
  it('manifest.json: das alte Schema (eingefroren) liest es und findet die einzelne Forge.exe', () => {
    // Stand Build 57 (Welle 73), NICHT anpassen: so lesen es die ausgelieferten Versionen
    const alt = z.object({
      schemaVersion: z.number().int().positive(), platform: z.enum(['windows', 'linux', 'android']), build: z.number().int().positive(), sha: z.string().regex(/^[0-9a-f]{7,40}$/i),
      date: z.string().max(64).catch(''), file: z.string().min(1).max(200).regex(/^[^/\\]+$/), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/i),
      changes: z.array(z.string().max(2000)).max(200).catch([]).default([]), history: z.array(z.unknown()).max(50).catch([]).default([])
    })
    const r = releases['forge-windows'], m = alt.parse(JSON.parse(String(r['manifest.json'])))
    expect([m.file, m.size, m.sha256]).toEqual(['Forge.exe', r['Forge.exe'].length, sha(r['Forge.exe'])])
  })
})

describe('Installer-Einstellungen', () => {
  const lies = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8')
  it('je Benutzer, ohne Administrator, Daten bleiben beim Entfernen; entfernt genau die Eintraege, die Forge anlegt', () => {
    const yml = lies('electron-builder.yml')
    for (const z of ['artifactName: Forge-Setup.exe', 'perMachine: false', 'deleteAppDataOnUninstall: false', 'createStartMenuShortcut: true', 'artifactName: Forge.exe']) expect(yml).toContain(z)
    const nsh = lies('build/installer.nsh')
    for (const k of winMenuKeys()) expect(nsh).toContain(`DeleteRegKey HKCU "${k.replace('HKCU\\', '')}"`)
    expect(nsh).toContain(GPU_PREF_KEY.replace('HKCU\\', ''))
    expect(nsh).not.toMatch(/APPDATA\\Forge|RMDir \/r/)
  })
})

describe('Fest installiert', () => {
  it('Update laedt das Setup (nicht die Einzeldatei), prueft es und uebergibt es dem Hilfsskript mit Rueckfall', async () => {
    const u = mk('installiert', 55)
    expect((await u.check()).available).toMatchObject({ build: 60, file: 'Forge-Setup.exe', size: releases['forge-windows']['Forge-Setup.exe'].length })
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status().message).toMatch(/aktualisiert/)
    expect(spawned).toHaveLength(1)
    expect(readFileSync(spawned[0].FORGE_UPD_SRC)).toEqual(releases['forge-windows']['Forge-Setup.exe'])
    expect(spawned[0]).toMatchObject({ FORGE_UPD_DST: ziel(), FORGE_UPD_ALT: ziel(), FORGE_UPD_ARGS: '--updated', FORGE_UPD_PID: '42' })
    expect(skript()).toBe(windowsSetupScript())
    expect(quits).toBe(1)
    expect(u.status().umzug).toBeUndefined()
  })

  it('beschaedigtes Setup: nichts wird ausgefuehrt, Forge laeuft weiter', async () => {
    const u = mk('installiert', 55)
    await u.check()
    releases['forge-windows']['Forge-Setup.exe'] = Buffer.from(releases['forge-windows']['Forge-Setup.exe'].toString().replace('SETUP', 'BOESE'))
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/Prüfsumme/) })
    expect([spawned.length, quits]).toEqual([0, 0])
    expect(readdirSync(join(dir, 'temp'))).toEqual([])
  })

  it('zurueck auf eine Version mit Setup: Setup dieses Builds, festgehalten', async () => {
    const u = mk('installiert', 60)
    await u.listVersions()
    u.install({ whenIdle: false, build: 55 })
    await u.whenSettled()
    expect(readFileSync(spawned[0].FORGE_UPD_SRC)).toEqual(releases['forge-windows-b55']['Forge-Setup.exe'])
    expect(readPinFile(pin(), 'windows')).toBe(55)
  })

  it('zurueck auf eine Version von frueher (nur Einzeldatei): liegt neben den Daten, das Startmenue fuehrt dorthin, bis „Neueste wieder zulassen“', async () => {
    const u = mk('installiert', 60)
    await u.listVersions()
    u.install({ whenIdle: false, build: 40 })
    await u.whenSettled()
    const alt = join(daten(), 'fruehere-version', 'Forge.exe')
    expect(spawned[0].FORGE_UPD_DST).toBe(alt)
    expect(skript()).toContain('move /y')
    writeFileSync(alt, 'x') // was das Hilfsskript tut
    const lage: WeicheLage = { platform: 'win32', packaged: true, env: {}, execPath: ziel(), build: 60, dataDir: daten() }
    expect(startWeiche(lage)).toBe(alt)
    installationMerken(lage, true)
    expect(existsSync(alt)).toBe(true)
    writePinFile(pin(), 'windows', 0) // die alte Version hebt das Festhalten auf
    expect(startWeiche(lage)).toBeNull()
    installationMerken(lage, true)
    expect(existsSync(join(daten(), 'fruehere-version'))).toBe(false)
  })

  it('Release ohne Setup: klare Meldung statt halber Sache', async () => {
    releases['forge-windows'] = release(60, false)
    const u = mk('installiert', 55)
    await u.check()
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status().message).toMatch(/fehlt die Installationsdatei/)
    expect(quits).toBe(0)
  })
})

describe('Einzelne Forge.exe', () => {
  it('normales Update tauscht weiter die Datei aus', async () => {
    mkdirSync(join(dir, 'Alt'))
    const u = mk('einzeldatei', 55)
    expect((await u.check()).available?.file).toBe('Forge.exe')
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(spawned[0].FORGE_UPD_DST).toBe(join(dir, 'Alt', 'Forge.exe'))
    expect(readFileSync(spawned[0].FORGE_UPD_SRC)).toEqual(releases['forge-windows']['Forge.exe'])
  })

  it('fest installieren: einmal angeboten, laedt das Setup; bei Misserfolg startet die bisherige Datei wieder', async () => {
    const u = mk('einzeldatei', 60)
    expect(u.status().umzug).toEqual({ anbieten: true })
    u.install({ whenIdle: false, umzug: true })
    expect(u.status().umzug).toMatchObject({ laeuft: true })
    await u.whenSettled()
    expect(spawned[0]).toMatchObject({ FORGE_UPD_DST: installZiel({ LOCALAPPDATA: dir }), FORGE_UPD_ALT: join(dir, 'Alt', 'Forge.exe'), FORGE_UPD_ARGS: '', FORGE_UPD_ERR: join(daten(), 'update-fehler.txt') })
    expect(quits).toBe(1)
    writeFileSync(join(daten(), 'update-fehler.txt'), 'Fehler 2')
    const danach = mk('einzeldatei', 60)
    danach.start()
    danach.stop()
    expect(danach.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/läuft unverändert weiter/), umzug: { anbieten: false } })
    expect(existsSync(join(daten(), 'update-fehler.txt'))).toBe(false)
  })

  it('„Später“ fragt nicht noch einmal, die Einstellungen bieten es weiter an; ohne Zugang oder festgehalten wird nie von selbst gefragt', () => {
    expect(mk('einzeldatei', 60, { token: () => ({ value: '', encrypted: false }) }).status().umzug).toEqual({ anbieten: false })
    writePinFile(pin(), 'windows', 60)
    expect(mk('einzeldatei', 60).status().umzug).toEqual({ anbieten: false })
    writePinFile(pin(), 'windows', 0)
    const u = mk('einzeldatei', 60)
    expect(u.umzugSpaeter().umzug).toEqual({ anbieten: false })
    expect(mk('einzeldatei', 60).status().umzug).toEqual({ anbieten: false })
  })

  it('Umzug, waehrend ein Auftrag laeuft: fragt erst; Hilfsskript startet nicht: nichts passiert', async () => {
    let busy = true
    const u = mk('einzeldatei', 60, { isBusy: () => busy, waitPollMs: 10 })
    expect(() => u.install({ whenIdle: false, umzug: true })).toThrow(/Auftrag läuft/)
    code = 1
    u.install({ whenIdle: true, umzug: true })
    setTimeout(() => { busy = false }, 60)
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', umzug: { anbieten: false } })
    expect(u.status().umzug?.laeuft).toBeUndefined()
    expect(quits).toBe(0)
  })
})

describe('Welche Fassung startet? (installation.ts)', () => {
  const alt = 'C:\\Tools\\Forge.exe', inst = 'C:\\Users\\Erfunden\\AppData\\Local\\Programs\\forge\\Forge.exe'
  const merk = (build: number, offen = 0): void => writeFileSync(join(daten(), 'installiert.json'), JSON.stringify({ v: 1, exe: inst, build, offen }))
  const einzel = (build: number, exe = alt, env = {}): WeicheLage => ({ platform: 'win32', packaged: true, env: { PORTABLE_EXECUTABLE_FILE: exe, ...env }, execPath: 'C:\\Temp\\Forge-void-c0de\\Forge.exe', build, dataDir: daten(), exists: () => true })

  it('alte Verknuepfung auf die einzelne Datei fuehrt zur Installation', () => {
    expect(startWeiche(einzel(60))).toBeNull()
    merk(60)
    expect(startWeiche(einzel(60))).toBe(inst)
    expect(startWeiche(einzel(55))).toBe(inst)
  })
  it('laeuft selbst: neuer als die Installation, festgehalten, schon weitergeleitet, Installation weg oder zuletzt zweimal ohne Fenster', () => {
    merk(60)
    expect(startWeiche(einzel(61))).toBeNull()
    expect(startWeiche(einzel(60, alt, { FORGE_WEICHE: '1' }))).toBeNull()
    expect(startWeiche({ ...einzel(60), exists: () => false })).toBeNull()
    expect(startWeiche({ ...einzel(60), build: 0 })).toBeNull()
    writePinFile(pin(), 'windows', 60)
    expect(startWeiche(einzel(60))).toBeNull()
    writePinFile(pin(), 'windows', 0)
    merk(60, 2)
    expect(startWeiche(einzel(60))).toBeNull()
  })
  it('die Installation zaehlt Starts ohne Fenster und setzt zurueck, sobald eins steht', () => {
    const lage: WeicheLage = { platform: 'win32', packaged: true, env: {}, execPath: inst, build: 60, dataDir: daten(), exists: () => true }
    const offen = (): number => JSON.parse(readFileSync(join(daten(), 'installiert.json'), 'utf8')).offen
    installationMerken(lage, false)
    installationMerken(lage, false)
    expect(offen()).toBe(2)
    installationMerken(lage, true)
    expect(offen()).toBe(0)
  })
  it('nichts davon unter Linux', () => {
    merk(60)
    expect(startWeiche({ ...einzel(60), platform: 'linux' })).toBeNull()
  })
  it('Art der Installation; Umgebung fuer den Neustart ohne Reste', () => {
    const exists = (p: string): boolean => p === win32.join(win32.dirname(inst), UNINSTALLER)
    expect(installArt({ platform: 'win32', packaged: true, env: {}, execPath: inst, exists })).toBe('installiert')
    expect(installArt({ platform: 'win32', packaged: true, env: {}, execPath: 'D:\\win-unpacked\\Forge.exe', exists })).toBe('ordner')
    expect(cleanChildEnv({ PATH: 'x', FORGE_WEICHE: '1', PORTABLE_EXECUTABLE_FILE: 'y' }, { A: 'b' })).toEqual({ PATH: 'x', A: 'b' })
  })
})
