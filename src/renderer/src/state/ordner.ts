// Welle 74: Ordner eines Projekts bzw. Chats in der Oberflaeche - Liste, Aendern mit "Rückgängig", Fenster „Neues Projekt“, Auswahl
// fuer den neuen Chat. Alle Stellen (Projektleiste, Dateibaum, linke Leiste, Eingabefeld) benutzen nur diese Funktionen.
import { useEffect, useSyncExternalStore } from 'react'
import type { FolderInfo, ProjectFolder, ProjectInfo } from '../../../core/types'
import type { ChatFolders, FolderAction, FolderScope, FoldersApi, TreeApi } from '../../../core/ordner-types'
import { pathStyleKey } from '../../../core/platform'
import { mitNamen, ordnerName } from '../../../core/ordner-namen'
import { getApi } from './api'
import { ordnerMerken } from './neuer-chat'
import { errText, getState, newSession, refreshProjects, setDraftCwd, toast, useStore } from './store'

export interface OrdnerStand {
  projekte: ProjectInfo[]
  /** Ordner des offenen Chats; null = noch nicht geladen bzw. kein Chat offen. */
  chat: (ChatFolders & { sessionId: string }) | null
  /** Neuer Chat ohne Projekt: selbst gewaehlte Ordner (der erste ist der Hauptordner). */
  entwurf: ProjectFolder[]
  /** Fenster „Neues Projekt“ (ohne project) bzw. „Ordner verwalten“. */
  dialog: { project?: string; danach?: (cwd: string) => void } | null
}
let stand: OrdnerStand = { projekte: [], chat: null, entwurf: [], dialog: null }
const hoerer = new Set<() => void>()
function set(patch: Partial<OrdnerStand>): void { stand = { ...stand, ...patch }; hoerer.forEach((f) => f()) }
export const ordnerStand = (): OrdnerStand => stand
export function useOrdnerStand<T>(sel: (s: OrdnerStand) => T): T {
  return useSyncExternalStore((f) => { hoerer.add(f); return () => hoerer.delete(f) }, () => sel(stand), () => sel(stand))
}

export const foldersApi = (): FoldersApi | undefined => (getApi() as { folders?: FoldersApi }).folders
export const treeApi = (): TreeApi | undefined => (getApi() as { tree?: TreeApi }).tree
export const gleich = (a: string, b: string): boolean => pathStyleKey(a) === pathStyleKey(b)
export const nameVon = ordnerName

export async function ladeProjekte(): Promise<void> {
  try { set({ projekte: (await foldersApi()?.projects()) ?? [] }) } catch { return /* aelterer Hauptprozess */ }
  const hinweis = await foldersApi()?.notice?.().catch(() => null)
  if (hinweis) toast(hinweis, 'error', { ms: 60_000 }) // steht ein Pfad darin; ✕ schliesst frueher
}
export async function ladeChatOrdner(sessionId = getState().session?.id): Promise<void> {
  if (!sessionId) { set({ chat: null }); return }
  try {
    const c = await foldersApi()?.get({ sessionId })
    if (c && getState().session?.id === sessionId) set({ chat: { ...c, sessionId } })
  } catch { /* Chat gerade geloescht */ }
}
/** Einmal in App: laedt Projekte und Ordner und bleibt auf dem neuesten Stand. */
export function useOrdnerStart(): void {
  const id = useStore((s) => s.session?.id)
  const place = useStore((s) => { const x = s.sessions.find((y) => y.id === s.session?.id); return `${x?.project ?? ''}|${x?.cwd ?? ''}` }) // in ein anderes Projekt verschoben
  const projects = useStore((s) => s.projects)
  useEffect(() => foldersApi()?.onChanged(() => { void ladeProjekte(); void ladeChatOrdner() }), [])
  const names = useStore((s) => s.settings.ui.projectNames)
  useEffect(() => { void ladeProjekte() }, [projects, names])
  useEffect(() => { void ladeChatOrdner(id) }, [id, place])
}

