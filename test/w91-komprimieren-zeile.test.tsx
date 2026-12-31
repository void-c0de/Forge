// @vitest-environment happy-dom
// Welle 91 „/komprimieren zeigt, was geschieht“ am PC: Sofort nach dem Befehl (auch Knopf und Befehlsliste - alle rufen compress) steht unten im
// Chat die Zeile „Fasst den Verlauf zusammen“ mit Uhr, danach an derselben Stelle das Ergebnis mit Zahlen oder ein klarer Satz mit Grund.
// Nur erfundene Daten, kein Modell (Mock-API). Wie es aussieht, zeigen die Bildschirmfotos (nicht im Repository).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
const h = vi.hoisted(() => ({ rufe: [] as Record<string, unknown>[], ab: [] as unknown[], antwort: null as null | (() => Promise<unknown>), verlauf: null as unknown }))
vi.mock('../src/renderer/src/state/api', async () => {
  localStorage.setItem('mock.kuerzen', '2')
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  const echt = api.context.compress
  api.context.compress = (async (o: never) => { h.rufe.push(o); return h.antwort ? h.antwort() : echt(o) }) as typeof api.context.compress
  api.context.compressAbort = async (o) => { h.ab.push(o); return true }
  // der gespeicherte Chat des Mocks hat den erfundenen Verlauf dieses Tests (wie nach einem echten Auftrag)
  const hol = api.sessions.get
  api.sessions.get = async (id) => { const s = await hol(id); return h.verlauf ? { ...s, messages: h.verlauf as never } : s }
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { ChatMessage, RunSummary } from '../src/core/types'
import { kuerzenGesperrt, kuerzungenJeItem, kuerzungenVon, kuerzungZahlen, kuerzungZeile, mitKuerzung, KUERZUNGEN_MAX, type Kuerzung } from '../src/core/kuerzung'
import { KuerzungZeile, ZusammengefasstZeile } from '../src/renderer/src/components/schritte'
import { compress, compressAbort, getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { brauchtPuls } from '../src/renderer/src/lib/ruhe'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let sid = ''
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f(); await new Promise((r) => setTimeout(r, 5)) }) }
const text = (e: Element | null | undefined): string => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()
const schreib = (e: HTMLTextAreaElement, t: string): Promise<void> => tut(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(e, t); e.dispatchEvent(new Event('input', { bubbles: true })) })
const taste = (e: HTMLElement, key: string): Promise<void> => tut(() => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const feld = (): HTMLTextAreaElement => $('.composer textarea') as HTMLTextAreaElement
const VERLAUF: ChatMessage[] = Array.from({ length: 6 }, (_, i): ChatMessage => ({ role: i % 2 ? 'assistant' : 'user', content: `Erfundene Nachricht ${i} zur Lagerliste`, createdAt: 10 + i }))
const STATS = { contextWindow: 98_304, usedTokens: 42_000, usedPct: 43, lastPromptTokens: 41_000, lastCompletionTokens: 50, tokensPerSecond: 20, lastResponseMs: 1000 }
const zeile = (): HTMLElement | null => $('[data-schritt="kuerzung"]')
/** Was im Chat untereinander steht (Antworten und die Zeile). */
const folge = (): string[] => $$('.chat-inner > *').flatMap((e) => (e.matches('.msg') ? ['msg'] : e.querySelector('[data-schritt="kuerzung"]') || e.matches('[data-schritt="kuerzung"]') ? ['zeile'] : []))
const K = (x: Partial<Kuerzung>): Kuerzung => ({ id: 'k1', method: 'summarize', at: 1000, nach: 2, stand: 'fertig', ...x })

beforeEach(async () => {
  h.rufe.length = 0; h.ab.length = 0; h.antwort = null; h.verlauf = VERLAUF
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], session: null, activeRunId: null, runs: [], kuerzend: {} })
  sid = (await getApi().sessions.create({ cwd: '/tmp/erfunden/lager', mode: 'auto' })).id
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(sid))
  await tut(() => setStateForTests({ session: { ...getState().session!, messages: VERLAUF, stats: STATS as never } }))
})
afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('Worte und Zahlen (core/kuerzung.ts) - dieselben am PC, am Handy und beim Kürzen von selbst', () => {
  it('„42.000 → 6.200 Token, 85 % kürzer“', () => {
    expect(kuerzungZahlen(42_000, 6_200)).toBe('42.000 → 6.200 Token, 85 % kürzer')
    expect(kuerzungZahlen(900, 900)).toBe('900 → 900 Token')
  })
  it('jeder Stand hat seinen Satz; ein Fehlschlag nennt den Grund', () => {
    expect(kuerzungZeile(K({ stand: 'laeuft' }))).toMatchObject({ verb: 'Fasst den Verlauf zusammen', ergebnis: '' })
    expect(kuerzungZeile(K({ before: 42_000, after: 6_200 })).satz).toBe('Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer')
    expect(kuerzungZeile(K({ method: 'drop_tool_outputs', before: 42_000, after: 30_000 })).satz).toBe('Alte Ausgaben entfernt: 42.000 → 30.000 Token, 29 % kürzer')
    expect(kuerzungZeile(K({ stand: 'nichts' })).satz).toBe('Nichts gekürzt: Der Verlauf ist noch kurz, es gab nichts zusammenzufassen')
    expect(kuerzungZeile(K({ stand: 'nichts', method: 'drop_tool_outputs' })).satz).toBe('Nichts gekürzt: Es gab keine alten Ausgaben mehr zu entfernen')
    expect(kuerzungZeile(K({ stand: 'fehler', grund: 'Der Modell-Server antwortet nicht.' }))).toMatchObject({ verb: 'Zusammenfassen ging nicht', ergebnis: 'Der Modell-Server antwortet nicht.', ton: 'schlecht' })
    expect(kuerzungZeile(K({ stand: 'abgebrochen' })).satz).toBe('Zusammenfassen abgebrochen: Der Verlauf ist unverändert')
    expect(kuerzenGesperrt('summarize')).toContain('kein Auftrag mehr läuft')
  })
  it('Stelle im Chat: hinter der Nachricht, nach der der Befehl kam; die eigene Zeile zählt nur einmal; nach dem Zurückspulen fällt sie weg', () => {
    const a = K({ id: 'a', nach: 2 }), b = K({ id: 'b', nach: 6, stand: 'laeuft' })
    // dieselbe Kennung zählt nur einmal; steht das Ergebnis schon im gespeicherten Chat, gilt es (Gegenprobe: test/w91-komprimieren-gegenprobe)
    expect(kuerzungenVon([a, K({ id: 'b', nach: 6 })], b, 6).map((k) => [k.id, k.stand])).toEqual([['a', 'fertig'], ['b', 'fertig']])
    expect(kuerzungenVon([a], b, 6).map((k) => [k.id, k.stand])).toEqual([['a', 'fertig'], ['b', 'laeuft']])
    expect(kuerzungenVon([a], b, 4).map((k) => k.id)).toEqual(['a'])
    // Stücke beginnen bei Nachricht 0, 1 und 4 (das letzte fasst mehrere Nachrichten zu einem Schritt zusammen)
    const m = kuerzungenJeItem([K({ id: 'o', nach: 0 }), a, b], [0, 1, 4])
    expect([...m.entries()].map(([i, l]) => [i, l.map((k) => k.id)])).toEqual([[-1, ['o']], [1, ['a']], [2, ['b']]])
    expect(mitKuerzung(Array.from({ length: KUERZUNGEN_MAX }, (_, i) => K({ id: `x${i}` })), K({ id: 'neu' }))).toHaveLength(KUERZUNGEN_MAX)
  })
  it('kürzt Forge während eines Auftrags von selbst, nennt die Zeile dieselben Zahlen', () => {
    const html = renderToStaticMarkup(<ZusammengefasstZeile vorher={52_300} nachher={18_900} text="Erfundene Zusammenfassung" />)
    expect(text(Object.assign(document.createElement('div'), { innerHTML: html }))).toBe('Verlauf zusammengefasst52.300 → 18.900 Token, 64 % kürzer')
  })
})

