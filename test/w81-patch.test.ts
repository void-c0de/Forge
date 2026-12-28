// Welle 81: kleine Patches („Build 115 - Hotfix 1“) - Nummern (core/ausgabe.ts, scripts/ausgabe.mjs), Kennung der Huelle (scripts/huelle.mjs), das
// Packen (scripts/patch.mjs) und der ganze Weg im Updater gegen ein erfundenes GitHub auf 127.0.0.1. Nichts wird wirklich eingespielt: Das
// Hilfsskript selbst pruefen test/w81-patch-win.test.ts (Windows) und test/w81-patch-start-e2e.test.ts (echter Start unter Linux).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import { ausgabeText, HOTFIX_MAX, vergleicheAusgabe } from '../src/core/ausgabe'
import { newsZeile, parseNewsEntry, type NewsEntry } from '../src/core/neuigkeiten'
import { UPDATE_PATCH_TAG, UPDATE_TAGS, UpdateManifestSchema } from '../src/core/types'
import { isNewer, offerChanges, parsePatch, pinActive, pinAfterInstall, readPinFile, Updater, windowsPatchScript, writePinFile, type UpdaterDeps } from '../src/main/updater'
import { asarAlt, asarPfad, asarSichern, patchSkript, patchUmgebung, probeBeginnen, probeBeimBeenden, probeBestanden, UNINSTALLER } from '../src/main/installation'
import * as app from '../mobile/src/lib/updater'
import { versionConfirmText } from '../src/renderer/src/components/UpdateSettings'
import { hotfixNurFest, updatePill } from '../src/renderer/src/components/UpdateButton'
import { ausGit, ausOrdner, huelleKennung } from '../scripts/huelle.mjs'
// @ts-expect-error Skript ohne Typen
import * as zahl from '../scripts/ausgabe.mjs'
// @ts-expect-error Skript ohne Typen
import * as patch from '../scripts/patch.mjs'
// @ts-expect-error Skript ohne Typen
import { buildManifest } from '../scripts/release-manifest.mjs'
// @ts-expect-error Skript ohne Typen
import { planVersions } from '../scripts/release-versions.mjs'

const root = join(__dirname, '..')
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const sha40 = (n: number): string => n.toString(16).padStart(40, '0')
const HUELLE = 'a1b2c3d4e5f60718'

describe('Nummern', () => {
  it('erst der Build, dann der Hotfix; fehlt er, ist es 0', () => {
    const reihe = [{ build: 114 }, { build: 115 }, { build: 115, hotfix: 1 }, { build: 115, hotfix: 2 }, { build: 115, hotfix: 10 }, { build: 116 }, { build: 116, hotfix: 1 }]
    for (const [i, a] of reihe.entries()) for (const [k, b] of reihe.entries()) {
      expect(Math.sign(vergleicheAusgabe(a, b))).toBe(Math.sign(i - k))
      expect(Math.sign(zahl.vergleiche(a, b))).toBe(Math.sign(i - k)) // das Skript rechnet genauso
    }
    expect(vergleicheAusgabe(115, { build: 115, hotfix: 0 })).toBe(0)
  })
  it('heisst „Build 115 - Hotfix 1“, ohne Hotfix nur „Build 115“ - in Forge und im Skript gleich', () => {
    for (const [a, t] of [[{ build: 115 }, 'Build 115'], [{ build: 115, hotfix: 0 }, 'Build 115'], [{ build: 115, hotfix: 1 }, 'Build 115 - Hotfix 1'], [{ build: 114, hotfix: 12 }, 'Build 114 - Hotfix 12']] as const) {
      expect(ausgabeText(a)).toBe(t)
      expect(zahl.name(a)).toBe(t)
    }
    expect(ausgabeText(7)).toBe('Build 7')
    expect(zahl.HOTFIX_MAX).toBe(HOTFIX_MAX)
    expect([zahl.TAGS, zahl.PATCH_TAG]).toEqual([{ windows: UPDATE_TAGS.windows, linux: UPDATE_TAGS.linux, app: UPDATE_TAGS.android }, UPDATE_PATCH_TAG])
  })
  it('Hochzaehlen: hotfix zaehlt nur den Hotfix, gross den Build und setzt den Hotfix zurueck', () => {
    const a = { windows: { build: 115, hotfix: 0 }, linux: { build: 124, hotfix: 0 }, app: { build: 77, hotfix: 0 } }
    const b = zahl.hochzaehlen(a, 'hotfix', ['windows', 'linux'])
    expect(b).toEqual({ windows: { build: 115, hotfix: 1 }, linux: { build: 124, hotfix: 1 }, app: { build: 77, hotfix: 0 } })
    expect(zahl.hochzaehlen(b, 'gross', ['windows']).windows).toEqual({ build: 116, hotfix: 0 })
    expect(() => zahl.hochzaehlen({ ...a, app: { build: 77, hotfix: 99 } }, 'hotfix', ['app'])).toThrow(/großes Update/)
    expect(() => zahl.lesen('{"windows":{"build":1,"hotfix":0}}')).toThrow(/linux/)
  })
  it('die Datei im Projekt ist gueltig und liegt nie unter dem Stand vor Welle 81', () => {
    const a = zahl.lesen(readFileSync(join(root, zahl.DATEI), 'utf8'))
    expect(vergleicheAusgabe(a.windows, 116)).toBeGreaterThanOrEqual(0)
    expect(vergleicheAusgabe(a.linux, 125)).toBeGreaterThanOrEqual(0)
    expect(vergleicheAusgabe(a.app, 78)).toBeGreaterThanOrEqual(0)
  })
  it('Neuigkeiten: hotfix gilt am PC, appHotfix am Handy; der neueste Eintrag ohne Nummer nimmt die laufende', () => {
    const e = parseNewsEntry({ id: 'w80', datum: '2026-12-28', titel: 'Erfunden', punkte: ['x'], build: 115, hotfix: 2, app: 77, appHotfix: 1 }) as NewsEntry
    expect(newsZeile(e, 'pc')).toBe('Build 115 - Hotfix 2, 28. Dezember')
    expect(newsZeile(e, 'handy')).toBe('Build 77 - Hotfix 1, 28. Dezember')
    const neu = { id: 'w81', datum: '2026-12-28', titel: 'Erfunden', punkte: ['x'] }
    expect(newsZeile(neu, 'pc', { build: 115, hotfix: 3 })).toBe('Build 115 - Hotfix 3, 28. Dezember')
    expect(newsZeile(neu, 'pc', { build: 0, hotfix: 0 })).toBe('28. Dezember')
    expect(newsZeile({ ...neu, build: 116 }, 'pc', { build: 116, hotfix: 1 })).toBe('Build 116, 28. Dezember')
  })
})

