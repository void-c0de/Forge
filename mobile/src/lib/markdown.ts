// Markdown -> HTML mit Code-Hervorhebung (marked + highlight.js, nur gaengige Sprachen fuer kleine APK).
import { Marked } from 'marked'
import hljs from 'highlight.js/lib/core'
import ts from 'highlight.js/lib/languages/typescript'
import js from 'highlight.js/lib/languages/javascript'
import py from 'highlight.js/lib/languages/python'
import cpp from 'highlight.js/lib/languages/cpp'
import bash from 'highlight.js/lib/languages/bash'
import json from 'highlight.js/lib/languages/json'
import css from 'highlight.js/lib/languages/css'
import xml from 'highlight.js/lib/languages/xml'
import rust from 'highlight.js/lib/languages/rust'
import diff from 'highlight.js/lib/languages/diff'
import ps from 'highlight.js/lib/languages/powershell'
import md from 'highlight.js/lib/languages/markdown'
import { visibleControls, encodeRaw } from './exact'
import { emojiMarkedExtension } from '../../../src/core/emoji-marked'
import { emojifyOutsideCode } from '../../../src/core/emoji'

hljs.registerLanguage('typescript', ts); hljs.registerLanguage('ts', ts); hljs.registerLanguage('tsx', ts)
hljs.registerLanguage('javascript', js); hljs.registerLanguage('js', js); hljs.registerLanguage('jsx', js)
hljs.registerLanguage('python', py); hljs.registerLanguage('py', py)
hljs.registerLanguage('cpp', cpp); hljs.registerLanguage('c', cpp); hljs.registerLanguage('c++', cpp)
hljs.registerLanguage('bash', bash); hljs.registerLanguage('sh', bash); hljs.registerLanguage('shell', bash)
hljs.registerLanguage('json', json); hljs.registerLanguage('css', css); hljs.registerLanguage('html', xml); hljs.registerLanguage('xml', xml)
hljs.registerLanguage('rust', rust); hljs.registerLanguage('diff', diff); hljs.registerLanguage('powershell', ps); hljs.registerLanguage('ps1', ps)
hljs.registerLanguage('markdown', md); hljs.registerLanguage('md', md)

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const l = (lang ?? '').trim().split(/\s+/)[0].toLowerCase()
      const shown = visibleControls(text) // Welle 18d: Steuerzeichen sichtbar (␀ …), sonst Zeichen fuer Zeichen gleich
      let body: string
      try { body = l && hljs.getLanguage(l) ? hljs.highlight(shown, { language: l }).value : esc(shown) } catch { body = esc(shown) }
      // data-raw = Original fuer „Kopieren“ (nicht textContent)
      return `<div class="code" data-raw="${encodeRaw(text)}"><div class="code-head"><span>${esc(l || 'code')}</span><button class="copy" data-copy>Kopieren</button></div><pre><code class="hljs">${body}</code></pre></div>`
    },
    html({ text }) { return esc(text) }, // kein rohes HTML aus Modellantworten
    // Welle 18d: Code-Span nur mit der CommonMark-Regel von marked (ein Rand-Leerzeichen bei beidseitigem Leerzeichen). marked 18
    // liefert den Rohtext (unescaped) - Steuerzeichen sichtbar, dann escapen (ein echtes "&lt;" bleibt so stehen)
    codespan({ text }) {
      const raw = text
      return `<code>${esc(visibleControls(raw))}</code>`
    },
    link({ href, text }) { return `<a href="${esc(href)}" target="_blank" rel="noreferrer">${esc(emojifyOutsideCode(text))}</a>` }
  }
})

marked.use({ extensions: [emojiMarkedExtension] }) // Emoji-Kurzcodes (:joy: -> 😂) ausserhalb von Code

export function renderMarkdown(src: string): string {
  try { return marked.parse(src, { async: false }) as string } catch { return `<p>${esc(src)}</p>` }
}
