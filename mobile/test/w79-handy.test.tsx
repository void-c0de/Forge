// @vitest-environment happy-dom
// Handy, Welle 79: kleine Mängel aus der Durchsicht. Jeder Fall nennt, was man vorher erlebte. Nur erfundene Daten, der PC ist der Mock.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
const android = vi.hoisted(() => ({ darf: true }))
vi.mock('../src/lib/native', async (echt) => ({ ...(await echt<object>()), mitteilungenErlaubt: async () => android.darf }))
vi.mock('../src/lib/koppeln', () => ({ koppeln: () => new Promise(() => undefined) })) // der PC hat noch nicht geantwortet
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import { fotosFenster } from '../src/blatt/Fotos'
import { pcFenster } from '../src/blatt/Pc'
import { draftOf, setDraft } from '../src/lib/entwurf'
import { MAX_MOBILE_IMAGES } from '../src/lib/image-upload'
import '../src/lib/mock'
import { STEER_TOO_LATE } from '../src/lib/steer'
import { CH, type AskQuestion, type RunEvent } from '../src/lib/types'
import { initialState, reduceEvent, verpasst } from '../src/state/reducer'
import { abortRun, applyUpdateStatus, deleteProject, getClient, getState, go, prewarm, resetForTests, set, setChatProfile, steer, steerCancel, steerNow } from '../src/state/store'
import { loeschen, umbenennen } from '../src/state/taten'
import { allesZu, fenster, fensterZu, melde, uiStand, uiVergessen } from '../src/state/ui'
import type { Verbindung } from '../src/state/verbindung'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).filter((e) => e.textContent?.includes(t)).at(-1)
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })
const tut = (f: () => unknown): Promise<void> => act(async () => { await f() })
const schreib = (e: HTMLInputElement | HTMLTextAreaElement | null, t: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(e, t)
  e!.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 5))
})
async function start(suche = '?mock=1', ms = 1500): Promise<void> {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', suche)
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(ms)
}
/** Antwort des PCs auf einen Kanal austauschen; ein Fehler lehnt ab. */
function antworte(kanal: string, f: () => unknown): [string, unknown[]][] {
  const c = getClient()!, echt = c.call.bind(c), rufe: [string, unknown[]][] = []
  c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { rufe.push([ch, a]); return ch === kanal ? Promise.resolve().then(f) as Promise<T> : echt<T>(ch, ...a) }) as typeof c.call
  return rufe
}
const ereignis = (e: RunEvent): Promise<void> => act(async () => { (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, e) })
const lauf = (id = 'rx'): Promise<void> => tut(() => set((s) => ({ activeRunId: id, runs: [{ runId: id, sessionId: s.session!.id, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false }, ...s.runs] })))
const PC = 'a'.repeat(32), IM_NETZ = [{ pcId: PC, name: 'WERKSTATT-PC', host: '127.0.0.1', port: 9 }]
/** Verbindung in einen Zustand stellen (art) – der PC heißt WERKSTATT-PC. */
const steht = (v: Partial<Verbindung>): Promise<void> => tut(() => set((s) => ({ conn: v.art === 'verbunden' ? 'connected' : v.art === 'abgelehnt' ? 'denied' : 'reconnecting', verbindung: { ...s.verbindung, pc: 'WERKSTATT-PC', pcId: PC, zuletzt: 1, hinweis: null, fehler: null, netz: 'wlan', gefunden: [], ...v } })))
const meldung = (): string | undefined => uiStand().meldung?.text
const KEIN_PC = new Error('Keine Verbindung zum PC.')

beforeEach(() => { localStorage.clear(); resetForTests(); uiVergessen(); android.darf = true })
afterEach(async () => { await act(async () => { root?.unmount() }); vi.useRealTimers(); vi.restoreAllMocks() })

