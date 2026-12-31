// Welle 22: Unabhaengiger Pruefer - Fehler aus dem task8-Lauf (header-only C++17, AUFGABE.md).
// 1. Spracherkennung header-only C++ (+ Standard aus Aufgabe/Spezifikation), Tests als .cpp mit g++ -std=c++NN
// 2. Blind-Tester bekommt die Aufgabe (erster Benutzerauftrag) und alle Spezifikationsdateien im vollen Wortlaut, keine Koerper
// 3. Schiedsrichter-Vorstufe: technisch gescheiterte Tests werden repariert und erneut ausgefuehrt, nicht verworfen
// 4. 0 Tests gelaufen = "Prüfer konnte nicht testen – Ursache: ..." (PC und App)
// 5. End-zu-End mit echtem g++: erfundenes Mini-Projekt nach dem Muster von task8, absichtlicher Masken-Fehler in sign_extend
// Nur erfundene Testdaten in Temp-Ordnern; das Modell ist der Mock-Server bzw. eine eingespeiste Funktion.
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cxxStdFromText, detectProjectProfile, findTool, specFiles } from '../src/core/verify/project-profile'
import { blindTesterMessages, extractPublicInterface, joinCSignatures, writeBlindTests, SPEC_MAX_CHARS } from '../src/core/verify/blind-tester'
import { planTestFile, runPrueferTests, type RunEnv } from '../src/core/verify/pruefer-run'
import { buildTrustReport, runPrueferFlow, testExecuted } from '../src/core/verify/referee'
import { technicalFailure, PRUEFER_MAX_REPAIRS } from '../src/core/verify/test-repair'
import { readManifest } from '../src/core/verify/pruefer-guard'
import { normalizeTestNames, runBlindCheck, blindCompleter } from '../src/main/pruefer'
import { taskFromMessages } from '../src/main/pruefer-flow'
import { trustHeadline as pcHeadline } from '../src/renderer/src/lib/trust'
import { trustHeadline as appHeadline } from '../mobile/src/lib/trust'
import { startMockServer } from './mock-server'
import type { ChatMessage, PrueferFileResult, PrueferResult, ProjectProfile } from '../src/core/types'

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      /* Windows: Datei noch offen */
    }
  }
})

function project(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w22-'))
  dirs.push(d)
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(d, ...p.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(d, ...p.split('/')), c)
  }
  return d
}

const isWin = process.platform === 'win32'
const realEnv: RunEnv = { win: isWin, find: (n) => findTool(n) }
const allTools: RunEnv = { win: false, find: (n) => `/usr/bin/${n}` }
const hasGpp = !isWin && !!findTool('g++')

// ---- Erfundenes Mini-Projekt nach dem Muster von task8 ----
const GEHEIM = 'KOERPER_GEHEIM_42'
const BITS_BUGGY = [
  '#pragma once',
  '#include <cstdint>',
  '',
  'namespace mem {',
  '',
  '/// Vorzeichenerweiterung der unteren `bits` Bits von value.',
  'inline int32_t sign_extend(uint32_t value, unsigned bits) {',
  '    // absichtlicher Fehler: obere Bits werden nicht maskiert',
  '    const uint32_t m = 1u << (bits - 1);',
  '    return static_cast<int32_t>((value ^ m) - m);',
  '}',
  '',
  'inline uint32_t low_bits(uint32_t value, unsigned bits) { return bits >= 32 ? value : (value & ((1u << bits) - 1u)); }',
  '',
  '} // namespace mem',
  ''
].join('\n')
const BITS_FIXED = BITS_BUGGY.replace('    const uint32_t m = 1u << (bits - 1);\n    return static_cast<int32_t>((value ^ m) - m);', '    const uint32_t m = 1u << (bits - 1);\n    const uint32_t v = bits >= 32 ? value : (value & ((1u << bits) - 1u));\n    return static_cast<int32_t>((v ^ m) - m);')
const HEXDUMP = [
  '#pragma once',
  '#include <string>',
  '#include <vector>',
  '#include <cstdint>',
  'namespace mem {',
  'inline std::string hex_byte(uint8_t b) { static const char* d = "0123456789abcdef"; std::string s; s += d[b >> 4]; s += d[b & 15]; /* ' + GEHEIM + ' */ return s; }',
  'std::string hexdump(const std::vector<uint8_t>& data,',
  '                    unsigned width);',
  '}',
  ''
].join('\n')
const AUFGABE = [
  '# Aufgabe: Speicher-Werkzeuge (C++17, header-only)',
  '',
  'Schreibe die Header `mem/bits.h` und `mem/hexdump.h` im Namensraum `mem`. Sprache: C++17, nur Header.',
  '',
  '## mem/bits.h',
  '- `int32_t sign_extend(uint32_t value, unsigned bits)`: nimmt NUR die unteren `bits` Bits von `value` und erweitert das Vorzeichen.',
  '  Höhere Bits werden ignoriert. Beispiel: `sign_extend(0xFFFF1F, 5) == -1`, `sign_extend(0x0F, 5) == 15`.',
  '- `uint32_t low_bits(uint32_t value, unsigned bits)`: die unteren `bits` Bits.',
  ''
].join('\n')

