// @vitest-environment happy-dom
// Hinweise und Fragen einer fremden Seite (alert, confirm, prompt): Zeile statt Fenster, Dauerfeuer gebremst, Antwort nur vom Benutzer.
// Dazu die Quellangaben der Rahmenwerke, wie sie wirklich im Baum stehen (aufgezeichnet an echten Projekten mit erfundenem Inhalt).
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { BREMSE_MS, saubererText, SeitenFragen, SOFORT_JE_SEKUNDE, TEXT_MAX } from '../src/main/preview-fragen'
import { findeQuelle, imProjekt, originalZeile, type Umfeld } from '../src/main/preview-quelle'
import { quelleInDerSeite, quellePruefen } from '../src/renderer/src/lib/zeiger'
import { Frage, Meldung } from '../src/renderer/src/components/vorschau/Meldung'
import { neuLaden, setzeVorschau, useVorschauStart, vorschauStand } from '../src/renderer/src/state/vorschau'
import type { VorschauEreignis } from '../src/core/vorschau-types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Fragen im Hauptprozess', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('Hinweis hält die Seite nicht auf; Frage wartet; Verlassen heißt Abbrechen; Steuerzeichen und Überlänge fallen weg', () => {
    const e: VorschauEreignis[] = []
    const f = new SeitenFragen((x) => e.push(x))
    const a = vi.fn()
    f.kommt('alert', 'Hallo\u202e \u0007Welt\r\nzwei', '', a)
    expect(a).toHaveBeenCalledWith(true, '')
    expect(e).toEqual([{ was: 'hinweis', text: 'Hallo Welt\nzwei' }])
    expect(saubererText('x'.repeat(9999))).toHaveLength(TEXT_MAX)
    const b = vi.fn(); const c = vi.fn()
    f.kommt('confirm', 'Weg?', '', b)
    f.kommt('prompt', 'Name?', 'Vorgabe', c)
    expect(b).not.toHaveBeenCalled()
    expect(e.slice(1)).toEqual([{ was: 'frage', frage: { id: 1, art: 'confirm', text: 'Weg?' } }, { was: 'frage', frage: { id: 2, art: 'prompt', text: 'Name?', vorgabe: 'Vorgabe' } }])
    f.antworte(99, true); f.antworte(1, true)
    expect(b).toHaveBeenCalledWith(true, '')
    f.antworte(1, false); expect(b).toHaveBeenCalledTimes(1)
    f.alleAb()
    expect(c).toHaveBeenCalledWith(false, '')
    expect(e.at(-1)).toEqual({ was: 'frageWeg', id: 2 })
  })
  it('Dauerfeuer wird gebremst; „Nicht mehr fragen“ gilt bis zur nächsten Seite', () => {
    const e: VorschauEreignis[] = []
    const f = new SeitenFragen((x) => e.push(x))
    const a = vi.fn()
    for (let i = 0; i < SOFORT_JE_SEKUNDE + 1; i++) f.kommt('alert', String(i), '', a)
    expect(a).toHaveBeenCalledTimes(SOFORT_JE_SEKUNDE)
    vi.advanceTimersByTime(BREMSE_MS); expect(a).toHaveBeenCalledTimes(SOFORT_JE_SEKUNDE + 1)
    vi.advanceTimersByTime(2000); e.length = 0
    for (let i = 1; i <= 3; i++) f.kommt('confirm', 'x', '', a)
    expect(e.map((x) => (x.was === 'frage' ? !!x.frage.oft : null))).toEqual([false, false, true])
    const n = (e.at(-1) as Extract<VorschauEreignis, { was: 'frage' }>).frage.id
    f.antworte(n, false, '', true)
    const b = vi.fn(); f.kommt('confirm', 'noch', '', b); expect(b).toHaveBeenCalledWith(false, '')
    f.alleAb(true)
    const c = vi.fn(); f.kommt('confirm', 'neu', '', c); expect(c).not.toHaveBeenCalled()
  })
})

