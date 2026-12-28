// @vitest-environment happy-dom
// Funde der großen Prüfung im Gespräch: rote Tests hinter „| tail“, Warteschlange, Vermerke für das Modell, Fehler in Worten, Reste nach
// „Zurückspulen“, doppelte Angaben, schmale Fenster, Analyse. Mock-API, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ hoerer: [] as ((e: unknown) => void)[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.hoerer.push(cb as (e: unknown) => void); return () => undefined }
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { HARNESS_INTERRUPTED_NOTE, HARNESS_STOPPED_NOTE, type BgTaskInfo, type ChatMessage, type RunEvent, type RunSummary, type Session } from '../src/core/types'
import { ohneVermerk, wieAngezeigt } from '../src/core/prompts/harness-display'
import { fehlerInWorten } from '../src/core/llm/fehlertext'
import { letzterStand, pruefungVon, tests } from '../src/core/pruefstand'
import { ordnerFragen } from '../src/core/tools/ordner-frage'
import { beschreibe, zustandVon } from '../src/renderer/src/components/schritte/sicht'
import { ORDNER_NEIN_TEXT } from '../src/renderer/src/components/schritte/texte'
import { suche } from '../src/renderer/src/lib/chatsuche'
import { wartetAuf } from '../src/renderer/src/lib/warteschlange'
import { sessionToMarkdown } from '../src/main/fork'
import { indexSession } from '../src/main/chat-search'
import { applyRunList, getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { schrittErgebnis, stuecke } from '../mobile/src/lib/stuecke'
import { chatText } from '../mobile/src/blatt/Einzelheiten'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root, host: HTMLElement
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const ev = (e: RunEvent): Promise<void> => tut(() => { for (const f of h.hoerer) f(e) })
const klick = (el: Element | null | undefined): Promise<void> => tut(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
const knopf = (t: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent!.trim() === t)
const lauf = (runId: string, sessionId: string, status: RunSummary['status'], x: Partial<RunSummary> = {}): RunSummary => ({ runId, sessionId, title: 'Erfunden', status, startedAt: Date.now(), verifyGreen: false, ...x })
const A = '/tmp/erfunden/wetter'

async function start(): Promise<{ a: string; b: string }> {
  const api = getApi()
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  const neu = async (t: string): Promise<string> => { const s = await api.sessions.create({ cwd: A, mode: 'auto' }); await api.sessions.rename(s.id, t); return s.id }
  const a = await neu('Zeitumstellung im Verlauf'), b = await neu('Zweiter Chat')
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(b))
  return { a, b }
}
const mitNachrichten = (messages: ChatMessage[], x: Partial<Session> = {}): Promise<void> => tut(() => setStateForTests({ session: { ...getState().session!, messages, ...x } }))
beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, memoryOpen: false, settingsOpen: false, toasts: [], session: null, activeRunId: null, runs: [], runStartAt: {}, continueOffer: {}, permissions: [], waitProgress: null, waitSince: null })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('Rote Tests sind nie grün', () => {
  const ROT = 'exit 0 in 3100ms\n Test Files  1 failed | 3 passed (4)\n      Tests  1 failed | 48 passed (49)\n   Duration  2.10s'
  const ruf = { id: 'c1', name: 'run_command', arguments: { command: 'npm test 2>&1 | tail -20' } }
  it('Befehl endet mit 0, die Tests sind rot: die Zeile sagt „1 rot“, aufgeklappt „1 Test rot“', () => {
    const b = beschreibe({ call: ruf, zustand: zustandVon({ aus: ROT, ok: true, aktiv: false, wartet: false }), aus: ROT })
    expect([b.ergebnis, b.ton]).toEqual(['1 rot', 'schlecht'])
    expect(b.sichten[0]).toMatchObject({ art: 'befehl', stand: '1 Test rot · 3,1 Sek.' })
    expect(JSON.stringify(b)).not.toMatch(/Ohne Fehler|48 grün/)
  })
  it('alle grün bleibt grün, mehrere rote stehen in der Mehrzahl', () => {
    const gut = ROT.replace('1 failed | 48', '49').replace('1 failed | 3', '4')
    expect(beschreibe({ call: ruf, zustand: 'gut', aus: gut })).toMatchObject({ ergebnis: '49 grün', sichten: [{ stand: 'Ohne Fehler · 3,1 Sek.' }] })
    expect(beschreibe({ call: ruf, zustand: 'gut', aus: ROT.replace('1 failed | 48', '2 failed | 47') })).toMatchObject({ ergebnis: '2 rot', sichten: [{ stand: '2 Tests rot · 3,1 Sek.' }] })
  })
  it('dasselbe bei einem Prüfbefehl mit „| tail“ - Zeile, Endzeile und Chatliste', () => {
    const kurz = 'VERIFY GRÜN: exit 0 in 3100ms · 46 passed, 2 skipped (49)' // so steht es im Verlauf: es fehlt einer
    expect(tests(kurz)).toEqual({ gut: 46, rot: 1 })
    expect(tests('VERIFY GRÜN: exit 0 in 3100ms · 47 passed, 2 skipped (49)')).toEqual({ gut: 47, rot: 0 })
    expect(pruefungVon([{ name: 'verify', aus: kurz, ok: true }])).toEqual({ text: '1 Test rot', gut: false })
    expect(beschreibe({ call: { id: 'v', name: 'verify', arguments: {} }, zustand: 'gut', aus: kurz })).toMatchObject({ ergebnis: '1 rot', ton: 'schlecht' })
    expect(letzterStand([{ role: 'user', content: 'x', runId: 'r' }, { role: 'tool', toolName: 'verify', content: kurz, ok: true }])).toEqual({ text: '1 Test rot', gut: false })
  })
  it('Handy: im Fenster der Schritte steht „1 rot“; der Befehl selbst ist nicht fehlgeschlagen, die Zeile im Chat bleibt ruhig', () => {
    const l = stuecke({ messages: [{ role: 'user', content: 'Prüf das', createdAt: 1, runId: 'r' }, { role: 'assistant', content: '', createdAt: 2, toolCalls: [ruf] }, { role: 'tool', toolCallId: 'c1', toolName: 'run_command', content: ROT, ok: true, createdAt: 3 }] as never })
    const g = l.find((x) => x.art === 'gruppe')!
    expect(g).toMatchObject({ schritte: [{ schlecht: false }] })
    expect(schrittErgebnis((g as Extract<typeof g, { art: 'gruppe' }>).schritte[0]!)).toEqual({ text: '1 rot', ton: 'schlecht' })
  })
})

