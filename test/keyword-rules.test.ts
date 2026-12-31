// Welle 85: Forge deutet keine Wörter mehr - die große Tabelle eingebauter Wortregeln (samt Fehlalarm- und Wissensfragen-Tests) ist mit ihrem
// Gegenstand entfallen. Geblieben sind der Plauder-Merker (nur für den Chat-Titel, src/core/title-plauderei.ts) und die eigenen Stichwörter des
// Benutzers. Nur erfundene Testsätze.
import { describe, expect, it } from 'vitest'
import { RULES, matchRules, parseDirectives, directiveSpans, compileCustomRules, customPatternToRegex } from '../src/core/prompts/directive-patterns'
import { isSmallTalk, editDistance } from '../src/core/title-plauderei'
import { directivesNote } from '../src/core/prompts/directives'
import type { CustomKeywordRule } from '../src/core/types'

describe('Eingebaute Befehle', () => {
  it('nur noch der Prüfbefehl; jede Regel hat id, Chip, Hilfetext und ein Beispiel, das sie auslöst', () => {
    expect(RULES.map((r) => r.id)).toEqual(['verifyCommand'])
    for (const r of RULES) {
      expect(r.label && r.help && r.examples.length).toBeTruthy()
      for (const e of r.examples) expect(matchRules(e).map((h) => h.rule.id), e).toEqual([r.id])
    }
  })
  it('Sätze, die früher eine Absicht oder Sperre auslösten, lösen nichts aus', () => {
    for (const t of ['fixe den Login', 'nur lesen bitte', 'ohne Prüfung', 'denk gründlich nach', 'was ist ein Mutex?', 'stopp', 'ja, mach', 'antworte auf Englisch', 'merke dir das', 'recherchiere das', 'prüf das unabhängig', 'in Etappen', 'lies alles']) {
      expect(matchRules(t), t).toEqual([])
      expect(parseDirectives(t), t).toEqual({ labels: [] })
      expect(directiveSpans(t), t).toEqual([])
    }
  })
  it('Hervorhebung des Prüfbefehls', () => {
    const v = 'Bau das um.\nPrüfbefehl: npm test'
    expect(directiveSpans(v).map((s) => v.slice(s.start, s.end))).toEqual(['Prüfbefehl: npm test'])
  })
})

describe('Plauder-Merker (nur noch für den Chat-Titel)', () => {
  const YES = ['hallo', 'Hallo!', 'hallooo', 'hi', 'hey forge', 'moin moin', 'servus zusammen', 'guten Morgen!', 'gute nacht', 'na du?', 'yo', 'huhu',
    'danke', 'danke dir!', 'vielen Dank', 'dankeschön', 'thx', 'thanks a lot', 'merci', 'super, danke', 'top danke', 'perfekt, danke dir',
    'das hat geholfen super, danke dir', 'hat geklappt, danke', 'gut gemacht', 'cool', 'nice', 'lol', 'haha',
    'test', 'Test', 'test test', 'testing 123', 'ich teste gerade', 'Ich teste gerade ob du antwortest', 'nur ein test', 'ping', 'bist du da?', 'hörst du mich?',
    'wie gehts?', 'wie geht es dir?', 'was geht ab', 'alles klar?', 'wer bist du', 'was kannst du', 'was kannst du alles machen?', 'who are you', 'how are you',
    'dnake', 'hallp', 'thnaks', 'tschüss', 'bis später', '👍', ':)']
  const NO = ['ja', 'ok', 'weiter', 'mach weiter', 'fix main.cpp', 'baue einen Dunkelmodus ein', 'teste ob der Build geht', 'teste die Funktion add',
    'ich teste gerade die neue Funktion', 'lies README.md', 'Erstelle eine Funktion add(a, b)', 'hallo, fix bitte den Login', 'danke, jetzt noch Tests schreiben',
    'test.ts anpassen', '`test`', 'hallo\nzweite Zeile', 'Dark Mode', 'warum ist der Build rot?', 'was ist ein Mutex?', 'super, jetzt baue X ein', 'hallo #Doku',
    'danke! Außerdem noch eine Sache: kannst du die Hinweise unsichtbar machen und die Erkennung ausbauen, damit es besser funktioniert?',
    // "testen" ist meist ein Auftrag (Tests laufen lassen) - Smalltalk wuerde Werkzeuge sperren
    'nochmal testen', 'jetzt testen', 'teste nochmal', 'kurz testen', 'testen', 'tests', 'testlauf']
  it.each(YES)('Smalltalk: „%s“', (t) => expect(isSmallTalk(t)).toBe(true))
  it.each(NO)('kein Smalltalk: „%s“', (t) => expect(isSmallTalk(t)).toBe(false))
})

describe('Tippfehler-Abstand des Plauder-Merkers', () => {
  it('Tippfehler-Abstand', () => {
    expect(editDistance('dnake', 'danke')).toBe(1)
    expect(editDistance('hallo', 'hello')).toBe(1)
    expect(editDistance('fix', 'fox')).toBe(1)
  })
})

describe('Eigene Stichwoerter', () => {
  const rules: CustomKeywordRule[] = [
    { id: 'k1', enabled: true, pattern: 'release*', note: 'Erhöhe die Version in package.json.', label: 'Release', effect: 'none' },
    { id: 'k2', enabled: true, pattern: 'nur gucken', note: 'Nur anschauen.', effect: 'readOnly' },
    { id: 'k3', enabled: true, pattern: '^sql:', regex: true, note: 'Antworte nur mit SQL.', effect: 'noTools' },
    { id: 'k4', enabled: false, pattern: 'aus', note: 'nie', effect: 'none' },
    { id: 'k5', enabled: true, pattern: '([', regex: true, note: 'kaputt', effect: 'none' }
  ]
  it('einfacher Text mit *, Wortgrenzen, Gross/Klein egal', () => {
    expect(customPatternToRegex('release*', false).test('mach ein Release-Build')).toBe(true)
    expect(customPatternToRegex('nur gucken', false).test('Nur   Gucken bitte')).toBe(true)
    expect(customPatternToRegex('test', false).test('ich teste')).toBe(false)
    expect(customPatternToRegex('a*b', false).test('a und b')).toBe(true)
  })
  it('Regeln wirken: Chip, Hinweis, Wirkung; aus/kaputt ignoriert', () => {
    const d = parseDirectives('Release vorbereiten, nur gucken', rules)
    expect(d.labels).toEqual(expect.arrayContaining(['Release', 'nur gucken']))
    expect(d.readOnly).toBe(true)
    const note = directivesNote(d)
    expect(note).toContain('Eigenes Stichwort „Release“: Erhöhe die Version in package.json.')
    expect(parseDirectives('SQL: alle Nutzer', rules).noTools).toBe(true)
    expect(parseDirectives('aus', rules).labels).not.toContain('aus')
    const compiled = compileCustomRules(rules)
    expect(compiled.find((c) => c.rule.id === 'k5')?.re).toBeNull()
    expect(compiled.find((c) => c.rule.id === 'k5')?.error).toBeTruthy()
    expect(compiled.some((c) => c.rule.id === 'k4')).toBe(false)
  })
  it('Hervorhebung zeigt eigene Stichwoerter', () => {
    const t = 'bitte Release bauen'
    expect(directiveSpans(t, rules).map((s) => t.slice(s.start, s.end))).toContain('Release')
  })
})
