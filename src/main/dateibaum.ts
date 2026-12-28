// Welle 74: Dateibaum im Seitenfenster und Datei-Ansicht (nur lesen). Ordner werden erst beim Aufklappen gelesen, .gitignore und die
// ueblichen Wegwerf-Ordner bleiben weg; Aenderungen meldet das Betriebssystem (fs.watch) - kein Nachfragen im Takt. Ueberwacht wird nur,
// was gerade zu sehen ist, und nur solange das Fenster sichtbar ist (die Oberflaeche meldet beides).
import { watch, type FSWatcher } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import type { FolderInfo } from '../core/types'
import type { DateiAnsicht, TreeEntry, TreeList, TreeSearch } from '../core/ordner-types'
import { isIgnored, parseGitignore, type IgnoreRule } from '../core/gitignore'
import { gesperrtUnter, gleicherOrt, relIn, zeigePfad, type OrdnerSatz } from '../core/ordner'
import { echtesFs, pfadInfo } from '../core/tools/paths'
import { readForgeConfig } from '../core/verify/detect'
import { SUGGEST_IGNORE } from './fork'
import { sprachname } from './fs-bridge'

/** So viele Eintraege eines Ordners liefert ein Aufruf; der Rest kommt mit offset ("Weitere anzeigen"). */
export const TREE_PAGE = 1000
const SEARCH_MAX_ENTRIES = 40_000
const SEARCH_MAX_HITS = 300
const VIEW_TEXT_MAX = 1_500_000
const VIEW_IMAGE_MAX = 20 * 1024 * 1024
const IMAGE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.avif': 'image/avif' }

const wegwerf = (root: string): Set<string> => new Set([...SUGGEST_IGNORE, ...(readForgeConfig(root)?.ignore ?? []).map((x) => x.replace(/[\\/]+$/, ''))].map((x) => x.toLowerCase()))
async function regeln(root: string, rel: string): Promise<IgnoreRule[]> {
  try { return parseGitignore((await readFile(join(root, rel, '.gitignore'), 'utf8')).slice(0, 200_000), rel) } catch { return [] }
}
/** Regeln aller .gitignore vom Ordner bis zu seiner Wurzel. */
async function regelnBis(root: string, rel: string): Promise<IgnoreRule[]> {
  const out = await regeln(root, '')
  let at = ''
  for (const part of rel ? rel.split('/') : []) { at = at ? `${at}/${part}` : part; out.push(...(await regeln(root, at))) }
  return out
}
const reihe = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }) // einmal anlegen: bei 10.000 Namen zaehlt das
const sortiere = (a: TreeEntry, b: TreeEntry): number => Number(b.dir) - Number(a.dir) || reihe.compare(a.name, b.name)

async function lies(root: string, rel: string, ignore: Set<string>, rules: IgnoreRule[], sperren: readonly string[]): Promise<TreeEntry[]> {
  const items = await readdir(join(root, rel), { withFileTypes: true })
  const out: TreeEntry[] = []
  for (const d of items) {
    const dir = d.isDirectory()
    // Verknuepfungen werden nicht verfolgt (Schleifen, fremde Orte) - wie bei Suche und @
    if ((!dir && !d.isFile()) || (dir && ignore.has(d.name.toLowerCase()))) continue
    if (dir && sperren.some((s) => gleicherOrt(s, join(root, rel, d.name)))) continue // Forges Datenordner
    if (rules.length && isIgnored(rules, rel ? `${rel}/${d.name}` : d.name, dir)) continue
    out.push({ name: d.name, dir })
  }
  return out.sort(sortiere)
}

const ordnerVon = (s: OrdnerSatz, i: number): FolderInfo => {
  const f = s.list()[i]
  if (!f) throw new Error('Diesen Ordner gibt es im Projekt nicht mehr.')
  return f
}
const sicher = (rel: string): string => {
  const r = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (r.split('/').some((x) => x === '..' || x === '.') || r.includes('\0')) throw new Error('Kein gültiger Pfad.')
  return r
}

