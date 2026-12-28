// Welle 74: Holo, Aurora, Glanz und 3D-Graph sind weg - am PC und in der App (docs/design/DESIGN.md, "Keine Dekoration").
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Welle 74: kein Schmuck mehr, weder am PC noch in der App', () => {
  it('Holo, Aurora, Funken, Glanz und Titel-Wischer sind aus der Oberfläche verschwunden', () => {
    const base = 'src/renderer/src'
    for (const f of ['lib/holo.ts', 'lib/aurora.ts', 'lib/ember.ts', 'lib/shine.ts', 'lib/titlereveal.ts', 'lib/motionfx.ts', 'lib/gsapfx.ts', 'components/HoloLogo.tsx', 'components/Aurora.tsx', 'components/TitleReveal.tsx', 'styles/holo.css']) {
      expect(existsSync(`${base}/${f}`), f).toBe(false)
    }
    for (const f of ['lib/holo.ts', 'lib/aurora.ts', 'lib/shine.ts', 'lib/anim.ts', 'components/HoloLogo.tsx', 'components/HoloSeal.tsx', 'components/Aurora.tsx', 'screens/Galaxy.tsx', 'three/graph.ts', 'styles/holo.css']) expect(existsSync(`mobile/src/${f}`), f).toBe(false)
    expect(readFileSync('mobile/package.json', 'utf8')).not.toContain('"three"')
  })
})
