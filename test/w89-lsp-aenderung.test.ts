// Welle 89 (Schritt 15): Sprachserver - Fehler in der eigenen Änderung zuerst, alte Fehler nur gezählt. Hat eine Datei schon Fehler, schickt
// Forge das Modell nicht mehr auf fremde Baustellen. Gegen den erfundenen Mini-Sprachserver (test/fixtures/fake-lsp.cjs), nur erfundene Dateien.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LspManager, formatLspDiagnostics, geaenderteZeilen, lspSchluessel, type LspServerSpec } from '@core/lsp/manager'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_LSP_PREFIX, type RunEvent, type RunOptions } from '@core/types'

const FAKE = join(__dirname, 'fixtures', 'fake-lsp.cjs')
const SPEC: LspServerSpec = { id: 'fake', label: 'fakels', programs: ['fake-node'], args: [FAKE], exts: ['.fk'], languageId: () => 'fake' }
const which = (n: string): string | null => (n === 'fake-node' ? process.execPath : null)
const AUFFORDERUNG = 'Behebe das mit edit_file/multi_edit, bevor du weitermachst.'

let cwd: string
let mgr: LspManager
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89lsp-'))
  mgr = new LspManager({ servers: [SPEC], which })
})
afterEach(async () => {
  await mgr.stopAll()
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

/** Erfundene Datei: 5 alte Fehler (Zeilen 2-6), danach saubere Zeilen. */
const ALT = ['let anfang = 1', ...Array.from({ length: 5 }, (_, i) => `let alt${i} = FEHLER_X`), 'let g = 7', 'let h = 8', 'let i = 9', 'let j = 10', 'let DEFINIERT_Y = 11', 'let l = NUTZT_Y', 'let m = 13']
const lauf = async (schritte: { name: string; arguments: Record<string, unknown> }[]): Promise<string[]> => {
  await writeFile(join(cwd, 'b.fk'), ALT.join('\n') + '\n')
  srv = await startMockServer([{ toolCalls: [{ name: 'read_file', arguments: { path: 'b.fk' } }] }, ...schritte.map((s) => ({ toolCalls: [s] })), { content: 'Erledigt.' }])
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: 'r-w89lsp', sessionId: 's-w89lsp', cwd, mode: 'auto', messages: [], userInput: 'Ändere die erfundene Datei b.fk.', maxToolRounds: 8, commandTimeoutSec: 10,
    maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false, lsp: mgr,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return (events.filter((e) => e.type === 'tool_result' && e.name === 'edit_file') as Extract<RunEvent, { type: 'tool_result' }>[]).map((e) => e.output)
}
const edit = (zeile: number, neu: string): { name: string; arguments: Record<string, unknown> } => ({ name: 'edit_file', arguments: { path: 'b.fk', start_line: zeile, end_line: zeile, new_content: neu } })

describe('w89 Schritt 15: Sprachserver nennt die Fehler der eigenen Änderung', () => {
  it('w89: 5 alte Fehler und 1 neuer in der geänderten Zeile -> die Aufforderung nennt genau 1 Fehler; ohne neuen Fehler 0 Aufforderungen; 0 zusätzliche Anfragen', async () => {
    const anfragen = vi.spyOn(mgr, 'diagnostics')
    const [mitFehler, ohneFehler] = await lauf([edit(9, 'let i = FEHLER_X'), edit(10, 'let j = 100')])
    // Änderung 1: genau der eine Fehler der geänderten Zeile, die fünf alten nur gezählt
    expect(mitFehler).toContain(`${HARNESS_LSP_PREFIX} (fakels): 1 Fehler\nb.fk:9:9: erfundener Typfehler`)
    expect(mitFehler).toContain(AUFFORDERUNG)
    expect(mitFehler).toContain('5 weitere Fehler außerhalb deiner Änderung')
    expect(mitFehler.match(/b\.fk:\d+:\d+:/g)).toEqual(['b.fk:9:9:'])
    // Änderung 2 bringt keinen Fehler: keine Aufforderung, die jetzt sechs alten nur als Zahl
    expect(ohneFehler).not.toContain(AUFFORDERUNG)
    expect(ohneFehler).not.toMatch(/b\.fk:\d+:\d+:/)
    expect(ohneFehler).toContain(`${HARNESS_LSP_PREFIX} (fakels): kein Fehler in deiner Änderung, 6 Fehler außerhalb`)
    expect(anfragen).toHaveBeenCalledTimes(2) // eine Diagnose je Änderung, wie bisher
  })

  it('w89: ab der zweiten Änderung zählt ein Fehler, der außerhalb der geänderten Zeilen NEU entsteht, zur Aufforderung', async () => {
    // erst eine harmlose Änderung (merkt die 5 alten Fehler), dann fällt die Definition weg: Zeile 12 wird zum Fehler
    const [erste, zweite] = await lauf([edit(8, 'let h = 80'), edit(11, 'let k = 11')])
    expect(erste).not.toContain(AUFFORDERUNG)
    expect(zweite).toContain(`${HARNESS_LSP_PREFIX} (fakels): 1 Fehler\nb.fk:12:9: erfundener Fehler: NUTZT_Y ist nicht definiert`)
    expect(zweite).toContain(AUFFORDERUNG)
    expect(zweite).toContain('5 weitere Fehler außerhalb deiner Änderung (schon vor ihr da)')
    expect(zweite.match(/b\.fk:\d+:\d+:/g)).toEqual(['b.fk:12:9:'])
  })

  it('w89: Text und geänderter Bereich (rein, ohne Server)', () => {
    const fehler = (zeile: number, text = 'falsch'): { range: { start: { line: number; character: number }; end: { line: number; character: number } }; message: string; severity: number } =>
      ({ range: { start: { line: zeile - 1, character: 0 }, end: { line: zeile - 1, character: 3 } }, message: text, severity: 1 })
    const r = { server: 'fakels', errors: [fehler(2), fehler(3), fehler(8, 'neu hier'), fehler(20)] }
    // ohne Angabe: wie bisher alle Fehler
    expect(formatLspDiagnostics('a.fk', r, 'P')).toContain('P (fakels): 4 Fehler\na.fk:2:1: falsch')
    // mit Bereich: nur Zeile 8 wird verlangt
    const t = formatLspDiagnostics('a.fk', r, 'P', { bereich: { from: 7, to: 9 } })
    expect(t).toBe('\n\nP (fakels): 1 Fehler\na.fk:8:1: neu hier\nBehebe das mit edit_file/multi_edit, bevor du weitermachst.\n3 weitere Fehler außerhalb deiner Änderung.')
    // gemerkte Diagnose: zwei der drei äußeren gab es schon (gleiche Meldung, Zeile egal - Zeilen verschieben sich)
    const t2 = formatLspDiagnostics('a.fk', r, 'P', { bereich: { from: 7, to: 9 }, vorher: [lspSchluessel(fehler(1)), lspSchluessel(fehler(5))] })
    expect(t2).toContain('P (fakels): 2 Fehler\na.fk:8:1: neu hier\na.fk:20:1: falsch')
    expect(t2).toContain('2 weitere Fehler außerhalb deiner Änderung (schon vor ihr da).')
    // nur alte Fehler: eine neutrale Zeile, keine Aufforderung
    expect(formatLspDiagnostics('a.fk', r, 'P', { bereich: { from: 30, to: 31 } })).toBe('\n\nP (fakels): kein Fehler in deiner Änderung, 4 Fehler außerhalb.')
    expect(formatLspDiagnostics('a.fk', { server: 'fakels', errors: [] }, 'P', { bereich: { from: 1, to: 2 } })).toBe('')
    // geänderter Bereich: gleiche Zeilen vorn und hinten fallen weg; neue Datei = alles; reines Löschen = die Naht
    expect(geaenderteZeilen('a\nb\nc\nd\n', 'a\nX\nY\nc\nd\n')).toEqual({ from: 2, to: 3 })
    expect(geaenderteZeilen(null, 'a\nb\n')).toEqual({ from: 1, to: 2 })
    expect(geaenderteZeilen('a\nb\nc\n', 'a\nc\n')).toEqual({ from: 1, to: 2 })
    expect(geaenderteZeilen('a\nb\n', 'a\nb\n')).toBeNull()
    expect(geaenderteZeilen('a\r\nb\r\n', 'a\r\nB\r\n')).toEqual({ from: 2, to: 2 })
  })
})
