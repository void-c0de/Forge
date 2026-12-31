// Welle 91: Mitteilungen am PC - Text und Takt als reine Funktionen (ohne Electron, testbar). Angezeigt wird in main/notify.ts.
// Forge deutet nichts und formuliert nichts um: aus dem Satz des Modells fallen nur Zeichen weg, die in einer Mitteilung stoeren
// (Markdown, Code-Bloecke, Titel-Marke, Denktext), dann wird an einer Wortgrenze gekuerzt.
import { ohneVermerk } from './prompts/harness-display'
import { ohneTitelTag } from './title-tag'

/** Unter dieser Kennung traegt der Installer die Verknuepfung im Startmenue ein (appId in electron-builder.yml). Windows ordnet
 *  Mitteilungen darueber zu: ohne sie stehen sie unter einem fremden Namen da. */
export const WIN_APP_ID = 'app.forge.desktop'

/** Laenge einer Mitteilung in Zeichen (rund drei Zeilen unter Windows). */
export const MITTEILUNG_MAX = 200
/** Hoechstens ein Zwischenstand je Chat in dieser Zeit. */
export const ZWISCHEN_ABSTAND_MS = 20_000

/** An einer Wortgrenze kuerzen; ein einzelnes langes Wort (Pfad) wird hart geschnitten. */
export function kuerzen(text: string, max = MITTEILUNG_MAX): string {
  const t = text.trim()
  if (t.length <= max) return t
  const roh = t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '') // kein halbes Zeichen (Emoji) am Schnitt
  const grenze = roh.search(/\s\S*$/)
  const kopf = grenze >= max * 0.6 ? roh.slice(0, grenze) : roh
  return kopf.replace(/[\s,;:–—-]+$/, '') + '…'
}

/** Mehr liest die Aufbereitung nicht: eine Mitteilung zeigt 200 Zeichen, und ein entgleister Text (hunderttausend Klammern in
 *  einer Zeile) darf den Hauptprozess nicht aufhalten - die Muster unten rechnen sonst im Quadrat der Laenge. */
const LESE_MAX = 20_000
const ZEILEN_MAX = 4_000

/** Markdown-Betonung weg (*fett*, _kursiv_, ~~durch~~) - nicht in datei_name. */
const ohneBetonung = (t: string): string => t
  .replace(/\*+|~~/g, '')
  .replace(/(^|[^\p{L}\p{N}])_+(?=\S)|(?<=\S)_+(?=$|[^\p{L}\p{N}])/gu, '$1')

