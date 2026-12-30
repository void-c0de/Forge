// KV-Cache-Anzeige: Kontext-Ring (gelber Punkt bei Fehltreffer, kein sichtbarer Text), Kontext-Dialog (Liste der letzten Runden mit
// Grund), Wartezeile "Liest den Verlauf ein" (Prognose / letzte Runde / Grund), Nutzungsstatistik (Durchschnitt Cache-Quote).
// DOM-Test ohne Browser: React-Server-Rendering der echten Bausteine gegen den echten Store. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ContextDialog, CacheRounds } from '../src/renderer/src/components/ContextMeter'
import { WaitingLine } from '../src/renderer/src/components/ChatView'
import { cacheLine, pendingLine, avgHitPct } from '../src/renderer/src/lib/cache'
import { setStateForTests, getState } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { aggregateUsage } from '../src/core/usage/aggregate'
import type { CacheRound, ContextStats, UsageEvent } from '../src/core/types'

const base: ContextStats = {
  contextWindow: 100_000, usedTokens: 42_000, usedPct: 42, lastPromptTokens: 42_000, lastCompletionTokens: 120, tokensPerSecond: 31.5,
  lastResponseMs: 4200, compressThresholdPct: 80
}
const round = (at: number, hit: number, neu: number, miss = false, reason?: string): CacheRound => ({
  at, cacheTokens: Math.round((neu * hit) / Math.max(1, 100 - hit)), promptEvalTokens: neu, promptEvalMs: neu * 3, cacheHitPct: hit, miss, ...(reason ? { reason } : {})
})

function setStats(stats: ContextStats, extra: Record<string, unknown> = {}): void {
  setStateForTests({
    settings: DEFAULT_SETTINGS, activeRunId: null, liveTps: 0,
    session: { ...(getState().session ?? ({} as never)), id: 's1', title: 't', cwd: '/proj', messages: [], createdAt: 1, updatedAt: 1, stats } as never,
    ...(extra as Record<string, never>)
  })
}
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const hilfe = (html: string): string => (/ title="([^"]*)"/.exec(html)?.[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&') // Hilfetext der Zeile

describe('Texte', () => {
  it('cacheLine: "Cache 98 % · 412 neu (1,2 s)"; ohne Messwerte null', () => {
    expect(cacheLine({ cacheHitPct: 98, promptEvalTokens: 412, promptEvalMs: 1234 })).toBe('Cache 98 % · 412 neu (1,2 s)')
    expect(cacheLine({ cacheHitPct: 3, promptEvalTokens: 41_250, promptEvalMs: 0 })).toBe('Cache 3 % · 41.250 neu')
    expect(cacheLine(base)).toBeNull()
    expect(pendingLine({ reuseTokensEst: 9800, newTokensEst: 200 })).toBe('Neu zu lesen: etwa 200, aus dem Cache: 9,8 Tsd.')
    expect(avgHitPct([round(1, 90, 100), round(2, 0, 1000)])).toBe(45)
    expect(avgHitPct([])).toBeNull()
  })
})

describe('Kontext-Dialog', () => {
  it('zeigt letzte Runde, gelben Grund mit Tipp und die Liste der Runden (neueste oben, Fehltreffer markiert, Ø-Quote)', () => {
    const rounds = [round(Date.UTC(2026, 0, 1, 10, 0, 0), 97, 300), round(Date.UTC(2026, 0, 1, 10, 1, 0), 1, 38_000, true, 'Zwischenaufruf (Lernen) hat den einzigen Cache-Platz (--parallel 1) belegt'), round(Date.UTC(2026, 0, 1, 10, 2, 0), 99, 120)]
    setStats({ ...base, cacheHitPct: 99, promptEvalTokens: 120, promptEvalMs: 360, cacheHistory: rounds, lastCacheMissReason: 'Engine hat den Cache verworfen', cacheTip: '--cache-reuse 256 in llama-swap setzen' }, { contextOpen: true })
    const html = renderToStaticMarkup(<ContextDialog />)
    const text = visibleText(html)
    expect(text).toContain('Cache (letzte Runde)')
    expect(text).toContain('Cache 99 % · 120 neu (0,4 s)')
    expect(text).toContain('Neu eingelesen: Engine hat den Cache verworfen')
    expect(text).toContain('Tipp: --cache-reuse 256 in llama-swap setzen')
    expect(text).toContain('Die letzten 3 Runden')
    expect(text).toMatch(/Ø \d+ % aus dem Cache/)
    expect(html).toContain('<tr class="miss">')
    expect(text).toContain('Zwischenaufruf (Lernen)')
    expect(text).toContain('38.000')
    // neueste oben
    expect(text.indexOf('99 %', text.indexOf('Grund'))).toBeLessThan(text.indexOf('1 %', text.indexOf('Grund')))
  })

  it('ohne Messwerte: kurzer Hinweis statt Liste', () => {
    const html = renderToStaticMarkup(<CacheRounds st={base} />)
    expect(visibleText(html)).toContain('noch keine Messwerte')
  })
})

