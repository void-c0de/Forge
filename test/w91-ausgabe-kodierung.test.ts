// Welle 91: Befehls-Ausgabe unter Windows richtig lesen. Die Entscheidung über die Kodierung ist eine reine Funktion über Bytes
// (läuft überall); dazu ein echter Test mit cmd.exe, der nur unter Windows läuft. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ausgabeLeser, dekodiere, pythonUmgebung, seitenAusRegistry, type Seiten } from '../src/core/tools/ausgabe-kodierung'
import { liveOutput } from '../src/core/step-control'
import { BackgroundRegistry } from '../src/core/tools/background'
import { runShell } from '../src/core/tools/run_command'

const DE: Seiten = { oem: 850, ansi: 1252 }
const US: Seiten = { oem: 437, ansi: 1252 }
const b = (...teile: (string | number[] | Buffer)[]): Buffer => Buffer.concat(teile.map((t) => (typeof t === 'string' ? Buffer.from(t, 'utf8') : Buffer.from(t))))
// „Größe.txt“ wie cmd es schreibt (OEM 850 und 437: ö = 0x94, ß = 0xE1) und wie ein altes Windows-Programm (1252: ö = 0xF6, ß = 0xDF)
const OEM_GROESSE = b('Gr', [0x94, 0xe1], 'e.txt')
const ANSI_GROESSE = b('Gr', [0xf6, 0xdf], 'e.txt')

describe('Welle 91: Kodierung einer Befehls-Ausgabe entscheiden (reine Funktion)', () => {
  it('gültiges UTF-8 bleibt, wie es ist', () => {
    expect(dekodiere(b('Größe.txt – 5 €\n✓ fertig\n'), DE)).toBe('Größe.txt – 5 €\n✓ fertig\n')
  })
  it('cmd schreibt in der OEM-Kodierung (850 und 437): „Größe.txt“ kommt wörtlich an', () => {
    expect(dekodiere(OEM_GROESSE, DE)).toBe('Größe.txt')
    expect(dekodiere(OEM_GROESSE, US)).toBe('Größe.txt')
    // Meldung von cmd mit ü (0x81), ä (0x84), Ü (0x9A)
    expect(dekodiere(b('Der Befehl "pr', [0x81], 'f" ist entweder falsch geschrieben oder konnte nicht gefunden werden. ', [0x9a], 'bung, L', [0x84], 'nge'), DE)).toBe('Der Befehl "prüf" ist entweder falsch geschrieben oder konnte nicht gefunden werden. Übung, Länge')
  })
  it('alte Windows-Programme schreiben in Windows-1252 – das ist eine andere Kodierung als die von cmd', () => {
    expect(dekodiere(ANSI_GROESSE, DE)).toBe('Größe.txt')
    expect(dekodiere(b('L', [0xe4], 'nge: 5 ', [0x80], ', ', [0xc4], 'rger, ', [0xdc], 'bung'), DE)).toBe('Länge: 5 €, Ärger, Übung')
  })
  it('Rahmenzeichen von „tree“ bleiben Rahmen und werden keine Buchstaben', () => {
    expect(dekodiere(b([0xc3, 0xc4, 0xc4, 0xc4], 'src\n', [0xc0, 0xc4, 0xc4, 0xc4], 'test\n'), DE)).toBe('├───src\n└───test\n')
  })
  it('gemischte Ausgabe: erst UTF-8, dann alte Kodierung – jede Zeile für sich', () => {
    const text = dekodiere(b('Größe.txt geprüft ✓\n', OEM_GROESSE, '\n', ANSI_GROESSE, '\nfertig\n'), DE)
    expect(text).toBe('Größe.txt geprüft ✓\nGröße.txt\nGröße.txt\nfertig\n')
  })
  it('eine UTF-8-Zeile mit einem kaputten Byte bleibt UTF-8 (ein Ersatzzeichen statt lauter Müll)', () => {
    expect(dekodiere(b('Größe und Länge ', [0xff], ' Ende'), DE)).toBe('Größe und Länge \ufffd Ende')
  })
  it('ohne Windows-Kodierungen (Linux, macOS) ändert sich nichts', () => {
    expect(dekodiere(OEM_GROESSE, null)).toBe(OEM_GROESSE.toString('utf8'))
  })
  it('Windows steht ganz auf UTF-8 (Kodierung 65001): nichts wird umgedeutet', () => {
    expect(dekodiere(OEM_GROESSE, { oem: 65001, ansi: 65001 })).toBe(OEM_GROESSE.toString('utf8'))
  })
  it('liest die Kodierungen des Rechners aus der Registry-Ausgabe', () => {
    const reg = '\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage\r\n    1250    REG_SZ    c_1250.nls\r\n    ACP    REG_SZ    1252\r\n    OEMCP    REG_SZ    850\r\n    MACCP    REG_SZ    10000\r\n'
    expect(seitenAusRegistry(reg)).toEqual({ oem: 850, ansi: 1252 })
    expect(seitenAusRegistry('Zugriff verweigert')).toBeNull()
  })
})

