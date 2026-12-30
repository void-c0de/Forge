// @vitest-environment happy-dom
// Handy, Welle 83: Hinweis im Eingabefeld, wichtigster Schritt beim Verbinden zuerst, Punkt an „Chats“, Liste ohne PC lesbar, und die
// Abschlusszeile steht auch dann am echten Ende, wenn Forge zwischendurch eine Nachricht gelesen hat. Nur erfundene Daten, der PC ist der Mock.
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
import { HARNESS_STEER_NOTE } from '../../src/core/types'
import { App } from '../src/App'
import '../src/lib/mock'
import { wartetWo } from '../src/lib/stand'
import { antworten, antwortZu, endeVon, stuecke, type Quelle } from '../src/lib/stuecke'
import { CH, type BgTaskInfo, type ChatMessage, type RunEvent, type RunSummary, type SessionRunRecord } from '../src/lib/types'
import { teilenFenster } from '../src/blatt/Einzelheiten'
import { HINWEIS, passend } from '../src/screens/Eingabe'
import { getClient, getState, go, openSession, resetForTests, set } from '../src/state/store'
import { uiVergessen } from '../src/state/ui'
import type { Verbindung } from '../src/state/verbindung'

// ---- Verlauf -----------------------------------------------------------------------------------------------------------------------
const ich = (content: string, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content, createdAt: 1, ...x })
/** So kommt eine Nachricht an, die Forge mitten im Auftrag gelesen hat: ohne Lauf-Nummer, dahinter der unsichtbare Hinweis ans Modell. */
const zwischen = (content: string): ChatMessage => ich(`${content}\n\n${HARNESS_STEER_NOTE}`)
const sagt = (content: string): ChatMessage => ({ role: 'assistant', content, createdAt: 2 })
const aendert = (id: string, path: string): ChatMessage[] => [
  { role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id, name: 'edit_file', arguments: { path } }] }, { role: 'tool', content: 'ok', toolCallId: id, toolName: 'edit_file', ok: true, createdAt: 3 }
]
const fertig = (x: Partial<SessionRunRecord> = {}): SessionRunRecord => ({ status: 'success', endedAt: 9, added: 5, removed: 1, ...x })
const bild = (q: Quelle): string[] => stuecke(q).map((s) => (s.art === 'ich' ? `ich: ${s.text}` : s.art === 'text' ? `text: ${s.text}` : s.art === 'ende' ? `ende: ${s.ende.zahl ?? ''} ${s.ende.text}` : s.art === 'gruppe' ? `gruppe: ${s.schritte.map((x) => x.satz).join(', ')}` : s.art))
const AUFTRAG = [ich('Baue die Exportseite um.', { runId: 'r', delivery: 'read' }), ...aendert('1', 'src/a.ts'), zwischen('Der Knopf bitte grün.'), ...aendert('2', 'src/b.ts'), sagt('Beides ist fertig.')]

