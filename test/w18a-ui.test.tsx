// Welle 18 Paket A (Oberflaeche Desktop): Zum-Ende-Knopf, Code-Bloecke (Zeilennummern, Kopieren, Sprache, klickbare Pfade),
// Strg+Klick = im Editor oeffnen, Editor-Knopf in der Vorschau, Vorlagen (Menue, Liste, Einstellungen) und die neuen
// Einstellungsfelder mit Hilfetext. Preload-API = Mock, nur erfundene Daten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({ editor: [] as unknown[], previews: [] as string[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.files.openInEditor = async (o) => { h.editor.push(o); return { ok: true, via: 'system' as const, message: 'Editor „code“ nicht gefunden. Mit dem Standardprogramm geöffnet.' } }
  const read = api.files.read
  api.files.read = async (o) => { h.previews.push(o.path); return read(o).catch(() => ({ path: o.path, content: 'erfunden\n', language: 'plaintext' })) }
  return { getApi: () => api, isMock: () => true }
})

import JumpToEnd, { jumpLabel, newSinceBottom } from '../src/renderer/src/components/JumpToEnd'
import { renderMarkdown, renderCodeBlock, linkifyCodePaths, isCodePath, codeLineCount, FILE_LINK_TITLE } from '../src/renderer/src/lib/markdown'
import { handleContentClick, handleContentAuxClick } from '../src/renderer/src/components/Markdown'
import { TemplatePicker } from '../src/renderer/src/components/TemplateMenu'
import TemplateSettings, { draftsToSave } from '../src/renderer/src/components/TemplateSettings'
import { ORTE } from '../src/renderer/src/components/einstellungen/felder'
import Composer from '../src/renderer/src/components/Composer'
import { setStateForTests, getState } from '../src/renderer/src/state/store'
import { setTemplatesForTests } from '../src/renderer/src/state/templates'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { Session } from '../src/preload/api'

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const session: Session = { id: 's-erfunden', title: 'Test', cwd: '/home/erfunden/projekt', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

beforeEach(() => {
  h.editor.length = 0
  h.previews.length = 0
  setStateForTests({ settings: DEFAULT_SETTINGS, session, toasts: [], preview: null, previewError: null, settingsOpen: false })
})

describe('Zum Ende springen', () => {
  it('Beschriftung: nur Pfeil, Zaehler, "Neue Antwort" beim Schreiben', () => {
    expect(jumpLabel(0, false)).toBe('')
    expect(jumpLabel(1, false)).toBe('1 neue Nachricht')
    expect(jumpLabel(4, false)).toBe('4 neue Nachrichten')
    expect(jumpLabel(250, false)).toBe('99+ neue Nachrichten')
    expect(jumpLabel(3, true)).toBe('Neue Antwort')
    expect(newSinceBottom(10, 7, false)).toBe(3)
    expect(newSinceBottom(10, 7, true)).toBe(0)
    expect(newSinceBottom(5, 9, false)).toBe(0) // nach dem Komprimieren weniger Eintraege
  })

  it('unsichtbar, solange man unten ist; sonst Knopf mit Beschriftung und Hilfetext', () => {
    expect(renderToStaticMarkup(<JumpToEnd visible={false} newCount={3} streaming={false} onJump={() => undefined} />)).toBe('')
    const plain = renderToStaticMarkup(<JumpToEnd visible newCount={0} streaming={false} onJump={() => undefined} />)
    expect(plain).toContain('aria-label="Zum Ende springen"')
    expect(plain).not.toContain('has-new')
    const neu = renderToStaticMarkup(<JumpToEnd visible newCount={2} streaming={false} onJump={() => undefined} />)
    expect(neu).toContain('has-new')
    expect(text(neu)).toContain('2 neue Nachrichten')
    expect(neu).toContain('title="Zum Ende springen – danach scrollt der Chat wieder automatisch mit"')
    expect(text(renderToStaticMarkup(<JumpToEnd visible newCount={0} streaming onJump={() => undefined} />))).toContain('Neue Antwort')
  })
})

describe('Code-Bloecke', () => {
  it('Sprache als Etikett, Kopieren-Knopf, Zeilennummern ab 2 Zeilen (nicht im kopierten Code)', () => {
    const html = renderMarkdown('```ts\nconst a = 1\nconst b = 2\nconst c = 3\n```')
    expect(html).toContain('<span class="code-lang">ts</span>')
    expect(html).toContain('aria-label="Code kopieren"')
    expect(html).toMatch(/class="code-block[^"]* numbered"/)
    expect(html).toContain('<span class="code-ln" aria-hidden="true">1\n2\n3</span>')
    // Die Nummern stehen NICHT im <code> (Kopieren nimmt nur den Code)
    const code = /<code class="hljs">([\s\S]*?)<\/code>/.exec(html)![1]
    expect(code).not.toMatch(/\b1\n2\n3\b/)
    const one = renderMarkdown('```\nnpm test\n```')
    expect(one).not.toContain('code-ln')
    expect(one).not.toContain('code-lang')
    expect(codeLineCount('a\nb\n')).toBe(2)
  })

  it('Dateipfade im Code sind klickbar (Compiler-Ausgabe, #include), URLs und a/b.length nicht', () => {
    const log = renderCodeBlock('src/main.cpp:12:5: error: expected ;\n  at ./lib/x.ts:3\nsiehe https://example.com/doc/a.html\nconst r = total/items.length', 'text')
    expect(log).toContain('data-path="src/main.cpp:12"')
    expect(log).toContain('data-path="./lib/x.ts:3"')
    expect(log).not.toContain('data-path="example.com/doc/a.html"')
    expect(log).not.toContain('data-path="total/items.length"') // Welle 18d: data-raw endet auch auf items.length
    const inc = renderCodeBlock('#include "num/summe.h"\nint main() {}', 'cpp')
    expect(inc).toContain('data-path="num/summe.h"')
    expect(inc).toContain(`title="${FILE_LINK_TITLE}"`)
    expect(isCodePath('x/y.json', ' ')).toBe(true)
    expect(isCodePath('x/y.length', ' ')).toBe(false)
    expect(isCodePath('host/a.ts', '://')).toBe(false)
    // Tags und Entities bleiben unberuehrt
    expect(linkifyCodePaths('<span class="hljs-string">&quot;./a.ts&quot;</span>')).toBe('<span class="hljs-string">&quot;<a class="file-link" href="#" data-path="./a.ts" title="' + FILE_LINK_TITLE + '">./a.ts</a>&quot;</span>')
  })

  it('kein HTML aus Modellantworten im Code-Block (escaped)', () => {
    const html = renderMarkdown('```html\n<img src=x onerror=alert(1)>\n<script>alert(2)</script>\n```')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
  })

  it('Pfad im Text: Tooltip nennt Strg+Klick; Klick = Vorschau, Strg+Klick = Editor (mit Zeile), Mittelklick = nichts', async () => {
    const html = renderMarkdown('Siehe src/x.ts:12 und `src/y.ts`')
    expect(html.split(`title="${FILE_LINK_TITLE}"`).length - 1).toBe(2)
    const link = { dataset: { path: 'src/x.ts:12' } }
    const target = { closest: (sel: string) => (sel === '.file-link' ? link : null) }
    let prevented = 0
    const ev = (o: Record<string, unknown>): React.MouseEvent<HTMLElement> => ({ target, preventDefault: () => { prevented++ }, ctrlKey: false, metaKey: false, button: 0, ...o }) as unknown as React.MouseEvent<HTMLElement>
    handleContentClick(ev({ ctrlKey: true }))
    await tick()
    expect(h.editor).toEqual([{ sessionId: 's-erfunden', path: 'src/x.ts', line: 12 }])
    expect(getState().toasts.at(-1)?.text).toContain('Standardprogramm') // Rueckfall wird erklaert
    handleContentClick(ev({}))
    await tick()
    expect(h.previews).toEqual(['src/x.ts'])
    handleContentAuxClick(ev({ button: 1 }))
    expect(prevented).toBe(3)
  })

})

describe('Vorlagen in der Oberflaeche', () => {
  const list = [
    { id: 'a', name: 'Code prüfen', text: 'Prüfe {datei} auf Fehler.', createdAt: 1, updatedAt: 1 },
    { id: 'b', name: 'Tests schreiben', text: 'Schreibe Tests für {thema}.', createdAt: 1, updatedAt: 1 }
  ]

  it('Auswahlliste bei /vorlage: Namen, Vorschau, Platzhalter; leer bzw. kein Treffer mit Hinweis', () => {
    setTemplatesForTests(list)
    const html = renderToStaticMarkup(<TemplatePicker query="" items={list} index={1} onPick={() => undefined} onHover={() => undefined} />)
    expect(text(html)).toContain('Code prüfen')
    expect(text(html)).toContain('{thema}')
    expect(html).toContain('aria-selected="true"')
    expect(text(renderToStaticMarkup(<TemplatePicker query="xyz" items={[]} index={0} onPick={() => undefined} onHover={() => undefined} />))).toContain('Keine Vorlage passt zu „xyz“')
    setTemplatesForTests([])
    expect(text(renderToStaticMarkup(<TemplatePicker query="" items={[]} index={0} onPick={() => undefined} onHover={() => undefined} />))).toContain('Noch keine Vorlagen')
  })


  it('Einstellungen → Vorlagen: jedes Feld mit Hilfetext; leere neue Eintraege werden nicht gespeichert', () => {
    setTemplatesForTests(list)
    const html = renderToStaticMarkup(<TemplateSettings />)
    expect(text(html)).toContain('Neue Vorlage')
    for (const t of list) expect(text(html)).toContain(t.name)
    expect(draftsToSave([{ id: 'a', name: ' A ', text: 'x' }, { name: '', text: '' }, { name: 'Neu', text: '' }])).toEqual([{ id: 'a', name: 'A', text: 'x' }, { name: 'Neu', text: '' }])
  })

  it('Schnell scrollen und „Dateien öffnen mit“ stehen in den Einstellungen und sind erklärt', () => {
    const f = (k: string): { name: string; hilfe: string; mehr?: string } => ORTE.find((o) => o.feld.art !== 'block' && o.feld.key === k)!.feld
    expect(f('ui.middleClickScroll').mehr).toContain('Esc')
    expect(f('ui.middleClickScroll').mehr).toContain('Eingabefeldern')
    expect(f('ui.editorCommand').mehr).toContain('{datei}')
    expect(f('ui.editorCommand').mehr).toContain('ohne Eingabeaufforderung')
    expect(DEFAULT_SETTINGS.ui.editorCommand).toBe('code')
  })
})
