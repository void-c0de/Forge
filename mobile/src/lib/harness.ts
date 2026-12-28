// KOPIE von src/core/prompts/harness-display.ts (die App ist ein eigenstaendiges Projekt) - bei Aenderungen beide pflegen;
// test/harness-display.test.ts prueft, dass beide gleich arbeiten.
// Anzeige-Filter fuer interne Harness-Teile: reine Harness-Nachrichten und der Harness-Block an der Nutzer-Nachricht
// sind fuer das Modell und werden in der App nicht angezeigt.

export const HARNESS_TAG = '[Harness]'
/** Lokale Hinweiszeile der Oberflaeche (z. B. Ergebnis von /verify) - fuer den Benutzer gedacht, bleibt sichtbar. */
export const LOCAL_NOTICE_TAG = '[Hinweis]'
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