/** Eine Ebene eines Ordners. folder = Nummer in der Ordnerliste, dir = Pfad darin ('' = Wurzel). */
export async function treeList(s: OrdnerSatz, o: { folder: number; dir: string; offset?: number }): Promise<TreeList> {
  const f = ordnerVon(s, o.folder)
  const dir = sicher(o.dir)
  const z = pfadInfo(s, join(f.path, dir))
  if (!z.ok) throw new Error(z.message)
  let all: TreeEntry[]
  try { all = await lies(f.path, dir, wegwerf(f.path), await regelnBis(f.path, dir), gesperrtUnter(s, f.path, echtesFs)) } catch (e) {
    return { entries: [], total: 0, missing: (e as NodeJS.ErrnoException).code === 'ENOENT' || undefined, error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'Diesen Ordner gibt es gerade nicht.' : 'Forge darf diesen Ordner nicht lesen.' }
  }
  const from = Math.max(0, o.offset ?? 0)
  return { entries: all.slice(from, from + TREE_PAGE), total: all.length }
}

/** Dateien aller Ordner, deren Pfad den Suchtext enthaelt (Gross/Klein egal), nahe an der Wurzel zuerst. */
export async function treeSearch(s: OrdnerSatz, query: string, signal?: { aborted: boolean }): Promise<TreeSearch> {
  const q = query.trim().toLowerCase().replace(/\\/g, '/')
  const hits: TreeSearch['hits'] = []
  let seen = 0
  let more = false
  if (!q) return { hits, more }
  const queue: { i: number; root: string; rel: string; ignore: Set<string>; rules: IgnoreRule[]; sperren: string[] }[] = []
  for (const [i, f] of s.list().entries()) queue.push({ i, root: f.path, rel: '', ignore: wegwerf(f.path), rules: [], sperren: gesperrtUnter(s, f.path, echtesFs) })
  while (queue.length) {
    if (signal?.aborted) break
    const c = queue.shift()!
    const rules = [...c.rules, ...(await regeln(c.root, c.rel))]
    let items: TreeEntry[]
    try { items = await lies(c.root, c.rel, c.ignore, rules, c.sperren) } catch { continue }
    for (const e of items) {
      const rel = c.rel ? `${c.rel}/${e.name}` : e.name
      if (e.dir) queue.push({ ...c, rel, rules })
      else if (rel.toLowerCase().includes(q)) {
        if (hits.length >= SEARCH_MAX_HITS) { more = true; break }
        hits.push({ folder: c.i, path: rel })
      }
    }
    seen += items.length
    if (more || seen > SEARCH_MAX_ENTRIES) { more = true; break }
  }
  return { hits, more }
}

/** Datei fuer die Ansicht: Text (grosse Dateien nur der Anfang), Bild als data-URL, sonst nur Angaben. */
export async function dateiAnsicht(s: OrdnerSatz, path: string): Promise<DateiAnsicht> {
  const z = pfadInfo(s, path)
  if (!z.ok) return { path, abs: '', kind: 'nein', size: 0, reason: z.message }
  const base = { path: zeigePfad(s, z.abs), abs: z.abs }
  let size: number
  try {
    const st = await stat(z.abs)
    if (!st.isFile()) return { ...base, kind: 'nein', size: 0, reason: 'Das ist ein Ordner.' }
    size = st.size
  } catch { return { ...base, kind: 'weg', size: 0 } }
  const mime = IMAGE[extname(z.abs).toLowerCase()]
  if (mime && size <= VIEW_IMAGE_MAX) return { ...base, kind: 'bild', size, dataUrl: `data:${mime};base64,${(await readFile(z.abs)).toString('base64')}` }
  const fh = await open(z.abs, 'r')
  try {
    const buf = Buffer.alloc(Math.min(size, VIEW_TEXT_MAX))
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const part = buf.subarray(0, bytesRead)
    if (part.subarray(0, 8000).includes(0)) return { ...base, kind: 'binaer', size }
    let text = part.toString('utf8').replace(/\r\n/g, '\n')
    const cut = bytesRead < size
    if (cut) text = text.slice(0, text.lastIndexOf('\n') + 1 || undefined)
    return { ...base, kind: 'text', size, text, language: sprachname(z.abs), ...(cut ? { cut: true } : {}) }
  } finally { await fh.close() }
}

