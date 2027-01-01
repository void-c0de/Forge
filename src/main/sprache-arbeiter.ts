// Welle 96: Arbeiter der Spracherkennung - ein eigener Prozess (Electron utilityProcess), damit ein Absturz der Bibliothek Forge nicht mitreisst
// und der Arbeitsspeicher nach einer Pause wieder frei wird. Startet erst beim ersten Sprechen, spricht nur ueber Nachrichten mit dem Hauptprozess
// (kein Netzwerk-Dienst), schreibt nichts auf die Platte und protokolliert keinen Ton und keinen Text.
import { createRequire } from 'node:module'
import { arbeiterAblauf, type AnArbeiter, type SprachBibliothek } from '../core/sprache-erkenner'

interface Eltern { postMessage(m: unknown): void; on(e: 'message', f: (e: { data: unknown }) => void): void }
const eltern = (process as unknown as { parentPort?: Eltern }).parentPort
if (eltern) {
  const lade = createRequire(import.meta.url)
  // Voller Pfad: die Bibliothek und ihre Nachbarn (onnxruntime) kommen aus ihrem eigenen Ordner, nie aus einem Systemordner
  const ablauf = arbeiterAblauf((datei) => lade(datei) as SprachBibliothek, (m) => eltern.postMessage(m))
  eltern.on('message', (e) => ablauf(e.data as AnArbeiter))
}
