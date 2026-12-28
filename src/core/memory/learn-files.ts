// Welle 11 (CORE-A): Lernen aus Dateien (.md/.txt/.json/...) - Regeln, Fakten mit Quelle und Referenz-Links.
// Ablauf: Datei lesen -> in Abschnitte schneiden (an Ueberschriften/Absaetzen) -> je Abschnitt EIN Modellaufruf ohne Nachdenken
// (Temperatur 0, max. 600 Token) -> Zeilen REGEL:/FAKT:/LINK: parsen -> dedupen -> als Wissenspunkte speichern.
// Optional (followUrls): URLs aus der Datei laden und den Seitentext ebenso lernen (Fakten mit "Quelle: <url>").
// Reine Funktionen (readLearnable, chunkText, extractUrls, buildLearnPrompt, parseLearnLines) sind ohne Modell testbar.
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { LearnFileOptions, LearnFileResult, LearnMode, LearnProgress, MemoryApi, MemoryPoint, ModelConfig, WebFetchResult } from '../types'
import { LEARN_CHUNK_CHARS, LEARN_FILE_EXTS, LEARN_MAX_CHUNKS_PER_FILE, LEARN_MAX_FILE_KB, LEARN_MAX_POINTS_PER_FILE, LEARN_TAG_IMPORTED, LEARN_TAG_LINK } from '../types'
import { chatCompletion, ruhig } from '../llm/openai-client'
import { isUsefulRule, ruleOverlap } from './learn'
import { htmlToText, fetchPage as defaultFetchPage, type FetchOptions } from '../tools/web_fetch'

export const LEARN_FILE_MAX_TOKENS = 600
export const LEARN_FILE_OVERLAP = 0.7
/** Je gefolgter URL hoechstens so viele Abschnitte lernen. */
export const LEARN_URL_MAX_CHUNKS = 3
export const LEARN_URL_TIMEOUT_SEC = 20
export const LEARN_DEFAULT_MAX_URLS = 5
export const LEARN_TAG_RULE = 'regel'
export const LEARN_TAG_FACT = 'fakt'
export const LEARN_TAG_UNVERIFIED = 'unverifiziert'
export const LEARN_TAG_FILE_PREFIX = 'datei:'
export const LEARN_TAG_SOURCE_PREFIX = 'quelle:'

export type FetchPageFn = (url: string, o: FetchOptions) => Promise<WebFetchResult>

// ---- Lesen ----

export interface Learnable {
  name: string // Dateiname ohne Ordner
  ext: string // Kleinbuchstaben, z. B. ".md"
  text: string // Klartext (JSON formatiert, HTML zu Text)
}

export function isLearnableExt(fileName: string): boolean {
  return (LEARN_FILE_EXTS as readonly string[]).includes(extname(fileName).toLowerCase())
}

/** Textdatei laut LEARN_FILE_EXTS lesen. JSON wird huebsch formatiert, HTML zu Text. Binaer/0-Byte/zu gross -> Fehler. */
export async function readLearnable(absPath: string): Promise<Learnable> {
  const name = basename(absPath)
  const ext = extname(name).toLowerCase()
  if (!isLearnableExt(name)) throw new Error(`${name}: Dateityp ${ext || '(ohne Endung)'} wird nicht gelernt (erlaubt: ${LEARN_FILE_EXTS.join(', ')}).`)
  const st = await stat(absPath).catch(() => null)
  if (!st || !st.isFile()) throw new Error(`${name}: Datei nicht gefunden.`)
  if (st.size === 0) throw new Error(`${name}: Datei ist leer.`)
  if (st.size > LEARN_MAX_FILE_KB * 1024) throw new Error(`${name}: Datei ist ${Math.round(st.size / 1024)} KB groß (max. ${LEARN_MAX_FILE_KB} KB).`)
  const buf = await readFile(absPath)
  if (buf.subarray(0, 8192).includes(0)) throw new Error(`${name}: Binärdatei wird nicht gelernt.`)
  let text = buf.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  if (ext === '.json' || ext === '.jsonc') {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      // kein gueltiges JSON (z. B. Kommentare) -> Rohtext lernen
    }
  } else if (ext === '.html' || ext === '.htm') {
    const h = htmlToText(text)
    text = (h.title ? `# ${h.title}\n\n` : '') + h.text
  }
  if (!text.trim()) throw new Error(`${name}: Datei enthält keinen lesbaren Text.`)
  return { name, ext, text }
}

