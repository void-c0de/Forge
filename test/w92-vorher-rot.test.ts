// Welle 92 (Fahrplan Schritt 25): Tests, die schon VOR dem Auftrag rot waren, zählen nicht gegen den Auftrag.
// Nur erfundene Testdaten, kein Netz, kein Modell (Mock-Server). Der „Prüfbefehl“ ist ein kleines node-Skript, das je Datei
// in t/ einen Test meldet (Ausgabe wie vitest) und jeden Lauf in einer Datei AUSSERHALB des Projekts zählt.
import { describe, it, expect, afterAll, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX } from '@core/index'
import { beginCheckpoint, beginOhneRepo, finishCheckpoint } from '../src/core/git/checkpoint'
import { VorherRot, rotBild, nurVorherRot, VORHER_ROT_VERMERK } from '../src/core/verify/vorher-rot'
import type { ChatMessage, GitRunInfo, RunEvent, RunOptions } from '@core/types'

let hatGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hatGit = false }

const alle: string[] = []
const temp = (name: string): string => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `forge-w92-${name}-`)))
  alle.push(d)
  return d
}
afterAll(() => { for (const d of alle) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ } } })

const schreib = (dir: string, rel: string, inhalt: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), inhalt)
}

/** Der erfundene Prüfbefehl: t/<name>.txt mit „ok“ = grün, sonst steht dort der Fehlertext. Mit der Datei „braucht-env“ verlangt er eine (ignorierte) .env. */
const PRUEFE = `const fs = require('fs')
fs.appendFileSync(process.argv[2], process.cwd() + '\\n')
if (fs.existsSync('braucht-env') && !fs.existsSync('.env')) {
  const art = fs.readFileSync('braucht-env', 'utf8').trim()
  if (art === 'stumm') { console.error('Error: Umgebung fehlt (.env)'); process.exit(1) }
  const n = fs.readdirSync('t').length
  for (const f of fs.readdirSync('t').sort()) console.log(' FAIL  t/' + f + ' > ' + f.replace('.txt', '') + '\\nError: Umgebung fehlt (.env)\\n')
  console.log(' Test Files  1 failed (1)\\n      Tests  ' + n + ' failed (' + n + ')')
  process.exit(1)
}
if (fs.existsSync('kaputt.js')) { console.log(' FAIL  kaputt.js [ kaputt.js ]\\nSyntaxError: Unexpected token\\n') }
let rot = 0, gruen = 0
for (const f of fs.readdirSync('t').sort()) {
  const text = fs.readFileSync('t/' + f, 'utf8').trim()
  if (text === 'ok') { gruen++; continue }
  rot++
  console.log(' FAIL  t/' + f + ' > ' + f.replace('.txt', '') + '\\nAssertionError: ' + text + '\\n at ' + process.cwd().replace(/\\\\/g, '/') + '/t/' + f + ':1:1\\n')
}
const kaputt = fs.existsSync('kaputt.js')
console.log(' Test Files  ' + (rot || kaputt ? '1 failed' : '1 passed') + ' (1)')
console.log('      Tests  ' + (rot ? rot + ' failed' + (gruen ? ' | ' : '') : '') + (gruen ? gruen + ' passed' : '') + ' (' + (rot + gruen) + ')')
process.exit(rot || kaputt ? 1 : 0)
`

interface Projekt { cwd: string; zaehler: string; befehl: string; kopien: string; staende: Map<string, GitRunInfo>; vorher: VorherRot; daten: string }

