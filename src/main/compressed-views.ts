// Welle 39 Punkt 3: komprimierter Verlaufs-Stand je Chat auf der Platte (vorher nur im Speicher). Nach einem Neustart von Forge sendet
// der naechste Request sonst wieder den UNKOMPRIMIERTEN Verlauf - ein anderes Praefix als vorher (ganzer Verlauf neu eingelesen) und
// meist gleich die naechste Zusammenfassung (Modellaufruf). Gespeichert wird nur, was ohnehin an den eigenen Server ging, unter
// <Forge-Daten>/kv-ansichten/<sessionId>.json (gleiche Regeln wie die Sitzungsdateien; geloescht mit dem Chat).
// Gueltigkeit prueft der Kern (ForgeAgent.historyFor): passen die Schluessel der ersetzten Nachrichten nicht mehr (Chat gekuerzt,
// zurueckgespult, von Hand komprimiert), wird der Stand nicht genutzt. Bewusst ohne Electron (mit Temp-Ordnern testbar).
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { viewFor, type CompressedView, type CompressedViewStore } from '../core/verlaufs-stand'
import type { ChatMessage } from '../core/types'
import { writeFileAtomicSync } from '../core/fs-atomic'

export const VIEWS_DIR = 'kv-ansichten'
/** Groesster gespeicherter Stand (Schutz vor riesigen Dateien, z. B. mit Bildern). */
const VIEW_MAX_BYTES = 8 * 1024 * 1024

const safe = (id: string): string | null => (/^[a-zA-Z0-9-]{1,64}$/.test(id) ? id : null)

export function viewFile(dir: string, sessionId: string): string | null {
  const id = safe(sessionId)
  return id ? join(dir, `${id}.json`) : null
}

function valid(v: unknown): v is CompressedView {
  const o = v as CompressedView | null
  return !!o && Array.isArray(o.covered) && o.covered.every((k) => typeof k === 'string') && Array.isArray(o.replacement) && o.replacement.every((m) => !!m && typeof m === 'object' && typeof (m as { role?: unknown }).role === 'string')
}

/** Speicher fuer ForgeAgent.setViewStore. dir = Funktion (der Datenordner kann sich aendern). Wirft nie. */
export function fileViewStore(dir: () => string): CompressedViewStore {
  return {
    load(sessionId) {
      try {
        const p = viewFile(dir(), sessionId)
        if (!p || !existsSync(p)) return undefined
        const v = JSON.parse(readFileSync(p, 'utf8')) as unknown
        return valid(v) ? v : undefined
      } catch {
        return undefined
      }
    },
    save(sessionId, view) {
      try {
        const p = viewFile(dir(), sessionId)
        if (!p) return
        const text = JSON.stringify(view)
        if (text.length > VIEW_MAX_BYTES) {
          removeView(dir(), sessionId)
          return
        }
        mkdirSync(dir(), { recursive: true })
        writeFileAtomicSync(p, text)
      } catch { /* nur Komfort: ohne Datei wie bisher (einmal neu nach dem Neustart) */ }
    }
  }
}

/**
 * Welle 87: Stand der Quelle in einen Abzweig uebernehmen (messages = Nachrichten des Abzweigs). Nur wenn JEDER Schluessel passt, der
 * Abzweig also den ganzen abgedeckten Teil unveraendert enthaelt - dann sendet er genau dasselbe wie die Quelle, nichts wird neu
 * eingelesen und nichts noch einmal zusammengefasst. Fehlt dem Abzweig nur das woertlich behaltene Ende („Neu generieren“,
 * „Bearbeiten“), bekommt er den Stand ohne dieses Ende (viewFor). Sonst bleibt er ohne Stand (voller Verlauf, wie bisher). Wirft nie.
 */
export function copyView(dir: string, fromId: string, toId: string, messages: readonly ChatMessage[]): boolean {
  try {
    const from = viewFile(dir, fromId)
    const to = viewFile(dir, toId)
    if (!from || !to || !existsSync(from)) return false
    const text = readFileSync(from, 'utf8')
    const v = JSON.parse(text) as unknown
    const passt = valid(v) ? viewFor(v, messages) : undefined
    if (!passt) return false
    writeFileAtomicSync(to, passt === v ? text : JSON.stringify(passt))
    return true
  } catch {
    return false
  }
}

/** Stand eines Chats loeschen (Chat geloescht bzw. endgueltig aus dem Papierkorb). Wirft nie. */
export function removeView(dir: string, sessionId: string): void {
  try {
    const p = viewFile(dir, sessionId)
    if (p && existsSync(p)) unlinkSync(p)
  } catch { /* beim naechsten Mal */ }
}
