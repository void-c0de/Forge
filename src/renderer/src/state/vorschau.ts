// Vorschau in der Oberflaeche: welche Seite der offene Chat zeigt, Zeitleiste, Notizen, von selbst oeffnen. Der Hauptprozess fuehrt
// (main/preview-wire.ts), hier steht nur, was gerade zu sehen ist. Die Seite selbst liegt in components/vorschau/Rahmen.tsx.
import { useEffect, useSyncExternalStore } from 'react'
import type { HaengerStand, NotizOp, PunktAnsicht, SeitenFrage, SeitenNotiz, VorschauApi, VorschauEreignis, VorschauPunkt, VorschauStand } from '../../../core/vorschau-types'
import { getApi } from './api'
import { isOverlay } from './layout'
import { dismissToast, errText, getState, openPanel, patchState, toast, useStore } from './store'

export interface Stand extends VorschauStand {
  sessionId: string | null
  geladen: boolean
  /** gezeigter Punkt der Zeitleiste; null = „Jetzt“ */
  punkt: string | null
  ansicht: PunktAnsicht | null
  /** Handy-Breite */
  schmal: boolean
  /** „Zeigen und ändern“ ist an */
  zeigen: boolean
  /** das Notizfeld steht offen (der Pfeil bleibt so lange gedrueckt) */
  schreibt: boolean
  /** offene Notiz (Faden) */
  offen: number | null
  /** erhoeht sich, wenn die Seite neu geladen werden soll */
  neu: number
  /** eine Adresse ausserhalb dieses PCs, zu der die Seite wollte */
  gesperrt: string | null
  /** Server im Internet, von denen die Seite Teile nachladen wollte. Bleibt beim Neuladen stehen, bis der Hauptprozess Neues weiss. */
  fehltNetz: string[]
  /** davon schon weggeklickt (gilt fuer diesen Chat) */
  netzWeg: string[]
  fehler: string[]
  /** alert() der Seite, neueste zuletzt */
  hinweise: string[]
  /** die Seite wollte drucken */
  drucken: boolean
  /** confirm() bzw. prompt(): die Seite wartet auf die Antwort */
  frage: SeitenFrage | null
  /** die Seite antwortet nicht mehr ('ja') bzw. ihr Prozess wurde deshalb beendet */
  haengt: Exclude<HaengerStand, 'nein'> | null
}
/** Was mit dem Neuladen verschwindet. */
const SEITE_NEU = { gesperrt: null, fehler: [], hinweise: [], drucken: false, frage: null, haengt: null } satisfies Partial<Stand>
const SCHMAL = 'forge.vorschau.schmal'
const gemerktSchmal = (): boolean => { try { return localStorage.getItem(SCHMAL) === '1' } catch { return false } }
const LEER: Omit<Stand, 'schmal'> = { sessionId: null, geladen: false, ziel: null, zu: false, notizen: [], punkte: [], seiten: [], punkt: null, ansicht: null, zeigen: false, schreibt: false, offen: null, neu: 0, fehltNetz: [], netzWeg: [], ...SEITE_NEU }
let stand: Stand = { ...LEER, schmal: false }
const hoerer = new Set<() => void>()
export const vorschauStand = (): Stand => stand
export function setzeVorschau(p: Partial<Stand>): void { stand = { ...stand, ...p }; hoerer.forEach((f) => f()) }
export function useVorschau<T>(sel: (s: Stand) => T): T {
  return useSyncExternalStore((f) => { hoerer.add(f); return () => hoerer.delete(f) }, () => sel(stand), () => sel(stand))
}
export const vorschauApi = (): VorschauApi | undefined => (getApi() as { vorschau?: VorschauApi }).vorschau

const offenerChat = (): string | null => getState().session?.id ?? null