describe('Nachricht mitten im Auftrag', () => {
  it('die Abschlusszeile steht einmal, am echten Ende, und zählt den ganzen Auftrag', () => {
    expect(bild({ messages: AUFTRAG, records: { r: fertig() } })).toEqual([
      'ich: Baue die Exportseite um.', 'gruppe: `src/a.ts` geändert', 'ich: Der Knopf bitte grün.', 'gruppe: `src/b.ts` geändert', 'text: Beides ist fertig.', 'ende: 2 Dateien geändert'
    ])
  })
  it('läuft er noch, steht nirgends eine Abschlusszeile', () => {
    expect(stuecke({ messages: AUFTRAG.slice(0, 4), laufId: 'r' }).map((s) => s.art)).toEqual(['ich', 'gruppe', 'ich'])
    expect(stuecke({ messages: AUFTRAG, laufId: 'r' }).map((s) => s.art)).toEqual(['ich', 'gruppe', 'ich', 'gruppe', 'text'])
  })
  it('„Erinnert“ steht nur am Anfang des Auftrags, die Tests zählen über die Nachricht hinweg', () => {
    const m = [AUFTRAG[0]!, { role: 'assistant' as const, content: '', createdAt: 2, toolCalls: [{ id: 'v', name: 'verify', arguments: {} }] }, { role: 'tool' as const, toolCallId: 'v', toolName: 'verify', ok: true, createdAt: 3, content: 'VERIFY GRÜN\nexit 0\nTests  49 passed (49)' }, zwischen('Danke, das reicht.'), sagt('Gern.')]
    const l = bild({ messages: m, records: { r: fertig({ applied: [{ id: 'm1', title: 'Kurz antworten' }] }) } })
    expect(l.filter((x) => x.includes('Erinnert'))).toHaveLength(1)
    expect(l.at(-1)).toBe('ende: 49 Tests grün')
  })
  it('der nächste Auftrag beginnt weiter neu: gerade abgeschickt, mit Nummer, nicht zugestellt', () => {
    for (const x of [{ delivery: 'sent' as const }, { runId: 'r2' }, { delivery: 'failed' as const }]) {
      const l = bild({ messages: [...AUFTRAG, ich('Und jetzt die Fußzeile.', x)], records: { r: fertig() } })
      expect(l.slice(-2), JSON.stringify(x)).toEqual(['ende: 2 Dateien geändert', 'ich: Und jetzt die Fußzeile.'])
    }
  })
  it('„update forge“ nach dem Ende gehört nicht mehr dazu, auch wenn der PC es ohne Nummer und ohne Zustellstatus speichert', () => {
    const m = [...AUFTRAG, ich('update forge', { createdAt: 20 }), { ...sagt('Update: Forge ist aktuell.'), createdAt: 21 }]
    expect(bild({ messages: m, records: { r: fertig() } }).slice(-4)).toEqual(['text: Beides ist fertig.', 'ende: 2 Dateien geändert', 'ich: update forge', 'text: Update: Forge ist aktuell.'])
    expect(antworten(stuecke({ messages: m, records: { r: fertig() } })).map((x) => x.text)).toEqual(['Update: Forge ist aktuell.', 'Beides ist fertig.'])
  })
  it('alte Chats ganz ohne Lauf-Nummern bleiben, wie sie waren', () => {
    const l = stuecke({ messages: [ich('Eins'), sagt('A'), ich('Zwei'), sagt('B')] })
    expect(l.map((s) => s.art)).toEqual(['ich', 'text', 'ich', 'text'])
    expect(l.some((s) => s.art === 'ich' && s.mitten)).toBe(false)
  })
  it('angehalten gleich nach der Nachricht: „Angehalten“ steht darunter, nicht darüber', () => {
    expect(bild({ messages: AUFTRAG.slice(0, 4), records: { r: fertig({ status: 'aborted' }) } }).slice(-2)).toEqual(['ich: Der Knopf bitte grün.', 'ende:  Angehalten'])
  })
  it('Bericht der unabhängigen Prüfung und „Antwort kopieren“ sehen denselben Auftrag', () => {
    const l = stuecke({ messages: [...AUFTRAG, ich('Danke', { runId: 'r2' }), sagt('Gern.')], records: { r: fertig() } })
    expect(endeVon(l, 'r')).toBe(l.find((s) => s.art === 'ende')!.key)
    expect(antwortZu(l, l.find((s) => s.art === 'gruppe')!.key)?.text).toBe('Beides ist fertig.')
    const m = stuecke({ messages: [AUFTRAG[0]!, sagt('Ich fange an.'), zwischen('Bitte grün.'), sagt('Fertig umgebaut.')] })
    expect(antworten(m).map((a) => a.text)).toEqual(['Fertig umgebaut.']) // eine Antwort je Auftrag, nicht zwei
  })
})

// ---- Wo Forge wartet ---------------------------------------------------------------------------------------------------------------
const laeuft = (runId: string, sessionId: string): RunSummary => ({ runId, sessionId, title: 'x', status: 'running', startedAt: 1, verifyGreen: false })
const hinten = (id: string, x: Partial<BgTaskInfo> = {}): BgTaskInfo => ({ id, kind: 'auftrag', sessionId: 's9', cwd: '', prompt: 'x', title: 'x', status: 'running', startedAt: 1, step: '', sandboxed: false, ...x })
const frage = (runId: string) => ({ runId, askId: 'a', questions: [{ header: 'Ort', question: 'Wohin?', multiSelect: false, options: [{ label: 'Datei', description: '' }, { label: 'Datenbank', description: '' }] }] })
const erlaubnis = (runId: string) => ({ runId, call: { id: 'c', name: 'run_command', arguments: { command: 'npm test' } } })

