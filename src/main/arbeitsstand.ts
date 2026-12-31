// Welle 85: Arbeitsstand statt selbsttätigem Lernen. Nach jedem Auftrag mit Änderungen hält Forge fest, was entstand, wo es liegt und was offen
// ist - als Zuhörer am Laufende, ohne Modellaufruf (die Regeln stehen rein in core/memory/arbeitsstand.ts). Der Name eines Eintrags folgt dem
// Chat-Titel über die vorhandene Stelle onTitel; titel.ts selbst bleibt unberührt.
import { IPC } from '../core/ipc-channels'
import { folgeTitel, schreibeArbeitsstand, standGewuenscht } from '../core/memory/arbeitsstand'
import type { RunEvent } from '../core/types'
import { satzFuer } from './ordner'
import { onRunEnd, type RunEndInfo } from './runs'
import { broadcast, memoryStore } from './services'
import { getSession } from './sessions'
import { loadSettings } from './settings'
import { onTitel } from './titel'

/** Am Laufende: Eintrag anlegen oder fortschreiben. Wirft nie (das Gedächtnis darf keinen Auftrag stören). */
export function halteArbeitsstandFest(i: RunEndInfo): void {
  try {
    if (i.status === 'queued' || i.status === 'running') return
    if (!standGewuenscht({ files: i.files, mode: i.mode, fresh: i.fresh, an: loadSettings().agent.arbeitsstand !== false })) return
    const s = getSession(i.sessionId)
    const { neu } = schreibeArbeitsstand(memoryStore, {
      sessionId: i.sessionId, ...(s.parentId ? { ursprungChat: s.parentId } : {}), titel: s.title ?? '', cwd: s.cwd, ohneOrdner: s.noFolder === true,
      ordner: satzFuer(i.sessionId, s.cwd).list().slice(1).map((f) => ({ name: f.name, path: f.path })),
      dateien: i.changedFiles ?? [], status: i.status, ...(i.endReason ? { endReason: i.endReason } : {}), ...(i.standText ? { standText: i.standText } : {}),
      ...(i.pruefung ? { pruefung: i.pruefung } : {}), ...(i.offen ? { offen: i.offen } : {}), ...(i.start ? { start: i.start } : {}), ...(i.behoben?.length ? { behoben: i.behoben } : {}),
      am: Date.now()
    })
    // Die Zeile „Gemerkt: …“ erscheint im Chat nur beim ersten Anlegen, danach still
    for (const point of neu) broadcast(IPC.RUN_EVENT, { type: 'memory', runId: i.runId, point } satisfies RunEvent)
  } catch {
    /* Gedächtnis nicht schreibbar: der Auftrag ist trotzdem fertig */
  }
}

export function registerArbeitsstand(): void {
  onRunEnd(halteArbeitsstandFest)
  onTitel((e) => { try { folgeTitel(memoryStore, e.sessionId, e.to) } catch { /* nur der Name */ } })
}
