// Welle 8: Stichwoerter + Datei-Verweise in der Nutzer-Nachricht (Harness-seitig, deterministisch)
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDirectives, resolveFileRefs, directivesNote } from '../src/core/prompts/directives'
import { ForgeAgent } from '../src/core/agent'
import { HARNESS_FOCUS_PREFIX, HARNESS_NO_TOOLS, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

describe('parseDirectives', () => {
  it('findet Pfade in Backticks, nackt und mit Ordnern; keine URLs/Versionen', () => {
    const d = parseDirectives('Fixe `src/main.cpp` und util.h, siehe build_test.bat und https://example.com/x.html, Version 1.2.3, z.B. so.')
    expect(d.fileRefs).toEqual(['src/main.cpp', 'util.h', 'build_test.bat'])
  })
  it('erkennt Steuerwoerter', () => {
    const d = parseDirectives('Bitte nur lesen und nichts ändern. Ohne verify. Ohne Nachdenken. Alles lesen. Merke dir die Regel. Recherchiere kurz.')
    expect(d.readOnly).toBe(true)
    expect(d.noVerify).toBe(true)
    expect(d.thinking).toBe('off')
    expect(d.readAll).toBe(true)
    expect(d.remember).toBe(true)
    expect(d.web).toBe(true)
    expect(d.labels).toEqual(['nur lesen', 'ohne Prüfung', 'ohne Nachdenken', 'alles lesen', 'merken', 'Web-Recherche'])
  })
  it('Pruefbefehl, Etappen, Fokus, gruendlich', () => {
    expect(parseDirectives('Prüfbefehl: npm test\nDann in Etappen vorgehen und gründlich nachdenken.')).toMatchObject({ verifyCommand: 'npm test', stages: true, thinking: 'auto' })
    expect(parseDirectives('Ändere nur main.cpp, keine anderen Dateien, ohne Etappen.')).toMatchObject({ focus: true, stages: false, fileRefs: ['main.cpp'] })
    expect(parseDirectives('Hallo, wie geht es dir?').labels).toEqual([])
  })
  it('Wissensquelle ansprechen: #Name, Wissen: Name, aus der Quelle Name', () => {
    expect(parseDirectives('Nutze #SDK-Doku und Wissen: Vulkan Spec, dann aus der Quelle „Handbuch“ nachsehen.').knowledge).toEqual(['sdk-doku', 'vulkan spec', 'handbuch'])
    expect(parseDirectives('#include <x.h> ist egal').knowledge).toEqual(['include'])
  })
})

describe('resolveFileRefs', () => {
  let cwd = ''
  beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-dir-')) })
  afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })
  it('kleine Datei ganz, grosse als Umriss, fehlende gemeldet, Pfad ausserhalb verweigert', async () => {
    await mkdir(join(cwd, 'src'))
    await writeFile(join(cwd, 'src/a.h'), '#pragma once\nint add(int a, int b);\n')
    await writeFile(join(cwd, 'src/big.cpp'), Array.from({ length: 400 }, (_, i) => (i % 50 === 0 ? `int f${i}(int x) {` : `  // z ${i}`)).join('\n'))
    const r = await resolveFileRefs(cwd, ['src/a.h', 'src/big.cpp', 'nope.h', '../etc/passwd'])
    expect(r.found).toEqual(['src/a.h', 'src/big.cpp'])
    expect(r.missing).toEqual(['nope.h', '../etc/passwd'])
    expect(r.attachments[0].name).toBe('src/a.h')
    expect(r.attachments[0].content).toContain('int add')
    expect(r.attachments[1].name).toBe('src/big.cpp (Umriss)')
    expect(r.attachments[1].content).toContain('f50')
    expect(r.attachments[1].content.length).toBeLessThan(2000)
    const note = directivesNote(parseDirectives('x'), r)
    expect(note).toContain('Nicht gefunden: nope.h')
  })
})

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
  it('referenzierte Datei liegt als Anhang bei, Chips gesetzt, Fokus blockt fremde Datei, ohne verify -> Abschluss ohne Pruefung', async () => {
    const ev = await run(
      [{ toolCalls: [{ name: 'write_file', arguments: { path: 'c.cpp', content: 'x' } }] }, { toolCalls: [{ name: 'write_file', arguments: { path: 'a.cpp', content: 'int main() { return 1; }\n' } }] }, { content: '## Fertig' }],
      'Ändere nur a.cpp (nutze b.h), ohne verify.'
    )
    const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
    expect(user.message.directives).toEqual(['ohne Prüfung', 'nur diese Dateien'])
    expect(user.message.attachments).toEqual(['a.cpp', 'b.h'])
    expect(user.message.content).toContain('[Harness] Erkannte Stichwörter')
    expect(user.message.content).toContain('#pragma once')
    const results = ev.filter((e) => e.type === 'tool_result') as Extract<RunEvent, { type: 'tool_result' }>[]
    expect(results[0].ok).toBe(false)
    expect(results[0].output.startsWith(HARNESS_FOCUS_PREFIX)).toBe(true)
    expect(results[1].ok).toBe(true)
    const done = ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.status).toBe('success')
    expect(srv!.requests.length).toBe(3) // kein Auto-Verify, keine Ablehnung
  })
  it('Wissensquelle per #Name: Treffer als Anhang, unbekannte Quelle als Chip gemeldet', async () => {
    const knowledge = {
      listSources: () => [{ id: 'k1', name: 'SDK-Doku', path: '/x', enabled: true, files: 1, chunks: 1, indexedAt: 0 }],
      search: async (_q: string, _l?: number, sourceId?: string) => (sourceId === 'k1' ? [{ sourceId: 'k1', sourceName: 'SDK-Doku', file: 'api.md', startLine: 1, endLine: 3, score: 0.9, text: 'vkCreateDevice erzeugt ein Device.' }] : [])
    }
    const ev = await run([{ content: 'ok' }], 'Erkläre vkCreateDevice laut #SDK-Doku und #Nix.', { knowledge: knowledge as never })
    const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
    expect(user.message.directives).toEqual(['erklären', 'Wissen: SDK-Doku', 'Wissensquelle unbekannt: nix'])
    expect(user.message.attachments).toEqual(['Wissen: SDK-Doku'])
    expect(user.message.content).toContain('vkCreateDevice erzeugt ein Device.')
  })
  it('Wissensfrage: Hinweis unsichtbar im Harness-Block, Tool-Aufruf wird abgelehnt (Tool-Liste bleibt gleich)', async () => {
    const ev = await run([{ toolCalls: [{ name: 'read_file', arguments: { path: 'a.cpp' } }] }, { content: 'Ein Mutex schützt gemeinsame Daten.' }], 'was ist ein Mutex?')
    const user = ev.find((e) => e.type === 'message' && e.message.role === 'user') as Extract<RunEvent, { type: 'message' }>
    expect(user.message.content.startsWith('was ist ein Mutex?\n\n[Harness] Erkannte Stichwörter:')).toBe(true)
    expect(user.message.content).toContain('KEINE Tools')
    expect(user.message.directives).toContain('Wissensfrage')
    const res = ev.find((e) => e.type === 'tool_result') as Extract<RunEvent, { type: 'tool_result' }>
    expect(res.ok).toBe(false)
    expect(res.output).toBe(HARNESS_NO_TOOLS)
    const done = ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.status).toBe('success')
    expect(done.finalMessage).toContain('Mutex')
    // KV-Cache: gleiche Werkzeuge wie bei einem normalen Auftrag
    expect(srv!.requests[0].body.tools?.length).toBeGreaterThan(3)
    expect(JSON.stringify(srv!.requests[0].body.tools)).toBe(JSON.stringify(srv!.requests[1].body.tools))
    expect(JSON.stringify(srv!.requests[0].body.messages?.[0])).toBe(JSON.stringify(srv!.requests[1].body.messages?.[0])) // Systemprompt gleich
  })
  it('Smalltalk: Modell besteht auf Werkzeugen -> Lauf endet nach 2 abgelehnten Runden', async () => {
    const call = { toolCalls: [{ name: 'list_files', arguments: {} }] }
    const ev = await run([call, call, call, { content: 'x' }], 'hallo')
    const done = ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.status).toBe('incomplete')
    expect(srv!.requests.length).toBe(2)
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
  it('erkennt github:owner/repo und GitHub-URLs, Chip + Span-Art github', async () => {
    const { directiveSpans } = await import('../src/core/prompts/directive-patterns')
    const d = parseDirectives('Schau in github:SFML/SFML und https://github.com/o/r/blob/main/src/a.cpp, dann github:sfml/sfml.')
    expect(d.github).toEqual(['SFML/SFML', 'o/r'])
    expect(d.labels).toEqual(['GitHub: SFML/SFML', 'GitHub: o/r'])
    expect(d.fileRefs).toEqual([])
    const t = 'siehe github:o/r bitte'
    const sp = directiveSpans(t).filter((s) => s.kind === 'github')
    expect(sp.map((s) => t.slice(s.start, s.end))).toEqual(['github:o/r'])
    expect(directivesNote(d, { found: [], missing: [], skipped: [] })).toContain('github_read')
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
      expect(user.message.directives).toEqual(['erklären', 'GitHub: o/r', 'GitHub nicht erreichbar: x/kaputt'])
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

describe('Stichwort crawlen (Welle 10)', () => {
  it('erkennt crawle/speichere Doku + URLs, Hinweis nennt crawl_site und die URL', () => {
    const d = parseDirectives('Crawle https://www.sfml-dev.org/documentation/3.0.0/ komplett und speichere die Doku als Wissensquelle.')
    expect(d.crawl).toBe(true)
    expect(d.urls).toEqual(['https://www.sfml-dev.org/documentation/3.0.0/'])
    expect(d.labels).toContain('crawlen')
    const note = directivesNote(d, { found: [], missing: [], skipped: [] })
    expect(note).toContain('crawl_site')
    expect(note).toContain('https://www.sfml-dev.org/documentation/3.0.0/')
    expect(parseDirectives('Speichere die Seite https://example.com/a als Datei.').labels).toContain('Seite speichern')
    expect(parseDirectives('Bitte nichts speichern.').crawl).toBeUndefined()
  })
})
