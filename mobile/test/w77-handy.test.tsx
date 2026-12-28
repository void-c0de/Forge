// @vitest-environment happy-dom
// Handy, Welle 77: was man jeden Tag trifft - der Chat laeuft nach einer beantworteten Karte weiter mit, eine Frage bleibt hinter der Vorschau
// nicht verborgen, ohne Verbindung steht das da, Ordner ohne Chats, „Neue Chats starten in“, „Für diesen Auftrag“, „Nicht erlaubt“. Erfundene Daten.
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
import { gruppenSatz, type Schritt } from '../src/lib/stuecke'
import { CH, type ChatMessage, type Mode, type PermissionPrompt, type RunEvent } from '../src/lib/types'
import { getClient, getState, resetForTests, set } from '../src/state/store'
import { startModus } from '../src/state/startmodus'
import { bgStarten } from '../src/state/taten'
import { fenster, uiStand, uiVergessen } from '../src/state/ui'
import { neuerChat } from '../src/ui/gehen'

let root: Root
let groesse: (() => void)[] = []
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).filter((e) => e.textContent?.includes(t)).at(-1)
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })
async function start(suche = '?mock=1', ms = 1500): Promise<void> {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('ResizeObserver', class { constructor(f: () => void) { groesse.push(f) } observe(): void {} unobserve(): void {} disconnect(): void {} })
  history.replaceState(null, '', suche)
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(ms)
}
/** Alles, was die App an den PC schickt (die Antworten kommen weiter vom Mock). */
function lauschen(): [string, unknown][] {
  const l: [string, unknown][] = [], c = getClient()!, echt = c.call.bind(c)
  c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { l.push([ch, a[0]]); return echt<T>(ch, ...a) }) as typeof c.call
  return l
}
const amPc = (defaultMode: Mode): Promise<unknown> => getClient()!.call(CH.SETTINGS_SET, { agent: { defaultMode, autoVerify: true }, model: {}, server: {} })
const ereignis = (e: RunEvent): Promise<void> => act(async () => { (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, e) })
const lauf = (id = 'rx'): Promise<void> => act(async () => { set((s) => ({ activeRunId: id, runs: [{ runId: id, sessionId: s.session!.id, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false }, ...s.runs] })) })
beforeEach(() => { localStorage.clear(); resetForTests(); uiVergessen(); groesse = [] })
afterEach(async () => { await act(async () => { root?.unmount() }); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Mitlaufen', () => {
  /** Ein Kasten mit echten Rollregeln: hoeher als das Ende geht nicht, wird der Inhalt kuerzer, rueckt der Ort nach. */
  function kasten(): { e: HTMLElement; h: (n: number) => void; rolle: (y: number) => void; neu: () => void } {
    const e = q('.chat .sc')!
    let hoehe = 2000, y = 1200
    Object.defineProperty(e, 'clientHeight', { configurable: true, get: () => 800 })
    Object.defineProperty(e, 'scrollHeight', { configurable: true, get: () => hoehe })
    Object.defineProperty(e, 'scrollTop', { configurable: true, get: () => y, set: (n: number) => { y = Math.max(0, Math.min(n, hoehe - 800)) } })
    const melde = (): void => { e.dispatchEvent(new Event('scroll')) }
    return { e, h: (n) => { hoehe = n; if (y > n - 800) y = n - 800 }, rolle: (n) => { e.scrollTop = n; melde() }, neu: () => groesse.forEach((f) => f()) }
  }
  it('die Karte geht zu, waehrend der naechste Schritt dazukommt: der Chat bleibt am Ende', async () => {
    await start('?mock=1&screen=chat')
    const k = kasten()
    k.neu(); k.rolle(1200)
    k.h(1875) // Karte weg: 125 px kuerzer, der Browser rueckt nach ...
    k.h(1966) // ... und bevor er es meldet, ist die Schrittzeile da
    k.rolle(k.e.scrollTop)
    k.neu()
    expect(k.e.scrollTop).toBe(1166)
  })
  it('auch wenn danach mehr kommt, als die Karte hoch war', async () => {
    await start('?mock=1&screen=chat')
    const k = kasten()
    k.neu(); k.rolle(1200)
    k.h(1875); k.neu()
    k.h(2700)
    k.rolle(k.e.scrollTop); k.neu()
    expect(k.e.scrollTop).toBe(1900)
  })
  it('wer hochwischt, behaelt seine Stelle', async () => {
    await start('?mock=1&screen=chat')
    const k = kasten()
    k.neu(); k.rolle(1200); k.rolle(1150)
    k.h(2300); k.neu()
    expect(k.e.scrollTop).toBe(1150)
  })
})

