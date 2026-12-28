// Welle 6 (Agent CORE-A): KnowledgeManager - Quellen aus settings.knowledge, Provider aus core/knowledge, Index-Ordner
// %APPDATA%\Forge\knowledge, IPC-Handler registerKnowledgeIpc(). Implementiert KnowledgeApi fuer runs.ts.
// Startet NIE einen Modellserver: der lokale Provider ist ein reiner Stichwortindex.
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { KnowledgeApi, KnowledgeHit, KnowledgeProvider, KnowledgeSource, KnowledgeSourceStatus, Settings } from '../core/types'
import { getKnowledgeProvider, normalizeExts } from '../core/knowledge/index'
import { broadcast } from './services'
import { caseKey, samePath } from '../core/platform'
import { dataDir, loadSettings, saveSettings } from './settings'

interface IndexState {
  files: number
  chunks: number
  indexedAt: number | null
  error?: string
  indexing?: boolean
}

export interface KnowledgeManagerDeps {
  loadSettings: () => Settings
  saveSettings: (s: Settings) => Settings
  indexDir: () => string
  onChanged: (list: KnowledgeSourceStatus[]) => void
}

/** Verwaltet Wissensquellen (Einstellungen), ihre Indizes (Provider) und den Zustand fuer die Oberflaeche. */
export class KnowledgeManager {
  private state = new Map<string, IndexState>()
  private queue: Promise<void> = Promise.resolve()
  private loaded = false

  constructor(private readonly deps: KnowledgeManagerDeps) {}

  private config(): Settings['knowledge'] {
    return this.deps.loadSettings().knowledge
  }

  private provider(): KnowledgeProvider {
    return getKnowledgeProvider(this.config().provider, this.deps.indexDir())
  }

  private saveSources(sources: KnowledgeSource[]): void {
    const s = this.deps.loadSettings()
    this.deps.saveSettings({ ...s, knowledge: { ...s.knowledge, sources } })
  }

  private toStatus(src: KnowledgeSource): KnowledgeSourceStatus {
    const st = this.state.get(src.id) ?? { files: 0, chunks: 0, indexedAt: null }
    const out: KnowledgeSourceStatus = {
      id: src.id,
      name: src.name,
      path: src.path,
      enabled: src.enabled,
      provider: this.config().provider,
      files: st.files,
      chunks: st.chunks,
      indexedAt: st.indexedAt
    }
    if (st.error) out.error = st.error
    if (st.indexing) out.indexing = true
    // Dual-Boot/Pfad-Zuordnung: Ordner fehlt auf diesem System -> markieren, Index und Eintrag bleiben (Suche geht weiter)
    if (!existsSync(src.path)) {
      out.unreachable = true
      out.error ??= 'Auf diesem System nicht erreichbar – Index und Eintrag bleiben erhalten. Ordner eingebunden? Pfad-Zuordnung prüfen (Einstellungen → System → Datenordner).'
    }
    return out
  }

  /** Zustand aller Indizes vom Provider einlesen (einmal beim Start). */
  async loadStates(): Promise<void> {
    const provider = this.provider()
    for (const src of this.config().sources) {
      if (this.state.has(src.id)) continue
      try {
        this.state.set(src.id, await provider.status(src))
      } catch (e) {
        this.state.set(src.id, { files: 0, chunks: 0, indexedAt: null, error: (e as Error).message })
      }
    }
    this.loaded = true
  }

  list(): KnowledgeSourceStatus[] {
    return this.config().sources.map((s) => this.toStatus(s))
  }

  private notify(): void {
    try {
      this.deps.onChanged(this.list())
    } catch {
      /* Fenster schon zu */
    }
  }

