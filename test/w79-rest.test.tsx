// @vitest-environment happy-dom
// Welle 79, kleine Mängel am PC: Zahlen mit Punkt, „Rückgängig“ nach dem Löschen, Fokus nach Tasten, Wege zurück, Suche, Hinweise, Texte.
// Bedient wie von Hand im echten DOM gegen die Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import type { ModelsInfo, RunChanges, ServerStatus } from '../src/core/types'
import { adresseLesen, zahlLesen } from '../src/renderer/src/components/einstellungen/Zeilen'
import { kennung, suchen } from '../src/renderer/src/components/einstellungen/felder'
import { pickToast } from '../src/renderer/src/components/ui/Toast'
import { serverErklaerung, serverZeile } from '../src/renderer/src/components/ServerZeile'
import { ProjectDeleteBox } from '../src/renderer/src/components/ProjectDeleteDialog'
import { runShortcut } from '../src/renderer/src/state/actions'
import { listeWeg, setzeWerte } from '../src/renderer/src/state/einstellungen'
import { projektFenster, projektFensterZu } from '../src/renderer/src/state/ordner'
import { fehlerDauer, getState, navBack, openSession, openSettings, openMemory, refreshSessions, setStateForTests, toast, trashSessionWithUndo, openPanel, toggleSandbox, toggleTree, fmtK, type ToolOutput } from '../src/renderer/src/state/store'
import { SandboxSection } from '../src/renderer/src/components/ChangesPanel'
import { baumVergessen } from '../src/renderer/src/components/ordner/Baum'
import { fragen } from '../src/renderer/src/components/ui/Frage'
import { tausend } from '../src/renderer/src/lib/tausend'
import { waitText } from '../src/renderer/src/lib/waitphases'
import { formatCombo, kurzTaste } from '../src/renderer/src/lib/shortcuts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
const $ = <T extends HTMLElement = HTMLElement>(s: string): T => document.querySelector<T>(s)!
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const mit = (s: string, t: string): HTMLElement => { const e = $$(s).find((x) => x.textContent?.includes(t)); if (!e) throw new Error(`${s} „${t}“ fehlt: ${$$(s).map((x) => x.textContent).join(' | ').slice(0, 400)}`); return e }
const tut = (fn: () => unknown, ms = 10): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, ms)) })
const klick = (e: HTMLElement): Promise<void> => tut(() => e.click())
const taste = (e: Element, key: string, x: KeyboardEventInit = {}): Promise<void> => tut(() => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...x })))
const tippe = (e: HTMLInputElement, v: string): Promise<void> => tut(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })) })
const A = 'C:\\Erfunden\\wetter'
const zeile = (id: string): HTMLElement => $(`.sb-item[data-id="${id}"]`)

/** App mit drei erfundenen Chats in einem Projekt; a ist offen. */
async function start(): Promise<{ a: string; b: string; c: string }> {
  const api = getApi().sessions
  await tut(async () => {
    for (const s of await api.list()) await api.delete(s.id)
    await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], settingsOpen: false, memoryOpen: false, settingsNonce: 0, settingsTab: 'allgemein', projekteZu: [], runs: [], activeRunId: null })
  })
  const ids: string[] = []
  await tut(async () => {
    for (const t of ['Diagramm', 'Regex', 'Umlaute']) { const s = await api.create({ cwd: A, mode: 'auto' }); await api.setMeta({ sessionId: s.id, meta: { title: t } }); ids.push(s.id); await new Promise((r) => setTimeout(r, 4)) }
    await refreshSessions()
    setStateForTests({ projects: [A] })
    await openSession(ids[2]!)
  })
  return { a: ids[2]!, b: ids[1]!, c: ids[0]! } // neuester zuerst, so stehen sie links
}

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root'))
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
})
afterEach(async () => { await act(async () => { projektFensterZu(); root.unmount() }) })

