// Welle 6 (CORE-A): Dateien einer Wissensquelle einsammeln und in Abschnitte zerlegen. Reine Funktionen, kein Electron,
// kein Modell. Wird vom lokalen Provider (local.ts) benutzt und ist einzeln testbar.
import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { KNOWLEDGE_DEFAULT_EXTS } from '../types'

/** Ordner, die beim Einsammeln immer uebersprungen werden (Build-Ausgaben, Pakete, virtuelle Umgebungen). */
export const IGNORE_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'target', '__pycache__', '.venv'])

/** Sicherheitsgrenze: mehr Dateien indiziert eine Quelle nicht (Schutz vor versehentlich gewaehltem Laufwerk). */
export const MAX_FILES_PER_SOURCE = 20_000
/** Sicherheitsgrenze: mehr Text (Summe aller Dateigroessen) nimmt eine Quelle nicht auf – der Index liegt komplett im Speicher
 *  und wird als eine JSON-Datei geschrieben (JSON.stringify bricht sonst mit "Invalid string length" ab). */
export const MAX_BYTES_PER_SOURCE = 100 * 1024 * 1024
/** Deutscher Fehlertext, wenn eine Quelle die Gesamtgrenze ueberschreitet (wird in der Quellenliste rot angezeigt). */
export const SOURCE_TOO_LARGE = 'Quelle zu groß – Ordner eingrenzen oder Endungen beschränken'

export interface CollectedFile {
  abs: string
  rel: string // relativ zur Quelle, immer mit '/'
  bytes: number
}

export interface Chunk {
  startLine: number // 1-basiert
  endLine: number // einschliesslich
  text: string
}

/** Endungen vereinheitlichen: Kleinschreibung, fuehrender Punkt; leer = Standardliste. */
export function normalizeExts(exts: string[] | undefined): string[] {
  const list = (exts ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean).map((e) => (e.startsWith('.') ? e : '.' + e))
  return list.length ? Array.from(new Set(list)) : [...KNOWLEDGE_DEFAULT_EXTS]
}

/** Erste Bytes auf NUL pruefen: Binaerdateien (z. B. .json einer Firmware) werden nicht indiziert. */
export function looksBinary(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 1024)
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true
  return false
}

/**
 * Alle passenden Dateien unter root (Ordner oder einzelne Datei) einsammeln: Endung in exts, Groesse <= maxFileKb,
 * Ignore-Ordner und symbolische Verweise werden uebersprungen. Ergebnis nach rel sortiert (deterministischer Index).
 * Ueberschreitet die Summe der Dateigroessen maxTotalBytes (Standard MAX_BYTES_PER_SOURCE), wird mit SOURCE_TOO_LARGE abgebrochen.
 */
export async function collectFiles(
  root: string,
  opts: { exts: string[]; maxFileKb: number; maxTotalBytes?: number; signal?: AbortSignal }
): Promise<CollectedFile[]> {
  const exts = new Set(normalizeExts(opts.exts))
  const maxBytes = Math.max(1, opts.maxFileKb) * 1024
  const maxTotal = opts.maxTotalBytes ?? MAX_BYTES_PER_SOURCE
  let total = 0
  const out: CollectedFile[] = []
  const rootStat = await stat(root)
  if (rootStat.isFile()) {
    if (rootStat.size <= maxBytes) out.push({ abs: root, rel: root.split(sep).pop() ?? root, bytes: rootStat.size })
    return out
  }
  const walk = async (dir: string): Promise<void> => {
    if (opts.signal?.aborted) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return // Ordner nicht lesbar: ueberspringen, nicht abbrechen
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const e of entries) {
      if (out.length >= MAX_FILES_PER_SOURCE) return
      const abs = join(dir, e.name)
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name)) continue
        await walk(abs)
      } else if (e.isFile()) {
        if (!exts.has(extname(e.name).toLowerCase())) continue
        let size: number
        try {
          size = (await stat(abs)).size
        } catch {
          continue
        }
        if (size > maxBytes) continue
        total += size
        if (total > maxTotal) throw new Error(SOURCE_TOO_LARGE)
        out.push({ abs, rel: relative(root, abs).split(sep).join('/'), bytes: size })
      }
    }
  }
  await walk(root)
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)) // Codepunkt-Reihenfolge, unabhaengig von der Sprache
  return out
}

/** Datei als Text lesen; null bei Binaerinhalt oder Lesefehler. */
export async function readTextFile(abs: string): Promise<string | null> {
  try {
    const buf = await readFile(abs)
    if (looksBinary(buf)) return null
    return buf.toString('utf8')
  } catch {
    return null
  }
}

/**
 * Text an Zeilengrenzen in Abschnitte von hoechstens chunkChars Zeichen zerlegen. Eine einzelne ueberlange Zeile wird
 * hart geteilt (gleiche Zeilennummer). Leere Abschnitte (nur Whitespace) entfallen.
 */