describe('PC neu koppeln', () => {
  it('kennt der PC das Handy nicht mehr, führt „Verbinden“ zur Zahl statt zurück zur Liste', async () => {
    await start()
    await steht({ art: 'abgelehnt', gefunden: IM_NETZ })
    await tut(() => go('pair'))
    const zeile = mit('.kg button', 'WERKSTATT-PC')!
    expect(zeile.textContent).toContain('Antippen zum Neuverbinden')
    await tipp(zeile)
    expect(uiStand().seiten.map((s) => s.name)).toEqual(['WERKSTATT-PC'])
    expect(getState().screen).toBe('pair')
  })
  it('nur bei diesem Grund: ist die Kopplung in Ordnung, bleibt die Zeile, wie sie war', async () => {
    await start()
    await steht({ art: 'nicht_erreichbar', gefunden: IM_NETZ })
    await tut(() => go('pair'))
    await tipp(mit('.kg button', 'schon gekoppelt'))
    expect(getState().screen).toBe('sessions')
  })
  it('im Fenster steht „Neu verbinden“ statt „Jetzt suchen“; ist der PC nicht zu sehen, geht es zur Seite „Verbinden“', async () => {
    await start()
    await steht({ art: 'nicht_erreichbar', hinweis: 'ausweis' })
    await tut(() => pcFenster('WERKSTATT-PC'))
    expect(mit('.fe button', 'Jetzt suchen')).toBeUndefined()
    await tipp(mit('.fe button', 'Neu verbinden'))
    expect([getState().screen, uiStand().seiten.length]).toEqual(['pair', 0])
    await tut(() => { go('sessions'); pcFenster('WERKSTATT-PC') })
    await steht({ art: 'nicht_erreichbar' })
    expect(mit('.fe button', 'Jetzt suchen')).toBeTruthy()
  })
})

describe('Verbinden sagt, was gerade passiert', () => {
  const seite = (): string => q('[data-ebene=sessions] .sc')!.textContent!
  it('nach QR-Code oder Link: „Verbindet mit …“, danach was zu tun ist', async () => {
    await start()
    await tut(() => go('pair'))
    await steht({ art: 'sucht', zuletzt: null })
    expect(seite()).toContain('Verbindet mit WERKSTATT-PC')
    expect(seite()).not.toContain('Sucht im Heimnetz')
    await steht({ art: 'sucht', zuletzt: null, gefunden: [{ ...IM_NETZ[0]!, pcId: 'b'.repeat(32), name: 'LAPTOP' }] })
    expect(seite()).toMatch(/LAPTOP.*Verbindet mit WERKSTATT-PC/)
    await steht({ art: 'nicht_erreichbar', zuletzt: null, fehler: 'PC nicht erreichbar.' })
    expect(seite()).toContain('WERKSTATT-PC ist gerade nicht erreichbar. Ist der PC an und Forge geöffnet?') // das WLAN steht oben auf der Seite (Welle 83)
  })
  it('nennt der Fehler einen genaueren Grund, bleibt der stehen (gesperrt, zu alt, am PC abgelehnt)', async () => {
    await start()
    await tut(() => go('pair'))
    for (const fehler of ['PC: Forge am PC ist zu alt – dort aktualisieren.', 'PC: nach zu vielen Fehlversuchen für 10 Minuten gesperrt.', 'Am PC wurde nicht erlaubt.']) {
      await steht({ art: 'nicht_erreichbar', zuletzt: null, fehler })
      expect(q('[data-ebene=sessions] .schlecht')!.textContent).toBe(fehler)
    }
    await steht({ art: 'nicht_erreichbar', zuletzt: null, hinweis: 'firewall', fehler: 'PC nicht erreichbar.' })
    expect(q('[data-ebene=sessions] .schlecht')!.textContent).toMatch(/Firewall\.$/)
  })
  it('die Suche nach dem alten PC heißt weiter „Sucht im Heimnetz“; ohne WLAN steht da, woran es liegt', async () => {
    await start()
    await tut(() => go('pair'))
    await steht({ art: 'sucht' })
    expect(seite()).toContain('Sucht im Heimnetz')
    for (const netz of ['mobil', 'keins'] as const) {
      await steht({ art: 'sucht', netz })
      expect(seite()).toContain('Das Handy ist gerade nicht im WLAN.')
      expect(seite()).not.toContain('Sucht im Heimnetz')
    }
  })
  it('PC-Fenster unterwegs: der Satz mit dem VPN, nicht zweimal dasselbe', async () => {
    await start()
    const saetze = (): (string | null)[] => alle('.fe .note').map((e) => e.textContent)
    await steht({ art: 'nicht_erreichbar', netz: 'mobil', fehler: 'PC nicht erreichbar.' })
    await tut(() => pcFenster('WERKSTATT-PC'))
    expect(saetze()).toHaveLength(1)
    expect(saetze()[0]).toContain('VPN (WireGuard) einschalten')
    await steht({ art: 'nicht_erreichbar', fehler: 'PC nicht erreichbar.' })
    expect(saetze()).toEqual(['Ist der PC an und Forge geöffnet? Sobald er wieder da ist, verbindet sich das Handy von selbst.'])
    await steht({ art: 'nicht_erreichbar', fehler: 'Verbindung unterbrochen.' })
    expect(saetze()).toHaveLength(2) // sagt etwas Neues
  })
})

