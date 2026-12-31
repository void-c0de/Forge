// Welle 89 (Schritt 14): Verschobene Zeilen finden statt fremde Zeilen überschreiben. Nennt das Modell nach einer eigenen Änderung noch die
// Zeilennummern der alten Anzeige (mit deren Prüfsumme), trifft die Änderung die gemeinten Zeilen oder wird abgelehnt - nie fremde Zeilen.
// Ausschließlich frei erfundene Testdaten (Regel 5a).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { hashLines } from '@core/tools/hash'
import { ReadLedger } from '@core/context/read-ledger'
import { ablehnungsArt } from '@core/werkzeug-zahlen'
import type { ToolContext } from '@core/types'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })
/** Jeder Aufruf ist eine eigene Antwort des Modells (es hat das Ergebnis des vorigen gesehen) - außer mit gleicheAntwort. */
let runde = 0
const rufe = (tool: string, args: Record<string, unknown>, ctx: ToolContext, gleicheAntwort = false): ReturnType<typeof dispatchTool> => {
  if (!gleicheAntwort) runde++
  if (ctx.readLedger) ctx.readLedger.current = { callId: `c${runde}-${Math.random()}`, step: runde }
  return dispatchTool(tool, args, ctx)
}
const neuerLauf = (): ToolContext => {
  const readLedger = new ReadLedger()
  return { cwd, commandTimeoutSec: 15, maxOutputLines: 400, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger } as ToolContext
}
/** Erfundene Datei: 60 eindeutige Zeilen, dazwischen gleiche („}“) und leere. */
const DATEI = Array.from({ length: 60 }, (_, i) => (i % 6 === 4 ? '}' : i % 6 === 5 ? '' : `wert${i + 1} = ${i * 3}`))
const anlegen = async (z: string[] = DATEI): Promise<void> => { await writeFile(join(cwd, 'liste.txt'), z.join('\n') + '\n', 'utf8') }
const lies = async (): Promise<string[]> => (await readFile(join(cwd, 'liste.txt'), 'utf8')).split('\n').slice(0, -1)
const hashAus = (out: string): string => /^hash\(\d+-\d+\)=([0-9a-f]{8})$/m.exec(out)![1]!
const ZWANZIG = Array.from({ length: 20 }, (_, i) => `neu${i + 1}`)

