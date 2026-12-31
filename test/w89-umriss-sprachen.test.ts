// Welle 89 (Fahrplan 17a): Umriss, Repo-Karte und read_file(symbol=…) erkennen übliche Java-, C#- und Kotlin-Zeilen
// sowie in TypeScript „const Name = memo(“. Alle Beispiele sind erfunden.
import { describe, it, expect } from 'vitest'
import { outlineOf, langOf } from '@core/context/outline'
import { symbolsOf } from '@core/context/repomap'
import { findSymbolRange } from '@core/context/symbol-range'

const JAVA = [
  'package de.beispiel;',
  '',
  '@Entity public final class Lager extends Basis {',
  '    private int zahl = 0;',
  '    public void fuellen(int n) {',
  '        if (n > 0) {',
  '            zahl += n;',
  '        }',
  '    }',
  '}',
  '',
  'public interface Ablage {',
  '    void lege(String name);',
  '}',
  '',
  'public enum Farbe { ROT, BLAU }',
  ''
].join('\n')

const CSHARP = [
  'namespace Beispiel',
  '{',
  '    internal sealed class Zaehler : Basis',
  '    {',
  '        public int Wert { get; set; }',
  '        public int Plus(int n)',
  '        {',
  '            return Wert + n;',
  '        }',
  '    }',
  '',
  '    public readonly struct Punkt',
  '    {',
  '    }',
  '}',
  ''
].join('\n')

const KOTLIN = [
  'package de.beispiel',
  '',
  'fun main(args: Array<String>): Int {',
  '    val x = rechne(2)',
  '    return x',
  '}',
  '',
  'private suspend fun <T> List<T>.erstes(): T =',
  '    this[0]',
  '',
  'data class Punkt(val x: Int)',
  '',
  'abstract class Tier {',
  '    override fun toString(): String {',
  '        return "Tier"',
  '    }',
  '}',
  ''
].join('\n')

const TSX = [
  "import { memo, forwardRef } from 'react'",
  '',
  'const Karte = memo(function Karte() {',
  '  return null',
  '})',
  '',
  'const Feld = React.forwardRef<HTMLInputElement, Props>((p, ref) => {',
  '  return null',
  '})',
  '',
  'const zahl = memoriere(3)',
  ''
].join('\n')

const namen = (text: string, datei: string): string[] => symbolsOf(text, datei).map((s) => `${s.kind} ${s.name}`)

describe('w89 Umriss: Java, C#, Kotlin und memo(', () => {
  it('die sechs bisher fehlenden Zeilen der Probe werden erkannt', () => {
    const c = (z: string): boolean => outlineOf(z, 'c').length === 1
    expect(c('public class Foo {')).toBe(true)
    expect(c('public final class Bar extends Baz {')).toBe(true)
    expect(c('public interface Repo {')).toBe(true)
    expect(c('internal sealed class X : Y')).toBe(true)
    expect(c('fun main(args: Array<String>): Int {')).toBe(true)
    expect(outlineOf('const Card = memo(function Card() {', 'ts')).toHaveLength(1)
    // schon vorher erkannt, bleibt so
    expect(c('class Foo {')).toBe(true)
    expect(c('    public void run() {')).toBe(true)
    expect(c('data class P(val x: Int)')).toBe(true)
    expect(outlineOf('export const X = 1', 'ts')).toHaveLength(1)
  })

  it('Java: Klasse mit Annotation und Modifizierern, Schnittstelle, Aufzählung, Methode', () => {
    expect(langOf('app/Lager.java')).toBe('c')
    expect(outlineOf(JAVA, 'c')).toEqual([
      '003| @Entity public final class Lager extends Basis {',
      '005|     public void fuellen(int n) {',
      '012| public interface Ablage {',
      '016| public enum Farbe { ROT, BLAU }'
    ])
    expect(namen(JAVA, 'app/Lager.java')).toEqual(['class Lager', 'function fuellen', 'interface Ablage', 'enum Farbe'])
  })

  it('C#: Klasse und Struktur mit Modifizierern', () => {
    const o = outlineOf(CSHARP, 'c').join('\n')
    expect(o).toContain('003|     internal sealed class Zaehler : Basis')
    expect(o).toContain('006|         public int Plus(int n)')
    expect(o).toContain('012|     public readonly struct Punkt')
    expect(namen(CSHARP, 'Zaehler.cs')).toEqual(expect.arrayContaining(['class Zaehler', 'function Plus', 'struct Punkt']))
  })

  it('Kotlin: fun mit Modifizierern, Typ-Parametern, Empfänger und „=“ am Zeilenende', () => {
    expect(outlineOf(KOTLIN, 'c')).toEqual([
      '003| fun main(args: Array<String>): Int {',
      '008| private suspend fun <T> List<T>.erstes(): T =',
      '011| data class Punkt(val x: Int)',
      '013| abstract class Tier {',
      '014|     override fun toString(): String {'
    ])
    expect(namen(KOTLIN, 'Haupt.kt')).toEqual(['function main', 'function erstes', 'class Punkt', 'class Tier', 'function toString'])
  })

  it('TypeScript: const Name = memo( und forwardRef(, aber kein beliebiger Aufruf', () => {
    expect(outlineOf(TSX, 'ts')).toEqual([
      '003| const Karte = memo(function Karte() {',
      '007| const Feld = React.forwardRef<HTMLInputElement, Props>((p, ref) => {'
    ])
    expect(symbolsOf(TSX, 'Karte.tsx').map((s) => s.name)).toEqual(['Karte', 'Feld'])
  })

  it('keine falschen Zeilen: Anweisungen, Zuweisungen und Kommentare bleiben draußen', () => {
    const nein = [
      '    return funktion(x);',
      '    int fun = 3;',
      '    // public class Auskommentiert {',
      '    zahl = public_class + 1;',
      '    val klasse = "public class Foo {"',
      '    funktion(a, b)',
      '    friend class Helfer;'
    ]
    for (const z of nein) expect(outlineOf(z, 'c'), z).toEqual([])
  })

  it('read_file(symbol=…): Bereich von Klassen mit Modifizierern und von Kotlin-Funktionen', () => {
    const bereich = (text: string, name: string, lang: 'c' | 'ts'): number[] => {
      const r = findSymbolRange(text.split('\n'), name, lang)
      return r.kind === 'found' ? [r.span.start, r.span.end] : []
    }
    expect(bereich(JAVA, 'Lager', 'c')).toEqual([3, 10])
    expect(bereich(JAVA, 'Ablage', 'c')).toEqual([12, 14])
    expect(bereich(JAVA, 'Lager.fuellen', 'c')).toEqual([5, 9])
    expect(bereich(CSHARP, 'Zaehler', 'c')).toEqual([3, 10])
    expect(bereich(KOTLIN, 'main', 'c')).toEqual([3, 6])
    expect(bereich(KOTLIN, 'Tier', 'c')).toEqual([13, 17])
    expect(bereich(TSX, 'Karte', 'ts')).toEqual([3, 5])
  })
})
