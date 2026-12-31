// Nachrichten, die noch warten, als ruhige Zeilen ueber dem Eingabefeld: an den laufenden Auftrag (vor der naechsten Runde) und eingereiht
// (nach dem Auftrag). Klick bzw. Stift bearbeitet, Pfeil sendet sofort, Kreuz zieht zurueck (beim Bearbeiten: bricht nur das ab).
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore, getState, withdrawQueued, sendNow, updateQueued, toast, insertIntoComposer, steerNowQueued, steerCancelQueued, steerEditQueued, STEER_TOO_LATE } from '../../state/store'
import { eigenerText, mitEigenemText, zitatZeile, type NachrichtZitate } from '../../../../core/zitat'
import { offenerSchritt } from '../../lib/offener-schritt'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/Button'

const NO_QUEUE: never[] = [] // stabile Referenz (useSyncExternalStore braucht gleiche Referenz bei gleichem Zustand)

export const STEER_NOW_TIP = 'Gibt die Nachricht jetzt in den laufenden Auftrag. Er läuft weiter, nichts wird abgebrochen.'
/** Gerade laeuft ein Schritt (ein Befehl kann Minuten dauern): Unterbrechen laesst sich nur das Schreiben. */
export const STEER_NACH_SCHRITT_TIP = 'Gerade läuft ein Schritt. Die Nachricht geht sofort danach an das Modell. Der Auftrag läuft weiter.'
export const STEER_NACH_WARTEN_TIP = 'Der Auftrag wartet noch. Die Nachricht geht mit, sobald er dran ist.'
/** Hilfetext am Pfeil: „an den laufenden Auftrag“ und „eingereiht“ tun dasselbe. */
function useJetztTip(da: boolean): string {
  const wartet = useStore((s) => s.runs.some((r) => r.runId === s.activeRunId && r.status === 'queued'))
  const schritt = useStore((s) => da && offenerSchritt(s.session?.messages))
  return wartet ? STEER_NACH_WARTEN_TIP : schritt ? STEER_NACH_SCHRITT_TIP : STEER_NOW_TIP
}
export const STEER_EDIT_TIP = 'Text ändern, solange die Nachricht noch wartet. Enter speichert, Umschalt Enter macht eine neue Zeile, Esc bricht ab.'
export const STEER_CANCEL_TIP = 'Zurückziehen: Die Nachricht geht nicht an das Modell.'

interface ZeileProps {
  /** ganzer Text der Nachricht (mit Zitaten davor); gezeigt und geändert wird der eigene */
  text: string
  zitate?: NachrichtZitate
  stand: string
  tip: string
  anhaenge?: number
  jetztTip: string
  jetzt: () => void
  /** „Jetzt senden“ ist schon bestellt */
  bestellt?: boolean
  weg: () => void
  aendern: (text: string) => Promise<boolean>
  art: 'steer' | 'queue'
}

function Zeile({ text: ganz, zitate, stand, tip, anhaenge = 0, jetztTip, jetzt, bestellt = false, weg, aendern, art }: ZeileProps): React.JSX.Element {
  const [an, setAn] = useState(false)
  const fertig = useRef(false) // gespeichert oder abgebrochen: das Feld darf gehen, ohne dass jemand Text vermisst
  const text = eigenerText(ganz, zitate)
  const bearbeiten = (): void => { fertig.current = false; setAn(true) }
  return (
    <div className={`wart ${art}-item`} title={an ? undefined : tip}>
      <Icon name={art === 'steer' ? 'into' : 'clock'} />
      {an ? <WartendFeld initial={text} leerOk={!!zitate} closed={fertig} onCancel={() => setAn(false)} onSave={async (t) => { const ok = t.trim() === text.trim() || await aendern(mitEigenemText(ganz, zitate, t)); if (ok) setAn(false); return ok }} />
        : <button type="button" className="wart-text" onClick={bearbeiten}>{zitate && <span className="wart-zitat"><Icon name="zit" size={14} label={zitate.liste.length === 1 ? 'Mit Zitat' : `Mit ${zitate.liste.length} Zitaten`} />{!text && zitatZeile(zitate.liste[0]!, 160)}</span>}{text}</button>}
      {!an && anhaenge > 0 && <span className="wart-stand">{anhaenge} {anhaenge === 1 ? 'Datei' : 'Dateien'}</span>}
      {!an && <span className="wart-stand">{stand}</span>}
      {/* nur der erste Klick eines Doppelklicks: danach liegt dort schon der Pfeil der naechsten Zeile */}
      <IconButton icon="up" size={14} label="Jetzt senden" tip={jetztTip} disabled={bestellt} onClick={(e) => { if (e.detail < 2) jetzt() }} />
      <IconButton icon="pen" size={14} label="Bearbeiten" tip={STEER_EDIT_TIP} disabled={an} onClick={bearbeiten} />
      {an ? <IconButton icon="x" size={14} label="Bearbeiten abbrechen" tip="Bearbeiten abbrechen: Der alte Text bleibt." onClick={() => { fertig.current = true; setAn(false) }} />
        : <IconButton icon="x" size={14} label="Zurückziehen" tip={STEER_CANCEL_TIP} onClick={weg} />}
    </div>
  )
}

