// Ein Eintrag des Gedaechtnisses, aufgeklappt: ganzer Text, Art, "Gilt für", woher, wie oft benutzt, Bearbeiten, Vergessen. Dieselbe Karte
// steht auf der Seite Gedaechtnis und unter der Zeile "Gemerkt" im Chat.
// Welle 85: Schalter „In jedem Chat zeigen“; bei „Gebaut“ (Arbeitsstand) Stand, Dateien, Offen, Start und der Knopf „Weiterbauen“.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { MemoryPoint } from '../../../../core/types'
import { getApi } from '../../state/api'
import { errText, getState, leaveViews, openSession, patchMemory, showMemory, toast, useStore } from '../../state/store'
import { chatTitel, parseTags, projectDisplayName } from '../../lib/history'
import { Icon } from '../ui/Icon'
import { artVon, mitStichwoertern, stichwoerterVon } from './art'
import Menu, { type MenuEntry } from '../ui/Menu'
import { Switch } from '../ui/Switch'
import { klasse } from '../../../../core/memory/einordnung'
import { ohnePlatz, UEBERBLICK_BENUTZER_MAX } from '../../../../core/memory/uebersicht'
import { weiterbauen } from '../../state/weiterbauen'
import { standZeilen } from './daten'

export { artVon }
const namen = (): Record<string, string> | undefined => getState().settings.ui?.projectNames
export const geltung = (p: Pick<MemoryPoint, 'project'>): string => (p.project ? projectDisplayName(p.project, namen()) : 'überall')
export const benutzt = (n: number): string => (n ? `${n.toLocaleString('de-DE')} Mal` : 'nie')

/** Einen Eintrag vergessen, mit "Rückgängig". false = ging nicht. */
export async function vergessen(p: MemoryPoint): Promise<boolean> {
  try { await getApi().memory.delete(p.id) } catch (e) { toast(`Vergessen fehlgeschlagen: ${errText(e)}`, 'error'); return false }
  patchMemory(p.id, null)
  const zurueck = getApi().memory.restore
  toast(`Vergessen: ${p.title}`, 'info', zurueck ? { ms: 10_000, action: { label: 'Rückgängig', run: () => { void zurueck(p).then((x) => patchMemory(x.id, x)).catch((e) => toast(`Zurückholen fehlgeschlagen: ${errText(e)}`, 'error')) } } } : {})
  return true
}

export async function aendern(id: string, patch: { title?: string; body?: string; project?: string | null; tags?: string[]; art?: 'benutzer' | null }): Promise<boolean> {
  const update = getApi().memory.update
  if (!update) return false
  try {
    const neu = await update({ id, ...patch })
    if (neu) patchMemory(neu.id, neu)
    return !!neu
  } catch (e) { toast(`Ändern fehlgeschlagen: ${errText(e)}`, 'error'); return false }
}
export const aenderbar = (p: MemoryPoint): boolean => !!getApi().memory.update && !p.readOnly
/** Steht am Anfang jedes neuen Chats (Eintrag des Benutzers). */
export const inJedemChat = (p: MemoryPoint): boolean => klasse(p) === 'benutzer'
/** „In jedem Chat zeigen“ an/aus. Aus: bei älteren Einträgen fällt auch das Zeichen „regel“ weg, an dem Forge sie sonst als deine erkennt. */
export const zeigeInJedemChat = (p: MemoryPoint, an: boolean): Promise<boolean> =>
  aendern(p.id, an ? { art: 'benutzer' } : { art: null, ...(klasse({ ...p, art: undefined }) === 'benutzer' ? { tags: p.tags.filter((t) => t.toLowerCase() !== 'regel') } : {}) })
const tag = (t: number): string => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })

/** Auswahl "Gilt für": überall oder eines der Projekte. */
export function giltFuer(p: MemoryPoint): MenuEntry[] {
  const { projects, session } = getState()
  const gleich = (a: string, b: string): boolean => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
  const fest = inJedemChat(p) && p.art !== 'benutzer' ? { art: 'benutzer' as const } : {} // älterer Eintrag von dir bleibt deiner, auch in einem Projekt
  const orte = [p.project, session && !session.noFolder ? session.cwd : null, ...projects].filter((x): x is string => !!x).filter((x, i, l) => l.findIndex((y) => gleich(x, y)) === i)
  return [
    { id: 'alle', icon: 'globe', label: 'Überall', checked: !p.project, run: () => void aendern(p.id, { project: null, ...fest }) },
    ...orte.map((o) => ({ id: o, icon: 'folder' as const, label: projectDisplayName(o, namen()), checked: !!p.project && gleich(p.project, o), run: () => void aendern(p.id, { project: o, ...fest }) }))
  ]
}

