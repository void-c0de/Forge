// Vorschau: Verdrahtung im Hauptprozess. Merkt, welche Seite zu welchem Chat gehoert, erkennt gebaute Seiten und gestartete
// Entwicklungsserver, laedt nach Aenderungen neu (Dateiwaechter statt Nachfragen), fuellt die Zeitleiste und schickt Notizen los.
import { BrowserWindow, ipcMain, shell, type WebContents } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import { notizAngaben, notizDatei, kurz } from '../core/notizen'
import { aufloesen, zeigePfad, type OrdnerSatz } from '../core/ordner'
import { pfadInfo } from '../core/tools/paths'
import type { ChatImage, ChatMessage, Mode, RunEvent, SessionVorschau } from '../core/types'
import type { NotizLauf, NotizOp, PunktAnsicht, SeitenNotiz, VorschauEreignis, VorschauStand, VorschauZiel } from '../core/vorschau-types'
import { backupStore, onRunFilesChanged } from './backups'
import { addSink } from './bus'
import { localPath } from './datadir'
import { defaultResizer, storeImageBytes } from './images'
import { satzFuer } from './ordner'
import { eigenerDienst } from './eigene-dienste'
import { fragenVon, gastVon, laedtSelbst, nachAntwort, seiten } from './preview-guard'
import { befehlsHaken, befehlsName, BefehlsStand } from './preview-befehle'
import { NotizAblauf, type NotizAblage } from './preview-notizen'
import { sitzungsProzesse } from './prozesse'
import { findeQuelle, liesHoechstens } from './preview-quelle'
import { angehalten, haengerVon, haltAn, ruhe, sollRuhen, wachFuer } from './preview-ruhe'
import { brauchtServer, findeSeiten, istSeite, kurzeAdresse, liesAdresse, serverAdressen } from './preview-seiten'
import { punktName, VorschauVerlauf, VORHER } from './preview-verlauf'
import { listRuns, liveRunOf, startRun, steerRun, visionState } from './runs'
import { appendMessages, getSession, listSessions, patchSession, trashedSessionIds } from './sessions'
import { loadSettings } from './settings'
import { forgeFenster } from './forge-fenster'
import { SCREENSHOT_TAG } from '../core/prompts/harness-display'

let dataDir: () => string = () => ''
const verlauf = new VorschauVerlauf(() => join(dataDir(), 'vorschau'), localPath)
const befehle = new BefehlsStand(() => join(dataDir(), 'vorschau-vorher'))
const satz = (sessionId: string): OrdnerSatz => satzFuer(sessionId, getSession(sessionId).cwd)
const merk = (sessionId: string): SessionVorschau => getSession(sessionId).vorschau ?? {}
const merke = (sessionId: string, p: Partial<SessionVorschau>): void => patchSession(sessionId, (s) => { s.vorschau = { ...s.vorschau, ...p } })

export function meldeVorschau(e: VorschauEreignis, win?: BrowserWindow): void {
  for (const w of win ? [win] : forgeFenster()) if (!w.isDestroyed()) w.webContents.send(IPC.VORSCHAU_EREIGNIS, e)
}
const zuletztGemeldet = new Map<string, number>()
/** Eine Seite, die staendig nach draussen will, meldet das hoechstens zweimal je Sekunde. */
export function meldeAusSeite(win: BrowserWindow, e: VorschauEreignis): void {
  const now = Date.now()
  if (e.was === 'gesperrt' && now - (zuletztGemeldet.get(e.url) ?? 0) < 500) return
  if (e.was === 'gesperrt') { zuletztGemeldet.clear(); zuletztGemeldet.set(e.url, now) }
  meldeVorschau(e, win)
}