  /** Eine Quelle indizieren (sequenziell ueber die Warteschlange, Zustand indexing -> fertig/Fehler, Aenderung melden). */
  reindex(id: string): Promise<void> {
    const run = async (): Promise<void> => {
      const cfg = this.config()
      const src = cfg.sources.find((s) => s.id === id)
      if (!src) return
      const prev = this.state.get(id) ?? { files: 0, chunks: 0, indexedAt: null }
      this.state.set(id, { ...prev, indexing: true, error: undefined })
      this.notify()
      try {
        const r = await this.provider().index(src, { chunkChars: cfg.chunkChars, maxFileKb: cfg.maxFileKb, exts: normalizeExts(src.exts) })
        this.state.set(id, { files: r.files, chunks: r.chunks, indexedAt: Date.now() })
      } catch (e) {
        this.state.set(id, { ...prev, indexing: false, error: (e as Error).message || 'Indizierung fehlgeschlagen' })
      }
      this.notify()
    }
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => undefined)
    return p
  }

  /** Alle Quellen (oder eine) neu indizieren und danach die Liste liefern. */
  async reindexAll(id?: string): Promise<KnowledgeSourceStatus[]> {
    const ids = id ? [id] : this.config().sources.map((s) => s.id)
    await Promise.all(ids.map((i) => this.reindex(i)))
    return this.list()
  }

  /** Beim Start: Quellen ohne Index (oder mit altem Index-Format) indizieren. Blockiert nicht - Aufrufer wartet nicht. */
  async indexMissing(): Promise<void> {
    if (!this.loaded) await this.loadStates()
    for (const src of this.config().sources) {
      const st = this.state.get(src.id)
      if (src.enabled && (!st || st.indexedAt === null) && !st?.error && existsSync(src.path)) void this.reindex(src.id)
    }
  }

  async add(input: { path: string; name?: string }): Promise<KnowledgeSourceStatus> {
    const path = input.path.trim()
    const existing = this.config().sources.find((s) => caseKey(s.path) === caseKey(path)) // Linux: Gross/Klein zaehlt
    if (existing) return this.toStatus(existing)
    const src: KnowledgeSource = {
      id: randomBytes(4).toString('hex'),
      name: (input.name ?? '').trim() || basename(path) || path,
      path,
      enabled: true,
      exts: []
    }
    this.saveSources([...this.config().sources, src])
    this.state.set(src.id, { files: 0, chunks: 0, indexedAt: null })
    this.notify()
    void this.reindex(src.id)
    return this.toStatus(src)
  }

  async remove(id: string): Promise<void> {
    const sources = this.config().sources
    if (!sources.some((s) => s.id === id)) return
    this.saveSources(sources.filter((s) => s.id !== id))
    this.state.delete(id)
    try {
      await this.provider().remove(id)
    } catch {
      /* Index-Datei fehlt schon */
    }
    this.notify()
  }

  update(input: { id: string; enabled?: boolean; name?: string; exts?: string[] }): KnowledgeSourceStatus {
    const sources = this.config().sources
    const idx = sources.findIndex((s) => s.id === input.id)
    if (idx < 0) throw new Error('Wissensquelle nicht gefunden')
    const old = sources[idx]
    const next: KnowledgeSource = {
      ...old,
      enabled: input.enabled ?? old.enabled,
      name: input.name !== undefined && input.name.trim() ? input.name.trim() : old.name,
      exts: input.exts !== undefined ? input.exts.map((e) => e.trim().toLowerCase()).filter(Boolean).map((e) => (e.startsWith('.') ? e : '.' + e)) : old.exts
    }
    const list = [...sources]
    list[idx] = next
    this.saveSources(list)
    this.notify()
    // Andere Endungen = anderer Index
    if (input.exts !== undefined && JSON.stringify(input.exts) !== JSON.stringify(old.exts)) void this.reindex(next.id)
    return this.toStatus(next)
  }

  /** Suche ueber aktive Quellen (oder eine bestimmte, per ID oder Name). Standard-Limit aus den Einstellungen. */
  async search(query: string, limit?: number, sourceRef?: string): Promise<KnowledgeHit[]> {
    const cfg = this.config()
    let sources = cfg.sources.filter((s) => s.enabled)
    if (sourceRef) {
      const q = sourceRef.trim().toLowerCase()
      sources = sources.filter((s) => s.id.toLowerCase() === q || s.name.toLowerCase() === q)
    }
    if (!sources.length || !query.trim()) return []
    const max = limit && limit > 0 ? Math.min(20, Math.floor(limit)) : cfg.maxResults
    return this.provider().search(query, sources, max)
  }

  /** Aktive Quellen fuer Systemprompt/Tool. */
  listActive(): KnowledgeSourceStatus[] {
    return this.list().filter((s) => s.enabled)
  }

  autoSearch(): boolean {
    return this.config().autoSearch
  }

  autoSearchStrict(): boolean {
    return this.config().autoSearchStrict !== false
  }
}

