// Bedienbare Webseite des Projekts fuers Handy (docs/design/DESIGN.md, „Handy-App“, Blatt-Knopf; Vertrag: core/handy-seite.ts).
// Die Seite laeuft hier in einem Fenster, das nie zu sehen ist, in der abgeschotteten Sitzung mit denselben Sperren wie die Vorschau am PC
// (preview-guard.ts): nur Adressen auf diesem PC und Dateien des Projektordners, keine Rechte, keine Downloads, keine neuen Fenster. Bedient
// wird sie mit sendInputEvent, das Chromium als Beruehrung weitergibt (wie an einem echten Handy: Rollen mit Schwung, Karussells, Schieber).
// Bilder liefert Chromium fertig verpackt neben dem Hauptprozess, mit dem Rollstand genau zu diesem Bild. Alles nur, solange das Handy fragt:
// ohne Frage ruhen die Bilder nach 2 Sekunden, nach 12 ist das Fenster zu. Aufrufbar ist das nur ueber den Fernzugriff (main/remote.ts).
import { BrowserWindow, type Session } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { SEITE_BILD_FLINK_MS, SEITE_BILD_MS, SEITE_KOPIE_MAX, SEITE_LEINE_MS, SEITE_TATEN_MAX, SEITE_TEXT_MAX, SEITE_WARTE_MS, type SeitenFeld, type SeitenFrage, type SeitenStand, type SeitenTat } from '../core/handy-seite'
import { seiteDarf } from './eigene-dienste'
import { alsNebenfenster } from './forge-fenster'
import { Haenger } from './preview-haenger'
import type { SeitenServer } from './preview-seiten'
import { AN, FINDE, GEHOERT, HORCHE, LOS, SCHAU, WAEHLE, SCHREIBE, SETZE, WEITER, ZEIGE } from './handy-seite-skript'

const zahl = z.number().finite().min(-20_000).max(20_000)
const breite = z.number().int().min(240).max(900)
const hoehe = z.number().int().min(160).max(2_000)
const feldNr = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional()
export const AufSchema = z.object({ sessionId: z.string().min(1).max(200), breite, hoehe, dichte: z.number().finite().min(1).max(4), dunkel: z.boolean().optional(), adresse: z.string().max(2_000).optional() })
const Tat: z.ZodType<SeitenTat> = z.discriminatedUnion('a', [
  z.object({ a: z.literal('ab'), x: zahl, y: zahl }), z.object({ a: z.literal('zug'), x: zahl, y: zahl }), z.object({ a: z.literal('auf'), x: zahl, y: zahl }),
  z.object({ a: z.literal('text'), wert: z.string().max(SEITE_TEXT_MAX), nr: feldNr, vor: z.string().max(SEITE_TEXT_MAX).optional() }), z.object({ a: z.literal('taste'), taste: z.enum(['Enter', 'Tab', 'Backspace']) }),
  z.object({ a: z.literal('wahl'), i: z.array(z.number().int().min(0).max(5_000)).max(500), nr: feldNr }), z.object({ a: z.literal('fertig') }),
  z.object({ a: z.literal('antwort'), ok: z.boolean(), text: z.string().max(2_000).optional() }), z.object({ a: z.literal('dateien'), pfade: z.array(z.string().min(1).max(1_000)).max(10) }),
  z.object({ a: z.literal('zurueck') }), z.object({ a: z.literal('neu') }), z.object({ a: z.literal('gehe'), adresse: z.string().min(1).max(2_000) }), z.object({ a: z.literal('groesse'), breite, hoehe }),
  z.object({ a: z.literal('zeige'), sel: z.string().min(1).max(600) })
])
export const TunSchema = z.object({ id: z.string().max(40), nr: z.number().int().min(0), taten: z.array(Tat).min(1).max(SEITE_TATEN_MAX) })
export const BildSchema = z.object({ id: z.string().max(40), nach: z.number().int().min(-1) })

/** Damit auch eingebettete Seiten am PC kein Fenster oeffnen (preload/seite-handy.ts); Node bekommt keine davon. */
export const skript = (bedienbar = false): Electron.WebPreferences => ({ preload: join(import.meta.dirname, '../preload/seite-handy.cjs'), nodeIntegrationInSubFrames: true, ...(bedienbar ? { additionalArguments: ['--forge-bedienbar'] } : {}) })

/** Hoechstens so viele Taten je Sekunde nimmt eine Seite an (ein Finger schafft rund 120). */
export const TATEN_JE_SEKUNDE = 400
const FENSTER_MAX = 2
const WELT = 1974 // eigene Welt: die Seite sieht und aendert unsere Skripte nicht
const PAUSE_MS = 2_000
const FLINK_MS = 900
const TAKT_FLINK = 20
const ZEICHEN_MAX = 40
const STUMM_MS = 2_500 // so lange nach einer Bedienung ohne Antwort gilt die Seite als haengend
const STUMM = 'Die Seite reagiert nicht.'
const TAKT_RUHE = 4 // Bilder je Sekunde, wenn sich die Seite von selbst bewegt
const FRAGE_MAX = 2_000 // laengere Fragen der Seite zeigt das Handy nicht
const EILIG_JE_SEKUNDE = 20 // Fragen, Felder und Hinweise gehen sofort hinaus - aber nicht, wenn die Seite damit um sich wirft
/** Titel, Adresse und Masse warten wie die Bilder: Eine Seite kann ihren Titel hundertmal je Sekunde aendern. */
const NEBENBEI = ['adresse', 'titel', 'zurueck', 'yMax', 'grund']
const HALTE_JE_SEKUNDE = 50 // so oft darf sich die Seite selbst mit „debugger“ anhalten, jedes Mal kostet am PC Rechenzeit

