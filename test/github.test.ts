// Welle 10: GitHub-Werkzeuge - ohne echtes Netz (fetch gestubbt, fetch_repo mit lokalem git-Repo ueber file://)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseRepoRef, githubSearchTool, githubReadTool, githubFetchRepoTool, githubOverview, GITHUB_LIMIT_MSG, GITHUB_OFF_MSG } from '../src/core/tools/github'
import { getTool, planRefusal } from '../src/core/tools/registry'
import { WebConfigSchema, type ToolContext, type WebSettings } from '../src/core/types'

type Route = (url: string, init?: RequestInit) => Response | undefined
const json = (body: unknown, status = 200, h: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...h } })
const text = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'text/plain' } })

let calls: { url: string; headers: Record<string, string> }[] = []
function stub(route: Route): void {
  calls = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> })
    return route(String(url), init) ?? json({ message: 'Not Found' }, 404)
  })
}
const web = (over: Partial<WebSettings> = {}): WebSettings => ({ ...WebConfigSchema.parse({}), ...over })
function ctx(over: Partial<ToolContext> = {}): ToolContext {
  return { cwd: process.cwd(), commandTimeoutSec: 60, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, web: web(), ...over }
}

const repoRoute: Route = (u) => {
  if (u.endsWith('/repos/o/r')) return json({ default_branch: 'main', description: 'Testrepo', stargazers_count: 5 })
  if (u.includes('/repos/o/r/readme')) return text(Array.from({ length: 300 }, (_, i) => `readme ${i + 1}`).join('\n'))
  if (u.includes('/repos/o/r/git/trees/main')) return json({ tree: [{ path: 'src', type: 'tree' }, { path: 'src/a.ts', type: 'blob' }, { path: 'src/x/deep.ts', type: 'blob' }, { path: 'README.md', type: 'blob' }] })
  return undefined
}

afterEach(() => vi.unstubAllGlobals())

describe('parseRepoRef', () => {
  it('erkennt Kurzform, github:, URL mit tree/blob', () => {
    expect(parseRepoRef('SFML/SFML')).toEqual({ owner: 'SFML', repo: 'SFML' })
    expect(parseRepoRef('github:o/r.git')).toEqual({ owner: 'o', repo: 'r' })
    expect(parseRepoRef('https://github.com/o/r/blob/dev/src/a.ts')).toEqual({ owner: 'o', repo: 'r', ref: 'dev', path: 'src/a.ts' })
    expect(parseRepoRef('https://github.com/o/r/tree/v1/')).toEqual({ owner: 'o', repo: 'r', ref: 'v1' })
    expect(parseRepoRef('nur-ein-teil')).toBeNull()
  })
})

