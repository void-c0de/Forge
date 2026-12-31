// Welle 91: Rückweg auch ohne git-Repository. Der Stand eines Ordners ohne eigenes Repository liegt in einer Ablage im
// Forge-Datenordner (hier: ein Temp-Ordner), nie im Projekt. Nur erfundene Testdaten, kein Netz, kein Modell.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, parse } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import { ablagenAufraeumen, ortErlaubt, sammle } from '../src/core/git/ablage'
import { git } from '../src/core/git/checkpoint'
import { ABLAGE_ORDNER, GIT_KEEP_REFS, GIT_REF_PREFIX, type GitRunInfo } from '../src/core/types'
import { GitSection, ausgelassenText, ohneStandText } from '../src/renderer/src/components/ChangesPanel'
import { toolItems } from '../src/main/doctor'

let hatGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hatGit = false }

const alle: string[] = []
const temp = (name: string): string => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `forge-w91-${name}-`)))
  alle.push(d)
  return d
}
afterAll(() => { for (const d of alle) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ } } })

const schreib = (dir: string, rel: string, inhalt: string | Buffer): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), inhalt)
}
/** Alles im Ordner (rekursiv), für „im Projekt ist nichts dazugekommen“. */
const liste = (dir: string, rel = ''): string[] => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() && !e.isSymbolicLink() ? liste(dir, join(rel, e.name)) : [join(rel, e.name).replace(/\\/g, '/')])).sort()
const neu = (daten: string): GitCheckpointStore => new GitCheckpointStore(() => join(daten, 'git-checkpoints'), () => false, undefined, () => daten)
const MISCH = Buffer.from('erste\r\nzweite\ndritte\r\n') // gemischte Zeilenenden: müssen Byte für Byte zurückkommen
const jetzt = (ms: number): number => Date.now() + ms

