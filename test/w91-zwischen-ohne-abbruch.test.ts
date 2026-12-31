// Welle 91 „Nachricht im Lauf bricht nichts mehr ab“ (SPEC.md 3.18a): Schreibt der Benutzer, waehrend Forge nachdenkt oder Zwischentext
// schreibt, laeuft die Runde samt Werkzeug-Aufruf zu Ende; erst danach liest das Modell die Nachricht. Bis Welle 90 wurde dafuer abgeschnitten -
// der Gedanke stand halb im Chat und das Modell dachte neu. Nur „Jetzt senden“ (ausdruecklicher Knopf) und Stopp greifen sofort ein.
// Nur erfundene Daten, kein Modell (Mock-Server). Laeuft auch unter Windows.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import * as zwischen from '../src/core/zwischen'
import { visibleUserText, wieAngezeigt } from '../src/core/prompts/harness-display'
import { leseZeilen, liestSatz, wunschText } from '../src/core/zwischen'
import { HARNESS_INTERRUPTED_NOTE, HARNESS_STEER_PREFIX, HARNESS_ZWISCHEN_NOTE, HARNESS_ZWISCHEN_NOTE_ALT, type ChatMessage, type RunEvent, type RunOptions, type SteerMessage } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let nr = 0
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w91z-')); await writeFile(join(cwd, 'seite.txt'), 'Tabelle\n') })
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

type Msg = { role: string; content: string }
const GEDANKE = 'Erst sehe ich mir die erfundene Seite an, dann baue ich die Tabelle um. '.repeat(40)
const LIES = { toolCalls: [{ name: 'read_file', arguments: { path: 'seite.txt' } }] }
const schreibe = (path: string): Partial<MockTurn> => ({ toolCalls: [{ name: 'write_file', arguments: { path, content: 'x\n' } }] })
const FERTIG: MockTurn = { content: '## Fertig\n- Geändert: seite.txt' }

async function lauf(turns: MockTurn[], bei: (e: RunEvent, sag: (t: string) => void, agent: ForgeAgent) => void, over: Partial<RunOptions> = {}): Promise<{ ev: RunEvent[]; verlauf: ChatMessage[]; bodies: Msg[][]; status: string }> {
  srv = await startMockServer(turns)
  const agent = new ForgeAgent()
  const q: SteerMessage[] = []
  let k = 0
  const o: RunOptions = {
    runId: `w91z-${++nr}`, sessionId: `s-w91z-${nr}`, cwd, mode: 'auto', messages: [], userInput: 'Baue die Exportseite in seite.txt um.', maxToolRounds: 12, commandTimeoutSec: 10, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', stages: true, autoLearn: false, projectMemory: false, zwischenantwort: true,
    steer: { pending: () => q.length > 0, take: () => q.splice(0) }, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 } as RunOptions['model']
  }
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => { ev.push(e); bei(e, (t) => { q.push({ id: `st${++k}`, text: t }) }, agent) })
  const bodies = srv.requests.map((r) => r.body.messages as unknown as Msg[])
  // nur hinten angehaengt: jede Anfrage beginnt mit der vorigen (der Server liest nichts neu ein)
  for (let i = 1; i < bodies.length; i++) expect(bodies[i]!.slice(0, bodies[i - 1]!.length), `Anfrage ${i}`).toEqual(bodies[i - 1])
  return { ev, verlauf: ev.flatMap((e) => (e.type === 'message' ? [e.message] : [])), bodies, status: (ev.find((e) => e.type === 'done') as { status: string }).status }
}
const einmal = (wann: (e: RunEvent) => boolean, text: string): ((e: RunEvent, sag: (t: string) => void) => void) => { let schon = false; return (e, sag) => { if (!schon && wann(e)) { schon = true; sag(text) } } }
const denkt = (e: RunEvent): boolean => e.type === 'token' && e.channel === 'reasoning'
const schreibt = (e: RunEvent): boolean => e.type === 'token' && e.channel === 'content'
const assistenten = (v: ChatMessage[]): ChatMessage[] => v.filter((m) => m.role === 'assistant')
const abgeschnitten = (v: ChatMessage[]): number => assistenten(v).filter((m) => m.content.endsWith(HARNESS_INTERRUPTED_NOTE)).length

