// Welle 81: der kleine Patch auf ein ECHT installiertes Forge unter Windows (GitHub-Action nach dem Bau, FORGE_SETUP_EXE=<datei>): Erfolg,
// Fehlstart mit Rueckfall, langsamer Start, PC waehrend der Probe aus. Installiert und entfernt selbst. Eigener Schritt in windows.yml: Ist hier
// etwas rot, geht gar kein Release hinaus - der naechste Hotfix koennte ein Forge sonst unbrauchbar machen. Alles erfunden, sonst uebersprungen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPackage, extractAll } from '@electron/asar'
import { cleanChildEnv, helperSpawnOptions, windowsPatchScript, windowsReplaceCommand } from '../src/main/updater'
import { asarAlt, asarPfad, asarSichern, FEHLER_DATEI, installZiel, patchSkript, patchUmgebung, UNINSTALLER } from '../src/main/installation'

const setup = process.env['FORGE_SETUP_EXE'] ?? ''
const an = process.platform === 'win32' && existsSync(setup)
const warte = async (f: () => boolean, ms: number): Promise<boolean> => { const bis = Date.now() + ms; while (Date.now() < bis) { if (f()) return true; await new Promise((r) => setTimeout(r, 250)) } return f() }
const laeuft = (): boolean => /Forge\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Forge.exe', '/NH'], { encoding: 'utf8' }))
const beenden = async (): Promise<void> => { spawnSync('taskkill', ['/IM', 'Forge.exe', '/F', '/T'], { stdio: 'ignore' }); await warte(() => !laeuft(), 20_000) }

describe.skipIf(!an)('Kleiner Patch auf ein installiertes Forge (echt)', () => {
  const dir = an ? mkdtempSync(join(tmpdir(), 'Forge Ünïcode & Patch ')) : '', ziel = an ? installZiel(process.env)! : '', fehler = join(dir, FEHLER_DATEI), quelle = join(dir, 'installiert.asar')
  beforeAll(async () => {
    spawnSync(setup, ['/S'], { stdio: 'ignore' })
    expect(await warte(() => existsSync(ziel) && existsSync(join(ziel, '..', UNINSTALLER)), 60_000)).toBe(true)
    await beenden()
    copyFileSync(asarPfad(ziel), quelle)
  }, 240_000)
  afterAll(async () => {
    await beenden()
    spawnSync(join(ziel, '..', UNINSTALLER), ['/S'], { stdio: 'ignore' })
    await warte(() => !existsSync(ziel), 60_000)
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }) } catch { /* EBUSY beim Aufraeumen ist kein Testfehler */ }
  }, 180_000)

  /** Das installierte Forge mit einer Zeile mehr am Anfang von haupt.js. */
  const variante = async (name: string, zeile: string): Promise<Buffer> => {
    const v = join(dir, name)
    extractAll(quelle, v)
    const haupt = join(v, 'out', 'main', 'haupt.js')
    writeFileSync(haupt, `${zeile}\n${readFileSync(haupt, 'utf8')}`)
    await createPackage(v, `${v}.asar`)
    return readFileSync(`${v}.asar`)
  }
  const fertig = async (): Promise<void> => { expect(await warte(() => !existsSync(patchSkript(ziel)), 180_000)).toBe(true) }
  /** Wie Updater.apply: neue Datei und vorige Fassung danebenlegen, Hilfsskript starten, „Forge“ endet kurz danach. Wartet, bis das Skript fertig ist. */
  const einspielen = async (neu: Buffer): Promise<void> => {
    rmSync(fehler, { force: true })
    const forge = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2500)'], { stdio: 'ignore' })
    writeFileSync(`${asarPfad(ziel)}.neu`, neu)
    asarSichern(ziel, windowsPatchScript())
    const { cmd, args } = windowsReplaceCommand(patchSkript(ziel))
    spawn(cmd, args, helperSpawnOptions(cleanChildEnv(process.env, { ...patchUmgebung(ziel, dir), FORGE_UPD_PID: String(forge.pid) }), tmpdir())).unref()
    await fertig()
  }
  const reste = (): boolean[] => [asarAlt(ziel), `${asarPfad(ziel)}.neu`].map((f) => existsSync(f))

  it('nur die app.asar ist neu, das Fenster meldet sich, nichts bleibt liegen', async () => {
    const neu = await variante('gut', '/* erfundener Hotfix */')
    await einspielen(neu)
    expect(existsSync(fehler)).toBe(false)
    expect(readFileSync(asarPfad(ziel)).equals(neu)).toBe(true)
    expect(reste()).toEqual([false, false])
    expect(laeuft()).toBe(true)
    await beenden()
  }, 300_000)

  it('startet nicht: die vorige Fassung ist zurueck und laeuft, mit Meldung', async () => {
    const vorher = readFileSync(asarPfad(ziel))
    await einspielen(await variante('kaputt', 'throw new Error("erfundener Fehlstart");'))
    expect(existsSync(fehler)).toBe(true)
    expect(readFileSync(asarPfad(ziel)).equals(vorher)).toBe(true)
    expect(reste()).toEqual([false, false])
    expect(await warte(laeuft, 30_000)).toBe(true)
    await beenden()
  }, 300_000)

  it('startet langsam: kein Rueckfall', async () => {
    const neu = await variante('langsam', 'await new Promise((r) => setTimeout(r, 20000));')
    await einspielen(neu)
    expect(existsSync(fehler)).toBe(false)
    expect(readFileSync(asarPfad(ziel)).equals(neu)).toBe(true)
    await beenden()
  }, 300_000)

  it('PC war waehrend der Probe aus, und die neue Fassung startet nicht: Der naechste Start holt die vorige zurueck', async () => {
    const vorher = readFileSync(quelle)
    writeFileSync(asarAlt(ziel), vorher)
    writeFileSync(patchSkript(ziel), windowsPatchScript(), 'utf8')
    writeFileSync(asarPfad(ziel), await variante('kaputt2', 'throw new Error("erfundener Fehlstart");'))
    spawn(ziel, [], { detached: true, stdio: 'ignore', env: cleanChildEnv(process.env, {}) }).unref()
    await fertig()
    expect(readFileSync(asarPfad(ziel)).equals(vorher)).toBe(true)
    expect(reste()).toEqual([false, false])
    expect(await warte(laeuft, 30_000)).toBe(true)
    await beenden()
  }, 300_000)
})
