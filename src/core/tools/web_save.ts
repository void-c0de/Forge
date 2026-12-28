// web_save: gemeinsame Helfer fuer save_page und crawl_site (Welle 10, PLAN-W10 Abschnitt 2).
// Zielordner aufloesen (Wunschordner erlaubt, Systemordner nie), Seite -> Markdown, Dateinamen, Schreiben.
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { resolve, isAbsolute, join, sep } from 'node:path'
import type { ToolContext, WebFetchResult, WebSettings } from '../types'
import { WEB_SAVE_DEFAULT_SUBDIR } from '../types'
import { fetchPage, fetchViaReader, looksLikeJsShell } from './web_fetch'
import { ToolError, pfadInfo, resolveForWrite } from './paths'

/** Systemordner, in die nie geschrieben wird (Windows, Linux, macOS). Vergleich auf Praefix, Gross/Klein egal. */
const FORBIDDEN_PREFIXES = [
  'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData', 'C:\\$Recycle.Bin', 'C:\\System Volume Information',
  '/etc', '/bin', '/sbin', '/usr', '/lib', '/lib64', '/boot', '/dev', '/proc', '/sys', '/System', '/Library', '/Applications'
]

function normForCompare(p: string): string {
  return p.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Wirft eine ToolError, wenn der Pfad in einem Systemordner oder einem Laufwerks-/Dateisystem-Wurzelordner liegt. */
export function assertNotSystemDir(abs: string): void {
  const n = normForCompare(abs)
  if (/^([a-z]:)?$/.test(n) || n === '') throw new ToolError(`Zielordner darf kein Laufwerks-Wurzelordner sein: ${abs}`)
  for (const f of FORBIDDEN_PREFIXES) {
    const fn = normForCompare(f)
    // Windows: "/etc" loest sich gegen den laufendenLauf auf (C:\etc) – zuzueglich derLaufwerk-relativen Form pruefen.
    const rel = n.replace(/^[a-z]:/, '')
    if (n === fn || n.startsWith(fn + '/') || rel === fn || rel.startsWith(fn + '/')) {
      throw new ToolError(`Zielordner liegt in einem Systemordner (${f}) – dort wird nichts gespeichert. Wähle einen Ordner im Projekt oder einen eigenen Wunschordner.`)
    }
  }
}

/** Zielordner: Argument (relativ zum cwd oder absolut) > web.saveDir > <cwd>/docs/web. Legt den Ordner an. */
export function resolveSaveDir(ctx: Pick<ToolContext, 'cwd' | 'web' | 'folders'>, dirArg?: string): string {
  const cwd = resolve(ctx.cwd)
  const cfg: Partial<WebSettings> = ctx.web ?? {}
  const wanted = (dirArg ?? '').trim() || (cfg.saveDir ?? '').trim()
  // Welle 74: nennt das Modell den Ordner, zaehlen die Ordner des Projekts; der eingestellte Wunschordner (und was darin liegt) gilt immer
  const own = (cfg.saveDir ?? '').trim()
  const free = !ctx.folders || !dirArg?.trim() || (!!own && isAbsolute(own) && pfadInfo(own, dirArg).ok && isAbsolute(dirArg.trim()))
  const abs = !free ? resolveForWrite(ctx.folders!, wanted) : wanted ? (isAbsolute(wanted) ? resolve(wanted) : resolve(cwd, wanted)) : resolve(cwd, WEB_SAVE_DEFAULT_SUBDIR)
  assertNotSystemDir(abs)
  try {
    mkdirSync(abs, { recursive: true })
  } catch (e) {
    throw new ToolError(`Zielordner konnte nicht angelegt werden (${abs}): ${(e as Error).message}`)
  }
  return abs
}

/** Seite als Markdown mit Kopf. Reader-Text ist schon Markdown; lokaler Text bekommt Absaetze (Leerzeile je Zeile). */
export function pageToMarkdown(result: WebFetchResult, url: string, opts: { fromReader?: boolean; savedAt?: Date } = {}): string {
  const title = (result.title || url).replace(/\s+/g, ' ').trim()
  const head = [`# ${title}`, '', `Quelle: ${url}`, `Gespeichert: ${(opts.savedAt ?? new Date()).toISOString()}`]
  if (result.finalUrl && result.finalUrl !== url) head.push(`Endgültige URL: ${result.finalUrl}`)
  if (result.truncated) head.push('(Text gekürzt – Einstellung Internet → max. Zeichen je Seite)')
  let body: string
  if (opts.fromReader) {
    body = result.text.trim()
  } else {
    body = result.text
      .split('\n')
      .map((l) => l.trim())
      .filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== ''))
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }
  return head.join('\n') + '\n\n' + body + '\n'
}

