// Welle 83: „Gelöschte Chats zurückholen“ (Alle Befehle). Forge hebt geloeschte Chats 30 Tage im Papierkorb auf (main/papierkorb.ts); hier holt man
// sie zurueck oder loescht sie sofort endgueltig. Dazu die Frage beim Ausschalten der Einstellung.
import React, { useEffect, useRef, useState } from 'react'
import { TRASH_KEEP_MS, type TrashedChat } from '../../../core/types'
import { getApi } from '../state/api'
import { errText, getState, openSession, restoreTrashedSession, toast, TRASH_KEY, useStore } from '../state/store'
import { chatTitel, projectDisplayName, relativeTime } from '../lib/history'
import { OHNE_PROJEKT, projektVon } from '../lib/leiste'
import { registerPaletteItems } from '../lib/palette'
import { Button } from './ui/Button'
import Dialog from './ui/Dialog'
import { fragen } from './ui/Frage'

const TAG_MS = 86_400_000
const TAGE = Math.round(TRASH_KEEP_MS / TAG_MS)
/** So viele stehen sofort da, der Rest kommt mit „Mehr“ (ein ganzes Projekt kann hunderte Chats haben). */
const SEITE = 60
const hebtAuf = (): boolean => getState().settings.ui.keepDeletedChats !== false
let zeigen: (() => void) | null = null
export function openGeloeschte(): void { zeigen?.() }
registerPaletteItems(() => (getApi().sessions.trashList ? [{
  id: 'act:papierkorb', section: 'aktion', label: 'Gelöschte Chats zurückholen', detail: hebtAuf() ? `Forge hebt sie ${TAGE} Tage auf` : 'Aufheben ist ausgeschaltet',
  keywords: 'papierkorb geloeschte unterhaltungen wiederherstellen wiederfinden rueckgaengig endgueltig loeschen', run: openGeloeschte
}] : []))

export const nochTage = (bis: number, now: number): string => { const t = Math.min(TAGE, Math.max(1, Math.ceil((bis - now) / TAG_MS))); return `noch ${t} ${t === 1 ? 'Tag' : 'Tage'}` }
export const wannGeloescht = (at: number, now: number): string => { const w = relativeTime(at, now); return `gelöscht ${/^\d/.test(w) ? 'am ' : ''}${w}` }
const kurz = (t: string): string => (t.length > 48 ? `${t.slice(0, 47)}…` : t)

/** Beim Ausschalten von „Gelöschte Chats 30 Tage aufheben“: Was schon im Papierkorb liegt, jetzt loeschen? Ohne ein Ja bleibt es bis zum Ende seiner Frist. */
export async function fragVorhandene(): Promise<void> {
  const api = getApi().sessions
  if (hebtAuf()) return // liess sich nicht speichern oder ist schon wieder an
  try {
    const da = (await api.trashList?.()) ?? []
    if (!da.length || !api.purge) return
    const einer = da.length === 1
    if (!(await fragen({
      titel: einer ? 'Den gelöschten Chat jetzt endgültig löschen?' : `${da.length} gelöschte Chats jetzt endgültig löschen?`,
      text: `Forge hat ${einer ? 'ihn' : 'sie'} noch aufgehoben. Behältst du ${einer ? 'ihn, bleibt er' : 'sie, bleiben sie'} bis zum Ende ${einer ? 'seiner' : 'ihrer'} ${TAGE} Tage unter „Alle Befehle“, „Gelöschte Chats zurückholen“.`,
      ja: 'Jetzt löschen', nein: 'Behalten', weg: true, vorsicht: true
    }))) return
    const weg = await api.purge(da.map((c) => c.id))
    if (weg.length < da.length) toast(`${da.length - weg.length} von ${da.length} Chats ließen sich gerade nicht löschen. Versuch es über „Gelöschte Chats zurückholen“ noch einmal.`, 'error')
    else toast(einer ? 'Endgültig gelöscht.' : `${da.length} Chats endgültig gelöscht.`)
  } catch (e) { toast(`Löschen fehlgeschlagen: ${errText(e)}`, 'error') }
}

