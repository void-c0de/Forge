// Markdown -> HTML mit highlight.js und anklickbaren Dateipfaden.
import { Marked, type Tokens } from 'marked'
import hljs from 'highlight.js/lib/common'
import { PATH_RE, isPathLike, languageFromPath } from './paths'
import { visibleControls, encodeRaw } from './exact'
import { emojiMarkedExtension } from '../../../core/emoji-marked'
import { emojifyOutsideCode } from '../../../core/emoji'

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function highlight(code: string, lang?: string): string {
  const l = lang && hljs.getLanguage(lang) ? lang : null
  try {
    if (l) return hljs.highlight(code, { language: l, ignoreIllegals: true }).value
  } catch { /* fallthrough */ }
  return escapeHtml(code)
}

export function highlightFile(code: string, path: string, language?: string): string {
  const lang = language && hljs.getLanguage(language) ? language : languageFromPath(path)
  return highlight(code, lang)
}

/** Welle 18: Tooltip der Dateipfade im Chat. */
export const FILE_LINK_TITLE = 'Klick: Vorschau · Strg und Klick: im eigenen Editor öffnen'

const fileLink = (ref: string): string => `<a class="file-link" href="#" data-path="${escapeHtml(ref)}" title="${FILE_LINK_TITLE}">${escapeHtml(ref)}</a>`

// ---- Welle 18 Paket A: Code-Bloecke (Zeilennummern, klickbare Dateipfade, Kopieren) ----
/** Endungen, die in Code-Bloecken als Dateipfad gelten (sonst waere z. B. total/items.length ein Link). */
const CODE_PATH_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|md|txt|py|rs|go|c|cc|cpp|cxx|h|hh|hpp|hxx|cs|java|kt|kts|toml|yaml|yml|html|htm|css|scss|less|sh|bash|cmd|bat|ps1|vue|svelte|rb|php|swift|lua|sql|xml|ini|cfg|conf|log|gradle|cmake|mk|lock|env)$/i
const PATH_RE_ALL = new RegExp(PATH_RE.source, 'g')

/** Ist dieser Treffer ein Dateipfad (bekannte Endung, keine URL)? before = Text direkt davor. */
export function isCodePath(hit: string, before: string): boolean {
  if (/(?:\/\/|:\/|[\w@.-]\/)$/.test(before) || /^www\./i.test(hit)) return false // Teil einer URL bzw. eines laengeren Pfads
  const path = hit.replace(/:\d+(?:-\d+)?$/, '')
  return CODE_PATH_EXT.test(path)
}

/**
 * Dateipfade in hervorgehobenem Code (HTML von highlight.js) anklickbar machen: nur Text zwischen Tags wird durchsucht, Tags
 * und Entities bleiben unberuehrt. Der Treffer besteht nur aus Pfadzeichen (\w @ . - / \ :) - im Attribut also sicher.
 */
export function linkifyCodePaths(html: string): string {
  return html.replace(/(^|>)([^<]+)/g, (_m, lead: string, text: string) =>
    lead + text.replace(PATH_RE_ALL, (hit: string, ...rest: unknown[]) => {
      const offset = rest.find((x) => typeof x === 'number') as number
      return isCodePath(hit, text.slice(Math.max(0, offset - 3), offset)) ? fileLink(hit) : hit
    })
  )
}

/** Zeilenzahl eines Code-Blocks (ohne abschliessenden Zeilenumbruch). */
export function codeLineCount(text: string): number {
  return text.replace(/\n$/, '').split('\n').length
}

/** Code-Block: Sprache als Etikett, Kopieren-Knopf (kopiert ohne Zeilennummern), Zeilennummern ab 2 Zeilen, Pfade klickbar. */
export function renderCodeBlock(text: string, lang?: string, opts: { linkifyPaths?: boolean } = {}): string {
  const language = (lang ?? '').split(/\s+/)[0]
  // Welle 74: laengere Bloecke merken - der laufende Block wird am Ende einmal eingefaerbt, die fertige Nachricht nimmt dasselbe
  const key = text.length > 400 ? `${opts.linkifyPaths === false ? 0 : 1}\u0000${lang ?? ''}\u0000${text}` : ''
  const hit = key ? codeCache.get(key) : undefined
  if (hit !== undefined) return hit
  const shown = visibleControls(text) // Welle 18d: Steuerzeichen sichtbar (␀ …), sonst Zeichen fuer Zeichen gleich
  const hl = highlight(shown, language || undefined)
  const body = opts.linkifyPaths === false ? hl : linkifyCodePaths(hl)
  const label = language ? `<span class="code-lang">${escapeHtml(language)}</span>` : ''
  const n = codeLineCount(shown)
  const gutter = n >= 2 ? `<span class="code-ln" aria-hidden="true">${Array.from({ length: n }, (_, i) => i + 1).join('\n')}</span>` : ''
  // Welle 18d: data-raw = Original fuer „Kopieren“ (nicht textContent: dort stehen ␀ & Co. statt der echten Zeichen)
  const html = `<div class="code-block${language ? ' mit-sprache' : ''}${n >= 2 ? ' numbered' : ''}" data-raw="${encodeRaw(text)}">${label}<button type="button" class="code-copy" title="Code kopieren (ohne Zeilennummern)" aria-label="Code kopieren">Kopieren</button><pre>${gutter}<code class="hljs">${body}</code></pre></div>`
  if (key) {
    codeCache.set(key, html)
    if (codeCache.size > 60) codeCache.delete(codeCache.keys().next().value as string)
  }
  return html
}
const codeCache = new Map<string, string>()

