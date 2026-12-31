// Welle 91: Zwischenstand als Mitteilung (main/notify.ts) gegen ein nachgebautes Electron - leise, je Chat nur eine, im Takt,
// weg bei „fertig“, „wartet auf dich“ und wenn Forge nach vorn kommt. Nur erfundene Texte.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

class Fenster {
  vorn = false; getan: string[] = []
  webContents = { send: (k: string, p: unknown) => { this.getan.push(`${k} ${JSON.stringify(p)}`) }, id: 1 }
  isDestroyed(): boolean { return false }
  isFocused(): boolean { return this.vorn }
  isMinimized(): boolean { return false }
  show(): void { this.getan.push('show') }
  focus(): void { this.getan.push('focus') }
  flashFrame(an: boolean): void { this.getan.push(`blink ${an}`) }
  once(): void { /* nicht gebraucht */ }
}
interface Note { o: { title: string; body: string; silent: boolean; id?: string; groupId?: string }; offen: boolean; klick: () => void }
const h = vi.hoisted(() => ({ fenster: [] as unknown[], notes: [] as Note[], entfernt: [] as string[], fokus: [] as ((e: unknown, w: unknown) => void)[], ende: [] as (() => void)[], ui: { notifications: true, doneSound: false } as Record<string, unknown> }))
vi.mock('electron', () => ({
  app: { getPath: () => '/gibt-es-nicht', on: (e: string, f: (e: unknown, w: unknown) => void) => { if (e === 'browser-window-focus') h.fokus.push(f); if (e === 'before-quit') h.ende.push(f as unknown as () => void) } },
  BrowserWindow: { getAllWindows: () => h.fenster, fromWebContents: () => null },
  ipcMain: { handle: () => undefined }, screen: {},
  Notification: class {
    static isSupported(): boolean { return true }
    static remove(id: string): void { h.entfernt.push(id) }
    private n: Note
    private zu: (() => void)[] = []
    constructor(o: Note['o']) { this.n = { o, offen: false, klick: () => undefined }; h.notes.push(this.n) }
    on(e: string, f: () => void): void { if (e === 'click') this.n.klick = f; if (e === 'close') this.zu.push(f) }
    show(): void { this.n.offen = true }
    close(): void { this.n.offen = false; this.zu.forEach((f) => f()) }
  }
}))
vi.mock('../src/main/settings', () => ({ loadSettings: () => ({ ui: h.ui }), dataDir: () => '/gibt-es-nicht', writeJsonAtomic: () => undefined }))
import { notifyRunEvent } from '../src/main/notify'
import { ZWISCHEN_ABSTAND_MS } from '../src/core/mitteilung'

let forge: Fenster
let chat = 0
let sid = ''
const offene = (): string[] => h.notes.filter((n) => n.offen).map((n) => n.o.body)
beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 })
  forge = new Fenster(); h.fenster = [forge]; h.notes.length = 0; h.entfernt.length = 0
  h.ui = { notifications: true, doneSound: false }
  sid = `chat-${++chat}` // jeder Test ein frischer Chat
})
afterEach(() => { vi.useRealTimers() })

