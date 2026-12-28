// Welle 74: ein Werkzeug-Aufruf als Schritt-Zeile, und die Liste der Schritte einer Antwort (eine Zeile je Schritt, kein Sammelkasten).
import React, { useMemo, useState } from 'react'
import type { RunTask, StepExtra, StepImage, ToolCall } from '../../../../core/types'
import type { ToolMeta } from '../../state/store'
import { getApi } from '../../state/api'
import { errText, toast } from '../../state/store'
import * as store from '../../state/store'
import { bgLebt, taskVonSchritt } from '../../state/hintergrund'
import { AUSGABE, useHatAusgabe } from '../../state/live-ausgabe'
import LiveText from '../LiveText'
import { codeViewOf } from '../../lib/codeview'
import { CodeLive } from '../CodeLive'
import Markdown from '../Markdown'
import { BildGitter, type Bild } from './Bilder'
import { GemerktZeile } from './Gedaechtnis'
import { ZusammengefasstZeile } from './Hinweise'
import { PruefbefehlZeile } from './Pruefbefehl'
import { bereich } from '../../state/ordner'
import { kurzPfad } from '../../lib/baum'
import { beschreibe, denkDauer, ordnerZeilen, zustandVon, type Zustand } from './sicht'
import { SichtView } from './Sichten'
import { Zeile } from './Zeile'

/** Zwischenschritt vor einem Aufruf: Nachdenken bzw. Text (siehe ChatView buildItems). ms = Dauer des Nachdenkens. */
export interface SchrittNotiz { reasoning?: string; text?: string; ms?: number; compressed?: StepExtra['compressed'] }

