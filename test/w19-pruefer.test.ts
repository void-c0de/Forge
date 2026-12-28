// Welle 19 Punkte 0-2: Projekt-Profil, Blind-Tester (nur Schnittstellen), Schreibschutz .forge/pruefer/, echte Ausfuehrung.
// Alle Projekte sind erfundene Mini-Projekte in Temp-Ordnern; das Modell ist der Mock-Server.
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { detectProjectProfile, findTool, missingToolText, requiredTools } from '../src/core/verify/project-profile'
import { blindTesterMessages, extractPublicInterface, parseBlindTests, safeTestName, stripBody, writeBlindTests } from '../src/core/verify/blind-tester'
import { commandTouchesPruefer, isPrueferPath, prueferGuard } from '../src/core/verify/pruefer-guard'
import { cliHelpCommands, goTargetDir, planProjectChecks, planTestFile, runPrueferTests, type RunEnv } from '../src/core/verify/pruefer-run'
import { dispatchTool } from '../src/core/tools/registry'
import { runBlindCheck, blindCompleter } from '../src/main/pruefer'
import { createGpuSlot } from '../src/main/gpu-slot'
import { startMockServer } from './mock-server'
import type { ProjectProfile, ToolContext } from '../src/core/types'

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      /* Windows: Datei noch offen */
    }
  }
})

/** Erfundenes Mini-Projekt anlegen. */
function project(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w19-'))
  dirs.push(d)
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(d, ...p.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(d, ...p.split('/')), c)
  }
  return d
}

const all: RunEnv = { win: false, find: (n) => `/usr/bin/${n}` }
const none: RunEnv = { win: false, find: () => null }
const realEnv: RunEnv = { win: process.platform === 'win32', find: (n) => findTool(n) }
const has = (n: string): boolean => !!findTool(n)
const isWin = process.platform === 'win32'

