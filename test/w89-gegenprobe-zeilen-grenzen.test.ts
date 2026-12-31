// Welle 89 (zweite Gegenprobe Schritt 14): Grenzfälle, die die erste Zufallsreihe nicht nachstellt.
//   (1) Etappen: jede Etappe zählt ihre Runden wieder ab 1, der Verlauf (und damit die alten Anzeigen) bleibt aber stehen. Eine Änderung aus
//       Etappe 1 darf in Etappe 2 nicht als „aus der laufenden Antwort“ gelten, nur weil die Rundennummer zufällig dieselbe ist.
//   (2) Last: viele gleiche Zeilen nach einem fremden Eingriff dürfen die Suche nicht sekundenlang festhalten.
//   (3) Vorschau und Werkzeug zeigen bzw. ändern dieselbe Stelle, auch wenn es die genannten Nummern heute nicht mehr gibt.
// Ausschließlich frei erfundene Testdaten (Regel 5a); fester Startwert.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { previewEditFile } from '@core/tools/preview'
import { ReadLedger } from '@core/context/read-ledger'
import { hashLines } from '@core/tools/hash'
import { ForgeAgent, TASKS_TOOL } from '@core/index'
import { startMockServer } from './mock-server'
import type { RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
beforeAll(async () => { cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89g-')) })
afterAll(async () => { await rm(cwd, { recursive: true, force: true }) })

const zufall = (seed: number): (() => number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const neuerLauf = (): ToolContext => ({ cwd, commandTimeoutSec: 15, maxOutputLines: 400, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger: new ReadLedger() }) as ToolContext
const hashAus = (out: string): string => /^hash\(\d+-\d+\)=([0-9a-f]{8})$/m.exec(out)![1]!
const platte = async (name: string): Promise<string[]> => (await readFile(join(cwd, name), 'utf8')).split('\n').slice(0, -1)

/** Wie der Agent: Schritt = Runde der Etappe + 1 (beginnt je Etappe neu), antwort = fortlaufende Nummer der Modell-Antwort im ganzen Lauf. */
class Agent {
  runde = 0
  antwort = 0
  aufruf = 0
  constructor(readonly ctx: ToolContext) {}
  neueEtappe(): void { this.runde = 0 }
  async ruf(tool: string, args: Record<string, unknown>): Promise<{ ok: boolean; output: string }> {
    this.runde++
    this.antwort++
    this.ctx.readLedger!.current = { callId: `c${++this.aufruf}`, step: this.runde, antwort: this.antwort }
    return dispatchTool(tool, args, this.ctx)
  }
}

describe('w89 Gegenprobe Schritt 14: Etappen, Last, Vorschau', () => {
  it('w89: Änderung aus Etappe 1 gilt in Etappe 2 nicht als „laufende Antwort“ - umgerechnete Nummern werden nicht ein zweites Mal verschoben', async () => {
    const DATEI = Array.from({ length: 40 }, (_, i) => `wert${i + 1}`)
    await writeFile(join(cwd, 'etappe.txt'), DATEI.join('\n') + '\n', 'utf8')
    const a = new Agent(neuerLauf())
    const h = hashAus((await a.ruf('read_file', { path: 'etappe.txt' })).output) // Etappe 1, Runde 1
    // Etappe 1, Runde 2: zwei Zeilen vor Zeile 5 eingefügt - das Modell bekommt gemeldet „Zeilen ab 7 um +2 verschoben“
    expect((await a.ruf('edit_file', { path: 'etappe.txt', start_line: 5, end_line: 4, new_content: 'neuA\nneuB' })).ok).toBe(true)
    a.neueEtappe()
    await a.ruf('grep', { pattern: 'wert30', path: 'etappe.txt' }) // Etappe 2, Runde 1
    // Etappe 2, Runde 2 (dieselbe Rundennummer wie die Änderung oben): das Modell hat umgerechnet - „wert30“ steht jetzt in Zeile 32
    const r = await a.ruf('edit_file', { path: 'etappe.txt', start_line: 32, end_line: 32, expected_hash: h, new_content: 'ERSETZT' })
    const nach = await platte('etappe.txt')
    // angenommen oder zurückgefragt - aber nie die fremde Zeile „wert32“ überschrieben
    expect(nach).toContain('wert32')
    if (r.ok) expect(nach[31]).toBe('ERSETZT')
    else expect(nach).toContain('wert30')
  })

  it('w89: echter Lauf mit zwei Etappen (Mock-Server) - die Runde zählt je Etappe neu, die fremde Zeile bleibt trotzdem stehen', async () => {
    const DATEI = Array.from({ length: 40 }, (_, i) => `wert${i + 1}`)
    await writeFile(join(cwd, 'lauf.txt'), DATEI.join('\n') + '\n', 'utf8')
    const fertig = { content: '## Fertig\n- Geändert: lauf.txt' }
    const srv = await startMockServer([
      { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'Oben einfügen', files: ['lauf.txt'] }, { title: 'Unten ersetzen', files: ['lauf.txt'] }] } }] },
      // Etappe 1: lesen (Runde 1), zwei Zeilen vor Zeile 5 einfügen (Runde 2)
      { toolCalls: [{ name: 'read_file', arguments: { path: 'lauf.txt' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'lauf.txt', start_line: 5, end_line: 4, new_content: 'neuA\nneuB' } }] },
      fertig,
      // Etappe 2: suchen (Runde 1), dann in Runde 2 „wert30“ mit umgerechneter Nummer 32 und der Prüfsumme der Anzeige aus Etappe 1
      { toolCalls: [{ name: 'grep', arguments: { pattern: 'wert30', path: 'lauf.txt' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'lauf.txt', start_line: 32, end_line: 32, expected_hash: hashLines(DATEI), new_content: 'ERSETZT' } }] },
      fertig, fertig, fertig, fertig
    ])
    try {
      const events: RunEvent[] = []
      const opts: RunOptions = {
        runId: 'r-w89et', sessionId: 's-w89et', cwd, userInput: 'Füge oben ein und ersetze unten.', messages: [], mode: 'auto', maxToolRounds: 6, commandTimeoutSec: 15,
        maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"',
        model: { baseUrl: srv.url, apiKey: 'local', model: 'mock', contextWindow: 98304, temperature: 0, maxTokens: 512 } as RunOptions['model']
      }
      await new ForgeAgent().startRun(opts, (e) => events.push(e))
      const edits = events.filter((e) => e.type === 'tool_result' && e.name === 'edit_file') as Extract<RunEvent, { type: 'tool_result' }>[]
      expect(edits.length).toBe(2)
      const nach = await platte('lauf.txt')
      expect(nach.slice(4, 6)).toEqual(['neuA', 'neuB'])
      expect(nach).toContain('wert32') // nicht ein zweites Mal verschoben
      if (edits[1]!.ok) expect(nach[31]).toBe('ERSETZT')
      else expect(nach).toContain('wert30')
    } finally {
      await srv.close()
    }
  }, 60_000)

  it('w89: Erlaubnis-Karte (Modus manual) zeigt keine andere Stelle, als das Werkzeug ändern würde', async () => {
    const DATEI = Array.from({ length: 40 }, (_, i) => `wert${i + 1}`)
    await writeFile(join(cwd, 'karte.txt'), DATEI.join('\n') + '\n', 'utf8')
    const srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'karte.txt' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'karte.txt', start_line: 5, end_line: 4, new_content: 'neuA\nneuB' } }] },
      // nächste Antwort: umgerechnete Nummer 32 („wert30“) mit der Prüfsumme der ersten Anzeige - für das Werkzeug zwei mögliche Stellen
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'karte.txt', start_line: 32, end_line: 32, expected_hash: hashLines(DATEI), new_content: 'ERSETZT' } }] },
      { content: '## Fertig\n- Geändert: karte.txt' }, { content: '## Fertig\n- Geändert: karte.txt' }
    ])
    try {
      const events: RunEvent[] = []
      const opts: RunOptions = {
        runId: 'r-w89ka', sessionId: 's-w89ka', cwd, userInput: 'Ändere karte.txt.', messages: [], mode: 'manual', maxToolRounds: 6, commandTimeoutSec: 15,
        maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', askPermission: async () => true,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'mock', contextWindow: 98304, temperature: 0, maxTokens: 512 } as RunOptions['model']
      }
      await new ForgeAgent().startRun(opts, (e) => events.push(e))
      const karten = events.filter((e) => e.type === 'permission_request' && e.call.name === 'edit_file') as Extract<RunEvent, { type: 'permission_request' }>[]
      const edits = events.filter((e) => e.type === 'tool_result' && e.name === 'edit_file') as Extract<RunEvent, { type: 'tool_result' }>[]
      expect(karten).toHaveLength(2)
      expect(edits).toHaveLength(2)
      const v = karten[1]!.preview
      const nach = await platte('karte.txt')
      expect(nach).toContain('wert32')
      // lehnt das Werkzeug ab (zwei mögliche Stellen), zeigt die Karte keinen Diff; ändert es, dann genau die gezeigte Zeile
      if (!edits[1]!.ok) expect(v).toBeUndefined()
      else expect(nach[(v?.startLine ?? 0) - 1]).toBe('ERSETZT')
    } finally {
      await srv.close()
    }
  }, 60_000)

  it('w89: Erlaubnis-Karte bei zwei Aufrufen in EINER Antwort - die zweite Karte zeigt die verlegte Stelle, die das Werkzeug dann ändert', async () => {
    const DATEI = Array.from({ length: 40 }, (_, i) => `wert${i + 1}`)
    await writeFile(join(cwd, 'karte2.txt'), DATEI.join('\n') + '\n', 'utf8')
    const h = hashLines(DATEI)
    const srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'karte2.txt' } }] },
      { toolCalls: [
        { name: 'edit_file', arguments: { path: 'karte2.txt', start_line: 5, end_line: 5, expected_hash: h, new_content: 'neuA\nneuB\nneuC' } },
        { name: 'edit_file', arguments: { path: 'karte2.txt', start_line: 30, end_line: 30, expected_hash: h, new_content: 'ERSETZT' } }
      ] },
      { content: '## Fertig\n- Geändert: karte2.txt' }, { content: '## Fertig\n- Geändert: karte2.txt' }
    ])
    try {
      const events: RunEvent[] = []
      const opts: RunOptions = {
        runId: 'r-w89k2', sessionId: 's-w89k2', cwd, userInput: 'Ändere karte2.txt.', messages: [], mode: 'manual', maxToolRounds: 6, commandTimeoutSec: 15,
        maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', askPermission: async () => true,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'mock', contextWindow: 98304, temperature: 0, maxTokens: 512 } as RunOptions['model']
      }
      await new ForgeAgent().startRun(opts, (e) => events.push(e))
      const karten = events.filter((e) => e.type === 'permission_request' && e.call.name === 'edit_file') as Extract<RunEvent, { type: 'permission_request' }>[]
      const edits = events.filter((e) => e.type === 'tool_result' && e.name === 'edit_file') as Extract<RunEvent, { type: 'tool_result' }>[]
      expect(edits.map((e) => e.ok)).toEqual([true, true])
      expect((await platte('karte2.txt'))[31]).toBe('ERSETZT') // „wert30“ steht nach dem ersten Aufruf in Zeile 32
      expect(karten).toHaveLength(2)
      expect(karten[1]!.preview?.startLine).toBe(32)
      expect(karten[1]!.preview?.oldText).toBe('wert30')
    } finally {
      await srv.close()
    }
  }, 60_000)

  it('w89: Zufallsreihe mit Etappen (40 Läufe) - 0 fremde Zeilen überschrieben', async () => {
    let falsch = 0
    let angenommen = 0
    let aufrufe = 0
    const beispiele: string[] = []
    for (let lauf = 0; lauf < 40; lauf++) {
      const r = zufall(7000 + lauf)
      const n = (max: number): number => Math.floor(r() * max)
      const name = `etappen${lauf}.txt`
      let naechste = 1
      const zeile = (): { id: number; text: string } => { const id = naechste++; return { id, text: r() < 0.4 ? ['}', '', '  }'][n(3)]! : `wert${id}` } }
      let datei = Array.from({ length: 30 + n(30) }, zeile)
      await writeFile(join(cwd, name), datei.map((z) => z.text).join('\n') + '\n', 'utf8')
      const a = new Agent(neuerLauf())
      // die eine Anzeige, auf die sich das Modell den ganzen Lauf über beruft
      const h = hashAus((await a.ruf('read_file', { path: name })).output)
      const ids = datei.map((z) => z.id)
      for (let i = 0; i < 25; i++) {
        if (r() < 0.25) { a.neueEtappe(); if (r() < 0.5) await a.ruf('grep', { pattern: 'wert', path: name }) }
        // Ziel: 1-3 Zeilen der Anzeige, die noch beisammen stehen
        const s = 1 + n(ids.length)
        const e = Math.min(ids.length, s + n(3))
        const orte = ids.slice(s - 1, e).map((id) => datei.findIndex((z) => z.id === id) + 1)
        if (orte.some((o, k) => o === 0 || o !== orte[0]! + k)) continue
        const wahr = { start: orte[0]!, end: orte[0]! + e - s }
        const umgerechnet = r() < 0.6 // das Modell rechnet die gemeldeten Verschiebungen selbst ein (oder nennt die Nummern der Anzeige)
        const neu = Array.from({ length: n(4) }, () => `neu${naechste++}`)
        const vorher = datei.map((z) => z.text)
        const soll = [...vorher.slice(0, wahr.start - 1), ...neu, ...vorher.slice(wahr.end)]
        const res = await a.ruf('edit_file', { path: name, start_line: umgerechnet ? wahr.start : s, end_line: umgerechnet ? wahr.end : e, expected_hash: h, new_content: neu.join('\n') })
        aufrufe++
        if (!res.ok) continue
        angenommen++
        const nach = await platte(name)
        if (nach.length !== soll.length || nach.some((l, k) => l !== soll[k])) {
          falsch++
          if (beispiele.length < 3) beispiele.push(`${name} Schritt ${i} (${umgerechnet ? 'umgerechnet' : 'Anzeige'} ${s}-${e}, gemeint ${wahr.start}-${wahr.end}): ${res.output.split('\n')[0]}`)
          break // die Nachstellung stimmt nicht mehr: nächster Lauf
        }
        datei.splice(wahr.start - 1, wahr.end - wahr.start + 1, ...neu.map((text) => ({ id: naechste++, text })))
      }
    }
    console.info('w89 Etappen-Reihe:', JSON.stringify({ aufrufe, angenommen, falsch }))
    expect(aufrufe).toBeGreaterThan(400)
    expect(angenommen).toBeGreaterThan(150)
    expect(falsch, beispiele.join('\n')).toBe(0)
  }, 60_000)

  it('w89: 60000 gleiche Zeilen nach einem fremden Eingriff - die Suche bleibt unter 2 Sekunden und ändert die genannte Zeile', async () => {
    const DATEI = Array.from({ length: 60000 }, () => '0;0;0')
    await writeFile(join(cwd, 'gleich.csv'), DATEI.join('\n') + '\n', 'utf8')
    const a = new Agent(neuerLauf())
    const h = hashAus((await a.ruf('read_file', { path: 'gleich.csv', start_line: 1000, end_line: 1299 })).output)
    await writeFile(join(cwd, 'gleich.csv'), [...DATEI, 'fremd'].join('\n') + '\n', 'utf8') // wie ein Befehl
    await a.ruf('read_file', { path: 'gleich.csv', start_line: 60001, end_line: 60001 })
    const t0 = Date.now()
    const r = await a.ruf('edit_file', { path: 'gleich.csv', start_line: 1150, end_line: 1150, expected_hash: h, new_content: '1;1;1' })
    const ms = Date.now() - t0
    expect(r.ok).toBe(true)
    expect((await platte('gleich.csv'))[1149]).toBe('1;1;1')
    expect(ms, `Suche dauerte ${ms} ms`).toBeLessThan(2000)
  }, 120_000)

  it('w89: Vorschau zeigt die verlegte Stelle auch, wenn es die genannten Nummern heute nicht mehr gibt', async () => {
    const DATEI = Array.from({ length: 40 }, (_, i) => `wert${i + 1}`)
    await writeFile(join(cwd, 'kurz.txt'), DATEI.join('\n') + '\n', 'utf8')
    const a = new Agent(neuerLauf())
    const h = hashAus((await a.ruf('read_file', { path: 'kurz.txt' })).output)
    // 20 Zeilen oben gelöscht: Zeile 38 der Anzeige ist heute Zeile 18, die Datei hat nur noch 20 Zeilen
    expect((await a.ruf('edit_file', { path: 'kurz.txt', start_line: 1, end_line: 20, new_content: '' })).ok).toBe(true)
    const args = { path: 'kurz.txt', start_line: 38, end_line: 38, expected_hash: h, new_content: 'ERSETZT' }
    a.ctx.readLedger!.current = { callId: 'vorschau', step: 3, antwort: 3 }
    const v = await previewEditFile(args, cwd, a.ctx.readLedger)
    expect(v?.startLine).toBe(18)
    expect(v?.oldText).toBe('wert38')
    const r = await a.ruf('edit_file', args)
    expect(r.ok).toBe(true)
    expect((await platte('kurz.txt'))[17]).toBe('ERSETZT')
  })

  it('w89: Windows-Zeilenenden (CRLF) - zwei Aufrufe in einer Antwort, der zweite wird verlegt, die Datei behält ihre Zeilenenden', async () => {
    const DATEI = Array.from({ length: 30 }, (_, i) => (i % 5 === 4 ? '}' : `wert${i + 1}`))
    await writeFile(join(cwd, 'win.txt'), DATEI.join('\r\n') + '\r\n', 'utf8')
    const a = new Agent(neuerLauf())
    const h = hashAus((await a.ruf('read_file', { path: 'win.txt' })).output)
    // eine Antwort, zwei Aufrufe: der zweite nennt noch die Nummern der Anzeige (Zeile 20 ist „}“, die gibt es sechsmal)
    a.antwort++
    a.ctx.readLedger!.current = { callId: 'w1', step: 2, antwort: a.antwort }
    expect((await dispatchTool('edit_file', { path: 'win.txt', start_line: 3, end_line: 3, expected_hash: h, new_content: 'neuA\nneuB\nneuC' }, a.ctx)).ok).toBe(true)
    a.ctx.readLedger!.current = { callId: 'w2', step: 2, antwort: a.antwort }
    const r = await dispatchTool('edit_file', { path: 'win.txt', start_line: 20, end_line: 20, expected_hash: h, new_content: '} // Ende' }, a.ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('auf Zeilen 22-22 korrigiert')
    const roh = await readFile(join(cwd, 'win.txt'), 'utf8')
    expect(roh).toBe([...DATEI.slice(0, 2), 'neuA', 'neuB', 'neuC', ...DATEI.slice(3, 19), '} // Ende', ...DATEI.slice(20)].join('\r\n') + '\r\n')
  })
})