const projektVon = (cwd: string | null): ProjectInfo | undefined => (cwd ? stand.projekte.find((p) => gleich(p.path, cwd)) : undefined)
/** Ein Ordner als Liste, solange die Einzelheiten noch nicht geladen sind (bzw. ein Unterordner eines Projekts). */
const allein = (path: string): FolderInfo[] => [{ name: nameVon(path), path, access: 'aendern', main: true }]

export interface Bereich { scope: FolderScope | null; folders: FolderInfo[]; project: ProjectInfo | null; name: string }
const LEER: Bereich = { scope: null, folders: [], project: null, name: '' }
let gemerkt: { k: unknown[]; b: Bereich } = { k: [], b: LEER }
/** Welche Ordner gelten gerade: die des offenen Chats, sonst die Auswahl des neuen Chats. */
export function bereich(): Bereich {
  const { session, draftCwd } = getState()
  const k = [session?.id, session?.cwd, session?.noFolder, draftCwd, stand]
  if (k.every((x, i) => x === gemerkt.k[i])) return gemerkt.b
  gemerkt = { k, b: rechne() }
  return gemerkt.b
}
function rechne(): Bereich {
  const { session, draftCwd } = getState()
  if (session) {
    const c = stand.chat?.sessionId === session.id ? stand.chat : null
    const folders = c?.folders ?? allein(session.cwd)
    const project = projektVon(c?.project ?? null) ?? null
    return { scope: { sessionId: session.id }, folders, project, name: project?.name ?? c?.name ?? '' }
  }
  const p = projektVon(draftCwd)
  if (p) return { scope: { project: p.path }, folders: p.folders, project: p, name: p.name }
  if (draftCwd) return { scope: { folders: [{ path: draftCwd, access: 'aendern' }] }, folders: allein(draftCwd), project: null, name: nameVon(draftCwd) }
  if (!stand.entwurf.length) return LEER
  const folders = mitNamen(stand.entwurf)
  return { scope: { folders: stand.entwurf }, folders, project: null, name: folders[0]!.name }
}
export function useBereich(): Bereich {
  useStore((s) => s.session)
  useStore((s) => s.draftCwd)
  return useOrdnerStand(bereich)
}
const NICHTS: readonly string[] = []
/** Änderungen an den Ordnern des offenen Chats, die das Modell noch nicht weiß (Zeile „Ordner dabei“ am Ende des Verlaufs). */
export function useOrdnerNeu(): readonly string[] {
  const id = useStore((s) => s.session?.id)
  return useOrdnerStand((s) => (s.chat && s.chat.sessionId === id ? s.chat.neu ?? NICHTS : NICHTS))
}
/** Loser Chat, der (noch) keinen richtigen Ordner hat: sein Arbeitsordner gehoert Forge. */
export const ohneOrdner = (b: Bereich): boolean => !!getState().session?.noFolder && b.folders.length <= 1

/** Womit der neue Chat angelegt wird (createDraftSession): Projekt, eigene Ordner oder nichts. */
export function entwurfOrdner(): { cwd: string; loose?: boolean; folders?: ProjectFolder[] } {
  const { draftCwd } = getState()
  if (draftCwd || !stand.entwurf.length) return { cwd: draftCwd ?? '' }
  const [first, ...rest] = stand.entwurf
  return { cwd: first!.path, loose: true, ...(rest.length ? { folders: rest } : {}) }
}
/** Der Benutzer waehlt Ordner fuer den offenen neuen Chat: gehoeren ab jetzt zu ihm (auch nach einem Neustart). */
function waehle(entwurf: ProjectFolder[]): void { set({ entwurf }); ordnerMerken() }
export function entwurfLeeren(): void { if (stand.entwurf.length) set({ entwurf: [] }) }

/** Ordner eines anderen neuen Chats wieder zeigen (state/neuer-chat.ts). */
export function setzeEntwurfOrdner(entwurf: ProjectFolder[]): void { if (entwurf.length || stand.entwurf.length) set({ entwurf }) }

export function waehleProjekt(path: string | null): void {
  waehle([])
  setDraftCwd(path)
}

