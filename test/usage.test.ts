// Nutzungsstatistik (PLAN-W2 3.5): reine Aggregation mit festen Zeitstempeln + Persistenz in tmp.
import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aggregateUsage, localDate, rangeStart } from '@core/usage/aggregate'
import { UsageStore, MAX_EVENTS, GANZ_BIS, NEU_DATEI } from '../src/main/usage'
import type { UsageEvent } from '@core/types'

const H = 3600_000
const D = 24 * H
// "jetzt": lokal 15:30 an einem festen Tag
const now = new Date(2026, 9, 3, 15, 30).getTime()

const ev = (at: number, over: Partial<UsageEvent> = {}): UsageEvent => ({
  at, sessionId: 's1', model: 'Qwen3.8-27B-lokal', promptTokens: 1000, completionTokens: 100, durationMs: 2000, kind: 'message', ...over
})

describe('aggregateUsage', () => {
  it('leer -> Nullwerte, keine Tage', () => {
    const r = aggregateUsage([], 'all', now)
    expect(r).toMatchObject({ sessions: 0, messages: 0, toolRounds: 0, totalTokens: 0, activeDays: 0, peakHour: null, favoriteModel: null, byModel: [], days: [] })
    expect(r.hours).toHaveLength(24)
  })

  it('Summen, Sitzungen, Spitzenstunde, bevorzugtes Modell, Tool-Runden', () => {
    const events = [
      ev(now - 1 * H), // 14 Uhr
      ev(now - 1 * H + 60_000, { kind: 'tool_round', sessionId: 's2' }), // 14 Uhr
      ev(now - 3 * H, { model: 'klein', promptTokens: 10, completionTokens: 5 }), // 12 Uhr
      ev(now - 2 * D, { sessionId: 's3' })
    ]
    const r = aggregateUsage(events, 'all', now)
    expect(r.sessions).toBe(3)
    expect(r.messages).toBe(3)
    expect(r.toolRounds).toBe(1)
    expect(r.promptTokens).toBe(3010)
    expect(r.completionTokens).toBe(305)
    expect(r.totalTokens).toBe(3315)
    expect(r.peakHour).toBe(new Date(now - H).getHours())
    expect(r.hours.reduce((a, b) => a + b, 0)).toBe(4)
    expect(r.favoriteModel).toBe('Qwen3.8-27B-lokal')
    expect(r.byModel[0]).toEqual({ model: 'Qwen3.8-27B-lokal', messages: 3, tokens: 3300 })
    expect(r.byModel[1]).toEqual({ model: 'klein', messages: 1, tokens: 15 })
    expect(r.activeDays).toBe(2)
  })

  it('days[] lueckenlos vom ersten Eintrag bis heute (all) bzw. ab Zeitraumbeginn (7d/30d)', () => {
    const events = [ev(now - 5 * D), ev(now - 5 * D + 1000), ev(now)]
    const all = aggregateUsage(events, 'all', now)
    expect(all.days).toHaveLength(6)
    expect(all.days[0]).toEqual({ date: localDate(now - 5 * D), count: 2, tokens: 2200 })
    expect(all.days[5]).toEqual({ date: localDate(now), count: 1, tokens: 1100 })
    expect(all.days.slice(1, 5).every((d) => d.count === 0)).toBe(true)

    const week = aggregateUsage(events, '7d', now)
    expect(week.days).toHaveLength(7)
    expect(week.days[6].date).toBe(localDate(now))
    expect(week.days[0].date).toBe(localDate(rangeStart('7d', now)!))

    const month = aggregateUsage(events, '30d', now)
    expect(month.days).toHaveLength(30)
  })

  it('Zeitraum filtert alte Eintraege heraus', () => {
    const events = [ev(now - 10 * D, { sessionId: 'alt' }), ev(now - 40 * D, { sessionId: 'uralt' }), ev(now)]
    expect(aggregateUsage(events, '7d', now).sessions).toBe(1)
    expect(aggregateUsage(events, '30d', now).sessions).toBe(2)
    expect(aggregateUsage(events, 'all', now).sessions).toBe(3)
    expect(aggregateUsage(events, '7d', now).range).toBe('7d')
  })
})

describe('UsageStore', () => {
  it('schreibt atomar, laedt wieder, ignoriert kaputte Datei, begrenzt auf MAX_EVENTS', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-usage-'))
    const file = join(dir, 'usage.json')
    try {
      const store = new UsageStore(() => file)
      store.record(ev(now - H))
      store.record(ev(now, { kind: 'tool_round' }))
      const raw = JSON.parse(await readFile(file, 'utf8')) as { version: number; events: unknown[] }
      expect(raw.version).toBe(1)
      expect(raw.events).toHaveLength(2)

      const again = new UsageStore(() => file)
      expect(again.load()).toHaveLength(2)
      expect(again.stats('all', now).toolRounds).toBe(1)

      await writeFile(file, '{kaputt', 'utf8')
      expect(new UsageStore(() => file).load()).toEqual([])

      const big = new UsageStore(() => file)
      await writeFile(file, JSON.stringify({ version: 1, events: Array.from({ length: MAX_EVENTS }, (_, i) => ev(now - i)) }))
      big.record(ev(now + 1, { sessionId: 'neu' }))
      const list = big.load()
      expect(list).toHaveLength(MAX_EVENTS)
      expect(list[list.length - 1].sessionId).toBe('neu')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('viele Einträge: eine Antwort schreibt nur eine Zeile, nach dem Neustart ist alles da, eine halbe Zeile stört nicht', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-usage-'))
    const file = join(dir, 'usage.json')
    try {
      const text = JSON.stringify({ version: 1, events: Array.from({ length: GANZ_BIS }, (_, i) => ev(now - i)) })
      await writeFile(file, text)
      const store = new UsageStore(() => file)
      store.record(ev(now + 1, { sessionId: 'a' }))
      store.record(ev(now + 2, { sessionId: 'b' }))
      expect(await readFile(file, 'utf8')).toBe(text) // die grosse Datei bleibt liegen
      await writeFile(join(dir, NEU_DATEI), (await readFile(join(dir, NEU_DATEI), 'utf8')) + '{"at":1')
      const again = new UsageStore(() => file)
      expect(again.load().slice(-2).map((e) => e.sessionId)).toEqual(['a', 'b'])
      expect(again.load()).toHaveLength(GANZ_BIS + 2)
      expect(existsSync(join(dir, NEU_DATEI))).toBe(false)
      expect(new UsageStore(() => file).load()).toHaveLength(GANZ_BIS + 2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
