// Welle 7 (CORE-C): Abzweig einer Sitzung, Markdown-Export, Dateisuche fuer "@datei", Pruefbefehl jetzt (ohne Electron)
// sowie die reinen Funktionen der Chat-Aktionen/Diff-Anzeige im Renderer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir, readFile } from 'node:fs/promises'
import { mkdirSync, renameSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, Session } from '@core/types'

// Einstellungen ohne Electron: Datenordner = Testordner
const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('../src/main/settings', () => ({
  dataDir: () => {
    mkdirSync(h.dir, { recursive: true })
    return h.dir
  },
  writeJsonAtomic: (p: string, d: unknown) => {
    writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8')
    renameSync(p + '.tmp', p)
  },
  loadSettings: () => {
    throw new Error('nicht im Test')
  }
}))

import { createSession, forkSession, getSession, saveSession } from '../src/main/sessions'
import { sessionToMarkdown, exportFileName, suggestFiles, fuzzyScore, clearSuggestCache, verifyNow, listProjectEntries, applyVerifyChoice, verifyChoiceOf, verifyProjectInfo } from '../src/main/fork'
import { diffLines, changeSummary } from '../src/renderer/src/components/ChangesPanel'
import { regenerateTarget, editTarget } from '../src/renderer/src/components/MessageActions'

let base: string
let cwd: string
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-fork-'))
  h.dir = join(base, 'daten')
  cwd = join(base, 'projekt')
  await mkdir(cwd, { recursive: true })
  clearSuggestCache()
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const m = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1_700_000_000_000, ...extra })

function demoSession(): Session {
  const s = createSession(cwd, 'manual', 'Qwen3.8-27B-lokal')
  s.title = 'Rechner bauen'
  s.messages = [
    m('user', 'Baue add()'), // 0
    m('assistant', '', { toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'src/math.ts' } }] }), // 1
    m('tool', 'datei', { toolCallId: 'c1', toolName: 'read_file', ok: true }), // 2
    m('assistant', '## Fertig\nadd() ist da.'), // 3
    m('user', 'Und sub()?'), // 4
    m('assistant', '', { toolCalls: [{ id: 'c2', name: 'edit_file', arguments: { path: 'src/math.ts' } }, { id: 'c3', name: 'verify', arguments: {} }] }), // 5
    m('tool', 'ok', { toolCallId: 'c2', toolName: 'edit_file', ok: true }), // 6
    m('tool', 'VERIFY ROT (exit 1)', { toolCallId: 'c3', toolName: 'verify', ok: false }), // 7
    m('user', '[Harness] Abschluss nicht akzeptiert: verify ist nicht grün'), // 8
    m('assistant', 'Behoben.') // 9
  ]
  s.stats = { contextWindow: 1000, usedTokens: 900, usedPct: 90, lastPromptTokens: 0, lastCompletionTokens: 0, tokensPerSecond: 0, lastResponseMs: 0, compressThresholdPct: 40 }
  saveSession(s)
  return s
}

describe('forkSession', () => {
  it('kopiert Nachrichten 0..index-1 in eine neue Sitzung "(Abzweig)", Quelle bleibt unveraendert', () => {
    const src = demoSession()
    const f = forkSession(src.id, 4)
    expect(f.id).not.toBe(src.id)
    expect(f.title).toBe('Rechner bauen (Abzweig)')
    expect(f.cwd).toBe(src.cwd)
    expect(f.mode).toBe('manual')
    expect(f.model).toBe('Qwen3.8-27B-lokal')
    expect(f.messages.map((x) => x.content)).toEqual(['Baue add()', '', 'datei', '## Fertig\nadd() ist da.'])
    expect(f.stats?.usedTokens).toBeLessThan(900)
    expect(getSession(f.id).messages).toHaveLength(4) // gespeichert
    expect(getSession(src.id).messages).toHaveLength(10)
    // Abzweig vom Abzweig: kein doppeltes "(Abzweig)"
    expect(forkSession(f.id, 1).title).toBe('Rechner bauen (Abzweig)')
  })

  it('index 0 = leere Sitzung, index = Laenge = komplette Kopie, ungueltige Positionen werfen', () => {
    const src = demoSession()
    expect(forkSession(src.id, 0).messages).toEqual([])
    expect(forkSession(src.id, 10).messages).toHaveLength(10)
    expect(() => forkSession(src.id, 11)).toThrow(/Ungueltige Position/)
    expect(() => forkSession(src.id, -1)).toThrow()
  })

  it('laesst einen unvollstaendigen Tool-Zug am Ende weg (Ergebnisse fehlen)', () => {
    const src = demoSession()
    // 0..6: Assistent (5) mit c2+c3, aber nur Ergebnis c2 (6) -> Zug 5..6 faellt weg
    expect(forkSession(src.id, 7).messages.map((x) => x.content)).toEqual(['Baue add()', '', 'datei', '## Fertig\nadd() ist da.', 'Und sub()?'])
    // 0..1: Assistent mit Aufruf ohne Ergebnis
    expect(forkSession(src.id, 2).messages.map((x) => x.content)).toEqual(['Baue add()'])
  })
})

