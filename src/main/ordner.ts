// Welle 74: Projekte mit mehreren Ordnern - Speicher und Regeln im Hauptprozess (reine Pfadlogik: core/ordner.ts).
//
// projects.json bleibt, wie sie ist (Liste der Hauptordner, neueste zuerst - App und aeltere Forge-Versionen lesen sie weiter).
// Weitere Ordner und Rechte stehen daneben in projekt-ordner.json (Schluessel = Hauptordner), der Name wie bisher in den Einstellungen
// (ui.projectNames, wie „Umbenennen“ in der Leiste). Kein Eintrag = ein Ordner, Name = Ordnername: alte Projekte brauchen keine Umstellung. Ein Chat gehoert zu einem Projekt (chatPlace) und hat dessen Ordner - sein
// eigener Arbeitsordner (cwd) bleibt immer der Hauptordner des Chats; lose Chats merken sich weitere Ordner selbst (Session.folders).
import { existsSync, lstatSync, mkdirSync, statSync } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { FolderInfo, ProjectFolder, ProjectInfo, Session } from '../core/types'
import type { ChatFolders, FolderAction, FolderChange, FolderStatus } from '../core/ordner-types'
import { mitNamen, ordnerName, ordnerSperre, relIn, saubererPfad, type OrdnerSatz } from '../core/ordner'
import { chatPlace } from '../core/project-root'
import { echtesFs } from '../core/tools/paths'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { localPath, sameLocalPath } from './datadir'
import { chatsMitProjekt, forgetProject, getSession, listProjects, listSessions, patchSession, projektImPapierkorb, rememberProject, workspaceRoot } from './sessions'
import { pathStartsWith } from '../core/platform'
import { dataDir, loadSettings, saveSettings } from './settings'
import { legBeiseite, liesText } from './sichere-datei'

interface Eintrag { folders: ProjectFolder[] }
interface Ablage { v: 1; projects: Record<string, Eintrag>; recent: string[] }
const RECENT_MAX = 24
export const FOLDERS_MAX = 20

const datei = (): string => join(dataDir(), 'projekt-ordner.json')
let stand = 0
let kaputt: string | null = null
/** Einmaliger Hinweis fuer das Fenster, wenn die Ordnerliste beschaedigt war; danach null. */
export function ordnerDateiHinweis(): string | null {
  laden()
  const p = kaputt
  kaputt = null
  return p && `Die Liste der weiteren Ordner war beschädigt. Deine Projekte sind da, weitere Ordner bitte neu hinzufügen. Die alte Datei liegt hier: ${p}`
}
let gelesen: { path: string; mtime: number; a: Ablage } | null = null
/** Die Datei ist da, aber gerade nicht lesbar: dann wird sie auch nicht ueberschrieben. */
let gesperrt = false

function laden(): Ablage {
  const p = datei()
  let mtime = 0
  try { mtime = statSync(p).mtimeMs } catch { return { v: 1, projects: {}, recent: [] } }
  if (gelesen?.path === p && gelesen.mtime === mtime) return structuredClone(gelesen.a)
  const a: Ablage = { v: 1, projects: {}, recent: [] }
  let text: string | null
  try { text = liesText(p, gesperrt ? 0 : 300); gesperrt = false } catch { gesperrt = true; return gelesen?.path === p ? structuredClone(gelesen.a) : a }
  try {
    const j = JSON.parse(text ?? '{}') as Partial<Ablage>
    for (const [k, e] of Object.entries(j.projects ?? {})) {
      const folders = (Array.isArray(e?.folders) ? e.folders : []).filter((f) => f && typeof f.path === 'string' && f.path).map((f): ProjectFolder => ({ path: localPath(f.path), access: f.access === 'aendern' ? 'aendern' : 'lesen' }))
      if (folders.length) a.projects[localPath(k)] = { folders }
    }
    a.recent = (Array.isArray(j.recent) ? j.recent : []).filter((x): x is string => typeof x === 'string').map(localPath)
  } catch {
    // Beschaedigt (z. B. Stromausfall): die Hauptordner stehen in projects.json, die weiteren Ordner fehlen. Die Datei bleibt zur Seite gelegt
    // erhalten, statt vom naechsten Speichern ueberschrieben zu werden, und der Benutzer erfaehrt es einmal.
    try { kaputt = legBeiseite(p) } catch { gesperrt = true /* nicht beweglich: beim naechsten Mal */ }
    return a
  }
  gelesen = { path: p, mtime, a }
  return structuredClone(a)
}
function speichern(a: Ablage): void {
  if (gesperrt) throw new Error('Die Liste deiner Ordner lässt sich gerade nicht lesen, weil ein anderes Programm die Datei offen hält. Bitte versuche es gleich noch einmal.')
  writeFileAtomicSync(datei(), JSON.stringify(a, null, 2), { flush: true })
  gelesen = null
  stand++
  for (const f of hoerer) f()
}
const hoerer = new Set<() => void>()
/** Ordner oder Rechte haben sich geaendert (Fenster und App laden neu). */
export function onOrdnerGeaendert(f: () => void): () => void {
  hoerer.add(f)
  return () => hoerer.delete(f)
}

