// Welle 96: Verdrahtung der Spracherkennung mit Electron - Kanaele fuer das Fenster, der Arbeiter als eigener Prozess, die Mikrofon-Regel.
// Der Arbeiter startet erst mit der ersten Aufnahme (nie beim Start von Forge), beendet sich nach SPRACH_LEERLAUF_MS ohne Benutzung und mit Forge.
// Ton wird nur weitergereicht: nichts davon landet auf der Platte oder in einem Protokoll. Die Kanaele sind nicht ueber den Fernzugriff
// freigegeben (remote.ts ALLOWED_CALLS), Ereignisse gehen nur an das Fenster, das aufnimmt.
import { app, BrowserWindow, ipcMain, shell, systemPreferences, utilityProcess, type Session, type UtilityProcess, type WebContents } from 'electron'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { SPRACH_DATEIEN, SPRACH_LEERLAUF_MS, sprachKerne, startFehlerText, tonVon, type MikroStatus, type SprachDatei, type SprachEreignis, type SprachStand, type SprachStart } from '../core/sprache'
import type { AnArbeiter, VomArbeiter } from '../core/sprache-erkenner'
import { istFremderAbsender } from './bus'
import { e2eConfigPath } from './e2e'
import { forgeFenster } from './forge-fenster'
import { dataDir } from './settings'
import { SprachLader } from './sprache-laden'
import { rechtErlaubt } from './sprache-rechte'

/** Laengstes Warten auf den Text nach „Fertig“ (der Rest einer Aufnahme ist hoechstens ein Stueck von 25 s). */
const ENDE_WARTEN_MS = 120_000

const sende = (wc: WebContents | null, e: SprachEreignis): void => { if (wc && !wc.isDestroyed()) wc.send(IPC.SPRACHE_EREIGNIS, e) }
const anAlle = (e: SprachEreignis): void => { for (const w of forgeFenster()) sende(w.webContents, e) }

let lader: SprachLader | null = null
/**
 * Nur im Testlauf (FORGE_E2E_CONFIG und FORGE_E2E_DATA gesetzt): dieselben Dateien von einem Dienst auf diesem PC holen statt aus dem Internet.
 * Groesse und Pruefsumme jeder Datei bleiben die festen aus core/sprache.ts - etwas anderes als die echten Dateien kaeme nie durch.
 */
function testQuelle(): SprachDatei[] | undefined {
  const q = process.env['FORGE_SPRACHE_QUELLE']
  if (!q || !e2eConfigPath() || !/^http:\/\/127\.0\.0\.1:\d+$/.test(q)) return undefined
  return SPRACH_DATEIEN.map((d) => ({ ...d, url: `${q}/${d.url.split('/').pop()}` }))
}
const holeLader = (): SprachLader => (lader ??= new SprachLader({ ordner: () => join(dataDir(), 'sprache'), plattform: process.platform, arch: process.arch, melde: (stand) => anAlle({ art: 'stand', stand }), dateien: testQuelle() }))

let kind: UtilityProcess | null = null
/** Solange der Arbeiter lebt, sieht eine Wache einmal je Minute nach: ohne Aufnahme oder Ton seit SPRACH_LEERLAUF_MS endet er. */
let wache: ReturnType<typeof setInterval> | null = null
let regung = 0
const beruehrt = (): void => { regung = Date.now() }
let naechste = 1
let aufnahme: { id: number; wc: WebContents } | null = null
const wartet = new Map<number, (text: string) => void>()
const beobachtet = new WeakSet<WebContents>()

const schicke = (m: AnArbeiter): void => { try { kind?.postMessage(m) } catch { /* Arbeiter gerade beendet: „exit“ raeumt auf */ } }

function aufnahmeAus(text: string): void {
  const a = aufnahme
  aufnahme = null
  for (const [id, fertig] of wartet) { wartet.delete(id); fertig('') }
  if (a) sende(a.wc, { art: 'aus', id: a.id, text })
}