describe('Nachricht in der Warteschlange', () => {
  it('sagt, worauf sie wartet, und zählt keine Zeit; die Uhr beginnt, wenn der Auftrag dran ist', async () => {
    const { a, b } = await start()
    await mitNachrichten([{ role: 'user', content: 'Und jetzt das', createdAt: 5 }])
    const vorhin = Date.now() - 42_000
    await tut(() => { setStateForTests({ activeRunId: 'r2', waitSince: vorhin }); applyRunList([lauf('r2', b, 'queued', { startedAt: vorhin }), lauf('r1', a, 'running', { startedAt: vorhin })]) })
    const satz = 'Wartet, bis „Zeitumstellung im Verlauf“ fertig ist'
    expect($('.msg.working')!.textContent).toContain(satz)
    expect($('.msg.working')!.textContent).not.toMatch(/verarbeitet|\d:\d\d/)
    expect($('.stg-zeile')!.textContent).toBe(satz)
    await tut(() => applyRunList([lauf('r2', b, 'running'), lauf('r1', a, 'success')]))
    expect(getState().waitSince! - vorhin).toBeGreaterThan(41_000)
    expect($('.msg.working')!.textContent).toMatch(/^\s*Liest den Verlauf ein · 0:0\d/)
    expect($('.stg-zeile')!.textContent).toMatch(/^Arbeitet seit [0-2] Sek/)
  })
  it('auch hinter einem Auftrag desselben Chats; ohne Vordermann steht nichts Erfundenes da', () => {
    const s = [{ id: 'a', title: 'Neue Unterhaltung' }]
    expect(wartetAuf([lauf('x', 'b', 'queued'), lauf('y', 'b', 'running', { background: true })], s, 'x')).toBe('Wartet, bis der Auftrag dieses Chats im Hintergrund fertig ist')
    expect(wartetAuf([lauf('x', 'b', 'queued'), lauf('y', 'a', 'running')], s, 'x')).toBe('Wartet, bis der Auftrag in einem anderen Chat fertig ist')
    expect(wartetAuf([lauf('x', 'b', 'queued'), lauf('y', 'a', 'running', { background: true })], s, 'x')).toBeNull()
    expect(wartetAuf([lauf('x', 'b', 'running'), lauf('y', 'a', 'running')], s, 'x')).toBeNull()
  })
})

