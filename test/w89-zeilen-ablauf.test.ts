// Welle 89 (Schritt 14, Nachmessung): der häufigste Ablauf eines Modells - ganze Datei lesen, in Antwort 1 oben etwas ändern (Zeilen verschieben
// sich), in den nächsten Antworten weiter unten ändern, jedes Mal mit der Prüfsumme der ganzen Anzeige von damals. Gemessen wird an erfundenem,
// wirklichkeitsnahem Quelltext (TypeScript, Python, CSS, HTML; test/w89-quelltext-reihe.ts), getrennt für drei nachgestellte „Modelle“:
//   alt         = nennt weiter die Nummern der alten Anzeige,
//   umgerechnet = rechnet die gemeldeten Verschiebungen richtig ein (alte Prüfsumme),
//   gemischt    = mal so, mal so (je Aufruf gewürfelt).
//   frisch      = nimmt Nummern und Prüfsumme aus der Zeile „Für die neuen Nummern gilt“, die das Ergebnis der Änderung davor nennt.
// Gezählt werden nur Aufrufe, bei denen sich die gemeinten Zeilen seit read_file verschoben haben: Ablehnungen (jede kostet eine Runde) und
// falsch überschriebene Zeilen - für das Vorgehen bis Welle 88 (unten nachgebaut) und für den Stand dieses Baums.
// Gemessen (400 Läufe ab Startwert 89000, je Modell 887 verschobene Aufrufe; „davor“ = Stand vor dieser Änderung, also Schritt 14 allein):
//                 bis Welle 88           davor                  jetzt
//   alt           878 falsch             880 abgelehnt, 0 f.    605 abgelehnt, 0 falsch
//   umgerechnet   0 abgelehnt, 0 f.      853 abgelehnt, 0 f.    611 abgelehnt, 0 falsch
//   gemischt      458 falsch             866 abgelehnt, 0 f.    625 abgelehnt, 0 falsch
//   frisch        -                      -                      4 abgelehnt, 0 falsch
// Nach der Gegenprobe (test/w89-gegenprobe-zwei-stellen.test.ts): alt 604, umgerechnet 610, gemischt 623 abgelehnt, weiter 0 falsch.
// Gegengeprüft mit drei weiteren Startwerten (500000, 720000, 910000; zusammen 5500 Läufe, je Modell rund 11700 verschobene Aufrufe): 0 falsch.
// Nicht eingebaut, weil in der Messung falsche Stellen getroffen wurden: die Form allein (Einfügen nach Einrückung, Klammer-Bilanz), eine einzelne
// ähnliche Zeile allein, Zeilen, die mehrfach in der Datei stehen, und „wie bisher in diesem Lauf“ (beim gemischten Modell jede zweite falsch).
// Ausschließlich frei erfundene Testdaten (Regel 5a); fester Startwert, also jedes Mal dieselbe Reihe.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { hashLines, hashText } from '@core/tools/hash'
import { findFuzzyHashRange } from '@core/tools/edit_file'
import { ReadLedger } from '@core/context/read-ledger'
import { previewEditFile } from '@core/tools/preview'
import { ablehnungsArt } from '@core/werkzeug-zahlen'
import type { ToolContext } from '@core/types'
import { aenderung, quelltext, SPRACHEN, zufall, type Aenderung, type Zufall } from './w89-quelltext-reihe'

