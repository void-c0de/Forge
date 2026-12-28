// Welle 74: Prozesse je Chat (Entwicklungsserver, verschobene Befehle, run_background). Sie gehoeren dem Chat, nicht dem einzelnen Auftrag:
// ein Server laeuft nach dem Auftrag weiter, und der naechste Auftrag desselben Chats kann ihn mit read_output/stop_process bedienen.
// Beim Beenden von Forge beendet killAllBackground() alle. Bewusst ohne Electron (testbar).
import type { BackgroundInfo } from '../core/types'
import { BackgroundRegistry } from '../core/tools/background'

export interface ProzessZuhoerer {
  aenderung(sessionId: string, info: BackgroundInfo, was: 'start' | 'url' | 'ende'): void
  ausgabe(sessionId: string, id: string, text: string): void
}

export class SitzungsProzesse {
  private m = new Map<string, BackgroundRegistry>()
  private z: ProzessZuhoerer | null = null

  private adresse: ((sessionId: string, url: string) => void) | null = null

  zuhoeren(z: ProzessZuhoerer | null): void { this.z = z }
  /** Vorschau: ein Entwicklungsserver dieses Chats hat seine Adresse genannt. */
  beiAdresse(f: ((sessionId: string, url: string) => void) | null): void { this.adresse = f }
  private ende: ((sessionId: string, command: string) => void) | null = null
  /** Vorschau: ein Befehl im Hintergrund ist fertig (langer Build) - die Zeitleiste sieht nach, was er geaendert hat. */
  beiEnde(f: ((sessionId: string, command: string) => void) | null): void { this.ende = f }

  fuer(sessionId: string): BackgroundRegistry {
    let r = this.m.get(sessionId)
    if (!r) {
      r = new BackgroundRegistry({ onChange: (i, was) => { this.z?.aenderung(sessionId, i, was); if (was === 'url' && i.url) this.adresse?.(sessionId, i.url); if (was === 'ende') this.ende?.(sessionId, i.command) }, onOutput: (id, t) => this.z?.ausgabe(sessionId, id, t) })
      this.m.set(sessionId, r)
    }
    return r
  }

  da(sessionId: string): BackgroundRegistry | undefined { return this.m.get(sessionId) }

  /** Satz fuer den Laufkontext: was aus frueheren Auftraegen dieses Chats noch laeuft. '' = nichts. */
  hinweis(sessionId: string): string {
    const l = (this.m.get(sessionId)?.list() ?? []).filter((p) => p.running)
    return l.length ? `Im Hintergrund läuft aus diesem Chat noch: ${l.map((p) => `${p.id} (${p.command.slice(0, 120)}${p.url ? `, ${p.url}` : ''})`).join(', ')} – weiter mit read_output bzw. stop_process, nicht noch einmal starten.` : ''
  }

  /** Chat geloescht: alles beenden, was zu ihm gehoert. */
  vergiss(sessionId: string): void {
    this.m.get(sessionId)?.dispose()
    this.m.delete(sessionId)
  }
}

export const sitzungsProzesse = new SitzungsProzesse()
