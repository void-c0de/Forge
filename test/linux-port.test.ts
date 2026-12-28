// Linux-Port: plattformabhaengige Zweige (process.platform wird wo noetig vorgetaeuscht). Nur erfundene Testdaten.
import { describe, it, expect, onTestFinished } from 'vitest'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { caseKey, isWindows, normPathForCompare, pathStartsWith, pathStyleKey, pathsCaseInsensitive, platformLabel, samePath } from '@core/platform'
import { buildSystemPrompt, platformNote } from '@core/prompts/system'
import { posixShell, runShell, utf8Env } from '@core/tools/run_command'
import { pytestCommand } from '@core/verify/detect'
import { missingCompilerHint } from '@core/tools/syntax'
import { isReadOnlyCommand } from '@core/permissions'

function fakePlatform(p: string): void {
  const d = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value: p })
  onTestFinished(() => { Object.defineProperty(process, 'platform', d) })
}

describe('Plattform-Helfer', () => {
  it('Windows: Gross/Klein egal, Linux: exakt', () => {
    expect(pathsCaseInsensitive('win32')).toBe(true)
    expect(pathsCaseInsensitive('darwin')).toBe(true)
    expect(pathsCaseInsensitive('linux')).toBe(false)
    expect(samePath('C:\\Proj\\A', 'c:/proj/a/', 'win32')).toBe(true)
    expect(samePath('/home/u/Proj', '/home/u/proj', 'linux')).toBe(false)
    expect(samePath('/home/u/proj/', '/home/u/proj', 'linux')).toBe(true)
    expect(pathStartsWith('C:\\P\\x\\y', 'c:\\p', 'win32')).toBe(true)
    expect(pathStartsWith('/home/u/Proj/x', '/home/u/proj', 'linux')).toBe(false)
    expect(caseKey('/A/b', 'linux')).toBe('/A/b')
    expect(caseKey('C:\\A', 'win32')).toBe('c:\\a')
    expect(normPathForCompare('C:\\A\\B\\', 'win32')).toBe('c:/a/b')
    expect(platformLabel('win32')).toBe('Windows')
    expect(platformLabel('linux')).toBe('Linux')
    expect(isWindows('linux')).toBe(false)
  })
  it('Oberflaeche: Vergleich nach Pfad-Stil (Windows-Pfade auch unter Linux ohne Gross/Klein)', () => {
    expect(pathStyleKey('C:\\P\\Alpha\\')).toBe('c:\\p\\alpha')
    expect(pathStyleKey('/home/u/Alpha/')).toBe('/home/u/Alpha')
  })
})

describe('Systemprompt je Plattform', () => {
  it('Windows bleibt woertlich "(Windows)", Linux nennt Plattform und Shell', () => {
    expect(platformNote('win32')).toBe('Windows')
    expect(buildSystemPrompt('C:\\p', 'npm test', '', '', { platform: 'win32' })).toContain('im Projekt C:\\p (Windows).')
    const lin = buildSystemPrompt('/home/u/p', 'make', '', '', { platform: 'linux' })
    expect(lin).toContain('im Projekt /home/u/p (Linux; run_command nutzt bash')
    expect(lin).not.toContain('(Windows)')
    expect(lin).not.toContain('{{platform}}')
  })
})

describe('Shell und Prozesse (Linux/macOS)', () => {
  it('posixShell: bash als Login-Shell, sonst /bin/sh', () => {
    const bash = posixShell((p) => p === '/usr/bin/bash')
    expect(bash.file).toBe('/usr/bin/bash')
    expect(bash.args('echo hi')).toEqual(['-lc', 'echo hi'])
    const sh = posixShell(() => false)
    expect(sh.file).toBe('/bin/sh')
    expect(sh.args('echo hi')).toEqual(['-c', 'echo hi'])
  })
  it('utf8Env setzt LANG nur, wenn keine Sprachumgebung da ist', () => {
    expect(utf8Env({ PATH: '/bin' }).LANG).toBe('C.UTF-8')
    expect(utf8Env({ LANG: 'de_DE.UTF-8' }).LANG).toBe('de_DE.UTF-8')
    expect(utf8Env({ LC_ALL: 'C' }).LANG).toBeUndefined()
  })
  it.skipIf(process.platform === 'win32')('Timeout beendet die ganze Prozessgruppe (auch Enkel, die die Pipe halten)', async () => {
    const t0 = Date.now()
    // Enkelprozess (sleep im Hintergrund + wait) haelt stdout offen: ohne Gruppen-Kill kaeme "close" erst nach 30 s
    const r = await runShell('sleep 30 & sleep 30; wait', tmpdir(), 1)
    expect(r.timedOut).toBe(true)
    expect(Date.now() - t0).toBeLessThan(8000)
  })
  it.skipIf(process.platform === 'win32')('bash-Syntax und UTF-8-Ausgabe', async () => {
    const r = await runShell('a=(eins zwei); echo "${a[1]} Grüße"', tmpdir(), 10)
    expect(r.code).toBe(0)
    expect(r.output.trim()).toBe('zwei Grüße')
  })
})

describe('Pruefbefehle und Hinweise je Plattform', () => {
  it('pytest: Windows python, Linux python3 bzw. Projekt-venv', async () => {
    const d = await mkdtemp(join(tmpdir(), 'forge-lp-'))
    expect(pytestCommand(d, true)).toBe('python -m pytest -q')
    expect(pytestCommand(d, false)).toBe('python3 -m pytest -q')
    await mkdir(join(d, '.venv', 'bin'), { recursive: true })
    await writeFile(join(d, '.venv', 'bin', 'python'), '')
    expect(pytestCommand(d, false)).toBe('.venv/bin/python -m pytest -q')
    expect(pytestCommand(d, true)).toBe('python -m pytest -q') // Windows unveraendert
  })
  it('Compiler fehlt: Hinweis passt zum System', () => {
    expect(missingCompilerHint('win32')).toContain('MinGW/MSYS2')
    expect(missingCompilerHint('linux')).toContain('build-essential')
    expect(missingCompilerHint('linux')).toContain('clang++')
  })
  it('python3/pip3 gelten wie python/pip als nur lesend', () => {
    expect(isReadOnlyCommand('python3 --version')).toBe(true)
    expect(isReadOnlyCommand('pip3 list')).toBe(true)
    expect(isReadOnlyCommand('python3 setup.py install')).toBe(false)
  })
  it('run_command-Beschreibung: Windows-Text unveraendert', async () => {
    fakePlatform('win32')
    // Modul frisch laden, damit die Beschreibung mit der vorgetaeuschten Plattform entsteht
    const { vi } = await import('vitest')
    vi.resetModules()
    const mod = await import('@core/tools/run_command')
    expect(mod.runCommandTool.description).toBe('Fuehrt einen Shell-Befehl im Projekt aus (cmd.exe unter Windows). Ausgabe gekuerzt.')
  })
})
