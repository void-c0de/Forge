// Lernspeicher in der Chat-Ansicht: "Gemerkt"-Zeile auch fuer automatisch gelernte Regeln (Event 'memory' ohne
// remember-Aufruf) und die Zeile "Erinnert" am Lauf-Anfang (Event 'memory_applied'). Aufgeklappt: test/w74-schritte.test.tsx.
// DOM-Test ohne Browser: React-Server-Rendering des echten ChatView gegen den echten Store (wie context-ring.test.tsx).
import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ChatView from '../src/renderer/src/components/ChatView'
import { setStateForTests, getState } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { ChatMessage, MemoryPoint } from '../src/preload/api'

const point = (id: string, title: string): MemoryPoint => ({ id, title, body: 'Regel', tags: ['c++'], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 2 })

const user = (content: string, createdAt: number): ChatMessage => ({ role: 'user', content, createdAt })
const assistant = (content: string, createdAt: number): ChatMessage => ({ role: 'assistant', content, createdAt })

function render(messages: ChatMessage[], patch: Record<string, unknown> = {}): string {
  setStateForTests({
    settings: DEFAULT_SETTINGS, activeRunId: null, liveText: false, liveDenkt: false, permissions: [], runs: [], toolMeta: {}, compressMarks: [],
    memoryNotes: {}, appliedRules: {}, runStartAt: {},
    session: { ...((getState().session ?? {}) as object), id: 's1', title: 't', cwd: 'C:\proj', messages, createdAt: 1, updatedAt: 1, stats: null } as never,
    ...(patch as Record<string, never>)
  })
  return renderToStaticMarkup(<ChatView />)
}

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('Lernspeicher in der Chat-Ansicht', () => {
  beforeEach(() => setStateForTests({ memoryNotes: {}, appliedRules: {}, runStartAt: {} }))

  it('automatisch gelernte Regel (ohne remember-Aufruf) steht als ruhige Zeile „Gemerkt“ am Ende des Laufs', () => {
    const html = render(
      [user('Baue das Projekt', 100), assistant('Erledigt.', 110), user('Danke', 200), assistant('Gern.', 210)],
      { runStartAt: { 'run-1': 100, 'run-2': 200 }, memoryNotes: { 'run-1': [point('abc12345', 'std::initializer_list hat kein empty()')] } }
    )
    expect(html).toContain('data-schritt="gemerkt"')
    expect(html).not.toMatch(/rainbow|fresh/)
    expect(html).toContain('std::initializer_list hat kein empty()')
    expect(html).not.toContain('Gedächtnis-Galaxie')
    // Position: nach "Erledigt." (Lauf 1), vor "Danke" (Lauf 2).
    const text = visibleText(html)
    expect(text.indexOf('Erledigt.')).toBeLessThan(text.indexOf('Gemerkt'))
    expect(text.indexOf('Gemerkt')).toBeLessThan(text.indexOf('Danke'))
    expect(html.match(/data-schritt="gemerkt"/g)?.length).toBe(1)
  })

  it('Lauf ohne bekannte Chat-Position: Karte erscheint am Chat-Ende, nicht doppelt', () => {
    const html = render([user('Hallo', 100), assistant('Hi', 110)], { memoryNotes: { 'run-x': [point('zz', 'Barrel-Export pruefen')] } })
    expect(html.match(/data-schritt="gemerkt"/g)?.length).toBe(1)
    const text = visibleText(html)
    expect(text.indexOf('Hi')).toBeLessThan(text.indexOf('Barrel-Export pruefen'))
  })

  it('remember-Tool-Call: Karte nur einmal (nicht zusaetzlich als automatisch gelernt)', () => {
    const p = point('r1', 'sub() exportieren')
    const msgs: ChatMessage[] = [
      user('Fix', 100),
      { role: 'assistant', content: '', createdAt: 110, toolCalls: [{ id: 'c1', name: 'remember', arguments: { title: p.title, body: p.body } }] },
      { role: 'tool', content: `Gemerkt: ${p.title} (r1)`, toolCallId: 'c1', toolName: 'remember', ok: true, createdAt: 111 }
    ]
    const html = render(msgs, { runStartAt: { 'run-1': 100 }, memoryNotes: { 'run-1': [p] } })
    expect(html.match(/data-schritt="gemerkt"/g)?.length).toBe(1)
  })

  it('"Erinnert" steht zugeklappt direkt nach der Benutzer-Nachricht des Laufs und nennt den ersten Eintrag', () => {
    const rules = [point('a', 'Regel A'), point('b', 'Regel B'), point('c', 'Regel C')]
    const html = render([user('Starte', 100), assistant('Ok', 110)], { runStartAt: { 'run-1': 100 }, appliedRules: { 'run-1': rules } })
    const text = visibleText(html)
    expect(text).toContain('Erinnert Regel A')
    expect(text).not.toContain('Regel B') // erst aufgeklappt
    expect(text.indexOf('Starte')).toBeLessThan(text.indexOf('Erinnert'))
    expect(text.indexOf('Erinnert')).toBeLessThan(text.indexOf('Ok'))
  })

  it('ohne angewendete Regeln und ohne Lernspeicher-Event erscheint keine Zeile', () => {
    const html = render([user('Starte', 100), assistant('Ok', 110)], { runStartAt: { 'run-1': 100 } })
    expect(html).not.toContain('Erinnert')
    expect(html).not.toContain('data-schritt="gemerkt"')
  })
})
