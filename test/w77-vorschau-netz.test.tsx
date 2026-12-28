// @vitest-environment happy-dom
// Welle 77: Laedt die gebaute Seite Teile aus dem Internet (Tailwind, Google Fonts, Bilder), holt die Vorschau sie nicht - und sagt das jetzt.
// Dass Chromium es wirklich so meldet, prueft w75-vorschau-netz-e2e im echten Electron.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FehltNetz, NETZ_SAMMELN_MS } from '../src/main/preview-netz'
import { Meldung } from '../src/renderer/src/components/vorschau/Meldung'
import { neuLaden, setzeVorschau, useVorschauStart } from '../src/renderer/src/state/vorschau'
import type { VorschauEreignis } from '../src/core/vorschau-types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const h = vi.hoisted(() => ({ send: vi.fn(async () => undefined) }))
vi.mock('../src/renderer/src/state/store', async (orig) => ({ ...(await orig<Record<string, unknown>>()), send: h.send }))

describe('Hauptprozess: sammeln und einmal melden', () => {
  let gemeldet: string[][], n: FehltNetz
  const SEITE = 'forge-seite://abc/index.html'
  beforeEach(() => { vi.useFakeTimers(); gemeldet = []; n = new FehltNetz((x) => gemeldet.push(x)); kommt(SEITE) })
  afterEach(() => { vi.useRealTimers() })
  const kommt = (url: string): void => { n.beginnt(); n.kam(url) }
  const warte = (): void => { vi.advanceTimersByTime(NETZ_SAMMELN_MS + 10) }

  it('ein Ereignis mit allen Servern; dieser PC, Zaehler und ganze Seiten zaehlen nicht', () => {
    n.gesperrt('https://cdn.tailwindcss.com/', 'script'); n.gesperrt('https://cdn.tailwindcss.com/x', 'script')
    n.gesperrt('https://fonts.googleapis.com/css2?family=Inter', 'stylesheet')
    n.gesperrt('http://localhost:8080/unload', 'image'); n.gesperrt('http://127.0.0.1:1/x', 'image'); n.gesperrt('wss://chat.erfunden.example', 'webSocket')
    n.gesperrt('https://zaehler.erfunden.example', 'ping'); n.gesperrt('https://andere.erfunden.example', 'mainFrame'); n.gesperrt('kein url', 'image')
    expect(gemeldet).toEqual([])
    warte(); n.geladen(); warte()
    expect(gemeldet).toEqual([['cdn.tailwindcss.com', 'fonts.googleapis.com']])
  })
  it('Neuladen mit denselben Teilen meldet nichts Neues, auch wenn sie nach und nach kommen; sind sie behoben, geht die Zeile weg', () => {
    n.gesperrt('https://a.example/1', 'script'); n.gesperrt('https://b.example/1', 'image'); warte(); n.geladen(); warte()
    kommt(SEITE + '#oben'); n.gesperrt('https://a.example/1', 'script'); warte(); n.gesperrt('https://b.example/1', 'image'); n.geladen(); warte()
    expect(gemeldet).toEqual([['a.example', 'b.example']])
    kommt(SEITE); n.gesperrt('https://b.example/1', 'image'); warte(); n.geladen(); warte()
    expect(gemeldet.at(-1)).toEqual(['b.example'])
    kommt(SEITE); n.geladen(); warte()
    expect(gemeldet.at(-1)).toEqual([])
    expect(gemeldet).toHaveLength(3)
  })
  it('ein gesperrter Link (die Seite bleibt) laesst die Zeile stehen', () => {
    n.gesperrt('https://a.example/1', 'script'); n.geladen(); warte()
    n.beginnt(); n.geladen(); warte()
    expect(gemeldet).toEqual([['a.example']])
  })
  it('was die neue Seite schon verlangt, bevor sie als angekommen gilt, zaehlt zu ihr', () => {
    n.gesperrt('https://alt.example/1', 'script'); n.geladen(); warte()
    n.beginnt(); n.gesperrt('https://neu.example/1', 'script'); n.kam('forge-seite://abc/zwei.html'); n.geladen(); warte()
    expect(gemeldet).toEqual([['alt.example'], ['neu.example']])
  })
  it('eine andere Seite faengt von vorn an', () => {
    n.gesperrt('https://a.example/1', 'script'); n.geladen(); warte()
    kommt('forge-seite://abc/zwei.html'); n.gesperrt('https://a.example/1', 'script'); n.geladen(); warte()
    kommt('forge-seite://abc/drei.html'); n.geladen(); warte()
    expect(gemeldet).toEqual([['a.example'], ['a.example'], []])
  })
})

describe('Zeile im Reiter', () => {
  let root: Root; let box: HTMLElement; let melde: (e: VorschauEreignis) => void = () => undefined
  const extern = vi.fn(async () => undefined)
  function Alles(): React.JSX.Element { useVorschauStart(); return <Meldung /> }
  beforeEach(async () => {
    ;(window as unknown as { forge: unknown }).forge = { runs: { start: async () => ({}), list: async () => [] }, vorschau: { art: 'rahmen', extern, stand: async () => null, onEreignis: (cb: typeof melde) => { melde = cb; return () => undefined } } }
    h.send.mockClear(); extern.mockClear(); setzeVorschau({ fehltNetz: [], netzWeg: [] }); neuLaden()
    document.body.innerHTML = '<div id="r"></div>'; box = document.getElementById('r')!; root = createRoot(box)
    await act(async () => root.render(<Alles />))
  })
  afterEach(async () => { await act(async () => root.unmount()) })
  const sag = (...hosts: string[]): Promise<void> => act(async () => melde({ was: 'fehltNetz', hosts }))
  const klick = (t: string): Promise<void> => act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === t || b.getAttribute('aria-label') === t)!.click())

  it('nennt die Server und bleibt beim Neuladen stehen', async () => {
    await sag('cdn.tailwindcss.com', 'fonts.googleapis.com')
    expect(box.textContent).toContain('Die Seite lädt Teile aus dem Internet (cdn.tailwindcss.com, fonts.googleapis.com). Die Vorschau holt nichts aus dem Internet, darum sieht sie hier anders aus.')
    await act(async () => neuLaden())
    expect(box.textContent).toContain('cdn.tailwindcss.com')
    await klick('Im Browser öffnen')
    expect(extern).toHaveBeenCalledOnce()
    await sag()
    expect(box.textContent).toBe('')
  })
  it('„Ins Projekt holen lassen“ schickt eine gewoehnliche Nachricht', async () => {
    await sag('cdn.tailwindcss.com')
    await klick('Ins Projekt holen lassen')
    expect(h.send).toHaveBeenCalledOnce()
    expect(h.send.mock.calls[0]).toEqual([expect.stringContaining('cdn.tailwindcss.com')])
    expect(box.textContent).toBe('')
  })
  it('weggeklickt bleibt sie weg, bis ein neuer Server dazukommt', async () => {
    await sag('a.example'); await klick('Schließen')
    expect(box.textContent).toBe('')
    await sag(); await sag('a.example')
    expect(box.textContent).toBe('')
    await sag('a.example', 'b.example')
    expect(box.textContent).toContain('b.example')
  })
})
