// Dienste nur fuer die Handy-App (ueber die angemeldete Fernzugriffs-Verbindung, main/remote.ts):
//   remote:seite  die Webseite des Projekts als Bild in Handy-Breite (laufender Entwicklungsserver dieses Chats oder HTML-Datei im Projekt).
//                 Geladen wird sie am PC in einem versteckten, abgeschotteten Fenster; Anfragen ins Internet sind dort gesperrt.
//   remote:seite-auf/-bild/-tun/-zu  dieselbe Seite, bedienbar (main/handy-seite.ts)
//   remote:datei  eine Datei vom Handy ablegen (nur unter <Daten>/attachments/handy, nie ein freier Pfad)
import { BrowserWindow, ipcMain, session, type Session } from 'electron'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { seiteVon, type SeiteOffen } from '../core/handy-seite'
import { IPC } from '../core/ipc-channels'
import { alsNebenfenster } from './forge-fenster'
import { AufSchema, BildSchema, HandySeiten, skript, TunSchema } from './handy-seite'
import { abgeschottet } from './preview-guard'
import { beobachteNetz } from './preview-netz'
import { brauchtServer, findeSeiten, liesAdresse, SeitenServer } from './preview-seiten'

export interface HandyDienste {
  dataDir: () => string
  /** Arbeitsordner eines Chats (wirft, wenn es ihn nicht gibt). */
  ordner: (sessionId: string) => string
  /** Laufende Entwicklungsserver dieses Chats (Adressen). */
  server: (sessionId: string) => string[]
  /** Forge hat in diesem Chat Dateien geaendert (fuer Server, die nicht selbst nachladen). */
  geaendert?: (f: (sessionId: string) => void) => void
}
export interface SeitenBild { adresse: string; titel: string; bild: string | null; seiten: string[]; fehler?: string }

