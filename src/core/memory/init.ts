// Welle 14 Teil 2 (Punkt 5): /init - Vorschlag fuer <cwd>/FORGE.md aus erkanntem Pruefbefehl, Projektart, Struktur und Repo-Karte.
// Ohne Modell (deterministisch, kein GPU-Platz, kein Cache-Neuaufbau bis zum Speichern). Gespeichert wird erst, wenn der Benutzer den
// (bearbeitbaren) Vorschlag freigibt. Gibt es schon eine FORGE.md, ersetzt der Vorschlag nur die von /init erzeugten Abschnitte;
// eigene Abschnitte, der Kopf und "## Gelernt (Forge)" bleiben Wort fuer Wort erhalten.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { PROJECT_MEMORY_LEARNED_HEADING } from '../types'
import { detectVerifyCommand, type VerifySource } from '../verify/detect'
import { detectProjectKind } from './learn'
import { PROJECT_MEMORY_AUTO_HEAD } from './project'
import { getRepoMap } from '../context/repomap'

/** Abschnitte, die /init erzeugt (und bei erneutem /init ersetzt). Reihenfolge = Reihenfolge in der Datei. */
export const INIT_SECTIONS = ['## Prüfbefehl', '## Projekt', '## Struktur', '## Wichtige Module (Repo-Karte)'] as const
/** Abschnitt fuer eigene Regeln - wird nur angelegt, wenn er fehlt (nie ersetzt). */
export const INIT_OWN_SECTION = '## Fallen und Stil'
const OWN_SECTION_BODY = '- (Hier eigene Regeln eintragen: Stil, verbotene Befehle, bekannte Fallen dieses Projekts.)'

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'target', '__pycache__', '.venv', 'venv', 'vendor', 'coverage', '.next', '.forge', 'bin', 'obj'])
/** Bekannte Projektdateien (in dieser Reihenfolge genannt, wenn vorhanden). */
const KEY_FILES = ['package.json', 'tsconfig.json', 'pyproject.toml', 'requirements.txt', 'setup.py', 'Cargo.toml', 'go.mod', 'CMakeLists.txt', 'Makefile', 'pom.xml', 'build.gradle', 'forge.json', 'README.md', 'CLAUDE.md', 'AGENTS.md']
const SOURCE_LABEL: Record<VerifySource, string> = {
  'forge.json': 'aus forge.json', 'package.json': 'aus package.json', pytest: 'pytest erkannt', cargo: 'Cargo.toml erkannt', cmake: 'CMakeLists.txt erkannt',
  make: 'Makefile erkannt', node: 'Syntaxprüfung der JavaScript-Dateien', python: 'Syntaxprüfung der Python-Dateien', gemerkt: 'von Forge gemerkt', none: ''
}

interface DirInfo { name: string; files: number; exts: Map<string, number>; more: boolean }

/** Dateien je Ordner der obersten Ebene (rekursiv, hoechstens 4000 Eintraege je Ordner). */
function scanTop(cwd: string): { dirs: DirInfo[]; rootFiles: string[] } {
  let ents: import('node:fs').Dirent[] = []
  try {
    ents = readdirSync(cwd, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return { dirs: [], rootFiles: [] }
  }
  const dirs: DirInfo[] = []
  const rootFiles: string[] = []
  for (const e of ents) {
    if (e.name.startsWith('.')) continue
    if (e.isFile()) { rootFiles.push(e.name); continue }
    if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue
    const info: DirInfo = { name: e.name, files: 0, exts: new Map(), more: false }
    const stack = [join(cwd, e.name)]
    let seen = 0
    while (stack.length) {
      const d = stack.pop()!
      let sub: import('node:fs').Dirent[] = []
      try { sub = readdirSync(d, { withFileTypes: true }) } catch { continue }
      for (const x of sub) {
        if (++seen > 4000) { info.more = true; stack.length = 0; break }
        if (x.name.startsWith('.')) continue
        if (x.isDirectory()) { if (!SKIP_DIRS.has(x.name)) stack.push(join(d, x.name)); continue }
        if (!x.isFile()) continue
        info.files++
        const ext = extname(x.name).toLowerCase().replace(/^\./, '')
        if (ext) info.exts.set(ext, (info.exts.get(ext) ?? 0) + 1)
      }
    }
    dirs.push(info)
  }
  return { dirs, rootFiles }
}

/** Skripte aus package.json (Name: Befehl), hoechstens max. */
function packageScripts(cwd: string, max = 10): string[] {
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown> }
    return Object.entries(pkg.scripts ?? {}).filter(([, v]) => typeof v === 'string').slice(0, max).map(([k, v]) => `\`npm run ${k}\` → ${String(v).replace(/\s+/g, ' ').slice(0, 100)}`)
  } catch {
    return []
  }
}

