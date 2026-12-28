// Welle 11 (Agent MAIN-B): Lernen aus Dateien im Main-Prozess - Lernordner-Index (<dataDir>/learned-files.json),
// Warteschlange (immer nur ein Lernvorgang), IPC MEMORY_LEARN_* und verzoegerter Lernordner-Lauf beim Start.
// Der Lernkern (learnFromFile) liegt in core/memory/learn-files.ts. Nie ein zweiter Modellserver: ensureModelServer aus runs.ts.
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import { LEARN_FILE_EXTS, type LearnFileOptions, type LearnFileResult, type LearnedFilesIndex, type LearnProgress } from '../core/types'
import { learnFromFile } from '../core/memory/learn-files'
import { samePath } from '../core/platform'
import { fetchPage } from '../core/tools/web_fetch'
import { broadcast, memoryStore } from './services'
import { dataDir, loadSettings, writeJsonAtomic } from './settings'
import { currentPathRules } from './datadir'
import { mapRecordKeys } from '../core/paths/map'
import { knowledgeManager } from './knowledge'
import { currentModelId, ensureModelServer, gpuSlot, isRunBusy, rewarmActiveSession, setQueueLearn, sideWorkActive, userIdle } from './runs'
import { engineInfoFor, slotAction } from '../core/llm/engine'
import { slotOwnerTag } from '../core/llm/kvcache'
import { slotKey } from '../core/llm/openai-client'
import { cleanupSlotFile, withSavedSlot } from './pruefer'
import { runPreemptible } from './gpu-slot'
import { resolveModelId } from './models'

// ---------------------------------------------------------------------------
// Reine Hilfen (testbar ohne Electron)
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git'])
const learnSlotSaveDisabled = new Set<string>()

export function isLearnable(path: string): boolean {
  return (LEARN_FILE_EXTS as readonly string[]).includes(extname(path).toLowerCase())
}

/** SHA-256 des Dateiinhalts (Aenderungserkennung im Lernordner). */
export function hashFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** Lernbare Dateien im Ordner und eine Ebene Unterordner (ohne node_modules/.git/versteckte Ordner), sortiert. */
export function listLearnable(dir: string): string[] {
  const out: string[] = []
  const scan = (d: string, depth: number): void => {
    let entries
    try {
      entries = readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(d, e.name)
      if (e.isDirectory()) {
        if (depth === 0 && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) scan(p, 1)
      } else if (e.isFile() && isLearnable(e.name)) out.push(p)
    }
  }
  scan(resolve(dir), 0)
  return out.sort()
}

export function readIndex(path: string): LearnedFilesIndex {
  try {
    if (!existsSync(path)) return { files: {} }
    const j = JSON.parse(readFileSync(path, 'utf8')) as LearnedFilesIndex
    return j && typeof j.files === 'object' && j.files ? { files: j.files } : { files: {} }
  } catch {
    return { files: {} }
  }
}

export function writeIndex(path: string, idx: LearnedFilesIndex): void {
  writeJsonAtomic(path, idx)
}

/** Ohne force nur neue oder geaenderte Dateien (Hash weicht vom Index ab). */
export function filesToLearn(files: string[], idx: LearnedFilesIndex, force: boolean): string[] {
  if (force) return files
  return files.filter((f) => {
    try {
      return idx.files[f]?.hash !== hashFile(f)
    } catch {
      return false
    }
  })
}

/** Einfache Warteschlange: Aufgaben laufen strikt nacheinander, ein Fehler blockiert die naechste nicht. */
export function createSerialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

// ---------------------------------------------------------------------------
// Lernvorgang
// ---------------------------------------------------------------------------

export const learnedIndexPath = (): string => join(dataDir(), 'learned-files.json')
const enqueue = createSerialQueue()

export function learnedFiles(): LearnedFilesIndex {
  return localIndex(learnedIndexPath())
}

