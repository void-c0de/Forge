// Welle 74: Hintergrund in der Oberflaeche - starten, verschieben, zurueckholen, stoppen, Ausgabe ansehen und die eine Hinweiszeile, wenn etwas
// fertig ist oder auf den Benutzer wartet. Die Liste selbst fuehrt der Hauptprozess (bgTasks im Store).
import type { NachrichtZitate } from '../../../core/zitat'
import { useEffect, useSyncExternalStore } from 'react'
import type { BgTaskInfo, Mode } from '../../../core/types'
import { neuBei } from '../../../core/chat-ordnung'
import { getApi } from './api'
import { entwurfOrdner } from './ordner'
import { errText, getState, leaveViews, newSession, openPanel, openSession, patchState, refreshSessions, toast } from './store'

const api = (): NonNullable<ReturnType<typeof getApi>['bgTasks']> | undefined => (getApi() as Partial<ReturnType<typeof getApi>>).bgTasks
const FEHLT = 'Hintergrund gibt es in dieser Umgebung nicht.'

export const bgLebt = (t: Pick<BgTaskInfo, 'status'>): boolean => t.status === 'running' || t.status === 'queued' || t.status === 'paused'
export const istAuftrag = (t: BgTaskInfo): boolean => (t.kind ?? 'auftrag') === 'auftrag'
/** Der Eintrag zu einem verschobenen Schritt (extra.background = „bg1“) dieses Chats. */
export const taskVonSchritt = (tasks: readonly BgTaskInfo[], sessionId: string | undefined, bg: string | undefined): BgTaskInfo | undefined =>
  bg && sessionId ? tasks.find((t) => t.id.startsWith(`${sessionId}:${bg}:`)) : undefined

const zeigen = { label: 'Ansehen', run: () => openPanel('hintergrund') }
const imReiter = (): boolean => getState().panel === 'hintergrund'

