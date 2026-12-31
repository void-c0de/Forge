// Ein Eintrag des Gedaechtnisses: ganzer Text, Art, "Gilt für" (umschaltbar), woher, Bearbeiten, Vergessen mit "Rückgängig".
// Welle 85: Schalter „In jedem Chat zeigen“; bei „Gebaut“ (Arbeitsstand) Stand, Dateien, Offen, Start und der Knopf „Weiterbauen“.
import { useState } from 'react'
import { artVon, klasse, ohnePlatz, standZeilen } from '../lib/gedaechtnis'
import { basename } from '../lib/format'
import { chatTitel } from '../lib/sessions'
import type { MemoryPoint } from '../lib/types'
import { useStore } from '../state/store'
import { punktAendern, vergessen } from '../state/taten'
import { eineZurueck, fenster, fensterZu, uiStand, weiter } from '../state/ui'
import { oeffneChat, weiterbauen } from '../ui/gehen'
import { Gruppe, Knopf, Satz, Schalter, Wahl, Wert, Zeig } from '../ui/Teile'
import { Text } from '../ui/Text'

export function punktFenster(id: string, titel: string, dazu = false): void {
  const s = { name: 'Gemerkt', inhalt: <Punkt id={id} titel={titel} /> }
  if (dazu && uiStand().seiten.length) weiter(s); else fenster(s)
}
function Punkt({ id, titel }: { id: string; titel: string }): React.JSX.Element {
  const p = useStore((s) => s.memory.find((x) => x.id === id))
  const chat = useStore((s) => (p?.sessionId ? s.sessions.find((x) => x.id === p.sessionId) : undefined))
  const [edit, setEdit] = useState<{ title: string; body: string } | null>(null)
  const chatsDa = useStore((s) => s.sessions.length > 0)
  const zuViel = useStore((s) => !!p && klasse(p) === 'benutzer' && ohnePlatz(s.memory).has(p.id))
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
  const gebaut = p.art === 'stand'
  const immer = klasse(p) === 'benutzer'
  return (
    <>
      <p className="p"><Satz text={p.title} /></p>
      {p.body.trim() && p.body.trim() !== p.title.trim() && <Text text={p.body} />}
      {gebaut && standZeilen(p).length > 0 && <Gruppe>{standZeilen(p).map(([wort, text]) => <div key={wort}><span className="t">{wort}<small className="umbruch">{text}</small></span></div>)}</Gruppe>}
      <Gruppe>
        <Wert text="Art" wert={artVon(p).name} />
        {gebaut
          ? <Wert text="Ort" wert={p.project ? basename(p.project) : 'ohne Projektordner'} />
          : <Zeig text="Gilt für" wert={p.project ? basename(p.project) : 'überall'} aus={p.readOnly} onClick={() => weiter({ name: 'Gilt für', inhalt: <Geltung p={p} /> })} />}
        {gebaut ? <Wert text="Zuletzt" wert={new Date(p.updatedAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })} /> : (!immer || p.uses > 0) && <Wert text="Benutzt" wert={p.uses ? `${p.uses} Mal` : 'noch nie'} />}
        {chat && <Zeig text="Aus dem Chat" klein={chatTitel(chat.title)} onClick={() => { fensterZu(); oeffneChat(chat.id) }} />}
        {gebaut && !!p.sessionId && !chat && chatsDa && <Wert text="Aus dem Chat" wert="Chat gelöscht" klein="Der Eintrag bleibt, weil die Dateien bleiben." />}
        {!gebaut && <Schalter text="In jedem Chat zeigen" klein={zuViel ? 'Passt nicht mehr hinein. Kürze diesen Eintrag oder schalte einen anderen aus.' : 'Steht dann am Anfang jedes neuen Chats, in dem er gilt.'} an={immer} aus={p.readOnly} onChange={(an) => void punktAendern(id, an ? { art: 'benutzer' } : { art: null, ...(klasse({ ...p, art: undefined }) === 'benutzer' ? { tags: p.tags.filter((t) => t.toLowerCase() !== 'regel') } : {}) })} />}
      </Gruppe>
      {p.readOnly ? <><p className="note">Kommt aus einem gemeinsamen Ordner und lässt sich hier nicht ändern.</p>{gebaut && <div className="acts"><Knopf haupt text="Weiterbauen" onClick={() => void weiterbauen(p)} /></div>}</>
        : <div className="acts">{gebaut && <Knopf haupt text="Weiterbauen" onClick={() => void weiterbauen(p)} />}<Knopf text="Bearbeiten" onClick={() => setEdit({ title: p.title, body: p.body })} /><Knopf text="Vergessen" onClick={() => { fensterZu(); void vergessen([p]) }} /></div>}
    </>
  )
}
function Geltung({ p }: { p: MemoryPoint }): React.JSX.Element {
  const projekte = useStore((s) => s.projects)
  const alle = p.project && !projekte.includes(p.project) ? [p.project, ...projekte] : projekte
  return (
    <>
      <Wahl name="Gilt für" wert={p.project ?? ''} onWahl={(w) => { eineZurueck(); void punktAendern(p.id, { project: w || null, ...(klasse(p) === 'benutzer' && p.art !== 'benutzer' ? { art: 'benutzer' as const } : {}) }) }}
        punkte={[{ wert: '', text: 'Überall', klein: 'In jedem Chat' }, ...alle.map((x) => ({ wert: x, text: basename(x), klein: 'Nur in diesem Projekt' }))]} />
    </>
  )
}