describe('Zeile im Reiter', () => {
  let root: Root; let box: HTMLElement; let melde: (e: VorschauEreignis) => void = () => undefined
  const antwort = vi.fn(async () => undefined)
  function Alles(): React.JSX.Element { useVorschauStart(); return <><Frage /><Meldung /></> }
  beforeEach(async () => {
    ;(window as unknown as { forge: unknown }).forge = { runs: { start: async () => ({}), list: async () => [] }, vorschau: { art: 'rahmen', antwort, ruhe: async () => undefined, stand: async () => null, onEreignis: (cb: typeof melde) => { melde = cb; return () => undefined } } }
    antwort.mockClear(); neuLaden()
    document.body.innerHTML = '<input id="chat"><div id="r"></div>'; box = document.getElementById('r')!; root = createRoot(box)
    await act(async () => root.render(<Alles />))
  })
  afterEach(async () => { await act(async () => root.unmount()) })
  const sag = (e: VorschauEreignis): Promise<void> => act(async () => melde(e))
  const knopf = (t: string): HTMLButtonElement => [...box.querySelectorAll('button')].find((b) => b.textContent === t || b.getAttribute('aria-label') === t)!
  it('zeigt Seitentext nur als Text, nimmt die Schreibmarke nicht und antwortet mit Klick, Enter und Esc', async () => {
    document.getElementById('chat')!.focus()
    await sag({ was: 'frage', frage: { id: 5, art: 'confirm', text: '<img src=x onerror=1>Weg?' } })
    expect(box.querySelector('img')).toBeNull()
    expect(box.textContent).toContain('Die Seite fragt: <img')
    expect(document.activeElement?.id).toBe('chat')
    expect(knopf('Nicht mehr fragen')).toBeUndefined()
    await act(async () => knopf('Abbrechen').click())
    expect(antwort).toHaveBeenLastCalledWith({ id: 5, ok: false })
    expect(vorschauStand().frage).toBeNull()
    await sag({ was: 'frage', frage: { id: 6, art: 'prompt', text: 'Name?', vorgabe: 'Käthe', oft: true } })
    expect(box.querySelector('input')!.value).toBe('Käthe')
    await act(async () => box.querySelector('form')!.requestSubmit())
    expect(antwort).toHaveBeenLastCalledWith({ id: 6, ok: true, text: 'Käthe' })
    await sag({ was: 'frage', frage: { id: 7, art: 'confirm', text: 'x', oft: true } })
    await act(async () => knopf('Nicht mehr fragen').click())
    expect(antwort).toHaveBeenLastCalledWith({ id: 7, ok: false, stumm: true })
    await sag({ was: 'frage', frage: { id: 8, art: 'confirm', text: 'x' } })
    await act(async () => { box.querySelector('form')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(antwort).toHaveBeenLastCalledWith({ id: 8, ok: false })
    await sag({ was: 'frage', frage: { id: 9, art: 'confirm', text: 'x' } }); await sag({ was: 'frageWeg', id: 9 })
    expect(box.querySelector('form')).toBeNull()
  })
  it('Hinweise sammeln sich in einer Zeile, Fehler stehen daneben, Neuladen räumt auf', async () => {
    await sag({ was: 'hinweis', text: 'eins' }); await sag({ was: 'hinweis', text: 'zwei' })
    await act(async () => setzeVorschau({ fehler: ['Kaputt'] }))
    expect(box.textContent).toContain('Die Seite meldet: zwei (2 Hinweise)')
    expect(box.textContent).toContain('1 Fehler auf der Seite')
    await sag({ was: 'hinweis', text: '', drucken: true })
    expect(box.textContent).toContain('Die Seite möchte drucken')
    await act(async () => neuLaden())
    expect(box.textContent).toBe('')
  })
})

describe('Quelldatei', () => {
  const projekt = (d: Record<string, string>): string => { const p = mkdtempSync(join(tmpdir(), 'forge-quelle-')); for (const [n, t] of Object.entries(d)) { mkdirSync(dirname(join(p, n)), { recursive: true }); writeFileSync(join(p, n), t) } return p }
  const u = (p: string, o: Partial<Umfeld> = {}): Umfeld => ({ ordner: [p], lesbar: (a) => (a.startsWith(p) ? a : null), ziel: { art: 'server', url: 'http://localhost:5173/', label: '' }, seitenDatei: () => null, hole: async () => null, ...o })
  const kurz = (p: string, f: { datei: string; zeile?: number; sicher: boolean } | undefined): string => (f ? `${f.datei.slice(p.length + 1).replace(/\\/g, '/')}:${f.zeile ?? '?'}${f.sicher ? '' : '~'}` : 'nichts')
  const el = (html: string): Element => { document.body.innerHTML = html; return document.querySelector('[data-hier]')! }
  const lies = (): ReturnType<typeof quellePruefen> => quellePruefen(quelleInDerSeite('[data-hier]'))

  it('React 18, Svelte 4 (zählt ab 0) und 5 nennen die Zeile; Vue die Datei, in deren Vorlage die Stelle steht', () => {
    Object.assign(el('<p data-hier>x</p>'), { __reactFiber$abc: { _debugSource: { fileName: '/p/src/App.jsx', lineNumber: 11, columnNumber: 9 } } })
    expect(lies()).toEqual({ datei: '/p/src/App.jsx', zeile: 11 })
    Object.assign(el('<p data-hier>x</p>'), { __svelte_meta: { loc: { file: 'src/App.svelte', line: 9, column: 4, char: 203 } } })
    expect(lies()).toEqual({ datei: 'src/App.svelte', zeile: 10 })
    Object.assign(el('<p data-hier>x</p>'), { __svelte_meta: { loc: { file: 'src/App.svelte', line: 10, column: 4 } } })
    expect(lies()).toEqual({ datei: 'src/App.svelte', zeile: 10 })
    const app = { type: { __file: '/p/src/App.vue', __name: 'App' }, parent: null }
    Object.assign(el('<p data-hier>x</p>'), { __vueParentComponent: { type: { __file: '/p/src/Karte.vue', __name: 'Karte' }, parent: app }, __vnode: { ctx: app } })
    expect(lies()).toEqual({ datei: '/p/src/App.vue', name: 'App', weitere: ['/p/src/Karte.vue'] })
  })
  it('React ab 19.1 nennt nur die Stelle im ausgelieferten Skript, 19.0 nur den Namen; Zwischenspeicher zählen nicht', () => {
    const stack = 'Error: react-stack-top-frame\n    at exports.jsxDEV (http://localhost:5173/.zwischen/deps/react_jsx-dev-runtime.js?v=c4:196:25)\n    at App (http://localhost:5173/src/App.jsx?t=17:26:30)\n    at Object.react_stack_bottom_frame (http://localhost:5173/node_modules/.vite/deps/react-dom_client.js?v=c9:14132:12)'
    Object.assign(el('<p data-hier>x</p>'), { __reactFiber$abc: { _debugStack: { stack } } })
    expect(lies()).toEqual({ datei: 'src/App.jsx', gebaut: { url: 'http://localhost:5173/src/App.jsx', zeile: 26, spalte: 30 } })
    Object.assign(el('<p data-hier>x</p>'), { __reactFiber$abc: { _debugStack: { stack: 'Error\n    at Page (webpack-internal:///(app-pages-browser)/./src/app/page.tsx:12:5)' } } })
    expect(lies()).toEqual({ datei: 'src/app/page.tsx' })
    Object.assign(el('<p data-hier>x</p>'), { __reactFiber$abc: { _debugOwner: { type: { name: 'Karte' } } } })
    expect(lies()).toEqual({ datei: '', name: 'Karte' })
    el('<p data-hier>x</p>'); expect(lies()).toBeUndefined()
  })
  it('rechnet die gebaute Stelle zurück, aber nur beim Server der Vorschau', async () => {
    const p = projekt({ 'src/App.jsx': 'eins\nzwei\ndrei\nvier\n' })
    // Zeile 2, Spalte 1 im Gebauten -> Zeile 4 in der Quelle
    const karte = Buffer.from(JSON.stringify({ version: 3, sources: ['App.jsx'], names: [], mappings: ';AAGA' })).toString('base64')
    const code = `a\nb\n//# sourceMappingURL=data:application/json;base64,${karte}`
    expect(originalZeile(code, 2, 1)).toBe(4)
    expect(originalZeile('ohne', 2, 1)).toBeNull()
    expect(originalZeile('//# sourceMappingURL=data:application/json;base64,AAAA', 1, 1)).toBeNull()
    const geholt: string[] = []
    const hole = async (url: string): Promise<string> => { geholt.push(url); return code }
    const q = (url: string): Parameters<typeof findeQuelle>[1] => ({ ort: '/', info: { quelle: { datei: 'src/App.jsx', gebaut: { url, zeile: 2, spalte: 1 } } } })
    expect(kurz(p, await findeQuelle(u(p, { hole }), q('http://127.0.0.1:5173/src/App.jsx')))).toBe('src/App.jsx:4')
    expect(kurz(p, await findeQuelle(u(p, { hole }), q('http://localhost:8080/geheim')))).toBe('src/App.jsx:?~')
    expect(geholt).toEqual(['http://127.0.0.1:5173/src/App.jsx'])
  })
  it('sucht nach Name, HTML-Datei und Text; erfundene Pfade der Seite führen nirgendwohin', async () => {
    const p = projekt({ 'web/src/Karte.tsx': 'export const Karte = () => (\n  <h2 className="titel">Hallo Welt</h2>\n)', 'src/andere.tsx': 'const Kartei = 1', 'public/teil.html': '<html>\n<body>\n<p>Nur in der Teilseite</p>', 'src/doppelt1.vue': '<p>Zweimal gesagt</p>', 'src/doppelt2.vue': '<p>Zweimal gesagt</p>', 'node_modules/x/Karte.tsx': 'const Karte = 1' })
    const n = (t: string, info: object = {}, ort = '/'): Parameters<typeof findeQuelle>[1] => ({ t, tag: 'P', ort, info: { text: t, ...info } })
    expect(kurz(p, await findeQuelle(u(p), n('Hallo Welt', { quelle: { datei: '', name: 'Karte' } })))).toBe('web/src/Karte.tsx:2')
    expect(kurz(p, await findeQuelle(u(p), n('Nur in der Teilseite', { rahmen: 'http://localhost:5173/teil.html' })))).toBe('public/teil.html:3')
    expect(kurz(p, await findeQuelle(u(p), n('Hallo Welt')))).toBe('web/src/Karte.tsx:2~')
    expect(kurz(p, await findeQuelle(u(p), n('Zweimal gesagt')))).toBe('nichts')
    for (const x of ['/etc/passwd', '../../etc/passwd', 'node_modules/x/Karte.tsx', '\0', 'C:/Windows/win.ini', 'file:///etc/passwd']) expect(imProjekt(u(p), x), x).toBeNull()
    expect(kurz(p, await findeQuelle(u(p), n('gibt es nicht', { quelle: { datei: '', name: '.*(' } })))).toBe('nichts')
  })
})
