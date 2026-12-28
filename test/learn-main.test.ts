// Welle 11 (MAIN-B): reine Teile von src/main/learn.ts ohne Electron (Index/Hash, listLearnable, Warteschlange).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', calls: [] as string[], active: 0, maxActive: 0 }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/services', () => ({ broadcast: () => undefined, memoryStore: {} }))
vi.mock('../src/main/knowledge', () => ({ knowledgeManager: { list: () => [], add: async () => ({}) } }))
vi.mock('../src/main/runs', async () => {
  const { createGpuSlot } = await import('../src/main/gpu-slot')
  return { currentModelId: (m?: string) => m ?? '', ensureModelServer: async () => ({ ok: true }), isRunBusy: () => false, rewarmActiveSession: async () => ({ ok: false, skipped: 'off' }), gpuSlot: createGpuSlot() }
})
vi.mock('../src/main/settings', async () => {
  const fs = await import('node:fs')
  return {
    dataDir: () => h.dir,
    loadSettings: () => ({ model: { model: 'x' }, memory: { learnDir: '', learnOnStart: false, followUrls: false, maxUrlsPerFile: 10, registerAsKnowledge: false } }),
    writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d))
  }
})
vi.mock('../src/core/memory/learn-files', () => ({
  learnFromFile: async (_m: unknown, _model: unknown, abs: string) => {
    h.active++
    h.maxActive = Math.max(h.maxActive, h.active)
    h.calls.push('start:' + abs)
    await new Promise((r) => setTimeout(r, 20))
    h.calls.push('end:' + abs)
    h.active--
    return { file: abs, chunks: 1, rules: 1, facts: 0, links: 0, urlsFollowed: 0, skippedDuplicates: 0, points: [{ id: '1' }] }
  }
}))

import { filesToLearn, hashFile, learnPaths, learnedFiles, listLearnable, readIndex, createSerialQueue } from '../src/main/learn'
import { gpuSlot } from '../src/main/runs'

beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-learn-'))
  h.calls = []
  h.active = 0
  h.maxActive = 0
})

describe('listLearnable', () => {
  it('filtert Endungen, eine Ebene Unterordner, ohne node_modules/.git', () => {
    const d = h.dir
    writeFileSync(join(d, 'a.md'), 'x')
    writeFileSync(join(d, 'b.JSON'), '{}')
    writeFileSync(join(d, 'c.exe'), 'x')
    mkdirSync(join(d, 'sub', 'tief'), { recursive: true })
    writeFileSync(join(d, 'sub', 'd.txt'), 'x')
    writeFileSync(join(d, 'sub', 'tief', 'e.txt'), 'x')
    mkdirSync(join(d, 'node_modules'))
    writeFileSync(join(d, 'node_modules', 'f.md'), 'x')
    mkdirSync(join(d, '.git'))
    writeFileSync(join(d, '.git', 'g.md'), 'x')
    expect(listLearnable(d)).toEqual([join(d, 'a.md'), join(d, 'b.JSON'), join(d, 'sub', 'd.txt')].sort())
  })
})

describe('Index und Hash', () => {
  it('lernt nur Neues/Geaendertes und schreibt den Index', async () => {
    const a = join(h.dir, 'a.md')
    const b = join(h.dir, 'b.md')
    writeFileSync(a, 'eins')
    writeFileSync(b, 'zwei')
    expect(readIndex(join(h.dir, 'fehlt.json'))).toEqual({ files: {} })
    const r = await learnPaths([a], {}, () => undefined)
    expect(r[0]!.rules).toBe(1)
    const idx = learnedFiles()
    expect(idx.files[a]!.hash).toBe(hashFile(a))
    expect(idx.files[a]!.points).toBe(1)
    expect(filesToLearn([a, b], idx, false)).toEqual([b])
    expect(filesToLearn([a, b], idx, true)).toEqual([a, b])
    writeFileSync(a, 'geaendert')
    expect(filesToLearn([a, b], idx, false)).toEqual([a, b])
  })
})

describe('Warteschlange', () => {
  it('zwei Aufrufe laufen nacheinander', async () => {
    const a = join(h.dir, 'a.md')
    const b = join(h.dir, 'b.md')
    writeFileSync(a, '1')
    writeFileSync(b, '2')
    await Promise.all([learnPaths([a], {}, () => undefined), learnPaths([b], {}, () => undefined)])
    expect(h.maxActive).toBe(1)
    expect(h.calls).toEqual(['start:' + a, 'end:' + a, 'start:' + b, 'end:' + b])
  })
  it('Welle 13b: Lernen wartet auf den GPU-Slot (ein laufender Auftrag rechnet zuerst zu Ende)', async () => {
    const a = join(h.dir, 'a.md')
    writeFileSync(a, '1')
    const release = await gpuSlot.acquire('Auftrag')
    const p = learnPaths([a], {}, () => undefined)
    await new Promise((r) => setTimeout(r, 40))
    expect(h.calls).toEqual([]) // wartet
    expect(gpuSlot.waiting()).toBe(1)
    release()
    const r = await p
    expect(r[0]!.rules).toBe(1)
    expect(h.calls).toEqual(['start:' + a, 'end:' + a])
    expect(gpuSlot.holder()).toBeNull()
  })
  it('ein Fehler blockiert die naechste Aufgabe nicht', async () => {
    const q = createSerialQueue()
    const p1 = q(async () => {
      throw new Error('kaputt')
    })
    const p2 = q(async () => 42)
    await expect(p1).rejects.toThrow('kaputt')
    await expect(p2).resolves.toBe(42)
  })
})
