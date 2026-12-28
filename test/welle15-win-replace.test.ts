// Pruefung Welle 15: das Windows-Hilfsskript des Updaters WIRKLICH ausfuehren (nur unter Windows - laeuft in der Windows-Action
// vor dem Bau, .github/workflows/windows.yml). Unter Linux uebersprungen.
// Nachgestellt wie in updater-wire.ts: ein eigener Node-Prozess ("Forge") startet Stufe 1 mit helperSpawnOptions, wartet auf
// ihr Ende und beendet sich sofort. Geprueft: Stufe 2 ueberlebt das Ende von "Forge" (Job-Objekt von libuv), wartet auf den
// Prozess und auf die gesperrte exe, ersetzt sie, startet sie und loescht sich - in einem Ordner mit Leerzeichen, Umlauten,
// &, Klammern, % und !. Zusaetzlich (nur Protokoll + Pruefung fuer die neue Art): ob Hilfsprogramme ein sichtbares
// Konsolenfenster bekommen. Nur erfundene Testdaten, keine Netzanfragen.
import { describe, it, expect } from 'vitest'
import { spawn, execFileSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanChildEnv, helperSpawnOptions, windowsReplaceCommand, windowsReplaceScript } from '../src/main/updater'

const WIN = process.platform === 'win32'
const MARKER = 'FORGE-NEU-ERFUNDENER-MARKER'

/** "Forge": startet den Befehl mit den Optionen, wartet auf das Ende (Exit-Code auf stdout) und beendet sich sofort. */
function runAsForge(cmd: string, args: string[], opts: object): string {
  const code = `const { spawn } = require('node:child_process');
const c = spawn(${JSON.stringify(cmd)}, ${JSON.stringify(args)}, ${JSON.stringify(opts)});
c.on('error', (e) => { process.stdout.write('error ' + e.message); process.exit(0) });
c.on('exit', (code) => { process.stdout.write(String(code)); process.exit(0) });`
  // kein unref(): wie Forge (Electron laeuft weiter) bis zum Ende von Stufe 1 leben - ein sofortiges Ende risse Stufe 1 mit
  return execFileSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 30_000 }).trim()
}

async function waitFor(cond: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (cond()) return true
    await new Promise((r) => setTimeout(r, 250))
  }
  return cond()
}

