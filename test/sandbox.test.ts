// Welle 46c: Sandkasten-Lauf (core/git/sandbox.ts + main/sandbox.ts) gegen echte git-Repos im Temp-Ordner.
// Nur erfundene Testdaten; nie push (es gibt gar kein remote).
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applySandbox, createSandbox, discardSandbox, finishSandbox, pruneSandboxes, sandboxFileCompare } from '../src/core/git/sandbox'
import { SandboxStore, sandboxRunNote } from '../src/main/sandbox'
import { SANDBOX_REF_PREFIX, SettingsSchema, type SandboxInfo } from '../src/core/types'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SandboxSection } from '../src/renderer/src/components/ChangesPanel'

let hasGit = true
try {
  execFileSync('git', ['--version'], { stdio: 'ignore' })
} catch {
  hasGit = false
}
const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const tmp = (p: string): string => mkdtempSync(join(tmpdir(), p))

/** Repo mit Commit (lib/zahl.ts, weg.txt), nicht committeter Aenderung, unversionierter Datei und node_modules (ignoriert). */
function makeRepo(): string {
  const dir = tmp('forge-sandbox-repo-')
  g(dir, 'init', '-q')
  g(dir, 'config', 'user.name', 'Test Person')
  g(dir, 'config', 'user.email', 'test@beispiel.de')
  g(dir, 'config', 'commit.gpgsign', 'false')
  g(dir, 'config', 'core.autocrlf', 'false')
  mkdirSync(join(dir, 'lib'))
  writeFileSync(join(dir, 'lib', 'zahl.ts'), 'export const eins = 1\nexport const zwei = 2\nexport const drei = 3\n')
  writeFileSync(join(dir, 'weg.txt'), 'wird geloescht\n')
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n')
  g(dir, 'add', '.')
  g(dir, 'commit', '-q', '-m', 'Start')
  writeFileSync(join(dir, 'lib', 'zahl.ts'), 'export const eins = 1\nexport const zwei = 2\nexport const drei = 3\nexport const vier = 4\n') // nicht committet
  writeFileSync(join(dir, 'entwurf.txt'), 'unversioniert\n')
  mkdirSync(join(dir, 'node_modules', 'paket'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', 'paket', 'index.js'), 'module.exports = 42\n')
  return dir
}

async function started(repo: string, runId: string, base = tmp('forge-sandbox-wt-')): Promise<{ info: SandboxInfo; cwd: string; base: string }> {
  const r = await createSandbox(repo, runId, base)
  if (!r.ok) throw new Error(r.message)
  return { info: r.info, cwd: r.cwd, base }
}

describe.skipIf(!hasGit)('Welle 46c: Sandkasten-Lauf', () => {
  it('Einstellung ist standardmaessig aus; Laufnotiz nennt beide Ordner', () => {
    expect(SettingsSchema.parse({}).agent.sandbox).toBe(false)
    const note = sandboxRunNote('/projekt', '/daten/worktrees/x')
    expect(note).toContain('/daten/worktrees/x')
    expect(note).toContain('/projekt')
  })

  it('legt den Worktree auf dem Stand des Benutzers an (inkl. nicht committeter Aenderungen), node_modules nur verknuepft', async () => {
    const repo = makeRepo()
    const { info, cwd } = await started(repo, 'lauf-anlegen')
    expect(cwd).toBe(info.dir)
    expect(readFileSync(join(cwd, 'lib', 'zahl.ts'), 'utf8')).toContain('vier')
    expect(readFileSync(join(cwd, 'entwurf.txt'), 'utf8')).toBe('unversioniert\n')
    expect(lstatSync(join(cwd, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(g(repo, 'rev-parse', SANDBOX_REF_PREFIX + 'lauf-anlegen')).toBe(info.base)
    // Projekt des Benutzers unberuehrt: Branch/Index wie vorher
    expect(g(repo, 'status', '--porcelain')).toContain('M lib/zahl.ts')
    expect(g(repo, 'diff', '--cached', '--name-only')).toBe('')
    // ohne Aenderung: leerer Diff, Verknuepfung erscheint nicht
    const done = await finishSandbox(info)
    expect(done.state).toBe('open')
    expect(done.files).toEqual([])
    await discardSandbox(done)
  })

  it('Verknuepfung erscheint auch bei Muster "node_modules/" (trifft keine Verknuepfung) nicht im Diff', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, '.gitignore'), 'node_modules/\n')
    g(repo, 'commit', '-q', '-am', 'Muster')
    const { info, cwd } = await started(repo, 'lauf-muster')
    writeFileSync(join(cwd, 'x.txt'), 'x\n')
    const done = await finishSandbox(info)
    expect(done.files.map((f) => f.path)).toEqual(['x.txt'])
    await discardSandbox(done)
  })

  it('Unterordner als Projekt: cwd zeigt in den Unterordner des Worktrees', async () => {
    const repo = makeRepo()
    const { info, cwd } = await started(join(repo, 'lib'), 'lauf-unter')
    expect(info.sub).toBe('lib')
    expect(cwd).toBe(join(info.dir, 'lib'))
    expect(existsSync(join(cwd, 'zahl.ts'))).toBe(true)
    await discardSandbox(info)
  })

  it('Uebernehmen ohne Konflikt: Aenderungen, neue und geloeschte Dateien landen im Projekt, Index bleibt, Worktree weg', async () => {
    const repo = makeRepo()
    const { info, cwd } = await started(repo, 'lauf-apply')
    writeFileSync(join(cwd, 'lib', 'zahl.ts'), 'export const eins = 1\nexport const zwei = 22\nexport const drei = 3\nexport const vier = 4\n')
    writeFileSync(join(cwd, 'neu.txt'), 'neu im Sandkasten\n')
    rmSync(join(cwd, 'weg.txt')) // Testseits geloescht (rm gibt es unter Windows nicht)
    // waehrend des Laufs ist das Projekt unberuehrt
    expect(existsSync(join(repo, 'neu.txt'))).toBe(false)
    const done = await finishSandbox(info)
    expect(done.files.map((f) => `${f.kind}:${f.path}`).sort()).toEqual(['created:neu.txt', 'deleted:weg.txt', 'modified:lib/zahl.ts'])
    const cmp = await sandboxFileCompare(done, 'lib/zahl.ts')
    expect(cmp.before).toContain('zwei = 2\n')
    expect(cmp.after).toContain('zwei = 22')
    const staged = g(repo, 'diff', '--cached', '--name-only')
    const r = await applySandbox(done)
    expect(r.state).toBe('applied')
    expect(r.conflicts).toEqual([])
    expect(readFileSync(join(repo, 'lib', 'zahl.ts'), 'utf8')).toContain('zwei = 22')
    expect(readFileSync(join(repo, 'lib', 'zahl.ts'), 'utf8')).toContain('vier') // nicht committete Aenderung bleibt
    expect(readFileSync(join(repo, 'neu.txt'), 'utf8')).toBe('neu im Sandkasten\n')
    expect(existsSync(join(repo, 'weg.txt'))).toBe(false)
    expect(g(repo, 'diff', '--cached', '--name-only')).toBe(staged)
    expect(existsSync(info.dir)).toBe(false)
    expect(g(repo, 'worktree', 'list')).not.toContain(info.dir)
    expect(() => g(repo, 'rev-parse', '--verify', '-q', SANDBOX_REF_PREFIX + 'lauf-apply')).toThrow()
  })

  it('Uebernehmen mit Konflikt: 3-Wege je Datei, Konfliktmarker + Meldung; nicht ueberlappende Aenderung wird sauber zusammengefuehrt', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'b.txt'), 'a\nb\nc\nd\ne\nf\ng\n')
    const { info, cwd } = await started(repo, 'lauf-konflikt')
    writeFileSync(join(cwd, 'lib', 'zahl.ts'), 'export const eins = 1\nexport const zwei = 222\nexport const drei = 3\nexport const vier = 4\n')
    writeFileSync(join(cwd, 'b.txt'), 'a\nb\nc\nd\ne\nf\nG-sandkasten\n')
    const done = await finishSandbox(info)
    // Benutzer aendert inzwischen dieselbe Zeile bzw. eine andere Stelle
    writeFileSync(join(repo, 'lib', 'zahl.ts'), 'export const eins = 1\nexport const zwei = 999\nexport const drei = 3\nexport const vier = 4\n')
    writeFileSync(join(repo, 'b.txt'), 'A-benutzer\nb\nc\nd\ne\nf\ng\n')
    const r = await applySandbox(done)
    expect(r.state).toBe('applied')
    expect(r.conflicts).toEqual(['lib/zahl.ts'])
    const z = readFileSync(join(repo, 'lib', 'zahl.ts'), 'utf8')
    expect(z).toContain('<<<<<<< dein Stand')
    expect(z).toContain('>>>>>>> Kopie')
    expect(z).toContain('999')
    expect(z).toContain('222')
    expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('A-benutzer\nb\nc\nd\ne\nf\nG-sandkasten\n')
  })

  it('Verwerfen: Projekt unveraendert, Worktree und Ref weg', async () => {
    const repo = makeRepo()
    const before = readFileSync(join(repo, 'lib', 'zahl.ts'), 'utf8')
    const { info, cwd } = await started(repo, 'lauf-weg')
    writeFileSync(join(cwd, 'lib', 'zahl.ts'), 'kaputt\n')
    const r = await discardSandbox(await finishSandbox(info))
    expect(r.state).toBe('discarded')
    expect(readFileSync(join(repo, 'lib', 'zahl.ts'), 'utf8')).toBe(before)
    expect(existsSync(info.dir)).toBe(false)
    expect(existsSync(join(repo, 'node_modules', 'paket', 'index.js'))).toBe(true) // Verknuepfung entfernt, nicht das Ziel
    await expect(applySandbox(r)).rejects.toThrow(/verworfen/)
  })

  it('kein git-Repo bzw. Repo ohne Commit: kein Sandkasten, deutscher Hinweis', async () => {
    const plain = tmp('forge-sandbox-plain-')
    writeFileSync(join(plain, 'datei.txt'), 'x\n')
    const r = await createSandbox(plain, 'lauf-plain', tmp('forge-sandbox-wt-'))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toBe('nogit')
      expect(r.message).toMatch(/^Keine Kopie angelegt: Das Projekt benutzt kein git/)
    }
    const empty = tmp('forge-sandbox-leer-')
    g(empty, 'init', '-q')
    const e = await createSandbox(empty, 'lauf-leer', tmp('forge-sandbox-wt-'))
    expect(e.ok ? '' : e.reason).toBe('nohead')
  })

  it('Aufraeumen: verwaiste Worktree-Ordner weg, offene bleiben, git worktree prune', async () => {
    const repo = makeRepo()
    const base = tmp('forge-sandbox-wt-')
    const a = await started(repo, 'lauf-offen', base)
    const b = await started(repo, 'lauf-verwaist', base)
    mkdirSync(join(base, 'muell'))
    const removed = await pruneSandboxes(base, new Set(['lauf-offen']), [repo])
    expect(removed.sort()).toEqual(['lauf-verwaist', 'muell'])
    expect(existsSync(a.info.dir)).toBe(true)
    expect(existsSync(b.info.dir)).toBe(false)
    const list = g(repo, 'worktree', 'list')
    expect(list).toContain('lauf-offen')
    expect(list).not.toContain('lauf-verwaist')
    await discardSandbox(a.info)
  })

  it('SandboxStore: begin/finish/get/apply und Start-Aufraeumen (abgestuerzter Lauf wird abgeschlossen, zu alte verworfen)', async () => {
    const repo = makeRepo()
    const data = tmp('forge-sandbox-daten-')
    let active = true
    const store = new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'), () => active)
    const plain = tmp('forge-sandbox-plain-')
    expect(await store.begin('lauf-ohne', plain)).toHaveProperty('notice')
    const r = await store.begin('lauf-1', repo)
    if (!('cwd' in r)) throw new Error('kein Sandkasten')
    writeFileSync(join(r.cwd, 'neu.txt'), 'hallo\n')
    await expect(store.apply('lauf-1')).rejects.toThrow(/läuft noch/)
    expect((await store.get('lauf-1'))?.state).toBe('running')
    active = false
    void store.finish('lauf-1')
    const got = await store.get('lauf-1')
    expect(got?.state).toBe('open')
    expect(got?.files).toEqual([{ path: 'neu.txt', kind: 'created' }])
    const cmp = await store.fileCompare('lauf-1', 'neu.txt')
    expect(cmp.kind).toBe('created')
    expect(cmp.after).toBe('hallo\n')
    // Neustart: neuer Store liest die JSON-Datei; abgestuerzter Lauf (running) wird abgeschlossen und bleibt offen
    const r2 = await store.begin('lauf-2', repo)
    if (!('cwd' in r2)) throw new Error('kein Sandkasten')
    const fresh = new SandboxStore(() => join(data, 'sandbox'), () => join(data, 'worktrees'))
    mkdirSync(join(data, 'worktrees', 'verwaist'))
    expect(await fresh.startup()).toEqual(['verwaist'])
    expect((await fresh.get('lauf-2'))?.state).toBe('open')
    expect(existsSync(r2.cwd)).toBe(true)
    // nach 15 Tagen: offene Sandkaesten OHNE Aenderungen werden verworfen
    await fresh.startup(Date.now() + 15 * 24 * 3600 * 1000)
    expect((await fresh.get('lauf-2'))?.state).toBe('discarded')
    expect(existsSync(r2.cwd)).toBe(false)
    // Welle 86: lauf-1 hat eine geaenderte Datei - bleibt in jedem Alter und laesst sich noch uebernehmen
    expect((await fresh.get('lauf-1'))?.state).toBe('open')
    expect((await fresh.apply('lauf-1')).state).toBe('applied')
  })

  it('Panel-Abschnitt: offene Sandkaesten zeigen Uebernehmen/Verwerfen, erledigte den Stand', () => {
    const box: SandboxInfo = { runId: 'r1', root: '/projekt', sub: '', dir: '/daten/worktrees/r1', base: 'a'.repeat(40), after: 'b'.repeat(40), state: 'open', files: [{ path: 'neu.txt', kind: 'created' }], createdAt: 1 }
    const html = renderToStaticMarkup(createElement(SandboxSection, { runId: 'r1', box, active: false }))
    expect(html).toContain('Übernehmen')
    expect(html).toContain('Verwerfen')
    expect(html).toContain('neu.txt')
    const doneHtml = renderToStaticMarkup(createElement(SandboxSection, { runId: 'r1', box: { ...box, state: 'applied', conflicts: ['neu.txt'] }, active: false }))
    expect(doneHtml).toContain('übernommen')
    expect(doneHtml).toContain('Konflikt')
    expect(doneHtml).not.toContain('Verwerfen …')
  })
})
