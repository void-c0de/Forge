// Welle 24/74 (Android-App): Zustand der eigenen Nachricht. Haekchen gibt es nicht mehr (DESIGN: "nur 'Nicht zugestellt' wird gemeldet"),
// die Angaben dazu bleiben im Zustand. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { deliveryOf, deliveryView, sinceText } from '../src/lib/delivery'
import { stuecke } from '../src/lib/stuecke'
import type { ChatMessage } from '../src/lib/types'

const T = 1_760_000_000_000
const m = (delivery?: ChatMessage['delivery']): ChatMessage => ({ role: 'user', content: 'Erfunden', createdAt: T, ...(delivery ? { delivery } : {}) })

describe('Welle 24: Zustellung in der App', () => {
  it('gelesen (auch alte Chats ohne Feld), gesendet, Warteschlange, nicht zugestellt', () => {
    expect(deliveryOf(m())).toBe('read')
    expect(deliveryView('sent', true).tooltip).toContain('Warteschlange')
    expect(deliveryView('failed').tooltip).toContain('Nicht zugestellt')
    expect(sinceText(T, T + 5 * 60_000)).toBe('vor 5 Minuten')
  })
  it('das Stueck kennt seine Nachricht; die Zusammenfassung des Verlaufs ist keine eigene Nachricht', () => {
    const [b] = stuecke({ messages: [m('failed')] })
    expect(b?.art === 'ich' && b.msg.delivery).toBe('failed')
    expect(stuecke({ messages: [{ role: 'user', content: '[Zusammenfassung des bisherigen Verlaufs] erfunden', createdAt: T }] }).map((x) => x.art)).toEqual(['gruppe'])
  })
})
