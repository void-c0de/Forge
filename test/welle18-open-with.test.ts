// Welle 18 (Paket D, eigene Idee 15): "Mit Forge oeffnen".
// Windows: Registry-Befehle mit gemocktem execFile (reg.exe aus System32, ohne Shell, genaue Argumente), Anfuehrungszeichen
// geprueft mit den echten Windows-Regeln (CommandLineToArgvW) auf dem Weg Node -> reg.exe und Explorer -> Forge.exe.
// Linux: Dateien fuer Nautilus/Dolphin/Nemo in einem Temp-Ordner, Exec-Zeilen nach freedesktop-Regeln und mit einer echten
// Shell geprueft, das Nautilus-Skript wirklich ausgefuehrt (gegen ein erfundenes Forge, das nur seine Argumente aufschreibt).
// Nur erfundene Pfade mit Leerzeichen, Umlauten und Sonderzeichen.
import { describe, it, expect, afterAll } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyLinuxOpenWith, applyWinOpenWith, desktopExecArg, detectFileManagers, launchTarget, linuxEntryFiles, LINUX_MARKER, OPEN_WITH_LABEL,
  openWithMessage, removeOldWinMenus, shellQuote, winMenuCommand, winMenuIcon, winMenuKeys, winQuoteArg, xdgDataHome, type LaunchTarget
} from '../src/main/open-with'
import { folderFromArgv, OPEN_FOLDER_FLAG } from '../src/main/launch-args'
import type { ExecFileLike } from '../src/main/gpu-win'

// ---------------------------------------------------------------------------
// Windows-Befehlszeile: Regeln von CommandLineToArgvW bzw. der C-Laufzeit (argv) - unabhaengig vom Code unter Test
// ---------------------------------------------------------------------------
function parseWinCmdLine(s: string): string[] {
  const args: string[] = []
  let i = 0
  // Programm (argv[0]): in Anfuehrungszeichen bis zum naechsten ", sonst bis zum Leerzeichen - ohne Backslash-Regeln
  if (s[0] === '"') {
    const end = s.indexOf('"', 1)
    args.push(s.slice(1, end < 0 ? s.length : end))
    i = end < 0 ? s.length : end + 1
  } else {
    while (i < s.length && s[i] !== ' ' && s[i] !== '\t') i++
    args.push(s.slice(0, i))
  }
  let cur = ''
  let inQ = false
  let has = false
  while (i < s.length) {
    const c = s[i]!
    if (c === '\\') {
      let n = 0
      while (s[i] === '\\') { n++; i++ }
      if (s[i] === '"') {
        cur += '\\'.repeat(Math.floor(n / 2))
        if (n % 2 === 1) { cur += '"'; i++ } // 2n+1 Backslashes + " = n Backslashes + Anfuehrungszeichen
        has = true
      } else {
        cur += '\\'.repeat(n)
        has = true
      }
      continue
    }
    if (c === '"') {
      if (inQ && s[i + 1] === '"') { cur += '"'; i += 2; continue }
      inQ = !inQ
      has = true
      i++
      continue
    }
    if ((c === ' ' || c === '\t') && !inQ) {
      if (has) { args.push(cur); cur = ''; has = false }
      i++
      continue
    }
    cur += c
    has = true
    i++
  }
  if (has) args.push(cur)
  return args
}

