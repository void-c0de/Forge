// Modul 2: Rechnen mit gewicht (erfundenes Beispiel).
// Jede Funktion ist klein und für sich; die Kommentare beschreiben, was sie tut.

/**
 * Hilfsfunktion 1 für gewicht: zählt 1 zum Wert, begrenzt das Ergebnis auf 0 bis 1000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe1(wert) {
  const roh = wert + 1
  const begrenzt = Math.min(1000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 2 für gewicht: zählt 2 zum Wert, begrenzt das Ergebnis auf 0 bis 2000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe2(wert) {
  const roh = wert + 2
  const begrenzt = Math.min(2000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 3 für gewicht: zählt 3 zum Wert, begrenzt das Ergebnis auf 0 bis 3000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe3(wert) {
  const roh = wert + 3
  const begrenzt = Math.min(3000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 4 für gewicht: zählt 4 zum Wert, begrenzt das Ergebnis auf 0 bis 4000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe4(wert) {
  const roh = wert + 4
  const begrenzt = Math.min(4000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 5 für gewicht: zählt 5 zum Wert, begrenzt das Ergebnis auf 0 bis 5000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe5(wert) {
  const roh = wert + 5
  const begrenzt = Math.min(5000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 6 für gewicht: zählt 6 zum Wert, begrenzt das Ergebnis auf 0 bis 6000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe6(wert) {
  const roh = wert + 6
  const begrenzt = Math.min(6000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 7 für gewicht: zählt 7 zum Wert, begrenzt das Ergebnis auf 0 bis 7000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe7(wert) {
  const roh = wert + 7
  const begrenzt = Math.min(7000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 8 für gewicht: zählt 8 zum Wert, begrenzt das Ergebnis auf 0 bis 8000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe8(wert) {
  const roh = wert + 8
  const begrenzt = Math.min(8000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 9 für gewicht: zählt 9 zum Wert, begrenzt das Ergebnis auf 0 bis 9000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe9(wert) {
  const roh = wert + 9
  const begrenzt = Math.min(9000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 10 für gewicht: zählt 10 zum Wert, begrenzt das Ergebnis auf 0 bis 10000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe10(wert) {
  const roh = wert + 10
  const begrenzt = Math.min(10000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 11 für gewicht: zählt 11 zum Wert, begrenzt das Ergebnis auf 0 bis 11000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe11(wert) {
  const roh = wert + 11
  const begrenzt = Math.min(11000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 12 für gewicht: zählt 12 zum Wert, begrenzt das Ergebnis auf 0 bis 12000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe12(wert) {
  const roh = wert + 12
  const begrenzt = Math.min(12000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 13 für gewicht: zählt 13 zum Wert, begrenzt das Ergebnis auf 0 bis 13000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe13(wert) {
  const roh = wert + 13
  const begrenzt = Math.min(13000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 14 für gewicht: zählt 14 zum Wert, begrenzt das Ergebnis auf 0 bis 14000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe14(wert) {
  const roh = wert + 14
  const begrenzt = Math.min(14000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 15 für gewicht: zählt 15 zum Wert, begrenzt das Ergebnis auf 0 bis 15000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe15(wert) {
  const roh = wert + 15
  const begrenzt = Math.min(15000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 16 für gewicht: zählt 16 zum Wert, begrenzt das Ergebnis auf 0 bis 16000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe16(wert) {
  const roh = wert + 16
  const begrenzt = Math.min(16000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 17 für gewicht: zählt 17 zum Wert, begrenzt das Ergebnis auf 0 bis 17000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe17(wert) {
  const roh = wert + 17
  const begrenzt = Math.min(17000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 18 für gewicht: zählt 18 zum Wert, begrenzt das Ergebnis auf 0 bis 18000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe18(wert) {
  const roh = wert + 18
  const begrenzt = Math.min(18000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 19 für gewicht: zählt 19 zum Wert, begrenzt das Ergebnis auf 0 bis 19000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe19(wert) {
  const roh = wert + 19
  const begrenzt = Math.min(19000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 20 für gewicht: zählt 20 zum Wert, begrenzt das Ergebnis auf 0 bis 20000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe20(wert) {
  const roh = wert + 20
  const begrenzt = Math.min(20000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 21 für gewicht: zählt 21 zum Wert, begrenzt das Ergebnis auf 0 bis 21000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe21(wert) {
  const roh = wert + 21
  const begrenzt = Math.min(21000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 22 für gewicht: zählt 22 zum Wert, begrenzt das Ergebnis auf 0 bis 22000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe22(wert) {
  const roh = wert + 22
  const begrenzt = Math.min(22000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 23 für gewicht: zählt 23 zum Wert, begrenzt das Ergebnis auf 0 bis 23000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe23(wert) {
  const roh = wert + 23
  const begrenzt = Math.min(23000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/**
 * Hilfsfunktion 24 für gewicht: zählt 24 zum Wert, begrenzt das Ergebnis auf 0 bis 24000
 * und rundet auf zwei Stellen. Wird von den Auswertungen weiter unten benutzt.
 */
export function gewichtStufe24(wert) {
  const roh = wert + 24
  const begrenzt = Math.min(24000, Math.max(0, roh))
  return Math.round(begrenzt * 100) / 100
}

/** Rechnet gramm in kilo um (1000 gramm = 1 kilo). */
export function grammZuKilo(wert) {
  return wert * 1000
}
