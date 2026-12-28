// Welle 18 C Punkt 11 (Main, run-marker.ts): Markierung laufender Auftraege im Datenordner. Absturz (Eintrag eines frueheren
// Prozesses) -> Hinweis "unterbrochen"; Forge geschlossen (quit) -> Grund "beendet"; normal beendet -> nichts; gleichzeitig laufende
// zweite Instanz -> unangetastet. Nur Kennungen und Titel, erfundene Testdaten in Temp-Ordnern.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RunMarker, RUN_MARKER_FILE, INTERRUPTED_MAX, type RunMarkerIdentity } from '../src/main/run-marker'

let dir = ''
let file = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w18c-marker-'))
  file = join(dir, RUN_MARKER_FILE)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const BOOT = 1_700_000_000_000
const me = (pid: number, over: Partial<RunMarkerIdentity> = {}): RunMarkerIdentity => ({ pid, host: 'erfunden-pc', os: 'linux', bootAt: BOOT, ...over })
const run = (n: number, sessionId = `s-${n}`) => ({ runId: `r-${n}`, sessionId, title: `Erfundener Auftrag ${n}`, startedAt: 1000 + n })
const marker = (id: RunMarkerIdentity, alive: number[] = []): RunMarker => new RunMarker(() => file, id, (pid) => alive.includes(pid), () => 5000)

describe('RunMarker', () => {
  it('normal beendet: kein Hinweis beim naechsten Start', () => {
    const a = marker(me(100))
    a.started(run(1))
    expect(JSON.parse(readFileSync(file, 'utf8')).active).toHaveLength(1)
    a.ended('r-1')
    expect(marker(me(200)).list()).toEqual([])
  })

  it('Absturz: Eintrag eines frueheren Prozesses wird beim Start zu "absturz" (einmal, nicht doppelt)', () => {
    marker(me(100)).started(run(1))
    const b = marker(me(200)) // neuer Prozess, alter (100) laeuft nicht mehr
    const list = b.list()
    expect(list).toEqual([{ runId: 'r-1', sessionId: 's-1', title: 'Erfundener Auftrag 1', startedAt: 1001, reason: 'absturz', detectedAt: 5000 }])
    expect(JSON.parse(readFileSync(file, 'utf8')).active).toEqual([])
    expect(b.list()).toHaveLength(1)
    expect(marker(me(300)).list()).toHaveLength(1) // bleibt, bis der Benutzer ihn schliesst oder weitermacht
  })

  it('Forge geschlossen mitten im Lauf: Grund "beendet"; nur die eigenen Eintraege werden markiert', () => {
    const a = marker(me(100))
    a.started(run(1))
    a.quitting()
    a.quitting() // harmlos
    expect(marker(me(200)).list()).toMatchObject([{ runId: 'r-1', reason: 'beendet' }])
  })

  it('zweite Forge-Instanz laeuft noch (gleicher Systemstart, PID lebt): ihre Laeufe bleiben aktiv', () => {
    marker(me(100)).started(run(1))
    const b = marker(me(200), [100])
    expect(b.list()).toEqual([])
    expect(JSON.parse(readFileSync(file, 'utf8')).active).toHaveLength(1)
    // nach einem Neustart des Rechners zaehlt dieselbe PID nicht mehr als lebendig
    expect(marker(me(300, { bootAt: BOOT + 3_600_000 }), [100]).list()).toHaveLength(1)
  })

  it('Eintrag vom anderen System (Dual-Boot, gemeinsamer Datenordner) gilt als unterbrochen, auch bei gleicher PID', () => {
    marker(me(100, { os: 'win32' })).started(run(1))
    expect(marker(me(100), [100]).list()).toMatchObject([{ runId: 'r-1', reason: 'absturz' }])
  })

  it('neuer Auftrag in derselben Unterhaltung ersetzt den Hinweis; schliessen entfernt ihn; je Unterhaltung nur der neueste', () => {
    marker(me(100)).started(run(1, 's-x'))
    marker(me(101)).started(run(2, 's-y')) // r-1 wird hier schon zu "absturz"
    const c = marker(me(102))
    expect(c.list().map((r) => r.runId).sort()).toEqual(['r-1', 'r-2'])
    c.started(run(3, 's-x')) // "Weiter" in s-x
    expect(c.list().map((r) => r.runId)).toEqual(['r-2'])
    expect(c.dismiss('s-y')).toEqual([])
    expect(marker(me(103)).list()).toMatchObject([{ runId: 'r-3', sessionId: 's-x' }]) // r-3 lief beim "Absturz" von 102
  })

  it('kaputte oder fehlende Datei = keine Markierung; nie fatal; hoechstens INTERRUPTED_MAX Hinweise', () => {
    writeFileSync(file, '{ kaputt')
    expect(marker(me(1)).list()).toEqual([])
    rmSync(file)
    const bad = new RunMarker(() => join(dir, 'gibt', 'es', 'nicht', RUN_MARKER_FILE), me(1))
    expect(() => bad.started(run(1))).not.toThrow()
    expect(bad.list()).toEqual([])
    for (let i = 0; i < INTERRUPTED_MAX + 5; i++) marker(me(1000 + i)).started(run(i))
    const all = marker(me(5000)).list()
    expect(all.length).toBe(INTERRUPTED_MAX)
    expect(all.at(-1)?.runId).toBe(`r-${INTERRUPTED_MAX + 4}`)
    expect(existsSync(file)).toBe(true)
  })
})
