// Welle 85: Ergebnis-Satz für den Arbeitsstand - nur Worte des Modells. Rein, ohne Modellaufruf.
import { STAND_MAX_ERGEBNIS_ZEICHEN } from '../types'
import { ohneTitelTag } from '../title-tag'

/**
 * Anfang einer Antwort des Modells ohne Überschriften, Code-Blöcke und Listenzeichen, auf eine Zeile gebracht, höchstens 300 Zeichen.
 * '' = die Antwort enthält nur Überschriften bzw. Code.
 */
export function standVon(antwort: string): string {
  const zeilen = ohneTitelTag(antwort)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l))
    .map((l) => l.replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/\*\*|__|`/g, ''))
  const text = zeilen.join(' ').replace(/\s+/g, ' ').trim()
  return text.length > STAND_MAX_ERGEBNIS_ZEICHEN ? `${text.slice(0, STAND_MAX_ERGEBNIS_ZEICHEN - 1).trimEnd()}…` : text
}
