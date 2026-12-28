// Welle 75: Hinweise wie „Einstellungen → System“ nennen nur Seiten, die es gibt (nach dem Umbau zeigten einige ins Leere).
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dateien = (d: string): string[] => readdirSync(join(root, d), { withFileTypes: true, recursive: true })
  .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)).map((e) => join(e.parentPath, e.name))
const felder = readFileSync(join(root, 'src/renderer/src/components/einstellungen/felder.ts'), 'utf8')
const seiten = [...felder.matchAll(/^ {4}id: '[a-z]+', titel: '([^']+)'/gm)].map((m) => m[1]!)
/** Zeile ohne Kommentar */
const sichtbar = (z: string): string => (/^\s*(\/\/|\*|\/\*)/.test(z) ? '' : z.replace(/\s\/\/\s.*$/, ''))

describe('Hinweise auf die Einstellungen', () => {
  it('jede genannte Seite gibt es (Windows- und Android-Einstellungen ausgenommen)', () => {
    expect(seiten).toEqual(['Allgemein', 'Modell', 'Verhalten', 'Aussehen', 'Wissen & Werkzeuge', 'System'])
    const falsch: string[] = []
    for (const f of [...dateien('src'), ...dateien('mobile/src')]) {
      readFileSync(f, 'utf8').split('\n').forEach((z, i) => {
        for (const m of sichtbar(z).matchAll(/Einstellungen(?: →|,) ?([A-ZÄÖÜ][^"'`<>{}]*)/g)) {
          const rest = m[1]!
          if (/^Apps → Forge/.test(rest)) continue // Android
          if (/Einstellungen, /.test(m[0]) && !/^(Handy|Updates|System)/.test(rest)) continue // Aufzaehlung im Satz
          if (!seiten.some((s) => rest.startsWith(s))) falsch.push(`${f.slice(root.length + 1)}:${i + 1} ${m[0].slice(0, 80)}`)
        }
      })
    }
    expect(falsch).toEqual([])
  })
})
