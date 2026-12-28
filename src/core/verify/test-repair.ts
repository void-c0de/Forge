// Welle 22 Punkt 3: Prueftests, die nur aus technischen Gruenden scheitern (falscher Compiler/Endung/Standard, Include, Pfad,
// Linker, Namensraum, Syntax im Test selbst), werden repariert und erneut ausgefuehrt - nicht verworfen.
// - Erkennung rein aus der echten Ausgabe: der fehlgeschlagene Schritt ist ein Bau-Schritt (Kompilieren/Buendeln/Syntax) und die
//   Fehlerzeilen zeigen auf die Testdatei selbst (Fehler im Projektcode, z. B. im eingebundenen Header, sind KEIN technischer
//   Testfehler, sondern ein Befund fuer den Schiedsrichter).
// - Reparatur: automatisch (C++-Test als .c gespeichert -> .cpp; verlangter Standard -> Marke "// forge-std: c++NN") oder ueber
//   eine kurze Reparatur-Runde des Blind-Testers mit der Fehlermeldung (Erwartungen bleiben unveraendert).
// - Hoechstens PRUEFER_MAX_REPAIRS Reparaturen je Test. Danach: Namensraum/Linker (kann ein fehlendes Symbol im Code sein) geht an
//   den Schiedsrichter, alles andere gilt als "nicht ausgefuehrt (technisch)" - ein Fehler des Pruefers, nie ein Rot des Codes.
// Der Harness schreibt die reparierte Datei und aktualisiert das Pruefsummen-Manifest (der Entwickler-Agent darf das nicht).
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMessage, PrueferFileResult, ProjectProfile } from '../types'
import { PRUEFER_DIR } from '../types'
import { prueferDir, readManifest, testHash, writeManifest } from './pruefer-guard'

export const PRUEFER_MAX_REPAIRS = 2
const REPAIR_OUTPUT_MAX = 3000
const REPAIR_TEST_MAX = 8000
const REPAIR_TASK_MAX = 8000

export type TechKind = 'endung' | 'compiler' | 'standard' | 'include' | 'pfad' | 'linker' | 'namensraum' | 'import' | 'syntax'

export const TECH_KIND_TEXT: Record<TechKind, string> = {
  endung: 'falsche Dateiendung/Sprache',
  compiler: 'falscher Compiler',
  standard: 'falscher Sprachstandard',
  include: 'unbekannter Header',
  pfad: 'falscher Pfad',
  linker: 'Linkerfehler',
  namensraum: 'Namensraum/Name nicht gefunden',
  import: 'Import nicht auflösbar',
  syntax: 'Syntaxfehler im Test'
}

export interface TechnicalFailure {
  kind: TechKind
  /** Kurzbeschreibung (deutsch) mit der ersten passenden Fehlerzeile. */
  detail: string
  /** Automatisch behebbar (ohne Modell). */
  auto?: { rename?: string; std?: string }
}

/** C++-Merkmale in einer Testdatei (dann ist .c die falsche Endung). */
const CPP_IN_TEST = /#\s*include\s*<(cassert|cstdint|cstddef|cstdio|cstdlib|cstring|cmath|climits|vector|string|string_view|iostream|sstream|array|map|set|optional|memory|algorithm|utility|tuple|functional|limits|bit|span|stdexcept|numeric|iomanip)>|\bstd::|\bnamespace\s+\w|\busing\s+namespace\b|\btemplate\s*<|\bnullptr\b|\bconstexpr\b|\bauto\s+\w+\s*=|\bstatic_cast\s*</

const base = (f: string): string => f.replace(/\\/g, '/').split('/').pop() ?? f
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Ausgabe des ersten fehlgeschlagenen Schritts. */
function failedStep(r: PrueferFileResult): PrueferFileResult['steps'][number] | undefined {
  return r.steps.find((s) => s.code !== 0 && !s.timedOut)
}

