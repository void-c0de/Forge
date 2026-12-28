// Erfundene Daten fuer die Seite „Gedächtnis“ im Browser (Mock-API): aus Dateien gelernte Eintraege, Regeln eines Projekts.
import type { LearnedFilesIndex, MemoryPoint } from '../../../core/types'

const TAG = 86_400_000
const DATEIEN: [name: string, anzahl: number, saetze: string[]][] = [
  ['handbuch-wetterdienst.txt', 214, ['Höchstens 10.000 Abfragen am Tag', 'Zeitangaben kommen in der Zeitzone des Ortes', 'Fehlt ein Messwert, steht dort null']],
  ['notizen-typescript.md', 86, ['satisfies prüft den Typ, ohne ihn zu verbreitern', 'Aufzählungen lieber als feste Wörter schreiben']]
]
export const DEMO_GELERNT: LearnedFilesIndex['files'] = Object.fromEntries(DATEIEN.map(([n, points], i) => [`C:\\Users\\demo\\Notizen\\${n}`, { hash: `h${i}`, learnedAt: Date.now() - (i + 3) * TAG, points }]))
export function demoGelernt(): MemoryPoint[] {
  return DATEIEN.flatMap(([name, n, saetze], d) => Array.from({ length: n }, (_, i): MemoryPoint => ({
    id: `bb${d}${String(i).padStart(5, '0')}`, title: saetze[i] ?? `${saetze[i % saetze.length]} (${i + 1})`, body: `Aus Datei: ${name}`, tags: ['importiert', `datei:${name}`, i % 3 ? 'fakt' : 'regel'],
    links: [], project: null, createdAt: Date.now() - (d + 3) * TAG, updatedAt: Date.now() - (d + 3) * TAG - i, uses: 0
  })))
}
export const mockProjectRules: Record<string, string> = { 'C:\\Users\\demo\\Projekte\\beispiel': '# beispiel\n\nPrüfen mit npm test, Vorschau mit npm run dev.\n\n## Aufbau\n- src/zeit.ts zählt die Stunden\n- src/anzeige.ts zeichnet' }
