// Welle 38: Harness-Werkzeug-Ausbau (Selbstheilung bei abgelehnten Edits, +-5 Fuzzy-Hash, old_text -> new_content,
// LSP-Umbenennung via find_symbol, ripgrep-Schnellpfad in grep, lokale Toolchain/venv-Umgebung in run_command).
// Ausschliesslich erfundene Testdaten (CLAUDE.md Regel 5a).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, mkdir, rm, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool, callKind, getTool } from '@core/tools/registry'
import { hashLines } from '@core/tools/hash'
import { buildEditPreview } from '@core/tools/preview'
import { setRipgrepPathForTest } from '@core/tools/grep'
import { projectToolEnv } from '@core/tools/run_command'
import { LspManager, applyLspTextEdits, whichProgram, type LspServerSpec } from '@core/lsp/manager'
import { normWorkspaceEdits } from '@core/lsp/client'
import { ReadLedger } from '@core/context/read-ledger'
import { writeManifest, prueferDir, testHash } from '@core/verify/pruefer-guard'
import { ForgeAgent } from '@core/index'
import { startMockServer, type MockServer } from './mock-server'
import type { RunEvent, RunOptions, ToolContext } from '@core/types'

const FAKE_LSP = join(__dirname, 'fixtures', 'fake-lsp.cjs')
const TS_FAKE_SPEC: LspServerSpec = {
  id: 'fake-ts',
  label: 'fakets',
  programs: ['fake-node'],
  args: [FAKE_LSP],
  exts: ['.ts'],
  languageId: () => 'typescript'
}
const whichFakeNode = (n: string): string | null => (n === 'fake-node' ? process.execPath : null)

let cwd: string
let mgr: LspManager | undefined
let srv: MockServer | undefined

const mkCtx = (over: Partial<ToolContext> = {}): ToolContext => ({
  cwd,
  commandTimeoutSec: 15,
  maxOutputLines: 120,
  verifyCommand: null,
  signal: new AbortController().signal,
  readCache: new Map(),
  ...over
})

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w38-'))
})

afterEach(async () => {
  setRipgrepPathForTest(undefined)
  await mgr?.stopAll()
  mgr = undefined
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('Welle 38: Selbstheilung bei abgelehnten Edits', () => {
  it('edit_file auf ungelesener Datei liefert Ausschnitt + Hash und erlaubt sofortigen Folge-Edit ohne read_file', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `erfunden_${i + 1}`)
    await writeFile(join(cwd, 'modul.ts'), lines.join('\n') + '\n', 'utf8')
    const c = mkCtx()

    const first = await dispatchTool('edit_file', { path: 'modul.ts', start_line: 15, end_line: 15, new_content: 'ERSETZT_15' }, c)
    expect(first.ok).toBe(false)
    expect(first.output).toContain('noch nicht gelesen')
    expect(first.output).toContain('zuerst read_file')
    expect(first.output).toContain('15|erfunden_15')
    expect(first.output).toMatch(/hash\(\d+-\d+\)=[0-9a-f]{8}/)

    // Zweiter Aufruf ohne read_file dazwischen klappt direkt, weil Selbstheilung readCache aktualisiert hat
    const second = await dispatchTool('edit_file', { path: 'modul.ts', start_line: 15, end_line: 15, new_content: 'ERSETZT_15' }, c)
    expect(second.ok).toBe(true)
    const updated = await readFile(join(cwd, 'modul.ts'), 'utf8')
    expect(updated).toContain('erfunden_14\nERSETZT_15\nerfunden_16')
  })

  it('multi_edit auf fremd veraenderter Datei liefert aktuellen Ausschnitt und heilt den Lesespeicher', async () => {
    await writeFile(join(cwd, 'liste.txt'), 'alpha\nbeta\ngamma\ndelta\n', 'utf8')
    const c = mkCtx()
    await dispatchTool('read_file', { path: 'liste.txt' }, c)
    // Externe Aenderung nach read_file
    await writeFile(join(cwd, 'liste.txt'), 'neu_oben\nalpha\nbeta\ngamma\ndelta\n', 'utf8')

    const rej = await dispatchTool('multi_edit', {
      path: 'liste.txt',
      edits: [{ start_line: 2, end_line: 2, new_content: 'BETA' }]
    }, c)
    expect(rej.ok).toBe(false)
    expect(rej.output).toContain('veraendert')
    expect(rej.output).toContain('3|beta')

    // Direkter Folge-Edit mit korrigierter Zeilennummer laeuft ohne read_file durch
    const ok = await dispatchTool('multi_edit', {
      path: 'liste.txt',
      edits: [
        { start_line: 3, end_line: 3, new_content: 'BETA' },
        { start_line: 5, end_line: 5, new_content: 'DELTA' }
      ]
    }, c)
    expect(ok.ok).toBe(true)
    expect(await readFile(join(cwd, 'liste.txt'), 'utf8')).toBe('neu_oben\nalpha\nBETA\ngamma\nDELTA\n')
  })
})

