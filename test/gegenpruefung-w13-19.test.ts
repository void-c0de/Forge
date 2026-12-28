// Gegenpruefung Welle 13-19: F1 (Kompilier-Riegel mit Projekt-Standard/Flags), F7 (nur lesende Befehle), F10 (Prueftests ohne
// -Werror), F11 (Kontext-Ueberlauf: komprimieren und einmal neu senden). Nur erfundene Mini-Projekte und Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { compileFlagsNote } from '@core/agent'
import { isReadOnlyCommand } from '@core/permissions'
import { detectCxxFlags, splitCommandLine } from '@core/tools/cxx-flags'
import { syntaxCheck } from '@core/tools/syntax'
import { planTestFile, compilerWarnings, type RunEnv } from '../src/core/verify/pruefer-run'
import { detectProjectProfile } from '../src/core/verify/project-profile'
import { contextOverflowInfo, LlmHttpError, LlmStreamError } from '../src/core/llm/openai-client'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_COMPILE_PREFIX, type RunEvent, type RunOptions, type ChatMessage } from '@core/types'

let cwd: string
let srv: MockServer | null = null
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-gp-'))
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

describe('F7: isReadOnlyCommand erkennt Verkettungen', () => {
  it('; einzelnes &, Zeilenumbruch, Backticks und $( sind nie nur lesend', () => {
    for (const c of ['ls ; rm -rf src', 'cat a.txt\nrm b', 'type a.txt & del b', 'cat x $(rm y)', 'cat `rm y`', 'ls\r\ndel x', 'echo hi; rm x', 'grep a b < c'])
      expect(isReadOnlyCommand(c), c).toBe(false)
    for (const c of ['ls -la', 'cat a.txt', 'git status', 'echo hallo', 'type a.txt']) expect(isReadOnlyCommand(c), c).toBe(true)
  })
})

