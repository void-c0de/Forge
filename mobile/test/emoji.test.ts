// Emoji-Kurzcodes in der App: Markdown (:joy: -> 😂, nicht in Code/Uhrzeiten) und Benutzer-Nachrichten. Nur erfundene Daten.
import { describe, it, expect } from 'vitest'
import { renderMarkdown } from '../../src/renderer/src/lib/markdown'
import { stuecke } from '../src/lib/stuecke'
import type { ChatMessage } from '../src/lib/types'

describe('Emoji in der App', () => {
  it('Markdown: Kurzcodes im Text, nicht in Code und Uhrzeiten', () => {
    const html = renderMarkdown('Ja, klar! :joy: :+1: um 12:30:45 `:joy:`\n\n```\n:rocket:\n```')
    expect(html).toContain('Ja, klar! 😂 👍 um 12:30:45')
    expect(html).toContain('<code>:joy:</code>')
    expect(html).toContain(':rocket:')
    expect(html).not.toContain('🚀')
  })
  it('Benutzer-Nachricht zeigt Emoji statt Kurzcode, Inline-Code bleibt', () => {
    const msgs = [{ role: 'user', content: 'Danke :tada: `:tada:`', createdAt: 1 } as unknown as ChatMessage]
    const b = stuecke({ messages: msgs })
    expect(b[0]).toMatchObject({ art: 'ich', text: 'Danke 🎉 `:tada:`' })
  })
})