/** Nur im Testlauf laesst sich der Leerlauf verkuerzen, damit der echte Durchlauf das Beenden nicht fuenf Minuten abwarten muss. */
function leerlaufMs(): number {
  const t = e2eConfigPath() ? Number(process.env['FORGE_SPRACHE_LEERLAUF_MS']) : 0
  return t >= 1000 ? t : SPRACH_LEERLAUF_MS
}
function starteKind(): UtilityProcess {
  beruehrt()
  if (kind) return kind
  const k = utilityProcess.fork(join(app.getAppPath(), 'out', 'main', 'sprache-arbeiter.js'), [], { serviceName: 'Forge Spracherkennung', stdio: 'ignore' })
  kind = k
  k.on('message', (m: VomArbeiter) => {
    if (m.art === 'teil') { if (aufnahme?.id === m.id) sende(aufnahme.wc, { art: 'teil', id: m.id, text: String(m.text) }) }
    else if (m.art === 'fertig') { const f = wartet.get(m.id); wartet.delete(m.id); f?.(String(m.text)) }
    else if (m.art === 'fehler') {
      // Der Stand der Bibliothek ist danach ungewiss: Arbeiter neu beginnen lassen
      if (aufnahme?.id === m.id || wartet.has(m.id)) aufnahmeAus(startFehlerText(m.text))
      beendeKind()
    }
  })
  const ruhe = leerlaufMs()
  wache = setInterval(() => {
    if (Date.now() - regung < ruhe) return
    // auch eine Aufnahme, zu der kein Ton mehr kommt (Fenster neu geladen), haelt den Arbeiter nicht am Leben
    aufnahmeAus('Die Aufnahme wurde beendet, weil kein Ton mehr ankam.')
    void beendeKind()
  }, Math.min(60_000, Math.max(500, ruhe / 4)))
  wache.unref?.()
  k.once('exit', () => {
    if (kind === k) { kind = null; if (wache) clearInterval(wache); wache = null }
    if (aufnahme || wartet.size) aufnahmeAus('Die Spracherkennung wurde unerwartet beendet. Die Aufnahme ist verloren, bitte noch einmal sprechen.')
  })
  return k
}

/** Arbeiter beenden (Leerlauf, Loeschen, Ende von Forge). Liefert, wenn er wirklich weg ist. */
function beendeKind(): Promise<void> {
  if (wache) { clearInterval(wache); wache = null }
  const k = kind
  if (!k) return Promise.resolve()
  kind = null
  return new Promise((ok) => {
    const uhr = setTimeout(ok, 3000)
    k.once('exit', () => { clearTimeout(uhr); ok() })
    try { if (!k.kill()) { clearTimeout(uhr); ok() } } catch { clearTimeout(uhr); ok() }
  })
}
/** Beim Beenden von Forge. */
export function spracheBeenden(): void {
  holeLader().abbrechen()
  aufnahme = null
  void beendeKind()
}

function mikroStatus(): MikroStatus {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return 'unbekannt'
  try {
    const s = systemPreferences.getMediaAccessStatus('microphone')
    return s === 'denied' || s === 'restricted' ? 'gesperrt' : s === 'granted' ? 'frei' : 'unbekannt'
  } catch { return 'unbekannt' }
}