const eintrag = (a: Ablage, path: string): [string, Eintrag] | null => Object.entries(a.projects).find(([k]) => sameLocalPath(k, path)) ?? null
const vergeben = (cwd: string) => (name: string): boolean => { try { lstatSync(join(cwd, name)); return true } catch { return false } }
const roh = (path: string, a = laden()): ProjectFolder[] => {
  const e = eintrag(a, path)?.[1]
  const rest = (e?.folders ?? []).filter((f) => !sameLocalPath(f.path, path))
  return [{ path, access: 'aendern' }, ...rest]
}

const nameVon = (path: string): string => Object.entries(loadSettings().ui.projectNames ?? {}).find(([p]) => sameLocalPath(p, path))?.[1]?.trim() || ordnerName(path)
/** Name in den Einstellungen ablegen (gleich dem Ordnernamen = kein Eintrag); alt = frueherer Hauptordner. */
function benenne(path: string, name: string, alt?: string): void {
  const s = loadSettings()
  const old = s.ui.projectNames ?? {}
  const names = Object.fromEntries(Object.entries(old).filter(([p]) => !sameLocalPath(p, path) && !(alt && sameLocalPath(p, alt))))
  if (name !== ordnerName(path)) names[path] = name
  if (JSON.stringify(names) !== JSON.stringify(old)) saveSettings({ ...s, ui: { ...s.ui, projectNames: names } })
}
export function projektInfo(path: string): ProjectInfo {
  const a = laden()
  return { path, name: nameVon(path), folders: mitNamen(roh(path, a), vergeben(path)) }
}
export function projektListe(): ProjectInfo[] {
  return listProjects().map(projektInfo)
}

type ChatLike = Pick<Session, 'cwd' | 'noFolder' | 'project' | 'folders'>
/** Ordner eines Chats: sein Arbeitsordner zuerst, danach die des Projekts bzw. seine eigenen. */
export function chatOrdner(s: ChatLike): ChatFolders {
  const at = chatPlace(s, listProjects())
  const rest = at.kind === 'project' ? roh(at.cwd) : (s.folders ?? []).map((f) => ({ ...f, path: localPath(f.path) }))
  const folders = mitNamen([{ path: s.cwd, access: 'aendern' }, ...rest.filter((f) => !sameLocalPath(f.path, s.cwd))], vergeben(s.cwd))
  return at.kind === 'project' ? { project: at.cwd, name: projektInfo(at.cwd).name, folders } : { project: null, name: '', folders }
}

// Welche Ordner antworten gerade? Ein getrenntes Netzlaufwerk wuerde jeden synchronen Zugriff lange aufhalten (und mit ihm das Fenster).
// Darum wird nebenher nachgesehen, hoechstens 600 ms gewartet, und ein stummer Ordner bis zur naechsten Antwort nicht angefasst.
const ERREICHBAR_MS = 600
const FRISCH_MS = 5_000
interface Lage { real: string | null; stumm: boolean; at: number; laeuft?: Promise<void> }
const lagen = new Map<string, Lage>()
function nachsehen(p: string): Promise<void> {
  const l: Lage = lagen.get(p) ?? { real: null, stumm: false, at: 0 }
  lagen.set(p, l)
  if (Date.now() - l.at < FRISCH_MS && !l.stumm) return Promise.resolve()
  l.laeuft ??= realpath(p).then((r) => { l.real = r }, () => { l.real = null }).then(() => { l.stumm = false; l.at = Date.now(); l.laeuft = undefined })
  return Promise.race([l.laeuft, new Promise<void>((r) => setTimeout(() => { if (l.laeuft) l.stumm = true; r() }, ERREICHBAR_MS).unref())])
}