describe('Forge wartet auf dich', () => {
  it('hinter Vorschau, Schritten oder einem grossen Bild: Hinweis mit „Öffnen“, der Tipp fuehrt zur Karte', async () => {
    await start('?mock=1&screen=chat')
    await lauf()
    const frage = (id: string): RunEvent => ({ type: 'ask_user', runId: 'rx', askId: id, questions: [{ header: 'Ort', question: 'Wohin damit?', multiSelect: false, options: [{ label: 'JSON', description: '' }, { label: 'SQLite', description: '' }] }] })
    await ereignis(frage('a0'))
    expect(uiStand().meldung).toBeNull() // die Karte ist zu sehen
    await act(async () => { set({ asks: [] }); fenster({ name: 'Vorschau', inhalt: 'Seite' }) })
    await ereignis(frage('a1'))
    expect(q('.ms')!.textContent).toBe('Forge hat eine FrageÖffnen')
    await tipp(q('.ms button'))
    expect(uiStand().seiten).toHaveLength(0)
    expect(mit('.karte', 'Wohin damit?')).toBeTruthy()
  })
  const erlaubnis = async (name: string, argumente: Record<string, unknown>): Promise<PermissionPrompt> => {
    await start('?mock=1&screen=chat')
    await lauf()
    const p = { runId: 'rx', call: { id: 'p1', name, arguments: argumente } } as PermissionPrompt
    await act(async () => { set({ permissions: [p] }) })
    await tipp(mit('.karte button', 'Immer …'))
    return p
  }
  it('„Für diesen Auftrag“ schliesst das Fenster und sagt, was danach gilt', async () => {
    await erlaubnis('edit_file', { path: 'neu.css', new_string: 'a{}' })
    const l = lauschen()
    const knopf = mit('.fe button', 'Für diesen Auftrag')!
    expect(knopf.textContent).toContain('Weitere Dateiänderungen in diesem Auftrag ohne Rückfrage')
    await tipp(knopf)
    expect(uiStand().seiten).toHaveLength(0)
    expect(l.find((x) => x[0] === CH.PERMISSION_REPLY)?.[1]).toMatchObject({ allow: true, always: true })
  })
  it('„Genau diesen Befehl, immer“ ebenso', async () => {
    await erlaubnis('run_command', { command: 'npm test' })
    expect(mit('.fe button', 'Für diesen Auftrag')!.textContent).toContain('Weitere Befehle in diesem Auftrag ohne Rückfrage')
    const l = lauschen()
    await tipp(mit('.fe button', 'Genau diesen Befehl, immer'))
    expect(uiStand().seiten).toHaveLength(0)
    expect(l.find((x) => x[0] === CH.PERMISSION_REPLY)?.[1]).toMatchObject({ allow: true, always: false, rule: 'npm test' })
  })
})