describe('Markdown-Export', () => {
  it('Nutzer/Assistent-Text, Tool-Aufrufe als Einzeiler, Harness unsichtbar, keine Rohausgaben', () => {
    const s = demoSession()
    s.messages[4] = m('user', 'Und sub()?\n\n[Harness] Erkannte Stichwörter: Absicht geheim\n\n[Anhang: api.h]\n```c\nint geheim();\n```')
    const md = sessionToMarkdown(s, 1_700_000_000_000)
    expect(md).toMatch(/^# Rechner bauen\n/)
    expect(md).toContain('## Du · ')
    expect(md).toContain(`- Modell: ${s.model}\n`)
    expect(sessionToMarkdown(s, 1_700_000_000_000, 'Rechen-Modell (lokal)')).toContain('- Modell: Rechen-Modell (lokal)\n') // Name laut Server
    expect(md).toContain('Baue add()')
    expect(md).toContain('- read_file `src/math.ts` → ok')
    expect(md).toContain('- edit_file `src/math.ts` → ok')
    expect(md).toContain('- verify → Fehler')
    expect(md).not.toContain('Harness')
    expect(md).not.toContain('Abschluss nicht akzeptiert')
    expect(md).toContain('Und sub()?')
    expect(md).toContain('*Anhänge: api.h*')
    expect(md).not.toContain('int geheim')
    expect(md).not.toContain('datei\n') // Tool-Rohausgabe
    expect(md).not.toContain('VERIFY ROT')
    expect(md).toContain('Behoben.')
  })

  it('Dateiname ohne verbotene Zeichen', () => {
    expect(exportFileName('Fix: a/b <c>?')).toBe('Fix a b c.md')
    expect(exportFileName('  ')).toBe('Chat.md')
  })
})

describe('Dateisuche (@datei)', () => {
  beforeEach(async () => {
    for (const d of ['src/core', 'node_modules/x', '.git', 'dist', 'test']) await mkdir(join(cwd, d), { recursive: true })
    for (const f of ['src/core/types.ts', 'src/core/agent.ts', 'src/index.ts', 'node_modules/x/types.ts', 'dist/index.js', 'test/agent.test.ts', 'README.md', '.git/HEAD']) {
      await writeFile(join(cwd, f), 'x')
    }
  })

  it('ignoriert node_modules/.git/dist, Ordner mit isDir, Pfade mit "/"', () => {
    const all = listProjectEntries(cwd).map((e) => e.path)
    expect(all).toContain('src/core/types.ts')
    expect(all.some((p) => p.startsWith('node_modules') || p.startsWith('.git') || p.startsWith('dist'))).toBe(false)
    const r = suggestFiles(cwd, 'core', 12)
    expect(r[0]).toEqual({ path: 'src/core', isDir: true })
  })

  it('Teilstring vor Reihenfolge-Match, Dateiname vor Pfad, limit', () => {
    expect(suggestFiles(cwd, 'types', 12).map((x) => x.path)).toEqual(['src/core/types.ts'])
    expect(suggestFiles(cwd, 'agent', 12).map((x) => x.path)).toEqual(['src/core/agent.ts', 'test/agent.test.ts'])
    expect(suggestFiles(cwd, 'sct', 12).map((x) => x.path)).toContain('src/core/types.ts') // s..c..t in Reihenfolge
    expect(suggestFiles(cwd, 'zzz', 12)).toEqual([])
    expect(suggestFiles(cwd, 's', 2)).toHaveLength(2)
    expect(suggestFiles(cwd, 'src\\core\\ag', 12)[0].path).toBe('src/core/agent.ts') // Windows-Trenner
  })

  it('leere Suche = oberste Ebene; Index wird 10 s zwischengespeichert', async () => {
    expect(suggestFiles(cwd, '', 12, 1000).map((x) => x.path)).toEqual(['README.md', 'src', 'test'])
    await writeFile(join(cwd, 'neu.txt'), 'x')
    expect(suggestFiles(cwd, 'neu', 12, 5000)).toEqual([]) // noch aus dem Cache
    expect(suggestFiles(cwd, 'neu', 12, 12_000)).toEqual([{ path: 'neu.txt', isDir: false }])
  })

  it('fuzzyScore: Reihenfolge muss stimmen', () => {
    expect(fuzzyScore('src/core/types.ts', 'types.ts', 'tps')).not.toBeNull()
    expect(fuzzyScore('src/core/types.ts', 'types.ts', 'tsc')).toBeNull()
    expect(fuzzyScore('a/types.ts', 'types.ts', 'types.ts')!).toBeGreaterThan(fuzzyScore('a/types.ts', 'types.ts', 'ty')!)
  })
})

describe('Pruefbefehl jetzt', () => {
  it('Einstellung hat Vorrang, gruen/rot wie das verify-Tool', async () => {
    const ok = await verifyNow(cwd, 'echo alles gut', 20, 50)
    expect(ok.ok).toBe(true)
    expect(ok.command).toBe('echo alles gut')
    expect(ok.output).toMatch(/^VERIFY GRÜN\nexit 0/)
    expect(ok.output).toContain('alles gut')
    const bad = await verifyNow(cwd, 'echo kaputt && exit 3', 20, 50)
    expect(bad.ok).toBe(false)
    expect(bad.output).toMatch(/^VERIFY ROT \(exit 3\)/)
  })

  it('forge.json wird erkannt; ohne Pruefbefehl verstaendlicher Hinweis', async () => {
    const none = await verifyNow(cwd, undefined, 20, 50)
    expect(none).toEqual({ ok: false, command: '', output: expect.stringContaining('kein Prüfbefehl') })
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ verify: 'echo aus-forge-json' }))
    const r = await verifyNow(cwd, '  ', 20, 50)
    expect(r.command).toBe('echo aus-forge-json')
    expect(r.ok).toBe(true)
  })

  it('Pruefbefehl je Projekt: eintragen schreibt forge.json, „Ohne Prüfbefehl“ wird gemerkt', async () => {
    const store = join(base, 'verify-prompts.json')
    const p1 = await mkdtemp(join(tmpdir(), 'forge-vp-'))
    await writeFile(join(p1, 'main.cpp'), 'int main(){}')
    expect(verifyProjectInfo(p1, store)).toMatchObject({ command: null, choice: null, candidates: [{ command: expect.stringContaining('g++ -fsyntax-only') }] })
    await writeFile(join(p1, 'forge.json'), JSON.stringify({ tiers: { tests: 'x' } }))
    expect(applyVerifyChoice(p1, store, { command: 'make check' })).toBe(true)
    expect(JSON.parse(await readFile(join(p1, 'forge.json'), 'utf8'))).toEqual({ tiers: { tests: 'x' }, verify: 'make check' })
    expect(verifyProjectInfo(p1, store)).toMatchObject({ command: 'make check', choice: 'set' })
    const p2 = await mkdtemp(join(tmpdir(), 'forge-vp-'))
    expect(verifyProjectInfo(p2, store).candidates).toEqual([])
    expect(applyVerifyChoice(p2, store, { never: true })).toBe(true)
    expect(verifyChoiceOf(store, p2)).toBe('none')
    expect(existsSync(join(p2, 'forge.json'))).toBe(false)
    expect(applyVerifyChoice(p2, store, {})).toBe(false)
  })

  it('Zeitlimit -> eigener Status ZEITLIMIT (kein Rot) mit TIMEOUT', async () => {
    // exec: sh ersetzt sich, damit das Abbrechen den Schlaf trifft; unter cmd (Windows): ping wartet ~5 s.
    const slow = process.platform === 'win32' ? 'ping -n 6 127.0.0.1 >nul' : 'exec sleep 5'
    const r = await verifyNow(cwd, slow, 1, 50)
    expect(r.ok).toBe(false)
    expect(r.output).toMatch(/^VERIFY ZEITLIMIT \(nach 1 s\)[^\n]*\nTIMEOUT nach 1s/) // Welle 13c: eigener Status, kein Rot
  })
})

