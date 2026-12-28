// Welle 74 (App): Titelwechsel vom PC steht im selben Schritt in Liste und offenem Chat; die versteckte Titel-Nachfrage ist nirgends zu sehen und
// kommt vor eine inzwischen geschickte Nachricht. Nur erfundene Daten.
import { describe, expect, it } from 'vitest'
import { initialState, reduceEvent, titleChangedPatch, type State } from '../src/state/reducer'
import { stuecke } from '../src/lib/stuecke'
import type { ChatMessage, Session } from '../src/lib/types'

const chat: Session = {
  id: 's1', title: 'App: Ausgaben eintragen', cwd: '/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, stats: null,
  messages: [{ role: 'user', content: 'bau ne app', createdAt: 1, runId: 'r1' }, { role: 'assistant', content: 'Fertig.', createdAt: 2 }, { role: 'user', content: 'noch was', createdAt: 5, delivery: 'sent' }]
}
const st = (x: Partial<State> = {}): State => ({ ...initialState, session: chat, sessions: [{ id: 's1', title: chat.title, cwd: '/erfunden', updatedAt: 1 }, { id: 's2', title: 'Anderer', cwd: '/erfunden', updatedAt: 1 }], ...x })
const paar: ChatMessage[] = [{ role: 'user', content: '[Harness] Gib diesem Chat einen Titel', createdAt: 3, hidden: 'title' }, { role: 'assistant', content: '', createdAt: 4, hidden: 'title' }]

describe('Titel vom PC', () => {
  it('Forge benennt: Liste und Kopf; selbst umbenannt: zusätzlich als eigener Name', () => {
    const p = titleChangedPatch(st(), { sessionId: 's1', from: chat.title, to: 'Ausgaben-App bauen', by: 'forge' })
    expect(p.sessions!.map((x) => x.title)).toEqual(['Ausgaben-App bauen', 'Anderer'])
    expect(p.session!.title).toBe('Ausgaben-App bauen')
    expect(p.session!.titleManual).toBeUndefined()
    expect(titleChangedPatch(st(), { sessionId: 's1', from: 'a', to: 'Mein Name', by: 'user' }).session!.titleManual).toBe(true)
    expect(titleChangedPatch(st(), { sessionId: 's2', from: 'a', to: 'b', by: 'forge' }).session).toBeUndefined()
  })
  it('Nachfrage: unsichtbar, an der richtigen Stelle, nur im offenen Chat', () => {
    const e = { type: 'title_exchange' as const, runId: 'r1', sessionId: 's1', messages: paar, title: '' }
    const m = reduceEvent(st(), e).patch.session!.messages
    expect(m.map((x) => x.hidden ?? x.content)).toEqual(['bau ne app', 'Fertig.', 'title', 'title', 'noch was'])
    expect(JSON.stringify(stuecke({ messages: m }))).not.toContain('Gib diesem Chat')
    expect(reduceEvent(st(), { ...e, sessionId: 's2' }).patch).toEqual({})
  })
})