describe('Vermerke für das Modell', () => {
  const halb = (note: string): ChatMessage => ({ role: 'assistant', content: `Der erste halbe Satz${note}`, createdAt: 6 })
  const chat = (note: string): ChatMessage[] => [{ role: 'user', content: 'Erzähl', createdAt: 5, runId: 'r1' }, halb(note)]
  it.each([HARNESS_STOPPED_NOTE, HARNESS_INTERRUPTED_NOTE])('stehen nicht im Chat, in keiner Kopie, keiner Suche und keiner Datei: %s', async (note) => {
    const { b } = await start()
    await mitNachrichten(chat(note))
    expect($('.chat')!.textContent).toContain('Der erste halbe Satz')
    expect(document.body.textContent).not.toContain('[unterbrochen')
    expect(getState().session!.messages[1].content).toContain('[unterbrochen') // der Verlauf selbst bleibt, sonst liest das Modell neu
    const s = { ...getState().session!, id: b }
    expect(sessionToMarkdown(s)).not.toContain('unterbrochen')
    expect(suche(s.messages, 'unterbrochen')).toEqual([])
    expect(indexSession(s).texts.map((t) => t.text)).toEqual(['Erzähl', 'Der erste halbe Satz'])
    expect(chatText(s as never)).not.toContain('unterbrochen')
    expect(stuecke({ messages: s.messages as never }).filter((x) => x.art === 'text')).toMatchObject([{ text: 'Der erste halbe Satz', roh: 'Der erste halbe Satz' }])
  })
  it('gibt für dieselbe Nachricht immer dasselbe Objekt (sonst zeichnete jede Zeile neu) und lässt anderes in Ruhe', () => {
    const m = halb(HARNESS_STOPPED_NOTE), ich: ChatMessage = { role: 'user', content: `Was heißt das?${HARNESS_STOPPED_NOTE}`, createdAt: 1 }
    expect(wieAngezeigt(m)).toBe(wieAngezeigt(m))
    expect(wieAngezeigt(ich)).toBe(ich)
    expect(ohneVermerk(`mitten${HARNESS_STOPPED_NOTE} drin`)).toBe(`mitten${HARNESS_STOPPED_NOTE} drin`)
  })
})

