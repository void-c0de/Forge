// QoL-Paket: @-Erwaehnung (Fuzzy-Ranking, .gitignore, Symbole), Einfuege-Chips (Schwelle, Nachricht beim Senden) und
// geaenderte Dateien je Lauf (einzeln zuruecksetzen, Vergleich vorher/jetzt, Liste unter der Fertig-Karte).
// Nur erfundene Testdaten in temporaeren Ordnern.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtemp, writeFile, rm, mkdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseGitignore, isIgnored } from '../src/core/gitignore'
import { suggestFiles, clearSuggestCache, listProjectEntries, invalidateSuggestOnEvent } from '../src/main/fork'
import { getRepoMap } from '../src/core/context/repomap'
import { applySymbolMention, extractMentions, mentionAt } from '../src/renderer/src/lib/commands'
import {
  countLines, isLargePaste, insertPaste, expandPastes, livePastes, removePaste, inlinePaste, pastePlaceholder, PASTE_CHIP_MIN_LINES, PASTE_CHIP_MAX_CHARS
} from '../src/renderer/src/lib/pastechips'
import { PasteChips } from '../src/renderer/src/components/Composer'
import { BackupStore, type BackupRunInfo } from '../src/main/backups'
import { CompareView, restoreConfirmText } from '../src/renderer/src/components/ChangesPanel'
import { IPC } from '../src/core/ipc-channels'
import { ALLOWED_CALLS } from '../src/main/remote'

let base: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-qol-'))
  clearSuggestCache()
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
// 1. @-Erwaehnung
// ---------------------------------------------------------------------------

describe('.gitignore-Leser', () => {
  it('Muster, Verankerung, nur Ordner, Negation, **', () => {
    const r = parseGitignore('# Kommentar\n\n*.log\n/build-out/\ngen/\n!wichtig.log\ndocs/**/*.tmp\n')
    expect(isIgnored(r, 'a.log', false)).toBe(true)
    expect(isIgnored(r, 'sub/b.log', false)).toBe(true)
    expect(isIgnored(r, 'wichtig.log', false)).toBe(false) // spaetere Negation gewinnt
    expect(isIgnored(r, 'build-out', true)).toBe(true)
    expect(isIgnored(r, 'sub/build-out', true)).toBe(false) // "/" am Anfang = nur Wurzel
    expect(isIgnored(r, 'gen', true)).toBe(true)
    expect(isIgnored(r, 'gen', false)).toBe(false) // "gen/" nur Ordner
    expect(isIgnored(r, 'x/gen', true)).toBe(true)
    expect(isIgnored(r, 'docs/a/b/c.tmp', false)).toBe(true)
    expect(isIgnored(r, 'docs/c.tmp', false)).toBe(true)
    expect(isIgnored(r, 'src/c.tmp', false)).toBe(false)
  })

  it('Regeln eines Unterordners gelten nur darin', () => {
    const r = parseGitignore('*.dat\n', 'pkg')
    expect(isIgnored(r, 'pkg/x.dat', false)).toBe(true)
    expect(isIgnored(r, 'other/x.dat', false)).toBe(false)
  })
})

