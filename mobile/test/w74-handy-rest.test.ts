// Handy, Rest aus dem Umbau: letzter Stand in der Chatliste, Notizen und Screenshots aus der Vorschau, versteckte Titel-Nachfrage,
// Zahl der Regeln. Erfundene Daten.
import { describe, expect, it } from 'vitest'
import { notizAngaben, notizDatei } from '../../src/core/notizen'
import { SCREENSHOT_TAG } from '../../src/core/prompts/harness-display'
import { merkbar } from '../src/lib/chatliste'
import { applyDelivery, deliveryIndex } from '../src/lib/delivery'
import { regelZahl } from '../src/lib/gedaechtnis'
import { standVon } from '../src/lib/stand'
import { runEditFrom } from '../src/lib/steer'
import { gruppenSatz, stuecke } from '../src/lib/stuecke'
import type { ChatMessage, Session, SessionSummary } from '../src/lib/types'
import { appendMessage } from '../src/state/reducer'

const nix = { runs: [], permissions: [], asks: [] }
const chat = (p: Partial<SessionSummary> = {}): SessionSummary => ({ id: 'a', title: 'A', cwd: '/p', updatedAt: 1, messageCount: 4, ...p })
const m = (p: Partial<ChatMessage> & { role: ChatMessage['role'] }): ChatMessage => ({ content: '', createdAt: 1, ...p }) as ChatMessage

describe('Chatzeile', () => {
  it('sagt, wie die letzte Prüfung ausging; Angehaltenes und Laufendes gehen vor, auch ohne PC noch da', () => {
    const gruen = chat({ stand: { text: '49 Tests grün', gut: true }, diff: { added: 39, removed: 13 } })
    expect(standVon(gruen, nix).text).toBe('49 Tests grün')
    expect(standVon(chat({ stand: { text: '1 Test rot', gut: false }, lastRun: { status: 'success', endedAt: 5 } }), { ...nix, neu: true })).toEqual({ text: '1 Test rot', punkt: 'n' })
    expect(standVon({ ...gruen, lastRun: { status: 'aborted', endedAt: 5 } }, nix).text).toBe('angehalten')
    expect(standVon(chat({ diff: { added: 39, removed: 13 } }), nix).text).toBe('+39 −13 Zeilen')
    expect(standVon(merkbar([gruen], [])[0] as unknown as SessionSummary, nix).text).toBe('49 Tests grün')
  })
})

