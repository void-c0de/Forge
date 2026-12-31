// Welle 87 (Schritt 10): Lange Befehle laufen zu Ende statt abgeschossen zu werden. (a) Am Zeitlimit zieht run_command in den Hintergrund um
// (höchstens 4 Prozesse, 30 Minuten, endet mit dem Auftrag bzw. beim Stopp). (b) Bei sehr langer Ausgabe bleiben Anfang UND Ende. (c) Ist
// die Shell fertig und nur ein von ihr gestarteter Prozess hält die Ausgabe offen, endet der Schritt nach 150 ms Stille. (d) read_output
// kehrt zurück, sobald eine Nachricht des Benutzers wartet.
// Kurze echte Kindprozesse (node), Zeiten verkleinert (Limit 1 s statt 20 s). Mock-Server, ausschließlich erfundene Testdaten (Regel 5a).
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, RunEvent, RunOptions, ToolContext } from '@core/types'
import { BackgroundRegistry, HARNESS_BG_DONE } from '@core/tools/background'
import { runShell, STILLE_NACH_ENDE_MS, AUSGABE_KOPF_BYTES, AUSGABE_ENDE_BYTES } from '@core/tools/run_command'
import { dispatchTool } from '@core/tools/registry'
import { inStep, type StepScope } from '../src/core/step-background'

let srv: MockServer | null = null
const dirs: string[] = []
const listen: BackgroundRegistry[] = []
const pids: number[] = []
const ordner = async (): Promise<string> => { const d = await mkdtemp(join(tmpdir(), 'forge-w87b-')); dirs.push(d); return d }
const liste = (o?: ConstructorParameters<typeof BackgroundRegistry>[0]): BackgroundRegistry => { const r = new BackgroundRegistry(o); listen.push(r); return r }
const lebt = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function bis(f: () => boolean, ms = 8000): Promise<boolean> { for (const ende = Date.now() + ms; Date.now() < ende;) { if (f()) return true; await warte(40) } return f() }
afterEach(async () => {
  await srv?.close(); srv = null
  for (const r of listen.splice(0)) r.dispose()
  for (const p of pids.splice(0)) { try { process.kill(p, 'SIGKILL') } catch { /* schon zu Ende */ } }
  await warte(60)
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }).catch(() => undefined)
})

/** Erfundenes Skript: merkt sich jeden Start (starts.txt) und seine PID, wartet ms und meldet dann ein Ergebnis. */
const LANG = (ms: number, ergebnis = 'ERGEBNIS-42'): string => `
const fs = require('node:fs')
fs.appendFileSync('starts.txt', 'start\\n')
fs.writeFileSync('pid.txt', String(process.pid))
console.log('angefangen')
setTimeout(() => { console.log('${ergebnis}'); process.exit(0) }, ${ms})
`
/** Erfundenes Skript: startet einen stillen Dauerläufer, der die Ausgabe-Leitungen erbt, und endet selbst sofort (wie „dienst &“ in der Shell). */
const ELTERN = `
const { spawn } = require('node:child_process')
const k = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit', detached: process.platform === 'win32' })
require('node:fs').writeFileSync('kind.txt', String(k.pid))
k.unref()
console.log('Dienst gestartet')
`
const pidAus = (cwd: string, datei = 'pid.txt'): number => { const p = Number(readFileSync(join(cwd, datei), 'utf8')); pids.push(p); return p }
const starts = (cwd: string): number => readFileSync(join(cwd, 'starts.txt'), 'utf8').trim().split('\n').length

async function lauf(cwd: string, script: MockTurn[], over: Partial<RunOptions> = {}, beim?: (e: RunEvent, agent: ForgeAgent) => void): Promise<{ events: RunEvent[]; messages: ChatMessage[] }> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const agent = new ForgeAgent()
  await agent.startRun({
    runId: 'r1', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Baue das erfundene Projekt.', maxToolRounds: 10, commandTimeoutSec: 20, maxOutputLines: 120, compressThresholdPct: 40, autoVerify: false,
    verifyCommand: 'node -e "process.exit(0)"', ...over, model: { baseUrl: srv.url, apiKey: 'local', model: 'test-modell', contextWindow: 98304, temperature: 0.2, maxTokens: 512 }
  }, (e) => { events.push(e); beim?.(e, agent) })
  return { events, messages: events.flatMap((e) => (e.type === 'message' ? [e.message] : [])) }
}
const PRUEFEN: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const FERTIG: MockTurn = { content: '## Fertig\n- Geändert: nichts\n- Ergebnis: erfunden.' }
const ergebnisVon = (messages: ChatMessage[], name: string): string => messages.find((m) => m.role === 'tool' && m.toolName === name)?.content ?? ''
const vorkommen = (messages: ChatMessage[], text: string): number => messages.filter((m) => m.content.includes(text)).length

