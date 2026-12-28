// Welle 7 (CORE-B): Sicherungen je Lauf + Rueckgaengig (BackupStore ohne Electron) und Zusammenspiel mit dem Agenten
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, readFile, mkdir, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BackupStore, type BackupRunInfo } from '../src/main/backups'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent, hashLines } from '@core/index'
import type { RunEvent, RunOptions } from '@core/types'

let base: string
let cwd: string
let root: string
let runs: Map<string, BackupRunInfo>
let store: BackupStore
let srv: MockServer | undefined

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-backup-'))
  cwd = join(base, 'projekt')
  root = join(base, 'daten', 'backups')
  await mkdir(cwd, { recursive: true })
  await writeFile(join(cwd, 'a.txt'), 'original\n')
  runs = new Map([['r1', { sessionId: 's1', cwd }]])
  store = new BackupStore(() => root, (id) => runs.get(id) ?? null)
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(base, { recursive: true, force: true })
})

describe('BackupStore', () => {
  it('sichert vor der Aenderung, listet nur echte Aenderungen, Rueckgaengig stellt her und loescht neue Dateien', async () => {
    store.before('r1', join(cwd, 'a.txt'))
    store.before('r1', join(cwd, 'a.txt')) // idempotent
    store.before('r1', join(cwd, 'sub', 'neu.txt'))
    store.before('r1', join(cwd, 'unberuehrt.txt')) // z. B. fehlgeschlagener write -> nie angelegt
    expect(existsSync(join(root, 'r1', 'index.json'))).toBe(true)
    // noch nichts geaendert -> leere Liste
    expect(store.getRunChanges('r1')).toEqual({ runId: 'r1', sessionId: 's1', cwd, changes: [], canUndo: false, undone: false })

    await writeFile(join(cwd, 'a.txt'), 'geaendert\n')
    await mkdir(join(cwd, 'sub'), { recursive: true })
    await writeFile(join(cwd, 'sub', 'neu.txt'), 'neu\n')
    const ch = store.getRunChanges('r1')
    expect(ch.changes).toEqual([
      { path: 'a.txt', kind: 'modified', backedUp: true, added: 1, removed: 1 },
      { path: 'sub/neu.txt', kind: 'created', backedUp: true, added: 1, removed: 0 }
    ])
    expect(ch.canUndo).toBe(true)

    const after = store.undo('r1')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('original\n')
    expect(existsSync(join(cwd, 'sub', 'neu.txt'))).toBe(false)
    expect(after.canUndo).toBe(false)
    expect(after.undone).toBe(true)
    expect(after.changes.map((c) => c.path)).toEqual(['a.txt', 'sub/neu.txt'])
    // zweites Rueckgaengig aendert nichts mehr
    await writeFile(join(cwd, 'a.txt'), 'nutzer\n')
    expect(store.undo('r1').canUndo).toBe(false)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('nutzer\n')
  })

  it('Index ueberlebt einen Neustart (neue Instanz ohne Laufinfo)', async () => {
    store.before('r1', join(cwd, 'a.txt'))
    await writeFile(join(cwd, 'a.txt'), 'kaputt\n')
    const fresh = new BackupStore(() => root, () => null)
    expect(fresh.getRunChanges('r1')).toMatchObject({ sessionId: 's1', cwd, canUndo: true })
    fresh.undo('r1')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('original\n')
  })

  it('Pfadpruefung: Dateien ausserhalb des Projekts, Ordner und ungueltige Lauf-IDs werden ignoriert', async () => {
    await writeFile(join(base, 'aussen.txt'), 'x')
    store.before('r1', join(base, 'aussen.txt'))
    store.before('r1', cwd)
    store.before('../boese', join(cwd, 'a.txt'))
    store.before('unbekannt', join(cwd, 'a.txt')) // keine Laufinfo -> keine Sicherung
    const idx = JSON.parse(await readFile(join(root, 'r1', 'index.json'), 'utf8'))
    expect(idx.entries).toEqual([])
    expect(existsSync(join(root, 'unbekannt'))).toBe(false)
    expect(store.getRunChanges('../boese')).toMatchObject({ changes: [], canUndo: false })
    expect(() => store.undo('unbekannt')).toThrow('keine Sicherung')
  })

  it('manipulierter Index mit Pfad ausserhalb wird beim Rueckgaengig nicht angefasst', async () => {
    await writeFile(join(base, 'aussen.txt'), 'bleibt')
    store.before('r1', join(cwd, 'a.txt'))
    const p = join(root, 'r1', 'index.json')
    const idx = JSON.parse(await readFile(p, 'utf8'))
    idx.entries.push({ path: '../aussen.txt', kind: 'created', backup: null, size: 0, mtimeMs: 0 })
    await writeFile(p, JSON.stringify(idx))
    const fresh = new BackupStore(() => root, () => null)
    expect(fresh.getRunChanges('r1').changes).toEqual([])
    fresh.undo('r1')
    expect(await readFile(join(base, 'aussen.txt'), 'utf8')).toBe('bleibt')
  })

  it('laufender Lauf: kein Rueckgaengig (canUndo false, undo wirft)', async () => {
    runs.set('r1', { sessionId: 's1', cwd, active: true })
    store.before('r1', join(cwd, 'a.txt'))
    await writeFile(join(cwd, 'a.txt'), 'x\n')
    expect(store.getRunChanges('r1')).toMatchObject({ canUndo: false, changes: [{ path: 'a.txt', kind: 'modified', backedUp: true }] })
    expect(() => store.undo('r1')).toThrow('arbeitet noch')
  })

  it('Konflikt: nach dem Laufende von Hand/anderem Lauf geaenderte Dateien werden nicht ueberschrieben', async () => {
    await writeFile(join(cwd, 'b.txt'), 'b-original\n')
    store.before('r1', join(cwd, 'a.txt'))
    store.before('r1', join(cwd, 'b.txt'))
    store.before('r1', join(cwd, 'neu.txt'))
    await writeFile(join(cwd, 'a.txt'), 'lauf1\n')
    await writeFile(join(cwd, 'b.txt'), 'b-lauf1\n')
    await writeFile(join(cwd, 'neu.txt'), 'neu-lauf1\n')
    store.finish('r1') // Laufende: Nachher-Stand merken
    store.finish('r1') // idempotent
    // ohne weitere Aenderung: kein Konflikt, alles rueckgaengig machbar
    expect(store.getRunChanges('r1').changes.every((c) => !c.conflict)).toBe(true)
    expect(store.getRunChanges('r1').canUndo).toBe(true)
    // Lauf 2 / Handarbeit aendert a.txt und neu.txt weiter
    await writeFile(join(cwd, 'a.txt'), 'lauf2\n')
    await writeFile(join(cwd, 'neu.txt'), 'neu-lauf2\n')
    const ch = store.getRunChanges('r1')
    expect(ch.changes).toEqual([
      { path: 'a.txt', kind: 'modified', backedUp: true, conflict: true, added: 1, removed: 1 },
      { path: 'b.txt', kind: 'modified', backedUp: true, added: 1, removed: 1 },
      { path: 'neu.txt', kind: 'created', backedUp: true, conflict: true, added: 1, removed: 0 }
    ])
    expect(ch.canUndo).toBe(true) // b.txt ist noch rueckgaengig machbar
    const after = store.undo('r1')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('lauf2\n') // Konflikt: unangetastet
    expect(await readFile(join(cwd, 'neu.txt'), 'utf8')).toBe('neu-lauf2\n') // Konflikt: nicht geloescht
    expect(await readFile(join(cwd, 'b.txt'), 'utf8')).toBe('b-original\n') // zurueckgesetzt
    expect(after).toMatchObject({ canUndo: false, undone: true })
    expect(after.changes.map((c) => `${c.path}:${c.conflict ? 'konflikt' : 'zurueck'}`)).toEqual(['a.txt:konflikt', 'b.txt:zurueck', 'neu.txt:konflikt'])
  })

  it('Konflikt bei allen Dateien: undo wirft, nichts wird angefasst', async () => {
    store.before('r1', join(cwd, 'a.txt'))
    await writeFile(join(cwd, 'a.txt'), 'lauf1\n')
    store.finish('r1')
    await writeFile(join(cwd, 'a.txt'), 'hand\n')
    expect(store.getRunChanges('r1')).toMatchObject({ canUndo: false, changes: [{ path: 'a.txt', conflict: true }] })
    expect(() => store.undo('r1')).toThrow('Konflikt')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('hand\n')
    // Datei inzwischen geloescht: kein Konflikt (Zuruecksetzen zerstoert nichts)
    await rm(join(cwd, 'a.txt'))
    expect(store.getRunChanges('r1')).toMatchObject({ canUndo: true, changes: [{ path: 'a.txt', kind: 'modified', backedUp: true }] })
    store.undo('r1')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('original\n')
  })

  it('ohne erfasstes Laufende (alter Index) gibt es keine Konflikterkennung, Rueckgaengig wie bisher', async () => {
    store.before('r1', join(cwd, 'a.txt'))
    await writeFile(join(cwd, 'a.txt'), 'lauf1\n')
    await writeFile(join(cwd, 'a.txt'), 'spaeter\n')
    expect(store.getRunChanges('r1').changes).toEqual([{ path: 'a.txt', kind: 'modified', backedUp: true, added: 1, removed: 1 }])
    store.undo('r1')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('original\n')
  })

  it('Rueckgaengig schreibt nicht durch einen Link, der aus dem Projekt zeigt', async (ctx) => {
    if (process.platform === 'win32') ctx.skip() // Symlinks brauchen unter Windows Sonderrechte
    const outside = join(base, 'aussen')
    await mkdir(outside)
    await writeFile(join(outside, 'x.txt'), 'aussen-original\n')
    const { symlink } = await import('node:fs/promises')
    await symlink(outside, join(cwd, 'link'), 'dir')
    store.before('r1', join(cwd, 'link', 'x.txt')) // Pfad liegt textuell im Projekt -> Sicherung wird angelegt
    await writeFile(join(cwd, 'link', 'x.txt'), 'durch-link\n')
    expect(store.getRunChanges('r1').changes).toEqual([{ path: 'link/x.txt', kind: 'modified', backedUp: true, added: 1, removed: 1 }])
    expect(() => store.undo('r1')).toThrow('nur teilweise')
    expect(await readFile(join(outside, 'x.txt'), 'utf8')).toBe('durch-link\n') // nicht ueberschrieben
  })

  it('behaelt nur die letzten 20 Laeufe', async () => {
    const small = new BackupStore(() => root, () => ({ sessionId: 's', cwd }))
    for (let i = 0; i < 23; i++) {
      small.before(`lauf-${String(i).padStart(2, '0')}`, join(cwd, 'a.txt'))
      await new Promise((r) => setTimeout(r, 2))
    }
    const dirs = (await readdir(root)).sort()
    expect(dirs).toHaveLength(20)
    expect(dirs[0]).toBe('lauf-03')
    expect(dirs.at(-1)).toBe('lauf-22')
  })
})