describe('Handy-App', () => {
  const m = (build: number, hotfix?: number): Record<string, unknown> => buildManifest({ platform: 'android', file: 'Forge-Remote.apk', size: 10, sha256: 'c'.repeat(64), build, hotfix, sha: sha40(build * 100 + (hotfix ?? 0)), changes: [`Stand ${build}.${hotfix ?? 0}`], prev: null })
  it('findet den Hotfix zu ihrem Build und danach das naechste grosse Update', () => {
    const h1 = app.parseManifest(m(77, 1))!, gross = app.parseManifest(m(78))!
    expect([h1.build, h1.hotfix, gross.hotfix]).toEqual([77, 1, undefined])
    expect(app.isNewer(h1, { build: 77, sha: sha40(1) })).toBe(true)
    expect(app.isNewer(h1, { build: 77, hotfix: 1, sha: sha40(1) })).toBe(false)
    expect(app.isNewer(gross, { build: 77, hotfix: 5, sha: sha40(1) })).toBe(true)
    expect(app.isNewer(app.parseManifest(m(77))!, { build: 77, hotfix: 1, sha: sha40(1) })).toBe(false)
  })
  it('Manifest: ohne Hotfix wie immer (kein neues Feld); der Verlauf trennt Hotfixe', () => {
    expect(m(77)).not.toHaveProperty('hotfix')
    const h2 = buildManifest({ platform: 'android', file: 'a.apk', size: 1, sha256: 'c'.repeat(64), build: 77, hotfix: 2, sha: sha40(3), changes: ['Zwei'], prev: buildManifest({ platform: 'android', file: 'a.apk', size: 1, sha256: 'c'.repeat(64), build: 77, hotfix: 1, sha: sha40(2), changes: ['Eins'], prev: m(77) }) })
    expect(h2.history.map((h: { build: number; hotfix?: number }) => ausgabeText(h))).toEqual(['Build 77 - Hotfix 2', 'Build 77 - Hotfix 1', 'Build 77'])
    expect(app.offerChanges(app.parseManifest(h2)!, { build: 77 }).changes).toEqual(['Zwei', 'Eins'])
    expect(app.offerChanges(app.parseManifest(h2)!, { build: 77, hotfix: 1 })).toEqual({ changes: ['Zwei'], olderOmitted: false })
    expect(offerChanges(UpdateManifestSchema.parse(h2), 77).changes).toEqual(['Zwei', 'Eins'])
    expect(planVersions({ moving: 'forge-remote', manifest: h2, prevBuilds: [], tags: ['forge-remote-b76', 'forge-remote-b77', 'forge-windows-patch'] }).index.builds.map((b: object) => ausgabeText(b as never))).toEqual(['Build 77 - Hotfix 2', 'Build 76'])
  })
  it('ausgelieferte Fassungen (vor Welle 81) kennen nur build: Sie finden das naechste grosse Update, einen Hotfix uebergehen sie', () => {
    const altNeuer = (x: { build: number; sha: string }, cur: { build: number; sha: string }): boolean => x.build > cur.build && !x.sha.startsWith(cur.sha) // Stand Welle 80, NICHT anpassen
    const da = { build: 77, sha: sha40(9) }
    expect([m(77, 1), m(77), m(78), m(78, 2)].map((x) => altNeuer(x as { build: number; sha: string }, da))).toEqual([false, false, true, true])
  })
  it('versionCode steigt immer weiter: 77 (alt) < 7700 < 7701 < 7800', () => {
    const g = readFileSync(join(root, 'mobile/android/app/build.gradle'), 'utf8')
    expect(g).toContain('versionCode(Math.max(1, forgeBuild * 100 + forgeHotfix))')
    expect(g).toContain('" - Hotfix " + forgeHotfix')
    expect(g).not.toContain('GITHUB_RUN_NUMBER')
  })
})

describe('Kennung der Huelle', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'forge-w81-huelle-'))
    mkdirSync(join(dir, 'build'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'forge', version: '0.1.0', scripts: { x: '1' } }))
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ packages: Object.fromEntries(['electron', 'electron-builder', 'app-builder-lib', 'zod'].map((p) => [`node_modules/${p}`, { version: '1.0.0' }])) }))
    writeFileSync(join(dir, 'electron-builder.yml'), '# Kommentar\nappId: de.erfunden\nnsis:\n  oneClick: true\n')
    writeFileSync(join(dir, 'build', 'installer.nsh'), '!macro a\n!macroend\n')
    writeFileSync(join(dir, 'build', 'icon.ico'), Buffer.from([0, 1, 13, 10, 2]))
    writeFileSync(join(dir, 'build', 'ausgabe.json'), '{}')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const k = (): string => huelleKennung(ausOrdner(dir))
  const aendere = (p: string, f: (t: string) => string): void => writeFileSync(join(dir, p), f(readFileSync(join(dir, p), 'utf8')))

  it('bleibt gleich bei Windows-Zeilenenden, Kommentaren, hochgezaehlter Nummer und allem, was in der app.asar steckt', () => {
    const vorher = k()
    expect(vorher).toMatch(/^[0-9a-f]{16}$/)
    for (const p of ['electron-builder.yml', 'build/installer.nsh', 'package.json']) aendere(p, (t) => t.replace(/\n/g, '\r\n'))
    aendere('electron-builder.yml', (t) => `# noch ein Kommentar\r\n${t}`)
    aendere('build/ausgabe.json', () => '{"windows":1}')
    aendere('package.json', (t) => t.replace('"x":"1"', '"x":"2"'))
    aendere('package-lock.json', (t) => t.replace('"node_modules/zod":{"version":"1.0.0"', '"node_modules/zod":{"version":"2.0.0"'))
    expect(k()).toBe(vorher)
  })
  it.each([
    ['Electron', 'package-lock.json', (t: string) => t.replace('"node_modules/electron":{"version":"1.0.0"', '"node_modules/electron":{"version":"1.0.1"')],
    ['electron-builder', 'package-lock.json', (t: string) => t.replace('"node_modules/app-builder-lib":{"version":"1.0.0"', '"node_modules/app-builder-lib":{"version":"1.0.1"')],
    ['Bauanleitung', 'electron-builder.yml', (t: string) => t.replace('true', 'false')],
    ['Installer', 'build/installer.nsh', (t: string) => `${t}; x\n`],
    ['Symbol', 'build/icon.ico', (t: string) => `${t}x`],
    ['neue Datei', 'build/icon.ico', (t: string) => { writeFileSync(join(dir, 'build', 'neu.png'), 'x'); return t }],
    ['Fassung in der exe', 'package.json', (t: string) => t.replace('0.1.0', '0.2.0')]
  ])('aendert sich mit: %s', (_n, p, f) => {
    const vorher = k()
    aendere(p, f)
    expect(k()).not.toBe(vorher)
  })
  it('ist aus einem Commit dieselbe wie aus dem Ordner', () => {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['add', '-A'], { cwd: dir })
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-qm', 'x'], { cwd: dir })
    expect(huelleKennung(ausGit('HEAD', dir))).toBe(k())
  })
})

