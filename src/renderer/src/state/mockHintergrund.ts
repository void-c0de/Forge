// Browser-Vorschau (kein Electron): Hintergrund-Liste und Messwerte mit den erfundenen Zahlen der Vorlage.
import type { BgTaskInfo, ContextStats, RequestRecord, RunTelemetry, Session } from '../../../core/types'
import type { ForgeApi } from '../../../preload/api'

const R: [number, number, number, string?][] = [[8.1, 7.8, 0], [12.4, 8.1, 0], [17.9, 12.4, 0], [21.3, 17.9, 0], [24, 21.3, 0], [27.8, 17.8, 6.2, 'Verlauf vorne geändert (Kompression/Ersetzung bei Nachricht 9)'], [31.2, 27.8, 0], [34.5, 31.2, 0], [36.7, 34.5, 0]]
const anfragen: RequestRecord[] = R.map(([a, c, x, grund], i) => ({
  round: i + 1, promptTokens: Math.round(a * 1000), cachedTokens: Math.round(c * 1000), rereadTokens: Math.round(x * 1000), newTokens: Math.round((a - c - x) * 1000),
  reason: grund ?? 'Nur neuer Text gelesen (neue Nachrichten und Werkzeug-Ausgaben).', ms: 1000
}))
const summe = (k: 'cachedTokens' | 'newTokens' | 'rereadTokens'): number => anfragen.reduce((n, r) => n + r[k], 0)
const messwerte: RunTelemetry = {
  totalMs: 134_000, prefillMs: 9000, thinkingMs: 41_000, outputMs: 32_000, toolsMs: 31_000, verifyMs: 21_000, rounds: 9, toolCalls: 11, cacheHitPct: 84,
  outTokens: 4310, firstTokenMs: 1100, cachedTokens: summe('cachedTokens'), newTokens: summe('newTokens'), rereadTokens: summe('rereadTokens'), requests: anfragen
}
const kontext: ContextStats = { contextWindow: 131_072, usedTokens: 36_700, usedPct: 28, lastPromptTokens: 36_100, lastCompletionTokens: 600, tokensPerSecond: 78, lastResponseMs: 8000, compressThresholdPct: 40, parts: { system: 2500, tools: 5300, files: 14_200, talk: 14_700 } }

/** Beispielchats um Messwerte ergaenzen. */
export function mitMesswerten(chats: Session[]): Session[] {
  for (const s of chats) {
    const r = s.runRecords?.['demo-r1']
    if (r) { r.telemetry = messwerte; s.stats = kontext }
  }
  return chats
}

export function mockHintergrund(o: { sessionId: () => string; cwd: () => string }): NonNullable<ForgeApi['bgTasks']> {
  const jetzt = Date.now()
  const basis = { sessionId: 'demo-zeitumstellung', cwd: 'C:\\Projekte\\wetter-app', sandboxed: false }
  let tasks: BgTaskInfo[] = [
    { ...basis, id: 'demo-zeitumstellung:bg1:1', kind: 'server', prompt: 'npm run dev', title: 'Entwicklungsserver', status: 'running', startedAt: jetzt - 4 * 60_000 - 5000, step: 'Läuft', url: 'http://localhost:5173/' },
    { ...basis, id: 'demo-zeitumstellung:bg2:2', kind: 'befehl', prompt: 'npm install', title: 'Abhängigkeiten installieren', status: 'done', startedAt: jetzt - 9 * 60_000, finishedAt: jetzt - 9 * 60_000 + 22_000, step: 'Ohne Fehler', exitCode: 0, result: 'added 214 packages in 21s' }
  ]
  const subs = new Set<(t: BgTaskInfo[]) => void>()
  const melde = (): void => subs.forEach((f) => f(tasks.map((t) => ({ ...t }))))
  const setze = (id: string, p: Partial<BgTaskInfo>): void => { tasks = tasks.map((t) => (t.id === id ? { ...t, ...p } : t)); melde() }
  let nr = 2
  return {
    async list() { return tasks.map((t) => ({ ...t })) },
    async start({ prompt, cwd }) {
      const t: BgTaskInfo = { ...basis, id: `demo-bg-${++nr}`, kind: 'auftrag', cwd: cwd || basis.cwd, prompt, title: prompt.slice(0, 60), status: 'running', startedAt: Date.now(), step: 'Läuft' }
      tasks = [t, ...tasks]
      melde()
      setTimeout(() => { if (tasks.find((x) => x.id === t.id)?.status === 'running') setze(t.id, { status: 'done', step: 'Fertig', finishedAt: Date.now(), result: 'Erledigt. Das ist eine erfundene Antwort der Browser-Vorschau.' }) }, 9000)
      return { ...t }
    },
    async stop({ id }) { setze(id, { status: 'aborted', step: 'Gestoppt', finishedAt: Date.now() }); return true },
    async dismiss({ id }) { tasks = tasks.filter((t) => t.id !== id); melde(); return true },
    async move({ runId }) {
      tasks = [{ ...basis, sessionId: o.sessionId(), cwd: o.cwd(), id: runId, kind: 'auftrag', prompt: 'Verschobener Auftrag', title: 'Fehlende Stunde bei der Zeitumstellung', status: 'running', startedAt: Date.now(), step: 'Läuft', moved: true }, ...tasks]
      melde()
      setTimeout(() => setze(runId, { status: 'done', step: 'Fertig, Prüfung grün', finishedAt: Date.now() }), 14_000)
      return { ok: true }
    },
    async front({ id }) { tasks = tasks.filter((t) => t.id !== id); melde(); return { ok: true } },
    async step() { return { ok: false, error: 'In der Browser-Vorschau läuft kein echter Befehl.' } },
    async output({ id }) { return tasks.find((t) => t.id === id)?.kind === 'server' ? '> wetter-app@1.0.0 dev\n> vite\n\n  VITE bereit in 412 ms\n\n  Local:   http://localhost:5173/\n' : tasks.find((t) => t.id === id)?.result ?? '' },
    onOutput: () => () => undefined,
    onChanged(cb) { subs.add(cb); return () => { subs.delete(cb) } }
  }
}