describe('Zahlen und Adressen in den Einstellungen', () => {
  it('Tausenderpunkt bei ganzen Zahlen, sonst bleibt der Punkt ein Komma', () => {
    const ganz = { min: 256, max: 1_000_000, schritt: 256 }
    expect(zahlLesen(ganz, '32.768')).toEqual({ wert: 32768 })
    expect(zahlLesen(ganz, '65.536')).toEqual({ wert: 65536 })
    expect(zahlLesen(ganz, '1.000.000')).toEqual({ wert: 1_000_000 })
    expect(zahlLesen(ganz, '32768')).toEqual({ wert: 32768 })
    expect(zahlLesen({ min: 0, max: 2, schritt: 0.1 }, '0,7')).toEqual({ wert: 0.7 })
    expect(zahlLesen({ min: 0, max: 2, schritt: 0.1 }, '0.125')).toEqual({ wert: 0.125 })
    expect(zahlLesen({ min: 1, max: 20 }, '1.5').fehler).toBe('Bitte eine ganze Zahl.')
  })
  it('Adresse: http:// kommt davor, Unsinn wird abgelehnt', () => {
    expect(adresseLesen('localhost')).toEqual({ wert: 'http://localhost' })
    expect(adresseLesen('127.0.0.1:8080')).toEqual({ wert: 'http://127.0.0.1:8080' })
    expect(adresseLesen('https://pc.erfunden:8080/v1')).toEqual({ wert: 'https://pc.erfunden:8080/v1' })
    for (const x of ['http://', 'was denn', 'ftp://pc', 'http://127.0.0.1:99999', 'http:/127.0.0.1:8080', 'http//127.0.0.1:8080', 'https:127.0.0.1']) expect(adresseLesen(x).fehler, x).toMatch(/^Das ist keine Adresse/)
  })
  it('leeres Modell und leere Adresse werden nicht gespeichert, ein unbekanntes Modell mit Hinweis', async () => {
    await start()
    const info: ModelsInfo = { status: 'ok', models: [{ id: 'erfunden-7b' }], current: 'erfunden-7b', fromCache: false, fetchedAt: 1 }
    getApi().modelsInfo.get = async () => info // auch, wenn der Start der App noch nachlaedt
    await tut(() => {}, 250) // eine Abfrage vom Start, die noch unterwegs ist, erst ankommen lassen
    setStateForTests({ modelsInfo: info })
    await tut(() => openSettings(true, 'feld:model.model'))
    const m = $<HTMLInputElement>('[data-feld="model.model"] input')
    const vorher = getState().settings.model.model
    await tippe(m, ''); await taste(m, 'Enter')
    expect($('[data-feld="model.model"] .opt-fehler').textContent).toBe('Darf nicht leer sein.')
    expect(getState().settings.model.model).toBe(vorher)
    await tippe(m, 'erfunden-7b'); await taste(m, 'Enter')
    expect($('[data-feld="model.model"]').textContent).not.toContain('kennt der Server gerade nicht')
    await tippe(m, 'Quatsch'); await taste(m, 'Enter')
    expect(getState().settings.model.model).toBe('Quatsch')
    expect($('[data-feld="model.model"]').textContent).toContain('Dieses Modell kennt der Server gerade nicht.')
    await tut(() => openSettings(true, 'feld:model.baseUrl'))
    const u = $<HTMLInputElement>('[data-feld="model.baseUrl"] input')
    await tippe(u, 'localhost'); await taste(u, 'Enter')
    expect(getState().settings.model.baseUrl).toBe('http://localhost')
    expect(u.value).toBe('http://localhost')
    await tippe(u, 'localhost'); await taste(u, 'Enter')
    expect(u.value).toBe('http://localhost') // gleicher Wert, das Feld zeigt trotzdem den gespeicherten
    await tippe(u, 'was denn'); await taste(u, 'Enter')
    expect(getState().settings.model.baseUrl).toBe('http://localhost')
  })
  it('Leerzeichen im Rechnernamen: Chromium wirft dabei nicht, sondern schreibt %20', () => {
    const echt = globalThis.URL
    vi.stubGlobal('URL', class extends echt { constructor(u: string) { super(u.replace(/ /g, '-leer-')) } get hostname(): string { return super.hostname.replace(/-leer-/g, '%20') } })
    try { expect(adresseLesen('was denn').fehler).toMatch(/^Das ist keine Adresse/); expect(adresseLesen('localhost').wert).toBe('http://localhost') } finally { vi.unstubAllGlobals() }
  })
})