describe('wo Forge auf dich wartet', () => {
  const o = { runs: [laeuft('r1', 's1'), laeuft('r2', 's2'), laeuft('b1', 's9')], permissions: [], asks: [], hintergrund: [hinten('b1')] }
  it('Frage und Erlaubnis zählen, arbeiten allein nicht', () => {
    expect(wartetWo(o)).toEqual({ chats: false, hintergrund: false })
    expect(wartetWo({ ...o, asks: [frage('r1')] })).toEqual({ chats: true, hintergrund: false })
    expect(wartetWo({ ...o, permissions: [erlaubnis('r1')] })).toEqual({ chats: true, hintergrund: false })
    expect(wartetWo({ ...o, runs: [{ ...laeuft('r1', 's1'), status: 'aborted' }], asks: [frage('r1')] }).chats).toBe(false) // vorbei: Auch die Liste sagt es dann nicht mehr
  })
  it('ein Auftrag im Hintergrund zählt nur dort, auch wenn die Liste es noch nicht weiß', () => {
    expect(wartetWo({ ...o, asks: [frage('b1')] })).toEqual({ chats: false, hintergrund: true })
    expect(wartetWo({ ...o, hintergrund: [hinten('b1', { waiting: 'frage' })] })).toEqual({ chats: false, hintergrund: true })
    expect(wartetWo({ ...o, asks: [frage('b1')], permissions: [erlaubnis('r2')] })).toEqual({ chats: true, hintergrund: true })
  })
  it('der Chat, den man vor sich hat, zählt nicht, ein anderer schon', () => {
    expect(wartetWo({ ...o, asks: [frage('r1')] }, 's1').chats).toBe(false)
    expect(wartetWo({ ...o, asks: [frage('r1')], permissions: [erlaubnis('r2')] }, 's1').chats).toBe(true)
  })
})

// ---- Lesbarkeit ohne PC ------------------------------------------------------------------------------------------------------------
const lies = (f: string): string => readFileSync(join(import.meta.dirname, '../src/styles', f), 'utf8')
describe('Liste ohne PC', () => {
  const [dunkel, hell] = lies('tokens.css').split("[data-theme='light']")
  const wert = (block: string, n: string): string => new RegExp(`--${n}: (#[0-9a-f]{6})`).exec(block)![1]!
  const hellig = (h: string): number => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0)
  const kontrast = (a: string, b: string): number => { const [x, y] = [hellig(a), hellig(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }
  it('zweite Zeile mindestens 4,5 zu 1, auf der Fläche (Chats) und auf der Karte (Hintergrund), hell und dunkel', () => {
    for (const [name, b] of [['dunkel', dunkel!], ['hell', hell!]] as const) for (const grund of ['bg', 'card']) {
      expect(kontrast(wert(b, 'blass'), wert(b, grund)), `${name}, ${grund}`).toBeGreaterThanOrEqual(4.5)
      // und trotzdem leiser als sonst: Titel wie sonst die zweite Zeile, diese noch eine Stufe darunter
      expect(kontrast(wert(b, 'blass'), wert(b, grund))).toBeLessThan(kontrast(wert(b, 'ink2'), wert(b, grund)))
    }
  })
  it('die Texte sind nicht durchsichtig, nur Punkt, Pfeil und Balken', () => {
    const css = lies('app.css')
    expect(css).toContain('.ohne{color:var(--ink2)}.ohne small{color:var(--blass)}')
    expect([...css.matchAll(/([^{}]*\.ohne[^{}]*)\{[^}]*opacity/g)].map((m) => m[1]!.split('}').at(-1)!.trim())).toEqual(['.ohne :is(.dt,.cv,.bar)'])
  })
})

describe('Angehefteter Chat', () => {
  it('ein langer Titel lässt der Nadel ihren Platz (sonst stehen statt des Titels nur drei Punkte da)', () => {
    const css = lies('app.css'), nadel = /\.ch \.t \.i\{[^}]*width:(\d+)px;[^}]*margin-right:(\d+)px/.exec(css)!
    expect(css).toContain(`.ch .i+.title-text{max-width:calc(100% - ${Number(nadel[1]) + Number(nadel[2])}px)}`)
  })
})

