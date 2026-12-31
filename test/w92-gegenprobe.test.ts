// Welle 92 (Gegenprobe zu Schritt 25): Lagen, in denen „schon vorher rot“ ein falsches Grün wäre oder Forge hängen bliebe.
// Nur erfundene Testdaten, kein Netz, kein Modell (Mock-Server). Der „Prüfbefehl“ ist ein kleines node-Skript (Ausgabe wie vitest).
import { describe, it, expect, afterAll, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX } from '@core/index'
import { beginCheckpoint, finishCheckpoint } from '../src/core/git/checkpoint'
import { VorherRot, rotBild, VORHER_ROT_VERMERK } from '../src/core/verify/vorher-rot'
import type { ChatMessage, GitRunInfo, RunEvent, RunOptions, VorherRotQuelle } from '@core/types'

let hatGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hatGit = false }

const alle: string[] = []
const temp = (name: string): string => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `forge-w92g-${name}-`)))
  alle.push(d)
  return d
}
afterAll(() => { for (const d of alle) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ } } })

const schreib = (dir: string, rel: string, inhalt: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), inhalt)
}

/**
 * Erfundener Prüfbefehl: t/<name>.txt mit „ok“ = grün, sonst steht dort der Fehlertext. argv[2] = Zähldatei außerhalb des Projekts.
 * „-x“ = hört beim ersten roten Test auf (wie pytest -x). Ein weiteres Argument = Ordner, in dem geprüft wird (fester Pfad).
 * Test „a“ braucht die (ignorierte) Datei lokal.json, wenn es die Datei „braucht-lokal“ gibt.
 */
const PRUEFE = `const fs = require('fs')
const halt = process.argv.includes('-x')
const ort = process.argv.slice(3).find((a) => !a.startsWith('-'))
if (ort) process.chdir(ort)
fs.appendFileSync(process.argv[2], process.cwd() + '\\n')
let rot = 0, gruen = 0
for (const f of fs.readdirSync('t').sort()) {
  let text = fs.readFileSync('t/' + f, 'utf8').trim()
  if (f === 'a.txt' && fs.existsSync('braucht-lokal') && !fs.existsSync('lokal.json')) text = 'lokal.json nicht gefunden'
  if (text === 'ok') { gruen++; continue }
  rot++
  console.log(' FAIL  t/' + f + ' > ' + f.replace('.txt', '') + '\\nAssertionError: ' + text + '\\n')
  if (halt) break
}
console.log(' Test Files  ' + (rot ? '1 failed' : '1 passed') + ' (1)')
console.log('      Tests  ' + (rot ? rot + ' failed' + (gruen ? ' | ' : '') : '') + (gruen ? gruen + ' passed' : '') + ' (' + (rot + gruen) + ')')
process.exit(rot ? 1 : 0)
`
/** Zweiter Teil eines verketteten Prüfbefehls: scheitert, wenn es die Datei „schlecht.txt“ gibt. */
const STIL = `if (require('fs').existsSync('schlecht.txt')) { console.log('Stilpruefung: schlecht.txt ist nicht erlaubt'); process.exit(1) }\n`

interface Projekt { cwd: string; zaehler: string; kopien: string; staende: Map<string, GitRunInfo>; vorher: VorherRot }

function projekt(rote: Record<string, string>, dazu: Record<string, string> = {}): Projekt {
  const cwd = temp('projekt')
  const aussen = temp('aussen')
  const zaehler = join(aussen, 'laeufe.txt').replace(/\\/g, '/')
  writeFileSync(zaehler, '')
  schreib(cwd, 'pruefe.js', PRUEFE)
  schreib(cwd, 'stil.js', STIL)
  for (const n of ['a', 'b', 'c', 'd', 'e']) schreib(cwd, `t/${n}.txt`, rote[n] ?? 'ok')
  schreib(cwd, '.gitignore', 'lokal.json\n')
  for (const [rel, inhalt] of Object.entries(dazu)) schreib(cwd, rel, inhalt)
  const g = (...a: string[]): void => { execFileSync('git', a, { cwd, stdio: 'ignore' }) }
  g('init', '-q'); g('config', 'user.email', 'test@example.invalid'); g('config', 'user.name', 'Test'); g('config', 'core.autocrlf', 'false')
  g('add', '-A'); g('commit', '-q', '-m', 'Ausgang')
  const kopien = join(aussen, 'kopien')
  mkdirSync(kopien)
  const staende = new Map<string, GitRunInfo>()
  return { cwd, zaehler, kopien, staende, vorher: new VorherRot(async (id) => staende.get(id), kopien) }
}
const laeufe = (p: Projekt): string[] => readFileSync(p.zaehler, 'utf8').split('\n').filter(Boolean).map((z) => { try { return realpathSync.native(z) === p.cwd ? 'projekt' : 'kopie' } catch { return 'kopie' } })

