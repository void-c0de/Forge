// Welle 91 (Gegenprobe Schritt 24): „Letzte Prüfung (von Forge ermittelt)“ darf kein Rot melden, das es nie gab. Ein unterbrochener
// oder abgelehnter verify-Aufruf ist keine Prüfung; ist die Ausgabe schon gekürzt, sagt Forge nur, was der Rest noch hergibt.
// Nur erfundene Testdaten, kein Modell.
import { describe, expect, it } from 'vitest'
import { SUMMARY_VERIFY_LABEL, dropToolOutputs, tatsachen } from '../src/core/context/compressor'
import { AUFRUF_UNTERBROCHEN } from '../src/core/offene-aufrufe'
import type { ChatMessage, ToolCall } from '../src/core/types'

let t = 1
const user = (content: string): ChatMessage => ({ role: 'user', content, createdAt: t++ })
function runde(name: string, args: Record<string, unknown>, ausgabe: string, ok = true): ChatMessage[] {
  const call: ToolCall = { id: `c${t}`, name, arguments: args }
  return [{ role: 'assistant', content: '', toolCalls: [call], createdAt: t++ }, { role: 'tool', content: ausgabe, toolCallId: call.id, ok, createdAt: t++ }]
}
const spaeter = (): ChatMessage[] => Array.from({ length: 5 }, (_, i) => runde('grep', { pattern: `wort${i}`, path: 'src' }, `src/a.ts:${i}: wort${i}`)).flat()
const pruefung = (m: ChatMessage[]): string => tatsachen(m).split('\n').find((z) => z.startsWith(SUMMARY_VERIFY_LABEL))?.slice(SUMMARY_VERIFY_LABEL.length + 1) ?? ''

describe('Welle 91: letzte Prüfung ohne falschen Alarm', () => {
  it('ein unterbrochener oder abgelehnter verify-Aufruf ändert das letzte Ergebnis nicht', () => {
    const gruen = runde('verify', {}, 'VERIFY GRÜN: exit 0 in 800ms')
    expect(pruefung([user('Baue die Lagerliste.'), ...gruen, ...runde('verify', {}, AUFRUF_UNTERBROCHEN, false)])).toBe('grün – VERIFY GRÜN: exit 0 in 800ms')
    expect(pruefung([user('Baue die Lagerliste.'), ...gruen, ...runde('verify', {}, 'Vom Benutzer abgelehnt.', false)])).toBe('grün – VERIFY GRÜN: exit 0 in 800ms')
    // ohne ein einziges Ergebnis steht gar keine Prüfung da
    expect(pruefung([user('Baue die Lagerliste.'), ...runde('verify', {}, AUFRUF_UNTERBROCHEN, false)])).toBe('')
  })

  it('schon gekürzte Ausgabe: Zeitlimit und „kein Prüfbefehl“ werden nicht zu Rot oder Grün', () => {
    const zeit = dropToolOutputs([user('Baue die Lagerliste.'), ...runde('verify', {}, 'VERIFY ZEITLIMIT (nach 60 s) – kein Rot, Ergebnis unbekannt\nexit -1\nläuft noch', false), ...spaeter()])
    expect(zeit[2]!.content.startsWith('[Ausgabe entfernt')).toBe(true)
    expect(pruefung(zeit)).toBe('nicht grün (Ausgabe schon gekürzt)')
    const neutral = dropToolOutputs([user('Baue die Lagerliste.'), ...runde('verify', {}, 'VERIFY NEUTRAL – kein Prüfbefehl; Syntax geprüft: ok (1 Datei)'), ...spaeter()])
    expect(pruefung(neutral)).toBe('ohne Fehler (Ausgabe schon gekürzt)')
  })

  it('schon gekürztes Rot bleibt Rot, ungekürzt bleibt alles wie bisher', () => {
    const rot = [user('Baue die Lagerliste.'), ...runde('verify', {}, 'VERIFY ROT (exit 1)\nFAIL test/lager.test.ts', false), ...spaeter()]
    expect(pruefung(rot)).toBe('rot – VERIFY ROT (exit 1)')
    expect(pruefung(dropToolOutputs(rot))).toBe('rot (Ausgabe schon gekürzt)')
    expect(pruefung([user('x'), ...runde('verify', {}, 'VERIFY ZEITLIMIT (nach 60 s) – kein Rot, Ergebnis unbekannt', false)])).toBe('ohne Ergebnis – VERIFY ZEITLIMIT (nach 60 s) – kein Rot, Ergebnis unbekannt')
  })
})
