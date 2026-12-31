// Umbau, Teil „Eingabe“: Rechenteile ohne Oberflaeche - Messwerte je Auftrag, Aufteilung des Kontexts, Hoehe des Textfelds, Suche im Chat,
// Etappen-Zeile, Freigabe-Fragen. Nur erfundene Daten.
import { describe, expect, it } from 'vitest'
import { kontextTeile, laufZahlen } from '../src/core/lauf-zahlen'
import { nachgereicht, RunTelemetryTracker } from '../src/core/telemetry'
import type { ChatMessage, RunTask, RunTelemetry } from '../src/core/types'
import { feldMass, unterschied } from '../src/renderer/src/lib/feldhoehe'
import { stellen, suche } from '../src/renderer/src/lib/chatsuche'
import { dauer, seit } from '../src/renderer/src/lib/dauer'
import { etappenStand } from '../src/renderer/src/components/eingabe/Etappen'
import { freigabeFrage } from '../src/core/freigabe'
import { tausend, zahlenVon } from '../src/renderer/src/components/eingabe/Statuszeile'

const m = (role: ChatMessage['role'], content: string, o: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1, ...o })
const req = (cachedTokens: number, newTokens: number, rereadTokens: number, call?: string) => ({ promptTokens: cachedTokens + newTokens + rereadTokens, cachedTokens, newTokens, rereadTokens, reason: 'erfunden', ...(call ? { call } : {}) })

describe('Messwerte je Auftrag', () => {
  it('Durchschnitt = geschriebene Tokens durch Schreibzeit, ohne Einlesen; Summen über alle Anfragen', () => {
    const t = new RunTelemetryTracker(1000)
    t.recordRequest(req(0, 4000, 0))
    t.recordLlmRound({ prefillMs: 3000, thinkingMs: 2000, outputMs: 3000, outTokens: 400, firstTokenMs: 3100 })
    t.recordTool('read_file', 500)
    t.recordTool('verify', 1500)
    t.recordRequest(req(4000, 500, 500))
    t.recordLlmRound({ prefillMs: 500, thinkingMs: 0, outputMs: 5000, outTokens: 400, firstTokenMs: 600 })
    const z = laufZahlen(t.zwischenstand(20_000))!
    expect(z).toMatchObject({ schnitt: 80, runden: 2, ersteMs: 3100, modellMs: 13_500, werkzeugMs: 2000, ausCache: 4000, neu: 4500, doppelt: 500, geschrieben: 800, gesamt: 9800, cachePct: 44 })
    expect(t.zwischenstand().requests).toBeUndefined() // die Einzelanfragen kommen erst mit dem Laufende
    expect(t.finish().requests).toHaveLength(2)
  })
  it('was nach dem Laufende dazukommt (Lernen), zählt in den Summen mit', () => {
    const t = new RunTelemetryTracker()
    t.recordRequest(req(100, 10, 0))
    t.recordRequest(req(100, 20, 5, 'Lernen'))
    expect(nachgereicht(t)).toMatchObject({ cachedTokens: 200, newTokens: 30, rereadTokens: 5 })
  })
  it('nichts gemessen = kein Wert, nie eine erfundene Zahl', () => {
    expect(laufZahlen(undefined)).toBeNull()
    expect(laufZahlen({ rounds: 0 } as RunTelemetry)).toBeNull()
    const alt: RunTelemetry = { totalMs: 9000, prefillMs: 1000, thinkingMs: 1000, outputMs: 1000, toolsMs: 0, verifyMs: 0, rounds: 3, toolCalls: 0, cacheHitPct: 71 }
    expect(laufZahlen(alt)).toMatchObject({ schnitt: null, geschrieben: null, gesamt: null, ausCache: null, ersteMs: null, cachePct: 71, runden: 3 })
  })
  it('gilt der laufende Auftrag, sobald er eine Runde hinter sich hat, sonst der letzte dieses Chats', () => {
    const t = (rounds: number): RunTelemetry => ({ totalMs: 1, prefillMs: 0, thinkingMs: 0, outputMs: 0, toolsMs: 0, verifyMs: 0, rounds, toolCalls: 0 })
    const s = { session: { id: 's', runRecords: { alt: { status: 'success', endedAt: 5, telemetry: t(7) } } }, activeRunId: 'neu', runs: [{ runId: 'fremd', sessionId: 'x', startedAt: 99 }], runTelemetry: { neu: t(0), fremd: t(9) } } as never as Parameters<typeof zahlenVon>[0]
    expect(zahlenVon(s)?.rounds).toBe(7)
    expect(zahlenVon({ ...s, runTelemetry: { ...s.runTelemetry, neu: t(1) } })?.rounds).toBe(1)
    expect(zahlenVon({ ...s, session: null, activeRunId: null })).toBeNull()
  })
})

