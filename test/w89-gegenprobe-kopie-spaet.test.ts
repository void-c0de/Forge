// Welle 89 (Fahrplan 20), zweite Gegenprobe am Kopien-Store: späte Änderungen, Aufräumen beim Start, Last.
// Es darf nie eine Änderung verloren gehen oder in einem Ordner landen, der gerade weggeräumt wird.
// Echte git-Ordner im Temp-Ordner, nur erfundene Daten.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SandboxStore } from '../src/main/sandbox'
import { SANDBOX_MAX_AGE_DAYS, type SandboxInfo } from '../src/core/types'

let hasGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hasGit = false }
const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const ordner: string[] = []
const tmp = (p: string): string => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), p))); ordner.push(d); return d }
const lies = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
afterAll(() => { for (const d of ordner) try { rmSync(d, { recursive: true, force: true, maxRetries: 5 }) } catch { /* Temp-Ordner */ } })

function makeRepo(): string {
  const dir = tmp('forge-w89s-repo-')
  g(dir, 'init', '-q')
  g(dir, 'config', 'user.name', 'Test Person')
  g(dir, 'config', 'user.email', 'test@beispiel.de')
  g(dir, 'config', 'commit.gpgsign', 'false')
  g(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, 'a.txt'), 'eins\n')
  g(dir, 'add', '.')
  g(dir, 'commit', '-q', '-m', 'Start')
  return dir
}

interface Aufbau { repo: string; data: string; aktiv: Set<string>; store: SandboxStore; neu: () => SandboxStore }
function aufbau(): Aufbau {
  const repo = makeRepo()
  const data = tmp('forge-w89s-daten-')
  const aktiv = new Set<string>()
  const neu = (): SandboxStore => new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'), (id) => aktiv.has(id))
  return { repo, data, aktiv, store: neu(), neu }
}
/** Auftrag in einer neuen Kopie; tun() arbeitet darin, dann läuft er zu Ende. */
async function erster(x: Aufbau, tun: (cwd: string) => void = (cwd) => writeFileSync(join(cwd, 'a.txt'), 'zwei\n')): Promise<string> {
  x.aktiv.add('lauf-1')
  const r = await x.store.begin('lauf-1', x.repo, 'chat-1')
  if (!('cwd' in r)) throw new Error(r.notice)
  tun(r.cwd)
  x.aktiv.delete('lauf-1')
  await x.store.finish('lauf-1')
  return r.cwd
}
/** Folgeauftrag in der Kopie des Chats. */
async function folge(x: Aufbau, store: SandboxStore, runId: string, tun: (cwd: string) => void): Promise<string> {
  x.aktiv.add(runId)
  const r = await store.fortsetzen(runId, 'chat-1', x.repo)
  if (!r) throw new Error(`${runId}: keine Kopie zum Fortsetzen`)
  tun(r.cwd)
  x.aktiv.delete(runId)
  await store.finish(runId)
  return r.cwd
}
const dateien = (i: SandboxInfo | undefined): string[] => (i?.files ?? []).map((f) => f.path).sort()
const worktrees = (x: Aufbau): string[] => { try { return readdirSync(join(x.data, 'worktrees')) } catch { return [] } }

