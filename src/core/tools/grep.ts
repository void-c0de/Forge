import { spawn } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import type { ToolDefinition } from '../types'
import { echtesFs, orte, pfadInfo, resolveInCwd, toRel } from './paths'
import { gesperrtUnter, gleicherOrt, relIn, type Wurzel } from '../ordner'
import { DEFAULT_IGNORE, globToRegex } from './list_files'
import { GREP_MAX_CHARS, trimOutput } from './output'
import { whichProgram } from '../lsp/manager'
import { isWindows, windowsCmdExe } from '../platform'

/** Welle 27: hoechstens so viele Kontextzeilen vor/nach jedem Treffer (Parameter context, wie grep -C). */
export const GREP_MAX_CONTEXT = 5

const cutLine = (t: string): string => (t.length > 200 ? t.slice(0, 199) + '…' : t)

let rgCache: string | null | undefined
/** Fuer Tests: Pfad zu rg ueberschreiben (null = Fallback erzwingen, undefined = automatisch im PATH suchen). */
export function setRipgrepPathForTest(p: string | null | undefined): void {
  rgCache = p
}
function resolveRipgrep(): string | null {
  if (rgCache === undefined) rgCache = whichProgram('rg')
  return rgCache
}

function rgText(v: { text?: string; bytes?: string } | undefined): string {
  if (!v) return ''
  if (typeof v.text === 'string') return v.text
  if (typeof v.bytes === 'string') return Buffer.from(v.bytes, 'base64').toString('utf8')
  return ''
}

/**
 * Welle 38: Schnellpfad ueber ripgrep (rg --json), sofern im PATH installiert. Respektiert .gitignore im Projekt und
 * bricht nach max Treffern sofort ab. Liefert null, wenn rg fehlt oder den RegEx ablehnt (z. B. JS-Lookaround) -> stiller Rueckfall.
 */