/** So setzt Node (libuv quote_cmd_arg) ein Argument fuer execFile unter Windows zusammen - rueckwaerts wie im Original. */
function libuvQuote(src: string): string {
  if (!src) return '""'
  if (!/[ \t"]/.test(src)) return src
  if (!/["\\]/.test(src)) return `"${src}"`
  const out: string[] = []
  let quoteHit = true
  for (let i = src.length; i > 0; --i) {
    const c = src[i - 1]!
    out.push(c)
    if (quoteHit && c === '\\') out.push('\\')
    else if (c === '"') { quoteHit = true; out.push('\\') }
    else quoteHit = false
  }
  return '"' + out.reverse().join('') + '"'
}

const EXE = 'C:\\Users\\Jürgen Müller\\Apps (alt) & neu\\Forge.exe'
const T: LaunchTarget = { exe: EXE, args: [] }

describe('Windows: Befehl im Kontextmenue', () => {
  it('Programm in Anfuehrungszeichen, Ordner zuletzt in Anfuehrungszeichen', () => {
    expect(winMenuCommand(T)).toBe(`"${EXE}" --forge-open-folder "%V"`)
    expect(winMenuIcon(T)).toBe(`"${EXE}",0`)
    expect(winMenuKeys()).toEqual([
      'HKCU\\Software\\Classes\\Directory\\shell\\app.forge.desktop',
      'HKCU\\Software\\Classes\\Directory\\Background\\shell\\app.forge.desktop'
    ])
  })
  it('Explorer -> Forge.exe: Ordner mit Leerzeichen, Umlauten, & und Klammern kommt als ein Argument an', () => {
    for (const dir of ['C:\\Users\\Jürgen Müller\\Projekte\\A & B (2)', 'D:\\Ä Ö Ü ß\\x', '\\\\nas\\Freigabe\\Team Ordner']) {
      const argv = parseWinCmdLine(winMenuCommand(T).replace('%V', dir))
      expect(argv).toEqual([EXE, OPEN_FOLDER_FLAG, dir])
      expect(folderFromArgv(argv, undefined, 'win32')).toBe(dir)
    }
  })
  it('Laufwerk C:\\ (Hintergrund-Klick in der Wurzel): \\" wird zum Anfuehrungszeichen - Forge repariert es', () => {
    const argv = parseWinCmdLine(winMenuCommand(T).replace('%V', 'C:\\'))
    expect(argv).toEqual([EXE, OPEN_FOLDER_FLAG, 'C:"'])
    expect(folderFromArgv(argv, undefined, 'win32')).toBe('C:\\')
  })
  it('Node -> reg.exe: der Befehl mit Anfuehrungszeichen kommt unveraendert in reg.exe an', () => {
    const args = ['add', `${winMenuKeys()[0]}\\command`, '/ve', '/t', 'REG_SZ', '/d', winMenuCommand(T), '/f']
    const line = ['C:\\Windows\\System32\\reg.exe', ...args.map(libuvQuote)].join(' ')
    expect(parseWinCmdLine(line).slice(1)).toEqual(args)
    const icon = ['add', winMenuKeys()[0]!, '/v', 'Icon', '/t', 'REG_SZ', '/d', winMenuIcon(T), '/f']
    expect(parseWinCmdLine(['reg.exe', ...icon.map(libuvQuote)].join(' ')).slice(1)).toEqual(icon)
  })
  it('weitere Argumente werden nach denselben Regeln geschuetzt', () => {
    for (const a of ['einfach', 'mit Leerzeichen', 'end\\', 'a"b', 'C:\\pfad mit\\', '']) {
      expect(winQuoteArg(a)).toBe(libuvQuote(a))
      expect(parseWinCmdLine(`x.exe ${winQuoteArg(a)}`)).toEqual(['x.exe', a])
    }
    const cmd = winMenuCommand({ exe: EXE, args: ['--flag mit leer', 'end\\'] })
    expect(parseWinCmdLine(cmd.replace('%V', 'E:\\Ziel'))).toEqual([EXE, '--flag mit leer', 'end\\', OPEN_FOLDER_FLAG, 'E:\\Ziel'])
  })
})

interface Call { file: string; args: string[]; opts: { windowsHide: boolean; timeout: number } }
/** Attrappe fuer reg.exe: Registry als Map (Schluessel -> Werte). */
function fakeReg(o: { failAdd?: boolean; garble?: boolean; throws?: boolean } = {}) {
  const calls: Call[] = []
  const reg = new Map<string, Map<string, string>>()
  const exec: ExecFileLike = (file, args, opts, cb) => {
    if (o.throws) throw new Error('spawn kaputt')
    calls.push({ file, args, opts })
    const [verb, key] = args as [string, string]
    const name = args.includes('/ve') ? '' : args[args.indexOf('/v') + 1] ?? ''
    if (verb === 'query') {
      const k = reg.get(key)
      // Elternschluessel: reg.exe listet die Unterschluessel mit vollem Namen auf
      const kinder = new Set([...reg.keys()].filter((n) => n.startsWith(key + '\\')).map((n) => n.slice(key.length + 1).split('\\')[0]))
      if (!k && kinder.size && !args.includes('/ve')) return cb(null, '\r\n' + [...kinder].map((n) => `${key.replace('HKCU', 'HKEY_CURRENT_USER')}\\${n}\r\n`).join(''), '')
      if (!k || (args.includes('/ve') && !k.has(''))) return cb(new Error('ERROR: The system was unable to find the specified registry key or value.'), '', '')
      const lines = [...k.entries()].map(([n, v]) => `    ${n || '(Standard)'}    REG_SZ    ${o.garble ? v.replace(/[^\x20-\x7e]/g, '\ufffd') : v}`)
      return cb(null, `\r\n${key}\r\n${lines.join('\r\n')}\r\n\r\n`, '')
    }
    if (verb === 'add') {
      if (o.failAdd) return cb(new Error('Zugriff verweigert'), '', '')
      const k = reg.get(key) ?? new Map<string, string>()
      k.set(name, args[args.indexOf('/d') + 1]!)
      reg.set(key, k)
      return cb(null, 'The operation completed successfully.', '')
    }
    if (verb === 'delete') {
      for (const k of [...reg.keys()]) if (k === key || k.startsWith(key + '\\')) reg.delete(k)
      return cb(null, '', '')
    }
    cb(new Error('unbekannt'), '', '')
  }
  return { exec, calls, reg }
}
const env = { SystemRoot: 'C:\\Windows' }

describe('Windows: eintragen und entfernen (execFile gemockt)', () => {
  it('schreibt beide Schluessel mit reg.exe aus System32 - ohne Shell, genaue Argumente', async () => {
    const r = fakeReg()
    expect(await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })).toBe('written')
    expect(r.calls.every((c) => c.file === 'C:\\Windows\\System32\\reg.exe' && c.opts.windowsHide)).toBe(true)
    const adds = r.calls.filter((c) => c.args[0] === 'add').map((c) => c.args)
    expect(adds).toEqual(winMenuKeys().flatMap((k) => [
      ['add', k, '/ve', '/t', 'REG_SZ', '/d', OPEN_WITH_LABEL, '/f'],
      ['add', k, '/v', 'Icon', '/t', 'REG_SZ', '/d', `"${EXE}",0`, '/f'],
      ['add', `${k}\\command`, '/ve', '/t', 'REG_SZ', '/d', `"${EXE}" --forge-open-folder "%V"`, '/f']
    ]))
    expect(OPEN_WITH_LABEL).toBe('Mit Forge öffnen')
  })
  it('stimmt schon (auch wenn reg.exe Umlaute als Ersatzzeichen ausgibt): nichts schreiben', async () => {
    const r = fakeReg({ garble: true })
    await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })
    r.calls.length = 0
    expect(await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })).toBe('unchanged')
    expect(r.calls.some((c) => c.args[0] === 'add')).toBe(false)
  })
  it('Forge.exe verschoben: Befehl wird neu geschrieben', async () => {
    const r = fakeReg()
    await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })
    const moved: LaunchTarget = { exe: 'E:\\Tools\\Forge.exe', args: [] }
    expect(await applyWinOpenWith({ enabled: true, target: moved, exec: r.exec, env })).toBe('written')
    expect(r.reg.get(`${winMenuKeys()[1]}\\command`)?.get('')).toBe('"E:\\Tools\\Forge.exe" --forge-open-folder "%V"')
  })
  it('ausschalten entfernt nur Forges Schluessel; danach "absent"', async () => {
    const r = fakeReg()
    r.reg.set('HKCU\\Software\\Classes\\Directory\\shell\\fremd', new Map([['', 'Fremdes Programm']]))
    await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })
    r.calls.length = 0
    expect(await applyWinOpenWith({ enabled: false, target: T, exec: r.exec, env })).toBe('removed')
    expect(r.calls.filter((c) => c.args[0] === 'delete').map((c) => c.args)).toEqual(winMenuKeys().map((k) => ['delete', k, '/f']))
    expect([...r.reg.keys()]).toEqual(['HKCU\\Software\\Classes\\Directory\\shell\\fremd'])
    expect(await applyWinOpenWith({ enabled: false, target: null, exec: r.exec, env })).toBe('absent')
  })
  it('Fehler werden gemeldet, nie geworfen; ohne Ziel (Entwicklungsstart) kein Eintrag', async () => {
    expect(await applyWinOpenWith({ enabled: true, target: T, exec: fakeReg({ failAdd: true }).exec, env })).toBe('error')
    expect(await applyWinOpenWith({ enabled: true, target: T, exec: fakeReg({ throws: true }).exec, env })).toBe('error')
    const r = fakeReg()
    expect(await applyWinOpenWith({ enabled: true, target: null, exec: r.exec, env })).toBe('skipped')
    expect(r.calls).toHaveLength(0)
  })
  // Ein zweiter Eintrag unter anderem Schluessel verschwindet von selbst - erkannt an Forges Beschriftung UND Forges Startangabe.
  const [S, B] = ['HKCU\\Software\\Classes\\Directory\\shell', 'HKCU\\Software\\Classes\\Directory\\Background\\shell']
  const mitAltem = (r: ReturnType<typeof fakeReg>): string[] => {
    for (const root of [S, B]) {
      r.reg.set(`${root}\\erfunden`, new Map([['', OPEN_WITH_LABEL]]))
      r.reg.set(`${root}\\erfunden\\command`, new Map([['', `"${EXE}" --forge-open-folder "%V"`]]))
      r.reg.set(`${root}\\fremd`, new Map([['', OPEN_WITH_LABEL]]))
      r.reg.set(`${root}\\fremd\\command`, new Map([['', '"C:\\Fremd\\Forge.exe" "%V"']])) // gleiche Beschriftung, gehoert aber nicht uns
      r.reg.set(`${root}\\werkzeug`, new Map([['', 'Mein Ordner in Forge']]))
      r.reg.set(`${root}\\werkzeug\\command`, new Map([['', '"C:\\x.exe" --forge-open-folder "%V"']])) // unsere Angabe, aber selbst angelegt
    }
    return [S, B].flatMap((root) => ['fremd', 'fremd\\command', 'werkzeug', 'werkzeug\\command'].map((k) => `${root}\\${k}`))
  }
  it('Eintrag einer frueheren Fassung vorhanden: danach steht nur der neue da, Fremdes bleibt', async () => {
    const r = fakeReg()
    const fremd = mitAltem(r)
    expect(await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })).toBe('written')
    expect([...r.reg.keys()].sort()).toEqual([...fremd, ...winMenuKeys(), ...winMenuKeys().map((k) => `${k}\\command`)].sort())
    // kommt der alte wieder (kurz eine fruehere Version benutzt), raeumt der naechste Start ihn auch bei stimmendem neuem weg
    mitAltem(r)
    expect(await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env })).toBe('unchanged')
    expect([...r.reg.keys()].some((k) => k.includes('erfunden'))).toBe(false)
    // reg.exe liefert das ö der Beschriftung nur als Ersatzzeichen: ebenso erkannt
    const g = fakeReg({ garble: true })
    mitAltem(g)
    expect(await removeOldWinMenus(g.exec, 'reg.exe')).toBe(true)
    expect([...g.reg.keys()].some((k) => k.includes('erfunden'))).toBe(false)
  })
  it('ausgeschaltet bleibt ausgeschaltet: der alte Eintrag geht, ein neuer kommt nicht', async () => {
    const r = fakeReg()
    const fremd = mitAltem(r)
    expect(await applyWinOpenWith({ enabled: false, target: T, exec: r.exec, env })).toBe('removed')
    expect([...r.reg.keys()].sort()).toEqual([...fremd].sort())
    expect(await applyWinOpenWith({ enabled: false, target: T, exec: r.exec, env })).toBe('absent')
    expect(r.calls.some((c) => c.args[0] === 'add')).toBe(false)
    expect(await removeOldWinMenus(r.exec, 'reg.exe')).toBe(false)
  })
  it('eigener Schluesselname (Tests auf echtem Windows)', async () => {
    const r = fakeReg()
    await applyWinOpenWith({ enabled: true, target: T, exec: r.exec, env, verb: 'app.forge.desktop.test' })
    expect([...r.reg.keys()].every((k) => k.includes('\\app.forge.desktop.test'))).toBe(true)
  })
})

