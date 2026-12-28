// Welle 10: GitHub durchsuchen, lesen und holen. Nur api.github.com, raw.githubusercontent.com und codeload.github.com
// (bzw. git clone von github.com) - keine KI-Cloud. Token optional aus den Einstellungen (web.githubToken), bleibt lokal.
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolContext, ToolDefinition, WebSettings } from '../types'
import { GITHUB_API, GITHUB_RAW, GITHUB_README_MAX_LINES, GITHUB_TREE_MAX_ENTRIES } from '../types'
import { webConfig } from './web_search'
import { runShell } from './run_command'
import { resolveSaveDir } from './web_save'
import { langOf, outlineOf } from '../context/outline'

export class GithubError extends Error {}

export const GITHUB_OFF_MSG = 'GitHub-Werkzeuge sind in den Einstellungen aus (Einstellungen → Wissen & Werkzeuge → „GitHub durchsuchen“).'
export const GITHUB_LIMIT_MSG = 'GitHub-Limit erreicht (ohne Token 60 Anfragen/Stunde). Später erneut versuchen oder unter Einstellungen → Wissen & Werkzeuge → GitHub einen Zugang eintragen.'
const FILE_OUTLINE_LINES = 200
const TIMEOUT_SEC = 30

export interface RepoRef {
  owner: string
  repo: string
  ref?: string
  path?: string
}

/** 'owner/repo' | 'github:owner/repo' | 'https://github.com/owner/repo[/tree|blob/<ref>/<path>]' -> Teile. null = nicht erkannt. */
export function parseRepoRef(input: string): RepoRef | null {
  let s = String(input ?? '').trim().replace(/^github:/i, '')
  s = s.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '')
  const parts = s.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/i, '')
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null
  const out: RepoRef = { owner, repo }
  if ((parts[2] === 'tree' || parts[2] === 'blob') && parts[3]) {
    out.ref = parts[3]
    if (parts.length > 4) out.path = parts.slice(4).join('/')
  }
  return out
}

function headers(cfg: WebSettings, accept = 'application/vnd.github+json'): Record<string, string> {
  const h: Record<string, string> = { Accept: accept, 'User-Agent': 'Forge', 'X-GitHub-Api-Version': '2022-11-28' }
  if (cfg.githubToken) h.Authorization = `Bearer ${cfg.githubToken}`
  return h
}

