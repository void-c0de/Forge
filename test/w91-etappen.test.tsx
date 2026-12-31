// @vitest-environment happy-dom
// Welle 91: Etappen-Karte am oberen Rand des Eingabefelds (Entwurf „Am Eingabefeld“). Echte Oberfläche gegen die Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { BALKEN_MAX, etappenStand } from '../src/renderer/src/components/eingabe/Etappen'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { RunTask, RunTaskStatus } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const klick = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click() })
const etappen = (...l: RunTaskStatus[]): RunTask[] => l.map((status, i) => ({ id: `t${i}`, title: `Erfundene Etappe ${i + 1}`, status, files: [] }))
const lauf = (o: Record<string, unknown> = {}) => ({ runId: 'r-1', sessionId: getState().session!.id, title: 'Erfunden', status: 'running' as const, startedAt: Date.now() - 14_300, verifyGreen: false, ...o })
const laeuft = (tasks: RunTask[], o: Record<string, unknown> = {}): Promise<void> => act(async () => { setStateForTests({ activeRunId: 'r-1', runs: [lauf()], tasks: { 'r-1': tasks }, ...o } as never) })
const FRAGE = [{ runId: 'r-1', askId: 'a1', questions: [{ header: 'Farbe', question: 'Welche Farbe?', options: [{ label: 'Hell' }, { label: 'Dunkel' }] }] }]

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  localStorage.clear()
  setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, asks: [], permissions: [], toasts: [], steering: {}, queued: {}, tasks: {}, runNotes: {}, activeRunId: null, waitProgress: null, continueOffer: {}, mode: 'auto', panel: null })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  const id = getState().sessions.find((s) => s.id === 'mock-session-1')?.id ?? getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(id) })
  await act(async () => { setStateForTests({ toasts: [], runs: [], hooksPrompt: null }) })
})
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks() })

describe('Welche Etappe gilt als die laufende (nur Anzeige)', () => {
  it('meldet das Modell keine als laufend, ist es während des Auftrags die erste offene; wartet der Auftrag, keine', () => {
    const alleOffen = etappen('open', 'open', 'open', 'open')
    expect(etappenStand(alleOffen)).toEqual({ nr: 1, von: 4, titel: 'Erfundene Etappe 1', laufend: 0 })
    expect(etappenStand(alleOffen, true)).toMatchObject({ nr: 1, laufend: -1 })
    expect(etappenStand(etappen('done', 'failed', 'open', 'open'))).toMatchObject({ nr: 3, laufend: 2 })
    expect(etappenStand(etappen('done', 'open', 'running'))).toMatchObject({ nr: 3, laufend: 2 }) // eine gemeldete geht vor
    expect(etappenStand(etappen('done', 'running', 'open'), true)).toMatchObject({ nr: 2, laufend: 1 }) // gemeldet bleibt gemeldet, sie steht nur
    expect(etappenStand(etappen('done', 'done'))).toEqual({ nr: 2, von: 2, titel: 'Alle Etappen fertig', laufend: -1 })
    expect(etappenStand([])).toBeNull()
    expect(alleOffen.every((t) => t.status === 'open')).toBe(true) // die Daten bleiben, wie sie sind
  })
  it('Fehler aus dem Bildschirmfoto: alle „offen“, der Auftrag läuft - die erste ist hervorgehoben, im Kopf und in der Liste', async () => {
    await laeuft(etappen('open', 'open', 'open', 'open'))
    expect($$('.stg-seg i').map((e) => e.className)).toEqual(['on', 'offen', 'offen', 'offen'])
    expect($('.stg-zeile')!.textContent).toBe('Erfundene Etappe 11 von 4')
    await klick($('.stg-zeile'))
    expect($$('.etl .et').map((e) => e.className)).toEqual(['et on', 'et offen', 'et offen', 'et offen'])
    expect(getState().tasks['r-1']!.map((t) => t.status)).toEqual(['open', 'open', 'open', 'open'])
  })
  it('wartet der Auftrag auf den Benutzer, dreht sich nichts: keine erfundene laufende Etappe, eine gemeldete steht', async () => {
    await laeuft(etappen('open', 'open'), { asks: FRAGE })
    expect($$('.stg-seg i').map((e) => e.className)).toEqual(['offen', 'offen'])
    expect($('.etl .et.on')).toBeNull()
    expect($('.stg-fuss')!.textContent).toContain('Wartet auf dich')
    await laeuft(etappen('done', 'running'), { asks: FRAGE })
    expect($('.etl .et.on')!.className).toBe('et on steht')
  })
})

