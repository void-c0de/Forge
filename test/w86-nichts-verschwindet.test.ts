// Welle 86 (Fahrplan Schritt 5): Nichts verschwindet ungefragt. (a) Eine Kopie mit Aenderungen bleibt in jedem Alter, nur leere
// alte Kopien raeumt Forge beim Start weg. (b) Nach einem Absturz schliesst Forge beim Start den offenen git-Checkpoint ab,
// damit sich der Auftrag zuruecknehmen laesst. Ganz ohne Modell, mit erfundenem git-Ordner und Testuhr.
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SandboxStore } from '../src/main/sandbox'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import { SandboxSection } from '../src/renderer/src/components/ChangesPanel'
import type { SandboxInfo } from '../src/core/types'

let hasGit = true
try {
  execFileSync('git', ['--version'], { stdio: 'ignore' })
} catch {
  hasGit = false
}
const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const tmp = (p: string): string => mkdtempSync(join(tmpdir(), p))
const TAG = 24 * 3600 * 1000

function makeRepo(): string {
  const dir = tmp('forge-w86-repo-')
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

describe.skipIf(!hasGit)('Welle 87: Projekt hinter einer Verknuepfung', () => {
  it('der Lauf arbeitet in der Kopie, auch im Unterordner - nie im echten Projekt', async () => {
    const repo = makeRepo()
    const data = tmp('forge-w87-daten-')
    mkdirSync(join(repo, 'teil mit ä'))
    const link = join(data, 'verknuepft')
    symlinkSync(repo, link, 'junction')
    const store = new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'))
    writeFileSync(join(repo, 'teil mit ä', 'b.txt'), 'b\n')
    for (const [id, cwd, soll] of [['wurzel', link, 'a.txt'], ['unter', join(link, 'teil mit ä'), 'b.txt']] as const) {
      const k = await store.begin(id, cwd)
      if (!('cwd' in k)) throw new Error('keine Kopie')
      expect(realpathSync(k.cwd).startsWith(realpathSync(join(data, 'worktrees')))).toBe(true)
      expect(existsSync(join(k.cwd, soll))).toBe(true)
    }
  })
})

describe.skipIf(!hasGit)('Schritt 5a: Kopien mit Aenderungen bleiben', () => {
  it('15 Tage alt mit 1 geaenderten Datei: bleibt und laesst sich uebernehmen; 15 Tage alt und leer: entfernt wie bisher', async () => {
    const repo = makeRepo()
    const data = tmp('forge-w86-daten-')
    const store = new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'))
    const voll = await store.begin('kopie-voll', repo)
    const leer = await store.begin('kopie-leer', repo)
    if (!('cwd' in voll) || !('cwd' in leer)) throw new Error('keine Kopie')
    writeFileSync(join(voll.cwd, 'neu.txt'), 'noch nicht uebernommen\n')
    // Neustart 15 Tage spaeter (beide Laeufe waren abgestuerzt: Zustand "running")
    const spaeter = new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'))
    await spaeter.startup(Date.now() + 15 * TAG)
    expect((await spaeter.get('kopie-voll'))?.state).toBe('open')
    expect(existsSync(join(voll.cwd, 'neu.txt'))).toBe(true)
    expect((await spaeter.get('kopie-leer'))?.state).toBe('discarded')
    expect(existsSync(leer.cwd)).toBe(false)
    // auch nach einem Jahr noch da - und uebernehmbar
    await spaeter.startup(Date.now() + 365 * TAG)
    expect((await spaeter.apply('kopie-voll')).state).toBe('applied')
    expect(readFileSync(join(repo, 'neu.txt'), 'utf8')).toBe('noch nicht uebernommen\n')
  })

  it('Fenster „Änderungen“ zeigt bei einer offenen Kopie Alter und Dateizahl', () => {
    const box: SandboxInfo = { runId: 'r1', root: '/projekt', sub: '', dir: '/daten/worktrees/r1', base: 'a'.repeat(40), after: 'b'.repeat(40), state: 'open', files: [{ path: 'neu.txt', kind: 'created' }], createdAt: Date.now() - 15 * TAG - 1000 }
    const html = renderToStaticMarkup(createElement(SandboxSection, { runId: 'r1', box, active: false }))
    expect(html).toContain('1 Datei geändert')
    expect(html).toContain('vor 15 Tagen angelegt')
    const fertig = renderToStaticMarkup(createElement(SandboxSection, { runId: 'r1', box: { ...box, state: 'applied' }, active: false }))
    expect(fertig).not.toContain('angelegt')
  })
})

describe.skipIf(!hasGit)('Schritt 5b: Rueckweg nach Absturz', () => {
  it('abgebrochener Checkpoint (Stand danach fehlt) ist nach dem Start zuruecksetzbar', async () => {
    const repo = makeRepo()
    const data = tmp('forge-w86-git-')
    const store = new GitCheckpointStore(() => join(data, 'git-checkpoints'))
    expect(await store.begin('lauf-absturz', repo)).toBe(true)
    writeFileSync(join(repo, 'a.txt'), 'vom Auftrag geaendert\n')
    writeFileSync(join(repo, 'neu.txt'), 'vom Auftrag angelegt\n')
    // Absturz: finish() lief nie. Neustart = neuer Store.
    const neu = new GitCheckpointStore(() => join(data, 'git-checkpoints'))
    expect(await neu.startup()).toEqual(['lauf-absturz'])
    const info = await neu.get('lauf-absturz')
    expect(info?.after).toBeTruthy()
    expect(info?.suggestion).toBeUndefined() // kein Commit-Vorschlag: niemand weiss, ob der Auftrag gruen war
    expect((await neu.undo('lauf-absturz')).undone).toBe(true)
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('eins\n')
    expect(existsSync(join(repo, 'neu.txt'))).toBe(false)
    // zweiter Start: nichts mehr offen
    expect(await new GitCheckpointStore(() => join(data, 'git-checkpoints')).startup()).toEqual([])
  })

  it('laufende Auftraege fasst der Start nicht an', async () => {
    const repo = makeRepo()
    const data = tmp('forge-w86-git-')
    const store = new GitCheckpointStore(() => join(data, 'git-checkpoints'), () => true)
    expect(await store.begin('lauf-aktiv', repo)).toBe(true)
    expect(await store.startup()).toEqual([])
    expect((await store.get('lauf-aktiv'))?.after).toBeUndefined()
  })
})
