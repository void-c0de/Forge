// Welle 68/75: Die Befehlsliste der App kommt aus derselben Quelle wie am PC. Was ein Befehl am Handy tut: mobile/test/w75-befehle.test.tsx.
import { describe, it, expect } from 'vitest'
import { SLASH_COMMANDS } from '../src/core/types'
import { anzeigeName } from '../src/renderer/src/lib/commands'
import { filterMobileCommands, NUR_PC, slashQueryOf } from '../mobile/src/lib/slash-commands'

describe('Befehlsliste der App ("/")', () => {
  it('zeigt alle Befehle des PCs mit denselben Namen und Beschreibungen, außer denen, die nur am PC gehen', () => {
    expect([...NUR_PC].sort()).toEqual(['export', 'init', 'lernen', 'vorlage'])
    expect(filterMobileCommands('').map((c) => [c.name, c.zeigen, c.desc])).toEqual(SLASH_COMMANDS.filter((c) => !NUR_PC.has(c.name)).map((c) => [c.name, anzeigeName(c), c.description]))
  })
  it('interne Namen stehen nirgends: „/prüfen“ und „/stichwörter“', () => {
    const l = filterMobileCommands('').map((c) => c.zeigen)
    expect(l).toContain('prüfen'); expect(l).toContain('stichwörter')
    expect(l.join(' ')).not.toMatch(/verify|stichwoerter/)
  })
  it('nur wo wirklich noch Text dazugehört, füllt das Antippen das Feld', () => {
    expect(filterMobileCommands('').filter((c) => c.arg).map((c) => c.name)).toEqual(['plan', 'bg'])
  })
  it('Suche filtert wie am PC (Anfang des Namens oder eines anderen Worts dafür); "/befehl x" schließt das Menü', () => {
    expect(filterMobileCommands('mo').map((c) => c.name)).toEqual(['modell'])
    expect(filterMobileCommands('prü').map((c) => c.name)).toEqual(['verify'])
    expect(filterMobileCommands('hinter').map((c) => c.name)).toEqual(['bg'])
    expect(slashQueryOf('/')).toBe('')
    expect(slashQueryOf('hallo')).toBe(null)
    expect(slashQueryOf('/plan irgendetwas')).toBe(null)
  })
})
