// Welle 9 (CORE-A): Fehlerstellen aus verify-Ausgaben (Datei:Zeile) + Kontext-Nachricht an das Modell
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseErrorSites, formatErrorContext } from '@core/verify/errorsites'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_ERROR_CONTEXT_PREFIX, ERROR_CONTEXT_MAX_SITES, type RunEvent, type RunOptions, type ChatMessage } from '@core/types'

let cwd: string
let srv: MockServer | null = null
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-errorsites-'))
  await mkdir(join(cwd, 'src'))
  await writeFile(join(cwd, 'a.cpp'), Array.from({ length: 60 }, (_, i) => `// zeile ${i + 1}`).join('\n') + '\n')
  await writeFile(join(cwd, 'src/b.ts'), 'const x = 1\nconst y: number = "s"\nexport { x, y }\n')
  await writeFile(join(cwd, 'c.py'), 'def f():\n    return nope\n\nf()\n')
  await writeFile(join(cwd, 'src/d.rs'), 'fn main() {\n    let a = b;\n}\n')
  await writeFile(join(cwd, 'e.go'), 'package main\nfunc main() {\n  x := 1\n}\n')
  await writeFile(join(cwd, 'f.js'), 'function f() {\n  throw new TypeError("kaputt")\n}\nf()\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

describe('parseErrorSites', () => {
  it('gcc/clang', () => {
    const s = parseErrorSites(`a.cpp:12:5: error: 'foo' was not declared in this scope\na.cpp:12:5: note: suggested alternative\n`, cwd)
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ file: join(cwd, 'a.cpp'), line: 12, col: 5, message: "'foo' was not declared in this scope" })
  })
  it('MSVC', () => {
    const s = parseErrorSites(`a.cpp(12): error C2065: 'foo': nichtdeklarierter Bezeichner`, cwd)
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ line: 12, message: "'foo': nichtdeklarierter Bezeichner" })
  })
  it('tsc (beide Formate)', () => {
    const s1 = parseErrorSites(`src/b.ts(2,7): error TS2322: Type 'string' is not assignable to type 'number'.`, cwd)
    expect(s1[0]).toMatchObject({ file: join(cwd, 'src/b.ts'), line: 2, col: 7 })
    expect(s1[0].message).toContain('TS2322')
    const s2 = parseErrorSites(`src/b.ts:2:7 - error TS2322: Type 'string' is not assignable.`, cwd)
    expect(s2[0]).toMatchObject({ line: 2, col: 7 })
  })
  it('Python-Traceback (Meldung aus der Ausnahmezeile)', () => {
    const out = `Traceback (most recent call last):\n  File "${join(cwd, 'c.py')}", line 4, in <module>\n    f()\n  File "c.py", line 2, in f\n    return nope\nNameError: name 'nope' is not defined\n`
    const s = parseErrorSites(out, cwd)
    expect(s.map((x) => x.line)).toEqual([4, 2])
    expect(s[1].message).toBe("NameError: name 'nope' is not defined")
  })
  it('Rust', () => {
    const s = parseErrorSites(`error[E0425]: cannot find value \`b\` in this scope\n --> src/d.rs:2:13\n  |\n2 |     let a = b;\n`, cwd)
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ file: join(cwd, 'src/d.rs'), line: 2, col: 13 })
    expect(s[0].message).toContain('E0425')
  })
  it('Go', () => {
    const s = parseErrorSites(`./e.go:3:3: declared and not used: x`, cwd)
    expect(s[0]).toMatchObject({ file: join(cwd, 'e.go'), line: 3, col: 3, message: 'declared and not used: x' })
  })
  it('Node-Stack (nur Dateien unter cwd, node:internal faellt weg)', () => {
    const out = `${join(cwd, 'f.js')}:2\n  throw new TypeError("kaputt")\nTypeError: kaputt\n    at f (${join(cwd, 'f.js')}:2:9)\n    at Object.<anonymous> (${join(cwd, 'f.js')}:4:1)\n    at node:internal/main:12:5\n`
    const s = parseErrorSites(out, cwd)
    expect(s.map((x) => x.line)).toEqual([2, 4])
    expect(s[0].message).toContain('TypeError: kaputt')
  })
  it('pytest', () => {
    const s = parseErrorSites(`c.py:2: AssertionError`, cwd)
    expect(s[0]).toMatchObject({ line: 2, message: 'AssertionError' })
  })
  it('Dubletten, fremde Dateien, Begrenzung, Reihenfolge', () => {
    const lines = [
      'a.cpp:5:1: error: eins',
      'a.cpp:5:1: error: eins nochmal',
      '/etc/passwd:1:1: error: fremd',
      'gibtsnicht.cpp:3:1: error: fehlt',
      'a.cpp:7:1: error: zwei',
      'a.cpp:9:1: error: drei',
      'a.cpp:11:1: error: vier',
      'a.cpp:13:1: error: fuenf'
    ]
    const s = parseErrorSites(lines.join('\n'), cwd)
    expect(s).toHaveLength(ERROR_CONTEXT_MAX_SITES)
    expect(s.map((x) => x.line)).toEqual([5, 7, 9, 11])
  })
  it('Warnungen nur, wenn kein Fehler vorkommt', () => {
    expect(parseErrorSites('a.cpp:3:1: warning: unused', cwd).map((x) => x.line)).toEqual([3])
    expect(parseErrorSites('a.cpp:3:1: warning: unused\na.cpp:8:1: error: kaputt', cwd).map((x) => x.line)).toEqual([8])
  })
  it('keine Stellen bei freiem Text', () => {
    expect(parseErrorSites('FAIL: drei fehlt\nnpm ERR! code 1', cwd)).toEqual([])
  })
})

