// @vitest-environment happy-dom
// Umbau, Zusammenbau: was zwischen den Teilen liegt. Zeichen an der eingefahrenen Leiste, Punkt und Stichwörter der Chatzeile, Hinweise
// ohne Prüfbefehl und bei übrig gebliebenem Server, Analyse ohne Chat, „Als Seite zeigen“, alte Ortsnamen. Mock-API, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { ServerStatus, UpdateStatus } from '../src/core/types'
import { gesehen, gesehenVergessen, istNeu } from '../src/core/gesehen'
import { leistenZeichen } from '../src/renderer/src/components/TitleBar'
import { zielVon } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { SEITEN } from '../src/renderer/src/components/einstellungen/felder'
import { getState, openSession, prewarmKey, openFile, runVerifyNow, setStateForTests, startServer } from '../src/renderer/src/state/store'
import { applySavedLayoutSizes } from '../src/renderer/src/lib/resize'
import { anhaengeVon, haengeAn, leereAnhaengeFuerTests, setzeGemerkteAnhaenge } from '../src/renderer/src/state/anhaenge'
import { anhangSatz } from '../src/renderer/src/lib/dropfiles'
import { ladeChatOrdner } from '../src/renderer/src/state/ordner'
import { ordnerZeilen } from '../src/renderer/src/components/schritte/sicht'
import { ordnerNeuigkeiten } from '../src/core/ordner-namen'
import { LaufPuffer, zusammen } from '../src/core/lauf-puffer'
import { stromText } from '../src/renderer/src/lib/strom'
import { analysiere, rundeInWorten } from '../src/core/analyse'
import { kurzPfad } from '../src/renderer/src/lib/baum'
import { openAnalyse } from '../src/renderer/src/state/zahlen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const A = 'C:\\Erfunden\\wetter'
const VERWAIST: ServerStatus = { state: 'stopped', baseUrl: 'http://127.0.0.1:8080', managedByForge: false, otherModelProcesses: ['llama-server'], orphanModelProcesses: [{ pid: 4711, name: 'llama-server', port: 5800 }] } as unknown as ServerStatus
let root: Root, host: HTMLElement
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const klick = async (el: Element | null | undefined): Promise<void> => { await tut(() => { el!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) }) }
const knopf = (t: string, in_: ParentNode = document): HTMLElement | undefined => [...in_.querySelectorAll<HTMLElement>('button, [role^="menuitem"]')].find((b) => b.textContent!.includes(t))
const wenn = async (f: () => unknown): Promise<void> => { await vi.waitFor(async () => { await tut(() => undefined); if (!f()) throw new Error('noch nicht da') }) }
const zeile = (id: string): HTMLElement => $(`.sb-item[data-id="${id}"]`)!

async function start(): Promise<{ a: string; b: string }> {
  const api = getApi()
  for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
  const neu = async (t: string): Promise<string> => { const s = await api.sessions.create({ cwd: A, mode: 'auto' }); await api.sessions.rename(s.id, t); return s.id }
  const a = await neu('Erster Chat'), b = await neu('Zweiter Chat')
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
  await tut(() => openSession(a))
  return { a, b }
}
beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true })
  localStorage.clear(); gesehenVergessen(); leereAnhaengeFuerTests()
  await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), panel: null, extraTabs: [], preview: null, memoryOpen: false, settingsOpen: false, doctorOpen: false, toasts: [], session: null, runs: [], sidebarCollapsed: false })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { vi.restoreAllMocks(); await act(async () => { root.unmount() }); document.body.innerHTML = '' })

describe('Eingefahrene Leiste', () => {
  it('Server und Update melden sich am Leisten-Knopf, mit Text im Tooltip; ausgefahren steht dort nichts', async () => {
    await start()
    await tut(() => setStateForTests({ serverStatus: { state: 'error', baseUrl: '', managedByForge: false } as unknown as ServerStatus }))
    expect($('.door b')).toBeNull()
    await tut(() => setStateForTests({ sidebarCollapsed: true }))
    expect($('.door b')!.className).toBe('bad')
    expect($('.door')!.title).toContain('Modell-Server: Fehler')
  })
  it('ein Update ist ruhig, ein Fehler am Server geht vor', () => {
    const u = { kind: 'update' as const, label: 'Update', title: '' }, nichts = { kind: null, label: '', title: '' }
    expect(leistenZeichen(null, nichts)).toBeNull()
    expect(leistenZeichen(null, u)).toEqual({ art: 'ruhig', text: 'Update: neue Version ist da' })
    expect(leistenZeichen({ lage: 'fehler', text: 'Modell-Server: Fehler' }, u)!.art).toBe('bad')
    expect(leistenZeichen({ lage: 'startet', text: 'Modell-Server startet …' }, nichts)!.art).toBe('sig')
  })
})

