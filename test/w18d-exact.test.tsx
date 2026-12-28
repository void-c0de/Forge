// Welle 18d: bytegenaue Anzeige. Ein erfundener Pruef-String (doppelte Leerzeichen, Tabs, fuehrende Leerzeichen, Hexdump mit
// |AB..|, <tag>, &amp;, Backslash, \0, 300-Zeichen-Zeile) laeuft durch alle Anzeigewege: Chat-Inline-Code, Codeblock,
// Tool-Ausgabe, Fertig-Karte, Syntax-Karte, Diff, Vorschau, Terminal-Panel und App-Chat (Inline, Block, Schritt-Ausgabe).
// Geprueft: textContent == Original (Steuerzeichen nur als ␀ …), berechnetes white-space pre/pre-wrap (echtes Chromium ueber
// Electron, unter Linux mit xvfb), Kopieren liefert das Original. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { visibleControls, clipText, clipLabel, encodeRaw, decodeRaw, copySource } from '../src/renderer/src/lib/exact'
import * as appExact from '../mobile/src/lib/exact'
import { renderMarkdown } from '../src/renderer/src/lib/markdown'
import { renderMarkdown as renderAppMarkdown } from '../src/renderer/src/lib/markdown'
import Markdown, { handleContentClick } from '../src/renderer/src/components/Markdown'
import { ExactPre, copyRawFrom, clipLine } from '../src/renderer/src/components/ExactText'
import { Code as AppCode } from '../mobile/src/blatt/Schritte'
import { Ausgabe, SichtView } from '../src/renderer/src/components/schritte/Sichten'
import { EditDiff } from '../src/renderer/src/components/ChangesPanel'
import { Zeilen } from '../src/renderer/src/components/panel/Datei'
import { TerminalPanel } from '../src/renderer/src/components/panel/Terminal'
import { setStateForTests } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const noDisplay = process.platform === 'linux' && !process.env['DISPLAY'] && !process.env['WAYLAND_DISPLAY']

const LONG = 'x'.repeat(300)
/** Mehrzeiliger Pruef-String (erfunden). */
const ORIG = `  zwei  Leer\tTab\n    eingerueckt  \n0000000000001000  41 42 00 ff  |AB..|\n<tag> &amp; C:\\pfad\\datei \\n \0 ende\n${LONG}`
/** Einzeilige Fassung fuer Inline-Code (Code-Spans haben keine Zeilen). */
const INLINE = `  a  b\tc |AB..| <tag> &amp; C:\\x \0 ${LONG} `
const VIS = visibleControls(ORIG)
const VIS_INLINE = visibleControls(INLINE)

describe('Welle 18d: Grundfunktionen', () => {
  it('visibleControls: nur Steuerzeichen werden sichtbar, \\n und \\t bleiben, CRLF = Zeilenumbruch', () => {
    expect(visibleControls('a\0b\x1b[31m\x7f\tc\n')).toBe('a\u2400b\u241b[31m\u2421\tc\n')
    expect(visibleControls('x\r\ny\rz')).toBe('x\ny\u240dz')
    expect(VIS).toBe(ORIG.replace('\0', '\u2400'))
    expect(appExact.visibleControls(ORIG)).toBe(VIS)
  })

  it('Kuerzung immer sichtbar und verlustfrei (head + rest = Original), kein halbes Emoji', () => {
    const t = 'a'.repeat(9) + '😀' + 'b'
    const c = clipText(t, 10)
    expect(c.head + c.rest).toBe(t)
    expect(c.head).toBe('a'.repeat(9))
    expect(clipLabel(5000)).toBe('… (5.000 Zeichen gekürzt, vollständig anzeigen)')
    const html = renderToStaticMarkup(<ExactPre text={'z'.repeat(25000)} />)
    expect(html).toContain('… (5.000 Zeichen gekürzt, vollständig anzeigen)')
    expect(html).toContain('<details class="exact-more">')
    expect(clipLine('abc', 2)).toBe('ab…')
    const app = renderToStaticMarkup(<AppCode zeilen={Array.from({ length: 100 }, (_, i) => `z${i}\0`)} />)
    expect(app).toContain('Alles zeigen (40 weitere Zeilen)')
    expect(app).toContain('z0\u2400')
  })

  it('data-raw traegt das Original verlustfrei (auch \\0, \\r, Unicode)', () => {
    const t = ORIG + '\r\n\u00e4\u20ac😀'
    expect(decodeRaw(encodeRaw(t))).toBe(t)
    expect(appExact.decodeRaw(appExact.encodeRaw(t))).toBe(t)
  })

  it('Markdown-Code-Spans: nur die CommonMark-Regel, sonst nichts normalisiert', () => {
    const code = (src: string): string => /<code[^>]*>([\s\S]*?)<\/code>/.exec(renderMarkdown(src))![1]
    expect(code('` a `')).toBe('a')
    expect(code('`  a  `')).toBe(' a ')
    expect(code('` a`')).toBe(' a')
    expect(code('`a  b\tc`')).toBe('a  b\tc')
    expect(code('`&lt;`')).toBe('&amp;lt;') // echtes "&lt;" bleibt Text
    expect(code('`<b> & \\`')).toBe('&lt;b&gt; &amp; \\')
    const app = (src: string): string => /<code[^>]*>([\s\S]*?)<\/code>/.exec(renderAppMarkdown(src))![1]
    expect(app('`  a  `')).toBe(' a ')
    expect(app('`&lt; \0`')).toBe('&amp;lt; \u2400')
  })
})