describe('Welle 38: +-5 Zeilen Fuzzy-Hash-Korrektur', () => {
  it('korrigiert verschobene Zeilennummern anhand expected_hash in edit_file und multi_edit', async () => {
    const content = ['kopf_1', 'kopf_2', 'kopf_3', 'ziel_a', 'ziel_b', 'mitte', 'ende_x', 'ende_y'].join('\n') + '\n'
    await writeFile(join(cwd, 'shift.txt'), content, 'utf8')
    // Ohne readCache -> strenger Hash-Modus; Modell liegt um -2 Zeilen daneben (denkt 2..3 statt 4..5)
    const c = mkCtx({ readCache: undefined })
    const h = hashLines(['ziel_a', 'ziel_b'])

    const r = await dispatchTool('edit_file', {
      path: 'shift.txt',
      start_line: 2,
      end_line: 3,
      expected_hash: h,
      new_content: 'NEU_A\nNEU_B'
    }, c)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Zeilen 4-5')
    expect(r.output).toContain('+2')
    expect(await readFile(join(cwd, 'shift.txt'), 'utf8')).toBe(
      ['kopf_1', 'kopf_2', 'kopf_3', 'NEU_A', 'NEU_B', 'mitte', 'ende_x', 'ende_y'].join('\n') + '\n'
    )

    // Mehrdeutiger Treffer im +-5-Fenster wird NICHT blind geraten
    await writeFile(join(cwd, 'dup.txt'), ['gleich', 'x', 'gleich', 'y', 'gleich'].join('\n') + '\n', 'utf8')
    const dup = await dispatchTool('edit_file', {
      path: 'dup.txt',
      start_line: 2,
      end_line: 2,
      expected_hash: hashLines(['gleich']),
      new_content: 'ANDERS'
    }, c)
    expect(dup.ok).toBe(false)
    expect(dup.output).toContain('Hash-Konflikt')
  })
})