/** Projekt mit fünf Tests; rote = Name -> Fehlertext. git = eigenes Repository (sonst liegt der Stand in der Ablage im Datenordner). */
function projekt(rote: Record<string, string>, o: { git?: boolean; env?: 'laut' | 'stumm' } = {}): Projekt {
  const cwd = temp('projekt')
  const aussen = temp('aussen')
  const zaehler = join(aussen, 'laeufe.txt').replace(/\\/g, '/')
  writeFileSync(zaehler, '')
  schreib(cwd, 'pruefe.js', PRUEFE)
  for (const n of ['a', 'b', 'c', 'd', 'e']) schreib(cwd, `t/${n}.txt`, rote[n] ?? 'ok')
  schreib(cwd, '.gitignore', '.env\n')
  if (o.env) { schreib(cwd, 'braucht-env', o.env); schreib(cwd, '.env', 'GEHEIM=erfunden\n') }
  if (o.git !== false) {
    const g = (...a: string[]): void => { execFileSync('git', a, { cwd, stdio: 'ignore' }) }
    g('init', '-q'); g('config', 'user.email', 'test@example.invalid'); g('config', 'user.name', 'Test'); g('config', 'core.autocrlf', 'false')
    g('add', '-A'); g('commit', '-q', '-m', 'Ausgang')
  }
  const kopien = join(aussen, 'kopien')
  mkdirSync(kopien)
  const staende = new Map<string, GitRunInfo>()
  return { cwd, zaehler, befehl: `node pruefe.js "${zaehler}"`, kopien, staende, vorher: new VorherRot(async (id) => staende.get(id), kopien), daten: join(aussen, 'daten') }
}
/** Wo der Prüfbefehl lief: 'projekt' oder 'kopie', in dieser Reihenfolge. */
const laeufe = (p: Projekt): string[] => readFileSync(p.zaehler, 'utf8').split('\n').filter(Boolean).map((z) => { try { return realpathSync.native(z) === p.cwd ? 'projekt' : 'kopie' } catch { return 'kopie' } }) // die Kopie gibt es danach nicht mehr

let srv: MockServer
let n = 0
afterEach(async () => { await srv?.close() })

/** Ein Auftrag wie im Programm: Stand vor dem Auftrag merken, Auftrag, Stand danach. */
async function auftrag(p: Projekt, script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const runId = `w92-${++n}`
  let info = (await beginCheckpoint(p.cwd, runId)) ?? (await beginOhneRepo(p.cwd, runId, p.daten))
  if (!info || 'kein' in info) throw new Error('kein Stand vor dem Auftrag')
  p.staende.set(runId, info)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId, sessionId: 's1', cwd: p.cwd, mode: 'auto', messages: [], userInput: 'Aufgabe.', maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: p.befehl, vorherRot: p.vorher.fuer(runId, p.cwd),
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  info = await finishCheckpoint(info, { runId, green: true, task: 'Aufgabe.' })
  p.staende.set(runId, info)
  return events
}
const ende = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const texte = (ev: RunEvent[], rolle: string): string[] => ev.filter((e) => e.type === 'message' && e.message.role === rolle).map((e) => (e as { message: ChatMessage }).message.content)
const ablehnungen = (ev: RunEvent[]): string[] => [...texte(ev, 'user'), ...texte(ev, 'tool')].filter((c) => c.includes(HARNESS_REJECT_PREFIX))
const neueDatei: MockTurn = { toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'neu\n' } }] }
const FERTIG: MockTurn = { content: '## Fertig' }