/** Anruf, E-Mail, Nachricht: das kann nur das Handy selbst oeffnen. */
const AM_HANDY = /^(tel|mailto|sms|smsto):/i

/** Nur Dateien neu laden, die eine offene Seite wirklich benutzt. */
class Waechter {
  private readonly ordner = new Map<string, FSWatcher>()
  private readonly dateien = new Set<string>()
  private uhr: ReturnType<typeof setTimeout> | undefined
  constructor(private readonly neu: () => void) {}
  dazu(abs: string): void {
    this.dateien.add(abs)
    const dir = dirname(abs)
    if (this.ordner.has(dir) || this.ordner.size >= 40) return
    try {
      const w = watch(dir, { persistent: false }, (_t, name) => {
        if (name && !this.dateien.has(join(dir, String(name)))) return
        this.bald(150)
      })
      w.on('error', () => { w.close(); this.ordner.delete(dir) })
      this.ordner.set(dir, w)
    } catch { /* Ordner gerade weg */ }
  }
  bald(ms: number): void { clearTimeout(this.uhr); this.uhr = setTimeout(this.neu, ms) }
  leeren(): void { clearTimeout(this.uhr); for (const w of this.ordner.values()) w.close(); this.ordner.clear(); this.dateien.clear() }
}

export interface SeiteUmfeld {
  sitzung: Session
  server: SeitenServer
  sessionId: string
  /** Projektordner: Adressen von Dateien stehen am Handy als Pfad darin */
  cwd: string
  breite: number
  hoehe: number
  dichte: number
  dunkel: boolean
  /** Adresse, die das Handy ansteuern darf -> was geladen wird; null = nicht erlaubt */
  ziel: (adresse: string) => string | null
  /** Nur Dateien, die das Handy selbst abgelegt hat */
  dateiOk: (pfad: string) => boolean
  beiEnde: () => void
}

export class HandySeite {
  readonly id = `h${randomBytes(8).toString('hex')}`
  readonly win: BrowserWindow
  private readonly waechter = new Waechter(() => this.neuLaden())
  private nr = 0
  private bildNr = 0
  private standNr = 0
  private nebenNr = 0
  private eilig = { t: 0, n: 0 }
  private halte = { t: 0, n: 0, aus: false }
  private kopie: { nr: number; text: string } | null = null
  private bild = ''
  private y = 0
  private zeit = 0
  private tat = 0
  private meta: Omit<SeitenStand, 'nr' | 'bild' | 'y' | 'tat' | 'kopie'> = { yMax: 0, adresse: '', titel: '', laedt: true, zurueck: false, feld: null, frage: null, hinweis: null }
  private ende = false
  private fehlerNr = 0
  // Fragen des Handys
  private weck: (() => void) | null = null
  private zuletzt = 0
  private leine: ReturnType<typeof setTimeout> | undefined
  private pausenUhr: ReturnType<typeof setTimeout> | undefined
  private laeuft = false
  private grob = false
  private flinkBis = 0
  private ruheUhr: ReturnType<typeof setTimeout> | undefined
  // Bedienung: alles streng nacheinander
  private kette: Promise<void> = Promise.resolve()
  private gang = 0 // „Neu laden“ faengt eine neue Kette an, was in der alten noch wartet, entfaellt
  private readonly haenger: Haenger // haengt die Seite, wird sie beendet und neu geholt - wie in der Vorschau am PC
  private wachUhr: ReturnType<typeof setTimeout> | undefined
  private beendet = false
  private endet: Promise<void> = Promise.resolve()
  private finger: { x: number; y: number; ziel: boolean; unten: boolean; gezogen: boolean } | null = null
  private frageZu: ((ok: boolean, text?: string) => void) | null = null
  private dateiKnoten = 0
  private eimer = { t: 0, n: 0 }
  private readonly schauUhren = new Set<ReturnType<typeof setTimeout>>()

