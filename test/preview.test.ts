// Welle 7 (CORE-B): Diff-Vorschau fuer write_file/edit_file + Vorschau im permission_request (Modus manual)
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildEditPreview, clipPreviewText, PREVIEW_MAX_CHARS } from '@core/tools/preview'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent, hashLines } from '@core/index'
import type { RunEvent, RunOptions } from '@core/types'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-preview-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\r\nzwei\r\ndrei\r\n')
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

const call = (name: string, args: Record<string, unknown>) => ({ id: 'c1', name, arguments: args })

describe('buildEditPreview', () => {
  it('edit_file: ersetzte Zeilen alt/neu, Bereich, relativer Pfad, CRLF wird zu LF', async () => {
    const p = await buildEditPreview(call('edit_file', { path: 'a.txt', start_line: 2, end_line: 3, new_content: 'ZWEI\nDREI\nVIER\n' }), cwd)
    expect(p).toEqual({ path: 'a.txt', exists: true, startLine: 2, endLine: 3, oldText: 'zwei\ndrei', newText: 'ZWEI\nDREI\nVIER', truncated: false })
  })

  it('edit_file: Einfuegen (end_line = start_line-1) hat leeren alten Text', async () => {
    const p = await buildEditPreview(call('edit_file', { path: 'a.txt', start_line: 1, end_line: 0, new_content: 'null' }), cwd)
    expect(p).toMatchObject({ startLine: 1, endLine: 0, oldText: '', newText: 'null' })
  })

  it('edit_file: ungueltiger Bereich, fehlende Datei oder Pfad ausserhalb -> keine Vorschau', async () => {
    expect(await buildEditPreview(call('edit_file', { path: 'a.txt', start_line: 3, end_line: 9, new_content: 'x' }), cwd)).toBeUndefined()
    expect(await buildEditPreview(call('edit_file', { path: 'fehlt.txt', start_line: 1, end_line: 1, new_content: 'x' }), cwd)).toBeUndefined()
    expect(await buildEditPreview(call('edit_file', { path: '../aussen.txt', start_line: 1, end_line: 1, new_content: 'x' }), cwd)).toBeUndefined()
    expect(await buildEditPreview(call('write_file', { path: '../aussen.txt', content: 'x' }), cwd)).toBeUndefined()
  })

  it('write_file: bestehende Datei komplett alt gegen neu, neue Datei mit exists=false und endLine 0', async () => {
    expect(await buildEditPreview(call('write_file', { path: 'a.txt', content: 'neu\n' }), cwd)).toEqual({
      path: 'a.txt', exists: true, startLine: 1, endLine: 3, oldText: 'eins\nzwei\ndrei\n', newText: 'neu\n', truncated: false
    })
    expect(await buildEditPreview(call('write_file', { path: 'sub/neu.ts', content: 'x' }), cwd)).toEqual({
      path: 'sub/neu.ts', exists: false, startLine: 1, endLine: 0, oldText: '', newText: 'x', truncated: false
    })
  })

  it('andere Tools: keine Vorschau', async () => {
    expect(await buildEditPreview(call('run_command', { command: 'dir' }), cwd)).toBeUndefined()
  })

  it('kuerzt auf 4000 Zeichen an einer Zeilengrenze und setzt truncated', async () => {
    const big = Array.from({ length: 400 }, (_, i) => `zeile ${i} ${'x'.repeat(20)}`).join('\n')
    const p = await buildEditPreview(call('write_file', { path: 'gross.txt', content: big }), cwd)
    expect(p!.truncated).toBe(true)
    expect(p!.newText.length).toBeLessThanOrEqual(PREVIEW_MAX_CHARS)
    expect(big.startsWith(p!.newText + '\n')).toBe(true)
    expect(clipPreviewText('kurz')).toEqual({ text: 'kurz', truncated: false })
    expect(clipPreviewText('x'.repeat(5000)).text).toHaveLength(PREVIEW_MAX_CHARS)
  })
})

describe('permission_request mit Vorschau', () => {
  it('manual: edit_file-Anfrage traegt die Vorschau; Ablehnung laesst die Datei unveraendert; run_command ohne Vorschau', async () => {
    srv = await startMockServer([
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: hashLines(['zwei']), new_content: 'ZWEI' } }] },
      { toolCalls: [{ name: 'run_command', arguments: { command: 'npm test' } }] },
      { content: 'ok' }
    ])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'pv-1', sessionId: 's', cwd, mode: 'manual', messages: [], userInput: 'x', maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 60,
      compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', askPermission: async () => false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const reqs = events.filter((e) => e.type === 'permission_request') as Extract<RunEvent, { type: 'permission_request' }>[]
    expect(reqs).toHaveLength(2)
    expect(reqs[0].preview).toMatchObject({ path: 'a.txt', startLine: 2, endLine: 2, oldText: 'zwei', newText: 'ZWEI' })
    expect(reqs[1].preview).toBeUndefined()
    expect('preview' in reqs[1]).toBe(false)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\r\nzwei\r\ndrei\r\n')
  })
})