describe('Chatzeile', () => {
  it('voller Punkt, bis man den fertigen Chat ansieht; rot nach einem Fehler; der offene Chat zeigt keinen', async () => {
    const { a, b } = await start()
    const ende = (sessionId: string, status: 'success' | 'error'): never => ({ runId: `r-${sessionId}-${status}`, sessionId, title: '', status, startedAt: Date.now(), endedAt: Date.now() + 5, verifyGreen: true }) as never
    await tut(() => setStateForTests({ runs: [ende(b, 'success')] }))
    expect(zeile(b).querySelector('.sb-st.ungesehen')!.getAttribute('aria-label')).toBe('Fertig, noch nicht angesehen')
    await tut(() => new Promise((r) => setTimeout(r, 10)))
    await tut(() => openSession(b))
    expect(zeile(b).querySelector('.sb-st')).toBeNull()
    await tut(() => openSession(a)) // angesehen bleibt angesehen
    expect(zeile(b).querySelector('.sb-st')).toBeNull()
    await tut(() => setStateForTests({ runs: [ende(b, 'error')] }))
    expect(zeile(b).querySelector('.sb-st.bad')).not.toBeNull()
  })
  it('gemerkt wird nur der Zeitpunkt; was vor dem ersten Start fertig war, gilt als gesehen', () => {
    expect(istNeu('x', Date.now() - 1000)).toBe(false)
    expect(istNeu('x', Date.now() + 1000)).toBe(true)
    gesehen('x', Date.now() + 2000)
    gesehenVergessen() // wie nach einem Neustart: kommt aus dem Speicher
    expect(istNeu('x', Date.now() + 1000)).toBe(false)
  })
  it('Stichwörter stehen grau hinter dem Titel', async () => {
    const { b } = await start()
    await tut(async () => { await getApi().sessions.setMeta({ sessionId: b, meta: { tags: ['wetter', 'api'] } }); setStateForTests({ sessions: await getApi().sessions.list() }) })
    expect([...zeile(b).querySelectorAll('.sb-tags span')].map((x) => x.textContent)).toEqual(['wetter', 'api'])
  })
})

describe('Hinweise mit einem Weg', () => {
  it('ohne Prüfbefehl: ruhige Meldung mit „Festlegen“, das die richtige Stelle öffnet', async () => {
    await start()
    vi.spyOn(getApi().verify, 'now').mockResolvedValue({ ok: false, output: '', command: '' })
    await tut(() => runVerifyNow())
    const t = getState().toasts.at(-1)!
    expect([t.text, t.kind, t.action?.label]).toEqual(['Für dieses Projekt ist kein Prüfbefehl festgelegt.', 'info', 'Festlegen'])
    await tut(() => t.action!.run())
    expect(getState().settingsOpen).toBe(true)
    expect(zielVon(getState().settingsTab)).toMatchObject({ seite: 'verhalten', feld: 'block:pruefbefehl' })
  })
  it('übrig gebliebener alter Server: Meldung führt zum Doktor, „Beenden“ fragt nach und nennt genau diese PID', async () => {
    await start()
    vi.spyOn(getApi().server, 'start').mockResolvedValue({ ok: false, status: VERWAIST, error: { code: 'foreign_process', message: 'Ein anderer Modell-Server läuft bereits.' } } as never)
    vi.spyOn(getApi().server, 'status').mockResolvedValue(VERWAIST)
    const beenden = vi.fn().mockResolvedValue({ ok: true, status: { ...VERWAIST, orphanModelProcesses: [], otherModelProcesses: [] }, message: 'Beendet.' })
    const server = getApi().server as { killOrphan?: unknown }; const vorher = server.killOrphan; server.killOrphan = beenden
    await tut(() => startServer())
    const t = getState().toasts.at(-1)!
    expect([t.text, t.action?.label]).toEqual(['Ein anderer Modell-Server läuft bereits.', 'Ansehen'])
    await tut(() => setStateForTests({ serverStatus: VERWAIST }))
    await klick($('.srv-zeile'))
    await wenn(() => $('.orphan'))
    await klick(knopf('Beenden', $('.orphan')!))
    expect(beenden).not.toHaveBeenCalled()
    await klick(knopf('Ja, beenden', $('.orphan')!))
    expect(beenden).toHaveBeenCalledWith({ pid: 4711 })
    server.killOrphan = vorher
  })
})

