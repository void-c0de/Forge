// Welle 15: scripts/release-manifest.mjs (manifest.json fuer die Releases forge-windows/forge-linux/forge-remote).
// Temp-git-Repo mit erfundenen Commits; prueft Aenderungen seit dem letzten Build, Pfad-Filter, Verlauf, sha256 und dass
// das Ergebnis vom Updater (UpdateManifestSchema) angenommen wird. Dazu: die Workflows setzen Build-Kennung und Manifest.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { UpdateManifestSchema } from '../src/core/types'

const root = resolve(import.meta.dirname, '..')

interface ManifestModule {
  parseArgs(argv: string[]): { platform: string; file: string; build: number; sha: string; prev: string; out: string; include: string[]; exclude: string[] }
  cleanSubjects(lines: string[]): string[]
  commitSubjects(o: { prevSha?: string; sha: string; include?: string[]; exclude?: string[]; cwd?: string }): string[]
  buildManifest(o: Record<string, unknown>): Record<string, unknown> & { history: { build: number; changes: string[] }[] }
  main(argv: string[]): Promise<Record<string, unknown>>
  HISTORY_MAX: number
}

let mod: ManifestModule
let repo: string
const shas: string[] = []

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).trim()
}
function commit(file: string, msg: string): string {
  mkdirSync(join(repo, file, '..'), { recursive: true })
  writeFileSync(join(repo, file), `${msg}\n`)
  git('add', '-A')
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', msg)
  const s = git('rev-parse', 'HEAD')
  shas.push(s)
  return s
}

beforeAll(async () => {
  mod = (await import(pathToFileURL(join(root, 'scripts', 'release-manifest.mjs')).href)) as ManifestModule
  repo = mkdtempSync(join(tmpdir(), 'forge-w15-manifest-'))
  git('init', '-q')
  commit('src/a.ts', 'Erfundener Start')
  commit('src/b.ts', 'Erfundene Desktop-Aenderung 1')
  commit('mobile/app.ts', 'Erfundene App-Aenderung')
  commit('src/c.ts', 'Erfundene Desktop-Aenderung 2')
  commit('STAND.md', 'Erfundener Stand')
})
afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('release-manifest.mjs', () => {
  it('Aenderungen seit dem letzten Build, Desktop ohne mobile/, App nur mobile/', () => {
    const head = shas.at(-1)!
    expect(mod.commitSubjects({ prevSha: shas[0], sha: head, exclude: ['mobile'], cwd: repo })).toEqual(['Erfundener Stand', 'Erfundene Desktop-Aenderung 2', 'Erfundene Desktop-Aenderung 1'])
    expect(mod.commitSubjects({ prevSha: shas[0], sha: head, exclude: ['mobile', 'STAND.md'], cwd: repo })).toEqual(['Erfundene Desktop-Aenderung 2', 'Erfundene Desktop-Aenderung 1'])
    expect(mod.commitSubjects({ prevSha: shas[0], sha: head, include: ['mobile'], cwd: repo })).toEqual(['Erfundene App-Aenderung'])
    // gleicher Commit = nichts Neues; unbekannter Vorgaenger (force-push) = letzte Commits
    expect(mod.commitSubjects({ prevSha: head, sha: head, cwd: repo })).toEqual([])
    expect(mod.commitSubjects({ prevSha: 'f'.repeat(40), sha: head, cwd: repo })).toHaveLength(5)
  })

  it('Betreffs: ohne Merge-Commits, ohne Doppelte, lange gekuerzt', () => {
    const r = mod.cleanSubjects(['Merge branch \'x\'', 'A', 'A', '  ', 'B'.repeat(1000)])
    expect(r[0]).toBe('A')
    expect(r).toHaveLength(2)
    expect(r[1].length).toBeLessThanOrEqual(400)
  })

  it('Verlauf: neuer Build vorne, aeltere aus dem vorigen Manifest, begrenzt', () => {
    const prev = { build: 9, sha: 'a'.repeat(40), date: 'x', changes: ['alt'], history: Array.from({ length: 30 }, (_, i) => ({ build: 9 - i, sha: 'a'.repeat(40), date: '', changes: [`c${9 - i}`] })) }
    const m = mod.buildManifest({ platform: 'linux', file: 'Forge.AppImage', size: 3, sha256: 'e'.repeat(64), build: 10, sha: 'b'.repeat(40), changes: ['neu'], prev })
    expect(m.history[0]).toMatchObject({ build: 10, changes: ['neu'] })
    expect(m.history[1].build).toBe(9)
    expect(m.history).toHaveLength(mod.HISTORY_MAX)
    // altes Manifest ohne Verlauf wird zum ersten Verlaufseintrag; gleiche/hoehere Builds (Wiederholung) fallen weg
    const m2 = mod.buildManifest({ platform: 'linux', file: 'Forge.AppImage', size: 3, sha256: 'e'.repeat(64), build: 10, sha: 'b'.repeat(40), changes: [], prev: { build: 10, sha: 'c'.repeat(40), changes: ['x'] } })
    expect(m2.history.map((h) => h.build)).toEqual([10])
  })

  it('main: schreibt manifest.json mit Groesse und sha256, vom Updater lesbar', async () => {
    const file = join(repo, 'Forge.AppImage')
    writeFileSync(file, 'ERFUNDENE-DATEI')
    const prevPath = join(repo, 'prev-manifest.json')
    writeFileSync(prevPath, JSON.stringify({ schemaVersion: 1, platform: 'linux', build: 6, sha: shas[1], date: '2026-10-01T00:00:00Z', file: 'Forge.AppImage', size: 1, sha256: 'e'.repeat(64), changes: ['vorher'] }))
    const out = join(repo, 'manifest.json')
    await mod.main(['--platform', 'linux', '--file', file, '--build', '7', '--sha', shas.at(-1)!, '--prev', prevPath, '--out', out, '--exclude', 'mobile', '--cwd', repo])
    const m = UpdateManifestSchema.parse(JSON.parse(readFileSync(out, 'utf8')))
    expect(m.build).toBe(7)
    expect(m.size).toBe(15)
    expect(m.sha256).toBe(createHash('sha256').update('ERFUNDENE-DATEI').digest('hex'))
    expect(m.changes).toEqual(['Erfundener Stand', 'Erfundene Desktop-Aenderung 2'])
    expect(m.history.map((h) => h.build)).toEqual([7, 6])
    // ohne vorheriges Manifest (erstes Release mit Manifest): die letzten Commits
    await mod.main(['--platform', 'linux', '--file', file, '--build', '8', '--sha', shas.at(-1)!, '--prev', join(repo, 'fehlt.json'), '--out', out, '--cwd', repo])
    expect(UpdateManifestSchema.parse(JSON.parse(readFileSync(out, 'utf8'))).changes.length).toBe(5)
  })

  it('Argumente werden geprueft', () => {
    expect(() => mod.parseArgs(['--platform', 'mac', '--file', 'x', '--build', '1', '--sha', 'a'.repeat(40)])).toThrow(/platform/)
    expect(() => mod.parseArgs(['--platform', 'linux', '--file', 'x', '--build', '0', '--sha', 'a'.repeat(40)])).toThrow(/build/)
    expect(() => mod.parseArgs(['--platform', 'linux', '--file', 'x', '--build', '1', '--sha', 'kein-hash'])).toThrow(/sha/)
  })
})

