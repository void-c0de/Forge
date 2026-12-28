// Welle 12d: git-Checkpoints (core/git/checkpoint.ts + main/git-checkpoints.ts) gegen echte git-Repos im Temp-Ordner.
// Nur erfundene Testdaten; nie push (es gibt gar kein remote).
import { describe, it, expect, beforeAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  beginCheckpoint,
  finishCheckpoint,
  undoCheckpoint,
  commitCheckpoint,
  commitMessage,
  markConflicts,
  repoRoot,
  gitErrorText
} from '../src/core/git/checkpoint'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import { GIT_REF_PREFIX, SettingsSchema, type GitRunInfo } from '../src/core/types'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { GitSection } from '../src/renderer/src/components/ChangesPanel'

let hasGit = true
try {
  execFileSync('git', ['--version'], { stdio: 'ignore' })
} catch {
  hasGit = false
}

const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** Repo mit einem Commit (rechner.ts, alt.txt), einer vorgemerkten Aenderung (vorgemerkt.txt) und einer unversionierten Datei. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-git-test-'))
  g(dir, 'init', '-q')
  g(dir, 'config', 'user.name', 'Test Person')
  g(dir, 'config', 'user.email', 'test@beispiel.de')
  g(dir, 'config', 'commit.gpgsign', 'false')
  g(dir, 'config', 'core.autocrlf', 'false')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src', 'rechner.ts'), 'export const plus = (a: number, b: number) => a + b\n')
  writeFileSync(join(dir, 'alt.txt'), 'wird geloescht\n')
  writeFileSync(join(dir, 'vorgemerkt.txt'), 'v1\n')
  writeFileSync(join(dir, '.gitignore'), 'ignoriert/\n')
  g(dir, 'add', '.')
  g(dir, 'commit', '-q', '-m', 'Start')
  writeFileSync(join(dir, 'vorgemerkt.txt'), 'v2 gestaged\n')
  g(dir, 'add', 'vorgemerkt.txt')
  writeFileSync(join(dir, 'notiz.txt'), 'unversioniert vorher\n')
  return dir
}

/** Was "der Lauf" macht: aendern, anlegen, loeschen. */
function simulateRun(dir: string): void {
  writeFileSync(join(dir, 'src', 'rechner.ts'), 'export const plus = (a: number, b: number) => a + b\nexport const minus = (a: number, b: number) => a - b\n')
  writeFileSync(join(dir, 'src', 'rechner.test.ts'), 'neu\n')
  rmSync(join(dir, 'alt.txt'))
}

