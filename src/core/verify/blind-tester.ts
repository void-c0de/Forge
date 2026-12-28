// Welle 19 Punkt 1: Blind-Tester. Ein frischer Kontext (gleiches Modell, keine Werkzeuge) bekommt NUR die Original-Aufgabe und
// die oeffentlichen Schnittstellen des Projekts: Signaturen/Klassen (aus dem Umriss, Koerper technisch abgeschnitten), CLI-Hilfe
// (--help), Routen und Doku. Kein Entwickler-Verlauf, keine Implementierungs-Koerper. Er schreibt Tests je Projektart mit
// Normal-, Sonder- und Grenzfaellen; der Harness legt sie in .forge/pruefer/ ab (mit Pruefsummen-Manifest).
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMessage, PrueferCase, ProjectKind, ProjectProfile } from '../types'
import { PRUEFER_DIR } from '../types'
import { langOf, outlineOf, type OutlineLang } from '../context/outline'
import { isTestFile, profileSummary, specFiles, walkFiles } from './project-profile'
import { prueferDir, readManifest, testHash, writeManifest, PRUEFER_MANIFEST } from './pruefer-guard'

const IFACE_EXTS = ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.ino', '.py', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.go', '.rs', '.java', '.cs', '.sh', '.bash']
/** Grenzen, damit der Prompt klein bleibt (das Modell hat nur einen Platz). */
export const IFACE_MAX_FILES = 40
export const IFACE_MAX_CHARS = 14_000
/** Welle 22: Aufgabe + Spezifikationsdateien gehen im vollen Wortlaut an den Blind-Tester, zusammen hoechstens so viele Zeichen
 *  (gekuerzt wird nur mit Hinweis). */
export const SPEC_MAX_CHARS = 40_000
/** Hoechstens so viele Umriss-Zeilen je Datei (Header mit vielen Funktionen nicht abschneiden). */
export const IFACE_MAX_LINES_PER_FILE = 200

/** Eine Umriss-Zeile auf die reine Signatur kuerzen: Funktions-/Methodenkoerper, Pfeil-Koerper und Werte entfallen.
 *  Typen (interface/type/enum/struct) bleiben ganz - sie sind Schnittstelle. */
export function stripBody(sig: string, lang: OutlineLang): string {
  let s = sig.replace(/\s+$/, '')
  if (lang === 'py') {
    const m = s.match(/^(\s*(?:async\s+)?def\s+\w+\s*\(.*?\)\s*(?:->\s*[^:]+?)?\s*:)/) ?? s.match(/^(\s*class\s+\w+(?:\s*\([^)]*\))?\s*:)/)
    return m ? m[1]! : s.replace(/:.*$/, ':')
  }
  if (/^\s*(export\s+)?(declare\s+)?(interface|type|enum)\b/.test(s) || /^\s*(pub(\([^)]*\))?\s+)?(struct|enum|trait|type)\b/.test(s) || /^\s*type\s+\w+\s+(struct|interface)\b/.test(s)) {
    // Typdefinition: einzeilig ganz, mehrzeilig nur Kopf
    return s
  }
  if (lang === 'ts' && /^\s*export\s+(const|let|var)\s/.test(s) && !/=>/.test(s)) {
    // Konstante: kurze Literale (Zahl/String/Bool) bleiben, sonst nur Name und Typ
    const m = s.match(/^(.*?=)\s*(.*)$/)
    if (m && /^(-?\d[\d_.]*|'[^']{0,40}'|"[^"]{0,40}"|true|false|null)\s*;?$/.test(m[2]!)) return s
    return m ? `${m[1]!.replace(/\s*=$/, '')} = …` : s
  }
  const arrow = s.indexOf('=>')
  if (arrow >= 0 && lang === 'ts') return s.slice(0, arrow + 2) + ' …'
  // erste '{' nach der Parameterliste (bzw. Klassenkopf) abschneiden
  const brace = s.indexOf('{')
  if (brace >= 0) return s.slice(0, brace).replace(/\s+$/, '') + (/(class|struct|impl|namespace|interface|trait|mod)\b/.test(s.slice(0, brace)) ? ' { … }' : ' { … }')
  return s
}