// ---- Oberflaeche -------------------------------------------------------------------------------------------------------------------
let root: Root | undefined
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const tut = (f: () => unknown, ms = 0): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const ereignis = (e: RunEvent): Promise<void> => tut(() => (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, e), 20)
async function start(suche: string): Promise<void> {
  history.replaceState(null, '', suche)
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root!.render(<App />) })
  await tut(() => undefined, 1500)
}
beforeEach(() => {
  localStorage.clear(); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
})
afterEach(async () => { await act(async () => { root?.unmount() }); root = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Text im Eingabefeld', () => {
  it('nimmt den ersten Satz, der ganz hineinpasst, sonst den kürzesten', () => {
    expect(HINWEIS[0]).toBe('Hinweis an den laufenden Auftrag') // wie am PC (Composer.tsx)
    expect(readFileSync(join(import.meta.dirname, '../../src/renderer/src/components/Composer.tsx'), 'utf8')).toContain(`'${HINWEIS[0]}'`)
    expect([passend([264, 182, 60], 292), passend([343, 237, 78], 292), passend([343, 237, 78], 200), passend([343, 237, 78], 40)]).toEqual([0, 1, 2, 2])
  })
  it('während Forge arbeitet steht der Hinweis da, bei zu wenig Platz der kürzere; danach wieder „Auftrag oder Frage“', async () => {
    let gross = 1
    const messer = new Set<() => void>()
    vi.stubGlobal('ResizeObserver', class { constructor(private f: () => void) { messer.add(f) } observe(): void {} unobserve(): void {} disconnect(): void { messer.delete(this.f) } })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(312)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return { width: this.parentElement?.className === 'mass' ? this.textContent!.length * 8.25 * gross : 0, height: 0, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => '' } as DOMRect })
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ paddingLeft: '10px', paddingRight: '10px', getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration)
    await start('?mock=1&screen=chat')
    const feld = (): string => q<HTMLTextAreaElement>('#feld')!.placeholder
    await tut(() => set({ activeRunId: null }))
    expect(feld()).toBe('Auftrag oder Frage')
    await tut(() => set((s) => ({ activeRunId: 'r1', runs: [laeuft('r1', s.session!.id)] })))
    expect(feld()).toBe('Hinweis an den laufenden Auftrag')
    expect(q('.mass')!.getAttribute('aria-hidden')).toBe('true')
    gross = 1.3 // Schrift waehrenddessen auf „Sehr groß“
    await tut(() => messer.forEach((f) => f()))
    expect(feld()).toBe('Hinweis an den Auftrag')
    await tut(() => set({ activeRunId: null }))
    expect(feld()).toBe('Auftrag oder Frage')
    expect(q('.mass')).toBeNull()
  })
})

describe('Teilen', () => {
  const zeilen = async (messages: ChatMessage[]): Promise<string[]> => {
    await tut(() => set((s) => ({ activeRunId: null, session: { ...s.session!, messages, runRecords: { r: fertig() } } })))
    await tut(() => teilenFenster(getState().session!), 50)
    return alle('.fe .kg button').map((b) => b.textContent!)
  }
  it('„Frühere Antwort kopieren“ gibt es nur, wenn wirklich mehr als eine zur Wahl steht', async () => {
    await start('?mock=1&screen=chat')
    expect((await zeilen(AUFTRAG)).join()).not.toContain('Frühere Antwort') // ein Auftrag, zwei eigene Nachrichten, eine Antwort
    expect((await zeilen([...AUFTRAG, ich('update forge', { createdAt: 20 }), { ...sagt('Update: Forge ist aktuell.'), createdAt: 21 }])).join()).toContain('Frühere Antwort')
  })
})

