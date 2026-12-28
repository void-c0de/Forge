// Welle 74 (leicht): die ECHTE Forge-Setup.exe unter Windows (GitHub-Action nach dem Bau, FORGE_SETUP_EXE=<datei>). Laeuft den Weg des
// Updaters: Hilfsskript wartet auf das Ende von Forge, installiert still, startet die Installation; Update darueber; kaputtes Setup =
// bisherige Fassung startet wieder; Entfernen laesst die Daten in Ruhe. Ohne die Angabe (und ausserhalb von Windows) wird uebersprungen.
import { afterAll, describe, expect, it } from 'vitest'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanChildEnv, helperSpawnOptions, windowsReplaceCommand, windowsSetupScript } from '../src/main/updater'
import { FEHLER_DATEI, installZiel, INSTALLIERT_DATEI, UNINSTALLER } from '../src/main/installation'

const setup = process.env['FORGE_SETUP_EXE'] ?? ''
const an = process.platform === 'win32' && existsSync(setup)
const warte = async (f: () => boolean, ms: number): Promise<boolean> => { const bis = Date.now() + ms; while (Date.now() < bis) { if (f()) return true; await new Promise((r) => setTimeout(r, 250)) } return f() }
const beenden = (): void => { spawnSync('taskkill', ['/IM', 'Forge.exe', '/F', '/T'], { stdio: 'ignore' }) }
const laeuft = (): boolean => /Forge\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Forge.exe', '/NH'], { encoding: 'utf8' }))

describe.skipIf(!an)('Forge-Setup.exe (echt)', () => {
  const dir = an ? mkdtempSync(join(tmpdir(), 'Forge Ünïcode & Setup ')) : ''
  const daten = join(process.env['APPDATA'] ?? dir, 'Forge'), ziel = an ? installZiel(process.env)! : '', probe = join(daten, 'erfundene-daten.txt'), fehler = join(dir, FEHLER_DATEI)
  /** Wie Updater.apply: „Forge“ (hier ein wartender Prozess) endet kurz nach dem Start des Hilfsskripts. */
  const ausfuehren = async (quelle: string, args: string, alt: string): Promise<void> => {
    const forge = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2500)'], { stdio: 'ignore' })
    const src = join(dir, `forge-setup-${Math.random().toString(16).slice(2, 10)}.exe`), skript = join(dir, 'skript.cmd')
    copyFileSync(quelle, src)
    writeFileSync(skript, windowsSetupScript(), 'utf8')
    const { cmd, args: a } = windowsReplaceCommand(skript)
    const env = cleanChildEnv(process.env, { FORGE_UPD_SRC: src, FORGE_UPD_DST: ziel, FORGE_UPD_ALT: alt, FORGE_UPD_ERR: fehler, FORGE_UPD_ARGS: args, FORGE_UPD_PID: String(forge.pid), FORGE_UPD_SCRIPT: skript })
    spawn(cmd, a, helperSpawnOptions(env, dir)).unref()
    expect(await warte(() => !existsSync(src) && !existsSync(skript), 240_000)).toBe(true)
  }
  afterAll(() => {
    if (!an) return
    beenden()
    rmSync(dir, { recursive: true, force: true })
  })

  it('erste Installation ohne Administrator: Programm, Startmenue, Forge laeuft und traegt sich ein', async () => {
    mkdirSync(daten, { recursive: true })
    writeFileSync(probe, 'bleibt')
    await ausfuehren(setup, '', process.execPath)
    expect(existsSync(fehler)).toBe(false)
    expect([existsSync(ziel), existsSync(join(ziel, '..', UNINSTALLER))]).toEqual([true, true])
    expect(existsSync(join(process.env['APPDATA']!, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Forge.lnk'))).toBe(true)
    expect(await warte(() => laeuft() && existsSync(join(daten, INSTALLIERT_DATEI)), 60_000)).toBe(true)
    beenden()
  }, 300_000)

  it('Installation unter einem anderen Schluessel (aeltere Fassung): das Update uebernimmt sie - ein Eintrag unter „Installierte Apps“, nicht zwei', async () => {
    const U = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', reg = (...a: string[]): string => execFileSync('reg', a, { encoding: 'utf8' })
    const eintraege = (): string[] => [...reg('query', U, '/s', '/v', 'DisplayName').matchAll(/Uninstall\\([^\r\n]+)\r?\n\s+DisplayName\s+REG_SZ\s+Forge\r?\n/g)].map((m) => m[1]!)
    const [neu] = eintraege()
    expect(eintraege()).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)])
    for (const wurzel of [U, 'HKCU\\Software']) { reg('copy', `${wurzel}\\${neu}`, `${wurzel}\\erfunden-frueher`, '/s', '/f'); reg('delete', `${wurzel}\\${neu}`, '/f') }
    expect(eintraege()).toEqual(['erfunden-frueher'])
    await ausfuehren(setup, '--updated', ziel)
    expect(existsSync(fehler)).toBe(false)
    expect(eintraege()).toEqual([neu])
    expect(() => execFileSync('reg', ['query', 'HKCU\\Software\\erfunden-frueher'], { stdio: 'ignore' })).toThrow()
    expect(await warte(laeuft, 30_000)).toBe(true)
    beenden()
  }, 300_000)

  it('stilles Update ueber die vorhandene Installation', async () => {
    const vorher = statSync(ziel).mtimeMs
    writeFileSync(join(ziel, '..', 'alter-rest.txt'), 'x')
    await ausfuehren(setup, '--updated', ziel)
    expect(existsSync(fehler)).toBe(false)
    expect(statSync(ziel).mtimeMs).toBeGreaterThanOrEqual(vorher)
    expect(existsSync(join(ziel, '..', 'alter-rest.txt'))).toBe(false)
    expect(await warte(laeuft, 30_000)).toBe(true)
    beenden()
  }, 300_000)

  it('Setup meldet einen Fehler: die bisherige Fassung startet wieder, mit Meldung', async () => {
    // where.exe versteht die Angaben des Setups nicht und endet mit einem Fehler (eine Textdatei liesse Windows ein Fenster zeigen)
    await ausfuehren(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'where.exe'), '--updated', ziel)
    expect(readFileSync(fehler, 'utf8')).toMatch(/Fehler [1-9]/)
    expect(existsSync(ziel)).toBe(true)
    expect(await warte(laeuft, 30_000)).toBe(true)
    beenden()
  }, 300_000)

  it('Entfernen: Programm weg, Daten bleiben', async () => {
    spawnSync(join(ziel, '..', UNINSTALLER), ['/S'], { stdio: 'ignore' })
    expect(await warte(() => !existsSync(ziel), 60_000)).toBe(true)
    expect(existsSync(probe)).toBe(true)
    rmSync(probe, { force: true })
  }, 120_000)
})