// ---- Abschnitte ----

export interface ChunkResult {
  chunks: string[]
  dropped: number // Abschnitte, die wegen LEARN_MAX_CHUNKS_PER_FILE nicht gelernt werden (werden gemeldet)
}

function splitLong(block: string, size: number): string[] {
  // Absatz laenger als size: an Zeilen schneiden, notfalls hart.
  const out: string[] = []
  let cur = ''
  for (const line of block.split('\n')) {
    if (line.length > size) {
      if (cur) out.push(cur), (cur = '')
      for (let i = 0; i < line.length; i += size) out.push(line.slice(i, i + size))
      continue
    }
    if (cur && cur.length + 1 + line.length > size) {
      out.push(cur)
      cur = line
    } else cur = cur ? cur + '\n' + line : line
  }
  if (cur) out.push(cur)
  return out
}

/** Text an Ueberschriften (#, ===/---) und Leerzeilen in Abschnitte <= size schneiden; max. LEARN_MAX_CHUNKS_PER_FILE. */
export function chunkText(text: string, size = LEARN_CHUNK_CHARS, maxChunks = LEARN_MAX_CHUNKS_PER_FILE): ChunkResult {
  const t = text.replace(/\r\n?/g, '\n').trim()
  if (!t) return { chunks: [], dropped: 0 }
  // Bloecke: Ueberschrift beginnt immer einen neuen Block; Leerzeilen trennen Absaetze.
  const blocks: string[] = []
  let cur: string[] = []
  const flush = (): void => {
    const b = cur.join('\n').trim()
    if (b) blocks.push(b)
    cur = []
  }
  const lines = t.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const next = lines[i + 1] ?? ''
    const isHeading = /^#{1,6}\s/.test(line) || (/^\S/.test(line) && /^(=+|-{3,})\s*$/.test(next))
    if (isHeading) flush()
    if (!line.trim()) {
      flush()
      continue
    }
    cur.push(line)
  }
  flush()
  // Bloecke zu Abschnitten <= size zusammenfuegen; ein Abschnitt endet vor der naechsten Ueberschrift, wenn er > size/2 ist.
  const chunks: string[] = []
  let acc = ''
  for (const b of blocks) {
    const parts = b.length > size ? splitLong(b, size) : [b]
    for (const p of parts) {
      const heading = /^#{1,6}\s/.test(p)
      if (acc && (acc.length + 2 + p.length > size || (heading && acc.length > size / 2))) {
        chunks.push(acc)
        acc = p
      } else acc = acc ? acc + '\n\n' + p : p
    }
  }
  if (acc) chunks.push(acc)
  const dropped = Math.max(0, chunks.length - maxChunks)
  return { chunks: chunks.slice(0, maxChunks), dropped }
}

// ---- URLs ----

export interface FoundUrl {
  url: string
  context: string // Zeile/Satz, in dem die URL steht (<= 200 Zeichen)
  description?: string // Markdown-Linktext [text](url)
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]}]+/g

function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:!?]+$/, '').replace(/[)\]]+$/, '')
}

/** http(s)-URLs mit Kontextzeile; Dubletten raus; Markdown-Linktext als Beschreibung. */
export function extractUrls(text: string): FoundUrl[] {
  const out: FoundUrl[] = []
  const seen = new Set<string>()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const mdLinks = new Map<string, string>()
    for (const m of line.matchAll(/\[([^\]]{1,120})\]\((https?:\/\/[^)\s]+)\)/g)) mdLinks.set(cleanUrl(m[2]), m[1].trim())
    for (const m of line.matchAll(URL_RE)) {
      const url = cleanUrl(m[0])
      if (!url || seen.has(url)) continue
      try {
        new URL(url)
      } catch {
        continue
      }
      seen.add(url)
      const context = line.replace(/\s+/g, ' ').slice(0, 200)
      const description = mdLinks.get(url)
      out.push(description ? { url, context, description } : { url, context })
    }
  }
  return out
}