/** Fehlerzeilen, die auf die Testdatei selbst zeigen ("<pfad>/name:12:3: error: ..."). */
function errorLinesInTest(output: string, name: string): string[] {
  const re = new RegExp(`(^|[\\s/\\\\])${esc(name)}:\\d+(:\\d+)?:\\s*(fatal\\s+)?error\\b.*$`, 'gim')
  return [...output.matchAll(re)].map((m) => m[0].trim())
}

/** Erste Fehlerzeile (fuer die Kurzbeschreibung). */
function firstError(output: string): string {
  return (output.split('\n').find((l) => /\berror\b|fatal|undefined reference|Could not resolve|ERR_MODULE_NOT_FOUND|syntax error/i.test(l)) ?? output.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 240)
}

/** Ist der rote Test nur technisch gescheitert? null = nein (inhaltliches Rot oder Fehler im Projektcode). */
export function technicalFailure(r: PrueferFileResult, content: string, profile?: Pick<ProjectProfile, 'primary'> | null): TechnicalFailure | null {
  if (r.status !== 'rot' || r.file.startsWith('(projekt)')) return null
  const step = failedStep(r)
  if (!step) return null
  const name = base(r.file)
  const lower = name.toLowerCase()
  const out = step.output
  if (/\.(c|cc|cpp|cxx)$/.test(lower)) {
    if (!step.build) return null
    if (lower.endsWith('.c') && (CPP_IN_TEST.test(content) || profile?.primary === 'cpp')) {
      return { kind: 'endung', detail: `C++-Test als .c gespeichert und als C gebaut (${firstError(out) || 'Kompilierfehler'})`, auto: { rename: name.replace(/\.c$/i, '.cpp') } }
    }
    const std = out.match(/-std=((?:c|gnu)\+\+(?:1[147z]|2[0abc3]|26))\b/i)?.[1]?.toLowerCase().replace(/^gnu/, 'c')
    if (std && /only available with|requires|enabled with|available with|C\+\+\w+ (extension|feature)|is a C\+\+\d+ extension/i.test(out) && !new RegExp(`forge-std\\s*:\\s*${esc(std)}`).test(content)) {
      return { kind: 'standard', detail: `Der Test braucht ${std.replace('c++', 'C++')} (${firstError(out)})`, auto: { std } }
    }
    const inTest = errorLinesInTest(out, name)
    if (/undefined reference to|unresolved external symbol|ld returned 1 exit status|Undefined symbols for architecture/i.test(out)) return { kind: 'linker', detail: firstError(out) }
    if (!inTest.length) return null // Fehler im Projektcode (z. B. im Header) - ein Befund, kein Testfehler
    const l = inTest[0]!
    if (/fatal error:.*(No such file|file not found|cannot open)/i.test(l)) return { kind: /#\s*include\s*"/.test(content) ? 'pfad' : 'include', detail: l.slice(0, 240) }
    if (/not a member of|has not been declared|was not declared in this scope|undeclared identifier|use of undeclared|is not a namespace|no member named|implicit declaration of function/i.test(out)) return { kind: 'namensraum', detail: l.slice(0, 240) }
    if (/requires.*-std=|C\+\+\d\d|only available/i.test(out)) return { kind: 'standard', detail: l.slice(0, 240) }
    return { kind: 'syntax', detail: l.slice(0, 240) }
  }
  if (/\.(mjs|cjs|js|ts|mts)$/.test(lower)) {
    if (step.build && /Could not resolve|No matching export|ERROR: /.test(out)) return { kind: 'import', detail: firstError(out) }
    const nf = out.match(/ERR_MODULE_NOT_FOUND|Cannot find module ['"]([^'"]+)['"]/)
    if (nf) return { kind: 'pfad', detail: firstError(out) }
    if (/SyntaxError/.test(out) && new RegExp(esc(name)).test(out.split('SyntaxError')[0]!.slice(-400))) return { kind: 'syntax', detail: firstError(out) }
    return null
  }
  if (/\.(sh|bash)$/.test(lower) && step.build) return { kind: 'syntax', detail: firstError(out) }
  if (lower.endsWith('.py') && /^\s*File ".*\b(?:pruefer[\\/])?\w*\.py", line \d+[\s\S]{0,400}?^(SyntaxError|IndentationError)/m.test(out) && new RegExp(`${esc(name)}", line \\d+`).test(out)) {
    return { kind: 'syntax', detail: firstError(out) }
  }
  return null
}

/** Bleibt ein technischer Fehler nach allen Reparaturen, kann er am Code liegen (fehlendes Symbol) -> Schiedsrichter. */
export function maybeCodeFault(kind: TechKind): boolean {
  return kind === 'namensraum' || kind === 'linker'
}

/** Nachrichten der Reparatur-Runde (frischer Kontext wie der Blind-Tester: Aufgabe, Test, Fehlermeldung, Schnittstellen). */
export function repairMessages(task: string, file: string, content: string, output: string, f: TechnicalFailure, context = '', profile?: Pick<ProjectProfile, 'testStyle'> | null): ChatMessage[] {
  const now = Date.now()
  const name = base(file)
  const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, max) + '\n… (gekürzt)' : s)
  const tailClip = (s: string, max: number): string => (s.length > max ? '… (gekürzt)\n' + s.slice(-max) : s)
  const style = profile?.testStyle
  const user = [
    `Dein Test ${name} ist aus einem TECHNISCHEN Grund gescheitert (${TECH_KIND_TEXT[f.kind]}): ${f.detail}`,
    'Repariere NUR das Technische (Endung, Compiler/Standard, Include, Pfad, Namensraum, Syntax). Jede Erwartung (erwarteter Wert, erwartetes Verhalten) bleibt genau so, wie sie ist – lösche oder lockere keinen Fall.',
    `Aufgabe des Benutzers (Original):\n${clip(task.trim(), REPAIR_TASK_MAX)}`,
    context ? `Öffentliche Schnittstellen (nur Signaturen):\n${clip(context, 8000)}` : '',
    style ? `Testsprache: ${style.framework}. Dateiendung ${style.ext}. ${style.hint}` : '',
    `Bisheriger Test (${PRUEFER_DIR}/${name}):\n\`\`\`\n${clip(content, REPAIR_TEST_MAX)}\n\`\`\``,
    `Fehlermeldung (echte Ausführung):\n\`\`\`\n${tailClip(output.trim(), REPAIR_OUTPUT_MAX)}\n\`\`\``,
    ['Antwortformat (genau so, eine Datei):', '### DATEI: <dateiname>', '```', '<vollständiger reparierter Testcode>', '```'].join('\n')
  ].filter(Boolean).join('\n\n')
  return [
    { role: 'system', content: 'Du bist der unabhängige Tester von vorhin. Du hast den Code NICHT gesehen. Du reparierst nur technische Fehler deines eigenen Tests. Keine Werkzeuge; antworte nur im verlangten Format.', createdAt: now },
    { role: 'user', content: user, createdAt: now }
  ]
}

