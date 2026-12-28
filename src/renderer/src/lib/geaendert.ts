// Welche Dateien hat dieser Chat geaendert, und um wie viele Zeilen (Dateibaum, Datei-Ansicht)? Quelle: die Sicherungen je Lauf im
// Hauptprozess (changes.get). Summe ueber die Laeufe des Chats, zurueckgenommene Laeufe zaehlen nicht. Neu geladen wird nur, wenn ein Lauf eine
// Datei geschrieben hat oder zu Ende ist - kein Nachfragen im Takt.
import { useEffect, useSyncExternalStore } from 'react'
import type { RunChange } from '../../../core/types'
import { getApi } from '../state/api'
import { useStore } from '../state/store'

/** plus/minus fehlt = Zeilen nicht vergleichbar (binaer, zu gross). runId = juengster Lauf, der die Datei geaendert hat. */
export interface Geaendert { plus?: number; minus?: number; runId: string }
type Zeilen = RunChange & { added?: number; removed?: number }

let stand: { sessionId: string; map: ReadonlyMap<string, Geaendert> } = { sessionId: '', map: new Map() }
const hoerer = new Set<() => void>()
const fertig = new Map<string, readonly Zeilen[]>()
let folge = 0

export function summiere(laeufe: readonly { runId: string; changes: readonly Zeilen[] }[]): Map<string, Geaendert> {
  const map = new Map<string, Geaendert>()
  for (const l of laeufe) {
    for (const c of l.changes) {
      const p = c.path.replace(/\\/g, '/')
      const a = map.get(p)
      const n = c.added === undefined ? {} : { plus: (a?.plus ?? 0) + c.added, minus: (a?.minus ?? 0) + (c.removed ?? 0) }
      map.set(p, { ...(a ?? {}), ...n, runId: l.runId })
    }
  }
  return map
}

async function lade(sessionId: string, runIds: readonly string[], aktiv: string | null): Promise<void> {
  const my = ++folge
  const laeufe = await Promise.all(runIds.map(async (runId) => {
    const alt = runId === aktiv ? undefined : fertig.get(runId)
    if (alt) return { runId, changes: alt }
    try {
      const r = await getApi().changes.get(runId)
      const changes: readonly Zeilen[] = r.undone ? [] : r.changes
      if (runId !== aktiv) fertig.set(runId, changes)
      return { runId, changes }
    } catch { return { runId, changes: [] } }
  }))
  if (my !== folge) return
  stand = { sessionId, map: summiere(laeufe) }
  hoerer.forEach((f) => f())
}

const SCHREIBT = new Set(['write_file', 'edit_file', 'multi_edit', 'find_symbol'])
const LEER: ReadonlyMap<string, Geaendert> = new Map()
/** Geaenderte Dateien des offenen Chats: Anzeige-Pfad -> Zeilen. */
export function useGeaendert(): ReadonlyMap<string, Geaendert> {
  const id = useStore((s) => s.session?.id ?? '')
  const aktiv = useStore((s) => s.activeRunId)
  // Schluessel aendert sich nur, wenn sich an Dateien etwas getan haben kann
  const runs = useStore((s) => [...new Set([...Object.keys(s.session?.runRecords ?? {}), ...s.runs.filter((r) => r.sessionId === s.session?.id).sort((a, b) => a.startedAt - b.startedAt).map((r) => r.runId)])].slice(-20).join(' '))
  const schritte = useStore((s) => (s.activeRunId ? s.toolOutputs.reduce((n, t) => n + (SCHREIBT.has(t.name) ? 1 : 0), 0) : 0))
  const diff = useStore((s) => { const d = s.sessions.find((x) => x.id === s.session?.id)?.diff; return d ? `${d.added}/${d.removed}` : '' }) // Rueckgaengig, Dateien zurueckgesetzt
  useEffect(() => { fertig.clear() }, [diff])
  useEffect(() => {
    if (!id) return
    const t = setTimeout(() => { void lade(id, runs ? runs.split(' ') : [], aktiv) }, 120)
    return () => clearTimeout(t)
  }, [id, aktiv, runs, schritte, diff])
  const map = useSyncExternalStore((f) => { hoerer.add(f); return () => hoerer.delete(f) }, () => (stand.sessionId === id ? stand.map : LEER), () => LEER)
  return id ? map : LEER
}

const LIEST = new Set(['read_file', 'write_file', 'edit_file', 'multi_edit', 'outline', 'list_files', 'grep'])
/** Die Datei (oder der Ordner), die Forge in diesem Chat gerade liest oder aendert; null = nichts. */
export function useLiveDatei(): string | null {
  return useStore((s) => {
    if (!s.activeRunId) return null
    const step = s.liveStep
    if (step?.path && LIEST.has(step.name)) return step.path.replace(/\\/g, '/')
    const m = s.session?.messages
    for (let i = (m?.length ?? 0) - 1; i >= 0 && i > (m!.length - 12); i--) {
      const x = m![i]!
      if (x.role !== 'assistant' || !x.toolCalls) continue
      const c = x.toolCalls.find((t) => LIEST.has(t.name) && s.toolMeta[t.id]?.status === 'running' && typeof t.arguments.path === 'string')
      return c ? String(c.arguments.path).replace(/\\/g, '/') : null
    }
    return null
  })
}
