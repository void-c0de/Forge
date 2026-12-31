// Welle 89 (Fahrplan 20), Gegenprobe am Kopien-Store: Es darf nie eine Änderung verloren gehen oder im falschen Ordner landen.
// Echte git-Ordner im Temp-Ordner, nur erfundene Daten.
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SandboxStore, kopieHinweis } from '../src/main/sandbox'
import { snapshotTree } from '../src/core/git/checkpoint'
import type { SandboxInfo } from '../src/core/types'

let hasGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hasGit = false }
const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const tmp = (p: string): string => realpathSync.native(mkdtempSync(join(tmpdir(), p)))
const lies = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

function makeRepo(): string {
  const dir = tmp('forge-w89-repo-')
  g(dir, 'init', '-q')
  g(dir, 'config', 'user.name', 'Test Person')
  g(dir, 'config', 'user.email', 'test@beispiel.de')
  g(dir, 'config', 'commit.gpgsign', 'false')
  g(dir, 'config', 'core.autocrlf', 'false')
  mkdirSync(join(dir, 'teil'))
  writeFileSync(join(dir, 'a.txt'), 'eins\n')
  writeFileSync(join(dir, 'teil', 't.txt'), 'teil\n')
  g(dir, 'add', '.')
  g(dir, 'commit', '-q', '-m', 'Start')
  return dir
}

interface Aufbau { repo: string; data: string; aktiv: Set<string>; store: SandboxStore; neu: () => SandboxStore }
function aufbau(): Aufbau {
  const repo = makeRepo()
  const data = tmp('forge-w89-daten-')
  const aktiv = new Set<string>()
  const neu = (): SandboxStore => new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'), (id) => aktiv.has(id))
  return { repo, data, aktiv, store: neu(), neu }
}
/** Auftrag 1 in einer neuen Kopie: ändert a.txt, läuft zu Ende. */
async function erster(x: Aufbau, runId = 'lauf-1', chat = 'chat-1', cwd = x.repo): Promise<string> {
  x.aktiv.add(runId)
  const r = await x.store.begin(runId, cwd, chat)
  if (!('cwd' in r)) throw new Error(r.notice)
  writeFileSync(join(r.cwd, 'a.txt'), 'zwei\n')
  x.aktiv.delete(runId)
  await x.store.finish(runId)
  return r.cwd
}
const dateien = (i: SandboxInfo | undefined): string[] => (i?.files ?? []).map((f) => f.path).sort()