describe('Welle 38: old_text -> new_content in edit_file, multi_edit und Vorschau', () => {
  it('ersetzt eindeutigen Block exakt sowie mit automatischer Einrueckungs-Anpassung', async () => {
    const code = [
      'export class Zähler {',
      '    berechne(wert: number): number {',
      '        const faktor = 3',
      '        return wert * faktor',
      '    }',
      '}'
    ].join('\n') + '\n'
    await writeFile(join(cwd, 'zaehler.ts'), code, 'utf8')
    const c = mkCtx()

    // Modell schickt 2 Leerzeichen Einrueckung statt 8 -> eindeutiger Treffer + Re-Indent auf 8 Leerzeichen
    const r = await dispatchTool('edit_file', {
      path: 'zaehler.ts',
      old_text: '  const faktor = 3\n  return wert * faktor',
      new_content: '  const faktor = 5\n  const bonus = 1\n  return wert * faktor + bonus'
    }, c)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Einrückung automatisch angepasst')
    const after = await readFile(join(cwd, 'zaehler.ts'), 'utf8')
    expect(after).toContain('        const faktor = 5\n        const bonus = 1\n        return wert * faktor + bonus')
  })

  it('lehnt mehrdeutigen old_text ab und unterstuetzt old_text in multi_edit sowie buildEditPreview', async () => {
    await writeFile(join(cwd, 'doppelt.ts'), 'const x = 1\nconst y = 2\nconst x = 1\n', 'utf8')
    const amb = await dispatchTool('edit_file', { path: 'doppelt.ts', old_text: 'const x = 1', new_content: 'const x = 9' }, mkCtx())
    expect(amb.ok).toBe(false)
    expect(amb.output).toContain('2 Treffer')

    await writeFile(join(cwd, 'kombi.ts'), 'let eins = 10\nlet zwei = 20\nlet drei = 30\n', 'utf8')
    const preview = await buildEditPreview(
      { id: 'c1', name: 'edit_file', arguments: { path: 'kombi.ts', old_text: 'let zwei = 20', new_content: 'let zwei = 99' } },
      cwd
    )
    expect(preview?.oldText).toContain('let zwei = 20')
    expect(preview?.newText).toContain('let zwei = 99')

    const me = await dispatchTool('multi_edit', {
      path: 'kombi.ts',
      edits: [
        { old_text: 'let eins = 10', new_content: 'let eins = 11' },
        { old_text: 'let drei = 30', new_content: 'let drei = 33' }
      ]
    }, mkCtx())
    expect(me.ok).toBe(true)
    expect(await readFile(join(cwd, 'kombi.ts'), 'utf8')).toBe('let eins = 11\nlet zwei = 20\nlet drei = 33\n')
  })
})