describe('Darf dieser Stand heraus? (scripts/ausgabe.mjs pruefen)', () => {
  let dir = '', c: string[] = []
  const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }).trim()
  const nr = (w: [number, number], l: [number, number] = [124, w[1]], a: [number, number] = [77, 0]): void => writeFileSync(join(dir, 'build/ausgabe.json'), JSON.stringify({ windows: { build: w[0], hotfix: w[1] }, linux: { build: l[0], hotfix: l[1] }, app: { build: a[0], hotfix: a[1] } }))
  const commit = (t: string): string => { git('add', '-A'); git('commit', '-qm', t); return git('rev-parse', 'HEAD') }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'forge-w81-pruefen-'))
    mkdirSync(join(dir, 'build')); mkdirSync(join(dir, 'src')); mkdirSync(join(dir, 'test'))
    git('init', '-q')
    writeFileSync(join(dir, 'package.json'), '{"name":"forge","version":"0.1.0"}')
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ packages: Object.fromEntries(['electron', 'electron-builder', 'app-builder-lib'].map((p) => [`node_modules/${p}`, { version: '1.0.0' }])) }))
    writeFileSync(join(dir, 'electron-builder.yml'), 'appId: de.erfunden\n')
    writeFileSync(join(dir, 'src/a.ts'), '1')
    nr([116, 0])
    c = [commit('Welle 81')]
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  type M = { build: number; hotfix?: number; sha: string; huelle?: string } | null
  const pruefen = (plattform: string, da: { voll?: M; patch?: M; basis?: M }, o: { patch?: boolean; sha?: string } = {}): Promise<{ weiter: boolean; satz: string; art: string }> => zahl.pruefen({
    plattform, sha: o.sha ?? git('rev-parse', 'HEAD'), cwd: dir, patch: o.patch, gh: { manifest: async (t: string) => (/-b\d+$/.test(t) ? da.basis : da.voll) ?? null, patch: async () => da.patch ?? null }
  })
  const huelle = (): string => huelleKennung(ausOrdner(dir))
  const alt = { build: 115, sha: sha40(1) }

  it('grosses Update: neuer = bauen, derselbe Commit = ersetzen, aelterer Lauf = nichts', async () => {
    expect(await pruefen('windows', { voll: alt })).toMatchObject({ weiter: true, satz: expect.stringContaining('Build 116 wird gebaut, veröffentlicht ist Build 115') })
    expect(await pruefen('windows', {})).toMatchObject({ weiter: true })
    expect(await pruefen('windows', { voll: { build: 116, sha: c[0] } })).toMatchObject({ weiter: true, satz: expect.stringContaining('ersetzt denselben Stand') })
    expect(await pruefen('windows', { voll: { build: 117, sha: sha40(2) } })).toMatchObject({ weiter: false, art: 'notice', satz: expect.stringContaining('älter') })
    expect(await pruefen('windows', { voll: alt }, { patch: true })).toMatchObject({ weiter: false, art: 'notice' }) // der schnelle Job laesst es liegen
    // Der erste Hotfix ist schneller fertig als der grosse Bau: Der grosse kommt trotzdem heraus
    expect(await pruefen('windows', { voll: alt, patch: { build: 116, hotfix: 1, sha: sha40(3) } })).toMatchObject({ weiter: true })
  })

  it('Hochzaehlen vergessen: rot und ein klarer Satz - aber nur, wenn sich am Programm etwas geaendert hat', async () => {
    writeFileSync(join(dir, 'test/a.test.ts'), '1')
    commit('nur ein Test')
    expect(await pruefen('windows', { voll: { build: 116, sha: c[0] } })).toMatchObject({ weiter: false, art: 'notice', satz: expect.stringContaining('nichts geändert') })
    writeFileSync(join(dir, 'src/a.ts'), '2')
    commit('echte Aenderung')
    expect(await pruefen('windows', { voll: { build: 116, sha: c[0] } })).toMatchObject({ weiter: false, art: 'error', satz: expect.stringContaining('Hochzählen vergessen') })
    expect(await pruefen('app', { voll: { build: 77, sha: c[0] } })).toMatchObject({ weiter: false, art: 'notice', satz: expect.stringContaining('hotfix app') })
  })

  it('Hotfix: der schnelle Job baut, die vollen Fassungen fuer Windows und Linux nicht; die App baut auch einen Hotfix ganz', async () => {
    nr([116, 1], [125, 1], [77, 1])
    commit('Hotfix 1')
    const basis = { build: 116, sha: c[0], huelle: huelle() }
    expect(await pruefen('windows', { voll: { build: 116, sha: c[0] } })).toMatchObject({ weiter: false, art: 'notice', satz: expect.stringContaining('schnelle Job') })
    expect(await pruefen('linux', { voll: { build: 124, sha: c[0] } })).toMatchObject({ weiter: false, art: 'notice', satz: expect.stringContaining('nächsten großen Update') })
    expect(await pruefen('windows', { voll: basis, basis }, { patch: true })).toMatchObject({ weiter: true })
    expect(await pruefen('app', { voll: { build: 77, sha: sha40(1) } })).toMatchObject({ weiter: true, satz: expect.stringContaining('Build 77 - Hotfix 1 wird gebaut') })
    expect(await pruefen('windows', { voll: basis, basis, patch: { build: 116, hotfix: 2, sha: sha40(4) } }, { patch: true })).toMatchObject({ weiter: false, art: 'notice', satz: expect.stringContaining('Build 116 - Hotfix 2') })
    expect(await pruefen('windows', { voll: { build: 117, sha: sha40(5) }, basis }, { patch: true })).toMatchObject({ weiter: false }) // Build 117 ist schon da
    writeFileSync(join(dir, 'src/a.ts'), '3')
    const h1 = git('rev-parse', 'HEAD')
    commit('ohne Hochzaehlen')
    expect(await pruefen('windows', { voll: basis, basis, patch: { build: 116, hotfix: 1, sha: h1 } }, { patch: true })).toMatchObject({ weiter: false, art: 'error', satz: expect.stringContaining('vergessen') })
  })

  it('Huelle geaendert, Build zu alt oder unbekannt: rot, „braucht ein großes Update“', async () => {
    const basis = { build: 116, sha: c[0], huelle: huelle() }
    nr([116, 1])
    writeFileSync(join(dir, 'electron-builder.yml'), 'appId: de.anders\n')
    commit('Hotfix mit neuer Bauanleitung')
    for (const b of [basis, { build: 116, sha: c[0] }]) expect(await pruefen('windows', { voll: basis, basis: b }, { patch: true })).toMatchObject({ weiter: false, art: 'error', satz: expect.stringContaining('braucht ein großes Update') })
    // Der grosse Bau laeuft noch: Es zaehlt der Stand im Git, aus dem er entsteht
    expect(await pruefen('windows', { voll: alt }, { patch: true })).toMatchObject({ weiter: false, art: 'error', satz: expect.stringContaining('außerhalb des Programms') })
    writeFileSync(join(dir, 'electron-builder.yml'), 'appId: de.erfunden\n')
    commit('zurueck')
    expect(zahl.letzterGrosser('windows', 116, dir)).toBe(c[0])
    expect(await pruefen('windows', { voll: alt }, { patch: true })).toMatchObject({ weiter: true, satz: expect.stringContaining('Build 116 selbst ist noch nicht veröffentlicht') })
    nr([118, 1])
    commit('Hotfix fuer einen Build, den es nie gab')
    expect(await pruefen('windows', { voll: basis }, { patch: true })).toMatchObject({ weiter: false, art: 'error', satz: expect.stringContaining('gibt es noch nicht') })
  })

  it('fragt GitHub nur lesend; „gibt es nicht“ und „weiss nicht“ sind zweierlei', async () => {
    const antwort = (status: number, o: unknown = {}): Response => new Response(JSON.stringify(o), { status })
    const hole = vi.fn(async (u: string) => (u.endsWith('/tags/forge-windows') ? antwort(200, { assets: [{ name: 'manifest.json', url: 'https://api.github.com/m' }] }) : u.endsWith('/m') ? antwort(200, { build: 115, sha: 'x' }) : u.endsWith('/tags/forge-linux') ? antwort(503) : antwort(404)))
    const gh = zahl.github({ repo: 'a/b', token: 't', hole })
    expect(await gh.manifest('forge-windows')).toEqual({ build: 115, sha: 'x' })
    expect(await gh.manifest('forge-remote')).toBeNull()
    expect(await gh.patch()).toBeNull()
    await expect(gh.manifest('forge-linux')).rejects.toThrow(/503/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------
type Release = { text?: string; dateien: Record<string, Buffer> }
let dir = '', server: Server, base = '', releases: Record<string, Release>, anfragen: string[], stoerung: Record<string, { status: number; kopf?: Record<string, string> }>, spawned: Record<string, string>[], quits: number, code: number, busy: boolean
const neueAsar = (h: number): Buffer => Buffer.from(`NEUE-APP-ASAR-${h}-`.repeat(400))

const voll = (build: number): Release => {
  const exe = Buffer.from(`EINZEL-${build}-`.repeat(500)), inst = Buffer.from(`SETUP-${build}-`.repeat(300))
  return { dateien: { 'Forge.exe': exe, 'Forge-Setup.exe': inst, 'manifest.json': Buffer.from(JSON.stringify(buildManifest({ platform: 'windows', file: 'Forge.exe', size: exe.length, sha256: sha(exe), build, sha: sha40(build * 100), changes: ['Gross'], prev: null, huelle: HUELLE, installer: { file: 'Forge-Setup.exe', size: inst.length, sha256: sha(inst) } }))) } }
}
/** Patch-Release so, wie es der schnelle Job baut. mehr: Angaben verfaelschen. */
const klein = (build: number, hotfix: number, mehr: Record<string, unknown> = {}, datei?: Buffer): Release => {
  const roh = neueAsar(hotfix), br = datei ?? patch.pressen(roh)
  const m = { ...buildManifest({ platform: 'windows', file: `app-${build}-${hotfix}.asar.br`, size: br.length, sha256: sha(br), build, hotfix, sha: sha40(build * 100 + hotfix), changes: [`Hotfix ${hotfix}`], prev: null, huelle: HUELLE }), asar: { size: roh.length, sha256: sha(roh) }, ...mehr }
  return { text: patch.patchText(m), dateien: { [`app-${build}-${hotfix}.asar.br`]: br } }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w81-'))
  for (const d of ['daten', 'temp', 'Programs/forge/resources']) mkdirSync(join(dir, d), { recursive: true })
  writeFileSync(join(dir, 'Programs/forge', UNINSTALLER), 'x')
  writeFileSync(asarPfad(ziel()), 'ALTE-APP-ASAR')
  anfragen = []; stoerung = {}; spawned = []; quits = 0; code = 0; busy = false
  releases = { 'forge-windows': voll(115), 'forge-windows-b115': voll(115), 'forge-windows-b114': voll(114), [UPDATE_PATCH_TAG]: klein(115, 2) }
  releases['forge-windows'].dateien['versions.json'] = Buffer.from(JSON.stringify({ schemaVersion: 1, platform: 'windows', builds: [115, 114].map((b) => ({ build: b, sha: sha40(b * 100), sha256: JSON.parse(String(voll(b).dateien['manifest.json'])).sha256 })) }))
  server = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url!, 'http://x').pathname)
    anfragen.push(p.replace('/repos/void-c0de/Forge/releases/', ''))
    const tag = /\/releases\/tags\/(.+)$/.exec(p)?.[1] ?? ''
    const st = stoerung[tag]
    if (st) { res.writeHead(st.status, st.kopf); return void res.end('{}') }
    if (tag) {
      const r = releases[tag]
      if (!r) { res.writeHead(404); return void res.end('{}') }
      return void res.end(JSON.stringify({ html_url: 'https://github.com/void-c0de/Forge/releases', body: r.text ?? '', assets: Object.entries(r.dateien).map(([name, b]) => ({ name, size: b.length, url: `${base}/repos/void-c0de/Forge/releases/assets/${tag}/${name}` })) }))
    }
    const a = /\/assets\/([^/]+)\/(.+)$/.exec(p)
    const b = a && releases[a[1]]?.dateien[a[2]]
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
const ziel = (): string => join(dir, 'Programs', 'forge', 'Forge.exe')
const res = (): string[] => readdirSync(join(dir, 'Programs/forge/resources')).sort()
const pin = (): string => join(dir, 'daten', 'update-pin.json')
function mk(build: number, hotfix = 0, over: Partial<UpdaterDeps> = {}, einzeln = false): Updater {
  return new Updater({
    current: { version: '0.1.0', build, hotfix, sha: sha40(build * 100 + hotfix), commit: '', builtAt: '', huelle: HUELLE }, platform: 'win32', packaged: true, execPath: ziel(), dataDir: () => join(dir, 'daten'),
    env: { LOCALAPPDATA: dir, ...(einzeln ? { PORTABLE_EXECUTABLE_FILE: join(dir, 'Alt', 'Forge.exe') } : {}) }, token: () => ({ value: 'erfunden', encrypted: true }), autoCheck: () => true, isBusy: () => busy, onStatus: () => undefined,
    tempDir: () => join(dir, 'temp'), spawnHelper: async (_c, _a, env) => { spawned.push(env); return code }, relaunch: () => undefined, quit: () => { quits++ }, apiBase: base, pid: 42, waitPollMs: 10,
    pinnedBuild: () => readPinFile(pin(), 'windows'), setPinnedBuild: (b) => writePinFile(pin(), 'windows', b), ...over
  })
}

describe('Kleiner Patch: finden', () => {
  it('fest installiert, gleicher Build: wird angeboten, mit EINER weiteren Anfrage', async () => {
    const s = await mk(115).check()
    expect(s).toMatchObject({ lastResult: 'neu', message: 'Build 115 - Hotfix 2 ist verfügbar.', available: { build: 115, hotfix: 2, file: 'app-115-2.asar.br', size: releases[UPDATE_PATCH_TAG].dateien['app-115-2.asar.br'].length, changes: ['Hotfix 2'] } })
    expect(anfragen).toEqual(['tags/forge-windows', 'assets/forge-windows/manifest.json', `tags/${UPDATE_PATCH_TAG}`])
    expect(updatePill(s).title).toContain('Build 115 - Hotfix 2 ist verfügbar')
  })
  it('auch von Hotfix 1 auf 2; schon da oder aelter: nichts', async () => {
    expect((await mk(115, 1).check()).available).toMatchObject({ build: 115, hotfix: 2 })
    expect(await mk(115, 2).check()).toMatchObject({ available: null, lastResult: 'aktuell', message: 'Forge ist aktuell (Build 115 - Hotfix 2).' })
    expect((await mk(115, 3).check()).available).toBeNull()
  })
  it('das grosse Update geht vor, dann fragt Forge gar nicht nach dem Patch', async () => {
    releases['forge-windows'] = voll(116)
    expect((await mk(115, 1).check()).available).toMatchObject({ build: 116, file: 'Forge-Setup.exe' })
    expect(anfragen).not.toContain(`tags/${UPDATE_PATCH_TAG}`)
  })
  it('ein Hotfix fuer Build 115 kommt nie auf Build 116 oder 114', async () => {
    releases['forge-windows'] = voll(114)
    for (const b of [116, 114]) expect((await mk(b).check()).available).toBeNull()
  })
  it('Huelle passt nicht oder ist unbekannt, selbst gebaut: kein Patch', async () => {
    const cur = { version: '', build: 115, hotfix: 0, sha: sha40(1), commit: '', builtAt: '' }
    for (const current of [{ ...cur, huelle: '0000000000000000' }, cur, { ...cur, build: 0, huelle: HUELLE }]) expect((await mk(115, 0, { current }).check()).available?.hotfix).toBeUndefined()
  })
  it.each([
    ['fehlt', () => { delete releases[UPDATE_PATCH_TAG] }],
    ['ohne Text', () => { releases[UPDATE_PATCH_TAG].text = '' }],
    ['kaputtes JSON', () => { releases[UPDATE_PATCH_TAG].text = '```json\n{"build":115,\n```' }],
    ['falsches Format', () => { releases[UPDATE_PATCH_TAG] = klein(115, 2, { huelle: '../x' }) }],
    ['ohne Hotfix', () => { releases[UPDATE_PATCH_TAG] = klein(115, 2, { hotfix: 0 }) }],
    ['andere Plattform', () => { releases[UPDATE_PATCH_TAG] = klein(115, 2, { platform: 'linux' }) }],
    ['Datei fehlt', () => { releases[UPDATE_PATCH_TAG].dateien = {} }],
    ['Datei hat eine andere Groesse', () => { releases[UPDATE_PATCH_TAG].dateien['app-115-2.asar.br'] = Buffer.from('x') }],
    ['riesig angekuendigt', () => { releases[UPDATE_PATCH_TAG] = klein(115, 2, { asar: { size: 1e10, sha256: 'a'.repeat(64) } }) }],
    ['Serverfehler', () => { stoerung[UPDATE_PATCH_TAG] = { status: 500 } }],
    ['Token abgelehnt', () => { stoerung[UPDATE_PATCH_TAG] = { status: 401 } }]
  ])('Patch-Release faul (%s): die normale Suche leidet nicht', async (_n, f) => {
    f()
    const s = await mk(115).check()
    expect(s).toMatchObject({ available: null, lastResult: 'aktuell', message: 'Forge ist aktuell (Build 115).', phase: 'idle' })
    expect(s.token.invalid).toBeUndefined()
  })
  it('ohne Zugang: geht genauso; Limit bei der weiteren Anfrage laesst das Ergebnis stehen, danach haelt Forge die Pause ein', async () => {
    const ohne = { token: () => ({ value: '', encrypted: false }) }
    expect(await mk(115, 0, ohne).check()).toMatchObject({ ohneZugang: true, available: { hotfix: 2 } })
    stoerung[UPDATE_PATCH_TAG] = { status: 403, kopf: { 'x-ratelimit-remaining': '0', 'retry-after': '600' } }
    const u = mk(115, 0, ohne)
    expect(await u.check()).toMatchObject({ lastResult: 'aktuell', message: 'Forge ist aktuell (Build 115).' })
    const n = anfragen.length
    expect(await u.check()).toMatchObject({ lastResult: 'warten' })
    expect(anfragen).toHaveLength(n)
  })
  it('festgehaltene Version: kein Angebot', async () => {
    writePinFile(pin(), 'windows', 115)
    expect(await mk(115).check()).toMatchObject({ available: null, pinnedBuild: 115, message: expect.stringContaining('Build 115 - Hotfix 2 wird nicht angeboten') })
  })
  it('Linux und ein Ordner ohne Installation fragen nie danach', async () => {
    rmSync(join(dir, 'Programs/forge', UNINSTALLER))
    await mk(115).check()
    await mk(115, 0, { platform: 'linux', env: { APPIMAGE: join(dir, 'Forge.AppImage') } }).check()
    expect(anfragen).not.toContain(`tags/${UPDATE_PATCH_TAG}`)
  })
  it('einzelne Forge.exe: kein Angebot, nur ein ruhiger Hinweis beim festen Installieren', async () => {
    const s = await mk(115, 0, {}, true).check()
    expect(s).toMatchObject({ available: null, lastResult: 'aktuell', umzug: { patch: { build: 115, hotfix: 2 } }, message: expect.stringContaining('„Build 115 - Hotfix 2“ gibt es nur für ein fest installiertes Forge') })
    expect(hotfixNurFest(s.umzug!.patch!)).toContain('„Build 115 - Hotfix 2“')
    delete releases[UPDATE_PATCH_TAG]
    expect((await mk(115, 0, {}, true).check()).umzug?.patch).toBeUndefined()
  })
})

describe('Kleiner Patch: einspielen', () => {
  const los = async (u: Updater): Promise<Updater> => { await u.check(); u.install({ whenIdle: false }); await u.whenSettled(); return u }

  it('laedt nur die kleine Datei, prueft, legt neu und alt daneben und uebergibt an das Hilfsskript', async () => {
    await los(mk(115))
    expect(anfragen.at(-1)).toBe(`assets/${UPDATE_PATCH_TAG}/app-115-2.asar.br`)
    expect(anfragen.some((a) => /Setup|Forge\.exe/.test(a))).toBe(false)
    const r = asarPfad(ziel())
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).toMatchObject({ FORGE_UPD_SRC: `${r}.neu`, FORGE_UPD_DST: r, FORGE_UPD_ALT: `${r}.alt`, FORGE_UPD_EXE: ziel(), FORGE_UPD_NAME: 'Forge.exe', FORGE_UPD_PID: '42', FORGE_UPD_ERR: join(dir, 'daten', 'update-fehler.txt') })
    expect(readFileSync(`${r}.neu`)).toEqual(neueAsar(2))
    expect([readFileSync(`${r}.alt`, 'utf8'), readFileSync(r, 'utf8')]).toEqual(['ALTE-APP-ASAR', 'ALTE-APP-ASAR']) // getauscht wird erst nach dem Ende
    expect(readFileSync(spawned[0].FORGE_UPD_SCRIPT, 'utf8')).toBe(windowsPatchScript())
    expect(spawned[0]).toMatchObject(patchUmgebung(ziel(), join(dir, 'daten'))) // genau das braucht start.ts, um es noch einmal zu starten
    expect(quits).toBe(1)
    expect(readdirSync(join(dir, 'temp')).filter((f) => f.endsWith('.br'))).toEqual([]) // die gepackte Datei ist weg
    probeBestanden(ziel()) // meldet sich das Fenster jetzt noch einmal, bleibt die vorige Fassung trotzdem liegen: Das entscheidet die neue
    expect(existsSync(asarAlt(ziel()))).toBe(true)
  })
  it('falsche Pruefsumme der geladenen Datei', async () => {
    const u = mk(115)
    await u.check()
    const f = releases[UPDATE_PATCH_TAG].dateien, b = Buffer.from(f['app-115-2.asar.br']); b[10] ^= 1; f['app-115-2.asar.br'] = b
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/Prüfsumme/) })
    expect([spawned.length, quits, res()]).toEqual([0, 0, ['app.asar']])
  })
  it.each([
    ['falsche Pruefsumme nach dem Entpacken', () => klein(115, 2, { asar: { size: neueAsar(2).length, sha256: 'a'.repeat(64) } }), /entpackten Patches/],
    ['entpackt groesser als angekuendigt', () => klein(115, 2, { asar: { size: 100, sha256: 'a'.repeat(64) } }), /entpacken/],
    ['entpackt kleiner als angekuendigt', () => klein(115, 2, { asar: { size: 1e6, sha256: 'a'.repeat(64) } }), /entpackten Patches/],
    ['Bombe: 200 MB in ein paar Bytes', () => klein(115, 2, {}, brotliCompressSync(Buffer.alloc(200 * 1024 * 1024))), /entpacken/],
    ['gar nicht gepackt', () => klein(115, 2, {}, Buffer.from('kein brotli')), /entpacken/]
  ])('%s: nichts wird ersetzt', async (_n, r, satz) => {
    releases[UPDATE_PATCH_TAG] = r()
    const u = await los(mk(115))
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(satz) })
    expect([spawned.length, quits, res()]).toEqual([0, 0, ['app.asar']])
    expect(readdirSync(join(dir, 'temp'))).toEqual([])
  })
  it('Programmordner nicht beschreibbar: klarer Satz, Forge laeuft weiter', async () => {
    mkdirSync(`${asarPfad(ziel())}.neu`) // dort laesst sich keine Datei anlegen
    const u = await los(mk(115))
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/Programmordner .* nicht schreiben/) })
    rmSync(`${asarPfad(ziel())}.neu`, { recursive: true, force: true })
    mkdirSync(asarAlt(ziel())) // und hier scheitert das Sichern der vorigen Fassung
    expect((await los(mk(115))).status().message).toMatch(/Programmordner .* nicht schreiben/)
    expect([spawned.length, quits]).toEqual([0, 0])
    expect(res()).not.toContain('app.asar.neu')
  })
  it('Hilfsskript startet nicht: alles wieder wie vorher', async () => {
    code = 1
    const u = await los(mk(115))
    expect(u.status().phase).toBe('error')
    expect([quits, res()]).toEqual([0, ['app.asar']])
  })
  it('Auftrag laeuft: erst fragen, dann danach', async () => {
    busy = true
    const u = mk(115)
    await u.check()
    expect(() => u.install({ whenIdle: false })).toThrow(/Auftrag läuft/)
    u.install({ whenIdle: true })
    await vi.waitFor(() => expect(u.status().phase).toBe('waiting'))
    expect(spawned).toHaveLength(0)
    busy = false
    await u.whenSettled()
    expect([spawned.length, quits]).toEqual([1, 1])
  })
  it('inzwischen gibt es Hotfix 3: der wird geladen; gibt es gar keinen mehr, sagt Forge das', async () => {
    const u = mk(115)
    await u.check()
    releases[UPDATE_PATCH_TAG] = klein(115, 3)
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(readFileSync(spawned[0].FORGE_UPD_SRC)).toEqual(neueAsar(3))
    const v = mk(115)
    await v.check()
    releases[UPDATE_PATCH_TAG] = klein(116, 1) // Build 116 ist gleich da
    v.install({ whenIdle: false })
    await v.whenSettled()
    expect(v.status()).toMatchObject({ phase: 'idle', available: null, message: expect.stringMatching(/noch einmal suchen/) })
    const w = mk(115)
    releases[UPDATE_PATCH_TAG] = klein(115, 3)
    await w.check()
    stoerung[UPDATE_PATCH_TAG] = { status: 500 }
    w.install({ whenIdle: false })
    await w.whenSettled()
    expect(w.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/500/) }) // nicht „ist aktuell“
  })
  it('zurueck auf den Build ohne Hotfix: Setup dieses Builds, festgehalten, sonst kaeme der Hotfix gleich wieder', async () => {
    const u = mk(115, 2)
    const l = await u.listVersions()
    expect(l.builds.map((b) => [b.build, b.installed])).toEqual([[115, false], [114, false]])
    expect(versionConfirmText(l.builds[0], l.newestBuild, { build: 115, hotfix: 2 })).toMatch(/ÄLTERE Version als die laufende \(Build 115 - Hotfix 2\)[\s\S]*auf Build 115 festgehalten/)
    u.install({ whenIdle: false, build: 115 })
    await u.whenSettled()
    expect(readFileSync(spawned[0].FORGE_UPD_SRC, 'utf8')).toMatch(/^SETUP-115/)
    expect(readPinFile(pin(), 'windows')).toBe(115)
    expect(pinActive(115, { build: 115 })).toBe(true)
    expect(pinActive(115, { build: 115, hotfix: 1 })).toBe(false)
    expect(pinAfterInstall(116, { build: 115, hotfix: 9 })).toBe(0)
    const ohne = mk(115)
    await ohne.listVersions()
    expect(() => ohne.install({ whenIdle: false, build: 115 })).toThrow(/bereits installiert/)
  })
  it('„/update“ im Chat, auch vom Handy (installiereUndMelde), nimmt den Patch-Weg von selbst', async () => {
    const u = mk(115)
    await u.check()
    expect((await u.installiereUndMelde()).phase).toBe('installing')
    await u.whenSettled()
    expect(spawned[0].FORGE_UPD_DST).toBe(asarPfad(ziel()))
    expect(readPinFile(pin(), 'windows')).toBe(0)
  })
  it('Reste eines abgebrochenen Patches raeumt der naechste Start weg', () => {
    const reste = [`${asarPfad(ziel())}.neu`, patchSkript(ziel()), join(dir, 'temp', 'forge-patch-0a1b2c3d.br')], alt = new Date(Date.now() - 3600_000)
    for (const f of reste) { writeFileSync(f, 'x'); utimesSync(f, alt, alt) }
    const u = mk(115)
    u.start(); u.stop()
    expect(reste.filter((f) => existsSync(f))).toEqual([])
  })
})

