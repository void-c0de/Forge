// Welle 14 Teil 3: Karte "Hooks freigeben" - forge.json des Projekts enthaelt Hooks (nach Edit, vor Befehl, beim Abschluss), die
// noch nicht freigegeben sind (oder seit der Freigabe geaendert wurden). Forge fuehrt sie erst nach "Freigeben" aus - und nur genau
// diese Fassung (Pruefsumme): aendert jemand (auch das Modell) forge.json, erscheint die Karte wieder.
import React from 'react'
import type { ForgeHooks, HookEntry, HookEvent } from '../../../core/types'
import { HOOK_EVENTS } from '../../../core/types'
import { useStore, decideHooks, closeHooksPrompt } from '../state/store'
import { Karte, Wahl } from './eingabe/Karte'

export const HOOK_EVENT_LABEL: Record<HookEvent, string> = {
  afterEdit: 'Nach jeder Änderung einer Datei',
  beforeCommand: 'Vor jedem Befehl (endet er mit Fehler, läuft der Befehl nicht)',
  onFinish: 'Beim Abschluss eines Auftrags mit Änderungen'
}

/** Zeilen fuer die Anzeige: Ereignis, Befehl, Muster. */
export function hookRows(h: ForgeHooks | null | undefined): { event: HookEvent; command: string; match: string }[] {
  const out: { event: HookEvent; command: string; match: string }[] = []
  for (const ev of HOOK_EVENTS) for (const e of (h?.[ev] ?? []) as HookEntry[]) out.push({ event: ev, command: e.command, match: Array.isArray(e.match) ? e.match.join(', ') : e.match ?? '' })
  return out
}

/**
 * Pruefung Welle 14 Teil 3: Befehl so anzeigen, wie er ausgefuehrt wird - unsichtbare Zeichen und Richtungs-Steuerzeichen (koennten den
 * Text auf der Karte harmlos aussehen lassen) werden sichtbar als ⟨U+XXXX⟩ gezeigt; Zeilenumbrueche bleiben (pre-wrap).
 */
export function visibleHookText(s: string): string {
  return s.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g,
    (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`)
}

/** Liste der Hooks (Karte und Einstellungen). */
export function HookList({ hooks }: { hooks: ForgeHooks | null | undefined }): React.JSX.Element | null {
  const rows = hookRows(hooks)
  if (!rows.length) return null
  return (
    <ul className="hook-list">
      {rows.map((r, i) => (
        <li key={i}>
          <span className="muted small">{HOOK_EVENT_LABEL[r.event]}{r.match ? ` · nur bei: ${visibleHookText(r.match)}` : ''}</span>
          <code className="mono">{visibleHookText(r.command)}</code>
        </li>
      ))}
    </ul>
  )
}

export default function HooksPromptCard({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const p = useStore((s) => s.hooksPrompt)
  if (!p || p.sessionId !== sessionId) return null
  if (p.status === 'invalid') {
    return (
      <Karte className="hooks-prompt" titel="Die eigenen Befehle in forge.json haben einen Fehler." name="Eigene Befehle in forge.json fehlerhaft" zusatz={<>Sie laufen nicht. {p.error}</>}>
        <Wahl tip="Nach dem Korrigieren fragt Forge erneut" onClick={closeHooksPrompt}>Verstanden</Wahl>
      </Karte>
    )
  }
  return (
    <Karte className="hooks-prompt" titel={p.status === 'changed' ? 'Die eigenen Befehle dieses Projekts haben sich geändert. Dürfen sie laufen?' : 'Dürfen die eigenen Befehle dieses Projekts laufen?'} name="Eigene Befehle dieses Projekts freigeben"
      zusatz="Das sind Befehle, die Forge von selbst ausführt (Hooks), zum Beispiel nach jeder Änderung. Gib nur frei, was du kennst. Ändert sich forge.json, fragt Forge neu.">
      <div className="ak-inhalt"><HookList hooks={p.hooks} /></div>
      <Wahl tip="Ab dem nächsten Auftrag in diesem Projekt" onClick={() => void decideHooks(true)}>Ja, freigeben</Wahl>
      <Wahl tip="Forge fragt erst wieder, wenn sich forge.json ändert. Ändern: Einstellungen → Verhalten → Freigaben" onClick={() => void decideHooks(false)}>Nein</Wahl>
      <Wahl tip="Bis dahin laufen die Befehle nicht" onClick={closeHooksPrompt}>Später</Wahl>
    </Karte>
  )
}