export function grepWithRipgrep(opts: {
  cwd: string
  /** Ordner fuer die Anzeige der Pfade; fehlt = cwd. */
  orte?: Wurzel
  root: string
  pattern: string
  glob?: string
  max: number
  context: number
  signal?: AbortSignal
  /** Gesperrte Ordner unterhalb von root (absolut): werden nicht durchsucht. */
  sperren?: readonly string[]
}): Promise<{ hits: string[]; hitCount: number; shownByFile: Map<string, number>; timedOut?: boolean } | null> {
  const rgBin = resolveRipgrep()
  if (!rgBin || !opts.pattern) return Promise.resolve(null)
  const relRoot = toRel(opts.cwd, opts.root) || '.'
  const rootSeg = relRoot.split('/')[0] ?? ''
  const args = ['--json', '--ignore-case', '--hidden', '--no-ignore-parent', '--no-require-git', '--max-filesize', '2M']
  // Welle 55: wenn gezielt ein Unterordner angegeben ist (z. B. .forge/tmp/ausgabe), darf .gitignore ihn nicht verschlucken
  if (relRoot !== '.') args.push('--no-ignore-vcs')
  for (const ig of DEFAULT_IGNORE) {
    if (rootSeg !== ig) args.push('--glob', `!**/${ig}/**`)
  }
  if (opts.glob) args.push('--glob', opts.glob)
  const sperren = opts.sperren ?? []
  for (const s of sperren) {
    const r = relative(opts.cwd, s).split(sep).join('/')
    if (r && !r.startsWith('..')) args.push('--glob', `!/${r.replace(/[\\*?[\]{}!#]/g, '\\$&')}/**`)
  }
  if (opts.context > 0) args.push('-C', String(opts.context))
  args.push('--regexp', opts.pattern, '--', relRoot)

  return new Promise((done) => {
    let settled = false
    const finish = (v: { hits: string[]; hitCount: number; shownByFile: Map<string, number>; timedOut?: boolean } | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      done(v)
    }
    let child
    try {
      if (isWindows() && /\.(cmd|bat)$/i.test(rgBin)) {
        const cmdLine = [`"${rgBin}"`, ...args.map((a) => `"${a.replace(/"/g, '""')}"`)].join(' ')
        child = spawn(windowsCmdExe(), ['/d', '/s', '/c', `"${cmdLine}"`], {
          cwd: opts.cwd,
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
          windowsVerbatimArguments: true
        })
      } else {
        child = spawn(rgBin, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      }
    } catch {
      finish(null)
      return
    }
    let stoppedEarly = false
    let timedOut = false
    const stopChild = (): void => {
      try { child.stdout?.destroy() } catch { /* egal */ }
      try { child.kill() } catch { /* schon beendet */ }
    }
    const timer = setTimeout(() => { timedOut = true; stopChild() }, 15_000)
    const onAbort = (): void => { timedOut = true; stopChild() }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    const hits: string[] = []
    const shownByFile = new Map<string, number>()
    let hitCount = 0
    let curFile = ''
    let lastShownLine = -1
    let afterCount = 0
    let partial = ''

    const bumpShown = (abs: string): void => {
      shownByFile.set(abs, (shownByFile.get(abs) ?? 0) + 1)
    }
    const handleLine = (line: string): void => {
      if (!line || stoppedEarly) return
      let msg: { type?: string; data?: { path?: { text?: string; bytes?: string }; lines?: { text?: string; bytes?: string }; line_number?: number } }
      try { msg = JSON.parse(line) } catch { return }
      if (msg.type !== 'match' && msg.type !== 'context') return
      const rawPath = rgText(msg.data?.path)
      if (!rawPath) return
      const abs = resolve(opts.cwd, rawPath)
      if (sperren.some((s) => relIn(s, abs) !== null)) return
      const rel = toRel(opts.orte ?? opts.cwd, abs)
      const lineNum = Number(msg.data?.line_number ?? 0)
      if (!lineNum) return
      const text = rgText(msg.data?.lines).replace(/\r?\n$/, '')
      if (text.includes('\0')) return

      if (hitCount >= opts.max) {
        if (opts.context > 0 && msg.type === 'context' && rel === curFile && lineNum === lastShownLine + 1 && afterCount > 0) {
          hits.push(`${rel}-${lineNum}- ${cutLine(text)}`)
          lastShownLine = lineNum
          afterCount--
          bumpShown(abs)
          if (afterCount === 0) { stoppedEarly = true; stopChild(); finish({ hits, hitCount, shownByFile }) }
          return
        }
        stoppedEarly = true
        stopChild()
        finish({ hits, hitCount, shownByFile })
        return
      }

      if (msg.type === 'match') {
        hitCount++
        if (opts.context === 0) {
          hits.push(`${rel}:${lineNum}: ${cutLine(text)}`)
          bumpShown(abs)
          if (hitCount >= opts.max) { stoppedEarly = true; stopChild(); finish({ hits, hitCount, shownByFile }) }
          return
        }
        if (rel !== curFile) {
          if (hits.length > 0) hits.push('--')
          curFile = rel
        } else if (lastShownLine >= 0 && lineNum > lastShownLine + 1) {
          hits.push('--')
        }
        hits.push(`${rel}:${lineNum}: ${cutLine(text)}`)
        lastShownLine = lineNum
        bumpShown(abs)
        if (hitCount >= opts.max) afterCount = opts.context
      } else if (opts.context > 0) {
        if (rel !== curFile) {
          if (hits.length > 0) hits.push('--')
          curFile = rel
        } else if (lastShownLine >= 0 && lineNum > lastShownLine + 1) {
          hits.push('--')
        }
        hits.push(`${rel}-${lineNum}- ${cutLine(text)}`)
        lastShownLine = lineNum
        bumpShown(abs)
      }
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stoppedEarly) return
      partial += chunk.toString('utf8')
      let nl = partial.indexOf('\n')
      while (nl >= 0) {
        const line = partial.slice(0, nl).replace(/\r$/, '')
        partial = partial.slice(nl + 1)
        handleLine(line)
        if (stoppedEarly) { partial = ''; return }
        nl = partial.indexOf('\n')
      }
    })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      if (!stoppedEarly && partial.trim()) handleLine(partial.trim())
      // Welle 55: bei Zeitlimit/Abbruch NICHT in den langsamen JS-Fallback fallen (sonst haengt ein 60.000-Dateien-Ordner minutenlang!)
      if (timedOut) { finish({ hits, hitCount, shownByFile, timedOut: true }); return }
      if (!stoppedEarly && code !== 0 && code !== 1) { finish(null); return }
      finish({ hits, hitCount, shownByFile })
    })
  })
}

