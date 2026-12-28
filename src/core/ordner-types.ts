// Welle 74: Vertrag zwischen Hauptprozess und Oberflaeche fuer Projektordner, Dateibaum und Datei-Ansicht (nur Typen).
import type { FolderAccess, FolderInfo, ProjectFolder, ProjectInfo } from './types'

/** Wessen Ordner? Ein Chat, ein Projekt (neuer Chat) oder die lose Auswahl eines neuen Chats ohne Projekt. */
export type FolderScope = { sessionId: string } | { project: string } | { folders: ProjectFolder[] }
/** Ordner eines Chats: sein Arbeitsordner zuerst (main), danach die weiteren. project null = Chat ohne Projekt. */
/** neu = Änderungen an den Ordnern, die das Modell in diesem Chat noch nicht weiß (eine Zeile je Ordner, core/ordner.ts ordnerNeuigkeiten). */
export interface ChatFolders { project: string | null; name: string; folders: FolderInfo[]; neu?: string[] }
export type FolderAction =
  | { op: 'add'; folders: { path: string; access?: FolderAccess }[] }
  | { op: 'remove'; path: string }
  | { op: 'access'; path: string; access: FolderAccess }
  | { op: 'main'; path: string }
  | { op: 'set'; folders: ProjectFolder[] }
/** before = Stand davor (Rückgängig mit op 'set'), added = wirklich neu dazugekommene Pfade. */
export interface FolderChange { before: ProjectFolder[]; added: string[] }
export interface FolderStatus { path: string; name: string; ok: boolean; reason?: string }

export interface TreeEntry { name: string; dir: boolean }
/** Eine Ebene: hoechstens TREE_PAGE Eintraege je Aufruf, total = wie viele es sind. */
export interface TreeList { entries: TreeEntry[]; total: number; missing?: boolean; error?: string }
/** folder = Nummer in ChatFolders.folders, path = Pfad darin. more = es gibt weitere Treffer. */
export interface TreeSearch { hits: { folder: number; path: string }[]; more: boolean }
export interface TreeChange { dirs: { folder: number; dir: string }[]; file: boolean }

/** Datei-Ansicht. path = Anzeige ("src/a.ts" bzw. "design-system/a.css"). cut = nur der Anfang einer grossen Datei. */
export interface DateiAnsicht {
  path: string
  abs: string
  kind: 'text' | 'bild' | 'binaer' | 'weg' | 'nein'
  size: number
  text?: string
  cut?: boolean
  language?: string
  dataUrl?: string
  reason?: string
}

/** window.forge.folders */
export interface FoldersApi {
  projects(): Promise<ProjectInfo[]>
  get(o: { sessionId: string } | { project: string }): Promise<ChatFolders>
  saveProject(o: { path?: string; name: string; folders: (ProjectFolder & { create?: boolean })[] }): Promise<ProjectInfo>
  change(o: { where: { sessionId: string } | { project: string }; action: FolderAction }): Promise<FolderChange>
  check(paths: string[]): Promise<FolderStatus[]>
  /** Einmaliger Hinweis (die gespeicherte Ordnerliste war beschaedigt), sonst null. */
  notice?(): Promise<string | null>
  recent(): Promise<{ name: string; path: string }[]>
  pick(o?: { multi?: boolean; title?: string }): Promise<string[]>
  reveal(o: { scope: FolderScope; path: string }): Promise<void>
  onChanged(cb: () => void): () => void
}
/** window.forge.tree */
export interface TreeApi {
  list(o: { scope: FolderScope; folder: number; dir: string; offset?: number }): Promise<TreeList>
  search(o: { scope: FolderScope; query: string }): Promise<TreeSearch>
  view(o: { scope: FolderScope; path: string }): Promise<DateiAnsicht>
  /** Sichtbare Ordner und offene Datei beobachten; null = aufhoeren. */
  watch(o: { scope: FolderScope; dirs: { folder: number; dir: string }[]; file?: string } | null): Promise<void>
  onChanged(cb: (e: TreeChange) => void): () => void
}