// ---- Ziel ----
/** Ordner des Chats, in dem diese Datei liegt; null = ausserhalb bzw. nicht lesbar. */
function dateiZiel(sessionId: string, pfad: string): VorschauZiel | null {
  const w = satz(sessionId)
  const p = pfadInfo(w, pfad, 'lesen')
  if (!p.ok || !existsSync(p.abs) || !statSync(p.abs).isFile() || !istSeite(basename(p.abs))) return null
  return { art: 'seite', url: seiten.adresse(p.folder.path, p.abs), label: zeigePfad(w, p.abs), pfad: p.abs }
}
function zielVon(sessionId: string): VorschauZiel | null {
  const m = merk(sessionId).ziel
  if (!m) return null
  return m.art === 'seite' ? (m.pfad ? dateiZiel(sessionId, localPath(m.pfad)) : null) : m
}
function setzeZiel(sessionId: string, ziel: VorschauZiel, hand: boolean): void {
  const alt = merk(sessionId).ziel
  const gleich = alt?.art === ziel.art && (ziel.art === 'seite' ? alt.pfad === ziel.pfad : alt.url === ziel.url)
  if (!gleich) beobachter.leeren()
  if (!gleich || hand) merke(sessionId, { ziel, hand, ...(hand ? { zu: false } : {}) })
  meldeVorschau({ was: 'ziel', sessionId, ziel, neu: !gleich })
}
const herkunft = (url: string): string => { try { return new URL(url).origin.replace('127.0.0.1', 'localhost').replace('[::1]', 'localhost') } catch { return '' } }
const geprueft = new Map<string, number>()
/** Antwortet da eine Webseite? Ein paar Versuche, weil der Server die Adresse oft kurz vor dem Start meldet. */
async function pruefeServer(sessionId: string, url: string): Promise<void> {
  const key = `${sessionId}|${herkunft(url)}`
  if (eigenerDienst(url) || Date.now() - (geprueft.get(key) ?? 0) < 10_000) return
  geprueft.set(key, Date.now())
  for (const warte of [150, 400, 800, 1500, 3000]) {
    await new Promise((r) => setTimeout(r, warte))
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual', headers: { Accept: 'text/html' } }) // nie einer Weiterleitung nach draussen folgen
      const html = (r.status >= 300 && r.status < 400) || /text\/html/i.test(r.headers.get('content-type') ?? '')
      await r.body?.cancel().catch(() => undefined)
      if (!html) return // eine Schnittstelle ohne Seite
      const alt = merk(sessionId)
      if (alt.ziel?.art === 'server' && (herkunft(alt.ziel.url) === herkunft(url) || alt.hand)) { meldeVorschau({ was: 'laden', sessionId, art: 'server' }); return }
      setzeZiel(sessionId, { art: 'server', url, label: kurzeAdresse(url) }, false)
      return
    } catch { /* noch nicht da */ }
  }
  geprueft.delete(key)
}

// ---- Dateiwaechter: nur die Ordner, aus denen die offene Seite wirklich etwas geladen hat ----
const beobachter = {
  ordner: new Map<string, FSWatcher>(), dateien: new Set<string>(), sitzung: '', uhr: undefined as ReturnType<typeof setTimeout> | undefined,
  leeren(): void { for (const w of this.ordner.values()) w.close(); this.ordner.clear(); this.dateien.clear(); clearTimeout(this.uhr) },
  dazu(abs: string): void {
    this.dateien.add(abs)
    const dir = dirname(abs)
    if (this.ordner.has(dir) || this.ordner.size >= 40) return
    try {
      const w = watch(dir, { persistent: false }, (_t, name) => {
        if (name && !this.dateien.has(join(dir, String(name)))) return
        clearTimeout(this.uhr)
        this.uhr = setTimeout(() => { if (this.sitzung) meldeVorschau({ was: 'laden', sessionId: this.sitzung, art: 'datei' }) }, 120)
      })
      w.on('error', () => { w.close(); this.ordner.delete(dir) })
      this.ordner.set(dir, w)
    } catch { /* Ordner gerade weg */ }
  }
}

