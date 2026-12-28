// Welle 57: verify gegen den AUSGANGSSTAND (Baseline) statt „alles muss gruen sein".
//
// Problem: Ist der Pruefbefehl schon VOR dem Auftrag rot (alte Tests, andere Plattform,
// wackelige Tests), erreicht das Modell nie den Abschluss und repariert fremde Tests.
// Loesung: Vor dem ersten Edit eines Laufs (Cache je Projekt + git-Commit + Plattform)
// wird verify einmal ausgefuehrt und die roten Tests gemerkt. Am Ende gilt verify als
// GRUEN, wenn nur diese bekannten Tests rot sind. Neue rote Tests = rot wie bisher.
// Tests, die im selben Lauf bei gleichem Code einmal rot und einmal gruen sind, zaehlen
// als „wackelig" und nicht als neu rot. Funktioniert auf Windows und Linux gleich –
// der Ausgangsstand gilt je Plattform (process.platform ist Teil des Cache-Schluessels).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runShell, type CommandResult } from '../tools/run_command'

export interface BaselineRecord {
  commit: string
  platform: string
  mode: 'tests' | 'fingerprint'
  /** Im Ausgangsstand rote Tests ( testName ); bei mode 'fingerprint' leer. */
  reds: string[]
  /** Nur bei mode 'fingerprint': normalisierte ganze Ausgabe als Fingerabdruck. */
  fingerprint?: string
  /** Wackeligkeit je Test: wie oft rot / gruen beobachtet (gleicher Commit + Plattform). */
  history: Record<string, { red: number; green: number }>
  updatedAt: number
}

export interface ParsedReds {
  mode: 'tests' | 'fingerprint'
  reds: string[]
  /** Nur wenn der Bericht es hersagt (z. B. vitest/jest JSON): bestehende Tests fuer Wackeligkeit. */
  passed?: string[]
  fingerprint?: string
}

export interface BaselineVerdict {
  /** Anzahl bekannt roter Tests, die aktuell weiterhin rot sind. */
  knownCount: number
  /** Rot wie bisher: aktuelle rote Tests, die NICHT im Ausgangsstand rot waren und nicht wackelig sind. */
  newReds: string[]
  /** Bonus: Ausgangsstand-rot, das jetzt gruen ist (und nicht wackelig wurde). */
  nowGreen: string[]
  /** Mal rot, mal gruen bei gleichem Code – zaehlt nicht als neu rot. */
  flaky: string[]
}

export interface BaselineApi {
  /** Rechnet den Ausgangsstand ein (Cache je Projekt + Commit + Plattform). null = nicht moglich (kein Befehl/Kein Git/Fehler) -> altes Verhalten. */
  ensure(verifyCommand: string, o?: { timeoutSec?: number; signal?: AbortSignal }): Promise<BaselineRecord | null>
  /** Wertet einen roten Lauf gegen den Ausgangsstand aus und schreibt die Wackeligkeits-Historie fort. */
  evaluate(record: BaselineRecord, parsed: ParsedReds): BaselineVerdict
}

export interface BaselineDeps {
  /** Pruefbefehl ausfuehren (Default: runShell im cwd). */
  run?: (cmd: string, o: { timeoutSec?: number; signal?: AbortSignal }) => Promise<CommandResult>
  /**aktueller Commit (Default: git rev-parse HEAD; leer bei keinem Git). */
  head?: (cwd: string) => string
}

const BASELINE_DIR = '.forge/tmp'
const BASELINE_FILE = 'verify-baseline.json'
const FLAKY_KEY = '__ausgabe__'

/** ANSI-Farbcodes entfernen. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;]*m/g, '')
}

/** Fingerabdruck unbekannter Formate: ganze (normalisierte) Ausgabe – Zeiten/Dauern werden zu 'T'. */
export function fingerprintOf(output: string): string {
  return stripAnsi(output).replace(/[0-9]+(?:\.[0-9]+)?\s*(?:ms|s|min)\b/gi, 'T').trim()
}

