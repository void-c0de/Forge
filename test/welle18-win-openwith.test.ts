// Welle 18 (Paket D), NUR unter Windows (Windows-Action, .github/workflows/windows.yml; unter Linux uebersprungen):
// "Mit Forge öffnen" mit dem echten reg.exe (%SystemRoot%\System32, ohne Shell) unter einem ERFUNDENEN Schluesselnamen und
// fuer einen ERFUNDENEN Programmpfad mit Leerzeichen, Umlauten, & und Klammern - schreiben, beim zweiten Mal nichts schreiben,
// Anfuehrungszeichen im gespeicherten Befehl pruefen, entfernen. Die Testschluessel werden am Ende immer geloescht.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { applyWinOpenWith, removeOldWinMenus, winMenuCommand, winMenuKeys, OPEN_WITH_LABEL } from '../src/main/open-with'
import { parseRegSz } from '../src/main/gpu-win'
import { windowsSystemTool } from '../src/core/platform'

const VERB = `app.forge.desktop.welle18-test-${process.pid}`
/** Eintrag einer aelteren Fassung. */
const ALT = `erfunden-welle18-${process.pid}`
const ASCII_EXE = 'C:\\Forge Testordner (erfunden) & Co\\Forge-Welle18-Test.exe'
const UMLAUT_EXE = 'C:\\Forge Testordner Ä ö ü (erfunden)\\Forge-Welle18-Test.exe'
const reg = (): string => windowsSystemTool('reg')
const query = (key: string, ...args: string[]): string | null => {
  try {
    return execFileSync(reg(), ['query', key, ...args], { encoding: 'utf8', windowsHide: true })
  } catch {
    return null
  }
}

describe.runIf(process.platform === 'win32')('Windows: echtes Kontextmenue in HKCU (erfundener Schluessel)', () => {
  afterAll(() => {
    for (const k of [...winMenuKeys(VERB), ...winMenuKeys(ALT)]) {
      try { execFileSync(reg(), ['delete', k, '/f'], { windowsHide: true, stdio: 'ignore' }) } catch { /* schon weg */ }
    }
  })

  it('schreiben -> unveraendert -> Befehl mit Anfuehrungszeichen exakt gespeichert -> entfernen', async () => {
    const t = { exe: ASCII_EXE, args: [] }
    expect(await applyWinOpenWith({ enabled: true, target: t, verb: VERB })).toBe('written')
    expect(await applyWinOpenWith({ enabled: true, target: t, verb: VERB })).toBe('unchanged')
    for (const k of winMenuKeys(VERB)) {
      expect(parseRegSz(query(`${k}\\command`, '/ve') ?? '')).toBe(winMenuCommand(t)) // "C:\...exe" --forge-open-folder "%V"
      expect(parseRegSz(query(k, '/v', 'Icon') ?? '')).toBe(`"${ASCII_EXE}",0`)
      expect(query(k, '/ve')).toMatch(/REG_SZ\s+Mit Forge/) // Umlaut kommt in der OEM-Codepage zurueck - nur der Anfang
    }
    expect(OPEN_WITH_LABEL).toBe('Mit Forge öffnen')
    expect(await applyWinOpenWith({ enabled: false, target: t, verb: VERB })).toBe('removed')
    for (const k of winMenuKeys(VERB)) expect(query(k)).toBeNull()
    expect(await applyWinOpenWith({ enabled: false, target: t, verb: VERB })).toBe('absent')
  }, 60_000)

  it('Eintrag einer frueheren Fassung: an Forges Beschriftung und Startangabe erkannt und entfernt', async () => {
    const muster = new RegExp(`^${ALT}$`) // nur der Testschluessel, sonst nichts auf diesem PC
    for (const k of winMenuKeys(ALT)) execFileSync(reg(), ['add', k, '/ve', '/t', 'REG_SZ', '/d', OPEN_WITH_LABEL, '/f'], { windowsHide: true, stdio: 'ignore' })
    for (const k of winMenuKeys(ALT)) execFileSync(reg(), ['add', `${k}\\command`, '/ve', '/t', 'REG_SZ', '/d', '"C:\\anderes.exe" "%V"', '/f'], { windowsHide: true, stdio: 'ignore' })
    expect(await removeOldWinMenus(undefined, reg(), muster)).toBe(false) // gehoert nicht Forge
    for (const k of winMenuKeys(ALT)) execFileSync(reg(), ['add', `${k}\\command`, '/ve', '/t', 'REG_SZ', '/d', winMenuCommand({ exe: UMLAUT_EXE, args: [] }), '/f'], { windowsHide: true, stdio: 'ignore' })
    expect(await removeOldWinMenus(undefined, reg(), muster)).toBe(true)
    for (const k of winMenuKeys(ALT)) expect(query(k)).toBeNull()
  }, 60_000)

  it('Pfad mit Umlauten: zweiter Durchgang erkennt den Eintrag trotz OEM-Ausgabe von reg.exe', async () => {
    const t = { exe: UMLAUT_EXE, args: [] }
    expect(await applyWinOpenWith({ enabled: true, target: t, verb: VERB })).toBe('written')
    expect(await applyWinOpenWith({ enabled: true, target: t, verb: VERB })).toBe('unchanged')
    expect(await applyWinOpenWith({ enabled: false, target: t, verb: VERB })).toBe('removed')
  }, 60_000)
})