describe('Welle 38: Projektweite LSP-Umbenennung (find_symbol new_name)', () => {
  it('benennt ein Symbol ueber mehrere Dateien um und laesst .forge/pruefer/ unangetastet', async () => {
    mgr = new LspManager({ servers: [TS_FAKE_SPEC], which: whichFakeNode })
    await writeFile(join(cwd, 'kern.ts'), 'export function rechneSumme(a: number, b: number) {\n  return a + b\n}\n', 'utf8')
    await writeFile(join(cwd, 'aufrufer.ts'), 'import { rechneSumme } from "./kern"\nexport const wert = rechneSumme(1, 2) + rechneSumme(3, 4)\n', 'utf8')

    // Geschuetzter Pruefer-Test erwaehnt denselben Namen -> darf niemals mitgeaendert werden
    const pDir = prueferDir(cwd)
    await mkdir(pDir, { recursive: true })
    const prueferCode = 'import { rechneSumme } from "../../kern"\nif (rechneSumme(2, 2) !== 4) process.exit(1)\n'
    await writeFile(join(pDir, 'check.ts'), prueferCode, 'utf8')
    writeManifest(cwd, { task: 'erfunden', createdAt: Date.now(), files: { 'check.ts': testHash(prueferCode) } })

    const c = mkCtx({ lsp: mgr })
    const r = await dispatchTool('find_symbol', { name: 'rechneSumme', new_name: 'addiereWerte' }, c)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('„rechneSumme“ → „addiereWerte“')
    expect(r.changedPaths?.length).toBe(2)
    expect(await readFile(join(cwd, 'kern.ts'), 'utf8')).toContain('export function addiereWerte(')
    expect(await readFile(join(cwd, 'aufrufer.ts'), 'utf8')).toBe(
      'import { addiereWerte } from "./kern"\nexport const wert = addiereWerte(1, 2) + addiereWerte(3, 4)\n'
    )
    expect(await readFile(join(pDir, 'check.ts'), 'utf8')).toBe(prueferCode)

    // Direkter Zugriff auf .forge/pruefer/ per path wird sofort gesperrt
    const blocked = await dispatchTool('find_symbol', { name: 'rechneSumme', path: '.forge/pruefer/check.ts', line: 1, new_name: 'x' }, c)
    expect(blocked.ok).toBe(false)
    expect(blocked.output).toContain('.forge/pruefer')
  })

  it('gilt als write-Aufruf (im Plan-Modus gesperrt, im Agenten mit Backup + file_changed)', async () => {
    const def = getTool('find_symbol')!
    expect(callKind(def, { name: 'foo' })).toBe('read')
    expect(callKind(def, { name: 'foo', new_name: 'bar' })).toBe('write')

    // normWorkspaceEdits versteht documentChanges; applyLspTextEdits erhaelt CRLF und erkennt Ueberlappungen
    const dc = normWorkspaceEdits({
      documentChanges: [{
        textDocument: { uri: 'file:///a.ts', version: 1 },
        edits: [{ range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } }, newText: 'neu' }]
      }]
    })
    expect(dc?.['file:///a.ts']?.[0]?.newText).toBe('neu')
    expect(applyLspTextEdits('let alt = 1\r\nlet b = alt\r\n', [
      { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } }, newText: 'neu' },
      { range: { start: { line: 1, character: 8 }, end: { line: 1, character: 11 } }, newText: 'neu' }
    ])).toEqual({ text: 'let neu = 1\r\nlet b = neu\r\n', count: 2 })
    expect(applyLspTextEdits('abcdef', [
      { range: { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } }, newText: 'X' },
      { range: { start: { line: 0, character: 3 }, end: { line: 0, character: 5 } }, newText: 'Y' }
    ])).toBeNull()

    // Agent-Integration: Backup + file_changed fuer alle betroffenen Dateien
    mgr = new LspManager({ servers: [TS_FAKE_SPEC], which: whichFakeNode })
    await writeFile(join(cwd, 'eins.ts'), 'export function helferAlt() { return 7 }\n', 'utf8')
    await writeFile(join(cwd, 'zwei.ts'), 'import { helferAlt } from "./eins"\nexport const n = helferAlt()\n', 'utf8')
    srv = await startMockServer([
      { toolCalls: [{ name: 'find_symbol', arguments: { name: 'helferAlt', new_name: 'helferNeu' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\nUmbenannt.' }
    ])
    const backedUp: string[] = []
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'r-w38',
      sessionId: 's-w38',
      cwd,
      userInput: 'Benenne helferAlt in helferNeu um.',
      messages: [],
      mode: 'auto',
      maxToolRounds: 6,
      commandTimeoutSec: 15,
      maxOutputLines: 120,
      compressThresholdPct: 40,
      verifyCommand: 'node -e "0"',
      autoVerify: false,
      repoMap: true,
      lsp: mgr,
      syntaxCheck: false,
      backup: { before: (_runId: string, abs: string) => { backedUp.push(abs) } } as RunOptions['backup'],
      model: { baseUrl: srv.url, apiKey: 'local', model: 'mock', contextWindow: 32768, temperature: 0, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, (e: RunEvent) => events.push(e))
    const changedEv = events.filter((e): e is Extract<RunEvent, { type: 'file_changed' }> => e.type === 'file_changed').map((e) => e.path).sort()
    expect(changedEv).toEqual(['eins.ts', 'zwei.ts'])
    expect(backedUp.length).toBe(2)
    expect(await readFile(join(cwd, 'zwei.ts'), 'utf8')).toContain('helferNeu()')
  })
})

