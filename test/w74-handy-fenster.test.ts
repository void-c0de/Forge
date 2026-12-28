// Neben Forge laeuft ein Fenster, das nie zu sehen ist (die Webseite fuers Handy, main/forge-fenster.ts). Meldungen, „noch einmal gestartet“ und
// Nachrichten aus Forge gehen nie dorthin, auch wenn Electron es als erstes nennt; mit dem letzten Forge-Fenster geht es zu. Ohne Electron.
import { beforeEach, describe, expect, it, vi } from 'vitest'

class Fenster {
  weg = false; vorn = false; getan: string[] = []; post: string[] = []
  gesperrt: string[] = []
  webContents = { send: (k: string) => { this.post.push(k) }, id: 1, setWebRTCIPHandlingPolicy: (r: string) => { this.gesperrt.push(r) } }
  constructor(public name: string) {}
  isDestroyed(): boolean { return this.weg }
  isFocused(): boolean { return this.vorn }
  isMinimized(): boolean { return false }
  isVisible(): boolean { return true }
  show(): void { if (this.weg) throw new Error('weg'); this.getan.push('show') }
  focus(): void { this.getan.push('focus') }
  flashFrame(an: boolean): void { this.getan.push(`blink ${an}`) }
  once(): void { /* nicht gebraucht */ }
  destroy(): void { this.weg = true }
}
const h = vi.hoisted(() => ({ fenster: [] as unknown[], klick: [] as (() => void)[], an: true }))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/forge-gibt-es-nicht', on: () => undefined, isPackaged: true },
  BrowserWindow: { getAllWindows: () => h.fenster, fromWebContents: () => null },
  ipcMain: { handle: () => undefined }, screen: {}, Menu: {}, Tray: class {}, nativeImage: {}, powerMonitor: { on: () => undefined }, dialog: {}, shell: {}, nativeTheme: { on: () => undefined }, session: {},
  Notification: class { static isSupported(): boolean { return true } on(e: string, f: () => void): void { if (e === 'click') h.klick.push(f) } show(): void { /* nur mitzaehlen */ } }
}))
vi.mock('../src/main/settings', async (alt) => ({ ...(await alt<object>()), loadSettings: () => ({ ui: { notifications: h.an, doneSound: false } }) }))
import { showWindow } from '../src/main/background-wire'
import { alsNebenfenster, forgeFenster, raeumeNebenfenster } from '../src/main/forge-fenster'
import { notifyKopplung, notifyRunEvent } from '../src/main/notify'

let forge: Fenster, seite: Fenster
beforeEach(() => { forge = new Fenster('Forge'); seite = new Fenster('Seite'); h.fenster = [seite, forge]; h.klick = []; h.an = true; alsNebenfenster(seite as never) })

describe('unsichtbare Fenster neben Forge', () => {
  it('jedes unsichtbare Fenster bekommt gleich die Sperre gegen Verbindungen am Proxy vorbei, Forge selbst nicht', () => {
    const f = new Fenster('Prüfung')
    expect(alsNebenfenster(f as never)).toBe(f)
    expect(f.gesperrt).toEqual(['disable_non_proxied_udp'])
    expect(forge.gesperrt).toEqual([])
  })
  it('Meldung „fertig“: Forge blinkt, nicht die Seite; der Klick holt Forge nach vorn, auch wenn die Seite inzwischen zu ist', () => {
    notifyRunEvent('done', 'Fertig', 'x')
    expect(forge.getan).toEqual(['blink true'])
    seite.weg = true; h.fenster = [forge]
    h.klick[0]!()
    expect(forge.getan).toEqual(['blink true', 'show', 'focus'])
    expect(seite.getan).toEqual([])
  })
  it('Klick auf eine alte Meldung: das Fenster von jetzt zählt, nicht das von damals', () => {
    notifyKopplung('Handy', 'x')
    const neu = new Fenster('Forge neu')
    forge.weg = true; h.fenster = [seite, neu]
    h.klick[0]!()
    expect(neu.getan).toEqual(['show', 'focus'])
  })
  it('Forge noch einmal gestartet: nie erscheint die nackte Webseite', () => {
    showWindow()
    expect([forge.getan, seite.getan]).toEqual([['show', 'focus'], []])
    h.fenster = [seite]
    showWindow()
    expect(seite.getan).toEqual([])
  })
  it('letztes Forge-Fenster zu: die unsichtbaren gehen mit; ist noch eins offen, bleiben sie', () => {
    const zweites = new Fenster('Forge 2')
    h.fenster = [seite, forge, zweites]
    raeumeNebenfenster(forge as never)
    expect(seite.weg).toBe(false)
    zweites.weg = true
    raeumeNebenfenster(forge as never)
    expect(seite.weg).toBe(true)
    expect(forgeFenster().map((w) => (w as unknown as Fenster).name)).toEqual(['Forge'])
  })
})
