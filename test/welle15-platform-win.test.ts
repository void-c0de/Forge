// Welle 15 Punkt 8 (Plattform-Neutralitaet), NUR unter Windows (laeuft in der Windows-Action vor dem Bau,
// .github/workflows/windows.yml; unter Linux uebersprungen):
// - FORGE.md in Unterordnern auf einem echten Windows-Dateisystem (Gross/Klein egal): "src\sub" und "SRC\SUB" ergeben dieselbe
//   Kennzeile in der Schreibweise der Platte; ein anders geschriebener Projektpfad findet die Regeln trotzdem.
// - taskkill/tasklist/netstat mit vollem Pfad aus %SystemRoot%\System32 existieren und laufen; ein Befehl mit Zeitlimit wird samt
//   Kindprozess beendet (runShell -> killTree -> taskkill).
// - Gegenpruefung: eine cmd.exe/git.exe/git.com im Projektordner laeuft nie statt der echten (Befehle, Hintergrund, git-Checkpoint).
// Nur erfundene Testdaten, keine Netzanfragen.
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { subfolderRules } from '../src/core/memory/rules'
import { windowsSystemTool } from '../src/core/platform'
import { runShell, windowsKillCommand } from '../src/core/tools/run_command'
import { BackgroundRegistry } from '../src/core/tools/background'
import { git, gitExecutable } from '../src/core/git/checkpoint'
import { windowsReplaceCommand } from '../src/main/updater'

const WIN = process.platform === 'win32'

describe.skipIf(!WIN)('Windows: Plattformwerte echt geprueft', () => {
  it('FORGE.md in Unterordnern: Gross/Klein egal, Schreibweise der Platte, anders geschriebener Projektpfad', () => {
    const base = mkdtempSync(join(tmpdir(), 'forge-w15-win-sub-'))
    try {
      const proj = join(base, 'Projekt Erfunden')
      mkdirSync(join(proj, 'Src', 'Sub'), { recursive: true })
      writeFileSync(join(proj, 'Src', 'Sub', 'FORGE.md'), 'Erfundene Regel: nur Tabs.')
      const want = [{ rel: 'Src/Sub', text: 'Erfundene Regel: nur Tabs.' }]
      expect(subfolderRules(proj, join(proj, 'src', 'sub', 'a.ts'))).toEqual(want)
      expect(subfolderRules(proj, join(proj, 'SRC', 'SUB', 'b.ts'))).toEqual(want)
      // Projektordner in anderer Schreibweise (z. B. vom Modell klein geschrieben)
      expect(subfolderRules(proj, join(proj.toLowerCase(), 'src', 'sub', 'c.ts'))).toEqual(want)
      expect(subfolderRules(proj.toUpperCase(), join(proj, 'Src', 'Sub', 'd.ts'))).toEqual(want)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('Systemprogramme mit vollem Pfad existieren und laufen (tasklist, netstat, taskkill, cmd)', () => {
    for (const t of ['taskkill', 'tasklist', 'netstat', 'find', 'PING']) {
      const p = windowsSystemTool(t)
      expect(p).toMatch(/\\System32\\/i)
      expect(existsSync(p), p).toBe(true)
    }
    expect(execFileSync(windowsSystemTool('tasklist'), ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 20_000 })).toMatch(/^"[^"]+","\d+"/m)
    expect(execFileSync(windowsSystemTool('netstat'), ['-ano'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })).toMatch(/TCP/)
    expect(windowsKillCommand(1).file).toBe(windowsSystemTool('taskkill'))
    expect(existsSync(windowsReplaceCommand('x.cmd').cmd)).toBe(true)
  }, 60_000)

  it('Zeitlimit beendet den Befehl samt Kindprozess ueber taskkill mit vollem Pfad', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'forge-w15-win-kill-'))
    try {
      const t0 = Date.now()
      const r = await runShell('ping -n 30 127.0.0.1', cwd, 2)
      expect(r.timedOut).toBe(true)
      expect(Date.now() - t0).toBeLessThan(20_000)
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  }, 40_000)

  // Gegenpruefung Welle 15: Node/libuv sucht ein Programm ohne Pfad zuerst im Arbeitsordner des Kindprozesses. Eine cmd.exe/git.exe/
  // git.com im Projekt (z. B. aus einem fremden Repo) darf nie statt der echten laufen - hier eine Kopie von HOSTNAME.EXE.
  it('untergeschobene cmd.exe/git.exe/git.com im Projektordner laufen nie (Befehl, Hintergrund-Prozess, git-Checkpoint)', async () => {
    const proj = mkdtempSync(join(tmpdir(), 'forge-w15-win-plant-'))
    const reg = new BackgroundRegistry()
    try {
      const fake = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'HOSTNAME.EXE')
      const hostOut = execFileSync(fake, { encoding: 'utf8', windowsHide: true }).trim()
      for (const n of ['cmd.exe', 'git.exe', 'git.com']) copyFileSync(fake, join(proj, n))
      const r = await runShell('echo forge-echt-w15', proj, 20)
      expect(r.output).toContain('forge-echt-w15')
      expect(r.code).toBe(0)
      const info = reg.start('echo forge-bg-w15', proj)
      let out = ''
      for (let i = 0; i < 20 && !out.includes('forge-bg-w15'); i++) out += (await reg.read(info.id, { waitSec: 1, waitFor: 'forge-bg-w15' })).output
      expect(out).toContain('forge-bg-w15')
      const exe = gitExecutable()
      expect(exe, 'git in PATH der Action').not.toBeNull()
      expect(exe!.toLowerCase().startsWith(proj.toLowerCase())).toBe(false)
      const g = await git(proj, ['--version'])
      expect(g.stdout.trim()).not.toBe(hostOut)
      expect(g.stdout).toMatch(/git version/)
    } finally {
      reg.dispose()
      await new Promise((res) => setTimeout(res, 300))
      rmSync(proj, { recursive: true, force: true })
    }
  }, 60_000)
})
