// Welle 88, unabhängige Gegenprobe zu den Zählern (Schritt 1 des Fahrplans, Teil b): Grenzfälle, die falsche Zahlen ergeben könnten.
// Nur erfundene Daten im eigenen Temp-Ordner; kein Modell, kein Netz.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolContext } from '@core/types'
import { dispatchTool, ALL_TOOLS } from '@core/tools/registry'
import { addiereZahlen, leereZahlen, saubereZahlen, UNBEKANNT, ZahlenSammler } from '@core/werkzeug-zahlen'
import { leseZahlen, verbucheZahlen, ZAHLEN_DATEI } from '../src/main/werkzeug-zahlen'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w88g-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })

const sammler = (): ZahlenSammler => { const s = new ZahlenSammler(); s.setzeBekannt(ALL_TOOLS.map((t) => t.name)); return s }
const ctxMit = (s: ZahlenSammler, extra: Partial<ToolContext> = {}): ToolContext =>
  ({ cwd, commandTimeoutSec: 20, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), zahlen: s, ...extra }) as ToolContext

/** Ein Werkzeug wirklich ausführen und sein Ergebnis so zählen, wie es der Lauf tut (recordTool). */
async function rufe(s: ZahlenSammler, name: string, args: Record<string, unknown>, extra: Partial<ToolContext> = {}): Promise<string> {
  const r = await dispatchTool(name, args, ctxMit(s, extra))
  s.werkzeug(name, r.ok, 1, r.output)
  return r.output
}

