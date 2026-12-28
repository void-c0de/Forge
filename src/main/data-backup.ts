// Welle 18 C Punkt 12: Datensicherung - Export als eine .zip (Chats, Wissen, Einstellungen OHNE Token, Vorlagen, Freigaben),
// Import mit Vorschau (Zusammenfuehren oder Ersetzen) und automatische Sicherung (woechentlich, hoechstens BACKUP_AUTO_KEEP Staende).
// Die Dateien liest und schreibt nur der Main-Prozess (nie ein Agent, Regel 5a). Bewusst OHNE Electron (mit Temp-Ordnern testbar);
// Dialoge, Zeitplan und Neustart stecken in robust-wire.ts.
//
// Inhalt der Sicherung (relativ zum Datenordner):
//   forge-sicherung.json   Beschreibung (Format, Version, Zeitpunkt, Herkunft, Zaehlungen)
//   sessions/  memory/  skills/  attachments/ (Welle 31: Bilder)  vorschau/ (Welle 74: Zeitleiste)  projects.json  projekt-ordner.json  learned-files.json  FORGE.md          Chats und Wissen
//   settings.json          Einstellungen - ohne Fernzugriffs-Token, API-Schluessel und GitHub-Token (Update-Token liegt nie hier)
//   templates.json         Vorlagen
//   hook-approvals.json  verify-prompts.json  (+ agent.commandRules in settings.json)   Freigaben und Entscheidungen
// Nicht enthalten: Suchindex der Wissensquellen (wird neu aufgebaut), Arbeitsordner, Sicherungen der Laeufe, Logs, Sperre, Zeiger.
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  BACKUP_AUTO_INTERVAL_MS, BACKUP_AUTO_KEEP, BACKUP_FORMAT, BACKUP_MANIFEST,
  type BackupCounts, type BackupExportResult, type BackupFileInfo, type BackupImportMode, type BackupImportResult, type BackupManifest, type BackupPreview
} from '../core/types'
import { renameOverSync, tmpName, writeFileAtomicSync } from '../core/fs-atomic'
import { ZipReader, ZipWriter, safeZipName, type ZipEntry } from './zip'
import { isInside } from './datadir'
import { mergeLocalInto } from './datamerge'

export const BACKUP_VERSION = 1
/** Einzelne Dateien der Sicherung. */
export const BACKUP_FILES = ['settings.json', 'projects.json', 'projekt-ordner.json', 'learned-files.json', 'templates.json', 'hook-approvals.json', 'verify-prompts.json', 'pruefbefehle.json', 'FORGE.md'] as const
/** Ordner der Sicherung (rekursiv, nur normale Dateien, keine Links). */
// Welle 31: attachments = Bilder der Chats (<sha256>.<ext>)
// Welle 74: vorschau = Zeitleiste der Vorschau je Chat (fruehere Inhalte, Bilder von damals); die Kopien in vorschau-vorher/ gehoeren nicht dazu
export const BACKUP_DIRS = ['sessions', 'memory', 'skills', 'attachments', 'vorschau'] as const
/** Dateinamen der Sicherungen im Ordner datensicherung/. */
export const BACKUP_NAME_RE = /^forge-sicherung-(auto|vor-import)-(\d{8})-(\d{6})\.zip$/
const MAX_DEPTH = 12

const stamp = (d: Date): string => {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Dateiname einer automatischen bzw. Sicherheits-Sicherung. */
export function backupFileName(kind: BackupFileInfo['kind'], now: Date = new Date()): string {
  return `forge-sicherung-${kind}-${stamp(now)}.zip`
}

/** Vorschlag fuer den Export-Dialog. */
export function exportFileName(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `forge-sicherung-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.zip`
}

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

/**
 * Geheimnisse aus settings.json entfernen: Fernzugriffs-Token, API-Schluessel des Modell-Servers, GitHub-Token der Web-Werkzeuge.
 * (Der Update-Token liegt nie in settings.json, sondern verschluesselt in update-token.json - der ist nie Teil der Sicherung.)
 */
export function stripSecrets(raw: unknown): Raw {
  const s = structuredClone(obj(raw))
  if (s['remote'] && typeof s['remote'] === 'object') delete (s['remote'] as Raw)['token']
  if (s['model'] && typeof s['model'] === 'object') delete (s['model'] as Raw)['apiKey']
  if (s['web'] && typeof s['web'] === 'object') delete (s['web'] as Raw)['githubToken']
  return s
}

/** Anzahl Vorlagen in templates.json (Liste oder { templates: [...] }). */
function templateList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  const t = obj(v)['templates']
  return Array.isArray(t) ? t : []
}

