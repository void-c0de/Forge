// Welle 88 (Schritt 1 des Fahrplans, Teil b): ein Satz Zähler je Lauf - nur Zahlen. Schein-Lauf am Mock-Server mit fester Abfolge;
// jede Zahl wird gegen die Ereignisse des Laufs bzw. gegen die bekannte Abfolge nachgerechnet. Nur erfundene Daten im Temp-Ordner.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { RunEvent, RunOptions } from '@core/types'
import { estimateTokens } from '@core/context/tokens'
import { ablehnungsArt, addiereZahlen, leereZahlen, saubereZahlen, teileToken, UNBEKANNT, ZahlenSammler, laufStand } from '@core/werkzeug-zahlen'
import { trimOutput } from '@core/tools/output'
import { unbekanntesTool } from '@core/tools/registry'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w88z-')) })
afterEach(async () => { await srv?.close(); srv = undefined; await rm(cwd, { recursive: true, force: true }) })

const GEHEIM = 'ERFUNDENES_GEHEIMWORT_4711'
const DENKEN = 'Ich überlege kurz, welche Datei gemeint ist.'

describe('Welle 88: Zähler je Lauf (nur Zahlen)', () => {
  it('w88: Schein-Lauf mit fester Abfolge - alle Zähler stimmen, nichts außer Zahlen und festen Werkzeugnamen', async () => {
    const lang = 'x'.repeat(350)
    await writeFile(join(cwd, 'lang.txt'), `${lang}\nkurz ${GEHEIM}\n${lang}\n`)
    srv = await startMockServer([
      { reasoning: DENKEN, toolCalls: [{ name: 'read_file', arguments: { path: 'lang.txt' } }], usage: { prompt_tokens: 900, completion_tokens: 40 } },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'eins\nzwei\n' } }], usage: { prompt_tokens: 950, completion_tokens: 30 } },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'eins\nzwei\ndrei\n' } }], usage: { prompt_tokens: 980, completion_tokens: 30 } },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'neu.txt', old_text: 'gibt es hier nicht', new_content: 'vier' } }], usage: { prompt_tokens: 1000, completion_tokens: 20 } },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'neu.txt', start_line: 1, end_line: 1, expected_hash: 'falsch', new_content: 'EINS' } }], usage: { prompt_tokens: 1020, completion_tokens: 20 } },
      { toolCalls: [{ name: 'gibts_nicht_werkzeug', arguments: { geheim: GEHEIM } }], usage: { prompt_tokens: 1040, completion_tokens: 10 } },
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "for(let i=0;i<500;i++)console.log(i)"' } }], usage: { prompt_tokens: 1060, completion_tokens: 25 } },
      // nach Änderungen ohne verify hakt Forge nach - dafür liegen weitere Antworten bereit; gezählt wird, was wirklich abgerufen wurde
      ...Array.from({ length: 4 }, () => ({ content: 'Erledigt.', usage: { prompt_tokens: 1200, completion_tokens: 8 } }))
    ])
    const opts: RunOptions = {
      runId: 'r-w88', sessionId: 's-w88', cwd, mode: 'auto', messages: [], userInput: 'Arbeite die erfundene Liste ab.', maxToolRounds: 12, commandTimeoutSec: 30,
      maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false, loopGuard: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    const events: RunEvent[] = []
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    const z = (done as Extract<RunEvent, { type: 'done' }>).zahlen
    expect(z).toBeDefined()

    // je Werkzeug: Aufrufe, Fehler, Dauer und Ausgabe-Zeichen - nachgerechnet aus den Ereignissen des Laufs
    const erg = events.filter((e): e is Extract<RunEvent, { type: 'tool_result' }> => e.type === 'tool_result')
    expect(erg.map((e) => e.name)).toEqual(['read_file', 'write_file', 'write_file', 'edit_file', 'edit_file', 'gibts_nicht_werkzeug', 'run_command'])
    const soll: Record<string, { aufrufe: number; fehler: number; ms: number; zeichen: number }> = {}
    for (const e of erg) {
      const k = e.name === 'gibts_nicht_werkzeug' ? UNBEKANNT : e.name
      const w = (soll[k] ??= { aufrufe: 0, fehler: 0, ms: 0, zeichen: 0 })
      w.aufrufe++
      if (!e.ok) w.fehler++
      w.ms += e.durationMs
      w.zeichen += e.output.length
    }
    expect(z!.werkzeuge).toEqual(soll)
    expect(z!.werkzeuge['read_file']).toMatchObject({ aufrufe: 1, fehler: 0 })
    expect(z!.werkzeuge['write_file']).toMatchObject({ aufrufe: 2, fehler: 0 })
    expect(z!.werkzeuge['edit_file']).toMatchObject({ aufrufe: 2, fehler: 1 })
    expect(z!.werkzeuge[UNBEKANNT]).toMatchObject({ aufrufe: 1, fehler: 1 })
    expect(z!.werkzeuge['run_command']).toMatchObject({ aufrufe: 1, fehler: 0 })

    // Ablehnungen je Änderungsweg, erkannt am festen Anfang
    expect(z!.ablehnungen).toEqual({ edit_file: { abgelehnt: 1, hashPassteNicht: 1 }, [UNBEKANNT]: { unbekanntesTool: 1 } })

    // geschriebene Tokens: Summe = Summe der Antworten; Denken laut Runde 1; ohne Text gehen die übrigen Tokens an die Argumente
    const runden = srv.requests.map((r) => r.turn).filter((t) => !!t)
    const schluss = runden.filter((t) => t!.content).length
    expect(schluss).toBeGreaterThanOrEqual(1)
    expect(runden.length).toBe(7 + schluss)
    const denken = Math.min(40, estimateTokens(DENKEN))
    expect(z!.token.denken).toBe(denken)
    expect(z!.token.denken + z!.token.antwort + z!.token.argumente).toBe(runden.reduce((n, t) => n + t!.usage!.completion_tokens, 0))
    expect(z!.token.antwort).toBe(8 * schluss)
    expect(z!.token.argumente).toBe(40 - denken + 30 + 30 + 20 + 20 + 10 + 25)

    // write_file auf eine vorhandene Datei: einmal, 15 Bytes
    expect(z!.neuGeschrieben).toEqual({ anzahl: 1, bytes: 15 })
    // read_file kappte zwei Zeilen bei 300 Zeichen; Kürzungen je Art
    expect(z!.leseZeilenGekappt).toBe(2)
    expect(z!.kuerzungen).toEqual({ zeile: 2, zeilen: 1, zeichen: 0, datei: 1 })

    // nur Zahlen: kein Inhalt, kein Pfad, kein erfundener Werkzeugname
    const text = JSON.stringify(z)
    expect(text).not.toContain(GEHEIM)
    expect(text).not.toContain('gibts_nicht')
    expect(text).not.toContain('lang.txt')
    expect(text).not.toContain('neu.txt')
    const blaetter = (v: unknown): unknown[] => (v && typeof v === 'object' ? Object.values(v).flatMap(blaetter) : [v])
    expect(blaetter(z).every((v) => typeof v === 'number')).toBe(true)

    // die Zähler gehen genau einmal hinaus: mit dem Laufende - nicht in den Messwerten (die stehen im Chat), nicht in Zwischenständen
    expect(events.filter((e) => 'zahlen' in e)).toHaveLength(1)
    expect(JSON.stringify(events.filter((e) => e.type === 'telemetry' || e.type === 'context_stats'))).not.toContain('werkzeuge')
    expect((done as Extract<RunEvent, { type: 'done' }>).telemetry).not.toHaveProperty('zahlen')
  })

  it('w88: Ablehnung nur am festen Anfang - Text mitten in einer Ausgabe zählt nicht', () => {
    expect(ablehnungsArt('Edit abgelehnt in a.ts: nicht gefunden')).toBe('abgelehnt')
    expect(ablehnungsArt('multi_edit abgelehnt (nichts geschrieben): x')).toBe('abgelehnt')
    expect(ablehnungsArt('Hash-Konflikt in a.ts Zeilen 1-2: erwartet x, aktuell y.')).toBe('hashKonflikt')
    expect(ablehnungsArt(unbekanntesTool('frei_erfunden'))).toBe('unbekanntesTool')
    expect(ablehnungsArt('Nicht geschrieben: a.bin. Kein Text.')).toBe('nichtGeschrieben')
    expect(ablehnungsArt('bearbeitet: a.ts (Zeilen 1-1: 1 entfernt, 1 eingefuegt; jetzt 3 Zeilen) Hinweis: expected_hash ab12 passte nicht (Bereich hat cd34); da die Datei seit read_file unveraendert war, wurde trotzdem bearbeitet.\nhash(1-3)=ff')).toBe('hashPassteNicht')
    // Datei-Inhalt, der zufällig so klingt, ist keine Ablehnung
    expect(ablehnungsArt('001|Edit abgelehnt in a.ts\n002|Hash-Konflikt')).toBeNull()
    expect(ablehnungsArt('bearbeitet: a.ts (Zeilen 1-1: 1 entfernt, 1 eingefuegt; jetzt 3 Zeilen)\n1|Hinweis: expected_hash ab passte nicht (Bereich hat cd); da die Datei seit read_file unveraendert war, wurde trotzdem bearbeitet.')).toBeNull()
    expect(ablehnungsArt('geschrieben: a.ts (3 Zeilen)')).toBeNull()
  })

  it('w88: Token-Aufteilung ergibt immer die Summe; Addieren und Säubern lassen nur Zahlen durch', () => {
    expect(teileToken(100, 30, 0, 0)).toEqual({ denken: 30, antwort: 70, argumente: 0 })
    expect(teileToken(100, 30, 100, 300)).toEqual({ denken: 30, antwort: 17, argumente: 53 })
    expect(teileToken(10, 50, 5, 5)).toEqual({ denken: 10, antwort: 0, argumente: 0 })
    for (const [o, d, t, a] of [[7, 3, 1, 2], [999, 0, 13, 7], [1, 0, 1, 1]] as const) {
      const r = teileToken(o, d, t, a)
      expect(r.denken + r.antwort + r.argumente).toBe(o)
    }
    const s = new ZahlenSammler()
    s.setzeBekannt(['read_file'])
    s.werkzeug('read_file', true, 12.4, 'abc')
    s.werkzeug('irgendwas vom Modell', false, 1, 'x')
    s.kuerzung('zeile', 3)
    const a = s.stand()
    expect(Object.keys(a.werkzeuge).sort()).toEqual([UNBEKANNT, 'read_file'].sort())
    expect(addiereZahlen(a, a).werkzeuge['read_file']).toEqual({ aufrufe: 2, fehler: 0, ms: 24, zeichen: 6 })
    expect(addiereZahlen(leereZahlen(), a)).toEqual(a)
    // Fremdes von der Platte: Texte und unpassende Schlüssel fallen weg
    const roh = { werkzeuge: { read_file: { aufrufe: 2, fehler: 'x', ms: -5, zeichen: 3.6, pfad: '/irgendwo' }, 'C:\\Ordner\\datei': { aufrufe: 1 } }, token: { denken: 'viel' }, notiz: 'Text' }
    expect(saubereZahlen(roh)).toEqual({ ...leereZahlen(), werkzeuge: { read_file: { aufrufe: 2, fehler: 0, ms: 0, zeichen: 4 } } })
  })

  it('w88: trimOutput zählt Kürzungen, die Ausgabe bleibt Byte für Byte gleich', () => {
    const roh = ['a'.repeat(301), 'b'.repeat(300), ...Array.from({ length: 200 }, (_, i) => `zeile ${i}`)].join('\n')
    const gezaehlt: [string, number][] = []
    const mit = trimOutput(roh, 50, 600, false, (art, n) => gezaehlt.push([art, n]))
    expect(mit).toBe(trimOutput(roh, 50, 600))
    expect(gezaehlt).toEqual([['zeile', 1], ['zeilen', 1], ['zeichen', 1]])
    const nichts: unknown[] = []
    trimOutput('kurz\nund gut', 50, 2000, false, (art, n) => nichts.push([art, n]))
    expect(nichts).toEqual([])
  })

  it('w88: Stand des Laufs - vier kurze Kennungen, Leeres fällt weg', () => {
    expect(laufStand({ serverBau: 'b6123-abcdef1', denkstufe: 'high', build: 120, hotfix: 2, commit: 'dd6bfb4' })).toEqual({ serverStand: 'b6123-abcdef1', denkstufe: 'high', forgeBuild: '120.2', commit: 'dd6bfb4' })
    expect(laufStand({ build: 0 })).toEqual({ forgeBuild: '0' })
    expect(laufStand({ serverBau: 'x'.repeat(100) + ' mit Text/Pfad', denkstufe: 5 }).serverStand).toHaveLength(40)
    expect(laufStand({})).toEqual({})
  })
})