describe('Suche in den Einstellungen kennt Alltagswörter', () => {
  const FAELLE: Record<string, string[]> = {
    'agent.defaultMode': ['berechtigung', 'rechte', 'erlaubnis', 'modus'], 'block:farben': ['dark mode', 'nachtmodus', 'dunkel', 'hell'], 'ui.fontSize': ['schrift größer', 'schrift kleiner', 'text'],
    'block:tasten': ['tastatur', 'shortcut', 'tastenkombination'], 'block:handy': ['telefon', 'smartphone', 'wlan', 'mobil'], 'block:handyMehr': ['telefon', 'smartphone', 'wlan', 'mobil'],
    'block:sicherung': ['wiederherstellen', 'neuer pc', 'umzug', 'zurückholen'], 'block:oeffnenMit': ['explorer'], 'web.searxngAutoStart': ['websuche', 'internet', 'google'], 'web.searchResults': ['websuche', 'internet', 'google'],
    'block:server': ['server startet nicht'], 'server.autoStart': ['leistung', 'grafikspeicher']
  }
  for (const [feld, woerter] of Object.entries(FAELLE)) for (const w of woerter) it(`„${w}“ findet ${feld}`, () => { expect(suchen(w).map((o) => kennung(o.feld))).toContain(feld) })
  it('kein Name steht für zwei Einstellungen', () => {
    for (const w of ['wie gründlich', 'treffer je suche', 'github für']) { const n = suchen(w).map((o) => o.feld.name); expect(new Set(n).size, w).toBe(n.length) }
  })
})

describe('Hinweise', () => {
  it('ein Hinweis mit Knopf wird nicht von einer Nebensache verdeckt; der jüngste mit Knopf oder Fehler gilt', () => {
    const run = (): void => undefined
    const weg = { id: 1, text: 'gelöscht', kind: 'info' as const, action: { label: 'Rückgängig', run } }
    expect(pickToast([weg, { id: 2, text: 'Modus', kind: 'info' }])).toBe(weg)
    const fehler = { id: 3, text: 'Fehler', kind: 'error' as const }
    expect(pickToast([weg, fehler, { id: 4, text: 'x', kind: 'success' }])).toBe(fehler)
  })
  it('zwei Chats nacheinander gelöscht: ein Hinweis, „Rückgängig“ holt beide zurück; danach zählt es neu', async () => {
    const { a, b, c } = await start()
    await tut(async () => { await trashSessionWithUndo(b); await trashSessionWithUndo(a) })
    expect(getState().toasts.filter((t) => t.action)).toHaveLength(1)
    expect(getState().toasts.at(-1)!.text).toBe('2 Chats gelöscht')
    await klick(mit('.toast-action', 'Rückgängig'))
    await vi.waitFor(() => expect(getState().sessions.map((s) => s.id).sort()).toEqual([a, b, c].sort()))
    await vi.waitFor(() => expect(getState().session?.id).toBe(a)) // der offene wird wieder geoeffnet
    await tut(() => trashSessionWithUndo(c))
    expect(getState().toasts.at(-1)!.text).toBe('„Diagramm“ gelöscht.')
  })
  it('lange Fehler stehen länger; Maus darauf hält sie an, danach bleiben mindestens 3 Sekunden', async () => {
    expect([fehlerDauer('kurz'), fehlerDauer('x'.repeat(324)), fehlerDauer('x'.repeat(5000))]).toEqual([7000, 19_440, 30_000])
    await start()
    vi.useFakeTimers()
    try {
      const da = (): string[] => getState().toasts.map((t) => t.text)
      const maus = (art: string): Promise<void> => act(async () => { $('.toast').dispatchEvent(new MouseEvent(art, { bubbles: true, relatedTarget: document.body })) })
      await act(async () => { toast('Erfundener Fehler', 'error') })
      await act(async () => { vi.advanceTimersByTime(6500) })
      await maus('mouseover')
      await act(async () => { vi.advanceTimersByTime(60_000) })
      expect(da()).toEqual(['Erfundener Fehler'])
      await maus('mouseout')
      await act(async () => { vi.advanceTimersByTime(2900) })
      expect(da()).toEqual(['Erfundener Fehler'])
      await act(async () => { vi.advanceTimersByTime(200) })
      expect(da()).toEqual([])
      // „Chat gelöscht“ haelt nicht an: der Hauptprozess loescht nach seiner eigenen Frist
      await act(async () => { toast('gelöscht', 'info', { key: 'trash', ms: 10_000, action: { label: 'Rückgängig', run: () => undefined } }) })
      await maus('mouseover')
      await act(async () => { vi.advanceTimersByTime(10_100) })
      expect(da()).toEqual([])
    } finally { vi.useRealTimers() }
  })
})