describe('Neue Fassung auf Probe (installation.ts)', () => {
  it('Fenster meldet sich: vorige Fassung weg, Fehler zeigt danach wieder Electron', () => {
    const vorher = process.listenerCount('uncaughtException'), env: Record<string, string | undefined> = { FORGE_UPD_PROBE: '1' }
    writeFileSync(asarAlt(ziel()), 'x')
    probeBeginnen(() => undefined, env)
    expect([process.listenerCount('uncaughtException') - vorher, env['FORGE_UPD_PROBE']]).toEqual([1, undefined])
    probeBestanden(ziel())
    expect([process.listenerCount('uncaughtException') - vorher, existsSync(asarAlt(ziel()))]).toEqual([0, false])
    probeBeginnen(() => undefined, {}) // normaler Start
    expect(process.listenerCount('uncaughtException')).toBe(vorher)
  })
  it('gleich wieder geschlossen ist kein Fehler; ein Fenster, das laengst steht und stumm bleibt, schon', () => {
    writeFileSync(asarAlt(ziel()), 'x')
    const da = (geladenVor: number | null, laeuft: number): boolean => { probeBeimBeenden(geladenVor === null ? 0 : 100_000 - geladenVor, 100_000, ziel(), laeuft); return existsSync(asarAlt(ziel())) }
    expect([da(60_000, 61_000), da(5000, 6000), da(null, 90_000)]).toEqual([true, true, true]) // 5 s ein weisses Fenster angesehen; nach 90 s immer noch keine Seite
    expect(da(null, 4000)).toBe(false)
    writeFileSync(asarAlt(`${ziel()}2`), 'x')
    probeBeimBeenden(99_000, 100_000, `${ziel()}2`, 20_000)
    expect(existsSync(asarAlt(`${ziel()}2`))).toBe(false)
  })
  it('vorige Fassung gerade gesperrt (Virenscanner): noch einmal versuchen, sonst hielte das Skript das naechste Beenden fuer einen Fehlstart', () => {
    vi.useFakeTimers()
    try {
      const sperre = asarAlt(ziel()) // ein Ordner laesst sich so wenig loeschen wie eine gesperrte Datei
      mkdirSync(sperre)
      probeBestanden(ziel())
      vi.advanceTimersByTime(3000)
      expect(existsSync(sperre)).toBe(true)
      rmSync(sperre, { recursive: true }); writeFileSync(sperre, 'x')
      vi.advanceTimersByTime(1000)
      expect(existsSync(sperre)).toBe(false)
      // Inzwischen wird der naechste Patch eingespielt: Dessen Sicherung bleibt liegen
      mkdirSync(join(dir, 'zwei/resources'), { recursive: true })
      const zwei = join(dir, 'zwei/Forge.exe')
      writeFileSync(asarPfad(zwei), 'x'); mkdirSync(asarAlt(zwei))
      probeBestanden(zwei)
      rmSync(asarAlt(zwei), { recursive: true }); asarSichern(zwei)
      vi.advanceTimersByTime(5000)
      expect(existsSync(asarAlt(zwei))).toBe(true)
    } finally { vi.useRealTimers() }
  })
  it('PC war waehrend der Probe aus: Der naechste Start gilt wieder als Probe, das Skript passt noch einmal auf', () => {
    const vorher = process.listenerCount('uncaughtException'), wache = vi.fn(), los = (w?: () => void): number => { probeBeginnen(() => undefined, {}, ziel(), w); return process.listenerCount('uncaughtException') - vorher }
    expect([los(wache), wache.mock.calls.length]).toEqual([0, 0]) // nichts liegt da: normaler Start
    writeFileSync(asarAlt(ziel()), 'x')
    expect([los(wache), wache.mock.calls.length]).toEqual([0, 0]) // ohne Skript kann niemand zurueckholen
    writeFileSync(patchSkript(ziel()), 'x')
    expect([los(), wache.mock.calls.length]).toEqual([0, 0]) // nur unter Windows
    expect([los(wache), wache.mock.calls.length]).toEqual([1, 1])
    probeBestanden(`${ziel()}3`)
    expect(process.listenerCount('uncaughtException')).toBe(vorher)
  })
  it('Hilfsskript: tauscht nur ueber die alte Datei, holt sie bei einem Fehlstart zurueck, startet immer ein Forge', () => {
    const z = windowsPatchScript().split('\r\n')
    expect(z[z.indexOf(':stufe2') + 1]).toBe('if "%FORGE_UPD_WACHE%"=="1" goto wache')
    expect(z.indexOf(':wache')).toBeGreaterThan(z.findIndex((x) => x.startsWith('move /y "%FORGE_UPD_SRC%"'))) // nur aufpassen heisst: nie tauschen
    expect(z.filter((x) => x.startsWith('move'))).toEqual(['move /y "%FORGE_UPD_SRC%" "%FORGE_UPD_DST%" >nul 2>&1', 'move /y "%FORGE_UPD_ALT%" "%FORGE_UPD_DST%" >nul 2>&1'])
    const marken = new Set(z.filter((x) => /^:\w/.test(x)).map((x) => x.slice(1)))
    for (const s of z.flatMap((x) => [...x.matchAll(/goto (\w+)/g)].map((m) => m[1]))) expect(marken, s).toContain(s) // jede Sprungmarke gibt es
    expect(z.filter((x) => x === 'start "" "%FORGE_UPD_EXE%"')).toHaveLength(2)
    expect(z.join('\n')).not.toMatch(/del .*FORGE_UPD_DST/)
  })
})