function nameOfSuiteFile(file: string): string {
  return file.replace(/\\/g, '/').replace(/^.*?\/test\//, 'test/')
}

/**
 * Rote Tests aus dem Pruef-Output lesen:
 * 1. JSON-Bericht (vitest --reporter=json, jest): testResults[].assertionResults[].status
 * 2. pytest: Zeilen „FAILED <name> - <grund>"
 * 3. vitest Default-Reporter: „FAIL <datei> > <test>" bzw. Zeilen mit ×/✕/x
 * 4. Unbekanntes Format: ganze normalisierte Ausgabe als Fingerabdruck.
 */
export function parseRedsFromOutput(output: string): ParsedReds {
  const clean = stripAnsi(output)
  const trimmed = clean.trimStart()
  if (trimmed.startsWith('{')) {
    try {
      const j = JSON.parse(trimmed) as {
        testResults?: { name?: string; assertionResults?: { status?: string; fullName?: string; title?: string; location?: { file?: string } }[] }[]
      }
      if (Array.isArray(j.testResults)) {
        const reds: string[] = []
        const passed: string[] = []
        for (const suite of j.testResults) {
          for (const ar of suite.assertionResults ?? []) {
            const name = ar.fullName ?? ar.title ?? '(ohne Namen)'
            if (ar.status === 'failed') reds.push(name)
            else if (ar.status === 'passed') passed.push(name)
          }
        }
        return { mode: 'tests', reds: [...new Set(reds)], passed: passed.length ? [...new Set(passed)] : undefined }
      }
    } catch { /* kein JSON -> weiter unten */ }
  }
  const lines = clean.split(/\r?\n/)
  const pytest = lines.filter((l) => l.startsWith('FAILED ')).map((l) => l.replace(/^FAILED\s+/, '').split(' - ')[0]!.trim())
  if (pytest.length) return { mode: 'tests', reds: [...new Set(pytest)] }
  const vitest: string[] = []
  for (const l of lines) {
    const m2 = /^\s*FAIL\s+(\S+)\s*>\s*(.+?)\s*$/.exec(l)
    if (m2) { vitest.push(`${nameOfSuiteFile(m2[1]!)} > ${m2[2]}`); continue }
    const m1 = /^\s*[×x✕]\s+(.+?)\s*$/.exec(l)
    if (m1) vitest.push(m1[1]!)
  }
  if (vitest.length) return { mode: 'tests', reds: [...new Set(vitest)] }
  const fp = fingerprintOf(clean)
  return { mode: 'fingerprint', reds: [], fingerprint: fp === '' ? '(leere Ausgabe)' : fp }
}

function gitHead(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function loadCache(cwd: string): BaselineRecord | null {
  try {
    const raw = readFileSync(join(cwd, BASELINE_DIR, BASELINE_FILE), 'utf8')
    const rec = JSON.parse(raw) as BaselineRecord
    if (typeof rec.commit === 'string' && typeof rec.platform === 'string' && Array.isArray(rec.reds) && rec.history && typeof rec.updatedAt === 'number') return rec
    return null
  } catch {
    return null
  }
}

function saveCache(cwd: string, rec: BaselineRecord): void {
  try {
    const file = join(cwd, BASELINE_DIR, BASELINE_FILE)
    mkdirSync(join(cwd, BASELINE_DIR), { recursive: true })
    writeFileSync(file, JSON.stringify(rec, null, 1), 'utf8')
  } catch { /* nur Komfort: ohne Cache wird im naechsten Lauf neu gerechnet */ }
}

/**
 * Die Baseline-API fuer ein Projekt. `deps` erlaubt Tests (Fake-Runner + Fake-Commit)
 * und Plattform-Trennung ohne echtes Git/Shell.
 */
export function createVerifyBaseline(cwd: string, deps: BaselineDeps = {}): BaselineApi {
  const run = deps.run ?? ((cmd: string, o: { timeoutSec?: number; signal?: AbortSignal }) => runShell(cmd, cwd, o.timeoutSec ?? 600, o.signal))
  const head = deps.head ?? gitHead
  let cached: BaselineRecord | null = null
  let inflight: Promise<BaselineRecord | null> | null = null

  const ensure = (verifyCommand: string, o: { timeoutSec?: number; signal?: AbortSignal } = {}): Promise<BaselineRecord | null> => {
    if (!verifyCommand.trim()) return Promise.resolve(null)
    const commit = head(cwd)
    if (cached && cached.commit === commit && cached.platform === process.platform) return Promise.resolve(cached)
    if (inflight) return inflight
    inflight = (async () => {
      try {
        const stored = loadCache(cwd)
        if (stored && stored.commit === commit && stored.platform === process.platform) {
          cached = stored
          return stored
        }
        const r = await run(verifyCommand, o)
        const parsed = parseRedsFromOutput(r.output ?? '')
        const record: BaselineRecord = {
          commit,
          platform: process.platform,
          mode: parsed.mode,
          reds: [...new Set(parsed.reds)],
          ...(parsed.fingerprint !== undefined ? { fingerprint: parsed.fingerprint } : {}),
          history: Object.fromEntries(
            parsed.mode === 'fingerprint'
              ? [[FLAKY_KEY, { red: 0, green: 0 }]]
              : parsed.reds.map((t) => [t, { red: 0, green: 0 }])
          ),
          updatedAt: Date.now()
        }
        cached = record
        saveCache(cwd, record)
        return record
      } catch {
        return null // Runner kaputt -> altes Verhalten
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  const evaluate = (record: BaselineRecord, parsed: ParsedReds): BaselineVerdict => {
    const h = record.history
    const bump = (name: string, field: 'red' | 'green'): void => {
      const e = h[name] ?? (h[name] = { red: 0, green: 0 })
      e[field] += 1
    }
    if (record.mode === 'fingerprint') {
      const match = parsed.fingerprint !== undefined && parsed.fingerprint === record.fingerprint
      bump(FLAKY_KEY, 'red')
      if (match) bump(FLAKY_KEY, 'green')
      return {
        knownCount: match ? 1 : 0,
        newReds: match ? [] : [parsed.fingerprint ?? 'neue Fehlerausgabe'],
        nowGreen: [],
        flaky: []
      }
    }
    const current = new Set(parsed.reds)
    for (const n of current) bump(n, 'red')
    for (const n of parsed.passed ?? []) if (!current.has(n)) bump(n, 'green')
    for (const n of record.reds) if (!current.has(n)) bump(n, 'green')
    const isFlaky = (n: string): boolean => (h[n]?.red ?? 0) > 0 && (h[n]?.green ?? 0) > 0
    const knownCount = [...current].filter((n) => record.reds.includes(n)).length
    const flakyNew = [...current].filter((n) => !record.reds.includes(n) && isFlaky(n))
    const newReds = [...current].filter((n) => !record.reds.includes(n) && !isFlaky(n))
    const greenAll = record.reds.filter((n) => !current.has(n))
    const flakyKnown = greenAll.filter(isFlaky)
    const nowGreen = greenAll.filter((n) => !isFlaky(n))
    // Auch ein bekannt roter Test, der bei gleichem Code schwankt, wird als wackelig gemeldet.
    const flaky = [...new Set([...flakyNew, ...flakyKnown, ...[...current].filter((n) => record.reds.includes(n) && isFlaky(n))])]
    saveCache(cwd, record)
    return { knownCount, newReds, nowGreen, flaky }
  }

  return { ensure, evaluate }
}