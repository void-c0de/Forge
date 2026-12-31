// Welle 8: Stichwoerter + Datei-Verweise in der Nutzer-Nachricht (Harness-seitig, deterministisch)
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDirectives, directivesNote } from '../src/core/prompts/directives'
import { ForgeAgent } from '../src/core/agent'
import { HARNESS_NO_TOOLS, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

describe('Agent mit Stichwoertern', () => {
  let cwd = ''
  let srv: MockServer | null = null
  let n = 0
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'forge-dir-'))
    await writeFile(join(cwd, 'a.cpp'), 'int main() { return 0; }\n')
    await writeFile(join(cwd, 'b.h'), '#pragma once\n')
  })
  afterEach(async () => { await srv?.close(); await rm(cwd, { recursive: true, force: true }) })
  async function run(script: MockTurn[], userInput: string, over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const events: RunEvent[] = []
    await new ForgeAgent().startRun({
      runId: `d-${++n}`, sessionId: 's', cwd, mode: 'auto', messages: [], userInput, maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 60,
      compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', loopGuard: false, stages: false, ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }, (e) => events.push(e))
    return events
  }
  it('Wissensquelle per #Name: Treffer als Anhang; eine unbekannte Quelle meldet nichts mehr (Welle 85)', async () => {
    const knowledge = {
      listSources: () => [{ id: 'k1', name: 'SDK-Doku', path: '/x', enabled: true, files: 1, chunks: 1, indexedAt: 0 }],
      search: async (_q: string, _l?: number, sourceId?: string) => (sourceId === 'k1' ? [{ sourceId: 'k1', sourceName: 'SDK-Doku', file: 'api.md', startLine: 1, endLine: 3, score: 0.9, text: 'vkCreateDevice erzeugt ein Device.' }] : [])
    }
    const ev = await run([{ content: 'ok' }], 'Erkläre vkCreateDevice laut #SDK-Doku und #Nix.', { knowledge: knowledge as never })
    const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
    expect(user.message.directives).toEqual(['Wissen: SDK-Doku'])
    expect(user.message.attachments).toEqual(['Wissen: SDK-Doku'])
    expect(user.message.content).toContain('vkCreateDevice erzeugt ein Device.')
  })
  it('eigenes Stichwort aus den Einstellungen: Hinweis + Wirkung nur lesen', async () => {
    const ev = await run([{ content: 'ok' }], 'Release prüfen', { keywordRules: [{ id: 'k1', enabled: true, pattern: 'release*', note: 'Erhöhe die Version.', label: 'Release', effect: 'readOnly' }] })
    const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
    expect(user.message.directives).toContain('Release')
    expect(user.message.content).toContain('Eigenes Stichwort „Release“: Erhöhe die Version.')
  })
  it('directives:false -> nichts erkannt', async () => {
    const ev = await run([{ content: 'ok' }], 'Lies a.cpp, nur lesen.', { directives: false })
    const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
    expect(user.message.directives).toBeUndefined()
    expect(user.message.attachments).toBeUndefined()
  })
})

describe('Welle 10: GitHub-Stichwort', () => {
  it('erkennt github:owner/repo (Adressen im Fließtext liest das Modell selbst), Chip + Span-Art github', async () => {
    const { directiveSpans } = await import('../src/core/prompts/directive-patterns')
    const d = parseDirectives('Schau in github:SFML/SFML und https://github.com/o/r/blob/main/src/a.cpp, dann github:sfml/sfml.')
    expect(d.github).toEqual(['SFML/SFML'])
    expect(d.labels).toEqual(['GitHub: SFML/SFML'])
    const t = 'siehe github:o/r bitte'
    const sp = directiveSpans(t).filter((s) => s.kind === 'github')
    expect(sp.map((s) => t.slice(s.start, s.end))).toEqual(['github:o/r'])
    expect(directivesNote(d)).toContain('github_read')
  })
  it('Agent: README + Baum als Anhang "GitHub: owner/repo"; Fehler -> Chip "nicht erreichbar"', async () => {
    const { vi } = await import('vitest')
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (!u.startsWith('https://api.github.com')) return realFetch(url, init)
      if (u.endsWith('/repos/o/r')) return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 })
      if (u.includes('/repos/o/r/readme')) return new Response('# Repo-Readme Inhalt', { status: 200 })
      if (u.includes('/git/trees/main')) return new Response(JSON.stringify({ tree: [{ path: 'src/main.c', type: 'blob' }] }), { status: 200 })
      return new Response('{}', { status: 404 })
    })
    const srv = await startMockServer([{ content: 'ok' }])
    const cwd = await mkdtemp(join(tmpdir(), 'forge-gh-dir-'))
    try {
      const ev: RunEvent[] = []
      await new ForgeAgent().startRun({
        runId: 'gh-1', sessionId: 's', cwd, mode: 'auto', messages: [], userInput: 'Erkläre github:o/r und github:x/kaputt.', maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 60,
        compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', loopGuard: false, stages: false,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
      }, (e) => ev.push(e))
      const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
      expect(user.message.directives).toEqual(['GitHub: o/r', 'GitHub nicht erreichbar: x/kaputt'])
      expect(user.message.attachments).toEqual(['GitHub: o/r'])
      expect(user.message.content).toContain('# Repo-Readme Inhalt')
      expect(user.message.content).toContain('src/main.c')
    } finally {
      vi.unstubAllGlobals()
      await srv.close()
      await rm(cwd, { recursive: true, force: true })
    }
  })
})