function task8Project(bits = BITS_BUGGY): string {
  return project({ 'AUFGABE.md': AUFGABE, 'mem/bits.h': bits, 'mem/hexdump.h': HEXDUMP })
}

const BLIND_TEST = [
  '#include <cassert>',
  '#include <cstdint>',
  '#include "mem/bits.h"',
  '',
  'int main() {',
  '    assert(mem::low_bits(0xFF, 4) == 0xF); // weil AUFGABE.md: die unteren bits Bits',
  '    assert(mem::sign_extend(0x0F, 5) == 15); // weil AUFGABE.md: Beispiel',
  '    assert(mem::sign_extend(0xFFFF1F, 5) == -1); // weil AUFGABE.md: hoehere Bits werden ignoriert',
  '    return 0;',
  '}'
].join('\n')

describe('Welle 22 Punkt 1: header-only C++ erkennen, Tests als .cpp mit g++ -std=c++NN', () => {
  it('nur .h mit namespace/std:: -> C++, Testendung .cpp, Standard aus AUFGABE.md; reines C bleibt C', () => {
    const d = task8Project()
    const p = detectProjectProfile(d, allTools)
    expect(p.primary).toBe('cpp')
    expect(p.languages).not.toContain('c')
    expect(p.testStyle?.ext).toBe('.cpp')
    expect(p.testStyle?.hint).toContain('-std=c++17')
    expect(p.cxxStd).toBe('-std=c++17')
    expect(p.langNote).toContain('AUFGABE.md')
    expect(p.missingTools.map((m) => m.tool)).not.toContain('gcc')
    // Angabe in der Aufgabe schlaegt die Datei
    expect(detectProjectProfile(d, { ...allTools, task: 'Bitte in C++20 umsetzen.' }).cxxStd).toBe('-std=c++20')
    // Nur die Angabe "C++" in README (Header ohne C++-Merkmale) reicht auch
    const r = project({ 'README.md': 'Kleine C++-Bibliothek.', 'lib/a.h': 'int add(int a, int b);\n' })
    expect(detectProjectProfile(r, allTools).primary).toBe('cpp')
    // Reines C: .h ohne C++-Merkmale, keine C++-Angabe
    const c = project({ 'lib/a.h': '#include <stdint.h>\nint add(int a, int b);\n', 'lib/a.c': '#include "a.h"\nint add(int a, int b) { return a + b; }\n' })
    expect(detectProjectProfile(c, allTools).primary).toBe('c')
    expect(cxxStdFromText('Sprache: C++ 20')).toBe('-std=c++20')
    expect(cxxStdFromText('-std=c++2a')).toBe('-std=c++20')
    expect(cxxStdFromText('Programmiersprache C')).toBeNull()
  })

  it('Testdatei .c im C++-Projekt wird .cpp; Bauplan nutzt g++ mit dem Standard der Aufgabe, nie gcc -std=c11', () => {
    const d = task8Project()
    const p = detectProjectProfile(d, { ...allTools, task: 'C++20' })
    expect(normalizeTestNames([{ name: 'test_bits.c', content: BLIND_TEST }], p).map((f) => f.name)).toEqual(['test_bits.cpp'])
    writeBlindTests(d, 'x', [{ name: 'test_bits.cpp', content: BLIND_TEST }])
    const plan = planTestFile(d, 'test_bits.cpp', p, allTools)
    expect(plan.steps[0]!.command).toMatch(/^g\+\+ -std=c\+\+20 /)
    expect(plan.steps[0]!.command).not.toContain('-std=c11')
    expect(plan.steps[0]!.gate).toBe(true)
  })
})

