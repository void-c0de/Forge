// Welle 88 (Schritt 1 des Fahrplans, Teil a): Systemprompt und Werkzeug-Liste je Plattform Byte für Byte gegen die Dateien unter
// test/fixtures/prompt-oberflaeche/. Absichtlich geändert? Dann neu erzeugen:  UPDATE_PROMPT=1 npx vitest run test/w88-prompt-oberflaeche.test.ts
// (unter Windows in PowerShell:  $env:UPDATE_PROMPT=1; npx vitest run test/w88-prompt-oberflaeche.test.ts). Jede Änderung hier heißt: jeder
// alte Chat liest einmal alles neu ein - also nur mit Absicht. Die Dateien enthalten nur den öffentlichen Prompt-Text und erfundene Ordner.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATEIEN, FAELLE, ORDNER, oberflaeche, schreibe, vergleiche } from './prompt-oberflaeche'

const UPDATE = process.env['UPDATE_PROMPT'] === '1'

describe('Welle 88: Prompt-Anfang als Datei', () => {
  for (const f of FAELLE) {
    it(`w88: ${f.name} - Systemprompt und Werkzeug-Liste Byte für Byte wie in der Datei`, async () => {
      const o = await oberflaeche(f)
      if (UPDATE) schreibe(f, o)
      expect(vergleiche(f, o)).toBeNull()
    })
  }

  it('w88: die Plattform-Fälle unterscheiden sich wirklich und hängen nicht vom Rechner ab, auf dem der Test läuft', async () => {
    const alle: { o: Awaited<ReturnType<typeof oberflaeche>> }[] = []
    for (const f of FAELLE) alle.push({ o: await oberflaeche(f) }) // nacheinander: die Plattform wird jeweils umgestellt
    const [win, bash, sh, mac] = alle
    expect(win!.o.tools).toContain('cmd.exe unter Windows')
    expect(bash!.o.tools).toContain('(bash unter Linux)')
    expect(sh!.o.tools).toContain('(sh unter Linux)')
    expect(mac!.o.tools).toContain('(bash unter macOS)')
    // Welle 95: der Ordner steht nicht mehr im Systemprompt (Nachricht „[Harness] Projekt …“ vor der ersten Nachricht) - nur noch die Plattform
    expect(win!.o.system).toContain('ein Coding-Agent (Windows).')
    expect(bash!.o.system).toContain('ein Coding-Agent (Linux; run_command nutzt bash')
    for (const x of [win, bash, sh, mac]) for (const f of FAELLE) expect(x!.o.system).not.toContain(f.cwd)
    expect(mac!.o.system).toContain('(macOS; run_command nutzt bash')
    expect(new Set([win!.o.tools, bash!.o.tools, sh!.o.tools, mac!.o.tools]).size).toBe(4)
    // außer der einen Beschreibung von run_command ist die Liste auf allen Plattformen gleich
    const ohneShell = (t: string): string => t.replace(/Fuehrt einen Shell-Befehl im Projekt aus \([^)]*\)/, 'X')
    expect(new Set([win, bash, sh, mac].map((x) => ohneShell(x!.o.tools))).size).toBe(1)
  })

  it('w88: die Dateien sind sauber - UTF-8 ohne BOM, nur LF, nichts Privates, keine verwaisten Dateien', () => {
    const erwartet = FAELLE.flatMap((f) => Object.values(DATEIEN(f))).map((p) => p.slice(ORDNER.length + 1)).sort()
    expect(readdirSync(ORDNER).sort()).toEqual(erwartet)
    for (const name of erwartet) {
      const roh = readFileSync(join(ORDNER, name))
      expect(roh.includes(0x0d), `${name}: CR gefunden (Zeilenenden müssen LF bleiben, siehe .gitattributes)`).toBe(false)
      expect(roh.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), `${name}: BOM`).toBe(false)
      const text = roh.toString('utf8')
      expect(Buffer.from(text, 'utf8').equals(roh), `${name}: kein gültiges UTF-8`).toBe(true)
      // nur die erfundenen Ordner aus FAELLE - kein Benutzer- oder Temp-Ordner des Rechners
      const pfade = text.match(/[A-Za-z]:\\\\?[\w\\]+|\/(?:home|Users|tmp|root)\/[\w/.-]+/g) ?? []
      for (const p of pfade) expect(FAELLE.some((f) => p.replace(/\\\\/g, '\\').startsWith(f.cwd)), `${name}: fremder Pfad ${p}`).toBe(true)
    }
    // .gitattributes hält die Zeilenenden dieser Dateien unter Windows fest
    expect(readFileSync(join(ORDNER, '..', '..', '..', '.gitattributes'), 'utf8')).toMatch(/^test\/fixtures\/prompt-oberflaeche\/\*\* -text$/m)
  })
})
