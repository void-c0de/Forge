// @vitest-environment happy-dom
// Welle 74: Reiter „Hintergrund“ und „Analyse“, Hinweiszeilen, Verschieben und Zurueckholen aus der Oberflaeche. Nur erfundene Daten.
import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type BgTaskInfo, type RequestRecord, type RunSummary, type RunTelemetry, type Session } from '../src/core/types'
import { alsCsv, analysiere, grundInWorten, rundeInWorten, ueberschrift } from '../src/core/analyse'
import { ergebnisZeile } from '../src/core/output-kurz'
import { befehlName } from '../src/main/bg-tasks'
import { serverUrl } from '../src/core/tools/background'

const T = (o: Partial<BgTaskInfo> & { id: string }): BgTaskInfo => ({ kind: 'auftrag', sessionId: 's1', cwd: '/tmp/erfunden', prompt: 'Räum auf', title: 'Räum auf', status: 'running', startedAt: Date.now() - 5000, step: 'Läuft', sandboxed: false, ...o })
let tasks: BgTaskInfo[] = []
let ausgabe: ((e: { id: string; text: string }) => void) | null = null
const bg = {
  list: vi.fn(async () => tasks), start: vi.fn(async (o: { prompt: string }) => T({ id: 'neu', prompt: o.prompt, title: o.prompt })), stop: vi.fn(async () => true), dismiss: vi.fn(async () => true),
  move: vi.fn(async () => ({ ok: true }) as { ok: boolean; error?: string }), front: vi.fn(async () => ({ ok: true })), step: vi.fn(async () => ({ ok: true, id: 'bg1' }) as { ok: boolean; id?: string; error?: string }),
  output: vi.fn(async () => 'Zeile eins\n'), onOutput: (f: typeof ausgabe) => { ausgabe = f; return () => undefined }, onChanged: () => () => undefined
}
const geholt = vi.fn(async (id: string) => ({ id, title: 'Chat ' + id, cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }) as Session)
vi.mock('../src/renderer/src/state/api', () => {
  const leer = (): unknown => new Proxy(() => undefined, { get: (_t, k) => (k === 'then' ? undefined : leer()), apply: () => Promise.resolve([]) })
  const api = new Proxy({} as Record<string, unknown>, { get: (_t, k) => (k === 'bgTasks' ? bg : k === 'sessions' ? { get: geholt, list: async () => [], onChanged: () => () => undefined } : leer()) })
  return { getApi: () => api, isMock: () => true }
})
import { getState, setStateForTests } from '../src/renderer/src/state/store'
import { applyBgTasks, moveActiveRunToBackground, moveStepToBackground, startHintergrund } from '../src/renderer/src/state/hintergrund'
import { chatLaeufe, letzterLauf, waehleLauf } from '../src/renderer/src/state/zahlen'
import Hintergrund, { laufzeit } from '../src/renderer/src/components/panel/Hintergrund'
import Analyse, { alsText } from '../src/renderer/src/components/panel/Analyse'
import { beschreibe } from '../src/renderer/src/components/schritte/sicht'