describe('Eingabefeld', () => {
  const zieh = async (el: HTMLElement, von: number, bis: number): Promise<void> => {
    await tut(() => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: von })); el.dispatchEvent(new PointerEvent('pointermove', { clientX: bis })); el.dispatchEvent(new PointerEvent('pointerup', { clientX: bis })) })
  }
  const col = (): string => document.documentElement.style.getPropertyValue('--col')
  it('Breite ziehen an beiden Seiten: Chat und Feld gemeinsam, gemerkt; Doppelklick = 720', async () => {
    await start()
    const box = $('.composer .box')!
    Object.defineProperty(box, 'offsetWidth', { configurable: true, get: () => parseFloat(col()) || 720 })
    Object.defineProperty($('.composer')!.parentElement!, 'clientWidth', { configurable: true, value: 1300 })
    await zieh($('.griff.breite.rechts')!, 1000, 1050)
    expect(col()).toBe('820px') // mittig: 50 px je Seite, die Kante bleibt unter der Maus
    await wenn(() => getState().settings.ui.panelSizes?.composerWidth === 820)
    await zieh($('.griff.breite.links')!, 200, 220)
    expect(col()).toBe('780px')
    await zieh($('.griff.breite.rechts')!, 0, 5000)
    expect(col()).toBe('1268px') // nie breiter als die Spalte
    await tut(() => { $('.griff.breite.rechts')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    expect([col(), getState().settings.ui.panelSizes?.composerWidth]).toEqual(['', undefined])
  })
  it('alter Wert aus settings.json gilt weiter; der alte Standard wird zum neuen', () => {
    applySavedLayoutSizes({ composerWidth: 1020 }); expect(col()).toBe('1020px')
    applySavedLayoutSizes({ composerWidth: 860 }); expect(col()).toBe('')
  })
  it('schon eingelesen steht in der Statuszeile, nie während ein Auftrag läuft', async () => {
    await start()
    const cache = (): string => $('.stat [aria-label^="Cache"]')!.textContent!
    expect(cache()).toBe('Cache –')
    await tut(() => setStateForTests({ prewarmed: { key: prewarmKey(getState())!, at: Date.now() } }))
    expect(cache()).toBe('Cache – · bereit')
  })
})

describe('Anhänge', () => {
  const chips = (): string[] => [...document.querySelectorAll('.composer .box [title^="/p/"], .composer .box [title*="bild.png"]')].map((x) => x.getAttribute('title')!)
  it('gehören zum Chat: beim Wechsel bleiben sie dort, nach dem Neustart kommen sie wieder', async () => {
    const { a, b } = await start()
    const gespeichert: Record<string, unknown>[] = []
    ;(getApi() as { drafts?: unknown }).drafts = { load: async () => ({ [b]: { dateien: ['/p/rest.txt'] } }), save: async (o: Record<string, unknown>) => { gespeichert.push(o) } }
    await tut(() => haengeAn(['/p/bild.png']))
    expect(chips()).toHaveLength(1)
    await tut(() => openSession(b))
    expect(chips()).toHaveLength(0)
    await tut(() => openSession(a))
    expect(chips()).toHaveLength(1)
    await tut(() => { window.dispatchEvent(new Event('pagehide')); window.dispatchEvent(new Event('pageshow')) })
    expect(gespeichert.find((x) => x.id === a)).toMatchObject({ dateien: ['/p/bild.png'] })
    leereAnhaengeFuerTests()
    setzeGemerkteAnhaenge({ [b]: { dateien: ['/p/rest.txt'] } })
    expect(anhaengeVon(b).dateien).toEqual(['/p/rest.txt'])
    delete (getApi() as { drafts?: unknown }).drafts
  })
  it('lassen sich ohne Text senden: Forge schreibt den Satz dazu, das Feld ist danach leer', async () => {
    const { a } = await start()
    const s = vi.spyOn(getApi().runs, 'start').mockResolvedValue({ runId: 'r-x' } as never)
    await tut(() => haengeAn(['/p/bild.png']))
    await klick($('.composer .go'))
    await wenn(() => s.mock.calls.length > 0)
    expect(s.mock.calls[0]![0]).toMatchObject({ sessionId: a, userInput: 'Sieh dir das Bild an.', attachments: ['/p/bild.png'] })
    expect(chips()).toHaveLength(0)
    expect([anhangSatz(['a.png', 'b.jpg']), anhangSatz(['a.txt']), anhangSatz(['a.txt', 'b.png']), anhangSatz([])]).toEqual(['Sieh dir die Bilder an.', 'Sieh dir die Datei an.', 'Sieh dir die Dateien an.', ''])
  })
})