/**
 * Meldet Aenderungen in den gerade sichtbaren Ordnern (und an der offenen Datei). Windows: ein Waechter je Wurzel mit Unterordnern -
 * viele einzelne Griffe wuerden das Umbenennen von Ordnern sperren; sonst je sichtbarem Ordner einer.
 */
export class BaumWaechter {
  private watchers = new Map<string, FSWatcher>()
  private wanted: { folder: number; root: string; dirs: Set<string> }[] = []
  private file: string | null = null
  private dirty = new Map<number, Set<string>>()
  private timer: NodeJS.Timeout | null = null
  constructor(private readonly send: (e: { dirs: { folder: number; dir: string }[]; file: boolean }) => void, private readonly recursive = process.platform === 'win32', private readonly delayMs = 150) {}

  set(s: OrdnerSatz, o: { dirs: { folder: number; dir: string }[]; file?: string }): void {
    const list = s.list()
    this.wanted = list.map((f, folder) => ({ folder, root: resolve(f.path), dirs: new Set(o.dirs.filter((d) => d.folder === folder).slice(0, 200).map((d) => sicher(d.dir))) })).filter((w) => w.dirs.size)
    const z = o.file ? pfadInfo(s, o.file) : null
    this.file = z?.ok ? z.abs : null
    const need = new Set<string>()
    for (const w of this.wanted) {
      if (this.recursive) need.add(w.root)
      else for (const d of w.dirs) need.add(join(w.root, d))
    }
    if (this.file && ![...need].some((n) => (this.recursive ? relIn(n, this.file!) !== null : n === dirname(this.file!)))) need.add(dirname(this.file))
    for (const [p, w] of this.watchers) if (!need.has(p)) { w.close(); this.watchers.delete(p) }
    for (const p of need) {
      if (this.watchers.has(p)) continue
      try {
        const w = watch(p, { recursive: this.recursive && this.wanted.some((x) => x.root === p), persistent: false }, (_e, name) => this.hit(p, name ? String(name) : ''))
        w.on('error', () => { w.close(); this.watchers.delete(p); this.hit(p, '') })
        this.watchers.set(p, w)
      } catch { /* Ordner weg oder Netzlaufwerk ohne Meldungen: beim Aufklappen wird ohnehin neu gelesen */ }
    }
  }

  private hit(base: string, name: string): void {
    const abs = name ? join(base, name) : base
    const dir = name ? dirname(abs) : base
    let any = false
    for (const w of this.wanted) {
      const rel = relIn(w.root, dir)?.split(/[\\/]/).join('/')
      if (rel === undefined || !w.dirs.has(rel)) continue
      const set = this.dirty.get(w.folder) ?? new Set<string>()
      set.add(rel)
      this.dirty.set(w.folder, set)
      any = true
    }
    if (this.file && relIn(abs, this.file) !== null) { this.dirty.set(-1, new Set()); any = true }
    if (any && !this.timer) this.timer = setTimeout(() => this.flush(), this.delayMs)
  }
  private flush(): void {
    this.timer = null
    const dirs = [...this.dirty].flatMap(([folder, set]) => [...set].map((dir) => ({ folder, dir })))
    const file = this.dirty.has(-1)
    this.dirty.clear()
    this.send({ dirs, file })
  }
  stop(): void {
    for (const w of this.watchers.values()) w.close()
    this.watchers.clear()
    this.wanted = []
    this.file = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.dirty.clear()
  }
  /** Fuer Tests: wie viele Waechter laufen? */
  get size(): number { return this.watchers.size }
}