/** Erster Absatz der README (ohne Ueberschriften, Badges, Bilder), hoechstens max Zeichen. '' = keine. */
export function readmeSummary(cwd: string, max = 300): string {
  const name = ['README.md', 'README.MD', 'Readme.md', 'readme.md', 'README.txt', 'README'].find((f) => existsSync(join(cwd, f)))
  if (!name) return ''
  let text = ''
  try {
    if (statSync(join(cwd, name)).size > 512 * 1024) return ''
    text = readFileSync(join(cwd, name), 'utf8').replace(/\r\n/g, '\n')
  } catch {
    return ''
  }
  const para: string[] = []
  let inCode = false
  for (const raw of text.split('\n')) {
    const l = raw.trim()
    if (l.startsWith('```')) { inCode = !inCode; continue }
    if (inCode) continue
    if (!l) { if (para.length) break; continue }
    if (/^#|^!\[|^\[!\[|^<|^[-=]{3,}$|^>/.test(l)) { if (para.length) break; continue }
    para.push(l)
  }
  const s = para.join(' ').replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s
}

export interface InitFacts {
  verifyCommand: string | null
  verifySource: VerifySource
  language: string
  projectType: string
  readme: string
  scripts: string[]
  dirs: DirInfo[]
  keyFiles: string[]
  repoMap: string // kompakte Karte ('' = keine Quelldateien)
}

/** Fakten fuer den Vorschlag sammeln (nur lesend). verifyOverride = Pruefbefehl aus den Einstellungen (hat Vorrang). */
export async function collectInitFacts(cwd: string, o: { verifyOverride?: string; repoMap?: boolean; repoMapChars?: number } = {}): Promise<InitFacts> {
  const detected = detectVerifyCommand(cwd)
  const verifyCommand = o.verifyOverride?.trim() || detected.command
  const kind = detectProjectKind(cwd, verifyCommand)
  const { dirs, rootFiles } = scanTop(cwd)
  const keyFiles = KEY_FILES.filter((f) => rootFiles.includes(f))
  let repoMap = ''
  if (o.repoMap !== false) {
    try {
      const map = await getRepoMap(cwd)
      if (map.fileCount > 0) repoMap = map.compactMap(o.repoMapChars ?? 1400)
    } catch {
      repoMap = ''
    }
  }
  return {
    verifyCommand,
    verifySource: o.verifyOverride?.trim() ? 'none' : detected.source,
    language: kind.language,
    projectType: kind.projectType,
    readme: readmeSummary(cwd),
    scripts: packageScripts(cwd),
    dirs,
    keyFiles,
    repoMap
  }
}

/** Die von /init erzeugten Abschnitte (Ueberschrift -> Text ohne Ueberschrift). */
export function initSections(f: InitFacts): Record<(typeof INIT_SECTIONS)[number], string> {
  const verify = f.verifyCommand
    ? `- \`${f.verifyCommand}\`${f.verifySource !== 'none' && SOURCE_LABEL[f.verifySource] ? ` (${SOURCE_LABEL[f.verifySource]})` : ' (aus den Einstellungen)'}\n- Nach jeder Änderung ausführen; Abschluss nur, wenn er grün ist.`
    : '- Noch keiner erkannt. Lege ihn in forge.json fest, z. B. {"verify": "npm test"}.'
  const project = [
    f.readme ? `- Zweck (aus der README): ${f.readme}` : '',
    `- Sprache: ${f.language}${f.projectType !== 'unbekannt' ? `, Projektart: ${f.projectType}` : ''}`,
    f.scripts.length ? `- Skripte:\n${f.scripts.map((s) => `  - ${s}`).join('\n')}` : ''
  ].filter(Boolean).join('\n')
  const dirLines = f.dirs.slice(0, 20).map((d) => {
    const top = [...d.exts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4).map(([e]) => e)
    return `- ${d.name}/ – ${d.files}${d.more ? '+' : ''} ${d.files === 1 ? 'Datei' : 'Dateien'}${top.length ? ` (${top.join(', ')})` : ''}`
  })
  if (f.dirs.length > 20) dirLines.push(`- … und ${f.dirs.length - 20} weitere Ordner`)
  if (f.keyFiles.length) dirLines.push(`- Wichtige Dateien im Projektordner: ${f.keyFiles.join(', ')}`)
  return {
    '## Prüfbefehl': verify,
    '## Projekt': project,
    '## Struktur': dirLines.join('\n') || '- (leerer Projektordner)',
    '## Wichtige Module (Repo-Karte)': f.repoMap || '- (keine Quelldateien mit erkennbaren Symbolen)'
  }
}

interface Section { heading: string; body: string }

/** Text in Kopf (vor der ersten "## "-Ueberschrift) und Abschnitte zerlegen. */
function splitSections(text: string): { head: string; sections: Section[] } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const head: string[] = []
  const sections: Section[] = []
  let cur: { heading: string; body: string[] } | null = null
  for (const l of lines) {
    if (/^##\s/.test(l)) {
      if (cur) sections.push({ heading: cur.heading, body: cur.body.join('\n') })
      cur = { heading: l.trim(), body: [] }
    } else if (cur) cur.body.push(l)
    else head.push(l)
  }
  if (cur) sections.push({ heading: cur.heading, body: cur.body.join('\n') })
  return { head: head.join('\n'), sections }
}