export const knowledgeManager = new KnowledgeManager({
  loadSettings,
  saveSettings: (s) => saveSettings(s),
  indexDir: () => join(dataDir(), 'knowledge'),
  onChanged: (list) => broadcast(IPC.KNOWLEDGE_CHANGED, list)
})

/** KnowledgeApi fuer den Agenten (runs.ts). autoSearch spiegelt die Einstellung (siehe core/knowledge/index.ts). */
export const knowledgeApi: KnowledgeApi = {
  search: (query, limit, sourceId) => knowledgeManager.search(query, limit, sourceId),
  listSources: () => knowledgeManager.listActive(),
  // Welle 10: save_page/crawl_site/github_fetch_repo registrieren ihren Zielordner; gleicher Pfad = vorhandene Quelle (neu indizieren)
  addSource: async (input) => {
    const existing = knowledgeManager.list().find((x) => samePath(x.path, input.path)) // Windows: Gross/Klein egal, Linux exakt
    if (existing) {
      const [r] = await knowledgeManager.reindexAll(existing.id)
      return r ?? existing
    }
    return knowledgeManager.add({ path: input.path, name: input.name })
  },
  get autoSearch(): boolean {
    return knowledgeManager.autoSearch()
  },
  get autoSearchStrict(): boolean {
    return knowledgeManager.autoSearchStrict()
  }
}

/** Von main/ipc.ts aufgerufen: KNOWLEDGE_* Handler registrieren und fehlende Indizes im Hintergrund aufbauen. */
export function registerKnowledgeIpc(): void {
  ipcMain.handle(IPC.KNOWLEDGE_LIST, async () => {
    await knowledgeManager.loadStates()
    return knowledgeManager.list()
  })
  ipcMain.handle(IPC.KNOWLEDGE_ADD, async (e, o: unknown) => {
    const input = z.object({ path: z.string().optional(), name: z.string().optional() }).parse(o ?? {})
    let path = input.path?.trim()
    if (!path) {
      const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
      const r = win
        ? await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Wissensquelle wählen (Ordner mit Doku oder SDK-Headern)' })
        : await dialog.showOpenDialog({ properties: ['openDirectory'], title: 'Wissensquelle wählen (Ordner mit Doku oder SDK-Headern)' })
      if (r.canceled || !r.filePaths[0]) return null
      path = r.filePaths[0]
    }
    return knowledgeManager.add({ path, name: input.name })
  })
  ipcMain.handle(IPC.KNOWLEDGE_REMOVE, (_e, id: unknown) => knowledgeManager.remove(z.string().min(1).parse(id)))
  ipcMain.handle(IPC.KNOWLEDGE_UPDATE, (_e, o: unknown) =>
    knowledgeManager.update(
      z.object({ id: z.string().min(1), enabled: z.boolean().optional(), name: z.string().optional(), exts: z.array(z.string()).optional() }).parse(o)
    )
  )
  ipcMain.handle(IPC.KNOWLEDGE_REINDEX, (_e, id: unknown) => knowledgeManager.reindexAll(z.string().min(1).optional().parse(id ?? undefined)))
  ipcMain.handle(IPC.KNOWLEDGE_SEARCH, (_e, o: unknown) => {
    const { query, limit, sourceId } = z.object({ query: z.string().min(1), limit: z.number().int().positive().optional(), sourceId: z.string().optional() }).parse(o)
    return knowledgeManager.search(query, limit, sourceId)
  })
  // Indizes fuer Quellen ohne Index im Hintergrund aufbauen (nicht blockierend, Fehler landen im Status).
  void knowledgeManager.indexMissing().catch(() => undefined)
}
