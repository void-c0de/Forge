// Ein Eintrag des Gedaechtnisses: ganzer Text, Art, "Gilt für" (umschaltbar), woher, Bearbeiten, Vergessen mit "Rückgängig".
import { useState } from 'react'
import { artVon } from '../lib/gedaechtnis'
import { basename } from '../lib/format'
import { chatTitel } from '../lib/sessions'
import type { MemoryPoint } from '../lib/types'
import { useStore } from '../state/store'
import { punktAendern, vergessen } from '../state/taten'
import { eineZurueck, fenster, fensterZu, uiStand, weiter } from '../state/ui'
import { oeffneChat } from '../ui/gehen'
import { Gruppe, Knopf, Satz, Wahl, Wert, Zeig } from '../ui/Teile'
import { Text } from '../ui/Text'

export function punktFenster(id: string, titel: string, dazu = false): void {
  const s = { name: 'Gemerkt', inhalt: <Punkt id={id} titel={titel} /> }
  if (dazu && uiStand().seiten.length) weiter(s); else fenster(s)
}
function Punkt({ id, titel }: { id: string; titel: string }): React.JSX.Element {
  const p = useStore((s) => s.memory.find((x) => x.id === id))
  const chat = useStore((s) => (p?.sessionId ? s.sessions.find((x) => x.id === p.sessionId) : undefined))
  const [edit, setEdit] = useState<{ title: string; body: string } | null>(null)
  if (!p) return <><p className="p">{titel}</p><p className="note">Dieser Eintrag ist nicht mehr da. Vielleicht wurde er am PC vergessen.</p></>
  if (edit) {
    return (
      <>
        <textarea className="feld kbd" rows={2} aria-label="Satz" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
        <textarea className="feld kbd" rows={6} aria-label="Mehr dazu" placeholder="Mehr dazu (wenn nötig)" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
        <div className="acts"><Knopf haupt text="Speichern" aus={!edit.title.trim()} onClick={() => { void punktAendern(id, { title: edit.title.trim(), body: edit.body.trim() }).then((ok) => { if (ok) setEdit(null) }) }} /><Knopf text="Abbrechen" onClick={() => setEdit(null)} /></div>
      </>
    )
  }
  return (
    <>
      <p className="p"><Satz text={p.title} /></p>
      {p.body.trim() && p.body.trim() !== p.title.trim() && <Text text={p.body} />}
      <Gruppe>
        <Wert text="Art" wert={artVon(p).name} />
        <Wert text="Benutzt" wert={p.uses ? `${p.uses} Mal` : 'noch nie'} />
        <Zeig text="Gilt für" wert={p.project ? basename(p.project) : 'überall'} aus={p.readOnly} onClick={() => weiter({ name: 'Gilt für', inhalt: <Geltung p={p} /> })} />
        {chat && <Zeig text="Aus dem Chat" klein={chatTitel(chat.title)} onClick={() => { fensterZu(); oeffneChat(chat.id) }} />}
      </Gruppe>
      {p.readOnly ? <p className="note">Kommt aus einem gemeinsamen Ordner und lässt sich hier nicht ändern.</p>
        : <div className="acts"><Knopf text="Bearbeiten" onClick={() => setEdit({ title: p.title, body: p.body })} /><Knopf text="Vergessen" onClick={() => { fensterZu(); void vergessen([p]) }} /></div>}
    </>
  )
}
function Geltung({ p }: { p: MemoryPoint }): React.JSX.Element {
  const projekte = useStore((s) => s.projects)
  const alle = p.project && !projekte.includes(p.project) ? [p.project, ...projekte] : projekte
  return (
    <>
      <Wahl name="Gilt für" wert={p.project ?? ''} onWahl={(w) => { eineZurueck(); void punktAendern(p.id, { project: w || null }) }}
        punkte={[{ wert: '', text: 'Überall', klein: 'In jedem Chat' }, ...alle.map((x) => ({ wert: x, text: basename(x), klein: 'Nur in diesem Projekt' }))]} />
    </>
  )
}
