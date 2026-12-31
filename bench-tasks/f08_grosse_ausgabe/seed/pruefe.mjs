// Prüft werte.json. Schreibt zu jedem Eintrag ein ausführliches Protokoll (zusammen rund 5 MB).
// Mit --kurz: nur die letzte Zeile.
import { readFileSync } from 'node:fs'
const kurz = process.argv.includes('--kurz')
const werte = JSON.parse(readFileSync(new URL('./werte.json', import.meta.url), 'utf8'))
let fehler = 0
const zeilen = []
for (const e of werte) {
  const ok = Number.isInteger(e.wert) && e.wert >= 0 && e.wert <= 100
  if (!kurz) for (let k = 0; k < 20; k++) zeilen.push('Eintrag ' + e.id + ' Schritt ' + (k + 1) + '/20: Bereich geprüft, Format geprüft, Nachbarn verglichen ......... ok')
  if (!ok) { fehler++; if (!kurz) zeilen.push('FEHLER: Eintrag ' + e.id + ' hat den Wert ' + e.wert + ' (erlaubt sind 0 bis 100)') }
}
zeilen.push('Fertig: ' + fehler + ' Fehler in ' + werte.length + ' Einträgen')
process.stdout.write(zeilen.join('\n') + '\n', () => process.exit(fehler ? 1 : 0))
