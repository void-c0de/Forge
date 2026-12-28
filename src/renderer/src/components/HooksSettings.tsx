// Welle 14 Teil 3: Einstellungen → Agent → Hooks: Erklaerung des forge.json-Formats und Liste der Freigaben je Projekt
// (Freigabe entziehen = Forge fragt wieder). Freigeben selbst geht ueber die Karte im Chat (zeigt genau die Fassung der Datei).
import React, { useEffect, useState } from 'react'
import type { HookApproval } from '../../../core/types'
import { getApi } from '../state/api'
import { toast, refreshHooksPrompt, getState } from '../state/store'
import { basename } from '../lib/paths'
import { HookList } from './HooksPromptCard'

export const HOOKS_EXAMPLE = `{
  "hooks": {
    "afterEdit": [{ "command": "npx prettier --write {file}", "match": ["*.ts", "*.css"] }],
    "beforeCommand": [{ "command": "echo Push ist gesperrt && exit 1", "match": "git push*" }],
    "onFinish": ["npm run lint"]
  }
}`

export default function HooksSettings({ enabled }: { enabled: boolean }): React.JSX.Element {
  const [list, setList] = useState<HookApproval[] | null>(null)
  const api = getApi().hooks
  useEffect(() => {
    if (!api) return
    let alive = true
    void api.list().then((l) => { if (alive) setList(l) }).catch(() => { if (alive) setList([]) })
    return () => { alive = false }
  }, [api])
  const revoke = async (cwd: string): Promise<void> => {
    if (!api) return
    try {
      setList(await api.revoke({ cwd }))
      toast('Entscheidung gelöscht – Forge fragt bei diesem Projekt wieder nach.', 'success')
      const sid = getState().session?.id
      if (sid) void refreshHooksPrompt(sid)
    } catch (e) { toast(`Löschen fehlgeschlagen: ${(e as Error).message}`, 'error') }
  }
  return (
    <div className="hooks-settings">
      {!enabled && <p className="hint">Gerade ausgeschaltet: auch Freigegebenes läuft nicht.</p>}
      {!api ? <p className="hint">(Nicht verfügbar.)</p> : list === null ? <p className="hint">Lade …</p> : list.length === 0 ? <><p className="hint">Noch nichts freigegeben. So sieht es in der forge.json aus:</p><pre className="mono hooks-example">{HOOKS_EXAMPLE}</pre></> : (
        <div className="rule-list">
          {list.map((a) => (
            <div key={a.cwd} className="hook-approval">
              <div className="rule-row">
                <span className="rule-project" title={a.cwd}>{basename(a.cwd) || a.cwd}</span>
                <span className={a.decision === 'approved' ? 'hook-ok' : 'muted'}>{a.decision === 'approved' ? 'freigegeben' : 'abgelehnt'} · {new Date(a.decidedAt).toLocaleDateString('de-DE')}</span>
                <button type="button" className="btn small-btn" title="Entscheidung löschen – die Befehle laufen nicht mehr, Forge fragt beim nächsten Öffnen des Projekts wieder" onClick={() => void revoke(a.cwd)}>Entscheidung löschen</button>
              </div>
              <HookList hooks={a.hooks} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
