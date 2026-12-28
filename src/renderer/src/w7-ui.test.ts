// Welle 7 (Agent UI-A): reine Funktionen des Eingabefelds - /-Befehle (Parser, Filter, Vervollstaendigung), @datei-Erkennung,
// Pfad-Zusammenbau, letzte eigene Nachricht, Ausgabe-Kuerzung. Ohne DOM.
import { describe, it, expect } from 'vitest'
import {
  parseSlashCommand, resolveCommand, filterCommands, slashQuery, completeCommand, argHint, COMMANDS_WITH_ARG,
  mentionAt, applyMention, extractMentions, joinCwd, lastOwnMessage, trimOutput
} from './lib/commands'
import { SLASH_COMMANDS } from '../../core/types'
import type { ChatMessage } from '../../preload/api'

describe('Welle 7 UI: /-Befehle', () => {
  it('parseSlashCommand: "/modell  x" -> { name: modell, arg: x }', () => {
    expect(parseSlashCommand('/modell  x')).toEqual({ name: 'modell', arg: 'x', known: true })
  })

  it('parseSlashCommand: Alias wird auf den deutschen Namen abgebildet, Gross-/Kleinschreibung egal', () => {
    expect(parseSlashCommand('/model Qwen')).toEqual({ name: 'modell', arg: 'Qwen', known: true })
    expect(parseSlashCommand('/NEU')).toEqual({ name: 'neu', arg: '', known: true })
    expect(parseSlashCommand('/compact')).toEqual({ name: 'komprimieren', arg: '', known: true })
    expect(parseSlashCommand('/pruefen')).toEqual({ name: 'verify', arg: '', known: true })
  })

  it('parseSlashCommand: Rest der Zeile bleibt als Aufgabe erhalten (mehrzeilig, Leerraum getrimmt)', () => {
    expect(parseSlashCommand('/plan   Baue add()\nmit Test  ')).toEqual({ name: 'plan', arg: 'Baue add()\nmit Test', known: true })
  })

  it('parseSlashCommand: unbekannt -> known false, normale Nachricht -> null', () => {
    expect(parseSlashCommand('/foo bar')).toEqual({ name: 'foo', arg: 'bar', known: false })
    expect(parseSlashCommand('Hallo /neu')).toBeNull()
    expect(parseSlashCommand('')).toBeNull()
  })

  it('resolveCommand findet Name und Alias', () => {
    expect(resolveCommand('export')?.name).toBe('export')
    expect(resolveCommand('new')?.name).toBe('neu')
    expect(resolveCommand('gibtsnicht')).toBeUndefined()
  })

  it('filterCommands: leer = alle, Praefix auf Name vor Alias, nichts passt = leer', () => {
    expect(filterCommands('')).toHaveLength(SLASH_COMMANDS.length)
    expect(filterCommands('mo').map((c) => c.name)).toEqual(['modell'])
    expect(filterCommands('ne').map((c) => c.name)).toEqual(['neu'])
    expect(filterCommands('comp').map((c) => c.name)).toEqual(['komprimieren']) // nur ueber Alias "compact"
    expect(filterCommands('p').map((c) => c.name)).toEqual(['plan', 'verify']) // "plan" per Name, "verify" per Alias "pruefen"
    expect(filterCommands('zzz')).toEqual([])
  })

  it('slashQuery: nur solange der Befehlsname getippt wird', () => {
    expect(slashQuery('/')).toBe('')
    expect(slashQuery('/mo')).toBe('mo')
    expect(slashQuery('/modell ')).toBeNull()
    expect(slashQuery('/modell x')).toBeNull()
    expect(slashQuery('hallo')).toBeNull()
    expect(slashQuery(' /neu')).toBeNull()
  })

  it('completeCommand: Befehle mit Argument bekommen ein Leerzeichen, andere nicht', () => {
    expect(completeCommand(resolveCommand('modell')!)).toBe('/modell ')
    expect(completeCommand(resolveCommand('neu')!)).toBe('/neu')
    for (const n of COMMANDS_WITH_ARG) expect(argHint(n)).not.toBe('')
    expect(argHint('neu')).toBe('')
  })

  it('jeder Vertragsbefehl hat eine deutsche Beschreibung', () => {
    for (const c of SLASH_COMMANDS) expect(c.description.length).toBeGreaterThan(5)
  })
})