describe('F1/F10: Standard und Flags des Projekts', () => {
  it('compile_commands.json (arguments und command), CMake-Standard, sonst C++17', async () => {
    expect(detectCxxFlags(cwd, null, false).std).toBe('-std=c++17')
    expect(detectCxxFlags(cwd, null, true).std).toBe('-std=c11')
    await put('CMakeLists.txt', 'cmake_minimum_required(VERSION 3.20)\n# set(CMAKE_CXX_STANDARD 11)\nset(CMAKE_CXX_STANDARD 20)\n')
    expect(detectCxxFlags(cwd, null, false)).toMatchObject({ std: '-std=c++20', source: 'cmake' })
    await put('CMakeLists.txt', 'add_library(a a.cpp)\ntarget_compile_features(a PUBLIC cxx_std_17)\ntarget_compile_features(b PUBLIC cxx_std_23)\n')
    expect(detectCxxFlags(cwd, null, false).std).toBe('-std=c++23')
    const main = await put('src/main.cpp', 'int main() {}\n')
    await put('build/compile_commands.json', JSON.stringify([
      { directory: join(cwd, 'build'), file: join(cwd, 'src/other.cpp'), arguments: ['/usr/bin/c++', '-std=gnu++14', '-o', 'x.o', '-c', 'other.cpp'] },
      { directory: join(cwd, 'build'), file: '../src/main.cpp', command: `/usr/bin/c++ -DMODUS=2 -D GRUSS="\\"hallo welt\\"" -I../third -isystem /opt/inc -O2 -Wall -std=c++20 -c ../src/main.cpp` }
    ]))
    const f = detectCxxFlags(cwd, main, false, false)
    expect(f.source).toBe('compile_commands')
    expect(f.std).toBe('-std=c++20')
    expect(f.extra).toContain("-D'MODUS=2'")
    expect(f.extra).toContain(`-D'GRUSS="hallo welt"'`)
    expect(f.extra).toContain(`-I'${join(cwd, 'third')}'`)
    expect(f.extra).toContain("-isystem '/opt/inc'")
    expect(f.extra.join(' ')).not.toMatch(/-O2|-Wall/)
    expect(f.label).toContain('build/compile_commands.json')
    // Header ohne eigenen Eintrag: erster C++-Eintrag
    expect(detectCxxFlags(cwd, join(cwd, 'src/x.hpp'), false, false).std).toBe('-std=gnu++14')
    expect(splitCommandLine(`a "b c" 'd e' f\\ g`)).toEqual(['a', 'b c', 'd e', 'f g'])
  })

  it.skipIf(!hasGpp)('Syntaxpruefung: gueltiger C++20-Code mit CMAKE_CXX_STANDARD 20 ist gruen, Flags werden genannt', async () => {
    const src = '#include <concepts>\ntemplate <typename T> concept Zahl = std::integral<T>;\nZahl auto doppelt(Zahl auto x) { return 2 * x; }\nint main() { return doppelt(0); }\n'
    const f = await put('main.cpp', src)
    const ohne = await syntaxCheck(f, cwd)
    expect(ohne.ok).toBe(false) // ohne Projekt-Standard: C++17 -> concept unbekannt
    expect(ohne.flags).toContain('-std=c++17')
    await put('CMakeLists.txt', 'set(CMAKE_CXX_STANDARD 20)\n')
    const mit = await syntaxCheck(f, cwd)
    expect(mit.ok, mit.output).toBe(true)
  })

  it.skipIf(!hasGpp)('Syntaxpruefung uebernimmt -D aus compile_commands.json', async () => {
    const f = await put('src/a.cpp', '#ifndef FORGE_TEST_MAKRO\n#error Makro fehlt\n#endif\nint main() { return 0; }\n')
    expect((await syntaxCheck(f, cwd)).ok).toBe(false)
    await put('build/compile_commands.json', JSON.stringify([{ directory: cwd, file: 'src/a.cpp', arguments: ['g++', '-DFORGE_TEST_MAKRO', '-c', 'src/a.cpp'] }]))
    expect((await syntaxCheck(f, cwd)).ok).toBe(true)
  })

  it('F10: Prueftest-Kompilat ohne -Werror, mit Projekt-Standard; Warnungen werden erkannt', async () => {
    await put('CMakeLists.txt', 'set(CMAKE_CXX_STANDARD 20)\n')
    await put('main.cpp', 'int main() {}\n')
    const env: RunEnv = { win: false, find: (n) => `/usr/bin/${n}` }
    const p = detectProjectProfile(cwd, { find: env.find, win: env.win })
    const plan = planTestFile(cwd, 'test_x.cpp', p, env)
    expect(plan.steps[0]!.command).toContain('-std=c++20')
    expect(plan.steps[0]!.command).not.toContain('-Werror')
    expect(plan.steps[0]!.warnings).toBe(true)
    expect(compilerWarnings("t.c:2:22: warning: unused variable 'x' [-Wunused-variable]\nt.c:2: note: hier\nA.java:3: warning: [rawtypes] found raw type\n")).toHaveLength(2)
  })

  it('Endgrund nennt Standard/Flags', () => {
    expect(compileFlagsNote([{ label: 'a.cpp', brief: '', flags: '-std=c++17 (Standard)' }, { label: 'b.cpp', brief: '', flags: '-std=c++17 (Standard)' }])).toBe('geprüft mit -std=c++17 (Standard)')
    expect(compileFlagsNote([{ label: 'Abschluss-Build', brief: '' }])).toBe('')
  })
})

describe('F1 im Agenten', () => {
  async function run(script: MockTurn[], over: Partial<RunOptions> = {}, onCtx?: (n: number) => void): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'gp',
      sessionId: 'sgp',
      cwd,
      mode: 'auto',
      messages: [],
      userInput: 'Aufgabe.',
      maxToolRounds: 30,
      commandTimeoutSec: 30,
      maxOutputLines: 80,
      verifyCommand: `node -e "process.exit(0)"`,
      ...over,
      ...(onCtx ? { onContextWindowMeasured: onCtx } : {}),
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: over.model?.contextWindow ?? 98304, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => events.push(e))
    return events
  }
  const done = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
  const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
  const rejects = (ev: RunEvent[]) => userMsgs(ev).filter((c) => c.startsWith(HARNESS_COMPILE_PREFIX))
  const fertig = { content: '## Fertig\nErledigt.' }

  it.skipIf(!hasGpp || !hasMake)('gruenes verify mit dem echten Build hebt rote Syntax-Eintraege auf', async () => {
    // Der echte Build setzt -DFORGE_MODUS, die Einzelpruefung kennt das nicht (kein compile_commands.json) -> Syntax rot, Build gruen
    await put('Makefile', 'app: main.cpp\n\tg++ -DFORGE_MODUS=1 -o app main.cpp\n')
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int main() { return FORGE_MODUS - 1; }\n' } }] },
      fertig, fertig, fertig, fertig
    ], { verifyCommand: 'make' })
    expect(rejects(ev)).toHaveLength(0)
    expect(done(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(ev.some((e) => e.type === 'loop_guard' && e.kind === 'compile' && e.detail.includes('rote Syntaxprüfung verworfen'))).toBe(true)
  })

  it.skipIf(!hasGpp)('Endgrund "Kompilierfehler ungelöst" nennt den verwendeten Standard', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int main() { return x; }\n' } }] },
      fertig, fertig, fertig, fertig
    ])
    expect(done(ev)).toMatchObject({ status: 'incomplete', reason: 'compile_red' })
    expect(done(ev).finalMessage).toContain('geprüft mit -std=c++17')
  })
})

