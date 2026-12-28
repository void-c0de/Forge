// Hoehe des Textfelds (docs/design/DESIGN.md, „Größen ziehen"; Vorlage: feld in docs/design/quelle/logik.js): eine Zeile, waechst mit dem Text
// bis zu einem Drittel des Fensters, dann scrollt es innen. Von Hand gezogen: bis 70 %. Verkleinert: genau die erste Zeile. Rein, ohne DOM.

export const ZEILE = 24 // bei Schriftgroesse „Standard" (14 px)
export const MAX_ANTEIL = 0.7

export interface FeldEingabe {
  /** Hoehe, die der ganze Text braucht */
  text: number
  /** Hoehe einer Zeile */
  zeile: number
  fenster: number
  /** von Hand gezogene Hoehe, null = richtet sich nach dem Text */
  fest: number | null
  /** auf die erste Zeile verkleinert */
  klein: boolean
  /** Zeilenumbrueche im Text + 1 */
  absaetze: number
}
export interface FeldMass {
  hoehe: number
  /** innen scrollen (nie beim Verkleinern) */
  rollt: boolean
  /** erste Zeile mit weicher Kante, daneben „40 Zeilen" */
  gekuerzt: boolean
  /** Pfeil oben rechts */
  pfeil: boolean
  zeilen: number
}

export function feldMass({ text, zeile, fenster, fest, klein, absaetze }: FeldEingabe): FeldMass {
  const n = Math.max(zeile, text)
  const drittel = Math.max(zeile * 5, Math.floor(fenster / 3 / zeile) * zeile)
  const hoehe = klein && n > zeile * 1.5 ? zeile : fest !== null ? Math.max(zeile, Math.min(fest, fenster * MAX_ANTEIL)) : Math.min(n, drittel)
  const z = Math.round(n / zeile)
  return { hoehe, rollt: !klein && n > hoehe + 2, gekuerzt: klein && z > 1, pfeil: z > 3 || (klein && z > 1), zeilen: absaetze > 1 ? absaetze : z }
}

/** Kleinster Unterschied zweier Texte: ab start fallen weg Zeichen heraus, dazu kommt hinein. */
export function unterschied(alt: string, neu: string): { start: number; weg: number; dazu: string } {
  const kurz = Math.min(alt.length, neu.length)
  let a = 0
  while (a < kurz && alt.charCodeAt(a) === neu.charCodeAt(a)) a++
  let e = 0
  while (e < kurz - a && alt.charCodeAt(alt.length - 1 - e) === neu.charCodeAt(neu.length - 1 - e)) e++
  return { start: a, weg: alt.length - a - e, dazu: neu.slice(a, neu.length - e) }
}
