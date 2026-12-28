// Welle 12c Baustein 8: Fehler-Fingerabdruck -> bekannte Loesung.
// learnFromFix (learn.ts) speichert nach rot -> gruen eine Regel mit Tag "fehler:<key>" (key = Hash des normalisierten Fehlerkerns)
// und der Zeile "Fehlerkern: …" im Text. Ist verify spaeter wieder rot, bildet der Harness dieselben Fingerabdruecke (bis zu drei
// verschiedene Fehlerzeilen der Ausgabe) und sucht im Lernspeicher: erst exakt ueber den Tag, dann sehr aehnliche Fehlerkerne
// (Wortueberschneidung). Treffer -> Harness-Hinweis "gleicher Fehler wurde am … so geloest: …". Rein, ohne Datei-/Netzzugriff.
import { createHash } from 'node:crypto'
import type { KnownFix, MemoryApi, MemoryPoint } from '../types'
import { HARNESS_KNOWN_FIX_PREFIX } from '../types'
import { reflectionHint } from './reflection-learn'
import { coreErrorText, ERROR_TAG_PREFIX, LEARN_TAG, normalizeErrorLine, STRONG_ERROR_RE } from './learn'

/** Ab dieser Wortueberschneidung (Jaccard) gilt ein gespeicherter Fehlerkern als "sehr aehnlich". */
export const KNOWN_FIX_MIN_SIMILARITY = 0.75
const MIN_CORE_CHARS = 12

const keyOf = (core: string): string => createHash('sha256').update(core).digest('hex').slice(0, 12)

/**
 * Fingerabdruecke einer roten Ausgabe: zuerst der Fehlerkern wie im Lernspeicher (coreErrorText), dann weitere verschiedene
 * Fehlerzeilen (hoechstens max). Pfade, Dateinamen, Zeilen- und Spaltennummern sind entfernt.
 */
export function errorFingerprints(output: string, max = 3): { core: string; key: string }[] {
  const cores: string[] = []
  const first = coreErrorText(output)
  if (first) cores.push(first)
  for (const raw of output.split(/\r?\n/)) {
    if (cores.length >= max) break
    const l = raw.trim()
    if (!l || /^VERIFY (ROT|GRÜN)/.test(l) || /^\$ /.test(l) || /^\[exit/.test(l) || !STRONG_ERROR_RE.test(l)) continue
    const c = normalizeErrorLine(l)
    if (c.length >= MIN_CORE_CHARS && !cores.includes(c)) cores.push(c)
  }
  return cores.filter((c) => c.length >= MIN_CORE_CHARS).map((core) => ({ core, key: keyOf(core) }))
}

const words = (t: string): Set<string> => new Set(t.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [])

/** Wortueberschneidung (Jaccard) zweier Fehlerkerne, 0..1. */
export function coreSimilarity(a: string, b: string): number {
  const A = words(a)
  const B = words(b)
  if (!A.size || !B.size) return 0
  let n = 0
  for (const w of A) if (B.has(w)) n++
  return n / (A.size + B.size - n)
}

/** Gespeicherter Fehlerkern eines gelernten Punkts ("Fehlerkern: …" im Text). */
export function storedCore(p: MemoryPoint): string {
  const m = /^Fehlerkern:\s*(.+)$/m.exec(p.body)
  const c = (m?.[1] ?? '').trim()
  return c === '-' ? '' : c
}

/**
 * Bekannte Loesung zur roten Ausgabe. exact = gleicher Fingerabdruck (Tag fehler:<key>), sonst aehnlichster Fehlerkern
 * >= KNOWN_FIX_MIN_SIMILARITY. skip = schon gezeigte Punkt-IDs (je Lauf nur einmal). Projekt: gleicher Ordner vor allgemein.
 */
export function findKnownFix(memory: MemoryApi | undefined, output: string, project: string | null, skip: ReadonlySet<string> = new Set()): KnownFix | null {
  const list = (memory?.list?.() ?? []).filter((p) => p.tags.includes(LEARN_TAG) && !skip.has(p.id))
  if (!list.length) return null
  const prints = errorFingerprints(output)
  if (!prints.length) return null
  const rank = (p: MemoryPoint): number => (p.project === project ? 2 : p.project === null ? 1 : 0)
  for (const fp of prints) {
    const exact = list.filter((p) => p.tags.includes(ERROR_TAG_PREFIX + fp.key)).sort((a, b) => rank(b) - rank(a) || b.updatedAt - a.updatedAt)
    if (exact.length) return { point: exact[0], exact: true, fingerprint: fp.core }
  }
  let best: { p: MemoryPoint; sim: number; core: string } | null = null
  for (const fp of prints) {
    for (const p of list) {
      const sc = storedCore(p)
      if (sc.length < MIN_CORE_CHARS) continue
      const sim = coreSimilarity(fp.core, sc)
      if (sim < KNOWN_FIX_MIN_SIMILARITY) continue
      if (!best || sim > best.sim || (sim === best.sim && (rank(p) > rank(best.p) || (rank(p) === rank(best.p) && p.updatedAt > best.p.updatedAt)))) best = { p, sim, core: fp.core }
    }
  }
  return best ? { point: best.p, exact: false, fingerprint: best.core } : null
}

/** Datum TT.MM.JJJJ (Ortszeit). */
export function fixDate(ms: number): string {
  const d = new Date(ms)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`
}

/** Harness-Hinweis mit der gelernten Loesung (ohne die Zeile "Fehlerkern:"). */
export function knownFixNote(fix: KnownFix): string {
  const rule = fix.point.body.replace(/^Fehlerkern:.*$/m, '').replace(/\s+/g, ' ').trim() || fix.point.title
  const fp = fix.fingerprint.length > 140 ? fix.fingerprint.slice(0, 139) + '…' : fix.fingerprint
  const what = fix.exact ? 'Derselbe Fehler' : 'Ein sehr ähnlicher Fehler'
  // Gewinner-Gedanke aus einer Reflexion: "pruefe zuerst ...; nicht ..."
  const hint = reflectionHint(fix.point, what, fp, fixDate(fix.point.updatedAt))
  if (hint) return hint
  return `${HARNESS_KNOWN_FIX_PREFIX}: ${what} („${fp}“) wurde am ${fixDate(fix.point.updatedAt)} schon einmal behoben. Gelernte Lösung: ${rule.slice(0, 600)} Prüfe zuerst, ob sie hier passt, und wende sie gezielt an, statt neu zu suchen.`
}
