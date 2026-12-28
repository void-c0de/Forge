// Nur die gaengigen Sprachen: ersetzt in der App "highlight.js/lib/common" (vite.config.ts), damit das Paket klein bleibt.
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import js from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import md from 'highlight.js/lib/languages/markdown'
import ps from 'highlight.js/lib/languages/powershell'
import py from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import ts from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'

for (const [namen, l] of [[['bash', 'sh', 'shell'], bash], [['cpp', 'c', 'c++', 'h'], cpp], [['css'], css], [['diff'], diff], [['javascript', 'js', 'jsx'], js], [['json'], json], [['markdown', 'md'], md],
  [['powershell', 'ps1'], ps], [['python', 'py'], py], [['rust', 'rs'], rust], [['typescript', 'ts', 'tsx'], ts], [['xml', 'html', 'svg'], xml]] as const) for (const n of namen) hljs.registerLanguage(n, l)
export default hljs
