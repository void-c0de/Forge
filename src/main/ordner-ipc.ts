// Welle 74: IPC fuer Projekte mit mehreren Ordnern, Dateibaum und Datei-Ansicht (Logik: ordner.ts, dateibaum.ts).
// Ueber den Fernzugriff geht nur das Lesen der Projekt- und Ordnerliste (remote.ts); Ordner waehlen, aendern und ansehen nur am PC.
import { BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { ChatFolders } from '../core/ordner-types'
import { ordnerNeuigkeiten, ordnerStand } from '../core/ordner'
import { knownState } from '../core/prompts/prompt-start'
import type { OrdnerSatz } from '../core/ordner'
import { pfadInfo } from '../core/tools/paths'
import { BaumWaechter, dateiAnsicht, treeList, treeSearch } from './dateibaum'
import { chatOrdner, onOrdnerGeaendert, ordnerAendern, ordnerDateiHinweis, ordnerPruefen, projektInfo, projektListe, projektSpeichern, satzFuer, zuletztBenutzt } from './ordner'
import { sameLocalPath } from './datadir'
import { getSession, kaputteChatsHinweis, listProjects } from './sessions'
import { broadcast } from './services'
import { dataDir, loadSettings } from './settings'
import { entwuerfeHinweis } from './entwuerfe'
import { holeHinweise } from './sichere-datei'

const Pfad = z.string().min(1).max(4096)
const Recht = z.enum(['lesen', 'aendern'])
const Folder = z.object({ path: Pfad, access: Recht })
/** Wessen Ordner? Chat, Projekt (neuer Chat) oder die lose Auswahl eines neuen Chats ohne Projekt. */
const Bereich = z.union([z.object({ sessionId: z.string().min(1) }), z.object({ project: Pfad }), z.object({ folders: z.array(Folder).min(1).max(20) })])
const satz = (b: z.infer<typeof Bereich>): OrdnerSatz => {
  if ('sessionId' in b) return satzFuer(b.sessionId, getSession(b.sessionId).cwd)
  if ('project' in b && !listProjects().some((p) => sameLocalPath(p, b.project))) throw new Error('Dieses Projekt kennt Forge nicht.')
  if ('project' in b) return satzFuer(null, b.project, { chat: { cwd: b.project } })
  for (const s of ordnerPruefen(b.folders.map((f) => f.path))) if (!s.ok) throw new Error(`„${s.name}“: ${s.reason}`)
  return satzFuer(null, b.folders[0]!.path, { chat: { cwd: b.folders[0]!.path, project: '', folders: b.folders.slice(1) } })
}

export function registerOrdnerIpc(): void {
  onOrdnerGeaendert(() => broadcast(IPC.FOLDERS_CHANGED, null))
  ipcMain.handle(IPC.PROJECTS_INFO, () => projektListe())
  ipcMain.handle(IPC.FOLDERS_NOTICE, async () => [...holeHinweise(), ordnerDateiHinweis(), entwuerfeHinweis(dataDir()), await kaputteChatsHinweis()].filter(Boolean).join('\n\n') || null)
  ipcMain.handle(IPC.FOLDERS_GET, (_e, o: unknown): ChatFolders => {
    const b = z.union([z.object({ sessionId: z.string().min(1) }), z.object({ project: Pfad })]).parse(o)
    if ('sessionId' in b) {
      const s = getSession(b.sessionId)
      const c = chatOrdner(s)
      const neu = s.promptStart ? ordnerNeuigkeiten(knownState(s.promptStart, s.messages).folders ?? '', ordnerStand(c.folders)) : []
      return neu.length ? { ...c, neu } : c
    }
    const p = projektInfo(b.project)
    return { project: p.path, name: p.name, folders: p.folders }
  })
  ipcMain.handle(IPC.PROJECT_SAVE, (_e, o: unknown) => {
    const p = projektSpeichern(z.object({ path: Pfad.optional(), name: z.string().min(1).max(200), folders: z.array(Folder.extend({ create: z.boolean().optional() })).min(1).max(20) }).parse(o))
    broadcast(IPC.SETTINGS_CHANGED, loadSettings()) // der Name steht in den Einstellungen (ui.projectNames)
    broadcast(IPC.SESSIONS_CHANGED, null)
    return p
  })
  ipcMain.handle(IPC.FOLDERS_SET, (_e, o: unknown) => {
    const { where, action } = z.object({
      where: z.union([z.object({ sessionId: z.string().min(1) }), z.object({ project: Pfad })]),
      action: z.discriminatedUnion('op', [
        z.object({ op: z.literal('add'), folders: z.array(z.object({ path: Pfad, access: Recht.optional() })).min(1).max(20) }),
        z.object({ op: z.literal('remove'), path: Pfad }), z.object({ op: z.literal('access'), path: Pfad, access: Recht }),
        z.object({ op: z.literal('main'), path: Pfad }), z.object({ op: z.literal('set'), folders: z.array(Folder).min(1).max(20) })
      ])
    }).parse(o)
    return ordnerAendern(where, action)
  })
  ipcMain.handle(IPC.FOLDERS_CHECK, (_e, o: unknown) => ordnerPruefen(z.array(z.string().max(4096)).max(50).parse(o)))
  ipcMain.handle(IPC.FOLDERS_RECENT, () => zuletztBenutzt())
  ipcMain.handle(IPC.FOLDERS_PICK, async (e, o: unknown) => {
    const { multi, title } = z.object({ multi: z.boolean().default(true), title: z.string().max(100).default('Ordner wählen') }).parse(o ?? {})
    const opts: OpenDialogOptions = { title, properties: multi ? ['openDirectory', 'multiSelections', 'createDirectory'] : ['openDirectory', 'createDirectory'] }
    const win = BrowserWindow.fromWebContents(e.sender)
    const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts))
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle(IPC.TREE_LIST, (e, o: unknown) => {
    const p = z.object({ scope: Bereich, folder: z.number().int().min(0).max(50), dir: z.string().max(4096), offset: z.number().int().min(0).optional() }).parse(o)
    // Handy: der Dateibaum eines Chats oder Projekts, nie ein frei genannter Ordner
    if ('folders' in p.scope && (e as unknown as { remote?: boolean }).remote) throw new Error('Diesen Ordner wählst du am PC.')
    return treeList(satz(p.scope), p)
  })
  let suche = { aborted: false } // nur die neueste Suche zaehlt
  ipcMain.handle(IPC.TREE_SEARCH, (_e, o: unknown) => {
    const p = z.object({ scope: Bereich, query: z.string().max(400) }).parse(o)
    suche.aborted = true
    suche = { aborted: false }
    return treeSearch(satz(p.scope), p.query, suche)
  })
  ipcMain.handle(IPC.FILE_VIEW, (_e, o: unknown) => {
    const p = z.object({ scope: Bereich, path: Pfad }).parse(o)
    return dateiAnsicht(satz(p.scope), p.path)
  })
  ipcMain.handle(IPC.FOLDER_REVEAL, async (_e, o: unknown) => {
    const p = z.object({ scope: Bereich, path: Pfad }).parse(o)
    const r = pfadInfo(satz(p.scope), p.path)
    if (!r.ok) throw new Error(r.message)
    shell.showItemInFolder(r.abs)
  })
  const waechter = new Map<number, BaumWaechter>()
  ipcMain.handle(IPC.TREE_WATCH, (e, o: unknown) => {
    const p = z.object({ scope: Bereich, dirs: z.array(z.object({ folder: z.number().int().min(0).max(50), dir: z.string().max(4096) })).max(400), file: Pfad.optional() }).nullable().parse(o)
    const wc = e.sender
    const id = wc.id
    let w = waechter.get(id)
    if (!p) { w?.stop(); return }
    if (!w) {
      w = new BaumWaechter((ev) => { if (!wc.isDestroyed()) wc.send(IPC.TREE_CHANGED, ev) })
      waechter.set(id, w)
      wc.once('destroyed', () => { waechter.get(id)?.stop(); waechter.delete(id) })
    }
    w.set(satz(p.scope), p)
  })
}