/** Reparierte Datei schreiben (Harness): alte Datei/Manifest-Eintrag entfernen, neue schreiben und Pruefsumme eintragen. */
export function applyRepair(cwd: string, oldName: string, newName: string, content: string): void {
  const dir = prueferDir(cwd)
  const m = readManifest(cwd) ?? { task: '', createdAt: Date.now(), files: {} }
  if (oldName !== newName) {
    delete m.files[oldName]
    try {
      rmSync(join(dir, oldName), { force: true })
    } catch {
      /* schon weg */
    }
  }
  writeFileSync(join(dir, newName), content, 'utf8')
  m.files[newName] = testHash(content)
  writeManifest(cwd, m)
}

export interface RepairState {
  /** Reparaturen je (aktuellem) Dateinamen. */
  counts: Map<string, number>
  log: { file: string; kind: string; how: string }[]
  /** Dateien, die nach PRUEFER_MAX_REPAIRS Reparaturen weiter technisch scheitern (relativ, .forge/pruefer/...). */
  exhausted: Map<string, TechnicalFailure>
}

export function newRepairState(): RepairState {
  return { counts: new Map(), log: [], exhausted: new Map() }
}

export interface RepairRequest {
  file: string
  content: string
  output: string
  failure: TechnicalFailure
}

/** Neuer Dateiname aus der Modell-Antwort: nur die Endung darf wechseln, der Name bleibt (kein Ueberschreiben anderer Tests). */
function repairedName(oldName: string, proposed: string | undefined): string {
  if (!proposed) return oldName
  const stem = (n: string): string => n.replace(/(\.pruefer)?(\.test)?\.[^.]+$/, '').replace(/_test$/, '')
  const ext = (n: string): string => n.slice(stem(n).length)
  return stem(proposed) === stem(oldName) ? proposed : stem(oldName) + ext(proposed)
}

