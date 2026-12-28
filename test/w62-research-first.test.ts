// Welle 62: Proaktive Recherche- & Plan-Disziplin vor dem Bauen (Doku, GitHub, Reddit, Foren -> Hypothese/Plan -> Bauen).
// Ausschliesslich erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { researchContextHint } from '@core/verify/web-assist'
import { buildFreshRetryNote } from '@core/verify/fresh-retry'
import { webSearchTool } from '@core/tools/web_search'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w62-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })

describe('Welle 62: Proaktive Recherche- & Plan-Disziplin', () => {
  it('raet bei Bugs, Setup, Architektur und externer Technik zu Recherche -> Hypothese/Plan -> Bauen', () => {
    const h1 = researchContextHint('Warum funktioniert mein Vulkan Shader unter Windows nicht richtig?', cwd)
    expect(h1).toContain('web_search')
    expect(h1).toContain('fetch_top=1')
    expect(h1).toContain('GitHub Issues')
    expect(h1).toContain('Reddit')
    expect(h1).toContain('Hypothese & Mini-Plan')

    const h2 = researchContextHint('Wie baue ich am besten eine WebSocket-Architektur mit Electron?', cwd)
    expect(h2).toContain('web_search')
    expect(h2).toContain('Gezielt umsetzen')
  })

  it('bleibt still bei Smalltalk und trivialem lokalem Umbenennen', () => {
    expect(researchContextHint('hallo', cwd)).toBe('')
    expect(researchContextHint('Benenne die Variable foo in bar um', cwd)).toBe('')
    expect(researchContextHint('Tippfehler in zeile 12 korrigieren', cwd)).toBe('')
  })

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
