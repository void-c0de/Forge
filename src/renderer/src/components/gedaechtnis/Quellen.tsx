// Ordner, in denen Forge nachschlaegt, und Skills. Hinzufuegen mit demselben Fenster wie bei Projekten (ordner/OrdnerWahl).
import React, { useEffect, useRef, useState } from 'react'
import type { KnowledgeSourceStatus, SkillInfo } from '../../../../core/types'
import { getApi } from '../../state/api'
import { addKnowledgeSource, errText, refreshKnowledge, reindexKnowledge, removeKnowledgeSource, toast, updateKnowledgeSource, useStore } from '../../state/store'
import { projectDisplayName } from '../../lib/history'
import OrdnerWahl from '../ordner/OrdnerWahl'
import ContextMenu, { type OpenAt } from '../ui/ContextMenu'
import { Icon } from '../ui/Icon'
import type { MenuEntry } from '../ui/Menu'
import { GKopf, GZeile } from './Zeile'

const zahl = (n: number, eins: string, viele: string): string => `${n.toLocaleString('de-DE')} ${n === 1 ? eins : viele}`
export function wann(t: number | null): string {
  if (!t) return 'noch nie eingelesen'
  const d = new Date(t)
  const tage = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000)
  return tage === 0 ? `heute, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : tage === 1 ? 'gestern' : d.toLocaleDateString('de-DE')
}
async function entfernen(q: KnowledgeSourceStatus): Promise<void> {
  await removeKnowledgeSource(q.id)
  toast(`„${q.name}“ wird nicht mehr durchsucht. Der Ordner bleibt, wie er ist.`, 'info', { ms: 10_000, action: { label: 'Rückgängig', run: () => { void addKnowledgeSource(q.path) } } })
}

export default function Quellen(): React.JSX.Element {
  const quellen = useStore((s) => s.knowledge)
  const cwd = useStore((s) => (s.session ? (s.session.noFolder ? '' : s.session.cwd) : s.projects[0] ?? ''))
  const namen = useStore((s) => s.settings.ui.projectNames)
  const [offen, setOffen] = useState<string | null>(null)
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const [texte, setTexte] = useState<Record<string, string>>({})
  const [wahl, setWahl] = useState(false)
  const [menue, setMenue] = useState<{ at: OpenAt; eintraege: MenuEntry[] } | null>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const skillsLaden = (): void => { void getApi().skills.list(cwd ? { cwd } : undefined).then(setSkills).catch(() => setSkills([])) }
  useEffect(() => { void refreshKnowledge() }, [])
  useEffect(skillsLaden, [cwd]) // eslint-disable-line react-hooks/exhaustive-deps
  const ordner = async (scope: 'global' | 'project'): Promise<void> => {
    try { await getApi().skills.openFolder({ scope, ...(cwd ? { cwd } : {}) }); setTimeout(skillsLaden, 800) } catch (e) { toast(`Öffnen ging nicht: ${errText(e)}`, 'error') }
  }
  const um = (k: string): void => setOffen((o) => (o === k ? null : k))
  const skillAuf = (s: SkillInfo): void => {
    const k = `s:${s.scope}:${s.name}`
    um(k)
    if (!texte[k]) void getApi().skills.read({ name: s.name, ...(cwd ? { cwd } : {}) }).then((t) => { if (t) setTexte((x) => ({ ...x, [k]: t })) }).catch(() => undefined)
  }
  return (
    <>
      <GKopf symbol="book" name="Zum Nachschlagen" zusatz="Forge sucht darin, wenn es etwas nicht weiß" />
      {quellen.map((q) => {
        const auf = offen === q.id
        const taten: MenuEntry[] = [
          { icon: 'again', label: 'Neu einlesen', disabled: !!q.indexing, run: () => void reindexKnowledge(q.id) },
          { icon: q.enabled ? 'pause' : 'play', label: q.enabled ? 'Nicht mehr durchsuchen' : 'Wieder durchsuchen', run: () => void updateKnowledgeSource({ id: q.id, enabled: !q.enabled }) },
          { sep: true },
          { icon: 'trash', label: 'Entfernen', run: () => void entfernen(q) }
        ]
        return (
          <React.Fragment key={q.id}>
            <GZeile symbol="folder" text={q.name} klein={q.path} rechts={q.indexing ? 'wird eingelesen …' : q.error ? 'Fehler' : q.enabled ? zahl(q.files, 'Datei', 'Dateien') : 'aus'} offen={auf} titel={q.path} onKlick={() => um(q.id)} menue={(at) => setMenue({ at, eintraege: taten })} />
            {auf && (
              <div className="det">
                <div className="kvs"><span className="dim">Ordner</span><span className="m">{q.path}</span><span className="dim">Stand</span><span>{wann(q.indexedAt)}{q.enabled ? '' : ', wird nicht durchsucht'}</span><span className="dim">Größe</span><span>{zahl(q.files, 'Datei', 'Dateien')}, {zahl(q.chunks, 'Abschnitt', 'Abschnitte')}</span></div>
                {q.error && <div className="opt-fehler">{q.error}</div>}
                <div className="acts">
                  <button type="button" className="sbtn" disabled={!!q.indexing} onClick={() => void reindexKnowledge(q.id)}>Neu einlesen</button>
                  <button type="button" className="sbtn" onClick={() => void updateKnowledgeSource({ id: q.id, enabled: !q.enabled })}>{q.enabled ? 'Nicht mehr durchsuchen' : 'Wieder durchsuchen'}</button>
                  <button type="button" className="sbtn" onClick={() => void entfernen(q)}>Entfernen</button>
                </div>
              </div>
            )}
          </React.Fragment>
        )
      })}
      <button type="button" ref={plus} className="or plus1" aria-haspopup="dialog" aria-expanded={wahl} onClick={() => setWahl((o) => !o)}><Icon name="folderPlus" size={14} /><span className="nm">Ordner hinzufügen</span></button>
      {quellen.length > 1 && <button type="button" className="or plus1" disabled={quellen.some((q) => q.indexing)} onClick={() => void reindexKnowledge()}><Icon name="again" size={14} /><span className="nm">Alle neu einlesen</span></button>}

      <GKopf symbol="skill" name="Skills" zusatz="Anleitungen, die Forge bei Bedarf lädt" />
      {skills?.map((s) => {
        const k = `s:${s.scope}:${s.name}`
        const auf = offen === k
        return (
          <React.Fragment key={k}>
            <GZeile symbol="skill" text={s.name} klein={s.scope === 'project' ? `nur in ${projectDisplayName(cwd, namen)}` : 'überall'} rechts={s.tokens ? `${s.tokens.toLocaleString('de-DE')} Token` : ''} offen={auf} titel={s.description} onKlick={() => skillAuf(s)} menue={(at) => setMenue({ at, eintraege: [{ icon: 'folder', label: 'Ordner öffnen', run: () => void ordner(s.scope) }] })} />
            {auf && (
              <div className="det">
                <p>{s.description || 'Keine Beschreibung. In der SKILL.md fehlt die Zeile „description:“, darum weiß das Modell nicht, wann es passt.'}</p>
                {texte[k] && <pre className="gskill">{texte[k]}</pre>}
                <div className="dim">{s.path}</div>
                <div className="acts"><button type="button" className="sbtn" onClick={() => void ordner(s.scope)}>Ordner öffnen</button></div>
              </div>
            )}
          </React.Fragment>
        )
      })}
      {skills && !skills.length && <div className="dim lee">Noch keine. Ein Skill ist ein Ordner mit einer SKILL.md, die beschreibt, wie etwas Schritt für Schritt geht.</div>}
      <button type="button" className="or plus1" title="Beim ersten Mal liegt dort ein Beispiel zum Kopieren" onClick={() => void ordner('global')}><Icon name="folderPlus" size={14} /><span className="nm">Skill anlegen, für alle Projekte</span></button>
      {cwd && <button type="button" className="or plus1" onClick={() => void ordner('project')}><Icon name="folderPlus" size={14} /><span className="nm">Skill anlegen, nur für {projectDisplayName(cwd, namen)}</span></button>}
      {wahl && <OrdnerWahl anchor={plus} placement="bottom-start" da={quellen.map((q) => q.path)} onClose={() => setWahl(false)} onOk={(l) => { setWahl(false); void (async () => { for (const p of l) await addKnowledgeSource(p) })() }} />}
      {menue && <ContextMenu at={menue.at} entries={menue.eintraege} label="Aktionen" onClose={() => setMenue(null)} />}
    </>
  )
}