describe('w87 Schritt 10a: am Zeitlimit zieht der Befehl in den Hintergrund um', () => {
  it('w87: Befehl läuft länger als sein Limit – genau 1 Start, Ergebnis genau 1-mal im Verlauf, danach 0 laufende Prozesse', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(2500))
    const bg = liste()
    const { messages, events } = await lauf(cwd, [
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node lang.js', timeout_sec: 1 } }] },
      { toolCalls: [{ name: 'read_output', arguments: { id: 'bg1', wait_sec: 20 } }] }, PRUEFEN, FERTIG
    ], { background: bg })
    const erst = ergebnisVon(messages, 'run_command')
    expect(erst).toContain('Zeitlimit von 1s erreicht – der Befehl läuft als bg1 im Hintergrund weiter')
    expect(erst).not.toContain('TIMEOUT')
    expect(erst).toContain('angefangen') // bisherige Ausgabe
    expect(messages.find((m) => m.role === 'tool' && m.toolName === 'run_command')?.extra?.background).toBe('bg1')
    expect(events.some((e) => e.type === 'done' && e.status === 'success')).toBe(true)
    expect(starts(cwd)).toBe(1)
    expect(vorkommen(messages, 'ERGEBNIS-42')).toBe(1) // nur in read_output, kein zweiter Hinweis
    expect(ergebnisVon(messages, 'read_output')).toContain('beendet mit exit 0')
    expect(vorkommen(messages, HARNESS_BG_DONE)).toBe(0)
    expect(bg.list().filter((p) => p.running)).toHaveLength(0)
    expect(lebt(pidAus(cwd))).toBe(false)
  }, 30_000)

  it('w87: liest das Modell nicht nach, kommt das Ergebnis von selbst – genau einmal, hinten angehängt', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(1800))
    const bg = liste()
    const { messages } = await lauf(cwd, [
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node lang.js', timeout_sec: 1 } }] },
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "setTimeout(()=>{},1500)"' } }] }, PRUEFEN, FERTIG
    ], { background: bg })
    expect(starts(cwd)).toBe(1)
    expect(vorkommen(messages, 'ERGEBNIS-42')).toBe(1)
    const hinweis = messages.find((m) => m.content.startsWith(HARNESS_BG_DONE))
    expect(hinweis?.role).toBe('user')
    expect(hinweis?.content).toContain('bg1 (node lang.js): beendet mit exit 0')
    expect(bg.list().filter((p) => p.running)).toHaveLength(0)
  }, 30_000)

  it('w87: am Auftragsende wird der umgezogene Befehl beendet (kein Warten am Abschluss), ohne späteren Hinweis', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000))
    const bg = liste()
    const t0 = Date.now()
    const { messages, events } = await lauf(cwd, [{ toolCalls: [{ name: 'run_command', arguments: { command: 'node lang.js', timeout_sec: 1 } }] }, PRUEFEN, FERTIG], { background: bg })
    expect(Date.now() - t0).toBeLessThan(15_000)
    expect(events.some((e) => e.type === 'done' && e.status === 'success')).toBe(true)
    expect(vorkommen(messages, 'ERGEBNIS-42')).toBe(0)
    const pid = pidAus(cwd)
    expect(await bis(() => !lebt(pid))).toBe(true)
    expect(await bis(() => bg.list().every((p) => !p.running))).toBe(true)
    expect(bg.notesPending()).toBe(false) // der nächste Auftrag bekommt keinen Hinweis auf einen Befehl, den das Auftragsende beendet hat
    expect(events.some((e) => e.type === 'error' && e.hinweis && e.message.includes('bg1 (node lang.js)'))).toBe(true) // sichtbar gemeldet
  }, 30_000)

  it('w87: Stopp nach dem Umzug beendet den Befehl – auch wenn er eine lokale Adresse genannt hat', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000).replace("console.log('angefangen')", "console.log('Local: http://localhost:5173/')"))
    const bg = liste()
    const { events } = await lauf(cwd, [{ toolCalls: [{ name: 'run_command', arguments: { command: 'node lang.js', timeout_sec: 1 } }] }, { content: 'Ich warte noch.', delayMs: 4000 } as MockTurn, FERTIG], { background: bg },
      (e, agent) => { if (e.type === 'tool_result' && e.name === 'run_command') setTimeout(() => agent.abort('r1'), 150) })
    expect(events.some((e) => e.type === 'done' && e.status === 'aborted')).toBe(true)
    const pid = pidAus(cwd)
    expect(bg.list()[0]).toMatchObject({ id: 'bg1', url: 'http://localhost:5173/' })
    expect(await bis(() => !lebt(pid))).toBe(true)
    expect(await bis(() => bg.list().every((p) => !p.running))).toBe(true)
  }, 30_000)

  it('w87: Stopp WÄHREND der Befehl noch als Schritt läuft beendet ihn wie bisher (kein Umzug)', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000))
    const bg = liste()
    const { events, messages } = await lauf(cwd, [{ toolCalls: [{ name: 'run_command', arguments: { command: 'node lang.js', timeout_sec: 15 } }] }, FERTIG], { background: bg },
      (e, agent) => { if (e.type === 'tool_call' && e.call.name === 'run_command') void bis(() => existsSync(join(cwd, 'pid.txt'))).then(() => agent.abort('r1')) })
    expect(events.some((e) => e.type === 'done' && e.status === 'aborted')).toBe(true)
    expect(ergebnisVon(messages, 'run_command')).not.toContain('Hintergrund')
    expect(bg.list()).toHaveLength(0)
    const pid = pidAus(cwd)
    expect(await bis(() => !lebt(pid))).toBe(true)
  }, 30_000)

  const ctxMit = (cwd: string, extra: Partial<ToolContext> = {}): ToolContext => ({ cwd, commandTimeoutSec: 20, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), ...extra }) as ToolContext
  const schritt = (bg: BackgroundRegistry, id = 'c1'): StepScope => ({ runId: 'r1', callId: id, background: bg, abgeben: null })

  it('w87: laufen schon 4 Hintergrund-Prozesse, endet der Befehl am Limit wie bisher mit TIMEOUT', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000))
    const bg = liste()
    for (let i = 0; i < 4; i++) bg.start('node -e "setTimeout(()=>{},60000)"', cwd)
    const r = await inStep(schritt(bg), () => dispatchTool('run_command', { command: 'node lang.js', timeout_sec: 1 }, ctxMit(cwd, { background: bg })))
    expect(r.ok).toBe(false)
    expect(r.output).toContain('TIMEOUT nach 1s')
    expect(bg.list()).toHaveLength(4)
    const pid = pidAus(cwd)
    expect(await bis(() => !lebt(pid))).toBe(true)
  }, 30_000)

  it('w87: verify und Aufrufe ohne Auftrag ziehen nicht um (TIMEOUT wie bisher)', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000))
    const bg = liste()
    const v = await inStep(schritt(bg), () => dispatchTool('verify', {}, ctxMit(cwd, { background: bg, verifyCommand: 'node lang.js', verifyTimeoutSec: 1 })))
    expect(v.output).toContain('TIMEOUT')
    expect(bg.list()).toHaveLength(0)
    expect(await bis(() => !lebt(pidAus(cwd)))).toBe(true)
    const ohne = await dispatchTool('run_command', { command: 'node lang.js', timeout_sec: 1 }, ctxMit(cwd))
    expect(ohne.output).toContain('TIMEOUT nach 1s')
    expect(await bis(() => !lebt(pidAus(cwd)))).toBe(true)
  }, 30_000)

  it('w87: nennt der umgezogene Befehl eine lokale Adresse, läuft er wie ein Entwicklungsserver weiter – ohne Höchstdauer und ohne späteren Hinweis', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000).replace("console.log('angefangen')", "console.log('Local: http://localhost:5173/')"))
    const bg = liste({ limitMaxMs: 300 })
    await inStep(schritt(bg), () => dispatchTool('run_command', { command: 'node lang.js', timeout_sec: 1 }, ctxMit(cwd, { background: bg })))
    const pid = pidAus(cwd)
    expect(bg.runEnded()).toHaveLength(0) // Auftragsende ohne Stopp: der Server bleibt
    await warte(600)
    expect(lebt(pid)).toBe(true) // auch nach der Höchstdauer
    await bg.stop('bg1')
    expect(await bis(() => !lebt(pid))).toBe(true)
    expect(bg.notesPending()).toBe(false)
  }, 30_000)

  it('w87: nach der Höchstdauer im Hintergrund wird der Befehl beendet, und das Modell erfährt es', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'lang.js'), LANG(60_000))
    const bg = liste({ limitMaxMs: 600 })
    const r = await inStep(schritt(bg), () => dispatchTool('run_command', { command: 'node lang.js', timeout_sec: 1 }, ctxMit(cwd, { background: bg })))
    expect(r.output).toContain('läuft als bg1 im Hintergrund weiter')
    expect(await bis(() => bg.notesPending())).toBe(true)
    const n = bg.takeNotes()
    expect(n).toHaveLength(1)
    expect(n[0]).toContain('Höchstdauer')
    expect(lebt(pidAus(cwd))).toBe(false)
    expect(bg.takeNotes()).toHaveLength(0)
  }, 30_000)
})

