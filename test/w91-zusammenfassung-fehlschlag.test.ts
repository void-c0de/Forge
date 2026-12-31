// Welle 91 (Fahrplan Schritt 24, Teile 3 und 4): Eine misslungene Zusammenfassung kostet nicht doppelt. Scheitert sie am laufenden
// Verlauf, folgt kein zweiter Aufruf mit fremdem Systemprompt (der würfe den Chat vom einzigen Cache-Platz), sondern das kostenlose
// Kürzen; nach zwei Fehlschlägen je Lauf gibt es keinen weiteren Versuch. Abgeschnittene und winzige Antworten gelten als gescheitert.
// Nur erfundene Testdaten, Ein-Platz-Server bzw. Mock-Server statt Modell.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { SUMMARY_HARNESS_PREFIX, SUMMARY_PREFIX, summarize } from '../src/core/context/compressor'
import type { ChatMessage, RunEvent, RunOptions, ToolCall } from '../src/core/types'
import { startPlatz, type Platz, type PlatzTurn } from './ein-platz'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let platz: Platz | null = null
let srv: MockServer | null = null
let cwd = ''
beforeEach(() => {
  resetKvRegistry()
  cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-fehl-')))
  for (let i = 0; i < 8; i++) writeFileSync(join(cwd, `text${i}.txt`), Array.from({ length: 50 }, (_, k) => `Absatz ${i}.${k}: erfundener Beispieltext ohne Bedeutung.`).join('\n'))
})
afterEach(async () => {
  await platz?.close()
  await srv?.close()
  platz = null
  srv = null
  rmSync(cwd, { recursive: true, force: true })
})