describe('Fragekarte', () => {
  const o = (...l: string[]): AskQuestion['options'] => l.map((label) => ({ label, description: '' }))
  const frage = (...questions: AskQuestion[]): Promise<void> => ereignis({ type: 'ask_user', runId: 'rx', askId: 'a1', questions })
  it('sagt, wenn mehrere Antworten gehen; die nächste Frage beginnt oben', async () => {
    await start('?mock=1&screen=chat')
    await lauf()
    await frage({ header: 'Ort', question: 'Wohin?', multiSelect: false, options: o('Hier', 'Dort') }, { header: 'Was', question: 'Was dazu?', multiSelect: true, options: o('Suche', 'Export') })
    expect(q('.karte .p')!.textContent).toBe('Wohin? 1 von 2')
    q('.karte')!.scrollTop = 80
    await tipp(q('.karte [role=radio]'))
    expect(q('.karte')!.scrollTop).toBe(80) // nur antippen rollt nichts
    await tipp(mit('.karte .pi', 'Weiter'))
    expect(q('.karte .p')!.textContent).toBe('Was dazu? 2 von 2 · Mehrere sind möglich')
    expect(q('.karte')!.scrollTop).toBe(0)
  })
  it('bei nur einer Frage steht allein „Mehrere sind möglich“', async () => {
    await start('?mock=1&screen=chat')
    await lauf()
    await frage({ header: 'Was', question: 'Was dazu?', multiSelect: true, options: o('Suche', 'Export') })
    expect(q('.karte .p')!.textContent).toBe('Was dazu? Mehrere sind möglich')
  })
})

