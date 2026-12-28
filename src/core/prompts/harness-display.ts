// Anzeige-Filter fuer interne Harness-Teile (rein, ohne Node-Importe; Oberflaeche, Export und Tests nutzen ihn).
// Das MODELL bekommt alles unveraendert (KV-Cache: der gespeicherte Verlauf bleibt Byte fuer Byte gleich) - nur die Anzeige
// blendet aus:
//   - reine Harness-Nachrichten (role 'user', Inhalt beginnt mit "[Harness]"), z. B. "[Harness] Kontext für diesen Lauf",
//     Schleifen-Waechter, Etappen-Hinweise, Ablehnungen;
//   - den Harness-Block, den agent.ts an die Nutzer-Nachricht haengt ("\n\n[Harness] Erkannte Stichwörter: …",
//     Smalltalk-Hinweis). Er steht vor bzw. zwischen den "[Anhang: …]"-Bloecken.
// Gleiche Logik (Kopie) in mobile/src/lib/harness.ts fuer die Android-App.

import { HARNESS_ABRISS_NOTE, HARNESS_INTERRUPTED_NOTE, HARNESS_STOPPED_NOTE, HARNESS_WIEDERHOLT_NOTE } from '../types'

export const HARNESS_TAG = '[Harness]'
/** Lokale Hinweiszeile der Oberflaeche (z. B. Ergebnis von /verify) - fuer den Benutzer gedacht, bleibt sichtbar. */
export const LOCAL_NOTICE_TAG = '[Hinweis]'
/** Welle 74: Screenshot der Vorschau, den der Benutzer in den Chat gelegt hat (Bild an der Nachricht) - im Chat eine Schritt-Zeile. */
export const SCREENSHOT_TAG = '[Harness] Screenshot aus der Vorschau, vom Benutzer in den Chat gelegt:'
export const SUMMARY_TAG = '[Zusammenfassung des bisherigen Verlaufs]'

interface MsgLike { role: string; content: string }

/** Reine Harness-Nachricht (fuer das Modell, nicht fuer den Benutzer). */
export function isHarnessMessage(m: MsgLike): boolean {
  return m.role === 'user' && m.content.startsWith(HARNESS_TAG)
}
/** Lokale Hinweiszeile der Oberflaeche (sichtbar, nie gespeichert). */
export function isLocalNotice(m: MsgLike): boolean {
  return m.role === 'user' && m.content.startsWith(LOCAL_NOTICE_TAG)
}
/** Keine echte Nutzer-Nachricht (Harness, lokaler Hinweis, Zusammenfassung). */
export function isNotOwnMessage(m: MsgLike): boolean {
  return m.role === 'user' && (m.content.startsWith(HARNESS_TAG) || m.content.startsWith(LOCAL_NOTICE_TAG) || m.content.startsWith(SUMMARY_TAG))
}

/** Text einer Antwort ohne den Vermerk „[unterbrochen – …]“ am Ende (Stopp, „Jetzt senden“, Verbindung abgerissen, Wiederholung gekürzt). Der ist nur fuer das Modell. */
export function ohneVermerk(content: string): string {
  for (const n of [HARNESS_INTERRUPTED_NOTE, HARNESS_STOPPED_NOTE, HARNESS_ABRISS_NOTE, HARNESS_WIEDERHOLT_NOTE]) if (content.endsWith(n)) return content.slice(0, -n.length)
  return content
}
const angezeigt = new WeakMap<object, MsgLike>()
/** Dieselbe Nachricht, wie sie der Benutzer sieht, kopiert, sucht und speichert. Ohne Vermerk ist es das Original; sonst immer dieselbe Kopie. */
export function wieAngezeigt<T extends MsgLike>(m: T): T {
  if (m.role !== 'assistant') return m
  const c = ohneVermerk(m.content)
  if (c === m.content) return m
  let k = angezeigt.get(m) as T | undefined
  if (!k || k.content !== c) angezeigt.set(m, k = { ...m, content: c })
  return k
}