describe('Fenster neu geladen, während ein Auftrag läuft', () => {
  it('der Puffer kennt genau das, was hinausging: Text, Schritt, Code, laufende Aufrufe; fertig = leer', () => {
    const p = new LaufPuffer(() => 42)
    const e = (x: object): void => p.nimm({ runId: 'r', ...x } as never)
    e({ type: 'token', channel: 'reasoning', text: 'Hm. ' }); e({ type: 'token', channel: 'content', text: 'Ich ' }); e({ type: 'token', channel: 'content', text: 'baue' })
    e({ type: 'tool_pending', index: 0, name: 'write_file', path: 'a.ts' }); e({ type: 'tool_text', index: 0, name: 'write_file', text: '{"path":"a.ts",' }); e({ type: 'tool_text', index: 0, name: 'write_file', text: '"content":"x' })
    e({ type: 'tasks', tasks: [{ id: 't', title: 'Bauen', files: [], status: 'running' }] })
    expect(p.stand().live.r).toEqual({ content: 'Ich baue', reasoning: 'Hm. ', step: { name: 'write_file', path: 'a.ts' }, code: { index: 0, name: 'write_file', text: '{"path":"a.ts","content":"x' } })
    e({ type: 'message', message: { role: 'assistant', content: 'Ich baue' } }); e({ type: 'tool_call', call: { id: 'c1', name: 'write_file', arguments: {} } })
    expect(p.stand().live.r).toEqual({ content: '', reasoning: '', step: null, calls: { c1: 42 } })
    e({ type: 'tool_result', callId: 'c1', name: 'write_file', ok: true, output: '', durationMs: 1 })
    expect([p.stand().live.r!.calls, p.stand().stages.r!.tasks.length]).toEqual([{}, 1])
    e({ type: 'done', status: 'success', finalMessage: '', verifyGreen: true })
    expect(p.stand()).toEqual({ live: {}, stages: {}, notes: {} })
  })
  it('Welle 75: unterbrochene Runde und eingespeiste Nachricht räumen auch den Puffer leer (sonst käme der alte Schritt beim Neuladen zurück)', () => {
    for (const weg of [{ type: 'round_restart' }, { type: 'message', message: { role: 'user', content: 'Halt', createdAt: 1 } }]) {
      const p = new LaufPuffer(() => 42)
      const e = (x: object): void => p.nimm({ runId: 'r', ...x } as never)
      e({ type: 'tool_call', call: { id: 'c1', name: 'run_command', arguments: {} } })
      e({ type: 'token', channel: 'reasoning', text: 'Hm.' }); e({ type: 'tool_pending', index: 0, name: 'propose_verify', path: 'node --check erfunden.js' }); e({ type: 'tool_text', index: 0, name: 'propose_verify', text: '{"command":"no' })
      e(weg)
      expect(p.stand().live.r).toEqual({ content: '', reasoning: '', step: null, calls: { c1: 42 } })
    }
  })
  it('Text von vorher und inzwischen Eingelaufenes passen ohne Lücke und ohne Doppeltes zusammen', () => {
    expect([zusammen('Hallo Wel', ''), zusammen('Hallo Wel', 'Wel'), zusammen('Hallo Wel', 'elt!'), zusammen('Hallo ', 'Welt')]).toEqual(['Hallo Wel', 'Hallo Wel', 'Hallo Welt!', 'Hallo Welt'])
  })
  it('der angefangene Text steht wieder da und läuft weiter', async () => {
    const api = getApi() as { runs: { live?: unknown } } & ReturnType<typeof getApi>
    for (const s of await api.sessions.list()) await api.sessions.delete(s.id)
    const s = await api.sessions.create({ cwd: A, mode: 'auto' })
    vi.spyOn(api.runs, 'list').mockResolvedValue([{ runId: 'r9', sessionId: s.id, title: '', status: 'running', startedAt: 1, verifyGreen: false }])
    api.runs.live = async () => ({ live: { r9: { content: 'Erster Teil. ', reasoning: '', step: null } }, stages: {}, notes: {} })
    await tut(() => { root.render(<App />) })
    await wenn(() => $('.app'))
    await tut(() => openSession(s.id))
    expect(stromText('r9', 'content')).toBe('Erster Teil. ')
    await wenn(() => $('.chat-inner')!.textContent!.includes('Erster Teil.'))
    delete api.runs.live
  })
})

