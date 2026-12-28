// Gedaechtnis (Phase 3): Markdown pro Punkt + Index, Suche, automatische Verweise, remember-Tool, Prompt-Einbindung.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore, words, formatForPrompt } from '@core/memory/store'
import { rememberTool } from '@core/tools/remember'
import { buildSystemPrompt } from '@core/prompts/system'
import type { ToolContext } from '@core/types'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'forge-mem-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('MemoryStore', () => {
  it('remember legt <id>.md + index.json an, laedt wieder, aktualisiert bei gleichem Titel', async () => {
    const m = new MemoryStore(() => dir)
    const p = m.remember({ title: 'std::initializer_list hat kein empty()', body: 'size() == 0 verwenden.', tags: ['C++', 'stl', 'c++'], project: 'C:\\p' })
    expect(p.id).toMatch(/^[0-9a-f]{8}$/)
    expect(p.tags).toEqual(['c++', 'stl'])
    expect(existsSync(join(dir, `${p.id}.md`))).toBe(true)
    const md = await readFile(join(dir, `${p.id}.md`), 'utf8')
    expect(md.startsWith('# std::initializer_list hat kein empty()\n')).toBe(true)
    expect(md).toContain('size() == 0 verwenden.')
    const idx = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')) as { version: number; points: { id: string }[] }
    expect(idx.version).toBe(1)
    expect(idx.points).toHaveLength(1)

    const again = new MemoryStore(() => dir)
    expect(again.list()[0]).toMatchObject({ id: p.id, body: 'size() == 0 verwenden.', project: 'C:\\p' })

    const upd = again.remember({ title: 'STD::INITIALIZER_LIST hat kein empty()', body: 'begin()==end() geht auch.', tags: ['stl'] })
    expect(upd.id).toBe(p.id)
    expect(again.list()).toHaveLength(1)
    expect(again.get(p.id)?.body).toBe('begin()==end() geht auch.')
  })

  it('verlinkt verwandte Punkte automatisch (symmetrisch) und loest Verweise beim Loeschen', async () => {
    const m = new MemoryStore(() => dir)
    const a = m.remember({ title: 'vitest: fetch mit vi.stubGlobal mocken', body: 'x', tags: ['vitest'] })
    const b = m.remember({ title: 'vitest läuft nur mit "vitest run" im Prüfbefehl', body: 'y', tags: ['vitest', 'build'] })
    const c = m.remember({ title: 'CMake Release-Build für Benchmarks', body: 'z', tags: ['cmake'] })
    expect(m.get(a.id)?.links).toEqual([b.id])
    expect(m.get(b.id)?.links).toEqual([a.id])
    expect(m.get(c.id)?.links).toEqual([])
    expect(await readFile(join(dir, `${a.id}.md`), 'utf8')).toContain(`- verweise: ${b.id}`)
    m.delete(b.id)
    expect(m.get(a.id)?.links).toEqual([])
    expect(existsSync(join(dir, `${b.id}.md`))).toBe(false)
    expect((await readdir(dir)).filter((f) => f.endsWith('.md'))).toHaveLength(2)
  })

  it('recall findet nach Wortueberschneidung, bevorzugt das Projekt, zaehlt uses', () => {
    const m = new MemoryStore(() => dir)
    const a = m.remember({ title: 'initializer_list hat kein empty()', body: 'size()', tags: ['c++'], project: 'C:\\andere' })
    const b = m.remember({ title: 'initializer_list: size() statt empty()', body: 'gleiches Thema', tags: ['c++'], project: 'C:\\proj' })
    m.remember({ title: 'npm test hängt', body: 'vitest run', tags: ['vitest'] })
    const r = m.recall('Warum meckert der Compiler bei initializer_list und empty()?', 'C:\\proj')
    expect(r.map((p) => p.id)).toEqual([b.id, a.id])
    expect(m.get(b.id)?.uses).toBe(1)
    expect(m.recall('etwas ganz anderes', null)).toEqual([])
    expect([...words('Der Fehler ist in std::format – siehe CMake!')]).toEqual(['fehler', 'std::format', 'siehe', 'cmake'])
  })

  it('importLoose nimmt von Hand angelegte .md-Dateien auf', async () => {
    await writeFile(join(dir, 'deadbeef.md'), '# Handgeschrieben\n\n- tags: notiz, test\n\nInhalt hier.\n')
    const m = new MemoryStore(() => dir)
    expect(m.importLoose()).toBe(1)
    expect(m.get('deadbeef')).toMatchObject({ title: 'Handgeschrieben', tags: ['notiz', 'test'] })
    expect(m.importLoose()).toBe(0)
  })

  it('formatForPrompt bleibt knapp; Systemprompt enthaelt Gedaechtnis-Block nur wenn vorhanden', () => {
    const m = new MemoryStore(() => dir)
    const p = m.remember({ title: 'Regel A', body: 'Sehr '.repeat(100) + 'lang.', tags: [] })
    const txt = formatForPrompt([p], 200)
    expect(txt.startsWith('- Regel A: Sehr Sehr')).toBe(true)
    expect(txt.length).toBeLessThanOrEqual(260)
    expect(formatForPrompt([])).toBe('')
    expect(buildSystemPrompt('C:\\p', 'npm test')).not.toContain('Gedächtnis aus früheren Sitzungen')
    expect(buildSystemPrompt('C:\\p', 'npm test', txt)).toContain('Gedächtnis aus früheren Sitzungen (beachte diese Regeln):\n- Regel A')
    expect(buildSystemPrompt('C:\\p', 'npm test')).toContain('rufe remember auf')
  })
})

describe('remember-Tool', () => {
  const ctx = (memory?: MemoryStore): ToolContext => ({ cwd: 'C:\\proj', commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, memory })
  it('legt Punkt an und liefert ihn als memory zurueck; ohne Gedaechtnis -> Fehlertext', async () => {
    const m = new MemoryStore(() => dir)
    const r = await rememberTool.run({ title: 'MSVC braucht /std:c++20 für std::format', body: 'Flag setzen.', tags: ['msvc'] }, ctx(m))
    expect(r.ok).toBe(true)
    expect(r.output).toMatch(/^Gemerkt: MSVC braucht/)
    expect(r.memory?.project).toBe('C:\\proj')
    expect(m.list()).toHaveLength(1)
    expect((await rememberTool.run({ title: 'x', body: '' }, ctx(m))).ok).toBe(false)
    expect((await rememberTool.run({ title: 'x', body: 'y' }, ctx())).output).toContain('nicht verfügbar')
  })
  it('lehnt Dateiinhalte/Code-Dumps ab (nur Regeln, Privatsphaere)', async () => {
    const m = new MemoryStore(() => dir)
    const fence = await rememberTool.run({ title: 'main.cpp', body: ['```cpp', 'int main(){}', '```'].join('\n') }, ctx(m))
    expect(fence.ok).toBe(false)
    expect(fence.output).toContain('Code-Block')
    const many = await rememberTool.run({ title: 'datei', body: Array.from({ length: 12 }, (_, i) => `zeile ${i}`).join('\n') }, ctx(m))
    expect(many.ok).toBe(false)
    expect(many.output).toContain('Zeilen')
    const long = await rememberTool.run({ title: 'lang', body: 'x'.repeat(601) }, ctx(m))
    expect(long.ok).toBe(false)
    expect(long.output).toContain('Zeichen')
    expect(m.list()).toHaveLength(0)
  })
})