describe('Wege zurück und Tasten', () => {
  it('zweiter Klick auf „Einstellungen“ bzw. „Gedächtnis“ und Alt ← führen zurück in den Chat', async () => {
    await start()
    const knopf = (t: string): HTMLElement => mit('.foot .nav', t)
    await klick(knopf('Einstellungen'))
    expect(getState().settingsOpen).toBe(true)
    expect(document.activeElement).toBe($('.set-kopf input')) // gleich lostippen
    expect(knopf('Einstellungen').title).toBe('Zurück zum Chat (Esc)')
    await klick(knopf('Einstellungen'))
    expect(getState().settingsOpen).toBe(false)
    await klick(knopf('Gedächtnis'))
    expect(getState().memoryOpen).toBe(true)
    await klick(knopf('Gedächtnis'))
    expect(getState().memoryOpen).toBe(false)
    const offen = getState().session!.id
    await tut(() => openMemory())
    await tut(() => navBack())
    expect([getState().memoryOpen, getState().session!.id]).toEqual([false, offen])
  })
  it('Strg F sucht auf der Seite, die gerade offen ist; Strg Umschalt F weiter in den Chats', async () => {
    await start()
    await tut(() => openSettings(true, 'feld:ui.fontSize'))
    expect(document.activeElement).toBe($('[data-feld="ui.fontSize"] input')) // bei einem Sprung bleibt er am Ziel
    await tut(() => runShortcut('searchInChat'))
    expect(document.activeElement).toBe($('.set-kopf input'))
    await tut(() => openMemory())
    await tut(() => runShortcut('searchInChat'))
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Gedächtnis durchsuchen')
    await klick(mit('.gk [role="tab"]', 'Regeln'))
    await tut(() => runShortcut('searchInChat'), 60)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Chats durchsuchen')
    await klick(mit('.gk [role="tab"]', 'Gemerkt'))
    await tut(() => runShortcut('searchChats'), 60)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Chats durchsuchen')
  })
  it('Sprung zu den Tastenkürzeln: Fokus auf dem Tasten-Feld, nicht auf „Ohne Kürzel“; Entfernen hat „Rückgängig“', async () => {
    await start()
    await tut(() => openSettings(true, 'feld:block:tasten'))
    expect(document.activeElement?.className).toBe('sc-keys')
    await klick($('.sc-row .sc-acts [aria-label^="Ohne Kürzel"]'))
    expect(Object.values(getState().settings.ui.shortcuts!)).toEqual([''])
    expect(getState().toasts.at(-1)!.text).toBe('Tastenkürzel entfernt')
    await tut(() => getState().toasts.at(-1)!.action!.run())
    expect(getState().settings.ui.shortcuts).toEqual({})
  })
})

describe('Eigene Listen: Entfernen mit „Rückgängig“', () => {
  it('setzt genau den Eintrag an seine alte Stelle, Änderungen dazwischen bleiben', async () => {
    await start()
    const S = (id: string): Record<string, unknown> => ({ id, name: id, enabled: true, transport: 'stdio', command: 'x' })
    await tut(() => setzeWerte({ 'mcp.servers': [S('eins'), S('zwei'), S('drei')] }))
    await tut(() => listeWeg('mcp.servers', 1, 'MCP-Server „zwei“ entfernt'))
    await tut(() => setzeWerte({ 'mcp.servers': [S('eins'), { ...S('drei'), enabled: false }] }))
    const t = getState().toasts.at(-1)!
    expect([t.text, t.ms]).toEqual(['MCP-Server „zwei“ entfernt', 10_000])
    await tut(() => t.action!.run())
    expect(getState().settings.mcp!.servers!.map((x) => [x.id, x.enabled])).toEqual([['eins', true], ['zwei', true], ['drei', false]])
  })
  it('die drei Listen melden sich: MCP-Server, Stichwort, Freigabe', async () => {
    await start()
    await tut(() => setzeWerte({
      'mcp.servers': [{ id: 'erf', name: 'Erfunden', enabled: true, transport: 'stdio', command: 'x' }],
      'agent.keywordRules': [{ id: 'k', enabled: true, pattern: 'release*', regex: false, label: '', note: 'n', effect: 'none' }],
      'agent.commandRules': [{ id: 'c', cwd: A, pattern: 'npm test', createdAt: 1 }]
    }))
    for (const [feld, knopf, text] of [['block:mcp', 'Entfernen', 'MCP-Server „Erfunden“ entfernt'], ['block:stichwoerter', 'Löschen', 'Stichwort „release*“ gelöscht'], ['block:freigaben', 'Löschen', 'Freigabe „npm test“ gelöscht']] as const) {
      await tut(() => openSettings(true, `feld:${feld}`))
      await klick(mit(`[data-feld="${feld}"] button`, knopf))
      expect(getState().toasts.at(-1)!.text).toBe(text)
      await tut(() => getState().toasts.at(-1)!.action!.run())
      expect($(`[data-feld="${feld}"]`).textContent).toContain(knopf)
    }
  })
})

