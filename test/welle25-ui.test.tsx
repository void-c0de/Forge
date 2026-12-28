// Neuer Chat am PC: nur „Zuletzt“ mit den letzten Chats, sonst nichts (docs/design/DESIGN.md, „Neuer Chat“). Nur erfundene Texte.
import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Welcome from '../src/renderer/src/components/Welcome'
import { setStateForTests } from '../src/renderer/src/state/store'
import type { SessionSummary } from '../src/core/types'

const S = (id: string, updatedAt: number, o: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: `Chat ${id}`, cwd: 'C:\\Erfunden\\wetter', createdAt: 1, updatedAt, messageCount: 2, ...o }) as SessionSummary

describe('Neuer Chat', () => {
  it('zeigt die vier zuletzt benutzten Chats mit ihrem Projekt, ohne archivierte', () => {
    setStateForTests({ session: null, projects: ['C:\\Erfunden\\wetter'], sessions: [S('a', 1), S('b', 5), S('c', 3), S('d', 4), S('e', 2), S('weg', 9, { archived: true })] })
    const html = renderToStaticMarkup(<Welcome />)
    expect([...html.matchAll(/Chat (\w+)<\/span>/g)].map((m) => m[1])).toEqual(['b', 'd', 'c', 'e'])
    expect(html).toContain('Zuletzt')
    expect(html).toContain('<span>wetter</span>')
    expect(html).not.toMatch(/Nutzung|<h\d|<canvas|<img|Gradient/)
  })
  it('ohne Chats steht dort nichts', () => {
    setStateForTests({ session: null, sessions: [] })
    expect(renderToStaticMarkup(<Welcome />)).toBe('<div class="neu"></div>')
  })
})