let srv: MockServer
let n = 0
afterEach(async () => { await srv?.close() })

async function auftrag(p: Projekt, befehl: string, script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const runId = `w92g-${++n}`
  let info = await beginCheckpoint(p.cwd, runId)
  if (!info) throw new Error('kein Stand vor dem Auftrag')
  p.staende.set(runId, info)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId, sessionId: 's1', cwd: p.cwd, mode: 'auto', messages: [], userInput: 'Aufgabe.', maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: befehl, vorherRot: p.vorher.fuer(runId, p.cwd),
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
const vermerke = (ev: RunEvent[]): string[] => texte(ev, 'assistant').filter((c) => c.startsWith(VORHER_ROT_VERMERK))
const schreibe = (path: string, content: string): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const FERTIG: MockTurn = { content: '## Fertig' }
const ROT = [FERTIG, FERTIG, FERTIG, FERTIG]

describe.runIf(hatGit)('Welle 92 Gegenprobe: kein falsches Grün', () => {
  it('Prüfbefehl hört beim ersten roten Test auf (-x wie bei pytest): was danach kaputtgeht, lief nie – rot bleibt rot', async () => {
    const p = projekt({ c: 'kaputt seit Jahren' })
    const ev = await auftrag(p, `node pruefe.js "${p.zaehler}" -x`, [schreibe('t/d.txt', 'neu kaputt'), ...ROT])
    expect(vermerke(ev)).toHaveLength(0)
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })

  it('verketteter Prüfbefehl, nach den Tests kommt noch etwas (Tests && Stilprüfung): das lief wegen der roten Tests nie – rot bleibt rot', async () => {
    const p = projekt({ a: 'kaputt seit Jahren' })
    const ev = await auftrag(p, `node pruefe.js "${p.zaehler}" && node stil.js`, [schreibe('schlecht.txt', 'x\n'), ...ROT])
    expect(vermerke(ev)).toHaveLength(0)
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })

  it('verketteter Prüfbefehl, die Tests stehen am Ende (Stilprüfung && npm-artiger Testlauf): der Vergleich gilt weiter', async () => {
    const p = projekt({ a: 'kaputt seit Jahren' }, { 'test.js': "require('./pruefe.js')\n" })
    const ev = await auftrag(p, `node stil.js && node test.js "${p.zaehler}"`, [schreibe('neu.txt', 'x\n'), FERTIG])
    expect(ende(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(vermerke(ev)).toHaveLength(1)
  })

  it('Prüfbefehl nennt den Projektordner mit festem Pfad: in der Kopie liefe er gegen den Stand von JETZT – kein Vergleich, rot bleibt rot', async () => {
    const p = projekt({ a: 'kaputt seit Jahren' })
    const ev = await auftrag(p, `node pruefe.js "${p.zaehler}" "${p.cwd}"`, [schreibe('t/c.txt', 'neu kaputt'), ...ROT])
    expect(vermerke(ev)).toHaveLength(0)
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expect(laeufe(p)).not.toContain('kopie') // gar nicht erst in einer Kopie laufen lassen
    expect(readdirSync(p.kopien)).toEqual([])
  })

  it('war der Prüfbefehl in DIESEM Auftrag schon grün, gibt es nichts „schon vorher Rotes“ (ignorierte Datei verschwindet im Auftrag)', async () => {
    const p = projekt({}, { 'braucht-lokal': 'ja\n' })
    schreib(p.cwd, 'lokal.json', '{}\n') // ignoriert: fehlt in der Kopie, dort ist Test a deshalb rot (1 von 5)
    const ev = await auftrag(p, `node pruefe.js "${p.zaehler}"`, [
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      schreibe('neu.txt', 'x\n'),
      { toolCalls: [{ name: 'run_command', arguments: { command: `node -e "require('fs').unlinkSync('lokal.json')"` } }] },
      ...ROT
    ])
    expect(vermerke(ev)).toHaveLength(0)
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expect(laeufe(p)).not.toContain('kopie') // der Vergleich wäre sinnlos - also auch kein Lauf in einer Kopie
  })

  it('waren in diesem Auftrag schon weniger Tests rot als jetzt, zählt der Stand vorher nicht (ignorierte Datei verschwindet im Auftrag)', async () => {
    const p = projekt({ b: 'kaputt seit Jahren' }, { 'braucht-lokal': 'ja\n' })
    schreib(p.cwd, 'lokal.json', '{}\n')
    const ev = await auftrag(p, `node pruefe.js "${p.zaehler}"`, [
      { toolCalls: [{ name: 'verify', arguments: {} }] }, // rot: nur b
      schreibe('neu.txt', 'x\n'),
      { toolCalls: [{ name: 'run_command', arguments: { command: `node -e "require('fs').unlinkSync('lokal.json')"` } }] },
      ...ROT // rot: a und b - in der Kopie (ohne lokal.json) ebenfalls a und b
    ])
    expect(vermerke(ev)).toHaveLength(0)
    expect(ende(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })
})

describe('Welle 92 Gegenprobe: Stopp und Bild', () => {
  it('Stopp während des Vergleichs mit dem Stand vorher: der Auftrag endet sofort, auch wenn die Quelle noch arbeitet', async () => {
    const cwd = temp('stopp')
    schreib(cwd, 'pruefe.js', "console.log(' FAIL  t/a.txt > a\\nAssertionError: alt\\n\\n      Tests  1 failed | 4 passed (5)'); process.exit(1)\n")
    srv = await startMockServer([schreibe('neu.txt', 'x\n'), FERTIG, FERTIG])
    let gefragt = 0
    let fertig: (() => void) | undefined
    const haengt = new Promise<void>((r) => { fertig = r })
    const quelle: VorherRotQuelle = { ermitteln: async () => { gefragt = Date.now(); await haengt; return null }, merken: () => {} }
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const lauf = agent.startRun({
      runId: 'w92g-stopp', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Aufgabe.', maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 60,
      compressThresholdPct: 90, verifyCommand: 'node pruefe.js', vorherRot: quelle,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }, (e) => events.push(e))
    for (let i = 0; i < 400 && !gefragt; i++) await new Promise((r) => setTimeout(r, 25))
    expect(gefragt).toBeGreaterThan(0)
    agent.abort('w92g-stopp')
    const t0 = Date.now()
    const zuEnde = await Promise.race([lauf.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))])
    fertig!() // die Quelle wird erst JETZT fertig
    await lauf
    expect(zuEnde).toBe(true)
    expect(Date.now() - t0).toBeLessThan(3500)
  })

  it('Anti-Rausch-Vermerk in der Ausgabe gilt als gekürzt: ohne ganze Ausgabe kein Urteil', () => {
    const text = ' FAIL  t/a.txt > a\nAssertionError: alt\n(Anti-Rausch-Filter: 30 irrelevante/grüne Zeilen ausgeblendet – Details ggf. im Log)\n      Tests  1 failed | 4 passed (5)'
    expect(rotBild(text, false).zahl).toBeNull()
  })
})

describe('Welle 92 Gegenprobe: welche Prüfbefehle sich vergleichen lassen', () => {
  it('Schalter „beim ersten Fehler aufhören“ und Ketten, in denen nach den Tests noch etwas käme: kein Vergleich', async () => {
    const { vergleichbar } = await import('../src/core/verify/vorher-rot')
    for (const b of ['pytest -x', 'pytest --maxfail=1 tests', 'npx jest --bail', 'npx vitest run --bail=1', 'go test -failfast ./...', 'cargo test --no-fail-fast && cargo clippy', 'npm test && npm run lint', 'npx vitest run && npx eslint .']) {
      expect(vergleichbar(b, ''), b).toBe(false)
    }
    for (const b of ['npm test', 'npx vitest run', 'pytest -q', 'npm run typecheck && npm test', 'npx tsc --noEmit && npx vitest run', 'cargo build && cargo test']) {
      expect(vergleichbar(b, ''), b).toBe(true)
    }
    // npm nennt die Zeile des Skripts in der Ausgabe - dort gilt dasselbe
    expect(vergleichbar('npm test', '\n> erfunden@1.0.0 test\n> vitest run && eslint .\n')).toBe(false)
    expect(vergleichbar('npm test', '\n> erfunden@1.0.0 test\n> vitest run\n')).toBe(true)
    expect(vergleichbar('pytest', '!!!!!!! stopping after 1 failures !!!!!!!\n1 failed, 3 passed in 0.10s')).toBe(false)
  })
})