/** Ordner fuer Lauf, Vorschau und Menues: live (hoechstens 1 s alt), Forges Datenordner bleibt zu. nurLesen = Sandkasten: weitere Ordner nicht aendern. */
export function satzFuer(sessionId: string | null, cwd: string, o: { nurLesen?: boolean; chat?: ChatLike; offen?: string[] } = {}): OrdnerSatz {
  let alt: { at: number; stand: number; l: FolderInfo[] } | null = null
  const satz: OrdnerSatz = {
    cwd,
    blocked: [dataDir()],
    // Welle 89: die Kopie eines Auftrags liegt im Datenordner (worktrees) - sie ist sein Arbeitsordner und darum offen
    offen: [workspaceRoot(), ...(o.offen ?? [])],
    weg: (p) => lagen.get(p)?.stumm === true,
    bereit: async () => { await Promise.all(satz.list().map((f) => nachsehen(f.path))) },
    fs: {
      exists: echtesFs.exists,
      realpath: (p) => { const l = lagen.get(p); return l?.real && Date.now() - l.at < 1000 ? l.real : echtesFs.realpath(p) }
    },
    list() {
      const now = Date.now()
      if (alt && alt.stand === stand && now - alt.at < 1000) return alt.l
      let l: FolderInfo[]
      try {
        l = chatOrdner(o.chat ?? (sessionId && !sessionId.startsWith('entwurf:') ? getSession(sessionId) : { cwd })).folders
        l = [{ ...l[0]!, path: cwd }, ...l.slice(1).map((f) => (o.nurLesen ? { ...f, access: 'lesen' as const } : f))]
      } catch { l = mitNamen([{ path: cwd, access: 'aendern' }]) } // Chat geloescht
      alt = { at: now, stand, l }
      return l
    }
  }
  return satz
}

/** Darf hier ein Chat arbeiten? Wie ordnerNein, nur der Arbeitsordner fuer Chats ohne Projekt ist erlaubt. '' = ohne Ordner. */
export function hauptordnerNein(cwd: string): string | null {
  const p = cwd.trim()
  if (!p || pathStartsWith(resolve(p), workspaceRoot())) return null
  const no = ordnerNein(p)
  return no && `„${ordnerName(p)}“: ${no}`
}

/** Darf der Ordner dazu? null = ja, sonst ein Satz. Verknuepfungen zaehlen mit ihrem Ziel. */
export function ordnerNein(path: string): string | null {
  const o = { home: homedir(), dataDirs: [dataDir()], env: process.env }
  const direkt = ordnerSperre(path, o)
  if (direkt) return direkt
  const real = echtesFs.realpath(resolve(saubererPfad(path) ?? path))
  return real ? ordnerSperre(real, { ...o, dataDirs: [echtesFs.realpath(dataDir()) ?? dataDir()], home: echtesFs.realpath(homedir()) ?? homedir() }) : null
}

