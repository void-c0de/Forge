// Welle 62: Proaktive Recherche- & Plan-Disziplin vor dem Bauen (Doku, GitHub, Reddit, Foren -> Hypothese/Plan -> Bauen).
// Ausschliesslich erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFreshRetryNote } from '@core/verify/fresh-retry'
import { webSearchTool } from '@core/tools/web_search'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w62-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })

describe('Welle 62: Proaktive Recherche- & Plan-Disziplin', () => {
  it('Fresh-Retry-Pivot fordert explizit web_search (GitHub/Reddit/Doku) vor dem naechsten Fix', () => {
    const note = buildFreshRetryNote({
      streak: 2,
      originalTask: 'Fixe den Linker-Fehler',
      lastErrorLine: 'undefined reference to foo',
      recentFiles: ['src/main.cpp']
    })
    expect(note).toContain('web_search')
    expect(note).toContain('GitHub Issues')
  })

  it('web_search-Beschreibung nennt klar Quellen und fetch_top=1', () => {
    expect(webSearchTool.description).toContain('GitHub')
    expect(webSearchTool.description).toContain('Reddit')
    expect(webSearchTool.description).toContain('fetch_top=1')
  })
})