export interface UserContentParts {
  /** Was der Benutzer getippt hat (ohne Harness-Block und ohne Anhaenge). */
  text: string
  /** Unsichtbare Harness-Bloecke (fuer "Harness-Hinweise anzeigen"). */
  harness: string[]
  /** Anhaenge: Name (+ Kuerzungsvermerk) und Inhalt ohne Code-Zaun. */
  attachments: { name: string; body: string }[]
  /** Die Anhaenge im Originalformat ("\n\n[Anhang: …]\n```…```"), z. B. fuer "Bearbeiten" (werden wieder angehaengt). */
  attachmentsRaw: string
}

const ATT_HEAD = '\n\n[Anhang: '
const HARNESS_HEAD = '\n\n[Harness] '

/** Freien Text (ausserhalb von Anhaengen) in Nutzer-Text und Harness-Block teilen. */
function cutHarness(free: string, first: boolean): { text: string; harness: string | null } {
  const at = first && free.startsWith('[Harness] ') ? 0 : free.indexOf(HARNESS_HEAD)
  if (at < 0) return { text: free, harness: null }
  return { text: free.slice(0, at), harness: free.slice(at).replace(/^\s+/, '') }
}

/**
 * Nutzer-Nachricht zerlegen. Anhaenge werden ueber ihren Code-Zaun abgegrenzt (der Zaun ist laenger als jede Backtick-Folge
 * im Inhalt, siehe agent.ts attachmentFence), daher wird "[Harness]" INNERHALB eines Anhangs nie abgeschnitten.
 */
export function splitUserContent(content: string): UserContentParts {
  const out: UserContentParts = { text: '', harness: [], attachments: [], attachmentsRaw: '' }
  let pos = 0
  let first = true
  while (pos <= content.length) {
    const next = content.indexOf(ATT_HEAD, pos)
    const free = content.slice(pos, next < 0 ? content.length : next)
    const c = cutHarness(free, first && pos === 0)
    if (first) out.text = c.text
    if (c.harness) out.harness.push(c.harness)
    first = false
    if (next < 0) break
    // Kopfzeile "[Anhang: name]vermerk\n", dann Zaun ```lang\n … \n```
    const headEnd = content.indexOf('\n', next + 2)
    if (headEnd < 0) { out.attachmentsRaw += content.slice(next); break }
    const head = content.slice(next + 2, headEnd)
    const hm = /^\[Anhang: ([^\]\n]+)\](.*)$/.exec(head)
    const fm = /^(`{3,})[^\n]*\n/.exec(content.slice(headEnd + 1))
    if (!hm || !fm) {
      // unbekanntes Format: Rest als ein Anhang (alte Verlaeufe)
      out.attachments.push({ name: (hm ? hm[1] + hm[2] : head).trim(), body: content.slice(headEnd + 1) })
      out.attachmentsRaw += content.slice(next)
      break
    }
    const bodyStart = headEnd + 1 + fm[0].length
    const fence = fm[1]
    let close = content.indexOf(`\n${fence}`, bodyStart - 1)
    while (close >= 0 && content[close + 1 + fence.length] === '`') close = content.indexOf(`\n${fence}`, close + 1)
    const end = close < 0 ? content.length : close + 1 + fence.length
    const body = close < 0 ? content.slice(bodyStart) : content.slice(bodyStart, Math.max(bodyStart, close))
    out.attachments.push({ name: hm[1] + hm[2], body })
    out.attachmentsRaw += content.slice(next, end)
    pos = end
  }
  return out
}

/** Text der Nutzer-Nachricht ohne Harness-Block und ohne Anhaenge (Anzeige, Pfeil-hoch, Export). */
export function visibleUserText(content: string): string {
  return splitUserContent(content).text
}

/** Nutzer-Nachricht ohne Harness-Block, Anhaenge bleiben (zum erneuten Senden: "Neu generieren", "Bearbeiten"). */
export function withoutHarness(content: string): string {
  const p = splitUserContent(content)
  return p.text + p.attachmentsRaw
}

/** Gehoert die Event-Nachricht des Agenten zur lokal schon angezeigten Nutzer-Nachricht (gleicher Text, nur mit Harness/Anhang)? */
export function sameUserMessage(local: string, fromAgent: string): boolean {
  if (local === fromAgent) return true
  return visibleUserText(fromAgent).trim() === visibleUserText(local).trim() && fromAgent.startsWith(visibleUserText(local))
}
