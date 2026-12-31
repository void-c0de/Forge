// Welle 90 (Schritt 18): Skills ueberleben das Kuerzen des Verlaufs. EINE Regel: Eine alte use_skill-Ausgabe schrumpft beim Kuerzen auf
// eine Zeile, und was im laufenden Auftrag geladen wurde, haengt Forge danach einmal wieder an (wie den Notizblock). Kein Electron-Import.
import type { ChatMessage } from '../types'
import { HARNESS_TAG } from '../prompts/harness-display'

/** Kopf jeder gelungenen use_skill-Ausgabe: "# Skill: <name>" bzw. "# Skill: <name>/<Beilage>". */
export const SKILL_KOPF = '# Skill: '
/** Anfang der Zeile, die beim Kuerzen von einer alten use_skill-Ausgabe uebrig bleibt (gilt als gekuerzte Ausgabe). */
export const SKILL_GELADEN_PREFIX = '[Skill „'
export const skillGeladen = (name: string): string => `${SKILL_GELADEN_PREFIX}${name}“ war geladen – bei Bedarf erneut laden]`
/** Name aus dem Kopf einer use_skill-Ausgabe ('' = keine gelungene Ausgabe). */
export const skillNameAus = (ausgabe: string): string => (ausgabe.startsWith(SKILL_KOPF) ? ausgabe.slice(SKILL_KOPF.length).split('\n', 1)[0]!.trim() : '')

/** Kopf der Nachricht, mit der geladene Anleitungen nach dem Kuerzen wieder im Verlauf stehen. */
export const HARNESS_SKILL_PREFIX = `${HARNESS_TAG} Skill-Anleitungen`
/** Hoechstens so viele Zeichen je Skill und fuer die ganze Nachricht (rund 3.900 Token, einmal nach einem Kuerzen). */
export const SKILL_WIEDER_JE = 6000
export const SKILL_WIEDER_GESAMT = 12_000

function kappe(name: string, text: string, max: number): string {
  if (text.length <= max) return text
  const hinweis = `\n[… gekürzt – ganze Anleitung: use_skill name="${name}"]`
  let kopf = text.slice(0, Math.max(0, max - hinweis.length))
  const nl = kopf.lastIndexOf('\n')
  if (nl > kopf.length * 0.6) kopf = kopf.slice(0, nl)
  return `${kopf.trimEnd()}${hinweis}`
}

/**
 * Nachricht mit den Anleitungen, die im laufenden Auftrag geladen wurden und nicht mehr ganz im Verlauf stehen ('' = nichts anzuhaengen).
 * geladen: Name -> Ausgabe von use_skill, in der Reihenfolge des Ladens. Die zuletzt geladenen bekommen zuerst Platz; reicht er nicht fuer
 * alle, steht fuer den Rest eine Zeile da. Die Nachricht ist nie laenger als SKILL_WIEDER_GESAMT.
 * gesamt (Gegenprobe): kleinere Grenze, wenn im Verlauf bis zur Kuerz-Schwelle weniger Platz ist - sonst loest die wieder angehaengte
 * Anleitung selbst das naechste Kuerzen aus. Reicht es fuer keine Anleitung, bleibt die Zeile mit den Namen.
 */
export function skillsWieder(geladen: ReadonlyMap<string, string>, messages: readonly ChatMessage[], gesamt = SKILL_WIEDER_GESAMT): string {
  const ganzDa = new Set(messages.flatMap((m) => (m.role === 'tool' ? [skillNameAus(m.content)] : [])).filter(Boolean))
  const offen = [...geladen].filter(([name]) => !ganzDa.has(name))
  if (!offen.length) return ''
  const kopf = `${HARNESS_SKILL_PREFIX} (nach Kontext-Kompression erneut eingefügt):`
  const restZeile = (namen: string[]): string => (namen.length ? `\n\nOhne Platz hier, bei Bedarf mit use_skill erneut laden: ${namen.join(', ')}`.slice(0, 400) : '')
  const teile = new Map<string, string>()
  let frei = Math.min(SKILL_WIEDER_GESAMT, Math.max(0, gesamt)) - kopf.length
  for (let i = offen.length - 1; i >= 0; i--) {
    const [name, text] = offen[i]!
    // Platz fuer die Zeile ueber die, die danach vielleicht nicht mehr passen
    const platz = Math.min(SKILL_WIEDER_JE, frei - 2 - (i > 0 ? 400 : 0))
    if (platz < 300) break
    const teil = kappe(name, text, platz)
    teile.set(name, teil)
    frei -= teil.length + 2
  }
  const ohne = offen.map(([name]) => name).filter((name) => !teile.has(name))
  return `${kopf}${offen.flatMap(([name]) => (teile.has(name) ? [`\n\n${teile.get(name)}`] : [])).join('')}${restZeile(ohne)}`
}
