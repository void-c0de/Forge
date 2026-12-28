// Welle 14 Teil 2 (Hauptprozess, ohne Electron): Aenderungsbloecke im Aenderungspanel (BackupStore.fileDiff/revertHunks),
// Zurueckspulen bis Nachricht N (Verlauf + Dateien ueber Sicherungen und git-Checkpoint), globale FORGE.md und /init speichern.
// Nur Temp-Ordner und erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BackupStore, type BackupRunInfo } from '../src/main/backups'
import { resolveRewindIndex, rewindPreview, rewindRuns, rewindSession, isRewindPoint, type RewindDeps } from '../src/main/rewind'
import { globalRulesPath, initDraft, readGlobalRules, saveInit, writeGlobalRules } from '../src/main/rules'
import type { ChatMessage, GitRunInfo, Session } from '@core/types'
import { LOCAL_NOTICE_TAG } from '@core/prompts/harness-display'
import { HARNESS_STEER_PREFIX } from '@core/types'

let base: string
let cwd: string
let root: string
let runs: Map<string, BackupRunInfo>
let store: BackupStore

const TEN = Array.from({ length: 10 }, (_, i) => `zeile ${i + 1}`).join('\n') + '\n'
const TEN_CHANGED = TEN.replace('zeile 1\n', 'ERSTE\n').replace('zeile 9\n', 'NEUNTE\n')

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-w14b-main-'))
  cwd = join(base, 'projekt')
  root = join(base, 'daten', 'backups')
  await mkdir(cwd, { recursive: true })
  runs = new Map()
  store = new BackupStore(() => root, (id) => runs.get(id) ?? null)
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

/** Erfundener Lauf: sichert die Dateien, schreibt die neuen Inhalte, Laufende. */
async function fakeRun(runId: string, sessionId: string, files: Record<string, string>): Promise<void> {
  runs.set(runId, { sessionId, cwd })
  for (const rel of Object.keys(files)) store.before(runId, join(cwd, rel))
  for (const [rel, content] of Object.entries(files)) await writeFile(join(cwd, rel), content)
  store.finish(runId)
}