// ---- Aendern (gilt fuer Chat bzw. Projekt; beim neuen Chat ohne Projekt nur fuer die Auswahl) ----
const ziel = (b: Bereich): { sessionId: string } | { project: string } | null => (b.scope && !('folders' in b.scope) ? b.scope : null)
async function aendern(action: FolderAction, b = bereich()): Promise<ProjectFolder[] | null> {
  const api = foldersApi()
  const where = ziel(b)
  if (!api || !where) return null
  try {
    const r = await api.change({ where, action })
    await Promise.all([ladeProjekte(), ladeChatOrdner()])
    return r.before
  } catch (e) { toast(errText(e), 'error'); return null }
}
const zurueck = (before: ProjectFolder[], b: Bereich): (() => void) => () => { void aendern({ op: 'set', folders: before }, b) }

/** Ordner hinzufuegen (geprueft); access fehlt = nur lesen. */
export async function dazu(neu: { path: string; access?: ProjectFolder['access'] }[]): Promise<void> {
  const b = bereich()
  if (!neu.length) return
  const api = foldersApi()
  const st = (await api?.check(neu.map((f) => f.path)).catch(() => undefined)) ?? neu.map((f) => ({ path: f.path, name: nameVon(f.path), ok: true, reason: undefined }))
  const bad = st.find((s) => !s.ok)
  const good = st.flatMap((s, i) => (s.ok && !b.folders.some((f) => gleich(f.path, s.path)) ? [{ path: s.path, ...(neu[i]!.access ? { access: neu[i]!.access } : {}) }] : []))
  if (!good.length) { toast(bad ? `„${bad.name}“ geht nicht: ${bad.reason}` : 'Der Ordner ist schon dabei', bad ? 'error' : 'info'); return }
  let undo: () => void
  if (ziel(b)) {
    const before = await aendern({ op: 'add', folders: good }, b)
    if (!before) return
    undo = zurueck(before, b)
  } else if (!getState().session) {
    const alt = stand.entwurf
    // Ordner zu einem Unterordner, der kein eigenes Projekt ist: daraus wird eine lose Auswahl
    const base: ProjectFolder[] = alt.length ? alt : b.folders.map((f) => ({ path: f.path, access: f.access }))
    waehle([...base, ...good.map((f, i): ProjectFolder => ({ path: f.path, access: base.length + i === 0 ? 'aendern' : f.access ?? 'lesen' }))])
    if (getState().draftCwd) setDraftCwd(null)
    undo = () => waehle(alt)
  } else return
  const namen = good.map((f) => nameVon(f.path))
  toast(`${namen.join(', ')} ${namen.length > 1 ? 'sind' : 'ist'} dabei. Kostet keine Token.${bad ? ` „${bad.name}“ ging nicht: ${bad.reason}` : ''}`, 'info', { action: { label: 'Rückgängig', run: undo }, key: 'ordner' })
}
/** Nach „Ja“ auf die Rueckfrage: sobald der Ordner wirklich dabei ist, kurz sagen - mit „Rückgängig“. */
export function dabeiMelden(f: { name: string; path: string }): void {
  const ende = Date.now() + 5000
  const pruefe = (): void => {
    const b = bereich()
    if (!b.folders.some((x) => gleich(x.path, f.path))) { if (Date.now() > ende) hoerer.delete(pruefe); return }
    hoerer.delete(pruefe)
    toast(`${f.name} ist dabei. Kostet keine Token.`, 'info', { key: 'ordner', action: { label: 'Rückgängig', run: () => { void aendern({ op: 'remove', path: f.path }, b) } } })
  }
  hoerer.add(pruefe)
}
export async function setzeRecht(f: FolderInfo, access: ProjectFolder['access']): Promise<void> {
  if (f.access === access) return
  if (ziel(bereich())) { await aendern({ op: 'access', path: f.path, access }); return }
  waehle(stand.entwurf.map((x) => (gleich(x.path, f.path) ? { ...x, access } : x)))
}
export async function hauptordner(f: FolderInfo): Promise<void> {
  const b = bereich()
  if (!ziel(b)) { waehle([{ path: f.path, access: 'aendern' }, ...stand.entwurf.filter((x) => !gleich(x.path, f.path))]); return }
  const { session, draftCwd } = getState()
  const before = await aendern({ op: 'main', path: f.path }, b)
  if (!before) return
  if (!session && draftCwd) setDraftCwd(f.path)
  // Der Arbeitsordner eines begonnenen Chats steht im Anfang des Prompts - wechselte er, muesste das Modell alles neu lesen
  if (session?.messages.length) toast(`Neue Chats bauen jetzt in „${f.name}“. Dieser Chat bleibt in „${b.folders[0]?.name}“.`, 'info', { key: 'ordner' })
}
export async function raus(f: FolderInfo): Promise<void> {
  const b = bereich()
  let undo: () => void
  if (ziel(b)) {
    const before = await aendern({ op: 'remove', path: f.path }, b)
    if (!before) return
    undo = zurueck(before, b)
  } else {
    const alt = stand.entwurf
    waehle(alt.filter((x) => !gleich(x.path, f.path)))
    undo = () => waehle(alt)
  }
  toast(`${f.name} ist nicht mehr dabei. Der Ordner selbst bleibt, wie er ist.`, 'info', { action: { label: 'Rückgängig', run: undo }, key: 'ordner' })
}
export async function zeigeImExplorer(path: string): Promise<void> {
  const scope = bereich().scope
  if (!scope) return
  try { await foldersApi()?.reveal({ scope, path }) } catch (e) { toast(errText(e), 'error') }
}

