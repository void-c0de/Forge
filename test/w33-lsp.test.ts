// Welle 33 B3: LSP-Code-Intelligenz gegen einen erfundenen Mini-Sprachserver (test/fixtures/fake-lsp.cjs). Nur erfundene Dateien.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LspManager, formatLspDiagnostics, symbolColumn, serverForFile, hasCompileDb, type LspServerSpec } from '@core/lsp/manager'
import { dispatchTool } from '@core/tools/registry'
import { lspItem } from '../src/main/doctor'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_LSP_PREFIX, type RunEvent, type RunOptions, type ToolContext } from '@core/types'

const FAKE = join(__dirname, 'fixtures', 'fake-lsp.cjs')
const SPEC: LspServerSpec = { id: 'fake', label: 'fakels', programs: ['fake-node'], args: [FAKE], exts: ['.fk'], languageId: () => 'fake' }
const which = (n: string): string | null => (n === 'fake-node' ? process.execPath : null)

let cwd: string
let mgr: LspManager
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w33lsp-'))
  mgr = new LspManager({ servers: [SPEC], which })
})
afterEach(async () => {
  await mgr.stopAll()
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

describe('Welle 33 B3: LSP', () => {
  it('Diagnosen: nur Fehler, Umgebungsmeldungen ausgelassen, hoechstens 3, kurzer Text', async () => {
    const f = join(cwd, 'a.fk')
    await writeFile(f, 'let a = FEHLER_X\nlet b = WARNUNG_X\nimport IMPORT_X\n' + 'FEHLER_X\n'.repeat(4))
    const d = await mgr.diagnostics(cwd, f)
    expect(d?.server).toBe('fakels')
    expect(d?.errors.length).toBe(5)
    const txt = formatLspDiagnostics('a.fk', d, HARNESS_LSP_PREFIX)
    expect(txt).toContain(`${HARNESS_LSP_PREFIX} (fakels): 5 Fehler`)
    expect(txt).toContain('a.fk:1:9: erfundener Typfehler')
    expect(txt).toContain('(+2 weitere)')
    expect(txt).not.toContain('Import fehlt')
    // nach Korrektur: frische Diagnosen (didChange), keine Fehler -> kein Anhang
    await writeFile(f, 'let a = 1\n')
    const d2 = await mgr.diagnostics(cwd, f)
    expect(d2?.errors).toEqual([])
    expect(formatLspDiagnostics('a.fk', d2, HARNESS_LSP_PREFIX)).toBe('')
    expect(mgr.running()).toBe(1)
  })

  it('stiller Rueckfall: kein Server installiert, unbekannte Endung, Server startet nicht', async () => {
    const f = join(cwd, 'a.fk')
    await writeFile(f, 'FEHLER_X\n')
    expect(await new LspManager({ servers: [SPEC], which: () => null }).diagnostics(cwd, f)).toBeNull()
    expect(await mgr.diagnostics(cwd, join(cwd, 'x.unbekannt'))).toBeNull()
    const broken = new LspManager({ servers: [{ ...SPEC, args: ['-e', 'process.exit(3)'] }], which })
    const t0 = Date.now()
    expect(await broken.diagnostics(cwd, f)).toBeNull()
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(await broken.diagnostics(cwd, f)).toBeNull() // kein zweiter Startversuch
  })

  it('Leerlauf beendet Server, stopAll je Projekt', async () => {
    const f = join(cwd, 'a.fk')
    await writeFile(f, 'x\n')
    await mgr.diagnostics(cwd, f)
    expect(mgr.running()).toBe(1)
    await mgr.stopIdle(Date.now() + 11 * 60_000)
    expect(mgr.running()).toBe(0)
    await mgr.diagnostics(cwd, f)
    await mgr.stopAll(cwd)
    expect(mgr.running()).toBe(0)
  })

  it('find_symbol mit path+line: Definition und Verwendungen ueber den Sprachserver; ohne Server Repo-Karte', async () => {
    await writeFile(join(cwd, 'lib.fk'), 'function rechne(a) {\n  return a\n}\nlet x = rechne(1)\n')
    const ctx: ToolContext = { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, lsp: mgr }
    const r = await dispatchTool('find_symbol', { name: 'rechne', path: 'lib.fk', line: 4 }, ctx)
    expect(r.output).toContain('Sprachserver fakels')
    expect(r.output).toContain('lib.fk:1: function rechne(a) {')
    expect(r.output).toContain('lib.fk:4: let x = rechne(1)')
    const plain = await dispatchTool('find_symbol', { name: 'rechne', path: 'lib.fk', line: 4 }, { ...ctx, lsp: undefined })
    expect(plain.output).not.toContain('Sprachserver')
  })

  it('Hilfen: Spalte, Zuordnung, clangd nur mit Compile-Datenbank, Doktor-Eintrag', async () => {
    expect(symbolColumn('  x = rechne(rechner)', 'rechne')).toBe(6)
    expect(symbolColumn('rechner', 'rechne')).toBe(-1)
    expect(serverForFile('/p/a.cpp')?.id).toBe('clangd')
    expect(serverForFile('/p/a.tsx')?.languageId('.tsx')).toBe('typescriptreact')
    expect(serverForFile('/p/a.py')?.id).toBe('pyright')
    expect(hasCompileDb(cwd)).toBe(false)
    await writeFile(join(cwd, 'compile_flags.txt'), '-std=c++17\n')
    expect(hasCompileDb(cwd)).toBe(true)
    const none = lspItem('linux', { enabled: true, servers: [{ id: 'clangd', label: 'clangd', path: null }, { id: 'pyright', label: 'pyright', path: null }] })
    expect(none.level).toBe('info')
    expect(none.fix).toContain('apt install clangd')
    const some = lspItem('linux', { enabled: true, servers: [{ id: 'clangd', label: 'clangd', path: '/usr/bin/clangd' }, { id: 'pyright', label: 'pyright', path: null }] })
    expect(some.level).toBe('ok')
    expect(some.detail).toContain('fehlt: pyright')
    expect(lspItem('win32', { enabled: false, servers: [] }).detail).toContain('ausgeschaltet')
  })

  it('im Agenten: Fehler des Sprachservers haengen an der edit_file-Ausgabe (nur bei Fehlern)', async () => {
    await writeFile(join(cwd, 'b.fk'), 'let a = 1\nlet b = 2\n')
    srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'b.fk' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'b.fk', start_line: 1, end_line: 1, new_content: 'let a = FEHLER_X' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'b.fk', start_line: 1, end_line: 1, new_content: 'let a = 3' } }] },
      { content: 'Erledigt.' }
    ])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'r-lsp', sessionId: 's-lsp', cwd, mode: 'auto', messages: [], userInput: 'Ändere die erfundene Datei b.fk.', maxToolRounds: 6, commandTimeoutSec: 10,
      maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false, lsp: mgr,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const edits = events.filter((e) => e.type === 'tool_result' && e.name === 'edit_file') as Extract<RunEvent, { type: 'tool_result' }>[]
    expect(edits[0].output).toContain(`${HARNESS_LSP_PREFIX} (fakels): 1 Fehler`)
    expect(edits[0].output).toContain('b.fk:1:9')
    expect(edits[1].output).not.toContain(HARNESS_LSP_PREFIX)
  })
})
