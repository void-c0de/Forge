// Nutzungsstatistik: reine Aggregation ohne Electron (PLAN-W2 3.5), voll testbar.
import type { UsageEvent, UsageOverview, UsageRange } from '../types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Lokales Datum als "YYYY-MM-DD". */
export function localDate(ts: number): string {
  const d = new Date(ts)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function startOfLocalDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function rangeStart(range: UsageRange, now: number): number | null {
  if (range === 'all') return null
  const days = range === '7d' ? 7 : 30
  return startOfLocalDay(now) - (days - 1) * DAY_MS
}

export function aggregateUsage(events: UsageEvent[], range: UsageRange, now: number = Date.now()): UsageOverview {
  const from = rangeStart(range, now)
  const inRange = events.filter((e) => Number.isFinite(e.at) && e.at <= now + DAY_MS && (from === null || e.at >= from))
  const hours = new Array<number>(24).fill(0)
  const sessions = new Set<string>()
  const byModel = new Map<string, { messages: number; tokens: number }>()
  const byDay = new Map<string, { count: number; tokens: number }>()
  let messages = 0
  let toolRounds = 0
  let promptTokens = 0
  let completionTokens = 0
  let first = Number.POSITIVE_INFINITY
  let cacheTok = 0
  let evalTok = 0
  let cacheRounds = 0

  for (const e of inRange) {
    const p = Math.max(0, e.promptTokens | 0)
    const c = Math.max(0, e.completionTokens | 0)
    promptTokens += p
    completionTokens += c
    if (e.kind === 'tool_round') toolRounds++
    else messages++
    sessions.add(e.sessionId)
    hours[new Date(e.at).getHours()]++
    const m = byModel.get(e.model) ?? { messages: 0, tokens: 0 }
    m.messages++
    m.tokens += p + c
    byModel.set(e.model, m)
    const key = localDate(e.at)
    const d = byDay.get(key) ?? { count: 0, tokens: 0 }
    d.count++
    d.tokens += p + c
    byDay.set(key, d)
    if (e.at < first) first = e.at
    if (typeof e.cacheTokens === 'number' && typeof e.promptEvalTokens === 'number') {
      cacheTok += Math.max(0, e.cacheTokens)
      evalTok += Math.max(0, e.promptEvalTokens)
      cacheRounds++
    }
  }

  // Tage lueckenlos: ab Zeitraumbeginn (bzw. erstem Eintrag bei 'all') bis heute.
  const days: UsageOverview['days'] = []
  const begin = from ?? (Number.isFinite(first) ? startOfLocalDay(first) : null)
  if (begin !== null) {
    const endKey = localDate(now)
    const cur = new Date(begin)
    cur.setHours(0, 0, 0, 0)
    for (let guard = 0; guard < 20000; guard++) {
      const key = localDate(cur.getTime())
      const d = byDay.get(key)
      days.push({ date: key, count: d?.count ?? 0, tokens: d?.tokens ?? 0 })
      if (key === endKey) break
      cur.setDate(cur.getDate() + 1) // Sommerzeit-sicher (Datum statt Millisekunden)
    }
  }

  let peakHour: number | null = null
  let peakCount = 0
  hours.forEach((n, h) => {
    if (n > peakCount) {
      peakCount = n
      peakHour = h
    }
  })

  const byModelArr = [...byModel.entries()].map(([model, v]) => ({ model, ...v })).sort((a, b) => b.tokens - a.tokens || b.messages - a.messages)
  let favoriteModel: string | null = null
  let favCount = 0
  for (const m of byModelArr) {
    if (m.messages > favCount) {
      favCount = m.messages
      favoriteModel = m.model
    }
  }

  return {
    range,
    sessions: sessions.size,
    messages,
    toolRounds,
    totalTokens: promptTokens + completionTokens,
    promptTokens,
    completionTokens,
    activeDays: byDay.size,
    peakHour,
    favoriteModel,
    byModel: byModelArr,
    days,
    hours,
    cacheHitPct: cacheRounds && cacheTok + evalTok > 0 ? Math.round((cacheTok / (cacheTok + evalTok)) * 100) : null,
    cacheRounds
  }
}
