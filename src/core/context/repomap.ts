// Welle 12c Baustein 7: Repo-Karte (projektweiter Symbolindex) fuer find_symbol und die kompakte Karte im Lauf-Kontext.
// Grundlage ist der Umriss aus outline.ts (Regex, keine Compiler). Einmal je Projektordner gebaut (Cache im Prozess), danach
// inkrementell: refresh() vergleicht Groesse + Aenderungszeit jeder Datei und liest nur Neues/Geaendertes neu ein.
// Rein lesend, nichts wird gespeichert.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { RepoSymbol } from '../types'
import { REPOMAP_MAX_CHARS, REPOMAP_MAX_FILES } from '../types'
import { langOf, outlineOf, type OutlineLang } from './outline'
import { normPathForCompare } from '../platform'

const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'target', '__pycache__', '.venv', 'venv', 'coverage', '.next', 'vendor', 'bin', 'obj'])
const MAX_FILE_BYTES = 512 * 1024
const IDENT_RE = /[A-Za-z_$][\w$]*/g

interface FileEntry {
  size: number
  mtimeMs: number
  symbols: RepoSymbol[]
  idents: Set<string> // alle Bezeichner der Datei - schneller Filter fuer Verwendungen und Ranking
}

/** Name + Art aus einer Umriss-Zeile (Signatur). null = keine Deklaration mit Namen (z. B. #include, export { … }). */
export function symbolFromSignature(sig: string, lang: OutlineLang): { name: string; kind: string } | null {
  const s = sig.replace(/\/\/.*$/, '')
  let m: RegExpExecArray | null
  switch (lang) {
    case 'ts':
      if (/^\s*export\s*\{/.test(s)) return null
      if ((m = /\b(class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/.exec(s))) return { name: m[2], kind: m[1] }
      if ((m = /\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(s))) return { name: m[1], kind: 'function' }
      if ((m = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(s))) return { name: m[1], kind: 'const' }
      if ((m = /^\s*(?:(?:public|private|protected|static|async|get|set|readonly|override|abstract)\s+)*([A-Za-z_$][\w$]*)\s*\(/.exec(s))) {
        return m[1] === 'constructor' ? null : { name: m[1], kind: 'method' }
      }
      return null
    case 'py':
      if ((m = /^(\s*)(?:async\s+)?def\s+(\w+)/.exec(s))) return { name: m[2], kind: m[1] ? 'method' : 'def' }
      if ((m = /^\s*class\s+(\w+)/.exec(s))) return { name: m[1], kind: 'class' }
      return null
    case 'c':
      if (/^\s*#/.test(s)) return null
      if ((m = /\b(class|struct|namespace|enum(?:\s+class)?|union|interface)\s+([A-Za-z_]\w*)/.exec(s)) && !/\(/.test(s.slice(0, m.index))) {
        return { name: m[2], kind: m[1].replace(/\s+class$/, '') }
      }
      if ((m = /([A-Za-z_~][\w~]*(?:::[A-Za-z_~][\w~]*)*)\s*\(/.exec(s))) {
        const parts = m[1].split('::')
        return { name: parts[parts.length - 1], kind: parts.length > 1 ? 'method' : 'function' }
      }
      return null
    case 'rust':
      if ((m = /\bimpl(?:<[^>]*>)?\s+(?:[\w:<>, ]+\s+for\s+)?([A-Za-z_]\w*)/.exec(s))) return { name: m[1], kind: 'impl' }
      if ((m = /\b(fn|struct|enum|trait|mod|type)\s+([A-Za-z_]\w*)/.exec(s))) return { name: m[2], kind: m[1] === 'mod' ? 'module' : m[1] === 'fn' ? 'function' : m[1] }
      return null
    case 'go':
      if ((m = /^\s*func\s+(\([^)]*\)\s*)?([A-Za-z_]\w*)/.exec(s))) return { name: m[2], kind: m[1] ? 'method' : 'function' }
      if ((m = /^\s*type\s+(\w+)(?:\s+(struct|interface))?/.exec(s))) return { name: m[1], kind: m[2] ?? 'type' }
      return null
    default:
      return null
  }
}

/** Symbole einer Datei (Umriss ohne Kuerzung). */
export function symbolsOf(text: string, file: string): RepoSymbol[] {
  const lang = langOf(file)
  if (lang === 'unknown') return []
  const out: RepoSymbol[] = []
  for (const line of outlineOf(text, lang, 2000)) {
    const m = /^(\d+)\| (.*)$/.exec(line)
    if (!m) continue
    const sym = symbolFromSignature(m[2], lang)
    if (sym) out.push({ ...sym, file, line: Number(m[1]), signature: m[2].trim() })
  }
  return out
}

const TOP_KINDS = new Set(['class', 'interface', 'type', 'enum', 'namespace', 'function', 'const', 'def', 'struct', 'trait', 'module', 'union', 'impl'])

export class RepoMap {
  readonly root: string
  private files = new Map<string, FileEntry>()
  private dirty = new Set<string>()
  truncated = false // mehr als REPOMAP_MAX_FILES Quelldateien

  constructor(cwd: string) {
    this.root = resolve(cwd)
  }

  get fileCount(): number {
    return this.files.size
  }

  /** Datei beim naechsten refresh() sicher neu lesen (nach write_file/edit_file - Aenderungszeit kann gleich bleiben). */
  markDirty(rel: string): void {
    this.dirty.add(rel.replace(/\\/g, '/'))
  }

  /** Quelldateien suchen, Neues/Geaendertes einlesen, Geloeschtes entfernen. */
  async refresh(): Promise<{ files: number; parsed: number }> {
    const seen = new Set<string>()
    let parsed = 0
    this.truncated = false
    const walk = async (dir: string, prefix: string): Promise<void> => {
      let entries
      try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const e of entries) {
        if (seen.size >= REPOMAP_MAX_FILES) { this.truncated = true; return }
        if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
        const rel = `${prefix}${e.name}`
        const abs = join(dir, e.name)
        if (e.isDirectory()) { await walk(abs, `${rel}/`); continue }
        if (!e.isFile() || langOf(rel) === 'unknown') continue
        let st
        try { st = await stat(abs) } catch { continue }
        if (st.size > MAX_FILE_BYTES) continue
        seen.add(rel)
        const old = this.files.get(rel)
        if (old && old.size === st.size && old.mtimeMs === st.mtimeMs && !this.dirty.has(rel)) continue
        let text: string
        try { text = await readFile(abs, 'utf8') } catch { continue }
        if (text.includes('\0')) continue
        this.files.set(rel, { size: st.size, mtimeMs: st.mtimeMs, symbols: symbolsOf(text, rel), idents: new Set(text.match(IDENT_RE) ?? []) })
        parsed++
      }
    }
    await walk(this.root, '')
    for (const k of [...this.files.keys()]) if (!seen.has(k)) this.files.delete(k)
    this.dirty.clear()
    return { files: this.files.size, parsed }
  }

  /** Definitionen: exakter Name, sonst ohne Gross/Klein. Qualifizierte Namen (Klasse.methode, Klasse::methode) gehen auch. */
  find(name: string): RepoSymbol[] {
    const parts = name.trim().split(/::|\.|#/).filter(Boolean)
    const want = parts[parts.length - 1] ?? ''
    const owner = parts.length > 1 ? parts[parts.length - 2] : ''
    if (!want) return []
    const all = this.allSymbols()
    let hits = all.filter((s) => s.name === want)
    if (!hits.length) hits = all.filter((s) => s.name.toLowerCase() === want.toLowerCase())
    if (owner && hits.length > 1) {
      // Klasse.methode: Methoden in Dateien bevorzugen, in denen die Klasse definiert ist
      const ownerFiles = new Set(all.filter((s) => s.name === owner).map((s) => s.file))
      const narrowed = hits.filter((s) => ownerFiles.has(s.file) || s.signature.includes(`${owner}::`))
      if (narrowed.length) hits = narrowed
    }
    return hits.sort((a, b) => Number(TOP_KINDS.has(b.kind)) - Number(TOP_KINDS.has(a.kind)) || a.file.localeCompare(b.file) || a.line - b.line)
  }

  /** Aehnliche Namen (Teilwort), z. B. fuer Tippfehler - hoechstens max. */
  suggest(name: string, max = 8): RepoSymbol[] {
    const n = name.toLowerCase().replace(/^.*(::|\.)/, '')
    if (n.length < 3) return []
    const seen = new Set<string>()
    const out: RepoSymbol[] = []
    for (const s of this.allSymbols()) {
      const l = s.name.toLowerCase()
      if (seen.has(s.name) || !(l.includes(n) || (n.includes(l) && l.length >= 4))) continue
      seen.add(s.name)
      out.push(s)
      if (out.length >= max) break
    }
    return out
  }

  /** Dateien, deren Text den Bezeichner enthaelt (schneller Vorfilter fuer Verwendungen). */
  filesMentioning(name: string): string[] {
    const out: string[] = []
    for (const [f, e] of this.files) if (e.idents.has(name)) out.push(f)
    return out.sort()
  }

  /** QoL @-Erwaehnung: alle bekannten Symbole (ohne neu einzulesen). */
  symbolList(): RepoSymbol[] {
    return this.allSymbols()
  }

  allSymbols(): RepoSymbol[] {
    const out: RepoSymbol[] = []
    for (const e of this.files.values()) out.push(...e.symbols)
    return out
  }

  /**
   * Kompakte Karte der wichtigsten Module: Dateien nach Zahl der Verweise anderer Dateien auf ihre Top-Level-Symbole,
   * je Datei die meistgenutzten Symbole. Hoechstens maxChars Zeichen.
   */
  compactMap(maxChars = REPOMAP_MAX_CHARS): string {
    const defCount = new Map<string, number>()
    for (const e of this.files.values()) for (const s of e.symbols) if (TOP_KINDS.has(s.kind)) defCount.set(s.name, (defCount.get(s.name) ?? 0) + 1)
    // Dokumenthaeufigkeit nur fuer definierte Namen (in wie vielen Dateien kommt der Name vor) - linear statt Datei x Datei
    const df = new Map<string, number>()
    for (const e of this.files.values()) for (const id of e.idents) if (defCount.has(id)) df.set(id, (df.get(id) ?? 0) + 1)
    const generic = Math.max(5, Math.round(this.files.size * 0.25))
    const scored: { file: string; score: number; syms: { name: string; refs: number }[] }[] = []
    for (const [file, e] of this.files) {
      const syms: { name: string; refs: number }[] = []
      const done = new Set<string>()
      for (const s of e.symbols) {
        if (!TOP_KINDS.has(s.kind) || done.has(s.name) || s.name.length < 3) continue
        done.add(s.name)
        // Namen, die in vielen Dateien definiert sind (main, init, run) oder fast ueberall vorkommen (set, sort, key), sagen wenig
        const d = df.get(s.name) ?? 0
        const refs = (defCount.get(s.name) ?? 0) <= 2 && s.name.length >= 4 && d <= generic ? Math.max(0, d - (e.idents.has(s.name) ? 1 : 0)) : -1 // -1 = allgemein, ans Ende
        syms.push({ name: s.name, refs })
      }
      if (!syms.length) continue
      syms.sort((a, b) => b.refs - a.refs)
      const score = syms.reduce((n, s) => n + Math.max(0, Math.min(s.refs, 20)), 0) + syms.length * 0.1
      scored.push({ file, score, syms })
    }
    scored.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    const lines: string[] = []
    let len = 0
    for (const s of scored) {
      const shown = s.syms.slice(0, 8).map((x) => x.name).join(', ')
      const line = `- ${s.file}: ${shown}${s.syms.length > 8 ? ` (+${s.syms.length - 8})` : ''}`
      if (len + line.length + 1 > maxChars) break
      lines.push(line)
      len += line.length + 1
    }
    return lines.join('\n')
  }
}

const cache = new Map<string, RepoMap>()

/** Repo-Karte des Projekts (einmal gebaut, danach inkrementell aktualisiert). */
export async function getRepoMap(cwd: string): Promise<RepoMap> {
  const key = normPathForCompare(resolve(cwd))
  let m = cache.get(key)
  if (!m) {
    m = new RepoMap(cwd)
    cache.set(key, m)
    if (cache.size > 8) cache.delete(cache.keys().next().value as string) // aelteste Karte verwerfen
  }
  await m.refresh()
  return m
}

/** QoL @-Erwaehnung: schon gebaute Repo-Karte des Projekts, ohne sie zu bauen oder aufzufrischen (billig); null = noch keine. */
export function peekRepoMap(cwd: string): RepoMap | null {
  return cache.get(normPathForCompare(resolve(cwd))) ?? null
}

/** Datei nach einer Aenderung zum Neueinlesen vormerken (falls die Karte des Projekts existiert). */
export function markRepoFileDirty(cwd: string, rel: string): void {
  cache.get(normPathForCompare(resolve(cwd)))?.markDirty(rel)
}

/** So beginnt die Karte in der Kontext-Nachricht (Welle 85: daran erkennt der Agent, ob sie nach einem Zusammenfassen noch im Verlauf steht). */
export const REPOMAP_KOPF = 'Repo-Karte –'

/** Text der kompakten Karte fuer die Kontext-Nachricht (leer, wenn das Projekt klein ist). */
export function repoMapBlock(map: RepoMap, minFiles: number, maxChars = REPOMAP_MAX_CHARS): string {
  if (map.fileCount < minFiles) return ''
  const body = map.compactMap(maxChars)
  if (!body) return ''
  return `${REPOMAP_KOPF} wichtigste Module (${map.fileCount}${map.truncated ? '+' : ''} Quelldateien; Definition + Verwendungen eines Namens mit find_symbol, Umriss einer Datei mit outline):\n${body}`
}