describe.skipIf(!hasGit)('w89 Gegenprobe: späte Änderungen und Aufräumen', () => {
  it('Änderung in der Kopie nach dem Endstand (später Befehl, Benutzer im genannten Ordner) kommt beim Übernehmen mit an', async () => {
    const x = aufbau()
    const cwd = await erster(x)
    expect(dateien(await x.store.get('lauf-1'))).toEqual(['a.txt'])
    // Der Auftrag ist zu Ende, der Endstand steht. Danach ändert sich die Kopie noch (ein verschobener Befehl wird fertig, oder der
    // Benutzer bessert in dem Ordner nach, den der Hinweis im Chat nennt).
    writeFileSync(join(cwd, 'a.txt'), 'drei\n')
    writeFileSync(join(cwd, 'spaet.txt'), 'nachgetragen\n')
    const fertig = await x.store.apply('lauf-1')
    expect(fertig.state).toBe('applied')
    // Übernehmen räumt die Kopie weg - was dort stand, muss vorher im Projekt angekommen sein
    expect(existsSync(cwd)).toBe(false)
    expect(lies(join(x.repo, 'a.txt'))).toBe('drei\n')
    expect(lies(join(x.repo, 'spaet.txt'))).toBe('nachgetragen\n')
    expect(dateien(fertig)).toEqual(['a.txt', 'spaet.txt'])
  })

  it('dasselbe nach einem Neustart und von einem Folgeauftrag aus', async () => {
    const x = aufbau()
    await erster(x)
    const cwd = await folge(x, x.store, 'lauf-2', (c) => writeFileSync(join(c, 'b.txt'), 'neu\n'))
    writeFileSync(join(cwd, 'b.txt'), 'neuer\n')
    const nach = x.neu()
    await nach.startup()
    const fertig = await nach.apply('lauf-2')
    expect(dateien(fertig)).toEqual(['a.txt', 'b.txt'])
    expect(lies(join(x.repo, 'b.txt'))).toBe('neuer\n')
    expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
  })

  it('Aufräumen beim Start und Folgeauftrag im selben Augenblick: niemand arbeitet in einem Ordner, der gerade verschwindet', async () => {
    const x = aufbau()
    // alte, leere, offene Kopie des Chats (Auftrag 1 hat nichts geändert)
    const cwd = await erster(x, () => undefined)
    expect(dateien(await x.store.get('lauf-1'))).toEqual([])
    const nach = x.neu()
    const spaeter = Date.now() + (SANDBOX_MAX_AGE_DAYS + 1) * 24 * 3600 * 1000
    x.aktiv.add('lauf-2')
    // Forge startet (räumt auf), im selben Augenblick kommt der nächste Auftrag des Chats
    const [, f] = await Promise.all([nach.startup(spaeter), nach.fortsetzen('lauf-2', 'chat-1', x.repo)])
    const info = await nach.get('lauf-1')
    if (f) {
      // der Folgeauftrag sitzt in der Kopie: dann muss sie noch da sein und offen bleiben
      expect(existsSync(f.cwd)).toBe(true)
      expect(info?.state).toBe('running')
      writeFileSync(join(f.cwd, 'b.txt'), 'neu\n')
      x.aktiv.clear()
      await nach.finish('lauf-2')
      expect(dateien(await nach.get('lauf-2'))).toEqual(['b.txt'])
    } else {
      // die Kopie war leer und ist weg: der Auftrag arbeitet im Projekt (bzw. bekommt eine neue Kopie)
      expect(info?.state).toBe('discarded')
      expect(existsSync(cwd)).toBe(false)
    }
  })

  it('eine alte Kopie, in die sich inzwischen ein Folgeauftrag gesetzt hat, räumt der Start nicht weg', async () => {
    const x = aufbau()
    const cwd = await erster(x, () => undefined)
    const nach = x.neu()
    x.aktiv.add('lauf-2')
    const f = await nach.fortsetzen('lauf-2', 'chat-1', x.repo)
    writeFileSync(join(f!.cwd, 'b.txt'), 'neu\n')
    expect(await nach.startup(Date.now() + (SANDBOX_MAX_AGE_DAYS + 1) * 24 * 3600 * 1000)).toEqual([])
    expect(existsSync(join(cwd, 'b.txt'))).toBe(true)
    expect(worktrees(x)).toEqual(['lauf-1'])
    x.aktiv.clear()
    await nach.finish('lauf-2')
    expect(dateien(await nach.get('lauf-1'))).toEqual(['b.txt'])
  })

  it('Gesamtunterschied über mehrere Aufträge: anlegen, wieder löschen, Binärdatei, Unterordner', async () => {
    const x = aufbau()
    await erster(x, (c) => { writeFileSync(join(c, 'a.txt'), 'zwei\n'); writeFileSync(join(c, 'weg.txt'), 'nur kurz\n') })
    expect(dateien(await x.store.get('lauf-1'))).toEqual(['a.txt', 'weg.txt'])
    const bin = Buffer.from([0, 1, 2, 255, 0, 7])
    await folge(x, x.store, 'lauf-2', (c) => { rmSync(join(c, 'weg.txt')); writeFileSync(join(c, 'bild.bin'), bin) })
    await folge(x, x.store, 'lauf-3', (c) => { execFileSync(process.execPath, ['-e', "require('fs').mkdirSync('tief/er',{recursive:true});require('fs').writeFileSync('tief/er/c.txt','c\\n')"], { cwd: c }) })
    expect(dateien(await x.store.get('lauf-3'))).toEqual(['a.txt', 'bild.bin', 'tief/er/c.txt'])
    expect(lies(join(x.repo, 'a.txt'))).toBe('eins\n')
    await x.store.apply('lauf-2')
    expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
    expect(existsSync(join(x.repo, 'weg.txt'))).toBe(false)
    expect(readFileSync(join(x.repo, 'bild.bin')).equals(bin)).toBe(true)
    expect(lies(join(x.repo, 'tief', 'er', 'c.txt'))).toBe('c\n')
    expect(g(x.repo, 'status', '--porcelain').split('\n').map((l) => l.trim()).sort()).toEqual(['?? bild.bin', '?? tief/', 'M a.txt'])
  })

  it('der Benutzer ändert dieselbe Datei im Projekt, während der Chat in der Kopie weiterarbeitet: beide Stände bleiben erhalten', async () => {
    const x = aufbau()
    await erster(x)
    writeFileSync(join(x.repo, 'a.txt'), 'vom Benutzer\n')
    writeFileSync(join(x.repo, 'eigen.txt'), 'bleibt\n')
    await folge(x, x.store, 'lauf-2', (c) => writeFileSync(join(c, 'b.txt'), 'neu\n'))
    const fertig = await x.store.apply('lauf-1')
    expect(fertig.conflicts).toEqual(['a.txt'])
    const a = lies(join(x.repo, 'a.txt'))
    expect(a).toContain('vom Benutzer')
    expect(a).toContain('zwei')
    expect(lies(join(x.repo, 'b.txt'))).toBe('neu\n')
    expect(lies(join(x.repo, 'eigen.txt'))).toBe('bleibt\n')
  })

  it('Last: 12 Folgeaufträge mit Neustart dazwischen, eine Kopie, ein Gesamtunterschied; Anzeige und Laufende gleichzeitig', async () => {
    const x = aufbau()
    await erster(x)
    let store = x.store
    for (let i = 2; i <= 13; i++) {
      if (i % 3 === 0) { store = x.neu(); await store.startup() }
      x.aktiv.add(`lauf-${i}`)
      const r = await store.fortsetzen(`lauf-${i}`, 'chat-1', x.repo)
      expect(r, `lauf-${i}`).not.toBeNull()
      writeFileSync(join(r!.cwd, `d${i}.txt`), `${i}\n`)
      x.aktiv.delete(`lauf-${i}`)
      // Laufende, Anzeige (Panel, Hintergrund-Liste) und ein zu früher Klick auf Übernehmen eines anderen Auftrags treffen zusammen
      const [, a, b] = await Promise.all([store.finish(`lauf-${i}`), store.get('lauf-1'), store.get(`lauf-${i}`), store.finish(`lauf-${i}`)])
      expect(a?.state).toBe('open')
      expect(b?.files.length).toBe(i)
      expect(worktrees(x)).toEqual(['lauf-1'])
    }
    expect(lies(join(x.repo, 'a.txt'))).toBe('eins\n')
    const fertig = await x.neu().apply('lauf-7')
    expect(fertig.files.length).toBe(13)
    for (let i = 2; i <= 13; i++) expect(lies(join(x.repo, `d${i}.txt`))).toBe(`${i}\n`)
    expect(worktrees(x)).toEqual([])
  }, 60000)
})
