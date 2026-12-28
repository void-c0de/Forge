import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool, hashLines, trimOutput, detectVerifyCommand } from '@core/index'
import type { ToolContext } from '@core/types'
import { HARNESS_NO_VERIFY_NOTE } from '@core/types'
import { suggestVerifyCommand, pyCompileCommand, nodeCheckCommand } from '@core/verify/detect'

let cwd: string
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  cwd,
  commandTimeoutSec: 10,
  maxOutputLines: 120,
  verifyCommand: null,
  signal: new AbortController().signal,
  ...over
})

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-tools-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\ndrei\nvier\nfuenf\n')
})
afterAll(async () => {
  await rm(cwd, { recursive: true, force: true })
})

describe('read_file', () => {
  it('liefert Bereich mit Zeilennummern und Hash', async () => {
    const r = await dispatchTool('read_file', { path: 'a.txt', start_line: 2, end_line: 3 }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('a.txt (Zeilen 2-3 von 5)')
    expect(r.output).toContain(`hash(2-3)=${hashLines(['zwei', 'drei'])}`)
    expect(r.output).toContain('2|zwei')
    expect(r.output).toContain('3|drei')
    expect(r.output).toContain('weitere Zeilen folgen')
  })
  it('lehnt Pfad ausserhalb cwd ab', async () => {
    const r = await dispatchTool('read_file', { path: '../x.txt' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('Pfad außerhalb des Projekts')
  })
})

describe('edit_file', () => {
  it('ersetzt Zeilen mit richtigem Hash, lehnt falschen Hash ab', async () => {
    await writeFile(join(cwd, 'b.txt'), 'a\nb\nc\nd\n')
    const bad = await dispatchTool('edit_file', { path: 'b.txt', start_line: 2, end_line: 3, expected_hash: 'deadbeef', new_content: 'X' }, ctx())
    expect(bad.ok).toBe(false)
    expect(bad.output).toContain('Hash-Konflikt')
    expect(bad.output).toContain(`hash(2-3)=${hashLines(['b', 'c'])}`)
    expect(await readFile(join(cwd, 'b.txt'), 'utf8')).toBe('a\nb\nc\nd\n')

    const good = await dispatchTool('edit_file', { path: 'b.txt', start_line: 2, end_line: 3, expected_hash: hashLines(['b', 'c']), new_content: 'X\nY\nZ' }, ctx())
    expect(good.ok).toBe(true)
    expect(await readFile(join(cwd, 'b.txt'), 'utf8')).toBe('a\nX\nY\nZ\nd\n')
  })
  it('fuegt ein (end = start-1) und loescht (leerer Inhalt)', async () => {
    await writeFile(join(cwd, 'c.txt'), '1\n2\n3\n')
    const ins = await dispatchTool('edit_file', { path: 'c.txt', start_line: 2, end_line: 1, expected_hash: hashLines([]), new_content: 'neu' }, ctx())
    expect(ins.ok).toBe(true)
    expect(await readFile(join(cwd, 'c.txt'), 'utf8')).toBe('1\nneu\n2\n3\n')
    const del = await dispatchTool('edit_file', { path: 'c.txt', start_line: 2, end_line: 3, expected_hash: hashLines(['neu', '2']), new_content: '' }, ctx())
    expect(del.ok).toBe(true)
    expect(await readFile(join(cwd, 'c.txt'), 'utf8')).toBe('1\n3\n')
  })
  it('akzeptiert Zahlen als String (Text-Fallback)', async () => {
    await writeFile(join(cwd, 'd.txt'), 'p\nq\n')
    const r = await dispatchTool('edit_file', { path: 'd.txt', start_line: '1', end_line: '1', expected_hash: hashLines(['p']), new_content: 'P' }, ctx())
    expect(r.ok).toBe(true)
  })
})


describe('edit_file mit Lesespeicher (expected_hash optional)', () => {
  const cached = () => ctx({ readCache: new Map() })
  it('Fall 1: ohne Hash, Datei seit read_file unveraendert -> Edit laeuft', async () => {
    await writeFile(join(cwd, 'e1.txt'), 'a\nb\nc\n')
    const c = cached()
    expect((await dispatchTool('read_file', { path: 'e1.txt' }, c)).ok).toBe(true)
    const r = await dispatchTool('edit_file', { path: 'e1.txt', start_line: 2, end_line: 2, new_content: 'B' }, c)
    expect(r.ok).toBe(true)
    expect(r.output).not.toContain('Hinweis')
    expect(await readFile(join(cwd, 'e1.txt'), 'utf8')).toBe('a\nB\nc\n')
    // Folge-Edit ohne erneutes Lesen bleibt erlaubt (Harness kennt den neuen Inhalt)
    const r2 = await dispatchTool('edit_file', { path: 'e1.txt', start_line: 3, end_line: 3, new_content: 'C' }, c)
    expect(r2.ok).toBe(true)
    expect(await readFile(join(cwd, 'e1.txt'), 'utf8')).toBe('a\nB\nC\n')
  })
  it('Fall 2: falscher Hash, Datei unveraendert -> Edit laeuft mit Hinweis', async () => {
    await writeFile(join(cwd, 'e2.txt'), 'a\nb\nc\n')
    const c = cached()
    await dispatchTool('read_file', { path: 'e2.txt' }, c)
    const r = await dispatchTool('edit_file', { path: 'e2.txt', start_line: 2, end_line: 2, expected_hash: 'a1b2c3d4', new_content: 'B' }, c)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Hinweis')
    expect(r.output).toContain('a1b2c3d4')
    expect(await readFile(join(cwd, 'e2.txt'), 'utf8')).toBe('a\nB\nc\n')
  })
  it('Fall 3: Datei seit read_file veraendert -> abgelehnt mit "zuerst read_file"', async () => {
    await writeFile(join(cwd, 'e3.txt'), 'a\nb\nc\n')
    const c = cached()
    await dispatchTool('read_file', { path: 'e3.txt' }, c)
    await writeFile(join(cwd, 'e3.txt'), 'a\nb\nc\nd\n')
    const r = await dispatchTool('edit_file', { path: 'e3.txt', start_line: 2, end_line: 2, new_content: 'B' }, c)
    expect(r.ok).toBe(false)
    expect(r.output).toContain('zuerst read_file')
    expect(r.output).toContain('veraendert')
    expect(await readFile(join(cwd, 'e3.txt'), 'utf8')).toBe('a\nb\nc\nd\n')
    // richtiger Bereichs-Hash gilt trotzdem
    const ok = await dispatchTool('edit_file', { path: 'e3.txt', start_line: 2, end_line: 2, expected_hash: hashLines(['b']), new_content: 'B' }, c)
    expect(ok.ok).toBe(true)
  })
  it('Fall 4: Datei nie gelesen -> abgelehnt mit "zuerst read_file"', async () => {
    await writeFile(join(cwd, 'e4.txt'), 'a\nb\nc\n')
    const r = await dispatchTool('edit_file', { path: 'e4.txt', start_line: 2, end_line: 2, new_content: 'B' }, cached())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('zuerst read_file')
    expect(r.output).toContain('noch nicht gelesen')
    expect(await readFile(join(cwd, 'e4.txt'), 'utf8')).toBe('a\nb\nc\n')
  })
  it('Fall 5: Datei per write_file erzeugt, danach edit_file ohne Hash -> Edit laeuft (Harness kennt den Inhalt)', async () => {
    const c = cached()
    expect((await dispatchTool('write_file', { path: 'e5.txt', content: 'a\nb\nc\n' }, c)).ok).toBe(true)
    const r = await dispatchTool('edit_file', { path: 'e5.txt', start_line: 2, end_line: 2, new_content: 'B' }, c)
    expect(r.ok).toBe(true)
    expect(await readFile(join(cwd, 'e5.txt'), 'utf8')).toBe('a\nB\nc\n')
    // Fremde Aenderung nach write_file wird weiterhin erkannt
    await writeFile(join(cwd, 'e5.txt'), 'x\ny\n')
    const r2 = await dispatchTool('edit_file', { path: 'e5.txt', start_line: 1, end_line: 1, new_content: 'X' }, c)
    expect(r2.ok).toBe(false)
    expect(r2.output).toContain('zuerst read_file')
    expect(await readFile(join(cwd, 'e5.txt'), 'utf8')).toBe('x\ny\n')
  })
})
describe('write_file / list_files / grep', () => {
  it('write_file legt Ordner an', async () => {
    const r = await dispatchTool('write_file', { path: 'sub/dir/n.ts', content: 'export const x = 1\n' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('geschrieben: sub/dir/n.ts (1 Zeilen)')
    const ls = await dispatchTool('list_files', { depth: 3 }, ctx())
    expect(ls.output).toContain('sub/dir/n.ts')
    const g = await dispatchTool('grep', { pattern: 'const x', glob: '*.ts' }, ctx())
    expect(g.output).toContain('sub/dir/n.ts:1: export const x = 1')
  })
  it('list_files ignoriert node_modules', async () => {
    await mkdir(join(cwd, 'node_modules', 'foo'), { recursive: true })
    await writeFile(join(cwd, 'node_modules', 'foo', 'i.js'), '')
    const ls = await dispatchTool('list_files', {}, ctx())
    expect(ls.output).not.toContain('node_modules')
  })
})

describe('trimOutput', () => {
  it('behaelt Fehlerzeilen bei langer Ausgabe', () => {
    const lines: string[] = []
    for (let i = 0; i < 300; i++) lines.push(`zeile ${i}`)
    lines[150] = 'src/x.ts(3,5): error TS2322: Typ falsch'
    lines[151] = '  kontext nach fehler'
    const out = trimOutput(lines.join('\n'), 60)
    expect(out).toContain('error TS2322')
    expect(out).toContain('kontext nach fehler')
    expect(out).toContain('Zeilen ausgelassen')
    expect(out.split('\n').length).toBeLessThan(80)
  })
  it('entfernt ANSI und CR, kuerzt lange Zeilen', () => {
    const out = trimOutput('\x1b[31mrot\x1b[0m\r\n' + 'x'.repeat(400), 10)
    expect(out.startsWith('rot\n')).toBe(true)
    expect(out.split('\n')[1].length).toBe(300)
  })
})

describe('run_command', () => {
  it('fuehrt aus und kuerzt lange Ausgabe', async () => {
    const r = await dispatchTool('run_command', { command: 'node -e "for(let i=0;i<500;i++)console.log(\'z\'+i)"' }, ctx({ maxOutputLines: 60 }))
    expect(r.ok).toBe(true)
    expect(r.output).toMatch(/^exit 0 in \d+ms/)
    expect(r.output).toContain('Zeilen ausgelassen')
    expect(r.output).toContain('z499')
  })
  it('respektiert Timeout', async () => {
    const r = await dispatchTool('run_command', { command: 'node -e "setTimeout(()=>{},10000)"', timeout_sec: 1 }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('TIMEOUT nach 1s')
  }, 15000)
  it('meldet exit code', async () => {
    const r = await dispatchTool('run_command', { command: 'node -e "process.exit(3)"' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toMatch(/^exit 3/)
  })
})

describe('verify', () => {
  it('ohne Pruefbefehl NEUTRAL: Syntax der geaenderten Dateien, Hinweis keine forge.json', async () => {
    const r = await dispatchTool('verify', {}, ctx())
    expect(r.ok).toBe(true)
    expect(r.output.startsWith('VERIFY NEUTRAL – kein Prüfbefehl; Syntax geprüft: ok')).toBe(true)
    expect(r.output).toContain(HARNESS_NO_VERIFY_NOTE)
    expect(r.output).toContain('{"verify": "<befehl>"}')
    await writeFile(join(cwd, 'ok.js'), 'const a = 1\n')
    await writeFile(join(cwd, 'kaputt.js'), 'const a = (\n')
    const bad = await dispatchTool('verify', {}, ctx({ changedFiles: () => [join(cwd, 'ok.js'), join(cwd, 'kaputt.js'), join(cwd, 'fehlt.js')] }))
    expect(bad.ok).toBe(false)
    expect(bad.output).toContain('Syntax geprüft: Fehler (2 Dateien)')
    expect(bad.output).toContain('kaputt.js')
  })
  it('gruen/rot mit Kopfzeile, filtert Fehlerzeilen kompakt', async () => {
    const ok = await dispatchTool('verify', {}, ctx({ verifyCommand: 'node -e "console.log(1)"' }))
    expect(ok.ok).toBe(true)
    expect(ok.output.startsWith('VERIFY GRÜN')).toBe(true)
    await writeFile(
      join(cwd, 'fail.js'),
      'for(let i=0;i<200;i++)console.log("line "+i);console.error("main.cpp:12:5: error: expected ;");console.error("FAILED tests/test_a.py::test_x - AssertionError");process.exit(1)'
    )
    const red = await dispatchTool('verify', {}, ctx({ verifyCommand: 'node fail.js', maxOutputLines: 40 }))
    expect(red.ok).toBe(false)
    expect(red.output.startsWith('VERIFY ROT (exit 1)')).toBe(true)
    expect(red.output).toContain('error: expected ;')
    expect(red.output).toContain('FAILED tests/test_a.py')
    expect(red.output.split('\n').length).toBeLessThan(70)
  })
})

describe('detectVerifyCommand', () => {
  const mk = async (files: Record<string, string>): Promise<string> => {
    const d = await mkdtemp(join(tmpdir(), 'forge-detect-'))
    for (const [f, c] of Object.entries(files)) {
      await mkdir(join(d, f, '..'), { recursive: true })
      await writeFile(join(d, f), c)
    }
    return d
  }
  it('package.json', async () => {
    const d = await mk({ 'package.json': JSON.stringify({ scripts: { build: 'x', test: 'y' } }) })
    expect(detectVerifyCommand(d)).toEqual({ command: 'npm run build && npm test', source: 'package.json' })
    const d2 = await mk({ 'package.json': JSON.stringify({ scripts: { test: 'y' } }) })
    expect(detectVerifyCommand(d2).command).toBe('npm test')
  })
  it('forge.json hat Vorrang', async () => {
    const d = await mk({ 'package.json': JSON.stringify({ scripts: { test: 'y' } }), 'forge.json': JSON.stringify({ verify: 'make check' }) })
    expect(detectVerifyCommand(d)).toEqual({ command: 'make check', source: 'forge.json' })
  })
  it('pytest, cargo, none', async () => {
    expect(detectVerifyCommand(await mk({ 'pytest.ini': '' })).source).toBe('pytest')
    // Windows: python, Linux/macOS: python3 (python fehlt dort oft) - siehe linux-port.test.ts fuer beide Zweige
    expect(detectVerifyCommand(await mk({ 'tests/t.py': '' })).command).toBe(process.platform === 'win32' ? 'python -m pytest -q' : 'python3 -m pytest -q')
    expect(detectVerifyCommand(await mk({ 'Cargo.toml': '' })).command).toBe('cargo build && cargo test')
    expect(detectVerifyCommand(await mk({ 'CMakeLists.txt': '' })).source).toBe('cmake')
    expect(detectVerifyCommand(await mk({ Makefile: '' })).source).toBe('make')
    expect(detectVerifyCommand(await mk({})).command).toBeNull()
  })
  const win = process.platform === 'win32'
  it('ohne Build/Tests: JS -> node --check, Python -> py_compile, C++/HTML -> neutral (mit Vorschlag)', async () => {
    const js = detectVerifyCommand(await mk({ 'index.html': '<p>x</p>', 'script.js': 'x()', 'node_modules/a/b.js': '' }))
    expect(js.source).toBe('node')
    expect(js.command).toBe(win ? 'node --check "script.js"' : "node --check 'script.js'")
    const py = detectVerifyCommand(await mk({ 'main.py': 'print(1)', 'lib/util.py': '' }))
    expect(py).toEqual({ source: 'python', command: win ? 'python -m py_compile "lib/util.py" "main.py"' : "python3 -m py_compile 'lib/util.py' 'main.py'" })
    expect(detectVerifyCommand(await mk({ 'test_main.py': '' })).source).toBe('pytest')
    const cpp = await mk({ 'main.cpp': 'int main(){}' })
    expect(detectVerifyCommand(cpp)).toEqual({ command: null, source: 'none' })
    expect(suggestVerifyCommand(cpp)).toBe(win ? 'g++ -fsyntax-only "main.cpp"' : "g++ -fsyntax-only 'main.cpp'")
    const html = await mk({ 'index.html': '<p>x</p>' })
    expect(detectVerifyCommand(html).command).toBeNull()
    expect(suggestVerifyCommand(html)).toBe('')
  })
  it('package.json: Platzhalter-test zaehlt nicht, build/typecheck/lint ohne test', async () => {
    expect(detectVerifyCommand(await mk({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) })).command).toBeNull()
    expect(detectVerifyCommand(await mk({ 'package.json': JSON.stringify({ scripts: { typecheck: 'tsc', lint: 'eslint .', test: 'echo "Error: no test specified" && exit 1' } }) })).command).toBe('npm run typecheck')
    expect(detectVerifyCommand(await mk({ 'package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }) })).command).toBe('npm run lint')
    expect(detectVerifyCommand(await mk({ 'package.json': JSON.stringify({ scripts: { build: 'vite build', lint: 'eslint .' } }) })).command).toBe('npm run build')
  })
  it('Plattform: py_compile/node --check je Windows/Linux', () => {
    expect(pyCompileCommand(['a.py'], true)).toBe('python -m py_compile "a.py"')
    expect(pyCompileCommand(['a.py'], false)).toBe("python3 -m py_compile 'a.py'")
    expect(nodeCheckCommand(['a.js', 'b.js'], true)).toBe('node --check "a.js" && node --check "b.js"')
    expect(nodeCheckCommand(["o'k.js"], false)).toBe("node --check 'o'\\''k.js'")
  })
})
