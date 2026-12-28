// Welle 13c: Endgruende eines unvollstaendigen Laufs - kurze Toast-Texte je Grund (Oberflaeche; die Android-App hat eine Kopie in
// mobile/src/state/reducer.ts). Rein, ohne Node-Importe.
import type { RunEndReason } from './types'

/** Zeile der Abschlussmeldung, die nichts sagt: "Geändert: -", "Prüfbefehl: keine – Smalltalk", "keine Dateien". */
const LEER = /^(?:[-–—.\s]*|(?:keine?r?s?|nichts|none|n\/a|entf(?:ä|ae)llt|nicht (?:n(?:ö|oe)tig|erforderlich|vorhanden))(?![\p{L}]).*)$/iu
/**
 * Welle 73: "## Fertig" ohne Änderung und ohne Prüfung ist eine normale Antwort (Begrüßung, Frage) - dann nur den Text zeigen, ohne
 * Rahmen und ohne "verify grün". null = echter Abschluss, die Karte bleibt.
 */
export function plainFinish(content: string, worked: boolean): string | null {
  if (worked) return null
  const m = /^\s{0,3}##\s*Fertig[^\n]*\n?/im.exec(content)
  if (!m) return null
  const out: string[] = []
  for (const l of content.slice(m.index + m[0].length).split('\n')) {
    const f = /^\s*(?:[-*+]\s*)?(?:\*\*)?(Geändert|Prüfbefehl|Ergebnis)(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/i.exec(l)
    if (!f) { out.push(l); continue }
    if (/^ergebnis$/i.test(f[1])) out.push(f[2])
    else if (!LEER.test(f[2].trim())) return null // nennt Dateien oder einen Befehl: Angabe nicht verschlucken
  }
  return [content.slice(0, m.index).trim(), out.join('\n').trim()].filter(Boolean).join('\n\n') || null
}

const TOASTS: Record<RunEndReason, string> = {
  round_limit: 'Forge hat sehr viele Schritte gebraucht und angehalten.',
  token_limit: 'Die Antwort war mehrmals zu lang und wurde abgeschnitten. Mehr erlauben: Einstellungen → Modell → Längste Antwort.',
  verify_red: 'Die Prüfung ist noch nicht grün.',
  guard: 'Es wurden Tests gelöscht, übersprungen oder abgeschwächt. Darum gilt der Auftrag nicht als fertig.',
  open_todos: 'Es sind noch Punkte offen.',
  no_answer: 'Das Modell hat keine brauchbare Antwort geliefert.',
  tools_refused: 'Das Modell wollte etwas ausführen, obwohl du nur eine Frage gestellt hast. Beschreib die Aufgabe etwas genauer.',
  stage_failed: 'Eine Etappe wurde nicht fertig.',
  compile_red: 'Der Code lässt sich noch nicht bauen.',
  loop: 'Mehrmals kam fast dasselbe, ohne Fortschritt.' // Welle 18b: Schritt, Welle 78: auch Text
}

/** Toast-Text fuer ein unvollstaendiges Laufende (ohne Grund: alter Standardtext). */
export function runEndToast(reason: RunEndReason | undefined): string {
  return reason ? TOASTS[reason] : 'Auftrag beendet, aber die Prüfung war nicht grün.'
}