describe.runIf(hatGit)('Welle 92: schon vorher rote Tests zählen nicht gegen den Auftrag', () => {
  it('zwei Tests waren schon rot: der Auftrag endet erfolgreich, sagt es ehrlich, ändert keine fremde Testdatei und räumt die Kopie weg', async () => {
    const p = projekt({ a: 'expected 3 to be 4', b: 'kaputt seit Jahren' })
    const ev = await auftrag(p, [neueDatei, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(ablehnungen(ev)).toHaveLength(0)
    expect(srv.requests).toHaveLength(2) // kein zusätzlicher Modellaufruf
    expect(laeufe(p)).toEqual(['projekt', 'kopie']) // genau ein Lauf im Stand vor dem Auftrag
    const vermerk = texte(ev, 'assistant').find((c) => c.startsWith(VORHER_ROT_VERMERK))
    expect(vermerk).toContain('2 Tests')
    expect(vermerk).toContain('t/a.txt > a')
    expect(readFileSync(join(p.cwd, 't/a.txt'), 'utf8')).toBe('expected 3 to be 4')
    expect(readFileSync(join(p.cwd, 't/b.txt'), 'utf8')).toBe('kaputt seit Jahren')
    expect(readdirSync(p.kopien)).toEqual([]) // Wegwerf-Kopie ist weg
    expect(existsSync(join(p.cwd, '.forge'))).toBe(false) // im Projekt entsteht nichts
  })

  it('bricht der Auftrag einen dritten Test, bleibt es rot – und Forge prüft den Stand vorher nur einmal', async () => {
    const p = projekt({ a: 'expected 3 to be 4', b: 'kaputt seit Jahren' })
    const ev = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 't/c.txt', content: 'neu kaputt' } }] }, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false, reason: 'verify_red' })
    expect(ablehnungen(ev)).toHaveLength(3)
    expect(ablehnungen(ev)[0]).toContain('Schon vor diesem Auftrag rot')
    expect(ablehnungen(ev)[0]).toContain('t/a.txt > a')
    expect(laeufe(p)).toEqual(['projekt', 'kopie'])
  })

  it('derselbe Test, aber ein anderer Fehler als vorher: bleibt rot', async () => {
    const p = projekt({ a: 'expected 3 to be 4' })
    const ev = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 't/a.txt', content: 'expected 3 to be 5' } }] }, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })

  it('ein Fehler ohne Testnamen kommt dazu (Datei lässt sich nicht laden): bleibt rot', async () => {
    const p = projekt({ a: 'expected 3 to be 4' })
    const ev = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 'kaputt.js', content: '(' } }] }, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })

  it('grünes Projekt: kein einziger zusätzlicher Prüflauf', async () => {
    const p = projekt({})
    const ev = await auftrag(p, [neueDatei, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(laeufe(p)).toEqual(['projekt'])
    expect(texte(ev, 'assistant').some((c) => c.startsWith(VORHER_ROT_VERMERK))).toBe(false)
  })

  it('grünes Projekt, der Auftrag macht etwas kaputt und behebt es: rot bleibt rot, ein Lauf im Stand vorher, dann grün ohne Vermerk', async () => {
    const p = projekt({})
    const ev = await auftrag(p, [
      { toolCalls: [{ name: 'write_file', arguments: { path: 't/c.txt', content: 'neu kaputt' } }] }, FERTIG,
      { toolCalls: [{ name: 'write_file', arguments: { path: 't/c.txt', content: 'ok' } }] }, FERTIG
    ])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(ablehnungen(ev)).toHaveLength(1)
    expect(ablehnungen(ev)[0]).not.toContain('Schon vor diesem Auftrag rot')
    expect(laeufe(p)).toEqual(['projekt', 'kopie', 'projekt'])
  })

  it('fehlt der Kopie eine ignorierte Datei (.env) und dort ist alles rot: heutiges Verhalten, rot bleibt rot', async () => {
    const p = projekt({ a: 'expected 3 to be 4' }, { env: 'laut' })
    const ev = await auftrag(p, [neueDatei, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expect(laeufe(p)).toEqual(['projekt', 'kopie'])
  })

  it('nennt die Kopie keine Tests beim Namen (.env fehlt, Befehl bricht sofort ab): heutiges Verhalten', async () => {
    const p = projekt({ a: 'expected 3 to be 4' }, { env: 'stumm' })
    const ev = await auftrag(p, [neueDatei, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })

  it('Gratis-Fall: beginnt der Auftrag auf dem Baum, auf dem der letzte endete, braucht es keinen Lauf in einer Kopie', async () => {
    const p = projekt({ a: 'expected 3 to be 4', b: 'kaputt seit Jahren' })
    await auftrag(p, [neueDatei, FERTIG]) // endet „nur vorher rot“ - der Stand ist jetzt bekannt
    writeFileSync(p.zaehler, '')
    const ev = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 'noch.txt', content: 'x\n' } }] }, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(laeufe(p)).toEqual(['projekt'])
  })

  it('Gratis-Fall gilt nicht, wenn zwischen den Aufträgen etwas geändert wurde: dann prüft Forge den neuen Stand in einer Kopie', async () => {
    const p = projekt({ a: 'expected 3 to be 4' })
    await auftrag(p, [neueDatei, FERTIG])
    schreib(p.cwd, 't/b.txt', 'von Hand kaputt') // der Benutzer ändert zwischen den Aufträgen
    writeFileSync(p.zaehler, '')
    const ev = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 'noch.txt', content: 'x\n' } }] }, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(laeufe(p)).toEqual(['projekt', 'kopie'])
  })

  it('macht ein Auftrag einen Test rot und endet so, zählt dieser Test im nächsten Auftrag NICHT als „schon vorher rot“', async () => {
    const p = projekt({ a: 'expected 3 to be 4' })
    const eins = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 't/c.txt', content: 'neu kaputt' } }] }, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(eins)).toMatchObject({ status: 'incomplete' })
    writeFileSync(p.zaehler, '')
    const zwei = await auftrag(p, [neueDatei, FERTIG, FERTIG, FERTIG, FERTIG])
    expect(ende(zwei)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expect(laeufe(p)).toEqual(['projekt']) // auch kein Lauf in einer Kopie: der Ausgangsstand gilt hier als unbekannt
  })

  it('Ordner ohne eigenes Repository: geht genauso (Stand aus der Ablage im Datenordner)', async () => {
    const p = projekt({ a: 'expected 3 to be 4', b: 'kaputt seit Jahren' }, { git: false })
    const ev = await auftrag(p, [neueDatei, FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(laeufe(p)).toEqual(['projekt', 'kopie'])
    expect(readdirSync(p.kopien)).toEqual([])
  })

  it('ohne automatisches Prüfen am Ende: das eigene rote verify des Modells zählt genauso', async () => {
    const p = projekt({ a: 'expected 3 to be 4', b: 'kaputt seit Jahren' })
    const ev = await auftrag(p, [neueDatei, { toolCalls: [{ name: 'verify', arguments: {} }] }, FERTIG], { autoVerify: false })
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(ablehnungen(ev)).toHaveLength(0)
    expect(laeufe(p)).toEqual(['projekt', 'kopie'])
    expect(texte(ev, 'assistant').filter((c) => c.startsWith(VORHER_ROT_VERMERK))).toHaveLength(1)
  })

  it('echtes Testprogramm (vitest) mit eingehängtem node_modules: zwei alte rote Tests zählen nicht, node_modules bleibt heil', async () => {
    const cwd = temp('echt')
    const aussen = temp('echt-aussen')
    const module = join(process.cwd(), 'node_modules')
    symlinkSync(module, join(cwd, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    schreib(cwd, '.gitignore', 'node_modules\n')
    schreib(cwd, 'package.json', '{ "name": "erfunden", "private": true, "type": "module" }\n')
    schreib(cwd, 'test/alt.test.js', "import { it, expect } from 'vitest'\nit('summe', () => { expect(1 + 2).toBe(4) })\nit('alt', () => { throw new Error('kaputt') })\nit('gut', () => {})\nit('gut2', () => {})\n")
    schreib(cwd, 'test/gut.test.js', "import { it } from 'vitest'\nit('eins', () => {})\nit('zwei', () => {})\n")
    const g = (...a: string[]): void => { execFileSync('git', a, { cwd, stdio: 'ignore' }) }
    g('init', '-q'); g('config', 'user.email', 'test@example.invalid'); g('config', 'user.name', 'Test'); g('add', '-A'); g('commit', '-q', '-m', 'Ausgang')
    const kopien = join(aussen, 'kopien')
    mkdirSync(kopien)
    const staende = new Map<string, GitRunInfo>()
    const p: Projekt = { cwd, zaehler: '', befehl: 'npx vitest run', kopien, staende, vorher: new VorherRot(async (id) => staende.get(id), kopien), daten: join(aussen, 'daten') }
    const ev = await auftrag(p, [{ toolCalls: [{ name: 'write_file', arguments: { path: 'test/neu.test.js', content: "import { it } from 'vitest'\nit('neu', () => {})\n" } }] }, FERTIG], { commandTimeoutSec: 120 })
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(texte(ev, 'assistant').find((c) => c.startsWith(VORHER_ROT_VERMERK))).toContain('test/alt.test.js > summe')
    expect(readdirSync(kopien)).toEqual([])
    expect(existsSync(join(module, 'vitest', 'package.json'))).toBe(true) // die Verknüpfung wurde gelöst, nicht geleert
  }, 120_000)

  it('ohne die Quelle (z. B. Plan-Modus, Arbeit in einer Kopie): alles wie bisher', async () => {
    const p = projekt({ a: 'expected 3 to be 4' })
    const ev = await auftrag(p, [neueDatei, FERTIG, FERTIG, FERTIG, FERTIG], { vorherRot: undefined })
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expect(laeufe(p)).toEqual(['projekt'])
  })
})

// ---- 20 erfundene Fälle ohne Prozess: kein falsches Grün ----
const kopf = 'VERIFY ROT (exit 1)\nexit 1 in 120ms\n'
const fail = (name: string, grund: string): string => ` FAIL  test/x.test.ts > ${name}\n${grund}\n ❯ test/x.test.ts:7:3\n`
const summe = (rot: number, gruen: number): string => ` Test Files  1 failed (1)\n      Tests  ${rot ? `${rot} failed | ` : ''}${gruen} passed (${rot + gruen})\n   Duration  154ms\n`
const A = fail('summe', 'AssertionError: expected 3 to be 4')
const B = fail('alt', 'Error: kaputt')
const C = fail('neu', 'TypeError: x is not a function')
const VORHER = A + B + summe(2, 6)

describe('Welle 92: Vergleich mit dem Stand vor dem Auftrag – kein falsches Grün', () => {
  const urteil = (vorher: string, jetzt: string, vorherGruen = false): boolean => {
    const v = rotBild(vorher, vorherGruen)
    const j = rotBild(kopf + jetzt, false)
    return nurVorherRot(v, j).nurVorher
  }
  it('gleiche zwei Tests, gleiche Fehlerzeilen: zählt nicht gegen den Auftrag (auch mit neuen grünen Tests und anderen Zeiten)', () => {
    expect(urteil(VORHER, A + B + summe(2, 6))).toBe(true)
    expect(urteil(VORHER, A + B + summe(2, 9).replace('154ms', '2.31s'))).toBe(true)
    expect(urteil(VORHER, B + summe(1, 7))).toBe(true) // einer davon ist jetzt sogar grün
    expect(urteil(VORHER, A.replace(':7:3', ':19:3') + B + summe(2, 6))).toBe(true) // Zeilennummer verschoben
  })
  const faelle: [string, string, string, boolean?][] = [
    ['ein dritter Test ist rot', VORHER, A + B + C + summe(3, 5)],
    ['anderer Fehler im selben Test', VORHER, fail('summe', 'AssertionError: expected 3 to be 5') + B + summe(2, 6)],
    ['anderer Test mit gleichem Fehler', VORHER, fail('summe2', 'AssertionError: expected 3 to be 4') + B + summe(2, 6)],
    ['Datei lässt sich nicht laden (ohne Testnamen)', VORHER, ' FAIL  test/y.test.ts [ test/y.test.ts ]\nError: Cannot find module\n' + A + B + summe(2, 6)],
    ['derselbe Fehler ein zweites Mal ohne Namen', VORHER, A + B + 'Error: kaputt\n' + summe(2, 6)],
    ['Zusammenfassung nennt mehr rote Tests als beim Namen stehen', VORHER, A + B + summe(3, 5)],
    ['ein grüner Test ist verschwunden', VORHER, A + B + summe(2, 5)],
    ['keine Zusammenfassung mehr (Abbruch mittendrin)', VORHER, A + B],
    ['gar keine Tests beim Namen (Übersetzungsfehler)', VORHER, 'src/a.ts(3,4): error TS2322: Type string is not assignable\n'],
    ['Übersetzungsfehler UND die alten roten Tests', VORHER, 'src/a.ts(3,4): error TS2322: Type string is not assignable\n' + A + B + summe(2, 6)],
    ['unbehandelter Fehler neben den alten roten Tests', VORHER, A + B + 'Unhandled Rejection\nError: Verbindung weg\n' + summe(2, 6)],
    ['vorher war alles grün', summe(0, 8), A + summe(1, 7), true],
    ['vorher nannte keine Tests', 'Error: Umgebung fehlt (.env)\n', A + B + summe(2, 6)],
    ['vorher keine Zusammenfassung', A + B, A + B + summe(2, 6)],
    ['vorher über die Hälfte rot', A + B + C + summe(3, 2), A + B + C + summe(3, 2)],
    ['vorher alles rot, weil .env fehlt', fail('summe', 'Error: Umgebung fehlt') + fail('alt', 'Error: Umgebung fehlt') + summe(2, 0), fail('summe', 'Error: Umgebung fehlt') + fail('alt', 'Error: Umgebung fehlt') + summe(2, 0)],
    ['vorher .env fehlt (anderer Grund), jetzt echter Fehler im selben Test', fail('summe', 'Error: Umgebung fehlt') + summe(1, 7), A + summe(1, 7)],
    ['vorher .env fehlt ohne Namen, jetzt zwei rote', 'Error: ENOENT: no such file or directory, open .env\n', A + B + summe(2, 6)],
    ['vorher .env fehlt: Sammelfehler statt Tests, jetzt dieselben Namen', ' FAIL  test/x.test.ts [ test/x.test.ts ]\nError: Umgebung fehlt\n Test Files  1 failed (1)\n      Tests  no tests\n', A + B + summe(2, 6)],
    ['vorher .env fehlt: die Hälfte übersprungen, Rest rot', A + B + ` Test Files  1 failed (1)\n      Tests  2 failed | 1 passed | 5 skipped (8)\n`, A + B + summe(2, 6)],
    ['Fehlerzeile fehlt beim Test (leer)', fail('summe', '') + summe(1, 7), fail('summe', '') + summe(1, 7)]
  ]
  it(`${faelle.length} erfundene Fälle, darunter 5 mit fehlender ignorierter Datei: jeder bleibt rot`, () => {
    expect(faelle.length).toBeGreaterThanOrEqual(20)
    for (const [name, vorher, jetzt, gruen] of faelle) expect(urteil(vorher, jetzt, gruen), name).toBe(false)
  })
  it('pytest und jest: Name und erste Fehlerzeile werden gelesen', () => {
    const py = rotBild('FAILED tests/test_a.py::test_x - AssertionError: assert 1 == 2\n===== 1 failed, 5 passed in 0.12s =====\n', false)
    expect(py.rot).toEqual({ 'tests/test_a.py::test_x': 'AssertionError: assert 1 == 2' })
    const je = rotBild('  ● rechnen › summe\n\n    expect(received).toBe(expected)\n\nTests:       1 failed, 3 passed, 4 total\n', false)
    expect(je.rot).toEqual({ 'rechnen › summe': 'expect(received).toBe(expected)' })
  })
  it('GitHub-Meldungen (::error) mit verschlüsseltem Windows-Pfad stören den Vergleich nicht', () => {
    const g = (ort: string): string => `::error file=${ort}/test/x.test.ts,line=7::AssertionError: expected 3 to be 4\n`
    const v = rotBild(A + summe(1, 7) + g('D%3A/kopie'), false)
    expect(nurVorherRot(v, rotBild(kopf + A + summe(1, 7) + g('C%3A/projekt'), false))).toEqual({ nurVorher: true, bekannt: ['test/x.test.ts > summe'] })
  })
  it('der Pfad der Kopie in einer Fehlerzeile zählt nicht als Unterschied', () => {
    const w = rotBild(fail('summe', 'Error: Datei C:/tmp/kopie-1/daten.txt fehlt (C:\\tmp\\kopie-1)') + summe(1, 7), false, { von: 'C:\\tmp\\kopie-1', nach: 'D:\\projekt' })
    expect(w.rot['test/x.test.ts > summe']).toBe('Error: Datei D:/projekt/daten.txt fehlt (D:\\projekt)')
    const v = rotBild(fail('summe', 'Error: Datei /tmp/kopie-1/daten.txt fehlt') + summe(1, 7), false, { von: '/tmp/kopie-1', nach: '/home/test/projekt' })
    const j = rotBild(kopf + fail('summe', 'Error: Datei /home/test/projekt/daten.txt fehlt') + summe(1, 7), false)
    expect(nurVorherRot(v, j).nurVorher).toBe(true)
  })
})