describe('w87 Schritt 10b: Anfang und Ende einer sehr langen Ausgabe bleiben', () => {
  it('w87: 5 MB Ausgabe – erste und letzte Zeile sind im Ergebnis, die Mitte ist als ausgelassen genannt', async () => {
    const cwd = await ordner()
    // 50.000 Zeilen zu je 100 Zeichen = 5 MB, dann die Fehlerliste am Ende
    await writeFile(join(cwd, 'viel.js'), `const z = 'x'.repeat(99) + '\\n'\nprocess.stdout.write('ERSTE-ZEILE\\n')\nfor (let i = 0; i < 50; i++) process.stdout.write(z.repeat(1000))\nprocess.stdout.write('LETZTE-ZEILE: 3 Fehler\\n')\n`)
    const r = await runShell('node viel.js', cwd, 30)
    expect(r.code).toBe(0)
    expect(r.output.startsWith('ERSTE-ZEILE\n')).toBe(true)
    expect(r.output.trimEnd().endsWith('LETZTE-ZEILE: 3 Fehler')).toBe(true)
    expect(r.output).toMatch(/\n\[… [\d.]+ Bytes Ausgabe ausgelassen …\]\n/)
    expect(Buffer.byteLength(r.output)).toBeLessThanOrEqual(AUSGABE_KOPF_BYTES + AUSGABE_ENDE_BYTES + 100)
    const t = await dispatchTool('run_command', { command: 'node viel.js' }, { cwd, commandTimeoutSec: 30, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), spillLogs: false } as ToolContext)
    expect(t.output).toContain('LETZTE-ZEILE: 3 Fehler')
    expect(t.output).toContain('ERSTE-ZEILE')
  }, 60_000)

  it('w87: Ausgabe unter der Grenze bleibt Byte für Byte gleich', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'wenig.js'), `process.stdout.write('ä'.repeat(2000) + '\\nEnde\\n')`)
    const r = await runShell('node wenig.js', cwd, 30)
    expect(r.output).toBe('ä'.repeat(2000) + '\nEnde\n')
  }, 30_000)
})