describe('Renderer: Diff-Zeilen, Aenderungs-Zusammenfassung, Ziele der Chat-Aktionen', () => {
  it('diffLines: gleiche Zeilen als Kontext, geaenderte rot/gruen', () => {
    const d = diffLines('a\nb\nc', 'a\nB\nc\nd')
    expect(d.map((x) => `${x.kind}${x.text}`)).toEqual([' a', '-b', '+B', ' c', '+d'])
    expect(diffLines('', 'neu').map((x) => x.kind)).toEqual(['+'])
    expect(diffLines('alt', '').map((x) => x.kind)).toEqual(['-'])
  })

  it('changeSummary', () => {
    expect(changeSummary([])).toBe('Keine Dateien geändert')
    expect(changeSummary([{ path: 'a', kind: 'modified', backedUp: true }])).toBe('1 Datei geändert')
    expect(changeSummary([{ path: 'a', kind: 'modified', backedUp: true }, { path: 'b', kind: 'created', backedUp: true }])).toBe('2 Dateien geändert (1 neu)')
  })

  it('Neu generieren: Abzweig vor der letzten echten Nutzer-Nachricht, Harness-Zeilen zaehlen nicht', () => {
    const msgs = demoSession().messages
    expect(regenerateTarget(msgs, 9)).toEqual({ forkAt: 4, text: 'Und sub()?' })
    expect(regenerateTarget(msgs, 3)).toEqual({ forkAt: 0, text: 'Baue add()' })
    expect(regenerateTarget([m('assistant', 'hallo')], 0)).toBeNull()
  })

  it('Bearbeiten: Text ohne Anhang-Bloecke, Anhaenge bleiben beim Senden erhalten', () => {
    const e = editTarget(m('user', 'Erklaere\n\n[Anhang: a.h]\n```c\nx\n```'))
    expect(e.text).toBe('Erklaere')
    expect(e.compose('Erklaere genauer')).toBe('Erklaere genauer\n\n[Anhang: a.h]\n```c\nx\n```')
    expect(editTarget(m('user', 'nur Text')).compose('neu')).toBe('neu')
  })

  it('Bearbeiten/Neu generieren: unsichtbarer Harness-Block faellt weg, Anhaenge bleiben', () => {
    const c = 'Erklaere a.h\n\n[Harness] Erkannte Stichwörter: Absicht Erklären\n\n[Anhang: a.h]\n```c\nx\n```'
    const e = editTarget(m('user', c))
    expect(e.text).toBe('Erklaere a.h')
    expect(e.compose('Erklaere genauer')).toBe('Erklaere genauer\n\n[Anhang: a.h]\n```c\nx\n```')
    expect(regenerateTarget([m('user', c), m('assistant', 'ok')], 1)).toEqual({ forkAt: 0, text: 'Erklaere a.h\n\n[Anhang: a.h]\n```c\nx\n```' })
    expect(regenerateTarget([m('user', 'hallo\n\n[Harness] Das ist eine Begrüßung'), m('user', '[Hinweis] Prüfbefehl grün'), m('assistant', 'Hi')], 2)).toEqual({ forkAt: 0, text: 'hallo' })
  })
})

// Hilfsdatei-Pruefung (verhindert, dass ein Test unbemerkt ausserhalb des Testordners schreibt)
describe('Datenordner', () => {
  it('Sitzungen landen im Testordner', () => {
    const s = demoSession()
    expect(existsSync(join(h.dir, 'sessions', s.id + '.json'))).toBe(true)
    expect(JSON.parse(readFileSync(join(h.dir, 'sessions', s.id + '.json'), 'utf8')).title).toBe('Rechner bauen')
  })
})
