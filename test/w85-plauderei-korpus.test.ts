// Welle 85 – Messlatte für die Plauder-Erkennung. Sie entscheidet nach dem Umbau nur noch, ob ein Chat-Titel entsteht, und darf sich dabei
// für keinen Satz anders verhalten als vorher. Fester Korpus erfundener Sätze mit den Ergebnissen von Welle 84; wer isSmallTalk verschiebt,
// ändert hier nur den Import.
import { describe, expect, it } from 'vitest'
import { isSmallTalk } from '../src/core/title-plauderei'

const KORPUS: [string, boolean][] = [
  ["hallo", true],
  ["Hallo!", true],
  ["hi", true],
  ["hey na", true],
  ["hallo, na wie gehts", true],
  ["guten Morgen", true],
  ["moin moin", true],
  ["test", true],
  ["Test 123", true],
  ["danke", true],
  ["Passt, danke", false],
  ["danke dir, super", true],
  ["cool", true],
  ["cool, und jetzt?", true],
  ["ok", false],
  ["okay passt", false],
  ["ja", false],
  ["nein", false],
  ["super, läuft", false],
  ["wie gehts dir?", true],
  ["na, alles klar?", true],
  ["gute Nacht", true],
  ["bis später", true],
  ["👍", true],
  [":)", true],
  ["wer bist du?", true],
  ["was kannst du?", true],
  ["lol", true],
  ["hm", false],
  ["Hallo, bau mir bitte eine Webseite", false],
  ["danke, und jetzt mach den Knopf rot", false],
  ["Mein Fahrrad quietscht, wie stelle ich vorne die Bremse ein?", false],
  ["Ich will mir lieber ein neues Fahrrad kaufen, was taugt unter 800 Euro?", false],
  ["Das passt safe so, mach nur den Knopf noch rot", false],
  ["Lieber hell oder dunkel?", false],
  ["weiter", false],
  ["mach weiter", false],
  ["Erzähl mir einen Witz", false],
  ["Was steht in liste.txt?", false],
  ["hallo `code`", false],
  ["schau mal https://example.org", false],
  ["hi #Vulkan", false],
  ["Ist mir zu bunt, nimm Grau", false],
  ["Merk dir: Preise immer mit Komma schreiben", false],
  ["Leg mir einen Ordner für Rechnungen an.", false],
  ["wie spät ist es?", false],
  ["alles gut bei dir heute so?", false],
  ["thx", true],
  ["thanks a lot", true],
  ["good morning", true]
]

describe('Welle 85: Plauder-Korpus (Stand Welle 84)', () => {
  it.each(KORPUS)('%s → %s', (satz, plauderei) => {
    expect(isSmallTalk(satz)).toBe(plauderei)
  })
  it('der Korpus enthält beide Fälle in nennenswerter Zahl', () => {
    expect(KORPUS.filter(([, p]) => p).length).toBeGreaterThanOrEqual(20)
    expect(KORPUS.filter(([, p]) => !p).length).toBeGreaterThanOrEqual(20)
  })
})
