// Vorschau: die Seite laeuft in einem <webview> im Seitenfenster. Warum kein WebContentsView: der laege als eigenes Fenster UEBER allem -
// Rahmen, Notizfeld, Marken und Menues koennten nie darueber stehen, und beim Ziehen der Breite hinkte er nach. Ein <webview> liegt in der
// Seite von Forge wie jedes andere Element, laeuft aber in einem eigenen Prozess.
// Dieser Waechter gibt vor, was so ein Fenster darf - egal, was die Oberflaeche oder die Seite verlangt: kein Node, sandbox, eigene Welt fuer
// das Zeige-Skript, eigene Sitzung nur im Speicher, keine Rechte, keine Downloads, keine neuen Fenster, nur Adressen auf diesem PC und
// Dateien der Projektordner. Alles andere wird abgelehnt und im Reiter als „Im Browser öffnen“ angeboten.
import { app, protocol, session, webContents, type BrowserWindow, type Session, type WebContents } from 'electron'
import { join } from 'node:path'
import { SEITE_PARTITION, SEITE_SCHEMA, vorschauAdresseOk, vorschauAnfrageOk, type VorschauEreignis } from '../core/vorschau-types'
import { dienstFuerSeite, eigenerDienst, seiteDarf } from './eigene-dienste'
import { INS_LEERE, schotteFensterAb, sperreNamen } from './fenster-sperre'
import { SeitenFragen } from './preview-fragen'
import { Haenger } from './preview-haenger'
import { beobachteNetz, netzGesperrt } from './preview-netz'
import { angehalten, beobachteFenster, beobachteSeite, haengerVon } from './preview-ruhe'
import { SeitenServer } from './preview-seiten'

export const seiten = new SeitenServer()

/** Vor app.whenReady(): das Schema anmelden (relative Pfade, fetch und Module wie bei einer Webseite) und Namensabfragen abstellen. */
export function meldeSchemaAn(): void {
  sperreNamen(app.commandLine)
  protocol.registerSchemesAsPrivileged([{ scheme: SEITE_SCHEMA, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: false } }])
}

let bereit: Session | null = null
let nachladen = false
/** Baut die Seite eine Verbindung zum Nachladen auf (Vite, webpack …)? Dann laedt sie sich selbst neu. */
export const laedtSelbst = (): boolean => nachladen

/** Sitzung der Vorschau, einmal je Programmlauf eingerichtet. */
export function vorschauSitzung(): Session {
  return (bereit ??= abgeschottet(session.fromPartition(SEITE_PARTITION), seiten, () => { nachladen = true })) // ohne "persist:": nur im Speicher
}
/** Die Sperren fuer jede Sitzung, in der eine Seite des Projekts laeuft (Vorschau am PC, Bild fuer die Handy-App). */
export function abgeschottet(s: Session, seiten: SeitenServer, beiNachladen: () => void = () => undefined): Session {
  s.setSpellCheckerEnabled(false)
  s.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  s.setPermissionCheckHandler(() => false)
  s.setDevicePermissionHandler(() => false)
  s.on('will-download', (e) => e.preventDefault())
  // Zweiter Riegel gegen jede Anfrage nach draussen: alles ausser diesem PC geht an einen Port, hinter dem nichts ist (Namen und UDP: fenster-sperre.ts)
  void s.setProxy({ ...INS_LEERE, proxyBypassRules: 'localhost,127.0.0.0/8,[::1]' })
  s.webRequest.onBeforeRequest((d, cb) => {
    // Eigene Dienste (Modell-Server …) nur, wenn der Benutzer sie selbst aufgerufen hat: dorthin springen darf die Seite nicht (seiteDarf)
    const selbst = d.resourceType === 'mainFrame' || (!!d.frame?.origin && eigenerDienst(d.frame.origin) !== null)
    const ok = vorschauAnfrageOk(d.url, seiten.kennt) && (selbst || dienstFuerSeite(d.url))
    if (ok && /^wss?:/.test(d.url)) beiNachladen()
    if (!ok) netzGesperrt(d.webContentsId, d.url, d.resourceType)
    cb(ok ? {} : { cancel: true })
  })
  s.protocol.handle(SEITE_SCHEMA, (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Nicht erlaubt', { status: 405 })
    const a = seiten.liefere(req.url, req.headers.get('range'))
    return new Response(req.method === 'HEAD' ? null : new Uint8Array(a.body), {
      status: a.status, headers: { 'Content-Type': a.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(a.extra ?? {}) }
    })
  })
  return s
}