describe('w87 Schritt 10c: ein vergessener Dienst blockiert den Schritt nicht', () => {
  it('w87: Shell fertig, stiller Hintergrundprozess hält die Ausgabe offen – der Schritt endet in unter 1 s', async () => {
    expect(STILLE_NACH_ENDE_MS).toBe(150)
    const cwd = await ordner()
    await writeFile(join(cwd, 'eltern.js'), ELTERN)
    const bg = liste()
    const t0 = Date.now()
    const r = await inStep({ runId: 'r1', callId: 'c1', background: bg, abgeben: null }, () => dispatchTool('run_command', { command: 'node eltern.js', timeout_sec: 20 }, { cwd, commandTimeoutSec: 20, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), background: bg } as ToolContext))
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('exit 0')
    expect(r.output).toContain('Dienst gestartet')
    // fester Satz: der fremde Prozess wurde nicht beendet, er steht in der Hintergrund-Liste
    expect(r.output).toContain('[Der Befehl ist zu Ende. Ein von ihm gestarteter Prozess läuft noch und wurde nicht beendet: Er steht als bg1 in der Hintergrund-Liste (read_output id=bg1, stop_process id=bg1).]')
    const kind = pidAus(cwd, 'kind.txt')
    expect(lebt(kind)).toBe(true)
    expect(bg.list()).toMatchObject([{ id: 'bg1', running: true }])
    expect(bg.notesPending()).toBe(false)
    // Auftragsende (bzw. Stopp): wie jeder vom Modell gestartete Hintergrund-Prozess
    if (process.platform !== 'win32') {
      bg.runEnded()
      expect(await bis(() => !lebt(kind))).toBe(true)
      expect(bg.notesPending()).toBe(false)
    }
  }, 30_000)

  it('w87: ohne Hintergrund-Liste (kein Auftrag) endet der Schritt genauso schnell; der fremde Prozess wird beendet, der Satz nennt es', async () => {
    const cwd = await ordner()
    await writeFile(join(cwd, 'eltern.js'), ELTERN)
    const r = await runShell('node eltern.js', cwd, 20)
    expect(r.durationMs).toBeLessThan(1000)
    expect(r.code).toBe(0)
    expect(r.timedOut).toBe(false)
    expect(r.output).toContain('Dienst gestartet')
    const kind = pidAus(cwd, 'kind.txt')
    if (process.platform !== 'win32') {
      expect(r.rest).toBe('beendet')
      expect(await bis(() => !lebt(kind))).toBe(true)
    }
  }, 30_000)

  it('w87: ein gewöhnlicher Befehl bekommt keinen Zusatz und sein Ergebnis bleibt wie bisher', async () => {
    const cwd = await ordner()
    const r = await runShell('node -e "console.log(1);process.exit(3)"', cwd, 20)
    expect([r.code, r.timedOut, r.output, r.rest]).toEqual([3, false, '1\n', undefined])
  }, 30_000)
})