/** So hoch waechst das Feld mit, danach rollt es innen. */
const FELD_HOECHSTENS = 160
/** Bearbeiten an Ort und Stelle. Enter = speichern, Umschalt Enter = neue Zeile, Esc = abbrechen (alter Text bleibt). */
function WartendFeld({ initial, leerOk, closed, onCancel, onSave }: { initial: string; leerOk: boolean; closed: React.RefObject<boolean>; onCancel: () => void; onSave: (text: string) => Promise<boolean> }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const value = useRef(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  const passe = (): void => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    const h = el.scrollHeight + 2 // samt Rand
    el.style.height = `${Math.min(h, FELD_HOECHSTENS)}px`
    el.toggleAttribute('data-mehrzeilig', h > 30)
  }
  useLayoutEffect(() => {
    passe()
    const el = ref.current
    el?.setSelectionRange(initial.length, initial.length)
    if (el) el.scrollTop = el.scrollHeight // sehr langer Text: die Stelle zeigen, an der es weitergeht
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Kam die Nachricht beim Modell an, waehrend der Benutzer noch tippte, verschwindet die Zeile: geaenderten Text nicht verlieren
  useEffect(() => () => {
    if (closed.current || value.current.trim() === initial.trim()) return
    toast(STEER_TOO_LATE, 'error')
    if (value.current.trim()) insertIntoComposer(value.current)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      ref={ref} rows={1} className="wart-feld" autoFocus defaultValue={initial} disabled={busy} aria-label="Wartende Nachricht bearbeiten" title="Enter speichert, Umschalt Enter macht eine neue Zeile, Esc bricht ab"
      onChange={(e) => { value.current = e.target.value; passe() }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closed.current = true; onCancel(); return }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          const v = e.currentTarget.value
          if (!v.trim() && !leerOk) return
          setBusy(true)
          closed.current = true
          void onSave(v).then((done) => { if (!done) { closed.current = false; setBusy(false) } }, () => { closed.current = false; setBusy(false) })
        }
      }}
    />
  )
}

/** Nachrichten an den laufenden Auftrag, die auf die naechste Modellrunde warten. */
export function SteerList(): React.JSX.Element | null {
  const runId = useStore((s) => s.activeRunId)
  const alle = useStore((s) => (s.activeRunId ? s.steering[s.activeRunId] ?? NO_QUEUE : NO_QUEUE))
  const steering = alle.some((n) => n.zwischen) ? alle.filter((n) => !n.zwischen) : alle // Welle 84: diese stehen als Blase im Chat (WartendeBlasen.tsx)
  const wartet = useStore((s) => s.runs.some((r) => r.runId === s.activeRunId && r.status === 'queued'))
  const tip = useJetztTip(steering.length > 0)
  if (steering.length === 0 || !runId) return null
  return (
    <div className="wartend steer-list" aria-label="Nachrichten an den laufenden Auftrag">
      {steering.map((n) => (
        <Zeile key={n.id} art="steer" text={n.text} zitate={n.zitate} stand={!n.jetzt ? 'Kommt als Nächstes dran' : wartet ? 'Kommt, sobald der Auftrag dran ist' : 'Kommt gleich nach dem laufenden Schritt'} tip="Forge gibt diese Nachricht vor dem nächsten Schritt an das Modell. Der Auftrag läuft weiter."
          jetztTip={tip} bestellt={!!n.jetzt} jetzt={() => void steerNowQueued(runId, n.id)} weg={() => void steerCancelQueued(runId, n.id)}
          // schon angekommen (Meldung kam) = auch fertig
          aendern={async (t) => await steerEditQueued(runId, n.id, t) || !(getState().steering[runId] ?? []).some((x) => x.id === n.id)} />
      ))}
    </div>
  )
}

/** Eingereihte Nachrichten dieses Chats: gehen raus, sobald der laufende Auftrag fertig ist. Nach „Stoppen“ warten sie auf einen Klick. */
export function QueueList(): React.JSX.Element | null {
  const laeuft = useStore((s) => s.activeRunId !== null)
  const sid = useStore((s) => s.session?.id ?? null)
  const queued = useStore((s) => (s.session ? s.queued[s.session.id] ?? NO_QUEUE : NO_QUEUE))
  const tip = useJetztTip(queued.length > 0)
  if (!sid || queued.length === 0) return null
  return (
    <div className="wartend queue" aria-label="Eingereihte Nachrichten">
      {queued.map((q) => (
        <Zeile key={q.id} art="queue" text={q.text} zitate={q.zitate} anhaenge={q.attachments.length} stand={laeuft ? 'Eingereiht' : 'Nicht gesendet'} tip={laeuft ? 'Wird gesendet, sobald der laufende Auftrag fertig ist.' : 'Es läuft kein Auftrag mehr. Der Pfeil sendet diese Nachricht jetzt.'}
          jetztTip={laeuft ? tip : 'Sendet diese Nachricht jetzt.'} jetzt={() => void sendNow(sid, q.id)} weg={() => withdrawQueued(sid, q.id)}
          aendern={(t) => { updateQueued(sid, q.id, t); return Promise.resolve(true) }} />
      ))}
    </div>
  )
}