describe('Fehler des Modell-Servers', () => {
  it('stehen in einem Satz da; der Rohtext geht nicht verloren', () => {
    const roh = 'HTTP 500: {"error":{"message":"out of memory"}}'
    expect(fehlerInWorten(roh)).toEqual({ text: 'Der Speicher der Grafikkarte reicht nicht.', roh })
    expect(fehlerInWorten('Der Modell-Server meldet einen Fehler: ggml_vulkan: vk::Device::allocateMemory: ErrorOutOfDeviceMemory').text).toBe('Der Speicher der Grafikkarte reicht nicht.')
    expect(fehlerInWorten('Verbindung zum Modell-Server unterbrochen (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080).').text).toBe('Der Modell-Server antwortet nicht. Läuft er?')
    expect(fehlerInWorten('HTTP 502: <html>Bad Gateway</html>').text).toBe('Der Modell-Server meldet einen Fehler.')
    expect(fehlerInWorten('HTTP 400: {"error":{"message":"erfundenes Feld fehlt"}}').text).toBe('Der Modell-Server hat die Anfrage abgelehnt: erfundenes Feld fehlt.')
    expect(fehlerInWorten('Die Antwort des Modells ist 90 s lang stehen geblieben (kein neues Token).')).toEqual({ text: 'Die Antwort des Modells ist 90 s lang stehen geblieben (kein neues Token).' })
  })
  it('Karte ja, zweiter Hinweis nein; Rohtext erst unter „Einzelheiten“', async () => {
    const { b } = await start()
    const text = 'Der Speicher der Grafikkarte reicht nicht. Mit „Weitermachen“ setzt Forge die Aufgabe an dieser Stelle fort.'
    const fehler = (runId: string): RunEvent => ({ type: 'error', runId, message: text, detail: 'HTTP 500: {"error":{"message":"out of memory"}}', fatal: true, canContinue: true })
    await tut(() => setStateForTests({ runs: [lauf('r1', b, 'running')], activeRunId: 'r1' }))
    await ev({ type: 'error', runId: 'r1', message: 'Der Speicher der Grafikkarte reicht nicht. Neuer Versuch 2/2 in 5 s …', detail: 'HTTP 500: {}', fatal: false })
    expect(getState().toasts.at(-1)?.text).toContain('Neuer Versuch 2/2')
    await ev(fehler('r1'))
    expect(getState().toasts.filter((t) => t.text.includes('Neuer Versuch'))).toEqual([])
    expect(document.body.textContent!.split('Der Speicher der Grafikkarte reicht nicht.')).toHaveLength(2)
    expect(getState().toasts.map((t) => t.text)).not.toContain(text)
    expect(document.body.textContent).not.toMatch(/HTTP|\{"error/)
    expect(knopf('Weitermachen')).toBeTruthy()
    await klick(knopf('Einzelheiten'))
    expect($('.ak-roh')!.textContent).toContain('HTTP 500: {"error"')
    // Wer gerade in den Einstellungen ist, sieht die Karte nicht: dann meldet es der Hinweis
    await tut(() => setStateForTests({ runs: [lauf('r2', b, 'running')], activeRunId: 'r2', settingsOpen: true }))
    await ev(fehler('r2'))
    expect(getState().toasts.map((t) => t.text)).toContain(text)
  })
  it('ein Auftrag, der am Rundenlimit endet, sagt es ebenfalls nur einmal', async () => {
    const { b } = await start()
    await tut(() => setStateForTests({ runs: [lauf('r1', b, 'running')], activeRunId: 'r1' }))
    await ev({ type: 'done', runId: 'r1', status: 'incomplete', finalMessage: '', verifyGreen: false, reason: 'round_limit', canContinue: true })
    expect(document.body.textContent!.split('Forge hat sehr viele Schritte gebraucht und angehalten.')).toHaveLength(2)
    expect(document.body.textContent).toContain('Weitermachen')
  })
})

describe('Nach „Zurückspulen“', () => {
  const vorher: ChatMessage[] = [{ role: 'user', content: 'Eins', createdAt: 10, runId: 'r1' }, { role: 'assistant', content: 'Antwort eins', createdAt: 11 }]
  const zweite: ChatMessage[] = [{ role: 'user', content: 'Zwei', createdAt: 20, runId: 'r2' }, { role: 'assistant', content: 'Antwort zwei', createdAt: 21 }]
  const ende = (): number => document.querySelectorAll('.laufende').length
  it('verschwindet die Endzeile des zurückgespulten Laufs', async () => {
    const { b } = await start()
    await tut(() => setStateForTests({ runs: [lauf('r2', b, 'aborted', { startedAt: 20, endedAt: 25 })], runStartAt: { r2: 20 } }))
    await mitNachrichten([...vorher, ...zweite])
    expect(ende()).toBe(1)
    await mitNachrichten(vorher)
    expect(ende()).toBe(0)
    await tut(() => setStateForTests({ runStartAt: {} })) // am Handy zurueckgespult: der Anfang des Laufs ist hier nicht bekannt
    expect(ende()).toBe(0)
  })
  it('ein Lauf ohne bekannte Stelle, dessen Antwort noch dasteht, behält seine Endzeile', async () => {
    const { b } = await start()
    await tut(() => setStateForTests({ runs: [lauf('r2', b, 'aborted', { startedAt: 20, endedAt: 25 })] }))
    await mitNachrichten([...vorher, ...zweite.map(({ runId: _weg, ...m }) => m)])
    expect(ende()).toBe(1)
  })
})

describe('„Nein“ in der Ordner-Frage', () => {
  it('steht grau als „abgelehnt“ da, nicht als Fehler', async () => {
    const fremd = mkdtempSync(join(tmpdir(), 'forge-w76-'))
    const datei = join(fremd, 'plan.md')
    writeFileSync(datei, 'x')
    const f = ordnerFragen({ folders: { cwd: A, platform: 'linux', list: () => [{ name: 'wetter', path: A, access: 'aendern' }] } as never, ask: (async () => [{ selected: [2] }]) as never, add: () => undefined, signal: new AbortController().signal, refusal: () => null })
    const satz = await f.klaeren('read_file', { path: datei }, 'read')
    rmSync(fremd, { recursive: true, force: true })
    expect(satz?.startsWith(ORDNER_NEIN_TEXT)).toBe(true) // derselbe Satz wie im Hauptprozess
    const z = zustandVon({ aus: satz!, ok: false, aktiv: false, wartet: false })
    const b = beschreibe({ call: { id: 'x', name: 'read_file', arguments: { path: datei } }, zustand: z, aus: satz! })
    expect([z, b.ergebnis, b.ton]).toEqual(['abgelehnt', 'abgelehnt', undefined])
    expect(JSON.stringify(b.sichten)).toContain('Du wolltest nicht, dass Forge in diesen Ordner schaut.')
  })
})

describe('Nichts steht doppelt da', () => {
  const freigabe = async (path: string): Promise<string> => {
    const { b } = await start()
    await tut(() => setStateForTests({ runs: [lauf('r1', b, 'running')], activeRunId: 'r1', permissions: [{ runId: 'r1', call: { id: 'c1', name: 'write_file', arguments: { path, content: 'neu\n' } } }] as never }))
    return $('.karte.freigabe')!.textContent!
  }
  it('Freigabe: der Name in der Frage reicht; mit Ordner steht der ganze Pfad einmal darunter', async () => {
    expect((await freigabe('a.txt')).split('a.txt')).toHaveLength(2)
    await act(async () => { root.unmount() }); root = createRoot(host)
    expect(await freigabe('src/tief/a.txt')).toContain('src/tief/a.txt')
  })
  it('Freigabe: ein Name mit verstecktem Zeichen wird trotzdem ausgeschrieben', async () => {
    await freigabe('a\u0007.txt')
    expect($('.karte.freigabe .ak-was')).toBeTruthy()
  })
  it('Hintergrund: ein Befehl ohne eigenen Namen steht einmal da, darunter sein Chat', async () => {
    const { b } = await start()
    const lang = `node skript.js ${'--erfunden '.repeat(12)}`.trim()
    const t = (id: string, prompt: string, title: string, x: Partial<BgTaskInfo> = {}): BgTaskInfo => ({ id, kind: 'befehl', sessionId: b, cwd: A, prompt, title, status: 'running', startedAt: Date.now() - 1000, step: 'Läuft', ...x } as BgTaskInfo)
    await tut(() => setStateForTests({ panel: 'hintergrund', bgTasks: [t('1', 'node ping.js', 'node ping.js'), t('2', 'node fertig.js', 'node fertig.js', { status: 'done', step: 'Ohne Fehler', finishedAt: Date.now() }), t('3', lang, `${lang.slice(0, 63).trim()}…`), t('4', 'npm test', 'Tests')] }))
    await vi.waitFor(() => { if (document.querySelectorAll('.job').length < 4) throw new Error('lädt noch') })
    const unter = Object.fromEntries([...document.querySelectorAll('.job')].map((j) => [j.querySelector('.kv span')!.textContent!.slice(0, 14), j.querySelector('.job-d')!.textContent]))
    expect(unter).toEqual({ 'node ping.js': 'Zweiter Chat', 'node fertig.js': 'Zweiter Chat', 'node skript.js': 'Zweiter Chat', Tests: 'npm test' })
  })
})

describe('Aussehen', () => {
  const css = readFileSync(join(__dirname, '../src/renderer/src/styles/schritte.css'), 'utf8')
  it('keine Regel nimmt einer Schritt-Zeile ihr Ergebnis weg', () => {
    for (const m of css.matchAll(/([^{}]*)\{[^{}]*display:\s*none[^{}]*\}/g)) expect(m[1]).not.toMatch(/\.schritt \.r\b/)
  })
  it('„Statistik“ und „…“ stehen in einem gemeinsamen Kasten', async () => {
    const { b } = await start()
    await tut(() => setStateForTests({ runs: [lauf('r1', b, 'aborted', { endedAt: Date.now() + 5 })] }))
    await mitNachrichten([{ role: 'user', content: 'Eins', createdAt: 1, runId: 'r1' }, { role: 'assistant', content: 'x', createdAt: 2 }])
    expect([...$('.eh-mehr')!.children].map((k) => k.textContent || k.getAttribute('aria-label'))).toEqual(['Statistik', 'Mehr zu diesem Auftrag'])
  })
  it('Analyse zeigt angebotene Werkzeuge und vorab gefundene Dateien, aber nur, wenn sie gemessen sind', async () => {
    const { b } = await start()
    const t = { totalMs: 9000, prefillMs: 1000, thinkingMs: 1000, outputMs: 1000, toolsMs: 0, verifyMs: 0, rounds: 1, toolCalls: 0, cachedTokens: 10, newTokens: 5, rereadTokens: 0, outTokens: 9 }
    await tut(() => setStateForTests({ panel: 'analyse', runs: [lauf('r1', b, 'success')], runTelemetry: { r1: { ...t, toolsOffered: 23, scoutFiles: 4 } } as never }))
    await mitNachrichten([{ role: 'user', content: 'Eins', createdAt: 1, runId: 'r1' }, { role: 'assistant', content: 'x', createdAt: 2 }])
    await vi.waitFor(() => { if (!document.body.textContent!.includes('Vorbereitung')) throw new Error('lädt noch') })
    const zeilen = [...document.querySelectorAll('.kv')].map((k) => k.textContent)
    expect(zeilen).toEqual(expect.arrayContaining(['Werkzeuge angeboten23', 'Dateien vorab gefunden4']))
    await tut(() => setStateForTests({ runTelemetry: { r1: t } as never }))
    expect(document.body.textContent).not.toContain('Vorbereitung')
  })
})
