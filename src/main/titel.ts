// Welle 74: Chat-Titel im Hauptprozess - wann nachgefragt wird, was mit der Antwort geschieht und wie alle davon erfahren. Die Regeln selbst
// (Guete, Zahl der Anlaeufe, „passt nicht mehr“) stehen rein in core/title.ts. Den Modellaufruf macht der Agent (titleExchange).
import { IPC } from '../core/ipc-channels'
import { nachfrageGescheitert, titelAnlass, titelAnzeige } from '../core/title'
import { titelFrage, type TitelAntwort } from '../core/title-tag'
import type { TitleChanged } from '../core/types'
import { appendMessages, applyModelTitle, getSession, patchSession } from './sessions'

export type Melde = (channel: string, payload: unknown) => void

/** Weitere Stellen im Hauptprozess, die den Titel eines Chats zeigen (Hintergrund-Liste). */
const hoerer = new Set<(e: TitleChanged) => void>()
export function onTitel(fn: (e: TitleChanged) => void): () => void {
  hoerer.add(fn)
  return () => hoerer.delete(fn)
}

/** EIN Ereignis fuer jeden Titelwechsel (Fenster und App) - die Oberflaeche spielt damit den Effekt, wenn Forge den Titel wechselt. */
export function meldeTitel(melde: Melde, sessionId: string, from: string, to: string, by: TitleChanged['by']): void {
  if (from === to) return
  const e: TitleChanged = { sessionId, from: titelAnzeige(from), to: titelAnzeige(to), by }
  melde(IPC.TITLE_CHANGED, e)
  for (const f of hoerer) { try { f(e) } catch { /* nur Anzeige */ } }
}

/** Titel eines Chats oder '' (Chat fehlt). */
export function titelVon(sessionId: string): string {
  try { return getSession(sessionId).title ?? '' } catch { return '' }
}

/**
 * Text der versteckten Nachfrage nach einem Lauf oder null. an = Einstellung „Chat-Titel vom Modell“ (je Chat festgehalten); „Titel neu
 * finden“ hat der Benutzer selbst verlangt und gilt immer.
 */
export function titelFrageNachLauf(sessionId: string, an: boolean, lauf: { smallTalk?: boolean; tools?: boolean }): string | null {
  try {
    const s = getSession(sessionId)
    const anlass = titelAnlass(s, lauf)
    if (!anlass || (!an && anlass !== 'wunsch')) return null
    return titelFrage(anlass, (s.titleState?.asked ?? 0) > 0)
  } catch {
    return null
  }
}

/** Ergebnis einer Nachfrage: Frage und Antwort zusammen in den Verlauf, dann den Titel pruefen. Rueckgabe: neuer Titel oder null. */
export function titelAusNachfrage(sessionId: string, e: TitelAntwort): string | null {
  if (e.failed) { patchSession(sessionId, (s) => { s.titleState = nachfrageGescheitert(s) }); return null }
  if (e.messages.length) appendMessages(sessionId, e.messages, null)
  return applyModelTitle(sessionId, e.title, 'frage')
}