describe('Erste Verbindung', () => {
  const steht = (v: Partial<Verbindung>): Promise<void> => tut(() => set((s) => ({ verbindung: { ...s.verbindung, art: 'nie_gekoppelt', pc: '', pcId: '', zuletzt: null, netz: null, gefunden: [], fehler: null, hinweis: null, ...v } })))
  const SATZ = 'Schalte am PC unter Einstellungen → System „Zugriff vom Handy“ ein. Beide müssen einmal im selben WLAN sein.'
  it('der wichtigste Schritt steht in jedem Zustand oben als eigener Absatz, und nur dort', async () => {
    await start('?mock=1&screen=pair')
    const FUND = [{ pcId: 'b'.repeat(32), name: 'LAPTOP', host: '127.0.0.1', port: 9 }]
    const ZUSTAENDE: [Partial<Verbindung>, string][] = [
      [{}, 'Sucht im Heimnetz'], [{ gefunden: FUND }, 'LAPTOP'], [{ netz: 'mobil' }, 'gerade nicht im WLAN'], [{ netz: 'keins' }, 'gerade nicht im WLAN'],
      [{ art: 'sucht', pc: 'WERKSTATT-PC' }, 'Verbindet mit WERKSTATT-PC'], [{ art: 'nicht_erreichbar', pc: 'WERKSTATT-PC' }, 'Ist der PC an und Forge geöffnet?'],
      [{ art: 'nicht_erreichbar', pc: 'WERKSTATT-PC', hinweis: 'firewall' }, 'Firewall'], [{ fehler: 'Am PC wurde nicht erlaubt.' }, 'Am PC wurde nicht erlaubt.']
    ]
    for (const [v, da] of ZUSTAENDE) {
      await steht(v)
      const sc = q('[data-ebene=sessions] .sc')!, t = sc.textContent!
      expect([...sc.querySelectorAll('.p p')].map((p) => p.textContent), da).toEqual(['Forge auf dem Handy arbeitet mit Forge auf deinem PC zusammen.', SATZ])
      expect(t, da).toContain(da)
      expect(t.indexOf(SATZ), da).toBeLessThan(t.indexOf(da))
      expect(t.match(/Zugriff vom Handy/g), da).toHaveLength(1)
      expect(t.match(/im selben WLAN/g), da).toHaveLength(1)
      expect(t, da).toMatch(/QR-Code scannenLink einfügen$/)
    }
  })
})

describe('Punkt in der unteren Leiste', () => {
  const leiste = (): string[] => alle('.tb button').map((b) => `${b.getAttribute('aria-label')}${b.querySelector('b') ? ' •' : ''}`)
  it('an „Chats“, solange dort einer wartet; weg im offenen Chat und nach der Antwort; der Hintergrund hat seinen eigenen', async () => {
    await start('?mock=1&screen=set')
    await tut(() => set({ hintergrund: [], runs: [laeuft('r1', 's1'), laeuft('b1', 's2')], asks: [], permissions: [] }))
    expect(leiste()).toEqual(['Chats', 'Hintergrund', 'Gedächtnis', 'Einstellungen'])
    await ereignis({ type: 'permission_request', ...erlaubnis('r1') })
    expect(leiste()[0]).toBe('Chats, dort wartet Forge auf dich •')
    await tut(() => { go('chat'); return openSession('s1') }, 300)
    await tut(() => set({ runs: [laeuft('r1', 's1')], hintergrund: [], permissions: [erlaubnis('r1')] }))
    expect(getState().session?.id).toBe('s1')
    expect(leiste()[0]).toBe('Chats') // die Karte steht ja schon da
    await tut(() => go('mem'))
    expect(leiste()[0]).toBe('Chats, dort wartet Forge auf dich •') // geladen, aber nicht mehr zu sehen
    await tut(() => set({ permissions: [], hintergrund: [hinten('b1')] }))
    expect(leiste().slice(0, 2)).toEqual(['Chats', 'Hintergrund, dort läuft etwas •'])
    await tut(() => set({ hintergrund: [hinten('b1', { waiting: 'erlaubnis' })] }))
    expect(leiste().slice(0, 2)).toEqual(['Chats', 'Hintergrund, dort wartet Forge auf dich •'])
  })
})
