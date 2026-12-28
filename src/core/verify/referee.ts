// Welle 19 Punkte 3-4: Schiedsrichter und Vertrauensbericht des unabhaengigen Pruefers.
// Schiedsrichter = dritter frischer Kontext (System + eine Benutzernachricht, keine Werkzeuge). Er sieht NUR die Aufgabe, den roten
// Test, die Fehlermeldung und die betroffene Code-Stelle (aus der Ausgabe gezogen) und urteilt per Schema:
//   code_falsch -> der Entwickler-Agent fixt (normaler Lauf mit dem Befund als Auftrag), danach laufen alle Prueftests erneut
//   test_falsch -> der Test wird verworfen, die Begruendung kommt in den Bericht
//   mehrdeutig  -> der Benutzer wird gefragt (Karte am PC und in der App)
// Hoechstens PRUEFER_MAX_ROUNDS Runden; die Schleifen-Bremse (gleiche Fehlerausgabe nach einem Fix) bricht vorher ab.
// Ergebnis rot/gruen kommt immer aus der echten Ausfuehrung (pruefer-run.ts), nie aus dem Urteil.
// Alles hier ist ohne Electron und ohne Modell testbar (Ablauf mit eingespeisten Abhaengigkeiten).
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { ChatMessage, PrueferAnswer, PrueferFileResult, PrueferQuestion, PrueferResult, RefereeKind, RefereeVerdict, TrustLevel, TrustReport } from '../types'
import { PRUEFER_DIR, PRUEFER_MAX_ROUNDS, TRUST_LEVEL_TEXT } from '../types'
import { parseErrorSites } from './errorsites'
import { prueferDir, readManifest, writeManifest, type ProjectBaseline } from './pruefer-guard'
import { discardPrueferTest } from './pruefer-manage'
import { normLoopText, textSimilarity, LOOP_SIMILARITY } from '../review/loop-brake'
import { missingToolText } from './project-profile'
import { isWindows } from '../platform'
import { maybeCodeFault, newRepairState, repairTechnical, PRUEFER_MAX_REPAIRS, TECH_KIND_TEXT, type RepairRequest, type RepairState } from './test-repair'
import { parseBlindTests } from './blind-tester'
import { langOf, outlineOf } from '../context/outline'

export const REFEREE_TEST_MAX = 6000
export const REFEREE_OUTPUT_MAX = 4000
export const REFEREE_CODE_MAX = 6000
const CODE_CONTEXT = 12

export const REFEREE_SYSTEM = [
  'Du bist ein unparteiischer Schiedsrichter. Ein unabhängiger Test ist rot. Du entscheidest, ob der Code oder der Test falsch ist.',
  'Maßstab ist allein die Aufgabe des Benutzers. Lässt die Aufgabe beide Lesarten zu, ist das Urteil mehrdeutig – rate nicht.',
  'Du hast keine Werkzeuge. Antworte nur mit dem verlangten JSON.'
].join('\n')

const isPrueferFile = (f: string): boolean => f.replace(/\\/g, '/').startsWith(PRUEFER_DIR + '/')
const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, max) + `\n… (gekürzt, ${s.length - max} Zeichen)` : s)
const tailClip = (s: string, max: number): string => (s.length > max ? `… (gekürzt)\n` + s.slice(-max) : s)

/** Fehlerausgabe einer Testdatei (alle Schritte, die nicht gruen waren; sonst der letzte). */
export function failureOutput(r: PrueferFileResult): string {
  const bad = r.steps.filter((s) => s.code !== 0 || s.timedOut)
  const steps = bad.length ? bad : r.steps.slice(-1)
  const text = steps.map((s) => `$ ${s.command}\n(Exit-Code ${s.timedOut ? 'Zeitlimit' : s.code})\n${s.output}`).join('\n\n')
  return [r.reason ?? '', text].filter(Boolean).join('\n')
}

const indentOf = (l: string): number => (l.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length

/** Umschliessender Block der Fehlerzeile (Funktion/Methode, nach Einrueckung), hoechstens +-CODE_CONTEXT*2 Zeilen.
 *  Nur diese eine Stelle, keine Nachbarfunktionen (der Schiedsrichter soll nicht den ganzen Code sehen). 1-basiert, inklusiv. */
export function enclosingBlock(lines: string[], line: number): [number, number] {
  const i = Math.min(Math.max(line - 1, 0), Math.max(lines.length - 1, 0))
  const eInd = indentOf(lines[i] ?? '')
  let start = i
  if (eInd > 0) {
    for (let k = i - 1; k >= 0 && i - k <= CODE_CONTEXT * 2; k--) {
      if (!lines[k]!.trim()) continue
      start = k
      if (indentOf(lines[k]!) < eInd) break
    }
  }
  const sInd = indentOf(lines[start] ?? '')
  let end = i
  for (let k = i + 1; k < lines.length && k - i <= CODE_CONTEXT * 2; k++) {
    const l = lines[k]!
    if (l.trim() && indentOf(l) <= sInd) {
      if (/^\s*(?:[}\])]|end\b)/.test(l)) end = k
      break
    }
    end = k
  }
  while (end > i && !lines[end]!.trim()) end--
  return [start + 1, end + 1]
}