/** Alle technisch gescheiterten roten Tests reparieren. true = mindestens eine Datei wurde geaendert (dann erneut ausfuehren). */
export async function repairTechnical(o: {
  cwd: string
  reds: PrueferFileResult[]
  state: RepairState
  profile?: Pick<ProjectProfile, 'primary'> | null
  /** Reparatur-Runde des Blind-Testers (Antwort im Format "### DATEI: ..."); fehlt = nur automatische Reparaturen. */
  repair?: (req: RepairRequest) => Promise<string>
  parse: (answer: string) => { name: string; content: string }[]
  onProgress?: (text: string) => void
  signal?: AbortSignal
}): Promise<boolean> {
  let changed = false
  for (const r of o.reds) {
    if (o.signal?.aborted) break
    const name = base(r.file)
    const path = join(prueferDir(o.cwd), name)
    if (!existsSync(path)) continue
    const content = readFileSync(path, 'utf8')
    const f = technicalFailure(r, content, o.profile)
    if (!f) continue
    const n = o.state.counts.get(name) ?? 0
    if (n >= PRUEFER_MAX_REPAIRS) {
      o.state.exhausted.set(r.file, f)
      continue
    }
    const step = failedStep(r)
    const output = step ? `$ ${step.command}\n${step.output}` : r.reason ?? ''
    let newName = name
    let newContent: string | null = null
    let how = ''
    if (f.auto?.rename && !existsSync(join(prueferDir(o.cwd), f.auto.rename))) {
      newName = f.auto.rename
      newContent = content
      how = `als ${newName} gespeichert und mit dem C++-Compiler gebaut`
    } else if (f.auto?.std) {
      newContent = `// forge-std: ${f.auto.std}\n${content.replace(/^\s*\/\/\s*forge-std\s*:.*\n/im, '')}`
      how = `mit -std=${f.auto.std} gebaut`
    } else if (o.repair) {
      o.onProgress?.(`Blind-Tester repariert ${r.file} (${TECH_KIND_TEXT[f.kind]}) …`)
      let answer = ''
      try {
        answer = await o.repair({ file: r.file, content, output, failure: f })
      } catch {
        answer = ''
      }
      const file = o.parse(answer)[0]
      if (file && file.content.trim() && file.content !== content) {
        newName = repairedName(name, file.name)
        if (newName !== name && existsSync(join(prueferDir(o.cwd), newName))) newName = name
        newContent = file.content
        how = 'vom Blind-Tester mit der Fehlermeldung repariert'
      }
    }
    o.state.counts.set(newName, n + 1)
    if (newName !== name) o.state.counts.delete(name)
    if (newContent === null) {
      if (n + 1 >= PRUEFER_MAX_REPAIRS) o.state.exhausted.set(r.file, f)
      continue
    }
    applyRepair(o.cwd, name, newName, newContent)
    o.state.exhausted.delete(r.file)
    o.state.log.push({ file: `${PRUEFER_DIR}/${newName}`, kind: TECH_KIND_TEXT[f.kind], how })
    o.onProgress?.(`${r.file}: technisch repariert (${how}) – läuft erneut …`)
    changed = true
  }
  return changed
}