describe.runIf(hatGit)('Welle 91: Ordner ohne eigenes Repository – was ein Befehl löscht oder überschreibt, kommt zurück', () => {
  it('gelöscht, überschrieben, neu angelegt: Zurücksetzen stellt den Stand vor dem Auftrag her; im Projekt entsteht kein .git', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'brief.txt', 'Sehr geehrte Frau Beispiel,\n')
    schreib(projekt, 'zahlen.csv', 'a;b\n1;2\n')
    schreib(projekt, 'unter/notiz.md', '# Notiz\n')
    schreib(projekt, 'misch.txt', MISCH)
    schreib(projekt, '.gitattributes', '* text=auto eol=crlf\n') // aus einem entpackten ZIP: darf nichts umwandeln
    const vorher = liste(projekt)
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    expect(liste(projekt)).toEqual(vorher)
    expect(existsSync(join(projekt, '.git'))).toBe(false)

    // ein Befehl (Aufräum-Skript) löscht, überschreibt und legt an - an Forges Schreib-Werkzeugen vorbei
    rmSync(join(projekt, 'brief.txt'))
    rmSync(join(projekt, 'misch.txt'))
    writeFileSync(join(projekt, 'zahlen.csv'), 'kaputt\n')
    schreib(projekt, 'unter/neu.log', 'von einem Befehl angelegt\n')
    store.finish('run1', { green: true, task: 'Räum auf' })
    const info = (await store.get('run1'))!
    expect(info.ablage?.startsWith(join(daten, ABLAGE_ORDNER))).toBe(true)
    expect(info.suggestion).toBeUndefined() // kein Commit-Vorschlag: es gibt kein Repository
    expect(Object.fromEntries(info.files.map((f) => [f.path, f.kind]))).toEqual({ 'brief.txt': 'deleted', 'misch.txt': 'deleted', 'zahlen.csv': 'modified', 'unter/neu.log': 'created' })

    const danach = await store.undo('run1')
    expect(danach.undone).toBe(true)
    expect(readFileSync(join(projekt, 'brief.txt'), 'utf8')).toBe('Sehr geehrte Frau Beispiel,\n')
    expect(readFileSync(join(projekt, 'zahlen.csv'), 'utf8')).toBe('a;b\n1;2\n')
    expect(readFileSync(join(projekt, 'misch.txt')).equals(MISCH)).toBe(true)
    expect(existsSync(join(projekt, 'unter/neu.log'))).toBe(false)
    expect(liste(projekt)).toEqual(vorher)
    await expect(store.commit('run1', 'x')).rejects.toThrow(/kein eigenes git-Repository|zurückgesetzt/)
  })

  it('was der Benutzer nach dem Auftrag selbst geändert hat, bleibt beim Zurücksetzen unberührt', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'a.txt', 'A alt\n')
    schreib(projekt, 'b.txt', 'B alt\n')
    schreib(projekt, 'c.txt', 'C alt\n')
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    writeFileSync(join(projekt, 'a.txt'), 'A vom Befehl\n')
    rmSync(join(projekt, 'b.txt'))
    writeFileSync(join(projekt, 'c.txt'), 'C vom Befehl\n')
    schreib(projekt, 'd.txt', 'D vom Befehl\n')
    schreib(projekt, 'e.txt', 'E vom Befehl\n')
    store.finish('run1', { green: false, task: '' })
    await store.get('run1')
    // danach arbeitet der Benutzer selbst weiter
    writeFileSync(join(projekt, 'a.txt'), 'A vom Benutzer\n')
    writeFileSync(join(projekt, 'b.txt'), 'B vom Benutzer neu angelegt\n')
    writeFileSync(join(projekt, 'd.txt'), 'D vom Benutzer ergänzt\n')
    const sicht = (await store.get('run1'))!
    expect(sicht.files.filter((f) => f.conflict).map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt', 'd.txt'])
    await store.undo('run1')
    expect(readFileSync(join(projekt, 'a.txt'), 'utf8')).toBe('A vom Benutzer\n')
    expect(readFileSync(join(projekt, 'b.txt'), 'utf8')).toBe('B vom Benutzer neu angelegt\n')
    expect(readFileSync(join(projekt, 'd.txt'), 'utf8')).toBe('D vom Benutzer ergänzt\n')
    expect(readFileSync(join(projekt, 'c.txt'), 'utf8')).toBe('C alt\n') // unberührt seit dem Auftrag: zurück
    expect(existsSync(join(projekt, 'e.txt'))).toBe(false) // vom Befehl angelegt, seither unberührt: weg
  })

  it('nach einem Absturz (Stand danach fehlt) schließt der nächste Start den Stand ab, Zurücksetzen geht', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'a.txt', 'alt\n')
    expect(await neu(daten).begin('run1', projekt)).toBe(true)
    rmSync(join(projekt, 'a.txt'))
    const store = neu(daten) // Forge startet neu
    expect(await store.startup()).toEqual(['run1'])
    await store.undo('run1')
    expect(readFileSync(join(projekt, 'a.txt'), 'utf8')).toBe('alt\n')
  })

  it('ein Projekt MIT eigenem Repository behält den bisherigen Weg (keine Ablage im Datenordner)', async () => {
    const daten = temp('daten')
    const projekt = temp('repo')
    execFileSync('git', ['init', '-q'], { cwd: projekt })
    schreib(projekt, 'a.txt', 'alt\n')
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    store.finish('run1', { green: false, task: '' })
    const info = (await store.get('run1'))!
    expect(info.ablage).toBeUndefined()
    expect(existsSync(join(daten, ABLAGE_ORDNER))).toBe(false)
    expect(store.ohne('run1')).toBeUndefined()
  })

  it('übliche Abhängigkeits- und Bauordner und zu große Dateien bleiben draußen und stehen im Stand als ausgelassen', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'package.json', '{}\n')
    schreib(projekt, 'src/a.js', '1\n')
    schreib(projekt, 'node_modules/x/index.js', '2\n')
    schreib(projekt, '.venv/pyvenv.cfg', 'x\n')
    schreib(projekt, 'dist/a.js', '3\n') // Bauordner neben package.json
    schreib(projekt, 'texte/build/kapitel.txt', 'eigener Ordner namens build, ohne Projektdatei daneben\n')
    schreib(projekt, 'teil/.git/HEAD', 'ref: refs/heads/main\n') // Verwaltungsordner eines eingebetteten Repositorys
    schreib(projekt, 'teil/b.txt', 'b\n')
    const s = await sammle(projekt, jetzt(5000))
    if ('kein' in s) throw new Error(s.kein)
    expect(s.dateien.sort()).toEqual(['package.json', 'src/a.js', 'teil/b.txt', 'texte/build/kapitel.txt'])
    expect(s.ausgelassen.filter((x) => x.art === 'ordner').map((x) => x.pfad).sort()).toEqual(['.venv', 'dist', 'node_modules', 'teil/.git'])
    // einzelne große Datei: ausgelassen, der Rest ist gesichert
    schreib(projekt, 'film.bin', Buffer.alloc(5000))
    const g = await sammle(projekt, jetzt(5000), { dateien: 100, bytes: 100_000, dateiBytes: 1000 })
    if ('kein' in g) throw new Error(g.kein)
    expect(g.dateien).not.toContain('film.bin')
    expect(g.ausgelassen).toContainEqual({ art: 'gross', pfad: 'film.bin' })
    // ganzer Ablauf: ausgelassen steht im Stand, und was draußen blieb, fasst Zurücksetzen nicht an
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    rmSync(join(projekt, 'node_modules'), { recursive: true })
    rmSync(join(projekt, 'src/a.js'))
    store.finish('run1', { green: false, task: '' })
    const info = (await store.get('run1'))!
    expect(info.files.map((f) => f.path)).toEqual(['src/a.js'])
    expect(info.ausgelassen?.map((x) => x.pfad)).toContain('node_modules')
    expect(ausgelassenText(info)).toMatch(/Nicht im gemerkten Stand.*Ordner: .*node_modules/)
  })

  it('harte Grenzen: zu viele Dateien, zu viele Bytes, zu wenig Zeit – dann gibt es keinen Stand, mit Grund', async () => {
    const projekt = temp('projekt')
    for (let i = 0; i < 12; i++) schreib(projekt, `d${i}.txt`, 'x'.repeat(100))
    expect(await sammle(projekt, jetzt(5000), { dateien: 10, bytes: 1e9, dateiBytes: 1e9 })).toEqual({ kein: 'zu-viele' })
    expect(await sammle(projekt, jetzt(5000), { dateien: 1000, bytes: 500, dateiBytes: 1e9 })).toEqual({ kein: 'zu-gross' })
    expect(await sammle(projekt, jetzt(-1), { dateien: 1000, bytes: 1e9, dateiBytes: 1e9 })).toEqual({ kein: 'zu-langsam' })
  })

  it('Verknüpfungen nach außen werden nicht verfolgt und nicht gesichert', async () => {
    const projekt = temp('projekt')
    const aussen = temp('aussen')
    schreib(aussen, 'geheim.txt', 'liegt außerhalb\n')
    schreib(projekt, 'a.txt', 'a\n')
    try {
      symlinkSync(aussen, join(projekt, 'zeiger'), 'junction') // Windows: Junction (ohne Sonderrechte), sonst symbolischer Link
    } catch { return } // Dateisystem ohne Verknüpfungen
    const s = await sammle(projekt, jetzt(5000))
    if ('kein' in s) throw new Error(s.kein)
    expect(s.dateien).toEqual(['a.txt'])
    expect(s.ausgelassen).toEqual([{ art: 'link', pfad: 'zeiger' }])
    const daten = temp('daten')
    const store = neu(daten)
    expect(await store.begin('run1', projekt)).toBe(true)
    const r = await git(projekt, ['ls-tree', '-r', '--name-only', GIT_REF_PREFIX + 'run1'], { env: { GIT_DIR: (await store.get('run1'))!.ablage! } })
    expect(r.stdout.trim().split('\n')).toEqual(['a.txt'])
  })

  it('nie Laufwerkswurzel, Benutzerordner oder der Forge-Datenordner selbst', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    const heim = realpathSync.native(homedir())
    expect(ortErlaubt(projekt, daten)).toBe(true)
    expect(ortErlaubt(parse(projekt).root, daten)).toBe(false)
    expect(ortErlaubt(heim, daten)).toBe(false)
    if (dirname(heim) !== heim) expect(ortErlaubt(dirname(heim), daten)).toBe(false)
    expect(ortErlaubt(daten, daten)).toBe(false)
    mkdirSync(join(daten, 'sessions'))
    expect(ortErlaubt(join(daten, 'sessions'), daten)).toBe(false)
    expect(ortErlaubt(projekt, join(projekt, 'forge-daten'))).toBe(false) // Datenordner läge im Projekt
    const store = neu(daten)
    expect(await store.begin('run1', join(daten, 'sessions'))).toBe(false)
    expect(store.ohne('run1')).toBe('ort')
    expect(existsSync(join(daten, ABLAGE_ORDNER))).toBe(false)
  })

  it(`je Ordner bleiben höchstens die Stände der letzten ${GIT_KEEP_REFS} Aufträge`, async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'a.txt', '0\n')
    const store = neu(daten)
    for (let i = 1; i <= GIT_KEEP_REFS + 2; i++) {
      writeFileSync(join(projekt, 'a.txt'), `${i}\n`)
      expect(await store.begin(`run${i}`, projekt)).toBe(true)
    }
    const ablage = (await store.get('run1'))!.ablage!
    const refs = await git(projekt, ['for-each-ref', '--format=%(refname)', GIT_REF_PREFIX], { env: { GIT_DIR: ablage } })
    const namen = refs.stdout.trim().split('\n')
    expect(namen.length).toBe(GIT_KEEP_REFS)
    expect(namen).toContain(`${GIT_REF_PREFIX}run${GIT_KEEP_REFS + 2}`)
  }, 120_000)
})