describe('Modell-Server in der Leiste', () => {
  const st: ServerStatus = { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null }
  const alt = { ...st, otherModelProcesses: ['llama-server'], orphanModelProcesses: [{ pid: 4711, name: 'llama-server', port: 5800 }] }
  it('übrig gebliebener Server: eine Erklärung, die Zeile sagt es gleich', async () => {
    expect(serverZeile(alt, false)?.text).toBe('Alter Modell-Server läuft noch')
    expect(serverZeile(alt, true)?.lage).toBe('startet')
    expect(serverErklaerung(alt, false)).toMatch(/^Ein alter Modell-Server ist übrig geblieben/)
    await start()
    getApi().server.status = async () => alt
    await tut(() => setStateForTests({ serverStatus: alt, serverBusy: false }))
    await klick($('.srv-zeile'))
    expect($$('.srv p')).toHaveLength(1)
    expect($('.orphan-row').title).toContain('PID 4711')
    expect($('.orphan-row').textContent).toContain('Beenden')
  })
  it('Fehler: Protokoll per Klick, Knopf sagt „Doktor öffnen“', async () => {
    const f: ServerStatus = { ...st, state: 'error', logPath: 'C:\\Erfunden\\logs\\llama-swap-1.log', error: { code: 'unknown', message: 'Der Modell-Server hat sich beendet (Code 1).', hint: 'Was schiefging, steht in der Protokolldatei.' } }
    await start()
    getApi().server.status = async () => f
    const auf = vi.fn(async () => undefined)
    getApi().files.openExternal = auf
    await tut(() => setStateForTests({ serverStatus: f, serverBusy: false }))
    await klick($('.srv-zeile'))
    expect($('.srv-text').textContent).toBe('Der Modell-Server hat sich beendet (Code 1). Was schiefging, steht in der Protokolldatei. Protokoll öffnen')
    expect($('.srv-text .lk').title).toBe(f.logPath)
    await klick($('.srv-text .lk'))
    expect(auf).toHaveBeenCalledWith(f.logPath)
    expect($$('.srv-knoepfe button').map((b) => b.textContent)).toContain('Doktor öffnen')
  })
})

describe('Projekte', () => {
  it('Löschen-Knopf sagt, dass die Chats mitgehen', async () => {
    const box = async (n: number, chats: 'move' | 'delete'): Promise<string> => { await tut(() => root.render(<ProjectDeleteBox cwd={A} chatCount={n} chats={chats} aufheben={false} busy={false} onChats={() => undefined} onConfirm={() => undefined} onCancel={() => undefined} />)); return $('.pd-confirm').textContent! }
    expect(await box(3, 'move')).toBe('Projekt löschen')
    expect(await box(3, 'delete')).toBe('Projekt und 3 Chats löschen')
    expect($('.pd-choice').textContent).toContain('das lässt sich nicht zurücknehmen')
    expect(await box(1, 'delete')).toBe('Projekt und 1 Chat löschen')
  })
  it('neues Projekt: sagt, was fehlt; ein Klick daneben wirft nichts Getipptes weg', async () => {
    await start()
    const daneben = (): Promise<void> => tut(() => $('.dlgw').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })))
    await tut(() => projektFenster())
    await daneben()
    expect($('.dlg')).toBeNull() // noch nichts eingegeben: zu
    await tut(() => projektFenster())
    await tippe($<HTMLInputElement>('.dlg .nf input'), 'Nur Name')
    expect($('.dlg .df .dim').textContent).toBe('Es fehlt noch ein Ordner.')
    expect($('.dlg .df .voll').title).toBe('Es fehlt noch ein Ordner.')
    await daneben()
    expect($<HTMLInputElement>('.dlg .nf input').value).toBe('Nur Name')
    await klick(mit('.dlg .df button', 'Abbrechen'))
    expect($('.dlg')).toBeNull()
  })
})