/** Zeilen ohne Code-Bloecke, Titel-Marke, Denktext und Markdown-Zeichen; leere Zeilen fallen weg. */
function zeilen(content: string): string[] {
  const text = ohneTitelTag(ohneVermerk((content ?? '').slice(0, LESE_MAX)))
    .replace(/<tit(?:el|le)>[\s\S]*?(?:<\/tit(?:el|le)>|$)/gi, ' ')
    .replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, ' ')
    .replace(/^[\s\S]*<\/think(?:ing)?>/i, ' ') // nur das Ende des Denktexts (Server ohne eigenen Denk-Kanal): alles davor war Nachdenken
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?(?:\n[ \t]*\2[^\n]*|$)/g, '$1') // Code-Block, auch ein nicht geschlossener
    .slice(0, ZEILEN_MAX)
  return text.split(/\r?\n/).filter((z) => !/^\s*\|.*\|\s*$/.test(z)).map((z) => z // Tabellenzeilen sind kein Satz
    .replace(/^\s*(?:>\s*)+/, '') // Zitat
    .replace(/^\s*#{1,6}\s+/, '') // Ueberschrift
    .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/, '') // Aufzaehlung, Haekchen
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // Bild
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // Link: der Text bleibt
    // `Code` in der Zeile bleibt woertlich (src/*.ts, __init__.py), nur die Anfuehrung faellt weg
    .split(/(`+[^`]*`+)/).map((teil, i) => (i % 2 ? teil.replace(/`+/g, '') : ohneBetonung(teil.replace(/`+/g, '')))).join('')
    .replace(/\s+/g, ' ')
    .trim()
  ).filter((z) => z && !/^[|\s:-]+$/.test(z) && !/^[-=_*]{3,}$/.test(z))
}

/** Ein Satz hat mindestens zwei ganze Woerter aus Buchstaben - „src/a.ts“ oder „42“ allein ist keiner. */
const istSatz = (t: string): boolean => t.split(' ').filter((w) => /^[„"'(]?\p{L}{2,}(?:-\p{L}+)*[.,:;!?"“')]*$/u.test(w)).length >= 2

/**
 * Text eines Zwischenstands: was das Modell zwischen seinen Schritten schreibt, in einer Zeile. '' = nichts zu melden
 * (nur Code, nur ein Dateiname, Hinweis des Harness).
 */
export function zwischenText(content: string, max = MITTEILUNG_MAX): string {
  try {
    const t = zeilen(content).join(' ')
    if (!t || /^\[Harness\]/i.test(t) || !istSatz(t)) return ''
    return kuerzen(t, max)
  } catch {
    return ''
  }
}

/** Erster Satz der Schlussantwort (Ueberschriften wie „Fertig“ allein zaehlen nicht). '' = keiner gefunden. */
export function ersterSatz(content: string, max = MITTEILUNG_MAX): string {
  try {
    for (const z of zeilen(content)) {
      if (/^\[Harness\]/i.test(z)) continue
      // Satzende: Punkt, Ausrufe- oder Fragezeichen vor einem Leerzeichen - nicht in „z. B.“, „1.“ oder „index.html“
      for (const s of z.split(/(?<=[^\s.]{3}[.!?])\s+(?=[\p{Lu}\p{N}„"(])/u)) if (istSatz(s)) return kuerzen(s, max)
    }
    return ''
  } catch {
    return ''
  }
}

/** Mitteilung zum Ende eines Auftrags: bei Erfolg der erste Satz der Antwort unter „Fertig: <Chat>“, sonst wie bisher der Chat-Titel. */
export function fertigMeldung(status: string, chat: string, schlusstext: string | undefined): { title: string; body: string } {
  const satz = status === 'success' ? ersterSatz(schlusstext ?? '') : ''
  if (satz && chat) return { title: `Fertig: ${chat}`, body: satz }
  return { title: status === 'success' ? 'Forge: Auftrag fertig' : 'Forge: Auftrag beendet', body: chat }
}

/** Takt: darf jetzt gemeldet werden, oder wie lange ist noch zu warten? zuletzt = Zeit der letzten Mitteilung dieses Chats (0 = keine). */
export function zwischenTakt(zuletzt: number, jetzt: number, abstand = ZWISCHEN_ABSTAND_MS): { jetzt: true } | { jetzt: false; warteMs: number } {
  const seit = jetzt - zuletzt
  if (!zuletzt || seit >= abstand || seit < 0) return { jetzt: true } // seit < 0: die Uhr wurde zurueckgestellt
  return { jetzt: false, warteMs: abstand - seit }
}

/** Kurze, feste Kennung je Chat (Windows erlaubt fuer das Tag einer Mitteilung nur wenige Zeichen): dieselbe Kennung ersetzt die vorige. */
export function zwischenKennung(sessionId: string): string {
  let h1 = 0x811c9dc5, h2 = 0x1b873593
  for (let i = 0; i < sessionId.length; i++) {
    const c = sessionId.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13)
  }
  return `zw${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0').slice(0, 6)}`
}

/** Ist das ein Zwischenstand? Antwort mit sichtbarem Text UND Werkzeug-Aufrufen des Modells (nicht der Pruefbefehl, den Forge selbst anhaengt). */
export function istZwischenstand(m: { role: string; content?: string; hidden?: unknown; toolCalls?: { id: string }[] }, harnessId: string): boolean {
  if (m.role !== 'assistant' || m.hidden || !m.content?.trim()) return false
  return !!m.toolCalls?.length && m.toolCalls.some((c) => !c.id.startsWith(harnessId))
}
