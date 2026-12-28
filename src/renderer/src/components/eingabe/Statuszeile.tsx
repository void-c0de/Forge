// Statuszeile unter dem Eingabefeld: Tempo (Durchschnitt, daneben mit Punkt live) | Cache | Kontext. Klick auf eine Gruppe oeffnet ihr kleines
// Fenster (docs/design/DESIGN.md, Grundsatz 6; Vorlage: stat und #stat in docs/design/quelle/logik.js). Zahlen rollen hier nie.
// Nichts gemessen = Strich, nie eine erfundene Zahl. Gerechnet wird in core/lauf-zahlen.ts.
import React, { useRef, useState } from 'react'
import type { ContextStats } from '../../../../core/types'
import { laufZahlen, type LaufZahlen } from '../../../../core/lauf-zahlen'
import { isWarm, useStore, compress, openContextDialog, prewarmNow, tokenLimits, anyRunActive } from '../../state/store'
import { letzterLauf, openAnalyse } from '../../state/zahlen'
import { dauer } from '../../lib/dauer'
import { tausend } from '../../lib/tausend'
import Popover from '../ui/Popover'
import Menu from '../ui/Menu'

export { tausend }
const STRICH = '–'
const zahl = (n: number): string => Math.round(n).toLocaleString('de-DE')

/** Auftrag, dessen Zahlen gelten (dieselbe Auswahl wie im Reiter „Analyse“). */
export const zahlenVon = letzterLauf

function Kv({ k, v, farbe, title }: { k: string; v: string; farbe?: string; title?: string }): React.JSX.Element {
  return <div className="kv" title={title}><span>{farbe && <i className={`fa ${farbe}`} />}{k}</span><b>{v}</b></div>
}

function Tempo({ z }: { z: LaufZahlen | null }): React.JSX.Element {
  const live = useStore((s) => (s.activeRunId !== null ? Math.round(s.liveTps) : 0))
  return (
    <>
      <h4>Geschwindigkeit</h4>
      <Kv k="Live" v={`${live} Tok/s`} title="So schnell schreibt das Modell gerade. 0, wenn nichts läuft." />
      <Kv k="Durchschnitt" v={z?.schnitt != null ? `${z.schnitt} Tok/s` : STRICH} title="Geschriebene Token geteilt durch die Schreibzeit dieses Auftrags, ohne das Einlesen." />
      <Kv k="Schritte" v={z ? String(z.runden) : STRICH} title="So oft hat das Modell in diesem Auftrag geantwortet." />
      <Kv k="Erstes Wort nach" v={z?.ersteMs != null ? dauer(z.ersteMs) : STRICH} title="Vom Senden bis zum ersten Zeichen." />
      <Kv k="Zeit im Modell" v={z ? dauer(z.modellMs) : STRICH} title="Lesen, Nachdenken und Schreiben zusammen." />
      <Kv k="Zeit in Werkzeugen" v={z ? dauer(z.werkzeugMs) : STRICH} title="Dateien, Befehle, Suche und Prüfen." />
    </>
  )
}
const BEREIT = 'Das Modell hat diesen Chat schon eingelesen. Deine nächste Nachricht ist sofort dran.'
function Token({ z }: { z: LaufZahlen | null }): React.JSX.Element {
  const warm = useStore(isWarm)
  const n = (v: number | null | undefined): string => (v == null ? STRICH : zahl(v))
  return (
    <>
      <h4>Token<span className="dim">{z?.gesamt != null ? tausend(z.gesamt) : ''}</span></h4>
      <Kv k="Aus dem Cache" v={n(z?.ausCache)} title="Hatte das Modell noch im Gedächtnis und musste es nicht neu lesen." />
      <Kv k="Neu dazugekommen" v={n(z?.neu)} title="Neuer Text: deine Nachrichten, gelesene Dateien, Ausgaben." />
      <Kv k="Unnötig neu gelesen" v={n(z?.doppelt)} title="Stand schon einmal da und musste trotzdem noch einmal gelesen werden. Ziel: 0." />
      <Kv k="Geschrieben" v={n(z?.geschrieben)} title="Vom Modell geschrieben, samt Nachdenken." />
      {warm && <p className="info-satz">{BEREIT}</p>}
    </>
  )
}
const TEILE = [['system', 'Systemanweisung', 'g1'], ['tools', 'Werkzeuge', 'g2'], ['files', 'Gelesene Dateien', 'g3'], ['talk', 'Gespräch', 'g4']] as const
function Kontext({ st, fenster, zu }: { st: ContextStats | null; fenster: number; zu: () => void }): React.JSX.Element {
  const p = st?.parts
  const settings = useStore((s) => s.settings)
  const laeuft = useStore((s) => anyRunActive(s))
  const lim = st ? tokenLimits(st, settings) : null
  const voll = !!st && !!lim && st.usedTokens >= lim.warnAt
  return (
    <>
      <h4>Kontext<span className="dim">{st && st.usedTokens > 0 ? `${tausend(st.usedTokens)}${fenster ? ` von ${tausend(fenster)}` : ''}` : ''}</span></h4>
      {p && fenster > 0 && <div className="sum" aria-hidden>{TEILE.map(([k, n, f]) => <i key={k} className={f} title={n} style={{ width: `${(p[k] / fenster) * 100}%` }} />)}</div>}
      {TEILE.map(([k, n, f]) => <Kv key={k} k={n} v={p ? zahl(p[k]) : STRICH} farbe={f} />)}
      {voll && <p className="info-satz">Ab {tausend(lim!.compressAt)} fasst Forge den Verlauf von selbst zusammen.{!laeuft && <> <button type="button" className="link-btn" onClick={() => { zu(); void compress('summarize') }}>Jetzt zusammenfassen</button></>}</p>}
    </>
  )
}