describe('Kleine Texte', () => {
  it('Terminal: dieselben Verben wie im Chat, keine Werkzeugnamen; voller Wert im Tooltip', async () => {
    await start()
    const aus = (callId: string, name: string, args: Record<string, unknown>, ok = true): ToolOutput => ({ callId, name, args, output: 'x', ok, at: 1, durationMs: 1 })
    await tut(() => { setStateForTests({ toolOutputs: [] }); openPanel('terminal') }, 60)
    expect($('.panel-empty').textContent).toBe('Noch keine Ausgaben. Sobald Forge Befehle ausführt oder Dateien liest, steht die Ausgabe hier.')
    await tut(() => setStateForTests({ toolOutputs: [aus('1', 'use_skill', { name: 'erfunden' }), aus('2', 'search_docs', { query: 'umlaute' }), aus('3', 'verify', {}, false), aus('4', 'run_command', { command: 'npm test' })] }))
    expect($$('.term-item').map((e) => [e.querySelector('.term-name')!.textContent, e.querySelector('.term-arg')!.textContent])).toEqual([['Ausgeführt', 'npm test'], ['Geprüft', ''], ['Im Wissen gesucht', 'umlaute'], ['Skill geladen', 'erfunden']])
    expect($('.term-item .term-arg').title).toBe('npm test')
    expect($$('.term-item.bad')).toHaveLength(1)
  })
  it('Kopie: sagt, was los ist und was zu entscheiden ist', async () => {
    const box: NonNullable<RunChanges['sandbox']> = { state: 'open', files: [{ path: 'a.ts', kind: 'modified' }] } as never
    await tut(() => root.render(<SandboxSection runId="r" box={box} active={false} />))
    expect($('.w12-git-head').textContent).toBe('Kopie · Forge hat in einer Kopie gearbeitet. Dein Projekt ist noch unverändert.')
    await tut(() => root.render(<SandboxSection runId="r" box={{ ...box, state: 'applied' }} active={false} />))
    expect($('.w12-git-head').textContent).toBe('Kopie')
    expect($('.w12-git').innerHTML).not.toMatch(/Sandk|Worktree/i)
    const n = getState().toasts.length
    await tut(() => toggleSandbox())
    expect(getState().toasts[n]!.text).toBe('Forge arbeitet jetzt in einer Kopie. Am Ende übernimmst oder verwirfst du die Änderungen.')
    await tut(() => toggleSandbox())
  })
  it('Datenordner: ein Rückstrich im Beispiel, eine neue leere Zeile ist kein Fehler', async () => {
    await start()
    await tut(() => openSettings(true, 'feld:block:daten'), 40)
    await klick(mit('[data-feld="block:daten"] button', 'Zeile hinzufügen'))
    expect($<HTMLInputElement>('[aria-label="Ort unter Windows"]').placeholder).toBe('C:\\')
    expect($('[data-feld="block:daten"] .opt-fehler')).toBeNull()
    const w = $<HTMLInputElement>('[aria-label="Ort unter Windows"]')
    await tippe(w, 'D:\\'); await taste(w, 'Enter')
    expect($('[data-feld="block:daten"] .opt-fehler').textContent).toMatch(/^Linux-Seite/)
  })
  it('Dateibaum ohne Ordner: ein Satz, nicht zwei, die sich widersprechen', async () => {
    await start()
    getApi().tree!.list = (async () => ({ entries: [], total: 0 })) as never
    await tut(async () => { baumVergessen(); await openSession((await getApi().sessions.create({ cwd: '', mode: 'auto' })).id); openPanel('vorschau'); toggleTree(true) }, 80)
    await vi.waitFor(() => expect($$('.oi .lee').map((e) => e.textContent)).toEqual(['Dieser Chat hat noch keinen Ordner. Was Forge anlegt, steht hier.']))
  })
  it('Rückfrage-Fenster: der Text steht im Rahmen des Fensters, nicht an der Kante', async () => {
    await start()
    let antwort: boolean | null = null
    await tut(() => { void fragen({ titel: 'Erfundene Frage?', text: 'Erfundener Text', ja: 'Ja' }).then((a) => { antwort = a }) })
    expect($('.dialog-body > .frage-text').textContent).toBe('Erfundener Text')
    await klick(mit('.dialog-actions button', 'Ja'))
    expect(antwort).toBe(true)
  })
  it('Zahlen und Kürzel haben eine Schreibweise', () => {
    expect([tausend(940), tausend(36_700), tausend(131_072), tausend(1_250_000)]).toEqual(['940', '36,7 Tsd.', '131 Tsd.', '1,3 Mio.'])
    expect(fmtK).toBe(tausend)
    expect(waitText({ phase: 'prompt', processed: 21_000, total: 50_000 })).toBe('Liest den Verlauf ein, 42 % (21 Tsd. von 50 Tsd. Token)')
    expect([formatCombo('Ctrl+Shift+F'), kurzTaste('Ctrl+Shift+F'), kurzTaste('')]).toEqual(['Strg Umschalt F', 'Strg Umschalt F', ''])
  })
})