describe('Welle 91: eine Nachricht bricht das Nachdenken nicht ab', () => {
  it('der Gedanke bleibt ganz, sein Werkzeug-Aufruf läuft, danach wird geantwortet und im selben Schritt weitergearbeitet', async () => {
    const r = await lauf([
      { reasoning: GEDANKE, chunkDelayMs: 4, ...LIES },
      { content: 'Die Seite kenne ich jetzt, als Nächstes kommt die Tabelle.', ...schreibe('seite.txt') },
      FERTIG
    ], einmal(denkt, 'Wie weit bist du?'))
    expect(r.status).toBe('success')
    expect(srv!.requests).toHaveLength(3) // keine Runde extra, kein zweiter Modellaufruf
    expect(abgeschnitten(r.verlauf)).toBe(0)
    const erste = assistenten(r.verlauf)[0]!
    expect(erste.reasoning).toBe(GEDANKE) // nichts vom Gedachten geht verloren
    expect(erste.toolCalls?.map((c) => c.name)).toEqual(['read_file'])
    expect(erste.zwischen).toBeUndefined() // kein „stilles“ halbes Stück mehr
    // Reihenfolge fuer das Modell: Aufruf, Ergebnis, dann die Nachricht
    expect(r.bodies[1]!.slice(-3).map((m) => m.role)).toEqual(['assistant', 'tool', 'user'])
    expect(visibleUserText(r.bodies[1]!.at(-1)!.content)).toBe('Wie weit bist du?')
    const antwort = assistenten(r.verlauf)[1]!
    expect(antwort.zwischen?.auf).toEqual(['st1'])
    expect(antwort.toolCalls).toHaveLength(1)
  })
  it('auch Zwischentext läuft zu Ende und steht vollständig da', async () => {
    const lang = 'Ich beschreibe zuerst den erfundenen Aufbau der Seite. '.repeat(40)
    const r = await lauf([{ content: lang, chunkDelayMs: 4, ...schreibe('seite.txt') }, { content: 'Fast.', ...schreibe('b.txt') }, FERTIG], einmal(schreibt, 'Bist du fertig?'))
    expect(abgeschnitten(r.verlauf)).toBe(0)
    expect(wieAngezeigt(assistenten(r.verlauf)[0]!).content.trim()).toBe(lang.trim())
    expect(assistenten(r.verlauf)[1]!.zwischen?.auf).toEqual(['st1'])
    expect(r.status).toBe('success')
  })
  it('beendet das Modell in genau dieser Runde den Auftrag, gilt für die Schlussantwort das Bisherige: sie bleibt ganz, danach die kurze Antwort', async () => {
    const schluss = `## Fertig\n- Geändert: seite.txt\n${'- Die Seite zeigt jetzt eine Tabelle.\n'.repeat(30)}`
    const r = await lauf([schreibe('seite.txt') as MockTurn, { content: schluss, chunkDelayMs: 5 }, { content: 'Ja, alle Zeilen.' }], einmal(schreibt, 'Zeigt sie alle Zeilen?'))
    expect(abgeschnitten(r.verlauf)).toBe(0)
    expect(r.status).toBe('success')
    expect(assistenten(r.verlauf).at(-1)!.zwischen?.auf).toEqual(['st1'])
  })
  it('„Jetzt senden“ (der ausdrückliche Knopf) bleibt schneller: es unterbricht den Gedanken sofort, der Auftrag läuft weiter', async () => {
    let schon = false
    const r = await lauf([{ reasoning: GEDANKE, chunkDelayMs: 4, ...LIES }, { content: 'Bin dabei.', ...schreibe('seite.txt') }, FERTIG], (e, sag, agent) => {
      if (!schon && denkt(e)) { schon = true; sag('Nimm bitte Blau.'); agent.interrupt(e.runId) }
    })
    expect(abgeschnitten(r.verlauf)).toBe(1)
    expect(assistenten(r.verlauf)[0]!.reasoning!.length).toBeLessThan(GEDANKE.length)
    expect(assistenten(r.verlauf)[0]!.toolCalls ?? []).toEqual([])
    expect(r.status).toBe('success')
  })
  it('Stopp hält weiterhin hart an', async () => {
    let schon = false
    const r = await lauf([{ reasoning: GEDANKE, chunkDelayMs: 4, ...LIES }, FERTIG], (e, _sag, agent) => { if (!schon && denkt(e)) { schon = true; agent.abort(e.runId) } })
    expect(r.status).toBe('aborted')
    expect(srv!.requests).toHaveLength(1)
  })
  it('den Weg zum Unterbrechen gibt es nicht mehr (toter Code ist entfernt)', () => {
    expect(Object.keys(zwischen).filter((k) => /^(?:darfUnterbrechen|rundenphase|ZWISCHEN_UNTERBRECHEN_MAX|ZWISCHEN_SAMMELN_MS|ZWISCHEN_SAMMELN_MAX_MS|SCHRITT_DAUERT_MS)$/.test(k))).toEqual([])
    expect('zwischenruf' in ForgeAgent.prototype).toBe(false)
  })
})