describe('Karte am Eingabefeld', () => {
  it('sitzt direkt über dem Feld, hinter Hinweis, Karten und wartenden Nachrichten', async () => {
    await laeuft(etappen('done', 'running', 'open'), { asks: FRAGE, queued: { [getState().session!.id]: [{ id: 1, text: 'Danach die Tests', attachments: [], at: 1 }] } })
    const karte = $('.composer > .stg')!
    expect(karte.nextElementSibling!.classList.contains('box')).toBe(true)
    const davor = [...karte.parentElement!.children].slice(0, [...karte.parentElement!.children].indexOf(karte)).map((e) => e.className)
    expect(davor).toContain('dock-karten')
    expect(davor.some((c) => c.includes('wartend'))).toBe(true)
  })
  it('Kopf: je Etappe ein Balken, Titel der laufenden, „2 von 3“; aufgeklappt „Etappen“; Pfeil, aria-expanded und aria-controls', async () => {
    await laeuft(etappen('done', 'running', 'failed'))
    const kopf = $('.stg-zeile')!
    expect(kopf.tagName).toBe('BUTTON') // Tastatur: Enter und Leertaste von selbst
    expect($$('.stg-seg i').map((e) => e.className)).toEqual(['ok', 'on', 'bad'])
    expect($('.stg-text')!.textContent).toBe('Erfundene Etappe 2')
    expect($('.stg-zahl')!.textContent).toBe('2 von 3')
    expect(kopf.getAttribute('aria-expanded')).toBe('false')
    expect(kopf.title).toBe('Alle Etappen zeigen')
    expect(document.getElementById(kopf.getAttribute('aria-controls')!)!.className).toBe('falt')
    await klick(kopf)
    expect(kopf.getAttribute('aria-expanded')).toBe('true')
    expect(kopf.title).toBe('Einklappen')
    expect($('.stg-text')!.textContent).toBe('Etappen')
    expect(document.getElementById(kopf.getAttribute('aria-controls')!)!.className).toBe('falt auf')
    expect(kopf.querySelector('.ch.auf')).not.toBeNull()
    await klick(kopf)
    expect($('.stg-text')!.textContent).toBe('Erfundene Etappe 2')
  })
  it('Liste: Haken, Ring, Kreis, eigenes Zeichen für gescheitert (mit Namen für Vorleser); rechts die Zahl der Dateien, wenn bekannt', async () => {
    const l = etappen('done', 'running', 'open', 'failed')
    l[0]!.files = ['a.ts', 'b.ts']; l[0]!.summary = 'Zwei Dateien angelegt.'; l[1]!.files = ['c.ts']
    await laeuft(l)
    await klick($('.stg-zeile'))
    expect($$('.etl .et').map((e) => e.className)).toEqual(['et ok', 'et on', 'et offen', 'et bad'])
    expect($$('.etl .et-m').map((e) => e.getAttribute('aria-label'))).toEqual(['Fertig', 'Läuft', 'Offen', 'Gescheitert'])
    expect($$('.etl .et').map((e) => e.querySelector('small')?.textContent ?? '')).toEqual(['2 Dateien', '1 Datei', '', ''])
    // Einzelheiten je Etappe: nur wo es welche gibt, ist die Zeile ein Knopf
    expect($$('.etl .et').map((e) => e.firstElementChild!.tagName)).toEqual(['BUTTON', 'BUTTON', 'DIV', 'DIV'])
    const erste = $('.etl .et button')!
    expect(erste.getAttribute('aria-expanded')).toBe('false')
    expect(erste.title).toBe('Einzelheiten dieser Etappe')
    await klick(erste)
    expect(erste.getAttribute('aria-expanded')).toBe('true')
    expect($('.etl .et-mehr')!.textContent).toBe('a.ts, b.tsZwei Dateien angelegt.')
  })
  it('Fuß: „Arbeitet seit …“ läuft nur aufgeklappt mit; „In den Hintergrund“ bzw. „Zurückholen“ mit Erklärtext', async () => {
    await laeuft(etappen('done', 'running'))
    expect($('.stg-fuss .stg-uhr')).toBeNull() // zugeklappt läuft keine zweite Uhr
    await klick($('.stg-zeile'))
    expect($('.stg-fuss')!.textContent).toBe('Arbeitet seit\u00a014 Sek.In den Hintergrund')
    expect($('.stg-fuss button')!.title).toMatch(/läuft nebenher weiter/)
    await act(async () => { setStateForTests({ runs: [lauf({ background: true })] } as never) })
    expect($('.stg-fuss button')!.textContent).toBe('Zurückholen')
    expect($('.stg-fuss button')!.title).toMatch(/wieder Vorrang/)
  })
  it(`bis ${BALKEN_MAX} Etappen passen als schmale Balken in den Kopf, darüber steht nur noch die Zahl`, async () => {
    await laeuft(etappen(...Array.from({ length: 12 }, (_, i): RunTaskStatus => (i < 5 ? 'done' : i === 5 ? 'running' : 'open'))))
    expect($$('.stg-seg i')).toHaveLength(12)
    expect($('.stg-seg')!.className).toBe('stg-seg viele')
    expect($('.stg-zahl')!.textContent).toBe('6 von 12')
    await laeuft(etappen(...Array.from({ length: 13 }, (): RunTaskStatus => 'open')))
    expect($('.stg-seg')).toBeNull()
    expect($('.stg-zahl')!.textContent).toBe('1 von 13')
  })
  it('ohne Etappen dieselbe Karte als flache Zeile: „Arbeitet seit …“, „Wartet auf dich“, „Rückgängig“; aufgeklappt Notizen und „In den Hintergrund“', async () => {
    const run = vi.fn()
    await laeuft([], { runNotes: { 'r-1': '- erfundene Notiz' }, toasts: [{ id: 1, text: 'Gesendet.', kind: 'info', key: 'undo-send', action: { label: 'Rückgängig', run } }] })
    expect($('.stg')!.className).toBe('stg flach')
    expect($('.stg-seg')).toBeNull()
    expect($('.etl')).toBeNull()
    expect($('.stg-zeile')!.textContent).toBe('Arbeitet seit 14 Sek.')
    expect($('.stg-zeile')!.title).toBe('Mehr zu diesem Auftrag')
    expect($$('.stg-kopf > button').map((b) => b.textContent)).toEqual(['Arbeitet seit 14 Sek.', 'Rückgängig'])
    await klick($$('.stg-kopf > button')[1])
    expect(run).toHaveBeenCalledOnce()
    await klick($('.stg-zeile'))
    expect($$('.stg .falt.auf button').map((b) => b.textContent)).toEqual(['Notizen des Modells', 'In den Hintergrund'])
    await act(async () => { setStateForTests({ asks: FRAGE } as never) })
    expect($('.stg-zeile')!.textContent).toBe('Wartet auf dich')
  })
})

