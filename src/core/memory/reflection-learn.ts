// Gewinner-Gedanke: "Der Gedanke, der zu Gruen gefuehrt hat" wird ein Wissenspunkt.
// Der Agent schreibt pro Lauf jede Reflexion (Hypothese/Beleg/Aenderung) mit dem Fingerabdruck des roten verify mit, auf das sie
// antwortet. Wird verify danach gruen, ist die LETZTE Reflexion der Gewinner; fruehere Hypothesen zum selben Fehler-Fingerabdruck
// sind "falsche Faehrten". Daraus entsteht ohne Modellaufruf ein Wissenspunkt (Tags reflexion + compiler + fehler:<key> +
// fingerprint:<key>), gleicher Fingerabdruck -> derselbe Punkt wird aktualisiert (auch ein frueher von learnFromFix angelegter).
// Rein bis auf memory.remember/list.
import type { MemoryApi, MemoryPoint, Reflection } from '../types'
import { HARNESS_KNOWN_FIX_PREFIX } from '../types'
import { sameHypothesis } from '../review/reflection'
import { coreErrorText, errorKey, findByErrorKey, isFormulatedRule, learnTags, type LearnResult, type ProjectKind } from './learn'

export const REFLECTION_TAG = 'reflexion'
export const FINGERPRINT_TAG_PREFIX = 'fingerprint:'
const WRONG_LABEL = 'Nicht die Ursache war:'
const MAX_WRONG = 5

export interface ReflectionRecord extends Reflection {
  key: string // Fehler-Fingerabdruck (errorKey) des roten verify, auf das die Reflexion antwortet
}