/** Python/Shell/... auf Funktions-/Klassenkoepfe, C-Familie ohne #include-Rauschen. */
function signaturesOf(rel: string, text: string): string[] {
  const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase()
  if (ext === '.sh' || ext === '.bash') {
    // Shell: Funktionsnamen + Hilfe-/Usage-Zeilen (oeffentliche Bedienung), keine Koerper
    const out: string[] = []
    text.split('\n').forEach((l, i) => {
      const f = l.match(/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/)
      if (f) out.push(`${i + 1}| ${f[1]}()`)
      else if (/^\s*(echo|printf)\s+["'].*(usage|aufruf|verwendung)/i.test(l)) out.push(`${i + 1}| ${l.trim().slice(0, 160)}`)
    })
    return out
  }
  const lang = langOf(rel)
  return outlineOf(lang === 'c' ? joinCSignatures(text) : text, lang, IFACE_MAX_LINES_PER_FILE)
    .filter((l) => !/^\d+\|\s*#\s*include\b/.test(l))
    .map((l) => {
      const m = l.match(/^(\d+\|\s)(.*)$/)
      return m ? m[1]! + stripBody(m[2]!, lang) : l
    })
}

/** Welle 22: C/C++-Quelltext so aufbereiten, dass der Umriss jede Funktion findet (Zeilennummern bleiben gleich):
 *  - Attribute ([[nodiscard]]) entfernen, "template <...>"-Zeile mit der folgenden Zeile verbinden,
 *  - mehrzeilige Parameterlisten in die erste Zeile ziehen,
 *  - einzeilige Koerper ("int f(int x) { return x; }") auf den Kopf kuerzen - der Koerper kommt nie in den Prompt. */
export function joinCSignatures(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i]!.replace(/\[\[[^\]]*\]\]\s*/g, '')
    if (/^\s*template\s*<[^;{]*>\s*$/.test(l) && i + 1 < lines.length) {
      l = `${l.trimEnd()} ${lines[i + 1]!.trim()}`
      lines[i + 1] = ''
    }
    // offene Parameterliste: Folgezeilen anhaengen, bis die Klammern zu sind (hoechstens 8 Zeilen)
    const open = (s: string): number => (s.match(/\(/g)?.length ?? 0) - (s.match(/\)/g)?.length ?? 0)
    if (/^\s*[A-Za-z_][\w:<>,*&\s]*\s[*&]?[A-Za-z_~][\w:~]*\s*\(/.test(l) && !/^\s*(if|for|while|switch|return)\b/.test(l) && open(l) > 0) {
      for (let k = i + 1; k < lines.length && k <= i + 8 && open(l) > 0; k++) {
        l = `${l.trimEnd()} ${lines[k]!.trim()}`
        lines[k] = ''
      }
    }
    // einzeiliger Koerper -> nur der Kopf
    const body = l.match(/^(\s*[^=;{}()]*\([^;{}]*\)\s*(?:const|noexcept|override|final|->\s*[\w:<>,*&\s]+|\s)*)\{.*\}\s*;?\s*$/)
    if (body && !/^\s*(if|for|while|switch|return|else|do)\b/.test(l)) l = body[1]!.trimEnd() + ' {'
    // Deklaration im Header ("std::string hexdump(const Bytes& d, unsigned w);") ist Schnittstelle -> ohne ';' in den Umriss
    const decl = l.match(/^(\s*[A-Za-z_][\w:<>,*&\s]*\s[*&]?[A-Za-z_~][\w:~]*\s*\([^;{}=]*\)\s*(?:const|noexcept|override|\s)*);\s*$/)
    if (decl && !/^\s*(if|for|while|switch|return|else|do|using|typedef)\b/.test(l)) l = decl[1]!.trimEnd()
    lines[i] = l
  }
  return lines.join('\n')
}

/** Doc-Kommentare direkt ueber Deklarationen sind Doku: einzeilige JSDoc/Docstring-Zeilen behalten. */
function docLines(text: string): string[] {
  const out: string[] = []
  for (const l of text.split('\n')) {
    const t = l.trim()
    if (/^\/\*\*.*\*\/$/.test(t) || /^\/\/\/\s/.test(t) || /^"""[^"]+"""$/.test(t)) out.push(t.slice(0, 200))
    if (out.length >= 30) break
  }
  return out
}

const ROUTE_PATTERNS: { re: RegExp; fmt: (m: RegExpMatchArray) => string }[] = [
  { re: /\b(?:app|router|server|fastify|api)\.(get|post|put|delete|patch|all)\s*\(\s*['"`]([^'"`]+)['"`]/g, fmt: (m) => `${m[1]!.toUpperCase()} ${m[2]}` },
  { re: /@(?:app|bp|blueprint|router|api)\.route\s*\(\s*['"]([^'"]+)['"](?:[^)]*methods\s*=\s*\[([^\]]*)\])?/g, fmt: (m) => `${(m[2] ?? 'GET').replace(/['"\s]/g, '') || 'GET'} ${m[1]}` },
  { re: /@(?:app|router|api)\.(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/g, fmt: (m) => `${m[1]!.toUpperCase()} ${m[2]}` },
  { re: /\bHandleFunc\s*\(\s*"([^"]+)"/g, fmt: (m) => `* ${m[1]}` },
  { re: /\.(GET|POST|PUT|DELETE|PATCH)\s*\(\s*"([^"]+)"/g, fmt: (m) => `${m[1]} ${m[2]}` },
  { re: /@(Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*(?:value\s*=\s*)?"([^"]+)"/g, fmt: (m) => `${m[1] === 'Request' ? '*' : m[1]!.toUpperCase()} ${m[2]}` },
  { re: /\.Map(Get|Post|Put|Delete|Patch)\s*\(\s*"([^"]+)"/g, fmt: (m) => `${m[1]!.toUpperCase()} ${m[2]}` },
  { re: /#\[(get|post|put|delete|patch)\s*\(\s*"([^"]+)"/g, fmt: (m) => `${m[1]!.toUpperCase()} ${m[2]}` },
  { re: /\.route\s*\(\s*"([^"]+)"\s*,\s*(get|post|put|delete|patch)\s*\(/g, fmt: (m) => `${m[2]!.toUpperCase()} ${m[1]}` }
]

/** HTTP-Routen (Methode + Pfad) aus dem Quelltext - nur die Route, nie der Handler. */
export function extractRoutes(files: { rel: string; text: string }[]): string[] {
  const out: string[] = []
  for (const f of files) {
    for (const p of ROUTE_PATTERNS) {
      for (const m of f.text.matchAll(p.re)) {
        const r = `${p.fmt(m)}  (${f.rel})`
        if (!out.includes(r)) out.push(r)
      }
    }
  }
  return out.slice(0, 60)
}

function readSafe(p: string, max: number): string {
  try {
    if (statSync(p).size > 2_000_000) return ''
    return readFileSync(p, 'utf8').slice(0, max)
  } catch {
    return ''
  }
}

export interface PublicInterface {
  /** Signaturen je Datei (ohne Koerper). */
  signatures: { file: string; lines: string[] }[]
  routes: string[]
  /** Ausgabe von --help je Einstiegspunkt (vom Aufrufer gesammelt, z. B. main/pruefer.ts). */
  cliHelp: { command: string; output: string }[]
  /** Welle 22: Spezifikationsdateien (AUFGABE.md, SPEC.md, README*, TASK*.md, docs/*.md, in der Aufgabe genannte Textdateien)
   *  im vollen Wortlaut; truncated = wegen SPEC_MAX_CHARS gekuerzt (steht dann im Prompt). */
  docs: { file: string; text: string; truncated?: boolean }[]
  /** Kopf-Metadaten (package.json bin/name, Cargo-Paketname, go-Modul ...). */
  meta: string[]
}

/** Oeffentliche Schnittstellen eines Projekts. Implementierungs-Koerper werden nie uebernommen. task = Original-Aufgabe (darin
 *  genannte Spezifikationsdateien kommen mit; ihr Platz wird vom Gesamtbudget SPEC_MAX_CHARS abgezogen). */
export function extractPublicInterface(cwd: string, profile: ProjectProfile, cliHelp: PublicInterface['cliHelp'] = [], task = ''): PublicInterface {
  const files = walkFiles(cwd, IFACE_EXTS, 400).filter((f) => !isTestFile(f))
  const texts = files.map((rel) => ({ rel, text: readSafe(join(cwd, rel), 300_000) }))
  const signatures: PublicInterface['signatures'] = []
  let budget = IFACE_MAX_CHARS
  // Header und Einstiegspunkte zuerst (Schnittstelle), dann der Rest
  const order = [...texts].sort((a, b) => rank(a.rel, profile) - rank(b.rel, profile))
  for (const f of order.slice(0, IFACE_MAX_FILES)) {
    const lines = [...docLines(f.text).map((d) => `   ${d}`), ...signaturesOf(f.rel, f.text)]
    if (!lines.length) continue
    const size = lines.join('\n').length
    if (size > budget) {
      signatures.push({ file: f.rel, lines: lines.slice(0, Math.max(3, Math.floor((budget / size) * lines.length))).concat('… (gekürzt)') })
      break
    }
    budget -= size
    signatures.push({ file: f.rel, lines })
  }
  // Welle 22: Spezifikation im vollen Wortlaut (nicht mehr 5000 Zeichen README) - gekuerzt nur am Gesamtbudget, mit Hinweis
  const docs: PublicInterface['docs'] = []
  let docBudget = SPEC_MAX_CHARS - Math.min(task.trim().length, SPEC_MAX_CHARS / 2)
  for (const rel of specFiles(cwd, task)) {
    if (isTestFile(rel)) continue
    const full = readSafe(join(cwd, rel), SPEC_MAX_CHARS + 1).replace(/\r\n/g, '\n')
    if (!full.trim() || docs.some((d) => d.text === full)) continue
    if (docBudget <= 200) {
      docs.push({ file: rel, text: '', truncated: true })
      continue
    }
    const truncated = full.length > docBudget
    const t = truncated ? full.slice(0, docBudget) : full
    docs.push({ file: rel, text: t, ...(truncated ? { truncated: true } : {}) })
    docBudget -= t.length
  }
  return { signatures, routes: extractRoutes(texts), cliHelp: cliHelp.map((h) => ({ command: h.command, output: h.output.slice(0, 3000) })), docs, meta: projectMeta(cwd) }
}

function rank(rel: string, p: ProjectProfile): number {
  if (/\.(h|hpp|hh)$/i.test(rel)) return 0
  if (p.entryPoints.includes(rel)) return 1
  if (/(^|\/)(index|lib|mod|main|__init__|api)\.[a-z]+$/i.test(rel)) return 2
  return 3 + rel.split('/').length
}

/** Name/Bin/Modul aus Build-Dateien (Schnittstelle, kein Code). */
export function projectMeta(cwd: string): string[] {
  const out: string[] = []
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as Record<string, unknown>
    out.push(`package.json: name=${String(pkg.name ?? '')}${pkg.type ? ` type=${String(pkg.type)}` : ''}${pkg.main ? ` main=${String(pkg.main)}` : ''}${pkg.bin ? ` bin=${JSON.stringify(pkg.bin)}` : ''}`)
  } catch {
    /* kein package.json */
  }
  const cargo = readSafe(join(cwd, 'Cargo.toml'), 4000)
  const crate = cargo.match(/^\s*name\s*=\s*"([^"]+)"/m)
  if (crate) out.push(`Cargo: Paket ${crate[1]} (Crate-Name in Tests: ${crate[1]!.replace(/-/g, '_')})`)
  const gomod = readSafe(join(cwd, 'go.mod'), 2000).match(/^module\s+(\S+)/m)
  if (gomod) out.push(`go.mod: module ${gomod[1]}`)
  const py = readSafe(join(cwd, 'pyproject.toml'), 6000)
  const scripts = py.match(/\[project\.scripts\]([\s\S]*?)(\n\[|$)/)
  if (scripts) out.push(`pyproject [project.scripts]: ${scripts[1]!.trim().replace(/\s*\n\s*/g, '; ')}`)
  return out
}

// ---- Prompt ----

/** Testarten je Projektart (Pflichtinhalt des Auftrags). */
export function testKindsFor(kind: ProjectKind): string {
  switch (kind) {
    case 'bibliothek':
      return 'Unit-Tests der öffentlichen Funktionen/Klassen. Jede Erwartung begründet aus der Aufgabe oder der Doku (Kommentar „# weil …“ bzw. „// weil …“).'
    case 'cli':
      return 'CLI-Tests: Programm als eigener Prozess starten (mit Argumenten und ggf. stdin), Ausgabe UND Exit-Code prüfen, auch für falsche Argumente und --help. Zusätzlich Unit-Tests, wo Funktionen öffentlich sind.'
    case 'web-server':
      return 'Web-Tests: Server im Test selbst starten (freier Port über Umgebungsvariable PORT bzw. Port 0), warten bis er antwortet (höchstens 15 s), echte HTTP-Anfragen senden (Status, Header, Inhalt, falsche Eingaben, unbekannte Route), Server am Ende IMMER sauber beenden (finally).'
    case 'skript':
      return 'Skript-Tests: in einem frischen Temp-Ordner ($FORGE_PRUEFER_TMP) laufen lassen, Syntax-Check, Trockenlauf falls vorhanden, erzeugte Dateien/Ausgaben/Exit-Code prüfen, fehlende Eingabedateien.'
    case 'config':
      return 'Konfigurations-Tests: jede Datei parst fehlerfrei (Syntax), Pflichtschlüssel vorhanden, Werte im erlaubten Bereich/Typ, keine doppelten Schlüssel; Trockenlauf, wenn das Programm einen Prüfmodus hat.'
    case 'gui':
      return 'GUI/Spiel/Hardware: NUR die Logik testen (Regeln, Berechnungen, Zustandswechsel, Parser) ohne Fenster/Gerät. Alles Sichtbare oder Hardware-Abhängige kommt in den Abschnitt NICHT AUTOMATISCH PRÜFBAR.'
  }
}

export const EDGE_CASES = 'leer, 0, 1, Maximum, negativ, Überlauf, EOF/Ende der Eingabe, fehlerhafte Eingabe, fehlende Datei'

export const BLIND_SYSTEM = [
  'Du bist ein unabhängiger Tester. Du hast den Code NICHT gesehen und sollst ihn auch nicht erraten.',
  'Leite jede Erwartung nur aus der Aufgabe, der Doku und den öffentlichen Schnittstellen ab. Erwartungen, die sich daraus nicht begründen lassen, schreibst du nicht.',
  'Du hast keine Werkzeuge. Antworte nur im verlangten Format.'
].join('\n')

/** Nachrichten fuer den Blind-Tester (frischer Kontext: System + eine Benutzernachricht, kein Verlauf). */
export function blindTesterMessages(task: string, iface: PublicInterface, profile: ProjectProfile): ChatMessage[] {
  const now = Date.now()
  const style = profile.testStyle
  const sigs = iface.signatures.map((s) => `${s.file}:\n${s.lines.join('\n')}`).join('\n\n')
  const t = task.trim()
  const taskText = t.length > SPEC_MAX_CHARS / 2 ? `${t.slice(0, SPEC_MAX_CHARS / 2)}\n… (Aufgabe gekürzt: ${t.length - SPEC_MAX_CHARS / 2} Zeichen fehlen)` : t
  const parts = [
    `Aufgabe des Benutzers (Original, voller Wortlaut):\n${taskText}`,
    iface.docs.length
      ? `Spezifikation des Projekts (voller Wortlaut – maßgeblich für jede Erwartung, Namen und Signaturen):\n${iface.docs.map((d) => `--- ${d.file} ---\n${d.text}${d.truncated ? `\n… (${d.text ? 'gekürzt' : 'weggelassen'}: Gesamtgrenze von ${SPEC_MAX_CHARS} Zeichen erreicht)` : ''}`).join('\n')}`
      : '',
    `Projekt:\n${profileSummary(profile)}${iface.meta.length ? '\n' + iface.meta.join('\n') : ''}`,
    `Öffentliche Schnittstellen (nur Signaturen, Körper absichtlich entfernt):\n${sigs || '(keine erkannt)'}`,
    iface.routes.length ? `HTTP-Routen:\n${iface.routes.join('\n')}` : '',
    iface.cliHelp.length ? `CLI-Hilfe:\n${iface.cliHelp.map((h) => `$ ${h.command}\n${h.output}`).join('\n\n')}` : '',
    `Testarten für diese Projektart: ${testKindsFor(profile.kind)}`,
    `Pflichtfälle: Normalfälle, jeder Sonderfall aus der Aufgabe und die Grenzfälle ${EDGE_CASES} – soweit sie für die Schnittstelle sinnvoll sind.`,
    style
      ? `Testsprache: ${style.framework}. Dateiendung ${style.ext}. ${style.hint} Die Tests liegen in ${PRUEFER_DIR}/ und laufen im Projektordner (Umgebung: FORGE_PROJEKT = Projektordner, FORGE_PRUEFER_TMP = frischer Temp-Ordner). Keine Netzwerkzugriffe außer 127.0.0.1, keine Pakete installieren.`
      : `Keine bekannte Testsprache – schreibe ein bash-Skript (.sh, set -euo pipefail).`,
    [
      'Antwortformat (genau so):',
      '### DATEI: <dateiname>',
      '```',
      '<vollständiger Testcode>',
      '```',
      '(beliebig viele Dateien, Dateiname ohne Ordner)',
      '### FÄLLE',
      '- <Fall>: <erwartetes Ergebnis> (weil <Begründung aus Aufgabe/Doku>)',
      '### NICHT AUTOMATISCH PRÜFBAR',
      '- <was ein Mensch prüfen muss> (oder „- nichts“)'
    ].join('\n')
  ]
  return [
    { role: 'system', content: BLIND_SYSTEM, createdAt: now },
    { role: 'user', content: parts.filter(Boolean).join('\n\n'), createdAt: now }
  ]
}

// ---- Antwort lesen ----

export interface BlindTestAnswer {
  files: { name: string; content: string }[]
  cases: PrueferCase[]
  checklist: string[]
}

const ALLOWED_EXT = /(\.test\.(mjs|cjs|js|ts|mts)|_test\.go|\.(py|c|cc|cpp|cxx|rs|java|cs|sh|mjs|js|ts))$/i

/** Dateiname absichern: nur Basisname, nur erlaubte Zeichen und Endungen; sonst null. */
export function safeTestName(name: string): string | null {
  const base = name.trim().replace(/^[`'"]|[`'"]$/g, '').split(/[\\/]/).pop() ?? ''
  if (!base || base.startsWith('.') || base === PRUEFER_MANIFEST || !/^[A-Za-z0-9_.-]+$/.test(base) || !ALLOWED_EXT.test(base)) return null
  return base.slice(0, 80)
}

export function parseBlindTests(content: string): BlindTestAnswer {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, '')
  const files: BlindTestAnswer['files'] = []
  const fileRe = /^#{2,4}\s*DATEI\s*:\s*(.+?)\s*\n+```[^\n]*\n([\s\S]*?)\n```/gim
  for (const m of text.matchAll(fileRe)) {
    const name = safeTestName(m[1]!)
    if (!name || files.some((f) => f.name === name)) continue
    files.push({ name, content: m[2]!.replace(/\r\n/g, '\n') + '\n' })
  }
  // Abschnitte ausserhalb der Codebloecke: ab der Ueberschrift bis zur naechsten
  const outside = text.replace(/```[\s\S]*?```/g, '')
  const section = (head: RegExp): string[] => {
    const lines = outside.split('\n')
    const i = lines.findIndex((l) => head.test(l.trim()))
    if (i < 0) return []
    const out: string[] = []
    for (let k = i + 1; k < lines.length; k++) {
      const l = lines[k]!.trim()
      if (/^#{2,4}\s/.test(l)) break
      if (/^[-*]\s+/.test(l)) out.push(l.replace(/^[-*]\s+/, ''))
    }
    return out
  }
  const cases = section(/^#{2,4}\s*F(?:Ä|AE)LLE\b/i).map((l) => {
    const i = l.indexOf(':')
    return i > 0 ? { name: l.slice(0, i).trim(), expectation: l.slice(i + 1).trim() } : { name: l, expectation: '' }
  })
  const checklist = section(/^#{2,4}\s*NICHT\s+AUTOMATISCH\s+PR(?:Ü|UE)FBAR/i).filter((l) => !/^[„"]?nichts[“"]?\.?$/i.test(l))
  return { files, cases, checklist }
}

/** Tests in .forge/pruefer/ schreiben (Harness, nicht der Entwickler-Agent) und das Pruefsummen-Manifest aktualisieren.
 *  Fruehere Tests bleiben (Regressionsschutz); gleiche Namen werden ersetzt. Rueckgabe: relative Pfade. */
export function writeBlindTests(cwd: string, task: string, files: BlindTestAnswer['files']): string[] {
  const dir = prueferDir(cwd)
  mkdirSync(dir, { recursive: true })
  const m = readManifest(cwd) ?? { task, createdAt: Date.now(), files: {} }
  const out: string[] = []
  for (const f of files) {
    writeFileSync(join(dir, f.name), f.content, 'utf8')
    m.files[f.name] = testHash(f.content)
    out.push(`${PRUEFER_DIR}/${f.name}`)
  }
  m.task = task
  m.createdAt = Date.now()
  writeManifest(cwd, m)
  // Hinweis fuer Menschen (kein Test, nicht im Manifest)
  try {
    writeFileSync(join(dir, 'LIESMICH.txt'), 'Diese Tests hat der unabhängige Prüfer von Forge geschrieben (nur aus Aufgabe und Schnittstellen).\nDer Entwickler-Agent darf sie nicht ändern. Jede Änderung von außen wird als „manipuliert“ gemeldet.\n', 'utf8')
  } catch {
    /* egal */
  }
  return out
}