describe('F11: Kontext-Ueberlauf', () => {
  const overflowBody = { error: { code: 400, message: 'the request exceeds the available context size, try increasing it', type: 'exceed_context_size_error', n_prompt_tokens: 40123, n_ctx: 32768 } }

  it('contextOverflowInfo liest n_ctx und Prompt-Tokens', () => {
    expect(contextOverflowInfo(new LlmHttpError(400, `HTTP 400: ${JSON.stringify(overflowBody)}`))).toEqual({ nCtx: 32768, promptTokens: 40123 })
    expect(contextOverflowInfo(new LlmHttpError(400, "HTTP 400: This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens."))).toEqual({ nCtx: 8192, promptTokens: 9000 })
    expect(contextOverflowInfo(new LlmStreamError('sse_error', 'Der Modell-Server meldet einen Fehler: the request exceeds the available context size (n_ctx 4096)', true, false))).toMatchObject({ nCtx: 4096 })
    expect(contextOverflowInfo(new LlmHttpError(400, 'HTTP 400: bad json'))).toBeNull()
    expect(contextOverflowInfo(new LlmHttpError(500, 'HTTP 500: exceeds the available context size'))).toBeNull()
    expect(contextOverflowInfo(new Error('exceeds the available context size'))).toBeNull()
  })

  async function runChat(script: MockTurn[], onCtx: (n: number) => void): Promise<{ ev: RunEvent[]; s: MockServer }> {
    srv = await startMockServer(script)
    const s = srv
    const agent = new ForgeAgent()
    const ev: RunEvent[] = []
    const lang = 'Erfundene Vorgeschichte. '.repeat(400)
    await agent.startRun({
      runId: 'gp11', sessionId: 'sgp11', cwd, mode: 'auto', userInput: 'Fasse zusammen.', maxToolRounds: 10, commandTimeoutSec: 30, maxOutputLines: 80,
      messages: (['user', 'assistant', 'user', 'assistant'] as const).map((role, i) => ({ role, content: lang, createdAt: 1000 + i })),
      verifyCommand: `node -e "process.exit(0)"`,
      onContextWindowMeasured: onCtx,
      model: { baseUrl: s.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }, (e) => ev.push(e))
    return { ev, s }
  }

  it('erkennt den Fehler, merkt n_ctx, komprimiert sofort und sendet einmal neu', async () => {
    const seen: number[] = []
    const { ev } = await runChat([
      { status: 400, errorBody: overflowBody },
      { content: 'Zusammenfassung der erfundenen Vorgeschichte.' },
      ...Array.from({ length: 8 }, () => ({ content: '## Fertig\nHier ist die Antwort.' }))
    ], (n) => seen.push(n))
    expect(seen).toContain(32768)
    expect(ev.some((e) => e.type === 'compressed')).toBe(true)
    expect(ev.some((e) => e.type === 'error' && !e.fatal && e.message.includes('Kontext zu groß'))).toBe(true)
    expect(ev.filter((e) => e.type === 'error' && e.fatal).map((e) => (e as { message: string }).message)).toEqual([])
    expect(ev.some((e) => e.type === 'done')).toBe(true)
  })

  it('scheitert auch der Neuversuch: Endgrund mit "Weiter" statt nacktem HTTP-400', async () => {
    const { ev } = await runChat([
      // Welle 73: gekürzt wird ohne Modellaufruf, und eine Antwort ohne Tool auf „Fasse zusammen.“ beendet den Lauf - darum nur Fehler
      ...Array.from({ length: 5 }, () => ({ status: 400, errorBody: overflowBody }))
    ], () => undefined)
    const fatal = ev.find((e) => e.type === 'error' && e.fatal) as Extract<RunEvent, { type: 'error' }>
    expect(fatal).toBeTruthy()
    expect(fatal.canContinue).toBe(true)
    expect(fatal.message).toContain('Weiter')
  })
})
