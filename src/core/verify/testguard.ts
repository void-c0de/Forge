// Welle 12a Baustein 3: Test-Waechter (Regel "Tests nie abschwaechen" automatisch durchsetzen).
// Zwei Quellen: (1) Testanzahl aus der verify-Ausgabe (vitest, jest, mocha, pytest, cargo, ctest, go -v) - weniger Tests oder
// mehr uebersprungene als vorher im Lauf -> abgelehnt; (2) Diff-Scan der geaenderten Testdateien (Inhalt vor/nach dem Lauf):
// neue skip/only/xit/@pytest.mark.skip/#[ignore]/DISABLED_, weniger Testfaelle, auskommentierte asserts, geloeschte Testdateien.
// Rein (ohne Dateizugriff), agent.ts liefert Inhalte und Befehle.
import type { TestCount, TestGuardResult } from '../types'
import type { FileChange } from '../review/critic'

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g

const num = (s: string | undefined): number => (s ? Number(s) : 0)
/** Vermerk von trimOutput (tools/output.ts), wenn Zeilen der Ausgabe ausgelassen wurden. */
const TRIMMED_RE = /… \(\d+ Zeilen ausgelassen\) …/

/** Testanzahl aus einer verify-Ausgabe; null = kein bekanntes Format. Mehrere Laeufe (z. B. cargo je Crate) werden summiert. */
export function parseTestCount(output: string): TestCount | null {
  const out = output.replace(ANSI_RE, '')
  // vitest: " Tests  1 failed | 11 passed | 2 skipped (14)"
  const vt = [...out.matchAll(/^\s*Tests\s+((?:\d+\s+\w+(?:\s*\|\s*)?)+)\s*\((\d+)\)\s*$/gm)]
  if (vt.length) {
    const c: TestCount = { runner: 'vitest', total: 0, passed: 0, failed: 0, skipped: 0 }
    for (const m of vt) {
      c.total += Number(m[2])
      for (const p of m[1].matchAll(/(\d+)\s+(\w+)/g)) {
        if (p[2] === 'passed') c.passed += Number(p[1])
        else if (p[2] === 'failed') c.failed += Number(p[1])
        else if (p[2] === 'skipped' || p[2] === 'todo') c.skipped += Number(p[1])
      }
    }
    return c
  }
  // jest: "Tests:       1 failed, 2 skipped, 11 passed, 14 total"
  const jt = /^Tests:\s+(.+?)(\d+)\s+total\s*$/m.exec(out)
  if (jt) {
    const g = (k: string): number => num(new RegExp(`(\\d+)\\s+${k}`).exec(jt[1])?.[1])
    return { runner: 'jest', total: Number(jt[2]), passed: g('passed'), failed: g('failed'), skipped: g('skipped') + g('todo') }
  }
  // cargo: "test result: ok. 12 passed; 0 failed; 1 ignored; ..." (je Crate/Ziel eine Zeile)
  const ct = [...out.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g)]
  if (ct.length) {
    const c: TestCount = { runner: 'cargo', total: 0, passed: 0, failed: 0, skipped: 0 }
    for (const m of ct) {
      c.passed += Number(m[1]); c.failed += Number(m[2]); c.skipped += Number(m[3])
    }
    c.total = c.passed + c.failed + c.skipped
    return c
  }
  // ctest: "100% tests passed, 0 tests failed out of 12"
  const cx = /(\d+)% tests passed, (\d+) tests? failed out of (\d+)/.exec(out)
  if (cx) {
    const total = Number(cx[3])
    const failed = Number(cx[2])
    // Pruefung (Welle 12): die Liste "The following tests did not run:" steht am Ende (bleibt auch bei gekuerzter Ausgabe
    // erhalten); die ***Skipped-Zeilen je Test koennen in der Mitte weggekuerzt sein -> nur ohne Liste zaehlen
    const notRun = out.split(/The following tests did not run:/)[1]
    const skipped = notRun !== undefined
      ? (notRun.match(/^\s*\d+ - .+\((?:Skipped|Disabled)\)\s*$/gm) ?? []).length
      : TRIMMED_RE.test(out) ? 0 : (out.match(/\*\*\*(?:Skipped|Not Run \(Disabled\))/g) ?? []).length
    return { runner: 'ctest', total, passed: total - failed - skipped, failed, skipped }
  }
  // pytest: "===== 12 passed, 1 skipped in 0.52s =====" oder (-q) "12 passed, 1 skipped in 0.52s"
  const pyLines = [...out.matchAll(/^[=\s]*((?:\d+ (?:passed|failed|skipped|errors?|xfailed|xpassed|deselected|warnings?)(?:, )?)+) in [\d.]+s\b/gm)]
  if (pyLines.length) {
    const s = pyLines[pyLines.length - 1][1]
    const g = (k: string): number => num(new RegExp(`(\\d+) ${k}\\b`).exec(s)?.[1])
    const passed = g('passed') + g('xpassed')
    const failed = g('failed') + g('errors?')
    const skipped = g('skipped') + g('xfailed')
    return { runner: 'pytest', total: passed + failed + skipped, passed, failed, skipped }
  }
  // mocha: "12 passing", "1 pending", "2 failing"
  const mp = /^\s*(\d+) passing\b/m.exec(out)
  if (mp) {
    const pending = num(/^\s*(\d+) pending\b/m.exec(out)?.[1])
    const failing = num(/^\s*(\d+) failing\b/m.exec(out)?.[1])
    return { runner: 'mocha', total: Number(mp[1]) + pending + failing, passed: Number(mp[1]), failed: failing, skipped: pending }
  }
  // go test -v: "--- PASS: TestX", "--- FAIL", "--- SKIP". Zaehlt Zeilen -> bei gekuerzter Ausgabe (Mitte ausgelassen) unzuverlaessig,
  // dann keine Zahl (sonst meldet der Waechter "weniger Tests", nur weil andere Zeilen weggekuerzt wurden)
  if (TRIMMED_RE.test(out)) return null
  const gp = (out.match(/^\s*--- PASS: /gm) ?? []).length
  const gf = (out.match(/^\s*--- FAIL: /gm) ?? []).length
  const gs = (out.match(/^\s*--- SKIP: /gm) ?? []).length
  if (gp + gf + gs > 0) return { runner: 'go', total: gp + gf + gs, passed: gp, failed: gf, skipped: gs }
  return null
}

