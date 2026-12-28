// Welle 9 (CORE-A): Lese-Diaet von read_file - grosse Datei ohne Bereich liefert Umriss statt roher Zeilen
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileTool } from '@core/tools/read_file'
import { READ_DIET_LINES, type ToolContext } from '@core/types'

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-readdiet-'))
  const lines = Array.from({ length: 300 }, (_, i) => (i % 50 === 0 ? `export function f${i}(x: number) {` : i % 50 === 1 ? '  return x' : i % 50 === 2 ? '}' : `// z ${i}`))
  await writeFile(join(cwd, 'big.ts'), lines.join('\n') + '\n')
  await writeFile(join(cwd, 'small.ts'), Array.from({ length: READ_DIET_LINES }, (_, i) => `// s ${i}`).join('\n') + '\n')
})
afterEach(async () => rm(cwd, { recursive: true, force: true }))

function ctx(): ToolContext & { readCache: Map<string, string> } {
  return { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, readCache: new Map() }
}

describe('read_file Lese-Diaet', () => {
  it('300 Zeilen ohne Bereich -> Umriss + Hinweis, kein Hash-Cache', async () => {
    const c = ctx()
    const r = await readFileTool.run({ path: 'big.ts' }, c)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('big.ts (300 Zeilen) – Umriss statt Volltext:')
    expect(r.output).toContain('f50')
    expect(r.output).toContain('f250')
    expect(r.output).toContain('Datei hat 300 Zeilen; lies gezielt mit start_line/end_line (max 300) oder nutze grep.')
    expect(r.output).not.toContain('// z 10')
    expect(r.output).not.toContain('hash(')
    expect(r.output.split('\n').length).toBeLessThan(45)
    expect(c.readCache.size).toBe(0)
  })
  it('mit Bereich wie bisher (Zeilen + Hash + Cache)', async () => {
    const c = ctx()
    const r = await readFileTool.run({ path: 'big.ts', start_line: 100, end_line: 110 }, c)
    expect(r.output).toContain('big.ts (Zeilen 100-110 von 300)')
    expect(r.output).toMatch(/hash\(100-110\)=[0-9a-f]{8}/)
    expect(r.output).toContain('101|export function f100')
    expect(c.readCache.size).toBe(1)
    // nur end_line oder nur start_line gilt ebenfalls als expliziter Bereich
    const r2 = await readFileTool.run({ path: 'big.ts', end_line: 5 }, ctx())
    expect(r2.output).toContain('(Zeilen 1-5 von 300)')
    const r3 = await readFileTool.run({ path: 'big.ts', start_line: 290 }, ctx())
    expect(r3.output).toContain('(Zeilen 290-300 von 300)')
  })
  it('Datei mit genau READ_DIET_LINES Zeilen ohne Bereich wie bisher', async () => {
    const c = ctx()
    const r = await readFileTool.run({ path: 'small.ts' }, c)
    expect(r.output).toContain(`small.ts (Zeilen 1-${READ_DIET_LINES} von ${READ_DIET_LINES})`)
    expect(c.readCache.size).toBe(1)
  })
  it('grosse Datei ohne erkennbare Deklarationen: Hinweis statt leerem Umriss', async () => {
    await writeFile(join(cwd, 'data.txt'), Array.from({ length: 250 }, (_, i) => `wert ${i}`).join('\n'))
    const r = await readFileTool.run({ path: 'data.txt' }, ctx())
    expect(r.output).toContain('keine Deklarationen erkannt')
    expect(r.output).toContain('Datei hat 250 Zeilen')
  })
})
