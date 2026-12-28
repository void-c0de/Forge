// Reiter „Terminal“ im Seitenfenster: Ausgaben der Werkzeuge dieses Chats, neueste oben. Erscheint erst, wenn man ihn oeffnet.
import React from 'react'
import { useStore, type ToolOutput } from '../../state/store'
import { ExactPre } from '../ExactText'
import { kopfVon } from '../schritte/verben'
import { fmtZeit } from './zeit'

export function TerminalPanel(): React.JSX.Element {
  const outputs = useStore((s) => s.toolOutputs)
  const active = useStore((s) => s.activeRunId)
  const items = outputs.slice(-60).reverse()
  return (
    <div className="panel-body">
      {active && <div className="muted small panel-note"><span className="spinner" /> Ein Auftrag läuft – neue Ausgaben erscheinen hier.</div>}
      {items.length === 0 && <div className="muted panel-empty">Noch keine Ausgaben. Sobald Forge Befehle ausführt oder Dateien liest, steht die Ausgabe hier.</div>}
      {items.map((t) => { const k = kopfVon({ name: t.name, arguments: t.args }); return (
        <details key={t.callId} className={`term-item ${t.ok ? '' : 'bad'}`}>
          <summary>
            <span className="term-name">{k.war}</span>
            <span className="mono term-arg" title={argLine(t) || k.ziel}>{k.ziel}</span>
            <span className="muted small">{fmtZeit(t.at)}</span>
          </summary>
          <ExactPre text={t.output} empty="(keine Ausgabe)" copy className="term-out" />
        </details>
      ) })}
    </div>
  )
}

function argLine(t: ToolOutput): string {
  const a = t.args
  const v = a.command ?? a.path ?? a.query ?? a.url ?? a.pattern
  return v === undefined ? '' : String(v)
}

/** Trefferliste aus der web_search-Textausgabe ("1. Titel\n   URL\n   Snippet"). */

export default TerminalPanel