/** Auftrag direkt im Hintergrund starten: eigener Chat im selben Projekt. Dieser Chat bleibt, wie er ist. */
export async function startBgTask(prompt: string, o: { mode?: Mode; attachments?: string[]; zitate?: NachrichtZitate } = {}): Promise<boolean> {
  const bg = api()
  if (!bg) { toast(FEHLT, 'error'); return false }
  const st = getState()
  const s = st.session
  try {
    const task = await bg.start({
      ...(s ? { sessionId: s.id } : entwurfOrdner()), prompt, mode: o.mode ?? st.mode, model: st.model || s?.model || st.settings.model.model,
      ...(o.attachments?.length ? { attachments: o.attachments } : {}), ...(o.zitate ? { zitate: o.zitate } : {})
    })
    patchState((cur) => ({ bgTasks: [task, ...cur.bgTasks.filter((t) => t.id !== task.id)] }))
    void refreshSessions()
    if (!imReiter()) toast('Läuft im Hintergrund', 'info', { ms: 6000, action: zeigen })
    return true
  } catch (e) {
    toast(`Start im Hintergrund fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

/** Laufenden Auftrag des offenen Chats in den Hintergrund: er laeuft dort ohne Neustart weiter, vorne liegt ein neuer Chat bereit. */
export async function moveActiveRunToBackground(): Promise<boolean> {
  const bg = api()
  const { session: s, activeRunId: runId } = getState()
  if (!bg || !s || !runId) return false
  try {
    const r = await bg.move({ runId })
    if (!r.ok) { toast(r.error ?? 'Der Auftrag läuft nicht mehr.', 'info'); return false }
    if (getState().session?.id === s.id) await newSession(neuBei(s))
    toast('Der Auftrag läuft im Hintergrund weiter', 'info', { ms: 6000, action: zeigen })
    return true
  } catch (e) {
    toast(`Verschieben fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

/** Nur den laufenden Befehl verschieben: er laeuft weiter, das Modell arbeitet schon am Naechsten. */
export async function moveStepToBackground(runId: string, callId: string): Promise<boolean> {
  const bg = api()
  if (!bg) { toast(FEHLT, 'error'); return false }
  try {
    const r = await bg.step({ runId, callId })
    if (!r.ok) { toast(r.error ?? 'Der Schritt war gerade schon fertig.', 'info'); return false }
    const t = taskVonSchritt(getState().bgTasks, getState().session?.id, r.id)
    toast(`${t ? t.prompt.split('\n')[0]!.slice(0, 60) : 'Der Befehl'} läuft im Hintergrund weiter`, 'info', { ms: 6000, action: zeigen })
    return true
  } catch (e) {
    toast(`Verschieben fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

/** „Zurückholen“: der Auftrag bekommt wieder Vorrang, sein Chat geht auf. */
export async function bringTaskToFront(id: string): Promise<void> {
  const t = getState().bgTasks.find((x) => x.id === id)
  if (!t) return
  try {
    const r = await api()?.front({ id })
    if (r && !r.ok) toast(r.error ?? 'Der Auftrag läuft nicht mehr.', 'info')
  } catch (e) { toast(`Zurückholen fehlgeschlagen: ${errText(e)}`, 'error') }
  openTaskChat(t)
}

export function openTaskChat(t: Pick<BgTaskInfo, 'sessionId'>): void {
  leaveViews()
  void openSession(t.sessionId).catch((e) => toast(errText(e), 'error'))
}

export async function stopBgTask(id: string): Promise<void> {
  try { await api()?.stop({ id }) } catch (e) { toast(`Stoppen fehlgeschlagen: ${errText(e)}`, 'error') }
}

export async function dismissBgTask(id: string): Promise<void> {
  try {
    await api()?.dismiss({ id })
    patchState((cur) => ({ bgTasks: cur.bgTasks.filter((t) => t.id !== id) }))
  } catch { /* beim naechsten Mal */ }
}

/** Neue Liste vom Hauptprozess: merken und hoechstens eine Hinweiszeile je Ende bzw. Frage (nie fuer den Chat, den man gerade sieht). */
export function applyBgTasks(tasks: BgTaskInfo[]): void {
  const st = getState()
  const alt = new Map(st.bgTasks.map((t) => [t.id, t]))
  patchState(() => ({ bgTasks: tasks }))
  if (imReiter()) return
  for (const t of tasks) {
    const v = alt.get(t.id)
    if (istAuftrag(t) && t.sessionId === st.session?.id) continue
    if (t.waiting && !v?.waiting) toast(`${t.waiting === 'frage' ? 'Frage' : 'Erlaubnis nötig'}: ${t.title}`, 'info', { key: `bg-${t.id}`, ms: 20_000, action: { label: 'Ansehen', run: () => openTaskChat(t) } })
    if (!v || !bgLebt(v) || bgLebt(t) || t.status === 'aborted') continue
    toast(`${t.status === 'error' ? 'Fehlgeschlagen' : 'Fertig'}: ${t.title}`, t.status === 'error' ? 'error' : 'info', { key: `bg-${t.id}`, ms: 10_000, action: zeigen })
  }
}

/** Nach dem Start (bootstrap): Liste holen und auf Aenderungen hoeren. */
export function startHintergrund(): void {
  const bg = api()
  if (!bg) return
  try {
    bg.onChanged(applyBgTasks)
    bg.onOutput?.((e) => dazu(e.id, e.text))
  } catch { /* alter Hauptprozess */ }
  void bg.list().then((tasks) => patchState(() => ({ bgTasks: tasks }))).catch(() => undefined)
}

// ---- Ausgabe eines Prozesses: eigener kleiner Zustand, damit neue Zeilen nur den aufgeklappten Eintrag neu zeichnen ----
const MAX = 24_000
const texte = new Map<string, string>()
const hoerer = new Set<() => void>()
const melde = (): void => hoerer.forEach((h) => h())
function dazu(id: string, text: string): void {
  if (!texte.has(id)) return
  const t = texte.get(id)! + text
  texte.set(id, t.length > MAX ? t.slice(t.indexOf('\n', t.length - MAX) + 1) : t)
  melde()
}
/** Ausgabe eines aufgeklappten Eintrags, live. null = noch nicht geladen. */
export function useBgAusgabe(id: string): string | null {
  useEffect(() => {
    let da = true
    void api()?.output({ id, zusehen: true }).then((t) => { if (da) { texte.set(id, t.slice(-MAX)); melde() } }).catch(() => undefined)
    return () => {
      da = false
      texte.delete(id)
      void api()?.output({ id, zusehen: false }).catch(() => undefined)
    }
  }, [id])
  const lesen = (): string | null => texte.get(id) ?? null
  return useSyncExternalStore((h) => { hoerer.add(h); return () => { hoerer.delete(h) } }, lesen, lesen)
}
