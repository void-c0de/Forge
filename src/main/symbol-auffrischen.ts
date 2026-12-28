// Welle 77: Windows merkt sich Programmsymbole und zeigt nach einem Update an manchen Stellen (Rechtsklick auf das Symbol in der Taskleiste)
// noch das alte. Nach einem Wechsel des Logos bittet Forge Windows einmal, seine Symbole neu zu lesen: "ie4uinit.exe -show" gehoert zu
// Windows, braucht keine besonderen Rechte und aendert nichts ausser diesem Zwischenspeicher. Ohne Electron-Import (testbar).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import logo from '../core/logo.json'
import { windowsSystemTool } from '../core/platform'

/** Kennung des Logos: aendert sich nur, wenn sich Form oder Farben aendern. */
export const logoKennung = (): string => createHash('sha256').update(JSON.stringify([logo.f, logo.balken, logo.farben])).digest('hex').slice(0, 16)

export interface AuffrischenO {
  platform: string
  packaged: boolean
  /** kleine Merkdatei (eigener Datenordner dieses Rechners) */
  datei: string
  starte?: (datei: string, args: string[], fertig: (fehler: Error | null) => void) => void
}
/** aufgefrischt = Windows wurde gebeten; schon = fuer dieses Logo erledigt; aus = nicht noetig; fehler = naechster Start versucht es wieder. */
export async function symboleAuffrischen(o: AuffrischenO): Promise<'aufgefrischt' | 'schon' | 'aus' | 'fehler'> {
  if (o.platform !== 'win32' || !o.packaged) return 'aus'
  const soll = logoKennung()
  try { if (existsSync(o.datei) && readFileSync(o.datei, 'utf8').trim() === soll) return 'schon' } catch { /* unlesbar: noch einmal */ }
  const starte = o.starte ?? ((d, a, f) => { execFile(d, a, { windowsHide: true, timeout: 15_000 }, (e) => f(e)) })
  const fehler = await new Promise<Error | null>((ok) => { try { starte(windowsSystemTool('ie4uinit'), ['-show'], ok) } catch (e) { ok(e as Error) } })
  if (fehler) return 'fehler'
  try { writeFileSync(o.datei, soll, 'utf8') } catch { /* dann eben beim naechsten Start noch einmal */ }
  return 'aufgefrischt'
}