// ---- Bilder ----
const gast = (): WebContents | null => { for (const w of forgeFenster()) { const g = gastVon(w.webContents); if (g) return g } return null }
async function aufnehmen(rect?: { x: number; y: number; w: number; h: number }): Promise<Electron.NativeImage | null> {
  if (ruhe.zu) return null
  const g = gast()
  return g && (angehalten(g) || sollRuhen()) ? wachFuer(g, () => macheBild(rect)) : macheBild(rect)
}
async function macheBild(rect?: { x: number; y: number; w: number; h: number }): Promise<Electron.NativeImage | null> {
  for (let i = 0; i < 6; i++) { // laedt die Seite gerade neu, einen Augenblick warten
    const img = gast()?.isLoading() ? null : await einBild(rect)
    if (img) return img
    await new Promise((r) => setTimeout(r, 200))
  }
  return null
}
async function einBild(rect?: { x: number; y: number; w: number; h: number }): Promise<Electron.NativeImage | null> {
  const g = gast()
  if (!g) return null
  const f = g.getZoomFactor()
  const r = rect ? { x: Math.max(0, Math.floor(rect.x * f)), y: Math.max(0, Math.floor(rect.y * f)), width: Math.ceil(rect.w * f), height: Math.ceil(rect.h * f) } : undefined
  if (r && (r.width < 2 || r.height < 2)) return null
  const img = await Promise.race([g.capturePage(r).catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), 4000))])
  return img && !img.isEmpty() ? img : null
}
async function speichere(img: Electron.NativeImage, name: string): Promise<{ image: ChatImage; path: string }> {
  const image = storeImageBytes(dataDir(), img.toPNG(), `${kurz(name, 60)}.png`, await defaultResizer())
  return { image: { ...image, name: kurz(name, 60) }, path: join(dataDir(), 'attachments', image.file) }
}
let bildUhr: ReturnType<typeof setTimeout> | undefined
/** Entwicklungsserver: Bild vom neuen Stand festhalten, wenn die Seite sich beruhigt hat - alte Staende laufen dort nicht mehr. */
function bildVomStand(sessionId: string, id: string, warte = 1500): void {
  if (merk(sessionId).ziel?.art !== 'server') return
  clearTimeout(bildUhr)
  bildUhr = setTimeout(() => {
    void aufnehmen().then((img) => {
      const g = gast()
      if (!img || !g || herkunft(g.getURL()) !== herkunft(merk(sessionId).ziel?.url ?? '')) return
      const klein = img.getSize().width > 1200 ? img.resize({ width: 1200, quality: 'good' }) : img
      if (verlauf.bildAblegen(sessionId, id, klein.toJPEG(80))) meldeVorschau({ was: 'verlauf', sessionId, punkte: verlauf.punkte(sessionId) })
    }).catch(() => undefined)
  }, warte)
}

// ---- Lauf-Ereignisse ----
const imSchritt = new Map<string, { path: string; kind: 'created' | 'modified' }[]>()
const chatVon = (runId: string): string | undefined => listRuns().find((r) => r.runId === runId)?.sessionId
function schrittFertig(runId: string): void {
  const l = imSchritt.get(runId)
  imSchritt.delete(runId)
  const sessionId = l && chatVon(runId)
  if (!l || !sessionId) return
  const w = satz(sessionId)
  const dateien = l.map((x) => aufloesen(w, x.path)).filter((x): x is string => !!x)
  const name = ablauf.nameFuer(runId)
  const p = verlauf.schritt(sessionId, { dateien, name: name ? `${name.replace(/^Bereich um /, '')} geändert` : punktName(l), runId, vorher: (abs) => backupStore()?.vorher(runId, abs) })
  if (p) punktDa(sessionId, p.id, dateien)
}
/** Haengt die Seite oder ist sie abgestuerzt, kommt auch das eigene Nachladen des Servers nicht mehr bei ihr an. */
const hoertNicht = (): boolean => { const g = gast(); return !!g && (g.isCrashed() || !!haengerVon.get(g)?.haengt) }
/** Ein neuer Punkt: Zeitleiste melden, Bild festhalten, Seite nachladen bzw. eine neu gebaute zeigen. */
function punktDa(sessionId: string, id: string, dateien: string[]): void {
  meldeVorschau({ was: 'verlauf', sessionId, punkte: verlauf.punkte(sessionId) })
  bildVomStand(sessionId, id)
  const ziel = merk(sessionId).ziel
  if (ziel?.art === 'server' && (!laedtSelbst() || hoertNicht())) setTimeout(() => meldeVorschau({ was: 'laden', sessionId, art: 'server' }), 400)
  // Neue bzw. geaenderte HTML-Seite: zeigen, wenn noch nichts offen ist
  const seite = dateien.filter((d) => istSeite(d)).sort((a, b) => Number(/index\.html?$/i.test(b)) - Number(/index\.html?$/i.test(a)))[0]
  // War die zuerst gebaute Seite nur ein Teil (teil.html vor index.html), gilt die Startseite - ausser der Benutzer hat selbst gewaehlt
  if (!seite || (ziel && (ziel.art !== 'seite' || merk(sessionId).hand || !/(^|[\\/])index\.html?$/i.test(seite) || /(^|[\\/])index\.html?$/i.test(ziel.pfad ?? '')))) return
  try { if (brauchtServer(readFileSync(seite, 'utf8'))) return } catch { return }
  const z = dateiZiel(sessionId, seite)
  if (z) setzeZiel(sessionId, z, false)
}
// ---- Befehle: davor merken, danach nachsehen (preview-befehle.ts) ----
const wichtigFuer = (sessionId: string): string[] => [...(beobachter.sitzung === sessionId ? beobachter.dateien : []), ...verlauf.dateien(sessionId)]
/** Ordner des Chats, in denen Forge aendern darf; ein Ordner im anderen zaehlt einmal. */
const ordnerFuer = (sessionId: string): string[] => {
  const l = satz(sessionId).list().filter((f) => f.access === 'aendern').map((f) => f.path)
  return l.filter((p) => !l.some((q) => q !== p && !relative(q, p).startsWith('..') && !isAbsolute(relative(q, p))))
}
const nachsehen = new Map<string, Promise<void>>()
/** Auftraege, die Befehle ausgefuehrt haben: nur bei ihnen lohnt am Ende noch ein Blick (Prozesse im Hintergrund). */
const mitBefehl = new Set<string>()
async function nachBefehl(sessionId: string, command: string, runId?: string): Promise<void> {
  const eins = async (): Promise<void> => {
    const l = await befehle.nachher(sessionId, ordnerFuer(sessionId), wichtigFuer(sessionId))
    if (!l.length) return
    const davor = new Map(l.map((g) => [g.path, g.vorher]))
    const notiz = runId ? ablauf.nameFuer(runId) : null
    const dateien = l.map((g) => g.path)
    const p = verlauf.schritt(sessionId, { dateien, name: (da) => notiz ? `${notiz.replace(/^Bereich um /, '')} geändert` : punktName(l.filter((g) => da.includes(g.path)), command ? befehlsName(command) : ''), ...(runId ? { runId } : {}), vorher: (abs) => davor.get(abs)?.() })
    if (p) punktDa(sessionId, p.id, dateien)
  }
  // Ende eines Schritts und Ende eines Hintergrund-Befehls koennen zusammenfallen: nacheinander, sonst entstehen zwei halbe Punkte
  const n = (nachsehen.get(sessionId) ?? Promise.resolve()).then(eins).catch(() => undefined)
  nachsehen.set(sessionId, n)
  await n
}