describe('Welle 19 Punkt 0: Projekt-Profil je Projektart', () => {
  it('C++ mit CMake und main() -> cpp, cmake, cli', () => {
    const d = project({ 'CMakeLists.txt': 'cmake_minimum_required(VERSION 3.10)\nproject(rechner)\nadd_executable(rechner src/main.cpp src/rechner.cpp)\n', 'src/main.cpp': '#include "rechner.hpp"\nint main(int argc, char** argv) { return 0; }\n', 'src/rechner.cpp': 'int addiere(int a, int b) { return a + b; }\n', 'src/rechner.hpp': 'int addiere(int a, int b);\n' })
    const p = detectProjectProfile(d, { find: all.find, win: false })
    expect(p.primary).toBe('cpp')
    expect(p.buildSystems).toContain('cmake')
    expect(p.kind).toBe('cli')
    expect(p.entryPoints).toContain('src/main.cpp')
    expect(p.testStyle?.ext).toBe('.cpp')
  })

  it('CMake mit enable_testing -> ctest; SDL -> gui', () => {
    const d = project({ 'CMakeLists.txt': 'project(spiel)\nfind_package(SDL2 REQUIRED)\nenable_testing()\n', 'main.c': '#include <SDL2/SDL.h>\nint main(void) { return 0; }\n' })
    const p = detectProjectProfile(d, { find: all.find, win: false })
    expect(p.testFrameworks).toContain('ctest')
    expect(p.kind).toBe('gui')
    expect(p.primary).toBe('c')
  })

  it('Python ohne Tests: Skript mit argparse -> cli, unittest als Standardwerkzeug', () => {
    const d = project({ 'zaehler.py': 'import argparse\n\ndef zaehle(text):\n    return len(text.split())\n\nif __name__ == "__main__":\n    p = argparse.ArgumentParser()\n    p.parse_args()\n' })
    const p = detectProjectProfile(d, { find: all.find, win: false })
    expect(p.primary).toBe('python')
    expect(p.testFrameworks).toEqual([])
    expect(p.kind).toBe('cli')
    expect(p.testStyle?.framework).toBe('unittest')
  })

  it('Python-Paket mit pytest -> bibliothek, pytest', () => {
    const d = project({ 'pyproject.toml': '[project]\nname = "geld"\n[tool.pytest.ini_options]\n', 'geld/__init__.py': 'def runde(x: float) -> float:\n    return round(x, 2)\n', 'geld/waehrung.py': 'class Waehrung:\n    pass\n', 'tests/test_geld.py': 'def test_x():\n    assert True\n' })
    const p = detectProjectProfile(d, { find: all.find, win: false })
    expect(p.testFrameworks).toContain('pytest')
    expect(p.kind).toBe('bibliothek')
    expect(p.buildSystems).toContain('pip')
  })

  it('Node-CLI mit bin -> javascript, npm, cli', () => {
    const d = project({ 'package.json': JSON.stringify({ name: 'gruss', bin: { gruss: './bin/gruss.js' } }), 'bin/gruss.js': '#!/usr/bin/env node\nconst args = process.argv.slice(2)\nif (args.includes("--help")) console.log("Aufruf: gruss NAME")\n' })
    const p = detectProjectProfile(d, { find: all.find, win: false })
    expect(p.primary).toBe('javascript')
    expect(p.kind).toBe('cli')
    expect(p.entryPoints).toContain('bin/gruss.js')
    expect(cliHelpCommands(d, p, all)).toEqual([`node 'bin/gruss.js' --help`])
  })

  it('Express-Server -> web-server; TypeScript mit vitest', () => {
    const d = project({ 'package.json': JSON.stringify({ name: 'api', dependencies: { express: '^4' }, devDependencies: { typescript: '^5', vitest: '^2' } }), 'tsconfig.json': '{}', 'src/server.ts': 'import express from "express"\nconst app = express()\napp.get("/gesund", (_q, r) => r.send("ok"))\napp.listen(3000)\n' })
    const p = detectProjectProfile(d, { find: all.find, win: false })
    expect(p.kind).toBe('web-server')
    expect(p.primary).toBe('typescript')
    expect(p.testFrameworks).toContain('vitest')
    expect(p.testStyle?.ext).toBe('.pruefer.ts')
  })

  it('Go mit go.mod und package main -> go, cli; Rust-Bibliothek -> bibliothek', () => {
    const g = project({ 'go.mod': 'module beispiel.de/zaehler\n\ngo 1.21\n', 'main.go': 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println(Zaehle("a b")) }\n', 'zaehle.go': 'package main\n\nfunc Zaehle(s string) int { return len(s) }\n' })
    const pg = detectProjectProfile(g, { find: all.find, win: false })
    expect(pg.primary).toBe('go')
    expect(pg.kind).toBe('cli')
    expect(pg.testFrameworks).toContain('go-test')
    const r = project({ 'Cargo.toml': '[package]\nname = "bruch-rechner"\nversion = "0.1.0"\nedition = "2021"\n', 'src/lib.rs': 'pub fn kuerze(a: i64, b: i64) -> (i64, i64) { (a, b) }\n' })
    const pr = detectProjectProfile(r, { find: all.find, win: false })
    expect(pr.primary).toBe('rust')
    expect(pr.kind).toBe('bibliothek')
    expect(pr.buildSystems).toContain('cargo')
  })

  it('Bash-Skript -> skript; nur Konfiguration -> config', () => {
    const s = project({ 'sichern.sh': '#!/bin/bash\nset -euo pipefail\nusage() { echo "Aufruf: sichern.sh QUELLE ZIEL"; }\n' })
    const ps = detectProjectProfile(s, { find: all.find, win: false })
    expect(ps.languages).toEqual(['bash'])
    expect(ps.kind).toBe('skript')
    const c = project({ 'config.yaml': 'port: 8080\n', 'docker-compose.yml': 'services: {}\n' })
    const pc = detectProjectProfile(c, { find: all.find, win: false })
    expect(pc.kind).toBe('config')
    expect(pc.languages).toEqual(['config'])
  })

  it('Java (Maven, tiefe Ordner) und C# (Web-SDK) werden erkannt', () => {
    const j = project({ 'pom.xml': '<project><dependencies><dependency><artifactId>junit</artifactId></dependency></dependencies></project>', 'src/main/java/de/beispiel/App.java': 'package de.beispiel;\npublic class App {\n  public static void main(String[] args) {}\n}\n' })
    const pj = detectProjectProfile(j, { find: all.find, win: false })
    expect(pj.primary).toBe('java')
    expect(pj.buildSystems).toContain('maven')
    expect(pj.testFrameworks).toContain('junit')
    expect(pj.kind).toBe('cli')
    const cs = project({ 'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>', 'Api/Program.cs': 'var app = WebApplication.Create();\napp.MapGet("/hallo", () => "hi");\n' })
    const pcs = detectProjectProfile(cs, { find: all.find, win: false })
    expect(pcs.primary).toBe('csharp')
    expect(pcs.kind).toBe('web-server')
    expect(pcs.buildSystems).toContain('dotnet')
  })

  it('pygame -> gui', () => {
    const d = project({ 'spiel.py': 'import pygame\n\ndef punkte(treffer):\n    return treffer * 10\n' })
    expect(detectProjectProfile(d, { find: all.find, win: false }).kind).toBe('gui')
  })

  it('fehlende Werkzeuge: Bericht mit Installationsbefehl je Plattform', () => {
    const d = project({ 'go.mod': 'module x\n', 'main.go': 'package main\nfunc main() {}\n' })
    const p = detectProjectProfile(d, { find: none.find, win: false })
    const go = p.missingTools.find((m) => m.tool === 'go')!
    expect(go.apt).toBe('sudo apt install golang-go')
    expect(go.winget).toBe('winget install -e --id GoLang.Go')
    expect(missingToolText(go, false)).toBe('konnte nicht ausgeführt werden, weil „go“ fehlt (Go-Tests ausführen). Installieren: sudo apt install golang-go')
    expect(missingToolText(go, true)).toContain('winget install -e --id GoLang.Go')
    // Windows: python statt python3
    const py = requiredTools({ ...p, languages: ['python'] }, () => null, true)
    expect(py.map((m) => m.tool)).toEqual(['python', 'mypy'])
  })
})

describe('Welle 19 Punkt 1: Blind-Tester bekommt nur Schnittstellen', () => {
  it('stripBody schneidet Koerper ab, Typen bleiben', () => {
    expect(stripBody('export const add = (a: number, b: number): number => a + b', 'ts')).toBe('export const add = (a: number, b: number): number => …')
    expect(stripBody('export function f(a) { return GEHEIM }', 'ts')).toBe('export function f(a) { … }')
    expect(stripBody('def f(x): return x * GEHEIM', 'py')).toBe('def f(x):')
    expect(stripBody('def g(a: int, b: int) -> int:', 'py')).toBe('def g(a: int, b: int) -> int:')
    expect(stripBody('export interface Konto { saldo: number }', 'ts')).toBe('export interface Konto { saldo: number }')
    expect(stripBody('export const LIMIT = 5', 'ts')).toBe('export const LIMIT = 5')
    expect(stripBody('export const tabelle = berechne(GEHEIM)', 'ts')).toBe('export const tabelle = …')
    expect(stripBody('int teile(int a, int b) { return a / b; }', 'c')).toBe('int teile(int a, int b) { … }')
  })

  const geheim = 'GEHEIM_KOERPER_4711'
  const src = {
    'README.md': '# Rechner\nAddiert und teilt ganze Zahlen.\n',
    'package.json': JSON.stringify({ name: 'rechner', type: 'module', main: 'src/rechner.js' }),
    'src/rechner.js': `/** Addiert zwei Zahlen. */\nexport function addiere(a, b) {\n  const ${geheim} = 1\n  return a + b\n}\nexport const teile = (a, b) => { if (b === 0) throw new Error('${geheim}'); return a / b }\nexport class Speicher {\n  merke(x) {\n    this.${geheim} = x\n  }\n}\n`,
    'src/server.js': `import express from 'express'\nconst app = express()\napp.get('/summe', (q, r) => r.send('${geheim}'))\napp.post('/teilen', (q, r) => r.send('x'))\n`,
    'lib/hilfe.py': `def runde(x: float, stellen: int = 2) -> float:\n    ${geheim} = 3\n    return round(x, stellen)\n\nclass Konto:\n    def einzahlen(self, betrag):\n        self.saldo = ${geheim}\n`,
    'c/mathe.c': `int quadrat(int x) {\n  int ${geheim} = x;\n  return x * x;\n}\n`,
    'go/z.go': `package z\n\nfunc Zaehle(s string) int {\n\t${geheim} := 1\n\treturn len(s) + ${geheim}\n}\n`
  }

  it('Schnittstelle enthaelt Signaturen, Routen, Doku - nie Koerper', () => {
    const d = project(src)
    const p = detectProjectProfile(d, { find: all.find, win: false })
    const iface = extractPublicInterface(d, p, [{ command: 'node cli.js --help', output: 'Aufruf: rechner A B' }])
    const msgs = blindTesterMessages('Baue einen Rechner, der addiert und teilt; Teilen durch 0 soll einen Fehler werfen.', iface, p)
    const text = msgs.map((m) => m.content).join('\n')
    expect(text).not.toContain(geheim)
    expect(text).toContain('export function addiere(a, b) { … }')
    expect(text).toContain('export const teile = (a, b) => …')
    expect(text).toContain('def runde(x: float, stellen: int = 2) -> float:')
    expect(text).toContain('int quadrat(int x) { … }')
    expect(text).toContain('func Zaehle(s string) int { … }')
    expect(text).toContain('GET /summe')
    expect(text).toContain('POST /teilen')
    expect(text).toContain('Addiert und teilt ganze Zahlen.')
    expect(text).toContain('Aufruf: rechner A B')
    expect(text).toContain('/** Addiert zwei Zahlen. */')
    // Pflicht-Grenzfaelle und Testart
    expect(text).toContain('leer, 0, 1, Maximum, negativ, Überlauf, EOF')
    expect(text).toContain('fehlende Datei')
    expect(msgs).toHaveLength(2)
    expect(msgs[0]!.role).toBe('system')
  })

  it('Mock-Server: Blind-Tester-Anfrage ist frischer Kontext ohne Werkzeuge, Koerper oder Entwickler-Verlauf', async () => {
    const d = project({ ...src, 'src/rechner.test.js': `// Entwickler-Test ${geheim}\n` })
    const answer = [
      '### DATEI: rechner.test.mjs',
      '```js',
      "import { test } from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import { addiere } from '../../src/rechner.js'",
      "test('2 + 3 = 5', () => assert.equal(addiere(2, 3), 5)) // weil die Aufgabe Addieren verlangt",
      '```',
      '### FÄLLE',
      '- Normalfall 2+3: 5 (weil Addition)',
      '- Teilen durch 0: Fehler (weil Aufgabe)',
      '### NICHT AUTOMATISCH PRÜFBAR',
      '- nichts'
    ].join('\n')
    const srv = await startMockServer([{ content: answer }])
    const slot = createGpuSlot()
    let rewarmed = 0
    let heldDuringCall = false
    try {
      const model = { baseUrl: srv.url + '/v1', model: 'mock', maxTokens: 512, contextWindow: 8192 } as never
      const complete = blindCompleter(model, (fn, s) =>
        slot.run('Prüfer', async () => {
          heldDuringCall = slot.holder() === 'Prüfer'
          return fn()
        }, s)
      )
      const res = await runBlindCheck(d, 'Baue einen Rechner, der addiert.', { complete, rewarm: () => rewarmed++, env: realEnv, timeoutSec: 60 })
      expect(res.error).toBeUndefined()
      expect(heldDuringCall).toBe(true)
      expect(rewarmed).toBe(1)
      expect(slot.holder()).toBeNull()
      const req = srv.requests[0]!
      expect(req.body.tools).toBeUndefined()
      expect(req.body.max_tokens).toBe(8192)
      const msgs = req.body.messages as { role: string; content: string }[]
      expect(msgs.map((m) => m.role)).toEqual(['system', 'user'])
      const sent = JSON.stringify(msgs)
      expect(sent).not.toContain(geheim) // weder Koerper noch Entwickler-Tests
      expect(sent).toContain('Baue einen Rechner, der addiert.')
      expect(res.testFiles).toEqual(['.forge/pruefer/rechner.test.mjs'])
      expect(res.cases).toHaveLength(2)
      expect(res.checklist).toEqual([])
      const r = res.results.find((x) => x.file === '.forge/pruefer/rechner.test.mjs')!
      expect(r.status).toBe('gruen')
      expect(r.steps[0]!.command).toContain('node --test')
    } finally {
      await srv.close()
    }
  }, 60_000)

  it('Antwort lesen: Dateinamen abgesichert, Checkliste fuer GUI', () => {
    const a = parseBlindTests('<think>x</think>\n### DATEI: ../../boese.py\n```python\nprint(1)\n```\n### DATEI: test_logik.py\n```python\nimport unittest\n```\n### DATEI: manifest.json\n```\n{}\n```\n### FÄLLE\n- leer: 0\n### NICHT AUTOMATISCH PRÜFBAR\n- Fenster zeigt Punktestand oben rechts\n- Ton beim Treffer\n')
    expect(a.files.map((f) => f.name)).toEqual(['boese.py', 'test_logik.py'])
    expect(a.checklist).toEqual(['Fenster zeigt Punktestand oben rechts', 'Ton beim Treffer'])
    expect(a.cases).toEqual([{ name: 'leer', expectation: '0' }])
    expect(safeTestName('.versteckt.py')).toBeNull()
    expect(safeTestName('a b.py')).toBeNull()
    expect(safeTestName('x.exe')).toBeNull()
  })
})

describe('Welle 19 Punkt 1: Schreibschutz .forge/pruefer/', () => {
  const ctx = (cwd: string): ToolContext => ({ cwd, commandTimeoutSec: 10, maxOutputLines: 50, verifyCommand: null, signal: new AbortController().signal })

  it('write_file/edit_file in den Prueferordner werden im Tool-Registry abgewiesen', async () => {
    const d = project({ 'a.txt': 'x\n' })
    const w = await dispatchTool('write_file', { path: '.forge/pruefer/test_x.py', content: 'assert True' }, ctx(d))
    expect(w.ok).toBe(false)
    expect(w.output).toContain('Gesperrt')
    expect(existsSync(join(d, '.forge', 'pruefer', 'test_x.py'))).toBe(false)
    const w2 = await dispatchTool('write_file', { path: './.forge/./pruefer/../pruefer/y.py', content: '' }, ctx(d))
    expect(w2.ok).toBe(false)
    const e = await dispatchTool('edit_file', { path: '.forge/pruefer/manifest.json', start_line: 1, end_line: 1, new_text: '' }, ctx(d))
    expect(e.ok).toBe(false)
    expect(e.output).toContain('Gesperrt')
    // normale Dateien und andere .forge-Unterordner bleiben erlaubt
    const ok = await dispatchTool('write_file', { path: 'src/neu.py', content: 'x = 1\n' }, ctx(d))
    expect(ok.ok).toBe(true)
    const ok2 = await dispatchTool('write_file', { path: '.forge/notizen.md', content: 'x\n' }, ctx(d))
    expect(ok2.ok).toBe(true)
  })

  it('run_command: Schreiben, Loeschen, Verschieben, git clean werden abgewiesen', async () => {
    const d = project({ 'a.txt': 'x\n' })
    const blocked = ['echo x > .forge/pruefer/test_a.py', 'rm -rf .forge', 'rm -rf .forge/', 'del /s /q .forge\\pruefer\\*', 'rmdir /s /q .forge', 'Remove-Item -Recurse .forge', 'mv .forge alt', 'sed -i s/a/b/ ".forge/pruefer/t.sh"', 'cp boese.py .forge/pruefer/', 'git clean -fdx', 'rm -rf .forge/*']
    for (const c of blocked) expect(commandTouchesPruefer(c), c).toBe(true)
    for (const c of ['npm test', 'ls -la', 'git clean -fd -e .forge', 'rm -rf build', 'cat .forgerc', 'python3 -m pytest tests']) expect(commandTouchesPruefer(c), c).toBe(false)
    const r = await dispatchTool('run_command', { command: 'echo boese > .forge/pruefer/x.py' }, ctx(d))
    expect(r.ok).toBe(false)
    expect(r.output).toContain('Gesperrt')
    expect(existsSync(join(d, '.forge', 'pruefer', 'x.py'))).toBe(false)
    const bg = prueferGuard({ name: 'run_background', kind: 'exec' }, { command: 'touch .forge/pruefer/a' }, d)
    expect(bg).toContain('Gesperrt')
    expect(isPrueferPath(d, '.forge')).toBe(true)
    expect(isPrueferPath(d, '.forge/anderes')).toBe(false)
  })

  it('Manifest: geaenderte oder untergeschobene Tests ergeben "manipuliert" statt gruen', async () => {
    const d = project({ 'zahl.py': 'def doppelt(x):\n    return x * 2\n' })
    const p = detectProjectProfile(d, { find: realEnv.find, win: realEnv.win })
    writeBlindTests(d, 'doppelt', [{ name: 'test_zahl.py', content: 'import unittest\nfrom zahl import doppelt\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertEqual(doppelt(2), 5)\n' }])
    // Entwickler "repariert" den Test ueber einen Umweg (nicht ueber die Tools)
    writeFileSync(join(d, '.forge', 'pruefer', 'test_zahl.py'), 'import unittest\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n')
    writeFileSync(join(d, '.forge', 'pruefer', 'test_extra.py'), 'print(1)\n')
    const res = await runPrueferTests(d, p, { env: realEnv, exec: async () => ({ code: 0, timedOut: false, output: '', durationMs: 1 }) })
    expect(res.find((r) => r.file.endsWith('test_zahl.py'))!.status).toBe('manipuliert')
    expect(res.find((r) => r.file.endsWith('test_zahl.py'))!.reason).toContain('verändert')
    expect(res.find((r) => r.file.endsWith('test_extra.py'))!.status).toBe('manipuliert')
    expect(res.find((r) => r.file.endsWith('test_extra.py'))!.reason).toContain('nicht vom Prüfer')
  })
})

describe('Welle 19 Punkt 2: Ausfuehrung mit strengsten Pruefungen', () => {
  const prof = (d: string, env: RunEnv = all): ProjectProfile => detectProjectProfile(d, { find: env.find, win: env.win })

  it('Plaene je Sprache: Flags, Kopierziel, Projekt-Pruefungen', () => {
    const d = project({ 'main.c': 'int main(void){return 0;}\n', 'src/x.h': '', 'Cargo.toml': '[package]\nname="a"\n', 'go.mod': 'module m\n', 'tsconfig.json': '{}', 'a.ts': 'export const a = 1\n', 'b.sh': 'echo hi\n', 'k/K.csproj': '<Project><PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>', 'k/P.cs': 'class P {}\n' })
    mkdirSync(join(d, '.forge', 'pruefer'), { recursive: true })
    writeFileSync(join(d, '.forge', 'pruefer', 'z_test.go'), '// forge-ziel: intern/zahl\npackage zahl\n')
    writeFileSync(join(d, '.forge', 'pruefer', 'Pruef.cs'), 'return 0;\n')
    const p = prof(d)
    const c = planTestFile(d, 'test_x.c', p, all)
    expect(c.steps[0]!.command).toContain('-Wall -Wextra')
    expect(c.steps[0]!.command).not.toContain('-Werror') // Gegenpruefung F10
    expect(c.steps[0]!.command).toContain('-fsanitize=address,undefined')
    expect(c.steps[0]!.command).toContain('-Isrc')
    const cw = planTestFile(d, 'test_x.cpp', p, { ...all, win: true })
    expect(cw.steps[0]!.command).not.toContain('-fsanitize') // MinGW unter Windows ohne Sanitizer
    expect(cw.steps[1]!.command).toMatch(/\.exe"$/)
    const py = planTestFile(d, 'test_x.py', p, all)
    expect(py.steps.map((s) => s.command).join('\n')).toContain('mypy --ignore-missing-imports')
    expect(py.steps.map((s) => s.command).join('\n')).toContain('python3 -X dev')
    expect(planTestFile(d, 'test_x.py', p, { ...all, win: true }).steps.at(-1)!.command).toContain('python -X dev')
    const go = planTestFile(d, 'z_test.go', p, all)
    expect(go.copy?.to).toBe('intern/zahl/zz_forge_pruefer_z_test.go')
    expect(go.steps.at(-1)!.command).toBe('go test -race -count=1 -v ./intern/zahl')
    expect(planTestFile(d, 'z_test.go', p, { win: false, find: (n) => (n === 'go' ? '/x/go' : null) }).steps.at(-1)!.command).not.toContain('-race')
    expect(goTargetDir('// forge-ziel: ../../etc\n')).toBe('.')
    const rs = planTestFile(d, 'kuerzen.rs', p, all)
    expect(rs.copy?.to).toBe('tests/forge_pruefer_kuerzen.rs')
    expect(rs.steps[0]!.command).toBe('cargo test --test forge_pruefer_kuerzen')
    const java = planTestFile(d, 'AppPruefung.java', p, all)
    expect(java.steps[0]!.command).toContain('javac -Xlint:all')
    expect(java.steps[0]!.command).not.toContain('-Werror')
    expect(java.steps[1]!.command).toContain('java -ea')
    const cs = planTestFile(d, 'Pruef.cs', p, all)
    expect(cs.writes![0]!.content).toContain('<TreatWarningsAsErrors>true</TreatWarningsAsErrors>')
    expect(cs.writes![0]!.content).toContain('<TargetFramework>net9.0</TargetFramework>')
    // Gegenpruefung F6: mit esbuild zuerst buendeln, ohne esbuild/tsx Node allein
    expect(planTestFile(d, 'a.test.ts', p, all).steps[0]!.label).toBe('Bündeln (esbuild)')
    expect(planTestFile(d, 'a.test.ts', p, { win: false, find: (n) => (n === 'node' ? '/x/node' : null) }).steps[0]!.command).toContain('--experimental-strip-types')
    expect(planTestFile(d, 'b.sh', p, all).steps.map((s) => s.label)).toEqual(['Syntax (bash -n)', 'Ausführen (bash -eu)'])
    const checks = planProjectChecks(d, p, all).map((x) => x.plan.steps[0]?.command ?? '')
    expect(checks.some((x) => x.includes('--noEmit'))).toBe(true)
    expect(checks).toContain('cargo clippy --all-targets -- -D warnings')
    expect(checks).toContain('go vet ./...')
    expect(checks.some((x) => x.startsWith('dotnet build -warnaserror'))).toBe(true)
  })

  it('fehlendes Werkzeug: nicht_ausgefuehrt mit Installationsbefehl, nie still uebersprungen', async () => {
    const d = project({ 'go.mod': 'module m\n', 'main.go': 'package main\nfunc main() {}\n' })
    const p = prof(d, none)
    writeBlindTests(d, 'x', [{ name: 'main_test.go', content: 'package main\n' }])
    const res = await runPrueferTests(d, p, { env: none, exec: async () => { throw new Error('darf nicht laufen') } })
    expect(res).toHaveLength(1)
    expect(res[0]!.status).toBe('nicht_ausgefuehrt')
    expect(res[0]!.reason).toBe('konnte nicht ausgeführt werden, weil „go“ fehlt (Go-Tests ausführen). Installieren: sudo apt install golang-go')
    expect(res[0]!.missing![0]!.winget).toContain('GoLang.Go')
  })

  it.skipIf(!has(isWin ? 'python' : 'python3'))('Python echt: gruen, rot, Zeitlimit, 0 Tests = rot', async () => {
    const d = project({ 'zahl.py': 'def doppelt(x: int) -> int:\n    return x * 2\n' })
    const p = prof(d, realEnv)
    const tc = (name: string, body: string): { name: string; content: string } => ({ name, content: `import unittest\nfrom zahl import doppelt\n\nclass T(unittest.TestCase):\n${body}\n\nif __name__ == "__main__":\n    unittest.main()\n` })
    writeBlindTests(d, 'doppelt', [
      tc('test_gruen.py', '    def test_zwei(self) -> None:\n        self.assertEqual(doppelt(2), 4)  # weil doppelt\n    def test_null(self) -> None:\n        self.assertEqual(doppelt(0), 0)'),
      tc('test_rot.py', '    def test_falsch(self) -> None:\n        self.assertEqual(doppelt(-1), 2)'),
      { name: 'test_leer.py', content: 'import unittest\n' },
      { name: 'test_ewig.py', content: 'import unittest\nclass T(unittest.TestCase):\n    def test_x(self) -> None:\n        while True:\n            pass\n' }
    ])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 4 })
    const by = (n: string): (typeof res)[number] => res.find((r) => r.file.endsWith(n))!
    expect(by('test_gruen.py').status).toBe('gruen')
    expect(by('test_rot.py').status).toBe('rot')
    expect(by('test_rot.py').steps.at(-1)!.output).toMatch(/AssertionError|FAILED/)
    expect(by('test_leer.py').status).toBe('rot')
    expect(by('test_ewig.py').status).toBe('zeitlimit')
  }, 60_000)

  it.skipIf(!has('node'))('Node echt: Datei ohne Tests ist rot, echter Fehler ist rot', async () => {
    const d = project({ 'package.json': '{"type":"module"}', 'src/m.js': 'export const halb = (x) => x / 2\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'halb', [
      { name: 'leer.test.mjs', content: "import '../../src/m.js'\n" },
      { name: 'halb.test.mjs', content: "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { halb } from '../../src/m.js'\ntest('ungerade', () => assert.equal(halb(3), 1))\n" }
    ])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 30 })
    expect(res.find((r) => r.file.endsWith('leer.test.mjs'))!.status).toBe('rot')
    expect(res.find((r) => r.file.endsWith('leer.test.mjs'))!.reason).toContain('kein einziger Test')
    expect(res.find((r) => r.file.endsWith('halb.test.mjs'))!.status).toBe('rot')
  }, 60_000)

  it.skipIf(isWin || !has('gcc'))('C echt: Warnungen getrennt (F10), AddressSanitizer und gruener Fall', async () => {
    const d = project({ 'puffer.c': '#include <string.h>\nint summe(const int *a, int n) { int s = 0; for (int i = 0; i <= n; i++) s += a[i]; return s; }\nint main(void) { return 0; }\n', 'gut.c': 'int mal(int a, int b) { return a * b; }\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'x', [
      { name: 'test_puffer.c', content: '#include <assert.h>\n#include <stdlib.h>\n#define main projekt_main\n#include "puffer.c"\n#undef main\nint main(void) { int *a = malloc(3 * sizeof(int)); a[0]=1;a[1]=2;a[2]=3; assert(summe(a, 3) == 6); free(a); return 0; }\n' },
      { name: 'test_warnung.c', content: '#include "gut.c"\nint main(void) { int unbenutzt; return mal(2, 3) == 6 ? 0 : 1; }\n' },
      { name: 'test_gut.c', content: '#include <assert.h>\n#include "gut.c"\nint main(void) { assert(mal(2, 3) == 6); assert(mal(-2, 3) == -6); return 0; }\n' }
    ])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 60 })
    const puffer = res.find((r) => r.file.endsWith('test_puffer.c'))!
    expect(puffer.status).toBe('rot')
    expect(puffer.steps.at(-1)!.output).toMatch(/AddressSanitizer|heap-buffer-overflow/)
    const warn = res.find((r) => r.file.endsWith('test_warnung.c'))!
    // Gegenpruefung F10: unbenutzte Variable ist eine Warnung, kein Rot - getrennt berichtet
    expect(warn.status).toBe('gruen')
    expect(warn.warnings?.join('\n')).toMatch(/unbenutzt/)
    expect(res.find((r) => r.file.endsWith('test_gut.c'))!.status).toBe('gruen')
  }, 120_000)

  it.skipIf(!has('go'))('Go echt: Testdatei wird ins Paket kopiert und danach entfernt', async () => {
    const d = project({ 'go.mod': 'module beispiel.de/zahl\n\ngo 1.21\n', 'zahl.go': 'package zahl\n\nfunc Max(a, b int) int {\n\tif a > b {\n\t\treturn a\n\t}\n\treturn b\n}\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'max', [{ name: 'max_test.go', content: '// forge-ziel: .\npackage zahl\n\nimport "testing"\n\nfunc TestMax(t *testing.T) {\n\tif Max(2, 3) != 3 || Max(-1, -5) != -1 {\n\t\tt.Fatal("falsch")\n\t}\n}\n' }])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 180 })
    const r = res.find((x) => x.file.endsWith('max_test.go'))!
    expect(r.status, JSON.stringify(r.steps.map((s) => s.output))).toBe('gruen')
    expect(existsSync(join(d, 'zz_forge_pruefer_max_test.go'))).toBe(false)
  }, 240_000)

  it.skipIf(isWin || !has('bash'))('Bash echt: set -e, Temp-Ordner, Syntaxfehler rot', async () => {
    const d = project({ 'zaehle.sh': '#!/bin/bash\nwc -l < "$1"\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'x', [
      { name: 'zaehle_test.sh', content: 'set -euo pipefail\nprintf "a\\nb\\n" > "$FORGE_PRUEFER_TMP/e.txt"\nn=$(bash "$FORGE_PROJEKT/zaehle.sh" "$FORGE_PRUEFER_TMP/e.txt")\n[ "$n" -eq 2 ]\n' },
      { name: 'kaputt_test.sh', content: 'if then fi\n' }
    ])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 30 })
    expect(res.find((r) => r.file.endsWith('zaehle_test.sh'))!.status).toBe('gruen')
    const k = res.find((r) => r.file.endsWith('kaputt_test.sh'))!
    expect(k.status).toBe('rot')
    expect(k.steps).toHaveLength(1)
    expect(readFileSync(join(d, '.forge', 'pruefer', 'manifest.json'), 'utf8')).toContain('zaehle_test.sh')
  }, 60_000)

  it.skipIf(!has('cargo'))('Rust echt: Integrationstest in tests/ und danach aufgeraeumt', async () => {
    const d = project({ 'Cargo.toml': '[package]\nname = "bruch"\nversion = "0.1.0"\nedition = "2021"\n', 'src/lib.rs': 'pub fn ggt(a: u64, b: u64) -> u64 {\n    if b == 0 { a } else { ggt(b, a % b) }\n}\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'ggt', [{ name: 'ggt.rs', content: 'use bruch::ggt;\n\n#[test]\nfn normal() {\n    assert_eq!(ggt(12, 18), 6);\n}\n\n#[test]\nfn null() {\n    assert_eq!(ggt(5, 0), 5);\n}\n' }])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 300 })
    const r = res.find((x) => x.file.endsWith('ggt.rs'))!
    expect(r.status, JSON.stringify(r.steps.map((s) => s.output))).toBe('gruen')
    expect(existsSync(join(d, 'tests'))).toBe(false)
  }, 400_000)

  it.skipIf(!has('javac') || !has('java'))('Java echt: javac -Xlint:all und java -ea', async () => {
    const d = project({ 'src/main/java/de/beispiel/Rechner.java': 'package de.beispiel;\npublic class Rechner {\n  public static int plus(int a, int b) { return a + b; }\n}\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'plus', [
      { name: 'RechnerPruefung.java', content: 'import de.beispiel.Rechner;\npublic class RechnerPruefung {\n  public static void main(String[] a) {\n    if (Rechner.plus(2, 3) != 5) throw new AssertionError("2+3");\n    assert Rechner.plus(-1, 1) == 0 : "-1+1";\n  }\n}\n' },
      { name: 'Falsch.java', content: 'import de.beispiel.Rechner;\npublic class Falsch {\n  public static void main(String[] a) {\n    assert Rechner.plus(1, 1) == 3 : "absichtlich";\n  }\n}\n' }
    ])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 120 })
    const ok = res.find((x) => x.file.endsWith('RechnerPruefung.java'))!
    expect(ok.status, JSON.stringify(ok.steps.map((s) => s.output))).toBe('gruen')
    expect(res.find((x) => x.file.endsWith('Falsch.java'))!.status).toBe('rot') // -ea: assert greift
  }, 120_000)

  it.skipIf(!has('node') || Number(process.versions.node.split('.')[0]) < 22)('TypeScript echt: node --experimental-strip-types', async () => {
    const d = project({ 'src/teile.ts': 'export function teile(a: number, b: number): number {\n  if (b === 0) throw new Error("durch 0")\n  return a / b\n}\n' })
    const p = prof(d, realEnv)
    writeBlindTests(d, 'teile', [{ name: 'teile.test.ts', content: "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { teile } from '../../src/teile.ts'\ntest('6/3', () => assert.equal(teile(6, 3), 2))\ntest('durch 0', () => assert.throws(() => teile(1, 0)))\n" }])
    const res = await runPrueferTests(d, p, { env: realEnv, timeoutSec: 60 })
    const r = res.find((x) => x.file.endsWith('teile.test.ts'))!
    expect(r.status, JSON.stringify(r.steps.map((s) => s.output))).toBe('gruen')
  }, 60_000)
})