let cwd: string
beforeAll(async () => { cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89a-')) })
afterAll(async () => { await rm(cwd, { recursive: true, force: true }) })

/** frisch = nimmt Nummern und Prüfsumme aus der Zeile „Für die neuen Nummern gilt“ des letzten Ergebnisses (sonst wie umgerechnet). */
export type Modell = 'alt' | 'umgerechnet' | 'gemischt' | 'frisch'
/** stur = wiederholt nach einer Ablehnung denselben Aufruf unverändert; verrechnet = rechnet nur die letzte Verschiebung ein (Rechenfehler). */
export type Eigenart = '' | 'stur' | 'verrechnet'
interface Zeile { id: number; text: string }
export interface Zahlen {
  aufrufe: number; verschoben: number
  abgelehnt: number; falsch: number; verlegt: number // Stand dieses Baums (nur verschobene Aufrufe)
  vorAbgelehnt: number; vorFalsch: number // Vorgehen bis Welle 88
  zweiterVersuch: number; zweiterOk: number; dritter: number
  frischGenannt: number // Ergebnisse mit der Zeile „Für die neuen Nummern gilt“
  verlauf: number; verlaufFalsch: number // Regel „wie bisher in diesem Lauf“ (nicht eingebaut): so oft hätte sie entschieden / davon falsch
  nachArt: Record<string, { n: number; abgelehnt: number }>
}
const leer = (): Zahlen => ({ aufrufe: 0, verschoben: 0, abgelehnt: 0, falsch: 0, verlegt: 0, vorAbgelehnt: 0, vorFalsch: 0, zweiterVersuch: 0, zweiterOk: 0, dritter: 0, frischGenannt: 0, verlauf: 0, verlaufFalsch: 0, nachArt: {} })
const ersetze = (lines: string[], start: number, end: number, neu: string[]): string[] => [...lines.slice(0, start - 1), ...neu, ...lines.slice(end)]
const gleich = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

/** Vorgehen bis Welle 88 für eine Zeilen-Änderung: wo wird geändert (oder gar nicht)? */
function bisher(lines: string[], start: number, end: number, expected: string, unveraendert: boolean): { start: number; end: number } | null {
  if (end > lines.length || start > lines.length + 1) return null
  if (hashLines(lines.slice(start - 1, end)) === expected) return { start, end }
  const f = findFuzzyHashRange(lines, start, end, expected)
  if (f) return { start: f.start, end: f.end }
  return unveraendert ? { start, end } : null
}

/** Ein Lauf: lesen, dann mehrere Antworten mit je einer Änderung, meist von oben nach unten. */
async function lauf(nr: number, r: Zufall, modell: Modell, eigenart: Eigenart, z: Zahlen, beispiele: string[]): Promise<void> {
  const sprache = SPRACHEN[nr % SPRACHEN.length]!
  const q = quelltext(r, sprache)
  const name = `ablauf-${modell}${eigenart}-${nr}.${sprache}`
  const abs = join(cwd, name)
  const ctx = { cwd, commandTimeoutSec: 15, maxOutputLines: 5000, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger: new ReadLedger() } as ToolContext
  ctx.readLedger!.setContextCheck(() => true) // alle Ergebnisse stehen noch im Verlauf
  let naechste = 1
  let datei: Zeile[] = q.lines.map((text) => ({ id: naechste++, text }))
  let schritt = 0
  const ruf = async (tool: string, args: Record<string, unknown>): Promise<{ ok: boolean; output: string }> => {
    ctx.readLedger!.current = { callId: `c${nr}-${++schritt}`, step: schritt }
    return dispatchTool(tool, args, ctx)
  }
  const platte = async (): Promise<string[]> => (await readFile(abs, 'utf8')).split('\n').slice(0, -1)
  /** Anzeige der ganzen Datei: Prüfsumme und je Zeile die Nummer von damals; letzteDelta = Verschiebung, die das letzte Ergebnis genannt hat. */
  let anzeige = { hash: '', nummer: new Map<number, number>() }
  let gelesen = anzeige // die Anzeige aus read_file (für „verschoben“; nur beim Modell „frisch“ eine andere als anzeige)
  let letzteDelta = 0
  /** bisheriges Verhalten in diesem Lauf (alte Nummern ja/nein) - nur für die Zählung der nicht eingebauten Regel */
  const bisherAlt = new Set<boolean>()
  const nummernIn = (anz: typeof anzeige, k: Aenderung): { start: number; end: number } | null => {
    const nummern = (k.end >= k.start ? datei.slice(k.start - 1, k.end) : datei.slice(Math.max(0, k.start - 2), k.start)).map((zl) => anz.nummer.get(zl.id))
    if (!nummern.length || nummern.some((x, i) => x === undefined || x !== nummern[0]! + i)) return null
    const s = k.end >= k.start ? nummern[0]! : k.start === 1 ? 1 : nummern[0]! + 1
    return { start: s, end: s + (k.end - k.start) }
  }
  const liesGanz = async (): Promise<void> => {
    const out = (await ruf('read_file', { path: name, start_line: 1, end_line: datei.length })).output // Dateien der Reihe haben höchstens 300 Zeilen
    anzeige = gelesen = { hash: /^hash\(1-\d+\)=([0-9a-f]{8})$/m.exec(out)![1]!, nummer: new Map(datei.map((zl, i) => [zl.id, i + 1])) }
  }
  await writeFile(abs, q.lines.join('\n') + '\n', 'utf8')
  await liesGanz()
  // Stellen der Änderungen: meist von oben nach unten
  const stellen = Array.from({ length: 3 + Math.floor(r() * 4) }, () => r()).sort((a, b) => a - b)
  if (r() < 0.25) stellen.sort(() => r() - 0.5)
  for (const anteil of stellen) {
    const texte = datei.map((zl) => zl.text)
    const mitte = 1 + Math.floor(anteil * texte.length)
    let a: Aenderung | null = null
    let alt = { start: 0, end: 0 }
    for (let versuch = 0; versuch < 6 && !a; versuch++) {
      const k = aenderung(r, q.namen, texte, Math.max(1, mitte - 8), Math.min(texte.length, mitte + 12))
      if (!k) continue
      // das Modell kennt die Stelle aus der Anzeige von damals: alle gemeinten Zeilen standen dort beisammen (Einfügen: die Naht)
      const nr = nummernIn(anzeige, k)
      if (!nr || !nummernIn(gelesen, k)) continue
      alt = nr
      a = k
    }
    if (!a) continue
    const verschoben = nummernIn(gelesen, a)!.start !== a.start // seit read_file verschoben
    const nimmtAlt = modell === 'alt' || (modell === 'gemischt' && r() < 0.5) // frisch: die Nummern der Anzeige, die es zuletzt genannt bekam (die sind die von jetzt)
    let genannt = nimmtAlt ? alt : { start: a.start, end: a.end }
    let gemeint = { start: a.start, end: a.end }
    if (eigenart === 'verrechnet' && verschoben && letzteDelta !== 0 && alt.start + letzteDelta !== a.start && alt.start + letzteDelta >= 1) {
      // Rechenfehler des Modells: nur die zuletzt gemeldete Verschiebung eingerechnet - es nennt Zeilen, die es nicht meint
      genannt = { start: alt.start + letzteDelta, end: alt.end + letzteDelta }
    }
    const soll = ersetze(texte, gemeint.start, gemeint.end, a.neu)
    const args = { path: name, start_line: genannt.start, end_line: genannt.end, expected_hash: anzeige.hash, new_content: a.neu.join('\n') }
    const unv = ctx.readCache!.get(abs) === hashText(texte.join('\n') + '\n')
    const b = bisher(texte, genannt.start, genannt.end, anzeige.hash, unv)
    z.aufrufe++
    const art = (z.nachArt[a.art] ??= { n: 0, abgelehnt: 0 })
    if (verschoben) {
      z.verschoben++
      art.n++
      if (!b) z.vorAbgelehnt++
      else if (!gleich(ersetze(texte, b.start, b.end, a.neu), soll)) z.vorFalsch++
    }
    let res = await ruf('edit_file', args)
    if (!res.ok) {
      if (verschoben) { z.abgelehnt++; art.abgelehnt++ }
      if (verschoben && bisherAlt.size === 1) { z.verlauf++; if (!bisherAlt.has(nimmtAlt)) z.verlaufFalsch++ }
      z.zweiterVersuch++
      if (eigenart === 'stur') res = await ruf('edit_file', args)
      else {
        // die Ablehnung zeigt die Stellen mit Prüfsumme: das Modell nimmt die gemeinte
        const von = gemeint.end >= gemeint.start ? gemeint.start : Math.max(1, gemeint.start - 1)
        const bis = gemeint.end >= gemeint.start ? gemeint.end : Math.min(texte.length, gemeint.start)
        const m = new RegExp(`^hash\\(${von}-${bis}\\)=([0-9a-f]{8})$`, 'm').exec(res.output)
        if (m) res = await ruf('edit_file', { ...args, start_line: gemeint.start, end_line: gemeint.end, expected_hash: m[1]! })
      }
      if (res.ok) z.zweiterOk++
      else if (eigenart === 'stur') { z.dritter++; res = await ruf('edit_file', args) }
    }
    if (verschoben) bisherAlt.add(nimmtAlt)
    if (res.ok) {
      if (res.output.includes('automatisch um')) z.verlegt++
      letzteDelta = a.neu.length - (a.end - a.start + 1)
      const nach = await platte()
      if (gleich(nach, soll)) {
        datei.splice(gemeint.start - 1, gemeint.end - gemeint.start + 1, ...a.neu.map((text) => ({ id: naechste++, text })))
        const f = /^Für die neuen Nummern gilt:\nhash\((\d+)-(\d+)\)=([0-9a-f]{8})$/m.exec(res.output)
        if (f) z.frischGenannt++
        if (f && modell === 'frisch') anzeige = { hash: f[3]!, nummer: new Map(datei.slice(Number(f[1]) - 1, Number(f[2])).map((zl, i) => [zl.id, Number(f[1]) + i])) }
      } else {
        z.falsch++
        if (beispiele.length < 12 && !eigenart) beispiele.push(`FALSCH ${name} (${a.art}, genannt ${genannt.start}-${genannt.end}, gemeint ${gemeint.start}-${gemeint.end}): ${res.output.split('\n')[0]}\n   alt: ${texte.slice(gemeint.start - 1, gemeint.end).join(' ⏎ ')}\n   neu: ${a.neu.join(' ⏎ ')}`)
        datei = nach.map((text) => ({ id: naechste++, text }))
        await liesGanz()
      }
    } else {
      // nichts geändert: das Modell liest neu
      await liesGanz()
    }
  }
}

export async function reihe(modell: Modell, eigenart: Eigenart, laeufe: number, start: number, beispiele: string[] = []): Promise<Zahlen> {
  const z = leer()
  for (let i = 0; i < laeufe; i++) await lauf(i, zufall(start + i), modell, eigenart, z, beispiele)
  return z
}
const kurz = (z: Zahlen): string => `verschoben ${z.verschoben} von ${z.aufrufe} | bis Welle 88: abgelehnt ${z.vorAbgelehnt}, falsch ${z.vorFalsch} | dieser Baum: abgelehnt ${z.abgelehnt}, falsch ${z.falsch}, verlegt ${z.verlegt}, zweiter Versuch ${z.zweiterOk}/${z.zweiterVersuch}${z.dritter ? `, dritter ${z.dritter}` : ''}, frische Prüfsumme genannt ${z.frischGenannt}, Regel Verlauf ${z.verlaufFalsch} falsch von ${z.verlauf} | ${Object.entries(z.nachArt).map(([k, v]) => `${k} ${v.abgelehnt}/${v.n}`).join(', ')}`

/** Erfundene kleine Quelldatei für die festen Fälle. */
const QUELLE = [
  "import { lade } from './lager'",
  '',
  'export function summe(liste: number[]): number {',
  '  let gesamt = 0',
  '  for (const wert of liste) {',
  '    gesamt += wert',
  '  }',
  '  return gesamt',
  '}',
  '',
  'export function rabatt(preis: number, kunde: string): number {',
  '  const stufe = lade(kunde)',
  '  if (stufe > 2) {',
  '    return preis * 0.9',
  '  }',
  '  return preis',
  '}',
  '',
  'export function titel(name: string): string {',
  '  const sauber = name.trim()',
  '  return sauber.toUpperCase()',
  '}'
]
/** Ein Lauf an der festen Datei: gelesen, dann in Antwort 1 oben eine Zeile dazu (alles ab Zeile 6 rutscht um +1). */
async function fest(name: string): Promise<{ ctx: ToolContext; ruf: (tool: string, args: Record<string, unknown>, gleicheAntwort?: boolean) => Promise<{ ok: boolean; output: string }>; lies: () => Promise<string[]>; h: string; erste: string; stand: string[] }> {
  const abs = join(cwd, name)
  await writeFile(abs, QUELLE.join('\n') + '\n', 'utf8')
  const ctx = { cwd, commandTimeoutSec: 15, maxOutputLines: 400, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger: new ReadLedger() } as ToolContext
  ctx.readLedger!.setContextCheck(() => true)
  let antwort = 0
  let aufruf = 0
  const ruf = async (tool: string, args: Record<string, unknown>, gleicheAntwort = false): Promise<{ ok: boolean; output: string }> => {
    if (!gleicheAntwort) antwort++
    ctx.readLedger!.current = { callId: `${name}-${++aufruf}`, step: antwort, antwort }
    return dispatchTool(tool, { path: name, ...args }, ctx)
  }
  const lies = async (): Promise<string[]> => (await readFile(abs, 'utf8')).split('\n').slice(0, -1)
  const h = /^hash\(1-22\)=([0-9a-f]{8})$/m.exec((await ruf('read_file', {})).output)![1]!
  const erste = await ruf('edit_file', { start_line: 4, end_line: 4, expected_hash: h, new_content: '  let gesamt = 0\n  let anzahl = 0' })
  expect(erste.ok).toBe(true)
  return { ctx, ruf, lies, h, erste: erste.output, stand: [...QUELLE.slice(0, 4), '  let anzahl = 0', ...QUELLE.slice(4)] }
}
const BLOCK = '  const stufe = lade(kunde)\n  if (stufe > 3) {\n    return preis * 0.85'

describe('w89 Schritt 14: Ablauf „oben ändern, dann weiter unten“ - feste Fälle', () => {
  it('w89: alte Nummern und alte Prüfsumme, new_content ist die bearbeitete Fassung der gemeinten Zeilen -> ohne Nachfrage dorthin verlegt', async () => {
    const f = await fest('alt.ts')
    // gemeint sind die Zeilen 12-14 der Anzeige (jetzt 13-15); in 12-14 stünde jetzt der Funktionskopf mit
    const r = await f.ruf('edit_file', { start_line: 12, end_line: 14, expected_hash: f.h, new_content: BLOCK })
    expect(r.ok, r.output).toBe(true)
    expect(r.output).toContain('automatisch um +1 auf Zeilen 13-15 korrigiert')
    expect(ablehnungsArt(r.output)).toBe('verlegt')
    expect(await f.lies()).toEqual([...f.stand.slice(0, 12), ...BLOCK.split('\n'), ...f.stand.slice(15)])
  })

  it('w89: richtig umgerechnete Nummern und alte Prüfsumme -> ohne Nachfrage an den genannten Nummern (wie bis Welle 88)', async () => {
    const f = await fest('umgerechnet.ts')
    const args = { start_line: 13, end_line: 15, expected_hash: f.h, new_content: BLOCK }
    // die Erlaubnis-Karte zeigt dieselbe Stelle
    f.ctx.readLedger!.current = { callId: 'vorschau', step: 9, antwort: 9 }
    expect((await previewEditFile({ path: 'umgerechnet.ts', ...args }, cwd, f.ctx.readLedger))?.startLine).toBe(13)
    const r = await f.ruf('edit_file', args)
    expect(r.ok, r.output).toBe(true)
    expect(r.output).not.toContain('automatisch')
    expect(await f.lies()).toEqual([...f.stand.slice(0, 12), ...BLOCK.split('\n'), ...f.stand.slice(15)])
  })

  it('w89: nichts unterscheidet die Stellen (Einfügen) -> einmal Nachfrage; derselbe Aufruf noch einmal geht ohne Schleife weiter', async () => {
    const f = await fest('nochmal.ts')
    const args = { start_line: 21, end_line: 20, expected_hash: f.h, new_content: '  const kurz = name.slice(0, 40)' }
    const erst = await f.ruf('edit_file', args)
    expect(erst.ok).toBe(false)
    expect(erst.output).toContain('kann zwei Stellen meinen')
    expect(erst.output).toContain('Stelle 2 – was jetzt vor Zeile 21 ist (derselbe Aufruf noch einmal ändert diese Stelle):')
    expect(Math.max(...erst.output.split('\n').slice(1).map((l) => l.length))).toBeLessThan(120) // die Ankündigung steht in einer kurzen Zeile (lange werden gekürzt)
    // in DERSELBEN Antwort hat das Modell die Nachfrage noch nicht gesehen: bleibt abgelehnt
    expect((await f.ruf('edit_file', args, true)).ok).toBe(false)
    expect(await f.lies()).toEqual(f.stand)
    // die Erlaubnis-Karte der nächsten Antwort zeigt schon die angekündigte Stelle
    f.ctx.readLedger!.current = { callId: 'vorschau', step: 9, antwort: 9 }
    expect((await previewEditFile({ path: 'nochmal.ts', ...args }, cwd, f.ctx.readLedger))?.startLine).toBe(21)
    // nächste Antwort, unverändert: die Nachfrage hat beide Stellen mit den Nummern von jetzt gezeigt und gesagt, was dieser Aufruf ändert
    const zweit = await f.ruf('edit_file', args)
    expect(zweit.ok, zweit.output).toBe(true)
    expect(zweit.output.split('\n')[0]).toContain('(unverändert wiederholt: geändert wie angekündigt vor Zeile 21)')
    expect(await f.lies()).toEqual([...f.stand.slice(0, 20), '  const kurz = name.slice(0, 40)', ...f.stand.slice(20)])
  })

  it('w89: die Wiederholung gilt nur für genau diesen Aufruf im selben Dateistand und solange die Nachfrage im Verlauf steht', async () => {
    const args = { start_line: 21, end_line: 20, expected_hash: '', new_content: '  const kurz = name.slice(0, 40)' }
    // anderer Inhalt -> neue Nachfrage
    const a = await fest('nochmal-a.ts')
    expect((await a.ruf('edit_file', { ...args, expected_hash: a.h })).ok).toBe(false)
    expect((await a.ruf('edit_file', { ...args, expected_hash: a.h, new_content: '  const lang = name' })).ok).toBe(false)
    // Datei inzwischen geändert -> neue Nachfrage
    const b = await fest('nochmal-b.ts')
    expect((await b.ruf('edit_file', { ...args, expected_hash: b.h })).ok).toBe(false)
    expect((await b.ruf('edit_file', { old_text: "import { lade } from './lager'", new_content: "import { lade } from './lager2'" })).ok).toBe(true)
    expect((await b.ruf('edit_file', { ...args, expected_hash: b.h })).ok).toBe(false)
    // Nachfrage nicht mehr im Verlauf (zusammengefasst) -> neue Nachfrage
    const c = await fest('nochmal-c.ts')
    expect((await c.ruf('edit_file', { ...args, expected_hash: c.h })).ok).toBe(false)
    c.ctx.readLedger!.setContextCheck(() => false)
    expect((await c.ruf('edit_file', { ...args, expected_hash: c.h })).ok).toBe(false)
    expect(await c.lies()).toEqual(c.stand)
  })

  it('w89: zeigen die Hinweise auf Stelle 1, kündigt die Nachfrage Stelle 1 an - und die Wiederholung ändert sie', async () => {
    const f = await fest('neigung.ts')
    // Einfügen mit Einrückung 0 vor Zeile 19 der Anzeige (jetzt 20, vor „export function titel“); vor der jetzigen 19 (Leerzeile nach „}“) passt es auch,
    // vor Zeile 18 der Anzeige nicht - hier: Nummern der Anzeige 18 -> Stelle 1 ist vor 19, Stelle 2 vor 18 (dort stünde es vor der schließenden Klammer)
    const args = { start_line: 18, end_line: 17, expected_hash: f.h, new_content: 'const GRENZE = 40' }
    const erst = await f.ruf('edit_file', args)
    expect(erst.ok).toBe(false)
    expect(erst.output).toContain('jetzt vor Zeile 19 (derselbe Aufruf noch einmal ändert diese Stelle):')
    expect(erst.output).toContain('Stelle 2 – was jetzt vor Zeile 18 ist:')
    const zweit = await f.ruf('edit_file', args)
    expect(zweit.ok, zweit.output).toBe(true)
    expect(zweit.output.split('\n')[0]).toContain('automatisch um +1 auf vor Zeile 19 korrigiert; unverändert wiederholt: geändert wie angekündigt vor Zeile 19')
    expect(await f.lies()).toEqual([...f.stand.slice(0, 18), 'const GRENZE = 40', ...f.stand.slice(18)])
  })

  it('w89: das Ergebnis einer Änderung, die Zeilen verschiebt, nennt eine frische Prüfsumme für die neuen Nummern - mit ihr entsteht der Fall nicht', async () => {
    const f = await fest('frisch.ts')
    const zeilen = f.erste.split('\n')
    expect(zeilen[1]).toBe('Zeilen ab 6 (vorher ab 5) um +1 verschoben.')
    expect(zeilen[2]).toBe('Für die neuen Nummern gilt:')
    const frisch = /^hash\(1-23\)=([0-9a-f]{8})$/.exec(zeilen[3]!)![1]!
    expect(frisch).toBe(hashLines(f.stand))
    expect(frisch).not.toBe(f.h)
    // dasselbe Einfügen wie oben, jetzt mit den neuen Nummern und der frischen Prüfsumme: keine Nachfrage, kein Verlegen
    const r = await f.ruf('edit_file', { start_line: 22, end_line: 21, expected_hash: frisch, new_content: '  const kurz = name.slice(0, 40)' })
    expect(r.ok, r.output).toBe(true)
    expect(r.output.split('\n')[0]).toBe('bearbeitet: frisch.ts (Zeilen 22-21: 0 entfernt, 1 eingefuegt; jetzt 24 Zeilen)')
    expect(await f.lies()).toEqual([...f.stand.slice(0, 21), '  const kurz = name.slice(0, 40)', ...f.stand.slice(21)])
    // ohne Verschiebung (eine Zeile durch eine ersetzt) kommt die Zeile nicht
    const gleichLang = await f.ruf('edit_file', { old_text: '  let anzahl = 0', new_content: '  let anzahl = 1' })
    expect(gleichLang.output).not.toContain('Für die neuen Nummern gilt')
  })

  it('w89: multi_edit - Nachfrage mit Ankündigung, Wiederholung ohne Schleife, frische Prüfsumme im Ergebnis', async () => {
    const f = await fest('multi.ts')
    const edits = [{ start_line: 21, end_line: 20, expected_hash: f.h, new_content: '  const kurz = name.slice(0, 40)' }]
    const erst = await f.ruf('multi_edit', { edits })
    expect(erst.ok).toBe(false)
    expect(erst.output).toContain('Änderung 1: ')
    expect(erst.output).toContain('Stelle 2 – was jetzt vor Zeile 21 ist (derselbe Aufruf noch einmal ändert diese Stelle):')
    const zweit = await f.ruf('multi_edit', { edits })
    expect(zweit.ok, zweit.output).toBe(true)
    expect(zweit.output.split('\n')[0]).toContain('Änderung 1: unverändert wiederholt: geändert wie angekündigt vor Zeile 21.')
    const nach = [...f.stand.slice(0, 20), '  const kurz = name.slice(0, 40)', ...f.stand.slice(20)]
    expect(await f.lies()).toEqual(nach)
    expect(zweit.output).toContain(`Für die neuen Nummern gilt:\nhash(1-24)=${hashLines(nach)}`)
  })
})

describe('w89 Schritt 14: Ablauf „oben ändern, dann weiter unten“ an erfundenem Quelltext', () => {
  it('w89: Zufallsreihe alt / umgerechnet / gemischt / frisch - 0 falsch überschrieben, deutlich weniger Ablehnungen', async () => {
    const beispiele: string[] = []
    const LAEUFE = Number(process.env.W89_LAEUFE ?? 400)
    const START = Number(process.env.W89_START ?? 89_000)
    const fest = !process.env.W89_LAEUFE && !process.env.W89_START // die Zahlen unten gelten für die feste Reihe
    const erg: Record<string, Zahlen> = {}
    for (const m of ['alt', 'umgerechnet', 'gemischt', 'frisch'] as Modell[]) erg[m] = await reihe(m, '', LAEUFE, START, beispiele)
    for (const m of ['alt', 'umgerechnet', 'gemischt'] as Modell[]) erg[`${m} stur`] = await reihe(m, 'stur', LAEUFE, START, beispiele)
    for (const m of ['alt', 'umgerechnet'] as Modell[]) erg[`${m} verrechnet`] = await reihe(m, 'verrechnet', LAEUFE, START, beispiele)
    for (const [m, z] of Object.entries(erg)) console.info(`w89 Ablauf ${m}: ${kurz(z)}`)
    if (beispiele.length) console.info(beispiele.join('\n'))
    for (const m of ['alt', 'umgerechnet', 'gemischt', 'frisch']) {
      const z = erg[m]!
      expect(z.verschoben).toBeGreaterThan(LAEUFE * 2)
      // (1) Schutz: solange nur Forge geändert hat und das Modell eine der beiden Stellen meint, wird nie eine fremde Zeile überschrieben
      expect(z.falsch, `${m}\n${beispiele.join('\n')}`).toBe(0)
      // nach einer Nachfrage sitzt der zweite Versuch mit der gezeigten Prüfsumme immer
      expect(z.zweiterOk).toBe(z.zweiterVersuch)
      // jede Änderung, die Zeilen verschiebt, nennt die frische Prüfsumme
      expect(z.frischGenannt).toBeGreaterThan(z.verschoben * 0.9)
    }
    // bis Welle 88: alte Nummern überschrieben fast immer fremde Zeilen, umgerechnete gingen durch
    expect(erg.alt!.vorFalsch).toBeGreaterThan(erg.alt!.verschoben * 0.9)
    expect(erg.umgerechnet!.vorFalsch + erg.umgerechnet!.vorAbgelehnt).toBe(0)
    // (2) Ablehnungen: vor dieser Änderung 96 bis 99 von 100 verschobenen Aufrufen, jetzt rund 70 - und fast keine, wenn das Modell die frische Prüfsumme nimmt
    for (const m of ['alt', 'umgerechnet', 'gemischt']) expect(erg[m]!.abgelehnt, m).toBeLessThan(erg[m]!.verschoben * 0.75)
    expect(erg.frisch!.abgelehnt).toBeLessThan(erg.frisch!.verschoben * 0.02)
    // bearbeitete Zeilenblöcke (der häufigste Fall mit Inhalt) gehen zu mehr als zwei Dritteln ohne Nachfrage durch
    for (const m of ['alt', 'umgerechnet', 'gemischt']) expect(erg[m]!.nachArt.block!.abgelehnt, m).toBeLessThan(erg[m]!.nachArt.block!.n / 3)
    // (3) unverändert wiederholt: nie eine dritte Runde (vorher: jedes Mal wieder abgelehnt). Meinte das Modell die Nummern von jetzt, sitzt es fast immer;
    //     ein Modell, das alte Nummern meinte und die Nachfrage ganz übergeht, trifft die angekündigte Stelle - das ist der Preis, er wird gezählt
    for (const m of ['alt stur', 'umgerechnet stur', 'gemischt stur']) expect(erg[m]!.dritter, m).toBe(0)
    expect(erg['umgerechnet stur']!.falsch).toBeLessThan(erg['umgerechnet stur']!.verschoben * 0.01)
    // (4) Regel „wie bisher in diesem Lauf“: beim gemischten Modell träfe sie etwa jede zweite Stelle falsch -> nicht eingebaut
    expect(erg.gemischt!.verlaufFalsch).toBeGreaterThan(erg.gemischt!.verlauf * 0.3)
    if (fest) {
      // (5) Rechenfehler des Modells (nennt Zeilen, die es nicht meint): kaum mehr als vor dieser Änderung (dort 3 von 750), bis Welle 88 745 bzw. 166
      expect(erg['alt verrechnet']!.falsch).toBeLessThanOrEqual(5)
      expect(erg['umgerechnet verrechnet']!.falsch).toBeLessThanOrEqual(5)
    }
  }, 300_000)
})