export function chunkText(text: string, chunkChars: number): Chunk[] {
  const max = Math.max(50, Math.floor(chunkChars))
  const lines = text.split(/\r?\n/)
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  const chunks: Chunk[] = []
  let buf: string[] = []
  let bufLen = 0
  let start = 1
  const flush = (endLine: number): void => {
    if (buf.length && buf.join('\n').trim()) chunks.push({ startLine: start, endLine, text: buf.join('\n') })
    buf = []
    bufLen = 0
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const lineNo = i + 1
    if (line.length > max) {
      flush(lineNo - 1)
      for (let p = 0; p < line.length; p += max) {
        const piece = line.slice(p, p + max)
        if (piece.trim()) chunks.push({ startLine: lineNo, endLine: lineNo, text: piece })
      }
      start = lineNo + 1
      continue
    }
    const add = line.length + (buf.length ? 1 : 0)
    if (buf.length && bufLen + add > max) {
      flush(lineNo - 1)
      start = lineNo
    }
    buf.push(line)
    bufLen += add
  }
  flush(lines.length)
  return chunks
}

/**
 * Suchbegriffe aus Text: Woerter und Bezeichner in Kleinschreibung, dazu die Teile von camelCase/snake_case/Ziffern
 * ("vkCreateDevice" -> vkcreatedevice, vk, create, device). Mindestlaenge 2. Reihenfolge = Vorkommen (fuer tf).
 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/[^\p{L}\p{N}_]+/u)) {
    if (!raw) continue
    const whole = raw.toLowerCase()
    if (whole.length >= 2) out.push(whole)
    const parts = raw
      .split(/_+|(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u)
      .filter((p) => p.length >= 2)
      .map((p) => p.toLowerCase())
    if (parts.length > 1 || (parts.length === 1 && parts[0] !== whole)) out.push(...parts)
  }
  return out
}

/** Haeufigkeit je Begriff (fuer den BM25-Index). */
export function termFrequencies(tokens: string[]): Record<string, number> {
  const tf: Record<string, number> = {}
  for (const t of tokens) tf[t] = (tf[t] ?? 0) + 1
  return tf
}

/**
 * Fuellwoerter (Deutsch/Englisch) und typische Auftragsverben, die nichts ueber das THEMA einer Anfrage sagen. Sie zaehlen bei
 * der Relevanzpruefung der Auto-Suche nicht mit - sonst passt jede Quelle mit englischen Kommentaren ("the", "with") zu jeder Nachricht.
 */
export const QUERY_STOPWORDS = new Set([
  // Deutsch
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines', 'und', 'oder', 'aber', 'mit', 'ohne',
  'von', 'vom', 'zu', 'zum', 'zur', 'für', 'fuer', 'auf', 'aus', 'in', 'im', 'an', 'am', 'bei', 'nach', 'über', 'ueber', 'unter', 'um',
  'ist', 'sind', 'war', 'wird', 'werden', 'wurde', 'hat', 'haben', 'habe', 'kann', 'können', 'koennen', 'soll', 'sollte', 'muss',
  'will', 'möchte', 'moechte', 'nicht', 'kein', 'keine', 'auch', 'nur', 'noch', 'schon', 'so', 'wie', 'was', 'wer', 'wo', 'warum',
  'welche', 'welcher', 'welches', 'welchen', 'dass', 'daß', 'wenn', 'dann', 'als', 'es', 'er', 'sie', 'wir', 'ich', 'du', 'ihr',
  'mir', 'mich', 'dir', 'dich', 'uns', 'euch', 'mein', 'meine', 'dein', 'deine', 'sein', 'seine', 'dies', 'diese', 'dieser', 'dieses',
  'bitte', 'mal', 'doch', 'ja', 'nein', 'sehr', 'mehr', 'viel', 'alle', 'alles', 'etwas', 'neu', 'neue', 'neuen', 'neues', 'einfach',
  'baue', 'bau', 'bauen', 'erstelle', 'erstellen', 'schreibe', 'schreib', 'schreiben', 'mach', 'mache', 'machen', 'programmiere',
  'implementiere', 'implementieren', 'füge', 'fuege', 'hinzu', 'ändere', 'aendere', 'zeige', 'zeig', 'gib', 'gibt', 'geht', 'gehen',
  'brauche', 'brauchst', 'hier', 'dort', 'jetzt', 'heute', 'gut', 'ganz', 'kleine', 'kleinen', 'kleines', 'kleiner',
  // Englisch
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'without', 'from', 'into', 'about', 'as',
  'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'you', 'we', 'he', 'she', 'they',
  'my', 'your', 'our', 'me', 'us', 'do', 'does', 'did', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'must', 'not',
  'no', 'yes', 'if', 'then', 'else', 'so', 'what', 'which', 'who', 'how', 'why', 'where', 'when', 'please', 'some', 'any', 'all',
  'new', 'make', 'build', 'create', 'write', 'implement', 'add', 'use', 'using', 'get', 'set', 'small', 'simple'
])

/** Aussagekraeftige Suchbegriffe einer Anfrage (tokenize ohne Fuellwoerter und reine Zahlen, ohne Doppelte). */
export function queryTerms(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const t of tokenize(text)) {
    if (seen.has(t) || QUERY_STOPWORDS.has(t) || /^\d+$/.test(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}