/** ASCII-Slug: Umlaute umschreiben, Rest zu Bindestrichen, max. 80 Zeichen. */
export function slugify(s: string, max = 80): string {
  const t = s
    .replace(/[äÄ]/g, 'ae').replace(/[öÖ]/g, 'oe').replace(/[üÜ]/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return t.slice(0, max).replace(/-+$/, '')
}

/** Basisname (ohne .md) aus Titel, sonst aus dem URL-Pfad, sonst aus dem Host. */
export function baseNameFor(url: string, title?: string): string {
  const fromTitle = slugify(title ?? '')
  if (fromTitle) return fromTitle
  try {
    const u = new URL(url)
    const fromPath = slugify(u.pathname.replace(/\.(html?|php|aspx?|md|txt)$/i, ''))
    return fromPath || slugify(u.hostname) || 'seite'
  } catch {
    return slugify(url) || 'seite'
  }
}

/** Dateiname `<slug>.md`, eindeutig im Ordner: bei Dublette `-2`, `-3` ... anhaengen. */
export function fileNameFor(url: string, title: string | undefined, dir: string, explicit?: string): string {
  let base = explicit ? slugify(explicit.replace(/\.md$/i, '')) || baseNameFor(url, title) : baseNameFor(url, title)
  if (base.length > 80) base = base.slice(0, 80).replace(/-+$/, '')
  let name = `${base}.md`
  let n = 2
  while (existsSync(join(dir, name))) {
    name = `${base}-${n}.md`
    n++
  }
  return name
}

/** Schreibt die Datei und liefert den absoluten Pfad. Legt Unterordner an. */
export function writePage(dir: string, name: string, md: string): string {
  const abs = join(dir, ...name.split(/[\\/]+/))
  mkdirSync(abs.slice(0, abs.lastIndexOf(sep)), { recursive: true })
  writeFileSync(abs, md, 'utf8')
  return abs
}

export interface LoadedPage {
  result: WebFetchResult
  via: 'lokal' | 'reader'
}

/** Laedt eine Seite wie web_fetch: Reader-Einstellung (lokal/auto/reader) + Wunsch des Modells. Wirft bei Fehlern/HTTP >= 400. */
export async function loadPage(url: string, cfg: WebSettings, wantReader: boolean, signal?: AbortSignal, maxChars?: number): Promise<LoadedPage> {
  const mode = cfg.reader ?? 'lokal'
  const readerUrl = cfg.readerUrl ?? 'https://r.jina.ai/'
  const fo = { maxChars: maxChars ?? cfg.fetchMaxChars, timeoutSec: cfg.fetchTimeoutSec, signal }
  if (wantReader && mode === 'lokal') {
    throw new ToolError('Seiten-Reader ist in den Einstellungen aus (Internet → Seiten-Reader: lokal). Lade die Seite ohne reader oder bitte den Benutzer, den Reader zu erlauben.')
  }
  if (mode === 'reader' || wantReader) {
    return { result: await fetchViaReader(url, readerUrl, fo), via: 'reader' }
  }
  const r = await fetchPage(url, fo)
  if (r.status >= 400) throw new ToolError(`Seite meldet HTTP ${r.status}: ${r.finalUrl}`)
  if (mode === 'auto' && looksLikeJsShell(r.text)) {
    try {
      const rr = await fetchViaReader(url, readerUrl, fo)
      if (rr.text.length > r.text.length) return { result: rr, via: 'reader' }
    } catch {
      /* Reader nicht erreichbar -> lokale Ausgabe */
    }
  }
  return { result: r, via: 'lokal' }
}

/** Fehlertext fuer Lade-Fehler (Zeitueberschreitung verstaendlich). */
export function describeLoadError(e: unknown, url: string, timeoutSec: number): string {
  const err = e as Error
  if (err?.name === 'AbortError' || /abort/i.test(err?.message ?? '')) return `Zeitüberschreitung nach ${timeoutSec} s (${url})`
  return err?.message ?? String(e)
}
