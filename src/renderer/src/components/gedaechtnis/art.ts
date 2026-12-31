// Art eines Gedaechtnis-Eintrags. Ohne React und ohne Store, damit auch die Handy-App sie benutzt.
import type { MemoryPoint } from '../../../../core/types'
import type { IconName } from '../ui/Icon'

/** Art eines Eintrags in Worten; dieselbe Einteilung im Chat und auf der Seite Gedaechtnis. */
export function artVon(p: Pick<MemoryPoint, 'tags' | 'art'>): { name: 'Gebaut' | 'Lösung' | 'Fakt' | 'Regel'; symbol: IconName } {
  if (p.art === 'stand') return { name: 'Gebaut', symbol: 'box' } // Welle 85: Arbeitsstand, den Forge nach einem Auftrag festhält
  const t = p.tags.map((x) => x.toLowerCase())
  if (t.some((x) => x === 'compiler' || x === 'lösung' || x.startsWith('fehler'))) return { name: 'Lösung', symbol: 'check' }
  if (t.some((x) => x === 'fakt' || x === 'link')) return { name: 'Fakt', symbol: 'note' }
  return { name: 'Regel', symbol: 'list' }
}

/** Zeichen, die Forge selbst setzt: Art und Herkunft eines Eintrags. Sie stehen schon in Worten auf der Karte. */
const INTERN = new Set(['regel', 'fakt', 'link', 'compiler', 'lösung', 'importiert', 'gelernt', 'lauf', 'verifiziert', 'unverifiziert', 'reflexion', 'eigentest', 'unbekannt'])
const intern = (t: string): boolean => t.includes(':') || INTERN.has(t.toLowerCase())
/** Stichwoerter zum Lesen und Aendern; die Suche findet Eintraege auch darueber. */
export const stichwoerterVon = (p: Pick<MemoryPoint, 'tags'>): string[] => p.tags.filter((t) => !intern(t))
/** Neue Stichwoerter, Forges eigene Zeichen bleiben. */
export const mitStichwoertern = (p: Pick<MemoryPoint, 'tags'>, neu: readonly string[]): string[] => [...p.tags.filter(intern), ...neu.filter((t) => !intern(t)).map((t) => t.toLowerCase())]