describe('Agent: Sicherung + file_changed', () => {
  it('ruft backup.before einmal je Datei vor dem ersten Schreiben und meldet file_changed (created/modified)', async () => {
    srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 1, end_line: 1, expected_hash: hashLines(['original']), new_content: 'eins' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 1, end_line: 1, expected_hash: hashLines(['eins']), new_content: 'zwei' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'neu/b.txt', content: 'b' } }, { name: 'write_file', arguments: { path: '../aussen.txt', content: 'x' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ])
    const calls: string[] = []
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'r1', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'x', maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 60,
      compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"',
      backup: { before: (runId, abs) => { calls.push(abs); store.before(runId, abs) } },
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    expect(calls).toEqual([join(cwd, 'a.txt'), join(cwd, 'neu', 'b.txt')])
    const fc = events.filter((e) => e.type === 'file_changed').map((e) => e.type === 'file_changed' && `${e.path}:${e.kind}`)
    expect(fc).toEqual(['a.txt:modified', 'a.txt:modified', 'neu/b.txt:created'])
    // file_changed folgt auf das jeweilige tool_call-Event
    const iCall = events.findIndex((e) => e.type === 'tool_call' && e.call.name === 'write_file')
    const iChanged = events.findIndex((e) => e.type === 'file_changed' && e.path === 'neu/b.txt')
    expect(iChanged).toBeGreaterThan(iCall)
    expect(events.find((e) => e.type === 'done')).toMatchObject({ status: 'success', verifyGreen: true })
    // Rueckgaengig ueber den Store (Laufende wie in runs.ts erfasst -> kein Konflikt)
    store.finish('r1')
    expect(store.getRunChanges('r1').changes).toEqual([
      { path: 'a.txt', kind: 'modified', backedUp: true, added: 1, removed: 1 },
      { path: 'neu/b.txt', kind: 'created', backedUp: true, added: 1, removed: 0 }
    ])
    store.undo('r1')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('original\n')
    expect(existsSync(join(cwd, 'neu', 'b.txt'))).toBe(false)
  })

  it('fehlgeschlagene Sicherung bricht den Lauf nicht ab (nicht-fatale Meldung), ohne backup kein Aufruf', async () => {
    srv = await startMockServer([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'c.txt', content: 'c' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ])
    const events: RunEvent[] = []
    await new ForgeAgent().startRun(
      {
        runId: 'r2', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'x', maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 60,
        compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"',
        backup: { before: () => { throw new Error('Platte voll') } },
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
      },
      (e) => events.push(e)
    )
    expect(events.find((e) => e.type === 'error')).toMatchObject({ fatal: false, message: expect.stringContaining('Platte voll') })
    expect(await readFile(join(cwd, 'c.txt'), 'utf8')).toBe('c')
    expect(events.find((e) => e.type === 'done')).toMatchObject({ status: 'success' })
  })
})
