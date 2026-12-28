// „@“ in der Nachricht: derselbe Dateibaum wie im Seitenfenster über dem Eingabefeld (docs/design/DESIGN.md, „Ordner (Dateibaum)“). Tippen sucht
// Dateien in allen Ordnern und Symbole (Funktionen, Klassen …) im Hauptordner, Enter fügt den ersten Treffer ein. Vorlage: pick in logik.js.
import React, { useEffect, useRef, useState } from 'react'
import type { FileSuggestion } from '../../../preload/api'
import { getApi } from '../state/api'
import { useStore } from '../state/store'
import { ohneOrdner, useBereich } from '../state/ordner'
import { vollPfad } from '../lib/baum'
import Popover, { type Anchor } from './ui/Popover'
import { Icon } from './ui/Icon'
import Baum from './ordner/Baum'
import { OrdnerDazu } from './ordner/OrdnerWahl'

/** Deutsche Bezeichnung fuer die Art eines Symbols aus der Repo-Karte. */
export function symbolKindLabel(kind: string): string {
  const k: Record<string, string> = {
    function: 'Funktion', method: 'Methode', class: 'Klasse', interface: 'Schnittstelle', type: 'Typ', enum: 'Aufzählung',
    const: 'Konstante', struct: 'Struktur', trait: 'Trait', impl: 'Implementierung', module: 'Modul', def: 'Funktion', namespace: 'Namensraum'
  }
  return k[kind] ?? 'Symbol'
}

export interface GewaehlteDatei { path: string; abs: string; symbol?: FileSuggestion['symbol'] }

/** Symbole zum Suchwort (nur mit offenem Chat - die Repo-Karte gehoert zum Projekt). */
function useSymbole(q: string): FileSuggestion[] {
  const id = useStore((s) => s.session?.id ?? null)
  const [r, setR] = useState<FileSuggestion[]>([])
  useEffect(() => {
    if (!id || q.length < 2 || /[/.]/.test(q)) { setR([]); return }
    let lebt = true
    const t = setTimeout(() => { getApi().files2.suggest({ sessionId: id, query: q, limit: 12 }).then((l) => { if (lebt) setR(l.filter((x) => x.symbol)) }).catch(() => { if (lebt) setR([]) }) }, 150)
    return () => { lebt = false; clearTimeout(t) }
  }, [id, q])
  return r
}

export default function FileMention({ anchor, query = '', onPick, onClose }: { anchor: Anchor; query?: string; onPick: (f: GewaehlteDatei) => void; onClose: () => void }): React.JSX.Element {
  const b = useBereich()
  const [q, setQ] = useState(query)
  const feld = useRef<HTMLInputElement>(null)
  const liste = useRef<HTMLDivElement>(null)
  const symbole = useSymbole(q.trim())
  const [wahl, setWahl] = useState(false)
  const plus = useRef<HTMLButtonElement>(null)
  const ohne = !b.folders.length || ohneOrdner(b)
  useEffect(() => { feld.current?.focus({ preventScroll: true }) }, [])
  // Ordner gerade dazugekommen: der Knopf ist weg, weiter geht es im Suchfeld
  useEffect(() => { if (!ohne && !wahl) feld.current?.focus({ preventScroll: true }) }, [ohne, wahl])
  return (
    <Popover anchor={anchor} placement="top-start" onClose={onClose} className="pick" role="dialog" label="Datei in die Nachricht einfügen" watch={`${q}|${symbole.length}`}>
      <label className="find">
        <Icon name="search" size={14} />
        <input ref={feld} value={q} placeholder="Datei suchen" aria-label="Datei suchen" autoComplete="off" spellCheck={false} title="Datei-, Ordner- oder Symbolnamen tippen. Enter fügt den ersten Treffer ein – die Datei geht mit der Nachricht ans Modell."
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); liste.current?.querySelector<HTMLElement>('.or[data-f], .or[data-symbol]')?.click() }
            else if (e.key === 'ArrowDown') { e.preventDefault(); liste.current?.querySelector<HTMLElement>('.or')?.focus() }
            else if (e.key === 'Backspace' && !q) { e.preventDefault(); onClose() }
          }} />
      </label>
      <div className="ol" ref={liste}>
        <Baum bereich={b} suche={q} onDatei={(path, abs) => onPick({ path, abs })} leer="Dieser Chat hat noch keinen Ordner." />
        {symbole.length > 0 && <div className="ow-kopf">Im Code</div>}
        {symbole.map((f) => (
          <button key={`${f.path}#${f.symbol!.name}:${f.symbol!.line}`} type="button" className="or" data-symbol={f.symbol!.name} title={`${symbolKindLabel(f.symbol!.kind)} ${f.symbol!.name} in ${f.path}, Zeile ${f.symbol!.line} – setzt den Namen und @${f.path} ein`}
            onClick={() => onPick({ path: f.path, abs: b.folders[0] ? vollPfad(b.folders[0], f.path) : f.path, symbol: f.symbol })}>
            <Icon name="symbol" size={14} /><span className="nm">{f.symbol!.name}</span><span className="dim">{symbolKindLabel(f.symbol!.kind)}</span>
          </button>
        ))}
      </div>
      {(ohne || wahl) && (
        <button ref={plus} type="button" className="or plus1" aria-haspopup="dialog" aria-expanded={wahl} title="Forge darf dann auch dort lesen – oder ändern, wenn du es erlaubst. Kostet keine Token." onClick={() => setWahl((x) => !x)}>
          <Icon name="folderPlus" size={14} /><span className="nm">Ordner hinzufügen</span>
        </button>
      )}
      {wahl && <OrdnerDazu anchor={plus} onClose={() => setWahl(false)} />}
    </Popover>
  )
}
