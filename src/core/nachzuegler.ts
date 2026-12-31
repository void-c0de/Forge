// Eigene Nachrichten, die (noch) nicht beim Modell sind: nicht zugestellt, unterwegs, eingereiht oder wartend im laufenden Auftrag. Fenster und
// Handy fuehren dieselbe Liste (dieses Stueck) und schreiben sie auf ihre Platte, damit weder Chatwechsel noch Stopp, Fehler oder Neustart etwas
// verlieren. Gezeigt werden sie als „Nicht zugestellt“ mit „Neu senden“ - von selbst geht nach einem Neustart nichts hinaus.
import type { ChatMessage, OffeneNachricht, RunEvent } from './types'
import { visibleUserText } from './prompts/harness-display'

type Liste = readonly OffeneNachricht[]
const LEER: Liste = []
const fehl: Record<string, Liste> = {}
const wartend: Record<string, Liste> = {}
/** Auftrag -> seine Nachricht, bis der Hauptprozess sie im Verlauf hat. */
const unterwegs = new Map<string, { chat: string; n: OffeneNachricht }>()
let schreibe: (chat: string, offen: OffeneNachricht[]) => void = () => undefined
let uhrMs = 0
/** Einmal beim Start: wohin geschrieben wird. uhr = so viel darf die Uhr des anderen Geraets abweichen (Handy und PC). */
export function nachzueglerSpeicher(f: typeof schreibe, uhr = 0): void { schreibe = f; uhrMs = uhr }
const dateiname = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function speichere(chat: string): void {
  const weg = [...unterwegs].filter(([, x]) => x.chat === chat).map(([lauf, x]) => ({ ...x.n, lauf }))
  schreibe(chat, [...(fehl[chat] ?? LEER), ...weg, ...(wartend[chat] ?? LEER)])
}
/** Eingereihte und im Auftrag wartende Nachrichten eines Chats (die Listen selbst fuehrt der Store). */
export function merkeWartende(chat: string, liste: Liste): void {
  if (!liste.length && !wartend[chat]?.length) return
  wartend[chat] = liste
  speichere(chat)
}
/** Der Auftrag ist bestellt; bis die Nachricht im Verlauf steht, gehoert sie noch uns. */
export function merkeUnterwegs(lauf: string, chat: string, n: OffeneNachricht): void {
  unterwegs.set(lauf, { chat, n })
  speichere(chat)
}
/** Auftrag zurueckgenommen (Rückgängig, Bearbeiten): der Text steht schon wieder im Eingabefeld. */
export function vergissUnterwegs(lauf: string): void {
  const x = unterwegs.get(lauf)
  if (!x) return
  unterwegs.delete(lauf)
  speichere(x.chat)
}
/** Ereignis eines Auftrags: angekommen -> vergessen; vorher gescheitert oder gestoppt -> nicht zugestellt. Liefert dann den Chat und die Nachricht. */
export function unterwegsNach(e: Pick<RunEvent, 'runId'> & { type: string; message?: unknown; status?: unknown; fatal?: unknown }): { chat: string; n: OffeneNachricht } | null {
  const x = unterwegs.get(e.runId)
  if (!x) return null
  const m = e.type === 'message' ? (e.message as ChatMessage | undefined) : undefined
  const da = m?.role === 'user' && m.runId === e.runId
  if (!da && e.type !== 'done' && !(e.type === 'error' && e.fatal)) return null
  vergissUnterwegs(e.runId)
  if (da || (e.type === 'done' && e.status !== 'aborted')) return null
  return { chat: x.chat, n: nichtZugestellt(x.chat, x.n) }
}
export function nichtZugestellt(chat: string, n: OffeneNachricht): OffeneNachricht {
  const l = fehl[chat] ?? LEER
  const { lauf: _lauf, ...rest } = n
  let at = n.at
  while (l.some((x) => x.at === at && x.text !== n.text)) at++ // createdAt ist die Kennung der Zeile
  fehl[chat] = [...l.filter((x) => x.at !== at), { ...rest, at }]
  speichere(chat)
  return { ...rest, at }
}
export const nichtZugestellteVon = (chat: string): Liste => fehl[chat] ?? LEER
/** Neu gesendet, zurueckgeholt oder verworfen. */
export function holeNichtZugestellte(chat: string, at: number): OffeneNachricht | undefined {
  const n = fehl[chat]?.find((x) => x.at === at)
  if (!n) return undefined
  fehl[chat] = fehl[chat]!.filter((x) => x !== n)
  speichere(chat)
  return n
}
/** So steht sie im Chat: „Nicht zugestellt“. */
export const nichtZugestellteZeile = (n: OffeneNachricht): ChatMessage => ({ role: 'user', content: n.text, createdAt: n.at, delivery: 'failed', ...(n.dateien?.length ? { attachments: n.dateien.map(dateiname) } : {}), ...(n.bilder?.length ? { images: n.bilder } : {}), ...(n.zitate ? { zitate: n.zitate } : {}) })
/** Verlauf vom Hauptprozess, dahinter was in diesem Chat nicht zugestellt ist. Steht der Text dort doch schon (kam also an), faellt er hier weg. */
export function mitNichtZugestellten<S extends { id: string; messages: { role: string; content: string; createdAt?: number }[] }>(s: S): S {
  const l = fehl[s.id]
  if (!l?.length) return s
  const offen = l.filter((n) => !s.messages.some((m) => m.role === 'user' && (m.createdAt ?? 0) >= n.at - uhrMs && visibleUserText(m.content).trim() === n.text.trim()))
  if (offen.length < l.length) { fehl[s.id] = offen; speichere(s.id) }
  return offen.length ? { ...s, messages: [...s.messages, ...offen.map(nichtZugestellteZeile)] as S['messages'] } : s
}
/** Beim Start: was beim letzten Mal nicht mehr hinausging. laeuft: Auftraege, die der Hauptprozess noch hat (Fenster nur neu geladen). */
export function setzeOffene(e: Record<string, { offen?: Liste }>, laeuft: ReadonlySet<string>): void {
  for (const [chat, x] of Object.entries(e)) for (const n of x.offen ?? []) if (!n.lauf || !laeuft.has(n.lauf)) nichtZugestellt(chat, n)
}
/** Chat geloescht. */
export function vergissNachzuegler(chat: string): void {
  if (!fehl[chat] && !wartend[chat]) return
  delete fehl[chat]
  delete wartend[chat]
  speichere(chat)
}
/** Nur fuer Tests. */
export function leereNachzueglerFuerTests(): void { for (const r of [fehl, wartend]) for (const k of Object.keys(r)) delete r[k]; unterwegs.clear() }