describe('@-Vorschläge im Projekt', () => {
  async function projekt(): Promise<string> {
    const cwd = join(base, 'p')
    for (const d of ['src/core', 'node_modules/lib', '.git', 'build', 'logs', 'pkg/gen', 'coverage']) await mkdir(join(cwd, d), { recursive: true })
    const files: Record<string, string> = {
      '.gitignore': 'logs/\n*.secret\n',
      'pkg/.gitignore': 'gen/\n',
      'src/core/parser.ts': 'export function parseWidget(a: string): number {\n  return a.length\n}\nexport class WidgetStore {}\n',
      'src/core/widget-parser.ts': 'export const x = 1\n',
      'src/index.ts': 'import { parseWidget } from "./core/parser"\n',
      'src/key.secret': 'erfunden',
      'logs/run.txt': 'x',
      'pkg/gen/out.ts': 'x',
      'pkg/main.ts': 'x',
      'node_modules/lib/parser.ts': 'x',
      'build/parser.js': 'x',
      'coverage/parser.html': 'x',
      'README.md': '# Testprojekt'
    }
    for (const [f, t] of Object.entries(files)) await writeFile(join(cwd, f), t)
    return cwd
  }

  it('überspringt node_modules/.git/Build-Ordner und alles aus .gitignore (auch verschachtelt)', async () => {
    const cwd = await projekt()
    const all = listProjectEntries(cwd).map((e) => e.path)
    expect(all).toContain('src/core/parser.ts')
    expect(all).toContain('pkg/main.ts')
    for (const p of ['node_modules', '.git', 'build', 'coverage', 'logs', 'logs/run.txt', 'src/key.secret', 'pkg/gen', 'pkg/gen/out.ts']) expect(all).not.toContain(p)
  })

  it('Fuzzy-Ranking: Dateiname gleich > beginnt mit > enthält > Pfad > Reihenfolge', async () => {
    const cwd = await projekt()
    const r = suggestFiles(cwd, 'parser', 12).map((x) => x.path)
    expect(r[0]).toBe('src/core/parser.ts') // Dateiname beginnt mit "parser"
    expect(r).toContain('src/core/widget-parser.ts')
    expect(r.indexOf('src/core/parser.ts')).toBeLessThan(r.indexOf('src/core/widget-parser.ts'))
    expect(r.some((p) => p.startsWith('node_modules') || p.startsWith('build'))).toBe(false)
    expect(suggestFiles(cwd, 'scp', 12).map((x) => x.path)).toContain('src/core/parser.ts') // s..c..p in Reihenfolge
  })

  it('Symbole aus der Repo-Karte nur, wenn die Karte schon gebaut ist', async () => {
    const cwd = await projekt()
    expect(suggestFiles(cwd, 'parseWid', 12).some((x) => x.symbol)).toBe(false) // keine Karte -> keine Symbole (billig)
    await getRepoMap(cwd)
    clearSuggestCache()
    const r = suggestFiles(cwd, 'parseWid', 12)
    const sym = r.find((x) => x.symbol?.name === 'parseWidget')
    expect(sym).toEqual({ path: 'src/core/parser.ts', isDir: false, symbol: { name: 'parseWidget', kind: 'function', line: 1 } })
    expect(suggestFiles(cwd, 'src/core', 12).some((x) => x.symbol)).toBe(false) // Pfad-Suche ohne Symbole
  })

  it('Zwischenspeicher wird nach Dateiänderungen eines Laufs verworfen', async () => {
    const cwd = await projekt()
    expect(suggestFiles(cwd, 'frisch', 12, 1000)).toEqual([])
    await writeFile(join(cwd, 'frisch.ts'), 'x')
    expect(suggestFiles(cwd, 'frisch', 12, 2000)).toEqual([]) // noch aus dem Zwischenspeicher
    expect(invalidateSuggestOnEvent(IPC.RUN_EVENT, { type: 'text', runId: 'r', delta: 'x' })).toBe(false)
    expect(invalidateSuggestOnEvent(IPC.RUN_EVENT, { type: 'file_changed', runId: 'r', path: 'frisch.ts', kind: 'created' })).toBe(true)
    expect(suggestFiles(cwd, 'frisch', 12, 3000)).toEqual([{ path: 'frisch.ts', isDir: false }])
  })

  it('Symbol einsetzen: Name bleibt im Text, @pfad wird wie eine Datei aufgelöst', () => {
    const text = 'Bitte prüfe @parseW'
    const m = mentionAt(text, text.length)!
    const r = applySymbolMention(text, m, text.length, 'parseWidget', 'src/core/parser.ts')
    expect(r.text).toBe('Bitte prüfe `parseWidget` @src/core/parser.ts ')
    expect(r.caret).toBe(r.text.length)
    expect(extractMentions(r.text)).toEqual(['src/core/parser.ts'])
  })
  // Die Liste selbst (Dateibaum ueber dem Eingabefeld, Symbole darunter) prueft test/w74-ordner-ui.test.tsx im echten DOM
})

// ---------------------------------------------------------------------------
// 2. Einfuege-Chips
// ---------------------------------------------------------------------------

