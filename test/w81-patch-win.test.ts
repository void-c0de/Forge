// Welle 81: das Hilfsskript fuer den kleinen Patch (src/main/updater.ts windowsPatchScript) WIRKLICH ausfuehren - nur unter Windows, laeuft in
// der Windows-Action vor dem Bau (.github/workflows/windows.yml). Ordner mit Leerzeichen, Umlauten, &, Klammern, % und !. „Forge.exe“ ist hier
// eine Kopie von node.exe, die „app.asar“ eine Zeile Text, die sagt, wie sich die Fassung beim Start benimmt. Alles erfunden. Den echten
// Patch auf ein echt installiertes Forge prueft test/w81-patch-setup-win.test.ts, die echte app.asar unter Linux w81-patch-start-e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanChildEnv, helperSpawnOptions, windowsPatchScript, windowsReplaceCommand } from '../src/main/updater'
import { asarAlt, asarPfad, asarSichern, FEHLER_DATEI, patchSkript, patchUmgebung } from '../src/main/installation'

const warte = async (f: () => boolean, ms: number): Promise<boolean> => { const bis = Date.now() + ms; while (Date.now() < bis) { if (f()) return true; await new Promise((r) => setTimeout(r, 200)) } return f() }

/** So tut die Kopie von node.exe wie Forge: schreibt mit, welche Fassung startet, und benimmt sich dann, wie es in der „app.asar“ steht. */
const BOOT = `
const fs = require('node:fs'), path = require('node:path')
if (path.basename(process.execPath).toLowerCase() === 'forge.exe') {
  const asar = path.join(path.dirname(process.execPath), 'resources', 'app.asar')
  const [fassung, art, ms] = fs.readFileSync(asar, 'utf8').split(' ')
  fs.appendFileSync(process.env.FORGE_TEST_LOG, fassung + (process.env.FORGE_UPD_PROBE ? ' auf Probe' : '') + '\\n')
  if (art === 'kaputt') process.exit(1)
  fs.openSync(asar, 0x10000000) // wie Electron: Solange das Programm laeuft, laesst sich die Datei nicht ersetzen
  const warte = (t) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, t) // ohne Zeitgeber: node.exe endete sonst gleich wieder
  warte(Number(ms))
  if (art === 'stumm') process.exit(0) // geschlossen, ohne dass sich das Fenster je gemeldet hat
  fs.rmSync(asar + '.alt', { force: true })
  warte(1000)
  process.exit(0)
}
`

