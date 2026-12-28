// Welle 18 Paket A: „Im eigenen Editor öffnen“ ohne Shell-Injection (src/main/editor.ts) und der IPC-Kanal dazu
// (src/main/chat-comfort.ts, Electron und spawn sind Attrappen). Windows-Aufloesung mit erfundenem Dateisystem; nur erfundene Daten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...a: unknown[]) => unknown>(),
  opened: [] as string[],
  shown: [] as string[],
  spawned: [] as { program: string; args: string[]; opts: Record<string, unknown> }[],
  spawnFails: false,
  cwd: '',
  dataDir: '',
  editorCommand: 'code' as string | undefined
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => h.handlers.set(ch, fn) },
  shell: {
    openPath: async (p: string) => { h.opened.push(p); return '' },
    showItemInFolder: (p: string) => { h.shown.push(p) }
  }
}))
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  spawn: (program: string, args: string[], opts: Record<string, unknown>) => {
    h.spawned.push({ program, args, opts })
    const child = new EventEmitter() as EventEmitter & { unref(): void }
    child.unref = () => undefined
    setTimeout(() => (h.spawnFails ? child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })) : child.emit('spawn')), 1)
    return child
  }
}))
vi.mock('../src/main/sessions', () => ({ workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', getSession: () => ({ id: 's1', cwd: h.cwd, messages: [] }) }))
vi.mock('../src/main/settings', () => ({
  loadSettings: () => ({ ui: { editorCommand: h.editorCommand } }),
  dataDir: () => h.dataDir
}))

import {
  tokenizeCommand, substitutePlaceholders, hasPlaceholders, resolveProgram, planEditorLaunch, launchEditor, isRunnableFile, editorChildEnv,
  isVsCodeLike, type EditorEnv
} from '../src/main/editor'
import { registerChatComfortIpc } from '../src/main/chat-comfort'
import { IPC } from '../src/core/ipc-channels'
import { ALLOWED_CALLS } from '../src/main/remote'
import { PER_OS_FIELDS, localizeSettings, delocalizeSettings } from '../src/core/paths/map'
import { DEFAULT_SETTINGS } from '../src/core/types'

/** Erfundenes Dateisystem: Menge vorhandener (ausfuehrbarer) Dateien. */
const fakeEnv = (platform: string, files: string[], env: Record<string, string>): EditorEnv => ({ platform, env, isFile: (p) => files.includes(p) })

describe('Befehl zerlegen und Platzhalter', () => {
  it('zerlegt ohne Shell: Anfuehrungszeichen halten Pfade zusammen, Backslashes bleiben', () => {
    expect(tokenizeCommand('code')).toEqual(['code'])
    expect(tokenizeCommand('  code   --reuse-window  ')).toEqual(['code', '--reuse-window'])
    expect(tokenizeCommand('"C:\\Program Files\\Notepad++\\notepad++.exe" -n{zeile} {datei}')).toEqual(['C:\\Program Files\\Notepad++\\notepad++.exe', '-n{zeile}', '{datei}'])
    expect(tokenizeCommand("'/opt/mein editor/ed' {datei}")).toEqual(['/opt/mein editor/ed', '{datei}'])
    expect(tokenizeCommand('C:\\Users\\O\'Brien\\ed.exe')).toEqual(["C:\\Users\\O'Brien\\ed.exe"]) // Apostroph mitten im Wort
    expect(tokenizeCommand('ed ""')).toEqual(['ed', ''])
    expect(tokenizeCommand('')).toEqual([])
  })

  it('Platzhalter werden reiner Text - Sonderzeichen im Dateinamen bleiben unveraendert in EINEM Argument', () => {
    const file = '/home/erfunden/projekt/a; rm -rf ~ $(boese) `x` & "y".ts'
    expect(substitutePlaceholders('{datei}', { file, line: 7, dir: '/home/erfunden/projekt' })).toBe(file)
    expect(substitutePlaceholders('-n{zeile}', { file, line: 7, dir: '/p' })).toBe('-n7')
    expect(substitutePlaceholders('{FILE}:{Line}', { file: '/p/x.ts', dir: '/p' })).toBe('/p/x.ts:1') // ohne Zeile: 1
    expect(substitutePlaceholders('--folder={ordner}', { file: '/p/x.ts', dir: '/p' })).toBe('--folder=/p')
    expect(hasPlaceholders(['-n{zeile}', '{datei}'])).toEqual({ file: true, any: true })
    expect(hasPlaceholders(['--wait'])).toEqual({ file: false, any: false })
  })
})

describe('Programm aufloesen (eigene PATH-Suche, nie relativ zum Projekt)', () => {
  it('Linux: PATH, bekannte Orte (Snap/Flatpak), relativer Pfad abgelehnt', () => {
    const e = fakeEnv('linux', ['/usr/local/bin/code', '/snap/bin/code'], { PATH: '/usr/local/bin:/usr/bin:relativ:' })
    expect(resolveProgram('code', e)).toEqual({ ok: true, path: '/usr/local/bin/code' })
    expect(resolveProgram('code', fakeEnv('linux', ['/snap/bin/code'], { PATH: '/usr/bin' }))).toEqual({ ok: true, path: '/snap/bin/code' })
    expect(resolveProgram('gedit', fakeEnv('linux', [], { PATH: '/usr/bin' }))).toEqual({ ok: false, reason: 'not-found' })
    expect(resolveProgram('./ed', e)).toMatchObject({ ok: false, reason: 'relative' })
    expect(resolveProgram('/opt/ed/ed', fakeEnv('linux', ['/opt/ed/ed'], {}))).toEqual({ ok: true, path: '/opt/ed/ed' })
    // leerer PATH-Eintrag (= aktueller Ordner) wird nie durchsucht
    expect(resolveProgram('ed', fakeEnv('linux', ['ed', '/ed'], { PATH: ':relativ' }))).toEqual({ ok: false, reason: 'not-found' })
  })

  it('Windows: .exe vor .cmd; VS Code bin\\code.cmd -> Code.exe; fremde .cmd nicht startbar; bekannte Installationsorte', () => {
    const vs = 'C:\\Users\\erfunden\\AppData\\Local\\Programs\\Microsoft VS Code'
    const e = fakeEnv('win32', [`${vs}\\bin\\code.cmd`, `${vs}\\Code.exe`], { Path: `C:\\Windows\\System32;"${vs}\\bin"` })
    expect(resolveProgram('code', e)).toEqual({ ok: true, path: `${vs}\\Code.exe` })
    expect(resolveProgram('tool', fakeEnv('win32', ['C:\\Tools\\tool.cmd'], { Path: 'C:\\Tools' }))).toEqual({ ok: false, reason: 'script', path: 'C:\\Tools\\tool.cmd' })
    expect(resolveProgram('tool', fakeEnv('win32', ['C:\\Tools\\tool.cmd', 'C:\\Other\\tool.exe'], { Path: 'C:\\Tools;C:\\Other' }))).toEqual({ ok: true, path: 'C:\\Other\\tool.exe' })
    expect(resolveProgram('C:\\Program Files\\Notepad++\\notepad++', fakeEnv('win32', ['C:\\Program Files\\Notepad++\\notepad++.exe'], {}))).toEqual({ ok: true, path: 'C:\\Program Files\\Notepad++\\notepad++.exe' })
    expect(resolveProgram('C:\\x\\start.bat', fakeEnv('win32', ['C:\\x\\start.bat'], {}))).toMatchObject({ ok: false, reason: 'script' })
    expect(resolveProgram('code', fakeEnv('win32', [`${vs}\\Code.exe`], { Path: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\erfunden\\AppData\\Local' }))).toEqual({ ok: true, path: `${vs}\\Code.exe` })
    expect(resolveProgram('ed', fakeEnv('win32', ['ed.exe'], { Path: '' }))).toEqual({ ok: false, reason: 'not-found' }) // Arbeitsordner nie
  })

  it('Plan: VS Code springt mit --goto zur Zeile, andere Editoren bekommen die Datei hinten an; Platzhalter nach Wunsch', () => {
    const e = fakeEnv('linux', ['/usr/bin/code', '/usr/bin/gedit'], { PATH: '/usr/bin' })
    const file = '/home/erfunden/projekt/src/x.ts'
    expect(planEditorLaunch({ command: 'code', file, line: 42, cwd: '/home/erfunden/projekt' }, e)).toEqual({ kind: 'spawn', program: '/usr/bin/code', args: ['--goto', `${file}:42`], cwd: '/home/erfunden/projekt', label: 'code' })
    expect(planEditorLaunch({ command: 'code -r', file, cwd: '/p' }, e)).toMatchObject({ args: ['-r', file] })
    expect(planEditorLaunch({ command: 'gedit', file, line: 3, cwd: '/p' }, e)).toMatchObject({ program: '/usr/bin/gedit', args: [file] })
    expect(planEditorLaunch({ command: 'gedit +{zeile} {datei}', file, line: 3, cwd: '/p' }, e)).toMatchObject({ args: ['+3', file] })
    expect(planEditorLaunch({ command: '', file, cwd: '/p' }, e)).toMatchObject({ kind: 'system' })
    const miss = planEditorLaunch({ command: 'subl', file, cwd: '/p' }, e)
    expect(miss.kind).toBe('system')
    expect(miss.kind === 'system' && miss.reason).toContain('Editor „subl“ nicht gefunden')
    expect(isVsCodeLike('C:\\VS\\Code.exe')).toBe(true)
    expect(isVsCodeLike('/usr/bin/gedit')).toBe(false)
  })

  it('Rueckfall nie fuer Programme/Skripte (wuerden ausgefuehrt); ELECTRON_RUN_AS_NODE faellt aus der Umgebung', () => {
    for (const f of ['run.bat', 'x.cmd', 'a.ps1', 'b.vbs', 'c.js', 'd.lnk', 'e.exe', 'f.sh', 'g.desktop', 'h.AppImage', 'C:\\x\\start.BAT']) expect(isRunnableFile(f), f).toBe(true)
    for (const f of ['a.ts', 'b.md', 'c.json', 'd.txt', 'e.cpp', 'f.py']) expect(isRunnableFile(f), f).toBe(false)
    expect(editorChildEnv({ PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', LEER: undefined })).toEqual({ PATH: '/usr/bin' })
  })

  it('launchEditor: ohne Shell, losgeloest; Startfehler wird gemeldet', async () => {
    const calls: unknown[] = []
    const mk = (fail: boolean) => (program: string, args: string[], opts: Record<string, unknown>) => {
      calls.push({ program, args, opts })
      const c = new EventEmitter() as EventEmitter & { unref(): void }
      c.unref = () => undefined
      setTimeout(() => (fail ? c.emit('error', Object.assign(new Error('x'), { code: 'EACCES' })) : c.emit('spawn')), 1)
      return c
    }
    const plan = { kind: 'spawn' as const, program: '/usr/bin/code', args: ['/p/a.ts'], cwd: '/p', label: 'code' }
    expect(await launchEditor(plan, mk(false) as never, {})).toEqual({ ok: true })
    expect(calls[0]).toMatchObject({ program: '/usr/bin/code', args: ['/p/a.ts'], opts: { shell: false, detached: true, stdio: 'ignore', cwd: '/p' } })
    const bad = await launchEditor(plan, mk(true) as never, {})
    expect(bad.ok).toBe(false)
    expect(bad.message).toContain('EACCES')
  })
})

describe('IPC file:openInEditor und Vorlagen (Electron-Attrappe)', () => {
  let oldPath: string | undefined
  let bin: string
  beforeEach(() => {
    h.handlers.clear(); h.opened.length = 0; h.shown.length = 0; h.spawned.length = 0; h.spawnFails = false; h.editorCommand = 'code'
    h.cwd = mkdtempSync(join(tmpdir(), 'forge-w18a-proj-'))
    h.dataDir = mkdtempSync(join(tmpdir(), 'forge-w18a-data-'))
    bin = mkdtempSync(join(tmpdir(), 'forge-w18a-bin-'))
    for (const n of ['code', 'myed']) { writeFileSync(join(bin, n), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, n), 0o755) }
    mkdirSync(join(h.cwd, 'src'), { recursive: true })
    writeFileSync(join(h.cwd, 'src', 'x.ts'), 'export const x = 1\n')
    oldPath = process.env['PATH']
    process.env['PATH'] = bin
    registerChatComfortIpc()
  })
  afterEach(() => { process.env['PATH'] = oldPath })
  // wie ipcMain.handle: auch ein sofortiger Fehler wird zur abgelehnten Antwort
  const call = async (ch: string, arg: unknown): Promise<unknown> => h.handlers.get(ch)!({}, arg)

  it.skipIf(process.platform === 'win32')('startet den Editor ohne Shell mit absolutem Pfad; Sonderzeichen bleiben ein Argument', async () => {
    const r = await call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: 'src/x.ts', line: 7 })
    expect(r).toEqual({ ok: true, via: 'editor' })
    expect(h.spawned[0]).toMatchObject({ program: join(bin, 'code'), args: ['--goto', `${join(h.cwd, 'src', 'x.ts')}:7`], opts: { shell: false, detached: true } })
    const odd = 'a; rm -rf ~ $(boese) `x` & y.ts'
    writeFileSync(join(h.cwd, odd), 'erfunden\n')
    h.editorCommand = 'myed -n{zeile} {datei}'
    await call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: odd })
    expect(h.spawned[1].args).toEqual(['-n1', join(h.cwd, odd)])
    expect(h.opened).toEqual([])
  })

  it('Pfad ausserhalb des Projekts bzw. fehlende Datei: Fehler, nichts gestartet', async () => {
    await expect(call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: '../../etc/passwd' })).rejects.toThrow(/außerhalb des Projekts/)
    await expect(call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: 'src/fehlt.ts' })).rejects.toThrow(/nicht gefunden/)
    expect(h.spawned).toEqual([])
    expect(h.opened).toEqual([])
  })

  it('Editor fehlt oder startet nicht: Standardprogramm mit Hinweis; Skripte nur im Ordner zeigen', async () => {
    h.editorCommand = 'subl'
    const r = await call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: 'src/x.ts' }) as { ok: boolean; via: string; message: string }
    expect(r.via).toBe('system')
    expect(r.message).toContain('nicht gefunden')
    expect(h.opened).toEqual([join(h.cwd, 'src', 'x.ts')])
    // Skript: nie mit dem Standardprogramm (wuerde ausgefuehrt)
    writeFileSync(join(h.cwd, 'start.sh'), 'echo erfunden\n')
    const s = await call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: 'start.sh' }) as { ok: boolean; via: string; message: string }
    expect(s).toMatchObject({ ok: false, via: 'none' })
    expect(s.message).toContain('Skripte')
    expect(h.shown).toEqual([join(h.cwd, 'start.sh')])
    expect(h.opened).toHaveLength(1)
    // Startfehler (z. B. kaputtes Programm) -> ebenfalls Standardprogramm
    if (process.platform !== 'win32') {
      h.editorCommand = 'code'
      h.spawnFails = true
      const f = await call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: 'src/x.ts' }) as { via: string; message: string }
      expect(f.via).toBe('system')
      expect(f.message).toContain('startet nicht')
    }
  })

  it('leerer Editor-Befehl = Standardprogramm ohne Meldung-als-Fehler', async () => {
    h.editorCommand = ''
    const r = await call(IPC.FILE_OPEN_IN_EDITOR, { sessionId: 's1', path: 'src/x.ts' }) as { ok: boolean; via: string }
    expect(r).toMatchObject({ ok: true, via: 'system' })
    expect(h.spawned).toEqual([])
  })

  it('Vorlagen ueber IPC: speichern (ids, Zeitstempel), lesen, Datei im Datenordner; Unsinn mit deutscher Meldung', async () => {
    const saved = await call(IPC.TEMPLATES_SAVE, { templates: [{ name: ' Code prüfen ', text: 'Prüfe {datei}.' }, { name: 'Tests', text: 'Schreibe Tests für {thema}.' }] }) as { id: string; name: string }[]
    expect(saved.map((t) => t.name)).toEqual(['Code prüfen', 'Tests'])
    expect(saved[0].id).toMatch(/^[\w-]+$/)
    expect(await call(IPC.TEMPLATES_LIST, undefined)).toEqual(saved)
    const file = JSON.parse(readFileSync(join(h.dataDir, 'templates.json'), 'utf8')) as { version: number; templates: unknown[] }
    expect(file.version).toBe(1)
    expect(file.templates).toHaveLength(2)
    await expect(call(IPC.TEMPLATES_SAVE, { templates: [{ name: '', text: 'x' }] })).rejects.toThrow(/Namen/)
    await expect(call(IPC.TEMPLATES_SAVE, { templates: 'kaputt' })).rejects.toThrow()
  })

  it('beide Kanaele sind NICHT ueber den Fernzugriff erreichbar (Editor startet ein Programm am PC)', () => {
    for (const ch of [IPC.FILE_OPEN_IN_EDITOR, IPC.TEMPLATES_LIST, IPC.TEMPLATES_SAVE]) expect(ALLOWED_CALLS.has(ch), ch).toBe(false)
    expect(existsSync(join(h.dataDir, 'templates.json'))).toBe(false) // nichts ungefragt angelegt
  })
})