export function urlHost(url: string): string {
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, '').slice(0, 40)
  } catch {
    return 'quelle'
  }
}

/** Titel fuer einen Link ohne Beschreibung: Host + Pfad (gekuerzt). */
export function linkFallbackTitle(url: string): string {
  try {
    const u = new URL(url)
    const path = u.pathname.replace(/\/+$/, '')
    return (u.host.replace(/^www\./, '') + (path && path !== '/' ? path : '')).slice(0, 120)
  } catch {
    return url.slice(0, 120)
  }
}

// ---- Prompt ----

export const LEARN_FILE_SYSTEM =
  'Du bist der Lernspeicher eines lokalen Coding-Agenten. Der Benutzer hat Notizen und Erkenntnisse aus anderen Quellen gesammelt. ' +
  'Aus dem gegebenen Textabschnitt ziehst du, was beim Programmieren dauerhaft hilft. Drei Arten, eine Zeile je Eintrag, Deutsch:\n' +
  'REGEL: <ein Satz> – wiederverwendbare Arbeitsregel, Falle oder Best Practice.\n' +
  'FAKT: <nachprüfbare Aussage> (Quelle: <datei>#<abschnitt>) – Signaturen, Konstanten, Versionen, Befehle, Pfade; nur was wörtlich im Abschnitt steht.\n' +
  'LINK: <url> – <wofür die Seite gut ist> – nur URLs, die im Abschnitt stehen.\n' +
  'Höchstens 6 Einträge. Nichts Triviales, nichts Geratenes, keine Aufgabenbeschreibungen, keine Einleitung, kein Markdown. ' +
  'Gibt es nichts Brauchbares, antworte nur: KEINE'

/** Benutzer-Nachricht fuer einen Abschnitt. mode filtert: regeln -> nur REGEL/LINK, fakten -> nur FAKT/LINK. */
export function buildLearnPrompt(chunk: string, fileName: string, mode: LearnMode = 'beides', chunkIndex = 1, chunkCount = 1): string {
  const want =
    mode === 'regeln' ? 'Nur REGEL- und LINK-Zeilen (keine FAKT-Zeilen).' : mode === 'fakten' ? 'Nur FAKT- und LINK-Zeilen (keine REGEL-Zeilen).' : 'REGEL-, FAKT- und LINK-Zeilen.'
  return (
    `Datei: ${fileName} (Abschnitt ${chunkIndex}/${chunkCount}; Quellenangabe für Fakten: ${fileName}#${chunkIndex})\n` +
    `Gewünscht: ${want}\n\n` +
    `--- Abschnitt ---\n${chunk}\n--- Ende ---\n\nEinträge (REGEL: … / FAKT: … (Quelle: …) / LINK: <url> – … oder KEINE):`
  )
}

// ---- Antwort parsen ----

export interface ParsedLearn {
  rules: string[]
  facts: { fact: string; source: string }[]
  links: { url: string; description: string }[]
}