async function doFetch(url: string, h: Record<string, string>, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_SEC * 1000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(url, { headers: h, signal: ctrl.signal, redirect: 'follow' })
    if (res.status === 403 || res.status === 429) {
      if (res.headers.get('x-ratelimit-remaining') === '0' || res.status === 429) throw new GithubError(GITHUB_LIMIT_MSG)
    }
    return res
  } catch (e) {
    if (e instanceof GithubError) throw e
    const err = e as Error
    if (err.name === 'AbortError') throw new GithubError(`GitHub nicht erreichbar: Zeitüberschreitung (${url}).`)
    throw new GithubError(`GitHub nicht erreichbar: ${err.message}`)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function failText(res: Response, what: string): Promise<never> {
  let msg = ''
  try {
    const j = (await res.json()) as { message?: string }
    msg = j.message ?? ''
  } catch { /* kein JSON */ }
  if (res.status === 404) throw new GithubError(`${what}: nicht gefunden (404). Repo/Pfad/Branch prüfen – private Repos brauchen ein Token.`)
  if (res.status === 401) throw new GithubError(`${what}: Token ungültig (401). Einstellungen → Wissen & Werkzeuge → „GitHub für Projekte“ prüfen.`)
  throw new GithubError(`${what}: HTTP ${res.status}${msg ? ' – ' + msg : ''}`)
}

/** JSON von der GitHub-API (path beginnt mit '/'). */
export async function ghFetch<T = unknown>(path: string, cfg: WebSettings, o: { accept?: string; signal?: AbortSignal } = {}): Promise<T> {
  const res = await doFetch(GITHUB_API + path, headers(cfg, o.accept), o.signal)
  if (!res.ok) await failText(res, 'GitHub-API')
  return (await res.json()) as T
}

/** Rohe Datei von raw.githubusercontent.com. */
export async function ghRaw(r: RepoRef, ref: string, path: string, cfg: WebSettings, signal?: AbortSignal): Promise<string> {
  const p = path.split('/').map(encodeURIComponent).join('/')
  const res = await doFetch(`${GITHUB_RAW}/${r.owner}/${r.repo}/${encodeURIComponent(ref)}/${p}`, headers(cfg, '*/*'), signal)
  if (!res.ok) await failText(res, `Datei ${path}`)
  return await res.text()
}

async function defaultBranch(r: RepoRef, cfg: WebSettings, signal?: AbortSignal): Promise<{ branch: string; description: string; stars: number }> {
  const j = await ghFetch<{ default_branch?: string; description?: string | null; stargazers_count?: number }>(`/repos/${r.owner}/${r.repo}`, cfg, { signal })
  return { branch: j.default_branch || 'main', description: j.description ?? '', stars: j.stargazers_count ?? 0 }
}

/** README (gekuerzt) + Dateibaum (Tiefe <= 2, begrenzt) - fuer github_read ohne Pfad und den Stichwort-Anhang. */
export async function githubOverview(r: RepoRef, cfg: WebSettings, signal?: AbortSignal): Promise<string> {
  const info = await defaultBranch(r, cfg, signal)
  const ref = r.ref || info.branch
  const out: string[] = [`GitHub ${r.owner}/${r.repo} (Branch ${ref}${info.stars ? `, ★ ${info.stars}` : ''})${info.description ? ' – ' + info.description : ''}`]
  try {
    const res = await doFetch(`${GITHUB_API}/repos/${r.owner}/${r.repo}/readme${r.ref ? `?ref=${encodeURIComponent(r.ref)}` : ''}`, headers(cfg, 'application/vnd.github.raw'), signal)
    if (res.ok) {
      const lines = (await res.text()).split('\n')
      out.push('', `## README${lines.length > GITHUB_README_MAX_LINES ? ` (erste ${GITHUB_README_MAX_LINES} von ${lines.length} Zeilen)` : ''}`, lines.slice(0, GITHUB_README_MAX_LINES).join('\n'))
    } else out.push('', '## README', '(keine README gefunden)')
  } catch (e) {
    if (e instanceof GithubError && e.message === GITHUB_LIMIT_MSG) throw e
    out.push('', '## README', '(nicht lesbar)')
  }
  const tree = await ghFetch<{ tree?: { path: string; type: string }[]; truncated?: boolean }>(`/repos/${r.owner}/${r.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, cfg, { signal })
  const all = (tree.tree ?? []).filter((e) => e.path.split('/').length <= 2)
  const shown = all.slice(0, GITHUB_TREE_MAX_ENTRIES)
  out.push('', `## Dateibaum (Tiefe ≤ 2${all.length > shown.length ? `, ${shown.length} von ${all.length} Einträgen` : ''})`)
  for (const e of shown) out.push(e.type === 'tree' ? `${e.path}/` : e.path)
  out.push('', `Einzelne Dateien: github_read repo=${r.owner}/${r.repo} path=<pfad>; ganzes Repo lokal: github_fetch_repo.`)
  return out.join('\n')
}

function guard(ctx: ToolContext): WebSettings | null {
  const cfg = webConfig(ctx)
  return cfg.githubEnabled === false ? null : cfg
}

function errOut(e: unknown): { ok: false; output: string } {
  return { ok: false, output: e instanceof GithubError ? e.message : 'GitHub-Fehler: ' + (e as Error).message }
}

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

// ---- github_search ----
interface CodeItem { path: string; html_url?: string; repository?: { full_name: string }; text_matches?: { fragment?: string }[] }
interface RepoItem { full_name: string; description?: string | null; stargazers_count?: number; language?: string | null; html_url?: string }
interface IssueItem { title: string; state?: string; html_url?: string; number?: number; repository_url?: string; pull_request?: unknown; body?: string | null }

export const githubSearchTool: ToolDefinition = {
  name: 'github_search',
  kind: 'web',
  description:
    'Sucht auf GitHub: code (Standard, braucht Token – sonst automatisch repos), repos oder issues.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'z. B. "Window::create language:cpp"' },
      type: { type: 'string', enum: ['code', 'repos', 'issues'], description: 'Standard code' },
      max: { type: 'number', description: 'Standard 8, max. 30' },
      repo: { type: 'string', description: 'Optional: owner/repo' }
    },
    required: ['query']
  },
  async run(args, ctx) {
    const cfg = guard(ctx)
    if (!cfg) return { ok: false, output: GITHUB_OFF_MSG }
    const query = String(args.query ?? '').trim()
    if (!query) return { ok: false, output: 'github_search: query fehlt.' }
    let type = String(args.type ?? 'code')
    if (!['code', 'repos', 'issues'].includes(type)) type = 'code'
    const max = Math.max(1, Math.min(30, Number(args.max) || 8))
    let q = query
    if (args.repo) {
      const r = parseRepoRef(String(args.repo))
      if (!r) return { ok: false, output: `github_search: repo "${String(args.repo)}" nicht erkannt (erwartet owner/repo).` }
      q += ` repo:${r.owner}/${r.repo}`
    }
    const notes: string[] = []
    if (type === 'code' && !cfg.githubToken) {
      type = 'repos'
      notes.push('Hinweis: Code-Suche braucht ein GitHub-Token (Einstellungen → Wissen & Werkzeuge → „GitHub für Projekte“) – stattdessen nach Repositories gesucht.')
      q = q.replace(/\s*repo:\S+/g, '').trim() || query
    }
    try {
      const enc = encodeURIComponent(q)
      const out: string[] = [...notes]
      if (type === 'code') {
        const j = await ghFetch<{ total_count?: number; items?: CodeItem[] }>(`/search/code?q=${enc}&per_page=${max}`, cfg, { accept: 'application/vnd.github.text-match+json', signal: ctx.signal })
        const items = (j.items ?? []).slice(0, max)
        out.push(`GitHub-Code-Suche „${q}“: ${j.total_count ?? items.length} Treffer, ${items.length} gezeigt.`)
        items.forEach((it, i) => {
          out.push(`${i + 1}. ${it.repository?.full_name ?? '?'} – ${it.path}`)
          for (const m of (it.text_matches ?? []).slice(0, 2)) if (m.fragment) out.push('   ' + clip(m.fragment.trim(), 300).replace(/\n/g, '\n   '))
        })
      } else if (type === 'repos') {
        const j = await ghFetch<{ total_count?: number; items?: RepoItem[] }>(`/search/repositories?q=${enc}&per_page=${max}`, cfg, { signal: ctx.signal })
        const items = (j.items ?? []).slice(0, max)
        out.push(`GitHub-Repo-Suche „${q}“: ${j.total_count ?? items.length} Treffer, ${items.length} gezeigt.`)
        items.forEach((it, i) => out.push(`${i + 1}. ${it.full_name} (★ ${it.stargazers_count ?? 0}${it.language ? ', ' + it.language : ''})${it.description ? ' – ' + clip(oneLine(it.description), 300) : ''}`))
      } else {
        const j = await ghFetch<{ total_count?: number; items?: IssueItem[] }>(`/search/issues?q=${enc}&per_page=${max}`, cfg, { signal: ctx.signal })
        const items = (j.items ?? []).slice(0, max)
        out.push(`GitHub-Issue-Suche „${q}“: ${j.total_count ?? items.length} Treffer, ${items.length} gezeigt.`)
        items.forEach((it, i) => {
          const repo = (it.repository_url ?? '').replace(/^.*\/repos\//, '')
          out.push(`${i + 1}. ${repo}#${it.number ?? '?'} [${it.pull_request ? 'PR' : 'Issue'}, ${it.state ?? '?'}] ${oneLine(it.title)}`)
          if (it.body) out.push('   ' + clip(oneLine(it.body), 300))
        })
      }
      if (out.length === notes.length + 1) out.push('(keine Treffer)')
      return { ok: true, output: out.join('\n') }
    } catch (e) {
      return errOut(e)
    }
  }
}

// ---- github_read ----
export const githubReadTool: ToolDefinition = {
  name: 'github_read',
  kind: 'web',
  description:
    'Liest ein GitHub-Repo online: ohne path README + Dateibaum; mit path Datei oder Ordner (große Dateien: Umriss, dann start_line/end_line).',
  parameters: {
    type: 'object',
    properties: {
      repo: { type: 'string', description: 'owner/repo oder GitHub-URL' },
      path: { type: 'string', description: 'Optional: Pfad im Repo' },
      ref: { type: 'string', description: 'Optional: Branch/Tag/Commit' },
      start_line: { type: 'number', description: 'ab 1' },
      end_line: { type: 'number', description: 'letzte Zeile' }
    },
    required: ['repo']
  },
  async run(args, ctx) {
    const cfg = guard(ctx)
    if (!cfg) return { ok: false, output: GITHUB_OFF_MSG }
    const r = parseRepoRef(String(args.repo ?? ''))
    if (!r) return { ok: false, output: `github_read: repo "${String(args.repo ?? '')}" nicht erkannt (erwartet owner/repo).` }
    if (args.ref) r.ref = String(args.ref)
    const path = String(args.path ?? r.path ?? '').replace(/^\/+|\/+$/g, '')
    try {
      if (!path) return { ok: true, output: await githubOverview(r, cfg, ctx.signal) }
      const ref = r.ref || (await defaultBranch(r, cfg, ctx.signal)).branch
      const contents = await ghFetch<unknown>(`/repos/${r.owner}/${r.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`, cfg, { signal: ctx.signal })
      if (Array.isArray(contents)) {
        const list = contents as { name: string; type: string; size?: number }[]
        return { ok: true, output: [`Ordner ${r.owner}/${r.repo}/${path} (${ref}), ${list.length} Einträge:`, ...list.map((e) => (e.type === 'dir' ? `${e.name}/` : `${e.name}${e.size ? ` (${e.size} B)` : ''}`))].join('\n') }
      }
      const text = await ghRaw(r, ref, path, cfg, ctx.signal)
      if (text.includes('\0')) return { ok: false, output: `${path} ist eine Binärdatei – nicht lesbar.` }
      const lines = text.split('\n')
      const s = Number(args.start_line) || 0
      const e = Number(args.end_line) || 0
      const head = `${r.owner}/${r.repo}/${path} (${ref}, ${lines.length} Zeilen)`
      if (s || e) {
        const from = Math.max(1, s || 1)
        const to = Math.min(lines.length, e || from + 199)
        return { ok: true, output: `${head}, Zeilen ${from}-${to}:\n` + lines.slice(from - 1, to).map((l, i) => `${from + i}: ${l}`).join('\n') }
      }
      if (lines.length > FILE_OUTLINE_LINES) {
        const ol = outlineOf(text, langOf(path))
        return { ok: true, output: `${head} – Umriss (Signaturen mit Zeilennummern; Details mit start_line/end_line):\n${ol.length ? ol.join('\n') : '(keine Deklarationen erkannt – lies mit start_line/end_line in Abschnitten)'}` }
      }
      return { ok: true, output: `${head}:\n` + lines.map((l, i) => `${i + 1}: ${l}`).join('\n') }
    } catch (e) {
      return errOut(e)
    }
  }
}

// ---- github_fetch_repo ----

/** Zielordner-Regel: dieselbe wie save_page/crawl_site (web_save.ts), inkl. Schutz vor Systemordnern. */
export function githubSaveBase(ctx: ToolContext, dirArg?: string): string {
  return resolveSaveDir(ctx, dirArg)
}

async function countFiles(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      const c = await countFiles(p)
      files += c.files
      bytes += c.bytes
    } else if (e.isFile()) {
      files++
      bytes += (await stat(p)).size
    }
  }
  return { files, bytes }
}