describe('Verbindung weg im offenen Chat', () => {
  it('nach drei Sekunden eine ruhige Zeile; kurze Aussetzer nicht; zurueck = weg', async () => {
    await start('?mock=1&screen=chat')
    const weg = (): Promise<void> => act(async () => { set((s) => ({ conn: 'reconnecting', verbindung: { ...s.verbindung, art: 'sucht' } })) })
    const da = (): Promise<void> => act(async () => { set((s) => ({ conn: 'connected', verbindung: { ...s.verbindung, art: 'verbunden' } })) })
    await weg(); await warte(1000)
    expect(q('.getrennt')).toBeNull()
    await da(); await weg(); await warte(2300)
    expect(q('.getrennt')).toBeNull()
    await warte(900)
    expect(q('.getrennt')!.textContent).toBe('Sucht im Heimnetz und über VPN')
    await act(async () => { set((s) => ({ verbindung: { ...s.verbindung, art: 'nicht_erreichbar', zuletzt: Date.now(), netz: 'wlan' } })) })
    expect(q('.getrennt')!.textContent).toMatch(/^Nicht erreichbar, zuletzt heute, \d\d:\d\d$/)
    await da()
    expect(q('.getrennt')).toBeNull()
  }, 15_000)
  it('„Anhalten“ sagt sofort, dass es nicht geht, und schickt nichts los', async () => {
    await start('?mock=1&screen=chat')
    await lauf()
    const l = lauschen()
    await act(async () => { set({ conn: 'reconnecting' }) })
    await tipp(q('.go.hlt'))
    expect(q('.ms')!.textContent).toBe('Keine Verbindung. Der Auftrag läuft am PC weiter.')
    expect(l.filter((x) => x[0] === CH.RUN_ABORT)).toHaveLength(0)
    expect(getState().activeRunId).toBe('rx')
  })
})

describe('Ordner ohne Chats', () => {
  it('stehen mit 0 in der Liste, auch wenn der einzige Chat archiviert ist; dort laesst sich ein Chat beginnen', async () => {
    await start()
    await act(async () => { set({ sessions: [], projects: ['C:\\Projekte\\laden', 'C:\\Projekte\\kontobuch'] }) })
    const ordner = (): (string | null)[] => alle('button.se').map((e) => e.textContent)
    expect(ordner()).toEqual(['laden0', 'kontobuch0'])
    expect(mit('.leer', 'Noch keine Chats')).toBeUndefined()
    await act(async () => { set({ sessions: [{ id: 'x1', title: 'Alt', cwd: 'C:\\Projekte\\laden', updatedAt: 1, messageCount: 2, archived: true }] }) })
    expect(ordner()).toEqual(['laden0', 'kontobuch0'])
    const l = lauschen()
    await tipp(mit('button.se', 'kontobuch'))
    await tipp(mit('.hier', 'Neuer Chat in kontobuch'))
    await warte(500)
    expect(l.find((x) => x[0] === CH.SESSION_CREATE)?.[1]).toMatchObject({ cwd: 'C:\\Projekte\\kontobuch' })
  })
  it('gar nichts da: der Satz „Noch keine Chats“', async () => {
    await start()
    await act(async () => { set({ sessions: [], projects: [] }) })
    expect(mit('.leer', 'Noch keine Chats')).toBeTruthy()
  })
})

describe('Neue Chats starten in', () => {
  const erstellt = (l: [string, unknown][]): unknown => (l.filter((x) => x[0] === CH.SESSION_CREATE).at(-1)?.[1] as { mode?: string })?.mode
  it('gilt fuer neue Chats vom Handy, egal was im letzten Chat eingestellt war', async () => {
    await start()
    await amPc('manual')
    await act(async () => { set({ pcSettings: null, mode: 'auto' }) }) // gerade verbunden: noch keine Einstellungen da
    const l = lauschen()
    await act(async () => { await neuerChat('C:\\Projekte\\laden') })
    expect(erstellt(l)).toBe('manual')
    await act(async () => { await amPc('auto'); set({ pcSettings: { agent: { defaultMode: 'auto' } }, mode: 'manual' }) })
    await act(async () => { await neuerChat('C:\\Projekte\\kontobuch') })
    expect(erstellt(l)).toBe('auto')
  })
  it('nach einer Luecke zaehlt der frische Stand vom PC; kommt gar nichts, fragt Forge nach', async () => {
    await start()
    await act(async () => { await amPc('manual'); set({ pcSettings: { agent: { defaultMode: 'auto' } }, connectedAt: Date.now() + 5 }) })
    expect(await startModus()).toBe('manual')
    getClient()!.call = () => Promise.reject(new Error('weg'))
    await act(async () => { set({ connectedAt: Date.now() + 9 }) })
    expect(await startModus()).toBe('manual')
    await act(async () => { set({ pcSettings: null }) })
    expect(await startModus()).toBe('manual')
  })
  it('auch fuer Auftraege, die gleich im Hintergrund beginnen; aus einem Chat heraus gilt dessen Berechtigung', async () => {
    await start()
    await act(async () => { await amPc('manual'); set({ pcSettings: null, mode: 'auto' }) })
    const l = lauschen()
    await act(async () => { await bgStarten('Räum auf', { cwd: '' }); await bgStarten('Räum auf', { sessionId: 's1' }) })
    expect(l.filter((x) => x[0] === CH.BG_TASK_START).map((x) => (x[1] as { mode: string }).mode)).toEqual(['manual', 'auto'])
  })
  it('steht in den Einstellungen unter demselben Namen wie am PC und wird dort gespeichert', async () => {
    await start('?mock=1&screen=set')
    const zeile = (): HTMLElement => mit('[data-ebene="set"] button', 'Neue Chats starten in')!
    expect(zeile().textContent).toContain('Auto')
    expect(mit('[data-ebene="set"] button', 'Berechtigung')).toBeUndefined()
    await tipp(zeile())
    expect(q('.fe')!.textContent).toContain('Gilt für neue Chats auf Handy und PC')
    await tipp(mit('.fe [role=radio]', 'Nachfragen'))
    await warte(500)
    expect(zeile().textContent).toContain('Nachfragen')
    expect((await getClient()!.call<{ agent: { defaultMode: string } }>(CH.SETTINGS_GET)).agent.defaultMode).toBe('manual')
  })
})

