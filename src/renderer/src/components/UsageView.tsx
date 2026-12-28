// Nutzung aller Chats (Reiter „Analyse“, Umfang „Insgesamt“): Summen als Liste, Kalender, Tageszeit, Modelle.
import React, { useEffect, useState } from 'react'
import type { UsageOverview, UsageRange } from '../../../preload/api'
import { errText, useStore } from '../state/store'
import { getApi } from '../state/api'
import { Tabs } from './ui/Tabs'
import { IconButton } from './ui/Button'
import { sichern } from '../lib/sichern'

const de = (n: number): string => n.toLocaleString('de-DE')
/** Eine Zeile je Tag (Semikolon und BOM: Excel auf Deutsch). */
export const tageCsv = (d: Pick<UsageOverview, 'days'>): string => `\uFEFFTag;Antworten;Token\r\n${d.days.map((x) => `${x.date};${x.count};${x.tokens}`).join('\r\n')}\r\n`

const RANGES: { value: UsageRange; label: string }[] = [
  { value: '7d', label: '7 Tage' }, { value: '30d', label: '30 Tage' }, { value: 'all', label: 'Alles' }
]
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']

export function fmtBig(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Mio.`
  if (n >= 1000) return `${(n / 1000).toLocaleString('de-DE', { maximumFractionDigits: n < 100_000 ? 1 : 0 })} Tsd.`
  return n.toLocaleString('de-DE')
}

function fmtDay(date: string): string {
  const d = new Date(`${date}T12:00:00`)
  return `${WEEKDAYS[(d.getDay() + 6) % 7]} ${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}`
}

/** Stufe 0-4 nach Anteil am Maximum. */
export function level(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4)))
}

function Kv({ k, v, title }: { k: string; v: string; title?: string }): React.JSX.Element {
  return <div className="kv" title={title}><span>{k}</span><b>{v}</b></div>
}

function Heatmap({ days }: { days: UsageOverview['days'] }): React.JSX.Element {
  // Spalten = Wochen, Zeilen = Mo..So. Vorne mit Leerzellen auffuellen, damit der erste Tag auf dem richtigen Wochentag liegt.
  const max = days.reduce((a, d) => Math.max(a, d.count), 0)
  const first = days[0] ? new Date(`${days[0].date}T12:00:00`) : new Date()
  const lead = (first.getDay() + 6) % 7
  const cells: (UsageOverview['days'][number] | null)[] = [...Array<null>(lead).fill(null), ...days]
  const weeks: typeof cells[] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return (
    <div className="u-heat">
      <div className="u-heat-days">{WEEKDAYS.map((w, i) => <span key={w} className="muted small" style={{ visibility: i % 2 === 0 ? 'visible' : 'hidden' }}>{w}</span>)}</div>
      <div className="u-heat-grid" style={{ gridTemplateColumns: `repeat(${weeks.length}, 12px)` }}>
        {weeks.map((w, wi) => (
          <div key={wi} className="u-heat-col">
            {Array.from({ length: 7 }, (_, di) => {
              const d = w[di]
              if (!d) return <span key={di} className="u-cell empty" />
              return <span key={di} className={`u-cell l${level(d.count, max)}`} title={`${fmtDay(d.date)}: ${d.count} Antworten, ${d.tokens.toLocaleString('de-DE')} Token`} />
            })}
          </div>
        ))}
      </div>
      <div className="u-legend muted small">weniger <span className="u-cell l0" /><span className="u-cell l1" /><span className="u-cell l2" /><span className="u-cell l3" /><span className="u-cell l4" /> mehr</div>
    </div>
  )
}

function Hours({ hours }: { hours: number[] }): React.JSX.Element {
  const max = hours.reduce((a, b) => Math.max(a, b), 0)
  return (
    <div className="u-hours">
      {hours.map((h, i) => (
        <div key={i} className="u-hour" title={`${i}–${i + 1} Uhr: ${h} Antworten`}>
          <div className="u-hour-bar"><div className="u-hour-fill" style={{ height: `${max ? Math.max(h > 0 ? 6 : 0, (h / max) * 100) : 0}%` }} /></div>
          {i % 3 === 0 && <span className="muted u-hour-label">{i}</span>}
        </div>
      ))}
    </div>
  )
}

export default function UsageView(): React.JSX.Element {
  const [range, setRange] = useState<UsageRange>('all')
  const namen = useStore((s) => s.modelsInfo?.models)
  const [data, setData] = useState<UsageOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    setLoading(true); setError(null)
    getApi().usage.stats({ range })
      .then((d) => { if (alive) setData(d) })
      .catch((e: unknown) => { if (alive) setError(errText(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [range])

  const empty = data && data.messages === 0 && data.toolRounds === 0

  return (
    <>
      <div className="ana-lauf zeitraum"><Tabs className="seg" label="Zeitraum" value={range} onChange={setRange} items={RANGES.map((r) => ({ id: r.value, label: r.label }))} />
        {data && !empty && <IconButton icon="save" label="Tabelle speichern (CSV)" tip="Eine Zeile je Tag, für Excel oder LibreOffice" onClick={() => sichern(`forge-nutzung-${range}.csv`, tageCsv(data), 'text/csv;charset=utf-8')} />}</div>
      {error && <div className="err">Die Nutzung lässt sich gerade nicht lesen: {error}</div>}
      {loading && !data && <div className="dim">Lädt</div>}
      {empty && <div className="dim">In diesem Zeitraum gibt es noch nichts. Schreib die erste Nachricht.</div>}
      {data && !empty && (
        <>
          <h3>Alle Chats</h3>
          <div className="big">{fmtBig(data.totalTokens)} Token{typeof data.cacheHitPct === 'number' ? `, ${data.cacheHitPct} % aus dem Cache` : ''}</div>
          <Kv k="Chats" v={de(data.sessions)} />
          <Kv k="Antworten" v={de(data.messages)} />
          <Kv k="Schritte" v={de(data.toolRounds)} title="So oft hat das Modell in einem Auftrag ein Werkzeug benutzt." />
          <Kv k="Gelesen" v={de(data.promptTokens)} title="Alles, was das Modell gelesen hat, auch aus dem Cache." />
          <Kv k="Geschrieben" v={de(data.completionTokens)} />
          <Kv k="Tage mit Forge" v={de(data.activeDays)} />
          <Kv k="Am meisten los" v={data.peakHour === null ? '–' : `${data.peakHour} bis ${data.peakHour + 1} Uhr`} />
          <h3>Tage</h3>
          <Heatmap days={data.days} />
          <h3>Tageszeit</h3>
          <Hours hours={data.hours} />
          <h3>Modelle</h3>
          {data.byModel.map((r) => <Kv key={r.model} k={namen?.find((m) => m.id === r.model)?.name ?? r.model} v={`${fmtBig(r.tokens)} Token`} title={`${de(r.messages)} Antworten`} />)}
        </>
      )}
    </>
  )
}
