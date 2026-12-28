// Abgeschickt, aber nicht beim PC angekommen (kurz keine Verbindung) oder fuer spaeter eingereiht: steht je Chat im privaten App-Speicher, denn
// Android beendet die App oft von selbst. Dieselbe Liste wie am PC (src/core/nachzuegler.ts). Was ein Auftrag am PC schon hat, fuehrt der PC weiter.
import { nachzueglerSpeicher, setzeOffene, vergissNachzuegler } from '../../../src/core/nachzuegler'
import type { OffeneNachricht } from '../../../src/core/types'
import { vergissAnhaenge } from './anhang'
import { setDraft } from './entwurf'
import { vergissZitate } from './zitat'

const SPEICHER = 'forge.offen'
const CHATS = 30
const UHR_MS = 120_000 // so weit duerfen die Uhren von Handy und PC auseinanderliegen
type Alle = Record<string, OffeneNachricht[]>
const lies = (): Alle => { try { return JSON.parse(localStorage.getItem(SPEICHER) ?? '{}') as Alle } catch { return {} } }
let alle: Alle = {}

nachzueglerSpeicher((chat, offen) => {
  const bleibt = offen.filter((n) => !n.lauf)
  if (!bleibt.length && !alle[chat]) return
  const next = { ...alle }
  delete next[chat]
  if (bleibt.length) next[chat] = bleibt // zuletzt benutzte Chats stehen hinten
  alle = Object.fromEntries(Object.entries(next).slice(-CHATS))
  try { localStorage.setItem(SPEICHER, JSON.stringify(alle)) } catch { /* Speicher voll: bleibt bis zum Schließen */ }
}, UHR_MS)

/** Beim Start der App (und in Tests nach einem gespielten Neustart). */
export function ladeOffene(): void {
  alle = lies()
  try { setzeOffene(Object.fromEntries(Object.entries(alle).map(([id, offen]) => [id, { offen }])), new Set()) } catch { alle = {} }
}
ladeOffene()

/** Chat geloescht (oder vom PC getrennt): Text, Zitate und Wartendes dieser Chats gehen mit. */
export function vergissChats(ids: readonly string[]): void {
  for (const id of ids) { setDraft(id, ''); vergissNachzuegler(id) }
  vergissZitate(ids)
  vergissAnhaenge(ids)
}