const gaeste = new Map<number, number>() // Fenster -> Seite darin
const fragen = new Map<number, SeitenFragen>() // Seite -> ihre offenen Fragen
/** Offene Fragen der Seite in diesem Fenster (confirm, prompt). */
export const fragenVon = (fenster: WebContents): SeitenFragen | undefined => fragen.get(gaeste.get(fenster.id) ?? -1)
/** Der Benutzer hat geantwortet: danach kann die Seite in einer Schleife stecken. */
export const nachAntwort = (fenster: WebContents): void => { const g = gastVon(fenster); if (g) haengerVon.get(g)?.siehNach() }

/** Electron meldet alert und confirm einer Seite ueber dieses (interne) Ereignis; gibt es das nicht mehr, bleiben die Fenster ganz aus. */
const DIALOG = '-run-dialog'
type DialogInfo = { dialogType: 'alert' | 'confirm' | 'prompt'; messageText: string; defaultPromptText?: string }
function faengtDialoge(gast: WebContents, melde: (e: VorschauEreignis) => void): SeitenFragen {
  const f = new SeitenFragen(melde)
  const sende = gast as unknown as { removeAllListeners: (e: string) => void; on: (e: string, h: (...a: never[]) => void) => void }
  sende.removeAllListeners(DIALOG)
  sende.on(DIALOG, ((i: DialogInfo, cb: (ok: boolean, text: string) => void) => f.kommt(i.dialogType, i.messageText, i.defaultPromptText, (ok, text) => { try { cb(ok, text) } catch { /* Seite schon weg */ } })) as never)
  gast.ipc.on('vorschau-prompt', (e, text: unknown, vorgabe: unknown) => f.kommt('prompt', text, vorgabe, (ok, t) => { try { e.returnValue = ok ? t : null } catch { /* Seite schon weg */ } }))
  gast.ipc.on('vorschau-drucken', (e) => f.kommt('drucken', '', '', () => { try { e.returnValue = null } catch { /* Seite schon weg */ } }))
  return f
}
/** Haengt die Seite, wird ihr Prozess beendet und sie neu geholt; ebenso, wenn sie Forge mit Konsolenzeilen zuschuettet (preview-haenger.ts). */
function passtAuf(gast: WebContents, f: SeitenFragen, melde: (e: VorschauEreignis) => void): void {
  const h = new Haenger({
    frage: () => gast.mainFrame.executeJavaScript('0'),
    ruht: () => gast.isDestroyed() || gast.isCrashed() || angehalten(gast) || f.wartet,
    beende: () => new Promise((ok) => {
      if (gast.isDestroyed() || gast.isCrashed()) { ok(); return }
      const uhr = setTimeout(ok, 1500)
      gast.once('render-process-gone', () => { clearTimeout(uhr); setTimeout(ok, 0) })
      gast.forcefullyCrashRenderer()
    }),
    lade: (url) => { if (gast.isDestroyed()) return; if (url === gast.getURL()) gast.reload(); else void gast.loadURL(url).catch(() => undefined) },
    melde: (stand) => melde({ was: 'haengt', stand })
  })
  haengerVon.set(gast, h)
  gast.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { f.wechselt(true); h.wechselt(d.url) } })
  gast.on('did-navigate', () => { f.alleAb(true); h.da() })
  const steht = (): void => { if (gast.isDestroyed() || gast.isLoadingMainFrame()) return; f.wechselt(false); h.geladen() }
  gast.on('did-stop-loading', steht)
  gast.on('did-fail-load', (_e, code, _t, _u, haupt) => { if (haupt && code !== -3) steht() })
  gast.on('unresponsive', () => h.stumm())
  gast.on('render-process-gone', () => f.alleAb(true))
  gast.on('console-message', (e) => h.zeile(e.message.length))
  gast.once('destroyed', () => h.ende())
}
/** Seite, die gerade in der Vorschau dieses Fensters steckt. */
export function gastVon(fenster: WebContents): WebContents | null {
  const id = gaeste.get(fenster.id)
  const g = id === undefined ? undefined : webContents.fromId(id)
  return g && !g.isDestroyed() ? g : null
}

