// Unsichtbare Harness-Teile: Zerlegen der Nutzer-Nachricht, Desktop- und App-Logik gleich (nur erfundene Testdaten).
import { describe, expect, it } from 'vitest'
import * as core from '../src/core/prompts/harness-display'
import * as app from '../mobile/src/lib/harness'
import { userInputWithAttachments } from '../src/core/agent'
import { directivesNote, parseDirectives } from '../src/core/prompts/directives'

const att = (name: string, content: string) => ({ path: `/p/${name}`, name, content, truncated: false, chars: content.length })
// Texte, wie sie in ALTEN Chats gespeichert sind (bis Welle 84 legte Forge sie zu erkannten Wörtern bei) - sie bleiben ausgeblendet
const ALT_STICHWORT = '[Harness] Erkannte Stichwörter: Referenzierte Dateien liegen als Anhang bei (a.h); kleine ganz, große als Umriss – lies nur fehlende Bereiche nach.'
const ALT_PLAUDEREI = '[Harness] Das ist eine Begrüßung/ein Test ohne Arbeitsauftrag. Antworte normal, kurz und freundlich auf Deutsch (z. B. was du im Projekt tun kannst). Rufe KEINE Tools auf, schreibe keinen Code und ändere nichts.'

// So baut agent.ts die Nutzer-Nachricht: Eingabe + "\n\n" + Harness-Block + Anhaenge
function agentContent(input: string, attachments = [att('a.h', 'int a;')]): string {
  return userInputWithAttachments(`${input}\n\n${ALT_STICHWORT}`, attachments)
}

const CASES: string[] = [
  agentContent('fix bitte a.h'),
  agentContent('erkläre a.h', [att('a.h', 'x\n\n[Harness] im Anhang bleibt\n```inner```'), att('b.md', '# Doku\n```js\nlet x\n```')]),
  `hallo\n\n${ALT_PLAUDEREI}`,
  'nur Text',
  '[Harness] Kontext für diesen Lauf:\nGedächtnis …',
  'Text\n\n[Anhang: x.ts] (gekürzt auf 10 Zeichen)\n```ts\nabc\n```',
  'kaputt\n\n[Anhang: ohne Zaun]',
  ''
]

describe('splitUserContent', () => {
  it('Nutzer-Text ohne Harness-Block, Anhaenge vollstaendig, Harness im Anhang bleibt drin', () => {
    const p = core.splitUserContent(CASES[1])
    expect(p.text).toBe('erkläre a.h')
    expect(p.harness[0]).toContain('[Harness] Erkannte Stichwörter')
    expect(p.attachments.map((a) => a.name)).toEqual(['a.h', 'b.md'])
    expect(p.attachments[0].body).toBe('x\n\n[Harness] im Anhang bleibt\n```inner```')
    expect(p.attachments[1].body).toBe('# Doku\n```js\nlet x\n```')
    expect(core.withoutHarness(CASES[1])).toBe(userInputWithAttachments('erkläre a.h', [att('a.h', 'x\n\n[Harness] im Anhang bleibt\n```inner```'), att('b.md', '# Doku\n```js\nlet x\n```')]))
  })
  it('Smalltalk-Hinweis, reine Harness-Nachricht, Kuerzungsvermerk, kaputtes Format', () => {
    expect(core.visibleUserText(CASES[2])).toBe('hallo')
    expect(core.isHarnessMessage({ role: 'user', content: CASES[4] })).toBe(true)
    expect(core.isHarnessMessage({ role: 'assistant', content: CASES[4] })).toBe(false)
    expect(core.splitUserContent(CASES[5]).attachments[0]).toEqual({ name: 'x.ts (gekürzt auf 10 Zeichen)', body: 'abc' })
    expect(core.splitUserContent(CASES[6]).text).toBe('kaputt')
    expect(core.visibleUserText('ich schreibe [Harness] mitten im Satz')).toBe('ich schreibe [Harness] mitten im Satz')
  })
  it('Agent-Nachricht ersetzt die lokale (keine Dublette)', () => {
    expect(core.sameUserMessage('fix bitte a.h', CASES[0])).toBe(true)
    expect(core.sameUserMessage('hallo', CASES[2])).toBe(true)
    expect(core.sameUserMessage('hallo', 'hallo du')).toBe(false)
  })
  it('lokale Hinweise bleiben sichtbar, zaehlen aber nicht als eigene Nachricht', () => {
    const n = { role: 'user', content: '[Hinweis] Prüfbefehl grün' }
    expect(core.isLocalNotice(n)).toBe(true)
    expect(core.isHarnessMessage(n)).toBe(false)
    expect(core.isNotOwnMessage(n)).toBe(true)
  })
  it.each(CASES.map((c, i) => [i, c] as [number, string]))('App (mobile/src/lib/harness.ts) arbeitet gleich: Fall %i', (_i, c) => {
    expect(app.splitUserContent(c)).toEqual(core.splitUserContent(c))
    expect(app.isHarnessMessage({ role: 'user', content: c })).toBe(core.isHarnessMessage({ role: 'user', content: c }))
    expect(app.withoutHarness(c)).toBe(core.withoutHarness(c))
  })
  it('Welle 85: der Hinweis-Block nennt nur noch, was ein Befehl ist (eigenes Stichwort, Prüfbefehl) - Wörter des Benutzers deutet Forge nicht', () => {
    expect(directivesNote(parseDirectives('refactor bitte, kurz antworten'))).toBe('')
    const eigen = [{ id: 'k1', enabled: true, pattern: 'refactor', note: 'In kleinen Schritten.' }]
    expect(directivesNote(parseDirectives('refactor bitte\nPrüfbefehl: npm test', eigen))).toBe('[Harness] Erkannte Stichwörter: Eigenes Stichwort „refactor“: In kleinen Schritten. Prüfbefehl für diesen Auftrag: npm test')
  })
})
