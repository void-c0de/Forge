// Welle 87 (Gegenprobe der Schritte 8, 10 und 13): Grenzfälle. Ausschließlich frei erfundene Testdaten (Regel 5a).
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { jsonUmbrechen } from '@core/tools/output'
import { readFileSync } from 'node:fs'
import { ankerPerAbstimmung } from '@core/tools/edit_file'
import { runShell } from '@core/tools/run_command'
import { BackgroundRegistry } from '@core/tools/background'
import { dispatchTool } from '@core/tools/registry'
import type { ToolContext } from '@core/types'
import { inStep } from '../src/core/step-background'

const dirs: string[] = []
const ordner = async (): Promise<string> => { const d = await mkdtemp(join(tmpdir(), 'forge-w87g-')); dirs.push(d); return d }
const listen: BackgroundRegistry[] = []
const pids: number[] = []
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function bis(f: () => boolean, ms = 8000): Promise<boolean> { for (const ende = Date.now() + ms; Date.now() < ende;) { if (f()) return true; await warte(40) } return f() }
afterEach(async () => {
  for (const r of listen.splice(0)) r.dispose()
  for (const p of pids.splice(0)) { try { process.kill(p, 'SIGKILL') } catch { /* schon zu Ende */ } }
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }).catch(() => undefined)
})

describe('w87 Gegenprobe Schritt 8: Umbrechen ändert kein Zeichen', () => {
  it('w87: große Zahlen, Schlüssel-Reihenfolge und Schreibweise bleiben beim Umbrechen genau erhalten', () => {
    for (const t of [
      '[{"id":12345678901234567890,"name":"Erfunden"},{"id":12345678901234567891}]',
      '{"2":"zwei","1":"eins","betrag":1.50,"klein":1e-7}',
      '{"a":1,"a":2}',
      '[1.0,"mit, Komma und ] Klammer","\\u00e4 \\"x\\"",{"t":[1,[2,3]]}]'
    ]) {
      const u = jsonUmbrechen(t)
      expect(u.split('\n').length).toBeGreaterThan(2)
      expect(u.replace(/\n/g, '')).toBe(t)
    }
  })
  it('w87: Leerraum zwischen den Einträgen fällt weg, sonst nichts', () => {
    expect(jsonUmbrechen('[ {"a": 1}, {"a": 2} ]')).toBe('[\n{"a": 1},\n{"a": 2}\n]')
    expect(jsonUmbrechen('{ "x" : [1, 2] , "y":"z" }')).toBe('{\n"x" : [1, 2],\n"y":"z"\n}')
  })
})

describe('w87 Gegenprobe Schritt 10c: stockt Forge kurz, fehlt trotzdem kein Ende der Ausgabe', () => {
  it('w87: Ausgabe, die während einer Pause von Forge kam, steht im Ergebnis – und es wird kein beendeter Prozess als laufend gemeldet', async () => {
    const cwd = await ordner()
    // erfundenes Skript: startet einen Helfer, der die Leitungen erbt, kurz danach die letzte Zeile schreibt und endet
    await writeFile(join(cwd, 'eltern.js'), `
const { spawn } = require('node:child_process')
const k = spawn(process.execPath, ['-e', 'setTimeout(() => { console.log("LETZTE-ZEILE") }, 120)'], { stdio: 'inherit', detached: process.platform === 'win32' }) // Windows beendet Kinder sonst mit dem Elternprozess
k.unref()
console.log('frueh')
`)
    let geblockt = false
    const r = await runShell('node eltern.js', cwd, 20, undefined, undefined, undefined, (b) => {
      if (geblockt || !b.toString().includes('frueh')) return
      geblockt = true
      // kurz nach dem Ende der Shell stockt der Prozess von Forge für 1000 ms (z. B. große Datei speichern)
      setTimeout(() => setImmediate(() => { for (const bis = Date.now() + 1000; Date.now() < bis;) { /* besetzt */ } }), 60)
    })
    expect(r.output).toContain('LETZTE-ZEILE')
    expect(r.rest).toBeUndefined()
    expect(r.code).toBe(0)
  }, 20_000)
})

describe('w87 Gegenprobe Schritt 10c: ein Prozess, der sich nicht beenden lässt, belegt keinen Platz auf Dauer', () => {
  it('w87: stop_process gibt den Platz frei, auch wenn der fremde Prozess in einer eigenen Sitzung läuft – danach geht run_background wieder', async () => {
    const cwd = await ordner()
    // erfundenes Skript: der Dienst legt sich in eine eigene Sitzung (wie ein Daemon) und erbt die Ausgabe-Leitungen
    await writeFile(join(cwd, 'eltern.js'), `
const { spawn } = require('node:child_process')
const k = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit', detached: true })
require('node:fs').appendFileSync('kinder.txt', k.pid + '\\n')
k.unref()
console.log('Daemon gestartet')
`)
    const bg = new BackgroundRegistry({ maxProcs: 2 })
    listen.push(bg)
    const ctx = { cwd, commandTimeoutSec: 20, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), background: bg } as ToolContext
    for (const id of ['c1', 'c2']) {
      const r = await inStep({ runId: 'r1', callId: id, background: bg, abgeben: null }, () => dispatchTool('run_command', { command: 'node eltern.js' }, ctx))
      expect(r.output).toContain('in der Hintergrund-Liste')
    }
    pids.push(...readFileSync(join(cwd, 'kinder.txt'), 'utf8').trim().split('\n').map(Number))
    expect(bg.list().filter((p) => p.running)).toHaveLength(2)
    const voll = await dispatchTool('run_background', { command: 'node -e "console.log(1)"' }, ctx)
    expect(voll.output).toContain('Höchstens 2 Hintergrund-Prozesse')
    const t0 = Date.now()
    await dispatchTool('stop_process', { id: 'alle' }, ctx)
    expect(Date.now() - t0).toBeLessThan(3000) // nicht je Prozess 5 s warten
    expect(bg.list().filter((p) => p.running)).toHaveLength(0)
    const wieder = await dispatchTool('run_background', { command: 'node -e "console.log(7)"', wait_sec: 5 }, ctx)
    expect(wieder.ok).toBe(true)
    expect(wieder.output).toContain('gestartet')
    // Auftragsende: nichts wird noch einmal als „beendet“ gemeldet
    expect(await bis(() => bg.list().every((p) => !p.running))).toBe(true)
    expect(bg.runEnded()).toHaveLength(0)
  }, 30_000)
})

describe('w87 Gegenprobe Schritt 13: die Suche nach der gemeinten Stelle bleibt schnell', () => {
  it('w87: große Datei aus lauter gleichen Zeilen – die Abstimmung braucht keine Sekunden und findet die Stelle über die seltene Zeile', () => {
    const datei = Array.from({ length: 200_000 }, () => '  },')
    datei[150_000] = '  "ziel": 1,'
    const t0 = Date.now()
    const a = ankerPerAbstimmung(datei, [...Array.from({ length: 300 }, () => '},'), '"ziel": 1,'])
    expect(Date.now() - t0).toBeLessThan(700)
    expect(a).toEqual({ start: 149_701, end: 150_001 }) // die eine seltene Zeile entscheidet
    // wenige Vorkommen stimmen weiter ab
    expect(ankerPerAbstimmung(['a()', 'x = 1', 'b()', 'a()', 'x = 2', 'c()'], ['a()', 'x = 3', 'c()'])).toEqual({ start: 4, end: 6 })
  })
})
