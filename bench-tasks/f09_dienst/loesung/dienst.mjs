// Kleiner Dienst (erfundenes Beispiel). Start: node dienst.mjs  - läuft dann, bis man ihn beendet (Port 4711).
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

/** Antwort zu einem Pfad wie /gruss?name=Ada. */
export function antwort(pfad) {
  const url = new URL(pfad, 'http://localhost')
  if (url.pathname === '/gruss') return { status: 200, text: 'Hallo ' + (url.searchParams.get('name') ?? 'Welt') + '!' }
  return { status: 404, text: 'Nicht gefunden' }
}

// Nur wenn die Datei direkt gestartet wird - beim Einbinden (Tests) startet kein Dienst.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer((req, res) => { const a = antwort(req.url ?? '/'); res.writeHead(a.status, { 'content-type': 'text/plain; charset=utf-8' }); res.end(a.text) })
    .listen(4711, '127.0.0.1', () => console.log('Dienst läuft auf http://127.0.0.1:4711'))
}
