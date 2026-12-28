// Welle 33 B2: grosse Befehlsausgaben in .forge/tmp/<id>.log - im Kontext nur Kopf/Ende/Fehlerzeilen + Pfad. Nur erfundene Ausgaben.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { dispatchTool } from '@core/tools/registry'
import { LOG_KEEP, spillOutputLog } from '@core/tools/output'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w33log-'))
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

const ctxOf = (over: Partial<ToolContext> = {}): ToolContext => ({ cwd, commandTimeoutSec: 20, maxOutputLines: 60, verifyCommand: null, signal: new AbortController().signal, ...over })
// 500 erfundene Zeilen, Zeile 250 ist ein Fehler
const BIG = `node -e "for(let i=1;i<=500;i++)console.log(i===250?'error: erfundener Fehler in teil.c:42':'zeile '+i)"`

describe('Welle 33 B2: Ausgaben in Datei', () => {
  it('run_command ueber der Grenze: volle Ausgabe im Log, im Kontext Kopf/Ende/Fehler + Pfad + read_file-Hinweis', async () => {
    const r = await dispatchTool('run_command', { command: BIG }, ctxOf())
    expect(r.ok).toBe(true)
    const m = /\.forge\/tmp\/(befehl-[\w-]+\.log)/.exec(r.output)
    expect(m).not.toBeNull()
    expect(r.output).toContain('read_file path=')
    expect(r.output).toContain('zeile 1\n')
    expect(r.output).toContain('zeile 500')
    expect(r.output).toContain('error: erfundener Fehler')
    expect(r.output).not.toContain('zeile 120\n')
    const log = await readFile(join(cwd, '.forge', 'tmp', m![1]), 'utf8')
    expect(log.split('\n').filter((l) => l.startsWith('zeile ')).length).toBe(499)
    // Oberflaeche bekommt alles
    expect(r.full).toContain('zeile 120\n')
    // nie versioniert
    expect(await readFile(join(cwd, '.forge', 'tmp', '.gitignore'), 'utf8')).toMatch(/^\*$/m)
    let gitOk = true
    try { execFileSync('git', ['init', '-q'], { cwd }) } catch { gitOk = false }
    if (gitOk) {
      const st = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd, encoding: 'utf8' })
      expect(st).not.toContain('.log')
    }
    // gezielt nachlesen geht
    const rd = await dispatchTool('read_file', { path: `.forge/tmp/${m![1]}`, start_line: 248, end_line: 252 }, ctxOf())
    expect(rd.output).toContain('erfundener Fehler')
  })

  it('kleine Ausgabe: keine Datei, kein Hinweis; abgeschaltet: nur gekuerzt', async () => {
    const r = await dispatchTool('run_command', { command: 'node -e "console.log(1)"' }, ctxOf())
    expect(r.output).not.toContain('.forge/tmp')
    expect(r.full).toBeUndefined()
    const off = await dispatchTool('run_command', { command: BIG }, ctxOf({ spillLogs: false }))
    expect(off.output).not.toContain('.forge/tmp')
    expect(off.output).toContain('Ausgabe gekürzt')
    await expect(readdir(join(cwd, '.forge'))).rejects.toThrow()
  })

  it('verify rot mit langer Ausgabe: Log + Kopfzeile VERIFY ROT bleibt vorn', async () => {
    const r = await dispatchTool('verify', {}, ctxOf({ verifyCommand: BIG.replace('"', '"process.exitCode=1;') }))
    expect(r.ok).toBe(false)
    expect(r.output.startsWith('VERIFY ROT')).toBe(true)
    expect(r.output).toMatch(/\.forge\/tmp\/befehl-[\w-]+\.log/)
    expect(r.full?.startsWith('VERIFY ROT')).toBe(true)
  })

  it(`hoechstens ${LOG_KEEP} Logs bleiben`, async () => {
    for (let i = 0; i < LOG_KEEP + 5; i++) spillOutputLog(cwd, `inhalt ${i}`)
    const files = (await readdir(join(cwd, '.forge', 'tmp'))).filter((f) => f.endsWith('.log'))
    expect(files.length).toBe(LOG_KEEP)
  })

  it('im Agenten: Modell sieht gekuerzte Fassung, tool_result.full traegt alles', async () => {
    srv = await startMockServer([{ toolCalls: [{ name: 'run_command', arguments: { command: BIG } }] }, { content: 'Fertig gelesen.' }])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'r-log', sessionId: 's-log', cwd, mode: 'auto', messages: [], userInput: 'Führe den erfundenen Befehl aus.', maxToolRounds: 4, commandTimeoutSec: 20,
      maxOutputLines: 60, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const tr = events.find((e) => e.type === 'tool_result' && e.name === 'run_command') as Extract<RunEvent, { type: 'tool_result' }>
    expect(tr.output).toMatch(/\.forge\/tmp\//)
    expect(tr.output).not.toContain('zeile 120\n')
    expect(tr.full).toContain('zeile 120\n')
    const sent = JSON.stringify(srv.requests.at(-1)!.body.messages)
    expect(sent).not.toContain('zeile 120\\n')
    expect(sent).toContain('.forge/tmp/')
  })
})
