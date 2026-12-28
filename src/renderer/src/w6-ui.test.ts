// Welle 6 (Agent UI): Anhaenge im Chat, Schritt-Texte und Trefferliste fuer search_docs/use_skill, Einstellungs-Tab-Parameter.
// Reine Funktions- und Server-Rendering-Tests ohne Browser (wie test/learned-rules-ui.test.tsx), hier ohne JSX (.ts).
import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ChatView from './components/ChatView'
import { splitUserContent } from '../../core/prompts/harness-display'
import { kopfVon } from './components/schritte/verben'
import { beschreibe } from './components/schritte/sicht'
import { AttachmentChips } from './components/Composer'
import { setStateForTests, getState, openSettings } from './state/store'
import { DEFAULT_SETTINGS } from '../../preload/api'
import type { ChatMessage } from '../../preload/api'

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

function renderChat(messages: ChatMessage[]): string {
  setStateForTests({
    settings: DEFAULT_SETTINGS, activeRunId: null, liveText: false, liveDenkt: false, permissions: [], runs: [], toolMeta: {}, compressMarks: [],
    memoryNotes: {}, appliedRules: {}, runStartAt: {}, knowledge: [],
    session: { id: 's1', title: 't', cwd: 'C:\\proj', mode: 'auto', model: 'm', messages, createdAt: 1, updatedAt: 1, stats: null }
  })
  return renderToStaticMarkup(React.createElement(ChatView))
}

describe('Welle 6 UI: Anhaenge', () => {
  it('splitUserContent trennt Nutzer-Text und [Anhang:]-Bloecke (auch gekuerzt)', () => {
    const content = 'Bitte add() dokumentieren\n\n[Anhang: api.h]\n```c\nint add(int a, int b);\n```\n\n[Anhang: README.md] (gekürzt auf 60000 Zeichen)\n```markdown\n# Doku\n```'
    const r = splitUserContent(content)
    expect(r.text).toBe('Bitte add() dokumentieren')
    expect(r.attachments.map((b) => b.name)).toEqual(['api.h', 'README.md (gekürzt auf 60000 Zeichen)'])
    expect(r.attachments[0].body).toBe('int add(int a, int b);')
    expect(r.attachments[1].body).toBe('# Doku')
  })

  it('ohne Anhang bleibt der Text unveraendert', () => {
    expect(splitUserContent('Hallo [Anhang: nein] Welt')).toMatchObject({ text: 'Hallo [Anhang: nein] Welt', attachments: [] })
  })

  it('Nutzer-Nachricht zeigt Chips statt des Rohtexts; Anhang-Block ist eingeklappt', () => {
    const html = renderChat([{ role: 'user', content: 'Prüfe das\n\n[Anhang: api.h]\n```c\nint geheim_inhalt(int a);\n```', attachments: ['api.h'], createdAt: 100 }])
    expect(html).toContain('attach-chip')
    expect(html).toContain('api.h')
    const text = visibleText(html)
    expect(text).toContain('Prüfe das')
    expect(text).toContain('Anhang')
    expect(text).not.toContain('geheim_inhalt') // Rohtext nur nach Aufklappen
  })

  it('Chips: Tooltip ist der volle Pfad, Anzeige der Dateiname', () => {
    const html = renderToStaticMarkup(React.createElement(AttachmentChips, { paths: ['C:\\SDK\\include\\api.h'] }))
    expect(html).toContain('title="C:\\SDK\\include\\api.h"')
    expect(visibleText(html)).toContain('api.h')
    expect(html).not.toContain('attach-x') // ohne onRemove kein Entfernen-Knopf
  })
})

describe('Welle 6 UI: search_docs / use_skill', () => {
  it('Wissen und Skill als Schritt: Verb, Ziel, Treffer mit Fundstelle', () => {
    expect(kopfVon({ name: 'search_docs', arguments: { query: 'vkCreateDevice' } })).toMatchObject({ ist: 'Sucht im Wissen', war: 'Im Wissen gesucht', ziel: 'vkCreateDevice' })
    expect(kopfVon({ name: 'use_skill', arguments: { name: 'cmake-release' } })).toMatchObject({ ist: 'Lädt Skill', ziel: 'cmake-release' })
    const b = (aus: string): ReturnType<typeof beschreibe> => beschreibe({ call: { id: '1', name: 'search_docs', arguments: { query: 'q' } }, zustand: 'gut', aus })
    const zwei = b('1. SDK/include/a.h:10-30 (Score 0,83)\nint a();\n\n2. SDK/docs/b.md:1-9 (Score 0,40)\nText')
    expect(zwei.ergebnis).toBe('2 Treffer')
    expect(zwei.sichten[0]).toMatchObject({ art: 'web', liste: [{ titel: 'include/a.h', text: 'int a();', doku: { quelle: 'SDK', von: 10 } }, { titel: 'docs/b.md', text: 'Text' }] })
    expect(b('Keine Treffer in 2 Quellen – andere Begriffe probieren.').sichten[0]).toMatchObject({ art: 'text' })
  })

  it('Wissen und Skill stehen im Verlauf als Schritt-Zeilen', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'Doku?', createdAt: 100 },
      { role: 'assistant', content: '', createdAt: 110, toolCalls: [{ id: 'c1', name: 'search_docs', arguments: { query: 'add' } }, { id: 'c2', name: 'use_skill', arguments: { name: 'api-neu' } }] },
      { role: 'tool', content: '1. SDK-Header/include/api.h:12-28 (Score 1,00)\nint add(int a, int b);', toolCallId: 'c1', toolName: 'search_docs', ok: true, createdAt: 111 },
      { role: 'tool', content: '# Skill: api-neu\n\n1. Header anlegen', toolCallId: 'c2', toolName: 'use_skill', ok: true, createdAt: 112 }
    ]
    const html = renderChat(msgs)
    expect(visibleText(html)).toContain('Im Wissen gesucht add 1 Treffer')
    expect(visibleText(html)).toContain('Skill geladen api-neu')
  })
})

describe('Welle 6 UI: Einstellungen', () => {
  it('openSettings nimmt einen Abschnitt entgegen und behaelt ihn ohne Angabe', () => {
    openSettings(true, 'wissen')
    expect(getState().settingsOpen).toBe(true)
    expect(getState().settingsTab).toBe('wissen')
    openSettings(false)
    expect(getState().settingsOpen).toBe(false)
    expect(getState().settingsTab).toBe('wissen')
  })
})