describe('Welle 38: ripgrep-Schnellpfad und Fallback in grep', () => {
  it('nutzt Fake-rg (JSON-Protokoll) inkl. Kontext + ReadLedger und faellt ohne rg sauber zurueck', async () => {
    await writeFile(join(cwd, '.gitignore'), 'ignoriert.txt\n', 'utf8')
    await writeFile(join(cwd, 'ignoriert.txt'), 'geheim_token_w38\n', 'utf8')
    await writeFile(join(cwd, 'sichtbar.txt'), 'zeile_1\ngeheim_token_w38\nzeile_3\n', 'utf8')

    // Falls echtes rg auf dem System installiert ist: prueft direkt .gitignore-Filterung + Kontext-Paritaet
    const realRg = whichProgram('rg')
    if (realRg) {
      setRipgrepPathForTest(realRg)
      const ledger = new ReadLedger()
      const fastRes = await dispatchTool('grep', { pattern: 'geheim_token_w38', context: 1 }, mkCtx({ readLedger: ledger }))
      expect(fastRes.ok).toBe(true)
      expect(fastRes.output).not.toContain('ignoriert.txt')
      expect(fastRes.output).toContain('sichtbar.txt-1- zeile_1')
      expect(fastRes.output).toContain('sichtbar.txt:2: geheim_token_w38')
      expect(fastRes.output).toContain('sichtbar.txt-3- zeile_3')
    }

    // Deterministischer Fake-rg-Test (laeuft auch auf Systemen ohne installiertes rg)
    const fakeJs = join(cwd, 'fake-rg.cjs')
    await writeFile(
      fakeJs,
      [
        'const args = process.argv.slice(2);',
        'if (args.some((a) => a.includes("(?<=look)"))) process.exit(2);',
        'const emit = (o) => process.stdout.write(JSON.stringify(o) + "\\n");',
        'emit({ type: "context", data: { path: { text: "sichtbar.txt" }, lines: { text: "zeile_1\\n" }, line_number: 1 } });',
        'emit({ type: "match", data: { path: { text: "sichtbar.txt" }, lines: { text: "geheim_token_w38\\n" }, line_number: 2 } });',
        'emit({ type: "context", data: { path: { text: "sichtbar.txt" }, lines: { text: "zeile_3\\n" }, line_number: 3 } });'
      ].join('\n'),
      'utf8'
    )
    const fakeWrapper = process.platform === 'win32' ? join(cwd, 'fake-rg.cmd') : join(cwd, 'fake-rg.sh')
    if (process.platform === 'win32') {
      await writeFile(fakeWrapper, `@"${process.execPath}" "${fakeJs}" %*\r\n`, 'utf8')
    } else {
      await writeFile(fakeWrapper, `#!/bin/sh\nexec "${process.execPath}" "${fakeJs}" "$@"\n`, 'utf8')
      await chmod(fakeWrapper, 0o755)
    }
    setRipgrepPathForTest(fakeWrapper)
    const viaFake = await dispatchTool('grep', { pattern: 'geheim_token_w38', context: 1 }, mkCtx())
    expect(viaFake.ok).toBe(true)
    expect(viaFake.output).toContain('sichtbar.txt:2: geheim_token_w38')

    // RegEx mit JS-Lookbehind -> Fake-rg liefert Exit 2 -> automatischer Rueckfall auf Node-Scanner
    await writeFile(join(cwd, 'look.txt'), 'lookTREFFER\n', 'utf8')
    const lookRes = await dispatchTool('grep', { pattern: '(?<=look)TREFFER' }, mkCtx())
    expect(lookRes.ok).toBe(true)
    expect(lookRes.output).toContain('look.txt:1: lookTREFFER')

    // Erzwinge Fallback ohne rg
    setRipgrepPathForTest(null)
    const fbRes = await dispatchTool('grep', { pattern: 'geheim_token_w38', context: 1 }, mkCtx())
    expect(fbRes.ok).toBe(true)
    expect(fbRes.output).toContain('sichtbar.txt:2: geheim_token_w38')
  })
})