/** Index mit Dateipfaden im Stil dieses Systems (Dual-Boot: Pfad-Zuordnung), sonst unveraendert. */
function localIndex(path: string): LearnedFilesIndex {
  const idx = readIndex(path)
  return { files: mapRecordKeys(idx.files, currentPathRules(), process.platform) }
}

function sendProgress(p: LearnProgress): void {
  broadcast(IPC.MEMORY_LEARN_PROGRESS, p)
}

/** Lernt die Dateien nacheinander (in der Warteschlange). Fehler je Datei landen in result.error. */
export function learnPaths(paths: string[], options: LearnFileOptions = {}, progress: (p: LearnProgress) => void = sendProgress): Promise<LearnFileResult[]> {
  return enqueue(async () => {
    const settings = loadSettings()
    const files = paths.map((p) => resolve(p))
    const results: LearnFileResult[] = []
    if (!files.length) return results
    const srv = await ensureModelServer((message) => progress({ file: files[0]!, fileIndex: 1, fileCount: files.length, chunk: 0, chunks: 0, phase: 'lesen', message }))
    if (!srv.ok) {
      const error = `Modellserver nicht erreichbar: ${srv.error}`
      progress({ file: files[0]!, fileIndex: 1, fileCount: files.length, chunk: 0, chunks: 0, phase: 'fehler', message: error })
      return files.map((file) => emptyResult(file, error))
    }
    const opts: LearnFileOptions = {
      followUrls: settings.memory.followUrls,
      maxUrls: settings.memory.maxUrlsPerFile,
      ...options
    }
    // Welle 15 Punkt 8: Modell-ID, die der Server kennt (Rueckfall auf das vorhandene Modell, sonst scheitert jede Datei)
    // Welle 32 Punkt 3: Modell des aktuellen Chats (nicht die Einstellung) - sonst tauscht llama-swap fuers Lernen das Modell
    const model = { ...settings.model, model: (await resolveModelId({ model: settings.model, configPath: settings.server?.configPath ?? '' }, currentModelId(settings.model.model))).id }
    const indexPath = learnedIndexPath()
    const runFiles = async (): Promise<void> => {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]!
        let r: LearnFileResult
        try {
          // Welle 13b: GPU-Slot je Datei - ein Auftrag wartet hoechstens bis zum Ende dieser Datei, Lernen wartet auf laufende Auftraege
          // Welle 30 Punkt 2: ein startender Auftrag bricht das Lernen sofort ab; die Datei wird danach nachgeholt (neu gestartet)
          r = await runPreemptible(gpuSlot, 'Lernen', (signal) => learnFromFile(memoryStore, model, file, opts, progress, fetchPage, signal, { fileIndex: i + 1, fileCount: files.length }), undefined, {
            onPause: () => progress({ file, fileIndex: i + 1, fileCount: files.length, chunk: 0, chunks: 0, phase: 'lesen', message: 'Pausiert – ein Auftrag hat Vorrang. Lernen wird danach nachgeholt …' })
          })
        } catch (e) {
          r = emptyResult(file, (e as Error).message)
        }
        results.push(r)
        if (!r.error) {
          try {
            const idx = localIndex(indexPath)
            idx.files[file] = { hash: hashFile(file), learnedAt: Date.now(), points: r.points.length }
            writeIndex(indexPath, idx)
          } catch (e) {
            console.log(`[lernen] Index nicht geschrieben: ${(e as Error).message}`)
          }
        }
      }
    }
    const sk = model.baseUrl ? slotKey(model) : ''
    const engine = sk ? engineInfoFor(sk) : undefined
    const slotTag = sk ? slotOwnerTag(sk) : undefined // Welle 72: Verlauf auf dem Platz (auch nach Kritiker/Lernen)
    const activeSid = slotTag?.startsWith('main:') ? slotTag.slice(5) : undefined
    if (activeSid && engine?.slotSavePath) {
      // Welle 35: mit --slot-save-path den Hauptchat-Slot vor dem Datei-Lernen auf Platte sichern und danach zurueckholen
      await withSavedSlot(activeSid, {
        engine: () => engine,
        save: (f) => slotAction(model, 'save', f),
        restore: (f) => slotAction(model, 'restore', f),
        hold: (fn) => gpuSlot.run('Lernen', fn),
        warm: () => rewarmActiveSession(),
        cleanup: (f) => cleanupSlotFile(engine.slotSavePath, f),
        disabled: learnSlotSaveDisabled,
        busy: isRunBusy
      }, runFiles)
    } else {
      await runFiles()
      // KV-Cache: Lernen aus Datei hat den einzigen Cache-Platz mit eigenem Prompt belegt -> aktive Unterhaltung nachwaermen
      void rewarmActiveSession()
    }
    progress({ file: files[files.length - 1]!, fileIndex: files.length, fileCount: files.length, chunk: 0, chunks: 0, phase: 'fertig' })
    return results
  })
}