describe('Wartezeile "Liest den Verlauf ein"', () => {
  it('nur Neues: kurze Zeile ohne Signalfarbe, die Zahlen stehen im Hilfetext', () => {
    const html = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={42_000} stats={{ ...base, pendingCache: { reuseTokensEst: 9800, newTokensEst: 200, bekannt: { ganz: 9800, doppelt: 0 } } }} />)
    expect(visibleText(html)).toBe('Liest den Verlauf ein 0:00')
    expect(hilfe(html)).toContain('Verlauf: 42 Tsd. Token')
    expect(hilfe(html)).toContain('Neu zu lesen: etwa 200, aus dem Cache: 9,8 Tsd.')
    expect(html).not.toContain('cache-miss')
  })

  it('noch einmal gelesen: Signalfarbe und „noch einmal“ in der Zeile, Grund und Tipp im Hilfetext', () => {
    const html = renderToStaticMarkup(
      <WaitingLine since={Date.now()} tokens={42_000} stats={{ ...base, pendingCache: { reuseTokensEst: 0, newTokensEst: 40_000, reason: 'Kompression: Verlauf vorne gekürzt (gewollt, schafft Platz)', bekannt: { ganz: 38_000, doppelt: 38_000 } }, cacheTip: '--cache-ram 16384 setzen' }} />
    )
    expect(html).toContain('msg assistant working cache-miss')
    expect(visibleText(html)).toBe('Liest den Verlauf noch einmal ein 0:00')
    expect(hilfe(html)).toContain('Forge hat den Verlauf gekürzt, um Platz zu sparen.')
    expect(hilfe(html)).toContain('Davon schon einmal gelesen: etwa 38 Tsd.')
    expect(hilfe(html)).toContain('Tipp: --cache-ram 16384 setzen')
  })

  it('ohne Prognose: letzte gemessene Runde im Hilfetext; ohne Messwerte nur die Wartezeit', () => {
    const a = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={0} stats={{ ...base, cacheHitPct: 98, promptEvalTokens: 412, promptEvalMs: 1200 }} />)
    expect(visibleText(a)).toBe('Liest den Verlauf ein 0:00')
    expect(hilfe(a)).toContain('Letzte Runde: Cache 98 % · 412 neu (1,2 s)')
    const b = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={0} stats={base} />)
    expect(b).not.toContain('Cache')
    expect(visibleText(renderToStaticMarkup(<WaitingLine since={null} tokens={0} stats={base} />))).toBe('Arbeitet …')
  })
})

describe('Nutzungsstatistik', () => {
  it('Durchschnitt Cache-Quote nur aus Runden mit Messwerten (gewichtet nach Tokens)', () => {
    const now = Date.UTC(2026, 5, 1, 12)
    const ev = (cache?: number, neu?: number): UsageEvent => ({
      at: now - 1000, sessionId: 's', model: 'm', promptTokens: 100, completionTokens: 10, durationMs: 1, kind: 'tool_round',
      ...(cache !== undefined ? { cacheTokens: cache, promptEvalTokens: neu } : {})
    })
    const o = aggregateUsage([ev(900, 100), ev(0, 1000), ev()], 'all', now)
    expect(o.cacheHitPct).toBe(45)
    expect(o.cacheRounds).toBe(2)
    expect(aggregateUsage([ev()], 'all', now).cacheHitPct).toBeNull()
  })
})
