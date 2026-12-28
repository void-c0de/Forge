// Pruefung Welle 14 Teil 2 (adversarial): Teilannahme bei edit_file mit Leerzeile am Ende, Blockansicht nur fuer UTF-8-Dateien,
// Zurueckspulen im Unterordner eines Repos (git-Pfade wie Sicherungs-Pfade), Auftrag waehrend des Zurueckspulens gestartet,
// globale FORGE.md beim Zusammenfuehren der Datenordner. Nur Temp-Ordner, Mock-Server und erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_PARTIAL_PREFIX, type ChatMessage, type GitRunInfo, type PermissionDecision, type RunEvent, type RunOptions, type Session, type ToolCall } from '@core/types'
import { buildEditPreview, partialEditArgs } from '@core/tools/preview'
import { BackupStore, type BackupRunInfo } from '../src/main/backups'
import { gitPathForCwd, rewindPreview, rewindSession, type RewindDeps } from '../src/main/rewind'
import { mergeLocalInto, COPY_ENTRIES } from '../src/main/datamerge'

let base = ''
let cwd = ''
let srv: MockServer | null = null

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-pr14b-'))
  cwd = join(base, 'projekt')
  await mkdir(cwd, { recursive: true })
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(base, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
describe('edit_file: Teilannahme behaelt Leerzeilen am Ende des Bereichs', () => {
  // Zeilen 1..11 (Zeile 11 leer), danach "REST". Das Modell aendert Zeile 1 und Zeile 10 und behaelt die Leerzeile.
  const OLD = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', ''].join('\n') + '\nREST\n'
  const NEW_CONTENT = ['A1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'A10', ''].join('\n') + '\n'
  const call: ToolCall = { id: 'e1', name: 'edit_file', arguments: { path: 'f.txt', start_line: 1, end_line: 11, new_content: NEW_CONTENT } }

  it('Vorschau und Teil-Argumente rechnen mit denselben Zeilen wie edit_file (Leerzeile bleibt)', async () => {
    await writeFile(join(cwd, 'f.txt'), OLD)
    const p = await buildEditPreview(call, cwd)
    expect(p?.hunks).toHaveLength(2)
    const part = await partialEditArgs(call, cwd, [0], p?.hunks)
    expect(part).not.toBeNull()
    // edit_file zaehlt EINEN abschliessenden Umbruch nicht - "…a10\n\n" sind 11 Zeilen, die letzte leer
    expect(part!.args.new_content).toBe(['A1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', ''].join('\n') + '\n')
    const second = await partialEditArgs(call, cwd, [1], p?.hunks)
    expect(second!.args.new_content).toBe(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'A10', ''].join('\n') + '\n')
  })

  it('im Lauf: nur Block 1 geschrieben, Leerzeile vor "REST" bleibt erhalten', async () => {
    await writeFile(join(cwd, 'f.txt'), OLD)
    srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'f.txt' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: call.arguments }] },
      { content: '## Fertig\nerledigt' }
    ] as MockTurn[])
    const ev: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'pr14b-1', sessionId: 's-pr14b', cwd, mode: 'manual', messages: [], userInput: 'Ändere f.txt wie besprochen.',
      maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"',
      stages: false, autoLearn: false, projectMemory: false,
      askPermission: async (c): Promise<boolean | PermissionDecision> => (c.name === 'edit_file' ? { allow: true, hunks: [0] } : true),
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => ev.push(e))
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe(OLD.replace('a1\n', 'A1\n'))
    const tool = ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message).filter((m) => m.role === 'tool' && m.toolName === 'edit_file')
    expect(tool[0].content).toContain(`${HARNESS_PARTIAL_PREFIX}: Der Benutzer hat von 2 Änderungsblöcken in f.txt nur 1 übernommen`)
  })
})