export const grepTool: ToolDefinition = {
  name: 'grep',
  kind: 'read',
  description: 'Sucht RegEx in Dateien. Ausgabe: pfad:zeile: text (Zeilen auf 200 Zeichen gekuerzt); mit context: Kontextzeilen als pfad-zeile- text, Gruppen durch -- getrennt.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regulaerer Ausdruck' },
      path: { type: 'string', description: 'Standard .' },
      glob: { type: 'string', description: 'z. B. *.ts' },
      max_results: { type: 'integer', description: 'Standard 50' },
      context: { type: 'integer', description: 'Kontextzeilen vor/nach jedem Treffer (wie grep -C), Standard 0, max 5' }
    },
    required: ['pattern']
  },
  async run(args, ctx) {
    let re: RegExp
    try {
      re = new RegExp(String(args.pattern ?? ''), 'i')
    } catch (e) {
      return { ok: false, output: 'Ungueltiger RegEx: ' + (e as Error).message }
    }
    const root = resolveInCwd(orte(ctx), args.path as string | undefined)
    // Welle 74: in einem weiteren Ordner sucht ripgrep von dort aus (dessen .gitignore gilt), angezeigt wird "name/pfad"
    const home = pfadInfo(orte(ctx), root)
    const sperren = gesperrtUnter(orte(ctx), root, echtesFs)
    const base = home.ok && !home.folder.main ? home.folder.path : ctx.cwd
    const glob = typeof args.glob === 'string' && args.glob ? globToRegex(args.glob) : null
    const max = Math.max(1, Number(args.max_results ?? 50) || 50)
    const C = Math.min(GREP_MAX_CONTEXT, Math.max(0, Math.floor(Number(args.context ?? 0) || 0)))
    const hits: string[] = []
    let hitCount = 0
    let scannedFiles = 0
    let fallbackCapped = false
    const deadline = Date.now() + 12_000
    const MAX_FALLBACK_FILES = 15_000
    const cut = (t: string): string => (t.length > 200 ? t.slice(0, 199) + '…' : t)
    const scanFile = async (abs: string): Promise<void> => {
      if (ctx.signal?.aborted || fallbackCapped) return
      if (++scannedFiles > MAX_FALLBACK_FILES || Date.now() > deadline) { fallbackCapped = true; return }
      const rel = toRel(orte(ctx), abs)
      if (glob && !glob.test(rel)) return
      let text: string
      try {
        const s = await stat(abs)
        if (s.size > 2_000_000) return
        text = await readFile(abs, 'utf8')
      } catch {
        return
      }
      if (text.includes('\0')) return
      const lines = text.split('\n').map((l) => l.replace(/\r$/, ''))
      let shown = 0
      let lastShown = -1 // Index der zuletzt ausgegebenen Zeile (Kontext nicht doppelt)
      for (let i = 0; i < lines.length && hitCount < max; i++) {
        if (!re.test(lines[i])) continue
        hitCount++
        if (C === 0) {
          hits.push(`${rel}:${i + 1}: ${cut(lines[i])}`)
          shown++
          continue
        }
        const from = Math.max(0, i - C, lastShown + 1)
        if (lastShown >= 0 ? from > lastShown + 1 : hits.length > 0) hits.push('--') // neue Gruppe (auch neue Datei)
        // Kontext nach dem Treffer: bis zum naechsten Treffer weiterlaufen lassen (der wird dann als Treffer markiert)
        for (let j = from; j <= Math.min(lines.length - 1, i + C); j++) {
          if (j > i && re.test(lines[j])) break
          hits.push(j === i ? `${rel}:${j + 1}: ${cut(lines[j])}` : `${rel}-${j + 1}- ${cut(lines[j])}`)
          lastShown = j
          shown++
        }
      }
      ctx.readLedger?.noteGrep(abs, shown)
    }
    const walk = async (dir: string): Promise<void> => {
      if (hitCount >= max || ctx.signal?.aborted || fallbackCapped) return
      if (Date.now() > deadline) { fallbackCapped = true; return }
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (hitCount >= max || ctx.signal?.aborted || fallbackCapped) return
        if (DEFAULT_IGNORE.includes(e.name)) continue
        const abs = join(dir, e.name)
        if (e.isDirectory() && sperren.some((s) => gleicherOrt(s, abs))) continue
        if (e.isDirectory()) await walk(abs)
        else if (e.isFile()) await scanFile(abs)
      }
    }
    const s = await stat(root).catch(() => null)
    if (!s) return { ok: false, output: 'Pfad nicht gefunden: ' + toRel(orte(ctx), root) }
    if (s.isDirectory()) {
      const fast = await grepWithRipgrep({
        cwd: base,
        orte: orte(ctx),
        root,
        pattern: String(args.pattern ?? ''),
        glob: typeof args.glob === 'string' && args.glob ? args.glob : undefined,
        max,
        context: C,
        sperren,
        signal: ctx.signal
      })
      if (fast) {
        for (const [abs, n] of fast.shownByFile) ctx.readLedger?.noteGrep(abs, n)
        const outHits = [...fast.hits]
        if (fast.hitCount >= max) outHits.push(`… (max ${max} Treffer erreicht)`)
        else if (fast.timedOut) outHits.push('… (Zeitlimit 15 s in großem Ordner erreicht – Pfad/glob enger fassen)')
        return { ok: true, output: outHits.length ? trimOutput(outHits.join('\n'), Math.max(ctx.maxOutputLines, 420), GREP_MAX_CHARS, false, ctx.zahlen?.kuerzung) : 'Keine Treffer.' }
      }
      await walk(root)
    } else await scanFile(root)
    if (hitCount >= max) hits.push(`… (max ${max} Treffer erreicht)`)
    else if (fallbackCapped) hits.push(`… (Suche nach ${scannedFiles.toLocaleString('de-DE')} Dateien / 12 s begrenzt – Unterordner gezielter angeben)`)
    // Welle 27: Zeichen-Grenze (Kontextzeilen koennen viel werden)
    return { ok: true, output: hits.length ? trimOutput(hits.join('\n'), Math.max(ctx.maxOutputLines, 420), GREP_MAX_CHARS, false, ctx.zahlen?.kuerzung) : 'Keine Treffer.' }
  }
}