describe('Packen (scripts/patch.mjs)', () => {
  it('liegt etwas neben der app.asar, das der Patch nicht mitnimmt (app.asar.unpacked), geht er nicht hinaus', () => {
    const repo = join(dir, 'repo2')
    mkdirSync(join(repo, 'build'), { recursive: true }); mkdirSync(join(repo, 'app.asar.unpacked'))
    writeFileSync(join(repo, 'build/ausgabe.json'), '{"windows":{"build":115,"hotfix":1},"linux":{"build":1,"hotfix":0},"app":{"build":1,"hotfix":0}}')
    expect(() => patch.packen({ asar: join(repo, 'app.asar'), sha: sha40(1), out: join(dir, 'p'), cwd: repo })).toThrow(/unpacked/)
  })
  it('ein ganzer Kreis: packen, Text lesen, einspielen ergibt dieselbe Datei', async () => {
    const repo = join(dir, 'repo'), git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' }).trim()
    mkdirSync(join(repo, 'build'), { recursive: true })
    git('init', '-q')
    writeFileSync(join(repo, 'package.json'), '{"name":"forge"}')
    writeFileSync(join(repo, 'package-lock.json'), JSON.stringify({ packages: Object.fromEntries(['electron', 'electron-builder', 'app-builder-lib'].map((p) => [`node_modules/${p}`, { version: '1.0.0' }])) }))
    writeFileSync(join(repo, 'electron-builder.yml'), 'x: 1\n')
    writeFileSync(join(repo, 'NEUIGKEITEN.json'), JSON.stringify({ eintraege: Array.from({ length: 14 }, (_, i) => ({ id: `w${99 - i}`, datum: '2026-12-28', titel: 'Erfunden', punkte: ['Punkt mit ``` darin'] })) }))
    const stand = (h: number, t: string): string => { writeFileSync(join(repo, 'build/ausgabe.json'), JSON.stringify({ windows: { build: 115, hotfix: h }, linux: { build: 1, hotfix: 0 }, app: { build: 1, hotfix: 0 } })); git('add', '-A'); git('commit', '-qm', t); return git('rev-parse', 'HEAD') }
    stand(0, 'Gross')
    expect(() => patch.packen({ asar: 'x', sha: sha40(1), out: join(dir, 'p'), cwd: repo })).toThrow(/großes Update/)
    const asar = join(dir, 'gebaut.asar')
    writeFileSync(asar, neueAsar(7))
    const m1 = patch.packen({ asar, sha: stand(1, 'Erster Hotfix'), out: join(dir, 'p1'), cwd: repo })
    const m2 = patch.packen({ asar, sha: stand(2, 'Zweiter Hotfix'), prev: join(dir, 'p1', 'text.md'), out: join(dir, 'p2'), cwd: repo })
    expect([m1.changes, m2.changes, m2.history.map((h: { hotfix: number }) => h.hotfix)]).toEqual([['Erster Hotfix'], ['Zweiter Hotfix'], [2, 1]])
    const text = readFileSync(join(dir, 'p2', 'text.md'), 'utf8')
    const p = parsePatch(text.replace(/\n/g, '\r\n'))! // GitHub liefert Texte auch mit Windows-Zeilenenden
    expect(p).toMatchObject({ build: 115, hotfix: 2, huelle: huelleKennung(ausOrdner(repo)), neuigkeiten: { eintraege: expect.objectContaining({ length: 10 }) } })
    expect(isNewer(p, { build: 115, sha: sha40(9) })).toBe(true)
    releases[UPDATE_PATCH_TAG] = { text, dateien: { [p.file]: readFileSync(join(dir, 'p2', p.file)) } }
    const u = mk(115, 0, { current: { version: '', build: 115, sha: sha40(9), commit: '', builtAt: '', huelle: p.huelle }, ownNews: { id: 'w98', datum: '' } })
    expect((await u.check()).available).toMatchObject({ hotfix: 2, changes: ['Zweiter Hotfix', 'Erster Hotfix'], news: [{ id: 'w99' }] })
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(readFileSync(spawned[0].FORGE_UPD_SRC)).toEqual(neueAsar(7))
  })
  it('zu langer Text wird gekuerzt und bleibt lesbar', () => {
    const lang = Array.from({ length: 40 }, (_, i) => `${i} ${'x'.repeat(390)}`)
    const t = patch.patchText({ ...buildManifest({ platform: 'windows', file: 'a.br', size: 1, sha256: 'a'.repeat(64), build: 115, hotfix: 30, sha: sha40(1), changes: lang, huelle: HUELLE, prev: { build: 115, hotfix: 29, sha: sha40(2), history: Array.from({ length: 19 }, (_, i) => ({ build: 115, hotfix: 29 - i, sha: sha40(i), date: '', changes: lang })) } }), asar: { size: 1, sha256: 'a'.repeat(64) } })
    expect(t.length).toBeLessThanOrEqual(patch.TEXT_MAX)
    expect(parsePatch(t)?.changes).toHaveLength(40)
  })
})

