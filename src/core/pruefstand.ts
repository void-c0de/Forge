// Was eine Pruefung ergeben hat, in Worten: „49 Tests grün“, „1 Test rot“, „Prüfung rot“. Rein - Endzeile und Schritte am PC und am Handy, Chatliste.
import { parseTestCount } from './verify/testguard'
import { HARNESS_OFFEN_PREFIX } from './types'

/** Tests aus einer Ausgabe; auch aus der einen gruenen Zeile, die das Modell bekommt ("49 passed (49)"). */
export function tests(text: string | undefined): { gut: number; rot: number } | null {
  if (!text) return null
  const kurz = /^VERIFY GRÜN: .*?· (\d+) passed(?:, (\d+) skipped)?(?: \((\d+)\))?/m.exec(text)
  // Der Befehl endete mit 0 und trotzdem fehlen welche bis zur Gesamtzahl (z. B. „npm test | tail“): die sind rot
  if (kurz) return { gut: Number(kurz[1]), rot: kurz[3] ? Math.max(0, Number(kurz[3]) - Number(kurz[1]) - Number(kurz[2] ?? 0)) : 0 }
  const t = parseTestCount(text)
  return t && t.passed + t.failed > 0 ? { gut: t.passed, rot: t.failed } : null
}

/** Ergebnis der letzten sichtbaren Pruefung eines Laufs fuer die Endzeile ("49 Tests grün", "2 Tests rot", "Prüfung rot"). */
export function pruefungVon(schritte: { name: string; aus?: string; ok?: boolean }[]): { text: string; gut: boolean } | null {
  for (const s of [...schritte].reverse()) {
    // Welle 86: nachgetragenes Ergebnis (Stopp/Absturz, core/offene-aufrufe.ts) - diese Pruefung lief nicht, also weder gruen noch rot
    if (s.name !== 'verify' || s.aus === undefined || /^VERIFY (?:STUFEN|NEUTRAL)/.test(s.aus) || s.aus.startsWith(HARNESS_OFFEN_PREFIX)) continue
    if (s.aus.includes('Schritt vom Benutzer abgebrochen')) return null // Welle 77: selbst abgebrochen (step-control.ts) - weder grün noch rot
    if (/^VERIFY (?:ZIEL )?ZEITLIMIT/.test(s.aus)) return { text: 'Prüfung nicht fertig geworden', gut: false }
    const gut = s.ok ?? /^VERIFY (?:ZIEL )?GRÜN/.test(s.aus)
    const t = tests(s.aus)
    if (gut && !t?.rot) return { text: t ? `${t.gut} ${t.gut === 1 ? 'Test' : 'Tests'} grün` : 'Prüfung grün', gut: true }
    return { text: t?.rot ? `${t.rot} ${t.rot === 1 ? 'Test' : 'Tests'} rot` : 'Prüfung rot', gut: false }
  }
  return null
}

const AENDERT = new Set(['write_file', 'edit_file', 'multi_edit'])
/** Womit der juengste Auftrag eines Chats endete: seine letzte Pruefung, sonst wie viele Dateien er geaendert hat. null = nur geredet. */
export function letzterStand(messages: readonly { role: string; content: string; runId?: string; hidden?: unknown; toolName?: string; toolCallId?: string; ok?: boolean; toolCalls?: readonly { id: string; name: string; arguments?: Record<string, unknown> }[] }[]): { text: string; gut: boolean } | null {
  let i = messages.length
  while (i > 0 && !(messages[i - 1]!.role === 'user' && messages[i - 1]!.runId && !messages[i - 1]!.hidden)) i--
  if (!i) return null
  const lauf = messages.slice(i)
  const p = pruefungVon(lauf.flatMap((x) => (x.role === 'tool' && x.toolName === 'verify' ? [{ name: 'verify', aus: x.content, ok: x.ok }] : [])))
  if (p) return p
  const nein = new Set(lauf.filter((x) => x.role === 'tool' && x.ok === false).map((x) => x.toolCallId))
  const n = new Set(lauf.flatMap((x) => (x.toolCalls ?? []).filter((c) => AENDERT.has(c.name) && !nein.has(c.id)).map((c) => String(c.arguments?.['path'] ?? '').replace(/\\/g, '/').toLowerCase()))).size
  return n ? { text: `${n} ${n === 1 ? 'Datei' : 'Dateien'} geändert`, gut: true } : null
}
