// Welle 91, Gegenprobe: Bei niedrigem Bild (Tastatur offen) bleibt der Kopf der Etappen-Karte erreichbar.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dirname, '../src/styles/app.css'), 'utf8')
/** max-height der Liste nach der Regel in app.css: clamp(66px, 100vh - 430px, 34vh) */
const hoehe = (vh: number): number => Math.max(66, Math.min(vh - 430, vh * 0.34))

describe('Etappen-Liste in der App: Höhe richtet sich nach dem Bild', () => {
  it('die Regel steht so in app.css', () => {
    expect(css).toMatch(/\.ek-l\{[^}]*max-height:clamp\(66px,100vh - 430px,34vh\);[^}]*overflow-y:auto/)
  })
  it('hohes Bild: ein Drittel wie bisher; Tastatur offen: weniger, aber mindestens anderthalb Zeilen; die Karte bleibt unter der Kopfleiste', () => {
    expect(hoehe(844)).toBeCloseTo(287, 0)
    expect(hoehe(520)).toBe(90)
    expect(hoehe(480)).toBe(66)
    // Kopfleiste 78 + Kopf der Karte 48 + Fuß 85 + Feld 107 + untere Leiste 84 = 402 px fest; der Rest reicht für die Liste
    for (const vh of [480, 520, 640, 844]) expect(402 + hoehe(vh)).toBeLessThanOrEqual(vh)
  })
})