describe('Aufteilung des Kontexts', () => {
  it('Systemanweisung, Werkzeuge, gelesene Dateien, Gespräch - zusammen immer genau der belegte Kontext', () => {
    const p = kontextTeile([
      m('system', 'S'.repeat(3500)), m('user', 'U'.repeat(350)),
      m('assistant', '', { toolCalls: [{ id: 'a', name: 'read_file', arguments: { path: 'x' } }, { id: 'b', name: 'run_command', arguments: { command: 'y' } }] }),
      m('tool', 'D'.repeat(7000), { toolCallId: 'a' }), m('tool', 'A'.repeat(700), { toolCallId: 'b' })
    ], 1000, 8600)!
    expect(p.system + p.tools + p.files + p.talk).toBe(8600)
    expect(p.files).toBeGreaterThan(p.system)
    expect(p.system).toBeCloseTo(p.tools, -2)
    expect(p.talk).toBeGreaterThan(0)
  })
  it('ohne belegten Kontext keine Aufteilung', () => { expect(kontextTeile([m('user', 'x')], 10, 0)).toBeUndefined() })
})

describe('Höhe des Textfelds', () => {
  const f = (o: Partial<Parameters<typeof feldMass>[0]>) => feldMass({ text: 24, zeile: 24, fenster: 900, fest: null, klein: false, absaetze: 1, ...o })
  it('eine Zeile, wächst mit dem Text bis zu einem Drittel des Fensters, dann scrollt es innen', () => {
    expect(f({})).toMatchObject({ hoehe: 24, rollt: false, pfeil: false })
    expect(f({ text: 72 })).toMatchObject({ hoehe: 72, rollt: false, pfeil: false })
    expect(f({ text: 960 })).toMatchObject({ hoehe: 288, rollt: true, pfeil: true, zeilen: 40 })
    expect(f({ text: 960, fenster: 300 }).hoehe).toBe(120) // auch im kleinen Fenster fünf Zeilen
  })
  it('Pfeil ab vier Zeilen; verkleinert genau die erste Zeile, nie eine Scrollleiste', () => {
    expect(f({ text: 72 }).pfeil).toBe(false)
    expect(f({ text: 96 }).pfeil).toBe(true)
    expect(f({ text: 960, klein: true, absaetze: 40 })).toEqual({ hoehe: 24, rollt: false, gekuerzt: true, pfeil: true, zeilen: 40 })
    expect(f({ klein: true })).toMatchObject({ gekuerzt: false, pfeil: false })
  })
  it('von Hand gezogen: bis 70 % der Fensterhöhe', () => {
    expect(f({ fest: 400 })).toMatchObject({ hoehe: 400, rollt: false })
    expect(f({ fest: 5000 }).hoehe).toBe(630)
  })
  it('beim Tippen wird nur das geänderte Stück ersetzt', () => {
    expect(unterschied('Hallo Welt', 'Hallo liebe Welt')).toEqual({ start: 6, weg: 0, dazu: 'liebe ' })
    expect(unterschied('aaa', 'aa')).toEqual({ start: 2, weg: 1, dazu: '' })
    for (const [a, b] of [['', 'x'], ['abc', ''], ['abab', 'ab'], ['ein Text', 'mein Text!']] as const) { const u = unterschied(a, b); expect(a.slice(0, u.start) + u.dazu + a.slice(u.start + u.weg)).toBe(b) }
  })
})