/** Tasten, die auch bei Klick in die Seite zu Forge gehoeren (Strg N, Strg J …); Bearbeiten-Kuerzel bleiben bei der Seite. */
function fuerForge(i: Electron.Input): boolean {
  if (i.type !== 'keyDown' || i.isAutoRepeat) return false
  if (i.key === 'Escape') return true
  if (!(i.control || i.meta || i.alt)) return /^F\d{1,2}$/.test(i.key)
  return i.shift || i.alt || !/^[acvxzy+\-0]$/i.test(i.key)
}

export function bewacheVorschau(win: BrowserWindow, melde: (win: BrowserWindow, e: VorschauEreignis) => void, ruht: () => void): void {
  const wc = win.webContents
  beobachteFenster(win, () => gastVon(wc))
  wc.on('will-attach-webview', (e, prefs, params) => {
    const src = params['src'] ?? ''
    if (params['partition'] !== SEITE_PARTITION || !vorschauAdresseOk(src, seiten.kennt)) { e.preventDefault(); return }
    vorschauSitzung()
    for (const k of Object.keys(prefs)) delete (prefs as Record<string, unknown>)[k]
    Object.assign(prefs, {
      preload: join(import.meta.dirname, '../preload/seite.cjs'), partition: SEITE_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, // nur damit seite.ts auch in eingebetteten Seiten laeuft (drucken, Konsole); Node bekommt keine
      nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, plugins: false, experimentalFeatures: false, spellcheck: false,
      disableDialogs: wc.listenerCount(DIALOG) === 0, // sonst faengt faengtDialoge() sie ab: nie ein Fenster, sondern eine Zeile im Reiter
      safeDialogs: true, backgroundThrottling: true, enableWebSQL: false, navigateOnDragDrop: false
    } satisfies Electron.WebPreferences)
    delete (params as Record<string, unknown>)['allowpopups']
    delete (params as Record<string, unknown>)['preload']
    nachladen = false
  })
  wc.on('did-attach-webview', (_e, gast) => {
    gaeste.set(wc.id, gast.id)
    const f = faengtDialoge(gast, (e) => melde(win, e))
    fragen.set(gast.id, f)
    passtAuf(gast, f, (e) => melde(win, e))
    beobachteSeite(gast)
    beobachteNetz(gast, (hosts) => melde(win, { was: 'fehltNetz', hosts }))
    gast.once('destroyed', () => fragen.delete(gast.id))
    gast.once('destroyed', () => { if (gaeste.get(wc.id) === gast.id) { gaeste.delete(wc.id); ruht() } }) // Reiter zu: nichts mehr beobachten
    schotteFensterAb(gast)
    gast.setAudioMuted(false)
    const gesperrt = (url: string): void => { if (/^https?:/i.test(url)) melde(win, { was: 'gesperrt', url: url.slice(0, 2000) }) }
    gast.setWindowOpenHandler(({ url }) => { gesperrt(url); return { action: 'deny' } })
    const pruefe = (d: { url: string; isMainFrame: boolean; preventDefault: () => void }): void => {
      if (seiteDarf(d.url, d.isMainFrame, seiten.kennt)) { if (d.isMainFrame) nachladen = false; return }
      d.preventDefault()
      if (d.isMainFrame) gesperrt(d.url)
      else netzGesperrt(gast.id, d.url, 'subFrame') // eingebettete Karte, Video …
    }
    gast.on('will-frame-navigate', pruefe)
    gast.on('will-redirect', pruefe)
    gast.on('will-prevent-unload', (e) => e.preventDefault()) // „Seite wirklich verlassen?“ haelt das Neuladen nicht auf
    gast.on('before-input-event', (e, i) => {
      if (!fuerForge(i)) return
      if (i.key !== 'Escape') e.preventDefault()
      melde(win, { was: 'taste', key: i.key, code: i.code, ctrl: i.control, shift: i.shift, alt: i.alt, meta: i.meta })
    })
  })
}

/** Jede andere Stelle, die ein <webview> anhaengen wollte (Pruef-Fenster, Seite in der Seite), bekommt keins. */
export function keineFremdenWebviews(): void {
  app.on('web-contents-created', (_e, wc) => { if (wc.getType() === 'webview') wc.on('will-attach-webview', (e) => e.preventDefault()) })
}
