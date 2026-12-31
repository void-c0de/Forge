// Prüfer der Aufgabe k02_ts_neue_funktion: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
import { ladeTs } from '../pruefhilfe.mjs'
const m = await ladeTs('src/text.ts')
if (typeof m.umkehren !== 'function') falsch('umkehren() fehlt oder wird nicht exportiert')
if (m.umkehren('abc') !== 'cba' || m.umkehren('') !== '' || m.umkehren('Anna B') !== 'B annA') falsch('umkehren() kehrt nicht richtig um')
if (m.zaehleWoerter('eins zwei  drei') !== 3) falsch('zaehleWoerter() geht nicht mehr')
if (!/umkehren/.test(lies('test.mjs'))) falsch('in test.mjs fehlt der Test für umkehren()')
bestanden('umkehren() gebaut und getestet')