// ---------------------------------------------------------------------------
// Nachgedacht
// ---------------------------------------------------------------------------
/** "Nachgedacht <Anfang des Gedankens> 6 Sek." - aufgeklappt der ganze Gedanke. */
export function Nachgedacht({ text, ms }: { text: string; ms?: number }): React.JSX.Element | null {
  if (!text.trim()) return null
  return (
    <Zeile symbol="think" verb="Nachgedacht" ziel={text.trim().replace(/\s+/g, ' ').slice(0, 260)} ergebnis={denkDauer(ms)} kennung="denken">
      {() => <div className="gedanke">{text.trim().split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div>}
    </Zeile>
  )
}

// ---------------------------------------------------------------------------
// Laufender Schritt
// ---------------------------------------------------------------------------
/** Live-Ausgabe eines laufenden Befehls, darunter "In den Hintergrund" und "Schritt abbrechen". */
function LiveBefehl({ call, laufId }: { call: ToolCall; laufId: string | null }): React.JSX.Element {
  const hat = useHatAusgabe(call.id)
  const [weg, setWeg] = useState(false)
  const abbrechen = getApi().runs.abortStep
  const cmd = String(call.arguments?.command ?? call.arguments?.target ?? '')
  return (
    <>
      <div className="live-aus">
        {cmd && <pre>$ {cmd}</pre>}
        {hat ? <div className="live-aus-text"><LiveText runId={AUSGABE} kanal={call.id} /></div> : <span className="dim">Noch keine Ausgabe</span>}
      </div>
      {laufId && (MIT_AUSGABE.has(call.name) || abbrechen) && (
        <div className="acts">
          {MIT_AUSGABE.has(call.name) && <button type="button" className="sbtn" title="Der Befehl läuft weiter, Forge arbeitet schon am Nächsten. Das Ergebnis kommt von selbst." onClick={() => void store.moveStepToBackground(laufId, call.id)}>In den Hintergrund</button>}
          {abbrechen && <button type="button" className="sbtn" disabled={weg} title="Beendet nur diesen Schritt. Der Auftrag läuft weiter."
            onClick={() => { setWeg(true); void abbrechen({ runId: laufId, callId: call.id }).then((ok) => { if (!ok) { setWeg(false); toast('Der Schritt war gerade schon fertig.') } }).catch((e) => { setWeg(false); toast(`Abbrechen fehlgeschlagen: ${errText(e)}`, 'error') }) }}>
            {weg ? 'Wird abgebrochen …' : 'Schritt abbrechen'}
          </button>}
        </div>
      )}
    </>
  )
}
const MIT_AUSGABE = new Set(['run_command', 'verify'])

// ---------------------------------------------------------------------------
// Ein Aufruf
// ---------------------------------------------------------------------------
export interface SchrittProps {
  call: ToolCall
  zustand: Zustand
  aus?: string
  voll?: string
  ms?: number
  extra?: StepExtra
  seit?: number
  laufId: string | null
  etappen?: RunTask[]
  /** Dieser Schritt lief eben noch vor den Augen des Benutzers. */
  frisch?: boolean
}

export function Schritt({ call, zustand, aus, voll, ms, extra, seit, laufId, etappen, frisch }: SchrittProps): React.JSX.Element | null {
  // Verschobener Befehl: sein Stand kommt aus der Hintergrund-Liste und bleibt so ehrlich, auch wenn er laengst fertig ist
  const nebenbei = store.useStore((s) => { const t = taskVonSchritt(s.bgTasks, s.session?.id, extra?.background); return t ? `${bgLebt(t) ? '' : 'x'}|${bgLebt(t) ? 'Läuft weiter, Forge arbeitet schon am Nächsten' : t.step}` : '' })
  const hintergrund = useMemo(() => (nebenbei ? { fertig: nebenbei.startsWith('x'), stand: nebenbei.slice(nebenbei.indexOf('|') + 1) } : undefined), [nebenbei])
  const b = useMemo(() => beschreibe({ call, zustand, aus, voll, ms, extra, etappen, hintergrund }), [call, zustand, aus, voll, ms, extra, etappen, hintergrund])
  if (b.still) return null
  if (call.name === 'remember' && zustand === 'gut') return <GemerktZeile titel={String(call.arguments?.title ?? '')} text={String(call.arguments?.body ?? '')} id={/\(([0-9a-f]{8}), Verweise/.exec(aus ?? '')?.[1]} />
  if (call.name === 'propose_verify' && zustand === 'laeuft') return null // dauert keinen Augenblick, und oft wird nichts daraus
  if (call.name === 'propose_verify' && extra?.pruefbefehl?.gemerkt) return <PruefbefehlZeile befehl={extra.pruefbefehl.befehl} />
  const laeuft = zustand === 'laeuft'
  const bilder: Bild[] = b.bilder.map((x) => (call.name === 'browser_check' && seiteVon(call) ? { ...x, seite: seiteVon(call) } : x))
  return (
    <Zeile symbol={b.kopf.symbol} verb={b.verb} ziel={b.kopf.datei ? kurzPfad(bereich().folders, b.kopf.ziel) : b.kopf.ziel} klein={b.kopf.klein} ergebnis={b.ergebnis} ton={b.ton} bilder={bilder} laeuft={laeuft} seit={seit}
      merken={`s:${call.id}`} frisch={frisch} datei={b.kopf.datei ? kurzPfad(bereich().folders, b.kopf.datei) : undefined} laufId={laufId ?? undefined} kennung={call.name}>
      {() => laeuft && MIT_AUSGABE.has(call.name)
        ? <LiveBefehl call={call} laufId={laufId} />
        : <>
            {bilder.length > 0 && <BildGitter bilder={bilder} />}
            {b.sichten.map((s, i) => <div key={i} className="teil"><SichtView s={s} /></div>)}
            {laeuft && <LiveSchreiben call={call} />}
          </>}
    </Zeile>
  )
}
/** Beim Schreiben einer Datei der bisher bekannte Inhalt. */
function LiveSchreiben({ call }: { call: ToolCall }): React.JSX.Element | null {
  const v = codeViewOf(call.name, call.arguments)
  return v ? <CodeLive view={v} live /> : null
}

// ---------------------------------------------------------------------------
// Alle Aufrufe einer Antwort
// ---------------------------------------------------------------------------
export interface SchritteProps {
  calls: ToolCall[]
  toolOutputs: Record<string, string>
  toolOk: Record<string, boolean>
  toolMeta: Record<string, ToolMeta>
  toolExtra?: Record<string, { extra?: StepExtra; ms?: number }>
  pendingIds: Set<string>
  /** Diese Antwort gehoert zum laufenden Auftrag. */
  aktiv: boolean
  laufId: string | null
  notes?: Record<string, SchrittNotiz>
  etappen?: RunTask[]
}

/** Was der Screenshot zeigt: HTML-Datei des Projekts oder eine Adresse auf diesem PC. Andere Adressen zeigt die Vorschau nicht. */
const seiteVon = (c: ToolCall): string | undefined => {
  const a = c.arguments ?? {}
  return typeof a.path === 'string' && a.path ? a.path : typeof a.url === 'string' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(a.url) ? a.url : undefined
}

/** „Ordner dabei design-system … nur lesen“: aus der Angabe, die das Modell bekommen hat (Schritt oder Nachricht) bzw. gleich bekommt. */
export function OrdnerZeilen({ text }: { text: string | undefined }): React.JSX.Element {
  return <>{ordnerZeilen(text).map((o) => (
    <Zeile key={o.verb + o.pfad} symbol="folder" verb={o.verb} ziel={o.name} ergebnis={o.recht} kennung="ordner">
      {() => <SichtView s={{ art: 'angaben', liste: [{ name: 'Ordner', wert: o.pfad, klein: true }, ...(o.recht ? [{ name: 'Recht', wert: o.recht }, { name: 'Recht ändern', wert: 'Rechtsklick auf den Ordner im Seitenfenster' }] : [])] }} />}
    </Zeile>))}</>
}

/** Aufeinanderfolgende Screenshots werden eine Zeile ("Screenshots") mit allen Bildern. */
export function Schritte({ calls, toolOutputs, toolOk, toolMeta, toolExtra = {}, pendingIds, aktiv, laufId, notes = {}, etappen }: SchritteProps): React.JSX.Element {
  const zeilen: React.ReactNode[] = []
  const letzterPlan = calls.filter((c) => c.name === 'set_tasks').at(-1)?.id
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i]
    const n = notes[c.id]
    if (n?.compressed) zeilen.push(<ZusammengefasstZeile key={`z-${c.id}`} vorher={n.compressed.before} nachher={n.compressed.after} text={n.compressed.text} />)
    if (n?.reasoning) zeilen.push(<Nachgedacht key={`n-${c.id}`} text={n.reasoning} ms={n.ms} />)
    if (n?.text) zeilen.push(<div key={`t-${c.id}`} className="antwort"><Markdown source={n.text} /></div>)
    const m = toolMeta[c.id]
    const aus = toolOutputs[c.id] ?? m?.output
    const z = zustandVon({ aus, ok: toolOk[c.id], aktiv, wartet: pendingIds.has(c.id), meta: m?.status })
    const extra = toolExtra[c.id]?.extra ?? m?.extra
    // Bilder mehrerer Screenshots hintereinander sammeln
    if (z === 'gut' && c.name === 'browser_check' && extra?.images?.length) {
      const gruppe: { call: ToolCall; bilder: StepImage[]; aus: string }[] = [{ call: c, bilder: extra.images, aus: aus ?? '' }]
      while (i + 1 < calls.length) {
        const x = calls[i + 1]
        const xe = (toolExtra[x.id]?.extra ?? toolMeta[x.id]?.extra)?.images
        if (x.name !== 'browser_check' || !xe?.length || notes[x.id]?.reasoning || notes[x.id]?.text || toolOk[x.id] === false) break
        gruppe.push({ call: x, bilder: xe, aus: toolOutputs[x.id] ?? toolMeta[x.id]?.output ?? '' })
        i++
      }
      if (gruppe.length > 1) { zeilen.push(<Screenshots key={c.id} gruppe={gruppe} />); continue }
    }
    zeilen.push(<Schritt key={c.id} call={c} zustand={z} aus={aus} voll={m?.full} ms={toolExtra[c.id]?.ms ?? m?.durationMs} extra={extra} seit={m?.at} laufId={laufId}
      etappen={c.id === letzterPlan ? etappen : undefined} frisch={!!m && m.status !== 'running'} />)
    if (ordnerZeilen(aus).length) zeilen.push(<OrdnerZeilen key={`o-${c.id}`} text={aus} />)
  }
  return <div className="schritte">{zeilen}</div>
}

function Screenshots({ gruppe }: { gruppe: { call: ToolCall; bilder: StepImage[]; aus: string }[] }): React.JSX.Element {
  const bilder: Bild[] = gruppe.flatMap((g) => g.bilder.map((b) => (seiteVon(g.call) ? { ...b, seite: seiteVon(g.call) } : b)))
  const teile = gruppe.map((g) => beschreibe({ call: g.call, zustand: 'gut', aus: g.aus, extra: { images: g.bilder } }))
  const ziele = [...new Set(teile.map((t) => t.kopf.ziel))]
  const fehler = teile.filter((t) => t.ton === 'schlecht')
  return (
    <Zeile symbol="cam" verb="Screenshots" ziel={ziele.join(', ')} klein bilder={bilder} merken={`s:${gruppe[0].call.id}`} kennung="browser_check"
      ergebnis={fehler.length ? fehler.map((t) => t.ergebnis).join(', ') : ''} ton={fehler.length ? 'schlecht' : undefined}>
      {() => <><BildGitter bilder={bilder} />{fehler.map((t, i) => <div key={i} className="teil">{t.sichten.map((s, k) => <SichtView key={k} s={s} />)}</div>)}</>}
    </Zeile>
  )
}
