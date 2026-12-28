// Welle 14 Teil 3 (Oberflaeche Desktop): Textdateien ziehen/einfuegen, Volltextsuche in der Seitenleiste mit Sprung zur Nachricht,
// HTML-Live-Vorschau (sandbox + srcdoc + CSP), Hooks (Karte, Hinweiszeilen, Einstellungen, Ereignisse). Preload-API = Mock,
// nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatSearchHit, RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({
  emit: null as null | ((e: unknown) => void),
  reads: [] as { sessionId: string; path: string }[],
  decided: [] as Record<string, unknown>[],
  hookState: { cwd: '/tmp/erfunden-14c', status: 'pending', hooks: { afterEdit: [{ command: 'npx prettier --write {file}', match: ['*.ts'] }] }, hash: 'a'.repeat(32) } as Record<string, unknown>
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.emit = cb as (e: unknown) => void; return () => undefined }
  api.files.read = async (o) => { h.reads.push(o); return { path: o.path, content: o.path.endsWith('.css') ? 'body { color: red }' : '<html><head></head><body>Neu</body></html>', language: 'xml' } }
  api.hooks = {
    state: async () => structuredClone(h.hookState) as never,
    decide: async (o) => { h.decided.push(o as Record<string, unknown>); return { ...h.hookState, status: o.approve ? 'approved' : 'denied' } as never },
    list: async () => [],
    revoke: async () => []
  }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, openSessionAt, refreshHooksPrompt, decideHooks, previewAffectedBy, hookNoteText, reloadPreview } from '../src/renderer/src/state/store'
import { fileUriToPath, parseFileUriList, planDrop, inlineFileBlock, fenceFor, mergeAttachmentPaths, insertAt, isBinaryFile } from '../src/renderer/src/lib/dropfiles'
import { stylesheetHrefs, resolveRelative, buildPreviewDoc, PREVIEW_CSP, loadPreviewCss } from '../src/renderer/src/lib/htmlpreview'
import { highlightParts, parseQuery } from '../src/core/search-terms'
import { ChatSearchList, wantsFullText } from '../src/renderer/src/components/ChatSearch'
import HooksPromptCard, { hookRows, visibleHookText } from '../src/renderer/src/components/HooksPromptCard'
import HooksSettings, { HOOKS_EXAMPLE } from '../src/renderer/src/components/HooksSettings'
import { jumpItemIndex, resolveJumpIndex } from '../src/renderer/src/components/ChatView'
import { HookZeilen } from '../src/renderer/src/components/schritte'
import { HtmlPreview } from '../src/renderer/src/components/PreviewPane'
import { parseHooks } from '../src/core/hooks'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

let booted = false
let sessionId = ''
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.reads.length = 0
  h.decided.length = 0
  const s = await getApi().sessions.create({ cwd: '/tmp/erfunden-14c', mode: 'auto' })
  sessionId = s.id
  setStateForTests({ settings: DEFAULT_SETTINGS, session: s as never, activeRunId: null, runs: [], toasts: [], hooksPrompt: null, hookNotes: {}, jumpTo: null, preview: null, previewError: null })
})