// ---------------------------------------------------------------------------
// Welle 72: learn_from_file mitten im Lauf merkt nur vor. Jeder Abschnitt ist ein fremder Prompt - im Lauf hiess das: bis zu 24 fremde
// Aufrufe je Datei auf dem einzigen Cache-Platz, danach las der Auftrag den ganzen Chat neu ein. Gelernt wird nach dem Lauf, wenn der
// Benutzer weg ist. Die Liste liegt im Datenordner (nur Pfade und Optionen) und ueberlebt das Beenden von Forge.
// ---------------------------------------------------------------------------
interface LearnJob { files: string[]; options: LearnFileOptions }
const learnQueuePath = (): string => join(dataDir(), 'lern-warteschlange.json')
let learnQueueBusy = false

export function readLearnQueue(path = learnQueuePath()): LearnJob[] {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { jobs?: unknown }
    return (Array.isArray(j.jobs) ? j.jobs : []).filter((x): x is LearnJob => !!x && Array.isArray((x as LearnJob).files) && (x as LearnJob).files.every((f) => typeof f === 'string'))
  } catch {
    return []
  }
}

/** Dateien vormerken (dieselbe Datei nur einmal). Rueckgabe: so viele Dateien warten jetzt. */
export function queueLearnPaths(files: string[], options: LearnFileOptions = {}): number {
  const jobs = readLearnQueue()
  const known = new Set(jobs.flatMap((j) => j.files))
  const add = files.map((f) => resolve(f)).filter((f) => !known.has(f))
  if (add.length) {
    jobs.push({ files: add, options })
    try { writeJsonAtomic(learnQueuePath(), { jobs }) } catch (e) { console.log(`[lernen] Warteschlange nicht gespeichert: ${(e as Error).message}`) }
  }
  void drainLearnQueue()
  return jobs.reduce((n, j) => n + j.files.length, 0)
}

/** Vorgemerkte Dateien lernen: eine nach der anderen, jede erst wenn der Benutzer weg ist und sonst nichts rechnet. */
export async function drainLearnQueue(learn: (files: string[], o: LearnFileOptions) => Promise<unknown> = learnPaths): Promise<void> {
  if (learnQueueBusy) return
  learnQueueBusy = true
  try {
    for (;;) {
      if (!readLearnQueue().length) return
      await userIdle.wait()
      if (sideWorkActive() || gpuSlot.holder() !== null) {
        await new Promise((r) => setTimeout(r, 1000))
        continue
      }
      const [job, ...tail] = readLearnQueue() // frisch: waehrend des Wartens kann etwas dazugekommen sein
      if (!job) return
      const [file, ...more] = job.files
      // erst austragen, dann lernen: eine Datei, an der das Lernen scheitert, blockiert die Liste nie (der Fehler steht im Ergebnis)
      writeJsonAtomic(learnQueuePath(), { jobs: more.length ? [{ ...job, files: more }, ...tail] : tail })
      if (file) await learn([file], job.options)
    }
  } catch (e) {
    console.log(`[lernen] Warteschlange: ${(e as Error).message}`)
  } finally {
    learnQueueBusy = false
  }
}