export function registerSpracheIpc(): void {
  const l = holeLader()
  ipcMain.handle(IPC.SPRACHE_STAND, (): SprachStand => l.stand())
  // Nur dieser Kanal fragt im Internet an - und nur, weil der Benutzer auf „Laden“ geklickt hat
  ipcMain.handle(IPC.SPRACHE_LADEN, (): SprachStand => { void l.laden(); return { ...l.stand(), laedt: true, fehler: null } })
  ipcMain.handle(IPC.SPRACHE_ABBRECHEN, (): SprachStand => l.abbrechen())
  ipcMain.handle(IPC.SPRACHE_LOESCHEN, async (): Promise<SprachStand> => {
    aufnahmeAus('Die Spracherkennung wurde gelöscht.')
    await beendeKind() // Windows gibt die geladene Bibliothek erst frei, wenn der Prozess weg ist
    const s = l.loeschen()
    anAlle({ art: 'stand', stand: s })
    return s
  })
  ipcMain.handle(IPC.SPRACHE_MIKRO, (): MikroStatus => mikroStatus())
  ipcMain.handle(IPC.SPRACHE_MIKRO_OEFFNEN, async (): Promise<boolean> => {
    if (process.platform !== 'win32') return false
    await shell.openExternal('ms-settings:privacy-microphone')
    return true
  })
  ipcMain.handle(IPC.SPRACHE_START, async (e): Promise<SprachStart> => {
    const wc = (e as { sender?: WebContents | null }).sender
    if (!wc) return { ok: false, grund: 'fehler', text: 'Sprechen geht nur am PC selbst.' }
    const s = l.stand()
    if (!s.unterstuetzt) return { ok: false, grund: 'fehler', text: 'Für dieses System gibt es die Spracherkennung noch nicht (nur Windows und Linux mit 64-Bit-Prozessor von Intel oder AMD).' }
    if (s.laedt || !s.bereit) return { ok: false, grund: 'fehlt' }
    if (!(await l.bibliothekOk())) {
      anAlle({ art: 'stand', stand: l.stand() })
      return { ok: false, grund: 'fehlt', text: 'Die Bibliothek der Spracherkennung war verändert und wurde entfernt. Bitte noch einmal laden.' }
    }
    if (aufnahme) { schicke({ art: 'ende', id: aufnahme.id, verwerfen: true }); aufnahme = null }
    const id = naechste++
    starteKind()
    aufnahme = { id, wc }
    if (!beobachtet.has(wc)) {
      beobachtet.add(wc)
      wc.once('destroyed', () => { if (aufnahme?.wc === wc) { schicke({ art: 'ende', id: aufnahme.id, verwerfen: true }); aufnahme = null } })
      // Fenster versteckt (Schliessen ins Infofeld): das Mikrofon bleibt nie offen, ohne dass man es sieht. Minimieren zaehlt nicht dazu.
      try { BrowserWindow.fromWebContents(wc)?.on('hide', () => { if (aufnahme?.wc === wc) sende(wc, { art: 'beenden', id: aufnahme.id }) }) } catch { /* ohne Fenster (Tests) */ }
    }
    schicke({ art: 'start', id, ...l.pfade(), kerne: sprachKerne(availableParallelism()) })
    return { ok: true, id }
  })
  ipcMain.on(IPC.SPRACHE_TON, (e, id: unknown, daten: unknown) => {
    if (istFremderAbsender(e) || !aufnahme || aufnahme.id !== id || e.sender !== aufnahme.wc) return
    const samples = tonVon(daten)
    if (samples) { beruehrt(); schicke({ art: 'ton', id: aufnahme.id, samples }) }
  })
  ipcMain.handle(IPC.SPRACHE_ENDE, (_e, o: unknown): Promise<string> => {
    const { id, verwerfen } = (o ?? {}) as { id?: unknown; verwerfen?: unknown }
    if (!aufnahme || aufnahme.id !== id || !kind) return Promise.resolve('')
    const nr = aufnahme.id
    aufnahme = null
    beruehrt()
    return new Promise((ok) => {
      const uhr = setTimeout(() => { wartet.delete(nr); ok('') }, ENDE_WARTEN_MS)
      wartet.set(nr, (text) => { clearTimeout(uhr); ok(text) })
      schicke({ art: 'ende', id: nr, verwerfen: verwerfen === true })
    })
  })
}

/** Sitzung des Forge-Fensters: ans Mikrofon darf nur die Oberflaeche selbst, und nur fuer Ton (sprache-rechte.ts). */
export function bewacheMikrofon(s: Session): void {
  const forge = (wc: WebContents | null): boolean => !!wc && forgeFenster().some((w) => w.webContents === wc)
  const seite = (wc: WebContents | null): string => { try { return wc && !wc.isDestroyed() ? wc.getURL() : '' } catch { return '' } }
  s.setPermissionRequestHandler((wc, recht, cb, d) => {
    const arten = (d as { mediaTypes?: readonly string[] }).mediaTypes ?? []
    cb(rechtErlaubt({ recht, forge: forge(wc), hauptrahmen: d.isMainFrame, adresse: d.requestingUrl ?? '', seite: seite(wc), arten }))
  })
  s.setPermissionCheckHandler((wc, recht, _herkunft, d) => rechtErlaubt({ recht, forge: forge(wc), hauptrahmen: d.isMainFrame, adresse: d.requestingUrl ?? '', seite: seite(wc), arten: d.mediaType && d.mediaType !== 'unknown' ? [d.mediaType] : [] }))
}
