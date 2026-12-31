// Welle 91 (Gegenprobe): Befehls-Ausgabe unter Windows - Zeilen, bei denen die Wahl zwischen der Kodierung von cmd (OEM 850)
// und Windows-1252 falsch ausging. Reine Funktion mit Bytes (hex), läuft überall. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { dekodiere } from '../src/core/tools/ausgabe-kodierung'

const DE = { oem: 850, ansi: 1252 }
// [Kodierung der Bytes, was es ist, erwarteter Text, Bytes]
const FAELLE: [number, string, string, string][] = [
  [850, "„tree“ mit Umlaut im Ordnernamen", "├───src\n│   └───lib\n└───Bücher", 'c3c4c4c47372630ab3202020c0c4c4c46c69620ac0c4c4c4428163686572'],
  [850, "„tree“ mit GROSS geschriebenen Ordnern", "├───SRC\n│   └───README\n└───DOCS", 'c3c4c4c45352430ab3202020c0c4c4c4524541444d450ac0c4c4c4444f4353'],
  [850, "Doppelrahmen um ein Wort", "╔══════╗\n║ Fertig ║\n╚══════╝", 'c9cdcdcdcdcdcdbb0aba2046657274696720ba0ac8cdcdcdcdcdcdbc'],
  [850, "Gradzeichen und Plusminus von cmd", "Temperatur: 20°C ± 2", '54656d706572617475723a203230f84320f12032'],
  [850, "Tabelle mit Strichen", "│ Name │ Größe │", 'b3204e616d6520b320477294e16520b3'],
  [850, "Meldung von cmd", "Möchten Sie den Vorgang fortsetzen (J/N)?", '4d94636874656e205369652064656e20566f7267616e6720666f72747365747a656e20284a2f4e293f'],
  [1252, "deutsche Anführungszeichen eines Windows-Programms", "Fehler: Datei „größe.txt“ nicht gefunden", '4665686c65723a20446174656920846772f6df652e74787493206e6963687420676566756e64656e'],
  [1252, "Gradzeichen und Plusminus eines Windows-Programms", "Temperatur: 20°C ± 2", '54656d706572617475723a203230b04320b12032'],
  [1252, "Apostroph und Gedankenstrich", "it’s done – l’été", '6974927320646f6e652096206c92e974e9'],
  [1252, "GROSS geschriebene Umlaute", "GRÖSSE ÄNDERN", '4752d653534520c44e4445524e'],
  [1252, "ein Satz mit ß", "Die Maße der Straße", '446965204d61df65206465722053747261df65']
]

describe('Welle 91 (Gegenprobe): die Wahl zwischen OEM und Windows-1252', () => {
  for (const [seite, was, text, hex] of FAELLE) {
    it(`${was} (${seite}) kommt wörtlich an`, () => {
      expect(dekodiere(Buffer.from(hex, 'hex'), DE)).toBe(text)
    })
  }

  it('ein Byte, das es in Windows-1252 nicht gibt (0x81 = „ü“ bei cmd), schließt Windows-1252 für die Zeile aus', () => {
    // „ÀÄÄÄ“ sähe als Windows-1252 nach einem GROSS geschriebenen Wort aus; das „ü“ dahinter gibt es dort nicht
    expect(dekodiere(Buffer.from([0xc0, 0xc4, 0xc4, 0xc4, 0x81, 0x62, 0x65, 0x72]), DE)).toBe('└───über')
  })
})