describe('Welle 22 Punkt 2: Blind-Tester bekommt Aufgabe und Spezifikation im vollen Wortlaut', () => {
  it('erster Benutzerauftrag + spaetere Ergaenzungen; der Knopf „Weitermachen“ zaehlt nicht', () => {
    const m = (content: string, role: ChatMessage['role'] = 'user'): ChatMessage => ({ role, content, createdAt: 1 })
    const msgs = [m('Lies AUFGABE.md und setze alles um.'), m('…', 'assistant'), { ...m('weiter'), fortsetzt: 'weiter' as const }, m('Mach die Tests grün.'), m('## Fertig', 'assistant')]
    const t = taskFromMessages(msgs)
    expect(t.startsWith('Lies AUFGABE.md und setze alles um.')).toBe(true)
    expect(t).toContain('Mach die Tests grün.')
    expect(t).not.toContain('weiter')
  })

  it('AUFGABE.md (lang) und genannte Dateien im vollen Wortlaut, Header-Signaturen ja, Koerper nein', () => {
    const lang = AUFGABE + '\n' + 'Weitere Regeln. '.repeat(600) + '\nSCHLUSS-MARKE-DER-SPEZIFIKATION\n'
    expect(lang.length).toBeGreaterThan(9000) // frueher nach 5000 Zeichen abgeschnitten
    const d = project({ 'AUFGABE.md': lang, 'notes/format.txt': 'Hexdump-Format: 16 Bytes je Zeile.', 'mem/bits.h': BITS_BUGGY, 'mem/hexdump.h': HEXDUMP })
    const task = 'Setze AUFGABE.md um, Format siehe notes/format.txt.'
    expect(specFiles(d, task)).toEqual(expect.arrayContaining(['AUFGABE.md', 'notes/format.txt']))
    const p = detectProjectProfile(d, { ...allTools, task })
    const iface = extractPublicInterface(d, p, [], task)
    const prompt = blindTesterMessages(task, iface, p)[1]!.content
    expect(prompt).toContain(task)
    expect(prompt).toContain('SCHLUSS-MARKE-DER-SPEZIFIKATION')
    expect(prompt).toContain('Hexdump-Format: 16 Bytes je Zeile.')
    expect(prompt).toContain('sign_extend(uint32_t value, unsigned bits)')
    expect(prompt).toContain('hex_byte(uint8_t b)') // einzeiliger Koerper -> nur der Kopf
    expect(prompt).toContain('hexdump(const std::vector<uint8_t>& data, unsigned width)') // mehrzeiliger Kopf
    expect(prompt).not.toContain(GEHEIM)
    expect(prompt).not.toContain('(value ^ m) - m')
    expect(prompt).toContain('C++17')
  })

  it('Gesamtgrenze: gekuerzt nur mit Hinweis; einzeilige Koerper werden technisch abgeschnitten', () => {
    const d = project({ 'AUFGABE.md': 'x'.repeat(SPEC_MAX_CHARS + 5000), 'a.h': 'namespace a { inline int f(int x) { return x * 2; } }\n' })
    const p = detectProjectProfile(d, allTools)
    const prompt = blindTesterMessages('Aufgabe', extractPublicInterface(d, p, [], 'Aufgabe'), p)[1]!.content
    expect(prompt).toContain('gekürzt: Gesamtgrenze')
    expect(joinCSignatures('inline int f(int x) { return x * 2; }')).toBe('inline int f(int x) {')
    expect(joinCSignatures('    if (x) { y(); }')).toBe('    if (x) { y(); }')
  })
})

const step = (o: Partial<PrueferFileResult['steps'][number]>): PrueferFileResult['steps'][number] => ({ label: 'Kompilieren', command: 'gcc x', code: 1, timedOut: false, output: '', durationMs: 1, build: true, ...o })
const cppProfile = (): ProjectProfile => ({ languages: ['cpp'], primary: 'cpp', buildSystems: [], testFrameworks: [], kind: 'bibliothek', entryPoints: [], testStyle: { ext: '.cpp', framework: 'cassert', hint: '' }, missingTools: [] })

