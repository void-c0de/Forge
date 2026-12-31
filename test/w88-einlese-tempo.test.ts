// Welle 88 (Schritt 1 des Fahrplans, Teile c und d): Ergebniszeile des Benchmarks mit allen Messfeldern und das Skript einlese-tempo.mjs.
// Das Skript wird hier NUR gegen den Mock-Server geprüft (kein Modell, kein Netz); es startet nie einen Server. Nur erfundene Daten.
import { describe, it, expect, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startMockServer, type MockServer } from './mock-server'
import { leereZahlen, type WerkzeugZahlen } from '../src/core/werkzeug-zahlen'
import { verbucheZahlen } from '../src/main/werkzeug-zahlen'

const root = resolve(import.meta.dirname, '..')
interface Messung { ziel: number; ok: boolean; tokens?: number; ausCache?: number; ms?: number; tokensProSek?: number; geschaetzt?: boolean; status?: number; fehler?: string }
interface Tempo {
  STANDARD_GROESSEN: number[]
  parseArgs(argv: string[]): { url: string; model: string; groessen: number[]; out: string; timeout: number }
  lokaleUrl(url: string): string
  erfundenerText(zeichen: number, saat: number, kennung?: string): string
  messeAlle(o: { url: string; model: string; groessen: number[]; timeout?: number; kennung?: string }): Promise<{ at: string; model: string; zeichenJeToken: number; messungen: Messung[] }>
  tabelle(e: { messungen: Messung[] }): string
}
interface Bench {
  MESS_FELDER: string[]
  ergebnisZeile(basis: Record<string, unknown>, lauf: unknown, zahlen: unknown, commitErsatz?: string | null): Record<string, unknown>
  leseLaufZahlen(dir: string): WerkzeugZahlen | null
}
const tempo = async (): Promise<Tempo> => (await import(pathToFileURL(join(root, 'scripts', 'einlese-tempo.mjs')).href)) as Tempo
const bench = async (): Promise<Bench> => (await import(pathToFileURL(join(root, 'scripts', 'bench-forge.mjs')).href)) as Bench