/** Betroffene Code-Stellen aus der Fehlerausgabe (Datei:Zeile ausserhalb von .forge/pruefer/, nur der umschliessende Block). */
export function codeSitesFor(cwd: string, output: string, max = REFEREE_CODE_MAX): string {
  // node --test (TAP) schreibt Stack-Zeilen ohne "at " und mit file:///C:/... (Windows) - fuer die Stellen-Erkennung angleichen
  const norm = output
    .replace(/file:\/\/\/([A-Za-z]:)/g, '$1')
    .replace(/^(\s*)(?!at\s)([^\s(][^(\n]*?)\s\(((?:file:\/\/)?[^()\n]+:\d+:\d+)\)\s*$/gm, '$1at $2 ($3)')
  const sites = parseErrorSites(norm, cwd, 6).filter((s) => !isPrueferFile(relative(cwd, s.file).split(sep).join('/')))
  const out: string[] = []
  let used = 0
  const seen = new Set<string>()
  for (const s of sites) {
    const rel = relative(cwd, s.file).split(sep).join('/')
    const key = `${rel}:${Math.floor(s.line / (CODE_CONTEXT * 2))}`
    if (seen.has(key)) continue
    seen.add(key)
    let lines: string[]
    try {
      lines = readFileSync(s.file, 'utf8').replace(/\r\n/g, '\n').split('\n')
    } catch {
      continue
    }
    const [lo, hi] = enclosingBlock(lines, s.line)
    const block = `--- ${rel} (Zeilen ${lo}-${hi}) ---\n` + lines.slice(lo - 1, hi).map((l, i) => `${String(lo + i).padStart(4)}${lo + i === s.line ? '>' : ' '} ${l}`).join('\n')
    if (used + block.length > max) break
    used += block.length
    out.push(block)
  }
  return out.join('\n\n')
}

/** Nachrichten des Schiedsrichters (frischer Kontext). */
export function refereeMessages(task: string, file: string, testContent: string, failure: string, code: string): ChatMessage[] {
  const now = Date.now()
  const user = [
    `Aufgabe des Benutzers (Original):\n${task.trim().slice(0, 4000)}`,
    `Roter Test (${file}, vom unabhängigen Prüfer nur aus der Aufgabe geschrieben):\n\`\`\`\n${clip(testContent, REFEREE_TEST_MAX)}\n\`\`\``,
    `Fehlermeldung (echte Ausführung):\n\`\`\`\n${tailClip(failure, REFEREE_OUTPUT_MAX)}\n\`\`\``,
    `Betroffene Code-Stelle:\n${code ? '```\n' + code + '\n```' : '(keine Code-Stelle in der Ausgabe erkannt – urteile nach Test und Fehlermeldung)'}`,
    [
      'Urteile genau so (nur dieses JSON, nichts davor oder danach):',
      '{"urteil": "code_falsch" | "test_falsch" | "mehrdeutig", "begruendung": "<1-3 Sätze, warum – mit Bezug auf die Aufgabe>", "frage": "<nur bei mehrdeutig: die eine Frage an den Benutzer>"}',
      'code_falsch = der Test erwartet zu Recht etwas, das die Aufgabe verlangt, und der Code liefert es nicht (auch Absturz, Zeitlimit, Speicherfehler).',
      'test_falsch = die ERWARTUNG des Tests ist inhaltlich falsch: er verlangt etwas, das die Aufgabe nicht verlangt oder ihr widerspricht. Technische Fehler im Test (Compiler, Endung, Include, Pfad, Namensraum) repariert Forge vorher selbst – sie sind allein kein Grund für test_falsch.',
      'mehrdeutig = die Aufgabe legt das erwartete Verhalten nicht fest.'
    ].join('\n')
  ].join('\n\n')
  return [
    { role: 'system', content: REFEREE_SYSTEM, createdAt: now },
    { role: 'user', content: user, createdAt: now }
  ]
}

const KINDS: RefereeKind[] = ['code_falsch', 'test_falsch', 'mehrdeutig']

/** Urteil lesen (JSON, notfalls Schluesselwort). Unlesbar -> mehrdeutig (der Benutzer entscheidet, nie still raten). */
export function parseRefereeVerdict(content: string, file: string, round: number): RefereeVerdict {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  const json = text.match(/\{[\s\S]*\}/)
  if (json) {
    try {
      const o = JSON.parse(json[0]) as { urteil?: unknown; begruendung?: unknown; frage?: unknown }
      const v = String(o.urteil ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_') as RefereeKind
      if (KINDS.includes(v)) {
        const reason = String(o.begruendung ?? '').trim().slice(0, 1200) || 'ohne Begründung'
        const q = String(o.frage ?? '').trim().slice(0, 600)
        return { file, verdict: v, reason, round, ...(v === 'mehrdeutig' ? { question: q || 'Wie soll sich das Programm in diesem Fall verhalten?' } : {}) }
      }
    } catch {
      /* unten: Schluesselwort */
    }
  }
  const kw = text.match(/\b(code_falsch|test_falsch|mehrdeutig)\b/i)
  if (kw) {
    const v = kw[1]!.toLowerCase() as RefereeKind
    const reason = text.replace(/[{}"]/g, '').slice(0, 600)
    return { file, verdict: v, reason, round, ...(v === 'mehrdeutig' ? { question: 'Wie soll sich das Programm in diesem Fall verhalten?' } : {}) }
  }
  return { file, verdict: 'mehrdeutig', reason: 'Der Schiedsrichter hat kein lesbares Urteil geliefert.', question: 'Ist das Verhalten, das der Test erwartet, so gewollt?', round }
}

/** Welle 27 Punkt 1: so viele geaenderte Dateien bzw. Umriss-Zeilen je Datei stehen im Fix-Auftrag (frischer kleiner Kontext). */
export const FIX_FILES_MAX = 12
export const FIX_OUTLINE_LINES = 25

/** Welle 27 Punkt 1: geaenderte Dateien mit Umriss (Signaturen mit Zeilennummern) fuer den Fix-Auftrag. Fehlende Dateien: ohne Umriss. */
export function changedFilesBlock(cwd: string, files: readonly string[]): string {
  const rel = [...new Set(files.map((f) => f.replace(/\\/g, '/')).filter((f) => f && !isPrueferFile(f)))].slice(0, FIX_FILES_MAX)
  if (!rel.length) return ''
  const parts = rel.map((f) => {
    let outline: string[] = []
    try {
      outline = outlineOf(readFileSync(join(cwd, f), 'utf8'), langOf(f), FIX_OUTLINE_LINES)
    } catch {
      return `- ${f} (nicht mehr vorhanden)`
    }
    return outline.length ? `- ${f}\n${outline.map((l) => `    ${l}`).join('\n')}` : `- ${f}`
  })
  return `Vom Lauf geänderte Dateien (Umriss; Einzelheiten mit read_file bzw. grep):\n${parts.join('\n')}`
}

/** Auftrag fuer den Fix-Lauf des Entwickler-Agenten. Bewusst ohne Ausloese-Stichwoerter des Pruefers. Welle 27: der Fix-Lauf hat
 *  einen frischen kleinen Kontext - der Auftrag enthaelt darum Aufgabe, Befunde und (optional) die geaenderten Dateien mit Umriss. */
export function fixInstruction(task: string, findings: { file: string; reason: string; output: string; note?: string }[], filesBlock = ''): string {
  const items = findings.map((f) => {
    const out = tailClip(f.output.trim(), 1500)
    return `- ${f.file}: ${f.reason}${f.note ? `\n  Entscheidung des Benutzers: ${f.note}` : ''}\n  Fehlermeldung:\n${out.split('\n').map((l) => '    ' + l).join('\n')}`
  })
  return [
    'Der Blind-Tester von Forge hat Fehler im Code gefunden (Schiedsrichter-Urteil: Code falsch).',
    `Ursprüngliche Aufgabe: ${task.trim().slice(0, 1500)}`,
    'Befunde:',
    ...items,
    ...(filesBlock ? [filesBlock] : []),
    `Behebe die Ursache im Projektcode. Die Tests in ${PRUEFER_DIR}/ sind gesperrt und bleiben unverändert – lies sie bei Bedarf mit read_file. verify führt sie automatisch mit aus.`
  ].join('\n')
}

export { discardPrueferTest }

/** Fingerabdruck der roten Tests (fuer die Schleifen-Bremse). */
export function failureFingerprint(reds: PrueferFileResult[]): string {
  return reds
    .map((r) => `${r.file}\n${normLoopText(failureOutput(r).replace(/\d+(\.\d+)?\s*(ms|s)\b/g, ''), 1500)}`)
    .sort()
    .join('\n---\n')
}

/** Rot im Sinne des Ablaufs: rot/Zeitlimit, ausser eine Projekt-Pruefung, die schon vorher rot war (F3). */
const red = (r: PrueferFileResult): boolean => (r.status === 'rot' || r.status === 'zeitlimit') && !r.preexisting
const isProjectCheck = (r: PrueferFileResult): boolean => r.file.startsWith('(projekt)')

// ---- Gegenpruefung F3: Ausgangsstand der strengen Projekt-Pruefungen ----

const BASELINE_MAX_LINES = 400

/** Meldungszeilen einer Projekt-Pruefung, normalisiert (ohne Zeilen-/Spaltennummern, Zeiten, Leerraum-Unterschiede). */
export function checkMessageLines(r: PrueferFileResult): string[] {
  const out = new Set<string>()
  for (const st of r.steps) {
    for (const raw of st.output.replace(/\r\n?/g, '\n').split('\n')) {
      const l = raw
        .replace(/\\/g, '/')
        .replace(/:\d+(:\d+)?\b/g, ':#')
        .replace(/\(\d+,\s*\d+\)/g, '(#)')
        .replace(/\b(line|zeile)\s+\d+/gi, '$1 #')
        .replace(/\d+(\.\d+)?\s*(ms|s)\b/g, '#')
        .replace(/\s+/g, ' ')
        .trim()
      if (l.length > 3 && /[A-Za-z]/.test(l)) out.add(l.slice(0, 400))
      if (out.size >= BASELINE_MAX_LINES) break
    }
  }
  return [...out]
}

/** Ausgangsstand aus den Projekt-Pruefungen der ersten Ausfuehrung. */
export function measureBaseline(results: PrueferFileResult[]): Record<string, ProjectBaseline> {
  const b: Record<string, ProjectBaseline> = {}
  for (const r of results.filter(isProjectCheck)) {
    if (r.status === 'nicht_ausgefuehrt') continue
    b[r.file] = { red: r.status === 'rot' || r.status === 'zeitlimit', lines: r.status === 'gruen' ? [] : checkMessageLines(r) }
  }
  return b
}

/** Projekt-Pruefungen gegen den Ausgangsstand: nur neue Meldungen zaehlen; ohne neue Meldung = "schon vorher rot". */
export function applyBaseline(results: PrueferFileResult[], baseline: Record<string, ProjectBaseline>): PrueferFileResult[] {
  return results.map((r) => {
    if (!isProjectCheck(r) || (r.status !== 'rot' && r.status !== 'zeitlimit')) return r
    const b = baseline[r.file]
    if (!b) return r
    const known = new Set(b.lines)
    const fresh = checkMessageLines(r).filter((l) => !known.has(l))
    if (b.red && !fresh.length) return { ...r, preexisting: true }
    return b.red ? { ...r, newLines: fresh } : r
  })
}

/** Ausgangsstand im Pruefsummen-Manifest (Projekt + Kopie im Datenordner). */
export function loadBaseline(cwd: string): Record<string, ProjectBaseline> | null {
  return readManifest(cwd)?.baseline ?? null
}

export function saveBaseline(cwd: string, b: Record<string, ProjectBaseline>): void {
  const m = readManifest(cwd) ?? { task: '', createdAt: Date.now(), files: {} }
  writeManifest(cwd, { ...m, baseline: b })
}

/** Sonder-/Grenzfaelle, die in den beschriebenen Faellen vorkommen (fuer den Bericht). */
const EDGE_WORDS: [string, RegExp][] = [
  ['leer', /\bleer|\bempty\b|""/i],
  ['0', /\b0\b|null\b|zero/i],
  ['1', /\b1\b|ein(?:zeln|em?|e) /i],
  ['Maximum', /max|gro(?:ß|ss)/i],
  ['negativ', /negativ|minus|\B-\d/i],
  ['Überlauf', /(?:ü|ue)berlauf|overflow/i],
  ['EOF', /\beof\b|ende der eingabe/i],
  ['fehlerhafte Eingabe', /fehlerhaft|ung(?:ü|ue)ltig|invalid|falsche eingabe/i],
  ['fehlende Datei', /fehlende datei|nicht vorhanden|missing file|existiert nicht/i]
]

export function edgeCasesOf(cases: { name: string; expectation: string }[]): string[] {
  const text = cases.map((c) => `${c.name} ${c.expectation}`).join('\n')
  return EDGE_WORDS.filter(([, re]) => re.test(text)).map(([w]) => w)
}

export interface TrustInput {
  task: string
  check: Pick<PrueferResult, 'cases' | 'checklist' | 'error' | 'profile' | 'declined'>
  results: PrueferFileResult[]
  verdicts: RefereeVerdict[]
  discarded: { file: string; reason: string }[]
  /** Dateien, die in irgendeiner Runde rot waren und als Code-Fehler galten. */
  foundFiles: string[]
  rounds: number
  stopped?: TrustReport['stopped']
  win?: boolean
  /** Welle 22: technisch reparierte Prueftests. */
  repaired?: TrustReport['repaired']
}

/** Welle 22 Punkt 4: Ist in dieser Testdatei wirklich ein Test gelaufen? (gruen, oder rot mit einem ausgefuehrten Schritt nach dem
 *  Bau - ein Kompilierfehler allein ist kein gelaufener Test) */
export function testExecuted(r: PrueferFileResult): boolean {
  if (r.status === 'gruen') return true
  if (r.status !== 'rot' && r.status !== 'zeitlimit') return false
  const firstBad = r.steps.findIndex((s) => s.code !== 0 || s.timedOut)
  if (firstBad < 0) return true
  return !r.steps[firstBad]!.build
}

/** Welle 22 Punkt 4: konkrete Ursache, warum kein einziger Prueftest gelaufen ist (deutsch). */
export function noTestCause(i: TrustInput, tests: PrueferFileResult[], win: boolean): string {
  if (i.check.error) return i.check.error
  if (!i.check.profile.primary) return 'Keine Programmiersprache im Projekt erkannt – der Prüfer wusste nicht, in welcher Sprache er testen soll.'
  const firstErr = (r: PrueferFileResult): string => {
    const s = r.steps.find((x) => x.code !== 0 || x.timedOut)
    return (s?.output.split('\n').find((l) => /\berror\b|fatal|undefined reference/i.test(l)) ?? r.reason ?? '').trim().slice(0, 200)
  }
  const buildFail = tests.filter((r) => (r.status === 'rot' || r.status === 'zeitlimit') && !testExecuted(r))
  if (buildFail.length) return `Kompilierfehler in den Prüftests (${buildFail.length} Datei(en), z. B. ${buildFail[0]!.file}: ${firstErr(buildFail[0]!) || 'Bau-Schritt fehlgeschlagen'}).`
  const technical = tests.filter((r) => r.status === 'nicht_ausgefuehrt' && /technisch nicht lauffähig/.test(r.reason ?? ''))
  if (technical.length) return `Prüftests technisch nicht lauffähig, auch nach ${PRUEFER_MAX_REPAIRS} Reparaturen (${technical[0]!.file}: ${technical[0]!.reason}).`
  const missing = tests.flatMap((r) => r.missing ?? []).concat(i.check.profile.missingTools)
  if (missing.length) return `Werkzeug fehlt: ${missingToolText(missing[0]!, win)}`
  if (tests.some((r) => r.status === 'manipuliert')) return 'Die Prüftests wurden von außen verändert und deshalb nicht ausgeführt.'
  if (i.discarded.length) return `Alle Prüftests wurden verworfen (${i.discarded[0]!.file}: ${i.discarded[0]!.reason}).`
  const nr = tests.find((r) => r.status === 'nicht_ausgefuehrt')
  if (nr) return nr.reason ?? 'Prüftest nicht ausgeführt.'
  if (!tests.length) return 'Der Blind-Tester hat keine ausführbare Testdatei geliefert.'
  return 'Kein einziger Prüftest wurde tatsächlich ausgeführt.'
}

/** Vertrauensbericht aus dem Endstand (rein). Rot heisst Rot: die Einstufung kommt nur aus der Ausfuehrung. */
export function buildTrustReport(i: TrustInput): TrustReport {
  const win = i.win ?? isWindows()
  const tests = i.results.filter((r) => !isProjectCheck(r))
  const projects = i.results.filter(isProjectCheck)
  const ran = tests.filter((r) => r.status === 'gruen' || red(r))
  const green = ran.filter((r) => r.status === 'gruen').length
  const redN = ran.filter(red).length
  const notRun = tests.filter((r) => r.status === 'nicht_ausgefuehrt' || r.status === 'manipuliert')
  const projGreen = projects.some((r) => r.status === 'gruen')
  const projRed = projects.some(red)
  const preexisting = projects.filter((r) => r.preexisting).map((r) => r.file.replace(/^\(projekt\)\s*/, ''))
  const compiled = projGreen || tests.some((r) => r.steps.some((s) => s.code === 0))
  let level: TrustLevel
  // Welle 22 Punkt 4: kein einziger Test wirklich gelaufen (und kein Befund, keine Ablehnung) = Fehler des Pruefers, nicht "ungeprueft"
  const executed = tests.filter(testExecuted).length
  const prueferFailed = executed === 0 && !i.foundFiles.length && i.stopped !== 'nicht_freigegeben' && i.stopped !== 'abgebrochen' && !i.check.declined
  let cause: string | undefined
  if (ran.length && redN === 0 && !notRun.length && !projRed) level = 'belegt'
  else if (green > 0) level = 'teilweise'
  else if (prueferFailed) {
    level = 'pruefer_fehler'
    cause = noTestCause(i, tests, win)
  } else if (compiled || ran.length) level = 'kompiliert'
  else level = 'ungeprueft'

  const notChecked: TrustReport['notChecked'] = []
  for (const r of i.results) {
    if (r.status !== 'nicht_ausgefuehrt' && r.status !== 'manipuliert') {
      for (const m of r.missing ?? []) notChecked.push({ what: `${r.file} (${m.purpose})`, why: missingToolText(m, win) })
      continue
    }
    notChecked.push({ what: r.file, why: r.reason ?? ((r.missing ?? []).map((m) => missingToolText(m, win)).join(' ') || 'unbekannt') })
  }
  for (const m of i.check.profile.missingTools) {
    if (!notChecked.some((n) => n.why.includes(m.tool))) notChecked.push({ what: m.purpose, why: missingToolText(m, win) })
  }
  if (i.check.error) notChecked.push({ what: 'Blind-Tester', why: i.check.error })
  if (i.check.profile.kind === 'gui' && !i.check.checklist.length) notChecked.push({ what: 'Oberfläche/Hardware', why: 'Nur die Logik ist automatisch prüfbar – Fenster, Grafik und Geräte muss ein Mensch ansehen.' })

  const finalGreen = new Set(ran.filter((r) => r.status === 'gruen').map((r) => r.file))
  const fixed = [...new Set(i.foundFiles)].filter((f) => finalGreen.has(f)).length
  const found = new Set(i.foundFiles).size
  const parts: string[] = []
  if (level === 'belegt') parts.push(`Alle ${ran.length} unabhängigen Testdatei(en) sind grün – das Verhalten ist durch Tests belegt, die den Code nicht kannten.`)
  else if (level === 'teilweise') parts.push(`${green} von ${ran.length} unabhängigen Testdatei(en) sind grün${redN ? `, ${redN} rot` : ''}${notRun.length ? `, ${notRun.length} nicht ausgeführt` : ''}.`)
  else if (level === 'kompiliert') parts.push(ran.length ? `Der Code ließ sich bauen bzw. starten, aber kein unabhängiger Test ist grün (${redN} rot).` : 'Der Code ließ sich bauen bzw. prüfen, Verhalten wurde nicht durch unabhängige Tests belegt.')
  else if (level === 'pruefer_fehler') parts.push(`Prüfer konnte nicht testen – Ursache: ${cause}`)
  else parts.push('Es konnte nichts automatisch geprüft werden.')
  if (i.repaired?.length) parts.push(`${i.repaired.length} Prüftest(s) technisch repariert und erneut ausgeführt.`)
  if (found) parts.push(`${found} Fehler gefunden, ${fixed} davon behoben.`)
  if (i.discarded.length) parts.push(`${i.discarded.length} Test(s) verworfen (Begründung unten).`)
  if (i.stopped === 'max_runden') parts.push(`Nach ${PRUEFER_MAX_ROUNDS} Runden angehalten.`)
  if (i.stopped === 'schleife') parts.push('Angehalten: derselbe Fehler kam nach dem Fix wieder (Schleifen-Bremse).')
  if (i.stopped === 'abgebrochen') parts.push('Die Prüfung wurde abgebrochen.')
  if (i.stopped === 'fix_fehlgeschlagen') parts.push('Der Fix-Lauf endete nicht erfolgreich.')
  if (i.stopped === 'nur_bericht') parts.push('Plan-Modus: Die Befunde sind nur berichtet, Forge hat nichts geändert.')
  if (i.stopped === 'nicht_freigegeben') parts.push('Die Ausführung wurde nicht freigegeben (Modus „manuell“).')
  if (preexisting.length) parts.push(`Schon vor dem ersten Prüfer-Lauf rot (nicht vom Prüfer behoben): ${preexisting.join(', ')}.`)
  if (i.check.checklist.length) parts.push(`${i.check.checklist.length} Punkt(e) musst du selbst ansehen.`)

  return {
    task: i.task,
    at: Date.now(),
    level,
    levelText: TRUST_LEVEL_TEXT[level],
    summary: parts.join(' '),
    tests: ran.length,
    green,
    red: redN,
    cases: i.check.cases.length,
    edgeCases: edgeCasesOf(i.check.cases),
    found,
    fixed,
    rounds: i.rounds,
    verdicts: i.verdicts,
    discarded: i.discarded,
    notChecked,
    checklist: i.check.checklist,
    files: i.results.map((r) => ({ file: r.file, status: r.status, ...(r.reason ? { reason: r.reason } : {}), ...(r.warnings?.length ? { warnings: r.warnings.length } : {}) })),
    ...(preexisting.length ? { preexisting } : {}),
    ...(i.stopped ? { stopped: i.stopped } : {}),
    ...(i.check.error ? { error: i.check.error } : {}),
    ...(cause ? { cause } : {}),
    ...(i.repaired?.length ? { repaired: i.repaired } : {})
  }
}

// ---- Ablauf (Punkt 3) ----

export interface PrueferFlowDeps {
  cwd: string
  task: string
  /** Blind-Tester + erste Ausfuehrung (runBlindCheck). */
  check: () => Promise<PrueferResult>
  /** Alle Prueftests erneut ausfuehren (runPrueferTests). */
  rerun: () => Promise<PrueferFileResult[]>
  /** Schiedsrichter-Aufruf (frischer Kontext; haelt selbst die GPU-Slot-Sperre und waermt danach nach). */
  judge: (messages: ChatMessage[]) => Promise<string>
  /** Fix-Lauf des Entwickler-Agenten (normaler Lauf mit dem Befund als Auftrag). ok = Lauf erfolgreich beendet. */
  fix: (instruction: string) => Promise<{ ok: boolean; aborted?: boolean }>
  /** Benutzer fragen (mehrdeutig). */
  ask: (q: PrueferQuestion) => Promise<PrueferAnswer>
  onProgress?: (text: string, round: number) => void
  /** Nach den Schiedsrichter-Aufrufen einer Runde. Welle 27 Punkt 2: nicht mehr zum Nachwaermen - der Pruefer laeuft gebuendelt,
   *  nachgewaermt wird genau einmal am Ende (pruefer.ts). */
  afterJudging?: () => void
  /** Welle 27 Punkt 1: vom Lauf geaenderte Dateien (relativ) fuer den Fix-Auftrag (Umriss). */
  changedFiles?: () => string[]
  /** Gegenpruefung F5: Plan-Modus - Befunde nur berichten, kein Fix-Lauf. */
  reportOnly?: boolean
  /** Gegenpruefung F3: Ausgangsstand laden/speichern (Standard: Pruefsummen-Manifest des Projekts). */
  baseline?: { load: () => Record<string, ProjectBaseline> | null; save: (b: Record<string, ProjectBaseline>) => void }
  signal?: AbortSignal
  maxRounds?: number
  win?: boolean
  /** Welle 22 Punkt 3: Reparatur-Runde des Blind-Testers fuer technisch gescheiterte Tests (Antwort "### DATEI: ..."). Fehlt = nur
   *  automatische Reparaturen (Endung, Standard). */
  repair?: (req: RepairRequest) => Promise<string>
}

/** Welle 22 Punkt 3: Tests, die nach allen Reparaturen technisch scheitern und nicht am Code liegen koennen, sind
 *  "nicht ausgefuehrt" (Fehler des Pruefers), kein Rot - sie gehen nicht an den Schiedsrichter und loesen keinen Fix aus. */
export function markTechnicalLeft(results: PrueferFileResult[], st: RepairState): PrueferFileResult[] {
  return results.map((r) => {
    const f = st.exhausted.get(r.file)
    if (!f || r.status !== 'rot' || maybeCodeFault(f.kind)) return r
    return { ...r, status: 'nicht_ausgefuehrt', reason: `technisch nicht lauffähig nach ${PRUEFER_MAX_REPAIRS} Reparaturen (${TECH_KIND_TEXT[f.kind]}): ${f.detail}` }
  })
}

/** Gesamter Ablauf: pruefen -> bei Rot Schiedsrichter -> fixen/verwerfen/fragen -> erneut ausfuehren (max. 3 Runden) -> Bericht. */
export async function runPrueferFlow(d: PrueferFlowDeps): Promise<TrustReport> {
  const maxRounds = d.maxRounds ?? PRUEFER_MAX_ROUNDS
  const check = await d.check()
  // F3: Ausgangsstand vor dem ersten Pruefer-Lauf messen (fehlende Pruefungen ergaenzen), danach zaehlen nur neue Meldungen
  const bl = d.baseline ?? { load: () => loadBaseline(d.cwd), save: (b: Record<string, ProjectBaseline>) => saveBaseline(d.cwd, b) }
  let baseline: Record<string, ProjectBaseline> = {}
  try {
    const old = bl.load() ?? {}
    const measured = measureBaseline(check.results)
    const add = Object.keys(measured).filter((k) => !old[k])
    baseline = { ...measured, ...old }
    if (add.length) bl.save(baseline)
  } catch {
    /* ohne Ausgangsstand: wie bisher */
  }
  let results = applyBaseline(check.results, baseline)
  const verdicts: RefereeVerdict[] = []
  const discarded: { file: string; reason: string }[] = []
  const foundFiles: string[] = []
  const prints: string[] = []
  let rounds = 0
  let stopped: TrustReport['stopped']
  const aborted = (): boolean => !!d.signal?.aborted
  const repairs = newRepairState()

  while (!aborted()) {
    // Welle 22 Punkt 3: technisch gescheiterte Tests zuerst reparieren und erneut ausfuehren (zaehlt nicht als Runde)
    const techReds = results.filter((r) => red(r) && !isProjectCheck(r))
    if (techReds.length && (await repairTechnical({ cwd: d.cwd, reds: techReds, state: repairs, profile: check.profile, repair: d.repair, parse: (a) => parseBlindTests(a).files, onProgress: (t) => d.onProgress?.(t, rounds), signal: d.signal }))) {
      if (aborted()) break
      d.onProgress?.('Reparierte Prüftests laufen erneut …', rounds)
      results = applyBaseline(await d.rerun(), baseline)
      continue
    }
    results = markTechnicalLeft(results, repairs)
    const reds = results.filter(red)
    if (!reds.length) break
    if (rounds >= maxRounds) {
      stopped = 'max_runden'
      break
    }
    // Schleifen-Bremse (18b): dieselbe Fehlerausgabe wie vor einem Fix -> der Fix hat nichts bewirkt, nicht weiterdrehen
    const fp = failureFingerprint(reds)
    if (prints.some((p) => textSimilarity(p, fp) >= Math.max(LOOP_SIMILARITY, 0.95))) {
      stopped = 'schleife'
      break
    }
    prints.push(fp)
    rounds++
    const findings: { file: string; reason: string; output: string; note?: string }[] = []
    for (const r of reds) {
      if (aborted()) break
      const output = failureOutput(r)
      if (isProjectCheck(r)) {
        // Strengste Projekt-Pruefung (tsc, clippy, go vet ...) rot: das ist immer der Code
        const neu = r.newLines?.length ? `Neue Meldungen (gegenüber dem Stand vor dem ersten Prüfer-Lauf):\n${r.newLines.slice(0, 60).join('\n')}` : output
        findings.push({ file: r.file, reason: r.newLines?.length ? 'Die strenge Projekt-Prüfung meldet neue Fehler (ältere Meldungen bleiben unangetastet).' : 'Die strenge Projekt-Prüfung meldet Fehler.', output: neu })
        foundFiles.push(r.file)
        continue
      }
      d.onProgress?.(`Schiedsrichter prüft ${r.file} …`, rounds)
      const name = r.file.replace(PRUEFER_DIR + '/', '')
      const path = join(prueferDir(d.cwd), name)
      const content = existsSync(path) ? readFileSync(path, 'utf8') : ''
      let answer = ''
      try {
        answer = await d.judge(refereeMessages(d.task, r.file, content, output, codeSitesFor(d.cwd, output)))
      } catch (e) {
        answer = '' // nicht erreichbar -> mehrdeutig, der Benutzer entscheidet
        if (aborted()) break
        void e
      }
      const v = parseRefereeVerdict(answer, r.file, rounds)
      verdicts.push(v)
      if (v.verdict === 'code_falsch') {
        findings.push({ file: r.file, reason: v.reason, output })
        foundFiles.push(r.file)
      } else if (v.verdict === 'test_falsch') {
        discardPrueferTest(d.cwd, r.file, v.reason)
        discarded.push({ file: r.file, reason: `Schiedsrichter: ${v.reason}` })
      } else {
        d.onProgress?.(`Frage an dich zu ${r.file}`, rounds)
        const a = await d.ask({ id: `${rounds}:${r.file}`, file: r.file, question: v.question ?? '', reason: v.reason, excerpt: clip(`${content.trim()}\n\n--- Fehlermeldung ---\n${tailClip(output.trim(), 1200)}`, 3000) })
        if (aborted()) break
        if (a.choice === 'code') {
          findings.push({ file: r.file, reason: v.reason, output, note: a.note?.trim() || 'Der Test erwartet das richtige Verhalten.' })
          foundFiles.push(r.file)
        } else {
          const why = a.choice === 'test' ? `Benutzer: Test ist falsch${a.note?.trim() ? ` – ${a.note.trim()}` : ''}` : 'Benutzer: zurückgestellt'
          discardPrueferTest(d.cwd, r.file, why)
          discarded.push({ file: r.file, reason: why })
        }
      }
    }
    if (verdicts.some((v) => v.round === rounds)) d.afterJudging?.()
    if (aborted()) break
    if (findings.length && d.reportOnly) {
      // F5: Plan-Modus (nur lesen) - kein Fix-Lauf, die Befunde stehen im Bericht
      stopped = 'nur_bericht'
      break
    }
    if (findings.length) {
      d.onProgress?.(`Runde ${rounds}/${maxRounds}: Entwickler-Agent behebt ${findings.length} Befund(e) …`, rounds)
      let files = ''
      try { files = d.changedFiles ? changedFilesBlock(d.cwd, d.changedFiles()) : '' } catch { files = '' }
      const f = await d.fix(fixInstruction(d.task, findings, files))
      if (f.aborted || aborted()) {
        stopped = 'abgebrochen'
        break
      }
      if (!f.ok) stopped = 'fix_fehlgeschlagen'
    }
    d.onProgress?.(`Runde ${rounds}/${maxRounds}: alle Prüftests laufen erneut …`, rounds)
    results = markTechnicalLeft(applyBaseline(await d.rerun(), baseline), repairs)
    if (stopped === 'fix_fehlgeschlagen') break
  }
  if (aborted()) stopped = 'abgebrochen'
  if (check.declined && !stopped) stopped = 'nicht_freigegeben'
  // Verworfene Tests stehen nicht mehr im Endstand (die Datei ist weg) - nur noch im Abschnitt "verworfen"
  const gone = new Set(discarded.map((x) => x.file))
  return buildTrustReport({ task: d.task, check, results: results.filter((r) => !gone.has(r.file)), verdicts, discarded, foundFiles, rounds, stopped, win: d.win, repaired: repairs.log })
}
