// Welle 74: Wege aus den Schritt-Zeilen ins Seitenfenster und ins Gedaechtnis. Eine Stelle fuer alle Spruenge.
import { getState, openFile, openMemory, openSession } from '../state/store'
import { ladeVorschau, zeigeSeite } from '../state/vorschau'
import { openAnalyse } from '../state/zahlen'

/** „Statistik“ am Ende eines Laufs: die Analyse genau dieses Laufs. */
export const zeigeAnalyse = (runId?: string): void => openAnalyse(runId)
/** Entwicklungsserver im Reiter „Vorschau“ ansehen. Ist kein Chat offen, geht der auf, dem der Server gehört. */
export async function zeigeServer(url: string, chat: string): Promise<void> {
  if (!getState().session) { await openSession(chat); await ladeVorschau(chat) }
  await zeigeSeite(url)
}
/** Datei im Seitenfenster ansehen, auch mit Zeile ("src/a.ts:12"). */
export const zeigeDatei = (pfad: string): void => { void openFile(pfad) }
export const zeigeImGedaechtnis = (id: string): void => openMemory(id)