export async function ladeVorschau(sessionId: string | null): Promise<void> {
  if (!sessionId) { setzeVorschau({ ...LEER, schmal: stand.schmal }); return }
  if (stand.sessionId !== sessionId) setzeVorschau({ ...LEER, schmal: stand.schmal, sessionId })
  try {
    const s = await vorschauApi()?.stand(sessionId)
    if (s && offenerChat() === sessionId) setzeVorschau({ ...s, sessionId, geladen: true })
  } catch { /* Chat gerade geloescht */ }
}

// ---- von selbst oeffnen ----
function vonSelbst(e: Extract<VorschauEreignis, { was: 'ziel' }>): void {
  const s = getState()
  if (!e.neu || s.settings.ui?.vorschauAuto === false || stand.zu) return
  // Nur aufmachen, wenn rechts Platz ist und nichts anderes offen: nie etwas verdecken oder wegschieben, das der Benutzer gerade ansieht
  if (s.panel || isOverlay() || s.settingsOpen || s.memoryOpen) return
  openPanel('vorschau')
}
/** Seitenfenster zugemacht, waehrend die Vorschau zu sehen war: in diesem Chat nicht mehr von selbst oeffnen (layout.ts closePanel). */
export function vorschauZugemacht(): void {
  const id = stand.sessionId
  if (!id || !stand.ziel || stand.zu) return
  setzeVorschau({ zu: true })
  void vorschauApi()?.zu({ sessionId: id, zu: true }).catch(() => undefined)
}

function ereignis(e: VorschauEreignis): void {
  if (e.was === 'taste') {
    // Taste in der Seite, die Forge meint: so behandeln, als waere sie im Fenster gedrueckt worden
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrl, shiftKey: e.shift, altKey: e.alt, metaKey: e.meta, bubbles: true, cancelable: true }))
    return
  }
  if (e.was === 'gesperrt') { setzeVorschau({ gesperrt: e.url }); return }
  if (e.was === 'fehltNetz') { setzeVorschau({ fehltNetz: e.hosts }); return }
  if (e.was === 'hinweis') { setzeVorschau(e.drucken ? { drucken: true } : { hinweise: [...stand.hinweise, e.text || '(leer)'].slice(-20) }); return }
  if (e.was === 'frage') { setzeVorschau({ frage: e.frage }); return }
  if (e.was === 'frageWeg') { if (stand.frage?.id === e.id) setzeVorschau({ frage: null }); return }
  if (e.was === 'haengt') { setzeVorschau({ haengt: e.stand === 'nein' ? null : e.stand }); return }
  if (e.sessionId !== stand.sessionId) return
  switch (e.was) {
    case 'ziel':
      setzeVorschau({ ziel: e.ziel, seiten: [], ...(e.neu ? { ...SEITE_NEU, punkt: null, ansicht: null, offen: null } : {}) })
      vonSelbst(e)
      return
    case 'verlauf': setzeVorschau({ punkte: e.punkte, ...(stand.punkt && !e.punkte.some((p) => p.id === stand.punkt) ? { punkt: null, ansicht: null } : {}) }); return
    case 'notizen': setzeVorschau({ notizen: e.notizen, ...(stand.offen && !e.notizen.some((n) => n.id === stand.offen) ? { offen: null } : {}) }); return
    case 'laden': if (stand.ziel?.art === (e.art === 'datei' ? 'seite' : 'server')) neuLaden(); return
  }
}
/** Einmal in App: laedt den Stand des offenen Chats und hoert auf den Hauptprozess. */
export function useVorschauStart(): void {
  const id = useStore((s) => s.session?.id ?? null)
  useEffect(() => { setzeVorschau({ schmal: gemerktSchmal() }); return vorschauApi()?.onEreignis(ereignis) }, [])
  useEffect(() => { void ladeVorschau(id) }, [id])
}