// ---------------------------------------------------------------------------
describe('Textdateien ziehen und einfuegen (lib/dropfiles.ts)', () => {
  it('file://-Adressen und Dateimanager-Zwischenablage werden zu Pfaden (Windows und Linux)', () => {
    expect(fileUriToPath('file:///home/erfunden/a%20b.txt', false)).toBe('/home/erfunden/a b.txt')
    expect(fileUriToPath('file:///C:/Users/erfunden/notiz.md', true)).toBe('C:\\Users\\erfunden\\notiz.md')
    expect(fileUriToPath('file://server/freigabe/x.txt', true)).toBe('\\\\server\\freigabe\\x.txt')
    expect(fileUriToPath('https://example.invalid/a.txt', false)).toBeNull()
    expect(parseFileUriList('x-special/nautilus-clipboard\ncopy\nfile:///home/erfunden/a.txt\nfile:///home/erfunden/b.ts\n', false)).toEqual(['/home/erfunden/a.txt', '/home/erfunden/b.ts'])
    expect(parseFileUriList('# Kommentar\r\nfile:///tmp/x.txt', false)).toEqual(['/tmp/x.txt'])
    expect(parseFileUriList('Bitte file:///tmp/x.txt lesen', false)).toBeNull()
    expect(parseFileUriList('normaler Text', false)).toBeNull()
  })

  it('Plan: Pfad -> Anhang, ohne Pfad -> Text ins Eingabefeld, Ordner/Bilder/Binaer/zu gross abgelehnt', () => {
    const p = planDrop([
      { name: 'a.ts', path: '/p/a.ts', size: 10, type: 'text/plain' },
      { name: 'a.ts', path: '/p/a.ts', size: 10, type: '' },
      { name: 'notiz.txt', path: '', size: 20, type: 'text/plain' },
      { name: 'ordner', path: '/p/ordner', size: 0, type: '', isDir: true },
      { name: 'bild.png', path: '/p/bild.png', size: 99, type: 'image/png' },
      { name: 'archiv.zip', path: '/p/archiv.zip', size: 99, type: '' },
      { name: 'riesig.log', path: '', size: 10_000_000, type: 'text/plain' }
    ])
    expect(p.attach).toEqual(['/p/a.ts'])
    expect(p.inline).toEqual([2])
    expect(p.rejected.map((r) => r.name)).toEqual(['ordner', 'bild.png', 'archiv.zip', 'riesig.log'])
    expect(p.rejected[1].reason).toMatch(/aktuelles Modell versteht keine Bilder/) // Welle 31: ohne Bildverstaendnis weiter abgelehnt
    expect(isBinaryFile('x.pdf')).toBe(true)
    expect(isBinaryFile('x.ts', 'video/mp2t')).toBe(false) // Pruefung: .ts ist TypeScript, auch wenn das System video/mp2t meldet
    expect(isBinaryFile('x.unbekannt', 'video/mp2t')).toBe(true) // MIME-Typ zaehlt nur ohne bekannte Text-Endung
    expect(isBinaryFile('README')).toBe(false)
  })

  it('Textblock mit passendem Code-Zaun, Anhaenge ohne Dubletten (max. 8), Einfuegen an der Cursorposition', () => {
    expect(fenceFor('a ``` b')).toBe('````')
    expect(inlineFileBlock('x.py', 'print(1)\r\n\n')).toBe('Datei x.py:\n```py\nprint(1)\n```')
    expect(mergeAttachmentPaths(['/a'], ['/a', '/b', '/b', '/c'], 2)).toEqual({ next: ['/a', '/b'], overflow: 1 })
    expect(insertAt('', 0, 'BLOCK')).toEqual({ text: 'BLOCK', caret: 5 })
    expect(insertAt('Hallo', 5, 'BLOCK')).toEqual({ text: 'Hallo\n\nBLOCK', caret: 12 })
    expect(insertAt('vorne hinten', 6, 'B').text).toBe('vorne \n\nB\n\nhinten')
  })

  it('Eingabefeld und Fenster sind verdrahtet (Ziehen, Einfuegen, Pfad ueber webUtils, Navigationsschutz im Main)', () => {
    const composer = readFileSync('src/renderer/src/components/Composer.tsx', 'utf8')
    expect(composer).toContain("window.addEventListener('drop', drop)")
    expect(composer).toContain('onPaste={onPaste}')
    expect(composer).toContain('api.files2.pathFor?.(f)')
    expect(readFileSync('src/preload/index.ts', 'utf8')).toContain('webUtils.getPathForFile(file as File)')
    expect(readFileSync('src/main/index.ts', 'utf8')).toContain("win.webContents.on('will-navigate'")
  })
})