describe('Welle 91: Zeichen, die über zwei Datenblöcke verteilt sind', () => {
  it('ein UTF-8-Zeichen, mitten durchgeschnitten, bleibt ein Zeichen', () => {
    const ganz = b('Größe: 5 € ✓\n')
    for (let i = 1; i < ganz.length; i++) {
      const l = ausgabeLeser(() => DE)
      expect(l.lies(ganz.subarray(0, i)) + l.lies(ganz.subarray(i)) + l.ende(), `Schnitt bei ${i}`).toBe('Größe: 5 € ✓\n')
    }
  })
  it('Byte für Byte geliefert: UTF-8, OEM und 1252 kommen richtig an', () => {
    for (const [bytes, soll] of [[b('Größe: 5 € ✓\n'), 'Größe: 5 € ✓\n'], [b(OEM_GROESSE, '\n'), 'Größe.txt\n'], [b(ANSI_GROESSE, '\n'), 'Größe.txt\n']] as const) {
      const l = ausgabeLeser(() => DE)
      let text = ''
      for (const x of bytes) text += l.lies(Buffer.from([x]))
      expect(text + l.ende()).toBe(soll)
    }
  })
  it('ein altes Zeichen am Blockende, das wie ein UTF-8-Anfang aussieht, geht nicht verloren', () => {
    const l = ausgabeLeser(() => DE)
    expect(l.lies(b('L', [0xe4])) + l.lies(b('nge\n')) + l.ende()).toBe('Länge\n')
    const m = ausgabeLeser(() => DE)
    expect(m.lies(b('Stra', [0xdf])) + m.ende()).toBe('Straß')
  })
  it('die Anzeige eines laufenden Befehls liest Blöcke genauso', async () => {
    const out: string[] = []
    const live = liveOutput((t) => out.push(t), () => DE)
    live.onOutput(b('Gr', [0x94]))
    live.onOutput(b([0xe1], 'e.txt\nGr', [0xc3]))
    live.onOutput(b([0xb6], 'ße ✓\n'))
    await new Promise((r) => setTimeout(r, 600))
    live.stop()
    expect(out.join('')).toBe('Größe.txt\nGröße ✓\n')
  })
})

describe('Welle 91: Vorgabe für Python nur, wenn der Benutzer nichts gesetzt hat', () => {
  it('setzt unter Windows PYTHONIOENCODING=utf-8 und sonst nichts', () => {
    const e: Record<string, string | undefined> = pythonUmgebung({ Path: 'C:\\x' }, true)
    expect(e).toEqual({ Path: 'C:\\x', PYTHONIOENCODING: 'utf-8' })
    expect(e.PYTHONUTF8).toBeUndefined()
  })
  it('eine eigene Vorgabe des Benutzers hat Vorrang (auch in anderer Schreibweise)', () => {
    for (const eigen of [{ PYTHONIOENCODING: 'cp1252' }, { pythonioencoding: 'latin-1' }, { PYTHONUTF8: '0' }, { PYTHONUTF8: '1' }, { PYTHONLEGACYWINDOWSSTDIO: '1' }]) {
      const env = { Path: 'C:\\x', ...eigen }
      expect(pythonUmgebung(env, true)).toBe(env)
    }
  })
  it('außerhalb von Windows bleibt die Umgebung unberührt', () => {
    const env = { PATH: '/usr/bin' }
    expect(pythonUmgebung(env, false)).toBe(env)
  })
})