describe('Welle 91: Ablagen aufräumen, fehlendes git, Anzeige', () => {
  it('beim Start: lange unbenutzte Ablagen und alles über der Höchstzahl werden entfernt, Fremdes bleibt', async () => {
    const daten = temp('daten')
    const basis = join(daten, ABLAGE_ORDNER)
    const kennung = (i: number): string => i.toString(16).padStart(20, '0')
    const tag = 86_400_000
    const lege = (name: string, alterTage: number): void => {
      schreib(basis, `${name}/forge-ordner.json`, '{}')
      const t = new Date(Date.now() - alterTage * tag)
      utimesSync(join(basis, name, 'forge-ordner.json'), t, t)
    }
    for (let i = 0; i < 22; i++) lege(kennung(i), i * 0.5) // 22 frische: die zwei ältesten sind über der Höchstzahl
    lege(kennung(100), 45) // zu lange unbenutzt
    schreib(basis, 'eigener-ordner/datei.txt', 'gehört nicht Forge') // kein Forge-Name: nie anfassen
    const weg = await ablagenAufraeumen(daten)
    expect(weg.sort()).toEqual([kennung(20), kennung(21), kennung(100)].sort())
    expect(existsSync(join(basis, kennung(0)))).toBe(true)
    expect(existsSync(join(basis, kennung(100)))).toBe(false)
    expect(existsSync(join(basis, 'eigener-ordner/datei.txt'))).toBe(true)
  })

  it('fehlt git ganz: kein Stand, der Grund steht für das Fenster „Änderungen“ bereit; der Doktor sagt es in seiner git-Zeile', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    schreib(projekt, 'a.txt', 'a\n')
    const store = neu(daten)
    const schluessel = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
    const pfad = process.env[schluessel]
    process.env[schluessel] = ''
    try {
      expect(await store.begin('run1', projekt)).toBe(false)
    } finally {
      process.env[schluessel] = pfad
    }
    expect(store.ohne('run1')).toBe('git-fehlt')
    expect(await store.get('run1')).toBeUndefined()
    expect(ohneStandText('git-fehlt')).toMatch(/fehlt das Programm git.*kann Forge nicht zurückholen/)
    for (const g of ['ort', 'zu-viele', 'zu-gross', 'zu-langsam', 'fehler'] as const) expect(ohneStandText(g)).toContain('kann Forge nicht zurückholen')
    for (const platform of ['win32', 'linux'] as const) {
      const items = await toolItems({ platform, probe: async () => ({ found: false }) })
      expect(items.find((x) => x.id === 'git')?.fix ?? '').toContain('lässt sich dann nicht zurückholen')
    }
  })

  it('Fenster „Änderungen“: Ordner ohne eigenes git – Zurücksetzen ohne das Wort Commit, ausgelassene Dateien stehen da', () => {
    const info: GitRunInfo = {
      root: '/erfunden/projekt', branch: null, head: null, before: 'a'.repeat(40), after: 'b'.repeat(40), ablage: '/erfunden/daten/schnappschuesse/x',
      files: [{ path: 'brief.txt', kind: 'deleted' }],
      ausgelassen: [{ art: 'ordner', pfad: 'node_modules' }, { art: 'gross', pfad: 'film.mp4' }, { art: 'link', pfad: 'zeiger' }], ausgelassenMehr: 2
    }
    const html = renderToStaticMarkup(createElement(GitSection, { runId: 'run1', git: info, active: false }))
    expect(html).toContain('Auf den Stand vor dem Auftrag zurücksetzen')
    expect(html).toContain('kein eigenes git')
    expect(html).not.toContain('Commit')
    expect(html).toContain('brief.txt')
    expect(html).toContain('Ordner: node_modules · Dateien über 10 MB: film.mp4 · Verknüpfungen: zeiger · und 2 weitere')
    // mit eigenem Repository bleibt der Abschnitt, wie er war
    const { ablage: _a, ausgelassen: _b, ausgelassenMehr: _c, ...repo } = info
    expect(renderToStaticMarkup(createElement(GitSection, { runId: 'run1', git: repo, active: false }))).toContain('Über git zurücksetzen')
  })
})
