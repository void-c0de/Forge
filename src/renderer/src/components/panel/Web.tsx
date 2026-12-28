// Reiter „Web“ im Seitenfenster: letzte Suchen und geladene Seiten. Erscheint erst, wenn man ihn oeffnet.
import React from 'react'
import { useStore } from '../../state/store'
import { ExactPre } from '../ExactText'
import { Icon } from '../ui/Icon'
import { fmtZeit } from './zeit'

export function parseSearchHits(output: string): { title: string; url: string; snippet: string }[] {
  const hits: { title: string; url: string; snippet: string }[] = []
  const lines = output.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\d+\.\s+(.+)$/.exec(lines[i])
    if (!m) continue
    const url = (lines[i + 1] ?? '').trim()
    if (!/^https?:\/\//i.test(url)) continue
    const snippet = (lines[i + 2] ?? '').trim()
    hits.push({ title: m[1].trim(), url, snippet: /^https?:\/\//i.test(snippet) || /^\d+\.\s/.test(snippet) ? '' : snippet })
  }
  return hits
}

export function openUrl(url: string): void {
  // Main oeffnet http(s) ueber setWindowOpenHandler im Systembrowser.
  if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener')
}

export default function WebPanel(): React.JSX.Element {
  const results = useStore((s) => s.webResults)
  const items = results.slice(-30).reverse()
  return (
    <div className="panel-body">
      {items.length === 0 && <div className="muted panel-empty">Noch nichts im Web gesucht oder gelesen.</div>}
      {items.map((r) => {
        if (r.name === 'web_search') {
          const hits = parseSearchHits(r.output)
          return (
            <div key={r.callId} className="web-item">
              <div className="web-head"><Icon name="search" /> Suche: <b>{String(r.args.query ?? '')}</b> <span className="muted small">{fmtZeit(r.at)}</span></div>
              {!r.ok && <div className="err small">{r.output}</div>}
              {hits.map((h, i) => (
                <div key={i} className="web-hit">
                  <a href={h.url} onClick={(e) => { e.preventDefault(); openUrl(h.url) }} title={h.url}>{h.title}</a>
                  <div className="muted small web-url">{h.url}</div>
                  {h.snippet && <div className="small">{h.snippet}</div>}
                </div>
              ))}
              {r.ok && hits.length === 0 && <ExactPre text={r.output} copy className="term-out" />}
            </div>
          )
        }
        const url = String(r.args.url ?? '')
        const title = /^Titel:\s*(.+)$/m.exec(r.output)?.[1] ?? url
        const cut = /\(gekürzt auf (\d+) Zeichen\)/.exec(r.output)
        return (
          <details key={r.callId} className="web-item">
            <summary className="web-head">
              <Icon name="globe" /> Seite: <a href={url} onClick={(e) => { e.preventDefault(); e.stopPropagation(); openUrl(url) }} title={url}>{title}</a>
              <span className="muted small"> · {r.output.length.toLocaleString('de-DE')} Zeichen{cut ? ' · gekürzt' : ''} · {fmtZeit(r.at)}</span>
            </summary>
            <ExactPre text={r.output} copy className="term-out" />
          </details>
        )
      })}
    </div>
  )
}
