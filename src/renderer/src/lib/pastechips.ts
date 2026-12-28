// QoL: Grosse eingefuegte Texte (Strg+V) als kompakter Chip statt Textwand im Eingabefeld.
//
// Im Feld steht nur ein Platzhalter "[Eingefügt #1: 240 Zeilen]"; der volle Text liegt daneben. Beim Senden ersetzt
// expandPastes() jeden Platzhalter durch genau den eingefuegten Text - die Nachricht ist also Zeichen fuer Zeichen dieselbe,
// als waere der Text direkt eingefuegt worden. Loescht man den Platzhalter im Feld, ist auch der Einfuegetext weg.
// Reine Funktionen ohne DOM (test/qol-mention-paste-changes.test.tsx).

/** Ab so vielen Zeilen wird ein Einfuegetext zum Chip. */
export const PASTE_CHIP_MIN_LINES = 25
/** Oder ab mehr als so vielen Zeichen (auch bei wenigen, sehr langen Zeilen). */
export const PASTE_CHIP_MAX_CHARS = 2000

export interface PastedText {
  id: number
  text: string
}

/** Zeilenzahl eines Textes (Zeilenumbruch am Ende zaehlt nicht als eigene Zeile). */
export function countLines(text: string): number {
  if (!text) return 0
  const n = text.split(/\r\n|\r|\n/).length
  return /(\r\n|\r|\n)$/.test(text) ? n - 1 : n
}

/** Soll dieser Einfuegetext als Chip erscheinen? */
export function isLargePaste(text: string, minLines = PASTE_CHIP_MIN_LINES, maxChars = PASTE_CHIP_MAX_CHARS): boolean {
  return countLines(text) >= minLines || text.length > maxChars
}

/** Kurztext fuer Chip und Platzhalter: "240 Zeilen", "1 Zeile, 3.200 Zeichen". */
export function pasteSize(text: string): string {
  const lines = countLines(text)
  const l = lines === 1 ? '1 Zeile' : `${lines.toLocaleString('de-DE')} Zeilen`
  return lines >= PASTE_CHIP_MIN_LINES ? l : `${l}, ${text.length.toLocaleString('de-DE')} Zeichen`
}

/** Platzhalter im Eingabefeld fuer den Einfuegetext mit dieser Nummer. */
export function pastePlaceholder(p: PastedText): string {
  return `[Eingefügt #${p.id}: ${pasteSize(p.text)}]`
}

/** Naechste freie Nummer. */
export function nextPasteId(pastes: readonly PastedText[]): number {
  return pastes.reduce((m, p) => Math.max(m, p.id), 0) + 1
}

/**
 * Einfuegetext als Platzhalter an der Auswahl (start..end) einsetzen (ersetzt die Auswahl wie normales Einfuegen).
 * Liefert neuen Text, neue Schreibmarke und die erweiterte Liste.
 */
export function insertPaste(text: string, start: number, end: number, pasted: string, pastes: readonly PastedText[]): { text: string; caret: number; pastes: PastedText[]; paste: PastedText } {
  const a = Math.max(0, Math.min(start, text.length))
  const b = Math.max(a, Math.min(end, text.length))
  const paste = { id: nextPasteId(pastes), text: pasted }
  const token = pastePlaceholder(paste)
  return { text: text.slice(0, a) + token + text.slice(b), caret: a + token.length, pastes: [...pastes, paste], paste }
}

/** Nur die Einfuegetexte, deren Platzhalter noch im Feld steht. */
export function livePastes(text: string, pastes: readonly PastedText[]): PastedText[] {
  return pastes.filter((p) => text.includes(pastePlaceholder(p)))
}

/** Beim Senden: jeden Platzhalter durch genau den eingefuegten Text ersetzen (ohne Ersetzungsmuster wie "$&" zu deuten). */
export function expandPastes(text: string, pastes: readonly PastedText[]): string {
  let out = text
  for (const p of pastes) out = out.split(pastePlaceholder(p)).join(p.text)
  return out
}

/** Chip entfernen: Platzhalter aus dem Feld nehmen (ein Leerzeichen davor/dahinter darf mit). */
export function removePaste(text: string, p: PastedText): string {
  const token = pastePlaceholder(p)
  const i = text.indexOf(token)
  if (i < 0) return text
  let a = i
  let b = i + token.length
  if (text[b] === ' ') b++
  else if (a > 0 && text[a - 1] === ' ') a--
  return text.slice(0, a) + text.slice(b)
}

/** Chip "als Text einfuegen": Platzhalter durch den vollen Text ersetzen (wieder normal bearbeitbar). */
export function inlinePaste(text: string, p: PastedText): string {
  return text.split(pastePlaceholder(p)).join(p.text)
}