const txt = (m: unknown): string => { const c = (m as { content?: unknown } | undefined)?.content; return typeof c === 'string' ? c : '' }
function art(body: Record<string, unknown>): string {
  const ms = body.messages as { role?: string }[]
  if (body.max_tokens === 1) return 'Wärmen'
  // die Anweisung hängt am Ende des Verlaufs (hinter einer Werkzeug-Ausgabe im selben Block)
  if (txt(ms.at(-1)).includes(SUMMARY_HARNESS_PREFIX)) return 'Zusammenfassung'
  if (/Du fasst Verlaeufe/.test(txt(ms[0]))) return 'Zusammenfassung-fremd'
  return 'Haupt'
}
let n = 0
function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w91-${++n}`, sessionId: `s-w91-${n}`, cwd, mode: 'auto', userInput: 'Lies die Texte und sag, was drinsteht.',
    messages: [{ role: 'user', content: `Vorgeschichte: ${'erfundener Text '.repeat(1200)}`, createdAt: 1 }, { role: 'assistant', content: 'ok', createdAt: 2 }],
    maxToolRounds: 40, commandTimeoutSec: 10, maxOutputLines: 200, compressThresholdPct: 40, verifyCommand: 'node -e "process.exit(0)"',
    stages: false, autoLearn: false, projectMemory: false, loopGuard: false, notes: false, reflection: false, criticReview: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 30_000, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
}
const RUNDEN = 24
/** Lauf mit RUNDEN Lese-Runden; jede Zusammenfassung antwortet mit dem, was schlecht() liefert. */
async function lauf(schlecht: () => PlatzTurn): Promise<{ ev: RunEvent[]; arten: string[] }> {
  let gelesen = 0
  platz = await startPlatz({
    model: 'm', classify: art,
    script: (_b, kind) => (kind.startsWith('Zusammenfassung') ? schlecht() : gelesen < RUNDEN ? { toolCalls: [{ name: 'read_file', arguments: { path: `text${gelesen++ % 8}.txt` } }] } : { content: '## Fertig\n- gelesen' })
  })
  const ev: RunEvent[] = []
  await new ForgeAgent().startRun(opts(platz.url), (e) => ev.push(e))
  return { ev, arten: platz.recs.map((r) => r.kind) }
}
const zahl = (arten: string[], k: string): number => arten.filter((a) => a === k).length

describe('Welle 91: misslungene Zusammenfassung kostet nicht doppelt', () => {
  it('leere Antworten: höchstens 2 Versuche im Lauf und kein Aufruf mit fremdem Systemprompt', async () => {
    const { ev, arten } = await lauf(() => ({ content: '' }))
    expect(zahl(arten, 'Haupt')).toBe(RUNDEN + 1)
    expect(zahl(arten, 'Zusammenfassung-fremd')).toBe(0)
    expect(zahl(arten, 'Zusammenfassung')).toBe(2)
    // der Lauf geht mit dem kostenlosen Kürzen weiter und endet normal
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'drop_tool_outputs')).toBe(true)
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(false)
    expect(ev.filter((e) => e.type === 'error' && e.message.includes('Zusammenfassung fehlgeschlagen')).length).toBe(2)
    expect((ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined)?.status).toBe('success')
  })

  it('winzige Antworten (unter 40 Zeichen) gelten als gescheitert', async () => {
    const { ev, arten } = await lauf(() => ({ content: 'Alles erledigt.' }))
    expect(zahl(arten, 'Zusammenfassung-fremd')).toBe(0)
    expect(zahl(arten, 'Zusammenfassung')).toBe(2)
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(false)
  })

  it('eine brauchbare Zusammenfassung wird weiter genommen', async () => {
    const { ev, arten } = await lauf(() => ({ content: 'Ziel: Texte lesen. Erledigte Schritte: einige gelesen. Offene Schritte: der Rest. Nächster Schritt: weiterlesen.' }))
    expect(zahl(arten, 'Zusammenfassung-fremd')).toBe(0)
    expect(zahl(arten, 'Zusammenfassung')).toBeGreaterThanOrEqual(1)
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(true)
  })
})

describe('Welle 91: abgeschnittene Zusammenfassung', () => {
  let t = 1
  const verlauf = (): ChatMessage[] => {
    const m: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, { role: 'user', content: 'Baue die Lagerliste.', createdAt: t++ }]
    for (let i = 0; i < 6; i++) {
      const call: ToolCall = { id: `c${i}`, name: 'read_file', arguments: { path: `src/l${i}.ts` } }
      m.push({ role: 'assistant', content: '', toolCalls: [call], createdAt: t++ }, { role: 'tool', content: `src/l${i}.ts (Zeilen 1-1 von 1)\n1|a`, toolCallId: call.id, ok: true, createdAt: t++ })
    }
    return m
  }
  const modell = (url: string) => ({ baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3' as const, contextWindow: 32_768, temperature: 0, maxTokens: 512 })
  const LANG = 'Ziel: Lagerliste bauen. Erledigte Schritte: sechs Dateien gelesen. Offene Schritte: schreiben. Nächster Schritt: src/lager.ts.'
  const ABGESCHNITTEN: MockTurn = { content: `${LANG} Offene Fehler: der Test für die Men`, finishReason: 'length' }

  it('Ende nach Token („length“) gilt als gescheitert – auch mit eigenem Prompt', async () => {
    srv = await startMockServer([ABGESCHNITTEN])
    await expect(summarize(verlauf(), modell(srv.url))).rejects.toThrow(/abgeschnitten/)
    expect(srv.requests.length).toBe(1)
  })

  it('am laufenden Verlauf (ohneZweitaufruf): ein Aufruf, dann Fehler statt fremdem Prompt', async () => {
    srv = await startMockServer([ABGESCHNITTEN, { content: LANG }])
    const m = verlauf()
    await expect(summarize(m, modell(srv.url), undefined, { conversation: { prefix: m }, ohneZweitaufruf: true })).rejects.toThrow(/abgeschnitten/)
    expect(srv.requests.length).toBe(1)
  })

  it('Knopf „Zusammenfassen“ (ohne ohneZweitaufruf): der zweite Aufruf mit eigenem Prompt bleibt', async () => {
    srv = await startMockServer([ABGESCHNITTEN, { content: LANG }])
    const m = verlauf()
    const out = await summarize(m, modell(srv.url), undefined, { conversation: { prefix: m } })
    expect(srv.requests.length).toBe(2)
    expect(out[1]!.content.startsWith(SUMMARY_PREFIX)).toBe(true)
    expect(out[1]!.content).toContain(LANG)
  })
})
