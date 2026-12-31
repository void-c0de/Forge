// Datumsfunktionen (erfundenes Beispiel)
const TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

/** Wochentag zu einem Datum im Format JJJJ-MM-TT. */
export function wochentag(iso) {
  const tag = new Date(iso + 'T00:00:00Z').getUTCDay() // 0 = Sonntag
  return TAGE[(tag + 6) % 7]
}
