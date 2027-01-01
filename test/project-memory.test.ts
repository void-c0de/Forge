// Welle 9 CORE-B: Projektgedaechtnis FORGE.md (lesen, kuerzen, Gelernt-Abschnitt, Systemprompt)
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readProjectMemory, appendLearned, projectMemoryBlock, PROJECT_MEMORY_MAX_LEARNED } from '@core/memory/project'
import { buildProjektBlock, buildSystemPrompt } from '@core/prompts/system'
import { PROJECT_MEMORY_LEARNED_HEADING } from '@core/types'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-pm-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })

describe('Projektgedaechtnis', () => {
  it('ohne Datei leer, Block leer', () => {
    expect(readProjectMemory(cwd)).toBe('')
    expect(projectMemoryBlock('')).toBe('')
  })

  it('appendLearned legt Datei + Abschnitt an, dedupliziert, behaelt Rest', async () => {
    expect(appendLearned(cwd, 'Build mit cmake --build build ausführen.')).toBe(true)
    expect(appendLearned(cwd, '- build mit CMAKE --build build ausführen')).toBe(false)
    let t = await readFile(join(cwd, 'FORGE.md'), 'utf8')
    expect(t).toContain(PROJECT_MEMORY_LEARNED_HEADING)
    expect(t.match(/^- /gm)).toHaveLength(1)
    await writeFile(join(cwd, 'FORGE.md'), `# Projekt\nArchitektur: x\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n- alt eins\n\n## Stil\nTabs.\n`)
    appendLearned(cwd, 'neu zwei')
    t = await readFile(join(cwd, 'FORGE.md'), 'utf8')
    expect(t).toMatch(/- alt eins\n- neu zwei\n/)
    expect(t).toContain('## Stil\nTabs.')
    expect(t.startsWith('# Projekt')).toBe(true)
  })

  it('max. 60 Zeilen im Abschnitt, aelteste fliegen raus', async () => {
    for (let i = 0; i < PROJECT_MEMORY_MAX_LEARNED + 5; i++) appendLearned(cwd, `Regel Nummer ${i}`)
    const t = await readFile(join(cwd, 'FORGE.md'), 'utf8')
    expect(t.match(/^- /gm)).toHaveLength(PROJECT_MEMORY_MAX_LEARNED)
    expect(t).not.toContain('Regel Nummer 4\n')
    expect(t).toContain(`Regel Nummer ${PROJECT_MEMORY_MAX_LEARNED + 4}`)
  })

  it('kuerzt lange Dateien: Anfang + neueste Gelernt-Zeilen bleiben', async () => {
    const lines = Array.from({ length: 50 }, (_, i) => `- gelernt ${i} ${'x'.repeat(80)}`)
    await writeFile(join(cwd, 'FORGE.md'), `# Kopf ANFANG\n${'Füllung '.repeat(1500)}\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n${lines.join('\n')}\n`)
    const t = readProjectMemory(cwd, 6000)
    expect(t.length).toBeLessThanOrEqual(6000)
    expect(t).toContain('# Kopf ANFANG')
    expect(t).toContain('gelernt 49')
    expect(t).toContain('(gekürzt)')
  })

  it('Welle 95: der Block steht in „[Harness] Projekt …“ (nicht mehr im Systemprompt), hinter Ordner und Prüfbefehl', () => {
    const p = buildProjektBlock('C:/p', 'npm test', { projectMemory: projectMemoryBlock('Build: make $1') })
    expect(p).toContain('Projektgedächtnis (FORGE.md')
    expect(p).toContain('Build: make $1')
    expect(p.indexOf('Prüfbefehl: npm test')).toBeLessThan(p.indexOf('Projektgedächtnis'))
    expect(buildSystemPrompt()).not.toContain('Projektgedächtnis')
  })
})