describe('Welle 7 UI: @datei', () => {
  it('mentionAt erkennt @ am Anfang und nach Leerzeichen, mit Suchtext', () => {
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' })
    expect(mentionAt('@src/ma', 7)).toEqual({ start: 0, query: 'src/ma' })
    expect(mentionAt('Lies @READ bitte', 10)).toEqual({ start: 5, query: 'READ' })
  })

  it('mentionAt: E-Mail, Leerzeichen nach @ oder Schreibmarke woanders -> null', () => {
    expect(mentionAt('mail@host.de', 12)).toBeNull()
    expect(mentionAt('@src/x.ts fertig', 16)).toBeNull()
    expect(mentionAt('Hallo Welt', 5)).toBeNull()
    expect(mentionAt('@a @b', 2)).toEqual({ start: 0, query: 'a' }) // Schreibmarke hinter dem ersten Token
  })

  it('applyMention ersetzt das angefangene Token: Datei + Leerzeichen, Ordner mit "/" ohne Leerzeichen', () => {
    const m = mentionAt('Lies @REA und sag', 9)!
    expect(applyMention('Lies @REA und sag', m, 9, 'README.md', false)).toEqual({ text: 'Lies @README.md und sag', caret: 15 })
    expect(applyMention('@REA', { start: 0, query: 'REA' }, 4, 'README.md', false)).toEqual({ text: '@README.md ', caret: 11 })
    expect(applyMention('@sr', { start: 0, query: 'sr' }, 3, 'src', true)).toEqual({ text: '@src/', caret: 5 })
    expect(applyMention('@sr', { start: 0, query: 'sr' }, 3, 'src/', true).text).toBe('@src/')
  })

  it('extractMentions: alle @pfad-Token, ohne Doppelte, Satzzeichen am Ende weg', () => {
    expect(extractMentions('Prüfe @src/a.ts und @src/a.ts, dann @README.md.')).toEqual(['src/a.ts', 'README.md'])
    expect(extractMentions('mail@host.de ohne Token')).toEqual([])
    expect(extractMentions('')).toEqual([])
  })

  it('joinCwd: Trennzeichen folgt dem Projektordner, absolute Pfade bleiben', () => {
    expect(joinCwd('C:\\Projekte\\demo', 'src/a.ts')).toBe('C:\\Projekte\\demo\\src\\a.ts')
    expect(joinCwd('C:\\Projekte\\demo\\', './src/a.ts')).toBe('C:\\Projekte\\demo\\src\\a.ts')
    expect(joinCwd('/home/u/demo', 'src/a.ts')).toBe('/home/u/demo/src/a.ts')
    expect(joinCwd('/home/u/demo', '/etc/x')).toBe('/etc/x')
    expect(joinCwd('C:\\p', 'D:\\x\\y.ts')).toBe('D:\\x\\y.ts')
  })
})

describe('Welle 7 UI: Pfeil hoch + Kuerzung', () => {
  const msgs: ChatMessage[] = [
    { role: 'user', content: 'erste Aufgabe', createdAt: 1 },
    { role: 'assistant', content: 'ok', createdAt: 2 },
    { role: 'user', content: '[Harness] Abschluss nicht akzeptiert', createdAt: 3 },
    { role: 'tool', content: 'x', toolCallId: 'c1', createdAt: 4 }
  ]

  it('lastOwnMessage ueberspringt Harness/Tool/Assistent', () => {
    expect(lastOwnMessage(msgs)).toBe('erste Aufgabe')
    expect(lastOwnMessage([])).toBeNull()
    expect(lastOwnMessage([{ role: 'user', content: '[Zusammenfassung des bisherigen Verlaufs] …', createdAt: 1 }])).toBeNull()
  })

  it('lastOwnMessage entfernt angehaengte [Anhang:]-Bloecke', () => {
    const m: ChatMessage[] = [{ role: 'user', content: 'Doku schreiben\n\n[Anhang: api.h]\n```c\nint f();\n```', attachments: ['api.h'], createdAt: 1 }]
    expect(lastOwnMessage(m)).toBe('Doku schreiben')
  })

  it('trimOutput: kurze Ausgabe unveraendert, lange auf die letzten Zeilen gekuerzt', () => {
    expect(trimOutput('ok\n')).toBe('ok')
    const long = Array.from({ length: 50 }, (_, i) => `Zeile ${i + 1}`).join('\n')
    const t = trimOutput(long, 5)
    expect(t.startsWith('… (gekürzt)\n')).toBe(true)
    expect(t.endsWith('Zeile 50')).toBe(true)
    expect(t.split('\n')).toHaveLength(6)
    expect(trimOutput('a'.repeat(100), 30, 10)).toBe(`… (gekürzt)\n${'a'.repeat(10)}`)
  })
})

describe('Welle 8 UI: /denken', () => {
  it('parseSlashCommand + Alias + argHint + Argument-Befehl', () => {
    expect(parseSlashCommand('/denken aus')).toEqual({ name: 'denken', arg: 'aus', known: true })
    expect(parseSlashCommand('/think auto')).toEqual({ name: 'denken', arg: 'auto', known: true })
    expect(argHint('denken')).toBe('adaptiv | aus | auto')
    expect(COMMANDS_WITH_ARG).toContain('denken')
  })
})