describe('w89 Schritt 14: verschobene Zeilen', () => {
  it('w89: Bereich um 20 verschoben (Prüfsumme des Bereichs steht genau einmal in der Datei) -> dorthin verlegt', async () => {
    await anlegen()
    const ctx = neuerLauf()
    await rufe('read_file', { path: 'liste.txt' }, ctx)
    // Forge fügt oben 20 Zeilen ein
    expect((await rufe('edit_file', { path: 'liste.txt', start_line: 3, end_line: 2, new_content: ZWANZIG.join('\n') }, ctx)).ok).toBe(true)
    // das Modell nennt die alten Nummern 31-33 mit deren Prüfsumme
    const r = await rufe('edit_file', { path: 'liste.txt', start_line: 31, end_line: 33, expected_hash: hashLines(DATEI.slice(30, 33)), new_content: 'ERSETZT' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('auf Zeilen 51-53 korrigiert')
    expect(ablehnungsArt(r.output)).toBe('verlegt') // die Messlatte zählt es
    const erwartet = [...DATEI.slice(0, 2), ...ZWANZIG, ...DATEI.slice(2, 30), 'ERSETZT', ...DATEI.slice(33)]
    expect(await lies()).toEqual(erwartet) // 0 fremde Zeilen überschrieben
  })

  it('w89: Teil einer Anzeige, Block um 20 verschoben -> die Änderung wandert mit', async () => {
    await anlegen()
    const ctx = neuerLauf()
    const anzeige = await rufe('read_file', { path: 'liste.txt', start_line: 30, end_line: 45 }, ctx)
    const h = hashAus(anzeige.output)
    expect((await rufe('edit_file', { path: 'liste.txt', start_line: 3, end_line: 2, new_content: ZWANZIG.join('\n') }, ctx)).ok).toBe(true)
    // Zeile 41 ist „}“ (gibt es zehnmal), 42 ist leer: nur die Anzeige sagt, welche gemeint sind
    expect(DATEI[40]).toBe('}')
    const r = await rufe('edit_file', { path: 'liste.txt', start_line: 41, end_line: 42, expected_hash: h, new_content: '} // Ende' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('auf Zeilen 61-62 korrigiert')
    expect(await lies()).toEqual([...DATEI.slice(0, 2), ...ZWANZIG, ...DATEI.slice(2, 40), '} // Ende', ...DATEI.slice(42)])
  })

  it('w89: multi_edit mit falscher Prüfsumme meldet es (vorher: still geändert)', async () => {
    await anlegen()
    const ctx = neuerLauf()
    await rufe('read_file', { path: 'liste.txt' }, ctx)
    const r = await rufe('multi_edit', { path: 'liste.txt', edits: [{ start_line: 1, end_line: 1, expected_hash: hashLines([DATEI[0]!]), new_content: 'A' }, { start_line: 7, end_line: 7, expected_hash: 'deadbeef', new_content: 'B' }] }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output.split('\n')[0]).toMatch(/Änderung 2: Hinweis: expected_hash deadbeef passte nicht \(Bereich hat [0-9a-f]{8}\); da die Datei seit read_file unveraendert war, wurde trotzdem bearbeitet\.$/)
    // und eine verlegte Änderung wird genannt
    await anlegen()
    const ctx2 = neuerLauf()
    await rufe('read_file', { path: 'liste.txt' }, ctx2)
    await rufe('edit_file', { path: 'liste.txt', start_line: 3, end_line: 2, new_content: ZWANZIG.join('\n') }, ctx2)
    const v = await rufe('multi_edit', { path: 'liste.txt', edits: [{ start_line: 31, end_line: 33, expected_hash: hashLines(DATEI.slice(30, 33)), new_content: 'ERSETZT' }] }, ctx2)
    expect(v.ok).toBe(true)
    expect(v.output.split('\n')[0]).toContain('Änderung 1: Bereich anhand expected_hash automatisch um +20 auf Zeilen 51-53 korrigiert')
    expect(await lies()).toEqual([...DATEI.slice(0, 2), ...ZWANZIG, ...DATEI.slice(2, 30), 'ERSETZT', ...DATEI.slice(33)])
  })

  it('w89: Änderung innerhalb der Anzeige, Ziel dahinter -> Ablehnung mit beiden Stellen statt Erfolg; der zweite Versuch sitzt', async () => {
    await anlegen()
    const ctx = neuerLauf()
    const h = hashAus((await rufe('read_file', { path: 'liste.txt' }, ctx)).output)
    // eigene Änderung in der Anzeige: Zeile 10 wird zu drei Zeilen (+2)
    expect((await rufe('edit_file', { path: 'liste.txt', start_line: 10, end_line: 10, expected_hash: h, new_content: 'a\nb\nc' }, ctx)).ok).toBe(true)
    const stand = await lies()
    // davor: Nummern gelten weiter -> wird geändert
    const davor = await rufe('edit_file', { path: 'liste.txt', start_line: 2, end_line: 2, expected_hash: h, new_content: 'ZWEI' }, ctx)
    expect(davor.ok).toBe(true)
    stand[1] = 'ZWEI'
    // dahinter: 31 kann die alte Zeile 31 (jetzt 33) oder die jetzige Zeile 31 meinen
    const r = await rufe('edit_file', { path: 'liste.txt', start_line: 31, end_line: 31, expected_hash: h, new_content: 'X' }, ctx)
    expect(r.ok).toBe(false)
    expect(r.output.startsWith('Edit abgelehnt in liste.txt: ')).toBe(true)
    expect(r.output).toContain(`33|${DATEI[30]}`)
    expect(r.output).toContain(`31|${DATEI[28]}`)
    expect(r.output.split('\n').length).toBeLessThanOrEqual(8) // kurzer Ausschnitt
    expect(await lies()).toEqual(stand) // nichts geschrieben
    // zweiter Versuch mit der Prüfsumme der gemeinten Stelle
    const h33 = new RegExp('^hash\\(33-33\\)=([0-9a-f]{8})$', 'm').exec(r.output)![1]!
    const zweit = await rufe('edit_file', { path: 'liste.txt', start_line: 33, end_line: 33, expected_hash: h33, new_content: 'X' }, ctx)
    expect(zweit.ok).toBe(true)
    stand[32] = 'X'
    expect(await lies()).toEqual(stand)
  })

  it('w89: gleiche Zeile „}“ steht nach dem Verschieben zufällig wieder an der alten Nummer -> Rückfrage mit beiden Stellen, nie still die falsche', async () => {
    const z = ['a', 'b', '}', 'c', 'd', 'e', 'f', 'g', 'h', '}', 'i']
    await anlegen(z)
    const ctx = neuerLauf()
    const h = hashAus((await rufe('read_file', { path: 'liste.txt', start_line: 10, end_line: 10 }, ctx)).output)
    // 7 Zeilen einfügen: die gezeigte „}“ steht jetzt in 17, in Zeile 10 steht die andere (gleiche Prüfsumme)
    await rufe('edit_file', { path: 'liste.txt', start_line: 1, end_line: 0, new_content: 'n1\nn2\nn3\nn4\nn5\nn6\nn7' }, ctx)
    const stand = await lies()
    expect(stand[9]).toBe('}')
    const r = await rufe('edit_file', { path: 'liste.txt', start_line: 10, end_line: 10, expected_hash: h, new_content: '} // zu' }, ctx)
    expect(r.ok).toBe(false)
    expect(r.output).toContain('jetzt 17-17')
    expect(await lies()).toEqual(stand)
    // gemeint war die gezeigte Zeile: Nummer der Stelle 1
    expect((await rufe('edit_file', { path: 'liste.txt', start_line: 17, end_line: 17, expected_hash: h, new_content: '} // zu' }, ctx)).ok).toBe(true)
    stand[16] = '} // zu'
    expect(await lies()).toEqual(stand)
  })

  it('w89: mehrere Aufrufe in EINER Antwort mit den Nummern derselben Anzeige -> jeder trifft seine Zeilen, ohne Rückfrage', async () => {
    await anlegen()
    const ctx = neuerLauf()
    const h = hashAus((await rufe('read_file', { path: 'liste.txt' }, ctx)).output)
    // drei Aufrufe, von oben nach unten; der erste macht aus einer Zeile drei, der zweite löscht zwei - das Modell sieht dazwischen nichts
    const a = await rufe('edit_file', { path: 'liste.txt', start_line: 10, end_line: 10, expected_hash: h, new_content: 'a\nb\nc' }, ctx)
    const b = await rufe('edit_file', { path: 'liste.txt', start_line: 20, end_line: 21, expected_hash: h, new_content: '' }, ctx, true)
    const c = await rufe('edit_file', { path: 'liste.txt', start_line: 35, end_line: 36, expected_hash: h, new_content: '} // fünfunddreißig' }, ctx, true) // Zeile 35 ist „}“, 36 leer
    expect([a.ok, b.ok, c.ok]).toEqual([true, true, true])
    expect(await lies()).toEqual([...DATEI.slice(0, 9), 'a', 'b', 'c', ...DATEI.slice(10, 19), ...DATEI.slice(21, 34), '} // fünfunddreißig', ...DATEI.slice(36)])
    // dasselbe mit multi_edit in derselben Antwort wie ein edit_file davor
    await anlegen()
    const ctx2 = neuerLauf()
    const h2 = hashAus((await rufe('read_file', { path: 'liste.txt' }, ctx2)).output)
    await rufe('edit_file', { path: 'liste.txt', start_line: 10, end_line: 10, expected_hash: h2, new_content: 'a\nb\nc' }, ctx2)
    const m = await rufe('multi_edit', { path: 'liste.txt', edits: [{ start_line: 20, end_line: 21, expected_hash: h2, new_content: '' }, { start_line: 35, end_line: 36, expected_hash: h2, new_content: '} // fünfunddreißig' }] }, ctx2, true)
    expect(m.ok).toBe(true)
    expect(await lies()).toEqual([...DATEI.slice(0, 9), 'a', 'b', 'c', ...DATEI.slice(10, 19), ...DATEI.slice(21, 34), '} // fünfunddreißig', ...DATEI.slice(36)])
  })

  it('w89: ein Befehl hat die Datei zwischendurch verändert, die Anzeige steht unverändert tiefer -> verlegt statt abgelehnt', async () => {
    await anlegen()
    const ctx = neuerLauf()
    const h = hashAus((await rufe('read_file', { path: 'liste.txt', start_line: 30, end_line: 45 }, ctx)).output)
    await anlegen([...ZWANZIG, ...DATEI]) // fremder Eingriff (wie run_command)
    const r = await rufe('edit_file', { path: 'liste.txt', start_line: 41, end_line: 41, expected_hash: h, new_content: '} // Ende' }, ctx)
    expect(r.ok).toBe(true)
    expect(await lies()).toEqual([...ZWANZIG, ...DATEI.slice(0, 40), '} // Ende', ...DATEI.slice(41)])
  })

  it('w89: Prüfsumme passt auf mehrere Stellen, aber nicht auf die genannte -> abgelehnt statt „trotzdem bearbeitet“', async () => {
    const z = ['a', '}', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', '}', 'q']
    await anlegen(z)
    const ctx: ToolContext = { ...neuerLauf(), readLedger: undefined } // auch ohne Lese-Buch
    await rufe('read_file', { path: 'liste.txt' }, ctx)
    const r = await rufe('edit_file', { path: 'liste.txt', start_line: 10, end_line: 10, expected_hash: hashLines(['}']), new_content: 'X' }, ctx)
    expect(r.ok).toBe(false)
    expect(r.output).toContain('2 anderen Stellen')
    expect(await lies()).toEqual(z)
  })
})
