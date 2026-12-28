// Neuer Chat: nur „Zuletzt“ mit den letzten vier Chats direkt ueber dem Eingabefeld (docs/design/DESIGN.md, „Neuer Chat“; Vorlage: fresh).
import { zuletzt } from '../../../core/chat-ordnung'
import React from 'react'
import { useStore, openSession } from '../state/store'
import { chatTitel, projectDisplayName } from '../lib/history'
import { projektVon } from '../lib/leiste'

export default function Welcome(): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const offen = useStore((s) => s.session?.id ?? null)
  const projects = useStore((s) => s.projects)
  const names = useStore((s) => s.settings.ui.projectNames)
  const letzte = zuletzt(sessions.filter((x) => x.id !== offen))
  const projekt = (cwd: string): string => (cwd ? projectDisplayName(cwd, names) : 'Ohne Projekt')
  return (
    <div className="neu">
      {letzte.length > 0 && <div className="zuletzt">Zuletzt</div>}
      {letzte.map((x) => (
        <button key={x.id} type="button" className="last" title={chatTitel(x.title)} onClick={() => void openSession(x.id)}>
          <span>{chatTitel(x.title)}</span><span>{projekt(projektVon(x, projects))}</span>
        </button>
      ))}
    </div>
  )
}