describe('Workflows: Build-Kennung und manifest.json', () => {
  for (const [wf, tag, plat] of [['windows', 'forge-windows', 'windows'], ['linux', 'forge-linux', 'linux'], ['android', 'forge-remote', 'android']] as const) {
    it(`${wf}.yml setzt FORGE_BUILD (build/ausgabe.json)/FORGE_SHA und veroeffentlicht manifest.json`, () => {
      const y = readFileSync(join(root, '.github', 'workflows', `${wf}.yml`), 'utf8')
      expect(y).toContain('--build $FORGE_BUILD')
      expect(y).toContain('FORGE_SHA: ${{ github.sha }}')
      expect(y).toContain('fetch-depth: 0')
      expect(y).toContain(`gh release download ${tag} -p manifest.json -O prev-manifest.json || true`)
      expect(y).toContain(`--platform ${plat}`)
      expect(y).toMatch(new RegExp(`gh release create ${tag} \\S+( \\$SETUP)? manifest\\.json (versions\\.json )?--target \\$\\{\\{ github\\.sha \\}\\}`))
      expect(y).toMatch(/concurrency:\s*\n\s*group: release-/)
      expect(y).not.toContain('GITHUB_RUN_NUMBER')
    })
  }

  it('electron-vite und mobile/vite setzen __FORGE_BUILD__ und __FORGE_SHA__', () => {
    for (const f of ['electron.vite.config.ts', 'mobile/vite.config.ts']) {
      const t = readFileSync(join(root, f), 'utf8')
      expect(t).toContain('__FORGE_BUILD__')
      expect(t).toContain('__FORGE_SHA__')
      expect(t).toContain("process.env['FORGE_BUILD']")
    }
  })
})
