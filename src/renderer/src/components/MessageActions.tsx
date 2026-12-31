// Welle 7 (Agent CORE-C): Hover-Aktionen an Chat-Nachrichten (wie Claude Desktop).
//   Nutzer-Nachricht -> "Bearbeiten": Text im Feld aendern, Forge zweigt den Chat vor dieser Nachricht ab und sendet.
//   Antwort          -> "Kopieren" (Markdown in die Zwischenablage) und "Neu generieren" (Abzweig vor der letzten
//                       Nutzer-Nachricht, dieselbe Nachricht wird erneut gesendet).
// Die urspruengliche Unterhaltung bleibt immer unveraendert erhalten (sie steht weiter links in der Liste).
import { eigenerText, mitEigenemText, zitateGueltig, type NachrichtZitate } from '../../../core/zitat'
import ZitatBlock from './zitat/Block'
import { langsamAn } from '../lib/takt'
import React, { useEffect, useRef, useState } from 'react'
import type { ChatMessage, RewindPreview } from '../../../preload/api'
import { getApi } from '../state/api'
import { openSession, refreshSessions, send, toast, errText, rewindTo, resendFailed, editDuringRun, gesendeteDateien } from '../state/store'
import { absoluteTime, deliveryOf, deliveryView, sinceText } from '../../../core/delivery'
import { isNotOwnMessage, splitUserContent, withoutHarness } from '../../../core/prompts/harness-display'
import { fetchChanges } from './ChangesPanel'
import { Icon } from './ui/Icon'

// ---------------------------------------------------------------------------
// Reine Hilfsfunktionen (test/fork.test.ts)
// ---------------------------------------------------------------------------

const isHarness = (m: ChatMessage): boolean => isNotOwnMessage(m)

/**
 * "Neu generieren" fuer die Antwort an Position `assistantIdx`: die letzte echte Nutzer-Nachricht davor (Harness-Hinweise
 * zaehlen nicht). forkAt = deren Index (der Abzweig enthaelt alles davor), text = ihr Inhalt (wird erneut gesendet).
 */
export function regenerateTarget(messages: ChatMessage[], assistantIdx: number): { forkAt: number; text: string; zitate?: NachrichtZitate } | null {
  for (let i = Math.min(assistantIdx, messages.length - 1); i >= 0; i--) {
    const m = messages[i]
    // ohne den unsichtbaren Harness-Block (der Agent haengt ihn beim erneuten Senden frisch an)
    if (m.role === 'user' && !isHarness(m)) return { forkAt: i, text: withoutHarness(m.content), ...(m.zitate ? { zitate: m.zitate } : {}) }
  }
  return null
}

/**
 * "Bearbeiten": nur der getippte Text kommt ins Feld; angehaengte Dateien ("[Anhang: …]"-Bloecke) bleiben erhalten und
 * werden beim Senden wieder angehaengt.
 */
export function editTarget(msg: ChatMessage): { text: string; ganz: string; zitate?: NachrichtZitate; anhaenge: boolean; compose: (edited: string) => string } {
  // Harness-Block (unsichtbar) faellt weg, Anhaenge bleiben
  const p = splitUserContent(msg.content)
  const rest = p.attachmentsRaw
  // Welle 74: Zitate bleiben Zeichen fuer Zeichen davor stehen, geändert wird nur der eigene Text
  const zitate = zitateGueltig(p.text, msg.zitate) ? msg.zitate : undefined
  return { text: eigenerText(p.text, zitate), ganz: p.text, ...(zitate ? { zitate } : {}), anhaenge: p.text !== msg.content, compose: (edited) => mitEigenemText(p.text, zitate, edited.trim()) + rest }
}

// ---------------------------------------------------------------------------
// Aktionen
// ---------------------------------------------------------------------------