describe('formatErrorContext', () => {
  it('Zeilenfenster +-20, Markierung, Kopfzeile, Hinweis', () => {
    const txt = formatErrorContext(parseErrorSites('a.cpp:30:2: error: kaputt', cwd), cwd)
    expect(txt.startsWith(HARNESS_ERROR_CONTEXT_PREFIX)).toBe(true)
    expect(txt).toContain('nicht erneut lesen')
    expect(txt).toContain('a.cpp:30:2 – kaputt')
    expect(txt).toContain('>030|// zeile 30')
    expect(txt).toContain(' 010|// zeile 10')
    expect(txt).toContain(' 050|// zeile 50')
    expect(txt).not.toContain('009|')
    expect(txt).not.toContain('051|')
  })
  it('Fenster am Dateianfang/-ende und Zeile hinter Dateiende', () => {
    const txt = formatErrorContext(parseErrorSites('a.cpp:2:1: error: x\na.cpp:999:1: error: y', cwd), cwd)
    expect(txt).toContain('>002|')
    expect(txt).toContain(' 001|')
    expect(txt).toContain('>060|// zeile 60') // 999 -> auf letzte Zeile begrenzt, Kopf behaelt die gemeldete Zeile
    expect(txt).toContain('a.cpp:999:1 – y')
  })
  it('Gesamtlaenge begrenzt', () => {
    const txt = formatErrorContext(parseErrorSites('a.cpp:30:1: error: x\na.cpp:31:1: error: y\na.cpp:32:1: error: z', cwd), cwd, 1500)
    expect(txt.length).toBeLessThanOrEqual(1500)
    expect(txt).toContain('gekürzt')
  })
  it('leer ohne Stellen', () => {
    expect(formatErrorContext([], cwd)).toBe('')
  })
})

describe('Agent: verify rot haengt Fehlerstellen an', () => {
  async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'es-1',
      sessionId: 's1',
      cwd,
      mode: 'auto',
      messages: [],
      userInput: 'Aufgabe.',
      maxToolRounds: 20,
      commandTimeoutSec: 10,
      maxOutputLines: 60,
      compressThresholdPct: 40,
      verifyCommand: `node -e "console.error('a.cpp:3:1: error: kaputt');process.exit(1)"`,
      syntaxCheck: false,
      ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => events.push(e))
    return events
  }
  const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)

  it('verify des Modells: Harness-Nachricht mit 003|-Zeile nach der tool-Nachricht', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'x.txt', content: 'x' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'gebe auf' }
    ], { autoVerify: false })
    const ctxMsgs = userMsgs(ev).filter((c) => c.startsWith(HARNESS_ERROR_CONTEXT_PREFIX))
    expect(ctxMsgs).toHaveLength(1)
    expect(ctxMsgs[0]).toContain('>003|// zeile 3')
    expect(ctxMsgs[0]).toContain('a.cpp:3:1 – kaputt')
    // Reihenfolge im Request: assistant(tool_calls) -> tool (Welle 20: Fehlerstellen haengen an der tool-Nachricht)
    const req = srv!.requests.at(-1)!.body.messages!
    const i = req.findIndex((m) => m.role === 'tool' && String(m.content).startsWith('VERIFY ROT'))
    expect(i).toBeGreaterThan(0)
    expect(String(req[i].content)).toContain(`\n\n${HARNESS_ERROR_CONTEXT_PREFIX}`)
    expect(req[i + 1]?.role).not.toBe('user')
  })

  it('Auto-Verify rot: Fehlerstellen folgen auf die Ablehnung', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'x.txt', content: 'x' } }] },
      { content: '## Fertig' }, // Auto-Verify -> rot
      { content: 'gebe auf' }
    ])
    const msgs = userMsgs(ev)
    const k = msgs.findIndex((c) => c.startsWith(HARNESS_ERROR_CONTEXT_PREFIX))
    expect(k).toBeGreaterThan(0)
    expect(msgs[k - 1]).toContain('Abschluss nicht akzeptiert')
    expect(msgs[k]).toContain('>003|')
  })

  it('errorContext aus: keine Fehlerstellen-Nachricht', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'x.txt', content: 'x' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'gebe auf' }
    ], { autoVerify: false, errorContext: false })
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_ERROR_CONTEXT_PREFIX))).toBe(false)
  })
})