/** Eingefuegte oder hineingezogene Pfade pruefen: gibt es den Ordner, darf er dazu? Eine Datei zaehlt mit ihrem Ordner nicht. */
export function ordnerPruefen(paths: readonly string[]): FolderStatus[] {
  return paths.slice(0, 50).map((raw) => {
    const clean = saubererPfad(raw.replace(/^["']|["']$/g, ''))
    const path = clean && isAbsolute(clean) ? resolve(clean) : raw
    const name = ordnerName(path)
    const reason = ordnerNein(path)
    if (reason) return { path, name, ok: false, reason }
    try {
      if (!statSync(path).isDirectory()) return { path, name, ok: false, reason: 'Das ist eine Datei, kein Ordner.' }
    } catch { return { path, name, ok: false, reason: 'Diesen Ordner gibt es nicht.' } }
    return { path, name, ok: true }
  })
}

function zuletzt(a: Ablage, paths: readonly string[]): void {
  a.recent = [...paths, ...a.recent.filter((r) => !paths.some((p) => sameLocalPath(p, r)))].slice(0, RECENT_MAX)
}

/** Zuletzt benutzte Ordner: gemerkte, Projekte und Chats - nur, was es (schnell erreichbar) noch gibt. */
export async function zuletztBenutzt(): Promise<{ name: string; path: string }[]> {
  const a = laden()
  const all = [...a.recent, ...listProjects().flatMap((p) => roh(p, a).map((f) => f.path)), ...listSessions().filter((s) => !s.noFolder).map((s) => s.cwd)]
  const uniq: string[] = []
  for (const p of all) if (uniq.length < 60 && !uniq.some((u) => sameLocalPath(u, p))) uniq.push(p)
  const da = await Promise.all(uniq.map((p) => Promise.race([access(p).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 600).unref())])))
  // Erst wenn der Ordner antwortet, wird er aufgeloest und geprueft
  return uniq.filter((p, i) => da[i] && !ordnerNein(p)).slice(0, 40).map((path) => ({ name: ordnerName(path), path }))
}

/** Projekt aus der Liste oder ein Ordner, in dem es Chats gibt (steht links wie ein Projekt). */
const istProjekt = (path: string): boolean => listProjects().some((p) => sameLocalPath(p, path)) || chatsMitProjekt(path).length > 0

/** Kennt Forge diesen Ordner schon - als Projekt, als dessen weiteren Ordner, aus einem Chat oder aus „zuletzt benutzt“? Auch alles darunter. */
export function ordnerBekannt(path: string): boolean {
  const clean = saubererPfad(path)
  if (!clean || !isAbsolute(clean)) return false
  const a = laden()
  const in_ = (p: string): boolean => relIn(p, resolve(clean)) !== null
  return a.recent.some(in_) || listProjects().some((p) => roh(p, a).some((f) => in_(f.path))) || listSessions().some((s) => in_(s.cwd))
}
/** Aufruf vom Handy mit einem Ordner: nur bekannte ('' = ohne Ordner). Neue waehlt man am PC. */
export function nurBekannteVomHandy(e: unknown, path: string | undefined): void {
  if (path && (e as { remote?: boolean } | null)?.remote && !ordnerBekannt(path)) throw new Error('Diesen Ordner wählst du am PC.')
}

/** Neue Ordner pruefen und anlegen ('create'); wirft mit klarem Satz, bevor irgendetwas gespeichert ist. */
function bereit(folders: readonly (ProjectFolder & { create?: boolean })[], bekannt: readonly ProjectFolder[] = []): ProjectFolder[] {
  const out: ProjectFolder[] = []
  for (const f of folders) {
    const old = bekannt.find((b) => sameLocalPath(b.path, f.path))
    if (out.some((x) => sameLocalPath(x.path, f.path))) continue
    if (!old) {
      const path = resolve(f.path)
      const no = pathStartsWith(path, workspaceRoot()) ? null : ordnerNein(path)
      if (no) throw new Error(`„${ordnerName(f.path)}“: ${no}`)
      if (f.create && !existsSync(path)) {
        if (!existsSync(dirname(path))) throw new Error(`Der Ort „${dirname(path)}“ existiert nicht.`)
        if (/[<>:"|?*\u0000-\u001f]/.test(basename(path)) || /[. ]$/.test(basename(path))) throw new Error(`„${basename(path)}“ geht nicht als Ordnername.`)
        mkdirSync(path)
      }
      if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`Den Ordner „${path}“ gibt es nicht.`)
      out.push({ path, access: f.access === 'aendern' ? 'aendern' : 'lesen' })
    } else out.push({ path: old.path, access: f.access === 'aendern' ? 'aendern' : 'lesen' })
  }
  if (!out.length) throw new Error('Ein Projekt braucht mindestens einen Ordner.')
  if (out.length > FOLDERS_MAX) throw new Error(`Höchstens ${FOLDERS_MAX} Ordner je Projekt.`)
  out[0]!.access = 'aendern'
  return out
}

function ablegen(a: Ablage, path: string, folders: ProjectFolder[]): void {
  const old = eintrag(a, path)
  if (old) delete a.projects[old[0]]
  if (folders.length > 1) a.projects[path] = { folders }
}

/** Projekt anlegen (path fehlt) oder Name und Ordner aendern. Neuer Hauptordner: die Chats bleiben beim Projekt und bauen weiter, wo sie waren. */
export function projektSpeichern(o: { path?: string; name: string; folders: readonly (ProjectFolder & { create?: boolean })[] }): ProjectInfo {
  const name = o.name.trim().slice(0, 80)
  if (!name) throw new Error('Das Projekt braucht einen Namen.')
  const a = laden()
  const folders = bereit(o.folders, o.path ? roh(o.path, a) : [])
  const main = folders[0]!.path
  const known = listProjects()
  if (o.path && !istProjekt(o.path)) throw new Error('Dieses Projekt kennt Forge nicht.')
  if (!(o.path && sameLocalPath(o.path, main)) && known.some((p) => sameLocalPath(p, main))) throw new Error(`Der Ordner „${ordnerName(main)}“ ist schon der Hauptordner des Projekts „${projektInfo(main).name}“.`)
  if (o.path && !sameLocalPath(o.path, main)) {
    for (const s of chatsMitProjekt(o.path)) patchSession(s.id, (x) => { x.project = main; if (!x.messages.length && !x.noFolder && sameLocalPath(x.cwd, o.path!)) x.cwd = main })
    const old = eintrag(a, o.path)
    if (old) delete a.projects[old[0]]
    projektImPapierkorb(o.path, main) // Welle 83: auch geloeschte Chats kommen dorthin zurueck
    forgetProject(o.path)
  }
  ablegen(a, main, folders)
  benenne(main, name, o.path)
  zuletzt(a, folders.map((f) => f.path))
  if (!o.path || !sameLocalPath(o.path, main)) rememberProject(main)
  speichern(a)
  return projektInfo(main)
}

export type OrdnerZiel = { sessionId: string } | { project: string }

/** Ordner eines Projekts bzw. losen Chats aendern. before = Stand davor (fuer „Rückgängig“ mit op 'set'). */
export function ordnerAendern(ziel: OrdnerZiel, akt: FolderAction): FolderChange {
  const s = 'sessionId' in ziel ? getSession(ziel.sessionId) : null
  if (!s && !istProjekt((ziel as { project: string }).project)) throw new Error('Dieses Projekt kennt Forge nicht.')
  const at = s ? chatPlace(s, listProjects()) : { kind: 'project' as const, cwd: (ziel as { project: string }).project }
  const a = laden()
  // Loser Chat: der Arbeitsordner steht vorn, gespeichert wird nur der Rest
  const lose = s && at.kind === 'chats' ? s : null
  const path = at.kind === 'project' ? at.cwd : s!.cwd
  const before = lose ? [{ path: s!.cwd, access: 'aendern' as const }, ...(s!.folders ?? [])] : roh(path, a)
  let next: ProjectFolder[] = before.map((f) => ({ ...f }))
  const added: string[] = []
  const hit = 'path' in akt ? next.find((f) => sameLocalPath(f.path, akt.path)) : undefined
  if (akt.op === 'add') {
    for (const f of akt.folders) {
      if (next.some((x) => sameLocalPath(x.path, f.path)) || (s && sameLocalPath(s.cwd, f.path))) continue
      // Erster richtiger Ordner eines Chats ohne Ordner: dort darf Forge arbeiten
      const erster = !!lose?.noFolder && next.length === 1 && !added.length && !f.access
      next.push({ path: f.path, access: erster ? 'aendern' : f.access === 'aendern' ? 'aendern' : 'lesen' })
      added.push(resolve(f.path))
    }
    if (!added.length) return { before, added }
  } else if (akt.op === 'remove') {
    if (hit && hit === next[0]) throw new Error('Der Hauptordner bleibt – mache zuerst einen anderen Ordner zum Hauptordner.')
    next = next.filter((f) => f !== hit)
  } else if (akt.op === 'access') {
    if (hit && hit !== next[0]) hit.access = akt.access
  } else if (akt.op === 'main') {
    if (!hit) throw new Error('Der Ordner gehört nicht dazu.')
    next = [hit, ...next.filter((f) => f !== hit)]
  } else next = akt.folders.map((f) => ({ ...f }))
  if (lose) {
    const ready = bereit(next, before)
    // Der Arbeitsordner eines begonnenen Chats bleibt (der Anfang des Prompts nennt ihn); im leeren Chat darf er wechseln
    const main = !lose.messages.length && !sameLocalPath(ready[0]!.path, lose.cwd) ? ready[0]!.path : lose.cwd
    const rest = ready.filter((f) => !sameLocalPath(f.path, main))
    patchSession(lose.id, (x) => {
      if (!sameLocalPath(main, x.cwd)) { x.cwd = main; x.project = ''; if (pathStartsWith(main, workspaceRoot())) x.noFolder = true; else delete x.noFolder }
      if (rest.length) x.folders = rest
      else delete x.folders
    })
    zuletzt(a, added)
    speichern(a)
    return { before, added }
  }
  projektSpeichern({ path, name: projektInfo(path).name, folders: next })
  return { before, added }
}

/** Antwort „Ja“ auf „Darf Forge in den Ordner … schauen?“: ins Projekt bzw. in den losen Chat aufnehmen. */
export function ordnerErlauben(sessionId: string, f: ProjectFolder): void {
  ordnerAendern({ sessionId }, { op: 'add', folders: [f] })
}

/** Projekt aus der Liste genommen bzw. geloescht: Name und weitere Ordner vergessen (die Ordner selbst bleiben). */
export function projektVergessen(path: string): void {
  const a = laden()
  const e = eintrag(a, path)
  if (!e) return
  delete a.projects[e[0]]
  speichern(a)
}

export function resetOrdnerCache(): void { gelesen = null; stand++ }
