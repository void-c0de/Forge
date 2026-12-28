// Gegenpruefung Welle 15 Punkt 8 (Plattform-Neutralitaet), plattformunabhaengig (Linux-CI):
// - Windows: Node/libuv sucht ein Programm ohne Pfad ZUERST im Arbeitsordner des Kindprozesses. Befehle/Hooks/Hintergrund-Prozesse
//   (cmd.exe, cwd = Projektordner) und git-Checkpoints (git, cwd = Projektordner) starten deshalb nur mit vollem Pfad - eine
//   cmd.exe/git.exe in einem fremden Repo darf nie laufen. Das Update-Hilfsskript startet Stufe 2 mit vollem cmd-Pfad.
// - llama-swap.yaml: Alias-Liste auf derselben Einrueckung wie "aliases:" (gueltiges YAML) zaehlt.
// - "geschätzt"-Hinweis nennt den echten Rueckfallwert (DEFAULT_CONTEXT_WINDOW).
// Echter Windows-Beleg (untergeschobene cmd.exe/git.exe im Projekt): test/welle15-platform-win.test.ts (Windows-Action).
// Nur erfundene Testdaten, keine Netzanfragen, kein Modell.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'

const spawned = vi.hoisted(() => [] as { file: string; args: string[]; opts: Record<string, unknown> }[])
const execd = vi.hoisted(() => [] as { file: string; args: string[] }[])

vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>()
  const fakeChild = (): EventEmitter & { pid: number; exitCode: number | null; stdout: EventEmitter; stderr: EventEmitter } => {
    const stream = (): EventEmitter & { enc: boolean; setEncoding: () => void } => {
      const st = Object.assign(new EventEmitter(), { enc: false, setEncoding: () => { st.enc = true } })
      return st
    }
    const c = Object.assign(new EventEmitter(), { pid: 4711, exitCode: null as number | null, stdout: stream(), stderr: stream() })
    setTimeout(() => {
      c.exitCode = 0
      c.stdout.emit('data', c.stdout.enc ? 'erfundene Ausgabe\n' : Buffer.from('erfundene Ausgabe\n'))
      c.emit('close', 0)
    }, 5)
    return c
  }
  return {
    ...real,
    spawn: (file: string, args: string[], opts: Record<string, unknown>) => {
      spawned.push({ file, args, opts })
      return fakeChild()
    },
    execFile: (file: string, args: string[], _opts: unknown, cb: (e: Error | null, out: string, err: string) => void) => {
      execd.push({ file, args })
      setTimeout(() => cb(null, 'git version 2.99.0.erfunden\n', ''), 1)
      return fakeChild()
    }
  }
})

import { windowsCmdExe } from '../src/core/platform'
import { runShell } from '../src/core/tools/run_command'
import { BackgroundRegistry } from '../src/core/tools/background'
import { git, gitExecutable } from '../src/core/git/checkpoint'
import { windowsReplaceCommand, windowsReplaceScript } from '../src/main/updater'
import { parseYamlModels, pickAvailableModel } from '../src/main/models'
import { windowSourceHint } from '../src/renderer/src/lib/ctxsource'
import { DEFAULT_CONTEXT_WINDOW } from '../src/core/types'

const realPlatform = process.platform
const asPlatform = (p: string): void => { Object.defineProperty(process, 'platform', { value: p, configurable: true }) }

afterEach(() => {
  asPlatform(realPlatform)
  vi.unstubAllEnvs()
  spawned.length = 0
  execd.length = 0
})