// ---------------------------------------------------------------------------
describe('Aenderungspanel: Blockansicht nur fuer UTF-8-Dateien', () => {
  it('Windows-1252-Datei: keine Blockansicht, Verwerfen lehnt ab, Datei bleibt byte-gleich', async () => {
    const runs = new Map<string, BackupRunInfo>()
    const store = new BackupStore(() => join(base, 'daten', 'backups'), (id) => runs.get(id) ?? null)
    // "Größe" in Windows-1252 (0xF6 = ö, 0xDF = ß) - kein gueltiges UTF-8
    const latin = (s: string): Buffer => Buffer.from(s, 'latin1')
    const before = latin(Array.from({ length: 10 }, (_, i) => `Größe ${i + 1}`).join('\n') + '\n')
    const after = latin(Array.from({ length: 10 }, (_, i) => (i === 0 || i === 8 ? `GRÖßE ${i + 1}` : `Größe ${i + 1}`)).join('\n') + '\n')
    await writeFile(join(cwd, 'alt.txt'), before)
    runs.set('r1', { sessionId: 's1', cwd })
    store.before('r1', join(cwd, 'alt.txt'))
    await writeFile(join(cwd, 'alt.txt'), after)
    store.finish('r1')
    const d = store.fileDiff('r1', 'alt.txt')
    expect(d.unavailable).toMatch(/nicht in UTF-8/)
    expect(d.hunks).toEqual([])
    expect(() => store.revertHunks('r1', 'alt.txt', [0], 'egal')).toThrow(/nicht in UTF-8/)
    expect(readFileSync(join(cwd, 'alt.txt')).equals(after)).toBe(true)
    // UTF-8 mit Umlauten (und BOM) bleibt moeglich
    await writeFile(join(cwd, 'neu.txt'), '﻿Änderung 1\n' + Array.from({ length: 9 }, (_, i) => `zeile ${i + 2}`).join('\n') + '\n')
    runs.set('r2', { sessionId: 's1', cwd })
    store.before('r2', join(cwd, 'neu.txt'))
    await writeFile(join(cwd, 'neu.txt'), '﻿ÄNDERUNG 1\n' + Array.from({ length: 9 }, (_, i) => (i === 7 ? 'ZEILE 9' : `zeile ${i + 2}`)).join('\n') + '\n')
    store.finish('r2')
    const u = store.fileDiff('r2', 'neu.txt')
    expect(u.unavailable).toBeUndefined()
    expect(u.hunks).toHaveLength(2)
    store.revertHunks('r2', 'neu.txt', [1], u.hash)
    expect(await readFile(join(cwd, 'neu.txt'), 'utf8')).toBe('﻿ÄNDERUNG 1\n' + Array.from({ length: 9 }, (_, i) => `zeile ${i + 2}`).join('\n') + '\n')
  })
})

