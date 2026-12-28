// Welle 74: Ergebnis eines Befehls in einer kurzen deutschen Zeile (Reiter „Hintergrund“, Hinweis am Eingabefeld). Nur, was wirklich in
// der Ausgabe steht; nichts erkannt = ''. Rein, ohne Electron.
export function ergebnisZeile(ausgabe: string): string {
  const t = ausgabe.slice(-6000)
  // vitest/jest: „Tests  2 failed | 47 passed (49)“ · pytest: „3 failed, 12 passed in 1.2s“ · node:test: „# pass 5 / # fail 0“
  const zeile = t.split('\n').reverse().find((z) => /\bTests:?\s+.*\b(passed|failed)\b|^=*\s*\d+ (passed|failed)\b.*\bin\b/i.test(z)) ?? ''
  const zahl = (re: RegExp, s: string): number | null => { const m = re.exec(s); return m ? Number(m[1]) : null }
  const gut = zahl(/(\d+)\s+passed/i, zeile) ?? zahl(/^# pass (\d+)/m, t)
  const rot = zahl(/(\d+)\s+failed/i, zeile) ?? zahl(/^# fail (\d+)/m, t)
  if (gut !== null || rot !== null) return [rot ? `${rot} rot` : '', gut ? `${gut} grün` : ''].filter(Boolean).join(', ') || 'Keine Tests gelaufen'
  return ''
}