describe('Windows: cmd.exe nie aus dem Projektordner', () => {
  it('windowsCmdExe: System32 aus SystemRoot/windir, sonst absoluter ComSpec, sonst nur der Name', () => {
    expect(windowsCmdExe({ SystemRoot: 'C:\\WINDOWS' })).toBe('C:\\WINDOWS\\System32\\cmd.exe')
    expect(windowsCmdExe({ windir: 'D:\\Win\\' })).toBe('D:\\Win\\System32\\cmd.exe')
    expect(windowsCmdExe({ ComSpec: 'C:\\WINDOWS\\system32\\cmd.exe' })).toBe('C:\\WINDOWS\\system32\\cmd.exe')
    expect(windowsCmdExe({ ComSpec: 'cmd.exe' })).toBe('cmd.exe') // relativer ComSpec zaehlt nicht
    expect(windowsCmdExe({})).toBe('cmd.exe')
  })

  it('runShell (Befehle, Pruefbefehl, Hooks) startet cmd.exe mit vollem Pfad, cwd bleibt der Projektordner', async () => {
    asPlatform('win32')
    vi.stubEnv('SystemRoot', 'C:\\WINDOWS')
    const r = await runShell('echo erfunden', 'C:\\Projekte\\Fremdes Repo', 5)
    expect(r.code).toBe(0)
    expect(spawned).toHaveLength(1)
    expect(spawned[0].file).toBe('C:\\WINDOWS\\System32\\cmd.exe')
    expect(spawned[0].args).toEqual(['/d', '/s', '/c', '"echo erfunden"'])
    expect(spawned[0].opts.cwd).toBe('C:\\Projekte\\Fremdes Repo')
  })

  it('Hintergrund-Prozesse (run_background) ebenso', () => {
    vi.stubEnv('SystemRoot', 'C:\\WINDOWS')
    const reg = new BackgroundRegistry({ platform: 'win32' })
    reg.start('npm run dev', 'C:\\Projekte\\Fremdes Repo')
    expect(spawned[0].file).toBe('C:\\WINDOWS\\System32\\cmd.exe')
    expect(spawned[0].opts.cwd).toBe('C:\\Projekte\\Fremdes Repo')
    reg.dispose()
  })
})