describe('Welle 88 Gegenprobe: Zähler', () => {
  it('w88: Datei- und Ordnernamen, die wie eine Ablehnung anfangen, zählen nicht als Ablehnung (grep, list_files)', async () => {
    // erfundene Dateien, deren Name genau so anfängt wie die festen Ergebnis-Anfänge
    for (const n of ['Hash-Konflikt.md', 'Edit abgelehnt.txt', 'Unbekanntes Tool.md', 'Nicht geschrieben.md', 'multi_edit abgelehnt.md']) await writeFile(join(cwd, n), 'suchwort hier\n')
    const s = sammler()
    const ausgaben = [
      await rufe(s, 'grep', { pattern: 'suchwort' }),
      await rufe(s, 'grep', { pattern: 'suchwort', glob: 'Hash*' }),
      await rufe(s, 'list_files', { path: '.' })
    ]
    expect(ausgaben.join('\n')).not.toContain('Unbekanntes Tool:') // alle drei Werkzeuge gibt es wirklich
    // Voraussetzung der Probe: mindestens eine Ausgabe beginnt wirklich mit einem der festen Anfänge
    expect(ausgaben.some((a) => /^(Hash-Konflikt|Edit abgelehnt|Unbekanntes Tool|Nicht geschrieben|multi_edit abgelehnt)/.test(a))).toBe(true)
    const z = s.stand()
    expect(z.ablehnungen).toEqual({})
    // und das bekannte Werkzeug bleibt unter seinem Namen (nicht unter „unbekannt“)
    expect(z.werkzeuge[UNBEKANNT]).toBeUndefined()
    expect(z.werkzeuge['grep']?.aufrufe).toBe(2)
    expect(z.werkzeuge['list_files']?.aufrufe).toBe(1)
  })

  it('w88: die echten Ablehnungen der Änderungswege zählen weiter - je Weg, je Art', async () => {
    await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
    const s = sammler()
    await rufe(s, 'read_file', { path: 'a.txt' })
    expect(await rufe(s, 'edit_file', { path: 'a.txt', old_text: 'gibt es nicht', new_content: 'x' })).toMatch(/^Edit abgelehnt/)
    expect(await rufe(s, 'multi_edit', { path: 'a.txt', edits: [{ old_text: 'gibt es nicht', new_content: 'x' }] })).toMatch(/^multi_edit abgelehnt/)
    expect(await rufe(s, 'frei_erfunden', {})).toMatch(/^Unbekanntes Tool/)
    expect(s.stand().ablehnungen).toEqual({ edit_file: { abgelehnt: 1 }, multi_edit: { abgelehnt: 1 }, [UNBEKANNT]: { unbekanntesTool: 1 } })
  })

  it('w88: ein Befehl bzw. eine Suche wird je Kürzung genau einmal gezählt (kein Doppelzählen über dispatchTool)', async () => {
    const s = sammler()
    // 500 kurze Zeilen: nur Zeilen ausgelassen (Auslagern aus: sonst käme „datei“ dazu)
    await rufe(s, 'run_command', { command: 'node -e "for(let i=0;i<500;i++)console.log(i)"' }, { spillLogs: false })
    expect(s.stand().kuerzungen).toEqual({ zeile: 0, zeilen: 1, zeichen: 0, datei: 0 })
    // wenige, sehr lange Zeilen: drei gekappte Zeilen, sonst nichts
    const t = sammler()
    await rufe(t, 'run_command', { command: 'node -e "for(let i=0;i<3;i++)console.log(String(i).repeat(900))"' }, { spillLogs: false })
    expect(t.stand().kuerzungen).toEqual({ zeile: 3, zeilen: 0, zeichen: 0, datei: 0 })
    // read_file ist nicht beteiligt: die gekappten Zeilen eines Befehls zählen nicht als Lese-Zeilen
    expect(t.stand().leseZeilenGekappt).toBe(0)
    // grep mit vielen Treffern: höchstens je Art einmal
    await mkdir(join(cwd, 'viel'))
    await writeFile(join(cwd, 'viel', 'treffer.txt'), Array.from({ length: 900 }, (_, i) => `suchwort ${i} ${'y'.repeat(40)}`).join('\n'))
    const g = sammler()
    await rufe(g, 'grep', { pattern: 'suchwort', path: 'viel', max_results: 900 })
    const k = g.stand().kuerzungen
    expect(k.zeilen).toBeLessThanOrEqual(1)
    expect(k.zeichen).toBeLessThanOrEqual(1)
    expect(k.zeilen + k.zeichen).toBeGreaterThanOrEqual(1)
  })

  it('w88: Namen wie „constructor“ oder „__proto__“ verfälschen nichts - weder beim Zählen noch aus der Datei', async () => {
    // ohne Namensliste (z. B. ein Zähler außerhalb des Agenten) gilt jeder Name - auch diese zwei
    const s = new ZahlenSammler()
    s.werkzeug('constructor', false, 5, 'abc')
    s.werkzeug('__proto__', true, 5, 'abc')
    s.werkzeug('read_file', true, 5, 'abc')
    const z = s.stand()
    expect((Object as unknown as Record<string, unknown>)['aufrufe']).toBeUndefined() // nichts an globalen Objekten verändert
    expect(({} as Record<string, unknown>)['aufrufe']).toBeUndefined()
    expect(z.werkzeuge['read_file']).toEqual({ aufrufe: 1, fehler: 0, ms: 5, zeichen: 3 })
    const blaetter = (v: unknown): unknown[] => (v && typeof v === 'object' ? Object.values(v).flatMap(blaetter) : [v])
    expect(blaetter(z).every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true)
    expect(Object.values(z.werkzeuge).reduce((n, w) => n + w.aufrufe, 0)).toBe(3)

    // Datei von der Platte mit solchen Schlüsseln: Summe bleibt aus endlichen Zahlen, nie NaN, nie ein Absturz
    const roh = JSON.parse('{"werkzeuge":{"constructor":{"aufrufe":2},"__proto__":{"aufrufe":7},"read_file":{"aufrufe":1}},"ablehnungen":{"constructor":{"abgelehnt":1}}}') as unknown
    const sauber = saubereZahlen(roh)
    expect(Object.getPrototypeOf(sauber.werkzeuge)).toBe(Object.prototype)
    const summe = addiereZahlen(addiereZahlen(leereZahlen(), sauber), sauber)
    expect(blaetter(summe).every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true)
    expect(JSON.stringify(summe)).not.toContain('null')
    expect(summe.werkzeuge['read_file']?.aufrufe).toBe(2)

    await writeFile(join(cwd, ZAHLEN_DATEI), JSON.stringify({ version: 1, laeufe: 1, seit: 5, zuletzt: 5, summe: roh, letzter: roh }))
    expect(verbucheZahlen(cwd, z, 9)).toBe(true)
    const d = leseZahlen(cwd)
    expect(d.laeufe).toBe(2)
    expect(blaetter(d).every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true)
  })
})
