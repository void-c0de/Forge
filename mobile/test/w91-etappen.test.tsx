// @vitest-environment happy-dom
// Welle 91: Etappen-Karte am oberen Rand des Eingabefelds, in der App dieselbe wie am PC. Echte Oberfläche im Mock-Modus, nur erfundene Daten.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import '../src/lib/mock'
import { CH, type RunTask, type RunTaskStatus } from '../src/lib/types'
import { getClient, getState, queueLater, resetForTests, set } from '../src/state/store'
import { uiVergessen } from '../src/state/ui'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })
const etappen = (...l: RunTaskStatus[]): RunTask[] => l.map((status, i) => ({ id: `t${i}`, title: `Erfundene Etappe ${i + 1}`, status, files: [] }))
const lauf = (tasks: RunTask[], o: { status?: 'running' | 'queued'; fragt?: boolean; notiz?: string } = {}): Promise<void> => act(async () => {
  set((s) => ({
    activeRunId: 'rx', runs: [{ runId: 'rx', sessionId: s.session!.id, title: 'x', status: o.status ?? 'running', startedAt: Date.now() - 14_300, verifyGreen: false }, ...s.runs.filter((r) => r.runId !== 'rx')],
    tasks: { ...s.tasks, rx: tasks }, notes: { ...s.notes, rx: o.notiz ?? '' },
    asks: o.fragt ? [{ runId: 'rx', askId: 'a1', questions: [{ header: 'Farbe', question: 'Welche Farbe?', multiSelect: false, options: [{ label: 'Hell' }, { label: 'Dunkel' }] }] }] : []
  }))
})

beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  history.replaceState(null, '', '?mock=1&screen=chat')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(1500)
})
afterEach(async () => { await act(async () => { root?.unmount() }); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Etappen-Karte in der App', () => {
  it('sitzt direkt am Eingabefeld, hinter den wartenden Nachrichten; ohne Etappen gibt es sie nicht', async () => {
    await lauf([])
    expect(q('.ek')).toBeNull()
    await lauf(etappen('done', 'running', 'open'))
    await act(async () => { queueLater(getState().session!.id, 'Danach die Fußzeile') })
    const karte = q('.ek')!
    expect(karte.nextElementSibling!.classList.contains('bx')).toBe(true)
    expect(karte.previousElementSibling!.classList.contains('wt')).toBe(true)
  })
  it('Kopf: Balken je Etappe, Titel der laufenden, „2 von 3“; aufgeklappt „Etappen“ und aria-expanded', async () => {
    await lauf(etappen('done', 'running', 'failed'))
    const kopf = q('.ek-k')!
    expect(kopf.tagName).toBe('BUTTON')
    expect(alle('.ek-b i').map((e) => e.className)).toEqual(['ok', 'on', 'bad'])
    expect(q('.ek-t')!.textContent).toBe('Erfundene Etappe 2')
    expect(q('.ek-n')!.textContent).toBe('2 von 3')
    expect(kopf.getAttribute('aria-label')).toBe('Etappe 2 von 3: Erfundene Etappe 2')
    expect(kopf.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById(kopf.getAttribute('aria-controls')!)!.className).toBe('ek-f')
    await tipp(kopf)
    expect(kopf.getAttribute('aria-expanded')).toBe('true')
    expect(q('.ek-t')!.textContent).toBe('Etappen')
    expect(document.getElementById(kopf.getAttribute('aria-controls')!)!.className).toBe('ek-f auf')
  })
  it('Liste: Haken, Ring, Kreis, Kreuz mit Namen für Vorleser; Zusammenfassung darunter, rechts die Zahl der Dateien', async () => {
    const l = etappen('done', 'running', 'open', 'failed')
    l[0]!.files = ['a.ts', 'b.ts']; l[0]!.summary = 'Zwei Dateien angelegt.'
    await lauf(l)
    await tipp(q('.ek-k'))
    expect(alle('.ek-l li').map((e) => e.className)).toEqual(['ok', 'on', 'offen', 'bad'])
    expect(alle('.ek-l .ek-m').map((e) => e.getAttribute('aria-label'))).toEqual(['Fertig', 'Läuft', 'Offen', 'Gescheitert'])
    expect(q('.ek-l li')!.textContent).toBe('Erfundene Etappe 1Zwei Dateien angelegt.2 Dateien')
  })
  it('alle „offen“ und der Auftrag läuft: die erste gilt als die laufende (nur Anzeige); wartet er auf dich oder in der Schlange, keine', async () => {
    await lauf(etappen('open', 'open', 'open'))
    expect(alle('.ek-b i').map((e) => e.className)).toEqual(['on', 'offen', 'offen'])
    expect(alle('.ek-l li').map((e) => e.className)).toEqual(['on', 'offen', 'offen'])
    expect(getState().tasks['rx']!.map((t) => t.status)).toEqual(['open', 'open', 'open'])
    await lauf(etappen('open', 'open', 'open'), { fragt: true })
    expect(alle('.ek-l li').map((e) => e.className)).toEqual(['offen', 'offen', 'offen'])
    expect(q('.ek-u span')!.textContent).toBe('Wartet auf dich')
    await lauf(etappen('open', 'open', 'open'), { status: 'queued' })
    expect(alle('.ek-b i').map((e) => e.className)).toEqual(['offen', 'offen', 'offen'])
    await lauf(etappen('done', 'running'), { fragt: true })
    expect(q('.ek-l .on')!.className).toBe('on steht') // gemeldet bleibt gemeldet, der Ring steht
  })
  it('zwölf Etappen passen als schmale Balken in den Kopf', async () => {
    await lauf(etappen(...Array.from({ length: 12 }, (_, i): RunTaskStatus => (i < 5 ? 'done' : 'open'))))
    expect(alle('.ek-b i')).toHaveLength(12)
    expect(q('.ek-b')!.className).toBe('ek-b viele')
    expect(q('.ek-n')!.textContent).toBe('6 von 12')
  })
  it('Fuß: „Arbeitet seit …“ nur aufgeklappt, „In den Hintergrund“ und „Anhalten“ rufen den PC; „Notizen des Modells“ öffnet ein Fenster', async () => {
    const rufe: string[] = []
    const c = getClient()!, echt = c.call.bind(c)
    c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { if (ch !== CH.BG_TASK_MOVE && ch !== CH.RUN_ABORT) return echt<T>(ch, ...a); rufe.push(`${ch === CH.BG_TASK_MOVE ? 'hintergrund' : 'anhalten'} ${JSON.stringify(a[0])}`); return Promise.resolve({ ok: true } as T) }) as typeof c.call
    await lauf(etappen('done', 'running'), { notiz: '- erfundene Notiz' })
    expect(q('.ek-u span')!.textContent).toBe('')
    await tipp(q('.ek-k'))
    expect(q('.ek-u span')!.textContent).toBe('Arbeitet seit\u00a014 Sek.')
    expect(alle('.ek-f button').map((b) => b.textContent)).toEqual(['Notizen des Modells', 'In den Hintergrund', 'Anhalten'])
    await tipp(alle('.ek-f button')[0])
    expect(document.body.textContent).toContain('erfundene Notiz')
    await tipp(alle('.ek-f button')[1])
    await tipp(alle('.ek-f button')[2])
    expect(rufe[0]).toBe('hintergrund {"runId":"rx"}')
    expect(rufe.some((r) => r.startsWith('anhalten'))).toBe(true)
  })
  it('wer weniger Bewegung wünscht, bekommt einen stehenden Ring', async () => {
    await lauf(etappen('done', 'running'))
    await tipp(q('.ek-k'))
    await warte(700)
    expect(q('.ek')!.dataset['v']).toBeUndefined()
  })
})

