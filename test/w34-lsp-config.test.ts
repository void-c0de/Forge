// Welle 34: Sprachserver ohne Handarbeit - clangd/TS/pyright werden automatisch eingestellt, im Projekt entsteht keine Datei.
// Nur erfundene Mini-Projekte; clangd/pyright/TS sind durch den erfundenen Mini-Sprachserver (test/fixtures/fake-lsp.cjs) ersetzt.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { LspManager, formatLspDiagnostics, type LspServerSpec } from '@core/lsp/manager'
import { lspProjectSetup, projectHash, findVenv, settingsSection } from '@core/lsp/config'
import { lspItem } from '../src/main/doctor'
import { HARNESS_LSP_PREFIX } from '@core/types'

const FAKE = join(__dirname, 'fixtures', 'fake-lsp.cjs')
const which = (n: string): string | null => (n === 'fake-node' ? process.execPath : null)
const fake = (id: string, exts: string[]): LspServerSpec => ({ id, label: `fake-${id}`, programs: ['fake-node'], args: [FAKE], exts, languageId: () => 'fake' })

let cwd: string
let data: string
let mgr: LspManager | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w34-projekt-'))
  data = await mkdtemp(join(tmpdir(), 'forge-w34-daten-'))
})
afterEach(async () => {
  await mgr?.stopAll()
  mgr = undefined
  await rm(cwd, { recursive: true, force: true })
  await rm(data, { recursive: true, force: true })
})

async function readDb(): Promise<{ directory: string; file: string; arguments: string[] }[]> {
  return JSON.parse(await readFile(join(data, 'lsp', projectHash(cwd), 'compile_commands.json'), 'utf8'))
}