/** HTML-Dateien des Projekts, Startseite zuerst (dieselbe Suche wie der Reiter „Vorschau“ am PC). */
export const htmlSeiten = (cwd: string): string[] => findeSeiten(cwd, 12).map((p) => relative(cwd, p).split(sep).join('/'))
/** Dateiname vom Handy entschaerfen: nur Name, keine Pfade, keine Steuerzeichen. */
export function sichererName(n: string): string {
  const s = (n.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(-120)
  return s || 'datei'
}
export const DATEI_MAX = 8 * 1024 * 1024
export function dateiAblegen(dataDir: string, name: string, base64: string): { path: string } {
  const daten = Buffer.from(base64, 'base64')
  if (!daten.length) throw new Error('Die Datei ist leer.')
  if (daten.length > DATEI_MAX) throw new Error('Die Datei ist zu groß (höchstens 8 MB).')
  const dir = join(dataDir, 'attachments', 'handy')
  mkdirSync(dir, { recursive: true })
  const n = sichererName(name)
  const punkt = n.lastIndexOf('.')
  let p = join(dir, n)
  for (let i = 2; existsSync(p); i++) p = join(dir, punkt > 0 ? `${n.slice(0, punkt)}-${i}${n.slice(punkt)}` : `${n}-${i}`)
  writeFileSync(p, daten)
  return { path: p }
}

// Eigene Sitzung mit denselben Sperren wie die Vorschau am PC: nur dieser PC und die Dateien des Projektordners, keine Rechte, keine Downloads
const eigene = new SeitenServer()
let sitzung: Session | null = null
let nachladen = false // die Seite haelt selbst eine Verbindung zum Nachladen offen (Vite, webpack …)
function sitzungVon(): Session {
  if (sitzung) return sitzung
  sitzung = abgeschottet(session.fromPartition('forge-handy'), eigene, () => { nachladen = true })
  sitzung.on('will-download', (_e, _i, wc) => { handySeiten.alle().find((s) => s.win.webContents === wc)?.hinweis('Herunterladen geht in der Vorschau nicht') })
  return sitzung
}
let aufnahme: Promise<unknown> = Promise.resolve() // eine nach der anderen: jede ist kurz ein eigener Prozess
async function aufnehmen(url: string, breite: number): Promise<{ titel: string; bild: string }> {
  const win = alsNebenfenster(new BrowserWindow({ show: false, width: breite, height: 860, webPreferences: { ...skript(), session: sitzungVon(), contextIsolation: true, nodeIntegration: false, sandbox: true, disableDialogs: true, backgroundThrottling: false, offscreen: true } }))
  const ende = setTimeout(() => { if (!win.isDestroyed()) win.destroy() }, 20_000)
  try {
    const wc = win.webContents
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-attach-webview', (e) => e.preventDefault())
    await wc.loadURL(url)
    await new Promise((r) => setTimeout(r, 700))
    const h = Number(await wc.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)').catch(() => 860)) || 860
    win.setContentSize(breite, Math.max(400, Math.min(5000, Math.round(h))))
    await new Promise((r) => setTimeout(r, 350))
    const img = await wc.capturePage()
    if (img.isEmpty()) throw new Error('Die Seite ließ sich nicht aufnehmen.')
    return { titel: wc.getTitle(), bild: `data:image/jpeg;base64,${img.toJPEG(82).toString('base64')}` }
  } finally {
    clearTimeout(ende)
    if (!win.isDestroyed()) win.destroy()
  }
}

const seitenVon = (d: HandyDienste, sessionId: string, cwd: string): string[] => [...new Set(d.server(sessionId).map((x) => liesAdresse(x)).flatMap((x) => (x && 'server' in x ? [x.server] : []))), ...htmlSeiten(cwd)]
/** Darf das Handy diese Adresse ansteuern? Seiten des Projekts und alles auf den laufenden Servern dieses Chats. Liefert, was geladen wird. */
export function zielVon(adresse: string, seiten: readonly string[], cwd: string, datei: (abs: string) => string = (abs) => eigene.adresse(cwd, abs)): string | null {
  if (/^https?:/i.test(adresse)) {
    try { const u = new URL(adresse); return !u.username && !u.password && seiten.some((s) => /^https?:/i.test(s) && new URL(s).origin === u.origin) ? u.toString() : null } catch { return null }
  }
  const s = seiteVon(adresse, seiten)
  return s && datei(join(cwd, s.seite)) + s.rest
}
const LEER = 'Diese Seite braucht ihren Entwicklungsserver. Bitte Forge im Chat, ihn zu starten.'
const brauchtBau = (cwd: string, ziel: string, seiten: readonly string[]): boolean => !/^https?:/i.test(ziel) && brauchtServer(readFileSync(join(cwd, seiteVon(ziel, seiten)?.seite ?? ziel), 'utf8'))

/** Die Webseite des Chats als Bild; ohne adresse der laufende Server, sonst die Startseite. */
export async function seitenBild(d: HandyDienste, o: unknown): Promise<SeitenBild> {
  const { sessionId, breite, adresse } = z.object({ sessionId: z.string().min(1), breite: z.number().int().min(280).max(900), adresse: z.string().max(2_000).optional() }).parse(o)
  const cwd = d.ordner(sessionId)
  const seiten = seitenVon(d, sessionId, cwd)
  const ziel = adresse && zielVon(adresse, seiten, cwd) ? adresse : seiten[0]
  if (!ziel) return { adresse: '', titel: '', bild: null, seiten }
  const leer = { adresse: ziel, titel: '', bild: null, seiten }
  try {
    if (brauchtBau(cwd, ziel, seiten)) return { ...leer, fehler: LEER }
    const url = zielVon(ziel, seiten, cwd)!
    const p = aufnahme.catch(() => undefined).then(() => aufnehmen(url, breite))
    aufnahme = p
    return { ...leer, ...(await p) }
  } catch (e) { return { ...leer, fehler: `„${ziel}“ antwortet gerade nicht (${(e as Error).message}).` } }
}

// ---- Bedienbar -----------------------------------------------------------------------------------------------------------------------------
export const handySeiten = new HandySeiten()
eigene.onGeliefert = (_t, abs) => { for (const s of handySeiten.alle()) if (!s.istServer) s.beobachte(abs) }
/** Nur was das Handy selbst abgelegt hat (dateiAblegen), nie ein anderer Pfad des PCs. */
export function vomHandy(dataDir: string, pfad: string): boolean {
  try { const dir = realpathSync(join(dataDir, 'attachments', 'handy')); const p = realpathSync(resolve(pfad)); return p.startsWith(dir + sep) } catch { return false }
}
export function seiteAuf(d: HandyDienste, o: unknown): SeiteOffen {
  const { sessionId, breite, hoehe, dichte, dunkel, adresse } = AufSchema.parse(o)
  const cwd = d.ordner(sessionId)
  const seiten = seitenVon(d, sessionId, cwd)
  const ziel = adresse && zielVon(adresse, seiten, cwd) ? adresse : seiten[0]
  if (!ziel) return { id: '', adresse: '', seiten }
  try { if (brauchtBau(cwd, ziel, seiten)) return { id: '', adresse: ziel, seiten, fehler: LEER } } catch { return { id: '', adresse: ziel, seiten, fehler: `„${ziel}“ lässt sich gerade nicht lesen.` } }
  nachladen = false
  const s = handySeiten.neu({ sitzung: sitzungVon(), server: eigene, sessionId, cwd, breite, hoehe, dichte, dunkel: dunkel === true, ziel: (a) => zielVon(a, seitenVon(d, sessionId, cwd), cwd), dateiOk: (p) => vomHandy(d.dataDir(), p) })
  const gesagt = new Set<string>() // je Server ein Hinweis, nicht nach jedem Neuladen wieder
  beobachteNetz(s.win.webContents, (hosts) => {
    if (hosts.every((h) => gesagt.has(h))) return
    for (const h of hosts) gesagt.add(h)
    s.hinweis(`Die Seite lädt Teile aus dem Internet (${hosts.join(', ')}). Die Vorschau holt nichts aus dem Internet, darum sieht sie hier anders aus.`)
  })
  void s.start(zielVon(ziel, seiten, cwd)!).catch(() => s.zu())
  return { id: s.id, adresse: ziel, seiten }
}

export function registerHandyDienste(d: HandyDienste): void {
  ipcMain.handle(IPC.REMOTE_SEITE, (_e, o: unknown) => seitenBild(d, o))
  ipcMain.handle(IPC.REMOTE_SEITE_AUF, (_e, o: unknown) => seiteAuf(d, o))
  ipcMain.handle(IPC.REMOTE_SEITE_BILD, (_e, o: unknown) => { const { id, nach } = BildSchema.parse(o); return handySeiten.hole(id).warte(nach) })
  ipcMain.handle(IPC.REMOTE_SEITE_TUN, async (_e, o: unknown) => { const { id, nr, taten } = TunSchema.parse(o); await handySeiten.hole(id).tun(nr, taten); return true })
  ipcMain.handle(IPC.REMOTE_SEITE_ZU, (_e, o: unknown) => handySeiten.zu(z.object({ id: z.string().max(40) }).parse(o).id))
  // Laedt ein Entwicklungsserver nicht selbst nach, stoesst die Aenderung im Chat das an (wie in der Vorschau am PC)
  d.geaendert?.((sessionId) => { for (const s of handySeiten.alle()) if (s.sitzungId === sessionId && s.istServer && !nachladen) s.neuBald() })
  ipcMain.handle(IPC.REMOTE_DATEI, (_e, o: unknown) => {
    const { name, base64 } = z.object({ name: z.string().max(400), base64: z.string().max(Math.ceil(DATEI_MAX * 1.4)) }).parse(o)
    return dateiAblegen(d.dataDir(), name, base64)
  })
}
