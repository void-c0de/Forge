// Welle 47: Etappen-Karte nach jeder beendeten Etappe (PC und App). Reine Anzeige - abgeleitet aus dem gespeicherten Verlauf
// (set_tasks-Aufruf, Etappen-Hinweise "[Harness] Etappe i/n: …", Abschluss "## Fertig – N Etappen" bzw. "## Abgebrochen – Etappe
// i/n"), darum auch nach dem Neuladen eines Chats da. Nichts davon geht ans Modell: der Verlauf bleibt unveraendert (KV-Praefix).
// Ohne Import aus ./types (zieht zod nach) – die App baut ohne die PC-Abhängigkeiten. Gleichheit prüft test/w47-etappen-karten.test.tsx.
export const HARNESS_STAGE_PREFIX = '[Harness] Etappe'
export const TASKS_TOOL = 'set_tasks'
import { isNotOwnMessage } from './prompts/harness-display'

export type StageCardStatus = 'done' | 'running' | 'open' | 'failed'
export interface StageCard {
  /** eindeutig im Verlauf (fuer React-Schluessel und den Sprung der Etappen-Pille) */
  key: string
  /** Index der letzten Nachricht der beendeten Etappe - die Karte steht direkt danach */
  at: number
  /** beendete Etappe (1-basiert) und Gesamtzahl */
  finished: number
  total: number
  ok: boolean
  /** naechste Etappe (laeuft jetzt), fehlt nach der letzten bzw. nach einem Abbruch */
  next?: { n: number; title: string }
  tasks: { title: string; status: StageCardStatus }[]
}

const HINT_RE = new RegExp(`^${HARNESS_STAGE_PREFIX.replace(/[[\]]/g, '\\$&')} (\\d+)/(\\d+): ([\\s\\S]*?)\\. Dateien: `)
const FINISH_RE = /^## Fertig – (\d+) Etappen/
const ABORT_RE = /^## Abgebrochen – Etappe (\d+)\/(\d+)/
/** Was die Karten brauchen (PC- und App-Nachrichten passen beide). */
export interface StageMsg { role: string; content: string; toolCalls?: { name: string; arguments?: Record<string, unknown> }[] }

function plannedTitles(m: StageMsg): string[] | null {
  for (const c of m.toolCalls ?? []) {
    if (c.name !== TASKS_TOOL || c.arguments?.todo === true) continue
    const raw = c.arguments?.tasks
    if (!Array.isArray(raw) || raw.length === 0) continue
    return raw.map((t) => (typeof t === 'string' ? t : String((t as { title?: unknown })?.title ?? '')).trim())
  }
  return null
}

function card(at: number, finished: number, total: number, ok: boolean, titles: string[], next?: number): StageCard {
  const title = (n: number): string => titles[n - 1] || `Etappe ${n}`
  const tasks = Array.from({ length: total }, (_, k) => {
    const n = k + 1
    const status: StageCardStatus = n < finished ? 'done' : n === finished ? (ok ? 'done' : 'failed') : n === next ? 'running' : 'open'
    return { title: title(n), status }
  })
  return { key: `stage-${at}-${finished}`, at, finished, total, ok, ...(next ? { next: { n: next, title: title(next) } } : {}), tasks }
}

/** Alle Etappen-Karten eines Verlaufs (in Reihenfolge). Todo-Listen (set_tasks mit todo) haben keine Etappen -> keine Karten. */
export function stageCards(messages: readonly StageMsg[]): StageCard[] {
  const out: StageCard[] = []
  let titles: string[] = []
  let cur = 0
  let total = 0
  messages.forEach((m, i) => {
    if (m.role === 'user') {
      const h = HINT_RE.exec(m.content)
      if (h) {
        const k = Number(h[1])
        total = Number(h[2])
        if (!titles[k - 1]) titles[k - 1] = h[3].trim()
        if (cur > 0 && k > cur) out.push(card(i - 1, cur, total, true, titles, k))
        cur = k
        return
      }
      // neuer Auftrag des Benutzers: Etappen des vorigen Laufs sind vorbei
      if (!isNotOwnMessage(m as { role: 'user'; content: string })) { cur = 0; total = 0; titles = [] }
      return
    }
    if (m.role !== 'assistant') return
    const planned = plannedTitles(m)
    if (planned) titles = planned
    if (cur === 0) return
    const fin = FINISH_RE.exec(m.content)
    if (fin) { out.push(card(i - 1, cur, total || Number(fin[1]), true, titles)); cur = 0; return }
    const ab = ABORT_RE.exec(m.content)
    if (ab) { out.push(card(i - 1, Number(ab[1]), Number(ab[2]), false, titles)); cur = 0 }
  })
  return out
}

/** Kopfzeile der Karte, z. B. "Etappe 3/6 fertig – weiter mit 4: Tests ergänzen". */
export function stageCardText(c: StageCard): string {
  if (!c.ok) return `Etappe ${c.finished}/${c.total} nicht abgeschlossen`
  if (c.next) return `Etappe ${c.finished}/${c.total} fertig – weiter mit ${c.next.n}: ${c.next.title}`
  return `Alle ${c.total} Etappen fertig`
}

/** Karten den angezeigten Eintraegen zuordnen: Karte nach dem letzten Eintrag mit Nachrichtenindex <= at. */
export function stageCardsByEntry(cards: readonly StageCard[], entryIndices: readonly number[]): Map<number, StageCard[]> {
  const map = new Map<number, StageCard[]>()
  for (const c of cards) {
    let best = -1
    for (let p = 0; p < entryIndices.length; p++) if (entryIndices[p] <= c.at) best = p; else break
    if (best < 0) continue
    map.set(best, [...(map.get(best) ?? []), c])
  }
  return map
}