describe.skipIf(!WIN)('Windows: Update-Hilfsskript (echt ausgefuehrt)', () => {
  it('ersetzt die gesperrte exe nach dem Ende des Prozesses, startet sie und loescht sich (Pfad mit Leerzeichen, Umlauten, & ( ) % !)', async () => {
    const base = mkdtempSync(join(tmpdir(), 'forge-w15-win-'))
    const dir = join(base, 'Für Tests & Co (Ä Ö ü) 100% !x!')
    mkdirSync(dir)
    const sys = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32')
    const target = join(dir, 'Forge.exe')
    copyFileSync(join(sys, 'PING.EXE'), target) // "alte" Forge.exe: laeuft gleich ~3 s und ist dabei gesperrt
    const neu = join(dir, 'Forge.new.exe')
    copyFileSync(join(sys, 'HOSTNAME.EXE'), neu)
    appendFileSync(neu, Buffer.from(MARKER)) // Anhang hinter der exe: weiterhin startbar, aber erkennbar
    // Gegenpruefung Welle 15: eine fremde cmd.exe neben der Forge.exe (Arbeitsordner von Stufe 1, z. B. Downloads) darf Stufe 2
    // nicht ersetzen - cmd sucht ein Programm ohne Pfad zuerst im Arbeitsordner
    copyFileSync(join(sys, 'HOSTNAME.EXE'), join(dir, 'cmd.exe'))
    const script = join(dir, 'forge-update-erfunden.cmd')
    writeFileSync(script, windowsReplaceScript(), 'utf8')
    const old = spawn(target, ['-n', '4', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })
    try {
      const { cmd, args } = windowsReplaceCommand(script)
      const env = cleanChildEnv(process.env, { FORGE_UPD_SRC: neu, FORGE_UPD_DST: target, FORGE_UPD_PID: String(old.pid), FORGE_UPD_SCRIPT: script })
      const t0 = Date.now()
      expect(runAsForge(cmd, args, helperSpawnOptions(env, dir))).toBe('0') // Stufe 1 endet sofort mit 0
      expect(Date.now() - t0).toBeLessThan(15_000)
      const ok = await waitFor(() => !existsSync(script) && readFileSync(target).subarray(-MARKER.length).toString() === MARKER, 60_000)
      if (!ok) console.log('Ordnerinhalt:', readdirSync(dir), 'alte exe laeuft noch:', old.exitCode === null)
      expect(ok).toBe(true)
      expect(existsSync(neu)).toBe(false)
      expect(old.exitCode).not.toBeNull() // erst nach dem Ende des Prozesses ersetzt
    } finally {
      try { old.kill() } catch { /* schon beendet */ }
      await new Promise((r) => setTimeout(r, 500))
      try { rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch { /* Aufraeumen: der neu gestartete Prozess haelt den Ordner evtl. noch kurz (EBUSY) - kein Testfehler */ }
    }
  }, 90_000)

  it('Hilfsprogramme der zweiten Stufe bekommen kein sichtbares Konsolenfenster (alte, losgeloeste Art nur protokolliert)', async () => {
    const base = mkdtempSync(join(tmpdir(), 'forge-w15-con-'))
    const ps1 = join(base, 'probe.ps1')
    writeFileSync(ps1, [
      "Add-Type -Namespace W -Name K -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern System.IntPtr GetConsoleWindow(); [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(System.IntPtr h);'",
      '$h = [W.K]::GetConsoleWindow()',
      '"$h $([W.K]::IsWindowVisible($h))" | Set-Content -LiteralPath $env:FORGE_PROBE_OUT'
    ].join('\r\n'), 'utf8')
    const probe = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%FORGE_PROBE_PS%"'
    // neue Art: zwei Stufen wie windowsReplaceScript, Stufe 2 fuehrt die Probe aus
    const neuScript = join(base, 'neu.cmd')
    writeFileSync(neuScript, windowsReplaceScript().replace(/:stufe2\r\n[\s\S]*$/, `:stufe2\r\n${probe}\r\n`), 'utf8')
    // alte Art: eine Stufe, losgeloest gestartet
    const altScript = join(base, 'alt.cmd')
    writeFileSync(altScript, `@echo off\r\n${probe}\r\n`, 'utf8')
    const outNeu = join(base, 'neu.txt')
    const outAlt = join(base, 'alt.txt')
    try {
      const a = windowsReplaceCommand(neuScript)
      runAsForge(a.cmd, a.args, helperSpawnOptions(cleanChildEnv(process.env, { FORGE_UPD_SCRIPT: neuScript, FORGE_PROBE_PS: ps1, FORGE_PROBE_OUT: outNeu }), base))
      const b = windowsReplaceCommand(altScript)
      runAsForge(b.cmd, b.args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, env: cleanChildEnv(process.env, { FORGE_PROBE_PS: ps1, FORGE_PROBE_OUT: outAlt }) })
      await waitFor(() => existsSync(outNeu) && existsSync(outAlt), 60_000)
      const neuRes = existsSync(outNeu) ? readFileSync(outNeu, 'utf8').trim() : '(keine Ausgabe)'
      const altRes = existsSync(outAlt) ? readFileSync(outAlt, 'utf8').trim() : '(keine Ausgabe)'
      console.log(`[Konsolenfenster] neu (zwei Stufen, unsichtbare Konsole): "${neuRes}" | alt (losgeloest): "${altRes}"`)
      expect(neuRes).toMatch(/ False$/)
    } finally {
      try { rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch { /* Aufraeumen: EBUSY ist kein Testfehler */ }
    }
  }, 90_000)
})