function lausche(channel: string, payload: unknown): void {
  if (channel !== IPC.RUN_EVENT) return
  const e = payload as RunEvent
  if (!e) return
  ablauf.ereignis(e)
  if (e.type === 'file_changed') { imSchritt.set(e.runId, [...(imSchritt.get(e.runId) ?? []), { path: e.path, kind: e.kind }]); return }
  if (e.type === 'tool_result') {
    if (imSchritt.has(e.runId)) schrittFertig(e.runId)
    if (/^(run_command|run_background|read_output)$/.test(e.name)) {
      const sessionId = chatVon(e.runId)
      if (sessionId) for (const u of serverAdressen(e.output).slice(0, 4)) void pruefeServer(sessionId, u)
    }
    return
  }
  if (e.type === 'done' || (e.type === 'error' && e.fatal)) {
    schrittFertig(e.runId)
    const sessionId = chatVon(e.runId)
    if (sessionId) { setTimeout(() => spueleAufnahmen(sessionId), 60); if (mitBefehl.delete(e.runId)) void nachBefehl(sessionId, '', e.runId) }
  }
}

// ---- Notizen ----
const lies = (sessionId: string): NotizAblage => { const m = merk(sessionId); return { notizen: m.notizen ?? [], nummer: m.nummer ?? 0 } }
/** Quelldatei der Stelle (preview-quelle.ts); nur Dateien in den Ordnern des Chats zaehlen. */
async function quelleImProjekt(sessionId: string, n: SeitenNotiz): Promise<{ datei: string; zeile?: number; sicher: boolean } | undefined> {
  const w = satz(sessionId)
  const f = await findeQuelle({
    ordner: w.list().map((o) => o.path), ziel: zielVon(sessionId), seitenDatei: (url) => seiten.datei(url),
    lesbar: (abs) => { const i = pfadInfo(w, abs, 'lesen'); return i.ok ? i.abs : null },
    hole: async (url) => {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(2500), redirect: 'error' })
        if (!r.ok || Number(r.headers.get('content-length') ?? 0) > 5e6) { await r.body?.cancel(); return null }
        return await liesHoechstens(r, 5e6)
      } catch { return null }
    }
  }, n).catch(() => undefined)
  return f && { ...f, datei: zeigePfad(w, f.datei) }
}
async function packe(sessionId: string, n: SeitenNotiz): Promise<{ text: string; paths: string[] }> {
  const dir = join(verlauf.ordner(sessionId), 'notizen')
  mkdirSync(dir, { recursive: true })
  const sieht = await visionState(getSession(sessionId).model || undefined)
  const bilder: string[] = []
  const lege = (img: ChatImage | undefined, name: string): boolean => {
    if (!img) return false
    const von = join(dataDir(), 'attachments', img.file)
    if (!existsSync(von)) return false
    const nach = join(dir, `${name}.${img.file.split('.').pop()}`)
    copyFileSync(von, nach)
    bilder.push(nach)
    return true
  }
  const nachschlag = n.last ? n.re.filter((r) => r.me).at(-1)?.img : undefined
  const eigenesBild = lege(nachschlag ?? (n.last ? undefined : n.img), `Bild zu Notiz ${n.id}`)
  // den Ausschnitt nur schicken, wenn das Modell ihn auch sieht
  const bild = sieht && lege(n.foto, `Ausschnitt ${n.id}`)
  const quelle = await quelleImProjekt(sessionId, n)
  const datei = join(dir, notizDatei(n))
  writeFileSync(datei, notizAngaben(n, { ...(quelle ? { quelle } : {}), bild, eigenesBild, server: merk(sessionId).ziel?.art === 'server' }))
  return { text: n.last ?? n.text, paths: [datei, ...bilder] }
}
const ablauf = new NotizAblauf({
  lies,
  schreibe: (id, a) => merke(id, { notizen: a.notizen, nummer: a.nummer }),
  melde: (sessionId, notizen) => meldeVorschau({ was: 'notizen', sessionId, notizen }),
  laeuft: liveRunOf,
  packe,
  starte: (sessionId, userInput, attachments, lauf: NotizLauf) => {
    const s = getSession(sessionId)
    return startRun({ sessionId, userInput, mode: (lauf.mode as Mode | undefined) ?? s.mode, model: lauf.model || s.model || loadSettings().model.model, attachments }).runId
  },
  speise: (runId, text, attachments) => { const r = steerRun({ runId, text, attachments }); return r.ok ? r.id ?? null : null }
})