// ---- Bedienung ----
export const neuLaden = (): void => setzeVorschau({ ...SEITE_NEU, neu: stand.neu + 1 })
/** Antwort auf die Frage der Seite; stumm = weitere Fragen bis zum Neuladen gleich ablehnen. */
export function beantworteFrage(ok: boolean, text?: string, stumm?: boolean): void {
  const f = stand.frage
  if (!f) return
  setzeVorschau({ frage: null })
  void vorschauApi()?.antwort({ id: f.id, ok, ...(text === undefined ? {} : { text }), ...(stumm ? { stumm } : {}) }).catch(() => undefined)
}
export function handyBreite(an = !stand.schmal): void {
  setzeVorschau({ schmal: an })
  try { localStorage.setItem(SCHMAL, an ? '1' : '0') } catch { /* nur Bequemlichkeit */ }
}
export async function oeffneAdresse(adresse: string): Promise<boolean> {
  const id = stand.sessionId
  if (!id) return false
  try {
    const r = await vorschauApi()!.oeffne({ sessionId: id, adresse })
    if (r.ziel) { setzeVorschau({ ziel: r.ziel, ...SEITE_NEU, punkt: null, ansicht: null, seiten: [], zu: false }); return true }
    toast(r.fehler ?? 'Diese Adresse geht nicht.', 'error', r.extern ? { action: { label: 'Im Browser öffnen', run: () => imBrowser(r.extern) } } : {})
  } catch (e) { toast(errText(e), 'error') }
  return false
}
/** HTML-Datei des Projekts im Reiter „Vorschau“ zeigen (Datei-Menue, Screenshot gross). */
export async function zeigeSeite(pfad: string): Promise<void> { if (await oeffneAdresse(pfad)) openPanel('vorschau') }
export function imBrowser(url?: string): void {
  void vorschauApi()?.extern(url ? { url } : { sessionId: stand.sessionId ?? '' }).catch((e: unknown) => toast(errText(e), 'error'))
}
export async function screenshotInChat(): Promise<void> {
  const id = stand.sessionId
  if (!id) return
  try {
    const r = await vorschauApi()!.aufnahme({ sessionId: id })
    if (!r) { toast('Gerade ist keine Seite zu sehen, von der es ein Bild geben könnte.', 'error'); return }
    const s = getState().session
    if (s?.id === id) patchState({ session: { ...s, messages: [...s.messages, r.msg] } })
  } catch (e) { toast(errText(e), 'error') }
}

// ---- Zeitleiste ----
let gefragt = 0
/** Stand zeigen; der letzte Punkt ist „Jetzt“ (die Seite, wie sie gerade ist). */
export async function zeigePunkt(id: string | null): Promise<void> {
  const nr = ++gefragt
  if (!id || id === stand.punkte.at(-1)?.id) { setzeVorschau({ punkt: null, ansicht: null }); return }
  setzeVorschau({ punkt: id, zeigen: false, offen: null })
  try {
    const a = await vorschauApi()!.punkt({ sessionId: stand.sessionId!, id })
    if (nr === gefragt) setzeVorschau({ ansicht: a })
  } catch (e) { if (nr === gefragt) setzeVorschau({ ansicht: { satz: errText(e) } }) }
}
const punktText = (p: VorschauPunkt | undefined): string => p?.t ?? ''
export async function abHierWeiter(): Promise<void> {
  const id = stand.punkt
  const sessionId = stand.sessionId
  if (!id || !sessionId) return
  const name = punktText(stand.punkte.find((p) => p.id === id))
  try {
    const r = await vorschauApi()!.zurueck({ sessionId, id })
    setzeVorschau({ punkt: null, ansicht: null })
    const rest = r.konflikte.length ? ` ${r.konflikte.length === 1 ? `${r.konflikte[0]} blieb` : `${r.konflikte.length} Dateien blieben`}, wie ${r.konflikte.length === 1 ? 'sie ist' : 'sie sind'}: seitdem von Hand geändert.` : ''
    if (!r.dateien.length) { toast(rest ? `Nichts geändert.${rest}` : 'Die Dateien sind schon auf diesem Stand.'); return }
    toast(`Stand „${name}“ wiederhergestellt.${rest}`, 'info', {
      ms: 12_000, key: 'vorschau-zurueck',
      action: { label: 'Rückgängig', run: () => { void vorschauApi()!.zurueckWeg({ sessionId, rueck: r.rueck }).then((x) => { if (x.konflikte.length) toast(`${x.konflikte.join(', ')} wurde inzwischen geändert und bleibt so.`, 'error') }, (e: unknown) => toast(errText(e), 'error')) } }
    })
  } catch (e) { toast(errText(e), 'error') }
}