const SAFE_ARG = /^[\w.\-/:@+~%]+$/
const q = (s: string): string => `"${s}"`
function fmtSize(b: number): string {
  return b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`
}

export const githubFetchRepoTool: ToolDefinition = {
  name: 'github_fetch_repo',
  kind: 'write',
  description:
    'Lädt ein GitHub-Repo (ohne Verlauf) nach docs/web/<owner>-<repo> als Wissensquelle "owner/repo" (search_docs).',
  parameters: {
    type: 'object',
    properties: {
      repo: { type: 'string', description: 'owner/repo oder GitHub-URL' },
      dir: { type: 'string', description: 'Optional: Zielordner' },
      subdir: { type: 'string', description: 'Optional: nur diesen Unterordner behalten' },
      ref: { type: 'string', description: 'Optional: Branch/Tag' },
      register: { type: 'boolean' },
      overwrite: { type: 'boolean', description: 'Zielordner ersetzen' }
    },
    required: ['repo']
  },
  async run(args, ctx) {
    const cfg = guard(ctx)
    if (!cfg) return { ok: false, output: GITHUB_OFF_MSG }
    const r = parseRepoRef(String(args.repo ?? ''))
    if (!r) return { ok: false, output: `github_fetch_repo: repo "${String(args.repo ?? '')}" nicht erkannt (erwartet owner/repo).` }
    const ref = String(args.ref ?? r.ref ?? '').trim()
    const subdir = String(args.subdir ?? r.path ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const cloneUrl = String(args.url ?? '').trim() || `https://github.com/${r.owner}/${r.repo}.git`
    if (!SAFE_ARG.test(cloneUrl) || (ref && !SAFE_ARG.test(ref)) || (subdir && (!SAFE_ARG.test(subdir) || subdir.split('/').includes('..')))) {
      return { ok: false, output: 'github_fetch_repo: ungültige Zeichen in url/ref/subdir.' }
    }
    const base = githubSaveBase(ctx, args.dir as string | undefined)
    const target = join(base, `${r.owner}-${r.repo}`)
    const tmp = target + '.forge-tmp'
    try {
      if (existsSync(target) && (await readdir(target)).length) {
        if (args.overwrite !== true) return { ok: false, output: `Zielordner ${target} existiert schon und ist nicht leer. Mit overwrite=true ersetzen oder anderen dir wählen.` }
        await rm(target, { recursive: true, force: true })
      }
      await mkdir(base, { recursive: true })
      await rm(tmp, { recursive: true, force: true })
      const timeout = Math.max(120, ctx.commandTimeoutSec)
      let via = 'git clone'
      const hasGit = (await runShell('git --version', base, 20, ctx.signal)).code === 0
      if (hasGit) {
        const c = await runShell(`git clone --depth 1 ${ref ? `--branch ${q(ref)} ` : ''}${q(cloneUrl)} ${q(tmp)}`, base, timeout, ctx.signal)
        if (c.code !== 0) throw new GithubError(`git clone fehlgeschlagen${c.timedOut ? ' (Zeitüberschreitung)' : ''}:\n${c.output.slice(-1500)}`)
      } else {
        via = 'Tarball'
        const tref = ref || (await defaultBranch(r, cfg, ctx.signal)).branch
        const res = await doFetch(`https://codeload.github.com/${r.owner}/${r.repo}/tar.gz/${encodeURIComponent(tref)}`, headers(cfg, '*/*'), ctx.signal)
        if (!res.ok) await failText(res, 'Tarball')
        await mkdir(tmp, { recursive: true })
        const tgz = tmp + '.tar.gz'
        await writeFile(tgz, Buffer.from(await res.arrayBuffer()))
        const t = await runShell(`tar -xzf ${q(tgz)} --strip-components=1 -C ${q(tmp)}`, base, timeout, ctx.signal)
        await rm(tgz, { force: true })
        if (t.code !== 0) throw new GithubError(`tar fehlgeschlagen (tar nicht vorhanden?):\n${t.output.slice(-1000)}`)
      }
      await rm(join(tmp, '.git'), { recursive: true, force: true })
      if (subdir) {
        const src = join(tmp, ...subdir.split('/'))
        if (!existsSync(src) || !(await stat(src)).isDirectory()) throw new GithubError(`Unterordner "${subdir}" gibt es im Repo nicht.`)
        await rename(src, target)
        await rm(tmp, { recursive: true, force: true })
      } else {
        await rename(tmp, target)
      }
      const { files, bytes } = await countFiles(target)
      const name = `${r.owner}/${r.repo}`
      const out = [`Repo ${name}${ref ? ` (${ref})` : ''}${subdir ? `, nur ${subdir}/` : ''} per ${via} geholt.`, `Ordner: ${target}`, `Dateien: ${files}, Größe: ${fmtSize(bytes)}`]
      if (args.register !== false) {
        if (ctx.knowledge?.addSource) {
          try {
            await ctx.knowledge.addSource({ path: target, name })
            out.push(`Wissensquelle: ${name} (durchsuchbar mit search_docs source=${name})`)
          } catch (e) {
            out.push(`Wissensquelle konnte nicht angelegt werden: ${(e as Error).message}`)
          }
        } else out.push('Wissensquelle: nicht verfügbar (Ordner kann unter Gedächtnis → Quellen von Hand hinzugefügt werden).')
      }
      return { ok: true, output: out.join('\n') }
    } catch (e) {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
      return errOut(e)
    }
  }
}