describe('Welle 22 Punkt 3: technische Testfehler reparieren statt verwerfen', () => {
  it('Erkennung: Endung, Include, Namensraum im Test; Fehler im Projekt-Header ist KEIN Testfehler; Laufzeit-Rot auch nicht', () => {
    const f = '.forge/pruefer/test_bits.c'
    const endung = technicalFailure({ file: f, status: 'rot', steps: [step({ output: '.forge/pruefer/test_bits.c:1:10: fatal error: cassert: No such file or directory' })] }, BLIND_TEST, cppProfile())
    expect(endung).toMatchObject({ kind: 'endung', auto: { rename: 'test_bits.cpp' } })
    const g = '.forge/pruefer/t.cpp'
    expect(technicalFailure({ file: g, status: 'rot', steps: [step({ output: '.forge/pruefer/t.cpp:3:10: fatal error: bits.h: No such file or directory' })] }, '#include "bits.h"', cppProfile())?.kind).toBe('pfad')
    expect(technicalFailure({ file: g, status: 'rot', steps: [step({ output: ".forge/pruefer/t.cpp:6:5: error: 'sign_extend' was not declared in this scope" })] }, 'x', cppProfile())?.kind).toBe('namensraum')
    expect(technicalFailure({ file: g, status: 'rot', steps: [step({ output: "In file included from .forge/pruefer/t.cpp:1:\nmem/bits.h:9:5: error: expected ';' before 'return'" })] }, 'x', cppProfile())).toBeNull()
    expect(technicalFailure({ file: g, status: 'rot', steps: [step({ code: 0 }), step({ label: 'Ausführen', build: false, code: 134, output: "t: Assertion `x == -1' failed." })] }, 'x', cppProfile())).toBeNull()
  })

  it('Ablauf: technischer Fehler -> Reparatur-Runde des Blind-Testers -> erneut ausgefuehrt, Schiedsrichter nie gefragt', async () => {
    const d = task8Project(BITS_FIXED)
    writeBlindTests(d, 'x', [{ name: 'test_bits.cpp', content: BLIND_TEST.replace(/mem::/g, '') }])
    const p = detectProjectProfile(d, allTools)
    const fake = (results: PrueferFileResult[]): PrueferResult => ({ profile: p, testFiles: [], cases: [], checklist: [], results })
    const content = (): string => readFileSync(join(d, '.forge', 'pruefer', 'test_bits.cpp'), 'utf8')
    let reruns = 0
    const asked: string[] = []
    const judged: number[] = []
    const report = await runPrueferFlow({
      cwd: d,
      task: 'AUFGABE.md',
      check: async () => fake([{ file: '.forge/pruefer/test_bits.cpp', status: 'rot', steps: [step({ output: ".forge/pruefer/test_bits.cpp:6:12: error: 'low_bits' was not declared in this scope; did you mean 'mem::low_bits'?" })] }]),
      rerun: async () => {
        reruns++
        const ok = content().includes('mem::')
        return [{ file: '.forge/pruefer/test_bits.cpp', status: ok ? 'gruen' : 'rot', steps: ok ? [step({ code: 0 }), step({ label: 'Ausführen', build: false, code: 0 })] : [step({ output: "x" })] }]
      },
      judge: async () => (judged.push(1), '{"urteil":"test_falsch","begruendung":"technisch kaputt"}'),
      ask: async () => ({ choice: 'skip' }),
      fix: async () => ({ ok: true }),
      repair: async (req) => {
        asked.push(req.output)
        return `### DATEI: test_bits.cpp\n\`\`\`cpp\n${BLIND_TEST}\n\`\`\``
      },
      win: false
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('was not declared')
    expect(judged).toHaveLength(0) // frueher: Schiedsrichter -> test_falsch -> verworfen
    expect(reruns).toBe(1)
    expect(report.discarded).toEqual([])
    expect(report.level).toBe('belegt')
    expect(report.repaired?.[0]).toMatchObject({ file: '.forge/pruefer/test_bits.cpp', kind: 'Namensraum/Name nicht gefunden' })
    expect(readManifest(d)!.files['test_bits.cpp']).toBeTruthy()
  })

  it.skipIf(!hasGpp)('echt: C++-Test als .c (gcc -std=c11 scheitert) wird automatisch .cpp und laeuft mit g++', async () => {
    const d = task8Project(BITS_FIXED)
    writeBlindTests(d, 'x', [{ name: 'test_bits.c', content: BLIND_TEST }])
    // Profil absichtlich als C (wie im task8-Lauf), damit die erste Ausfuehrung mit gcc -std=c11 scheitert
    const cProfile: ProjectProfile = { ...cppProfile(), languages: ['c'], primary: 'c', testStyle: { ext: '.c', framework: 'assert.h', hint: '' } }
    const first = await runPrueferTests(d, cProfile, { env: realEnv, projectChecks: false })
    expect(first[0]!.status).toBe('rot')
    expect(first[0]!.steps[0]!.command).toContain('-std=c11')
    expect(testExecuted(first[0]!)).toBe(false)
    let judged = 0
    const report = await runPrueferFlow({
      cwd: d,
      task: AUFGABE,
      check: async () => ({ profile: cProfile, testFiles: [], cases: [], checklist: [], results: first }),
      rerun: () => runPrueferTests(d, detectProjectProfile(d, realEnv), { env: realEnv, projectChecks: false }),
      judge: async () => (judged++, '{"urteil":"test_falsch","begruendung":"x"}'),
      ask: async () => ({ choice: 'skip' }),
      fix: async () => ({ ok: true }),
      win: false
    })
    expect(judged).toBe(0)
    expect(existsSync(join(d, '.forge', 'pruefer', 'test_bits.c'))).toBe(false)
    expect(existsSync(join(d, '.forge', 'pruefer', 'test_bits.cpp'))).toBe(true)
    expect(report.level).toBe('belegt')
    expect(report.repaired?.[0]?.how).toContain('C++-Compiler')
  }, 120_000)

  it(`hoechstens ${PRUEFER_MAX_REPAIRS} Reparaturen; danach "technisch nicht lauffaehig" statt Rot`, async () => {
    const d = task8Project(BITS_FIXED)
    writeBlindTests(d, 'x', [{ name: 't.cpp', content: '#include "fehlt.h"\n' }])
    const red = (): PrueferFileResult[] => [{ file: '.forge/pruefer/t.cpp', status: 'rot', steps: [step({ output: '.forge/pruefer/t.cpp:1:10: fatal error: fehlt.h: No such file or directory' })] }]
    let repairs = 0
    let judged = 0
    const report = await runPrueferFlow({
      cwd: d,
      task: 'x',
      check: async () => ({ profile: cppProfile(), testFiles: [], cases: [], checklist: [], results: red() }),
      rerun: async () => red(),
      judge: async () => (judged++, ''),
      ask: async () => ({ choice: 'skip' }),
      fix: async () => ({ ok: true }),
      repair: async () => (repairs++, `### DATEI: t.cpp\n\`\`\`\n#include "fehlt.h" // ${repairs}\n\`\`\``),
      win: false
    })
    expect(repairs).toBe(PRUEFER_MAX_REPAIRS)
    expect(judged).toBe(0)
    expect(report.files[0]!.status).toBe('nicht_ausgefuehrt')
    expect(report.level).toBe('pruefer_fehler')
    expect(report.cause).toContain('technisch nicht lauffähig')
  })
})

describe('Welle 22 Punkt 4: 0 Tests gelaufen = Fehler des Pruefers (PC und App)', () => {
  it('alle Tests scheitern am Kompilieren, kein Befund -> pruefer_fehler mit konkreter Ursache', () => {
    const results: PrueferFileResult[] = [{ file: '.forge/pruefer/test_bits.c', status: 'rot', steps: [step({ output: '.forge/pruefer/test_bits.c:1:10: fatal error: cassert: No such file or directory' })], reason: 'Kompilieren: Exit-Code 1' }]
    const r = buildTrustReport({ task: 't', check: { profile: cppProfile(), cases: [], checklist: [] }, results, verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })
    expect(r.level).toBe('pruefer_fehler')
    expect(r.levelText).toBe('Prüfer konnte nicht testen')
    expect(r.cause).toContain('Kompilierfehler in den Prüftests')
    expect(r.cause).toContain('cassert')
    expect(r.summary).toContain('Prüfer konnte nicht testen – Ursache: Kompilierfehler')
    for (const h of [pcHeadline(r), appHeadline(r)]) expect(h).toBe(`Prüfer konnte nicht testen – Ursache: ${r.cause}`)
    // Blind-Tester nicht erreichbar -> diese Ursache
    const e = buildTrustReport({ task: 't', check: { profile: cppProfile(), cases: [], checklist: [], error: 'Blind-Tester nicht erreichbar: ECONNREFUSED' }, results: [], verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })
    expect(e.cause).toContain('ECONNREFUSED')
    // ein gelaufener roter Test ist kein Pruefer-Fehler
    const ran = buildTrustReport({ task: 't', check: { profile: cppProfile(), cases: [], checklist: [] }, results: [{ file: 'x', status: 'rot', steps: [step({ code: 0 }), step({ build: false, code: 1 })] }], verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })
    expect(ran.level).toBe('kompiliert')
  })
})

describe('Welle 22 Punkt 5: End-zu-End nach dem Muster von task8 (echter g++, Mock-Modell)', () => {
  it.skipIf(!hasGpp)('header-only C++17, Masken-Fehler in sign_extend: C++17 erkannt, .cpp mit g++, Test rot, code_falsch, Fix, belegt', async () => {
    const d = task8Project()
    // Der Mock-Blind-Tester liefert den Test absichtlich als .c (wie im echten Lauf)
    const blind = ['### DATEI: test_bits.c', '```c', BLIND_TEST, '```', '### FÄLLE', '- sign_extend(0xFFFF1F,5): -1 (weil AUFGABE.md: höhere Bits werden ignoriert)', '- sign_extend(0x0F,5): 15', '### NICHT AUTOMATISCH PRÜFBAR', '- nichts'].join('\n')
    const srv = await startMockServer([{ content: blind }, { content: '{"urteil":"code_falsch","begruendung":"sign_extend maskiert die oberen Bits nicht: AUFGABE.md verlangt sign_extend(0xFFFF1F, 5) == -1."}' }])
    try {
      const model = { baseUrl: srv.url + '/v1', model: 'mock', maxTokens: 512, contextWindow: 8192 } as never
      const complete = blindCompleter(model, (fn) => fn())
      const judge = blindCompleter(model, (fn) => fn(), 'Schiedsrichter', 'Schiedsrichter')
      const task = 'Lies AUFGABE.md und setze die Header um.'
      const fixes: string[] = []
      let check: PrueferResult | undefined
      const report = await runPrueferFlow({
        cwd: d,
        task,
        win: false,
        check: async () => (check = await runBlindCheck(d, task, { complete, env: realEnv, timeoutSec: 60 })),
        rerun: () => runPrueferTests(d, detectProjectProfile(d, { ...realEnv, task }), { env: realEnv, timeoutSec: 60 }),
        judge: (m) => judge(m),
        ask: async () => ({ choice: 'skip' }),
        fix: async (t) => {
          fixes.push(t)
          writeFileSync(join(d, 'mem', 'bits.h'), BITS_FIXED)
          return { ok: true }
        }
      })
      // Erkennung und Ausfuehrung
      expect(check!.profile.primary).toBe('cpp')
      expect(check!.profile.cxxStd).toBe('-std=c++17')
      expect(check!.testFiles).toEqual(['.forge/pruefer/test_bits.cpp'])
      const first = check!.results.find((r) => r.file === '.forge/pruefer/test_bits.cpp')!
      expect(first.steps[0]!.command).toMatch(/^g\+\+ -std=c\+\+17 /)
      expect(first.status).toBe('rot')
      expect(testExecuted(first)).toBe(true) // gebaut und gelaufen, rot an der Erwartung
      expect(first.steps[1]!.output).toContain('sign_extend(0xFFFF1F, 5) == -1')
      // Blind-Tester-Prompt: Aufgabe + AUFGABE.md im vollen Wortlaut, keine Koerper
      const blindReq = JSON.stringify(srv.requests[0]!.body.messages)
      expect(blindReq).toContain('sign_extend(0xFFFF1F, 5) == -1')
      expect(blindReq).toContain('Höhere Bits werden ignoriert')
      expect(blindReq).not.toContain('(value ^ m) - m')
      expect(blindReq).not.toContain(GEHEIM)
      // Schiedsrichter sah den roten Test und die Fehlermeldung, Urteil code_falsch
      const refReq = JSON.stringify(srv.requests[1]!.body.messages)
      expect(refReq).toContain('test_bits.cpp')
      expect(refReq).toContain('Assertion')
      expect(report.verdicts).toEqual([expect.objectContaining({ file: '.forge/pruefer/test_bits.cpp', verdict: 'code_falsch' })])
      expect(report.verdicts[0]!.reason).toContain('sign_extend')
      // Fix-Auftrag nennt den Fehler, danach gruen
      expect(fixes).toHaveLength(1)
      expect(fixes[0]).toContain('sign_extend(0xFFFF1F, 5) == -1')
      expect(report.found).toBe(1)
      expect(report.fixed).toBe(1)
      expect(report.level).toBe('belegt')
      expect(report.summary).toContain('1 Fehler gefunden, 1 davon behoben')
    } finally {
      await srv.close()
    }
  }, 180_000)
})