describe('Aussehen und Bewegung (styles/composer.css)', () => {
  const css = readFileSync(join(__dirname, '../src/renderer/src/styles/composer.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const regel = (s: string): string => new RegExp(`(?:^|\\n)${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  it('die Karte ist schmaler als das Feld, oben rund, und ihr unterer Rand liegt unter dem Feld', () => {
    const k = regel('.stg')
    expect(k).toMatch(/margin: 0 14px calc\(-1 \* var\(--r3\)\)/)
    expect(k).toMatch(/padding-bottom: var\(--r3\)/)
    expect(k).toMatch(/border-radius: var\(--r3\) var\(--r3\) 0 0/)
    expect(k).toMatch(/isolation: isolate/) // nichts aus der Karte ragt über das Feld
    expect(regel('.box')).toMatch(/position: relative/) // das Feld liegt darüber
  })
  it('Falten über grid-template-rows; zugeklappt unsichtbar (nicht mit der Tastatur erreichbar); der Fuß rollt nicht mit der Liste', () => {
    expect(regel('.falt')).toMatch(/grid-template-rows: 0fr; transition: grid-template-rows \.22s/)
    expect(regel('.falt.auf')).toMatch(/grid-template-rows: 1fr/)
    expect(regel('.falt-in')).toMatch(/overflow: hidden; visibility: hidden/)
    expect(regel('.stl')).toMatch(/max-height: 40vh; overflow-y: auto/)
  })
  it('der Ring dreht im Takt der Lebenszeichen, nur über transform, nie endlos; wartet der Auftrag (.steht), bleibt er stehen', () => {
    const dreh = [...css.matchAll(/html\[data-viertel="(\d)"\] \.et\.on:not\(\.steht\) \.et-m \{([^}]*)\}/g)]
    expect(dreh.map((m) => m[1])).toEqual(['0', '1', '2', '3'])
    for (const m of dreh) expect(m[2]).toMatch(/animation: ring-[ab] \.\d+s ease-out;/)
    expect(css).not.toMatch(/infinite/)
    expect(css).toMatch(/@keyframes ring-a \{ from \{ rotate: -90deg; \} \}/)
    // sonst bewegen sich in der Karte nur der Pfeil (transform) und das Falten
    const karte = css.slice(css.indexOf('.stg {'), css.indexOf('.wartend {'))
    expect([...karte.matchAll(/transition: ([a-z-]+)/g)].map((m) => m[1]).sort()).toEqual(['grid-template-rows', 'transform', 'visibility'])
  })
  it('Farben nur aus tokens.css: fertig grün, laufend Signalfarbe, gescheitert rot', () => {
    expect(regel('.et.ok .et-m')).toMatch(/var\(--ok\)/)
    expect(regel('.et.on .et-m')).toMatch(/border-top-color: var\(--live\)/)
    expect(regel('.et.bad .et-m')).toMatch(/var\(--bad\)/)
    expect(regel('.stg-seg .on')).toMatch(/var\(--live\)/)
  })
})