type Gruppe = 'tempo' | 'token' | 'kontext'

export default function Statuszeile(): React.JSX.Element {
  const roh = useStore(zahlenVon)
  const z = laufZahlen(roh)
  const chat = useStore((s) => s.session !== null)
  const laeuft = useStore((s) => s.activeRunId !== null)
  const live = useStore((s) => (s.activeRunId !== null ? Math.round(s.liveTps) : 0))
  const st = useStore((s) => s.session?.stats ?? null)
  const einst = useStore((s) => s.settings.model.contextWindow)
  const zeigeTempo = useStore((s) => s.settings.ui.tempoZeigen !== false)
  const fenster = st?.contextWindow || einst || 0
  const pct = st && st.usedTokens > 0 && fenster > 0 ? Math.min(100, Math.round((st.usedTokens / fenster) * 100)) : null
  const cache = z?.cachePct ?? null
  const warm = useStore(isWarm)
  const [auf, setAuf] = useState<Gruppe | null>(null)
  const [menue, setMenue] = useState<{ x: number; y: number } | null>(null)
  const refs = { tempo: useRef<HTMLButtonElement>(null), token: useRef<HTMLButtonElement>(null), kontext: useRef<HTMLButtonElement>(null) }
  const zu = (): void => setAuf(null)
  const knopf = (g: Gruppe): React.ButtonHTMLAttributes<HTMLButtonElement> & { ref: React.Ref<HTMLButtonElement> } => ({
    ref: refs[g], type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': auf === g, onClick: () => setAuf((x) => (x === g ? null : g))
  })
  return (
    <div className={`stat${chat ? '' : ' leer'}`} aria-hidden={!chat}>
      {zeigeTempo && (
        <button {...knopf('tempo')} aria-label="Geschwindigkeit">
          <span>Ø {z?.schnitt ?? STRICH} Tok/s</span><i className={`ld${laeuft ? ' an' : ''}`} /><span className={laeuft ? 'jetzt' : undefined}>{live} Tok/s</span>
        </button>
      )}
      <button {...knopf('token')} aria-label={`Cache und Token${warm ? ', schon eingelesen' : ''}`} title={warm ? BEREIT : undefined}><span>Cache {cache ?? STRICH}{cache === null ? '' : ' %'}{warm && ' · bereit'}</span></button>
      <button {...knopf('kontext')} aria-label={pct === null ? 'Kontext' : `Kontext ${tausend(st!.usedTokens)} von ${tausend(fenster)} (${pct} %)`} onContextMenu={(e) => { e.preventDefault(); setMenue({ x: e.clientX, y: e.clientY }) }}>
        <span className="ctx-fuell"><i style={{ width: `${pct ?? 0}%` }} /></span><span>Kontext {pct ?? STRICH}{pct === null ? '' : ' %'}</span>
      </button>
      {auf && (
        <Popover anchor={refs[auf]} placement="top" gap={8} onClose={zu} className="info" role="dialog" label={auf === 'tempo' ? 'Geschwindigkeit' : auf === 'token' ? 'Token' : 'Kontext'}>
          {auf === 'tempo' ? <Tempo z={z} /> : auf === 'token' ? <Token z={z} /> : <Kontext st={st} fenster={fenster} zu={zu} />}
          <button type="button" className="all" onClick={() => { zu(); openAnalyse() }}>Ganze Analyse öffnen</button>
        </Popover>
      )}
      {menue && <KontextMenue an={menue} onClose={() => setMenue(null)} />}
    </div>
  )
}

/** Rechtsklick auf „Kontext“: was man mit dem Verlauf tun kann. */
function KontextMenue({ an, onClose }: { an: { x: number; y: number }; onClose: () => void }): React.JSX.Element {
  const laeuft = useStore((s) => anyRunActive(s))
  const warum = laeuft ? 'Geht erst, wenn kein Auftrag läuft.' : undefined
  return (
    <Menu anchor={an} label="Kontext" focus="panel" onClose={onClose} entries={[
      { label: 'Verlauf zusammenfassen', disabled: laeuft, hint: warum ?? 'Das Modell fasst ältere Nachrichten zusammen. Danach ist wieder Platz.', run: () => void compress('summarize') },
      { label: 'Alte Ausgaben entfernen', disabled: laeuft, hint: warum ?? 'Nimmt die ältesten Ausgaben von Werkzeugen heraus, ohne das Modell zu fragen.', run: () => void compress('drop_tool_outputs') },
      { label: 'Verlauf vorab einlesen', disabled: laeuft, hint: warum ?? 'Das Modell liest den Verlauf schon ein, damit deine nächste Nachricht sofort dran ist.', run: () => void prewarmNow() },
      { sep: true },
      { label: 'Einzelheiten …', run: () => openContextDialog(true) }
    ]} />
  )
}
