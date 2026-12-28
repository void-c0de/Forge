// Einstellungen → Verhalten → Prüfbefehl: was gilt (eingetragen, erkannt oder von Forge gemerkt), eintragen, entfernen, Vorschlaege ansehen.
// Ohne Eintrag waehlt Forge selbst und fragt nie (Welle 74).
import React, { useEffect, useState } from 'react'
import type { VerifyProjectInfo } from '../../../core/types'
import { getApi } from '../state/api'
import { useStore, toast } from '../state/store'

const SOURCE: Record<string, string> = {
  'forge.json': 'forge.json', 'package.json': 'erkannt aus package.json', pytest: 'erkannt: pytest', cargo: 'erkannt: Cargo', cmake: 'erkannt: CMake',
  make: 'erkannt: Makefile', node: 'erkannt: Syntaxprüfung JavaScript', python: 'erkannt: Syntaxprüfung Python', gemerkt: 'von Forge gemerkt'
}

export default function VerifySettings(): React.JSX.Element | null {
  const projects = useStore((s) => s.projects)
  const current = useStore((s) => s.session?.cwd ?? '')
  const [cwd, setCwd] = useState(current)
  const [info, setInfo] = useState<VerifyProjectInfo | null>(null)
  const [cmd, setCmd] = useState('')
  const [busy, setBusy] = useState(false)
  const api = getApi().verify
  const list = [...new Set([current, ...projects].filter(Boolean))]
  const load = async (dir: string, hint = false): Promise<void> => {
    if (!dir || !api.info) return setInfo(null)
    try {
      const i = await api.info({ cwd: dir })
      setInfo(i)
      setCmd(i.command && (i.source === 'forge.json' || i.source === 'gemerkt') ? i.command : i.candidates[0]?.command ?? i.command ?? '')
      if (hint) toast(i.candidates.length ? `${i.candidates.length} Vorschlag/Vorschläge gefunden` : 'Kein weiterer Vorschlag gefunden', 'info')
    } catch (e) {
      setInfo(null)
      if (hint) toast(`Erkennen fehlgeschlagen: ${(e as Error).message}`, 'error')
    }
  }
  useEffect(() => { void load(cwd) }, [cwd]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!api.info) return null
  const apply = async (o: { command?: string; none?: boolean; reset?: boolean; removeVerify?: boolean; forget?: boolean }, msg: string): Promise<void> => {
    setBusy(true)
    try {
      await api.set({ cwd, ...o })
      toast(msg, 'success')
      await load(cwd)
    } catch (e) {
      toast(`Speichern fehlgeschlagen: ${(e as Error).message}`, 'error')
    } finally { setBusy(false) }
  }
  const fromJson = info?.source === 'forge.json'
  return (
    <div className="opt-unten verify-settings">
      {list.length === 0 ? <p className="hint">Erst ein Projekt anlegen.</p> : (
        <>
          <select value={cwd} title="Projektordner" onChange={(e) => setCwd(e.target.value)}>
            {list.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          {info && (
            <div className="small">
              Aktuell: {info.command ? <><code className="mono">{info.command}</code> <span className="muted">({SOURCE[info.source] ?? info.source})</span></> : <span className="muted">kein Prüfbefehl{info.choice === 'none' ? ' (von dir so gewählt)' : ', Forge prüft die Syntax'}</span>}
            </div>
          )}
          <div className="zeile-ein">
            <input className="mono" value={cmd} placeholder="z. B. npm test" list="verify-cands" title="Befehl, der Build/Tests ausführt (Exit 0 = grün). Mehrere Schritte mit && verbinden." onChange={(e) => setCmd(e.target.value)} spellCheck={false} />
            <datalist id="verify-cands">{info?.candidates.map((c) => <option key={c.command} value={c.command}>{c.why}</option>)}</datalist>
            <button type="button" className="btn primary" disabled={busy || !cmd.trim()} title="Wird im Projekt gespeichert (forge.json) und gilt ab der nächsten Prüfung" onClick={() => void apply({ command: cmd.trim() }, `Prüfbefehl gespeichert: ${cmd.trim()}`)}>Speichern</button>
            <button type="button" className="btn" disabled={busy} title="Vorschläge neu erkennen (nichts wird ausgeführt)" onClick={() => void load(cwd, true)}>Erkennen</button>
            {fromJson && <button type="button" className="btn" disabled={busy} title="Danach wählt Forge wieder selbst" onClick={() => void apply({ removeVerify: true }, 'Prüfbefehl entfernt')}>Entfernen</button>}
            {info?.source === 'gemerkt' && <button type="button" className="btn" disabled={busy} title="Forge prüft dieses Projekt dann nicht mehr mit diesem Befehl" onClick={() => void apply({ forget: true }, 'Prüfbefehl vergessen')}>Vergessen</button>}
            {(!info?.command || info.source === 'gemerkt') && info?.choice !== 'none' && <button type="button" className="btn" disabled={busy} title="Forge prüft hier nur die Syntax und merkt sich keinen Prüfbefehl" onClick={() => void apply({ none: true }, 'Forge prüft hier nur noch die Syntax')}>Ohne Prüfbefehl</button>}
            {info?.choice === 'none' && <button type="button" className="btn" disabled={busy} title="Forge wählt den Prüfbefehl für dieses Projekt wieder selbst" onClick={() => void apply({ reset: true }, 'Forge wählt den Prüfbefehl wieder selbst')}>Forge wählen lassen</button>}
          </div>
          {info && info.candidates.length > 0 && (
            <div className="small muted">Vorschläge: {info.candidates.map((c, i) => <span key={c.command}>{i ? ' · ' : ''}<button type="button" className="link-btn" title={c.why} onClick={() => setCmd(c.command)}>{c.command}</button></span>)}</div>
          )}
        </>
      )}
    </div>
  )
}
