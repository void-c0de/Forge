// @vitest-environment happy-dom
// Welle 79, Suche, Dateien, Namen und Tastatur am PC: Treffer ohne rohe Zeichen, „Nichts gefunden“, „@“ ohne Ordner führt weiter, eine Sache heißt
// überall gleich, Tab bleibt im großen Bild, Vorleser hören Namen. Dazu die Sätze, wenn der Modell-Server nicht antwortet. Erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { SEITEN } from '../src/renderer/src/components/einstellungen/felder'
import FileMention from '../src/renderer/src/components/FileMention'
import { BildGross } from '../src/renderer/src/components/schritte/Bilder'
import { newSession, openPalette, openSession, setSessionFilter, setStateForTests } from '../src/renderer/src/state/store'
import { CacheRounds } from '../src/renderer/src/components/ContextMeter'
import { REASON_COMPRESSED, REASON_PIGGYBACK } from '../src/core/llm/kvcache'
import { phaseLabel } from '../src/core/llm/wait-watch'
import type { CacheRound, WaitPhase } from '../src/core/types'
import { snippetFor } from '../src/main/chat-search'
import { toForgeError } from '../src/main/models'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const $$ = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const tut = (f: () => unknown, ms = 0): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const zeige = async (e: React.ReactElement): Promise<void> => {
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await tut(() => { root.render(e) }, 40)
}
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear()
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], runs: [], activeRunId: null, settingsOpen: false, memoryOpen: false, panel: null, contextOpen: false })
})
afterEach(async () => { await act(async () => root?.unmount()); vi.restoreAllMocks() })

describe('Suche in der Leiste', () => {
  it('Treffer zeigen Text, keine Markdown-Zeichen; Pfade bleiben ganz', () => {
    const s = (t: string, wort: string): string => snippetFor(t, t.toLowerCase(), [wort])
    expect(s('## Fertig\n- Geändert: `src/zeit.ts`\n- **Ergebnis:** Die Uhr geht.', 'uhr')).toBe('- Geändert: src/zeit.ts - Ergebnis: Die Uhr geht.')
    expect(s('### Aufbau der Uhr\nMit C# und \\*Stern\\*', 'uhr')).toBe('Aufbau der Uhr Mit C# und *Stern*')
    expect(s('Liegt in C:\\Projekte\\uhr', 'uhr')).toBe('Liegt in C:\\Projekte\\uhr')
  })
  it('ohne Titel: „Kein Titel passt“ nur ganz am Anfang, dann „Nichts gefunden“ – bei Treffern im Text keine Zeile', async () => {
    await zeige(<App />)
    const zeile = (): string | null => $('.sb-list .pj.still')?.textContent ?? null
    const suche = (t: string): Promise<void> => tut(() => setSessionFilter(t), 330)
    await suche('%')
    expect(zeile()).toBe('Kein Titel passt')
    await suche('gibtesnirgends')
    expect(zeile()).toBe('Nichts gefunden')
    await suche('zwei zahlen addiert')
    expect($('.sb-fulltext')).not.toBeNull()
    expect(zeile()).toBeNull()
    await tut(() => setSessionFilter(''))
  })
})

describe('„@“ ohne Ordner', () => {
  it('bietet „Ordner hinzufügen“ an und öffnet die Auswahl', async () => {
    await tut(() => newSession())
    await zeige(<FileMention anchor={{ x: 100, y: 100 }} onPick={() => undefined} onClose={() => undefined} />)
    expect($('.pick')!.textContent).toContain('Dieser Chat hat noch keinen Ordner.')
    const k = $$('.pick button').find((b) => b.textContent === 'Ordner hinzufügen')!
    await tut(() => k.click())
    expect(k.getAttribute('aria-expanded')).toBe('true')
    expect($$('[role="dialog"]').length).toBeGreaterThan(1)
  })
  it('nach „Hinzufügen“ steht der Fokus im Suchfeld: man tippt gleich den Dateinamen', async () => {
    await tut(() => newSession())
    await zeige(<FileMention anchor={{ x: 100, y: 100 }} onPick={() => undefined} onClose={() => undefined} />)
    await tut(() => $$('.pick button').find((b) => b.textContent === 'Ordner hinzufügen')!.click(), 60)
    await tut(() => $$('.ow .oz')[0]!.click())
    await tut(() => $$('.ow button').find((b) => b.textContent === 'Hinzufügen')!.click(), 120)
    expect($$('.pick button').some((b) => b.textContent === 'Ordner hinzufügen')).toBe(false)
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Datei suchen')
  })
  it('mit Ordner bleibt alles wie bisher', async () => {
    await tut(async () => openSession((await getApi().sessions.list()).find((s) => !s.noFolder)!.id))
    await zeige(<FileMention anchor={{ x: 100, y: 100 }} onPick={() => undefined} onClose={() => undefined} />)
    expect($$('.pick button').some((b) => b.textContent === 'Ordner hinzufügen')).toBe(false)
  })
})