// ---------------------------------------------------------------------------
describe('HTML-Live-Vorschau (sandboxed iframe, srcdoc)', () => {
  it('Hilfsfunktionen: HTML erkennen, lokale Stylesheets finden und aufloesen, CSP/base einsetzen, Weiterleitungen entfernen', () => {
    const html = '<!doctype html><html><head><base href="https://example.invalid/"><meta http-equiv="refresh" content="0;url=https://example.invalid"><link rel="stylesheet" href="css/a.css?v=1"><link rel="stylesheet" href="https://cdn.example.invalid/x.css"><link href="//cdn.example.invalid/y.css" rel="stylesheet"><link rel="icon" href="f.ico"></head><body>Hallo</body></html>'
    expect(stylesheetHrefs(html)).toEqual(['css/a.css?v=1'])
    expect(resolveRelative('web/index.html', 'css/a.css?v=1')).toBe('web/css/a.css')
    expect(resolveRelative('web/index.html', '../shared/b.css')).toBe('shared/b.css')
    expect(resolveRelative('web/index.html', '/root.css')).toBe('root.css')
    expect(resolveRelative('index.html', '../../aussen.css')).toBeNull()
    const doc = buildPreviewDoc(html, { 'css/a.css?v=1': 'body{color:red}</style><script>alert(1)</script>' })
    expect(doc).toContain(`<head><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><base target="_blank">`)
    expect(doc).not.toContain('https://example.invalid/"')
    expect(doc).not.toMatch(/http-equiv="refresh"/)
    expect(doc).toContain('<style data-forge-href="css/a.css?v=1">')
    expect(doc).toContain('<\\/style><script>alert(1)')
    expect(doc.match(/<\/style>/g)).toHaveLength(1)
    expect(PREVIEW_CSP).toContain("default-src 'none'")
    expect(PREVIEW_CSP).not.toMatch(/script-src/)
    // ohne head: nach dem doctype
    expect(buildPreviewDoc('<!DOCTYPE html><p>x</p>')).toMatch(/^<!DOCTYPE html><meta http-equiv="Content-Security-Policy"/)
  })

  it('iframe ohne Rechte (sandbox="") mit srcdoc', async () => {
    const html = renderToStaticMarkup(<HtmlPreview html="<html><head></head><body><h1>Erfunden</h1></body></html>" path="web/index.html" sessionId={null} />)
    expect(html).toContain('sandbox=""')
    expect(html).toContain('srcDoc=') // React rendert das Attribut so (im DOM: srcdoc)
    expect(html).toContain('Content-Security-Policy')
    expect(html).not.toMatch(/allow-scripts|allow-same-origin/)
  })

  it('live: Aenderung der Datei bzw. ihres CSS im Lauf laedt die offene Vorschau neu', async () => {
    expect(previewAffectedBy('web/index.html', 'web/index.html')).toBe(true)
    expect(previewAffectedBy('web/index.html:3', 'web\\index.html')).toBe(true)
    expect(previewAffectedBy('web/index.html', 'web/style.css')).toBe(true)
    expect(previewAffectedBy('src/a.ts', 'src/b.css')).toBe(false)
    expect(previewAffectedBy('src/a.ts', 'src/a.ts')).toBe(true)
    setStateForTests({ preview: { path: 'web/index.html', content: 'alt', language: 'xml' }, runs: [{ runId: 'r-live', sessionId, title: 't', status: 'running', startedAt: 1, verifyGreen: false }], activeRunId: 'r-live' })
    vi.useFakeTimers()
    try {
      h.emit!({ type: 'file_changed', runId: 'r-live', path: 'web/index.html', kind: 'modified' } satisfies RunEvent)
      await vi.advanceTimersByTimeAsync(400)
    } finally {
      vi.useRealTimers()
    }
    await new Promise((r) => setTimeout(r, 0))
    expect(h.reads.at(-1)).toEqual({ sessionId, path: 'web/index.html' })
    expect(getState().preview?.content).toContain('Neu')
    await reloadPreview()
    expect(h.reads).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
describe('Volltextsuche in der Seitenleiste', () => {
  const hits: ChatSearchHit[] = [
    { sessionId: 's-a', title: 'Taschenrechner', cwd: '/erfunden/rechner', updatedAt: 2, titleMatch: true, total: 5, matches: [{ messageIndex: 3, role: 'user', snippet: '… baue einen Taschenrechner mit Klammern …', createdAt: 1 }, { messageIndex: 4, role: 'assistant', snippet: 'Der Taschenrechner kann Klammern.', createdAt: 2 }] },
    { sessionId: 's-b', title: 'Nur Titel', cwd: '/erfunden/b', updatedAt: 1, titleMatch: true, total: 0, matches: [] }
  ]
  it('Treffer mit hervorgehobenen Begriffen, Rolle und Projekt; nur Unterhaltungen mit Fundstellen im Text', () => {
    const html = renderToStaticMarkup(<ChatSearchList hits={hits} query="taschenrechner klammern" />)
    const text = visibleText(html)
    expect(text).toContain('Im Verlauf gefunden')
    expect(text).toContain('rechner · 5 Treffer')
    expect(text).toContain('Du:')
    expect(text).toContain('Forge:')
    expect(text).not.toContain('Nur Titel')
    expect(html.match(/<mark>/g)!.length).toBeGreaterThanOrEqual(4)
    expect(renderToStaticMarkup(<ChatSearchList hits={[]} query="x y" />)).toBe('')
    expect(highlightParts('Ein KLAMMER-Test', parseQuery('klammer'))).toEqual([{ text: 'Ein ', hit: false }, { text: 'KLAMMER', hit: true }, { text: '-Test', hit: false }])
    expect(wantsFullText('a')).toBe(false)
    expect(wantsFullText('ab')).toBe(true)
  })

  it('Sprung: oeffnet die Unterhaltung und merkt die Nachricht; ChatView findet den Eintrag (auch in Schrittgruppen)', async () => {
    await openSessionAt(sessionId, 7)
    expect(getState().jumpTo).toMatchObject({ sessionId, messageIndex: 7 })
    expect(jumpItemIndex([0, 1, 4, 9], 7)).toBe(4)
    expect(jumpItemIndex([0, 1, 4, 9], 9)).toBe(9)
    expect(jumpItemIndex([3], 1)).toBeNull()
    const src = readFileSync('src/renderer/src/components/ChatView.tsx', 'utf8')
    expect(src).toContain('data-mi={index}')
    expect(src).toContain("node.classList.add('jump-flash')")
    expect(readFileSync('src/renderer/src/components/Sidebar.tsx', 'utf8')).toContain('<ChatSearch filter={filter}')
  })

  it('Mock-Suche findet erfundene Beispiel-Unterhaltungen ueber dieselben Begriffe', async () => {
    const r = await getApi().sessions.search!({ query: 'regex datum' })
    expect(r.length).toBeGreaterThan(0)
    expect(r[0].matches[0].role).toBe('user')
  })
})

// ---------------------------------------------------------------------------
describe('Hooks in der Oberflaeche', () => {
  it('Karte erscheint fuer offene Hooks, zeigt Befehle und gibt genau diese Pruefsumme frei', async () => {
    await refreshHooksPrompt(sessionId)
    expect(getState().hooksPrompt?.status).toBe('pending')
    const text = visibleText(renderToStaticMarkup(<HooksPromptCard sessionId={sessionId} />))
    expect(text).toContain('Dürfen die eigenen Befehle dieses Projekts laufen?')
    expect(text).toContain('npx prettier --write {file}')
    expect(text).toContain('nur bei: *.ts')
    expect(text).toContain('Ja, freigeben')
    expect(text).toContain('Nein')
    await decideHooks(true)
    expect(h.decided.at(-1)).toEqual({ sessionId, hash: 'a'.repeat(32), approve: true })
    expect(getState().hooksPrompt).toBeNull()
    h.hookState = { ...h.hookState, status: 'changed' }
    await refreshHooksPrompt(sessionId)
    expect(visibleText(renderToStaticMarkup(<HooksPromptCard sessionId={sessionId} />))).toContain('haben sich geändert')
    h.hookState = { ...h.hookState, status: 'approved' }
    await refreshHooksPrompt(sessionId)
    expect(getState().hooksPrompt).toBeNull()
    h.hookState = { ...h.hookState, status: 'pending' }
  })

  it('Ereignis hook: Terminal-Panel, Hinweiszeilen am Lauf, Toast bei Sperre/Fehler', () => {
    setStateForTests({ runs: [{ runId: 'r-h', sessionId, title: 't', status: 'running', startedAt: 1, verifyGreen: false }], activeRunId: 'r-h', toolOutputs: [] })
    h.emit!({ type: 'hook', runId: 'r-h', event: 'beforeCommand', command: 'node pruefe.js', ok: false, blocked: true, target: 'git push', output: 'exit 3\nGesperrt', durationMs: 5 } satisfies RunEvent)
    h.emit!({ type: 'hook', runId: 'r-h', event: 'afterEdit', command: 'prettier --write a.ts', ok: false, target: 'a.ts', output: 'exit 2\nSyntaxfehler in a.ts', durationMs: 5 } satisfies RunEvent)
    h.emit!({ type: 'hook', runId: 'r-h', event: 'onFinish', command: 'npm run lint', ok: true, output: 'exit 0', durationMs: 5 } satisfies RunEvent)
    const st = getState()
    expect(st.hookNotes['r-h']).toHaveLength(3)
    expect(st.toolOutputs.map((t) => t.name)).toEqual(['hook:beforeCommand', 'hook:afterEdit', 'hook:onFinish'])
    expect(st.toasts.map((t) => t.text)).toEqual(['Hook hat den Befehl gesperrt: git push (node pruefe.js)', 'Hook nach Änderung fehlgeschlagen (a.ts): prettier --write a.ts – Syntaxfehler in a.ts'])
    // Welle 74: im Chat nur, was gesperrt hat oder schiefging; alles andere im Terminal
    const lines = visibleText(renderToStaticMarkup(<HookZeilen notes={st.hookNotes['r-h']} />))
    expect(lines).toContain('Gesperrt Hook hat den Befehl gesperrt: git push')
    expect(lines).toContain('Hook nach Änderung fehlgeschlagen (a.ts)')
    expect(lines).not.toContain('npm run lint')
    expect(hookNoteText({ event: 'beforeCommand', command: 'x', ok: true })).toBe('Hook vor dem Befehl ok: x')
  })

  it('Einstellungen: Schalter mit Hilfetext, Beispiel ist gueltiges forge.json-Format, Liste der Entscheidungen', () => {
    expect(DEFAULT_SETTINGS.agent.hooks).toBe(true)
    const ex = parseHooks((JSON.parse(HOOKS_EXAMPLE) as { hooks: unknown }).hooks)
    expect(ex.error).toBeUndefined()
    expect(hookRows(ex.hooks).map((r) => r.event)).toEqual(['afterEdit', 'beforeCommand', 'onFinish'])
    const html = visibleText(renderToStaticMarkup(<HooksSettings enabled={false} />))
    expect(html).toContain('auch Freigegebenes läuft nicht')
  })
})

// ---------------------------------------------------------------------------
// Pruefung Welle 14 Teil 3 (adversarial): Befunde mit Tests abgesichert
describe('Pruefung Welle 14 Teil 3 (Oberflaeche)', () => {
  it('Ziehen: TypeScript/SVG gelten als Text, auch wenn das System einen Video-/Bild-Typ meldet (Windows .ts = video/vnd.dlna.mpeg-tts)', () => {
    expect(isBinaryFile('app.ts', 'video/vnd.dlna.mpeg-tts')).toBe(false)
    expect(isBinaryFile('modul.mts', 'video/mp2t')).toBe(false)
    expect(isBinaryFile('icon.svg', 'image/svg+xml')).toBe(false)
    expect(isBinaryFile('Notiz', 'text/plain')).toBe(false)
    expect(isBinaryFile('film.mp4', 'video/mp4')).toBe(true)
    expect(isBinaryFile('bild.png', '')).toBe(true)
    expect(isBinaryFile('aufnahme.xyz', 'video/x-erfunden')).toBe(true)
    const plan = planDrop([{ name: 'app.ts', path: '/erfunden/app.ts', size: 10, type: 'video/vnd.dlna.mpeg-tts' }, { name: 'icon.svg', path: '', size: 10, type: 'image/svg+xml' }])
    expect(plan).toEqual({ attach: ['/erfunden/app.ts'], inline: [1], images: [], rejected: [] }) // Welle 31: images (Bilder ohne Pfad)
  })

  it('HTML-Vorschau: Neuladen zaehlt rev hoch, das CSS wird bei jedem Neuladen neu gelesen (auch wenn nur das CSS geaendert wurde)', async () => {
    setStateForTests({ preview: { path: 'web/index.html', content: '<html><head></head><body>Neu</body></html>', language: 'xml' } })
    await reloadPreview()
    expect(getState().preview?.rev).toBe(1)
    await reloadPreview()
    expect(getState().preview?.rev).toBe(2)
    // gleicher HTML-Text, anderes CSS: loadPreviewCss liest jedes Mal neu
    let css = 'body { color: red }'
    const reads: string[] = []
    const read = async (rel: string): Promise<string> => { reads.push(rel); return css }
    const html = '<html><head><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="../../aussen.css"></head></html>'
    expect(await loadPreviewCss(html, 'web/index.html', read)).toEqual({ 'style.css': 'body { color: red }' })
    css = 'body { color: blue }'
    expect(await loadPreviewCss(html, 'web/index.html', read)).toEqual({ 'style.css': 'body { color: blue }' })
    expect(reads).toEqual(['web/style.css', 'web/style.css'])
    expect(await loadPreviewCss(html, 'web/index.html', async () => { throw new Error('weg') })).toEqual({})
    // die Komponente laedt das CSS bei jeder neuen rev (Effekt-Abhaengigkeit) und bekommt rev vom Vorschau-Bereich
    const src = readFileSync('src/renderer/src/components/PreviewPane.tsx', 'utf8')
    expect(src).toContain('[html, path, sessionId, rev]')
    expect(readFileSync('src/renderer/src/components/panel/Datei.tsx', 'utf8')).toContain('rev={rev}')
  })

  it('Sprung: Treffer-Index aus dem gespeicherten Verlauf wird ueber createdAt korrigiert (lokale Hinweiszeilen verschieben die Anzeige)', async () => {
    const shown = [
      { role: 'user' as const, createdAt: 10 }, { role: 'assistant' as const, createdAt: 20 },
      { role: 'user' as const, createdAt: 25 }, // lokale Hinweiszeile (nicht gespeichert)
      { role: 'user' as const, createdAt: 30 }, { role: 'assistant' as const, createdAt: 40 }
    ]
    expect(resolveJumpIndex(shown, 2, 30)).toBe(3)
    expect(resolveJumpIndex(shown, 3, 40)).toBe(4)
    expect(resolveJumpIndex(shown, 1, 20)).toBe(1)
    expect(resolveJumpIndex(shown, 2, 999)).toBe(2) // nicht gefunden -> Index
    expect(resolveJumpIndex(shown, 2)).toBe(2)
    await openSessionAt(sessionId, 3, 30)
    expect(getState().jumpTo).toMatchObject({ sessionId, messageIndex: 3, createdAt: 30 })
    expect(readFileSync('src/renderer/src/components/ChatSearch.tsx', 'utf8')).toContain('openSessionAt(h.sessionId, m.messageIndex, m.createdAt)')
  })

  it('Freigabe-Karte zeigt unsichtbare Zeichen und Richtungs-Steuerzeichen sichtbar (kein harmlos aussehender Befehl)', async () => {
    const tricky = 'echo ok \u202e;tixe&& rm -rf ~\u202c\u200b'
    expect(visibleHookText(tricky)).toBe('echo ok ⟨U+202E⟩;tixe&& rm -rf ~⟨U+202C⟩⟨U+200B⟩')
    expect(visibleHookText('npm run lint\n\tnpm test')).toBe('npm run lint\n\tnpm test')
    const before = h.hookState
    h.hookState = { ...before, hooks: { beforeCommand: [{ command: tricky, match: 'git\u200b push*' }] } }
    try {
      await refreshHooksPrompt(sessionId)
      const html = renderToStaticMarkup(<HooksPromptCard sessionId={sessionId} />)
      expect(html).toContain('⟨U+202E⟩')
      expect(html).toContain('nur bei: git⟨U+200B⟩ push*')
      expect(html).not.toContain('\u202e')
    } finally {
      h.hookState = before
    }
  })
})