// ---- Fenster „Neues Projekt“ / „Ordner verwalten“ ----
export function projektFenster(project?: string, danach?: (cwd: string) => void): void { set({ dialog: { ...(project ? { project } : {}), ...(danach ? { danach } : {}) } }) }
export function projektFensterZu(): void { if (stand.dialog) set({ dialog: null }) }
/** Speichern aus dem Fenster; wirft mit einem klaren Satz (das Fenster bleibt offen). */
export async function projektSpeichern(o: { path?: string; name: string; folders: (ProjectFolder & { create?: boolean })[] }, danach?: (cwd: string) => void): Promise<void> {
  const api = foldersApi()
  if (!api) throw new Error('Diese Version des Hauptprozesses kann das noch nicht.')
  const alt = o.path ? stand.projekte.find((p) => gleich(p.path, o.path!)) : undefined
  const p = await api.saveProject(o)
  await Promise.all([ladeProjekte(), ladeChatOrdner()])
  await refreshProjects()
  if (o.path) {
    if (getState().draftCwd && gleich(getState().draftCwd!, o.path)) setDraftCwd(p.path)
    toast('Ordner gespeichert', 'info', alt ? { key: 'ordner', action: { label: 'Rückgängig', run: () => { void projektSpeichern({ path: p.path, name: alt.name, folders: alt.folders.map((f) => ({ path: f.path, access: f.access })) }).catch((e) => toast(errText(e), 'error')) } } } : {})
    return
  }
  if (danach) danach(p.path)
  else await newSession(p.path)
  toast(`Projekt „${p.name}“ angelegt`)
}

/** Aus dem Explorer gezogene Ordner (Pfade); Dateien werden uebergangen. Synchron lesen - nach dem Ereignis ist dataTransfer leer. */
export function gezogeneOrdner(dt: DataTransfer | null): string[] {
  const out: string[] = []
  for (const it of [...(dt?.items ?? [])]) {
    if (it.kind !== 'file') continue
    let dir = false
    try { dir = it.webkitGetAsEntry?.()?.isDirectory === true } catch { /* kein Eintrag */ }
    const f = dir ? it.getAsFile() : null
    const path = f ? getApi().files2.pathFor?.(f) ?? '' : ''
    if (path) out.push(path)
  }
  return out
}
/** Kennung einer aus dem Dateibaum gezogenen Datei (Anzeige-Pfad). */
export const ZIEH_DATEI = 'text/forge-datei'
