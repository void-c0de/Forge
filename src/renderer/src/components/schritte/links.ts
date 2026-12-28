// Pfade und Adressen in Rohtext als Links markieren (ohne Markdown). Adressen oeffnet der Hauptprozess im Browser des Systems.
import { escapeHtml } from '../../lib/markdown'
import { PATH_RE } from '../../lib/paths'

const URL_RE = /https?:\/\/[^\s<>"')\]]+/
export function linkify(text: string): string {
  const re = new RegExp(`${URL_RE.source}|${PATH_RE.source}`, 'g')
  let out = ''; let last = 0; let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    out += escapeHtml(text.slice(last, m.index))
    const v = escapeHtml(m[0])
    out += /^https?:\/\//i.test(m[0])
      ? `<a class="ext-link" href="${v}" target="_blank" rel="noopener">${v}</a>`
      : `<a class="file-link" href="#" data-path="${v}">${v}</a>`
    last = m.index + m[0].length
    if (m[0].length === 0) re.lastIndex++
  }
  return out + escapeHtml(text.slice(last))
}