const emptyCounts = (): BackupCounts => ({ sessions: 0, projects: 0, memory: 0, learnedFiles: 0, skills: 0, templates: 0, commandRules: 0, hookApprovals: 0, settings: false, globalRules: false })

/** Zaehlungen aus Dateinamen und den kleinen Verwaltungsdateien (keine Chat-Inhalte). get(rel) = Inhalt oder null. */
function countsFrom(names: readonly string[], get: (rel: string) => unknown): BackupCounts {
  const c = emptyCounts()
  const skillDirs = new Set<string>()
  for (const n of names) {
    if (/^sessions\/[^/]+\.json$/i.test(n)) c.sessions++
    else if (/^memory\/[^/]+\.md$/i.test(n)) c.memory++
    else if (/^skills\/[^/]+\/SKILL\.md$/i.test(n)) skillDirs.add(n.split('/')[1].toLowerCase())
  }
  c.skills = skillDirs.size
  c.globalRules = names.includes('FORGE.md')
  c.settings = names.includes('settings.json')
  const projects = names.includes('projects.json') ? get('projects.json') : null
  c.projects = Array.isArray(projects) ? projects.filter((x) => typeof x === 'string').length : 0
  const learned = names.includes('learned-files.json') ? obj(get('learned-files.json'))['files'] : null
  c.learnedFiles = learned && typeof learned === 'object' ? Object.keys(learned).length : 0
  c.templates = names.includes('templates.json') ? templateList(get('templates.json')).length : 0
  const hooks = names.includes('hook-approvals.json') ? get('hook-approvals.json') : null
  c.hookApprovals = Array.isArray(hooks) ? hooks.length : 0
  const rules = c.settings ? obj(obj(get('settings.json'))['agent'])['commandRules'] : null
  c.commandRules = Array.isArray(rules) ? rules.length : 0
  return c
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export interface BackupSource { rel: string; abs: string; mtime: Date }

/** Dateien der Sicherung sammeln (normale Dateien, keine Links, keine .tmp-Reste, nur sichere Namen). */
export function collectBackupFiles(dataDir: string, skipped: string[] = []): BackupSource[] {
  const out: BackupSource[] = []
  const take = (abs: string, rel: string, depth: number): void => {
    let st
    try {
      st = lstatSync(abs)
    } catch {
      return
    }
    if (st.isSymbolicLink()) return
    if (st.isDirectory()) {
      if (depth > MAX_DEPTH) return
      let names: string[] = []
      try {
        names = readdirSync(abs)
      } catch {
        skipped.push(`${rel}/ (nicht lesbar)`)
        return
      }
      for (const n of names.sort()) take(join(abs, n), `${rel}/${n}`, depth + 1)
      return
    }
    if (!st.isFile() || /\.tmp$/i.test(rel)) return
    try {
      safeZipName(rel)
    } catch {
      skipped.push(`${rel} (Name unter Windows nicht erlaubt)`)
      return
    }
    out.push({ rel, abs, mtime: st.mtime })
  }
  for (const f of BACKUP_FILES) take(join(dataDir, f), f, 0)
  for (const d of BACKUP_DIRS) if (d !== 'vorschau') take(join(dataDir, d), d, 0)
  zeitleisten(join(dataDir, 'vorschau'), (abs, rel) => take(abs, rel, 1), out, skipped)
  return out
}

/** Zeitleisten der Vorschau: die zuletzt benutzten zuerst, zusammen hoechstens so viel (sonst waechst jede woechentliche Sicherung mit jedem Build). */
export const ZEITLEISTEN_MAX_BYTES = 500 * 1024 * 1024
function zeitleisten(dir: string, take: (abs: string, rel: string) => void, out: BackupSource[], skipped: string[], max = ZEITLEISTEN_MAX_BYTES): void {
  let chats: { name: string; at: number }[] = []
  try { chats = readdirSync(dir).map((name) => { try { return { name, at: statSync(join(dir, name, 'verlauf.json')).mtimeMs } } catch { return { name, at: 0 } } }).sort((a, b) => b.at - a.at) } catch { return }
  let bytes = 0
  let ohne = 0
  for (const c of chats) {
    const von = out.length
    take(join(dir, c.name), `vorschau/${c.name}`)
    const n = out.slice(von).reduce((a, f) => { try { return a + statSync(f.abs).size } catch { return a } }, 0)
    if (bytes && bytes + n > max) { out.length = von; ohne++ } else bytes += n
  }
  if (ohne) skipped.push(`Zeitleiste der Vorschau von ${ohne} älteren ${ohne === 1 ? 'Chat' : 'Chats'} (zusammen über ${Math.round(max / 1024 / 1024)} MB)`)
}

export interface ExportOptions {
  dataDir: string
  out: string
  app: { version: string; build: number; hotfix?: number; commit: string }
  platform: string
  host: string
  auto?: boolean
  now?: Date
}

/** Sicherung schreiben (erst .tmp, dann umbenennen - eine halbe Datei bleibt nie liegen). Wirft mit deutscher Meldung. */
export function exportBackup(o: ExportOptions): BackupExportResult {
  const g = schritte(o)
  for (;;) { const r = g.next(); if (r.done) return r.value }
}
/** Dasselbe in kleinen Stuecken: Dazwischen kommt der Hauptprozess zum Zug (die Zeitleisten koennen groß sein). */
export async function exportBackupRuhig(o: ExportOptions): Promise<BackupExportResult> {
  const g = schritte(o)
  try {
    for (let t = Date.now(); ;) {
      const r = g.next()
      if (r.done) return r.value
      if (Date.now() - t > 12) { await new Promise((ok) => setImmediate(ok)); t = Date.now() }
    }
  } catch (e) { g.return?.(undefined as never); throw e }
}
function* schritte(o: ExportOptions): Generator<void, BackupExportResult> {
  const now = o.now ?? new Date()
  const skipped: string[] = []
  const files = collectBackupFiles(o.dataDir, skipped)
  // settings.json nur geschwaerzt; nicht lesbar -> weglassen (nie roh, sie koennte Token enthalten)
  const contents = new Map<string, Buffer>()
  const settingsFile = files.find((f) => f.rel === 'settings.json')
  if (settingsFile) {
    const parsed = readJson(settingsFile.abs)
    if (parsed && typeof parsed === 'object') contents.set('settings.json', Buffer.from(JSON.stringify(stripSecrets(parsed), null, 2) + '\n', 'utf8'))
    else skipped.push('settings.json (nicht lesbar – ohne Einstellungen gesichert)')
  }
  const list = files.filter((f) => f.rel !== 'settings.json' || contents.has('settings.json'))
  const small = (rel: string): unknown => {
    if (contents.has(rel)) return JSON.parse(contents.get(rel)!.toString('utf8'))
    const f = list.find((x) => x.rel === rel)
    return f ? readJson(f.abs) : null
  }
  const counts = countsFrom(list.map((f) => f.rel), small)
  const manifest: BackupManifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now.getTime(), app: o.app, platform: o.platform, host: o.host, auto: !!o.auto, counts }
  mkdirSync(resolve(o.out, '..'), { recursive: true })
  const tmp = tmpName(o.out)
  const w = new ZipWriter(tmp)
  try {
    w.add(BACKUP_MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'), now)
    for (const f of list) {
      let data: Buffer
      try {
        data = contents.get(f.rel) ?? readFileSync(f.abs)
      } catch (e) {
        skipped.push(`${f.rel} (${(e as Error).message})`)
        continue
      }
      w.add(f.rel, data, f.mtime)
      yield
    }
    const size = w.finish()
    renameOverSync(tmp, o.out)
    const parts = [`${counts.sessions} ${counts.sessions === 1 ? 'Chat' : 'Chats'}`, `${counts.memory} ${counts.memory === 1 ? 'Wissenspunkt' : 'Wissenspunkte'}`, counts.templates ? `${counts.templates} Vorlage(n)` : '', counts.commandRules + counts.hookApprovals ? `${counts.commandRules + counts.hookApprovals} Freigabe(n)` : '']
    const message = `Gesichert: ${parts.filter(Boolean).join(', ')}${counts.settings ? ', Einstellungen (ohne Token)' : ''}.${skipped.length ? ` Übersprungen: ${skipped.slice(0, 5).join('; ')}${skipped.length > 5 ? ' …' : ''}` : ''}`
    return { file: o.out, size, counts, message }
  } catch (e) {
    w.abort()
    throw e
  }
}

// ---------------------------------------------------------------------------
// Pruefen / Vorschau
// ---------------------------------------------------------------------------

/** Eintrag gehoert zur Sicherung? Oberste Dateien nur aus BACKUP_FILES, alles andere nur unterhalb von BACKUP_DIRS. */
function known(name: string): boolean {
  const [top, ...rest] = name.split('/')
  if (!rest.length) return (BACKUP_FILES as readonly string[]).includes(top)
  return (BACKUP_DIRS as readonly string[]).includes(top)
}

interface OpenedBackup { zip: ZipReader; manifest: BackupManifest; files: ZipEntry[]; ignored: number }

/** Archiv oeffnen und als Forge-Sicherung pruefen (alle Namen sicher, Beschreibung vorhanden). Aufrufer schliesst. */
function openBackup(file: string): OpenedBackup {
  const zip = ZipReader.open(file)
  try {
    const m = zip.entries.find((e) => e.name === BACKUP_MANIFEST)
    if (!m) throw new Error('Das ist keine Forge-Datensicherung (forge-sicherung.json fehlt).')
    let manifest: BackupManifest
    try {
      manifest = JSON.parse(zip.read(m).toString('utf8')) as BackupManifest
    } catch {
      throw new Error('Die Beschreibung der Sicherung (forge-sicherung.json) ist beschädigt.')
    }
    if (!manifest || manifest.format !== BACKUP_FORMAT || typeof manifest.version !== 'number') throw new Error('Das ist keine Forge-Datensicherung (unbekanntes Format).')
    if (manifest.version > BACKUP_VERSION) throw new Error('Diese Sicherung stammt von einer neueren Forge-Version – bitte zuerst Forge aktualisieren.')
    const files = zip.entries.filter((e) => !e.dir && e.name !== BACKUP_MANIFEST && known(e.name))
    const ignored = zip.entries.filter((e) => !e.dir && e.name !== BACKUP_MANIFEST && !known(e.name)).length
    return { zip, manifest, files, ignored }
  } catch (e) {
    zip.close()
    throw e
  }
}

function localSessionNames(dataDir: string): Set<string> {
  try {
    return new Set(readdirSync(join(dataDir, 'sessions')).filter((f) => /\.json$/i.test(f)).map((f) => f.toLowerCase()))
  } catch {
    return new Set()
  }
}

/** JSON-Inhalt eines kleinen Eintrags (Verwaltungsdateien), sonst null. */
function smallJson(b: OpenedBackup, rel: string): unknown {
  const e = b.files.find((x) => x.name === rel)
  if (!e || e.size > 64 * 1024 * 1024) return null
  try {
    return JSON.parse(b.zip.read(e).toString('utf8')) as unknown
  } catch {
    return null
  }
}

/** Vorschau vor dem Import: Herkunft, Zaehlungen aus dem tatsaechlichen Inhalt, schon vorhandene Chats. */
export function previewBackup(file: string, dataDir: string): BackupPreview {
  const b = openBackup(file)
  try {
    const names = b.files.map((e) => e.name)
    const counts = countsFrom(names, (rel) => smallJson(b, rel))
    const local = localSessionNames(dataDir)
    const sameSessions = names.filter((n) => /^sessions\/[^/]+\.json$/i.test(n) && local.has(n.slice('sessions/'.length).toLowerCase())).length
    const warnings: string[] = []
    if (b.ignored) warnings.push(`${b.ignored} unbekannte Einträge werden ignoriert.`)
    if (counts.settings && !obj(smallJson(b, 'settings.json'))['model']) warnings.push('Die Einstellungen in der Sicherung sind unvollständig.')
    if (b.manifest.platform && b.manifest.platform !== process.platform) warnings.push(`Die Sicherung stammt von ${b.manifest.platform === 'win32' ? 'Windows' : b.manifest.platform === 'linux' ? 'Linux' : b.manifest.platform} – Programmpfade und Projektordner können hier anders sein.`)
    let size = 0
    try { size = statSync(file).size } catch { /* egal */ }
    return { file, name: file.split(/[\\/]/).pop() ?? file, size, manifest: b.manifest, counts, localSessions: local.size, sameSessions, warnings }
  } finally {
    b.zip.close()
  }
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface ImportOptions {
  file: string
  dataDir: string
  mode: BackupImportMode
  /** Bisherigen Stand sichern, bevor etwas geaendert wird (Pfad der Sicherung oder null). Wirft = Import abbrechen. */
  safetyBackup?: () => string | null
  /** Ordner fuer das Zwischenentpacken (Standard: Temp-Ordner des Systems). */
  tmpDir?: string
  now?: Date
}

/** Alle bekannten Eintraege in den Zwischenordner entpacken (jeder Zielpfad wird nochmals gegen den Ordner geprueft). */
function extractTo(b: OpenedBackup, stage: string): void {
  const root = resolve(stage)
  for (const e of b.files) {
    const target = resolve(root, ...e.name.split('/'))
    if (!isInside(target, root) || target === root) throw new Error(`Unsicherer Pfad im Archiv („${e.name}“) – Import abgebrochen.`)
    const data = b.zip.read(e)
    mkdirSync(resolve(target, '..'), { recursive: true })
    writeFileSync(target, data, { flag: 'wx' })
  }
}

function writeJsonAtomic(path: string, data: unknown): void {
  writeFileAtomicSync(path, JSON.stringify(data, null, 2) + '\n')
}

/** Ohne Token ist ein eingeschalteter Fernzugriff wirkungslos - lieber aus (die Kopplung macht der Benutzer neu). */
function remoteWithoutToken(s: Raw): Raw {
  const r = obj(s['remote'])
  if (r['enabled'] === true && !(typeof r['token'] === 'string' && r['token'])) s['remote'] = { ...r, enabled: false }
  return s
}

/** Liste zusammenfuehren: lokale zuerst, aus der Sicherung nur neue Schluessel. */
function unionBy<T>(local: readonly T[], incoming: readonly T[], key: (x: T) => string | null): { list: T[]; added: number } {
  const seen = new Set(local.map(key).filter((k): k is string => !!k))
  const add: T[] = []
  for (const x of incoming) {
    const k = key(x)
    if (!k || seen.has(k)) continue
    seen.add(k)
    add.push(x)
  }
  return { list: [...local, ...add], added: add.length }
}

const templateKey = (x: unknown): string | null => {
  const o = obj(x)
  const k = typeof o['id'] === 'string' && o['id'] ? `id:${o['id']}` : typeof o['name'] === 'string' && o['name'] ? `name:${(o['name'] as string).toLowerCase()}` : null
  return k ?? (x !== null && x !== undefined ? `json:${JSON.stringify(x)}` : null)
}

/** Zusammenfuehren: Vorlagen, Hook-Freigaben, Pruefbefehl-Entscheidungen, Befehlsfreigaben. Lokales gewinnt immer. */
function mergeExtras(stage: string, dataDir: string, backupSettings: Raw | null): number {
  let changed = 0
  // Vorlagen
  const tIn = readJson(join(stage, 'templates.json'))
  if (tIn !== null) {
    const tPath = join(dataDir, 'templates.json')
    const tLocal = readJson(tPath)
    if (tLocal === null) {
      copyFileSync(join(stage, 'templates.json'), tPath)
      changed++
    } else {
      const u = unionBy(templateList(tLocal), templateList(tIn), templateKey)
      if (u.added) {
        writeJsonAtomic(tPath, Array.isArray(tLocal) ? u.list : { ...obj(tLocal), templates: u.list })
        changed++
      }
    }
  }
  // Hook-Freigaben (Pruefsumme je Projekt)
  const hIn = readJson(join(stage, 'hook-approvals.json'))
  if (Array.isArray(hIn)) {
    const hPath = join(dataDir, 'hook-approvals.json')
    const hLocal = readJson(hPath)
    const u = unionBy(Array.isArray(hLocal) ? hLocal : [], hIn, (x) => { const o = obj(x); return typeof o['cwd'] === 'string' ? `${o['cwd']}\u0000${String(o['hash'] ?? '')}` : null })
    if (u.added) {
      writeJsonAtomic(hPath, u.list.slice(-300))
      changed++
    }
  }
  // Pruefbefehl-Karte ("Nie fragen" je Projekt)
  const vIn = obj(readJson(join(stage, 'verify-prompts.json')))
  if (Object.keys(vIn).length) {
    const vPath = join(dataDir, 'verify-prompts.json')
    const vLocal = obj(readJson(vPath))
    const add = Object.entries(vIn).filter(([k, v]) => !(k in vLocal) && (v === 'set' || v === 'never'))
    if (add.length) {
      writeJsonAtomic(vPath, { ...vLocal, ...Object.fromEntries(add) })
      changed++
    }
  }
  // Einstellungen: lokale bleiben; dazu kommen fehlende Befehlsfreigaben. Ohne lokale Einstellungen die der Sicherung.
  if (backupSettings) {
    const sPath = join(dataDir, 'settings.json')
    const sLocal = readJson(sPath)
    if (!sLocal || typeof sLocal !== 'object') {
      writeJsonAtomic(sPath, remoteWithoutToken(stripSecrets(backupSettings)))
      changed++
    } else {
      const la = obj((sLocal as Raw)['agent'])
      const rulesIn = obj(backupSettings['agent'])['commandRules']
      if (Array.isArray(rulesIn) && rulesIn.length) {
        const u = unionBy(Array.isArray(la['commandRules']) ? (la['commandRules'] as unknown[]) : [], rulesIn, (x) => { const o = obj(x); return typeof o['pattern'] === 'string' && o['pattern'] ? `${String(o['cwd'] ?? '')}\u0000${o['pattern']}` : null })
        if (u.added) {
          writeJsonAtomic(sPath, { ...(sLocal as Raw), agent: { ...la, commandRules: u.list.slice(0, 500) } })
          changed++
        }
      }
    }
  }
  return changed
}

/** Ersetzen: Einstellungen der Sicherung, aber Geheimnisse und geraeteeigene Teile (Fernzugriff, Datenordner-Zuordnung) von hier. */
function replaceSettings(dataDir: string, backupSettings: Raw): void {
  const sPath = join(dataDir, 'settings.json')
  const local = obj(readJson(sPath))
  const next = stripSecrets(backupSettings)
  if (Object.keys(local).length) {
    if (local['remote']) next['remote'] = local['remote']
    if (local['data']) next['data'] = local['data']
    const lm = obj(local['model'])
    if (typeof lm['apiKey'] === 'string') next['model'] = { ...obj(next['model']), apiKey: lm['apiKey'] }
    const lw = obj(local['web'])
    if (typeof lw['githubToken'] === 'string') next['web'] = { ...obj(next['web']), githubToken: lw['githubToken'] }
  }
  writeJsonAtomic(sPath, remoteWithoutToken(next))
}

/** Ordner austauschen: neu daneben aufbauen, alt wegbenennen, neu hineinbenennen, alt loeschen (bei Fehler zurueck). */
function swapDir(dataDir: string, name: string, from: string | null, tag: string): void {
  const dst = join(dataDir, name)
  const neu = join(dataDir, `.${name}.neu-${tag}`)
  const alt = join(dataDir, `.${name}.alt-${tag}`)
  rmSync(neu, { recursive: true, force: true })
  if (from && existsSync(from)) cpSync(from, neu, { recursive: true })
  else mkdirSync(neu, { recursive: true })
  let moved = false
  try {
    if (existsSync(dst)) {
      renameSync(dst, alt)
      moved = true
    }
    renameSync(neu, dst)
  } catch (e) {
    if (moved && !existsSync(dst)) {
      try { renameSync(alt, dst) } catch { /* bleibt als .alt liegen - die Sicherung vor dem Import hat alles */ }
    }
    rmSync(neu, { recursive: true, force: true })
    throw new Error(`„${name}“ konnte nicht ersetzt werden (${(e as Error).message}). Ist eine Datei darin noch geöffnet?`)
  }
  rmSync(alt, { recursive: true, force: true })
}

/** Welle 31: Bilddateien (<sha256>.<ext>) der Sicherung ergaenzen, vorhandene bleiben (der Name ist der Inhalt). */
function mergeAttachments(stage: string, dataDir: string): void {
  const src = join(stage, 'attachments')
  if (!existsSync(src)) return
  const dst = join(dataDir, 'attachments')
  mkdirSync(dst, { recursive: true })
  for (const f of readdirSync(src)) {
    if (!/^[0-9a-f]{64}\.(png|jpg|gif|webp)$/.test(f) || existsSync(join(dst, f))) continue
    try { copyFileSync(join(src, f), join(dst, f)) } catch { /* naechstes Mal */ }
  }
}

function countFiles(dir: string, re: RegExp): number {
  try {
    return readdirSync(dir).filter((f) => re.test(f)).length
  } catch {
    return 0
  }
}

/**
 * Sicherung einspielen. merge = Zusammenfuehren (nichts geht verloren: fehlende Chats/Skills kommen dazu, Wissenspunkte werden
 * zusammengefuehrt, Vorlagen/Freigaben vereinigt, lokale Einstellungen bleiben). replace = Ersetzen (Chats, Wissen, Vorlagen und
 * Freigaben genau wie in der Sicherung; Einstellungen aus der Sicherung, Token/Kopplung/Datenordner-Zuordnung bleiben von hier).
 * Vorher wird der bisherige Stand gesichert (safetyBackup). Wirft mit deutscher Meldung, ohne vorher etwas zu aendern.
 */
export function importBackup(o: ImportOptions): BackupImportResult {
  const b = openBackup(o.file)
  const stage = mkdtempSync(join(o.tmpDir ?? tmpdir(), 'forge-import-'))
  try {
    extractTo(b, stage)
    b.zip.close()
    // Einstellungen der Sicherung getrennt behandeln (nie Token uebernehmen, nie fremde Programmpfade unterschieben)
    const sFile = join(stage, 'settings.json')
    const parsed = existsSync(sFile) ? readJson(sFile) : null
    const backupSettings = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? stripSecrets(parsed) : null
    rmSync(sFile, { force: true })
    const safety = o.safetyBackup ? o.safetyBackup() : null
    const before = localSessionNames(o.dataDir)
    const stagedSessions = countFiles(join(stage, 'sessions'), /\.json$/i)
    if (o.mode === 'merge') {
      const r = mergeLocalInto(stage, o.dataDir, { ...(o.now ? { now: o.now } : {}) })
      const extras = mergeExtras(stage, o.dataDir, backupSettings)
      mergeAttachments(stage, o.dataDir) // Welle 31: Bilder der Chats (fehlende ergaenzen; gleicher Name = gleicher Inhalt)
      const after = localSessionNames(o.dataDir)
      const sessions = [...after].filter((n) => !before.has(n)).length
      const memory = r.memoryAdded + r.memoryUpdated
      const parts = [
        `${sessions} ${sessions === 1 ? 'Chat' : 'Chats'} hinzugefügt${stagedSessions - sessions > 0 ? ` (${stagedSessions - sessions} gab es schon – unverändert)` : ''}`,
        `${r.memoryAdded} Wissenspunkt(e) neu, ${r.memoryUpdated} aktualisiert`,
        r.projectsAdded ? `${r.projectsAdded} Projekt(e) ergänzt` : '',
        extras ? 'Vorlagen/Freigaben ergänzt' : ''
      ]
      return { ok: true, mode: 'merge', message: `Zusammengeführt: ${parts.filter(Boolean).join(', ')}.`, safetyBackup: safety, restartNeeded: true, sessions, memory }
    }
    // Ersetzen
    const tag = randomBytes(4).toString('hex')
    if (backupSettings) replaceSettings(o.dataDir, backupSettings)
    for (const d of BACKUP_DIRS) swapDir(o.dataDir, d, join(stage, d), tag)
    for (const f of BACKUP_FILES) {
      if (f === 'settings.json') continue
      const src = join(stage, f)
      const dst = join(o.dataDir, f)
      if (existsSync(src)) {
        const tmp = tmpName(dst)
        copyFileSync(src, tmp)
        renameOverSync(tmp, dst)
      } else if (existsSync(dst)) unlinkSync(dst)
    }
    const memory = countFiles(join(o.dataDir, 'memory'), /\.md$/i)
    return {
      ok: true, mode: 'replace',
      message: `Ersetzt: ${stagedSessions} ${stagedSessions === 1 ? 'Chat' : 'Chats'}, ${memory} Wissenspunkt(e)${backupSettings ? ', Einstellungen (Token und Kopplung von hier behalten)' : ''}.`,
      safetyBackup: safety, restartNeeded: true, sessions: stagedSessions, memory
    }
  } finally {
    b.zip.close()
    rmSync(stage, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// Automatische Sicherungen (Ordner datensicherung/ im Datenordner)
// ---------------------------------------------------------------------------

/** Sicherungen im Ordner (neueste zuerst). Zeitpunkt aus dem Dateinamen. */
export function listBackups(dir: string): BackupFileInfo[] {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out: BackupFileInfo[] = []
  for (const name of names) {
    const m = BACKUP_NAME_RE.exec(name)
    if (!m) continue
    const [, kind, d, t] = m
    const at = new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)), Number(t.slice(0, 2)), Number(t.slice(2, 4)), Number(t.slice(4, 6))).getTime()
    let size = 0
    try {
      const st = statSync(join(dir, name))
      if (!st.isFile()) continue
      size = st.size
    } catch {
      continue
    }
    out.push({ file: join(dir, name), name, size, createdAt: at, kind: kind as BackupFileInfo['kind'] })
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

/** Hoechstens keep Staende je Art behalten (aelteste loeschen). Gibt die geloeschten Dateien zurueck. */
export function rotateBackups(dir: string, keep: number = BACKUP_AUTO_KEEP): string[] {
  const removed: string[] = []
  for (const kind of ['auto', 'vor-import'] as const) {
    for (const f of listBackups(dir).filter((x) => x.kind === kind).slice(Math.max(0, keep))) {
      try {
        unlinkSync(f.file)
        removed.push(f.file)
      } catch {
        /* naechstes Mal */
      }
    }
  }
  return removed
}

/** Ist eine automatische Sicherung faellig (keine bzw. letzte aelter als eine Woche)? */
export function autoBackupDue(dir: string, now: number = Date.now(), interval: number = BACKUP_AUTO_INTERVAL_MS): boolean {
  const last = listBackups(dir).find((f) => f.kind === 'auto')
  return !last || now - last.createdAt >= interval
}