describe('Ordner im Verlauf', () => {
  it('„Ordner dabei“, „geändert“ und „entfernt“ aus der Angabe ans Modell', () => {
    const text = ordnerNeuigkeiten('alt\t/p/alt\tlesen\nui\t/p/ui\tlesen', 'ui\t/p/ui\taendern\ndesign\t/p/design (2)\tlesen').join('; ')
    expect(ordnerZeilen(`[Harness] Neu: ${text}.`)).toEqual([
      { verb: 'Ordner geändert', name: 'ui', pfad: '/p/ui', recht: 'darf ändern' },
      { verb: 'Ordner dabei', name: 'design', pfad: '/p/design (2)', recht: 'nur lesen' },
      { verb: 'Ordner entfernt', name: 'alt', pfad: '/p/alt', recht: '' }
    ])
    expect(ordnerZeilen('nichts Neues')).toEqual([])
  })
  it('Pfade in einen weiteren Ordner stehen da wie im Baum', () => {
    const f = [{ name: 'app', path: 'C:\\P\\app', access: 'aendern', main: true }, { name: 'farben', path: 'C:\\P\\farben', access: 'lesen' }] as never
    expect(['src/a.ts', '../farben/x.css', 'C:\\P\\farben\\x.css', 'C:\\P\\app\\src\\a.ts', '../fremd/y.ts'].map((x) => kurzPfad(f, x))).toEqual(['src/a.ts', 'farben/x.css', 'farben/x.css', 'src/a.ts', '../fremd/y.ts'])
  })
  it('mitten im Chat hinzugefügt: die Zeile steht sofort da, nach der nächsten Nachricht nur einmal', async () => {
    const { a } = await start()
    const neu = 'der Ordner „design“ gehört jetzt dazu: C:\\Erfunden\\design (nur lesen), Pfade darin als design/…'
    const alt = getApi().folders!.get
    vi.spyOn(getApi().folders!, 'get').mockImplementation(async (o) => ({ ...(await alt(o)), neu: [neu] })) // main/ordner-ipc.ts: das Modell weiß es noch nicht
    await tut(() => ladeChatOrdner(a))
    const zeilen = (): string[] => [...document.querySelectorAll('.chat-inner .schritt')].map((x) => x.textContent!).filter((t) => t.includes('Ordner dabei'))
    await wenn(() => zeilen().length === 1)
    expect(zeilen()[0]).toContain('design')
    await tut(() => setStateForTests({ session: { ...getState().session!, messages: [...getState().session!.messages, { role: 'user', content: `Weiter\n\n[Harness] Neu: ${neu}.`, createdAt: 2 } as never] } }))
    expect(zeilen()).toHaveLength(1)
  })
})

describe('Analyse: was Forge nebenbei fragt', () => {
  it('heißt so, wie der Benutzer es versteht', () => {
    const r = (call: string): string => rundeInWorten(analysiere([{ rounds: 1, requests: [{ round: 1, promptTokens: 10, cachedTokens: 8, newTokens: 2, rereadTokens: 0, reason: '', call }] } as never]).runden[0]!).kopf
    expect([r('Titel'), r('Kritiker'), r('Eigenes')]).toEqual(['Nach Runde 1 (Titel gefunden):', 'Nach Runde 1 (noch einmal gegengelesen):', 'Nach Runde 1 (Eigenes):'])
  })
})

