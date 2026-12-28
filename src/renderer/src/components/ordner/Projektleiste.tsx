// Projektleiste: klebt im neuen Chat oben am Eingabefeld (docs/design/DESIGN.md, „Projekt und Ordner wählen“; Vorlage: leiste in logik.js).
// Projekt mit Auswahl, weitere Ordner (Schloss = nur lesen), „Ordner hinzufügen“, rechts der Pfad des Hauptordners. Menüs gehen nach oben auf.
// Im laufenden Chat steht das Projekt im Kopf, dort entfällt die Leiste.
import React, { useRef, useState } from 'react'
import type { FolderInfo } from '../../../../core/types'
import { useStore } from '../../state/store'
import { gleich, projektFenster, useBereich, useOrdnerStand, waehleProjekt } from '../../state/ordner'
import { Icon } from '../ui/Icon'
import { OrdnerSymbol } from '../ui/Ordner'
import Menu from '../ui/Menu'
import OrdnerMenue from './OrdnerMenue'
import { OrdnerDazu } from './OrdnerWahl'

function OrdnerKnopf({ f }: { f: FolderInfo }): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState(false)
  return (
    <>
      <button ref={ref} type="button" className="lo" title={`${f.path}${f.main ? ', hier wird gebaut' : f.access === 'lesen' ? ', nur lesen' : ', darf ändern'}`} aria-haspopup="menu" aria-expanded={auf} onClick={() => setAuf((x) => !x)}>
        <Icon name={f.access === 'lesen' ? 'lock' : 'folder'} size={15} /><span>{f.name}</span>
      </button>
      {auf && <OrdnerMenue ordner={f} anchor={ref} placement="top-start" onClose={() => setAuf(false)} />}
    </>
  )
}

export default function Projektleiste(): React.JSX.Element | null {
  const neu = useStore((s) => !s.session)
  const b = useBereich()
  const projekte = useOrdnerStand((s) => s.projekte)
  const haupt = useRef<HTMLButtonElement>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState<'projekt' | 'ordner' | null>(null)
  if (!neu) return null
  const main = b.folders[0]
  const ohne = !b.project && !main || (!b.project && b.scope !== null && 'folders' in b.scope && b.folders.length > 0)
  const name = b.project ? b.project.name : 'Ohne Projekt'
  const weitere = b.project ? b.folders.slice(1) : b.folders
  return (
    <div className="leiste">
      <button ref={haupt} type="button" className="lo haupt" title={main ? `${name}\n${main.path}` : 'Projekt wählen'} aria-haspopup="menu" aria-expanded={auf === 'projekt'} onClick={() => setAuf((x) => (x === 'projekt' ? null : 'projekt'))}>
        <OrdnerSymbol offen={auf === 'projekt'} size={15} /><span className="lo-name">{name}</span><Icon name="down" size={13} />
      </button>
      {weitere.map((f) => <OrdnerKnopf key={f.path} f={f} />)}
      <button ref={plus} type="button" className="lo plus2" title="Ordner hinzufügen" aria-label="Ordner hinzufügen" aria-haspopup="dialog" aria-expanded={auf === 'ordner'} onClick={() => setAuf((x) => (x === 'ordner' ? null : 'ordner'))}>
        <Icon name="folderPlus" size={15} />{b.folders.length > 1 ? null : <span>{b.folders.length ? 'Ordner hinzufügen' : 'Ordner wählen'}</span>}
      </button>
      {main && <span className="mono lp" title={main.path}>{main.path}</span>}
      {auf === 'projekt' && (
        <Menu anchor={haupt} placement="top-start" label="Projekt wählen" className="projekt-menue" onClose={() => setAuf(null)} entries={[
          { head: 'Wo soll Forge bauen?' },
          ...projekte.map((p) => ({ id: p.path, icon: 'folder' as const, label: p.name, desc: p.path, hint: p.folders.length > 1 ? `${p.folders.length} Ordner:\n${p.folders.map((f) => f.path).join('\n')}` : p.path, checked: !!b.project && gleich(b.project.path, p.path), run: () => waehleProjekt(p.path) })),
          { icon: 'note' as const, label: 'Ohne Projekt', hint: 'Der Chat gehört zu keinem Projekt. Forge legt Dateien in einem eigenen Arbeitsordner an – oder du gibst dem Chat eigene Ordner.', checked: ohne, run: () => waehleProjekt(null) },
          { sep: true },
          { icon: 'folderPlus' as const, label: 'Neues Projekt …', hint: 'Name und Ordner festlegen, auch einen neuen Ordner anlegen.', run: () => projektFenster() }
        ]} />
      )}
      {auf === 'ordner' && <OrdnerDazu anchor={plus} onClose={() => setAuf(null)} />}
    </div>
  )
}