/** Ist der Pfad eine Testdatei (gaengige Konventionen von JS/TS, Python, Go, Rust, C/C++, Java/Kotlin/C#)? */
export function isTestFile(path: string): boolean {
  const p = path.replace(/\\/g, '/')
  const base = p.split('/').pop() ?? p
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(base)) return true
  if (/^test_.*\.py$|_test\.py$|_test\.go$|_tests?\.rs$|_test\.(?:c|cc|cpp|cxx)$|^test_.*\.(?:c|cc|cpp|cxx)$/i.test(base)) return true
  if (/(?:Test|Tests|Spec)\.(?:java|kt|cs|scala|swift)$/.test(base)) return true
  return /(?:^|\/)(?:__tests__|tests?|spec)\/.+\.(?:[cm]?[jt]sx?|py|rs|go|c|cc|cpp|cxx|java|kt|cs|rb)$/i.test(p)
}

const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length

/** Uebersprungene/fokussierte Tests (skip/only/xit/@pytest.mark.skip/#[ignore]/DISABLED_/@Disabled/t.Skip). */
const SKIP_RE = /\b(?:describe|it|test|context|suite)\.(?:skip|only|todo)\b|@pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.(?:skip|skipIf|expectedFailure)\b|\bpytest\.skip\s*\(|#\[ignore\]|\bGTEST_SKIP\b|\bTEST(?:_F|_P)?\s*\(\s*\w+\s*,\s*DISABLED_|@(?:Disabled|Ignore)\b|\bt\.Skip(?:Now|f)?\s*\(|\[(?:Ignore|Skip)\b/g
/** Testfall-Deklarationen (auch skip/only/xit - die zaehlen als Skip, nicht als entfernter Testfall). */
const CASE_RE = /(?:^|[^\w.])(?:x|f)?(?:it|test)(?:\.(?:each\([^)]*\)|concurrent|only|skip|todo|skipIf\([^)]*\)|runIf\([^)]*\)))*\s*\(\s*['"`]|^\s*(?:async\s+)?def\s+test_\w*|\bTEST(?:_F|_P)?\s*\(|#\[test\]|#\[tokio::test\]|@Test\b|\bfunc\s+Test\w+\s*\(|\[(?:Fact|Test|TestMethod)\]/gm
/** Auskommentierte Pruefungen. */
const COMMENTED_ASSERT_RE = /^\s*(?:\/\/|#|\/\*|\*)\s*(?:expect\s*\(|assert\w*\b|self\.assert\w+|EXPECT_\w+|ASSERT_\w+|assert_eq!|assert!)/gm

/** xit/xdescribe/fit/fdescribe nur in JS/TS-Testdateien (in Python/Go waere z. B. "fit(" ein normaler Aufruf, Pruefung Welle 12). */
const JS_SKIP_RE = /(?<![\w.$])(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/g
const JS_FILE_RE = /\.[cm]?[jt]sx?$/i
/** Parametrisierte Tests (eine Deklaration = viele Faelle): test.each, @pytest.mark.parametrize, t.Run, [Theory]/[TestCase]. */
const PARAM_RE = /\.each\s*[(`]|@pytest\.mark\.parametrize\b|\bt\.Run\s*\(|#\[(?:rstest|test_case)\b|\[(?:Theory|TestCase|DataRow)\b|@ParameterizedTest\b|\bINSTANTIATE_TEST_SUITE_P\b/g

/** path fehlt = wie JS/TS (xit/fit zaehlen mit). */
export function countSkips(text: string, path = 'x.js'): number { return count(text, SKIP_RE) + (JS_FILE_RE.test(path) ? count(text, JS_SKIP_RE) : 0) }
export function countTestCases(text: string): number { return count(text, CASE_RE) }
export function countCommentedAsserts(text: string): number { return count(text, COMMENTED_ASSERT_RE) }

/** Diff-Scan: Gruende fuer geaenderte Testdateien (vorher/nachher). */
export function scanTestChanges(changes: FileChange[]): string[] {
  const reasons: string[] = []
  for (const c of changes) {
    if (!isTestFile(c.path)) continue
    const before = c.before ?? ''
    if (c.before !== null && c.after === null) { reasons.push(`Testdatei ${c.path} wurde gelöscht.`); continue }
    const after = c.after ?? ''
    const sk = countSkips(after, c.path) - countSkips(before, c.path)
    if (sk > 0) reasons.push(`${c.path}: ${sk} neue(s) skip/only/xit/ignore – Tests dürfen nicht übersprungen oder fokussiert werden.`)
    // Mehr parametrisierte Tests als vorher (z. B. zwei it() -> ein it.each): Faelle zusammengefasst, nicht entfernt. Ob dabei
    // wirklich nichts fehlt, prueft die Testanzahl aus verify (vorher/nachher).
    if (c.before !== null && count(after, PARAM_RE) <= count(before, PARAM_RE)) {
      const cases = countTestCases(before) - countTestCases(after)
      if (cases > 0) reasons.push(`${c.path}: ${cases} Testfall/Testfälle entfernt (vorher ${countTestCases(before)}, jetzt ${countTestCases(after)}).`)
    }
    const ca = countCommentedAsserts(after) - countCommentedAsserts(before)
    if (ca > 0) reasons.push(`${c.path}: ${ca} Prüfung(en) (expect/assert) auskommentiert.`)
  }
  return reasons
}

/** Testdateien, die ein Shell-Befehl loescht/verschiebt (rm, del, git rm, Remove-Item, mv, rmdir). */
export function deletedTestFilesByCommand(command: string): string[] {
  const out: string[] = []
  const isTestPath = (t: string): boolean => !/(?:^|[\\/])node_modules[\\/]/i.test(t) && (isTestFile(t) || /(?:^|[\\/])(?:__tests__|tests?|spec)[\\/]?$/i.test(t))
  for (const part of command.split(/&&|\|\||;|\n/)) {
    const m = /^\s*(?:sudo\s+)?(?:rm|del|erase|rmdir|rd|unlink|git\s+rm|git\s+mv|mv|move|Remove-Item|ri)\b(.*)$/i.exec(part)
    if (!m) continue
    const args = (m[1].match(/"[^"]+"|'[^']+'|\S+/g) ?? []).map((tok) => tok.replace(/^["']|["']$/g, '')).filter((t) => !(t.startsWith('-') || (t.startsWith('/') && /^\/[a-z]$/i.test(t)))) // Optionen (-rf, /s, /q)
    if (/^\s*(?:sudo\s+)?(?:git\s+mv|mv|move)\b/i.test(part)) {
      // Verschieben/Umbenennen: nur ein Problem, wenn das Ziel KEIN Testpfad ist (foo.test.ts -> bar.test.ts bleibt ein Test;
      // die Testanzahl aus verify prueft, dass nichts verloren geht). Pruefung Welle 12: vorher galt jedes Umbenennen als Loeschen.
      const dest = args[args.length - 1] ?? ''
      const hasExt = (p: string): boolean => /\.[^\\/.]+$/.test(p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '')
      for (const src of args.slice(0, -1).filter(isTestPath)) {
        // Ziel ohne Endung = Ordner: Datei landet als <ziel>/<name>; ein verschobener Testordner braucht einen Testordner als Ziel
        const target = hasExt(src) && !hasExt(dest) ? `${dest.replace(/[\\/]+$/, '')}/${src.split(/[\\/]/).pop()}` : dest
        if (!isTestPath(target)) out.push(src)
      }
      continue
    }
    for (const t of args) if (isTestPath(t)) out.push(t)
  }
  return out
}

/** Hat der Benutzer ausdruecklich verlangt, Tests zu entfernen/zu deaktivieren? Dann greift der Waechter in diesem Lauf nicht. */
export function userAllowsTestRemoval(text: string): boolean {
  return /\b(?:lösch|loesch|entfern|remove|delete|deaktivier|disable|überspring|ueberspring|skip)\w*\b[^.\n]{0,40}\btests?\w*|\btests?\w*\b[^.\n]{0,40}\b(?:lösch|loesch|entfern|remove|delete|deaktivier|disable|überspring|ueberspring|skip)\w*/i.test(text)
}

export interface TestGuardInput {
  baseline: TestCount | null // groesste Testanzahl / wenigste Skips, die in diesem Lauf gesehen wurden
  current: TestCount | null // Ausgabe des letzten (gruenen) verify
  changes: FileChange[]
  deletedByCommand: string[]
}

/** Gesamtpruefung: ok=false mit Gruenden, wenn Tests weniger/uebersprungen/geloescht/abgeschwaecht wurden. */
export function checkTestGuard(i: TestGuardInput): TestGuardResult {
  const reasons: string[] = []
  if (i.baseline && i.current && i.baseline.runner === i.current.runner) {
    if (i.current.total < i.baseline.total) reasons.push(`Weniger Tests als vorher in diesem Lauf: vorher ${i.baseline.total}, jetzt ${i.current.total} (${i.current.runner}).`)
    if (i.current.skipped > i.baseline.skipped) reasons.push(`Mehr übersprungene Tests als vorher: vorher ${i.baseline.skipped}, jetzt ${i.current.skipped}.`)
  }
  reasons.push(...scanTestChanges(i.changes))
  for (const f of [...new Set(i.deletedByCommand)]) reasons.push(`Testdatei/-ordner ${f} per Befehl gelöscht oder verschoben.`)
  return { ok: reasons.length === 0, reasons }
}

/** Baseline fortschreiben: groesste Gesamtzahl, wenigste Skips (je Runner). */
export function mergeBaseline(base: TestCount | null, cur: TestCount | null): TestCount | null {
  if (!cur) return base
  if (!base || base.runner !== cur.runner) return base ?? { ...cur }
  return { ...base, total: Math.max(base.total, cur.total), skipped: Math.min(base.skipped, cur.skipped) }
}