describe('Welle 91: die wartende Nachricht sagt ruhig, wann sie drankommt', () => {
  it('ein fester Satz, solange der Auftrag läuft; nur in der Schlange ein anderer', () => {
    expect(liestSatz({})).toBe('Forge antwortet nach diesem Schritt')
    expect(liestSatz({ schlange: true })).toBe('Forge liest das, sobald der Auftrag dran ist')
  })
})

describe('Welle 91: der Hinweis an der Nachricht ist deutlich kürzer', () => {
  it('höchstens zwei Drittel der alten Länge, gleicher Beginn', () => {
    expect(HARNESS_ZWISCHEN_NOTE.length).toBeLessThanOrEqual(HARNESS_ZWISCHEN_NOTE_ALT.length * 0.66)
    expect(HARNESS_ZWISCHEN_NOTE.startsWith(HARNESS_STEER_PREFIX)).toBe(true)
    expect(HARNESS_ZWISCHEN_NOTE_ALT.startsWith(HARNESS_STEER_PREFIX)).toBe(true)
  })
  it('die Bedeutung bleibt: erst antworten, im selben Schritt weiter, die drei Zeilen, Aufhören', () => {
    for (const teil of [/1 bis 3 Sätzen/, /im selben Schritt/, /Tool-Call/, /Kommt dazu: <höchstens 6 Wörter>/, /„Erledigt: “/, /denselben Wörtern/, /„Nicht geschafft: “/, /aufhörst/, /## Fertig/]) expect(HARNESS_ZWISCHEN_NOTE).toMatch(teil)
  })
  it('der abgeschriebene Platzhalter ergibt weiter keinen Wunsch; die Zeilen werden gelesen wie bisher', () => {
    expect(wunschText('<höchstens 6 Wörter>')).toBe('')
    const z = leseZeilen('Gern.\nKommt dazu: grüner Knopf\n')
    expect(z.text.trim()).toBe('Gern.')
    expect(z.neu).toEqual(['grüner Knopf'])
    expect(leseZeilen('Fertig.\nErledigt: grüner Knopf\n', [{ id: 'w1', text: 'grüner Knopf', stand: 'offen' }]).stand).toEqual([{ id: 'w1', stand: 'erledigt' }])
    expect(leseZeilen('Schade.\nNicht geschafft: grüner Knopf\n', [{ id: 'w1', text: 'grüner Knopf', stand: 'offen' }]).stand).toEqual([{ id: 'w1', stand: 'nicht' }])
  })
  it('alte Chats: der alte Hinweis wird genauso erkannt und ausgeblendet, der Text des Benutzers bleibt', () => {
    for (const hinweis of [HARNESS_ZWISCHEN_NOTE_ALT, HARNESS_ZWISCHEN_NOTE]) {
      const roh = `Mach den Knopf grün.\n\n${hinweis}\n(Letzter Schritt: write_file seite.txt)`
      expect(visibleUserText(roh)).toBe('Mach den Knopf grün.')
    }
    expect(HARNESS_ZWISCHEN_NOTE_ALT).toContain('antworte dem Benutzer jetzt sofort in 1 bis 3 kurzen Sätzen') // der alte Wortlaut bleibt Byte für Byte bekannt
  })
  it('ein alter Verlauf geht unverändert an das Modell: der alte Hinweis und ein altes „stilles“ Stück bleiben, wie sie sind', async () => {
    const alt: ChatMessage[] = [
      { role: 'user', content: 'Baue die erfundene Seite.', createdAt: 1 },
      { role: 'assistant', content: HARNESS_INTERRUPTED_NOTE, reasoning: 'Erst ansehen', createdAt: 2, zwischen: { runId: 'alt', auf: [], still: true } },
      { role: 'user', content: `Wie weit?\n\n${HARNESS_ZWISCHEN_NOTE_ALT}`, createdAt: 3, steerId: 'a1' },
      { role: 'assistant', content: 'Fast fertig.\n\n## Fertig\n- ok', createdAt: 4, zwischen: { runId: 'alt', auf: ['a1'] } }
    ]
    const r = await lauf([{ content: 'Gern geschehen.' }], () => undefined, { messages: alt, userInput: 'Danke.' })
    const gesendet = r.bodies[0]!
    expect(gesendet.find((m) => m.content.startsWith('Wie weit?'))!.content).toBe(`Wie weit?\n\n${HARNESS_ZWISCHEN_NOTE_ALT}`)
    expect(gesendet.some((m) => m.role === 'assistant' && m.content.endsWith(HARNESS_INTERRUPTED_NOTE))).toBe(true)
  })
})
