// Android-App: interne Harness-Hinweise (fuer das Modell) erscheinen nicht im Chat - auch nicht beim Nachladen der Sitzung.
// Erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { stuecke } from '../src/lib/stuecke'
import { appendMessage } from '../src/state/reducer'
import type { ChatMessage, Session } from '../src/lib/types'

const u = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content, createdAt: 1, ...extra })

describe('Chat der App: Harness unsichtbar', () => {
  it('Harness-Block an der Nutzer-Nachricht und reine Harness-Nachrichten fehlen, Text und Anhang-Namen bleiben', () => {
    const blocks = stuecke({ messages: [
      u('fix den Login\n\n[Harness] Erkannte Stichwörter: Absicht Fehler beheben: ERFUNDENER-HINWEIS\n\n[Anhang: a.ts]\n```ts\nx\n```'),
      u('[Harness] Kontext für diesen Lauf:\nERFUNDENER-KONTEXT'),
      { role: 'assistant', content: 'Erledigt.', createdAt: 2 }
    ] })
    const text = JSON.stringify(blocks.map((b) => (b.art === 'ich' ? { ...b, msg: null } : b)))
    expect(text).not.toContain('[Harness]')
    expect(text).not.toContain('ERFUNDENER')
    expect(blocks[0]).toMatchObject({ art: 'ich', text: 'fix den Login', dateien: ['a.ts'] })
  })
  it('eigene Nachricht kommt vom Agenten mit Harness-Block zurueck: ersetzt die lokale, keine Dublette', () => {
    const s: Session = { id: 's', title: 'T', cwd: '/p', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, messages: [u('fix den Login')], stats: null }
    const next = appendMessage(s, u('fix den Login\n\n[Harness] Erkannte Stichwörter: Absicht Fehler beheben'))
    expect(next.messages).toHaveLength(1)
    expect(stuecke({ messages: next.messages })).toMatchObject([{ art: 'ich', key: 'u0', text: 'fix den Login', dateien: [] }])
  })
})
