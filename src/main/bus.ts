// Fernzugriff: gemeinsame Drehscheibe zwischen IPC und dem WebSocket-Server (remote.ts). Ohne Electron-Import (testbar).
// - Ereignisse: broadcast() in services.ts/runs.ts schickt jedes Main->Renderer-Ereignis zusaetzlich an alle "Senken".
// - Aufrufe: registerIpc() meldet jeden ipcMain.handle-Handler hier an, damit die App dieselben Funktionen nutzen kann.
import { IPC, SESSION_MUTATIONS } from '../core/ipc-channels'

export type Sink = (channel: string, payload: unknown) => void
export type Handler = (event: { sender: null; remote: true }, ...args: unknown[]) => unknown

const sinks = new Set<Sink>()
export const handlers = new Map<string, Handler>()

export function addSink(s: Sink): () => void {
  sinks.add(s)
  return () => sinks.delete(s)
}

export function emitToSinks(channel: string, payload: unknown): void {
  for (const s of sinks) {
    try { s(channel, payload) } catch { /* eine defekte Senke stoppt nichts */ }
  }
}

// ---- Wer ruft? ----
// Im Programm laufen auch fremde Seiten (Vorschau im <webview>, Bild und Pruefung einer Seite in unsichtbaren Fenstern). Sie kommen an keinen
// Kanal, weil ihr Preload keinen anbietet. Zweite Linie, falls eine Seite aus ihrem Prozess ausbricht: Kanaele hoeren nur auf das
// Forge-Fenster selbst. Die zwei Kanaele der Vorschau-Seite laufen ueber gast.ipc (preview-guard.ts) und sind nicht betroffen.
const eigene = new WeakSet<object>()
let bekannt = false
/** Beim Erzeugen des Forge-Fensters (index.ts): sein webContents darf rufen. */
export function eigenesFenster(wc: object): void { eigene.add(wc); bekannt = true }
interface Absender { sender?: { getType?: () => string } | null; senderFrame?: { parent?: unknown } | null }
export function istFremderAbsender(e: unknown): boolean {
  const { sender, senderFrame } = (e ?? {}) as Absender
  if (!sender) return false // kein Fenster-Aufruf (Fernzugriff, eigene Aufrufe)
  return sender.getType?.() === 'webview' || (bekannt && !eigene.has(sender)) || !!senderFrame?.parent
}

/**
 * ipcMain.handle so umhuellen, dass jeder Handler zusaetzlich in `handlers` landet. Aendert ein Aufruf aus dem Fenster die Chat-Liste, erfahren
 * es danach die Senken (Handy laedt neu); das Fenster kennt seine Aenderung schon. Aufrufe vom Handy meldet remote.ts an alle.
 */
export function captureHandlers(ipc: { handle: (ch: string, fn: (...a: never[]) => unknown) => void }): void {
  const orig = ipc.handle.bind(ipc)
  ipc.handle = ((ch: string, fn: Handler) => {
    handlers.set(ch, fn)
    orig(ch, ((...a: Parameters<Handler>) => {
      if (istFremderAbsender(a[0])) { console.warn(`[ipc] ${ch}: Aufruf kam nicht aus dem Forge-Fenster - abgelehnt`); throw new Error('Nicht erlaubt.') }
      if (!SESSION_MUTATIONS.has(ch)) return fn(...a)
      return (async () => { const r = await fn(...a); emitToSinks(IPC.SESSIONS_CHANGED, null); return r })()
    }) as never)
  }) as typeof ipc.handle
}