describe.skipIf(!hasGit)('git-Checkpoints (Kern)', () => {
  it('kein Repo oder ignorierter Ordner -> kein Checkpoint', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'forge-git-plain-'))
    expect(await repoRoot(plain)).toBeNull()
    expect(await beginCheckpoint(plain, 'lauf1')).toBeNull()
    const repo = makeRepo()
    mkdirSync(join(repo, 'ignoriert', 'projekt'), { recursive: true })
    expect(await beginCheckpoint(join(repo, 'ignoriert', 'projekt'), 'lauf1')).toBeNull()
    expect(await beginCheckpoint(repo, '../boese')).toBeNull()
  })

  it('Schnappschuss laesst Branch, Staging und Arbeitsbaum unberuehrt; Aenderungsliste + Commit-Vorschlag nach gruen', async () => {
    const dir = makeRepo()
    const statusBefore = g(dir, 'status', '--porcelain')
    const headBefore = g(dir, 'rev-parse', 'HEAD')
    const info = await beginCheckpoint(dir, 'lauf-a')
    expect(info).not.toBeNull()
    expect(info!.branch).toBeTruthy()
    expect(info!.head).toBe(headBefore)
    expect(g(dir, 'status', '--porcelain')).toBe(statusBefore) // Index unveraendert
    expect(g(dir, 'rev-parse', 'HEAD')).toBe(headBefore)
    expect(g(dir, 'rev-parse', GIT_REF_PREFIX + 'lauf-a')).toBe(info!.before)
    expect(g(dir, 'branch', '--list')).not.toContain('forge') // kein sichtbarer Branch
    // unversionierte Datei steckt im Schnappschuss
    expect(g(dir, 'show', `${info!.before}:notiz.txt`)).toBe('unversioniert vorher')

    simulateRun(dir)
    const done = await finishCheckpoint(info!, { runId: 'lauf-a', green: true, task: 'Füge eine minus-Funktion hinzu\nmit Test' })
    expect(done.after).toBeTruthy()
    const byPath = Object.fromEntries(done.files.map((f) => [f.path, f.kind]))
    expect(byPath).toEqual({ 'src/rechner.ts': 'modified', 'src/rechner.test.ts': 'created', 'alt.txt': 'deleted' })
    expect(done.suggestion).toMatch(/^Füge eine minus-Funktion hinzu\n\nGeänderte Dateien:/)
    expect(done.suggestion).toContain('- src/rechner.test.ts (neu)')
    expect(done.suggestion).toContain('- alt.txt (gelöscht)')
    expect(g(dir, 'rev-parse', `${GIT_REF_PREFIX}lauf-a^`)).toBe(info!.before) // Ref zeigt auf "nachher", Elternteil "vorher"
    expect(g(dir, 'status', '--porcelain')).toContain('M  vorgemerkt.txt') // weiterhin vorgemerkt

    // nicht gruen -> kein Vorschlag
    const red = await finishCheckpoint(info!, { runId: 'lauf-a', green: false, task: 'x' })
    expect(red.suggestion).toBeUndefined()
  })

  it('ueber git zuruecksetzen: Arbeitsbaum wie vorher, Staging bleibt, Konflikt bleibt unangetastet', async () => {
    const dir = makeRepo()
    const info = await beginCheckpoint(dir, 'lauf-b')
    simulateRun(dir)
    writeFileSync(join(dir, 'notiz.txt'), 'vom Lauf geaendert\n')
    const done = await finishCheckpoint(info!, { runId: 'lauf-b', green: true, task: 'Aufgabe' })
    // nach dem Lauf von Hand geaendert -> Konflikt
    writeFileSync(join(dir, 'notiz.txt'), 'von Hand danach\n')
    const marked = await markConflicts(done)
    expect(marked.find((f) => f.path === 'notiz.txt')?.conflict).toBe(true)
    expect(marked.find((f) => f.path === 'src/rechner.ts')?.conflict).toBe(false)

    const undone = await undoCheckpoint(done)
    expect(undone.undone).toBe(true)
    expect(readFileSync(join(dir, 'src', 'rechner.ts'), 'utf8')).not.toContain('minus')
    expect(existsSync(join(dir, 'src', 'rechner.test.ts'))).toBe(false)
    expect(readFileSync(join(dir, 'alt.txt'), 'utf8')).toBe('wird geloescht\n')
    expect(readFileSync(join(dir, 'notiz.txt'), 'utf8')).toBe('von Hand danach\n') // Konflikt nicht ueberschrieben
    expect(g(dir, 'diff', '--cached', '--name-only')).toBe('vorgemerkt.txt') // Staging unveraendert
    await expect(commitCheckpoint(undone, 'x')).rejects.toThrow(/zurückgesetzt/)
  })

  it('Commit-Vorschlag annehmen: nur die Dateien des Laufs, andere vorgemerkte Datei bleibt vorgemerkt', async () => {
    const dir = makeRepo()
    const info = await beginCheckpoint(dir, 'lauf-c')
    simulateRun(dir)
    const done = await finishCheckpoint(info!, { runId: 'lauf-c', green: true, task: 'minus' })
    await expect(commitCheckpoint(done, '   ')).rejects.toThrow(/leer/)
    const committed = await commitCheckpoint(done, done.suggestion!)
    expect(committed.committed).toBe(g(dir, 'rev-parse', 'HEAD'))
    expect(g(dir, 'log', '-1', '--format=%s')).toBe('minus')
    expect(g(dir, 'log', '-1', '--format=%an')).toBe('Test Person') // Identitaet des Benutzers, nicht "Forge"
    const files = g(dir, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort()
    expect(files).toEqual(['A\tsrc/rechner.test.ts', 'D\talt.txt', 'M\tsrc/rechner.ts'].sort())
    expect(g(dir, 'diff', '--cached', '--name-only')).toBe('vorgemerkt.txt')
    await expect(undoCheckpoint(committed)).rejects.toThrow(/committet/)
    expect(g(dir, 'remote')).toBe('') // nie push - es gibt nicht einmal ein remote
  })

  it('Commit-Nachricht und Fehlertexte', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ path: `d${i}.ts`, kind: 'modified' as const }))
    const m = commitMessage('/plan\n' + 'x'.repeat(80), many)
    expect(m.split('\n')[0]).toHaveLength(60)
    expect(m).toContain('… und 5 weitere')
    expect(commitMessage('', []).split('\n')[0]).toBe('Änderungen von Forge')
    expect(gitErrorText('*** Please tell me who you are.')).toMatch(/git config --global user\.name/)
    expect(gitErrorText('nothing to commit, working tree clean')).toMatch(/Nichts zu committen/)
  })
})