describe('„Darf Forge das?“ über Vorschau, Schritten oder Bild', () => {
  const CALL = { id: 'p1', name: 'run_command', arguments: { command: 'npm test' } }
  async function wartet(): Promise<void> {
    await start('?mock=1&screen=chat')
    await lauf()
    await tut(() => fenster({ name: 'Vorschau', inhalt: 'Seite' }))
    await ereignis({ type: 'permission_request', runId: 'rx', call: CALL })
    expect(q('.ms')!.textContent).toBe('Darf Forge das?Öffnen')
  }
  it('bleibt stehen, auch nach einer anderen Meldung, und geht mit „Öffnen“', async () => {
    await wartet()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await act(async () => { vi.advanceTimersByTime(60_000) })
    expect(meldung()).toBe('Darf Forge das?')
    await act(async () => { melde('Kopiert') })
    expect(meldung()).toBe('Kopiert')
    await act(async () => { vi.advanceTimersByTime(3000) })
    expect(meldung()).toBe('Darf Forge das?')
    vi.useRealTimers()
    await tipp(q('.ms button'))
    expect([uiStand().seiten.length, meldung()]).toEqual([0, undefined])
    expect(q('.karte')).toBeTruthy()
  })
  it('geht weg, wenn die Erlaubnis am PC kam oder der Chat wieder frei liegt', async () => {
    await wartet()
    await tut(() => set({ permissions: [] }))
    expect(meldung()).toBeUndefined()
    await ereignis({ type: 'permission_request', runId: 'rx', call: { ...CALL, id: 'p2' } })
    expect(meldung()).toBe('Darf Forge das?')
    await tut(() => fensterZu())
    expect(meldung()).toBeUndefined()
    await tut(() => { fenster({ name: 'Schritte', inhalt: '' }); melde('Kopiert') })
    await tut(() => allesZu())
    expect(meldung()).toBe('Kopiert') // eine gewöhnliche Meldung läuft weiter nach ihrer Uhr ab
  })
  it('die Mitteilung nennt denselben Satz wie die Karte, kein Werkzeug', () => {
    const lauf = { runId: 'rx', sessionId: 's', title: 'x', status: 'running' as const, startedAt: 1, verifyGreen: false }
    const s = { ...initialState, runs: [lauf] }
    expect(reduceEvent(s, { type: 'permission_request', runId: 'rx', call: CALL }).effects.notify).toMatchObject({ title: 'Darf Forge das?', body: 'Führt npm test aus' })
    expect(verpasst(s, { runs: [lauf], permissions: [{ runId: 'rx', call: { id: 'e', name: 'edit_file', arguments: { path: 'src/zeit.ts' } } }] })[0]).toMatchObject({ title: 'Darf Forge das?', body: expect.not.stringMatching(/edit_file|`/) as string })
  })
})

describe('Meldungen', () => {
  it('stehen lang genug: mit Knopf 8 Sekunden, lange Texte länger, höchstens 20', () => {
    vi.useFakeTimers()
    const steht = (text: string, knopf?: string): number => { melde(text, knopf); let ms = 0; while (meldung() && ms < 60_000) { vi.advanceTimersByTime(100); ms += 100 } return ms }
    expect(steht('Archiviert')).toBe(2200)
    expect(steht('Archiviert', 'Rückgängig')).toBe(8000)
    expect(steht(STEER_TOO_LATE)).toBeGreaterThan(5000)
    expect(steht('x'.repeat(200))).toBe(11_800)
    expect(steht('x'.repeat(200), 'Ansehen')).toBe(11_800)
    expect(steht('x'.repeat(900))).toBe(20_000)
  })
  it('beim Mitgeben und Anhalten in den Worten der Knöpfe', async () => {
    await start('?mock=1&screen=chat')
    await lauf()
    antworte(CH.RUN_STEER, () => ({ ok: true, id: 'w1' }))
    await tut(() => steer('rx', 'Nimm Tabs'))
    expect(meldung()).toBe('Forge liest es beim nächsten Schritt. Für danach: Pfeil gedrückt halten.')
    antworte(CH.RUN_STEER_NOW, () => ({ ok: true }))
    await tut(() => steerNow('rx', 'w1'))
    expect(meldung()).toBe('Forge liest es jetzt.')
    antworte(CH.RUN_STEER_CANCEL, () => ({ ok: false }))
    await tut(() => steerCancel('rx', 'w1'))
    expect(meldung()).toContain('„Ändern und neu senden“') // so heißt der Punkt auch im Menü der Nachricht
    antworte(CH.RUN_ABORT, () => { throw new Error('weg') })
    await tut(() => abortRun())
    expect(meldung()).toBe('Anhalten kam am PC nicht an: weg')
    await schreib(q<HTMLTextAreaElement>('#feld'), 'noch etwas')
    expect(q('.chat .go')!.getAttribute('aria-label')).toBe('Gleich mitgeben')
    await ereignis({ type: 'done', runId: 'rx', status: 'aborted', finalMessage: '', verifyGreen: false })
    expect(meldung()).toBe('Angehalten')
  })
  it('Einlesen und Prüfen ebenso', async () => {
    await start('?mock=1&screen=chat')
    antworte(CH.RUN_PREWARM, () => ({ ok: true }))
    await tut(() => prewarm())
    expect(meldung()).toBe('Vorab eingelesen, die nächste Antwort beginnt schneller')
    antworte(CH.RUN_PREWARM, () => ({ ok: false, skipped: 'off' }))
    await tut(() => prewarm())
    expect(meldung()).toBe('Vorab einlesen ist am PC ausgeschaltet')
    antworte(CH.SESSION_SET_META, () => { throw new Error('weg') })
    await tut(() => setChatProfile('gruendlich'))
    expect(meldung()).toBe('Prüfen nicht gespeichert: weg')
  })
  it('neues App-Update: „Ansehen“ öffnet es, statt auf einen Knopf zu zeigen, den es nicht mehr gibt', async () => {
    await start()
    const alt = { current: { build: 41, sha: 'a' }, native: true, autoCheck: true, token: { set: false }, phase: 'idle', lastResult: 'aktuell' }
    await tut(() => applyUpdateStatus(alt as never))
    await tut(() => applyUpdateStatus({ ...alt, lastResult: 'neu', available: { build: 42, sha: 'b', date: '2026-10-15T08:30:00Z', file: 'a.apk', size: 1, changes: [], olderOmitted: false, releaseUrl: '' } } as never))
    expect(q('.ms')!.textContent).toBe('Update ist da: Build 42Ansehen')
    await tipp(q('.ms button'))
    await warte(50)
    expect(uiStand().seiten.at(-1)?.name).toBe('App-Update')
  })
  it('„Aus der Liste nehmen“ erschreckt nicht mit „gelöscht“', async () => {
    await start()
    antworte(CH.PROJECT_DELETE, () => ({ projects: [], deleted: 0, moved: 2 }))
    await tut(() => deleteProject('C:\\Projekte\\laden', 'move'))
    expect(meldung()).toBe('laden ist aus der Liste. 2 Chats stehen jetzt unter „Ohne Ordner“.')
    antworte(CH.PROJECT_DELETE, () => ({ projects: [], deleted: 0, moved: 0 }))
    await tut(() => deleteProject('C:\\Projekte\\laden', 'move'))
    expect(meldung()).toBe('laden ist aus der Liste.')
    antworte(CH.PROJECT_DELETE, () => { throw new Error('gesperrt') })
    await tut(() => deleteProject('C:\\Projekte\\laden', 'move'))
    expect(meldung()).toBe('Aus der Liste nehmen ging nicht: gesperrt')
  })
  it('ab dem neunten Foto sagt Forge, warum nichts passiert', async () => {
    await start()
    vi.stubGlobal('IntersectionObserver', class { observe(): void {} disconnect(): void {} })
    await tut(() => fotosFenster({ nimm: () => undefined, alle: () => undefined, platz: 1 }))
    await warte(50)
    await tipp(alle('.fg button')[0])
    expect(meldung()).toBeUndefined()
    await tipp(alle('.fg button')[1])
    expect(meldung()).toBe(`Höchstens ${MAX_MOBILE_IMAGES} Bilder auf einmal`)
    expect(alle('.fg [aria-pressed=true]')).toHaveLength(1)
    vi.unstubAllGlobals()
  })
})

describe('Chat löschen und umbenennen', () => {
  const s3 = (): ReturnType<typeof getState>['sessions'][number] | undefined => getState().sessions.find((x) => x.id === 's3')
  it('gelöscht heißt erst in den Papierkorb: „Rückgängig“ holt den Chat und den angefangenen Text zurück', async () => {
    await start()
    setDraft('s3', 'halb fertig')
    const rufe = antworte('', () => null)
    await tut(() => loeschen(s3()!))
    expect(rufe.map(([ch]) => ch)).toContain(CH.SESSION_TRASH)
    expect(rufe.map(([ch]) => ch)).not.toContain(CH.SESSION_DELETE)
    await warte(300)
    expect(s3()).toBeUndefined()
    expect(q('.ms')!.textContent).toBe('GelöschtRückgängig')
    await tipp(q('.ms button'))
    await warte(400)
    expect(s3()?.title).toBe('Kollisionen mit Kapseln')
    expect(draftOf('s3')).toBe('halb fertig')
  })
  it('kam „Rückgängig“ zu spät, bleibt vom gelöschten Chat auch kein angefangener Text liegen', async () => {
    await start()
    const s5 = (): ReturnType<typeof s3> => getState().sessions.find((x) => x.id === 's5') // kommt nicht zurück, darum nicht der Chat der anderen Fälle
    setDraft('s5', 'halb fertig')
    await tut(() => loeschen(s5()!))
    antworte(CH.SESSION_RESTORE, () => { throw new Error('Die Unterhaltung ist schon endgültig gelöscht – Rückgängig geht nicht mehr.') })
    await tipp(q('.ms button'))
    await warte(400)
    expect(meldung()).toContain('Zurückholen ging nicht')
    expect([s5(), draftOf('s5')]).toEqual([undefined, ''])
  })
  it('nach zehn Sekunden ist auch der angefangene Text weg', async () => {
    await start()
    setDraft('s3', 'halb fertig')
    antworte(CH.SESSION_TRASH, () => null)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await tut(() => loeschen(s3()!))
    await act(async () => { vi.advanceTimersByTime(9900) })
    expect(draftOf('s3')).toBe('halb fertig')
    await act(async () => { vi.advanceTimersByTime(200) })
    expect(draftOf('s3')).toBe('')
  })
  it('älterer PC ohne Papierkorb: löschen wie bisher; ein echter Fehler löscht nichts', async () => {
    await start()
    const rufe = antworte(CH.SESSION_TRASH, () => { throw new Error('Nicht erlaubt über Fernzugriff: session:trash') })
    const weg = { ...s3()!, id: 'gibt-es-nicht' }
    await tut(() => loeschen(weg))
    expect(rufe.map(([ch]) => ch)).toContain(CH.SESSION_DELETE)
    expect(q('.ms')!.textContent).toBe('Gelöscht')
    const rufe2 = antworte(CH.SESSION_TRASH, () => { throw new Error('Hier läuft noch ein Auftrag.') })
    await tut(() => loeschen(s3()!))
    expect(rufe2.map(([ch]) => ch)).not.toContain(CH.SESSION_DELETE)
    expect(s3()).toBeTruthy()
    expect(meldung()).toBe('Löschen ging nicht: Hier läuft noch ein Auftrag.')
  })
  it('gescheitertes Umbenennen stellt den alten Namen wieder her, in der Liste und im offenen Chat', async () => {
    await start('?mock=1&screen=chat&chat=s3')
    antworte(CH.SESSION_RENAME, () => { throw KEIN_PC })
    let los!: Promise<void>
    await act(async () => { los = umbenennen('s3', 'Mein neuer Name'); expect(s3()?.title).toBe('Mein neuer Name'); await los })
    expect(s3()).toMatchObject({ title: 'Kollisionen mit Kapseln' })
    expect(s3()?.titleManual).toBeFalsy()
    expect(getState().session?.title).toBe('Kollisionen mit Kapseln')
    expect(meldung()).toContain('Umbenennen ging nicht')
  })
})

describe('Getippter Text geht nicht verloren', () => {
  const FAELLE = [
    { name: 'Merken', kanal: CH.MEMORY_ADD, tab: 'mem' as const, punkt: 'Etwas merken', knopf: 'Merken', gut: { id: 'n1', title: 'x', body: '', tags: [], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 0 } },
    { name: 'Im Hintergrund starten', kanal: CH.BG_TASK_START, tab: 'bg' as const, punkt: 'Auftrag starten', knopf: 'Starten', gut: { id: 'b1' } }
  ]
  const auf = async (f: (typeof FAELLE)[number]): Promise<void> => {
    await tut(() => go(f.tab)); await tipp(alle(`[data-ebene=${f.tab}] [aria-label=Mehr]`).at(-1)); await tipp(mit('.pop button', f.punkt))
    await schreib(q<HTMLTextAreaElement>('.fe textarea'), 'Antworten kurz')
  }
  it.each(FAELLE)('$name: klappt es nicht, steht der Text noch im Fenster; klappt es, geht es zu', async (f) => {
    await start()
    let antwort!: (ok: boolean) => void
    antworte(f.kanal, () => new Promise((ok, nein) => { antwort = (gut) => (gut ? ok(f.gut) : nein(KEIN_PC)) }))
    await auf(f)
    await tipp(mit('.fe .pi', f.knopf))
    await warte(200)
    expect(q('.fe .pi')).toMatchObject({ textContent: 'Moment …', disabled: true })
    await tut(() => antwort(false)); await warte(20)
    expect(q<HTMLTextAreaElement>('.fe textarea')!.value).toBe('Antworten kurz')
    expect(meldung()).toContain('Keine Verbindung zum PC.')
    await tipp(mit('.fe .pi', f.knopf)); await warte(200)
    await tut(() => antwort(true)); await warte(20)
    expect(uiStand().seiten).toHaveLength(0)
  })
  it('wer das Fenster selbst schließt und ein anderes öffnet, behält das andere', async () => {
    await start()
    let antwort!: () => void
    antworte(CH.MEMORY_ADD, () => new Promise((ok) => { antwort = () => ok(FAELLE[0]!.gut) }))
    await auf(FAELLE[0]!)
    await tipp(mit('.fe .pi', 'Merken'))
    await tut(() => fensterZu())
    await warte(350)
    await tut(() => fenster({ name: 'Anderes', inhalt: 'x' }))
    await tut(() => antwort()); await warte(20)
    expect(uiStand().seiten.map((s) => s.name)).toEqual(['Anderes'])
  })
  it('ohne PC ist „Etwas merken“ gesperrt, wie „Auftrag starten“', async () => {
    await start()
    await tut(() => go('mem'))
    await steht({ art: 'nicht_erreichbar' })
    await tipp(alle('[data-ebene=mem] [aria-label=Mehr]').at(-1))
    expect((mit('.pop button', 'Etwas merken') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Ohne PC zeigt die App nichts Falsches', () => {
  it('„+“ auf der Startseite ist gesperrt wie Feld und Pfeil', async () => {
    await start()
    const zu = (): boolean[] => alle('form.nt button, form.nt input').map((e) => (e as HTMLButtonElement).disabled)
    expect(zu()).toEqual([false, false, false])
    await steht({ art: 'nicht_erreichbar' })
    expect(zu()).toEqual([true, true, true])
  })
  it('Hintergrund: abgeblendet und „Lief zuletzt“, der letzte bekannte Stand sieht nicht aus wie ein laufender', async () => {
    await start('?mock=1&screen=bg')
    const kopf = (): string => alle('[data-ebene=bg] .se')[0]!.textContent!
    expect([kopf(), !!q('[data-ebene=bg] .ohne')]).toEqual(['Läuft', false])
    await steht({ art: 'nicht_erreichbar' })
    expect(kopf()).toBe('Lief zuletzt')
    expect(q('[data-ebene=bg] .ohne')!.textContent).toContain('Fertig')
  })
  it('Einstellungen: noch nie verbunden heißt keine Werte, statt „Mittel“ und „aus“', async () => {
    await start('?mock=1&screen=pair', 300)
    await tut(() => go('set'))
    const wert = (t: string): string | null | undefined => mit('[data-ebene=set] .kg button', t)?.querySelector('.v')?.textContent
    expect([wert('Aufwand'), wert('Modell-Server'), alle('[data-ebene=set] .kg')[1]!.querySelector('.v')!.textContent]).toEqual(['', '', ''])
    expect(mit('[data-ebene=set] .se', 'Modell')!.textContent).toBe('Modellsobald dein PC da ist')
  })
  it('verbunden stehen die echten Werte da, ohne den Zusatz', async () => {
    await start('?mock=1&screen=set')
    expect(mit('[data-ebene=set] .kg button', 'Aufwand')!.querySelector('.v')!.textContent).toBe('xhigh') // eingestellt ist high, dieses Qwen kennt es nicht und bekommt xhigh
    expect(mit('[data-ebene=set] .kg button', 'Modell-Server')!.querySelector('.v')!.textContent).toBe('läuft')
    expect(mit('[data-ebene=set] .se', 'Modell')!.textContent).toBe('Modell')
  })
})

describe('Einstellungen', () => {
  it('Modell-Server: Ausschalten braucht wie am PC einen zweiten Tipp', async () => {
    await start('?mock=1&screen=set')
    await tipp(mit('[data-ebene=set] .kg button', 'Modell-Server'))
    const rufe = antworte('', () => null)
    const aus = (): HTMLElement => q('.fe .acts .pi')!
    await tipp(aus())
    expect(rufe.map(([ch]) => ch)).not.toContain(CH.SERVER_STOP)
    expect(aus().textContent).toBe('Wirklich ausschalten?')
    expect(q('.fe .note')!.textContent).toBe('Ein laufender Auftrag bricht dann ab.')
    await tipp(aus()); await warte(200)
    expect(getState().serverStatus?.state).toBe('stopped')
    expect(aus().textContent).toBe('Einschalten')
    await tipp(aus()); await warte(200)
    expect(aus().textContent).toBe('Ausschalten') // fragt beim nächsten Mal wieder
  })
  it('verbietet Android die Mitteilungen, steht das da – und verschwindet nach der Rückkehr aus den Android-Einstellungen', async () => {
    android.darf = false
    await start('?mock=1&screen=set')
    expect(mit('.note', 'Android lässt Mitteilungen von Forge gerade nicht zu.')).toBeTruthy()
    android.darf = true
    await tut(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(mit('.note', 'Android lässt Mitteilungen')).toBeUndefined()
  })
})

describe('Aussehen, das nur stimmt, wenn die Regel stimmt (nachgemessen in Chrome bei 412 und 360 px)', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/styles/app.css'), 'utf8')
  it('Tastatur offen: nur das Feld „Neuer Chat“ rutscht, Felder in Fenstern bleiben über ihrem Knopf', () => {
    expect(css).toContain('.kb .nt:not(.fest){transform:translateY(72px)}')
    expect(css).not.toMatch(/\.kb \.nt\{/)
  })
  it('Knöpfe der Karte bleiben sichtbar, kleine Knöpfe treffen auf 44 px, der Stand eines Chats fällt nie weg', () => {
    expect(css).toMatch(/\.karte>\.frage:last-child>\.acts\{position:sticky;bottom:-13px/)
    // Unter der Knopfzeile schaut kein Text hervor, und was den Zeiger bekommt (Tab, Feld „Etwas anderes“), rollt nicht hinter sie
    expect(css).toMatch(/\.acts\{position:sticky[^}]*box-shadow:0 2px 0 var\(--line2\)\}/)
    expect(css).toMatch(/\.karte\{[^}]*scroll-padding-bottom:68px/)
    for (const [was, rand] of [['.ms button', '-12px -16px'], ['.wt button', '-3px 0'], ['.klb', '-5px'], ['.mehr', '-5px -4px']]) expect(css).toContain(`${was}::before{inset:${rand}}`)
    expect(css).toContain('.zst>.cut:last-child{flex:none')
  })
  it('Chatzeile: Ordner und Stand sind zwei Teile, „Nicht zugestellt“ ist einer', async () => {
    await start()
    const zeile = mit('.ch', 'Fehlende Stunde')!.querySelectorAll('small.zst .cut')
    expect([...zeile].map((e) => e.textContent)).toEqual(['wetter-app', '\u00a0· 49 Tests grün'])
  })
})