describe('Notizen und Screenshots aus der Vorschau', () => {
  const n = { id: 3, n: 'Überschrift', text: 'Größer bitte', st: 'wartet' as const, at: 1, ort: '/ueber', seite: 'localhost:5173', art: 'element' as const, doc: '', sel: 'main > h2:nth-of-type(1)' }
  const inhalt = `${n.text}\n\n[Anhang: ${notizDatei(n as never)}]\n\`\`\`\n${notizAngaben(n as never, { bild: true })}\n\`\`\``
  it('Notiz: Karte mit Name und Wunsch, die technische Datei und der Ausschnitt für das Modell bleiben unsichtbar', () => {
    const s = stuecke({ messages: [m({ role: 'user', content: inhalt, runId: 'r1', attachments: [notizDatei(n as never)], images: [{ name: 'Ausschnitt 3.png', file: 'a.png', mime: 'image/png', tokens: 1 }, { name: 'Vorbild.png', file: 'b.png', mime: 'image/png', tokens: 1 }] })] })
    expect(s[0]).toMatchObject({ art: 'ich', text: 'Größer bitte', dateien: [], notiz: { nr: 3, name: 'Überschrift', seite: 'localhost:5173', sel: 'main > h2:nth-of-type(1)' } })
    expect(s[0]!.art === 'ich' && s[0]!.bilder.map((b) => b.file)).toEqual(['b.png'])
  })
  it('gewöhnliche Anhänge bleiben, was sie sind', () => {
    const s = stuecke({ messages: [m({ role: 'user', content: 'Schau', attachments: ['Notiz an mich.txt'] })] })
    expect(s[0]).toMatchObject({ dateien: ['Notiz an mich.txt'] })
    expect(s[0]).not.toHaveProperty('notiz')
  })
  it('Screenshot: eigene Zeile mit Bild hinter dem fertigen Auftrag, der danach nicht noch einmal endet', () => {
    const bild = { name: 'localhost.png', file: 'c.png', mime: 'image/png', w: 412, h: 892, tokens: 1 }
    const s = stuecke({
      records: { r1: { status: 'success', endedAt: 50, added: 3, removed: 1, learned: [{ id: 'g', title: 'Neu gelernt' }] } },
      messages: [
        m({ role: 'user', content: 'Ändere', runId: 'r1' }), m({ role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'edit_file', arguments: { path: 'a.ts' } }] }), m({ role: 'tool', toolCallId: 'c1', toolName: 'edit_file', content: 'ok', ok: true }), m({ role: 'assistant', content: 'Fertig geändert.' }),
        m({ role: 'user', content: `${SCREENSHOT_TAG} localhost:5173`, createdAt: 60, images: [bild] }), m({ role: 'user', content: 'Gefällt mir', createdAt: 70, runId: 'r2' })
      ]
    })
    expect(s.map((x) => x.art)).toEqual(['ich', 'gruppe', 'text', 'gruppe', 'ende', 'gruppe', 'bilder', 'ich'])
    const g = s[5]!
    expect(g.art === 'gruppe' && gruppenSatz(g.schritte)).toEqual({ text: '1 Screenshot', symbol: 'cam', schlecht: 0 })
    expect(g.art === 'gruppe' && g.schritte[0]!.satz).toBe('Screenshot von `localhost:5173`')
    expect(s[6]).toMatchObject({ bilder: [{ file: 'c.png', w: 412 }] })
  })
})

describe('versteckte Titel-Nachfrage', () => {
  const versteckt = [m({ role: 'user', content: 'Titel?', hidden: 'title', runId: 'r1', createdAt: 30 }), m({ role: 'assistant', content: '', hidden: 'title', createdAt: 31 })]
  it('zählt nirgends als letzte Nachricht: Lesebestätigung, Bearbeiten, doppelte eigene Nachricht', () => {
    const l = [m({ role: 'user', content: 'Hallo', runId: 'r1', createdAt: 10, delivery: 'sent' }), m({ role: 'assistant', content: 'Hi', createdAt: 20 }), ...versteckt]
    expect(deliveryIndex(l, { runId: 'r1', createdAt: 99 })).toBe(0)
    expect(applyDelivery(l, { runId: 'r1', createdAt: 10, state: 'read' })[0]!.delivery).toBe('read')
    expect(runEditFrom(l, 'unbekannt')).toBe(0)
    const s = { messages: [...l, m({ role: 'user', content: 'Und jetzt?', createdAt: 40, delivery: 'sent' }), ...versteckt] } as Session
    const neu = appendMessage(s, m({ role: 'user', content: 'Und jetzt?\n\n[Harness] Erkannte Stichwörter: x', createdAt: 41, runId: 'r2' })).messages
    expect(neu.filter((x) => x.content.startsWith('Und jetzt?'))).toHaveLength(1)
    expect(neu.at(-1)!.runId).toBe('r2')
  })
})

describe('Zahl der Regeln', () => {
  it.each([['', 0], ['# Regeln\n\n', 0], ['# R\n\n- eins\n- zwei\n  - dazu\n3. drei', 4], ['Antworte kurz.\n\nKein git push.', 2], ['# R\n\n```\n- kein Punkt\n```\n- einer', 1], ['# Titel\nText dazu', 1]])('%j', (t, n) => { expect(regelZahl(t)).toBe(n) })
})