describe('Welle 34: Sprachserver-Konfiguration automatisch', () => {
  it('clangd: Header-Projekt ohne Konfiguration -> compile_commands.json im Datenordner (-std=c++17 -I.), im Projekt keine Datei', async () => {
    await mkdir(join(cwd, 'include', 'rechner'), { recursive: true })
    await writeFile(join(cwd, 'include', 'rechner', 'summe.hpp'), '#pragma once\ninline int summe(int a, int b) { return a + b; }\n')
    await writeFile(join(cwd, 'main.cpp'), '#include "rechner/summe.hpp"\nint main() { return summe(1, 2); }\n')
    const before = (await readdir(cwd)).sort()
    const s = lspProjectSetup('clangd', cwd, data)
    expect(s.usable).toBe(true)
    expect(s.args).toEqual([`--compile-commands-dir=${join(data, 'lsp', projectHash(cwd))}`])
    expect(s.note).toBe('Flags automatisch erzeugt (c++17, 2 Include-Pfade)')
    const db = await readDb()
    const main = db.find((e) => e.file === join(resolve(cwd), 'main.cpp'))!
    expect(main.arguments).toContain('-std=c++17')
    expect(main.arguments).toContain('-I.')
    expect(main.arguments).toContain('-Iinclude')
    const hdr = db.find((e) => e.file.endsWith('summe.hpp'))!
    expect(hdr.arguments.join(' ')).toContain('-x c++-header')
    expect((await readdir(cwd)).sort()).toEqual(before) // nichts ins Projekt geschrieben
    // ohne Datenordner und ohne Datenbank: wie Welle 33 kein clangd (keine Scheinfehler)
    expect(lspProjectSetup('clangd', cwd, null).usable).toBe(false)
  })

  it('clangd: echte build/compile_commands.json wird bevorzugt, compile_flags.txt ebenso', async () => {
    await mkdir(join(cwd, 'build'))
    await writeFile(join(cwd, 'build', 'compile_commands.json'), '[]')
    await writeFile(join(cwd, 'a.cpp'), 'int a;\n')
    const s = lspProjectSetup('clangd', cwd, data)
    expect(s.args).toEqual([`--compile-commands-dir=${resolve(cwd, 'build')}`])
    expect(s.note).toContain('build/')
    expect(s.generated).toBeUndefined()
    await rm(join(cwd, 'build'), { recursive: true })
    await writeFile(join(cwd, 'compile_flags.txt'), '-std=c++20\n')
    expect(lspProjectSetup('clangd', cwd, data).args).toEqual([])
    await expect(readdir(join(data, 'lsp'))).rejects.toThrow()
  })

  it('clangd: CMake mit CXX_STANDARD 20 -> c++20 in der erzeugten Datei', async () => {
    await writeFile(join(cwd, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.20)\nproject(x CXX)\nset(CMAKE_CXX_STANDARD 20)\nadd_executable(x src/x.cpp)\n')
    await mkdir(join(cwd, 'src'))
    await writeFile(join(cwd, 'src', 'x.cpp'), 'int main() {}\n')
    const s = lspProjectSetup('clangd', cwd, data)
    expect(s.note).toContain('c++20')
    expect((await readDb())[0].arguments).toContain('-std=c++20')
    expect((await readDb())[0].arguments).toContain('-Isrc')
  })

  it('TypeScript ohne tsconfig: initializationOptions gesetzt; mit tsconfig nichts', async () => {
    const s = lspProjectSetup('typescript', cwd, data)
    expect(s.initializationOptions).toMatchObject({ implicitProjectConfiguration: { checkJs: false, allowJs: true, target: 'ES2022', module: 'NodeNext' } })
    expect(s.note).toContain('abgeleitetes Projekt')
    await writeFile(join(cwd, 'tsconfig.json'), '{}')
    expect(lspProjectSetup('typescript', cwd, data).initializationOptions).toBeUndefined()
    expect(await readdir(cwd)).toEqual(['tsconfig.json'])
  })

  it('Python mit .venv: extraPaths und venv gesetzt (Windows: Scripts\\python.exe)', async () => {
    await mkdir(join(cwd, 'src'))
    await mkdir(join(cwd, '.venv'))
    await writeFile(join(cwd, '.venv', 'pyvenv.cfg'), 'home = /erfunden\n')
    const s = lspProjectSetup('pyright', cwd, data, false)
    expect(settingsSection(s.settings, 'python.analysis')).toMatchObject({ extraPaths: [resolve(cwd), resolve(cwd, 'src')] })
    expect(settingsSection(s.settings, 'python')).toMatchObject({ venv: '.venv', pythonPath: join(cwd, '.venv', 'bin', 'python') })
    expect(s.note).toBe('Suchpfade ., src · venv .venv')
    expect(findVenv(cwd, true)?.python).toBe(join(cwd, '.venv', 'Scripts', 'python.exe'))
    expect(settingsSection(s.settings, 'gibt.es.nicht')).toBeNull()
  })

  it('Diagnosen mit erzeugter Konfiguration gehen ans Modell; Startargumente, Einstellungen und neue Dateien ohne Neustart', async () => {
    mgr = new LspManager({ servers: [fake('clangd', ['.cpp', '.hpp']), fake('pyright', ['.py'])], which, dataDir: () => data })
    await writeFile(join(cwd, 'a.cpp'), 'int a = FEHLER_X;\n// KONFIG_X\n')
    const d = await mgr.diagnostics(cwd, join(cwd, 'a.cpp'))
    expect(d?.errors.length).toBe(2)
    expect(formatLspDiagnostics('a.cpp', d, HARNESS_LSP_PREFIX)).toContain('a.cpp:1:9: erfundener Typfehler')
    const seen = JSON.parse(d!.errors.find((e) => e.message.startsWith('KONFIG '))!.message.slice(7))
    expect(seen.argv.some((a: string) => a.startsWith('--compile-commands-dir='))).toBe(true)
    expect(mgr.spawnArgs(cwd, 'clangd')?.some((a) => a.startsWith('--compile-commands-dir='))).toBe(true)
    // neue Datei: Datenbank aktualisiert, clangd bekommt die Befehle per didChangeConfiguration (kein Neustart)
    await writeFile(join(cwd, 'b.cpp'), '// KONFIG_X\n')
    const d2 = await mgr.diagnostics(cwd, join(cwd, 'b.cpp'))
    const seen2 = JSON.parse(d2!.errors[0].message.slice(7))
    expect(Object.keys(seen2.settings.compilationDatabaseChanges)).toContain(join(resolve(cwd), 'b.cpp'))
    expect((await readDb()).map((e) => e.file)).toContain(join(resolve(cwd), 'b.cpp'))
    expect(mgr.running()).toBe(1)
    // pyright bekommt die Einstellungen nach initialize
    await writeFile(join(cwd, 'x.py'), '# KONFIG_X\n')
    const d3 = await mgr.diagnostics(cwd, join(cwd, 'x.py'))
    const seen3 = JSON.parse(d3!.errors[0].message.slice(7))
    expect(seen3.settings.python.analysis.extraPaths).toEqual([resolve(cwd)])
    // Doktor zeigt, was automatisch eingestellt wurde
    const inst = mgr.installed()
    expect(inst.find((s) => s.id === 'clangd')?.note).toBe('Flags automatisch erzeugt (c++17, 1 Include-Pfad)')
    const doc = lspItem('win32', { enabled: true, servers: inst.map((s) => ({ ...s, label: s.id })) })
    expect(doc.detail).toContain('clangd: Flags automatisch erzeugt (c++17, 1 Include-Pfad)')
    expect(doc.detail).toContain('pyright: Suchpfade .')
    expect((await readdir(cwd)).sort()).toEqual(['a.cpp', 'b.cpp', 'x.py'])
  })
})
