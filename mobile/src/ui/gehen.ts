// Wege durch die App: Seiten der Leiste, Chat auf und zu, neuer Chat. Alles Bewegte macht ui/ebenen.ts.
import type { Screen } from '../state/reducer'
import { createSession, getState, go, openSession, send } from '../state/store'
import { startModus } from '../state/startmodus'
import { setzeWeiterbau } from '../state/weiterbau'
import { fensterZu, melde, menueZu, meldungWeg, schliesseOberstes } from '../state/ui'
import { chatHinaus, type Tab } from './ebenen'

export const tabVon = (s: Screen): Tab => (s === 'bg' || s === 'mem' || s === 'set' ? s : 'sessions')
export const verbunden = (): boolean => getState().conn === 'connected'

export function gehTab(t: Tab): void {
  fensterZu(); menueZu(); meldungWeg()
  const s = getState().screen
  if (s === 'chat' && t === 'sessions') { zurListe(); return }
  if (tabVon(s) === t && s !== 'chat') { document.querySelector(`[data-ebene="${t}"] .sc`)?.scrollTo({ top: 0, behavior: 'smooth' }); return }
  go(t)
}
export function zurListe(): void { (document.activeElement as HTMLElement | null)?.blur?.(); chatHinaus(() => go('sessions')) }

export function oeffneChat(id: string): void {
  const s = getState()
  fensterZu(); menueZu()
  go('chat')
  // Ohne Verbindung merkt sich der Store den Wunsch: der Chat laedt, sobald der PC da ist
  if (verbunden() || s.session?.id !== id) void openSession(id)
}
/** Neuer Chat (cwd '' = ohne Projekt). Ein leerer neuer Chat je Ort genuegt: der PC macht den vorhandenen wieder auf. */
/** false = ging nicht (kein PC, Anlegen fehlgeschlagen): der Text gehoert dann zurueck ins Feld. */
export async function neuerChat(cwd = '', text = ''): Promise<boolean> {
  if (!verbunden()) { melde('Sobald dein PC da ist, geht es weiter'); return false }
  fensterZu(); menueZu()
  const vor = getState().session?.id
  await createSession(cwd, await startModus())
  const s = getState().session
  if (!s || (s.id === vor && getState().screen !== 'chat')) return false
  return text ? send(text) : true
}
/** Welle 85 „Weiterbauen“: neuer Chat am Ort der Arbeit (Projekt des Eintrags, sonst ohne Ordner); der Eintrag hängt an der ersten Nachricht. */
export async function weiterbauen(p: { id: string; title: string; project: string | null }): Promise<void> {
  if (!verbunden()) { melde('Sobald dein PC da ist, geht es weiter'); return }
  fensterZu(); menueZu()
  const vor = getState().session?.id
  await createSession(p.project ?? '', await startModus(), p.id)
  const s = getState().session
  if (!s || (s.id === vor && getState().screen !== 'chat')) return
  setzeWeiterbau(s.id, { id: p.id, titel: p.title })
}
/** Zurueck-Taste: erst was obenauf liegt, dann der Chat, dann die Startseite. false = nichts mehr offen (App in den Hintergrund). */
export function zurueck(): boolean {
  if (schliesseOberstes()) return true
  const f = document.activeElement as HTMLElement | null
  if (f?.matches?.('textarea,input') && document.querySelector('.ph')?.classList.contains('kb')) { f.blur(); return true }
  const s = getState().screen
  if (s === 'chat') { zurListe(); return true }
  if (tabVon(s) !== 'sessions') { go('sessions'); return true }
  if (s === 'pair' && getState().verbindung.pc) { go('sessions'); return true }
  return false
}