// Echter Lauf mit cmd.exe: nur unter Windows (auf GitHub: windows-latest, OEM 437, ANSI 1252).
describe.runIf(process.platform === 'win32')('Welle 91: echte Befehle unter Windows', () => {
  const ordner = (): string => realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-')))
  const weg = (d: string): void => { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält den Ordner noch kurz */ } }
  // schreibt rohe Bytes, damit der Test nicht von der Kodierung der Skript-Datei abhängt
  const skript = (dir: string, name: string, bytes: number[]): string => {
    writeFileSync(join(dir, name), `process.stdout.write(Buffer.from(${JSON.stringify(bytes)}))\n`)
    return `node ${name}`
  }

  it('run_command: „dir“ nennt „Größe.txt“ wörtlich, der Exit-Code bleibt der des Befehls', async () => {
    const dir = ordner()
    try {
      writeFileSync(join(dir, 'Größe.txt'), 'x')
      const r = await runShell('dir /b', dir, 30)
      expect(r.code).toBe(0)
      expect(r.output).toContain('Größe.txt')
      const f = await runShell('dir /b & exit /b 7', dir, 30)
      expect(f.code).toBe(7)
      expect(f.output).toContain('Größe.txt')
      // Anführungszeichen im Befehl kommen unverändert an
      const q = await runShell('echo "Größe" & if exist "Größe.txt" (echo da) else (echo fehlt)', dir, 30)
      expect(q.output).toContain('da')
    } finally { weg(dir) }
  })

  it('run_command: gemischte Ausgabe (UTF-8 von node, dann cmd, dann Windows-1252) kommt lesbar an', async () => {
    const dir = ordner()
    try {
      writeFileSync(join(dir, 'Größe.txt'), 'x')
      const utf8 = skript(dir, 'a.js', [...Buffer.from('Größe geprüft ✓\n', 'utf8')])
      const ansi = skript(dir, 'b.js', [0x4c, 0xe4, 0x6e, 0x67, 0x65, 0x3a, 0x20, 0x35, 0x20, 0x80, 0x0a]) // „Länge: 5 €“ in Windows-1252
      const r = await runShell(`${utf8} & dir /b *.txt & ${ansi}`, dir, 60)
      expect(r.code).toBe(0)
      expect(r.output).toContain('Größe geprüft ✓')
      expect(r.output).toContain('Größe.txt')
      expect(r.output).toContain('Länge: 5 €')
      expect(r.output).not.toContain('\ufffd')
    } finally { weg(dir) }
  })

  it('run_command: Python bekommt die UTF-8-Vorgabe mit, eine eigene Vorgabe bleibt', async () => {
    const dir = ordner()
    try {
      // nur prüfbar, wenn auf diesem Rechner nicht schon jemand eine Vorgabe gesetzt hat (dann gilt die)
      const gesetzt = Object.keys(process.env).some((k) => ['PYTHONIOENCODING', 'PYTHONUTF8', 'PYTHONLEGACYWINDOWSSTDIO'].includes(k.toUpperCase()) && process.env[k])
      if (!gesetzt) {
        const r = await runShell('echo [%PYTHONIOENCODING%]', dir, 30)
        expect(r.output).toContain('[utf-8]')
      }
      const eigen = await runShell('echo [%PYTHONIOENCODING%]', dir, 30, undefined, { PYTHONIOENCODING: 'cp1252' })
      expect(eigen.output).toContain('[cp1252]')
    } finally { weg(dir) }
  })

  it('run_background: Ausgabe von cmd und ein Stopp funktionieren wie bisher', async () => {
    const dir = ordner()
    const reg = new BackgroundRegistry()
    try {
      writeFileSync(join(dir, 'Größe.txt'), 'x')
      const kurz = reg.start('dir /b', dir)
      await reg.ende(kurz.id)
      const r = await reg.read(kurz.id)
      expect(r.output).toContain('Größe.txt')
      expect(r.info.exitCode).toBe(0)
      writeFileSync(join(dir, 'lang.js'), 'console.log("läuft"); setInterval(() => {}, 1000)\n')
      const lang = reg.start('node lang.js', dir)
      const erst = await reg.read(lang.id, { waitSec: 20, waitFor: 'läuft' })
      expect(erst.matched).toBe(true)
      const ende = await reg.stop(lang.id)
      expect(ende.info.running).toBe(false)
    } finally { reg.dispose(); weg(dir) }
  })
})