// ---- „Screenshot in den Chat“: eine Zeile im Verlauf; das Modell bekommt das Bild mit dem naechsten Auftrag ----
const wartendeAufnahmen = new Map<string, ChatMessage[]>()
function spueleAufnahmen(sessionId: string): void {
  const l = wartendeAufnahmen.get(sessionId)
  if (!l || liveRunOf(sessionId)) return
  wartendeAufnahmen.delete(sessionId)
  try { appendMessages(sessionId, l, null) } catch { /* Chat geloescht */ }
}

const Sid = z.string().min(1).max(100)
const Rect = z.object({ x: z.number().finite(), y: z.number().finite(), w: z.number().finite(), h: z.number().finite() })
const Img = z.object({ name: z.string().max(300), file: z.string().regex(/^[0-9a-f]{64}\.(png|jpg|gif|webp)$/), mime: z.string().max(40), w: z.number().optional(), h: z.number().optional(), tokens: z.number() })
const Kurz = (n: number): z.ZodString => z.string().max(n)
const StelleZ = z.object({ sel: Kurz(1000).optional(), n: Kurz(200), art: z.enum(['element', 'bereich', 'text']), doc: Rect, rel: Rect.optional(), tag: Kurz(60).optional(), t: Kurz(120).optional() })
const InfoZ = z.object({
  text: Kurz(1000).optional(), html: Kurz(4000).optional(), stile: z.record(z.string().max(60), z.string().max(200)).optional(), klasse: Kurz(200).optional(), id: Kurz(120).optional(),
  quelle: z.object({
    datei: Kurz(500), zeile: z.number().int().positive().optional(), name: Kurz(100).optional(), weitere: z.array(Kurz(500)).max(6).optional(), nah: z.boolean().optional(),
    gebaut: z.object({ url: Kurz(1000), zeile: z.number().int().positive(), spalte: z.number().int().positive() }).optional()
  }).optional(),
  rahmen: Kurz(1000).optional()
})
const Stand = z.enum(['offen', 'wartet', 'fertig', 'zu'])
const NotizZ = StelleZ.extend({
  id: z.number().int().positive(), text: Kurz(20_000), st: z.enum(['offen', 'wartet', 'arbeitet', 'fertig', 'zu']), at: z.number(), ort: Kurz(2000), seite: Kurz(300), img: Img.optional(), foto: Img.optional(), info: InfoZ.optional(),
  re: z.array(z.object({ me: z.boolean().optional(), t: Kurz(20_000), at: z.number().optional(), img: Img.optional() })).max(200), last: Kurz(20_000).optional(), runId: Kurz(100).optional(), geaendert: z.boolean().optional()
})
const OpZ = z.discriminatedUnion('op', [
  z.object({ op: z.literal('neu'), notiz: z.object({ stelle: StelleZ, text: Kurz(20_000), ort: Kurz(2000), seite: Kurz(300), img: Img.optional(), foto: Img.optional(), info: InfoZ.optional(), senden: z.boolean() }) }),
  z.object({ op: z.literal('text'), id: z.number(), text: Kurz(20_000) }),
  z.object({ op: z.literal('marke'), id: z.number(), stelle: StelleZ, foto: Img.optional(), info: InfoZ.optional(), ort: Kurz(2000).optional(), text: Kurz(20_000).optional(), img: Img.optional() }),
  z.object({ op: z.literal('nach'), id: z.number(), text: Kurz(20_000) }),
  z.object({ op: z.literal('stand'), staende: z.record(z.coerce.number(), Stand) }),
  z.object({ op: z.literal('weg'), id: z.number() }),
  z.object({ op: z.literal('zurueck'), notiz: NotizZ, platz: z.number() }),
  z.object({ op: z.literal('senden'), ids: z.array(z.number()).max(200).optional() })
])

