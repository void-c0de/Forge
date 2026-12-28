// Welle 17: Compile-Gate schaerfen - abhaengige Dateien eines Headers, harter Riegel beim Abschluss, Abschluss-Build mit Linken,
// gekuerzte Meldung an das Modell. Nur erfundene Mini-Projekte.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { syntaxCheck, findDependents, shortenCompilerOutput, finalBuildPlan, runFinalBuild, verifyCoversBuild, DEPENDENTS_MAX } from '@core/tools/syntax'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_COMPILE_PREFIX, HARNESS_SYNTAX_PREFIX, type RunEvent, type RunOptions, type ChatMessage } from '@core/types'

let cwd: string
let srv: MockServer | null = null
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w17-'))
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

function has(cmd: string): boolean {
  try {
    execSync(cmd, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const hasGpp = has('g++ --version')
const hasMake = process.platform !== 'win32' && has('make --version')

async function put(rel: string, text: string): Promise<string> {
  const abs = join(cwd, rel)
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, text)
  return abs
}

// Fehler erst bei Benutzung sichtbar: initializer_list hat weder operator[] noch empty(); die Schablone wird erst beim Aufruf
// instanziert - die Einzelpruefung des Headers (leere .cpp mit #include) ist gruen
const SUMME_BAD = `#pragma once
#include <cstdint>
#include <cstddef>
#include <initializer_list>
template <typename T, typename U = uintptr_t>
T sum_all(U base, std::initializer_list<U> values) {
  if (values.empty()) return T{};
  U p = base;
  for (std::size_t i = 0; i < values.size(); ++i) p += values[i];
  return static_cast<T>(p);
}
`
const SUMME_GOOD = `#pragma once
#include <cstdint>
#include <initializer_list>
template <typename T, typename U = uintptr_t>
T sum_all(U base, std::initializer_list<U> values) {
  U p = base;
  for (U o : values) p += o;
  return static_cast<T>(p);
}
`
const MAIN = '#include <num/summe.h>\nint main() { return sum_all<int>(1, {2, 3}); }\n'

describe('Welle 17 Punkt 1: abhaengige Dateien eines Headers', () => {
  it('findDependents: "…/summe.h", "summe.h", <num/summe.h>; node_modules/build*/.git/third_party ausgelassen; Tests zuerst', async () => {
    const h = await put('include/num/summe.h', SUMME_GOOD)
    await put('src/a.cpp', '#include "../include/num/summe.h"\n')
    await put('include/num/b.cc', '#include "summe.h"\n')
    await put('src/c.cpp', '#include <num/summe.h>\n')
    await put('tests/t.cpp', '  #  include "num/summe.h"\n')
    await put('src/other.cpp', '#include "summe.h"\n') // src/summe.h gibt es nicht -> nicht derselbe Header
    await put('other/summe.h', '#pragma once\n')
    await put('other/x.cpp', '#include "summe.h"\n') // bindet other/summe.h ein
    await put('src/none.cpp', '// #include <num/summe.h> steht nur im Kommentar\nint x;\n')
    for (const d of ['node_modules/p', 'build', 'build-release', '.git', 'third_party/lib']) await put(`${d}/z.cpp`, '#include <num/summe.h>\n')
    const rel = (await findDependents(h, cwd)).map((p) => p.slice(cwd.length + 1).split('\\').join('/'))
    expect(rel).toEqual(['tests/t.cpp', 'include/num/b.cc', 'src/a.cpp', 'src/c.cpp'])
  })
  it('Header ohne Nutzer -> nur die Einzelpruefung, keine Angabe zu einbindenden Dateien', async () => {
    const h = await put('lonely.h', '#pragma once\nint f();\n')
    const r = await syntaxCheck(h, cwd, undefined, undefined, { dependents: true })
    expect(r.dependents).toBeUndefined()
    if (hasGpp) expect(r).toMatchObject({ ok: true, tool: 'g++' })
  })
  it('zyklische Includes (a.h <-> b.h) und Symlink-Schleife: Suche endet', async () => {
    const a = await put('a.h', '#pragma once\n#include "b.h"\n')
    await put('b.h', '#pragma once\n#include "a.h"\n')
    await put('m.cpp', '#include "a.h"\nint main() { return 0; }\n')
    try { execSync(`ln -s "${cwd}" "${join(cwd, 'loop')}"`, { stdio: 'ignore' }) } catch { /* Windows: kein ln */ }
    const deps = await findDependents(a, cwd)
    expect(deps.map((p) => p.slice(cwd.length + 1))).toEqual(['m.cpp'])
  })
  it.skipIf(!hasGpp)('initializer_list-Fehler im Header: allein gruen, mit einbindender .cpp rot und mit Dateinamen', async () => {
    const h = await put('include/num/summe.h', SUMME_BAD)
    await put('src/main.cpp', MAIN)
    // ohne Mitpruefung: Header allein ist gruen (genau die Luecke)
    expect(await syntaxCheck(h, cwd)).toMatchObject({ ok: true })
    const r = await syntaxCheck(h, cwd, undefined, undefined, { dependents: true })
    expect(r).toMatchObject({ ok: false, tool: 'g++' })
    expect(r.dependents).toMatchObject({ red: ['src/main.cpp'], total: 1, more: 0 })
    expect(r.output).toContain('include/num/summe.h: Fehler beim Einbinden in src/main.cpp')
    expect(r.output).toMatch(/no member named .empty./)
    expect(r.output).not.toContain(cwd) // Pfade relativ
    expect(r.brief).toContain('src/main.cpp')
    expect(r.brief).toMatch(/operator\[\]/)
    // repariert -> gruen mit Zahl der eingebundenen Dateien
    await writeFile(h, SUMME_GOOD)
    const g = await syntaxCheck(h, cwd, undefined, undefined, { dependents: true })
    expect(g).toMatchObject({ ok: true })
    expect(g.output).toContain('eingebunden in 1 Datei ok')
  })
  it.skipIf(!hasGpp)(`hoechstens ${DEPENDENTS_MAX} Dateien, Hinweis nennt den Rest`, async () => {
    const h = await put('h.hpp', '#pragma once\ninline int one() { return 1; }\n')
    for (let i = 0; i < 12; i++) await put(`src/f${String(i).padStart(2, '0')}.cpp`, `#include "../h.hpp"\nint f${i}() { return one(); }\n`)
    const r = await syntaxCheck(h, cwd, undefined, undefined, { dependents: true })
    expect(r.ok).toBe(true)
    expect(r.dependents).toMatchObject({ total: 12, more: 2 })
    expect(r.dependents!.checked).toHaveLength(10)
    expect(r.output).toContain('+2 weitere einbindende Dateien nicht geprüft, Limit 10')
  })
})

describe('Welle 17 Punkt 4: Meldung kuerzen', () => {
  it('erste 3 error:-Zeilen mit Codezeile und Caret, Rest als Zahl', () => {
    const out = [
      'In file included from src/main.cpp:1:',
      "include/r.h: In instantiation of 'T f()':",
      'src/main.cpp:2:35:   required from here',
      ...[1, 2, 3, 4, 5].flatMap((n) => [`include/r.h:${n}:3: error: Fehler ${n}`, `    ${n} |   code${n}();`, '      |   ^~~~~', `include/r.h:${n}:3: note: Kandidat`]),
      'compilation terminated.'
    ].join('\n')
    const b = shortenCompilerOutput(out)
    expect(b.match(/error:/g)).toHaveLength(3)
    expect(b).toContain('code1();')
    expect(b).toContain('^~~~~')
    expect(b).not.toContain('Fehler 4')
    expect(b).not.toContain('note:')
    expect(b).toMatch(/\(\+2 weitere Fehler\)$/)
  })
  it('Linkerfehler zaehlen, "ld returned 1" nicht; ohne Fehlerzeile: Anfang der Ausgabe', () => {
    const b = shortenCompilerOutput("/usr/bin/ld: m.o: in function `main':\nm.cpp:(.text+0x5): undefined reference to `missing()'\ncollect2: error: ld returned 1 exit status")
    expect(b).toContain('undefined reference')
    expect(b).not.toContain('weitere')
    expect(shortenCompilerOutput('irgendwas schief')).toBe('irgendwas schief')
  })
})

describe('Welle 17 Punkt 3: Abschluss-Build', () => {
  it('Plan: CMake ohne Cache erst konfigurieren, sonst nur bauen; Makefile; verify deckt den Build ab', async () => {
    expect(finalBuildPlan(cwd)).toBeNull()
    await put('Makefile', 'all:\n\ttrue\n')
    expect(finalBuildPlan(cwd)).toMatchObject({ label: 'make', command: 'make' })
    await put('CMakeLists.txt', 'project(x)\n')
    await mkdir(join(cwd, 'build'))
    expect(finalBuildPlan(cwd)!.command).toBe('cmake -S . -B build && cmake --build build')
    await put('build/CMakeCache.txt', '')
    const p = finalBuildPlan(cwd)!
    expect(p.command).toBe('cmake --build build')
    expect(verifyCoversBuild('cmake --build build && ctest', p)).toBe(true)
    expect(verifyCoversBuild('npm test', p)).toBe(false)
    expect(verifyCoversBuild(undefined, p)).toBe(false)
  })
  it.skipIf(!hasGpp || !hasMake)('Linkerfehler im Makefile-Projekt wird gefunden (gekuerzt)', async () => {
    await put('main.cpp', 'int missing();\nint main() { return missing(); }\n')
    await put('Makefile', 'app: main.cpp\n\tg++ -o app main.cpp\n')
    const b = await runFinalBuild(cwd, finalBuildPlan(cwd)!)
    expect(b.status).toBe('red')
    expect(b.brief).toMatch(/undefined reference to `missing\(\)'/)
  })
  it.skipIf(!hasMake)('Build ueber dem Zeitlimit wird uebersprungen (kein Rot)', async () => {
    await put('Makefile', 'all:\n\tsleep 5\n')
    const b = await runFinalBuild(cwd, finalBuildPlan(cwd)!, 1)
    expect(b.status).toBe('skipped')
    expect(b.note).toContain('nach 1 s abgebrochen')
  })
  it.skipIf(!hasMake)('make ohne Compilerfehler (fehlendes Ziel) -> uebersprungen, kein Rot', async () => {
    await put('Makefile', 'all: gibtsnicht.o\n')
    const b = await runFinalBuild(cwd, finalBuildPlan(cwd)!)
    expect(b.status).toBe('skipped')
  })
})

describe('Welle 17 Punkt 2: harter Riegel beim Abschluss (Agent)', () => {
  async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'w17',
      sessionId: 's17',
      cwd,
      mode: 'auto',
      messages: [],
      userInput: 'Aufgabe.',
      maxToolRounds: 30,
      commandTimeoutSec: 30,
      maxOutputLines: 80,
      compressThresholdPct: 40,
      verifyCommand: `node -e "process.exit(0)"`,
      ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => events.push(e))
    return events
  }
  const done = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
  const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
  const rejects = (ev: RunEvent[]) => userMsgs(ev).filter((c) => c.startsWith(HARNESS_COMPILE_PREFIX))
  const fertig = { content: '## Fertig\nErledigt.' }

  it.skipIf(!hasGpp)('lehnt 3x ab (Liste + gekuerzte Meldung), dann Warnung und incomplete; KV-Praefix bleibt', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int main() { return x; }\n' } }] },
      fertig, fertig, fertig, fertig
    ])
    const r = rejects(ev)
    expect(r).toHaveLength(3)
    expect(r[0]).toContain('(1/3)')
    expect(r[0]).toContain('- main.cpp')
    expect(r[0]).toMatch(/main\.cpp:1:\d+: error/)
    expect(r[2]).toContain('(3/3)')
    expect(done(ev)).toMatchObject({ status: 'incomplete', reason: 'compile_red', verifyGreen: false })
    const notices = ev.filter((e) => e.type === 'message' && e.message.role === 'assistant').map((e) => (e as { message: ChatMessage }).message.content)
    expect(notices.some((c) => c.includes('Kompilierfehler ungelöst') && c.includes('main.cpp'))).toBe(true)
    expect(ev.some((e) => e.type === 'loop_guard' && e.kind === 'compile')).toBe(true)
    // KV-Cache: jede Anfrage beginnt woertlich mit der vorigen (Ablehnung nur angehaengt), Tool-Liste gleich
    const reqs = srv!.requests
    expect(reqs.length).toBeGreaterThanOrEqual(5)
    for (let i = 1; i < reqs.length; i++) {
      const prev = reqs[i - 1].body.messages!
      expect(reqs[i].body.messages!.slice(0, prev.length)).toEqual(prev)
      expect(reqs[i].body.tools).toEqual(reqs[0].body.tools)
    }
  })
  it.skipIf(!hasGpp)('gruene Pruefung loest den Riegel: Header-Fehler in der .cpp sichtbar, nach Reparatur Abschluss', async () => {
    await put('src/main.cpp', MAIN)
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'include/num/summe.h', content: SUMME_BAD } }] },
      fertig,
      { toolCalls: [{ name: 'write_file', arguments: { path: 'include/num/summe.h', content: SUMME_GOOD } }] },
      fertig
    ])
    const tool = ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message.content)
    expect(tool[0]).toContain(`${HARNESS_SYNTAX_PREFIX} ROT`)
    expect(tool[0]).toContain('src/main.cpp')
    expect(tool.some((c) => c.includes(`${HARNESS_SYNTAX_PREFIX} ok (g++, eingebunden in 1 Datei geprüft)`))).toBe(true)
    const r = rejects(ev)
    expect(r).toHaveLength(1)
    expect(r[0]).toContain('- include/num/summe.h')
    expect(r[0]).toContain('src/main.cpp')
    expect(done(ev)).toMatchObject({ status: 'success' })
  })
  it.skipIf(!hasGpp)('Fix in der einbindenden Datei loest den Header-Eintrag (Neupruefung beim Abschluss)', async () => {
    await put('include/num/summe.h', '#pragma once\nint read_one(int a);\n')
    await put('src/main.cpp', '#include <num/summe.h>\nint main() { return read_one(1); }\n')
    const ev = await run([
      // Header-Signatur geaendert -> main.cpp passt nicht mehr
      { toolCalls: [{ name: 'write_file', arguments: { path: 'include/num/summe.h', content: '#pragma once\nint read_one(int a, int b);\n' } }] },
      fertig,
      { toolCalls: [{ name: 'write_file', arguments: { path: 'src/main.cpp', content: '#include <num/summe.h>\nint main() { return read_one(1, 2); }\n' } }] },
      fertig
    ])
    expect(rejects(ev)).toHaveLength(1)
    expect(done(ev)).toMatchObject({ status: 'success' })
  })
  it.skipIf(!hasGpp || !hasMake)('Abschluss-Build findet Linkerfehler (finalBuild an), verify ohne Build', async () => {
    await put('Makefile', 'app: main.cpp\n\tg++ -o app main.cpp\n')
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int missing();\nint main() { return missing(); }\n' } }] },
      fertig,
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int missing() { return 0; }\nint main() { return missing(); }\n' } }] },
      fertig
    ], { finalBuild: true })
    const r = rejects(ev)
    expect(r).toHaveLength(1)
    expect(r[0]).toContain('Abschluss-Build (make)')
    expect(r[0]).toContain('undefined reference')
    const builds = ev.filter((e) => e.type === 'syntax_check' && e.path.startsWith('Abschluss-Build')) as Extract<RunEvent, { type: 'syntax_check' }>[]
    expect(builds.map((b) => b.ok)).toEqual([false, true])
    expect(done(ev)).toMatchObject({ status: 'success' })
  })
  it.skipIf(!hasGpp || !hasMake)('kein Abschluss-Build, wenn verify denselben Build schon gruen ausgefuehrt hat (bzw. finalBuild aus)', async () => {
    await put('Makefile', 'app: main.cpp\n\tg++ -o app main.cpp\n')
    const script = (): MockTurn[] => [
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int main() { return 0; }\n' } }] },
      fertig
    ]
    const a = await run(script(), { finalBuild: true, verifyCommand: 'make' })
    expect(a.some((e) => e.type === 'syntax_check' && e.path.startsWith('Abschluss-Build'))).toBe(false)
    expect(done(a)).toMatchObject({ status: 'success', verifyGreen: true })
    await srv?.close()
    const b = await run(script())
    expect(b.some((e) => e.type === 'syntax_check' && e.path.startsWith('Abschluss-Build'))).toBe(false)
  })
})