let host: HTMLElement
let root: Root
const klick = async (t: string): Promise<void> => { const b = [...host.querySelectorAll('button')].find((x) => x.textContent === t || x.getAttribute('aria-label') === t); if (!b) throw new Error(`Kein Knopf „${t}“ in: ${host.textContent}`); await act(async () => { b.click() }) }
const zeige = async (e: React.ReactElement): Promise<void> => { await act(async () => { root.render(e) }) }
const session = (o: Partial<Session> = {}): Session => ({ id: 's0', title: 'Offen', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null, ...o }) as Session
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  tasks = []
  waehleLauf(null)
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: session(), sessions: [], runs: [], bgTasks: [], toasts: [], panel: null, activeRunId: null, runTelemetry: {}, projects: [] })
  vi.clearAllMocks()
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('Reiter Hintergrund', () => {
  it('Feld startet einen Auftrag; danach ist es leer', async () => {
    await zeige(<Hintergrund />)
    expect(host.textContent).toContain('Hier läuft gerade nichts')
    const i = host.querySelector('input')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, 'Pakete aktualisieren'); i.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(bg.start).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's0', prompt: 'Pakete aktualisieren' }))
    expect(i.value).toBe('')
    expect(host.textContent).toContain('Pakete aktualisieren')
  })

  it('zeigt Läuft und Fertig; Knöpfe je Art; Fertiges klappt mit Ergebnis auf', async () => {
    setStateForTests({ bgTasks: [
      T({ id: 'm', title: 'Verschoben', moved: true }),
      T({ id: 'd', title: 'Direkt', step: 'Liest src/zeit.ts' }),
      T({ id: 'w', title: 'Wartet', waiting: 'erlaubnis', step: 'Wartet auf deine Erlaubnis: Führt aus npm test' }),
      T({ id: 's1:bg1:1', kind: 'server', title: 'Entwicklungsserver', prompt: 'npm run dev', url: 'http://localhost:5173/', startedAt: Date.now() - 4 * 60_000 - 1000 }),
      T({ id: 'f', title: 'Alt', status: 'done', step: 'Fertig', startedAt: 0, finishedAt: 9000, result: 'Alles **gut**.' })
    ] })
    await zeige(<Hintergrund />)
    const jobs = [...host.querySelectorAll('.job')]
    const knoepfe = (n: number): (string | null)[] => [...jobs[n]!.querySelectorAll('.acts button')].map((b) => b.textContent)
    expect([...host.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Läuft', 'Fertig'])
    expect(knoepfe(0)).toEqual(['Zurückholen', 'Stoppen'])
    expect(jobs[0]!.textContent).toContain('Ganzer Auftrag')
    expect(knoepfe(1)).toEqual(['Ausgabe', 'Stoppen'])
    expect(jobs[1]!.textContent).toContain('Auftrag in erfunden · Liest src/zeit.ts')
    expect(knoepfe(2)).toEqual(['Antworten', 'Stoppen'])
    expect(jobs[2]!.textContent).toContain('Wartet auf deine Erlaubnis')
    expect(knoepfe(3)).toEqual(['Vorschau', 'Stoppen'])
    expect(jobs[3]!.textContent).toContain('4 Min.')
    expect(knoepfe(4)).toEqual([]) // Fertiges ist ruhig, bis man es aufklappt
    expect(jobs[4]!.textContent).toContain('9 Sek.')
    await act(async () => { jobs[4]!.querySelector<HTMLElement>('.job-kopf')!.click() })
    expect(jobs[4]!.querySelector('strong')?.textContent).toBe('gut')
    expect(knoepfe(4)).toEqual(['Chat öffnen', 'Ausblenden'])
    await act(async () => { jobs[0]!.querySelector<HTMLElement>('.acts button')!.click() })
    expect(bg.front).toHaveBeenCalledWith({ id: 'm' })
    await act(async () => { jobs[3]!.querySelectorAll<HTMLElement>('.acts button')[1]!.click() })
    expect(bg.stop).toHaveBeenCalledWith({ id: 's1:bg1:1' })
  })

  it('Ausgabe eines Befehls läuft live mit, solange sie aufgeklappt ist', async () => {
    tasks = [T({ id: 's1:bg2:5', kind: 'befehl', title: 'Bauen', prompt: 'npm run build' })]
    await act(async () => { startHintergrund() })
    await zeige(<Hintergrund />)
    await klick('Ausgabe')
    expect(bg.output).toHaveBeenLastCalledWith({ id: 's1:bg2:5', zusehen: true })
    expect(host.querySelector('.job-aus')!.textContent).toBe('Zeile eins')
    await act(async () => { ausgabe!({ id: 's1:bg2:5', text: 'Zeile zwei\n' }); ausgabe!({ id: 'fremd', text: 'nein' }) })
    expect(host.querySelector('.job-aus')!.textContent).toBe('Zeile eins\nZeile zwei')
    await klick('Ausgabe')
    expect(bg.output).toHaveBeenLastCalledWith({ id: 's1:bg2:5', zusehen: false })
  })

  it('Laufzeit steht in ganzen Minuten', () => {
    expect([5000, 61_000, 59 * 60_000, 125 * 60_000].map(laufzeit)).toEqual(['läuft', '1 Min.', '59 Min.', '2 Std. 5 Min.'])
  })
})