describe('Zwischenstand am PC', () => {
  it('Titel = Chat, Text = Satz ohne Markdown; ohne Ton und ohne Blinken; der Klick öffnet genau diesen Chat', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich lege **Backend** und die statischen Dateien an.', sid)
    expect(h.notes).toHaveLength(1)
    expect(h.notes[0]!.o).toMatchObject({ title: 'Wetter-App', body: 'Ich lege Backend und die statischen Dateien an.', silent: true })
    expect(forge.getan).toEqual([]) // kein Blinken
    h.notes[0]!.klick()
    expect(forge.getan.slice(0, 2)).toEqual(['show', 'focus'])
    expect(forge.getan[2]).toContain(`"sessionId":"${sid}"`)
  })
  it('nichts, wenn Forge vorn ist, die Benachrichtigungen aus sind, der Schalter aus ist oder nur Code kam', () => {
    forge.vorn = true
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich lese die Datei mit den Einstellungen.', sid)
    forge.vorn = false; h.ui = { notifications: false }
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich lese die Datei mit den Einstellungen.', sid)
    h.ui = { notifications: true, notifyProgress: false }
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich lese die Datei mit den Einstellungen.', sid)
    h.ui = { notifications: true }
    notifyRunEvent('zwischen', 'Wetter-App', '```\nconst x = 1\n```', sid)
    notifyRunEvent('zwischen', 'Wetter-App', 'Ohne Chat geht nichts hinaus.')
    expect(h.notes).toHaveLength(0)
  })
  it('dicht hintereinander: höchstens eine je Abstand, dann zählt der neueste Satz und ersetzt den alten', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Erster Satz zum Anfang.', sid)
    vi.advanceTimersByTime(3_000)
    notifyRunEvent('zwischen', 'Wetter-App', 'Zweiter Satz geht unter.', sid)
    vi.advanceTimersByTime(3_000)
    notifyRunEvent('zwischen', 'Neuer Titel', 'Dritter Satz ist der neueste.', sid)
    expect(offene()).toEqual(['Erster Satz zum Anfang.'])
    expect(vi.getTimerCount()).toBe(1) // ein einmaliger Zeitgeber, kein dauernder
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS - 6_000)
    expect(offene()).toEqual(['Dritter Satz ist der neueste.']) // die alte ist zu
    expect(h.notes.map((n) => n.o.body)).toEqual(['Erster Satz zum Anfang.', 'Dritter Satz ist der neueste.'])
    expect(h.notes[1]!.o.title).toBe('Neuer Titel')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS)
    notifyRunEvent('zwischen', 'Neuer Titel', 'Vierter Satz kommt sofort.', sid)
    expect(offene()).toEqual(['Vierter Satz kommt sofort.'])
  })
  it('zwei Chats stören sich nicht: jeder hat seine eigene Mitteilung', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Kochbuch', 'Ich lese die Rezepte.', `${sid}-b`)
    expect(offene()).toEqual(['Ich baue die Übersicht.', 'Ich lese die Rezepte.'])
    notifyRunEvent('ruhe', '', '', sid)
    expect(offene()).toEqual(['Ich lese die Rezepte.'])
    notifyRunEvent('ruhe', '', '', `${sid}-b`)
  })
  it('„fertig“ und „wartet auf dich“ nehmen den Zwischenstand weg, auch einen, der noch auf seinen Takt wartet', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Wetter-App', 'Dieser Satz wartet noch.', sid)
    notifyRunEvent('permission', 'Forge wartet auf dich', 'Darf Forge diesen Befehl ausführen? · Wetter-App', sid)
    expect(offene()).toEqual(['Darf Forge diesen Befehl ausführen? · Wetter-App'])
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS * 2)
    expect(h.notes).toHaveLength(2) // der wartende Satz kam nie
    notifyRunEvent('zwischen', 'Wetter-App', 'Es geht weiter mit dem Test.', sid)
    notifyRunEvent('done', 'Fertig: Wetter-App', 'Die Übersicht steht.', sid)
    expect(offene()).toEqual(['Darf Forge diesen Befehl ausführen? · Wetter-App', 'Die Übersicht steht.'])
    expect(forge.getan.filter((x) => x === 'blink true')).toHaveLength(2) // nur die beiden echten Meldungen blinken
  })
  it('holt der Benutzer Forge nach vorn, verschwindet der Zwischenstand; ein fremdes Fenster zählt nicht', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Wetter-App', 'Dieser Satz wartet noch.', sid)
    expect(h.fokus.length).toBe(1) // einmal angemeldet
    h.fokus[0]!({}, new Fenster())
    expect(offene()).toEqual(['Ich baue die Übersicht.'])
    forge.vorn = true
    h.fokus[0]!({}, forge)
    expect(offene()).toEqual([])
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS * 2)
    expect(h.notes).toHaveLength(1)
  })
  it('wartet ein Satz und Forge ist beim Ablauf vorn, kommt er nicht mehr', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Wetter-App', 'Dieser Satz wartet noch.', sid)
    forge.vorn = true // ohne Fokus-Ereignis (z. B. per Tastatur gewechselt)
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS)
    expect(h.notes).toHaveLength(1)
    notifyRunEvent('ruhe', '', '', sid)
  })
  it('Gegenprobe: mitten im Lauf ausgeschaltet - der stehende Zwischenstand und ein wartender Satz gehen mit', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Wetter-App', 'Dieser Satz wartet noch.', sid)
    h.ui = { notifications: true, notifyProgress: false }
    notifyRunEvent('zwischen', 'Wetter-App', 'Noch ein Satz nach dem Ausschalten.', sid)
    expect(offene()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    h.ui = { notifications: true } // wieder an: der naechste Satz kommt sofort
    notifyRunEvent('zwischen', 'Wetter-App', 'Jetzt geht es wieder los.', sid)
    expect(offene()).toEqual(['Jetzt geht es wieder los.'])
    notifyRunEvent('ruhe', '', '', sid)
  })
  it('Gegenprobe: ausgeschaltet, während ein Satz wartet und keiner mehr folgt - er kommt nicht', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Wetter-App', 'Dieser Satz wartet noch.', sid)
    h.ui = { notifications: false }
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS * 2)
    expect(h.notes).toHaveLength(1)
    notifyRunEvent('ruhe', '', '', sid)
  })
  it('Gegenprobe: Fenster zu statt nur hinten - nichts Neues, und „fertig“ räumt den alten Zwischenstand trotzdem weg', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    h.fenster = [] // alle Forge-Fenster geschlossen, der Lauf geht weiter
    vi.advanceTimersByTime(ZWISCHEN_ABSTAND_MS)
    notifyRunEvent('zwischen', 'Wetter-App', 'Das sieht niemand mehr an.', sid)
    expect(h.notes).toHaveLength(1)
    notifyRunEvent('done', 'Fertig: Wetter-App', 'Die Übersicht steht.', sid)
    expect(offene()).toEqual([]) // wie bisher: ohne Fenster keine Meldung, aber auch kein liegengebliebener Stand
  })
  it('Gegenprobe: wird Forge beendet, bleibt kein Zwischenstand liegen und kein Zeitgeber offen', () => {
    notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)
    notifyRunEvent('zwischen', 'Kochbuch', 'Ich lese die Rezepte.', `${sid}-b`)
    notifyRunEvent('zwischen', 'Kochbuch', 'Dieser Satz wartet noch.', `${sid}-b`)
    expect(h.ende.length).toBe(1)
    h.ende[0]!()
    expect(offene()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
  it('eine kaputte Mitteilung stört nie: kein Fehler nach außen', () => {
    h.fenster = [{ isDestroyed: () => false, isFocused: () => { throw new Error('kaputt') } }]
    expect(() => notifyRunEvent('zwischen', 'Wetter-App', 'Ich baue die Übersicht.', sid)).not.toThrow()
    expect(() => notifyRunEvent('ruhe', '', '', sid)).not.toThrow()
  })
})