/** Einmal beim Start (main/ipc.ts). */
export function registerVorschauIpc(dir: () => string): void {
  dataDir = dir
  seiten.onGeliefert = (_t, abs) => beobachter.dazu(abs)
  addSink(lausche)
  onRunFilesChanged((_runId, sessionId) => {
    try { if (verlauf.abgleich(sessionId, 'Änderung zurückgenommen')) meldeVorschau({ was: 'verlauf', sessionId, punkte: verlauf.punkte(sessionId) }) } catch { /* nur Anzeige */ }
  })
  setTimeout(() => befehle.leeren(), 0)
  befehlsHaken.vorher = async (runId) => {
    const id = chatVon(runId)
    if (!id) return
    mitBefehl.add(runId)
    await nachsehen.get(id)
    await befehle.vorher(id, ordnerFuer(id), { wichtig: wichtigFuer(id), web: !!merk(id).ziel })
  }
  befehlsHaken.nachher = async (runId, command) => { const id = chatVon(runId); if (id) await nachBefehl(id, command, runId) }
  sitzungsProzesse.beiEnde((id, command) => { try { void nachBefehl(id, command) } catch { /* Chat geloescht */ } })
  sitzungsProzesse.beiAdresse((sessionId, url) => { for (const u of serverAdressen(url)) void pruefeServer(sessionId, u) })
  setTimeout(() => { try { const da = new Set([...listSessions().map((s) => s.id), ...trashedSessionIds()]); if (da.size) verlauf.aufraeumen((id) => da.has(id)) } catch { /* beim naechsten Start */ } }, 20_000).unref?.()

  ipcMain.handle(IPC.VORSCHAU_STAND, (_e, id: unknown): VorschauStand => {
    const sessionId = Sid.parse(id)
    const w = satz(sessionId)
    const ziel = zielVon(sessionId)
    if (beobachter.sitzung !== sessionId) { beobachter.leeren(); beobachter.sitzung = sessionId }
    return {
      ziel, zu: !!merk(sessionId).zu, notizen: ablauf.liste(sessionId), punkte: verlauf.punkte(sessionId),
      seiten: ziel || getSession(sessionId).noFolder ? [] : findeSeiten(w.cwd).map((p) => zeigePfad(w, p))
    }
  })
  ipcMain.handle(IPC.VORSCHAU_OEFFNE, (_e, o: unknown) => {
    const { sessionId, adresse } = z.object({ sessionId: Sid, adresse: z.string().max(4096) }).parse(o)
    const a = liesAdresse(adresse)
    if (!a) return { fehler: 'Das verstehe ich nicht. Beispiele: localhost:5173 oder index.html' }
    if ('extern' in a) return { fehler: 'Hier erscheinen nur Seiten von diesem PC.', extern: a.extern }
    if ('server' in a) {
      const ziel: VorschauZiel = { art: 'server', url: a.server, label: kurzeAdresse(a.server) }
      setzeZiel(sessionId, ziel, true)
      return { ziel }
    }
    const w = satz(sessionId)
    const abs = aufloesen(w, a.datei)
    const ziel = abs ? dateiZiel(sessionId, abs) : null
    if (!ziel) return { fehler: 'Diese HTML-Datei gibt es in den Ordnern dieses Chats nicht.' }
    try { if (brauchtServer(readFileSync(ziel.pfad!, 'utf8'))) return { fehler: 'Diese Seite braucht einen Entwicklungsserver. Bitte Forge, ihn zu starten, dann erscheint sie hier.' } } catch { /* unten zeigen */ }
    setzeZiel(sessionId, ziel, true)
    return { ziel }
  })
  ipcMain.handle(IPC.VORSCHAU_ZU, (_e, o: unknown) => { const { sessionId, zu } = z.object({ sessionId: Sid, zu: z.boolean() }).parse(o); if (!!merk(sessionId).zu !== zu) merke(sessionId, { zu }) })
  ipcMain.handle(IPC.VORSCHAU_PUNKT, (_e, o: unknown): PunktAnsicht => {
    const { sessionId, id } = z.object({ sessionId: Sid, id: Sid }).parse(o)
    const ziel = zielVon(sessionId)
    if (ziel?.art === 'seite' && ziel.pfad) {
      const p = pfadInfo(satz(sessionId), ziel.pfad, 'lesen')
      if (!p.ok) return { satz: 'Der Ordner dieser Seite gehört nicht mehr zum Chat.' }
      const damals = verlauf.damals(sessionId, id, p.folder.path)
      const rel = relative(p.folder.path, ziel.pfad).replace(/\\/g, '/')
      if (damals.get(rel) === null) return { satz: 'Diese Seite gab es da noch nicht.' }
      return { url: seiten.adresse(p.folder.path, ziel.pfad, { key: `${sessionId}:${id}`, damals }) }
    }
    const jpg = verlauf.bildLesen(sessionId, id)
    return jpg ? { bild: `data:image/jpeg;base64,${jpg.toString('base64')}` } : { satz: 'Von diesem Stand gibt es kein Bild, weil die Vorschau da nicht offen war. „Ab hier weiter“ geht trotzdem.' }
  })
  ipcMain.handle(IPC.VORSCHAU_FOTO, async (_e, o: unknown) => {
    const { sessionId, rect, name, zweck } = z.object({ sessionId: Sid, rect: Rect.optional(), name: z.string().max(200).optional(), zweck: z.enum(['chat', 'notiz', 'verlauf']).optional() }).parse(o)
    const img = await aufnehmen(rect)
    if (!img) return null
    if (zweck === 'verlauf') { // „Vorher“ eines Entwicklungsservers: einmal, bevor Forge etwas geaendert hat
      if (!verlauf.letzter(sessionId) && merk(sessionId).ziel?.art === 'server') verlauf.bildAblegen(sessionId, VORHER, (img.getSize().width > 1200 ? img.resize({ width: 1200 }) : img).toJPEG(80))
      return null
    }
    return speichere(img, name ?? 'Screenshot')
  })
  ipcMain.handle(IPC.VORSCHAU_AUFNAHME, async (_e, o: unknown) => {
    const { sessionId } = z.object({ sessionId: Sid }).parse(o)
    const img = await aufnehmen()
    const ziel = merk(sessionId).ziel
    if (!img || !ziel) return null
    const { image } = await speichere(img, ziel.label)
    const msg: ChatMessage = { role: 'user', content: `${SCREENSHOT_TAG} ${ziel.label}`, createdAt: Date.now(), images: [image] }
    wartendeAufnahmen.set(sessionId, [...(wartendeAufnahmen.get(sessionId) ?? []), msg])
    spueleAufnahmen(sessionId)
    return { msg, wartet: wartendeAufnahmen.has(sessionId) }
  })
  ipcMain.handle(IPC.VORSCHAU_ZURUECK, (_e, o: unknown) => {
    const { sessionId, id } = z.object({ sessionId: Sid, id: Sid }).parse(o)
    if (liveRunOf(sessionId)) throw new Error('Gerade läuft ein Auftrag. Warte, bis er fertig ist, oder stoppe ihn.')
    const w = satz(sessionId)
    const r = verlauf.zurueck(sessionId, id, (abs) => pfadInfo(w, abs, 'aendern').ok)
    const dateien = r.dateien.map((p) => zeigePfad(w, p))
    if (dateien.length) merke(sessionId, { hinweis: `Der Benutzer hat diese Dateien auf einen früheren Stand („${kurz(r.name, 80)}“) zurückgesetzt: ${dateien.slice(0, 20).join(', ')}. Deine späteren Änderungen daran gelten nicht mehr – vor dem Weiterarbeiten neu lesen.` })
    meldeVorschau({ was: 'verlauf', sessionId, punkte: verlauf.punkte(sessionId) })
    meldeVorschau({ was: 'laden', sessionId, art: 'datei' })
    return { ...r, dateien, konflikte: r.konflikte.map((p) => zeigePfad(w, p)) }
  })
  ipcMain.handle(IPC.VORSCHAU_ZURUECK_WEG, (_e, o: unknown) => {
    const { sessionId, rueck } = z.object({ sessionId: Sid, rueck: Sid }).parse(o)
    if (liveRunOf(sessionId)) throw new Error('Gerade läuft ein Auftrag. Warte, bis er fertig ist, oder stoppe ihn.')
    const w = satz(sessionId)
    const r = verlauf.zurueckWeg(sessionId, rueck, (abs) => pfadInfo(w, abs, 'aendern').ok)
    merke(sessionId, { hinweis: undefined })
    meldeVorschau({ was: 'verlauf', sessionId, punkte: verlauf.punkte(sessionId) })
    meldeVorschau({ was: 'laden', sessionId, art: 'datei' })
    return { dateien: r.dateien.map((p) => zeigePfad(w, p)), konflikte: r.konflikte.map((p) => zeigePfad(w, p)) }
  })
  ipcMain.handle(IPC.VORSCHAU_NOTIZ, (_e, o: unknown) => {
    const { sessionId, op, lauf } = z.object({ sessionId: Sid, op: OpZ, lauf: z.object({ mode: z.enum(['auto', 'manual', 'accept_edits', 'plan']).optional(), model: z.string().max(300).optional() }).optional() }).parse(o)
    return ablauf.op(sessionId, op as NotizOp, lauf)
  })
  ipcMain.handle(IPC.VORSCHAU_ANTWORT, (e, o: unknown) => {
    const { id, ok, text, stumm } = z.object({ id: z.number().int(), ok: z.boolean(), text: z.string().max(20_000).optional(), stumm: z.boolean().optional() }).parse(o)
    const f = fragenVon(e.sender)
    if (id === 0) f?.alleAb() // gleich wird neu geladen: eine wartende Seite haelt das sonst auf
    else { f?.antworte(id, ok, text, stumm); nachAntwort(e.sender) }
  })
  ipcMain.handle(IPC.VORSCHAU_RUHE, async (e, o: unknown) => {
    Object.assign(ruhe, z.object({ an: z.boolean(), zu: z.boolean() }).parse(o))
    const g = gastVon(e.sender)
    const h = g && haengerVon.get(g)
    if (ruhe.zu && h?.haengt) await h.beendeWennStumm() // Reiter zu: eine haengende Seite rechnet keine Sekunde weiter
    await haltAn(g, sollRuhen())
  })
  ipcMain.handle(IPC.VORSCHAU_EXTERN, async (_e, o: unknown) => {
    const { sessionId, url } = z.object({ sessionId: Sid.optional(), url: z.string().max(4096).optional() }).parse(o)
    if (url) { if (!/^https?:\/\//i.test(url)) throw new Error('Nur Webadressen.'); return shell.openExternal(new URL(url).toString()) }
    const ziel = sessionId ? zielVon(sessionId) : null
    if (ziel?.art === 'server') return shell.openExternal(ziel.url)
    if (ziel?.pfad) { const f = await shell.openPath(resolve(ziel.pfad)); if (f) throw new Error(f) }
  })
}
/** Reiter zu bzw. gewechselt: keine Ordner mehr beobachten (beim naechsten Laden geht es von vorn los). */
export const vorschauRuht = (): void => beobachter.leeren()
