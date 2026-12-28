// Chats in der linken Leiste verwalten: verschieben, anheften, loeschen - einzeln oder mehrere auf einmal, immer mit „Rückgängig“.
import { chatLaeuft, fragStoppen, getState, kurzTitel, meldeGeloescht, patchState, setSessionArchived, setSessionMeta, stoppeUndLoesche, toast, trashSessionWithUndo } from './store'
import { projectDisplayName } from '../lib/history'
import { OHNE_PROJEKT, projektVon } from '../lib/leiste'
import { pathStyleKey } from '../../../core/platform'

const mehr = (n: number): string => `${n} Chats`

/** Chats einem Projekt zuordnen ('' = ohne Projekt). Der Arbeitsordner eines Chats bleibt, wo er ist. */
export async function moveChats(ids: readonly string[], project: string): Promise<void> {
  const st = getState()
  const ziel = pathStyleKey(project)
  const vorher = st.sessions.filter((s) => ids.includes(s.id) && pathStyleKey(projektVon(s, st.projects)) !== ziel).map((s) => ({ id: s.id, project: s.project ?? null }))
  if (!vorher.length) return
  let ok = 0
  for (const v of vorher) if (await setSessionMeta(v.id, { project })) ok++
  if (!ok) return
  const name = project ? projectDisplayName(project, st.settings.ui.projectNames) : OHNE_PROJEKT
  toast(`${ok > 1 ? `${mehr(ok)} nach` : 'Nach'} „${name}“ verschoben`, 'success', {
    key: 'verschoben', ms: 6000, action: { label: 'Rückgängig', run: () => { void (async () => { for (const v of vorher) await setSessionMeta(v.id, { project: v.project }) })() } }
  })
}

/** Oben in ihrem Projekt anheften bzw. loesen. */
export async function pinChats(ids: readonly string[], pinned: boolean): Promise<void> {
  for (const id of ids) await setSessionMeta(id, { pinned })
}

export async function archiveChats(ids: readonly string[], archived: boolean): Promise<void> {
  if (ids.length === 1) { await setSessionArchived(ids[0], archived); return }
  const done: string[] = []
  for (const id of ids) if (await setSessionArchived(id, archived, { quiet: true })) done.push(id)
  if (done.length) toast(archived ? `${mehr(done.length)} ins Archiv verschoben (ganz unten in der Liste)` : `${mehr(done.length)} aus dem Archiv geholt`, 'success', {
    key: 'archiv', ms: 6000, action: { label: 'Rückgängig', run: () => { void (async () => { for (const id of done) await setSessionArchived(id, !archived, { quiet: true }) })() } }
  })
}

/** Loeschen ohne Nachfrage, dafuer mit „Rückgängig“ (danach erst endgueltig). Gelerntes Wissen bleibt immer erhalten. */
export async function trashChats(ids: readonly string[]): Promise<void> {
  if (ids.length === 1) { await trashSessionWithUndo(ids[0]); return }
  const laufend = ids.filter(chatLaeuft)
  if (laufend.length) fragStoppen(laufend, () => void alleWeg(ids))
  else await alleWeg(ids)
}
async function alleWeg(ids: readonly string[]): Promise<void> {
  const offen = getState().session?.id
  const titel = new Map(ids.map((id) => [id, kurzTitel(id)]))
  const weg: string[] = []
  for (const id of ids) if (await (chatLaeuft(id) ? stoppeUndLoesche : trashSessionWithUndo)(id, { quiet: true })) weg.push(id)
  if (weg.length) meldeGeloescht(weg.map((id) => ({ id, offen: id === offen, titel: titel.get(id) })))
}

/** Alle Projekte in der linken Leiste auf- oder zugeklappt merken (nur Bequemlichkeit, deshalb im Browser-Speicher). */
const ZU = 'forge.ui.projekteZu'
export function ladeZu(): string[] {
  try { const v = JSON.parse(localStorage.getItem(ZU) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}
export function setzeZu(cwd: string, zu: boolean): void {
  patchState((s) => {
    const k = pathStyleKey(cwd)
    const projekteZu = [...s.projekteZu.filter((p) => pathStyleKey(p) !== k), ...(zu ? [cwd] : [])]
    try { localStorage.setItem(ZU, JSON.stringify(projekteZu)) } catch { /* egal */ }
    return { projekteZu }
  })
}
/** Projekt mit „Mehr (12)“ ganz aufziehen bzw. wieder auf die neuesten kuerzen. */
export function setzeGanz(cwd: string, ganz: boolean): void {
  const k = pathStyleKey(cwd)
  patchState((s) => ({ projekteGanz: [...s.projekteGanz.filter((p) => pathStyleKey(p) !== k), ...(ganz ? [cwd] : [])] }))
}
