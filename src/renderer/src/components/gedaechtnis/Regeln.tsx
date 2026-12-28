// Regeln, die Forge bei jedem Auftrag liest: FORGE.md im Datenordner (ueberall) und FORGE.md eines Projekts. An Ort und Stelle
// bearbeitbar; gespeichert wird beim Verlassen des Feldes und eine Sekunde nach dem letzten Tastendruck.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { getApi } from '../../state/api'
import { setzeWerte } from '../../state/einstellungen'
import { errText, startInit, useStore } from '../../state/store'
import { basename } from '../../lib/paths'
import { projectDisplayName } from '../../lib/history'
import { Icon } from '../ui/Icon'
import Menu from '../ui/Menu'
import { GKopf } from './Zeile'

interface Inhalt { path: string; content: string }
function Feld({ name, lade, schreibe, platzhalter, onStand }: { name: string; lade: () => Promise<Inhalt>; schreibe: (text: string, vorher: string) => Promise<Inhalt>; platzhalter: string; onStand: (s: { path?: string; text: string; leer?: boolean }) => void }): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const da = useRef('') // zuletzt gelesener bzw. gespeicherter Stand
  const jetzt = useRef('')
  const uhr = useRef<ReturnType<typeof setTimeout> | null>(null)
  const laden = useCallback(async (): Promise<void> => {
    try { const r = await lade(); da.current = jetzt.current = r.content; setText(r.content); setFehler(null); onStand({ path: r.path, text: '', leer: !r.content.trim() }) } catch (e) { setText(''); setFehler(errText(e)) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const sichern = useCallback(async (zwingend = false): Promise<void> => {
    if (uhr.current) { clearTimeout(uhr.current); uhr.current = null }
    if (jetzt.current === da.current && !zwingend) return
    const neu = jetzt.current
    try {
      if (zwingend) da.current = (await lade()).content
      const r = await schreibe(neu, da.current)
      da.current = r.content
      if (jetzt.current === neu) jetzt.current = r.content
      setFehler(null)
      onStand({ path: r.path, text: 'Gespeichert', leer: !r.content.trim() })
    } catch (e) { setFehler(errText(e)) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void laden(); return () => { void sichern() } }, [laden, sichern])
  return (
    <>
      <textarea className="gr" aria-label={`Regeln: ${name}`} spellCheck={false} placeholder={platzhalter} disabled={text === null} value={text ?? ''} rows={Math.min(28, Math.max(4, (text ?? '').split('\n').length + 1))}
        onChange={(e) => { jetzt.current = e.target.value; setText(e.target.value); onStand({ text: '' }); if (uhr.current) clearTimeout(uhr.current); uhr.current = setTimeout(() => void sichern(), 1000) }} onBlur={() => void sichern()} />
      {fehler && <div className="acts"><span className="opt-fehler" role="alert">{fehler}</span><button type="button" className="sbtn" onClick={() => void laden()}>Neu laden</button>{jetzt.current !== da.current && <button type="button" className="sbtn" onClick={() => void sichern(true)}>Meine Fassung behalten</button>}</div>}
    </>
  )
}

export default function Regeln(): React.JSX.Element {
  const api = getApi().rules
  const cwd = useStore((s) => (s.session ? (s.session.noFolder ? '' : s.session.cwd) : ''))
  const projekte = useStore((s) => s.projects)
  const namen = useStore((s) => s.settings.ui.projectNames)
  const mitRegeln = useStore((s) => s.settings.agent.ruleFiles ?? true)
  const mitProjekt = useStore((s) => s.settings.agent.projectMemory)
  const orte = [...new Set([cwd, ...projekte].filter(Boolean))]
  const [ort, setOrt] = useState(orte[0] ?? '')
  const [wahl, setWahl] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const [global, setGlobal] = useState<{ path?: string; text: string }>({ text: '' })
  const [projekt, setProjekt] = useState<{ path?: string; text: string; leer?: boolean }>({ text: '' })
  const merken = (setzen: typeof setProjekt) => (s: { path?: string; text: string; leer?: boolean }): void => setzen((x) => ({ ...x, ...s }))
  if (!api) return <div className="dim lee">Diese Version kennt die Regeln noch nicht.</div>
  const name = ort ? projectDisplayName(ort, namen) : ''
  const Aus = ({ k, was }: { k: string; was: string }): React.JSX.Element => <div className="gaus"><span>{was} liest Forge gerade nicht.</span><button type="button" className="sbtn" onClick={() => void setzeWerte({ [k]: true })}>Einschalten</button></div>
  return (
    <>
      <GKopf symbol="globe" name="Überall" zusatz={<span title={global.path}>{global.text || 'Gilt in jedem Projekt'}</span>} />
      {!mitRegeln && <Aus k="agent.ruleFiles" was="Diese Regeln" />}
      <Feld name="Überall" lade={() => api.getGlobal()} schreibe={(content) => api.setGlobal({ content })} onStand={merken(setGlobal)} platzhalter={'- Antworte auf Deutsch, kurz.\n- Nie git push ausführen.'} />
      {ort && api.getProject && api.setProject && (
        <>
          <GKopf ordner name={name} zusatz={<span title={projekt.path}>{projekt.text || `FORGE.md in ${ort}`}</span>}>
            {orte.length > 1 && <button type="button" ref={ref} className="rolle" aria-haspopup="menu" aria-expanded={wahl} onClick={() => setWahl((o) => !o)}><span>Anderes Projekt</span><Icon name="down" size={13} /></button>}
          </GKopf>
          {!mitProjekt && <Aus k="agent.projectMemory" was="Die FORGE.md" />}
          <Feld key={ort} name={name} lade={() => api.getProject!({ cwd: ort })} schreibe={(content, expectCurrent) => api.setProject!({ cwd: ort, content, expectCurrent })} onStand={merken(setProjekt)} platzhalter={`# ${basename(ort)}\n\nWie wird geprüft, was liegt wo, was ist zu beachten?`} />
          {projekt.leer && ort === cwd && <div className="acts"><button type="button" className="sbtn" title="Aus Aufbau und Prüfbefehl des Projekts, ohne das Modell. Du siehst ihn, bevor etwas gespeichert wird." onClick={() => void startInit()}>Vorschlag erstellen</button></div>}
        </>
      )}
      <div className="dim gh">Regeln liest Forge bei jedem Auftrag. Kurz halten.</div>
      {wahl && <Menu anchor={ref} placement="bottom-end" label="Projekt" onClose={() => setWahl(false)} entries={orte.map((o) => ({ id: o, icon: 'folder' as const, label: projectDisplayName(o, namen), hint: o, checked: o === ort, run: () => setOrt(o) }))} />}
    </>
  )
}