function stripPaths(s: string): string {
  // Privatsphaere: keine Laufwerks-/Unix-Pfade des Benutzers im Lernspeicher
  return s
    .replace(/[A-Za-z]:[\\/][^\s'"()]+/g, '')
    .replace(/(?:^|\s)\/(?:[\w.-]+\/)+[\w.-]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanLine(s: string): string {
  return s.replace(/^["„“'*]+|["“”'*]+$/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * Zeilen REGEL:/FAKT:/LINK: aus der Modellantwort. defaultSource ergaenzt eine fehlende Quellenangabe bei Fakten
 * (z. B. "notizen.md#2"); ohne defaultSource wird ein Fakt ohne Quelle verworfen. Max. 6 Eintraege.
 */
export function parseLearnLines(text: string, defaultSource?: string): ParsedLearn {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '')
  const out: ParsedLearn = { rules: [], facts: [], links: [] }
  let n = 0
  for (const raw of t.split(/\r?\n/)) {
    if (n >= 6) break
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])?\s*/, '').replace(/\*\*/g, '').trim()
    let m = /^REGEL\s*:\s*(.+)$/i.exec(line)
    if (m) {
      const r = stripPaths(cleanLine(m[1])).slice(0, 300)
      if (r && !/^keine\b/i.test(r) && isUsefulRule(r) && !out.rules.includes(r)) out.rules.push(r), n++
      continue
    }
    m = /^FAKT\s*:\s*(.+)$/i.exec(line)
    if (m) {
      let body = cleanLine(m[1])
      let source = ''
      const q = /\s*\((?:Quelle|Source)\s*:\s*([^)]+)\)\s*\.?\s*$/i.exec(body)
      if (q) {
        source = q[1].trim().slice(0, 200)
        body = body.slice(0, q.index).trim()
      } else if (defaultSource) source = defaultSource
      body = body.replace(/\s+/g, ' ').slice(0, 300)
      if (body.split(/\s+/).length >= 4 && source && !out.facts.some((f) => f.fact === body)) out.facts.push({ fact: body, source }), n++
      continue
    }
    m = /^LINK\s*:\s*<?(https?:\/\/[^\s>]+)>?\s*(?:[–—-]+\s*)?(.*)$/i.exec(line)
    if (m) {
      const url = cleanUrl(m[1])
      const description = cleanLine(m[2]).replace(/^[–—-]\s*/, '').slice(0, 120)
      if (url && !out.links.some((l) => l.url === url)) out.links.push({ url, description }), n++
    }
  }
  return out
}

// ---- Lernen ----

export type ProgressFn = (p: LearnProgress) => void

interface LearnTarget {
  label: string // fuer Quellenangaben: Dateiname oder URL
  text: string
  maxChunks: number
  extraTags: string[] // z. B. quelle:<host> bei URLs
}

function isDuplicate(text: string, existing: MemoryPoint[], fresh: MemoryPoint[]): boolean {
  return existing.some((p) => ruleOverlap(text, p.title) >= LEARN_FILE_OVERLAP) || fresh.some((p) => ruleOverlap(text, p.title) >= LEARN_FILE_OVERLAP)
}

/** Vorhandenen Link-Punkt (gleiche URL im Body) finden. */
export function findLinkPoint(points: MemoryPoint[], url: string): MemoryPoint | undefined {
  const needle = `URL: ${url}`
  return points.find((p) => p.tags.includes(LEARN_TAG_LINK) && p.body.split(/\r?\n/).some((l) => l.trim() === needle))
}

/**
 * Eine Datei lernen. Je Abschnitt ein Modellaufruf (ohne Nachdenken, Temperatur 0, max. 600 Token).
 * Speichert Regeln (Tags importiert, datei:<name>, regel), Fakten (…, fakt, unverifiziert) und Referenz-Links
 * (importiert, link, quelle:<host>; Titel = Beschreibung oder Host+Pfad; Body = URL/Kontext/Aus Datei).
 * followUrls: bis maxUrls URLs laden (Timeout 20 s, Fehler nur zaehlen) und bis 3 Abschnitte je Seite lernen.
 * Wirft nie: Fehler stehen in result.error.
 */
export async function learnFromFile(
  memory: MemoryApi,
  model: ModelConfig,
  absPath: string,
  opts: LearnFileOptions = {},
  onProgress?: ProgressFn,
  fetchPage: FetchPageFn = defaultFetchPage,
  signal?: AbortSignal,
  position: { fileIndex: number; fileCount: number } = { fileIndex: 1, fileCount: 1 }
): Promise<LearnFileResult> {
  const result: LearnFileResult = { file: absPath, chunks: 0, rules: 0, facts: 0, links: 0, urlsFollowed: 0, skippedDuplicates: 0, points: [] }
  const mode: LearnMode = opts.mode ?? 'beides'
  const maxPoints = Math.max(1, opts.maxPoints ?? LEARN_MAX_POINTS_PER_FILE)
  const project = opts.project ?? null
  const fileName = basename(absPath)
  const report = (p: Omit<LearnProgress, 'file' | 'fileIndex' | 'fileCount'>): void => onProgress?.({ file: absPath, ...position, ...p })

  let learnable: Learnable
  report({ chunk: 0, chunks: 0, phase: 'lesen', message: `Lese ${fileName} …` })
  try {
    learnable = await readLearnable(absPath)
  } catch (e) {
    result.error = (e as Error).message
    report({ chunk: 0, chunks: 0, phase: 'fehler', message: result.error })
    return result
  }
  const fileTag = LEARN_TAG_FILE_PREFIX + fileName.toLowerCase().slice(0, 60)
  const existing = memory.list?.() ?? []
  const fresh: MemoryPoint[] = []
  const notes: string[] = []
  const full = () => fresh.length >= maxPoints

  const saveRule = (rule: string, extraTags: string[], sourceLabel: string): void => {
    if (full() || mode === 'fakten') return
    if (isDuplicate(rule, existing, fresh)) {
      result.skippedDuplicates++
      return
    }
    const title = rule.replace(/[.!?]+$/, '').slice(0, 120)
    const body = `${rule}\nAus Datei: ${sourceLabel}`
    fresh.push(memory.remember({ title, body, tags: [LEARN_TAG_IMPORTED, fileTag, LEARN_TAG_RULE, ...extraTags], project }))
    result.rules++
  }
  const saveFact = (fact: string, source: string, extraTags: string[]): void => {
    if (full() || mode === 'regeln') return
    if (isDuplicate(fact, existing, fresh)) {
      result.skippedDuplicates++
      return
    }
    const title = fact.replace(/[.!?]+$/, '').slice(0, 120)
    const body = `${fact}\nQuelle: ${source}\nStand: aus der Datei übernommen, noch nicht per verify bestätigt`
    fresh.push(memory.remember({ title, body, tags: [LEARN_TAG_IMPORTED, fileTag, LEARN_TAG_FACT, LEARN_TAG_UNVERIFIED, ...extraTags], project }))
    result.facts++
  }
  const saveLink = (url: string, description: string, context: string): void => {
    const dup = findLinkPoint(existing, url) ?? findLinkPoint(fresh, url)
    if (dup) {
      result.skippedDuplicates++
      if (!dup.body.includes(`Aus Datei: ${fileName}`) && !fresh.includes(dup)) {
        // vorhandener Punkt bekommt diese Datei im Body ergaenzt
        const updated = memory.remember({ title: dup.title, body: `${dup.body}\nAus Datei: ${fileName}`, tags: [...dup.tags, fileTag] })
        Object.assign(dup, updated)
      }
      return
    }
    if (full()) return
    const title = (description || linkFallbackTitle(url)).slice(0, 120)
    const body = `URL: ${url}\nKontext: ${context || '-'}\nAus Datei: ${fileName}`
    fresh.push(memory.remember({ title, body, tags: [LEARN_TAG_IMPORTED, LEARN_TAG_LINK, LEARN_TAG_SOURCE_PREFIX + urlHost(url), fileTag], project }))
    result.links++
  }

  const fileUrls = extractUrls(learnable.text)
  const urlDescriptions = new Map<string, string>()
  for (const u of fileUrls) if (u.description) urlDescriptions.set(u.url, u.description)

  const learnTarget = async (target: LearnTarget, phase: 'lernen' | 'urls', factSource: (i: number) => string): Promise<void> => {
    const { chunks, dropped } = chunkText(target.text, LEARN_CHUNK_CHARS, target.maxChunks)
    if (phase === 'lernen') result.chunks = chunks.length
    if (dropped > 0) notes.push(`${target.label}: ${dropped} Abschnitt(e) nicht gelernt (Grenze ${target.maxChunks} je ${phase === 'lernen' ? 'Datei' : 'Seite'})`)
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) throw new Error('Abgebrochen.')
      if (full()) {
        notes.push(`${target.label}: Punktgrenze ${maxPoints} erreicht, ${chunks.length - i} Abschnitt(e) übersprungen`)
        break
      }
      report({ chunk: i + 1, chunks: chunks.length, phase, message: `Lerne ${phase === 'lernen' ? fileName : target.label} (Abschnitt ${i + 1}/${chunks.length}) …` })
      const res = await chatCompletion(
        {
          model: { ...ruhig(model), maxTokens: LEARN_FILE_MAX_TOKENS },
          messages: [
            { role: 'system', content: LEARN_FILE_SYSTEM, createdAt: Date.now() },
            { role: 'user', content: buildLearnPrompt(chunks[i], target.label, mode, i + 1, chunks.length), createdAt: Date.now() }
          ],
          signal,
          stream: false,
          noThinking: true,
          reasoningBudget: 0,
          cacheTag: 'Lernen aus Datei'
        },
        {}
      )
      const parsed = parseLearnLines(res.content, factSource(i + 1))
      for (const r of parsed.rules) saveRule(r, target.extraTags, target.label)
      for (const f of parsed.facts) saveFact(f.fact, f.source, target.extraTags)
      // LINK-Zeilen nur fuer URLs, die wirklich im Abschnitt stehen (nichts Geratenes)
      for (const l of parsed.links) if (l.description && chunks[i].includes(l.url)) urlDescriptions.set(l.url, l.description)
    }
  }

  try {
    await learnTarget({ label: fileName, text: learnable.text, maxChunks: LEARN_MAX_CHUNKS_PER_FILE, extraTags: [] }, 'lernen', (i) => `${fileName}#${i}`)
    // Referenz-Links: alle URLs der Datei (Beschreibung vom Modell oder Markdown-Linktext, sonst Host+Pfad)
    for (const u of fileUrls) saveLink(u.url, urlDescriptions.get(u.url) ?? '', u.context)

    const follow = opts.followUrls === true
    const maxUrls = Math.max(0, opts.maxUrls ?? LEARN_DEFAULT_MAX_URLS)
    if (follow && maxUrls > 0 && fileUrls.length) {
      let failed = 0
      for (const u of fileUrls.slice(0, maxUrls)) {
        if (signal?.aborted) throw new Error('Abgebrochen.')
        if (full()) break
        report({ chunk: 0, chunks: 0, phase: 'urls', message: `Lade ${u.url} …` })
        let page: WebFetchResult
        try {
          page = await fetchPage(u.url, { maxChars: LEARN_CHUNK_CHARS * LEARN_URL_MAX_CHUNKS, timeoutSec: LEARN_URL_TIMEOUT_SEC, signal })
        } catch {
          failed++
          continue
        }
        if (!page.text.trim()) {
          failed++
          continue
        }
        result.urlsFollowed++
        const host = urlHost(u.url)
        await learnTarget({ label: u.url, text: page.text, maxChunks: LEARN_URL_MAX_CHUNKS, extraTags: [LEARN_TAG_SOURCE_PREFIX + host] }, 'urls', () => u.url)
      }
      if (failed) notes.push(`${failed} URL(s) nicht geladen`)
    }
  } catch (e) {
    result.error = (e as Error).message
    result.points = fresh
    report({ chunk: 0, chunks: result.chunks, phase: 'fehler', message: result.error })
    return result
  }

  result.points = fresh
  const summary = `${fileName}: ${result.rules} Regeln, ${result.facts} Fakten, ${result.links} Links (${result.urlsFollowed} URLs gelesen), ${result.skippedDuplicates} Dubletten` + (notes.length ? ` – ${notes.join('; ')}` : '')
  report({ chunk: result.chunks, chunks: result.chunks, phase: 'fertig', message: summary })
  return result
}

/** Eine Zeile je Datei fuer Tool-Ausgabe und Toasts. */
export function formatLearnResult(r: LearnFileResult): string {
  const name = basename(r.file)
  if (r.error && !r.points.length) return `${name}: Fehler – ${r.error}`
  const line = `${name}: ${r.rules} Regeln, ${r.facts} Fakten, ${r.links} Links (${r.urlsFollowed} URLs gelesen), ${r.skippedDuplicates} Dubletten`
  return r.error ? `${line} – abgebrochen: ${r.error}` : line
}
