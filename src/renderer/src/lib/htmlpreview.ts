// Welle 14 Teil 3: HTML-Live-Vorschau im Vorschau-Bereich - reine Hilfsfunktionen (ohne DOM, test/welle14c-ui.test.tsx).
// Die Seite laeuft in einem iframe mit sandbox="" (keine Skripte, keine Formulare, keine Popups, eigener Ursprung ohne Zugriff
// auf Forge) und srcdoc. Zusaetzlich sperrt eine CSP im Dokument jeden Netzzugriff (Bilder/Schriften nur als data:), verlinktes
// CSS aus dem Projekt wird eingebettet. Links oeffnen nichts (base target=_blank, Popups sind im Sandkasten verboten).

/** CSP der Vorschau: nichts aus dem Netz, nur eingebettete Styles und data:-Bilder/-Schriften. */
export const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:"
/** Hoechstens so viele eingebettete CSS-Dateien. */
export const PREVIEW_MAX_CSS = 10

/** Wert eines Attributs aus einem Tag-Text (", ' oder ohne Anfuehrungszeichen). */
function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null
}

const LINK_RE = /<link\b[^>]*>/gi

/** Verweise auf lokale Stylesheets (<link rel="stylesheet" href="…">, keine Adressen mit Schema oder //). */
export function stylesheetHrefs(html: string): string[] {
  const out: string[] = []
  for (const m of html.matchAll(LINK_RE)) {
    const tag = m[0]
    if (!/(^|\s)stylesheet(\s|$)/i.test(attr(tag, 'rel') ?? '')) continue
    const href = attr(tag, 'href')
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) continue
    if (!out.includes(href)) out.push(href)
    if (out.length >= PREVIEW_MAX_CSS) break
  }
  return out
}

/** Pfad des Verweises relativ zum Projekt (Ordner der HTML-Datei + href; "/x.css" = ab Projektordner). null = ausserhalb. */
export function resolveRelative(htmlPath: string, href: string): string | null {
  const clean = href.replace(/[?#].*$/, '')
  if (!clean) return null
  const baseParts = clean.startsWith('/') ? [] : htmlPath.replace(/\\/g, '/').replace(/:\d+(-\d+)?$/, '').split('/').slice(0, -1)
  const parts = [...baseParts]
  for (const seg of clean.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue }
    parts.push(seg)
  }
  return parts.length ? parts.join('/') : null
}

/**
 * Inhalte der lokalen Stylesheets einer Seite (href -> CSS). read liest eine Projektdatei (relativ); nicht lesbare bzw. ausserhalb
 * liegende fehlen einfach. Wird bei jedem Neuladen der Vorschau erneut aufgerufen - auch wenn sich nur das CSS geaendert hat.
 */
export async function loadPreviewCss(html: string, htmlPath: string, read: (rel: string) => Promise<string>): Promise<Record<string, string>> {
  const pairs = await Promise.all(stylesheetHrefs(html).map(async (href) => {
    const rel = resolveRelative(htmlPath, href)
    if (!rel) return [href, null] as const
    try {
      return [href, await read(rel)] as const
    } catch {
      return [href, null] as const
    }
  }))
  const map: Record<string, string> = {}
  for (const [h, c] of pairs) if (c !== null) map[h] = c
  return map
}

/**
 * Dokument fuer srcdoc: CSP und <base target="_blank"> an den Anfang des head, vorhandene <base> und Meta-Weiterleitungen raus,
 * lokale Stylesheets (css: href -> Inhalt) als <style> eingebettet.
 */
export function buildPreviewDoc(html: string, css: Record<string, string> = {}): string {
  let doc = html
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
  doc = doc.replace(LINK_RE, (tag) => {
    if (!/(^|\s)stylesheet(\s|$)/i.test(attr(tag, 'rel') ?? '')) return tag
    const href = attr(tag, 'href')
    if (href === null || css[href] === undefined) return tag
    return `<style data-forge-href="${href.replace(/["<>&]/g, '')}">\n${css[href].replace(/<\/style/gi, '<\\/style')}\n</style>`
  })
  const head = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><base target="_blank">`
  const m = /<head\b[^>]*>/i.exec(doc)
  if (m) return doc.slice(0, m.index + m[0].length) + head + doc.slice(m.index + m[0].length)
  // ohne <head>: an den Anfang (der Parser legt head an); nach einem <!doctype>, damit der Standardmodus bleibt
  const dt = /^\s*<!doctype[^>]*>/i.exec(doc)
  return dt ? dt[0] + head + doc.slice(dt[0].length) : head + doc
}