let srv: MockServer | undefined
const dirs: string[] = []
afterEach(async () => { await srv?.close(); srv = undefined; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('Welle 88: Einlese-Tempo (nur gegen den Mock-Server)', () => {
  it('w88: drei erfundene Texte, je Größe Tokens je Sekunde - Zahlen stimmen mit dem, was der Server meldet', async () => {
    const m = await tempo()
    expect(m.STANDARD_GROESSEN).toEqual([8000, 32000, 64000])
    srv = await startMockServer(Array.from({ length: 4 }, () => ({ content: 'x' })))
    const erg = await m.messeAlle({ url: srv.url, model: 'erfunden-modell', groessen: m.STANDARD_GROESSEN, kennung: 'test' })
    expect(srv.requests).toHaveLength(4) // Probe + drei Größen
    expect(erg.model).toBe('erfunden-modell')
    expect(erg.messungen.map((x) => x.ziel)).toEqual([8000, 32000, 64000])
    for (const [i, x] of erg.messungen.entries()) {
      expect(x.ok).toBe(true)
      expect(x.geschaetzt).toBe(false)
      // Größe trifft das Ziel auf 5 % (die Probe hat gemessen, wie viele Zeichen ein Token sind)
      expect(Math.abs(x.tokens! + x.ausCache! - x.ziel) / x.ziel).toBeLessThan(0.05)
      // der Mock liest 4.000 Tokens je Sekunde ein (prompt_ms = Tokens x 0,25)
      expect(x.tokensProSek).toBe(4000)
      // fast nichts aus dem Cache: jeder Text beginnt mit einer eigenen Kennung
      expect(x.ausCache!).toBeLessThan(50)
      const body = srv.requests[i + 1]!.body as { max_tokens?: number; stream?: boolean; messages?: { role: string; content: string }[] }
      expect(body.max_tokens).toBe(1)
      expect(body.stream).toBe(false)
      expect(body.messages).toHaveLength(1)
      expect(body.messages![0]!.content.startsWith(`Messung test-${i + 1}.`)).toBe(true)
    }
    // Ergebnis: nur Zahlen, Wahrheitswerte, Zeitstempel und der Modellname
    const blaetter = (v: unknown): unknown[] => (v && typeof v === 'object' ? Object.values(v).flatMap(blaetter) : [v])
    expect(blaetter(erg.messungen).every((v) => typeof v === 'number' || typeof v === 'boolean')).toBe(true)
    expect(m.tabelle(erg).split('\n')).toHaveLength(5)
  })

  it('w88: Server ohne Einlese-Zeit = geschätzt; Text passt nicht in den Kontext = Zeile „nicht gemessen“, der Rest läuft weiter', async () => {
    const m = await tempo()
    srv = await startMockServer([
      { content: 'x' },
      { content: 'x', timings: false },
      { status: 400, errorBody: { error: { code: 400, message: 'the request exceeds the available context size', type: 'exceed_context_size_error' } } },
      { content: 'x' }
    ])
    const erg = await m.messeAlle({ url: srv.url, model: 'erfunden-modell', groessen: [500, 1000, 1500], kennung: 'test' })
    expect(erg.messungen[0]).toMatchObject({ ziel: 500, ok: true, geschaetzt: true })
    expect(erg.messungen[1]).toMatchObject({ ziel: 1000, ok: false, status: 400 })
    expect(erg.messungen[1]!.fehler).toContain('context size')
    expect(erg.messungen[2]).toMatchObject({ ziel: 1500, ok: true, geschaetzt: false })
    expect(m.tabelle(erg)).toContain('nicht gemessen')
  })

  it('w88: antwortet schon die Probe nicht, bricht das Skript mit einem Satz ab', async () => {
    const m = await tempo()
    srv = await startMockServer([{ status: 503, errorBody: { error: 'lädt noch' } }])
    await expect(m.messeAlle({ url: srv.url, model: 'erfunden-modell', groessen: [500], kennung: 'test' })).rejects.toThrow(/hat die Probe nicht beantwortet \(503\)/)
  })

  it('w88: nur dieser Rechner - fremde Adressen werden abgelehnt, bevor irgendetwas gesendet wird', async () => {
    const m = await tempo()
    expect(m.lokaleUrl('http://127.0.0.1:8080/v1')).toBe('http://127.0.0.1:8080')
    expect(m.lokaleUrl('http://localhost:9000')).toBe('http://localhost:9000')
    for (const fremd of ['https://api.beispiel.example', 'http://192.168.1.20:8080', 'http://127.0.0.1.beispiel.example', 'https://127.0.0.1:8080', 'kein-url']) {
      expect(() => m.lokaleUrl(fremd)).toThrow()
      await expect(m.messeAlle({ url: fremd, model: 'x', groessen: [100] })).rejects.toThrow()
    }
    expect(() => m.parseArgs(['--starte-server'])).toThrow(/Unbekannte Angabe/)
    expect(m.parseArgs(['--groessen', '100,200']).groessen).toEqual([100, 200])
  })

  it('w88: das Skript kann gar keinen Server starten - kein Prozess-Start im Quelltext; der Text ist auf jedem Rechner derselbe', async () => {
    const quelle = readFileSync(join(root, 'scripts', 'einlese-tempo.mjs'), 'utf8')
    expect(quelle).not.toMatch(/child_process|spawn|exec\(|execFile|fork\(/)
    expect(quelle).not.toMatch(/https:\/\//)
    const m = await tempo()
    const t = m.erfundenerText(2000, 7, 'fest')
    expect(t.length).toBe(2006)
    expect(createHash('sha256').update(t, 'utf8').digest('hex').slice(0, 16)).toBe('fef72c0f7509367e')
    expect(t).not.toMatch(/[\r\n]/)
    expect(m.erfundenerText(2000, 7, 'fest')).toBe(t)
    expect(m.erfundenerText(2000, 8, 'fest')).not.toBe(t)
  })
})

describe('Welle 88: Ergebniszeile des Benchmarks', () => {
  const BASIS = { task: 'mini', variant: null, seed: 1, mock: true, off: [], passed: 2, failed: 1, steps: 5, verifyRounds: 2, verifyGreen: true, durationSec: 3.2, tokens: 900, rounds: 6, reasoningTokens: 40, memory: [], memoryFrom: null, status: 'success', error: null, at: '2026-01-01T00:00:00.000Z' }

  it('w88: alle Messfelder stehen in der Zeile (0 fehlend), die bisherigen Felder davor unverändert', async () => {
    const b = await bench()
    const dir = mkdtempSync(join(tmpdir(), 'forge-w88-zeile-'))
    dirs.push(dir)
    const z: WerkzeugZahlen = { ...leereZahlen(), werkzeuge: { write_file: { aufrufe: 3, fehler: 0, ms: 12, zeichen: 90 } }, token: { denken: 40, antwort: 10, argumente: 300 }, neuGeschrieben: { anzahl: 1, bytes: 120 } }
    expect(verbucheZahlen(dir, z)).toBe(true)
    const lauf = { cacheHitPct: 84, cachedTokens: 5000, newTokens: 900, rereadTokens: 0, serverStand: 'b6123-abc', denkstufe: 'high', forgeBuild: '120.2', commit: 'dd6bfb4' }
    const zeile = b.ergebnisZeile(BASIS, lauf, b.leseLaufZahlen(dir))
    expect(b.MESS_FELDER).toEqual(['cacheHitPct', 'cachedTokens', 'newTokens', 'rereadTokens', 'serverStand', 'denkstufe', 'forgeBuild', 'commit', 'zahlen'])
    expect(b.MESS_FELDER.filter((f) => !(f in zeile) || zeile[f] === null || zeile[f] === undefined)).toEqual([])
    expect(Object.keys(zeile)).toEqual([...Object.keys(BASIS), ...b.MESS_FELDER])
    expect(zeile).toMatchObject({ ...BASIS, ...lauf, zahlen: z })
    // die Zähler in der Zeile nennen alles aus dem Fahrplan
    expect(Object.keys(zeile['zahlen'] as object).sort()).toEqual(['ablehnungen', 'kuerzungen', 'leseZeilenGekappt', 'neuGeschrieben', 'token', 'werkzeuge'])
    expect(JSON.parse(JSON.stringify(zeile))).toEqual(zeile) // als JSON-Zeile verlustfrei
  })

  it('w88: fehlt ein Wert, steht null da - nie ein fehlendes Feld; ein fehlender Commit kommt vom Arbeitsbaum', async () => {
    const b = await bench()
    const leer = b.ergebnisZeile(BASIS, null, null)
    expect(Object.keys(leer)).toEqual([...Object.keys(BASIS), ...b.MESS_FELDER])
    for (const f of b.MESS_FELDER) expect(leer[f]).toBeNull()
    expect(b.ergebnisZeile(BASIS, { cacheHitPct: 'viel', denkstufe: 7 }, null, 'abc1234')).toMatchObject({ cacheHitPct: null, denkstufe: null, commit: 'abc1234' })
    expect(b.ergebnisZeile(BASIS, { commit: 'dd6bfb4' }, null, 'abc1234')['commit']).toBe('dd6bfb4')
    expect(b.leseLaufZahlen(join(tmpdir(), 'forge-w88-gibt-es-nicht'))).toBeNull()
  })

  it('w88: der Benchmark baut seine Zeile mit ergebnisZeile, Forge reicht dafür „lauf“ heraus', () => {
    const skript = readFileSync(join(root, 'scripts', 'bench-forge.mjs'), 'utf8')
    expect(skript).toMatch(/const result = ergebnisZeile\(/)
    expect(skript).toContain("leseLaufZahlen(join(data, 'Forge'))")
    const e2e = readFileSync(join(root, 'src', 'main', 'e2e.ts'), 'utf8')
    expect(e2e).toContain('finish(0, { ok: true, steps: results, memory, reload, lauf })')
    for (const f of ['cacheHitPct', 'cachedTokens', 'newTokens', 'rereadTokens', 'serverStand', 'denkstufe', 'forgeBuild', 'commit']) expect(e2e).toContain(`${f}: `)
  })
})