const cut = (t: string, n: number): string => {
  const s = t.replace(/\s+/g, ' ').trim()
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
// Privatsphaere wie cleanRule: keine absoluten Pfade im Lernspeicher
const noPaths = (t: string): string => t.replace(/[A-Za-z]:[\\/][^\s'"()]+/g, '').replace(/(?:^|\s)\/(?:[\w.-]+\/)+[\w.-]*/g, ' ')

/** Gewinner (letzte Reflexion) und falsche Faehrten (fruehere, gleicher Fingerabdruck, andere Hypothese). null ohne Reflexion. */
export function pickWinner(records: ReflectionRecord[]): { winner: ReflectionRecord; wrong: string[] } | null {
  if (!records.length) return null
  const winner = records[records.length - 1]
  const wrong: string[] = []
  for (const r of records.slice(0, -1)) {
    if (r.key !== winner.key || sameHypothesis(r.hypothesis, winner.hypothesis)) continue
    if (!wrong.some((w) => sameHypothesis(w, r.hypothesis))) wrong.push(r.hypothesis)
  }
  return { winner, wrong }
}

/** Erste echte Fehlerzeile (ohne Pfade), gekuerzt - das Fehlerbild fuer Titel und Symptom. */
export function symptomLine(errorOutput: string): string {
  return cut(coreErrorText(errorOutput), 160)
}

/** Fruehere falsche Faehrten aus einem vorhandenen Punkt lesen. */
export function storedWrongTracks(p: MemoryPoint | undefined): string[] {
  const m = p ? new RegExp(`^${WRONG_LABEL}\\s*(.+)$`, 'm').exec(p.body) : null
  return m ? m[1].split(' | ').map((s) => s.trim()).filter((s) => s && s !== '-') : []
}

/** Titel, Text und Tags des Wissenspunkts (ohne Speichern). */
export function buildReflectionPoint(
  records: ReflectionRecord[],
  errorOutput: string,
  files: string[],
  kind: ProjectKind,
  existing?: MemoryPoint
): { title: string; body: string; tags: string[] } | null {
  const pick = pickWinner(records)
  if (!pick) return null
  const key = errorKey(errorOutput)
  const symptom = symptomLine(errorOutput)
  const hyp = cut(noPaths(pick.winner.hypothesis), 200)
  const wrong = [...storedWrongTracks(existing), ...pick.wrong.map((w) => cut(noPaths(w), 160))]
    .filter((w, i, a) => !sameHypothesis(w, hyp) && a.findIndex((x) => sameHypothesis(x, w)) === i)
    .slice(-MAX_WRONG)
  // Welle 57: Titel = der Fehler selbst (Symptom) als vollstaendiger Satz; Messzeilen wie
  // „exit in 1428ms" oder Trennlinien („⎯⎯ failed suites ⎯⎯") taugen nicht als Titel -> „Fehler".
  const title = (existing?.title ?? `${cut(isFormulatedRule(symptom) ? symptom : 'Fehler', 70)}: Ursache war ${hyp}`).replace(/[.!?]+$/, '').slice(0, 120)
  const body = [
    `Symptom: ${symptom || '-'}`,
    `Gewinner-Hypothese: ${hyp}`,
    `Beleg: ${cut(noPaths(pick.winner.evidence), 200)}`,
    `Änderung: ${cut(noPaths(pick.winner.change), 240)}`,
    `${WRONG_LABEL} ${wrong.length ? wrong.join(' | ') : '-'}`,
    `Dateien: ${files.length ? files.slice(0, 6).join(', ') : '-'}`,
    `Fehlerkern: ${coreErrorText(errorOutput) || '-'}`
  ].join('\n')
  const tags = [...learnTags(kind, key), REFLECTION_TAG, FINGERPRINT_TAG_PREFIX + key]
  return { title, body, tags }
}

/** Wissenspunkt speichern (gleicher Fingerabdruck -> vorhandener Punkt wird aktualisiert). */
export function learnFromReflections(
  memory: MemoryApi,
  kind: ProjectKind,
  records: ReflectionRecord[],
  errorOutput: string,
  files: string[],
  project: string | null
): LearnResult | null {
  const existing = findByErrorKey(memory, errorKey(errorOutput))
  const p = buildReflectionPoint(records, errorOutput, files, kind, existing)
  if (!p) return null
  const point = memory.remember({ ...p, tags: [...new Set([...(existing?.tags ?? []), ...p.tags])], project })
  return { point, merged: !!existing }
}

/** Relative Dateinamen aus den Aenderungsbeschreibungen (describeChange: "<pfad> neu geschrieben ..." / "<pfad> Zeilen ..."). */
export function changedFiles(changes: string[]): string[] {
  const out: string[] = []
  for (const c of changes) {
    const m = /^(\S+) (?:neu geschrieben|Zeilen)/.exec(c)
    const f = m ? noPaths(m[1]).trim() : ''
    if (f && !out.includes(f)) out.push(f)
  }
  return out
}

/** Harness-Hinweis fuer einen Reflexions-Punkt: zuerst der Gewinner-Gedanke, dann die falschen Faehrten. null = kein Reflexions-Punkt. */
export function reflectionHint(p: MemoryPoint, what: string, fingerprint: string, date: string): string | null {
  if (!p.tags.includes(REFLECTION_TAG)) return null
  const line = (label: string): string => (new RegExp(`^${label}\\s*(.+)$`, 'm').exec(p.body)?.[1] ?? '').trim()
  const hyp = line('Gewinner-Hypothese:')
  if (!hyp) return null
  const change = line('Änderung:')
  const wrong = storedWrongTracks(p)
  return `${HARNESS_KNOWN_FIX_PREFIX}: ${what} („${fingerprint}“) wurde am ${date} schon einmal behoben. Prüfe zuerst: ${hyp}${change ? ` (damals geändert: ${change})` : ''}.` +
    (wrong.length ? ` Nicht die Ursache war damals: ${wrong.join('; ')} – diese Fährten nicht erneut verfolgen.` : '') +
    ' Prüfe, ob das hier passt, und wende es gezielt an, statt neu zu suchen.'
}