describe('die Zeile im Chat', () => {
  it('steht sofort da: Verb, laufende Uhr, drehendes Zeichen, „Abbrechen“ - unten im Chat, das Eingabefeld ist frei', async () => {
    let fertig!: (v: unknown) => void
    h.antwort = () => new Promise((r) => (fertig = r))
    await tut(() => { void compress('summarize', 'achte auf die Tests') })
    expect(h.rufe).toEqual([{ sessionId: sid, method: 'summarize', id: expect.stringMatching(/^k-/), fokus: 'achte auf die Tests' }])
    const z = zeile()!
    expect(z.getAttribute('data-stand')).toBe('laeuft')
    expect(z.getAttribute('role')).toBe('status')
    expect(text(z.querySelector('.v'))).toBe('Fasst den Verlauf zusammen')
    expect(z.querySelector('.spinner')).not.toBeNull() // das gemeinsame Laderad: Vierteldrehungen im Takt, keine endlose Animation
    expect(text(z.querySelector('.kz-uhr'))).toMatch(/Sek\.|^\d/)
    expect(folge().at(-1)).toBe('zeile')
    expect(feld().disabled).toBe(false)
    // das Ergebnis steht an derselben Stelle
    await tut(() => fertig({ removedTokens: 35_800, before: 42_000, after: 6_200, text: 'Ziel: erfundene Lagerliste.', stats: { ...STATS, usedTokens: 6_200 } }))
    expect($$('[data-schritt="kuerzung"]')).toHaveLength(1)
    expect(text(zeile())).toBe('Verlauf zusammengefasst42.000 → 6.200 Token, 85 % kürzer')
    expect(folge().at(-1)).toBe('zeile')
    expect(getState().toasts).toEqual([]) // die Zeile sagt es, kein Toast obendrauf
    // aufgeklappt: die Zusammenfassung, wie das Modell sie bekommt
    await tut(() => zeile()!.click())
    expect(text($('.kz .det'))).toContain('Das bekommt das Modell statt des alten Verlaufs')
    expect(text($('.kz .det'))).toContain('Ziel: erfundene Lagerliste.')
    expect(text($('.kz .det'))).toContain('Bleibt vollständig stehen')
  })
  it('bleibt an ihrer Stelle, wenn es weitergeht, und geht nie in eine Nachricht', async () => {
    h.antwort = async () => ({ removedTokens: 35_800, before: 42_000, after: 6_200, stats: { ...STATS, usedTokens: 6_200 } })
    await tut(() => compress('summarize'))
    const vorher = getState().session!.messages
    expect(vorher.map((m) => m.content).join('\n')).not.toMatch(/zusammengefasst|kürzer/)
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [...vorher, { role: 'user', content: 'Erfundene nächste Frage', createdAt: 99 }, { role: 'assistant', content: 'Erfundene nächste Antwort', createdAt: 100 }] } }))
    // Reihenfolge auf der Seite: letzte alte Nachricht, die Zeile, dann die neue Frage und ihre Antwort
    const ganz = text($('.chat-inner'))
    const wo = ['Erfundene Nachricht 5', 'Verlauf zusammengefasst', 'Erfundene nächste Frage', 'Erfundene nächste Antwort'].map((t) => ganz.indexOf(t))
    expect(wo.every((n) => n >= 0)).toBe(true)
    expect([...wo].sort((x, y) => x - y)).toEqual(wo)
    expect($$('[data-schritt="kuerzung"]')).toHaveLength(1)
  })
  it('nach dem Neuladen steht sie wieder da (sie liegt im gespeicherten Chat neben den Nachrichten)', async () => {
    await tut(() => compress('summarize'))
    await tut(() => setStateForTests({ kuerzend: {}, session: null }))
    await tut(() => openSession(sid))
    const gespeichert = (await getApi().sessions.get(sid)).kuerzungen!
    expect(gespeichert.map((k) => k.id)).toEqual([h.rufe[0]!['id']]) // unter der Kennung, die das Fenster mitgab
    expect(zeile()).not.toBeNull()
    expect(getState().session!.messages.some((m) => /gekürzt|zusammengefasst/.test(m.content))).toBe(false)
  })
  it('Fehlschlag: ein klarer Satz mit Grund, in Rot, ohne Toast; der Verlauf ist unverändert', async () => {
    h.antwort = async () => { throw new Error("Error invoking remote method 'context:compress': Error: Der Modell-Server antwortet nicht.") }
    await tut(() => compress('summarize'))
    expect(zeile()!.parentElement!.getAttribute('data-stand')).toBe('fehler')
    expect(text(zeile())).toBe('Zusammenfassen ging nichtDer Modell-Server antwortet nicht.')
    expect(zeile()!.querySelector('.r.err')).not.toBeNull()
    expect(getState().session!.stats!.usedTokens).toBe(42_000)
  })
  it('nichts zu kürzen: „Nichts gekürzt“ mit Grund', async () => {
    h.antwort = async () => ({ removedTokens: 0, before: 900, after: 900, stats: STATS })
    await tut(() => compress('summarize'))
    expect(text(zeile())).toBe('Nichts gekürztDer Verlauf ist noch kurz, es gab nichts zusammenzufassen')
  })
  it('„Alte Ausgaben entfernen“ bekommt dieselbe Ergebniszeile', async () => {
    h.antwort = async () => ({ removedTokens: 12_000, before: 42_000, after: 30_000, stats: { ...STATS, usedTokens: 30_000 } })
    await tut(() => compress('drop_tool_outputs'))
    expect(text(zeile())).toBe('Alte Ausgaben entfernt42.000 → 30.000 Token, 29 % kürzer')
  })
  it('ein älterer Hauptprozess (nennt nur, wie viel wegfiel): die Zeile rechnet aus dem Stand davor', async () => {
    h.antwort = async () => ({ removedTokens: 35_800, stats: { ...STATS, usedTokens: 6_200 } })
    await tut(() => compress('summarize'))
    expect(text(zeile())).toBe('Verlauf zusammengefasst42.000 → 6.200 Token, 85 % kürzer')
  })
  it('Abbrechen an der Zeile und Esc im Eingabefeld: „abgebrochen“, kein Fehler', async () => {
    let scheitert!: (e: Error) => void
    h.antwort = () => new Promise((_r, j) => (scheitert = j))
    await tut(() => { void compress('summarize') })
    await taste(feld(), 'Escape')
    expect(h.ab).toEqual([{ sessionId: sid }])
    await tut(() => scheitert(new Error('Zusammenfassen abgebrochen.')))
    expect(text(zeile())).toBe('Zusammenfassen abgebrochenDer Verlauf ist unverändert')
    expect(zeile()!.querySelector('.r.err')).toBeNull()
    expect(compressAbort()).toBe(false) // läuft keines mehr
    // der Knopf an der laufenden Zeile tut dasselbe
    h.antwort = () => new Promise(() => undefined)
    await tut(() => { void compress('summarize') })
    await tut(() => $('.kz-ab')!.click())
    expect(h.ab).toHaveLength(2)
  })
})