function emptyResult(file: string, error: string): LearnFileResult {
  return { file, chunks: 0, rules: 0, facts: 0, links: 0, urlsFollowed: 0, skippedDuplicates: 0, points: [], error }
}

/** Lernordner aus den Einstellungen lernen; ohne force nur neue/geaenderte Dateien. */
export async function learnDirNow(force: boolean): Promise<LearnFileResult[]> {
  const s = loadSettings().memory
  const dir = s.learnDir.trim()
  if (!dir) throw new Error('Kein Lernordner eingestellt (Einstellungen → Wissen & Werkzeuge → Lernen aus Dateien).')
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`Lernordner nicht gefunden: ${dir}`)
  if (s.registerAsKnowledge) {
    if (!knowledgeManager.list().some((k) => samePath(resolve(k.path), resolve(dir)))) {
      await knowledgeManager.add({ path: dir, name: basename(resolve(dir)) || 'Lernordner' }).catch((e: Error) => console.log(`[lernen] Wissensquelle: ${e.message}`))
    }
  }
  const todo = filesToLearn(listLearnable(dir), learnedFiles(), force)
  if (!todo.length) return []
  return learnPaths(todo)
}

/** Beim Start: nach 15 s Lernordner lernen; laeuft ein Auftrag, alle 60 s erneut pruefen (max 10 Versuche). */
export function scheduleLearnOnStart(o: { firstDelayMs?: number; retryMs?: number; maxTries?: number } = {}): void {
  if (readLearnQueue().length) void drainLearnQueue() // Welle 72: beim letzten Mal vorgemerkt und nicht mehr gelernt
  const s = loadSettings().memory
  if (!s.learnOnStart || !s.learnDir.trim()) return
  let tries = 0
  const attempt = (): void => {
    if (isRunBusy()) {
      if (++tries < (o.maxTries ?? 10)) setTimeout(attempt, o.retryMs ?? 60_000)
      return
    }
    learnDirNow(false)
      .then((r) => r.length && console.log(`[lernen] Lernordner: ${r.length} Datei(en) gelernt`))
      .catch((e: Error) => console.log(`[lernen] Lernordner: ${e.message}`))
  }
  setTimeout(attempt, o.firstDelayMs ?? 15_000)
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

const OptionsSchema = z
  .object({
    mode: z.enum(['beides', 'regeln', 'fakten']).optional(),
    followUrls: z.boolean().optional(),
    maxUrls: z.number().int().min(0).max(50).optional(),
    maxPoints: z.number().int().min(1).optional(),
    project: z.string().nullable().optional()
  })
  .optional()

export function registerLearnIpc(): void {
  setQueueLearn((files, o) => queueLearnPaths(files, o)) // Welle 72: learn_from_file im Lauf merkt hier nur vor
  ipcMain.handle(IPC.MEMORY_LEARN_FILES, async (e, input: unknown) => {
    const { paths, options } = z.object({ paths: z.array(z.string().min(1)).optional(), options: OptionsSchema }).parse(input ?? {})
    let list = paths
    if (!list?.length) {
      const win = BrowserWindow.fromWebContents(e.sender)
      const dlgOpts = {
        title: 'Dateien zum Lernen auswählen',
        properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
        filters: [{ name: 'Textdateien', extensions: LEARN_FILE_EXTS.map((x) => x.slice(1)) }]
      }
      const r = win ? await dialog.showOpenDialog(win, dlgOpts) : await dialog.showOpenDialog(dlgOpts)
      if (r.canceled) return []
      list = r.filePaths
    }
    return learnPaths(list, options ?? {})
  })
  ipcMain.handle(IPC.MEMORY_LEARN_DIR, (_e, input: unknown) => {
    const { force } = z.object({ force: z.boolean().optional() }).parse(input ?? {})
    return learnDirNow(force === true)
  })
  ipcMain.handle(IPC.MEMORY_LEARNED_FILES, () => learnedFiles())
}
