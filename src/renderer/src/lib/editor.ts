// Welle 18 Paket A: Datei aus dem Chat bzw. der Vorschau im eigenen Editor oeffnen (Einstellungen → Darstellung → Editor-Befehl).
// Der Hauptprozess startet den Editor ohne Shell und faellt sonst auf das Standardprogramm zurueck (src/main/editor.ts).
import { getApi } from '../state/api'
import { getState, toast, errText } from '../state/store'
import { parsePathRef } from './paths'

/** ref = Pfad wie im Chat ("src/x.ts:42" oder "src/x.ts:10-20"). true = geoeffnet (Editor oder Standardprogramm). */
export async function openFileInEditor(ref: string): Promise<boolean> {
  const s = getState().session
  if (!s) { toast('Kein Chat geöffnet.', 'error'); return false }
  const open = getApi().files.openInEditor
  if (!open) { toast('Diese Funktion ist im Hauptprozess noch nicht verfügbar.', 'error'); return false }
  const p = parsePathRef(ref)
  try {
    const r = await open({ sessionId: s.id, path: p.path, ...(p.startLine ? { line: p.startLine } : {}) })
    if (r.message) toast(r.message, r.ok ? 'info' : 'error')
    return r.ok
  } catch (e) {
    toast(`Öffnen im Editor fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}