describe('Kleines', () => {
  const s = (key: string, zustand: Schritt['zustand'], satz = 'x', name = 'run_command'): Schritt => ({ key, art: 'werkzeug', symbol: 'term', satz, schlecht: zustand === 'fehler' || zustand === 'abgelehnt', zustand, call: { id: key, name, arguments: { command: key } } })
  it('was du nicht erlaubt hast, zaehlt weder als ausgefuehrt noch als Fehler', () => {
    expect(gruppenSatz([s('a', 'abgelehnt', 'Nicht erlaubt: `echo a` ausführen')])).toEqual({ text: 'Nicht erlaubt: `echo a` ausführen', symbol: 'term', schlecht: 0 })
    expect(gruppenSatz([s('a', 'abgelehnt'), s('b', 'abgelehnt')]).text).toBe('2 Schritte nicht erlaubt')
    expect(gruppenSatz([s('a', 'ok' as Schritt['zustand']), s('b', 'abgelehnt')])).toMatchObject({ text: '1 Befehl ausgeführt (1 nicht erlaubt)', schlecht: 0 })
    expect(gruppenSatz([s('a', 'fehler'), s('b', 'ok' as Schritt['zustand']), s('c', 'abgelehnt')])).toMatchObject({ text: '2 Befehle ausgeführt (1 fehlgeschlagen, 1 nicht erlaubt)', schlecht: 1 })
  })
  it('im Chat steht nach „Nein“ der Satz des Schritts, ohne Warnzeichen', async () => {
    await start('?mock=1&screen=chat')
    const m = (role: ChatMessage['role'], content: string, x: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1_760_000_000_000, ...x })
    await act(async () => { set((x) => ({ activeRunId: null, session: { ...x.session!, runRecords: {}, messages: [m('user', 'Sag hallo', { runId: 'r1' }), m('assistant', '', { toolCalls: [{ id: 'c', name: 'run_command', arguments: { command: 'echo mit-frage' } }] }), m('tool', 'Vom Benutzer abgelehnt.', { toolCallId: 'c', toolName: 'run_command', ok: false }), m('assistant', 'Gut, dann nicht.')] } })) })
    expect(q('.chat .ln')!.textContent).toBe('Nicht erlaubt: echo mit-frage ausführen')
    expect(q('.chat .ln .w')).toBeNull()
    await tipp(q('.chat .ln'))
    expect(q('.fe h2')!.textContent).toBe('Nicht erlaubt: echo mit-frage ausführen')
  })
  it('der Knopf in einer Meldung schrumpft nicht unter seinen Text', () => {
    expect(readFileSync(join(import.meta.dirname, '../src/styles/app.css'), 'utf8')).toMatch(/\.ms button\{[^}]*flex:none/)
  })
})