// Inline-Erweiterung: nackte Dateipfade im Text werden Links.
const pathExtension = {
  name: 'filepath',
  level: 'inline' as const,
  start(src: string): number | undefined {
    const m = PATH_RE.exec(src)
    return m ? m.index : undefined
  },
  tokenizer(src: string): Tokens.Generic | undefined {
    const m = PATH_RE.exec(src)
    if (!m || m.index !== 0) return undefined
    // Keine URLs
    if (/^(https?:|www\.)/i.test(m[0])) return undefined
    return { type: 'filepath', raw: m[0], text: m[0] }
  },
  renderer(token: Tokens.Generic): string {
    return fileLink(String(token.text))
  }
}

const md = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    code({ text, lang }: Tokens.Code): string {
      return renderCodeBlock(text, lang) // Welle 18: Zeilennummern, klickbare Pfade
    },
    codespan({ text }: Tokens.Codespan): string {
      // marked 18 liefert den Rohtext (unescaped) - Welle 18d: frueher wurde hier zurueckgewandelt, dann wurde ein echtes "&lt;"
      // zu "<". Leerzeichen: nur die CommonMark-Regel von marked (ein Rand-Leerzeichen bei beidseitigem Leerzeichen), sonst nichts.
      const raw = text
      const shown = escapeHtml(visibleControls(raw))
      if (isPathLike(raw)) return `<code class="file-link" data-path="${escapeHtml(raw)}" title="${FILE_LINK_TITLE}">${shown}</code>`
      return `<code>${shown}</code>`
    },
    link({ href, text }: Tokens.Link): string {
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${emojifyOutsideCode(text)}</a>`
    }
  }
})
md.use({ extensions: [emojiMarkedExtension, pathExtension] }) // Emoji-Kurzcodes (:joy: -> 😂) ausserhalb von Code

// Welle 50: leichtgewichtiger Live-Tail-Parser ohne teure Pfad-RegExes (pathExtension/linkifyCodePaths laufen erst bei eingefrorenen Bloecken)
const mdLive = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    code({ text, lang }: Tokens.Code): string {
      return renderCodeBlock(text, lang, { linkifyPaths: false })
    },
    codespan({ text }: Tokens.Codespan): string {
      return `<code>${escapeHtml(visibleControls(text))}</code>`
    },
    link({ href, text }: Tokens.Link): string {
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${emojifyOutsideCode(text)}</a>`
    }
  }
})
mdLive.use({ extensions: [emojiMarkedExtension] })

export function renderMarkdown(src: string): string {
  try {
    return md.parse(src, { async: false }) as string
  } catch {
    return `<pre>${escapeHtml(src)}</pre>`
  }
}

/** Welle 50: schneller Renderer nur für den offenen Live-Rest (spart RegEx-Arbeit pro Frame auf der iGPU). */
export function renderMarkdownLiveTail(src: string): string {
  try {
    return mdLive.parse(src, { async: false }) as string
  } catch {
    return `<pre>${escapeHtml(src)}</pre>`
  }
}

// Welle 47: Zwischenspeicher je Quelltext (lange Chats: Markdown, Emoji und Code-Hervorhebung nicht bei jedem Einblenden
// neu rechnen). Begrenzt auf die zuletzt benutzten Eintraege; der live wachsende Text laeuft daran vorbei (renderMarkdown).
const MD_CACHE_MAX = 600
const mdCache = new Map<string, string>()
export function renderMarkdownCached(src: string): string {
  const hit = mdCache.get(src)
  if (hit !== undefined) {
    mdCache.delete(src) // zuletzt benutzt -> ans Ende
    mdCache.set(src, hit)
    return hit
  }
  const html = renderMarkdown(src)
  mdCache.set(src, html)
  if (mdCache.size > MD_CACHE_MAX) mdCache.delete(mdCache.keys().next().value as string)
  return html
}

/** Welle 74: Wie viele Zeichen am Anfang sind fertige Bloecke? Der letzte Block bleibt offen. Blockgrenzen von marked selbst; rohes HTML
 *  kann ueber mehrere Bloecke reichen und haelt alles danach offen. */
export function fertigeBloecke(src: string): number {
  try {
    const tokens = mdLive.lexer(src)
    let letzter = -1
    tokens.forEach((t, i) => { if (t.type !== 'space') letzter = i })
    const html = tokens.findIndex((t) => t.type === 'html')
    const n = html >= 0 ? Math.min(html, letzter) : letzter
    if (n <= 0) return 0
    const kopf = tokens.slice(0, n).map((t) => t.raw).join('')
    return src.startsWith(kopf) ? kopf.length : 0
  } catch { return 0 }
}
