// Welle 74: „Neuer Chat“ vom PC und vom Handy. Ein leerer neuer Chat je Ort genuegt: Gibt es in diesem Projekt (bzw. ohne Projekt)
// schon einen, in dem noch nichts steht, wird genau der wieder benutzt und rueckt nach oben - sonst sammeln sich leere Zeilen.
import { resolve } from 'node:path'
import type { Mode, ProjectFolder, Session } from '../core/types'
import { istLeererChat } from '../core/chat-ordnung'
import { chatPlace, projectPathKey, projectRootFor } from '../core/project-root'
import { createSession, listProjects, listSessions } from './sessions'

export interface NeuerChat { cwd: string; mode: Mode; model: string; autoProject?: boolean; loose?: boolean; folders?: ProjectFolder[]; /** „Weiterbauen“: Ort einer früheren Arbeit ohne Ordner (sessions.ts arbeitsordnerVon) */ arbeitsort?: string }

/** Leerer Chat an demselben Ort. Eigene Ordner (loose/folders) gehoeren genau zu einem Chat, die uebernimmt niemand. belegt = dort wartet ein Auftrag
 *  oder es steht schon etwas Angefangenes oder nicht Zugestelltes (entwuerfe.ts). */
function leererHier(o: NeuerChat, belegt: (sessionId: string) => boolean): string | undefined {
  if (o.loose || o.folders?.length) return undefined
  const known = listProjects()
  const cwd = o.cwd.trim() && resolve(o.cwd)
  const root = cwd && projectRootFor(cwd, known)
  if (cwd && !root && o.autoProject === false) return undefined // loser Chat in einem bestimmten Ordner
  const ort = cwd ? projectPathKey(root || cwd) : ''
  return listSessions().find((s) => {
    if (!istLeererChat(s) || belegt(s.id) || (!ort && !s.noFolder)) return false
    const at = chatPlace(s, known)
    return (at.kind === 'project' ? projectPathKey(at.cwd) : '') === ort
  })?.id
}

export function neuerChat(o: NeuerChat, belegt: (sessionId: string) => boolean = () => false): Session {
  const id = leererHier(o, belegt)
  return createSession(o.cwd, o.mode, o.model, {
    ...(o.autoProject === undefined ? {} : { autoProject: o.autoProject }), ...(o.loose ? { loose: true } : {}), ...(o.folders?.length ? { folders: o.folders } : {}), ...(id ? { id } : {}), ...(o.arbeitsort ? { arbeitsort: o.arbeitsort } : {})
  })
}