export default function GeloeschteChats(): React.JSX.Element | null {
  const [liste, setListe] = useState<TrashedChat[] | null>(null)
  const [mehr, setMehr] = useState(SEITE)
  const [arbeitet, setArbeitet] = useState<string | null>(null)
  const namen = useStore((s) => s.settings.ui.projectNames)
  const an = useStore((s) => s.settings.ui.keepDeletedChats !== false)
  const inhalt = useRef<HTMLDivElement>(null)
  const lade = async (oeffnen = false): Promise<void> => {
    try { const da = (await getApi().sessions.trashList?.()) ?? []; setListe((alt) => (alt || oeffnen ? da : alt)) } catch (e) { toast(`Laden fehlgeschlagen: ${errText(e)}`, 'error') }
  }
  useEffect(() => {
    zeigen = () => { setMehr(SEITE); void lade(true) }
    return () => { zeigen = null }
  }, [])
  // Solange das Fenster offen ist, loescht oder holt das Handy vielleicht auch gerade einen
  const offen = liste !== null
  const chats = useStore((s) => s.sessions)
  useEffect(() => { if (offen) void lade() }, [chats]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!liste) return null
  const now = Date.now()
  const ortName = (p: string): string => (p ? projectDisplayName(p, namen) : OHNE_PROJEKT)

  /** Zeile weg: Der Fokus geht auf denselben Knopf der naechsten Zeile, sonst laege er im Nichts. */
  const raus = (id: string, knopf: 'holen' | 'weg'): void => {
    const i = liste.findIndex((x) => x.id === id)
    setListe((l) => l?.filter((x) => x.id !== id) ?? null)
    setTimeout(() => {
      const z = inhalt.current?.querySelectorAll<HTMLElement>('.weg-zeile')
      const ziel = z?.[Math.min(i, z.length - 1)]?.querySelector<HTMLElement>(`[data-tat="${knopf}"]`) ?? inhalt.current?.closest<HTMLElement>('[role="dialog"]')
      if (!document.activeElement || document.activeElement === document.body) ziel?.focus({ preventScroll: true })
    }, 0)
  }
  const holen = async (c: TrashedChat): Promise<void> => {
    setArbeitet(c.id)
    const ok = await restoreTrashedSession(c.id, false, { quiet: true })
    setArbeitet(null)
    if (!ok) { void lade(); return } // der Grund steht schon als Hinweis da
    raus(c.id, 'holen')
    const s = getState().sessions.find((x) => x.id === c.id)
    const wo = s?.archived ? 'steht wieder unten im Archiv' : `steht wieder unter „${ortName(s ? projektVon(s, getState().projects) : c.project)}“`
    toast(`„${kurz(chatTitel(c.title))}“ ${wo}.`, 'success', { key: TRASH_KEY, ms: 6000, action: { label: 'Öffnen', run: () => { setListe(null); void openSession(c.id) } } })
  }
  const weg = async (c: TrashedChat): Promise<void> => {
    const titel = kurz(chatTitel(c.title))
    if (!(await fragen({ titel: `„${titel}“ endgültig löschen?`, text: 'Verlauf und Bilder sind danach weg. Das lässt sich nicht zurücknehmen. Gelerntes Wissen bleibt.', ja: 'Endgültig löschen', weg: true, vorsicht: true }))) return
    try {
      const fort = (await getApi().sessions.purge?.([c.id])) ?? []
      if (!fort.includes(c.id)) { toast(`„${titel}“ ließ sich gerade nicht löschen. Versuch es gleich noch einmal.`, 'error'); void lade(); return }
      raus(c.id, 'weg')
      toast(`„${titel}“ endgültig gelöscht.`, 'info', { key: TRASH_KEY })
    } catch (e) { toast(`Löschen fehlgeschlagen: ${errText(e)}`, 'error') }
  }
  return (
    <Dialog className="weg-dialog" title="Gelöschte Chats" note={an ? `Forge hebt gelöschte Chats ${TAGE} Tage auf. Danach sind sie endgültig weg.` : 'Aufheben ist ausgeschaltet. Was du jetzt löschst, ist nach 10 Sekunden weg.'} onClose={() => setListe(null)}>
      <div className="dialog-body" ref={inhalt}>
        {liste.slice(0, mehr).map((c) => (
          <div key={c.id} className="weg-zeile">
            <div className="weg-text">
              <div className="weg-titel" title={chatTitel(c.title)}>{chatTitel(c.title)}</div>
              <div className="weg-wann" title={c.project || undefined}>{ortName(c.project)} · {wannGeloescht(c.deletedAt, now)}</div>
            </div>
            <span className="weg-rest" title={`Endgültig weg am ${new Date(c.purgeAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}`}>{nochTage(c.purgeAt, now)}</span>
            <span className="weg-tun">
              <Button small data-tat="holen" disabled={arbeitet === c.id} title="Der Chat steht danach wieder in der Liste links, mit Bildern und Titel." aria-label={`Zurückholen: ${chatTitel(c.title)}`} onClick={() => void holen(c)}>Zurückholen</Button>
              <Button small kind="quiet" className="weg-weg" data-tat="weg" disabled={arbeitet === c.id} title="Löscht den Chat sofort, nach einer Rückfrage." aria-label={`Endgültig löschen: ${chatTitel(c.title)}`} onClick={() => void weg(c)}>Endgültig löschen</Button>
            </span>
          </div>
        ))}
        {liste.length > mehr && <Button small kind="quiet" onClick={() => setMehr((n) => n + SEITE)}>Mehr ({liste.length - mehr})</Button>}
        {liste.length === 0 && <p className="weg-leer">{an ? `Hier liegt nichts. Löschst du einen Chat, holst du ihn ${TAGE} Tage lang von hier zurück.` : 'Hier liegt nichts. Einschalten kannst du das Aufheben unter Einstellungen → Allgemein → Chats.'}</p>}
      </div>
    </Dialog>
  )
}