// ---------------------------------------------------------------------------
describe('Zurueckspulen: Projekt im Unterordner des Repos, Auftrag waehrend des Zuruecksetzens', () => {
  let runs: Map<string, BackupRunInfo>
  let store: BackupStore
  let sessions: Map<string, Session>
  let busyCalls: number
  let busyFrom: number
  let gitInfo: Map<string, GitRunInfo>
  let repo: string
  const deps = (): RewindDeps => ({
    getSession: (id) => structuredClone(sessions.get(id)!),
    truncate: (id, index) => { const s = sessions.get(id)!; s.messages = s.messages.slice(0, index); return structuredClone(s) },
    copy: (id, title) => { const s = structuredClone(sessions.get(id)!); s.id = `${id}-kopie`; s.title = title; sessions.set(s.id, s); return s },
    isBusy: () => ++busyCalls >= busyFrom,
    backups: store,
    git: {
      get: async (runId) => gitInfo.get(runId),
      undo: async (runId) => ({ ...gitInfo.get(runId)!, undone: true })
    }
  })

  beforeEach(async () => {
    repo = base // Repo-Wurzel; das Projekt liegt in <repo>/projekt
    runs = new Map()
    store = new BackupStore(() => join(base, 'daten', 'backups'), (id) => runs.get(id) ?? null)
    busyCalls = 0
    busyFrom = Number.POSITIVE_INFINITY
    gitInfo = new Map()
    await writeFile(join(cwd, 'f.txt'), 'v0\n')
    runs.set('r1', { sessionId: 's1', cwd })
    store.before('r1', join(cwd, 'f.txt'))
    await writeFile(join(cwd, 'f.txt'), 'v1\n')
    store.finish('r1')
    // git sieht dieselbe Datei als "projekt/f.txt" (relativ zur Repo-Wurzel), dazu eine per Befehl erzeugte Datei und eine ausserhalb
    gitInfo.set('r1', { root: repo, branch: 'main', head: null, before: 'b', after: 'a', files: [
      { path: 'projekt/f.txt', kind: 'modified' }, { path: 'projekt/build.log', kind: 'created' }, { path: 'anderes/x.log', kind: 'created' }
    ] })
    sessions = new Map([['s1', { id: 's1', title: 'Erfundene Unterhaltung', cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, stats: null, messages: [
      { role: 'user', content: 'Erfundene Aufgabe', createdAt: 100, runId: 'r1' }, { role: 'assistant', content: '## Fertig', createdAt: 101 }
    ] }]])
  })

  it('gitPathForCwd: relativ zum Projektordner mit "/", ausserhalb mit "../"', () => {
    expect(gitPathForCwd(cwd, repo, 'projekt/src/a.ts')).toBe('src/a.ts')
    expect(gitPathForCwd(cwd, repo, 'anderes/x.log')).toBe('../anderes/x.log')
    expect(gitPathForCwd(repo, repo, 'projekt/f.txt')).toBe('projekt/f.txt')
  })

  it('Vorschau nennt jede Datei einmal (Sicherung und git in derselben Schreibweise)', async () => {
    const p = await rewindPreview(deps(), 's1', 0)
    expect(p.files).toEqual(['../anderes/x.log', 'build.log', 'f.txt'])
    expect(p.runs[0].files).toEqual(['../anderes/x.log', 'build.log', 'f.txt'])
  })

  it('startet waehrend des Zuruecksetzens ein Auftrag, bleibt der Verlauf ungekuerzt (Meldung nennt Zurueckgesetztes und die Kopie)', async () => {
    busyFrom = 2 // erste Pruefung (vor dem Start) frei, zweite (vor dem Kuerzen) belegt
    await expect(rewindSession(deps(), 's1', 0, { files: true, keepCopy: true })).rejects.toThrow(/Inzwischen läuft ein Auftrag.*nicht gekürzt.*f\.txt.*Kopie/)
    expect(sessions.get('s1')!.messages).toHaveLength(2)
    expect(await readFile(join(cwd, 'f.txt'), 'utf8')).toBe('v0\n')
    expect(sessions.has('s1-kopie')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('Datenordner zusammenfuehren: globale Regeln', () => {
  it('FORGE.md (globale Regeln) wird mitgenommen, wenn sie im Ziel fehlt; vorhandene bleibt', async () => {
    expect(COPY_ENTRIES).toContain('FORGE.md')
    const local = join(base, 'lokal')
    const target = join(base, 'gemeinsam')
    await mkdir(local, { recursive: true })
    await mkdir(target, { recursive: true })
    await writeFile(join(local, 'FORGE.md'), '- Erfundene globale Regel (lokal)\n')
    mergeLocalInto(local, target, { platform: 'linux' })
    expect(await readFile(join(target, 'FORGE.md'), 'utf8')).toBe('- Erfundene globale Regel (lokal)\n')
    await writeFile(join(target, 'FORGE.md'), '- Erfundene Regel im Ziel\n')
    mergeLocalInto(local, target, { platform: 'linux' })
    expect(await readFile(join(target, 'FORGE.md'), 'utf8')).toBe('- Erfundene Regel im Ziel\n')
    expect(existsSync(join(local, 'FORGE.md'))).toBe(true)
  })
})
