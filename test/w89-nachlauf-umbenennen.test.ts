// Welle 89 (Schritt 16a): Nach dem Umbenennen über mehrere Dateien (find_symbol mit new_name) laufen Hook und Syntaxprüfung je Datei wie bei
// jeder anderen Änderung - vorher wurden die Dateien nur gemeldet. Das Ergebnis hängt als EIN Anhang an der Ausgabe.
// Erfundener Mini-Sprachserver (test/fixtures/fake-lsp.cjs), erfundene Dateien; der Hook ist ein node-Einzeiler (läuft unter Windows und Linux).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LspManager, type LspServerSpec } from '@core/lsp/manager'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_HOOK_PREFIX, HARNESS_SYNTAX_PREFIX, type ForgeHooks, type RunEvent, type RunOptions } from '@core/types'

const FAKE = join(__dirname, 'fixtures', 'fake-lsp.cjs')
const SPEC: LspServerSpec = { id: 'fake-ts', label: 'fakets', programs: ['fake-node'], args: [FAKE], exts: ['.ts'], languageId: () => 'typescript' }
const which = (n: string): string | null => (n === 'fake-node' ? process.execPath : null)
/** Hook: schreibt je Aufruf den Dateinamen in ein Protokoll. */
const PROTOKOLL = `node -e "require('fs').appendFileSync('hook-protokoll.txt',process.env.FORGE_FILE_REL+'\\n')"`
/** Hook: macht genau zwei.ts kaputt (öffnende Klammer ohne Ende), alle anderen bleiben. */
const KAPUTT = `node -e "const f=process.env.FORGE_FILE;if(f.endsWith('zwei.ts'))require('fs').appendFileSync(f,'export const kaputt = (\\n')"`

let cwd: string
let mgr: LspManager
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89um-'))
  mgr = new LspManager({ servers: [SPEC], which })
})
afterEach(async () => {
  await mgr.stopAll()
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

const lauf = async (hooks: ForgeHooks | undefined, extra: Partial<RunOptions> = {}): Promise<{ events: RunEvent[]; ausgabe: string }> => {
  await writeFile(join(cwd, 'eins.ts'), 'export function helferAlt() { return 7 }\n', 'utf8')
  await writeFile(join(cwd, 'zwei.ts'), 'import { helferAlt } from "./eins"\nexport const n = helferAlt()\n', 'utf8')
  await writeFile(join(cwd, 'drei.ts'), 'import { helferAlt } from "./eins"\nexport const m = helferAlt() + 1\n', 'utf8')
  srv = await startMockServer([{ toolCalls: [{ name: 'find_symbol', arguments: { name: 'helferAlt', new_name: 'helferNeu' } }] }, { content: '## Fertig\nUmbenannt.' }])
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: 'r-w89um', sessionId: 's-w89um', cwd, userInput: 'Benenne helferAlt in helferNeu um.', messages: [], mode: 'auto', maxToolRounds: 4, commandTimeoutSec: 15,
    maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false, repoMap: true, lsp: mgr, ...(hooks ? { hooks } : {}),
    model: { baseUrl: srv.url, apiKey: 'local', model: 'mock', contextWindow: 32768, temperature: 0, maxTokens: 512 } as RunOptions['model'], ...extra
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  const erg = events.find((e) => e.type === 'tool_result' && e.name === 'find_symbol') as Extract<RunEvent, { type: 'tool_result' }>
  return { events, ausgabe: erg.output }
}
const hookEvs = (ev: RunEvent[]): Extract<RunEvent, { type: 'hook' }>[] => ev.filter((e) => e.type === 'hook') as Extract<RunEvent, { type: 'hook' }>[]
const syntaxEvs = (ev: RunEvent[]): Extract<RunEvent, { type: 'syntax_check' }>[] => ev.filter((e) => e.type === 'syntax_check') as Extract<RunEvent, { type: 'syntax_check' }>[]

describe('w89 Schritt 16a: Nachlauf nach dem Umbenennen über mehrere Dateien', () => {
  it('w89: 3 Dateien mit Hook -> 3 Hook-Läufe und 3 Syntaxprüfungen, EIN Anhang', async () => {
    const { events, ausgabe } = await lauf({ afterEdit: [{ command: PROTOKOLL, match: '*.ts' }] })
    expect(ausgabe).toContain('„helferAlt“ → „helferNeu“')
    expect(hookEvs(events).map((e) => e.target).sort()).toEqual(['drei.ts', 'eins.ts', 'zwei.ts'])
    expect((await readFile(join(cwd, 'hook-protokoll.txt'), 'utf8')).trim().split('\n').sort()).toEqual(['drei.ts', 'eins.ts', 'zwei.ts'])
    expect(syntaxEvs(events).map((e) => `${e.path}:${e.ok}`).sort()).toEqual(['drei.ts:true', 'eins.ts:true', 'zwei.ts:true'])
    // ein Anhang, kurz: je Art eine Zeile
    expect(ausgabe.split('[Harness] Nachlauf für 3 geänderte Dateien').length).toBe(2)
    expect(ausgabe).toContain(`${HARNESS_HOOK_PREFIX} „`)
    expect(ausgabe).toContain(`${HARNESS_SYNTAX_PREFIX} ok (3 Dateien`)
    expect(ausgabe.split('\n').filter((l) => l.startsWith('[Harness]')).length).toBeLessThanOrEqual(3)
  })

  it('w89: ein Hook verändert eine Datei und sie ist danach kaputt -> genau diese Datei wird genannt (neu lesen, Syntax rot)', async () => {
    const { events, ausgabe } = await lauf({ afterEdit: [{ command: KAPUTT, match: '*.ts' }] })
    expect(syntaxEvs(events).filter((e) => !e.ok).map((e) => e.path)).toEqual(['zwei.ts'])
    expect(ausgabe).toContain(`${HARNESS_SYNTAX_PREFIX} ROT`)
    expect(ausgabe).toContain('zwei.ts')
    expect(ausgabe).toMatch(/vom Hook verändert[^\n]*zwei\.ts/)
    expect(ausgabe).not.toMatch(/vom Hook verändert[^\n]*eins\.ts/)
    expect(ausgabe).toContain(`${HARNESS_SYNTAX_PREFIX} ok (2 Dateien`)
  })

  it('w89: ohne Hook und ohne Syntaxprüfung bleibt die Ausgabe wie bisher (kein Anhang)', async () => {
    const { events, ausgabe } = await lauf(undefined, { syntaxCheck: false })
    expect(ausgabe).not.toContain('[Harness] Nachlauf')
    expect(hookEvs(events)).toHaveLength(0)
    expect(syntaxEvs(events)).toHaveLength(0)
  })
})
