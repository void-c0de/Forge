import { describe, expect, it } from 'vitest'
import { isSmallTalk } from '../src/core/prompts/directives'

describe('isSmallTalk', () => {
  it('erkennt Begruessung/Test', () => {
    for (const t of ['hallo', 'Hallo!', 'test', 'Test', 'hi', 'moin', 'danke', 'guten morgen', 'wer bist du?', 'was kannst du', 'ping']) expect(isSmallTalk(t), t).toBe(true)
  })
  it('laesst Auftraege und Bestaetigungen durch', () => {
    for (const t of ['fix main.cpp', 'ja', 'mach weiter', 'baue einen Dunkelmodus ein', 'teste ob der Build geht', 'lies README.md', 'Erstelle eine Funktion add(a, b)', 'weiter']) expect(isSmallTalk(t), t).toBe(false)
  })
})