/**
 * Vorschlag aus vorhandenem Inhalt + neuen /init-Abschnitten: gleichnamige Abschnitte werden ersetzt, fehlende vor
 * "## Gelernt (Forge)" bzw. "## Fallen und Stil" eingefuegt (sonst angehaengt); alles andere bleibt unveraendert.
 */
export function mergeInitDraft(current: string, gen: Record<string, string>): string {
  const cur = current.replace(/\r\n/g, '\n')
  if (!cur.trim()) {
    const body = INIT_SECTIONS.map((h) => `${h}\n${gen[h].trim()}`).join('\n\n')
    return `${PROJECT_MEMORY_AUTO_HEAD}\n\n${body}\n\n${INIT_OWN_SECTION}\n${OWN_SECTION_BODY}\n`
  }
  const { head, sections } = splitSections(cur)
  const norm = (h: string): string => h.replace(/\s+/g, ' ').trim().toLowerCase()
  const out = sections.map((s) => ({ ...s }))
  for (const h of INIT_SECTIONS) {
    const hit = out.find((s) => norm(s.heading) === norm(h))
    if (hit) { hit.body = `${gen[h].trim()}\n`; continue }
    // vor "Gelernt"/"Fallen und Stil" einfuegen, sonst hinter den letzten /init-Abschnitt bzw. ans Ende
    const anchor = out.findIndex((s) => norm(s.heading) === norm(PROJECT_MEMORY_LEARNED_HEADING) || norm(s.heading) === norm(INIT_OWN_SECTION))
    const entry = { heading: h, body: `${gen[h].trim()}\n` }
    if (anchor >= 0) out.splice(anchor, 0, entry)
    else out.push(entry)
  }
  if (!out.some((s) => norm(s.heading) === norm(INIT_OWN_SECTION))) {
    const learned = out.findIndex((s) => norm(s.heading) === norm(PROJECT_MEMORY_LEARNED_HEADING))
    const entry = { heading: INIT_OWN_SECTION, body: `${OWN_SECTION_BODY}\n` }
    if (learned >= 0) out.splice(learned, 0, entry)
    else out.push(entry)
  }
  const headText = head.trimEnd()
  const body = out.map((s) => `${s.heading}\n${s.body.replace(/^\n+/, '').trimEnd()}`).join('\n\n')
  return `${headText ? headText + '\n\n' : ''}${body}\n`
}

/** Vorschlag fuer FORGE.md (vorhandener Inhalt current wird zusammengefuehrt). */
export async function buildInitDraft(cwd: string, current: string, o: { verifyOverride?: string; repoMap?: boolean } = {}): Promise<{ draft: string; facts: InitFacts }> {
  const facts = await collectInitFacts(cwd, o)
  return { draft: mergeInitDraft(current, initSections(facts)), facts }
}
