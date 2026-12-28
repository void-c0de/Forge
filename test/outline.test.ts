import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { outlineOf, langOf } from '@core/context/outline'
import { dropToolOutputs, readFileOutline, OUTLINE_PREFIX } from '@core/context/compressor'
import { outlineTool } from '@core/tools/outline'
import { readFileTool } from '@core/tools/read_file'
import { ALL_TOOLS } from '@core/tools/registry'
import { HARNESS_REREAD_NOTE } from '@core/types'
import type { ChatMessage, ToolContext } from '@core/types'

const FIX = join(__dirname, 'fixtures')
const src = (f: string) => readFileSync(join(FIX, f), 'utf8')
const ctx = (): ToolContext => ({ cwd: FIX, commandTimeoutSec: 5, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal })

describe('outlineOf', () => {
  it('Sprache aus Endung', () => {
    expect(langOf('a/b.tsx')).toBe('ts')
    expect(langOf('x.py')).toBe('py')
    expect(langOf('main.cpp')).toBe('c')
    expect(langOf('lib.rs')).toBe('rust')
    expect(langOf('m.go')).toBe('go')
    expect(langOf('README')).toBe('unknown')
  })
  it('TypeScript', () => {
    const o = outlineOf(src('outline-sample.ts'), 'ts').join('\n')
    expect(o).toContain('003| export interface Foo')
    expect(o).toContain('007| export function bar')
    expect(o).toContain('014| const helper')
    expect(o).toContain('016| export class Baz')
    expect(o).toContain('017|   run(n: number): void {')
    expect(o).not.toContain('if (a > 1)')
    expect(o).not.toContain('return')
  })
  it('Python', () => {
    const o = outlineOf(src('outline-sample.py'), 'py')
    expect(o).toEqual(['003| class Spiel:', '004|     def __init__(self):', '007|     def zug(self, n):', '011| def main():'])
  })
  it('C++', () => {
    const o = outlineOf(src('outline-sample.cpp'), 'c').join('\n')
    expect(o).toContain('001| #include <iostream>')
    expect(o).toContain('004| namespace game {')
    expect(o).toContain('006| struct Punkt {')
    expect(o).toContain('011| int add(int a, int b) {')
    expect(o).toContain('019| void Spiel::update(float dt) {')
    expect(o).toContain('int main(int argc, char** argv) {')
    expect(o).not.toMatch(/if \(|for \(|return|int c =|int x;/)
  })
  it('Rust/Go und Deckel', () => {
    expect(outlineOf('pub fn a() {}\nlet x = 1;\nimpl Foo {', 'rust')).toHaveLength(2)
    expect(outlineOf('func main() {\n}\ntype T struct {', 'go')).toHaveLength(2)
    const many = Array.from({ length: 100 }, (_, i) => `def f${i}():`).join('\n')
    expect(outlineOf(many, 'py').length).toBe(61)
  })
})

describe('outline-Tool', () => {
  it('liefert Kopf + Umriss', async () => {
    const r = await outlineTool.run({ path: 'outline-sample.cpp' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output.split('\n')[0]).toMatch(/^outline-sample\.cpp \(\d+ Zeilen\) Umriss:$/)
    expect(r.output).toContain('int add(int a, int b) {')
  })
  it('Hinweis ohne Deklarationen / Fehler', async () => {
    const r = await outlineTool.run({ path: 'outline-none.txt' }, ctx())
    expect(r.ok).toBe(false)
    expect(ALL_TOOLS.some((t) => t.name === 'outline' && t.kind === 'read')).toBe(true)
  })
})

describe('Umriss-Kompression', () => {
  it('read_file-Ausgabe wird zu Umriss mit Waechter-Praefix', async () => {
    const rf = await readFileTool.run({ path: 'outline-sample.cpp' }, ctx())
    const kept = readFileOutline(rf.output)!
    expect(kept.startsWith(OUTLINE_PREFIX)).toBe(true)
    expect(kept.startsWith('[Ausgabe gekürzt – outline-sample.cpp Zeilen 1-')).toBe(true)
    expect(kept).toContain('Umriss:')
    expect(kept).toContain('| int add(int a, int b) {')
    expect(kept).not.toContain('HARNESS')
    expect(HARNESS_REREAD_NOTE.length).toBeGreaterThan(0)
  })
  it('dropToolOutputs behaelt Umriss, kuerzt andere Ausgaben wie bisher', async () => {
    const rf = await readFileTool.run({ path: 'outline-sample.ts' }, ctx())
    const t = Date.now()
    const msgs: ChatMessage[] = [{ role: 'system', content: 's', createdAt: t }]
    for (let i = 0; i < 6; i++) {
      msgs.push({ role: 'assistant', content: '', createdAt: t, toolCalls: [{ id: 'c' + i, name: i ? 'grep' : 'read_file', arguments: {} }] })
      msgs.push({ role: 'tool', content: i ? 'a\nb' : rf.output, toolCallId: 'c' + i, createdAt: t })
    }
    const out = dropToolOutputs(msgs)
    expect(out[2].content).toMatch(/^\[Ausgabe gekürzt – outline-sample\.ts Zeilen 1-\d+ von \d+\]\nUmriss:\n/)
    expect(out[2].content).toContain('export function bar')
    expect(out[4].content).toBe('[Ausgabe entfernt – 2 Zeilen, ok]')
    expect(dropToolOutputs(out)[2].content).toBe(out[2].content)
  })
})
