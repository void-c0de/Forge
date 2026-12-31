// Stichwoerter in der Oberflaeche: Harness-Teile unsichtbar (Standard), Chips nur per Einstellung, Hilfe aus der Regeltabelle,
// Testfeld der Einstellungen. Server-Rendering ohne Browser (wie w6-ui.test.ts); nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ChatView from './components/ChatView'
import { keywordHelpGroups } from './components/KeywordHelp'
import KeywordSettings, { tryKeywords } from './components/KeywordSettings'
import { lastOwnMessage } from './lib/commands'
import { setStateForTests } from './state/store'
import { DEFAULT_SETTINGS } from '../../preload/api'
import type { ChatMessage, Settings } from '../../preload/api'

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

function renderChat(messages: ChatMessage[], ui: Partial<Settings['ui']> = {}): string {
  setStateForTests({
    settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, ...ui } }, activeRunId: null, liveText: false, liveDenkt: false, permissions: [], runs: [], toolMeta: {}, compressMarks: [],
    memoryNotes: {}, appliedRules: {}, runStartAt: {}, knowledge: [],
    session: { id: 's1', title: 't', cwd: '/proj', mode: 'auto', model: 'm', messages, createdAt: 1, updatedAt: 1, stats: null }
  })
  return renderToStaticMarkup(React.createElement(ChatView))
}

const MSGS: ChatMessage[] = [
  { role: 'user', content: 'fix bitte den Login\n\n[Harness] Erkannte Stichwörter: Absicht Fehler beheben: GEHEIMER-HINWEIS', directives: ['Fehler beheben'], createdAt: 100 },
  { role: 'user', content: '[Harness] Kontext für diesen Lauf:\nGEHEIMER-KONTEXT', createdAt: 101 },
  { role: 'assistant', content: 'Erledigt.', createdAt: 102 },
  { role: 'user', content: '[Harness] Abschluss nicht akzeptiert: GEHEIME-ABLEHNUNG', createdAt: 103 },
  { role: 'user', content: '[Hinweis] Prüfbefehl „npm test“ grün ✓', createdAt: 104 }
]

describe('Chat: Harness unsichtbar', () => {
  it('Standard: Nutzer-Text ja, Harness-Block/-Nachrichten und Chips nein, lokaler Hinweis sichtbar', () => {
    const text = visibleText(renderChat(MSGS))
    expect(text).toContain('fix bitte den Login')
    expect(text).toContain('Erledigt.')
    expect(text).not.toContain('GEHEIM')
    expect(text).not.toContain('[Harness]')
    expect(text).not.toContain('Fehler beheben') // Chip aus
    expect(text).toContain('Prüfbefehl „npm test“ grün')
    expect(text).not.toContain('[Hinweis]')
  })
  it('Einstellungen an: Chips und Harness-Hinweise sichtbar', () => {
    const text = visibleText(renderChat(MSGS, { showDirectiveChips: true, showHarnessMessages: true }))
    expect(text).toContain('Fehler beheben')
    expect(text).toContain('GEHEIMER-HINWEIS')
    expect(text).toContain('GEHEIMER-KONTEXT')
  })
  it('Pfeil hoch: letzte eigene Nachricht ohne Harness-Block und ohne lokalen Hinweis', () => {
    expect(lastOwnMessage(MSGS)).toBe('fix bitte den Login')
  })
})

describe('Hilfe /stichwörter und Einstellungen → Stichwörter', () => {
  it('Hilfe zeigt den eingebauten Befehl und eigene Regeln (Welle 85: keine gedeuteten Absichten mehr)', () => {
    const groups = keywordHelpGroups([{ id: 'k1', enabled: true, pattern: 'release*', note: 'Version erhöhen', effect: 'noVerify' }])
    const all = JSON.stringify(groups)
    for (const s of ['Prüfbefehl', 'release*', 'Version erhöhen', 'ohne Prüfung']) expect(all).toContain(s)
    for (const s of ['Fehler beheben', 'Refactoring', 'Wissensfrage', 'Bestätigung', 'Antwortsprache']) expect(all).not.toContain(s)
  })
  it('Testfeld: eingebaute und eigene Treffer getrennt, Art erkannt', () => {
    const rules = [{ id: 'k1', enabled: true, pattern: 'release*', note: 'x', label: 'Release' }]
    expect(tryKeywords('Release bauen und fix den Login', rules)).toMatchObject({ own: ['Release'] })
    expect(tryKeywords('Release bauen und fix den Login', rules).labels).toEqual([])
    expect(tryKeywords('Release bauen\nPrüfbefehl: npm test', rules).labels).toEqual(['Prüfbefehl: npm test'])
    expect(tryKeywords('hallo', []).kind).toBe('')
    expect(tryKeywords('nur reden bitte', [{ id: 'k2', enabled: true, pattern: 'nur reden', note: 'x', effect: 'noTools' }]).kind).toBe('ohne Werkzeuge')
    expect(tryKeywords('', [])).toEqual({ labels: [], own: [], kind: '' })
  })
  it('Abschnitt rendert mit Hilfetexten und Regel-Zeilen', () => {
    setStateForTests({ settings: DEFAULT_SETTINGS })
    const rules = [{ id: 'k1', enabled: true, pattern: '([', regex: true, note: 'kaputt', effect: 'none' as const }]
    const text = visibleText(renderToStaticMarkup(React.createElement(KeywordSettings, { rules, setRules: () => {} })))
    expect(text).toContain('Muster ungültig')
    expect(text).toContain('Einen Satz ausprobieren')
    expect(DEFAULT_SETTINGS.ui.showDirectiveChips).toBe(false)
    expect(DEFAULT_SETTINGS.ui.highlightKeywords).toBe(true)
    expect(DEFAULT_SETTINGS.agent.keywordRules).toEqual([])
  })
})