describe('Hinweiszeile', () => {
  const hinweise = (): string[] => getState().toasts.map((t) => t.text)
  it('ein Hinweis, wenn etwas fertig ist oder auf dich wartet; keiner für den offenen Chat, Gestopptes oder im offenen Reiter', () => {
    setStateForTests({ bgTasks: [T({ id: 'a' }), T({ id: 'b', sessionId: 's0' }), T({ id: 'c' }), T({ id: 'd', title: 'Prüfen' })] })
    const ende = [T({ id: 'a', status: 'done' }), T({ id: 'b', sessionId: 's0', status: 'done' }), T({ id: 'c', status: 'aborted' }), T({ id: 'd', title: 'Prüfen', waiting: 'frage' })]
    applyBgTasks(ende)
    expect(hinweise()).toEqual(['Fertig: Räum auf', 'Frage: Prüfen'])
    expect(getState().toasts[0]!.action?.label).toBe('Ansehen')
    applyBgTasks(ende)
    expect(hinweise()).toHaveLength(2)
    getState().toasts[0]!.action!.run()
    expect(getState().panel).toBe('hintergrund')
    setStateForTests({ toasts: [] })
    applyBgTasks([T({ id: 'd', title: 'Prüfen', status: 'done' })])
    expect(hinweise()).toEqual([])
  })

  it('ganzen Auftrag verschieben: vorne liegt ein neuer Chat bereit; geht es nicht, bleibt alles, wie es ist', async () => {
    setStateForTests({ activeRunId: 'r1' })
    bg.move.mockResolvedValueOnce({ ok: false, error: 'Der Auftrag läuft nicht mehr.' })
    expect(await moveActiveRunToBackground()).toBe(false)
    expect(getState().session?.id).toBe('s0')
    expect(await moveActiveRunToBackground()).toBe(true)
    expect(bg.move).toHaveBeenLastCalledWith({ runId: 'r1' })
    expect(getState().session).toBeNull()
    expect(getState().draftCwd).toBe('/tmp/erfunden')
    expect(hinweise().at(-1)).toBe('Der Auftrag läuft im Hintergrund weiter')
  })

  it('einen Schritt verschieben sagt, was weiterläuft', async () => {
    setStateForTests({ bgTasks: [T({ id: 's0:bg1:7', sessionId: 's0', kind: 'befehl', prompt: 'npm test' })] })
    expect(await moveStepToBackground('r1', 'c1')).toBe(true)
    expect(bg.step).toHaveBeenCalledWith({ runId: 'r1', callId: 'c1' })
    expect(hinweise()).toEqual(['npm test läuft im Hintergrund weiter'])
  })

  it('der verschobene Schritt zeigt seinen echten Stand, auch lange danach', () => {
    const call = { id: 'c1', name: 'run_command', arguments: { command: 'npm test' } }
    const d = { call, zustand: 'gut' as const, aus: 'Der Benutzer hat …\nBisherige Ausgabe:\nRUN v5', extra: { background: 'bg1' } }
    expect(beschreibe({ ...d, hintergrund: { fertig: false, stand: 'Läuft weiter' } })).toMatchObject({ verb: 'Läuft im Hintergrund', ergebnis: '', kopf: { ziel: 'npm test', symbol: 'bg' } })
    expect(beschreibe({ ...d, hintergrund: { fertig: true, stand: '49 grün' } })).toMatchObject({ verb: 'Lief im Hintergrund', ergebnis: '49 grün' })
    expect(beschreibe(d).verb).toBe('In den Hintergrund verschoben')
    expect(JSON.stringify(beschreibe(d).sichten)).toContain('RUN v5')
  })
})

