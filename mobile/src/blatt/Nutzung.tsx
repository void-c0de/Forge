// Fenster "Nutzung" hinter dem Ring: Kontext, was wiederverwendet wurde, Tempo, Zeiten des letzten Laufs. Nur gemessene Werte.
import { useEffect, useState } from 'react'
import { grundInWorten } from '../../../src/core/analyse'
import { dauer } from '../../../src/renderer/src/components/schritte/sicht'
import { fmtK } from '../lib/format'
import type { UsageRange } from '../lib/types'
import { useTempo } from '../state/laufend'
import { loadUsage, prewarm, useStore } from '../state/store'
import { verkleinern } from '../state/taten'
import { fenster, fensterZu, uiStand, weiter } from '../state/ui'
import { Gruppe, Teiler, Warten, Zeig } from '../ui/Teile'
import { modellName } from './Modell'

function Kasten({ t, v, s, teile }: { t: string; v: string; s?: string; teile?: [number, string?][] }): React.JSX.Element {
  return <div><span className="t"><span className="kopfz">{t}<span className="v">{v}</span></span>{teile && <span className="bar" aria-hidden>{teile.map(([n, c], i) => <i key={i} className={c} style={{ width: `${n}%` }} />)}</span>}{s && <small>{s}</small>}</span></div>
}
function Nutzung(): React.JSX.Element {
  const s = useStore((x) => x.session)
  const laeuft = useStore((x) => !!x.activeRunId)
  const tok = useTempo(laeuft)
  const st = s?.stats
  if (!s || !st) return <p className="leer">Noch nichts gemessen. Nach dem ersten Auftrag stehen hier Kontext, Tempo und Zeiten.</p>
  const letzter = Object.values(s.runRecords ?? {}).filter((r) => r.telemetry).sort((a, b) => b.endedAt - a.endedAt)[0]?.telemetry
  const cache = st.cacheHitPct
  const zeiten = letzter ? ([['Denken', letzter.thinkingMs], ['Werkzeuge', letzter.toolsMs + letzter.verifyMs], ['Schreiben', letzter.outputMs], ['Lesen', letzter.prefillMs]] as const).filter(([, ms]) => ms >= 500) : []
  const summe = zeiten.reduce((a, [, ms]) => a + ms, 0) || 1
  const gruende = [...(st.cacheHistory ?? [])].reverse().filter((r) => r.miss && r.reason).slice(0, 3)
  return (
    <>
      <div className="h3">Dieser Chat</div>
      <Gruppe>
        <Kasten t="Kontext" v={`${Math.round(st.usedPct)} %`} teile={[[Math.min(100, st.usedPct)]]} s={`${fmtK(st.usedTokens)} von ${fmtK(st.contextWindow)} Token${st.contextWindowSource === 'estimated' ? ' (geschätzt)' : ''}. Ab ${st.compressThresholdPct} % fasst Forge Älteres zusammen.`} />
      </Gruppe>
      <Gruppe>
        {cache !== undefined && <Kasten t="Wiederverwendet" v={`${Math.round(cache)} %`} teile={[[cache]]} s={st.cacheTokens ? `${fmtK(st.cacheTokens)} Token nicht neu gelesen` : undefined} />}
        <Kasten t="Tempo" v={tok ? `${tok} Tok/s` : st.tokensPerSecond ? `${Math.round(st.tokensPerSecond)} Tok/s` : 'noch nichts'} s={tok ? 'gerade live' : 'bei der letzten Antwort'} />
        {letzter && <Kasten t="Letzter Lauf" v={dauer(letzter.totalMs)} teile={zeiten.map(([, ms]) => [(ms / summe) * 100])} s={zeiten.map(([n, ms]) => `${dauer(Math.round(ms / 1000) * 1000).replace(',0', '')} ${n}`).join(', ')} />}
      </Gruppe>
      {gruende.length > 0 && <><div className="h3">Unnötig neu gelesen</div><Gruppe>{gruende.map((r) => <div key={r.at}><span className="t">{grundInWorten(r.reason!)}<small>{fmtK(r.promptEvalTokens)} Token</small></span></div>)}</Gruppe></>}
      <Gruppe>
        <Zeig text="Kontext verkleinern" klein="Fasst Älteres zusammen, damit wieder Platz ist" aus={laeuft} onClick={() => { fensterZu(); void verkleinern(s.id) }} />
        <Zeig text="Verlauf vorab einlesen" klein="Dann beginnt die nächste Antwort schneller" aus={laeuft} onClick={() => { fensterZu(); void prewarm() }} />
        <Zeig text="Nutzung insgesamt" onClick={() => weiter({ name: 'Nutzung insgesamt', inhalt: <Insgesamt /> })} />
      </Gruppe>
    </>
  )
}
export function nutzungFenster(): void { fenster({ name: 'Nutzung', inhalt: <Nutzung /> }) }

export function Insgesamt(): React.JSX.Element {
  const [r, setR] = useState<UsageRange>('30d')
  const u = useStore((s) => s.usage)
  const liebstes = useStore((s) => (s.usage?.favoriteModel ? modellName(s.usage.favoriteModel, s.modelsInfo) : ''))
  useEffect(() => { void loadUsage(r) }, [r])
  const tage = (u?.days ?? []).slice(-30)
  const max = Math.max(1, ...tage.map((d) => d.count))
  return (
    <>
      <Teiler name="Zeitraum" punkte={[['7d', '7 Tage'], ['30d', '30 Tage'], ['all', 'Gesamt']] as const} wert={r} onWahl={setR} />
      {!u ? <Warten text="Zählt zusammen" /> : (
        <>
          <Gruppe>
            <div><span className="t">Token</span><span className="v">{fmtK(u.totalTokens)}</span></div>
            <div><span className="t">Antworten</span><span className="v">{u.messages.toLocaleString('de-DE')}</span></div>
            <div><span className="t">Chats</span><span className="v">{u.sessions.toLocaleString('de-DE')}</span></div>
            <div><span className="t">Tage mit Forge</span><span className="v">{u.activeDays}</span></div>
            {liebstes && <div><span className="t">Am meisten benutzt</span><span className="v">{liebstes}</span></div>}
          </Gruppe>
          {tage.length > 0 && <div className="tage" role="img" aria-label="Antworten je Tag">{tage.map((d) => <i key={d.date} style={{ height: `${Math.max(3, (d.count / max) * 100)}%` }} />)}</div>}
          {u.peakHour != null && <p className="note">Am meisten los ist um {u.peakHour} Uhr.</p>}
        </>
      )}
    </>
  )
}
export function insgesamtFenster(): void { const s = { name: 'Nutzung insgesamt', inhalt: <Insgesamt /> }; if (uiStand().seiten.length) weiter(s); else fenster(s) }
