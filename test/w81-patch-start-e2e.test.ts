// Welle 81: der kleine Patch mit der echten App unter Linux. Baut die app.asar so wie der schnelle Job (electron-builder --linux dir,
// scripts/patch.mjs), legt sie in die entpackte Electron-Huelle und startet sie wirklich: alte Fassung, getauscht auf die neue (laeuft dann auch
// der neue Code, trotz Zwischenspeicher fuer uebersetzten Code?), eine kaputte Fassung und zurueck. Eigener Datenordner, alles erfunden.
// Braucht eine Anzeige: env -u NODE_OPTIONS xvfb-run -a npx vitest run <diese Datei>, sonst uebersprungen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import { createPackage, extractAll } from '@electron/asar'
import { buildSync } from 'esbuild'
import { asarAlt, asarPfad } from '../src/main/installation'
import { parsePatch } from '../src/main/updater'
// @ts-expect-error Skript ohne Typen
import { packen, probe } from '../scripts/patch.mjs'

const root = join(__dirname, '..')
const an = process.platform === 'linux' && !!process.env['DISPLAY']

describe.skipIf(!an)('Kleiner Patch: echter Start unter Linux', () => {
  let dir = '', exe = '', alt = Buffer.alloc(0)
  const daten = (): string => join(dir, 'daten')
  const spur = (): string => { try { return readFileSync(join(dir, 'spur.txt'), 'utf8') } catch { return '' } }
  beforeAll(() => {
    if (!existsSync(join(root, 'out/main/haupt.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
    dir = mkdtempSync(join(tmpdir(), 'forge-w81-start-'))
    mkdirSync(daten())
    execFileSync('npx', ['electron-builder', '--config', 'electron-builder.yml', '--linux', 'dir', '--publish', 'never', `-c.directories.output=${join(dir, 'bau')}`], { cwd: root, stdio: 'ignore' })
    exe = join(dir, 'bau', 'linux-unpacked', 'forge')
    alt = readFileSync(asarPfad(exe))
    writeFileSync(join(dir, 'gebaut.asar'), alt) // zum Abwandeln: @electron/asar merkt sich das Inhaltsverzeichnis je Pfad
  }, 180_000)
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })

  /** Dieselbe App mit einer Zeile mehr in haupt.js; gleich lang bei gleich langem Text (daran erkennt V8 allein den Unterschied nicht). */
  const variante = async (name: string, zeile: string): Promise<string> => {
    const v = join(dir, name)
    extractAll(join(dir, 'gebaut.asar'), v)
    const haupt = join(v, 'out/main/haupt.js')
    writeFileSync(haupt, `${zeile}\n${readFileSync(haupt, 'utf8')}`)
    await createPackage(v, `${v}.asar`)
    return `${v}.asar`
  }
  const spurZeile = (t: string): string => `process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(join(dir, 'spur.txt'))}, '${t}');`
  /** Wie das Hilfsskript: neue Datei ueber die alte schieben. */
  const tausche = (inhalt: Buffer): void => { writeFileSync(`${asarPfad(exe)}.neu`, inhalt); renameSync(`${asarPfad(exe)}.neu`, asarPfad(exe)) }

  it('die gebaute app.asar startet; nach dem Tausch laeuft der neue Code, danach der Weg zurueck', async () => {
    expect(await probe(exe, { daten: daten() })).toMatchObject({ gut: true })
    tausche(readFileSync(await variante('eins', spurZeile('ALT'))))
    for (let i = 0; i < 2; i++) expect(await probe(exe, { daten: daten() })).toMatchObject({ gut: true }) // zweimal: Der Zwischenspeicher ist voll
    expect(spur()).toBe('ALT')
    expect(existsSync(join(daten(), 'Forge', 'Code Cache', 'haupt'))).toBe(true)

    // Der Weg des schnellen Jobs: packen, Angaben aus dem Text lesen, entpacken
    const repo = join(dir, 'zahl'), git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' }).trim()
    mkdirSync(join(repo, 'build'), { recursive: true })
    for (const f of ['package.json', 'package-lock.json', 'electron-builder.yml']) writeFileSync(join(repo, f), readFileSync(join(root, f)))
    writeFileSync(join(repo, 'build/ausgabe.json'), '{"windows":{"build":115,"hotfix":1},"linux":{"build":1,"hotfix":0},"app":{"build":1,"hotfix":0}}')
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'Hotfix 1')
    packen({ asar: await variante('zwei', spurZeile('NEU')), sha: git('rev-parse', 'HEAD'), out: join(dir, 'patch'), cwd: repo })
    const p = parsePatch(readFileSync(join(dir, 'patch', 'text.md'), 'utf8'))!
    const roh = brotliDecompressSync(readFileSync(join(dir, 'patch', p.file)))
    expect(roh.length).toBe(p.asar.size)
    expect(p.size).toBeLessThan(3 * 1024 * 1024)
    tausche(roh)
    expect(await probe(exe, { daten: daten() })).toMatchObject({ gut: true })
    expect(spur()).toBe('NEU')

    tausche(alt)
    expect(await probe(exe, { daten: daten() })).toMatchObject({ gut: true })
  }, 180_000)

  it('eine kaputte Fassung endet von selbst, bevor ihr Fenster sich meldet - daran erkennt das Hilfsskript den Fehlstart', async () => {
    tausche(readFileSync(await variante('kaputt', 'throw new Error("erfundener Fehler");')))
    const r = await probe(exe, { daten: daten() })
    expect(r).toMatchObject({ gut: false, ende: 1 })
    expect(r.ausgabe).toContain('erfundener Fehler')
    expect(r.dauer).toBeLessThan(15_000)
    // Erst beim Aufbau des Fensters kaputt: Sonst liefe Forge unsichtbar weiter, und niemand holte die vorige Fassung zurueck
    const v = join(dir, 'kaputt2'), haupt = join(v, 'out/main/haupt.js'), anfang = 'app.whenReady().then(() => {'
    extractAll(join(dir, 'gebaut.asar'), v)
    expect(readFileSync(haupt, 'utf8')).toContain(anfang)
    writeFileSync(haupt, readFileSync(haupt, 'utf8').replace(anfang, () => `${anfang} throw new Error("erfunden spaeter");`))
    await createPackage(v, `${v}.asar`)
    tausche(readFileSync(`${v}.asar`))
    const s = await probe(exe, { daten: daten() })
    expect(s).toMatchObject({ gut: false, ende: 1 })
    expect(s.dauer).toBeLessThan(15_000)
    tausche(alt)
  }, 120_000)

  it('vor dem Tausch sichert Forge die laufende app.asar - in Electron, das „.asar“ sonst als Ordner behandelt', () => {
    const js = join(dir, 'sichern.mjs')
    buildSync({ entryPoints: [join(root, 'src/main/installation.ts')], bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'installation.mjs') })
    writeFileSync(js, `import { asarSichern } from './installation.mjs'\nasarSichern(${JSON.stringify(exe)})\n`)
    execFileSync(exe, [js], { env: { PATH: process.env['PATH'], ELECTRON_RUN_AS_NODE: '1' } })
    expect(readFileSync(asarAlt(exe)).equals(readFileSync(asarPfad(exe)))).toBe(true)
  })
})