export function Karte({ p, onWeg, bearbeiten, onBearbeitet }: { p: MemoryPoint; onWeg?: () => void; /** gleich zum Bearbeiten oeffnen (F2) */ bearbeiten?: boolean; onBearbeitet?: () => void }): React.JSX.Element {
  const [satz, setSatz] = useState<string | null>(null)
  const [genauer, setGenauer] = useState('')
  const [worte, setWorte] = useState('')
  const [wo, setWo] = useState(false)
  const woRef = useRef<HTMLButtonElement>(null)
  const chat = useStore((s) => (p.sessionId ? s.sessions.find((x) => x.id === p.sessionId)?.title : undefined))
  const chatsDa = useStore((s) => s.sessions.length > 0)
  const imChat = useStore((s) => !s.memoryOpen && s.session?.id === p.sessionId)
  const fest = !aenderbar(p)
  const tags = stichwoerterVon(p)
  const memory = useStore((s) => s.memory)
  const gebaut = p.art === 'stand'
  const immer = inJedemChat(p)
  const zuViel = useMemo(() => immer && ohnePlatz(memory).has(p.id), [immer, memory, p.id])
  const zeilen = standZeilen(p)
  const verwandt = p.links.map((id) => memory.find((x) => x.id === id)).filter((x): x is MemoryPoint => !!x).slice(0, 3)
  const los = (): void => { setGenauer(p.body); setWorte(tags.join(', ')); setSatz(p.title) }
  const ende = (): void => { setSatz(null); onBearbeitet?.() }
  useEffect(() => { if (bearbeiten && !fest) los() }, [bearbeiten]) // eslint-disable-line react-hooks/exhaustive-deps
  if (satz !== null) {
    const ok = (): void => { if (satz.trim()) void aendern(p.id, { title: satz, body: genauer, ...(worte === tags.join(', ') ? {} : { tags: mitStichwoertern(p, parseTags(worte)) }) }).then((x) => { if (x) ende() }) }
    const esc = (e: React.KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ende() } }
    const zeile = (e: React.KeyboardEvent): void => { if (e.key === 'Enter') { e.preventDefault(); ok() } else esc(e) }
    return (
      <div className="mk">
        <input type="text" className="ni2" aria-label="Kurz gesagt" value={satz} maxLength={120} autoFocus onChange={(e) => setSatz(e.target.value)} onKeyDown={zeile} />
        <textarea className="ned" aria-label="Genauer" rows={3} value={genauer} maxLength={2000} onChange={(e) => setGenauer(e.target.value)} onKeyDown={esc} />
        <input type="text" className="ni2 nst" aria-label="Stichwörter, mit Komma getrennt" placeholder="Stichwörter, mit Komma getrennt" title="Damit die Suche den Eintrag leichter findet. Mit Komma trennen." value={worte} maxLength={200} onChange={(e) => setWorte(e.target.value)} onKeyDown={zeile} />
        <div className="acts"><button type="button" className="sbtn" disabled={!satz.trim()} onClick={ok}>Speichern</button><button type="button" className="sbtn" onClick={ende}>Abbrechen</button></div>
      </div>
    )
  }
  return (
    <div className="mk">
      {gebaut
        ? <>{zeilen.length > 0 && <dl className="mb">{zeilen.map(([wort, text]) => <React.Fragment key={wort}><dt>{wort}</dt><dd>{text}</dd></React.Fragment>)}</dl>}{p.body && <p>{p.body}</p>}</>
        : <p>{p.body || p.title}</p>}
      <div className="mz">
        <span className="dim">{artVon(p).name}</span>
        {gebaut
          ? <span className="dim">{p.project ? `In ${geltung(p)}` : 'Ohne Projektordner'}</span>
          : <button type="button" className="rolle" disabled={fest} title="Gilt für" ref={woRef} aria-haspopup="menu" aria-expanded={wo} onClick={() => setWo((o) => !o)}>
              <Icon name={p.project ? 'folder' : 'globe'} size={13} /><span>{p.project ? `Nur in ${geltung(p)}` : 'Überall'}</span><Icon name="down" size={13} />
            </button>}
        {chat !== undefined && !imChat && <button type="button" className="rolle" title="Zu diesem Chat springen" onClick={() => { leaveViews(); void openSession(p.sessionId!) }}><Icon name="note" size={13} /><span>Aus „{chatTitel(chat)}“</span></button>}
        {gebaut && !!p.sessionId && chat === undefined && chatsDa && <span className="dim" title="Der Eintrag bleibt, weil die Dateien bleiben.">Chat gelöscht</span>}
        <span className="dim">{gebaut ? `Zuletzt am ${tag(p.updatedAt)}` : p.uses ? `${benutzt(p.uses)} benutzt` : immer ? '' : 'Noch nie benutzt'}</span>
      </div>
      {!gebaut && <label className="mj" title="An: Der Eintrag steht am Anfang jedes neuen Chats, in dem er gilt. Aus: Das Modell findet ihn nur über die Suche im Gedächtnis.">
        <Switch checked={immer} disabled={fest} onChange={(an) => void zeigeInJedemChat(p, an)} /><span>In jedem Chat zeigen</span>
      </label>}
      {zuViel && <div className="mst">Passt nicht mehr hinein: Für deine Einträge ist am Anfang eines Chats zusammen Platz für {UEBERBLICK_BENUTZER_MAX.toLocaleString('de-DE')} Zeichen. Kürze diesen Eintrag oder schalte einen anderen aus.</div>}
      {tags.length > 0 && <div className="mst">Stichwörter: {tags.join(', ')}</div>}
      {verwandt.length > 0 && <div className="mst zwei"><span>Verwandt:</span>{verwandt.map((x) => <button type="button" key={x.id} className="rolle" title={`${x.title}\nIm Gedächtnis zeigen`} onClick={() => showMemory(true, x.id)}><span>{x.title}</span></button>)}</div>}
      {(!fest || gebaut) && <div className="acts">
        {gebaut && <button type="button" className="sbtn" title="Neuer Chat an diesem Ort. Der Eintrag hängt an deiner ersten Nachricht." onClick={() => weiterbauen(p)}>Weiterbauen</button>}
        {!fest && <button type="button" className="sbtn" onClick={los}>Bearbeiten</button>}
        {!fest && <button type="button" className="sbtn" onClick={() => { onWeg?.(); void vergessen(p) }}>Vergessen</button>}
      </div>}
      {p.readOnly && <div className="dim">Liegt im gemeinsamen Datenordner und lässt sich gerade nur lesen.</div>}
      {wo && <Menu anchor={woRef} label="Gilt für" onClose={() => setWo(false)} entries={[{ head: 'Gilt für' }, ...giltFuer(p)]} />}
    </div>
  )
}