describe('Ein Name je Sache', () => {
  it('keine zwei Einstellungen heißen „Wie gründlich“; mit dem Wort findet man beide weiter', () => {
    const felder = SEITEN.flatMap((s) => [...s.oben, ...s.erweitert]).flatMap((a) => a.felder)
    expect(felder.filter((f) => f.name === 'Wie gründlich')).toEqual([])
    expect(felder.filter((f) => /gründlich/.test(JSON.stringify(f))).map((f) => f.name)).toEqual(expect.arrayContaining(['Wie viel nachdenken', 'Wie viel prüfen']))
  })
  it('„Verlauf vorab einlesen“ und „Verlauf zusammenfassen“ in Fenster und Befehlssuche; die alten Wörter finden sie noch', async () => {
    await zeige(<App />)
    await tut(() => openPalette(true), 20)
    const feld = $('.palette input') as HTMLInputElement
    const suche = (t: string): Promise<void> => tut(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(feld, t)
      feld.dispatchEvent(new Event('input', { bubbles: true }))
    }, 5)
    const namen = (): string[] => $$('.palette-label').map((e) => e.textContent!)
    await suche('vorwärmen')
    expect(namen()).toContain('Verlauf vorab einlesen')
    await suche('komprimieren')
    expect(namen()).toEqual(expect.arrayContaining(['Alte Ausgaben entfernen', 'Verlauf zusammenfassen']))
    expect(document.body.textContent).not.toMatch(/Kontext komprimieren|jetzt vorwärmen/i)
    expect($('#palette-list')!.getAttribute('aria-label')).toBe('Treffer')
    await tut(() => openPalette(false))
    await tut(() => setStateForTests({ contextOpen: true }), 20)
    expect($('[role="dialog"][aria-label="Kontext"]')!.textContent).toMatch(/Vorab eingelesen.*Verlauf vorab einlesen/s)
    expect($('[role="dialog"][aria-label="Kontext"]')!.innerHTML).not.toMatch(/orwärm|KV-Cache/)
  })
  it('Fenster „Kontext“: Gründe und Wartezeiten in einfachen Worten wie an den anderen Stellen', () => {
    const r = (reason: string, phases?: WaitPhase[]): CacheRound => ({ at: 1, cacheTokens: 0, promptEvalTokens: 9000, promptEvalMs: 1000, cacheHitPct: 0, miss: true, reason, ...(phases ? { phases } : {}) })
    const html = renderToStaticMarkup(<CacheRounds st={{ cacheHistory: [
      r(REASON_COMPRESSED), r(REASON_PIGGYBACK), r('Forge-Zwischenaufruf (Vorwärmen) hat den einzigen Cache-Platz (--parallel 1) belegt'),
      r('Modell neu geladen (llama-swap hat es entladen oder getauscht) – Cache war leer', [{ phase: 'prep', label: phaseLabel('prep', 'Server-Start'), ms: 3000 }, { phase: 'model_loading', label: phaseLabel('model_loading'), ms: 9000 }])
    ] } as never} />)
    expect(html).toContain('Forge hat den Verlauf gekürzt, um Platz zu sparen.')
    expect(html).toContain('für etwas anderes gebraucht (Verlauf vorab einlesen)')
    expect(html).toMatch(/Wartezeit: Modell-Server startet .* · Modell wird geladen \d/)
    expect(html).not.toMatch(/Kompression|orwärm|llama-swap|Server-Start|parallel/)
  })
})

describe('Großes Bild', () => {
  it('Tab bleibt im Bild', async () => {
    await zeige(<><button id="dahinter">verdeckt</button><BildGross bilder={[{ name: 'a.png' }, { name: 'b.png' }] as never} start={0} onClose={() => undefined} /></>)
    const tab = (shiftKey = false): boolean => !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }))
    expect(document.activeElement!.textContent).toBe('Schließen')
    expect(tab()).toBe(true) // vom letzten Knopf wieder zum ersten
    expect(document.activeElement!.textContent).toBe('Zurück')
    expect(tab(true)).toBe(true)
    expect(document.activeElement!.textContent).toBe('Schließen')
    // Klick aufs Bild: der Fokus liegt dann auf der Fläche, nicht dahinter
    await tut(() => $('.bildgross')!.focus())
    expect(document.activeElement).toBe($('.bildgross'))
    expect(tab(true)).toBe(true)
    expect(document.activeElement!.textContent).toBe('Schließen')
  })
})

describe('Modell-Server antwortet nicht', () => {
  const U = 'http://127.0.0.1:8080'
  const http = (status: number): Error => Object.assign(new Error(`HTTP ${status}`), { status })
  const satz = (e: Error, url = U, auto = false): string => { const x = toForgeError(e, url, auto); return `${x.message} ${x.hint}` }
  it('sagt, was los ist und was hilft – mit Knöpfen, die es gibt', () => {
    const weg = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    expect(satz(weg, U, true)).toBe(`Der Modell-Server läuft nicht (${U}). Er startet von selbst, sobald du etwas sendest.`)
    expect(satz(weg)).toBe(`Der Modell-Server läuft nicht (${U}). Unten links auf „Modell-Server ist aus“ klicken und dort „Starten“ wählen.`)
    expect(satz(http(401))).toContain('Der Schlüssel stimmt nicht. llama-swap erwartet hier „local“.')
    expect(satz(http(404))).toContain('antwortet zwar etwas, aber kein Modell-Server.')
    expect(satz(new Error('seltsam'))).toBe('Die Modelle ließen sich nicht abfragen. Noch einmal prüfen. Hilft das nicht: ⋯ → Alle Befehle → Forge-Doktor.')
  })
  it('eine unbrauchbare Adresse wird als solche erkannt, so wie Node sie meldet', () => {
    const kaputt = new TypeError('Failed to parse URL from localhost/v1/models')
    expect(satz(new TypeError('Failed to parse URL from /v1/models'), '')).toBe('Es ist keine Adresse eingetragen. Sie beginnt mit http://, zum Beispiel http://127.0.0.1:8080.')
    const fremd = Object.assign(new TypeError('fetch failed'), { cause: { message: 'unknown scheme' } })
    for (const [e, url] of [[kaputt, 'localhost'], [fremd, 'localhost:8080']] as const) {
      expect(satz(e, url)).toBe(`Die Adresse stimmt nicht: „${url}“. Sie beginnt mit http://, zum Beispiel http://127.0.0.1:8080.`)
    }
  })
})
