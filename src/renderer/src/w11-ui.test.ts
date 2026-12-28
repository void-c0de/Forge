// Welle 11 (Agent UI-C): Stichwort "lernen", Befehl /lernen. Reine Funktionen, ohne DOM.
import { describe, it, expect } from 'vitest'
import { parseDirectives, directivesNote, directiveSpans } from '../../core/prompts/directives'
import { argHint, parseSlashCommand, filterCommands, completeCommand, COMMANDS_WITH_ARG } from './lib/commands'

const none = { found: [], missing: [], skipped: [] }

describe('Welle 11 Stichwort lernen', () => {
  it.each(['lerne aus erkenntnisse.md', 'Lerne aus `notizen.txt` bitte', 'merke dir alles aus daten.json', 'merk dir aus x.md die Regeln', 'lies notizen.md und merke das'])('erkennt: %s', (t) => {
    const d = parseDirectives(t)
    expect(d.learn).toBe(true)
    expect(d.labels).toContain('lernen')
  })
  it('normale Saetze loesen nichts aus', () => {
    expect(parseDirectives('lies main.cpp und fixe den Fehler').learn).toBeUndefined()
    expect(parseDirectives('ich lerne gerade C++').learn).toBeUndefined()
  })
  it('Datei wird als Referenz erkannt und im Hinweis genannt', () => {
    const d = parseDirectives('lerne aus erkenntnisse.md')
    expect(d.fileRefs).toEqual(['erkenntnisse.md'])
    expect(directivesNote(d, { found: ['erkenntnisse.md'], missing: [], skipped: [] })).toContain('Nutze learn_from_file für erkenntnisse.md')
    expect(directivesNote(d, { found: [], missing: ['erkenntnisse.md'], skipped: [] })).toContain('learn_from_file für erkenntnisse.md')
  })
  it('ohne Datei: allgemeiner Hinweis, Hervorhebung vorhanden', () => {
    const d = parseDirectives('lerne aus den Dateien')
    expect(directivesNote(d, none)).toContain('learn_from_file')
    expect(directiveSpans('lerne aus x.md').some((s) => s.kind === 'keyword')).toBe(true)
  })
})

describe('Welle 11 Befehl /lernen', () => {
  it('Alias, Argument und Hinweis', () => {
    expect(parseSlashCommand('/learn a.md')).toEqual({ name: 'lernen', arg: 'a.md', known: true })
    expect(argHint('lernen')).toBe('<datei oder ordner>')
    expect(COMMANDS_WITH_ARG).toContain('lernen')
    expect(filterCommands('ler').map((c) => c.name)).toContain('lernen')
    expect(completeCommand(filterCommands('lernen')[0])).toBe('/lernen ')
  })
})