describe('Windows: git fuer Checkpoints nur aus absoluten PATH-Eintraegen', () => {
  const files = new Set(['C:\\Projekte\\Fremdes Repo\\git.exe', '.\\git.exe', 'tools\\git.exe', 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Leer\\git.exe'])
  const exists = (p: string): boolean => files.has(p)

  it('relative Eintraege (".", leer, "tools") zaehlen nicht; Anfuehrungszeichen und Path/PATH-Schreibweise egal', () => {
    const env = { Path: ';.;tools;"C:\\Program Files\\Git\\cmd";C:\\Leer' }
    expect(gitExecutable('win32', env, exists)).toBe('C:\\Program Files\\Git\\cmd\\git.exe')
    expect(gitExecutable('win32', { PATH: 'C:\\Nirgends;.;tools' }, exists)).toBeNull()
    expect(gitExecutable('win32', {}, exists)).toBeNull()
  })

  it('wie libuv: im selben Ordner erst git.com, dann git.exe; erster Ordner gewinnt; UNC-Pfade erlaubt', () => {
    const f2 = new Set(['C:\\A\\git.exe', 'C:\\A\\git.com', 'C:\\B\\git.exe', '\\\\server\\tools\\git.exe'])
    expect(gitExecutable('win32', { PATH: 'C:\\A;C:\\B' }, (p) => f2.has(p))).toBe('C:\\A\\git.com')
    expect(gitExecutable('win32', { PATH: 'C:\\B;C:\\A' }, (p) => f2.has(p))).toBe('C:\\B\\git.exe')
    expect(gitExecutable('win32', { PATH: '\\\\server\\tools' }, (p) => f2.has(p))).toBe('\\\\server\\tools\\git.exe')
  })

  it('Linux/macOS: "git" (execvp durchsucht den Arbeitsordner nicht)', () => {
    expect(gitExecutable('linux', { PATH: '.' }, () => true)).toBe('git')
    expect(gitExecutable('darwin', {}, () => false)).toBe('git')
  })

  it('git() unter Windows ohne git in PATH: Code -1, es wird nichts gestartet (auch keine git.exe im Projekt)', async () => {
    asPlatform('win32')
    vi.stubEnv('PATH', 'C:\\Gibt-es-nicht-erfunden')
    const r = await git('C:\\Projekte\\Fremdes Repo', ['rev-parse', '--show-toplevel'])
    expect(r.code).toBe(-1)
    expect(execd).toHaveLength(0)
  })

  it('git() unter Linux: "git", ohne Programme aus der Git-Einstellung des Ordners', async () => {
    const r = await git('/tmp/erfunden-projekt', ['--version'])
    expect(r.code).toBe(0)
    expect(execd[0]).toEqual({ file: 'git', args: ['-c', 'core.fsmonitor=false', '--version'] })
  })
})

describe('Update-Hilfsskript: Stufe 2 ueber cmd.exe mit vollem Pfad', () => {
  it('kein cmd.exe ohne Pfad (cmd sucht zuerst im Ordner der Forge.exe); FORGE_SYS steht vor Stufe 1', () => {
    const s = windowsReplaceScript()
    expect(s).toContain('start "" /b "%FORGE_SYS%\\cmd.exe" /d /v:off /s /c ""%%FORGE_UPD_SCRIPT%%""')
    expect(s).not.toMatch(/(^|[\s/])cmd\.exe\b(?!")/im) // jedes cmd.exe steht in "...\cmd.exe"
    expect(s.indexOf('set "FORGE_SYS=%SystemRoot%\\System32"')).toBeLessThan(s.indexOf('start "" /b'))
    expect(s.indexOf('if not defined SystemRoot')).toBeLessThan(s.indexOf('set "FORGE_SYS='))
    expect(s.indexOf('set "FORGE_SYS=')).toBeLessThan(s.indexOf('if "%FORGE_UPD_STAGE%"=="2" goto stufe2'))
    expect(s).not.toMatch(/[^\x00-\x7f]/)
  })

  it('Stufe 1: nur ein absoluter ComSpec zaehlt, sonst System32', () => {
    expect(windowsReplaceCommand('x.cmd', { ComSpec: 'cmd.exe', SystemRoot: 'C:\\WINDOWS' }).cmd).toBe('C:\\WINDOWS\\System32\\cmd.exe')
    expect(windowsReplaceCommand('x.cmd', { ComSpec: 'C:\\WINDOWS\\system32\\cmd.exe' }).cmd).toBe('C:\\WINDOWS\\system32\\cmd.exe')
  })
})

describe('llama-swap.yaml: Aliase', () => {
  it('Liste auf derselben Einrueckung wie "aliases:" (gueltiges YAML) zaehlt; folgende Schluessel beenden die Liste', () => {
    const y = [
      'models:',
      '  "qwen-erfunden":',
      '    name: "Qwen erfunden"',
      '    aliases:',
      '    - "gpt-erfunden"',
      '    - klein-erfunden',
      '    env:',
      '    - "CUDA_VISIBLE_DEVICES=0"',
      '    cmd: |',
      '      llama-server --port ${PORT}',
      '      - kein-alias',
      '  "zweites-erfunden":',
      '    aliases:',
      '      - "zwei-alias"',
      ''
    ].join('\n')
    const m = parseYamlModels(y)
    expect([...m.aliases.entries()]).toEqual([['gpt-erfunden', 'qwen-erfunden'], ['klein-erfunden', 'qwen-erfunden'], ['zwei-alias', 'zweites-erfunden']])
    expect(m.names.get('qwen-erfunden')).toBe('Qwen erfunden')
    // Alias -> keine Rueckfall-Wahl eines anderen Modells (llama-swap nimmt den Alias an)
    const models = [{ id: 'zweites-erfunden', loaded: true }, { id: 'qwen-erfunden' }]
    expect(pickAvailableModel('gpt-erfunden', models, m)).toEqual({ id: 'gpt-erfunden' })
  })
})

describe('Kontextfenster "geschätzt"', () => {
  it('Hinweis nennt den echten Rueckfallwert', () => {
    expect(windowSourceHint('estimated')).toContain(`${DEFAULT_CONTEXT_WINDOW.toLocaleString('de-DE')} Token`)
  })
})