describe.skipIf(!hasGit)('w89 Gegenprobe: Kopie eines Chats', () => {
  it('Hinweis im Chat nennt beide Ordner', () => {
    expect(kopieHinweis('/projekt', '/daten/worktrees/x', false)).toBe('Forge arbeitet in einer Kopie: /daten/worktrees/x. Dein Ordner /projekt bleibt unverändert, bis du die Änderungen übernimmst.')
    expect(kopieHinweis('/projekt', '/daten/worktrees/x', true)).toContain('Forge arbeitet in der Kopie dieses Chats weiter: /daten/worktrees/x.')
  })

  it('nur derselbe Chat im selben Ordner setzt fort; Kopien ohne Chat-Angabe (vor dem Update) bleiben für sich', async () => {
    const x = aufbau()
    const cwd = await erster(x)
    expect(await x.store.fortsetzen('lauf-2', 'chat-anders', x.repo)).toBeNull()
    expect(await x.store.fortsetzen('lauf-2', 'chat-1', join(x.repo, 'teil'))).toBeNull()
    expect(await x.store.fortsetzen('lauf-2', '', x.repo)).toBeNull()
    expect(await x.store.get('lauf-2')).toBeUndefined()
    // alte Kopie ohne sessionId
    const alt = await x.store.begin('lauf-alt', x.repo)
    if (!('cwd' in alt)) throw new Error('keine Kopie')
    await x.store.finish('lauf-alt')
    x.aktiv.add('lauf-2')
    const r = await x.store.fortsetzen('lauf-2', 'chat-1', x.repo)
    expect(r?.cwd).toBe(cwd)
    expect((await x.store.get('lauf-alt'))?.state).toBe('open')
    expect((await x.store.get('lauf-alt'))?.laeufe).toBeUndefined()
    expect((await x.store.get('lauf-2'))?.runId).toBe('lauf-1')
    expect((await x.store.get('lauf-1'))?.state).toBe('running')
  })

  it('Projekt in einem Unterordner: der Folgeauftrag landet wieder im selben Unterordner der Kopie', async () => {
    const x = aufbau()
    x.aktiv.add('lauf-1')
    const a = await x.store.begin('lauf-1', join(x.repo, 'teil'), 'chat-1')
    if (!('cwd' in a)) throw new Error('keine Kopie')
    x.aktiv.delete('lauf-1')
    await x.store.finish('lauf-1')
    const b = await x.store.fortsetzen('lauf-2', 'chat-1', join(x.repo, 'teil'))
    expect(b?.cwd).toBe(a.cwd)
    expect(b?.cwd.endsWith('teil')).toBe(true)
  })

  it('Absturz mitten im Folgeauftrag: nach dem Neustart ist alles aus beiden Aufträgen im Gesamtunterschied', async () => {
    const x = aufbau()
    await erster(x)
    x.aktiv.add('lauf-2')
    const r = await x.store.fortsetzen('lauf-2', 'chat-1', x.repo)
    writeFileSync(join(r!.cwd, 'b.txt'), 'neu\n')
    // Forge stürzt ab: kein finish, neuer Store, kein Auftrag läuft mehr
    x.aktiv.clear()
    const nach = x.neu()
    expect(await nach.startup()).toEqual([])
    expect(readdirSync(join(x.data, 'worktrees'))).toEqual(['lauf-1'])
    for (const id of ['lauf-1', 'lauf-2']) {
      const i = await nach.get(id)
      expect(i?.state).toBe('open')
      expect(dateien(i)).toEqual(['a.txt', 'b.txt'])
    }
    // dritter Auftrag nach dem Neustart: wieder dieselbe Kopie
    x.aktiv.add('lauf-3')
    const d = await nach.fortsetzen('lauf-3', 'chat-1', x.repo)
    expect(d?.cwd).toBe(r!.cwd)
    expect(lies(join(d!.cwd, 'b.txt'))).toBe('neu\n')
    x.aktiv.clear()
    await nach.finish('lauf-3')
    expect((await nach.apply('lauf-2')).state).toBe('applied')
    expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
    expect(lies(join(x.repo, 'b.txt'))).toBe('neu\n')
  })

  it('nie ein veralteter Endstand: fehlt der Schnappschuss des Folgeauftrags, bildet Übernehmen ihn nach', async () => {
    const x = aufbau()
    await erster(x)
    const vorher = (await x.store.get('lauf-1'))!.after
    expect(vorher).toBeTruthy()
    x.aktiv.add('lauf-2')
    const r = await x.store.fortsetzen('lauf-2', 'chat-1', x.repo)
    // der alte Endstand ist vergessen, solange der Folgeauftrag arbeitet
    expect((await x.store.get('lauf-1'))?.after).toBeUndefined()
    writeFileSync(join(r!.cwd, 'b.txt'), 'neu\n')
    // Schnappschuss am Laufende schlug fehl (git zu langsam): Zustand offen, kein Endstand - so steht es dann auf der Platte
    const datei = join(x.data, 'sandbox', 'lauf-1.json')
    const info = JSON.parse(readFileSync(datei, 'utf8')) as SandboxInfo
    writeFileSync(datei, JSON.stringify({ ...info, state: 'open' }))
    x.aktiv.clear()
    const nach = x.neu()
    const fertig = await nach.apply('lauf-1')
    expect(fertig.state).toBe('applied')
    expect(dateien(fertig)).toEqual(['a.txt', 'b.txt'])
    expect(lies(join(x.repo, 'b.txt'))).toBe('neu\n')
    expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
  })

  it('Übernehmen und Folgeauftrag im selben Augenblick: genau einer gewinnt, nichts geht verloren', async () => {
    for (const zuerst of ['uebernehmen', 'folgeauftrag'] as const) {
      const x = aufbau()
      await erster(x)
      x.aktiv.add('lauf-2')
      const ueb = (): Promise<SandboxInfo> => x.store.apply('lauf-1')
      const fol = (): Promise<{ cwd: string } | null> => x.store.fortsetzen('lauf-2', 'chat-1', x.repo)
      const [u, f] = zuerst === 'uebernehmen'
        ? await Promise.allSettled([ueb(), fol()])
        : (await Promise.allSettled([fol(), ueb()])).reverse() as [PromiseSettledResult<SandboxInfo>, PromiseSettledResult<{ cwd: string } | null>]
      const kopie = f.status === 'fulfilled' ? f.value : null
      if (u.status === 'fulfilled') {
        // übernommen: der Folgeauftrag bekommt keine Kopie mehr und arbeitet im Projekt, wo die Änderung jetzt steht
        expect(kopie, zuerst).toBeNull()
        expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
      } else {
        // Folgeauftrag sitzt in der Kopie: Übernehmen abgelehnt, Kopie und Projekt unberührt
        expect(String(u.reason), zuerst).toMatch(/arbeitet gerade ein Folgeauftrag/)
        expect(kopie && existsSync(kopie.cwd), zuerst).toBe(true)
        expect(lies(join(kopie!.cwd, 'a.txt'))).toBe('zwei\n')
        expect(lies(join(x.repo, 'a.txt'))).toBe('eins\n')
      }
    }
  })

  it('zweimal Übernehmen zugleich: einmal angewandt, beide melden „übernommen“; Verwerfen danach ändert nichts mehr', async () => {
    const x = aufbau()
    await erster(x)
    const [a, b] = await Promise.all([x.store.apply('lauf-1'), x.store.apply('lauf-1')])
    expect([a.state, b.state]).toEqual(['applied', 'applied'])
    expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
    expect((await x.store.discard('lauf-1')).state).toBe('applied')
    // nach dem Übernehmen gibt es nichts mehr fortzusetzen
    expect(await x.store.fortsetzen('lauf-2', 'chat-1', x.repo)).toBeNull()
  })

  it('gleich lange Änderung in derselben Sekunde wie das Anlegen der Kopie fehlt nicht im Gesamtunterschied', async () => {
    // git merkt sich je Datei Größe und Zeit auf die Sekunde. „eins“ -> „zwei“ ist gleich lang; der Endstand wird eine Sekunde später
    // gebildet. Ohne den Zeitstempel des echten Index hielt git die Datei für unverändert - die Änderung wäre beim Übernehmen weg gewesen.
    const x = aufbau()
    x.aktiv.add('lauf-1')
    const r = await x.store.begin('lauf-1', x.repo, 'chat-1')
    if (!('cwd' in r)) throw new Error(r.notice)
    writeFileSync(join(r.cwd, 'a.txt'), 'zwei\n')
    await new Promise((f) => setTimeout(f, 1100))
    x.aktiv.clear()
    await x.store.finish('lauf-1')
    expect(dateien(await x.store.get('lauf-1'))).toEqual(['a.txt'])
    await x.store.apply('lauf-1')
    expect(lies(join(x.repo, 'a.txt'))).toBe('zwei\n')
  })

  it('dasselbe beim Ausgangsstand: gleich lange Änderung des Benutzers direkt nach einem Commit steht im Schnappschuss', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'a.txt'), 'neun\n')
    g(repo, 'add', '.')
    g(repo, 'commit', '-q', '-m', 'neun')
    writeFileSync(join(repo, 'a.txt'), 'zehn\n') // nicht committet, gleich lang, selbe Sekunde
    await new Promise((f) => setTimeout(f, 1100))
    const snap = await snapshotTree(repo, 'Probe', [g(repo, 'rev-parse', 'HEAD')])
    expect(snap).toBeTruthy()
    expect(g(repo, 'cat-file', '-p', `${snap}:a.txt`)).toBe('zehn')
  })

  it('verworfene Kopie wird nicht fortgesetzt; ein fehlender Kopie-Ordner auch nicht', async () => {
    const x = aufbau()
    await erster(x)
    await x.store.discard('lauf-1')
    expect(await x.store.fortsetzen('lauf-2', 'chat-1', x.repo)).toBeNull()
    expect(lies(join(x.repo, 'a.txt'))).toBe('eins\n')
  })
})