// ---------------------------------------------------------------------------
describe('Aenderungspanel: Bloecke einer Datei verwerfen', () => {
  it('fileDiff zeigt die Bloecke, revertHunks verwirft nur die gewaehlten; danach bleibt "Rückgängig" moeglich (kein Konflikt)', async () => {
    await writeFile(join(cwd, 'f.txt'), TEN)
    await fakeRun('r1', 's1', { 'f.txt': TEN_CHANGED })
    const d = store.fileDiff('r1', 'f.txt')
    expect(d.unavailable).toBeUndefined()
    expect(d.hunks).toHaveLength(2)
    expect(() => store.revertHunks('r1', 'f.txt', [1], 'falsch')).toThrow(/seit der Anzeige geändert/)
    const after = store.revertHunks('r1', 'f.txt', [1], d.hash)
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe(TEN.replace('zeile 1\n', 'ERSTE\n'))
    expect(after.hunks).toHaveLength(1)
    expect((after as { before?: string }).before).toBeUndefined() // Volltexte gehen nicht ueber IPC
    const rc = store.getRunChanges('r1')
    expect(rc.changes[0].conflict).toBeFalsy()
    expect(rc.canUndo).toBe(true)
    store.undo('r1')
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe(TEN)
  })

  it('ohne Blockansicht: neue Datei, Lauf aktiv, Konflikt, unbekannte Datei - jeweils mit Grund', async () => {
    await writeFile(join(cwd, 'f.txt'), TEN)
    await fakeRun('r1', 's1', { 'f.txt': TEN_CHANGED, 'neu.txt': 'neu\n' })
    expect(store.fileDiff('r1', 'neu.txt').unavailable).toMatch(/Neu angelegte Datei/)
    expect(store.fileDiff('r1', 'gibtsnicht.txt').unavailable).toMatch(/nicht selbst geschrieben/)
    runs.set('r1', { sessionId: 's1', cwd, active: true })
    expect(store.fileDiff('r1', 'f.txt').unavailable).toMatch(/arbeitet noch/)
    runs.set('r1', { sessionId: 's1', cwd })
    await writeFile(join(cwd, 'f.txt'), TEN_CHANGED + 'von Hand\n')
    expect(store.fileDiff('r1', 'f.txt').unavailable).toMatch(/Konflikt/)
    expect(() => store.revertHunks('r1', 'f.txt', [0], 'x')).toThrow(/Konflikt/)
  })

  it('runsOfSession: nur Laeufe dieser Unterhaltung, neueste zuerst', async () => {
    await writeFile(join(cwd, 'f.txt'), TEN)
    await fakeRun('r1', 's1', { 'f.txt': 'a\n' })
    await new Promise((r) => setTimeout(r, 5))
    await fakeRun('r2', 's2', { 'f.txt': 'b\n' })
    await new Promise((r) => setTimeout(r, 5))
    await fakeRun('r3', 's1', { 'f.txt': 'c\n' })
    expect(store.runsOfSession('s1').map((r) => r.runId)).toEqual(['r3', 'r1'])
    expect(store.runsOfSession('')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
describe('Zurueckspulen bis Nachricht N', () => {
  let sessions: Map<string, Session>
  let busy: boolean
  let gitCalls: string[]
  let gitInfo: Map<string, GitRunInfo>
  const deps = (): RewindDeps => ({
    getSession: (id) => { const s = sessions.get(id); if (!s) throw new Error('Sitzung nicht gefunden'); return structuredClone(s) },
    truncate: (id, index) => { const s = sessions.get(id)!; s.messages = s.messages.slice(0, index); return structuredClone(s) },
    copy: (id, title) => { const s = structuredClone(sessions.get(id)!); s.id = `${id}-kopie`; s.title = title; sessions.set(s.id, s); return s },
    isBusy: () => busy,
    backups: store,
    git: {
      get: async (runId) => gitInfo.get(runId),
      undo: async (runId) => {
        gitCalls.push(runId)
        const g = gitInfo.get(runId)!
        if (g.files.every((f) => f.conflict)) throw new Error('Nichts zurückgesetzt: Alle Dateien wurden seit dem Lauf noch einmal geändert (Konflikt).')
        return { ...g, undone: true }
      }
    }
  })
  const u = (content: string, createdAt: number, runId?: string): ChatMessage => ({ role: 'user', content, createdAt, ...(runId ? { runId } : {}) })
  const a = (content: string, createdAt: number): ChatMessage => ({ role: 'assistant', content, createdAt })
  const session = (messages: ChatMessage[]): Session => ({ id: 's1', title: 'Erfundene Unterhaltung', cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages, stats: null })

  beforeEach(async () => {
    sessions = new Map()
    busy = false
    gitCalls = []
    gitInfo = new Map()
    await writeFile(join(cwd, 'f.txt'), 'v0\n')
    await fakeRun('r1', 's1', { 'f.txt': 'v1\n' })
    await fakeRun('r2', 's1', { 'f.txt': 'v2\n', 'g.txt': 'neu\n' })
    sessions.set('s1', session([u('Aufgabe eins', 100, 'r1'), a('## Fertig', 101), u('Aufgabe zwei', 200, 'r2'), a('## Fertig', 201)]))
  })

  it('Auftraege ab N (neuester zuerst), auch ohne runId ueber Sicherungen ab dem Zeitpunkt von N', () => {
    const m = sessions.get('s1')!.messages
    expect(rewindRuns(m, 0)).toEqual(['r2', 'r1'])
    expect(rewindRuns(m, 2)).toEqual(['r2'])
    const legacy = m.map((x) => ({ ...x, runId: undefined }))
    expect(rewindRuns(legacy, 2, [{ runId: 'alt', createdAt: 250 }, { runId: 'frueher', createdAt: 50 }])).toEqual(['alt'])
  })

  it('bis Nachricht 2: Verlauf gekuerzt, Dateien des zweiten Auftrags zurueck (neue geloescht), Text fuers Eingabefeld, Kopie', async () => {
    // r1 gehoert zu Nachricht 0 (vor N) - auch wenn seine Sicherung zeitlich spaeter liegt (erfundene Zeitstempel), bleibt er unberuehrt
    const p = await rewindPreview(deps(), 's1', 2)
    expect(p).toMatchObject({ removeCount: 2, text: 'Aufgabe zwei', files: ['f.txt', 'g.txt'] })
    expect(p.runs.map((r) => r.runId)).toEqual(['r2'])
    const r = await rewindSession(deps(), 's1', 2, { files: true, keepCopy: true })
    expect(r.session.messages.map((x) => x.content)).toEqual(['Aufgabe eins', '## Fertig'])
    expect(r.restored).toEqual(['f.txt', 'g.txt'])
    expect(r.text).toBe('Aufgabe zwei')
    expect(r.runIds).toEqual(['r2'])
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe('v1\n')
    expect(existsSync(join(cwd, 'g.txt'))).toBe(false)
    expect(sessions.get(r.copyId!)?.messages).toHaveLength(4)
    expect(sessions.get(r.copyId!)?.title).toBe('Erfundene Unterhaltung (vor dem Zurückspulen)')
  })

  it('bis zum Anfang: beide Auftraege rueckwaerts zurueckgesetzt; ohne Dateien bleibt alles auf der Platte', async () => {
    const keep = await rewindSession(deps(), 's1', 2, { files: false, keepCopy: false })
    expect(keep.restored).toEqual([])
    expect(keep.copyId).toBeUndefined()
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe('v2\n')
    sessions.set('s1', session([u('Aufgabe eins', 100, 'r1'), a('## Fertig', 101), u('Aufgabe zwei', 200, 'r2'), a('## Fertig', 201)]))
    const r = await rewindSession(deps(), 's1', 0, { files: true, keepCopy: false })
    expect(r.session.messages).toEqual([])
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe('v0\n')
    expect(r.errors).toEqual([])
  })

  it('spaeter von Hand geaenderte Datei bleibt unangetastet (Konflikt), git-Checkpoint setzt den Rest; git-Konflikt ist kein Fehler', async () => {
    await writeFile(join(cwd, 'f.txt'), 'von Hand\n')
    gitInfo.set('r2', { root: cwd, branch: 'main', head: null, before: 'b', after: 'a', files: [{ path: 'f.txt', kind: 'modified', conflict: true }, { path: 'build.log', kind: 'created' }] })
    gitInfo.set('r1', { root: cwd, branch: 'main', head: null, before: 'b', after: 'a', files: [{ path: 'f.txt', kind: 'modified', conflict: true }] })
    const r = await rewindSession(deps(), 's1', 2, { files: true, keepCopy: false })
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe('von Hand\n')
    expect(r.conflicts).toEqual(['f.txt'])
    expect(r.restored).toEqual(['build.log', 'g.txt'])
    expect(gitCalls).toEqual(['r2'])
    expect(r.errors).toEqual([])
  })

  it('nicht waehrend eines Laufs, nur an eigenen Nachrichten; Anzeige mit lokalen Hinweiszeilen findet dieselbe Nachricht', async () => {
    busy = true
    await expect(rewindPreview(deps(), 's1', 2)).rejects.toThrow(/Auftrag in diesem Chat läuft/)
    busy = false
    await expect(rewindPreview(deps(), 's1', 1)).rejects.toThrow(/eigenen Nachricht/)
    const m = sessions.get('s1')!.messages
    expect(isRewindPoint({ role: 'user', content: `${HARNESS_STEER_PREFIX}: x`, createdAt: 1 })).toBe(false)
    expect(isRewindPoint({ role: 'user', content: `${LOCAL_NOTICE_TAG} x`, createdAt: 1 })).toBe(false)
    // Anzeige: lokale Hinweiszeile davor -> Index 3 statt 2; createdAt/Text finden Nachricht 2
    expect(resolveRewindIndex(m, { messageIndex: 3, createdAt: 200, text: 'Aufgabe zwei' })).toBe(2)
    expect(resolveRewindIndex(m, { messageIndex: 3, createdAt: 999, text: 'Aufgabe zwei' })).toBe(2)
    expect(() => resolveRewindIndex(m, { messageIndex: 3, createdAt: 999, text: 'gibt es nicht' })).toThrow(/nicht gefunden/)
    const r = await rewindSession(deps(), 's1', { messageIndex: 3, createdAt: 200, text: 'Aufgabe zwei' }, { files: false, keepCopy: false })
    expect(r.session.messages).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
describe('Globale FORGE.md und /init speichern', () => {
  it('globale Regeln lesen/schreiben (CRLF -> LF, leer erlaubt, zu lang abgelehnt)', () => {
    const dir = join(base, 'daten')
    expect(readGlobalRules(dir)).toBe('')
    expect(writeGlobalRules(dir, '- Erfundene Regel\r\n')).toBe(globalRulesPath(dir))
    expect(readGlobalRules(dir)).toBe('- Erfundene Regel\n')
    writeGlobalRules(dir, '   ')
    expect(readGlobalRules(dir)).toBe('')
    expect(() => writeGlobalRules(dir, 'x'.repeat(100_001))).toThrow(/zu lang/)
  })

  it('/init: Vorschlag schreibt nichts; Speichern nur, wenn die Datei seit dem Vorschlag unveraendert ist', async () => {
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }))
    const d = await initDraft(cwd, { repoMap: false })
    expect(d.exists).toBe(false)
    expect(existsSync(join(cwd, 'FORGE.md'))).toBe(false)
    expect(d.draft).toContain('## Prüfbefehl')
    saveInit(cwd, d.draft + '\n## Fallen\n- erfunden', d.current)
    expect(await readFile(join(cwd, 'FORGE.md'), 'utf8')).toContain('- erfunden\n')
    const d2 = await initDraft(cwd, { repoMap: false })
    expect(d2.exists).toBe(true)
    await writeFile(join(cwd, 'FORGE.md'), d2.current + '\n- inzwischen gelernt\n')
    expect(() => saveInit(cwd, d2.draft, d2.current)).toThrow(/inzwischen geändert/)
    expect(() => saveInit(cwd, '  ', undefined)).toThrow(/leer/)
    await expect(initDraft(join(base, 'gibtsnicht'))).rejects.toThrow(/nicht erreichbar/)
  })
})
