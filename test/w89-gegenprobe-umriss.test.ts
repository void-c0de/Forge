// Welle 89 (Fahrplan 17a), Gegenprobe: Was der Umriss nennt, muss read_file(symbol=…) auch finden - und zwar ganz.
// Alle Beispiele sind erfunden.
import { describe, it, expect } from 'vitest'
import { outlineOf } from '@core/context/outline'
import { symbolsOf } from '@core/context/repomap'
import { findSymbolRange } from '@core/context/symbol-range'

const KOTLIN = [
  'package de.beispiel',
  '',
  'fun String.laut(): String = uppercase()',
  '',
  'private fun <T> List<T>.erstes(): T {',
  '    return this[0]',
  '}',
  '',
  'class Lager {',
  '    companion object {',
  '        @JvmStatic fun neu(): Lager {',
  '            return Lager()',
  '        }',
  '    }',
  '    internal inline fun <reified T> Map<String, T>.hole(name: String): T? {',
  '        return this[name]',
  '    }',
  '}',
  '',
  'val leise = laut("x")',
  ''
]

const TSX = [
  "import { memo, forwardRef } from 'react'",
  '',
  'export const Zeile = memo(({ name, wert }: Props) => {',
  '  const x = { a: 1 }',
  '  return null',
  '})',
  '',
  'const Feld = forwardRef<HTMLInputElement, Props>(({',
  '  name,',
  '  wert',
  '}, ref) => {',
  '  return null',
  '})',
  '',
  'const waehle = ({ a }: { a: number }) => {',
  '  return a',
  '}',
  '',
  'function mitVorgabe({ a = 1 }: { a?: number } = {}) {',
  '  return a',
  '}',
  '',
  'const einzeilig = ({ a }: P) => a',
  'const danach = 1',
  'class Kurz {}',
  'const nachKurz = 2',
  ''
]

const bereich = (zeilen: string[], name: string, lang: 'c' | 'ts'): number[] => {
  const r = findSymbolRange(zeilen, name, lang)
  return r.kind === 'found' ? [r.span.start, r.span.end] : []
}

describe('w89 Gegenprobe Umriss', () => {
  it('Kotlin: Funktionen mit Empfänger und mit Annotation (@JvmStatic fun …) stehen im Umriss', () => {
    expect(symbolsOf(KOTLIN.join('\n'), 'Lager.kt').map((s) => `${s.kind} ${s.name}`)).toEqual(['function laut', 'function erstes', 'class Lager', 'function neu', 'function hole'])
  })

  it('Kotlin: read_file(symbol=…) findet auch Funktionen mit Empfänger (String.laut, List<T>.erstes)', () => {
    expect(bereich(KOTLIN, 'laut', 'c')).toEqual([3, 3])
    expect(bereich(KOTLIN, 'erstes', 'c')).toEqual([5, 7])
    expect(bereich(KOTLIN, 'neu', 'c')).toEqual([11, 13])
    expect(bereich(KOTLIN, 'Lager.hole', 'c')).toEqual([15, 17])
    // ein Aufruf mit Punkt davor ist keine Deklaration
    expect(bereich(['fun a() {', '    liste.erstes()', '    x.laut()', '}'], 'erstes', 'c')).toEqual([])
  })

  it('TypeScript: der Bereich eines memo(-Bausteins endet nicht schon an den Klammern der zerlegten Eigenschaften', () => {
    expect(bereich(TSX, 'Zeile', 'ts')).toEqual([3, 6])
    expect(bereich(TSX, 'Feld', 'ts')).toEqual([8, 13])
    expect(bereich(TSX, 'waehle', 'ts')).toEqual([15, 17])
    expect(bereich(TSX, 'mitVorgabe', 'ts')).toEqual([19, 21])
    // einzeilige Deklarationen bleiben einzeilig
    expect(bereich(TSX, 'einzeilig', 'ts')).toEqual([23, 23])
    expect(bereich(TSX, 'Kurz', 'ts')).toEqual([25, 25])
  })

  it('lange Zeilen kosten durch die neuen Muster keine spürbare Zeit', () => {
    const t0 = performance.now()
    outlineOf('x fun '.repeat(20000) + '(', 'c')
    outlineOf('@a.b ' + 'x fun '.repeat(20000) + '(', 'c')
    outlineOf('@a.b '.repeat(20000) + 'x', 'c')
    outlineOf('@a(b) '.repeat(20000) + '(', 'c')
    outlineOf('public '.repeat(20000) + 'class', 'c')
    outlineOf('fun a' + '<a, '.repeat(20000), 'c')
    outlineOf('const A = memo' + ' '.repeat(40000) + 'x', 'ts')
    expect(performance.now() - t0).toBeLessThan(1500)
  })
})