describe('läuft gerade ein Auftrag', () => {
  const lauf = (): RunSummary => ({ runId: 'r1', sessionId: sid, title: 'Erfunden', status: 'running', startedAt: 1, verifyGreen: false })
  it('sagt ein Hinweis, warum es jetzt nicht geht; nichts wird begonnen', async () => {
    await tut(() => setStateForTests({ runs: [lauf()], activeRunId: 'r1' }))
    expect(await compress('summarize')).toBe(false)
    expect(h.rufe).toEqual([])
    expect(zeile()).toBeNull()
    expect(getState().toasts.at(-1)?.text).toBe(kuerzenGesperrt('summarize'))
  })
  it('der getippte Befehl samt Text bleibt im Eingabefeld stehen', async () => {
    await tut(() => setStateForTests({ runs: [lauf()], activeRunId: 'r1' }))
    await schreib(feld(), '/komprimieren achte auf die erfundenen Tests')
    await taste(feld(), 'Enter')
    expect(feld().value).toBe('/komprimieren achte auf die erfundenen Tests')
    expect(h.rufe).toEqual([])
    expect(getState().toasts.at(-1)?.text).toContain('kein Auftrag mehr läuft')
  })
  it('ohne Auftrag: der Befehl leert das Feld sofort und die Zeile steht da', async () => {
    h.antwort = () => new Promise(() => undefined)
    await schreib(feld(), '/komprimieren achte auf die erfundenen Tests')
    await taste(feld(), 'Enter')
    expect(feld().value).toBe('')
    expect(h.rufe[0]).toMatchObject({ method: 'summarize', fokus: 'achte auf die erfundenen Tests' })
    expect(text(zeile()!.querySelector('.v'))).toBe('Fasst den Verlauf zusammen')
  })
})

describe('Bewegung', () => {
  it('die Zeile für sich: nur das Zeichen dreht sich, die Uhr schreibt am React-Baum vorbei', () => {
    const html = renderToStaticMarkup(<KuerzungZeile k={K({ stand: 'laeuft', at: Date.now() - 4000 })} />)
    expect(html).toContain('class="spinner"')
    // das Laderad dreht sich nur, solange etwas läuft: das Zusammenfassen zählt dazu
    expect(brauchtPuls({ activeRunId: null, kuerzend: { s1: K({ stand: 'laeuft' }) } })).toBe(true)
    expect(brauchtPuls({ activeRunId: null, kuerzend: { s1: K({ stand: 'fertig' }) } })).toBe(false)
    expect(html).toMatch(/class="kz-uhr">4 Sek/)
  })
})