describe('Welle 18d: Kopieren liefert das Original', () => {
  const copied: string[] = []
  beforeAll(() => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async (t: string) => { copied.push(t) } } })
  })
  /** Kleines Ersatz-Element: closest() kennt Knopf, Halter mit data-raw und (fehlenden) Dateilink. */
  const fakeButton = (raw: string, cls: string): HTMLElement => {
    const holder = { dataset: { raw: encodeRaw(raw) } }
    const btn = {
      textContent: 'Kopieren', classList: { add() {}, remove() {} }, parentElement: null,
      closest: (sel: string) => (sel === '[data-raw]' ? holder : sel === cls ? btn : null)
    }
    return btn as unknown as HTMLElement
  }

  it('Code-Block (PC): Kopieren-Knopf nimmt data-raw, nicht den Text mit Zeilennummern', async () => {
    const btn = fakeButton(ORIG, '.code-copy')
    expect(copySource(btn)).toBe(ORIG)
    handleContentClick({ target: btn, preventDefault() {}, ctrlKey: false, metaKey: false } as unknown as React.MouseEvent<HTMLElement>)
    await new Promise((r) => setTimeout(r, 0))
    expect(copied.at(-1)).toBe(ORIG)
  })

  it('Ausgaben (Tool, Terminal, Syntax, Diff, Vorschau): Kopieren-Knopf liefert das Original', async () => {
    expect(await copyRawFrom(fakeButton(ORIG, '.exact-copy'))).toBe(true)
    expect(copied.at(-1)).toBe(ORIG)
  })

  it('App-Chat: Kopieren nimmt data-raw', () => {
    expect(appExact.copySource(fakeButton(ORIG, '.copy') as unknown as Element)).toBe(ORIG)
  })
})

// ---- Darstellung im echten Chromium ----
interface Case { name: string; html: string; sel: string; join?: 'nl'; expect: string; ws: string[]; raw?: string }
interface CaseResult { name: string; text: string; ws: string[]; raw: string | null; count: number }

function pcCases(): Case[] {
  setStateForTests({ settings: DEFAULT_SETTINGS, preview: { path: 'probe.txt', content: ORIG, language: 'plaintext' }, previewError: null, activeRunId: null,
    toolOutputs: [{ callId: 'c1', name: 'run_command', args: { command: 'xxd probe.bin' }, output: ORIG, ok: true, at: 0, durationMs: 5 }] })
  const md = (src: string): string => renderToStaticMarkup(<Markdown source={src} />)
  return [
    { name: 'Chat-Inline-Code', html: md(`Hex: \` ${INLINE} \``), sel: '.md p code', expect: VIS_INLINE, ws: ['pre-wrap'] },
    { name: 'Codeblock', html: md('```\n' + ORIG + '\n```'), sel: '.code-block code', expect: VIS, ws: ['pre'], raw: ORIG },
    { name: 'Codeblock (Sprache)', html: md('```c\n' + ORIG + '\n```'), sel: '.code-block code', expect: VIS, ws: ['pre'], raw: ORIG },
    { name: 'Tool-Ausgabe', html: renderToStaticMarkup(<div className="det"><Ausgabe text={ORIG} /></div>), sel: '.det pre', expect: VIS, ws: ['pre'], raw: ORIG },
    { name: 'Schritt, Markdown', html: renderToStaticMarkup(<div className="det"><SichtView s={{ art: 'text', md: true, text: '```\n' + ORIG + '\n```' }} /></div>), sel: '.code-block code', expect: VIS, ws: ['pre'], raw: ORIG },
    { name: 'Schritt, Text', html: renderToStaticMarkup(<div className="det"><SichtView s={{ art: 'text', text: ORIG }} /></div>), sel: '.det .text', expect: VIS, ws: ['pre-wrap'], raw: ORIG },
    { name: 'Diff', html: renderToStaticMarkup(<EditDiff preview={{ path: 'probe.txt', exists: false, startLine: 1, endLine: 0, oldText: '', newText: ORIG, truncated: false }} />), sel: '.w7-dt', join: 'nl', expect: VIS, ws: ['pre'], raw: ORIG },
    { name: 'Datei', html: renderToStaticMarkup(<Zeilen text={ORIG} pfad="probe.txt" sprache="plaintext" neu={new Set()} rest="" />), sel: '.dif .ln + span', join: 'nl', expect: VIS, ws: ['pre'] },
    { name: 'Terminal-Panel', html: renderToStaticMarkup(<TerminalPanel />), sel: '.term-out .exact', expect: VIS, ws: ['pre-wrap'], raw: ORIG }
  ]
}