describe('Seitenfenster', () => {
  it('Analyse: ohne offenen Chat gleich „Insgesamt“, mit Chat „Dieser Lauf“, aus der Befehlssuche auch direkt', async () => {
    await start()
    const gewaehlt = (): string | undefined => $('.ana-kopf [aria-selected="true"]')?.textContent ?? undefined
    await tut(() => openAnalyse())
    await wenn(() => $('.ana-kopf'))
    expect(gewaehlt()).toBe('Dieser Lauf')
    await tut(() => openAnalyse(undefined, 'alles'))
    expect(gewaehlt()).toBe('Insgesamt')
    await tut(() => { openAnalyse(); setStateForTests({ session: null }) })
    expect(gewaehlt()).toBe('Insgesamt')
  })
  it('HTML-Datei: „Als Seite zeigen“ ohne Rechte der Seite; andere Dateien haben den Eintrag nicht', async () => {
    await start()
    const menue = async (wort: string): Promise<void> => { await wenn(() => $('.pan .datei')?.textContent?.includes(wort)); await klick($('.pan .datei [aria-label="Mehr"]')) }
    vi.spyOn(getApi().tree!, 'view').mockImplementation(async (o) => ({ path: o.path, abs: o.path, kind: 'text', text: o.path.endsWith('.html') ? '<h1>Wetter</h1>' : 'export {}', size: 9, language: 'text' }) as never)
    await tut(() => openFile('index.html'))
    await menue('Wetter')
    await klick(knopf('Als Seite zeigen'))
    expect($('.pan iframe')!.getAttribute('sandbox')).toBe('')
    await tut(() => openFile('a.ts'))
    await menue('export')
    expect(knopf('Als Seite zeigen')).toBeUndefined()
  })
})

describe('Texte', () => {
  it('kein sichtbarer Text schickt an einen Ort, den es nicht mehr gibt', () => {
    // Oben rechts steht nach einem Update das Zeichen „Neuigkeiten“ (Welle 78), sonst nichts, wohin ein Text schickt.
    // Jedes „Einstellungen → X“ nennt eine der sechs Seiten (Windows und Android haben eigene Einstellungen); ein Unterpunkt ohne „“ heisst wie ein Abschnitt oder Feld dort
    const seiten = SEITEN.map((s) => s.titel).join('|')
    const alt = new RegExp(`(?<!(?:Windows|Android)(?:-| → ))Einstellungen (→|›) (?!(${seiten})(?![\\p{L}-]))|Statusleiste|Titelleiste|Status → |oben rechts(?![\\p{L}]| nur „Neuigkeiten“)|Globalen Skills-Ordner öffnen`, 'u')
    const orte = Object.fromEntries(SEITEN.map((x) => [x.titel, [...x.oben, ...x.erweitert].flatMap((a) => [a.titel, ...a.felder.map((f) => f.name)])]))
    const unter = new RegExp(`(?<!(?:Windows|Android)(?:-| → ))Einstellungen (?:→|›) (${seiten}) (?:→|›) ([\\p{L}\\p{N} &-]+)`, 'gu')
    const unterpunktFehlt = (t: string): boolean => [...t.matchAll(unter)].some(([, seite, punkt]) => !orte[seite!]!.some((o) => punkt!.startsWith(o) || o.startsWith(punkt!.trim())))
    const funde: string[] = []
    const lies = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n)
        if (statSync(p).isDirectory()) lies(p)
        else if (/\.tsx?$/.test(n) && !n.includes('.test.')) readFileSync(p, 'utf8').split('\n').forEach((l, i) => {
          const code = l.replace(/\s\/\/ .*$/, '').trim()
          if (!/^(\/\/|\*|\/\*|\{\/\*)/.test(code) && [alt.test.bind(alt), unterpunktFehlt].some((f) => f(code.replace(/\/\*.*?\*\//g, '')))) funde.push(`${p}:${i + 1}`)
        })
      }
    }
    lies(join(__dirname, '../src'))
    lies(join(__dirname, '../mobile/src')) // Welle 79: auch am Handy (dort steht „Neuigkeiten“ wirklich oben rechts)
    expect(funde).toEqual([])
  })
  it('das Wort „verify“ steht in keiner Beschriftung der Oberfläche', () => {
    const funde: string[] = []
    const lies = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n)
        if (statSync(p).isDirectory()) lies(p)
        else if (/\.tsx$/.test(n) && !n.includes('.test.')) for (const m of readFileSync(p, 'utf8').matchAll(/(?:title|label|hint|placeholder|aria-label)=?:?\s*["'`][^"'`\n]*\bverify\b[^"'`\n]*["'`]|>[^<>{}\n=]*\bverify\b[^<>{}\n=]*</g)) funde.push(`${p}: ${m[0].slice(0, 80)}`)
      }
    }
    lies(join(__dirname, '../src/renderer/src'))
    expect(funde).toEqual([])
  })
})