describe('Aussehen (styles/app.css)', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/styles/app.css'), 'utf8')
  const teil = css.slice(css.indexOf('Welle 91'))
  it('schmaler als das Feld, oben rund, der untere Rand liegt unter dem Feld', () => {
    expect(teil).toMatch(/\.ek\{[^}]*isolation:isolate;margin:0 20px -28px;padding-bottom:28px;[^}]*border-radius:22px 22px 0 0/)
    expect(css).toMatch(/\.bx\{[^}]*border-radius:28px;[^}]*position:relative/)
  })
  it('Tippflächen mindestens 44 px', () => {
    expect(Number(/\.ek-k\{[^}]*min-height:(\d+)px/.exec(teil)![1])).toBeGreaterThanOrEqual(44)
    expect(Number(/\.ek-z\{[^}]*min-height:(\d+)px/.exec(teil)![1])).toBeGreaterThanOrEqual(44)
    expect(Number(/\.ek-u button\{[^}]*min-height:(\d+)px/.exec(teil)![1])).toBeGreaterThanOrEqual(44)
  })
  it('Bewegung: Falten über grid-template-rows, Ring in Vierteln nur über transform, nichts läuft endlos; Farben nur als Variablen', () => {
    expect(teil).toMatch(/\.ek-f\{display:grid;grid-template-rows:0fr;transition:grid-template-rows \.22s ease\}/)
    expect(teil).toMatch(/\.ek\[data-v='1'\] \.on:not\(\.steht\)>\.ek-m\{transform:rotate\(90deg\);animation:ekr-a \.18s ease-out\}/)
    expect(teil).not.toMatch(/infinite/)
    expect([...teil.matchAll(/transition:([a-z-]+)/g)].map((m) => m[1]).sort()).toEqual(['grid-template-rows', 'transform', 'visibility'])
    expect(teil.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
})