  constructor(private readonly u: SeiteUmfeld) {
    this.win = alsNebenfenster(new BrowserWindow({
      show: false, width: u.breite, height: u.hoehe, useContentSize: true, skipTaskbar: true, focusable: false,
      webPreferences: { ...skript(true), session: u.sitzung, offscreen: { deviceScaleFactor: Math.min(3, u.dichte) }, contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, plugins: false, spellcheck: false, backgroundThrottling: false, navigateOnDragDrop: false }
    }))
    const wc = this.win.webContents
    this.haenger = new Haenger({
      frage: () => wc.mainFrame.executeJavaScript('0'),
      ruht: () => this.ende || !!this.meta.frage || wc.isCrashed(),
      beende: () => (this.endet = new Promise((ok) => {
        if (this.ende || wc.isCrashed()) { ok(); return }
        this.beendet = true
        const uhr = setTimeout(ok, 1_500)
        wc.once('render-process-gone', () => { clearTimeout(uhr); setTimeout(ok, 0) })
        wc.forcefullyCrashRenderer()
      })),
      lade: (url) => { if (this.ende) return; if (url === wc.getURL()) wc.reloadIgnoringCache(); else void wc.loadURL(url).catch(() => undefined) },
      melde: (stand) => {
        if (stand === 'ja') this.setze({ laedt: false, feld: null, fehler: STUMM })
        else if (stand === 'nein') { if (this.meta.fehler === STUMM) this.setze({ laedt: wc.isLoadingMainFrame(), fehler: undefined }); this.schau(60) }
        else this.setze(stand === 'geholt' ? { laedt: true, feld: null, fehler: undefined } : { laedt: false, feld: null, fehler: 'Die Seite schrieb ohne Ende Meldungen und wurde angehalten.' })
      }
    })
    this.win.once('closed', () => this.zu())
    wc.setAudioMuted(true)
    wc.removeAllListeners('-run-dialog') // Fragen der Seite beantwortet das Handy; am PC erscheint nie ein Fenster
    wc.stopPainting() // Bilder kommen verpackt aus Chromium (Page.screencastFrame), nicht als Rohbild durch den Hauptprozess
    wc.setFrameRate(TAKT_RUHE)
    wc.on('will-attach-webview', (e) => e.preventDefault())
    wc.on('will-prevent-unload', (e) => e.preventDefault())
    // Neues Fenster gibt es am Handy nicht: eigene Adressen oeffnen hier, fremde nennt die App
    wc.setWindowOpenHandler(({ url }) => { if (seiteDarf(url, true, u.server.kennt) && url !== 'about:blank') setTimeout(() => { if (!this.ende) void wc.loadURL(url).catch(() => undefined) }, 0); else this.draussen(url); return { action: 'deny' } })
    const pruefe = (d: { url: string; isMainFrame: boolean; preventDefault: () => void }): void => {
      if (seiteDarf(d.url, d.isMainFrame, u.server.kennt)) return
      d.preventDefault()
      if (d.isMainFrame || AM_HANDY.test(d.url)) this.draussen(d.url)
    }
    wc.on('will-frame-navigate', pruefe)
    wc.on('will-redirect', pruefe)
    wc.on('content-bounds-updated', (e) => e.preventDefault()) // die Seite bestimmt nicht, wie gross sie ist
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { this.y = 0; this.beendet = false; this.wachUhr = void clearTimeout(this.wachUhr); this.setze({ laedt: true, feld: null, stelle: undefined }); this.haenger.wechselt(d.url) } })
    wc.on('did-navigate-in-page', (_e, _u, haupt) => { if (haupt) this.ort() })
    wc.on('did-navigate', () => { this.haltenWieder(); this.haenger.da(); this.ort(); this.flink() })
    wc.ipc.on('seite-kopie', (_e, text: unknown) => this.kopiert(text)) // preload/seite-handy.ts
    wc.on('console-message', (e) => this.haenger.zeile(e.message.length))
    wc.on('page-title-updated', () => this.ort())
    wc.on('did-stop-loading', () => { if (this.beendet || wc.isLoadingMainFrame()) return; this.haenger.geladen(); this.setze({ laedt: false }); this.schau(60) })
    wc.on('did-fail-load', (_e, code, text, url, haupt) => { if (haupt && code !== -3 && !this.beendet) this.setze({ laedt: false, fehler: `„${this.kurz(url)}“ antwortet gerade nicht (${text || code}).` }) })
    wc.on('render-process-gone', () => { this.frageZu = null; this.setze({ frage: null, feld: null, ...(this.beendet ? {} : { laedt: false, fehler: 'Die Seite ist abgestürzt.' }) }) })
    wc.on('destroyed', () => this.zu())
    this.ziehLeine()
  }

  /** Einrichten und laden. */
  async start(url: string): Promise<void> {
    const wc = this.win.webContents
    await wc.loadURL('about:blank')
    if (this.ende) return
    wc.debugger.attach('1.3')
    wc.debugger.on('message', (_e, m, p) => this.vonChromium(m, p as Record<string, unknown>))
    for (const [m, p] of AN(this.u.dunkel)) await wc.debugger.sendCommand(m, p)
    wc.navigationHistory.clear()
    this.bilderAn()
    await wc.loadURL(url).catch(() => undefined) // der Grund steht schon in did-fail-load
    if (this.ende) return
    wc.navigationHistory.removeEntryAtIndex(0) // „Zurück“ fuehrt nie auf die leere Seite davor
    this.ort()
  }

  private befehl(m: string, p?: object): Promise<Record<string, unknown>> {
    if (this.ende || this.win.isDestroyed()) return Promise.reject(new Error('zu'))
    const wc = this.win.webContents
    return this.ende || wc.isDestroyed() || !wc.debugger.isAttached() ? Promise.reject(new Error('zu')) : (wc.debugger.sendCommand(m, p) as Promise<Record<string, unknown>>)
  }

  // ---- Bilder ----------------------------------------------------------------------------------------------------------------------------
  private bilderAn(): void {
    if (this.ende) return
    this.laeuft = true
    const p = this.grob ? { format: 'jpeg', quality: 55, maxWidth: Math.round(this.u.breite * 1.4), maxHeight: 9_999 } : { format: 'jpeg', quality: 82 }
    void this.befehl('Page.startScreencast', p).catch(() => undefined)
  }
  private bilderAus(): void { if (this.laeuft) { this.laeuft = false; void this.befehl('Page.stopScreencast').catch(() => undefined) } }
  /** Beim Wischen kleine, schnelle Bilder; steht die Seite, kommt gleich ein scharfes. */
  private stufe(grob: boolean): void {
    if (this.grob === grob) return
    this.grob = grob
    if (!this.laeuft) return
    this.bilderAus()
    this.bilderAn()
  }
  /** Bedienung oder Bewegung danach: eine Weile fluessig, dann wieder hoechstens vier Bilder je Sekunde. */
  private flink(ms = FLINK_MS): void {
    const jetzt = Date.now()
    if (this.flinkBis < jetzt && !this.ende) this.win.webContents.setFrameRate(TAKT_FLINK)
    this.flinkBis = Math.max(this.flinkBis, jetzt + ms)
    clearTimeout(this.ruheUhr)
    this.ruheUhr = setTimeout(() => {
      if (this.ende) return
      if (this.finger?.unten) { this.flink(); return }
      this.win.webContents.setFrameRate(TAKT_RUHE)
    }, this.flinkBis - jetzt + 5)
  }
  private scharfUhr: ReturnType<typeof setTimeout> | undefined
  private balds(): void { clearTimeout(this.scharfUhr); this.scharfUhr = setTimeout(() => { if (this.finger?.gezogen) { this.balds(); return } this.flink(300); this.stufe(false) }, 220) }

  private vonChromium(m: string, p: Record<string, unknown>): void {
    if (this.ende) return
    if (m === 'Page.screencastFrame') {
      void this.befehl('Page.screencastFrameAck', { sessionId: p['sessionId'] }).catch(() => undefined)
      const k = p['metadata'] as { scrollOffsetY?: number; timestamp?: number }
      const zeit = k.timestamp ?? 0
      if (zeit < this.zeit || typeof p['data'] !== 'string' || !this.meta.adresse) return // verspaetet eingetroffen bzw. noch die leere Seite
      this.zeit = zeit
      const y = Math.round((k.scrollOffsetY ?? 0) * 100) / 100
      if (y !== this.y && this.grob) { this.flink(400); this.balds() } // rollt noch aus
      this.y = y
      this.bild = p['data']
      this.bildNr = ++this.nr
      this.weck?.()
    } else if (m === 'Page.javascriptDialogOpening') {
      const typ = String(p['type'])
      if (typ === 'beforeunload') { void this.befehl('Page.handleJavaScriptDialog', { accept: true }).catch(() => undefined); return }
      this.frage({ art: typ === 'confirm' ? 'janein' : 'hinweis', text: String(p['message'] ?? '').slice(0, FRAGE_MAX) }, (ok) => void this.befehl('Page.handleJavaScriptDialog', { accept: ok }).catch(() => undefined))
    } else if (m === 'Page.javascriptDialogClosed') { this.frageZu = null; this.setze({ frage: null }) } else if (m === 'Page.fileChooserOpened') {
      this.dateiKnoten = Number(p['backendNodeId']) || 0
      if (this.dateiKnoten) this.frage({ art: 'datei', text: 'Die Seite möchte eine Datei', mehrere: p['mode'] === 'selectMultiple' }, () => undefined)
    } else if (m === 'Debugger.paused') void this.eingabe(p)
  }
  /** window.prompt gibt es in Electron nicht. Unser Ersatz haelt an seiner Haltestelle an, bis das Handy geantwortet hat (handy-seite-skript.ts). */
  private async eingabe(p: Record<string, unknown>): Promise<void> {
    const f = (p['callFrames'] as { functionName: string; callFrameId: string }[])[0]
    const weiter = (): void => void this.befehl('Debugger.resume').catch(() => undefined)
    if (f?.functionName !== 'forgeFrage') { // eine Haltestelle der Seite selbst
      const jetzt = Date.now()
      if (jetzt - this.halte.t > 1_000) Object.assign(this.halte, { t: jetzt, n: 0 })
      if (++this.halte.n <= HALTE_JE_SEKUNDE) { weiter(); return }
      if (this.halte.aus) return
      this.halte.aus = true
      void this.befehl('Debugger.disable').catch(() => undefined) // laesst die Seite auch weiterlaufen; prompt() liefert dann null
      this.hinweis('Die Seite hält sich mit „debugger“ ständig selbst an. Eingabefragen von ihr kommen hier deshalb nicht an.')
      return
    }
    const werte = async (expression: string): Promise<unknown> => ((await this.befehl('Debugger.evaluateOnCallFrame', { callFrameId: f.callFrameId, expression, returnByValue: true }))['result'] as { value?: unknown })?.value
    try {
      // Die Seite kann eine eigene Funktion so nennen: gekuerzt wird darum auch hier
      const [text, vorgabe] = JSON.parse(String(await werte(`JSON.stringify([String(t).slice(0, ${FRAGE_MAX}), String(v).slice(0, ${FRAGE_MAX})])`))) as string[]
      this.frage({ art: 'eingabe', text: String(text).slice(0, FRAGE_MAX), vorgabe: String(vorgabe).slice(0, FRAGE_MAX) }, (ok, antwort) => { this.frageZu = null; this.setze({ frage: null }); void werte(`antwort = ${ok ? JSON.stringify(antwort ?? '') : 'null'}`).catch(() => undefined).then(weiter) })
    } catch { weiter() }
  }
  private frage(f: SeitenFrage, zu: (ok: boolean, text?: string) => void): void { this.frageZu = zu; this.finger = null; this.setze({ frage: f }) }

  // ---- Stand -----------------------------------------------------------------------------------------------------------------------------
  private setze(p: Partial<typeof this.meta>): void {
    const neu = { ...this.meta, ...p }
    if (this.ende || JSON.stringify(neu) === JSON.stringify(this.meta)) return
    const alt = this.meta
    this.meta = neu
    this.neu((Object.keys(neu) as (keyof typeof neu)[]).every((k) => NEBENBEI.includes(k) || JSON.stringify(neu[k]) === JSON.stringify(alt[k])))
  }
  /** Es gibt etwas zu sagen: sofort, oder nebenbei mit dem naechsten Bild. */
  private neu(nebenbei: boolean): void {
    const jetzt = Date.now()
    if (jetzt - this.eilig.t > 1_000) this.eilig = { t: jetzt, n: 0 }
    if (nebenbei || ++this.eilig.n > EILIG_JE_SEKUNDE) this.nebenNr = ++this.nr; else this.standNr = ++this.nr
    this.weck?.()
  }
  /** Dateien des Projekts als Pfad darin, mit allem ab ? oder #: Nach einer Pause geht es genau dort weiter. */
  private kurz(url: string): string { const d = this.u.server.datei(url); return d ? relative(this.u.cwd, d).split(sep).join('/') + (/[?#].*$/s.exec(url)?.[0] ?? '') : url }
  private ort(): void {
    if (this.ende) return
    const wc = this.win.webContents
    const url = wc.getURL()
    if (!url || url === 'about:blank') return
    this.setze({ adresse: this.kurz(url).slice(0, 2_000), titel: wc.getTitle().slice(0, 200), zurueck: wc.navigationHistory.canGoBack(), ...(this.meta.fehler && !this.meta.laedt ? {} : { fehler: undefined }) })
  }
  private draussen(url: string): void {
    if (/^https?:/i.test(url)) this.hinweis('Diese Adresse liegt nicht auf deinem PC', url.slice(0, 2_000))
    else if (AM_HANDY.test(url)) this.hinweis(/^mailto:/i.test(url) ? 'Eine E-Mail schreiben' : /^tel:/i.test(url) ? 'Diese Nummer anrufen' : 'Eine Nachricht schreiben', url.slice(0, 2_000))
  }
  /** Die Seite wollte etwas in die Zwischenablage legen: dieses Handy bekommt den Text und kopiert auf Antippen. null = zu lang (preload/seite-handy.ts). */
  private kopiert(text: unknown): void {
    if (this.ende || text === '') return
    if (typeof text !== 'string' || text.length > SEITE_KOPIE_MAX) { this.hinweis('Die Seite möchte einen Text kopieren, der für den Weg ans Handy zu lang ist'); return }
    this.neu(false)
    this.kopie = { nr: this.nr, text }
  }
  /** Neue Seite: ihre Eingabefragen gehen wieder (siehe HALTE_JE_SEKUNDE). */
  private haltenWieder(): void { if (!this.halte.aus) return; this.halte = { t: 0, n: 0, aus: false }; void this.befehl('Debugger.enable', { maxScriptsCacheSize: 0 }).catch(() => undefined) }
  hinweis(text: string, url?: string): void { this.setze({ hinweis: { nr: ++this.fehlerNr, text, ...(url ? { url } : {}) } }) }

  /** In unserer eigenen Welt der Seite rechnen; haengt die Seite, geht es ohne Antwort weiter - und wird nachgesehen, ob sie noch lebt. */
  private async frag<T>(code: string, frist = 400): Promise<T | null> {
    if (this.ende || this.beendet || this.meta.frage) return null
    const antwort = this.win.webContents.executeJavaScriptInIsolatedWorld(WELT, [{ code }]) as Promise<T>
    return this.hoechstens(antwort, frist, () => this.wache(antwort))
  }
  private hoechstens<T>(p: Promise<T>, frist: number, beiZuLang?: () => void): Promise<T | null> {
    return new Promise((ok) => {
      const uhr = setTimeout(() => { beiZuLang?.(); ok(null) }, frist)
      p.then((x) => { clearTimeout(uhr); ok(x) }, () => { clearTimeout(uhr); ok(null) })
    })
  }
  private wache(antwort: Promise<unknown>): void {
    if (this.wachUhr || this.ende) return
    const uhr = (this.wachUhr = setTimeout(() => { this.wachUhr = undefined; if (!this.ende && !this.win.webContents.isLoadingMainFrame()) this.haenger.stumm() }, STUMM_MS))
    void antwort.catch(() => undefined).then(() => { if (this.wachUhr === uhr) this.wachUhr = void clearTimeout(uhr) })
  }
  /** Wo steht der Zeiger? Danach weiss das Handy, ob es die Tastatur zeigt. */
  private schau(nach: number): void {
    // In der Reihe mit den Taten: So steht fest, bis zu welcher Tat der Inhalt des Feldes stimmt
    const t = setTimeout(() => {
      this.schauUhren.delete(t)
      const g = this.gang
      this.kette = this.kette.then(async () => { const f = g === this.gang ? await this.frag<unknown>(SCHAU) : null; if (f !== null && g === this.gang) this.setze({ feld: feldAus(f, this.tat) }) })
    }, nach)
    this.schauUhren.add(t)
  }

  /** Antwort auf „gibt es nach diesem Stand etwas Neues?“ - sofort, wenn ja, sonst nach hoechstens 8 Sekunden. */
  async warte(nach: number): Promise<SeitenStand> {
    this.weck?.() // eine aeltere Frage desselben Handys antwortet jetzt
    clearTimeout(this.leine)
    clearTimeout(this.pausenUhr)
    if (!this.laeuft) this.bilderAn()
    const bis = Date.now() + SEITE_WARTE_MS
    const f0 = { abgeloest: false }
    for (;;) {
      const jetzt = Date.now()
      const luft = (jetzt < this.flinkBis ? SEITE_BILD_FLINK_MS : SEITE_BILD_MS) - (jetzt - this.zuletzt)
      const wartet = Math.max(this.bildNr, this.nebenNr) > nach
      if (this.ende || f0.abgeloest || jetzt >= bis || this.standNr > nach || (wartet && luft <= 0)) break
      await new Promise<void>((ok) => {
        const f = (): void => { clearTimeout(uhr); if (this.weck === f) this.weck = null; else f0.abgeloest = true; ok() }
        const uhr = setTimeout(() => { if (this.weck === f) this.weck = null; ok() }, Math.min(bis - jetzt, wartet ? Math.max(1, luft) : Infinity))
        this.weck = f
      })
    }
    if (!f0.abgeloest && !this.ende) { this.ziehLeine(); this.pausenUhr = setTimeout(() => this.bilderAus(), PAUSE_MS) }
    const mitBild = this.bildNr > nach && !!this.bild
    if (mitBild || this.nebenNr > nach) this.zuletzt = Date.now()
    const kopie = this.kopie && this.kopie.nr > nach ? this.kopie : null // nur einmal, dann liegt der Text am Handy
    return { nr: this.nr, ...this.meta, ...(this.ende ? { fehler: 'Die Seite ist zu.' } : {}), y: this.y, tat: this.tat, ...(kopie ? { kopie } : {}), ...(mitBild ? { bild: `data:image/jpeg;base64,${this.bild}` } : {}) }
  }
  private ziehLeine(): void { clearTimeout(this.leine); this.leine = setTimeout(() => this.zu(), SEITE_LEINE_MS) }

  // ---- Bedienung -------------------------------------------------------------------------------------------------------------------------
  tun(nr: number, taten: readonly SeitenTat[]): Promise<void> {
    const jetzt = Date.now()
    if (jetzt - this.eimer.t > 1_000) this.eimer = { t: jetzt, n: 0 }
    this.eimer.n += taten.length
    if (this.eimer.n > TATEN_JE_SEKUNDE) return Promise.reject(new Error('Zu viele Eingaben auf einmal.'))
    // Fragen halten die Seite an: ihre Antwort darf nicht hinter der angehaltenen Bedienung warten
    if (taten[0]!.a === 'antwort' || taten[0]!.a === 'dateien') return this.antworte(taten[0]!)
    // Neu laden wartet auf nichts: Haengt die Seite, kaeme es sonst nie an die Reihe
    if (taten.some((t) => t.a === 'neu')) { this.tat = nr + taten.length - 1; this.neuLaden(); return Promise.resolve() }
    const g = this.gang
    this.kette = this.kette.then(async () => { for (const [i, t] of taten.entries()) { if (this.ende || g !== this.gang) return; this.tat = nr + i; await this.eine(t).catch(() => undefined) } })
    return this.kette
  }
  private async antworte(t: SeitenTat): Promise<void> {
    if (t.a === 'antwort') {
      if (this.meta.frage?.art === 'datei') { this.dateiKnoten = 0; this.frageZu = null; this.setze({ frage: null }); return }
      this.frageZu?.(t.ok, t.text)
      this.flink()
    } else if (t.a === 'dateien' && this.dateiKnoten && this.meta.frage?.art === 'datei') {
      const k = this.dateiKnoten
      this.dateiKnoten = 0
      this.setze({ frage: null })
      if (!t.pfade.every(this.u.dateiOk)) throw new Error('Nur Dateien, die dieses Handy gerade geschickt hat.')
      this.flink()
      await this.befehl('DOM.setFileInputFiles', { files: t.pfade, backendNodeId: k })
    }
    this.schau(80)
  }
  private maus(type: 'mouseDown' | 'mouseMove' | 'mouseUp', x: number, y: number): void {
    this.win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) } as Electron.MouseInputEvent)
  }
  /** Fertig, wenn die Seite die Taste verarbeitet hat. */
  private async taste(k: string): Promise<void> {
    const wc = this.win.webContents
    await this.frag(HORCHE)
    wc.sendInputEvent({ type: 'keyDown', keyCode: k })
    if (k === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\u000d' })
    wc.sendInputEvent({ type: 'keyUp', keyCode: k })
    await this.frag(GEHOERT)
  }
  private async eine(t: SeitenTat): Promise<void> {
    const wc = this.win.webContents
    if (this.meta.frage || (this.haenger.haengt && t.a !== 'gehe' && t.a !== 'zurueck' && t.a !== 'groesse')) return // die Seite nimmt gerade nichts an
    const innen = (v: number, max: number): number => Math.max(0, Math.min(max - 1, v))
    switch (t.a) {
      case 'ab': {
        if (this.finger?.unten) this.maus('mouseUp', this.finger.x, this.finger.y)
        this.flink()
        const x = innen(t.x, this.u.breite), y = innen(t.y, this.u.hoehe)
        // Auswahllisten und Datumsfelder zeigen eigene Fenster, die es am Handy nicht gibt: die App nimmt dafuer ihre eigenen
        const da = await this.frag<[boolean, number, string]>(FINDE(x, y), 150)
        if (Array.isArray(da) && Number.isFinite(da[1])) this.setze({ yMax: Math.round(da[1]), ...(/^rgba?\([\d., ]{5,30}\)$/.test(String(da[2])) ? { grund: String(da[2]) } : {}) })
        const f: NonNullable<typeof this.finger> = { x, y, ziel: Array.isArray(da) && da[0] === true, unten: false, gezogen: false }
        this.finger = f
        if (!f.ziel) { this.maus('mouseDown', x, y); f.unten = true }
        return
      }
      case 'zug': {
        const f = this.finger
        if (!f) return
        const x = innen(t.x, this.u.breite), y = innen(t.y, this.u.hoehe)
        this.flink()
        if (!f.gezogen && Math.hypot(x - f.x, y - f.y) > 10) {
          f.gezogen = true
          this.stufe(true)
          if (f.ziel) { f.ziel = false; this.maus('mouseDown', f.x, f.y); f.unten = true }
        }
        if (f.unten) this.maus('mouseMove', x, y)
        return
      }
      case 'auf': {
        const f = this.finger
        this.finger = null
        if (!f) return
        this.flink()
        if (f.ziel) await this.frag(WAEHLE)
        else this.maus('mouseUp', innen(t.x, this.u.breite), innen(t.y, this.u.hoehe))
        if (f.gezogen) this.balds()
        this.schau(70)
        if (!f.gezogen) this.schau(420) // Seiten, die ihr Feld erst nach einem Aufklappen anwaehlen
        return
      }
      case 'text': {
        this.flink()
        const r = await this.frag<{ neu: string; weg: boolean; ganz?: boolean } | null>(SCHREIBE(t.wert, t.nr, t.vor), 3_000) // eine kurz beschaeftigte Seite verliert keinen Buchstaben
        if (!r) return
        if (!r.neu) { if (r.weg) await this.taste('Backspace') } else {
          // Zeichen fuer Zeichen: Bei einem Zifferncode springt die Seite nach jedem ins naechste Feld. Langes (Eingefuegtes) kommt am Stueck.
          const zeichen = r.ganz ? [r.neu] : [...r.neu]
          for (const [i, z] of (zeichen.length > ZEICHEN_MAX ? [r.neu] : zeichen).entries()) {
            if (i && !(await this.frag(WEITER, 3_000))) break
            await this.hoechstens(wc.insertText(z), 3_000)
            await this.frag(LOS)
          }
        }
        this.schau(60)
        return
      }
      case 'taste': this.flink(); await this.taste(t.taste); this.schau(90); this.schau(420); return
      case 'wahl': this.flink(); await this.frag(SETZE(t.i, t.nr)); this.schau(60); return
      case 'fertig': await this.frag('document.activeElement?.blur?.();for(const f of document.querySelectorAll("iframe"))try{f.contentDocument.activeElement.blur()}catch{}'); this.setze({ feld: null }); return
      case 'zurueck': {
        const h = wc.navigationHistory
        if (!h.canGoBack()) return
        this.haenger.wechselt(h.getEntryAtIndex(h.getActiveIndex() - 1).url) // schweigt die alte Seite, ginge es sonst nicht los
        h.goBack()
        return
      }
      case 'neu': return // schon in tun()
      case 'gehe': {
        const url = this.u.ziel(t.adresse)
        if (!url) { this.hinweis('Diese Seite gehört nicht zu diesem Chat'); return }
        this.setze({ fehler: undefined, laedt: true })
        this.haenger.wechselt(url)
        void wc.loadURL(url).catch(() => undefined)
        return
      }
      case 'zeige': {
        this.flink()
        const r = await this.frag<number[]>(ZEIGE(t.sel))
        if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) { this.hinweis('Die Stelle dieser Notiz ist auf der Seite gerade nicht zu sehen'); return }
        this.setze({ stelle: { nr: ++this.fehlerNr, x: Math.round(r[0]!), y: Math.round(r[1]!), b: Math.round(r[2]!), h: Math.round(r[3]!) } })
        return
      }
      case 'groesse':
        this.u.breite = t.breite
        this.u.hoehe = t.hoehe
        this.flink()
        this.win.setContentSize(t.breite, t.hoehe)
    }
  }
  neuLaden(): void {
    if (this.ende) return
    const wc = this.win.webContents
    this.gang++
    this.kette = Promise.resolve()
    this.finger = null
    if (this.meta.frage) { this.dateiKnoten = 0; this.frageZu?.(false); this.frageZu = null } // eine offene Frage hielte die Seite fest
    this.setze({ frage: null, fehler: undefined, laedt: true })
    // Wird ihr Prozess gerade beendet, erst danach: Er risse die neue Seite sonst mit
    void this.endet.then(() => { if (this.ende) return; this.haenger.wechselt(wc.getURL()); wc.reloadIgnoringCache() })
  }
  /** Datei, aus der die Seite etwas geladen hat: aendert sie sich, laedt die Seite neu. */
  beobachte(abs: string): void { if (!this.ende) this.waechter.dazu(abs) }
  /** Forge hat etwas geaendert und der Server laedt nicht selbst nach. */
  neuBald(): void { if (!this.ende) this.waechter.bald(400) }
  get sitzungId(): string { return this.u.sessionId }
  get istServer(): boolean { return /^https?:/i.test(this.win.isDestroyed() ? '' : this.win.webContents.getURL()) }

  zu(): void {
    if (this.ende) return
    this.ende = true
    for (const t of [this.leine, this.pausenUhr, this.wachUhr, this.ruheUhr, this.scharfUhr, ...this.schauUhren]) clearTimeout(t)
    this.waechter.leeren()
    this.haenger.ende()
    this.weck?.()
    this.bild = ''
    this.kopie = null
    if (!this.win.isDestroyed()) this.win.destroy()
    this.u.beiEnde()
  }
}