describe('Einfüge-Chips', () => {
  const big = Array.from({ length: 240 }, (_, i) => `Zeile ${i + 1}: erfundener Logeintrag $& $1`).join('\n') + '\n'

  it('Schwelle: ab 25 Zeilen oder über 2000 Zeichen', () => {
    expect(countLines('a\nb\n')).toBe(2)
    expect(isLargePaste(Array(PASTE_CHIP_MIN_LINES - 1).fill('x').join('\n'))).toBe(false)
    expect(isLargePaste(Array(PASTE_CHIP_MIN_LINES).fill('x').join('\n'))).toBe(true)
    expect(isLargePaste('y'.repeat(PASTE_CHIP_MAX_CHARS))).toBe(false)
    expect(isLargePaste('y'.repeat(PASTE_CHIP_MAX_CHARS + 1))).toBe(true)
  })

  it('beim Senden steht der Text Zeichen für Zeichen so da, als wäre er direkt eingefügt', () => {
    const before = 'Fehler analysieren: '
    const after = '\nDanke'
    const r = insertPaste(before + after, before.length, before.length, big, [])
    expect(r.text).toBe(`${before}[Eingefügt #1: 240 Zeilen]${after}`)
    expect(r.caret).toBe(before.length + pastePlaceholder(r.paste).length)
    expect(expandPastes(r.text, livePastes(r.text, r.pastes))).toBe(before + big + after) // auch "$&" bleibt unverändert
    // zweiter Einfuegetext ersetzt eine Auswahl
    const r2 = insertPaste(r.text, 0, 6, 'z'.repeat(2500), r.pastes)
    expect(r2.paste.id).toBe(2)
    expect(r2.text.startsWith('[Eingefügt #2: 1 Zeile, 2.500 Zeichen]')).toBe(true)
    expect(expandPastes(r2.text, r2.pastes)).toBe('z'.repeat(2500) + ' analysieren: ' + big + after)
  })

  it('Platzhalter gelöscht = Text weg; Chip entfernen / als Text einfügen', () => {
    const r = insertPaste('a ', 2, 2, big, [])
    expect(livePastes('a [Eingefügt #1: 240', r.pastes)).toEqual([])
    expect(removePaste(r.text + ' b', r.paste)).toBe('a b')
    expect(inlinePaste(r.text, r.paste)).toBe('a ' + big)
  })

  it('Chip zeigt Größe, Aktionen mit Hilfetext, aufgeklappt eine Vorschau', () => {
    const r = insertPaste('', 0, 0, big, [])
    const html = renderToStaticMarkup(<PasteChips pastes={r.pastes} onRemove={() => {}} onInline={() => {}} initiallyOpen={1} />)
    expect(html).toContain('Eingefügt #1: 240 Zeilen')
    expect(html).toContain('Als Text')
    expect(html).toContain('Zeile 40: erfundener')
    expect(html).not.toContain('Zeile 41: erfundener')
    expect((html.match(/<button/g) ?? []).length).toBe(3)
    expect((html.match(/<button[^>]*title="/g) ?? []).length).toBe(3)
    expect(renderToStaticMarkup(<PasteChips pastes={[]} />)).toBe('')
  })
})

// ---------------------------------------------------------------------------
// 3. Geaenderte Dateien je Lauf
// ---------------------------------------------------------------------------

describe('Einzelne Datei eines Laufs zurücksetzen', () => {
  let cwd: string
  let store: BackupStore
  let runs: Map<string, BackupRunInfo>
  beforeEach(async () => {
    cwd = join(base, 'projekt')
    await mkdir(join(cwd, 'src'), { recursive: true })
    await writeFile(join(cwd, 'src', 'a.ts'), 'export const a = 1\n')
    await writeFile(join(cwd, 'src', 'b.ts'), 'export const b = 1\n')
    runs = new Map([['r1', { sessionId: 's1', cwd, active: true }]])
    store = new BackupStore(() => join(base, 'daten', 'backups'), (id) => runs.get(id) ?? null)
    // erfundener Lauf: a.ts und b.ts geaendert, neu.ts angelegt
    store.before('r1', join(cwd, 'src', 'a.ts'))
    store.before('r1', join(cwd, 'src', 'b.ts'))
    store.before('r1', join(cwd, 'src', 'neu.ts'))
    await writeFile(join(cwd, 'src', 'a.ts'), 'export const a = 2\n')
    await writeFile(join(cwd, 'src', 'b.ts'), 'export const b = 2\n')
    await writeFile(join(cwd, 'src', 'neu.ts'), 'export const neu = true\n')
  })

  it('während des Laufs nicht möglich', () => {
    expect(() => store.restoreFile('r1', 'src/a.ts')).toThrow(/arbeitet noch/)
  })

  it('geändert: nur diese Datei zurück, die anderen bleiben', async () => {
    runs.set('r1', { sessionId: 's1', cwd })
    store.finish('r1')
    const r = store.restoreFile('r1', 'src/a.ts')
    expect(await readFile(join(cwd, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1\n')
    expect(await readFile(join(cwd, 'src', 'b.ts'), 'utf8')).toBe('export const b = 2\n')
    expect(r.changes.map((c) => c.path)).toEqual(['src/b.ts', 'src/neu.ts'])
    expect(r.canUndo).toBe(true)
    expect(() => store.restoreFile('r1', 'src/a.ts')).toThrow(/nichts zurückzusetzen/)
    // "Rückgängig" fuer den Rest funktioniert weiter
    store.undo('r1')
    expect(await readFile(join(cwd, 'src', 'b.ts'), 'utf8')).toBe('export const b = 1\n')
    expect(existsSync(join(cwd, 'src', 'neu.ts'))).toBe(false)
  })

  it('neu angelegt: wird gelöscht', () => {
    runs.set('r1', { sessionId: 's1', cwd })
    store.finish('r1')
    const r = store.restoreFile('r1', 'src/neu.ts')
    expect(existsSync(join(cwd, 'src', 'neu.ts'))).toBe(false)
    expect(r.changes.map((c) => c.path)).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it('seit dem Lauf geändert: ohne Bestätigung (force) passiert nichts', async () => {
    runs.set('r1', { sessionId: 's1', cwd })
    store.finish('r1')
    await writeFile(join(cwd, 'src', 'a.ts'), 'export const a = 3 // von Hand\n')
    const cmp = store.fileCompare('r1', 'src/a.ts')
    expect(cmp.conflict).toBe(true)
    expect(() => store.restoreFile('r1', 'src/a.ts')).toThrow(/Konflikt/)
    expect(await readFile(join(cwd, 'src', 'a.ts'), 'utf8')).toBe('export const a = 3 // von Hand\n')
    store.restoreFile('r1', 'src/a.ts', true)
    expect(await readFile(join(cwd, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1\n')
  })

  it('Pfadprüfung: fremde Pfade und Pfade außerhalb des Laufs werden abgelehnt', () => {
    runs.set('r1', { sessionId: 's1', cwd })
    store.finish('r1')
    expect(() => store.restoreFile('r1', '../ausserhalb.txt')).toThrow(/nicht selbst geschrieben/)
    expect(() => store.restoreFile('r1', 'src/c.ts')).toThrow(/nicht selbst geschrieben/)
    expect(() => store.restoreFile('unbekannt', 'src/a.ts')).toThrow(/keine Sicherung/)
    // nicht ueber den Fernzugriff freigegeben
    expect(ALLOWED_CALLS.has(IPC.RUN_RESTORE_FILE)).toBe(false)
    expect(ALLOWED_CALLS.has(IPC.RUN_FILE_COMPARE)).toBe(false)
  })

  it('Vergleich vorher/jetzt: geändert mit Sicherung, neu angelegt mit leerem Vorher', () => {
    runs.set('r1', { sessionId: 's1', cwd })
    store.finish('r1')
    expect(store.fileCompare('r1', 'src/a.ts')).toMatchObject({ kind: 'modified', before: 'export const a = 1\n', after: 'export const a = 2\n', exists: true, conflict: false, restorable: true, truncated: false })
    expect(store.fileCompare('r1', 'src/neu.ts')).toMatchObject({ kind: 'created', before: '', after: 'export const neu = true\n', restorable: true })
    expect(store.fileCompare('r1', 'src/x.ts').unavailable).toMatch(/nicht selbst geschrieben/)
  })
})

// Liste, Unterschied und Zuruecksetzen im Reiter „Änderungen“: test/w74-aenderungen.test.tsx
describe('Vergleich und Rückfrage', () => {
  it('Diff-Ansicht und Rückfrage-Texte', () => {
    const html = renderToStaticMarkup(<CompareView cmp={{ runId: 'r', path: 'src/a.ts', kind: 'modified', before: 'a\nb\nc\n', after: 'a\nB\nc\n', exists: true, conflict: false, restorable: true, truncated: false }} />)
    expect(html).toContain('vor dem Auftrag → jetzt')
    expect(html).toContain('+1')
    expect(html).toContain('−1')
    expect(restoreConfirmText({ path: 'src/neu.ts', kind: 'created' })).toContain('wird gelöscht')
    expect(restoreConfirmText({ path: 'src/a.ts', kind: 'modified', conflict: true })).toContain('nach dem Auftrag noch einmal geändert')
  })
})