const anfrage = (round: number, cachedTokens: number, newTokens: number, rereadTokens = 0, o: Partial<RequestRecord> = {}): RequestRecord => ({ round, promptTokens: cachedTokens + newTokens + rereadTokens, cachedTokens, newTokens, rereadTokens, reason: rereadTokens ? 'Anderer Chat dazwischen – der einzige Cache-Platz (--parallel 1) wurde überschrieben' : 'Nur neuer Text gelesen (neue Nachrichten und Werkzeug-Ausgaben).', ...o })
const lauf = (requests: RequestRecord[] | undefined, o: Partial<RunTelemetry> = {}): RunTelemetry => ({ totalMs: 20_000, prefillMs: 2000, thinkingMs: 4000, outputMs: 6000, toolsMs: 3000, verifyMs: 1000, rounds: requests?.filter((r) => !r.call).length ?? 2, toolCalls: 1, ...(requests ? { requests } : {}), ...o })

describe('Analyse: Rechnen', () => {
  it('Überschrift, Runde in Worten, Zeiten mit Übrigem', () => {
    const a = analysiere([lauf([anfrage(1, 0, 1000), anfrage(2, 1000, 500), anfrage(3, 500, 200, 1000)], { outTokens: 500 })])
    expect(ueberschrift(a)).toBe('36 % aus dem Cache, einmal unnötig neu gelesen')
    expect(rundeInWorten(a.runden[2]!)).toEqual({ kopf: 'Runde 3:', text: '1.000 Token erneut gelesen. Dazwischen war ein anderer Chat dran. Das Modell behält immer nur einen Chat im Gedächtnis, darum musste es diesen noch einmal lesen.' })
    expect(rundeInWorten(a.runden[1]!).text).toBe('500 neue Token gelesen, 1.000 aus dem Cache. Nichts doppelt.')
    expect(a.zeiten).toEqual({ gesamt: 20_000, lesen: 2000, denken: 4000, werkzeuge: 4000, schreiben: 6000, rest: 4000 })
    expect(a.zahlen).toMatchObject({ geschrieben: 500, schnitt: 50, neu: 1700, doppelt: 1000 })
  })
  it('nichts doppelt, nichts gemessen, Nebenaufrufe und Geschätztes stehen so da', () => {
    expect(ueberschrift(analysiere([lauf([anfrage(1, 900, 100)])]))).toBe('90 % aus dem Cache, nichts unnötig neu gelesen')
    expect(ueberschrift(analysiere([]))).toBe('Noch nicht gemessen')
    const n = analysiere([lauf([anfrage(1, 900, 100), anfrage(1, 0, 40, 0, { call: 'Kritiker', estimated: true })])]).runden[1]!
    expect(rundeInWorten(n)).toMatchObject({ kopf: 'Nach Runde 1 (noch einmal gegengelesen):' })
    expect(rundeInWorten(n).text).toMatch(/^etwa 40 neue Token/)
  })
  it('mehrere Aufträge: Summen nur, wenn alle gemessen sind; ältere ohne Einzelwerte zählen mit ihren Summen', () => {
    const alt = lauf(undefined, { cachedTokens: 100, newTokens: 100, rereadTokens: 0, outTokens: 10 })
    const neu = lauf([anfrage(1, 300, 100)], { outTokens: 20 })
    const a = analysiere([alt, neu])
    expect(a.zahlen).toMatchObject({ ausCache: 400, neu: 200, geschrieben: 30 })
    expect(a.ohneEinzelwerte).toBe(2)
    expect(a.runden.map((r) => r.auftrag)).toEqual([2])
    expect(analysiere([lauf(undefined), neu]).zahlen).toMatchObject({ ausCache: null, geschrieben: null })
  })
  it('jeder gespeicherte Grund wird ein Satz ohne Fachwörter; Unbekanntes bleibt stehen', async () => {
    const k = await import('../src/core/llm/kvcache')
    const alle = [k.REASON_STAGE, k.REASON_COMPRESSED, k.REASON_AFTER_STAGES, k.REASON_FRESH, k.REASON_PIGGYBACK, k.REASON_FIRST, k.REASON_AFTER_FRESH, k.REASON_ONLY_NEW, k.REASON_NEW_CHAT, k.checkpointReason(512),
      'Tool-Liste geändert (neu keyword_rules).', 'Systemprompt geändert.', 'Forge-Zwischenaufruf (Kritiker) hat den einzigen Cache-Platz (--parallel 1) belegt.', 'Modell neu geladen (llama-swap hat es entladen oder getauscht) – der Cache war leer.',
      'Der Server hat seinen Zwischenspeicher verworfen – der Verlauf war unverändert und kein Forge-Aufruf lag dazwischen.', 'Anfrage abgebrochen. Nur neuer Text gelesen (neue Nachrichten und Werkzeug-Ausgaben).']
    for (const r of alle) expect(grundInWorten(r), r).not.toMatch(/parallel|llama|Systemprompt|Fix-Lauf|Huckepack|Cache-Platz|Tool-Liste|Checkpoint|Hybrid/)
    expect(grundInWorten('Etwas ganz Neues.')).toBe('Etwas ganz Neues.')
  })
  it('Tabelle für Excel und Text zum Einfügen', () => {
    const a = analysiere([lauf([anfrage(1, 0, 10, 0, { reason: 'mit; Semikolon', ms: 5 })])])
    expect(alsCsv(a).split('\r\n')).toEqual(['\uFEFFAuftrag;Runde;Art;Token gesamt;Aus dem Cache;Neu;Erneut gelesen;Lesezeit in ms;Geschätzt;Grund', '1;1;Runde;10;0;10;0;5;nein;"mit; Semikolon"', ''])
    expect(alsText(a, 'Auftrag', [])).toContain('geschrieben nicht gemessen')
  })
})