/** Abzweig anlegen (Nachrichten 0..forkAt-1), dorthin wechseln und `text` senden. */
export async function forkAndSend(sessionId: string, forkAt: number, text: string, zitate?: NachrichtZitate): Promise<boolean> {
  try {
    const { session } = await getApi().sessions.fork({ sessionId, messageIndex: forkAt })
    await openSession(session.id)
    await refreshSessions()
    await send(text, [], undefined, zitate ? { zitate } : undefined)
    toast('Neuer Abzweig – der ursprüngliche Chat bleibt unverändert in der Liste.', 'info')
    return true
  } catch (e) {
    toast(`Abzweig fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fallback (z. B. ohne Fokus): unsichtbares Textfeld + execCommand
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

const BUSY_TIP = 'Während Forge arbeitet nicht möglich – erst abwarten oder abbrechen.'
/** Welle 49: Hilfetext "Bearbeiten" an einer Nachricht des laufenden Auftrags. */
export const RUN_EDIT_TIP = 'Falsch gesendet? Forge stoppt den Auftrag, entfernt diese Nachricht (und alles danach) aus dem Verlauf und stellt den Text ins Eingabefeld – korrigieren und mit Enter neu senden.'

/**
 * Welle 49: ab welcher Zeile die Nachrichten zum laufenden Auftrag gehoeren (Start-Nachricht und eingespeiste Nachrichten).
 * startIdx = bekannte Position der Start-Nachricht; sonst die letzte eigene Nutzer-Nachricht. -1 = keine.
 */
export function runEditFrom(messages: ChatMessage[], startIdx?: number): number {
  if (startIdx !== undefined && startIdx >= 0) return startIdx
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user' && !isHarness(messages[i])) return i
  return -1
}

/** Hover-Leiste unter einer Nutzer-Nachricht. onRewind (Welle 14 Teil 2): "Zurückspulen" bis zu dieser Nachricht. */
export function UserActions({ content, disabled, onEdit, onRewind, editInRun = false, zurueck }: { content: string; disabled: boolean; onEdit: () => void; onRewind?: () => void; editInRun?: boolean; /** nicht zugestellt: kommt zurueck ins Eingabefeld */ zurueck?: () => void }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="w7-actions user" role="toolbar" aria-label="Aktionen zur Nachricht">
      <button type="button" className="w7-act" title="Text dieser Nachricht in die Zwischenablage kopieren"
        onClick={() => void copyText(content).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500) } else toast('Kopieren nicht möglich.', 'error') })}>
        {copied ? 'Kopiert' : 'Kopieren'}
      </button>
      <button type="button" className="w7-act" disabled={disabled && !editInRun && !zurueck} onClick={zurueck ?? onEdit}
        title={zurueck ? 'Text und Zitate zurück ins Eingabefeld holen. Forge hat diese Nachricht noch nicht bekommen.' : editInRun ? RUN_EDIT_TIP : disabled ? BUSY_TIP : 'Nachricht ändern und neu senden. Forge zweigt den Chat vor dieser Nachricht ab – das Original bleibt erhalten.'}>
        Bearbeiten
      </button>
      {onRewind && !zurueck && (
        <button type="button" className="w7-act" disabled={disabled} onClick={onRewind}
          title={disabled ? BUSY_TIP : 'Zurück zum Stand vor dieser Nachricht: Verlauf ab hier entfernen und die Dateien, die Forge seitdem geändert hat, zurücksetzen. Du siehst vorher, was passiert.'}>
          Zurückspulen
        </button>
      )}
    </div>
  )
}

/** Welle 24: Zeit spaeter neu zeichnen ("vor 1 Minute" -> "vor 2 Minuten"), alle 30 s. */
function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => langsamAn(() => setNow(Date.now()), ms), [ms]) // alle Zeilen teilen sich einen Timer, verdeckt ruht er
  return now
}

/**
 * Welle 24/74: Zeit unter einer Nutzer-Nachricht (Tooltip: genaue Zeit und ob Forge sie gelesen hat). Ein Zeichen gibt es nur, wenn etwas
 * schiefging: Warnzeichen = nicht zugestellt, mit "Neu senden".
 * Ohne Feld delivery (alte Chats) = gelesen.
 */
export function DeliveryStatus({ msg, queued = false, now }: { msg: ChatMessage; queued?: boolean; now?: number }): React.JSX.Element {
  const tick = useNow()
  const state = deliveryOf(msg)
  const v = deliveryView(state, queued)
  return (
    <div className={`w24-status ${v.cls}`} data-delivery={state}>
      <span className="w24-time" title={`${absoluteTime(msg.createdAt)} · ${v.tooltip}`}>{sinceText(msg.createdAt, now ?? tick)}</span>
      {/* Kein Haken fuer „gelesen“: gemeldet wird nur, was nicht ankam bzw. noch wartet */}
      {state === 'failed' ? <span className="w24-tick" title={v.tooltip}><Icon name="warn" size={14} label={v.tooltip} /> Nicht zugestellt</span> : queued && <span className="w24-tick" title={v.tooltip}>wartet</span>}
      {state === 'failed' && (
        <button type="button" className="w7-act w24-resend" onClick={() => void resendFailed(msg.createdAt)}
          title="Diese Nachricht noch einmal an Forge senden. Ob der Modell-Server läuft, steht links unten.">
          Neu senden
        </button>
      )}
    </div>
  )
}

/**
 * Welle 14 Teil 2: Zurueckspulen bis zu dieser Nachricht - Vorschau (was faellt weg, welche Dateien werden zurueckgesetzt) und
 * Bestaetigung. Danach steht der Text der Nachricht wieder im Eingabefeld.
 */
export function RewindBox({ sessionId, messageIndex, msg, onDone }: { sessionId: string; messageIndex: number; msg: ChatMessage; onDone: () => void }): React.JSX.Element {
  // Nachricht eindeutig benennen (die Anzeige kann lokale Hinweiszeilen enthalten, die der Hauptprozess nicht kennt)
  const target = { messageIndex, createdAt: msg.createdAt, text: splitUserContent(msg.content).text.trim() }
  const [preview, setPreview] = useState<RewindPreview | null>(null)
  const [error, setError] = useState('')
  const [files, setFiles] = useState(true)
  const [keepCopy, setKeepCopy] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    const api = getApi().sessions
    if (!api.rewindPreview) { setError('Zurückspulen gibt es in dieser Version noch nicht.'); return }
    api.rewindPreview({ sessionId, ...target }).then((p) => { if (live) setPreview(p) }).catch((e) => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [sessionId, messageIndex, msg.createdAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await rewindTo(sessionId, messageIndex, { files: files && !!preview?.files.length, keepCopy, createdAt: target.createdAt, text: target.text })
      if (r) {
        for (const id of r.runIds ?? []) void fetchChanges(id) // Aenderungspanel: zurueckgesetzte Auftraege neu laden
        onDone()
      }
    } finally {
      setBusy(false)
    }
  }
  const runs = preview?.runs.filter((r) => r.files.length) ?? []
  return (
    <div className="w7-confirm w14-rewind" role="alertdialog" aria-label="Zurückspulen bestätigen">
      {error && <div>{error}</div>}
      {!error && !preview && <div className="muted small"><span className="spinner" /> Prüfe, was zurückgesetzt würde …</div>}
      {preview && (
        <>
          <div>
            Zurück zum Stand <b>vor</b> dieser Nachricht: {preview.removeCount === 1 ? 'diese Nachricht wird' : `diese und ${preview.removeCount - 1} weitere Nachrichten werden`} aus dem Verlauf entfernt.
            Der Text der Nachricht steht danach wieder im Eingabefeld.
          </div>
          {preview.files.length > 0 ? (
            <label title="Dateien, die Forge ab dieser Nachricht geändert oder angelegt hat, auf den Stand davor zurücksetzen (neu angelegte werden gelöscht). Dateien, die danach noch einmal geändert wurden (anderer Chat, von Hand), bleiben unangetastet.">
              <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} disabled={busy} />
              Auch die Dateien zurücksetzen ({preview.files.length === 1 ? '1 Datei' : `${preview.files.length} Dateien`} aus {runs.length === 1 ? '1 Auftrag' : `${runs.length} Aufträgen`})
            </label>
          ) : (
            <div className="muted small">Ab dieser Nachricht hat Forge keine Datei geändert, die sich zurücksetzen lässt – nur der Verlauf wird gekürzt.</div>
          )}
          {files && preview.files.length > 0 && (
            <ul className="mono small">
              {preview.files.slice(0, 40).map((f) => <li key={f}>{f}</li>)}
              {preview.files.length > 40 && <li className="muted">… und {preview.files.length - 40} weitere</li>}
            </ul>
          )}
          <label title="Legt vorher eine Kopie des ganzen Chats an („… (vor dem Zurückspulen)“). So geht nichts verloren; die Kopie kannst du später löschen.">
            <input type="checkbox" checked={keepCopy} onChange={(e) => setKeepCopy(e.target.checked)} disabled={busy} />
            Bisherigen Verlauf als Kopie behalten
          </label>
        </>
      )}
      <div className="w7-confirm-actions">
        <button type="button" className="btn danger" disabled={busy || !preview} onClick={() => void go()}
          title="Jetzt zurückspulen (Verlauf kürzen und – falls angehakt – Dateien zurücksetzen)">{busy ? 'Spult zurück …' : 'Zurückspulen'}</button>
        <button type="button" className="btn" disabled={busy} onClick={onDone} title="Nichts ändern">Abbrechen</button>
      </div>
    </div>
  )
}

/**
 * Welle 49: "Bearbeiten" waehrend des Laufs - Rueckfrage mit den Wahlmoeglichkeiten des Zurueckspulens. Bestaetigt: Auftrag stoppen
 * (kein Folgeauftrag), Verlauf vor diese Nachricht kuerzen, Text ins Eingabefeld (Enter sendet die korrigierte Fassung).
 * Dateien bleiben, wie sie sind - nur auf Wunsch zuruecksetzen.
 */
export function RunEditBox({ sessionId, messageIndex, msg, runId, onDone }: { sessionId: string; messageIndex: number; msg: ChatMessage; runId: string | null; onDone: () => void }): React.JSX.Element {
  const [files, setFiles] = useState(false)
  const [keepCopy, setKeepCopy] = useState(false)
  const [busy, setBusy] = useState(false)
  const parts = splitUserContent(msg.content)
  const dateien = gesendeteDateien(msg.runId ?? runId, parts.text) // Welle 79: nach einem Neustart nicht mehr bekannt
  const go = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await editDuringRun(sessionId, { messageIndex, createdAt: msg.createdAt, text: parts.text.trim(), ...(runId ? { runId } : {}), files, keepCopy, ...(dateien.length ? { dateien } : {}) })
      if (r) {
        for (const id of r.runIds ?? []) void fetchChanges(id)
        onDone()
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="w7-confirm w48-run-edit" role="alertdialog" aria-label="Auftrag stoppen und Nachricht bearbeiten">
      <div>
        Auftrag <b>stoppen</b> und diese Nachricht korrigieren? Sie wird mit allem danach aus dem Verlauf entfernt, der Text steht dann im
        Eingabefeld – ändern und mit Enter neu senden. Es startet kein weiterer Auftrag von selbst.
      </div>
      {parts.attachments.length > 0 && !dateien.length && <div className="muted small">Angehängte Dateien kommen nicht mit ins Eingabefeld – bitte neu anhängen.</div>}
      <label title="Dateien, die Forge seit dieser Nachricht geändert oder angelegt hat, auf den Stand davor zurücksetzen (neu angelegte werden gelöscht). Ohne Haken bleiben alle Änderungen erhalten.">
        <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} disabled={busy} />
        Auch die Dateien zurücksetzen, die Forge seitdem geändert hat
      </label>
      <label title="Legt vorher eine Kopie des ganzen Chats an („… (vor dem Zurückspulen)“). So geht nichts verloren; die Kopie kannst du später löschen.">
        <input type="checkbox" checked={keepCopy} onChange={(e) => setKeepCopy(e.target.checked)} disabled={busy} />
        Bisherigen Verlauf als Kopie behalten
      </label>
      <div className="w7-confirm-actions">
        <button type="button" className="btn danger" disabled={busy} onClick={() => void go()} autoFocus
          title="Auftrag jetzt stoppen, Verlauf ab dieser Nachricht entfernen und den Text ins Eingabefeld stellen">{busy ? 'Stoppt …' : 'Stoppen und bearbeiten'}</button>
        <button type="button" className="btn" disabled={busy} onClick={onDone} title="Nichts ändern – der Auftrag läuft weiter">Abbrechen</button>
      </div>
    </div>
  )
}

/** Hover-Leiste unter einer Antwort. */
export function AssistantActions({ content, disabled, onRegenerate }: { content: string; disabled: boolean; onRegenerate: (() => void) | null }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="w7-actions" role="toolbar" aria-label="Aktionen zur Antwort">
      <button type="button" className="w7-act" title="Antwort (Markdown) in die Zwischenablage kopieren"
        onClick={() => void copyText(content).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500) } else toast('Kopieren nicht möglich.', 'error') })}>
        {copied ? 'Kopiert' : 'Kopieren'}
      </button>
      {onRegenerate && (
        <button type="button" className="w7-act" disabled={disabled} onClick={onRegenerate}
          title={disabled ? BUSY_TIP : 'Die letzte Nachricht noch einmal senden und eine neue Antwort erzeugen. Forge legt dafür einen Abzweig an – diese Antwort bleibt im Original erhalten.'}>
          Neu generieren
        </button>
      )}
    </div>
  )
}

/** Eingabefeld zum Bearbeiten einer Nutzer-Nachricht (ersetzt die Sprechblase). Enter = senden, Umschalt+Enter = Zeile, Esc = abbrechen.
 *  wartet (Welle 84) = sie ist noch nicht gelesen: Es wird nur gespeichert. verloren = das Feld verschwand, waehrend noch getippt wurde. */
export function EditBox({ initial, zitate, hasAttachments, onCancel, onSubmit, wartet }: { initial: string; zitate?: NachrichtZitate; hasAttachments: boolean; onCancel: () => void; /** false = nicht angenommen, das Feld bleibt */ onSubmit: (text: string) => Promise<void | false>; wartet?: { verloren: (text: string) => void } }): React.JSX.Element {
  const [text, setText] = useState(initial)
  const [busy, setBusy] = useState(false)
  const stand = useRef({ text: initial, fertig: false })
  stand.current.text = text
  useEffect(() => () => { const s = stand.current; if (!s.fertig && s.text.trim() !== initial.trim()) wartet?.verloren(s.text) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const zurueck = (): void => { stand.current.fertig = true; onCancel() }
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const ta = ref.current
    if (!ta) return
    ta.focus()
    ta.setSelectionRange(ta.value.length, ta.value.length)
  }, [])
  useEffect(() => {
    const ta = ref.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 320)}px`
  }, [text])
  const submit = async (): Promise<void> => {
    if ((!text.trim() && !zitate) || busy) return
    setBusy(true)
    stand.current.fertig = true
    let ok = false
    try { ok = (await onSubmit(text)) !== false } finally { stand.current.fertig = ok; setBusy(false) }
  }
  return (
    <div className="w7-edit">
      {zitate && <ZitatBlock zitate={zitate} />}
      <textarea
        ref={ref} className="w7-edit-input" value={text} rows={2} disabled={busy}
        aria-label="Nachricht bearbeiten"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); zurueck() }
          else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() }
        }}
      />
      <div className="w7-edit-foot">
        <span className="muted small">
          {wartet ? 'Enter speichert, Esc bricht ab.' : 'Senden legt einen Abzweig ab hier an – das Original bleibt erhalten.'}{!hasAttachments ? '' : wartet ? ' Angehängte Dateien bleiben dabei.' : ' Angehängte Dateien werden wieder mitgeschickt.'}
        </span>
        <button type="button" className="btn small-btn" onClick={zurueck} disabled={busy} title="Bearbeiten beenden, nichts ändern (Esc)">Abbrechen</button>
        <button type="button" className="btn primary small-btn" onClick={() => void submit()} disabled={busy || !text.trim()} title={wartet ? 'Geänderten Text speichern (Enter)' : 'Geänderte Nachricht in einem Abzweig senden (Enter)'}>
          {wartet ? 'Speichern' : busy ? 'Sendet …' : 'Senden'}
        </button>
      </div>
    </div>
  )
}
