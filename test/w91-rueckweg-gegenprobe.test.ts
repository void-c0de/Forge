// Welle 91 (Gegenprobe): Rückweg ohne git - Fälle, in denen der Stand vor und nach dem Auftrag verschieden viel enthält.
// Nur erfundene Testdaten, kein Netz, kein Modell.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import { GitSection } from '../src/renderer/src/components/ChangesPanel'
import { ABLAGE_GRENZEN, ablageBaum, ablageEnv, type AblageLauf } from '../src/core/git/ablage'
import { beginOhneRepo, finishCheckpoint, git, undoCheckpoint } from '../src/core/git/checkpoint'
import { ABLAGE_MAX_DATEI_BYTES, type GitRunInfo } from '../src/core/types'

let hatGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hatGit = false }

const alle: string[] = []
const temp = (name: string): string => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `forge-w91g-${name}-`)))
  alle.push(d)
  return d
}
afterAll(() => { for (const d of alle) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ } } })
const schreib = (dir: string, rel: string, inhalt: string | Buffer): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), inhalt)
}
const neu = (daten: string): GitCheckpointStore => new GitCheckpointStore(() => join(daten, 'git-checkpoints'), () => false, undefined, () => daten)
const GROSS = Buffer.alloc(ABLAGE_MAX_DATEI_BYTES + 1024, 0x61)