describe('Reiter Analyse', () => {
  const rec = (telemetry: RunTelemetry, endedAt: number, status: RunSummary['status'] = 'success') => ({ status, endedAt, added: 0, removed: 0, telemetry })
  const offen = (): Session => session({
    messages: [{ role: 'user', content: 'Such den Fehler', createdAt: 1, runId: 'r1' }, { role: 'user', content: 'Noch einmal', createdAt: 5, runId: 'r2' }] as Session['messages'],
    stats: { contextWindow: 1000, usedTokens: 280, usedPct: 28, lastPromptTokens: 1, lastCompletionTokens: 1, tokensPerSecond: 1, lastResponseMs: 1, compressThresholdPct: 40, parts: { system: 80, tools: 50, files: 100, talk: 50 } },
    runRecords: { r1: rec(lauf([anfrage(1, 0, 1000), anfrage(2, 200, 0, 800)]), 10, 'aborted'), r2: rec(lauf([anfrage(1, 900, 100)]), 20) }
  })
  it('letzter Auftrag nach einem Neustart; der abgebrochene davor ist einen Klick entfernt', async () => {
    setStateForTests({ session: offen() })
    await zeige(<Analyse />)
    expect(host.querySelector('.big')!.textContent).toBe('90 % aus dem Cache, nichts unnötig neu gelesen')
    expect(host.textContent).toContain('Auftrag 2 von 2: Noch einmal')
    expect(host.textContent).toContain('Kontext: 28 % von 1 Tsd.')
    expect(host.textContent).toContain('Gelesene Dateien100')
    await klick('Auftrag davor')
    expect(host.textContent).toContain('Auftrag 1 von 2, gestoppt: Such den Fehler')
    expect(host.querySelector('.big')!.textContent).toBe('10 % aus dem Cache, einmal unnötig neu gelesen')
    expect(host.querySelectorAll('.rounds .x')).toHaveLength(1)
    expect(host.querySelector('.why b')!.textContent).toBe('Runde 2: ') // die auffaellige Runde ist gewaehlt
    await act(async () => { host.querySelectorAll<HTMLElement>('.rounds button')[0]!.click() })
    expect(host.querySelector('.why')!.textContent).toContain('Runde 1: 1.000 neue Token gelesen')
    await klick('Dieser Chat')
    expect(host.querySelectorAll('.rounds button')).toHaveLength(3)
    expect(host.textContent).toContain('Token in diesem Chat')
  })
  it('Fehlendes steht als Strich da, ohne Messwerte ein Satz', async () => {
    setStateForTests({ session: session({ runRecords: { r1: rec(lauf(undefined, { cacheHitPct: 70 }), 10, 'error') } }) })
    await zeige(<Analyse />)
    expect(host.textContent).toContain('70 % aus dem Cache')
    expect(host.textContent).toContain('hebt Forge nur für die letzten Aufträge auf')
    expect(host.textContent).toContain('Geschrieben–')
    setStateForTests({ session: session() })
    await zeige(<Analyse key="2" />)
    expect(host.textContent).toContain('noch keine Messwerte')
  })
  it('Weitergeben bietet Kopieren, CSV und JSON', async () => {
    setStateForTests({ session: offen() })
    await zeige(<Analyse />)
    await klick('Zahlen weitergeben')
    expect(document.body.textContent).toContain('Zahlen kopieren')
    expect(document.body.textContent).toContain('Als Tabelle speichern (CSV)')
    expect(document.body.textContent).toContain('Als JSON speichern')
  })
  it('eine Quelle: der laufende Auftrag zählt nach seiner ersten Runde, sonst der letzte', () => {
    const t = lauf([anfrage(1, 1, 1)])
    const r: RunSummary = { runId: 'live', sessionId: 's0', title: '', status: 'running', startedAt: 9, verifyGreen: false }
    const st = { session: offen(), activeRunId: 'live', runs: [r], runTelemetry: { live: { ...t, rounds: 0, requests: undefined } } }
    expect(letzterLauf(st)).toBe(st.session.runRecords!.r2!.telemetry)
    expect(letzterLauf({ ...st, runTelemetry: { live: t } })).toBe(t)
    expect(chatLaeufe({ ...st, runTelemetry: { live: t } }).map((l) => [l.runId, l.live])).toEqual([['r1', false], ['r2', false], ['live', true]])
  })
})

describe('Kleine Helfer', () => {
  it('Ergebnis eines Befehls in einer Zeile', () => {
    expect(ergebnisZeile(' Tests  2 failed | 47 passed (49)\n')).toBe('2 rot, 47 grün')
    expect(ergebnisZeile('# pass 5\n# fail 0')).toBe('5 grün')
    expect(ergebnisZeile('=== 3 passed in 1.2s ===')).toBe('3 grün')
    expect(ergebnisZeile('added 214 packages in 21s')).toBe('')
  })
  it('Name eines Befehls und Adresse eines Servers', () => {
    expect(['npm install', 'npm test -- --run', 'npm run build', 'node mach.mjs'].map(befehlName)).toEqual(['Abhängigkeiten installieren', 'Tests', 'Bauen', 'node mach.mjs'])
    expect(serverUrl('  ➜  Local:   http://localhost:5173/')).toBe('http://localhost:5173/')
    expect(serverUrl('listening on http://0.0.0.0:8000.')).toBe('http://localhost:8000')
    expect(serverUrl('siehe https://beispiel.de:8080/')).toBeUndefined()
  })
})