// ---- Notizen ----
export const offeneNotizen = (l: readonly SeitenNotiz[] = stand.notizen): SeitenNotiz[] => l.filter((n) => n.st !== 'zu')
export async function notiz(op: NotizOp): Promise<SeitenNotiz[] | null> {
  const sessionId = stand.sessionId
  if (!sessionId) return null
  const s = getState()
  try {
    const l = await vorschauApi()!.notiz({ sessionId, op, lauf: { mode: s.mode, ...(s.model ? { model: s.model } : {}) } })
    if (stand.sessionId === sessionId) setzeVorschau({ notizen: l })
    return l
  } catch (e) { toast(errText(e), 'error'); return null }
}
export function loescheNotiz(n: SeitenNotiz): void {
  const platz = stand.notizen.findIndex((x) => x.id === n.id)
  setzeVorschau({ offen: null })
  void notiz({ op: 'weg', id: n.id }).then((l) => { if (l && !l.some((x) => x.id === n.id)) toast('Notiz gelöscht', 'info', { action: { label: 'Rückgängig', run: () => void notiz({ op: 'zurueck', notiz: n, platz }) }, ms: 8000 }) })
}
export function erledigeNotiz(n: SeitenNotiz): void {
  setzeVorschau({ offen: null })
  void notiz({ op: 'stand', staende: { [n.id]: 'zu' } })
  toast('Notiz erledigt', 'info', { action: { label: 'Rückgängig', run: () => void notiz({ op: 'stand', staende: { [n.id]: n.st } }) }, ms: 8000 })
}
export function alleErledigt(): void {
  const alt = offeneNotizen().filter((n) => n.st !== 'arbeitet')
  void notiz({ op: 'stand', staende: Object.fromEntries(alt.map((n) => [n.id, 'zu' as const])) })
  toast('Alle Notizen erledigt', 'info', { action: { label: 'Rückgängig', run: () => void notiz({ op: 'stand', staende: Object.fromEntries(alt.map((n) => [n.id, n.st])) }) }, ms: 8000 })
}
/** Hinweis „3 gemerkt, noch nicht gesendet“ weg, sobald sie unterwegs sind. */
const gemerktWeg = (): void => { for (const t of getState().toasts) if (t.key === 'notizen-gemerkt') dismissToast(t.id) }
export const alleSenden = (): void => { gemerktWeg(); void notiz({ op: 'senden' }) }
/** Zur Marke springen (Klick auf die Notiz im Chat bzw. in der Liste). */
export function zeigeNotiz(id: number): void {
  if (getState().panel !== 'vorschau') openPanel('vorschau')
  if (!stand.notizen.some((n) => n.id === id)) { toast('Diese Notiz gibt es nicht mehr.'); return }
  setzeVorschau({ punkt: null, ansicht: null, zeigen: false, offen: id })
}
/** Pfeil neben der Adresse, Strg Umschalt C. */
export function zeigenUmschalten(an = !(stand.zeigen || stand.schreibt)): void {
  if (!an) { setzeVorschau({ zeigen: false, schreibt: false }); return }
  if (getState().panel !== 'vorschau') openPanel('vorschau')
  if (!stand.ziel) { toast('Erst wenn hier eine Webseite offen ist, kannst du darauf zeigen.'); return }
  setzeVorschau({ punkt: null, ansicht: null, offen: null, zeigen: true })
}