describe.skipIf(!hasGit)('git-Checkpoints (Main-Store)', () => {
  let data = ''
  beforeAll(() => {
    data = mkdtempSync(join(tmpdir(), 'forge-git-data-'))
  })

  it('begin -> finish -> get (wartet auf finish) -> commit; Stand liegt als JSON im Datenordner', async () => {
    const dir = makeRepo()
    let active = true
    const store = new GitCheckpointStore(() => join(data, 'git-checkpoints'), () => active)
    expect(await store.begin('lauf-d', dir)).toBe(true)
    simulateRun(dir)
    await expect(store.commit('lauf-d', 'x')).rejects.toThrow(/arbeitet noch/)
    active = false
    store.finish('lauf-d', { green: true, task: 'Store-Test' })
    const info = await store.get('lauf-d')
    expect(info?.after).toBeTruthy()
    expect(info?.files).toHaveLength(3)
    expect(info?.suggestion).toMatch(/^Store-Test/)
    expect(existsSync(join(data, 'git-checkpoints', 'lauf-d.json'))).toBe(true)
    // neuer Store (Neustart) liest die Datei
    const again = new GitCheckpointStore(() => join(data, 'git-checkpoints'))
    expect((await again.get('lauf-d'))?.before).toBe(info?.before)
    const c = await again.commit('lauf-d', 'Store-Test')
    expect(c.committed).toBeTruthy()
    expect(await store.get('unbekannt')).toBeUndefined()
    expect(await store.begin('lauf-e', mkdtempSync(join(tmpdir(), 'forge-git-plain-')))).toBe(false)
  })
})

describe('git-Checkpoints (Einstellung + Anzeige)', () => {
  it('Einstellung agent.gitCheckpoints hat Standard an', () => {
    expect(SettingsSchema.parse({}).agent.gitCheckpoints).toBe(true)
  })

  const base: GitRunInfo = {
    root: '/projekt', branch: 'main', head: 'a1b2c3d4e5', before: 'f'.repeat(40), after: 'e'.repeat(40),
    files: [{ path: 'src/rechner.ts', kind: 'modified' }, { path: 'neu.ts', kind: 'created', conflict: true }]
  }
  const html = (git: GitRunInfo, active = false): string => renderToStaticMarkup(createElement(GitSection, { runId: 'r1', git, active }))

  it('zeigt Commit-Vorschlag (bearbeitbar) und Zuruecksetzen nur nach gruenem Lauf', () => {
    const withSug = html({ ...base, suggestion: 'Rechner erweitert\n\nGeänderte Dateien:\n- src/rechner.ts' })
    expect(withSug).toContain('Commit erstellen')
    expect(withSug).toContain('Rechner erweitert')
    expect(withSug).toContain('Über git zurücksetzen')
    expect(withSug).toContain('Stand vor dem Auftrag: main (a1b2c3d)')
    expect(withSug).toContain('neu.ts · Konflikt')
    expect(withSug).toContain('hochgeladen nie')
    const noSug = html(base)
    expect(noSug).not.toContain('Commit erstellen')
    expect(noSug).toContain('Über git zurücksetzen')
  })

  it('nach Commit / Zuruecksetzen / waehrend des Laufs', () => {
    expect(html({ ...base, committed: 'c0ffee1234' })).toContain('Festgehalten als Commit')
    expect(html({ ...base, committed: 'c0ffee1234' })).not.toContain('Über git zurücksetzen')
    expect(html({ ...base, undone: true })).toContain('Über git auf den Stand vor dem Auftrag zurückgesetzt')
    expect(html({ ...base, after: undefined, files: [] }, true)).toContain('Der Auftrag läuft noch')
  })
})
