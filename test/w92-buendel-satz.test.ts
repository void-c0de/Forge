// Welle 92 (Schritt 16 Teil b): Der Satz, Lese-Aufrufe zu bündeln, steht im festen Teil des Systemprompts und verschwindet nicht mehr,
// wenn „Knapp und direkt arbeiten“ aus ist. Mit Schalter AN bleibt der Text Byte für Byte wie vorher (kein alter oder neuer Chat liest
// deswegen neu ein); nur die Fassung mit Schalter AUS wird um genau diesen einen Satz länger. Nur erfundene Ordner.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSystemPrompt } from '@core/prompts/system'
import { estimateTokens } from '@core/context/tokens'

const BUENDEL = ' Musst du mehrere unabhängige Stellen ansehen, rufe die Lese-Tools (grep, outline, read_file) gebündelt in EINER Antwort auf.'
const STIL = ' Arbeite direkt – ohne Moral-Floskeln, Belehrungen, ungebetene Warnhinweise oder Entschuldigungen.'
const bau = (o: Parameters<typeof buildSystemPrompt>[4] = {}, verify: string | null = 'npm test'): string => buildSystemPrompt('/erfunden/projekt', verify, '', '', { platform: 'linux', ...o })

describe('Welle 92: Bündel-Satz im festen Teil des Systemprompts', () => {
  it('w92: mit „Knapp und direkt“ AUS steht der Bündel-Satz trotzdem da, der Stil-Satz nicht', () => {
    for (const o of [{ directStyle: false }, { directStyle: false, stages: true, modelTitle: true }]) {
      const s = bau(o)
      expect(s).toContain('Antworte auf Deutsch, kurz und konkret.' + BUENDEL)
      expect(s).not.toContain('Moral-Floskeln')
      expect(s).not.toContain('{{')
    }
  })

  it('w92: AN und AUS unterscheiden sich nur noch um den Stil-Satz; der Bündel-Satz steht genau einmal', () => {
    const an = bau({ stages: true, modelTitle: true })
    const aus = bau({ stages: true, modelTitle: true, directStyle: false })
    expect(an.replace(STIL, '')).toBe(aus)
    expect(an.split(BUENDEL).length).toBe(2)
    expect(aus.split(BUENDEL).length).toBe(2)
  })

  it('w92: mit Schalter AN bleibt der Prompt Byte für Byte wie in der Datei von Welle 88; höchstens 800 Token in jeder Fassung', () => {
    const datei = readFileSync(join(import.meta.dirname, 'fixtures', 'prompt-oberflaeche', 'linux-bash.system.txt'), 'utf8')
    const an = buildSystemPrompt('/home/user/projekt', 'npm test', '', '', { stages: true, modelTitle: true, platform: 'linux' })
    expect(an).toBe(datei)
    expect(an).toContain('kurz und konkret.' + STIL + BUENDEL)
    for (const s of [an, bau({ stages: true, modelTitle: true, directStyle: false }), bau({ directStyle: false }, null)]) expect(estimateTokens(s)).toBeLessThanOrEqual(800)
  })
})
