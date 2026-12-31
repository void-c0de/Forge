// Welle 91 (Gegenprobe Schritt 24): Unter „Frühere Nachrichten des Benutzers (wörtlich)“ steht nur, was der Benutzer geschrieben hat.
// Der Fix-Auftrag des Prüfers ist ein Text von Forge (Rolle user, ohne [Harness]) – er gehört nicht dorthin und darf die Worte des
// Benutzers nicht aus dem Platz von 6.000 Zeichen drängen. Nur erfundene Testdaten, kein Modell.
import { describe, expect, it } from 'vitest'
import { SUMMARY_USER_LABEL, tatsachen } from '../src/core/context/compressor'
import { collapseFixRuns } from '../src/core/agent'
import { PRUEFER_FIX_PREFIX, type ChatMessage } from '../src/core/types'
import { isPrueferMessage } from '../src/main/pruefer-flow'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

let t = 1
const user = (content: string, mehr: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content, createdAt: t++, ...mehr })
const antwort = (content: string, mehr: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'assistant', content, createdAt: t++, ...mehr })
const FIX = `${PRUEFER_FIX_PREFIX} (Schiedsrichter-Urteil: Code falsch).\n${'Befund: erfundene Zeile ohne Bedeutung. '.repeat(60)}`

describe('Welle 91: Text von Forge steht nicht unter den Worten des Benutzers', () => {
  it('der Fix-Auftrag des Prüfers fehlt in der Liste und verdrängt nichts', () => {
    const m: ChatMessage[] = [user('Baue eine Lagerliste, aber ohne Datenbank.'), antwort('## Fertig'), user('Die Mengen bitte immer als ganze Zahl.'), antwort('## Fertig')]
    // vier Fix-Läufe, so wie spätere Läufe sie sehen (collapseFixRuns: Auftrag + Ergebnis, ohne Merkmal)
    for (let i = 0; i < 4; i++) m.push(...collapseFixRuns([user(FIX, { fixRun: `fix${i}` }), antwort('## Fertig\n- behoben', { fixRun: `fix${i}` })]))
    const text = tatsachen(m, 'Nimm nur Grau und Blau.')
    expect(text).toContain('» Baue eine Lagerliste, aber ohne Datenbank.')
    expect(text).toContain('» Die Mengen bitte immer als ganze Zahl.')
    expect(text).not.toContain('Blind-Tester')
    expect(text).not.toContain('ohne Platz')
    // auch im Fix-Lauf selbst (Merkmal fixRun an der Nachricht)
    expect(tatsachen([user('Ein echter Satz.'), user('Irgendein Auftrag von Forge.', { fixRun: 'fix9' })])).toBe(`${SUMMARY_USER_LABEL}\n» Ein echter Satz.`)
  })

  it('dieselbe Kennung wie beim Prüfer und im Text des Fix-Auftrags', () => {
    expect(isPrueferMessage(`  ${FIX}`)).toBe(true)
    expect(readFileSync(join(__dirname, '..', 'src', 'core', 'verify', 'referee.ts'), 'utf8')).toContain(`'${PRUEFER_FIX_PREFIX} (`)
  })
})