describe('w87 Schritt 10d: read_output kehrt zurück, wenn eine Nachricht des Benutzers wartet', () => {
  it('w87: wartet schon eine Nachricht, kommt read_output sofort zurück; kommt sie während des Wartens, in höchstens 1 s', async () => {
    const cwd = await ordner()
    const bg = liste()
    const info = bg.start('node -e "setTimeout(()=>{},60000)"', cwd)
    let wartet = true
    const ctx = { cwd, commandTimeoutSec: 20, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), background: bg, nachrichtWartet: () => wartet } as ToolContext
    let t0 = Date.now()
    const a = await dispatchTool('read_output', { id: info.id, wait_sec: 30 }, ctx)
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(a.output).toContain('Warten beendet: Eine Nachricht des Benutzers wartet.')
    wartet = false
    t0 = Date.now()
    setTimeout(() => { wartet = true }, 700)
    const b = await dispatchTool('read_output', { id: info.id, wait_sec: 30 }, ctx)
    const dauer = Date.now() - t0
    expect(dauer).toBeGreaterThanOrEqual(650)
    expect(dauer).toBeLessThan(1700) // höchstens 1 s nach dem Eintreffen
    expect(b.output).toContain('Warten beendet: Eine Nachricht des Benutzers wartet.')
    // ohne wartende Nachricht: wie bisher bis zum Zeitablauf, ohne den Satz
    wartet = false
    t0 = Date.now()
    const c = await dispatchTool('read_output', { id: info.id, wait_sec: 1 }, ctx)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950)
    expect(c.output).not.toContain('Warten beendet')
  }, 30_000)

  it('w87: im Auftrag – read_output mit 60 s Wartezeit endet, sobald der Benutzer schreibt; die Nachricht kommt danach hinein', async () => {
    const cwd = await ordner()
    const bg = liste()
    const wartend: { id: string; text: string }[] = []
    const t0 = Date.now()
    const { messages } = await lauf(cwd, [
      { toolCalls: [{ name: 'run_background', arguments: { command: 'node -e "setTimeout(()=>{},60000)"', wait_sec: 0 } }] },
      { toolCalls: [{ name: 'read_output', arguments: { id: 'bg1', wait_sec: 60 } }] },
      { toolCalls: [{ name: 'stop_process', arguments: { id: 'bg1' } }] }, PRUEFEN, FERTIG, FERTIG
    ], { background: bg, steer: { pending: () => wartend.length > 0, take: () => wartend.splice(0) } },
    (e) => { if (e.type === 'tool_call' && e.call.name === 'read_output') setTimeout(() => wartend.push({ id: 'n1', text: 'Erfundene Zwischenfrage: Wie weit bist du?' }), 300) })
    expect(Date.now() - t0).toBeLessThan(20_000)
    expect(ergebnisVon(messages, 'read_output')).toContain('Warten beendet: Eine Nachricht des Benutzers wartet.')
    const i = messages.findIndex((m) => m.role === 'tool' && m.toolName === 'read_output')
    expect(messages.slice(i + 1).some((m) => m.role === 'user' && m.content.includes('Erfundene Zwischenfrage'))).toBe(true)
  }, 60_000)
})
