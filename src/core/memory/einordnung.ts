// Welle 85: Einordnung der Gedächtnis-Einträge - rein aus den gespeicherten Feldern, nie aus Worten einer Nachricht. Nichts wird
// umgeschrieben: ältere Einträge (ohne `art`) werden beim Lesen eingeordnet.
import { z } from 'zod'
import { STAND_MAX_DATEIEN, type MemoryPoint } from '../types'

/** Zeichen, die nur Forge selbst vergibt (aus Dateien gelernt, früher gelernte Fehlerlösungen). Ein Eintrag damit ist nie „vom Benutzer“. */
const INTERN_GENAU = ['importiert', 'compiler', 'gelernt', 'lauf', 'reflexion', 'eigentest']
const INTERN_ANFANG = ['fehler:', 'fingerprint:', 'datei:']
const klein = (tags: readonly string[] | undefined): string[] => (tags ?? []).map((t) => String(t).toLowerCase().trim())

export function hatInternesZeichen(tags: readonly string[] | undefined): boolean {
  return klein(tags).some((t) => INTERN_GENAU.includes(t) || INTERN_ANFANG.some((a) => t.startsWith(a)))
}

export type EintragKlasse = 'benutzer' | 'stand' | 'datei' | 'fehler' | 'notiz'

/**
 * - benutzer: art 'benutzer'; oder alter Eintrag mit Zeichen „regel“, ohne „importiert“, ohne Chat-Kennung und ohne Projekt (so legte die
 *   Gedächtnis-Seite „Etwas merken“ früher an - das Modell setzt bei remember immer ein Projekt)
 * - stand: Arbeitsstand, den Forge festhält
 * - datei: aus Dateien gelernt (Zeichen „importiert“)
 * - fehler: früher selbsttätig gelernte Fehlerlösungen
 * - notiz: alles andere (Notizen des Modells, Einträge vom Handy ohne Zeichen)
 */
export function klasse(p: Pick<MemoryPoint, 'art' | 'tags' | 'project' | 'sessionId'>): EintragKlasse {
  if (p.art === 'stand') return 'stand'
  if (p.art === 'benutzer') return 'benutzer'
  const t = klein(p.tags)
  if (t.includes('importiert')) return 'datei'
  if (hatInternesZeichen(t)) return 'fehler'
  if (t.includes('regel') && !p.sessionId && !p.project) return 'benutzer'
  return 'notiz'
}

/** „Etwas merken“ (PC und App): Eintrag des Benutzers - außer der Aufruf bringt Zeichen mit, die nur Forge vergibt (Rückfall von „Rückgängig“
 *  einer älteren App: aus Gelerntem darf keine Benutzer-Regel werden). */
export function vomBenutzerGemerkt<T extends { tags?: string[] }>(eingabe: T): T & { art?: 'benutzer' } {
  return hatInternesZeichen(eingabe.tags) ? eingabe : { ...eingabe, art: 'benutzer' }
}

/** Ein ganzer Eintrag, wie ihn „Rückgängig“ zurückgibt (Fenster und App). Mit Art und Arbeitsstand - sonst gingen sie dabei verloren. */
export const MemoryPunktSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{8}$/), title: z.string().min(1).max(200), body: z.string().max(4000), tags: z.array(z.string()).max(20), links: z.array(z.string()).max(200),
  project: z.string().nullable(), createdAt: z.number(), updatedAt: z.number(), uses: z.number(), sessionId: z.string().max(80).optional(),
  art: z.enum(['benutzer', 'stand']).optional(),
  stand: z.object({
    auto: z.boolean(), ort: z.string().max(2000).optional(), ohneOrdner: z.boolean().optional(), dateien: z.array(z.string().max(2000)).max(STAND_MAX_DATEIEN),
    ergebnisse: z.array(z.object({ am: z.number(), text: z.string().max(2000), n: z.number() })).max(10), ende: z.string().max(300).optional(), start: z.string().max(2000).optional(),
    pruefung: z.object({ befehl: z.string().max(2000), gruen: z.boolean() }).optional(), offen: z.array(z.string().max(500)).max(10).optional(),
    behoben: z.array(z.object({ key: z.string().max(200), meldung: z.string().max(500), dateien: z.array(z.string().max(2000)).max(50), am: z.number() })).max(10).optional()
  }).optional()
})