describe.skipIf(process.platform !== 'win32')('Kleiner Patch: Hilfsskript (echt ausgefuehrt)', () => {
  let base = '', dir = '', exe = '', log = '', skript = '', fehler = ''
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'forge-w81-win-'))
    dir = join(base, 'Für Tests & Co (Ä Ö ü) 100% !x!')
    mkdirSync(join(dir, 'resources'), { recursive: true })
    exe = join(dir, 'Forge.exe')
    copyFileSync(process.execPath, exe)
    writeFileSync(join(base, 'boot.cjs'), BOOT)
    log = join(base, 'starts.txt')
    skript = patchSkript(exe)
    fehler = join(dir, FEHLER_DATEI)
    writeFileSync(asarPfad(exe), 'alt ok 200')
  })
  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 1500)) // die zuletzt gestartete „Forge.exe“ endet noch
    try { rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch { /* EBUSY beim Aufraeumen ist kein Testfehler */ }
  })
  const starts = (): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [])
  /** Inhalt der „app.asar“, sobald das zuletzt gestartete Programm sie freigibt. */
  const da = async (): Promise<string> => { let t = ''; await warte(() => { try { t = readFileSync(asarPfad(exe), 'utf8') } catch { /* noch offen */ } return !!t }, 10_000); return t }

  /** Wie Updater.apply: vorige Fassung danebenlegen, Skript starten; „Forge“ (ein wartender Prozess) endet kurz danach. */
  const einspielen = async (neu: string, sperreMs = 0, vonHand = false): Promise<void> => {
    writeFileSync(`${asarPfad(exe)}.neu`, neu)
    asarSichern(exe, windowsPatchScript())
    const forge = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2500)'], { stdio: 'ignore', windowsHide: true })
    // Virenscanner o. Ae.: haelt die Datei noch eine Weile gesperrt, wenn Forge schon beendet ist (UV_FS_O_EXLOCK = niemand sonst darf sie oeffnen)
    if (sperreMs) { const f = openSync(asarPfad(exe), 0x10000000); setTimeout(() => closeSync(f), sperreMs) }
    if (vonHand) spawn(exe, [], { stdio: 'ignore', windowsHide: true, env: umgebung({}) })
    await skriptLauf({ FORGE_UPD_PID: String(forge.pid) })
  }
  const umgebung = (mehr: Record<string, string>): Record<string, string> => cleanChildEnv(process.env, { FORGE_TEST_LOG: log, NODE_OPTIONS: `--require ${JSON.stringify(join(base, 'boot.cjs'))}`, ...mehr })
  const skriptLauf = async (mehr: Record<string, string>): Promise<void> => {
    const { cmd, args } = windowsReplaceCommand(skript)
    spawn(cmd, args, helperSpawnOptions(umgebung({ ...patchUmgebung(exe, dir), ...mehr }), tmpdir())).unref()
    const fertig = await warte(() => !existsSync(skript), 90_000)
    if (!fertig) console.log('Ordner:', readdirSync(join(dir, 'resources')), 'Starts:', starts())
    expect(fertig).toBe(true)
  }

  it('Erfolg: wartet auf das Ende und auf die gesperrte Datei, tauscht, startet auf Probe, raeumt auf', async () => {
    await einspielen('neu ok 500', 6000)
    expect(await da()).toBe('neu ok 500')
    expect(starts()).toEqual(['neu auf Probe'])
    expect(readdirSync(join(dir, 'resources'))).toEqual(['app.asar'])
    expect(existsSync(fehler)).toBe(false)
  }, 120_000)

  it('neue Fassung startet nicht: die vorige kommt zurueck und startet mit einer Meldung', async () => {
    await einspielen('neu kaputt')
    expect(await warte(() => starts().length > 1, 10_000)).toBe(true)
    expect(starts()).toEqual(['neu auf Probe', 'alt'])
    expect(await da()).toBe('alt ok 200')
    expect(readFileSync(fehler, 'utf8')).toContain('Patch')
    expect(readdirSync(join(dir, 'resources'))).toEqual(['app.asar'])
  }, 120_000)

  it('Benutzer startet Forge vor dem Tausch selbst noch einmal: Die vorige Fassung bleibt trotzdem gesichert', async () => {
    await einspielen('neu kaputt', 0, true)
    expect(await warte(() => starts().length > 2, 10_000)).toBe(true)
    expect(starts()).toEqual(['alt', 'neu auf Probe', 'alt'])
    expect(await da()).toBe('alt ok 200')
  }, 120_000)

  it('PC war waehrend der Probe aus: Das Skript passt noch einmal auf und holt die vorige Fassung zurueck', async () => {
    writeFileSync(asarAlt(exe), 'alt ok 200')
    writeFileSync(asarPfad(exe), 'neu stumm 4000')
    writeFileSync(skript, windowsPatchScript(), 'utf8')
    spawn(exe, [], { stdio: 'ignore', windowsHide: true, env: umgebung({}) })
    await skriptLauf({ FORGE_UPD_WACHE: '1' })
    expect(await warte(() => starts().length > 1, 10_000)).toBe(true)
    expect(starts()).toEqual(['neu', 'alt'])
    expect(await da()).toBe('alt ok 200')
    expect(readFileSync(fehler, 'utf8')).toContain('Patch')
  }, 120_000)

  it('langsamer Start: kein Rueckfall, solange die neue Fassung lebt', async () => {
    await einspielen('neu ok 20000')
    expect(await da()).toBe('neu ok 20000')
    expect(starts()).toEqual(['neu auf Probe'])
    expect(existsSync(fehler)).toBe(false)
  }, 120_000)
})