describe('Welle 38: Automatische Projekt-Toolchain (.venv & node_modules/.bin)', () => {
  it('projectToolEnv setzt .venv und node_modules/.bin unter Windows und Linux korrekt vor PATH', () => {
    const winSet = new Set(['C:\\repo\\.venv\\Scripts', 'C:\\repo\\node_modules\\.bin'])
    const w = projectToolEnv('C:\\repo', { Path: 'C:\\Windows\\System32' }, true, undefined, (p) => winSet.has(p))
    expect(w).not.toBeNull()
    expect(w!.env.Path).toBe('C:\\repo\\.venv\\Scripts;C:\\repo\\node_modules\\.bin;C:\\Windows\\System32')
    expect(w!.env.VIRTUAL_ENV).toBe('C:\\repo\\.venv')

    const linSet = new Set(['/repo/.venv/bin', '/repo/sub/node_modules/.bin'])
    const l = projectToolEnv('/repo/sub', { PATH: '/usr/bin' }, false, '/repo', (p) => linSet.has(p))
    expect(l).not.toBeNull()
    expect(l!.env.PATH).toBe('/repo/sub/node_modules/.bin:/repo/.venv/bin:/usr/bin')
    expect(l!.env.VIRTUAL_ENV).toBe('/repo/.venv')

    expect(projectToolEnv('/leer', { PATH: '/usr/bin' }, false, undefined, () => false)).toBeNull()
  })

  it('run_command findet Werkzeuge aus .venv und node_modules/.bin ohne Pfadangabe', async () => {
    const venvBin = join(cwd, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin')
    const nodeBin = join(cwd, 'node_modules', '.bin')
    await mkdir(venvBin, { recursive: true })
    await mkdir(nodeBin, { recursive: true })

    if (process.platform === 'win32') {
      await writeFile(join(venvBin, 'erfunden_py.cmd'), '@echo VENV_OK_%VIRTUAL_ENV%\r\n', 'utf8')
      await writeFile(join(nodeBin, 'erfunden_js.cmd'), '@echo NODEBIN_OK\r\n', 'utf8')
    } else {
      const p1 = join(venvBin, 'erfunden_py')
      const p2 = join(nodeBin, 'erfunden_js')
      await writeFile(p1, '#!/bin/sh\necho "VENV_OK_$VIRTUAL_ENV"\n', 'utf8')
      await writeFile(p2, '#!/bin/sh\necho "NODEBIN_OK"\n', 'utf8')
      await chmod(p1, 0o755)
      await chmod(p2, 0o755)
    }

    const r1 = await dispatchTool('run_command', { command: 'erfunden_py' }, mkCtx())
    expect(r1.ok).toBe(true)
    expect(r1.output).toContain(`VENV_OK_${join(cwd, '.venv')}`)

    const sub = join(cwd, 'pakete', 'app')
    await mkdir(sub, { recursive: true })
    const r2 = await dispatchTool('run_command', { command: 'erfunden_js', cwd: 'pakete/app' }, mkCtx())
    expect(r2.ok).toBe(true)
    expect(r2.output).toContain('NODEBIN_OK')
  })
})

describe('Welle 38b: Schalter projectToolPath', () => {
  it('aus = kein Projekt-PATH, an = wie bisher; Standard an', async () => {
    const { projectToolEnv, setProjectToolPath } = await import('../src/core/tools/run_command')
    const { SettingsSchema } = await import('../src/core/types')
    expect(SettingsSchema.parse({}).agent.projectToolPath).toBe(true)
    const exists = (p: string): boolean => p.replace(/\\/g, '/').endsWith('node_modules/.bin')
    expect(projectToolEnv('/erfunden/projekt', { PATH: '/usr/bin' }, false, undefined, exists)?.bins.length).toBeGreaterThan(0)
    setProjectToolPath(false)
    try {
      expect(projectToolEnv('/erfunden/projekt', { PATH: '/usr/bin' }, false, undefined, exists)).toBeNull()
    } finally {
      setProjectToolPath(true)
    }
  })
})