describe('Editor-Befehl je System (gemeinsamer Datenordner Windows/Linux)', () => {
  it('Linux speichert den eigenen Editor unter perOs, der Windows-Wert bleibt; Windows-Pfad gilt unter Linux nicht', () => {
    expect(PER_OS_FIELDS).toContain('ui.editorCommand')
    const raw = structuredClone(DEFAULT_SETTINGS)
    raw.ui.editorCommand = 'C:\\Program Files\\Notepad++\\notepad++.exe'
    const linux = localizeSettings(raw, 'linux')
    expect(linux.ui.editorCommand).toBe('') // Windows-Pfad -> unter Linux Standardprogramm
    linux.ui.editorCommand = 'gedit +{zeile} {datei}'
    const saved = delocalizeSettings(linux, raw, 'linux')
    expect(saved.ui.editorCommand).toBe('C:\\Program Files\\Notepad++\\notepad++.exe')
    expect(saved.data.perOs['linux']?.['ui.editorCommand']).toBe('gedit +{zeile} {datei}')
    expect(localizeSettings(saved, 'linux').ui.editorCommand).toBe('gedit +{zeile} {datei}')
    expect(localizeSettings(saved, 'win32').ui.editorCommand).toBe('C:\\Program Files\\Notepad++\\notepad++.exe')
    // Standard "code" gilt auf beiden Systemen
    expect(localizeSettings(structuredClone(DEFAULT_SETTINGS), 'linux').ui.editorCommand).toBe('code')
  })
})
