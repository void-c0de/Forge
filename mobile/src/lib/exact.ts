// Welle 18d (App, gleich wie src/renderer/src/lib/exact.ts): bytegenaue Anzeige. Text (Code, Werkzeug-Ausgaben) wird nie normalisiert: keine zusammengefassten
// Leerzeichen, kein Trimmen in Zeilen, kein Escaping-Verlust. Nur Steuerzeichen werden SICHTBAR gemacht, damit sie nicht
// unsichtbar verschwinden (der HTML-Parser verwirft z. B. \0): U+0000-U+001F -> Control Pictures U+2400-U+241F, DEL -> U+2421.
// Ausnahmen: \n und \t bleiben, ein Windows-Zeilenende \r\n wird als Zeilenumbruch gezeigt (ein einzelnes \r als ␍).
// Kopieren liefert immer den Originaltext (nicht diese Anzeigeform).

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /\r\n|[\u0000-\u0008\u000b-\u001f\u007f]/g

/** Steuerzeichen sichtbar machen (dokumentierte Anzeigeform), alles andere bleibt Zeichen fuer Zeichen gleich. */
export function visibleControls(s: string): string {
  return s.replace(CONTROL_RE, (c) => (c === '\r\n' ? '\n' : c === '\u007f' ? '\u2421' : String.fromCharCode(0x2400 + c.charCodeAt(0))))
}

/** Grenze fuer lange Ausgaben in UI-Karten (nur Anzeige - das Modell bekommt seine Ausgaben unveraendert wie bisher). */
export const DISPLAY_LIMIT = 20000

/** Sichtbarer Kuerzungs-Hinweis (deutsch, mit Tausenderpunkt). */
export function clipLabel(cut: number): string {
  return `… (${cut.toLocaleString('de-DE')} Zeichen gekürzt, vollständig anzeigen)`
}

/** Teilt einen Text fuer die Anzeige: head wird sofort gezeigt, rest erst nach Aufklappen (head + rest = Original). */
export function clipText(text: string, limit = DISPLAY_LIMIT): { head: string; rest: string } {
  if (text.length <= limit) return { head: text, rest: '' }
  let at = limit
  const c = text.charCodeAt(at - 1)
  if (c >= 0xd800 && c <= 0xdbff) at-- // kein halbes Surrogat-Paar (Emoji) abschneiden
  return { head: text.slice(0, at), rest: text.slice(at) }
}

/** Originaltext verlustfrei in ein HTML-Attribut (auch \0 und \r, die der HTML-Parser sonst aendert). */
export function encodeRaw(text: string): string {
  try { return encodeURIComponent(text) } catch { return encodeURIComponent(text.replace(/[\ud800-\udfff]/g, '\ufffd')) }
}

export function decodeRaw(attr: string | undefined | null): string | null {
  if (attr == null) return null
  try { return decodeURIComponent(attr) } catch { return null }
}

/** Was „Kopieren“ liefert: das Original aus dem naechsten [data-raw] (Code-Block, Ausgabe), sonst textContent des Codes. */
export function copySource(btn: Element): string {
  const holder = btn.closest('[data-raw]') as HTMLElement | null
  return decodeRaw(holder?.dataset.raw) ?? (btn.closest('.code-block, .code')?.querySelector('code')?.textContent ?? '')
}
