// Welle 18c: Projekt loeschen - Dialog mit der Wahl, was mit den Chats des Projekts passiert: nach „Ohne Projekt“ verschieben
// (Standard, nichts geht verloren) oder mitloeschen. Feste Regel: gelerntes Wissen (Gedaechtnis, Lernpunkte, Wissensquellen,
// FORGE.md-Eintraege) haengt nie an Projekt oder Chat und bleibt immer erhalten - das sagt der Dialog ausdruecklich.
import React, { useState } from 'react'
import { useStore, deleteProject, projectChats } from '../state/store'
import { basename } from '../lib/paths'
import type { ProjectChatsAction } from '../../../core/types'
import Dialog from './ui/Dialog'
import { Icon } from './ui/Icon'

/** Hinweistext im Loesch-Dialog. */
export const KNOWLEDGE_STAYS = 'Gelerntes Wissen bleibt erhalten.'

export interface ProjectDeleteBoxProps {
  cwd: string
  /** Chats dieses Projekts (auch angeheftete) */
  chatCount: number
  chats: ProjectChatsAction
  /** Welle 83: geloeschte Chats bleiben 30 Tage zurueckholbar (Einstellung) */
  aufheben: boolean
  busy: boolean
  onChats: (c: ProjectChatsAction) => void
  onConfirm: () => void
  onCancel: () => void
}

/** Der Dialog ohne Zustand (so auch statisch testbar). */
export function ProjectDeleteBox({ cwd, chatCount, chats, aufheben, busy, onChats, onConfirm, onCancel }: ProjectDeleteBoxProps): React.JSX.Element {
  const name = basename(cwd) || cwd
  const some = chatCount === 1 ? 'dem Chat' : `den ${chatCount} Chats`
  return (
    <Dialog size="small" className="pd-dialog" label={`Projekt „${name}“ löschen`} title={`Projekt „${name}“ löschen?`} closeTitle="Abbrechen – nichts löschen" busy={busy} onClose={onCancel}
      actions={(
        <>
          <button type="button" className="btn" disabled={busy} onClick={onCancel} title="Nichts löschen">Abbrechen</button>
          <button type="button" className="btn danger pd-confirm" disabled={busy} onClick={onConfirm}
            title={chatCount === 0 ? 'Projekt aus der Seitenleiste löschen' : chats === 'delete' ? (aufheben ? 'Projekt löschen, seine Chats in den Papierkorb legen' : 'Projekt und seine Chats endgültig löschen') : 'Projekt löschen, die Chats nach „Ohne Projekt“ verschieben'}>
            {busy ? 'Löscht …' : chats === 'delete' && chatCount > 0 ? `Projekt und ${chatCount === 1 ? '1 Chat' : `${chatCount} Chats`} löschen` : 'Projekt löschen'}
          </button>
        </>
      )}>
      <div className="dialog-body">
        <p>
          Das Projekt verschwindet aus der Seitenleiste – dauerhaft, auch nach einem Neustart und in der Android-App.
          Der Ordner auf der Festplatte bleibt unberührt: <span className="mono pd-path">{cwd}</span>
        </p>
        {chatCount > 0 ? (
          <fieldset className="pd-choice" disabled={busy}>
            <legend>Was soll mit {some} dieses Projekts passieren?</legend>
            <label className={`pd-opt ${chats === 'move' ? 'sel' : ''}`}
              title="Die Chats bleiben vollständig erhalten (Verlauf, Titel, Tags) und stehen danach links unter „Ohne Projekt“. Schreibst du dort weiter, arbeitet Forge in einem eigenen Arbeitsordner – nicht mehr im Projektordner.">
              <input type="radio" name="pd-chats" value="move" checked={chats === 'move'} onChange={() => onChats('move')} />
              <span>
                <b>Nach „Ohne Projekt“ verschieben</b>
                <span className="pd-desc">Die Chats bleiben erhalten und stehen danach unter „Ohne Projekt“.</span>
              </span>
            </label>
            <label className={`pd-opt danger ${chats === 'delete' ? 'sel' : ''}`}
              title={aufheben ? 'Forge hebt die Chats noch 30 Tage auf. Zurückgeholt stehen sie unter „Ohne Projekt“.' : 'Die Chats dieses Projekts werden endgültig gelöscht. Das lässt sich nicht rückgängig machen.'}>
              <input type="radio" name="pd-chats" value="delete" checked={chats === 'delete'} onChange={() => onChats('delete')} />
              <span>
                <b>Mitlöschen</b>
                <span className="pd-desc">{aufheben ? 'Noch 30 Tage lang holst du sie unter „Alle Befehle“ mit „Gelöschte Chats zurückholen“ zurück.' : 'Die Chats werden endgültig gelöscht, das lässt sich nicht zurücknehmen.'}</span>
              </span>
            </label>
          </fieldset>
        ) : (
          <p className="muted">Dieses Projekt hat keine Chats.</p>
        )}
        <p className="pd-keep" title="Gedächtnis, Lernpunkte, Wissensquellen und die gelernten Einträge in FORGE.md hängen an keinem Projekt und keinem Chat. Löschen entfernt höchstens die Zuordnung, nie das Wissen selbst.">
          <Icon name="check" /> {KNOWLEDGE_STAYS}
        </p>
      </div>
    </Dialog>
  )
}

/** Dialog „Projekt löschen“ (Seitenleiste ⋯ → Projekt löschen). Esc oder Klick daneben bricht ab. */
export default function ProjectDeleteDialog({ cwd, onClose }: { cwd: string; onClose: () => void }): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const count = projectChats(sessions, cwd).length
  const aufheben = useStore((s) => s.settings.ui.keepDeletedChats !== false)
  const [chats, setChats] = useState<ProjectChatsAction>('move') // Standard: nichts geht verloren
  const [busy, setBusy] = useState(false)
  const confirm = async (): Promise<void> => {
    setBusy(true)
    const ok = await deleteProject(cwd, chats)
    setBusy(false)
    if (ok) onClose()
  }
  return <ProjectDeleteBox cwd={cwd} chatCount={count} chats={chats} aufheben={aufheben} busy={busy} onChats={setChats} onConfirm={() => void confirm()} onCancel={onClose} />
}
