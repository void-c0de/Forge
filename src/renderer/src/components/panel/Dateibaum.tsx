// Inhalt im Seitenfenster: Dateien aller Ordner des Projekts (docs/design/DESIGN.md, „Ordner (Dateibaum)“). Suche oben, geänderte Dateien
// mit +N −N, unten „Ordner hinzufügen“. Das Fenster drumherum (Spalte, Breite, Knopf) stellt panel/Seitenfenster.tsx.
import React, { useEffect, useRef, useState } from 'react'
import type { FolderInfo } from '../../../../core/types'
import { openFile, useStore } from '../../state/store'
import { ohneOrdner, useBereich } from '../../state/ordner'
import { parsePathRef } from '../../lib/paths'
import { stelleVon, zeigePfad } from '../../lib/baum'
import { useGeaendert, useLiveDatei } from '../../lib/geaendert'
import { Icon } from '../ui/Icon'
import Baum from '../ordner/Baum'
import { OrdnerDazu } from '../ordner/OrdnerWahl'
import OrdnerMenue from '../ordner/OrdnerMenue'

/** Suchtext und Rollstand ueberstehen das Zuklappen und den Wechsel des Reiters. */
let suchtext = ''
let gerollt = 0

export default function Dateibaum(): React.JSX.Element {
  const b = useBereich()
  const geaendert = useGeaendert()
  const roh = useLiveDatei()
  const offen = useStore((s) => (s.panel === 'datei' ? s.preview?.path ?? null : null))
  const zeige = useStore((s) => s.treeReveal)
  const [q, setQ] = useState(suchtext)
  const [wahl, setWahl] = useState(false)
  const [menue, setMenue] = useState<{ f: FolderInfo; at: { x: number; y: number; viaKey: boolean } } | null>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const liste = useRef<HTMLDivElement>(null)
  const setze = (v: string): void => { suchtext = v; setQ(v) }
  useEffect(() => { if (liste.current) liste.current.scrollTop = gerollt }, [])
  useEffect(() => { if (zeige) setze('') }, [zeige?.nonce]) // eslint-disable-line react-hooks/exhaustive-deps
  const anzeige = (p: string | null): string | null => { const z = p ? stelleVon(b.folders, parsePathRef(p).path) : null; return z ? zeigePfad(b.folders[z.i]!, z.rel) : null }
  return (
    <>
      <label className="find">
        <Icon name="search" size={14} />
        <input value={q} placeholder="Datei suchen" aria-label="Datei suchen" autoComplete="off" spellCheck={false} title="Sucht in allen Ordnern des Projekts, auch nach Teilen des Pfads (src/zeit). Enter öffnet den ersten Treffer."
          onChange={(e) => setze(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setze('') }
            if (e.key === 'Enter') liste.current?.querySelector<HTMLElement>('.or[data-f]')?.click()
            if (e.key === 'ArrowDown') { e.preventDefault(); liste.current?.querySelector<HTMLElement>('.or')?.focus() }
          }} />
      </label>
      <div className="ol" ref={liste} onScroll={(e) => { gerollt = e.currentTarget.scrollTop }}>
        {ohneOrdner(b) && <div className="lee">Dieser Chat hat noch keinen Ordner. Was Forge anlegt, steht hier.</div>}
        <Baum bereich={b} leer={ohneOrdner(b) ? '' : undefined} suche={q} beobachten geaendert={geaendert} live={anzeige(roh)} auswahl={anzeige(offen)} zeige={zeige} onDatei={(p) => void openFile(p)}
          onOrdnerMenue={(f, at) => setMenue({ f, at })} />
      </div>
      <button ref={plus} type="button" className="or plus1" aria-haspopup="dialog" aria-expanded={wahl} title="Forge darf dann auch dort lesen – oder ändern, wenn du es erlaubst. Kostet keine Token." onClick={() => setWahl((x) => !x)}>
        <Icon name="folderPlus" size={14} /><span className="nm">Ordner hinzufügen</span>
      </button>
      {wahl && <OrdnerDazu anchor={plus} onClose={() => setWahl(false)} />}
      {menue && <OrdnerMenue ordner={menue.f} anchor={menue.at} focus={menue.at.viaKey ? 'item' : 'panel'} onClose={() => setMenue(null)} />}
    </>
  )
}