function appCases(): Case[] {
  const md = (src: string): string => `<div class="mk">${renderAppMarkdown(src)}</div>`
  return [
    { name: 'App-Chat Inline-Code', html: md(`Hex: \` ${INLINE} \``), sel: '.mk p code', expect: VIS_INLINE, ws: ['pre-wrap'] },
    { name: 'App-Chat Codeblock', html: md('```\n' + ORIG + '\n```'), sel: '.mk pre code', expect: VIS, ws: ['pre'], raw: ORIG },
    { name: 'App-Chat Schritt-Ausgabe', html: renderToStaticMarkup(<AppCode zeilen={ORIG.split('\n')} />), sel: '.co div', join: 'nl', expect: VIS, ws: ['pre'] }
  ]
}

const PROBE = `window.__probe = () => [...document.querySelectorAll('section[data-case]')].map((s) => {
  const els = [...s.querySelectorAll(s.dataset.sel)]
  const holder = s.querySelector('[data-raw]')
  return { name: s.dataset.case, count: els.length, text: els.map((e) => e.textContent).join(s.dataset.join === 'nl' ? '\\n' : ''),
    ws: [...new Set(els.map((e) => getComputedStyle(e).whiteSpace))], raw: holder ? decodeURIComponent(holder.dataset.raw) : null }
})`

function page(css: string, cases: Case[]): string {
  const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>` +
    cases.map((c) => `<section data-case="${attr(c.name)}" data-sel="${attr(c.sel)}"${c.join ? ' data-join="nl"' : ''}>${c.html}</section>`).join('') +
    `<script>${PROBE}</script></body></html>`
}

describe('Welle 18d: Regressionstest durch alle Anzeigewege', () => {
  it('statisch: kein Weg verliert Zeichen (Markup enthaelt den sichtbaren Text, kein rohes \\0)', () => {
    for (const c of [...pcCases(), ...appCases()]) {
      expect(c.html.includes('\0'), c.name).toBe(false)
      expect(c.html, c.name).toContain('\u2400')
    }
  })

  it.skipIf(noDisplay)('Chromium: textContent exakt, white-space pre/pre-wrap, data-raw = Original (PC und App)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-w18d-'))
    const pc = join(dir, 'pc.html')
    const app = join(dir, 'app.html')
    await writeFile(pc, page((await Promise.all(['tokens', 'base', 'chat', 'composer', 'panel', 'dialogs', 'settings', 'ordner', 'schritte'].map((f) => readFile(join(root, `src/renderer/src/styles/${f}.css`), 'utf8')))).join('\n'), pcCases()), 'utf8')
    await writeFile(app, page(await readFile(join(root, 'mobile/src/styles/app.css'), 'utf8'), appCases()), 'utf8')
    const main = join(dir, 'main.cjs')
    await writeFile(main, `const { app, BrowserWindow } = require('electron')
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const out = []
  try {
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    for (const p of ${JSON.stringify([pc, app])}) {
      await w.loadFile(p)
      out.push(...(await w.webContents.executeJavaScript('window.__probe()')))
    }
    w.destroy()
    process.stdout.write('W18D_RESULT ' + JSON.stringify(out) + '\\n')
  } catch (e) { process.stdout.write('W18D_ERROR ' + String(e) + '\\n') }
  app.quit()
})
`)
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env['ELECTRON_RUN_AS_NODE']
    const extra = process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []
    const child = spawn(require('electron') as string, [main, ...extra], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += String(d)))
    child.stderr.on('data', (d) => (err += String(d)))
    await new Promise<void>((res) => { child.on('exit', () => res()); child.on('error', (e) => { err += String(e); res() }) })
    const line = out.split('\n').find((l) => l.startsWith('W18D_RESULT '))
    expect(line, 'stdout:\n' + out + '\nstderr:\n' + err.slice(-3000)).toBeDefined()
    const results = JSON.parse(line!.slice('W18D_RESULT '.length)) as CaseResult[]
    const all = [...pcCases(), ...appCases()]
    expect(results.map((r) => r.name)).toEqual(all.map((c) => c.name))
    for (const c of all) {
      const r = results.find((x) => x.name === c.name)!
      expect(r.count, `${c.name}: Element gefunden`).toBeGreaterThan(0)
      expect(r.text, `${c.name}: textContent`).toBe(c.expect)
      expect(r.ws, `${c.name}: white-space`).toEqual(c.ws)
      if (c.raw !== undefined) expect(r.raw, `${c.name}: Kopieren`).toBe(c.raw)
    }
  }, 60000)
})
