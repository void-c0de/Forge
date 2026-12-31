// Welle 86: Zeilenende je Zeile merken. Aendert Forge eine Zeile, behalten alle anderen ihr Zeilenende (LF oder CRLF) - sonst
// zeigt git bei einer Datei mit gemischten Zeilenenden nach einer kleinen Aenderung jede Zeile als geaendert.
// Rein (ohne Node-/DOM-Importe): Werkzeuge, Hauptprozess und Oberflaeche rechnen mit derselben Funktion.

/** Zeilen ohne Zeilenende, dazu je Zeile ihr Zeilenende: '\r\n', '\n' oder '' (letzte Zeile ohne Umbruch). */
export function zerlegeZeilen(text: string): { lines: string[]; eols: string[] } {
  const teile = text.split('\n')
  const schluss = teile.length > 1 && teile[teile.length - 1] === ''
  if (schluss) teile.pop()
  const lines: string[] = []
  const eols: string[] = []
  teile.forEach((t, i) => {
    const hatUmbruch = schluss || i < teile.length - 1
    const cr = hatUmbruch && t.endsWith('\r')
    lines.push(cr ? t.slice(0, -1) : t)
    eols.push(!hatUmbruch ? '' : cr ? '\r\n' : '\n')
  })
  return { lines, eols }
}

/** Das haeufigere Zeilenende der Datei (bei Gleichstand und ohne Umbruch: LF). */
export function ueblichesZeilenende(eols: string[]): string {
  let crlf = 0
  let lf = 0
  for (const e of eols) { if (e === '\r\n') crlf++; else if (e === '\n') lf++ }
  return crlf > lf ? '\r\n' : '\n'
}

/**
 * Zeilenenden nach Aenderungen: jede Aenderung ersetzt die Zeilen start..end (1-basiert, Stand vorher, sortiert, nicht ueberlappend)
 * durch neu Zeilen. Neue Zeilen bekommen das Zeilenende der ersetzten Stelle (sonst der Zeile davor, sonst das uebliche).
 */
export function eolsNachEdits(eols: string[], edits: { start: number; end: number; neu: number }[]): string[] {
  const ueblich = ueblichesZeilenende(eols)
  const out: string[] = []
  let pos = 0 // naechste noch nicht uebernommene alte Zeile (0-basiert)
  for (const e of edits) {
    for (; pos < e.start - 1; pos++) out.push(eols[pos]!)
    const eol = eols[e.start - 1] || eols[e.start - 2] || ueblich
    for (let k = 0; k < e.neu; k++) out.push(eol)
    pos = Math.max(pos, e.end)
  }
  for (; pos < eols.length; pos++) out.push(eols[pos]!)
  return out
}

/** Text aus Zeilen und ihren Zeilenenden. schlussUmbruch = die letzte Zeile endet mit einem Umbruch. */
export function setzeZeilen(lines: string[], eols: string[], schlussUmbruch: boolean, ersatz = ueblichesZeilenende(eols)): string {
  const letzte = lines.length - 1
  return lines.map((l, i) => l + (i < letzte || schlussUmbruch ? eols[i] || ersatz : '')).join('')
}