describe('Workflows', () => {
  const lies = (f: string): string => readFileSync(join(root, '.github/workflows', f), 'utf8')
  it('nehmen ihre Nummer aus build/ausgabe.json, nicht mehr die Laufnummer, und pruefen sie vor dem Bau und vor dem Herausgeben', () => {
    for (const [f, p] of [['windows.yml', 'windows'], ['linux.yml', 'linux'], ['android.yml', 'app']]) {
      const y = lies(f)
      expect(y).not.toContain('github.run_number')
      expect(y).toContain(`node scripts/ausgabe.mjs env ${p} >> "$GITHUB_ENV"`)
      expect(y.split(`node scripts/ausgabe.mjs pruefen ${p}\n`).length - 1).toBe(2)
      expect(y).toContain("if: needs.nummer.outputs.weiter == 'ja'")
    }
  })
  it('kleine Patches auf dem echt installierten Forge: rot heisst kein Release (anders als beim Setup selbst)', () => {
    const y = lies('windows.yml'), ab = y.indexOf('- name: Kleinen Patch auf dem installierten Forge'), schritt = y.slice(ab, y.indexOf('- name:', ab + 10))
    expect(schritt).toContain('npx vitest run test/w81-patch-setup-win.test.ts')
    expect(schritt).not.toContain('continue-on-error')
    expect(ab).toBeLessThan(y.indexOf('- name: Als Release veroeffentlichen', ab))
  })
  it('schneller Job: eigene Sperre, unter Linux, ohne auf den vollen Bau zu warten; ersetzt ohne Luecke', () => {
    const y = lies('windows.yml'), job = y.slice(y.indexOf('\n  patch:'), y.indexOf('\n  nummer:'))
    expect(job).toMatch(/runs-on: ubuntu-latest/)
    expect(job).not.toMatch(/needs:/)
    expect(job).toContain('group: release-forge-windows-patch')
    expect(y).toMatch(/group: release-forge-windows\n/)
    expect(y.slice(0, y.indexOf('\njobs:'))).not.toContain('concurrency:') // die Sperre gilt je Job, nicht fuer den ganzen Lauf
    const reihe = ['gh release upload forge-windows-patch', 'gh release edit forge-windows-patch', 'gh release delete-asset forge-windows-patch'].map((x) => job.indexOf(x))
    expect(reihe.every((x, i) => x > (reihe[i - 1] ?? 0))).toBe(true) // erst die neue Datei, dann der Text, dann die alte weg
    expect(job).not.toContain('gh release delete forge-windows-patch')
    expect(job.split('node scripts/ausgabe.mjs pruefen windows --patch').length - 1).toBe(2)
    expect(job).toContain('node scripts/patch.mjs probe')
  })
})