describe('Suche im offenen Chat', () => {
  it('findet in Nachrichten und Antworten, nicht in Werkzeug-Ausgaben und Hinweisen an das Modell', () => {
    const l = [m('user', 'Wo ist die Tür?\n\n[Harness] Erkannte Stichwörter: Tür'), m('assistant', 'Die tür ist zu. Tür auf?'), m('tool', 'Tür Tür'), m('user', '[Harness] Tür')]
    expect(suche(l, 'TÜR').map((x) => `${x.index}:${x.nr}`)).toEqual(['0:0', '1:0', '1:1'])
    expect(suche(l, '  ')).toEqual([])
    expect(stellen('aaaa', 'aa')).toEqual([0, 2])
  })
})

describe('Texte', () => {
  it('Dauer in Worten', () => {
    expect([1100, 1000, 52_000, 82_000, 60_000, 7_500_000].map(dauer)).toEqual(['1,1 Sek.', '1 Sek.', '52 Sek.', '1 Min. 22 Sek.', '1 Min.', '2 Std. 5 Min.'])
    expect(seit(14_900)).toBe('14 Sek.')
  })
  it('große Zahlen kurz', () => { expect([820, 36_700, 131_072, 1_200_000].map(tausend)).toEqual(['820', '36,7 Tsd.', '131 Tsd.', '1,2 Mio.']) })
  it('Etappen-Zeile: laufende, sonst nächste offene, am Ende die letzte', () => {
    const t = (...st: RunTask['status'][]): RunTask[] => st.map((status, i) => ({ id: String(i), title: `E${i + 1}`, status, files: [] }))
    // Welle 91: dazu, welche Etappe die Anzeige als laufend zeichnet; sind alle fertig, steht das im Titel
    expect(etappenStand(t('done', 'running', 'open'))).toEqual({ nr: 2, von: 3, titel: 'E2', laufend: 1 })
    expect(etappenStand(t('done', 'open'))).toEqual({ nr: 2, von: 2, titel: 'E2', laufend: 1 })
    expect(etappenStand(t('done', 'failed'))).toEqual({ nr: 2, von: 2, titel: 'E2', laufend: -1 })
    expect(etappenStand(t('done', 'done'))).toEqual({ nr: 2, von: 2, titel: 'Alle Etappen fertig', laufend: -1 })
    expect(etappenStand([])).toBeNull()
  })
  it('Freigaben fragen in Alltagssprache und zeigen, worum es geht', () => {
    const c = (name: string, args: Record<string, unknown>) => freigabeFrage({ id: 'x', name, arguments: args })
    expect(c('run_command', { command: 'npm test' })).toEqual({ frage: 'Darf Forge diesen Befehl ausführen?', was: 'npm test' })
    expect(c('edit_file', { path: 'src/zeit.ts' })).toEqual({ frage: 'Darf Forge zeit.ts ändern?', was: 'src/zeit.ts', datei: 'src/zeit.ts' })
    expect(c('web_search', { query: 'wetter' }).frage).toBe('Darf Forge im Internet suchen?')
    expect(c('mcp_kalender', { tag: 3 })).toEqual({ frage: 'Darf Forge das Werkzeug „mcp_kalender“ benutzen?', was: 'Tag: 3' })
    expect(c('verify', {})).toEqual({ frage: 'Darf Forge diese Prüfung ausführen?', was: 'Prüfbefehl des Projekts' })
    expect(c('crawl_site', { url: 'https://doku.example/api/', max_pages: 50, depth: 2 })).toEqual({ frage: 'Darf Forge Seiten von dieser Website speichern?', was: 'https://doku.example/api/\nHöchstens Seiten: 50\nTiefe: 2' })
  })
})