describe.runIf(hatGit)('Welle 91 (Gegenprobe): was vor dem Auftrag nicht im Stand war, löscht das Zurücksetzen nie', () => {
  it('eine zu große Datei, die ein Befehl verkleinert, gilt nicht als neu angelegt und bleibt beim Zurücksetzen liegen', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'a.txt', 'A alt\n')
    schreib(projekt, 'messwerte.bin', GROSS)
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    writeFileSync(join(projekt, 'messwerte.bin'), 'gekürzt\n') // ein Befehl hat sie überschrieben
    writeFileSync(join(projekt, 'a.txt'), 'A neu\n')
    store.finish('run1', { green: true, task: 'x' })
    const info = (await store.get('run1'))!
    expect(info.files.map((f) => f.path)).toEqual(['a.txt'])
    expect(info.ausgelassen?.some((x) => x.pfad === 'messwerte.bin')).toBe(true)
    await store.undo('run1')
    expect(readFileSync(join(projekt, 'a.txt'), 'utf8')).toBe('A alt\n')
    expect(existsSync(join(projekt, 'messwerte.bin'))).toBe(true)
  })

  it('ein Bauordner, der vor dem Auftrag draußen war, bleibt draußen – auch wenn der Auftrag die Projektdatei löscht', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'package.json', '{}\n')
    schreib(projekt, 'dist/fertig.txt', 'gebaut\n')
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    rmSync(join(projekt, 'package.json'))
    store.finish('run1', { green: true, task: 'x' })
    const info = (await store.get('run1'))!
    expect(Object.fromEntries(info.files.map((f) => [f.path, f.kind]))).toEqual({ 'package.json': 'deleted' })
    await store.undo('run1')
    expect(existsSync(join(projekt, 'package.json'))).toBe(true)
    expect(readFileSync(join(projekt, 'dist/fertig.txt'), 'utf8')).toBe('gebaut\n')
  })

  it('ein Ordner „build“ mit eigenen Dateien, der im Stand war, gilt nicht als gelöscht, wenn der Auftrag eine Projektdatei anlegt', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'build/plan.txt', 'eigenes Dokument\n')
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    schreib(projekt, 'package.json', '{}\n')
    writeFileSync(join(projekt, 'build/plan.txt'), 'vom Befehl überschrieben\n')
    store.finish('run1', { green: true, task: 'x' })
    const info = (await store.get('run1'))!
    expect(Object.fromEntries(info.files.map((f) => [f.path, f.kind]))).toEqual({ 'package.json': 'created', 'build/plan.txt': 'modified' })
    await store.undo('run1')
    expect(readFileSync(join(projekt, 'build/plan.txt'), 'utf8')).toBe('eigenes Dokument\n')
  })

  it('eine Datei, die im Auftrag über die Einzelgrenze wächst, gilt nicht als gelöscht; Zurücksetzen holt den alten Inhalt', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'protokoll.log', 'kurz\n')
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    writeFileSync(join(projekt, 'protokoll.log'), GROSS)
    store.finish('run1', { green: true, task: 'x' })
    const info = (await store.get('run1'))!
    expect(Object.fromEntries(info.files.map((f) => [f.path, f.kind]))).toEqual({ 'protokoll.log': 'modified' })
    await store.undo('run1')
    expect(statSync(join(projekt, 'protokoll.log')).size).toBe(5)
  })

  it('ein Unterordner mit eigenem Repository: seine Dateien sind im Stand, sein .git bleibt unberührt', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'a.txt', 'A\n')
    schreib(projekt, 'geklont/lies.md', 'alt\n')
    execFileSync('git', ['init', '-q'], { cwd: join(projekt, 'geklont') })
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    writeFileSync(join(projekt, 'geklont/lies.md'), 'neu\n')
    store.finish('run1', { green: true, task: 'x' })
    const info = (await store.get('run1'))!
    expect(info.files.map((f) => f.path)).toEqual(['geklont/lies.md'])
    await store.undo('run1')
    expect(readFileSync(join(projekt, 'geklont/lies.md'), 'utf8')).toBe('alt\n')
    expect(existsSync(join(projekt, 'geklont/.git/HEAD'))).toBe(true)
  })

  it('ein Befehl löscht sehr viele Dateien: alle kommen zurück (die Pfade passen nicht in eine Befehlszeile)', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    // Windows: höchstens 32.767 Zeichen je Befehlszeile; Linux: rund 2 MB
    const anzahl = process.platform === 'win32' ? 400 : 12_000
    const win = process.platform === 'win32' // dort kurze Namen (Pfadlänge), die Grenze ist ohnehin viel kleiner
    const ordner = 'belege-' + 'o'.repeat(win ? 20 : 50)
    const name = (i: number): string => `${ordner}/beleg-${String(i).padStart(5, '0')}-${'n'.repeat(win ? 60 : 100)}.txt`
    mkdirSync(join(projekt, ordner))
    for (let i = 0; i < anzahl; i++) writeFileSync(join(projekt, name(i)), `Beleg ${i}\n`)
    schreib(projekt, 'bleibt.txt', 'bleibt\n')
    const store = neu(daten)
    // Auf einem sehr langsamen Rechner (GitHub, Windows) reißt der erste Stand die 8 Sekunden; der nächste Versuch macht dort weiter
    expect((await store.begin('run1', projekt)) || (await store.begin('run1', projekt))).toBe(true)
    rmSync(join(projekt, ordner), { recursive: true, force: true })
    store.finish('run1', { green: true, task: 'x' })
    const info = (await store.get('run1'))!
    expect(info.files.length).toBe(anzahl)
    expect(info.files.every((f) => f.kind === 'deleted' && !f.conflict)).toBe(true)
    await store.undo('run1')
    expect(readFileSync(join(projekt, name(0)), 'utf8')).toBe('Beleg 0\n')
    expect(readFileSync(join(projekt, name(anzahl - 1)), 'utf8')).toBe(`Beleg ${anzahl - 1}\n`)
  }, 120_000)

  it('legt der Auftrag mehr an, als ein Stand fassen darf: Gelöschtes und Überschriebenes kommt trotzdem zurück, Neues bleibt liegen und das steht da', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'brief.txt', 'alt\n')
    schreib(projekt, 'liste.txt', 'eins\n')
    const vor = (await beginOhneRepo(projekt, 'run1', daten)) as GitRunInfo
    expect(vor.before).toBeTruthy()
    rmSync(join(projekt, 'brief.txt'))
    writeFileSync(join(projekt, 'liste.txt'), 'kaputt\n')
    for (let i = 0; i < 30; i++) schreib(projekt, `entpackt/d${i}.txt`, 'x\n')
    const nach = await finishCheckpoint(vor, { runId: 'run1', green: true, task: 'x' }, { ...ABLAGE_GRENZEN, dateien: 10 })
    expect(nach.after).toBeTruthy()
    expect(nach.nurVorher).toBe(true)
    expect(Object.fromEntries(nach.files.map((f) => [f.path, f.kind]))).toEqual({ 'brief.txt': 'deleted', 'liste.txt': 'modified' })
    await undoCheckpoint(nach)
    expect(readFileSync(join(projekt, 'brief.txt'), 'utf8')).toBe('alt\n')
    expect(readFileSync(join(projekt, 'liste.txt'), 'utf8')).toBe('eins\n')
    expect(existsSync(join(projekt, 'entpackt/d0.txt'))).toBe(true)
    // das Fenster „Änderungen“ sagt es (nicht der Chat)
    expect(renderToStaticMarkup(createElement(GitSection, { runId: 'run1', git: nach, active: false }))).toContain('bleiben beim Zurücksetzen liegen')
    expect(renderToStaticMarkup(createElement(GitSection, { runId: 'run1', git: { ...nach, nurVorher: undefined }, active: false }))).not.toContain('bleiben beim Zurücksetzen liegen')
  })

  it('reicht die Zeit beim ersten Merken nicht, bleibt der Fortschritt: der nächste Versuch liest nicht alles neu', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    for (let i = 0; i < 2500; i++) schreib(projekt, `d/${i}.txt`, `${i}\n`)
    const ablage = join(daten, 'ablage')
    mkdirSync(ablage, { recursive: true })
    const { GIT_WORK_TREE: _ohne, ...env } = ablageEnv(ablage, projekt)
    expect((await git(ablage, ['init', '-q'], { env })).code).toBe(0)
    const echt: AblageLauf = (args, opts = {}) => git(projekt, args, { ...opts, env: { ...ablageEnv(ablage, projekt), ...(opts.env ?? {}) } })
    let aufrufe = 0
    // wie ein Zeitlimit: der zweite Aufruf, der Dateien liest, wird abgebrochen
    const abgebrochen: AblageLauf = (args, opts) => (args.includes('--add') && ++aufrufe > 1 ? Promise.resolve({ code: -1, stdout: '', stderr: '' }) : echt(args, opts))
    expect('kein' in (await ablageBaum(abgebrochen, projekt, Date.now() + 60_000))).toBe(true)
    const drin = (await echt(['ls-files', '-z'])).stdout.split('\0').filter(Boolean).length
    expect(drin).toBeGreaterThan(0)
    expect(drin).toBeLessThan(2500)
    expect('baum' in (await ablageBaum(echt, projekt, Date.now() + 60_000))).toBe(true)
  }, 60_000)
})