/** Was die Seite ueber ihr Feld sagt, ist fremder Inhalt: nur Bekanntes, gekuerzt. */
export function feldAus(o: unknown, tat = 0): SeitenFeld | null {
  const f = o as Record<string, unknown> | null
  const arten = ['text', 'zeilen', 'auswahl', 'date', 'time', 'datetime-local', 'month', 'week', 'color'] as const
  const art = arten.find((a) => a === f?.['art'])
  if (!f || !art) return null
  const t = (k: string, n: number): string => (typeof f[k] === 'string' ? (f[k] as string).slice(0, n) : '')
  const z0 = (k: string): number => (Number.isFinite(f[k]) ? Math.round(f[k] as number) : 0)
  const tastatur = ['email', 'numeric', 'decimal', 'tel', 'url', 'search'].find((x) => x === f['tastatur'])
  const punkte = Array.isArray(f['punkte']) ? (f['punkte'] as Record<string, unknown>[]).slice(0, 1_000).map((p) => ({ t: String(p?.['t'] ?? '').slice(0, 200), ...(p?.['an'] ? { an: true } : {}), ...(p?.['aus'] ? { aus: true } : {}) })) : undefined
  return { art, name: t('name', 80), wert: f['geheim'] ? '' : t('wert', SEITE_TEXT_MAX), nr: z0('nr'), tat, oben: z0('oben'), hoehe: z0('hoehe'), ...(f['geheim'] ? { geheim: true } : {}), ...(tastatur ? { tastatur } : {}), ...(punkte ? { punkte } : {}), ...(f['mehrere'] ? { mehrere: true } : {}) }
}

/** Offene Seiten: hoechstens zwei (zwei Handys), die aelteste geht zu. */
export class HandySeiten {
  private readonly offen = new Map<string, HandySeite>()
  neu(u: Omit<SeiteUmfeld, 'beiEnde'>): HandySeite {
    while (this.offen.size >= FENSTER_MAX) this.offen.values().next().value!.zu()
    const s: HandySeite = new HandySeite({ ...u, beiEnde: () => this.offen.delete(s.id) })
    this.offen.set(s.id, s)
    return s
  }
  hole(id: string): HandySeite { const s = this.offen.get(id); if (!s) throw new Error('Die Seite ist zu.'); return s }
  /** true = gab es noch */
  zu(id: string): boolean { const s = this.offen.get(id); s?.zu(); return !!s }
  alleZu(): void { for (const s of [...this.offen.values()]) s.zu() }
  alle(): readonly HandySeite[] { return [...this.offen.values()] }
}