describe('github-Tools', () => {
  it('registriert mit richtigen Arten; fetch_repo im Plan-Modus gesperrt', () => {
    expect(getTool('github_search')?.kind).toBe('web')
    expect(getTool('github_read')?.kind).toBe('web')
    expect(getTool('github_fetch_repo')?.kind).toBe('write')
    // Welle 72: die Tool-Liste ist in jedem Modus gleich - gesperrt wird beim Aufruf
    expect(planRefusal(getTool('github_read')!, {}, 'web')).toBeNull()
    expect(planRefusal(getTool('github_fetch_repo')!, {}, 'write')).toContain('Gesperrt')
  })
  it('aus-Schalter: alle Tools melden "aus"', async () => {
    stub(() => undefined)
    const c = ctx({ web: web({ githubEnabled: false }) })
    for (const t of [githubSearchTool, githubReadTool, githubFetchRepoTool]) expect((await t.run({ query: 'x', repo: 'o/r' }, c)).output).toBe(GITHUB_OFF_MSG)
    expect(calls.length).toBe(0)
  })
  it('Code-Suche mit Token: Text-Match-Fragmente, Header mit Token', async () => {
    stub((u) => (u.includes('/search/code') ? json({ total_count: 1, items: [{ path: 'src/Window.cpp', repository: { full_name: 'SFML/SFML' }, text_matches: [{ fragment: 'void Window::create(VideoMode mode)' }] }] }) : undefined))
    const r = await githubSearchTool.run({ query: 'Window::create', repo: 'SFML/SFML' }, ctx({ web: web({ githubToken: 'tok' }) }))
    expect(r.ok).toBe(true)
    expect(r.output).toContain('SFML/SFML – src/Window.cpp')
    expect(r.output).toContain('void Window::create')
    expect(calls[0].url).toContain(encodeURIComponent('repo:SFML/SFML'))
    expect(calls[0].headers.Authorization).toBe('Bearer tok')
    expect(calls[0].headers.Accept).toContain('text-match')
    expect(calls[0].headers['User-Agent']).toBe('Forge')
  })
  it('Code-Suche ohne Token weicht auf Repo-Suche aus und sagt es', async () => {
    stub((u) => (u.includes('/search/repositories') ? json({ total_count: 1, items: [{ full_name: 'a/b', stargazers_count: 9, language: 'C++', description: 'Engine' }] }) : undefined))
    const r = await githubSearchTool.run({ query: 'vulkan engine' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Code-Suche braucht ein GitHub-Token')
    expect(r.output).toContain('a/b (★ 9, C++) – Engine')
  })
  it('Issues-Suche', async () => {
    stub((u) => (u.includes('/search/issues') ? json({ items: [{ title: 'Crash', number: 7, state: 'open', repository_url: 'https://api.github.com/repos/o/r', body: 'beim Start' }] }) : undefined))
    const r = await githubSearchTool.run({ query: 'crash', type: 'issues' }, ctx())
    expect(r.output).toContain('o/r#7 [Issue, open] Crash')
  })
  it('Limit-403 -> verstaendliche Meldung', async () => {
    stub(() => json({ message: 'rate limit' }, 403, { 'x-ratelimit-remaining': '0' }))
    const r = await githubReadTool.run({ repo: 'o/r' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toBe(GITHUB_LIMIT_MSG)
  })
  it('github_read ohne Pfad: README gekuerzt + Baum Tiefe <= 2', async () => {
    stub(repoRoute)
    const r = await githubReadTool.run({ repo: 'https://github.com/o/r' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('erste 150 von 300 Zeilen')
    expect(r.output).toContain('readme 150')
    expect(r.output).not.toContain('readme 151')
    expect(r.output).toContain('src/a.ts')
    expect(r.output).toContain('src/')
    expect(r.output).not.toContain('deep.ts')
  })
  it('github_read Datei: Bereich, Umriss bei grossen Dateien, Ordner', async () => {
    const big = Array.from({ length: 250 }, (_, i) => (i === 10 ? 'export function hallo(): void {' : `// z ${i + 1}`)).join('\n')
    stub((u) => {
      if (u.endsWith('/repos/o/r')) return json({ default_branch: 'main' })
      if (u.includes('/contents/src/big.ts')) return json({ type: 'file', name: 'big.ts' })
      if (u.includes('/contents/src?')) return json([{ name: 'big.ts', type: 'file', size: 10 }, { name: 'x', type: 'dir' }])
      if (u === 'https://raw.githubusercontent.com/o/r/main/src/big.ts') return text(big)
      return undefined
    })
    const ol = await githubReadTool.run({ repo: 'o/r', path: 'src/big.ts' }, ctx())
    expect(ol.output).toContain('Umriss')
    expect(ol.output).toContain('hallo')
    const part = await githubReadTool.run({ repo: 'o/r', path: 'src/big.ts', start_line: 5, end_line: 6 }, ctx())
    expect(part.output).toContain('5: // z 5')
    expect(part.output).toContain('6: // z 6')
    expect(part.output).not.toContain('7: ')
    const dir = await githubReadTool.run({ repo: 'o/r', path: 'src' }, ctx())
    expect(dir.output).toContain('x/')
    expect(dir.output).toContain('big.ts (10 B)')
  })
  it('githubOverview fuer den Stichwort-Anhang', async () => {
    stub(repoRoute)
    const s = await githubOverview({ owner: 'o', repo: 'r' }, web())
    expect(s).toContain('GitHub o/r (Branch main, ★ 5) – Testrepo')
  })
})

describe('github_fetch_repo (lokales git-Repo, file://)', () => {
  let dir: string
  let src: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'forge-gh-'))
    src = join(dir, 'quelle')
    await mkdir(join(src, 'docs'), { recursive: true })
    await writeFile(join(src, 'README.md'), '# Hallo\n')
    await writeFile(join(src, 'docs', 'api.md'), 'API-Doku\n')
    execSync('git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm init', { cwd: src })
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  it('klont, loescht .git, registriert Wissensquelle; subdir; vorhandener Ordner', async () => {
    const added: { path: string; name?: string }[] = []
    const knowledge = { search: async () => [], listSources: () => [], addSource: async (i: { path: string; name?: string }) => { added.push(i); return { id: 'k', name: i.name ?? '', path: i.path, enabled: true, provider: 'x', files: 0, chunks: 0, indexedAt: null } } }
    const c = ctx({ cwd: dir, knowledge })
    const url = pathToFileURL(src).href
    const r = await githubFetchRepoTool.run({ repo: 'o/r', url }, c)
    expect(r.ok, r.output).toBe(true)
    const target = join(dir, 'docs', 'web', 'o-r')
    // Windows-Checkout konvertiert LF auf CRLF (git autocrlf) – Vergleich normiert das Zeilenende.
    expect((await readFile(join(target, 'docs', 'api.md'), 'utf8')).replace(/\r\n/g, '\n')).toBe('API-Doku\n')
    expect(existsSync(join(target, '.git'))).toBe(false)
    expect(r.output).toContain('Dateien: 2')
    expect(r.output).toContain('Wissensquelle: o/r')
    expect(added).toEqual([{ path: target, name: 'o/r' }])
    const again = await githubFetchRepoTool.run({ repo: 'o/r', url }, c)
    expect(again.ok).toBe(false)
    expect(again.output).toContain('existiert schon')
    const sub = await githubFetchRepoTool.run({ repo: 'o/r', url, subdir: 'docs', dir: 'eigen', register: false }, c)
    expect(sub.ok, sub.output).toBe(true)
    expect(existsSync(join(dir, 'eigen', 'o-r', 'api.md'))).toBe(true)
    expect(existsSync(join(dir, 'eigen', 'o-r', 'README.md'))).toBe(false)
    expect(existsSync(join(dir, 'eigen', 'o-r.forge-tmp'))).toBe(false)
  })
})