describe('Was gestartet wird', () => {
  it('Windows: portable Forge.exe statt der entpackten im Temp-Ordner; Entwicklungsstart: nichts', () => {
    const tmpExe = 'C:\\Users\\Jürgen\\AppData\\Local\\Temp\\Forge-void-c0de\\Forge.exe'
    expect(launchTarget({ platform: 'win32', packaged: true, execPath: tmpExe, env: { PORTABLE_EXECUTABLE_FILE: EXE } })).toEqual({ exe: EXE, args: [] })
    expect(launchTarget({ platform: 'win32', packaged: true, execPath: 'D:\\Forge\\win-unpacked\\Forge.exe', env: {} })).toEqual({ exe: 'D:\\Forge\\win-unpacked\\Forge.exe', args: [] })
    expect(launchTarget({ platform: 'win32', packaged: false, execPath: 'C:\\x\\electron.exe', env: {} })).toBeNull()
    expect(launchTarget({ platform: 'win32', packaged: true, execPath: 'relativ.exe', env: {} })).toBeNull()
  })
  it.skipIf(process.platform === 'win32')('Linux: AppImage bzw. Programm, --no-sandbox nur wenn Forge selbst so laeuft', () => {
    const img = '/home/erfunden/Apps/Forge Ä 1.0.AppImage'
    expect(launchTarget({ platform: 'linux', packaged: true, execPath: '/tmp/.mount_ForgeX/forge', env: { APPIMAGE: img }, noSandbox: true })).toEqual({ exe: img, args: ['--no-sandbox'] })
    expect(launchTarget({ platform: 'linux', packaged: true, execPath: '/opt/Forge/forge', env: {} })).toEqual({ exe: '/opt/Forge/forge', args: [] })
    expect(launchTarget({ platform: 'darwin', packaged: true, execPath: '/Applications/Forge.app', env: {} })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------

/** Exec= nach freedesktop: erst String-Escapes (\\ \s \n \t \r), dann Anfuehrungszeichen-Regeln, zuletzt %% -> %. */
function parseDesktopExec(value: string): string[] {
  let s = ''
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\' && i + 1 < value.length) {
      const n = value[++i]!
      s += n === 's' ? ' ' : n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n === '\\' ? '\\' : `\\${n}`
    } else s += value[i]
  }
  const args: string[] = []
  let cur = ''
  let inQ = false
  let has = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (inQ) {
      if (c === '\\' && i + 1 < s.length && '"`$\\'.includes(s[i + 1]!)) { cur += s[++i]; continue }
      if (c === '"') { inQ = false; continue }
      cur += c
    } else if (c === '"') { inQ = true; has = true }
    else if (c === ' ') { if (has) { args.push(cur); cur = ''; has = false } }
    else { cur += c; has = true }
  }
  if (has) args.push(cur)
  return args.map((a) => a.replace(/%%/g, '%'))
}

const linux = process.platform === 'linux'
const shArgs = (cmdline: string): string[] =>
  execFileSync('sh', ['-c', `for a in ${cmdline}; do printf '%s\\n' "$a"; done`], { encoding: 'utf8' }).split('\n').slice(0, -1)

const IMG = "/home/erfunden/Apps/Forge's \"Test\" $HOME `x` 100% Ä.AppImage"

describe.skipIf(process.platform === 'win32')('Linux: Exec-Zeilen', () => {
  it('desktop-Exec: Leerzeichen, Umlaute, " ` $ \\ % sicher (freedesktop-Regeln)', () => {
    for (const a of ['/opt/Forge/forge', '/home/u/Mein Ordner/forge', IMG, 'C:\\nicht\\linux', '--no-sandbox']) {
      expect(parseDesktopExec(desktopExecArg(a))).toEqual([a])
    }
    expect(desktopExecArg('/opt/Forge/forge')).toBe('/opt/Forge/forge')
    expect(desktopExecArg('/a b/100%')).toBe('"/a b/100%%"')
    expect(desktopExecArg('/a\\b')).toBe('"/a\\\\\\\\b"') // vier Backslashes, wie die Spezifikation verlangt
  })
  it.runIf(linux)('Shell-Quoting mit einer echten Shell geprueft', () => {
    for (const a of [IMG, "it's", 'ä ö ü', '--no-sandbox', '/plain/path']) expect(shArgs(shellQuote(a))).toEqual([a])
  })
})

describe.skipIf(process.platform === 'win32')('Linux: Dateien je Dateimanager', () => {
  const t: LaunchTarget = { exe: IMG, args: ['--no-sandbox'] }
  const files = linuxEntryFiles(t, '/home/erfunden/.local/share', ['nautilus', 'dolphin', 'nemo'])
  const byFm = (fm: string) => files.find((f) => f.fm === fm)!
  const text = (fm: string): string => String(byFm(fm).content)

  it('Orte und Rechte', () => {
    expect(files.map((f) => [f.fm, f.path, f.mode.toString(8)])).toEqual([
      ['nautilus', `/home/erfunden/.local/share/nautilus/scripts/${OPEN_WITH_LABEL}`, '755'],
      ['dolphin', '/home/erfunden/.local/share/kio/servicemenus/app.forge.desktop-ordner.desktop', '755'],
      ['nemo', '/home/erfunden/.local/share/nemo/actions/app.forge.desktop-ordner.nemo_action', '644'],
      ['icon', '/home/erfunden/.local/share/icons/hicolor/64x64/apps/app.forge.desktop-ordner.png', '644']
    ])
    for (const f of files) expect(Buffer.from(f.content as never).includes(LINUX_MARKER)).toBe(true)
    expect(linuxEntryFiles(t, '/x', [])).toEqual([])
  })
  it('Dolphin: Servicemenue (.desktop-Aktion) nur fuer Ordner, Exec nach freedesktop-Regeln', () => {
    const d = text('dolphin')
    expect(d).toContain('Type=Service')
    expect(d).toContain('MimeType=inode/directory;')
    expect(d).toContain('[Desktop Action forgeOrdnerOeffnen]')
    expect(d).toContain(`Name=${OPEN_WITH_LABEL}`)
    const exec = /^Exec=(.*)$/m.exec(d)![1]!
    expect(parseDesktopExec(exec.replace(/ %f$/, ''))).toEqual([IMG, '--no-sandbox', OPEN_FOLDER_FLAG])
    expect(exec.endsWith(' %f')).toBe(true)
  })
  it.runIf(linux)('Nemo: Exec mit eingesetztem Ordner (Quote=double) ergibt in der Shell genau die Argumente', () => {
    const n = text('nemo')
    expect(n).toContain('Quote=double')
    expect(n).toContain('Extensions=dir;')
    const dir = '/home/erfunden/Projekt "Alpha" $1 ä'
    const quoted = '"' + dir.replace(/([\\"`$])/g, '\\$1') + '"' // so setzt Nemo %F mit Quote=double ein
    const exec = /^Exec=(.*)$/m.exec(n)![1]!.replace('%F', quoted)
    expect(shArgs(exec)).toEqual([IMG, '--no-sandbox', OPEN_FOLDER_FLAG, dir])
  })
  it('keine Programm-.desktop mit MimeType=inode/directory (Forge darf nie Standardprogramm fuer Ordner werden)', () => {
    expect(files.filter((f) => /\.desktop$/.test(f.path)).every((f) => String(f.content).includes('Type=Service'))).toBe(true)
  })
})

describe.runIf(linux)('Linux: Nautilus-Skript wirklich ausfuehren (erfundenes Forge schreibt nur seine Argumente auf)', () => {
  const base = mkdtempSync(join(tmpdir(), 'forge-w18-nautilus Ä '))
  afterAll(() => rmSync(base, { recursive: true, force: true }))
  const fake = join(base, "Fake Forge 'Ä'.sh")
  writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done > "$FORGE_TEST_OUT"\n')
  chmodSync(fake, 0o755)
  const out = join(base, 'out.txt')
  const script = linuxEntryFiles({ exe: fake, args: ['--no-sandbox'] }, join(base, 'share'), ['nautilus'])[0]!
  mkdirSync(join(base, 'share', 'nautilus', 'scripts'), { recursive: true })
  writeFileSync(script.path, String(script.content))
  chmodSync(script.path, 0o755)
  const run = (envExtra: Record<string, string>, args: string[], cwd: string): string[] => {
    rmSync(out, { force: true })
    execFileSync(script.path, args, { cwd, env: { ...process.env, NAUTILUS_SCRIPT_SELECTED_FILE_PATHS: '', ...envExtra, FORGE_TEST_OUT: out } })
    return readFileSync(out, 'utf8').split('\n').slice(0, -1)
  }

  it('markierter Ordner (Pfad mit Leerzeichen, Umlauten, $ und Anfuehrungszeichen)', () => {
    const dir = '/home/erfunden/Mein "Projekt" $HOME ä'
    expect(run({ NAUTILUS_SCRIPT_SELECTED_FILE_PATHS: `${dir}\n/zweiter/ordner\n` }, [], base)).toEqual(['--no-sandbox', OPEN_FOLDER_FLAG, dir])
  })
  it('nur der Name als Argument -> relativ zum aktuellen Ordner; ohne Auswahl -> aktueller Ordner', () => {
    expect(run({}, ['Unterordner x'], base)).toEqual(['--no-sandbox', OPEN_FOLDER_FLAG, `${base}/Unterordner x`])
    expect(run({}, [], base)).toEqual(['--no-sandbox', OPEN_FOLDER_FLAG, base])
  })
})

describe.skipIf(process.platform === 'win32')('Linux: eintragen, unveraendert, fremde Dateien, entfernen (Temp-Ordner)', () => {
  const base = mkdtempSync(join(tmpdir(), 'forge-w18-xdg-'))
  afterAll(() => rmSync(base, { recursive: true, force: true }))
  const data = join(base, 'share Ä')
  const t: LaunchTarget = { exe: '/home/erfunden/Apps/Forge.AppImage', args: [] }
  const all = ['nautilus', 'dolphin', 'nemo'] as const

  it('alles in einem Durchgang', () => {
    const r1 = applyLinuxOpenWith({ enabled: true, target: t, dataHome: data, fileManagers: [...all] })
    expect(r1).toEqual({ result: 'written', targets: [...all], foreign: [] })
    const files = linuxEntryFiles(t, data, [...all])
    for (const f of files) {
      expect(existsSync(f.path)).toBe(true)
      expect(statSync(f.path).mode & 0o777).toBe(f.mode)
    }
    expect(readFileSync(files[3]!.path).subarray(1, 4).toString()).toBe('PNG')
    // zweiter Durchgang: nichts zu tun
    expect(applyLinuxOpenWith({ enabled: true, target: t, dataHome: data, fileManagers: [...all] }).result).toBe('unchanged')
    // Rechte verstellt -> wieder hergestellt
    chmodSync(files[0]!.path, 0o600)
    expect(applyLinuxOpenWith({ enabled: true, target: t, dataHome: data, fileManagers: [...all] }).result).toBe('written')
    expect(statSync(files[0]!.path).mode & 0o777).toBe(0o755)
    // AppImage verschoben -> neu geschrieben
    const moved: LaunchTarget = { exe: '/opt/Forge/forge', args: [] }
    expect(applyLinuxOpenWith({ enabled: true, target: moved, dataHome: data, fileManagers: [...all] }).result).toBe('written')
    expect(readFileSync(files[1]!.path, 'utf8')).toContain('Exec=/opt/Forge/forge --forge-open-folder %f')
    // eigene Datei des Benutzers mit gleichem Namen: nie ueberschreiben, nie loeschen
    writeFileSync(files[2]!.path, '[Nemo Action]\nName=Meine eigene Aktion\n')
    const r2 = applyLinuxOpenWith({ enabled: true, target: moved, dataHome: data, fileManagers: [...all] })
    expect(r2.foreign).toEqual([files[2]!.path])
    expect(r2.targets).toEqual(['nautilus', 'dolphin'])
    expect(readFileSync(files[2]!.path, 'utf8')).toContain('Meine eigene Aktion')
    // ausschalten
    expect(applyLinuxOpenWith({ enabled: false, target: moved, dataHome: data, fileManagers: [] }).result).toBe('removed')
    expect([files[0], files[1], files[3]].some((f) => existsSync(f!.path))).toBe(false)
    expect(readFileSync(files[2]!.path, 'utf8')).toContain('Meine eigene Aktion')
    expect(applyLinuxOpenWith({ enabled: false, target: null, dataHome: data, fileManagers: [] }).result).toBe('absent')
  })
  it('Dateien einer aelteren Fassung gehen, fremde gleicher Bauart bleiben; ausgeschaltet kommt nichts Neues', () => {
    const d = join(base, 'alt'), orte = [['kio', 'servicemenus', 'desktop'], ['nemo', 'actions', 'nemo_action'], ['icons', 'hicolor', '64x64', 'apps', 'png']]
    const datei = (o: string[], name: string): string => join(d, ...o.slice(0, -1), `${name}-ordner.${o.at(-1)}`)
    const anlegen = (): void => { for (const o of orte) { mkdirSync(join(datei(o, 'x'), '..'), { recursive: true }); writeFileSync(datei(o, 'erfunden'), `# ${LINUX_MARKER}: alt`); writeFileSync(datei(o, 'fremd'), '# von jemand anderem') } }
    const da = (name: string): boolean[] => orte.map((o) => existsSync(datei(o, name)))
    anlegen()
    expect(applyLinuxOpenWith({ enabled: true, target: t, dataHome: d, fileManagers: ['dolphin', 'nemo'] }).result).toBe('written')
    expect([da('erfunden'), da('fremd')]).toEqual([[false, false, false], [true, true, true]])
    expect(linuxEntryFiles(t, d, ['dolphin', 'nemo']).every((f) => existsSync(f.path))).toBe(true)
    expect(applyLinuxOpenWith({ enabled: false, target: t, dataHome: d, fileManagers: [] }).result).toBe('removed')
    anlegen()
    expect(applyLinuxOpenWith({ enabled: false, target: null, dataHome: d, fileManagers: [] }).result).toBe('removed')
    expect([da('erfunden'), da('fremd')]).toEqual([[false, false, false], [true, true, true]])
    expect(linuxEntryFiles(t, d, ['dolphin', 'nemo']).some((f) => existsSync(f.path))).toBe(false)
  })
  it('kein Dateimanager bzw. kein Ziel: nichts geschrieben', () => {
    expect(applyLinuxOpenWith({ enabled: true, target: t, dataHome: join(base, 'leer'), fileManagers: [] }).result).toBe('skipped')
    expect(applyLinuxOpenWith({ enabled: true, target: null, dataHome: join(base, 'leer'), fileManagers: ['dolphin'] }).result).toBe('skipped')
    expect(existsSync(join(base, 'leer'))).toBe(false)
  })
  it('Schreibfehler -> error (nie geworfen)', () => {
    const fs = { exists: () => false, read: () => Buffer.alloc(0), write: () => { throw new Error('nur lesbar') }, remove: () => undefined, mode: () => 0, list: () => [] }
    expect(applyLinuxOpenWith({ enabled: true, target: t, dataHome: data, fileManagers: ['dolphin'], fs }).result).toBe('error')
  })
})

describe.skipIf(process.platform === 'win32')('Linux: Dateimanager erkennen', () => {
  const base = mkdtempSync(join(tmpdir(), 'forge-w18-fm-'))
  afterAll(() => rmSync(base, { recursive: true, force: true }))
  it('ueber PATH bzw. die .desktop-Datei des Dateimanagers', () => {
    const bin = join(base, 'bin')
    const share = join(base, 'share')
    mkdirSync(bin)
    mkdirSync(join(share, 'applications'), { recursive: true })
    writeFileSync(join(bin, 'dolphin'), '')
    writeFileSync(join(share, 'applications', 'org.gnome.Nautilus.desktop'), '')
    const env = { PATH: `${bin}:relativ`, XDG_DATA_DIRS: share, XDG_DATA_HOME: join(base, 'home-share') }
    expect(detectFileManagers(env, '/home/erfunden')).toEqual(['nautilus', 'dolphin'])
    expect(detectFileManagers({ PATH: '', XDG_DATA_DIRS: join(base, 'nichts') }, '/home/erfunden', () => false)).toEqual([])
  })
  it('XDG_DATA_HOME nur, wenn absolut', () => {
    expect(xdgDataHome({ XDG_DATA_HOME: '/x/y' }, '/home/u')).toBe('/x/y')
    expect(xdgDataHome({ XDG_DATA_HOME: 'relativ' }, '/home/u')).toBe('/home/u/.local/share')
    expect(xdgDataHome({}, '/home/u')).toBe('/home/u/.local/share')
  })
})

describe('Meldungen fuer die Einstellungen', () => {
  it('je Ergebnis und System', () => {
    expect(openWithMessage('win32', 'written', ['Explorer'])).toContain('Eingetragen für Explorer. Rechtsklick auf einen Ordner (Windows 11: „Weitere Optionen anzeigen“)')
    expect(openWithMessage('linux', 'unchanged', ['Dateien (Nautilus)', 'Dolphin'])).toContain('Eingetragen für Dateien (Nautilus), Dolphin.')
    expect(openWithMessage('linux', 'removed', [])).toBe('Eintrag entfernt.')
    expect(openWithMessage('linux', 'absent', [])).toBe('Aus – kein Eintrag im Dateimanager.')
    expect(openWithMessage('win32', 'skipped', [])).toContain('nur in der gebauten Forge-Version')
    expect(openWithMessage('linux', 'skipped', [], 'kein unterstützter Dateimanager gefunden')).toBe('Nicht verfügbar: kein unterstützter Dateimanager gefunden')
    expect(openWithMessage('linux', 'error', [])).toBe('Eintragen fehlgeschlagen.')
    expect(openWithMessage('win32', 'error', [], '', false)).toBe('Entfernen fehlgeschlagen.')
    expect(openWithMessage('darwin', 'skipped', [])).toBe('Nicht verfügbar auf diesem System.')
  })
})
