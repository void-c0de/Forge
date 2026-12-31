// Verlauf des offenen Chats, einmal gerechnet und so lange behalten, wie sich nichts daran aendert (Chat und Schritte-Fenster teilen ihn).
import { geradeSatz, stuecke, type Gerade, type Stueck } from '../lib/stuecke'
import type { WaitState } from '../../../src/renderer/src/lib/waitphases'
import { haeltAuf } from '../../../src/renderer/src/lib/warteschlange'
import { fehlerKurz } from '../../../src/core/llm/fehlertext'
import { kuerzungenVon } from '../../../src/core/kuerzung'
import { loopNoteText, loopNoteTone, type State } from './reducer'
import { basename, fmtK } from '../lib/format'
import { einstellung } from './taten'

let vor: { teile: unknown[]; raus: Stueck[] } | null = null
export function verlaufVon(s: State): Stueck[] {
  const m = s.session?.messages
  if (!m) return LEER
  const teile = [m, s.session?.runRecords, s.activeRunId, s.toolMeta, s.activeRunId ? s.erinnert[s.activeRunId] : null, s.activeRunId ? s.loopNotes[s.activeRunId] : null, s.activeRunId ? s.syntaxNotes[s.activeRunId] : null, zeigtHinweise(s), s.session?.kuerzungen, s.session ? s.kuerzend[s.session.id] : undefined]
  if (vor && teile.every((t, i) => t === vor!.teile[i])) return vor.raus
  const neu = stuecke({ messages: m, records: s.session?.runRecords, laufId: s.activeRunId, meta: s.toolMeta, erinnert: s.activeRunId ? s.erinnert[s.activeRunId] ?? null : null, hinweise: s.activeRunId ? hinweiseVon(s, s.activeRunId) : [], kuerzungen: kuerzungenVon(s.session?.kuerzungen, s.session ? s.kuerzend[s.session.id] : undefined, m.length) })
  // Unveraenderte Stuecke behalten ihre Identitaet: React zeichnet nur neu, was sich wirklich geaendert hat
  const alt = new Map((vor?.raus ?? []).map((x) => [x.key, x]))
  const raus = neu.map((x) => { const a = alt.get(x.key); return a && gleich(a, x) ? a : x })
  vor = { teile, raus }
  return raus
}
/** Hinweise ans Modell (Denkweise, Waechter …) sind interne Steuerung: nur mit der Einstellung vom PC zu sehen, wie dort. */
const zeigtHinweise = (s: State): boolean => einstellung<boolean>(s.pcSettings, 'ui.showHarnessMessages') === true
/** Was der Harness waehrend des Laufs bemerkt hat; gruene Syntaxpruefungen bleiben still. */
const hinweiseVon = (s: State, id: string): { text: string; warnung: boolean; mehr?: string }[] => [
  ...(zeigtHinweise(s) ? s.loopNotes[id] ?? [] : []).map((n) => ({ text: loopNoteText(n.kind, n.detail), warnung: loopNoteTone(n.kind) === 'warn' })),
  ...(s.syntaxNotes[id] ?? []).filter((n) => !n.ok).slice(-3).map((n) => ({ text: `Syntaxfehler in \`${basename(n.path)}\``, warnung: true, mehr: n.output }))
]
const LEER: Stueck[] = []
function gleich(a: Stueck, b: Stueck): boolean {
  if (a.art !== b.art) return false
  if (a.art === 'ich' && b.art === 'ich') return a.msg === b.msg && a.index === b.index && a.mitten === b.mitten
  if ((a.art === 'text' && b.art === 'text') || (a.art === 'schnitt' && b.art === 'schnitt')) return a.text === b.text
  if (a.art === 'wunsch' && b.art === 'wunsch') return a.zeilen.length === b.zeilen.length && a.zeilen.every((z, i) => z.art === b.zeilen[i]!.art && z.text === b.zeilen[i]!.text)
  if (a.art === 'gruppe' && b.art === 'gruppe') return a.schritte.length === b.schritte.length && a.schritte.every((x, i) => { const y = b.schritte[i]!; return x.key === y.key && x.satz === y.satz && x.aus === y.aus && x.zeile === y.zeile && x.extra === y.extra && x.mal === y.mal })
  if (a.art === 'bilder' && b.art === 'bilder') return a.bilder.length === b.bilder.length && a.bilder.every((x, i) => x.file === b.bilder[i]!.file)
  return a.art === 'ende' && b.art === 'ende' && JSON.stringify(a.ende) === JSON.stringify(b.ende)
}

/** Warten vor dem ersten Wort, in Klartext. */
export function warteSatz(p: WaitState | null): string | undefined {
  if (!p) return undefined
  switch (p.phase) {
    case 'gpu_wait': return `Wartet auf ${p.detail || p.holder || 'freie Grafikkarte'}`
    case 'prep': return p.detail === 'Server-Start' ? 'Der Modell-Server startet' : 'Bereitet sich vor'
    case 'model_loading': return 'Das Modell wird geladen'
    case 'server_busy': return `Der Modell-Server rechnet noch an etwas anderem${p.processed ? `, ${fmtK(p.processed)} Token gelesen` : ''}`
    case 'retry': return p.detail ? `${fehlerKurz(p.detail)}, versucht es noch einmal` : 'Versucht es noch einmal'
    case 'prompt': { const n = p.total ? Math.round((Math.min(p.processed ?? 0, p.total) / p.total) * 100) : 0; return n > 0 && n < 100 ? `Liest den Verlauf, ${n} %` : 'Denkt nach' }
    default: return 'Bereitet sich vor'
  }
}
let gVor: { teile: unknown[]; raus: Gerade | null } | null = null
/** Der eine Satz, was gerade passiert; null = nichts laeuft oder es fliesst gerade Antworttext. */
export function geradeVon(s: State): Gerade | null {
  const id = s.activeRunId
  if (!id || !s.session) return null
  const teile = [s.session.messages, s.toolMeta, s.liveStep, !!s.liveContent, !!s.liveReasoning, s.waitProgress, s.asks, s.permissions, id, s.runs]
  if (gVor && teile.every((t, i) => t === gVor!.teile[i])) return gVor.raus
  const neu = s.session.stats?.pendingCache?.newTokensEst ?? 0
  const raus = geradeSatz({
    messages: s.session.messages, laeuft: s.toolMeta, liveStep: s.liveStep, liveContent: !!s.liveContent, liveReasoning: !!s.liveReasoning,
    warten: s.liveReasoning ? undefined : haeltAuf(s.runs, id, s.permissions, s.asks) ? 'Ein anderer Chat wartet auf deine Antwort' : warteSatz(s.waitProgress) ?? (neu >= 500 ? `Liest ${fmtK(neu)} neue Token` : undefined), frage: s.asks.some((a) => a.runId === id), erlaubnis: s.permissions.some((p) => p.runId === id),
    wartetAufLauf: s.runs.find((r) => r.runId === id)?.status === 'queued'
  })
  gVor = { teile, raus: raus && gVor?.raus && raus.text === gVor.raus.text && raus.call === gVor.raus.call && raus.roh === gVor.raus.roh ? gVor.raus : raus }
  return gVor.raus
}
