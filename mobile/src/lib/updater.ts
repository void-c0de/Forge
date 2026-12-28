// Welle 15 (Android-App): Auto-Update ueber das GitHub-Release "forge-remote" (manifest.json) - wie am PC (src/main/updater.ts).
// Ablauf: Release per GitHub-API holen (ohne Zugang, oder mit dem Lese-Token des Benutzers, falls er einen hat), manifest.json laden, Build mit dem
// eigenen vergleichen. "Jetzt aktualisieren": APK mit Fortschritt in den App-Cache laden (nativ: ForgeUpdatePlugin.java), Groesse +
// sha256 pruefen, dann den Android-Installationsdialog oeffnen (FileProvider + ACTION_VIEW). Android fragt einmal "Installieren?" -
// ganz still geht es unter Android nicht. Erlaubt Android der App das Installieren noch nicht ("Unbekannte Apps installieren"),
// kommt ein Hinweis mit Sprung in die Einstellung.
// Regel 5 (CLAUDE.md): Mit "Von selbst suchen" aus geht von selbst keine einzige Anfrage hinaus, nur auf Tippen; der Token geht nur an
// api.github.com (Weiterleitungen zur signierten Download-Adresse folgt die native Seite OHNE Token). Ohne Token, bei privatem Projekt (404),
// beim Abfragelimit und bei abgelehntem Token (401) gelten dieselben Regeln wie am PC (src/core/update-pause.ts).
// Ohne Capacitor-Import: testbar gegen ein Mock-GitHub mit einer Node-Attrappe der nativen Seite (mobile/test/welle15-app-updater.test.ts).
import { ERNEUERT_SATZ, limitEnde, limitSatz, lueckeNotiz, offenNotiz, pauseRest, ZUGANG_PAUSE_MS, ZUGANG_SATZ, type LimitKopf, type UpdatePause } from '../../../src/core/update-pause'
import { ausgabeText, HOTFIX_MAX, vergleicheAusgabe, type AusgabeOderBuild } from '../../../src/core/ausgabe'
import { NEWS, NEWS_MANIFEST_MAX, newerNews, parseNewsList, type NewsEntry } from './neuigkeiten'

export const UPDATE_REPO = 'void-c0de/Forge'
export const UPDATE_TAG = 'forge-remote'
export const GITHUB_API = 'https://api.github.com'
/** Pruefabstand der automatischen Pruefung (zusaetzlich kurz nach dem Start und beim Zurueckkehren in die App). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 3600_000
/** Erste automatische Pruefung kurz nach dem Start (der Start selbst bleibt frei). */
export const START_DELAY_MS = 15_000
/** Zeitlimit fuer Anfragen bzw. bis die Download-Antwort beginnt. */
export const REQUEST_TIMEOUT_MS = 30_000
/** Download haengt: so lange ohne neue Daten -> Abbruch (native Lese-Zeitgrenze). */
export const DOWNLOAD_IDLE_MS = 60_000
export const MANIFEST_MAX_BYTES = 1024 * 1024
/** Groesste erlaubte APK (die App hat ~10 MB) - schuetzt den Handy-Speicher vor einer kaputten manifest.json. */
export const APK_MAX_BYTES = 200 * 1024 * 1024
export const RELEASE_MAX_BYTES = 2 * 1024 * 1024
/** Laengster erlaubter Token (Fine-grained Tokens sind ~93 Zeichen). */
export const TOKEN_MAX_CHARS = 400
const PROGRESS_EVERY_MS = 250
/** Nur Release-Seiten auf github.com verlinken. */
const RELEASE_URL_RE = /^https:\/\/github\.com\/[^\s"'<>]+$/
/** APK-Dateiname aus der manifest.json (keine Pfade, Endung .apk - sonst nimmt Android sie nicht als Installationspaket). */
const APK_NAME_RE = /^[\w.-]{1,120}\.apk$/i

export const TOKEN_INVALID_MESSAGE = 'Update-Token abgelaufen oder ungültig – neuen eintragen (in den Einstellungen unter „App-Update“).'
/** GitHub zeigt das Projekt ohne Zugang (noch) nicht. */
export const ACCESS_MESSAGE = `${ZUGANG_SATZ} Eintragen: in den Einstellungen unter „App-Update“.`
export const NATIVE_ONLY_MESSAGE = 'Updates installieren geht nur in der Android-App (nicht im Browser).'
export const TIMEOUT_MESSAGE = 'GitHub antwortet nicht (Zeitlimit) – später erneut versuchen.'
export const PERMISSION_MESSAGE = 'Android muss Forge einmal erlauben, Apps zu installieren: „Einstellung öffnen“ tippen, bei Forge „Dieser Quelle vertrauen“ bzw. „Unbekannte Apps installieren“ einschalten und zurück in die App wechseln.'
export const INSTALL_PROMPT_MESSAGE = 'Android fragt jetzt „Installieren?“ – bestätigen. Danach ist die neue Version installiert (App neu öffnen).'

// ---------------------------------------------------------------------------
// Vertrag
// ---------------------------------------------------------------------------
export interface ManifestHistoryEntry { build: number; hotfix?: number; sha: string; date: string; changes: string[] }
/** manifest.json eines Releases (scripts/release-manifest.mjs; Vorlage UpdateManifestSchema in src/core/types.ts). */
export interface AppManifest {
  schemaVersion: number
  platform: 'windows' | 'linux' | 'android'
  build: number
  /** Welle 81: Hotfix zu diesem Build („Build 77 - Hotfix 1“, src/core/ausgabe.ts); fehlt = 0. */
  hotfix?: number
  sha: string
  date: string
  file: string
  size: number
  sha256: string
  changes: string[]
  history: ManifestHistoryEntry[]
  /** Welle 28: Neuigkeiten aus NEUIGKEITEN.json (neueste zuerst); fehlt in alten Manifesten. */
  neuigkeiten?: NewsEntry[]
}

/** Eigene Version (vite.config.ts: __FORGE_BUILD__/__FORGE_HOTFIX__/__FORGE_SHA__ aus der Android-Action; lokal gebaut = Build 0). */
export interface AppBuildInfo { build: number; hotfix?: number; sha: string }

/** Ein verfuegbares Update (neuerer Build im Release forge-remote). */
export interface AppOffer {
  build: number
  hotfix?: number
  sha: string
  date: string
  file: string
  size: number
  /** Aenderungen seit dem eigenen Build (neueste zuerst). */
  changes: string[]
  /** Der eigene Build ist aelter als der Verlauf reicht - es gab noch mehr Aenderungen. */
  olderOmitted: boolean
  /** Welle 28: Stichpunkte aller Updates, die neuer sind als die eingebauten Neuigkeiten (neueste zuerst). Fehlt = Commit-Liste. */
  news?: NewsEntry[]
  newsOlderOmitted?: boolean
  releaseUrl: string
}

/** idle | checking | downloading | verifying | ready (geladen + geprueft, wartet aufs Installieren) | installing (Android-Dialog offen) | error */
export type AppUpdatePhase = 'idle' | 'checking' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'error'

export interface AppUpdateStatus {
  current: AppBuildInfo
  /** Laeuft als Android-App (Installieren moeglich)? Im Browser/Mock: false. */
  native: boolean
  autoCheck: boolean
  /** Nie der Wert selbst. invalid = GitHub hat ihn abgelehnt (401); expiresAt = Ablaufdatum laut GitHub. */
  token: { set: boolean; invalid?: boolean; expiresAt?: string }
  /** GitHub hat zuletzt ohne Zugang geantwortet (Projekt oeffentlich): ein fehlender oder abgelehnter Token ist egal. */
  ohneZugang?: boolean
  phase: AppUpdatePhase
  available: AppOffer | null
  lastCheckAt: number
  /** ohne-token = ohne Zugang gefragt, GitHub zeigt das Projekt nicht (privat); warten = Abfragelimit ohne Zugang. Beides ist kein Fehler. */
  lastResult: 'none' | 'aktuell' | 'neu' | 'fehler' | 'ohne-token' | 'warten'
  message?: string
  progress?: { received: number; total: number }
  /** Android erlaubt der App das Installieren noch nicht -> Hinweis + "Einstellung öffnen". */
  needsPermission?: boolean
}

/** Antwort einer GET-Anfrage der nativen Seite (Weiterleitungen sind schon verfolgt - ohne Token). */
export interface NativeHttpResult {
  status: number; body: string; expiration?: string; rateRemaining?: string
  /** Kopfzeilen x-ratelimit-reset, retry-after und date. */
  rateReset?: string; retryAfter?: string; date?: string
  /** Die Antwort kam nach einer Weiterleitung (Download-Server), nicht von der API. */
  redirected?: boolean
}

/**
 * Native Seite (ForgeUpdatePlugin.java; im Test eine Node-Attrappe). Fehler tragen einen code:
 * NETWORK, TIMEOUT, STALLED, CANCELLED, TOO_LARGE, NO_SPACE, INSECURE_URL, HTTP_<status>, DL_<status>, NO_PERMISSION, HASH_MISMATCH,
 * NOT_FOUND, UNSUPPORTED, BAD_NAME, IO.
 */
export interface UpdateNative {
  readonly available: boolean
  /** GET mit Token nur fuer die erste Adresse; Weiterleitungen ohne Token (nur https). Body hoechstens maxBytes. */
  request(o: { url: string; token: string; accept: string; timeoutMs: number; maxBytes: number }): Promise<NativeHttpResult>
  /** Laedt in den App-Cache (cacheDir/updates/<fileName>), rechnet sha256 mit; mehr als size Bytes = TOO_LARGE. */
  download(o: { url: string; token: string; fileName: string; size: number; timeoutMs: number; idleMs: number }, onProgress: (received: number, total: number) => void): Promise<{ path: string; size: number; sha256: string }>
  /** Laufenden Download abbrechen (Datei wird geloescht). */
  cancel(): Promise<void>
  /** Datei aus dem Update-Ordner loeschen. */
  discard(path: string): Promise<void>
  /** Update-Ordner leeren, ausser keep; kept = keep ist noch da. */
  cleanup(keep?: string): Promise<{ kept: boolean }>
  /** Darf die App Pakete installieren ("Unbekannte Apps installieren")? */
  canInstall(): Promise<boolean>
  /** Einstellung "Unbekannte Apps installieren" fuer Forge oeffnen. */
  openInstallSettings(): Promise<void>
  /** Prueft sha256 erneut und oeffnet den Android-Installationsdialog. */
  install(o: { path: string; sha256: string }): Promise<void>
}

/** Geladene, gepruefte APK (ueberlebt einen Neustart der App, z. B. wenn Android sie beim Erteilen der Erlaubnis beendet). */
export interface PendingApk { path: string; sha256: string; offer: AppOffer }

export interface AppUpdaterDeps {
  current: AppBuildInfo
  native: UpdateNative
  token(): string
  autoCheck(): boolean
  onStatus(s: AppUpdateStatus): void
  savePending(p: PendingApk | null): Promise<void>
  loadPending(): Promise<PendingApk | null>
  /** Gemerkte Pause der automatischen Suche ohne Zugang (ueberlebt einen Neustart der App). */
  pause?(): UpdatePause | null
  setPause?(p: UpdatePause | null): Promise<void>
  apiBase?: string
  repo?: string
  now?(): number
  requestTimeoutMs?: number
  log?(m: string): void
  /** Welle 28: Stand der eingebauten Neuigkeiten (Standard: neuester Eintrag aus NEUIGKEITEN.json; Tests setzen ihn). */
  ownNews?: { id: string; datum: string }
}

// ---------------------------------------------------------------------------
// Reine Hilfsfunktionen (Unit-Tests) - gleiche Regeln wie am PC
// ---------------------------------------------------------------------------
/** Gleicher Commit (kurz oder lang geschrieben)? */
export function sameSha(a: string, b: string): boolean {
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  if (x.length < 7 || y.length < 7) return false
  return x.startsWith(y) || y.startsWith(x)
}

/** Ist das Release neuer als dieser Build? (hoehere Nummer - Build, dann Hotfix - und anderer Commit) */
export function isNewer(m: AppBuildInfo, cur: AppBuildInfo): boolean {
  return vergleicheAusgabe(m, cur) > 0 && !sameSha(m.sha, cur.sha)
}

/** Aenderungen seit dem eigenen Build aus dem Verlauf des Manifests (neueste zuerst, ohne Doppelte). */
export function offerChanges(m: AppManifest, cur: AusgabeOderBuild): { changes: string[]; olderOmitted: boolean } {
  const hist = m.history.length ? m.history : [{ build: m.build, hotfix: m.hotfix, sha: m.sha, date: m.date, changes: m.changes }]
  const newer = hist.filter((h) => vergleicheAusgabe(h, cur) > 0).sort((a, b) => vergleicheAusgabe(b, a))
  const seen = new Set<string>()
  const changes: string[] = []
  for (const h of newer) for (const c of h.changes) if (!seen.has(c)) { seen.add(c); changes.push(c) }
  return { changes: changes.slice(0, 120), olderOmitted: vergleicheAusgabe(cur, 0) === 0 || !hist.some((h) => vergleicheAusgabe(h, cur) <= 0) }
}

/** Welle 28: Neuigkeiten fuer die Update-Karte (wie offerNews am PC): Eintraege neuer als der eigene Stand; altes Manifest = leer. */
export function offerNews(m: AppManifest, own: { id: string; datum: string }): { news: NewsEntry[]; newsOlderOmitted: boolean } {
  const r = newerNews(m.neuigkeiten ?? [], own.id, own.datum)
  return { news: r.entries, newsOlderOmitted: r.olderOmitted && r.entries.length > 0 }
}

/** Ablaufdatum aus dem GitHub-Kopf "github-authentication-token-expiration" als ISO. */
export function parseTokenExpiry(h: string | null | undefined): string | undefined {
  if (!h) return undefined
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/.exec(h.trim())
  if (!m) return undefined
  const tz = !m[3] || m[3] === 'UTC' || m[3] === 'Z' ? 'Z' : m[3].includes(':') ? m[3] : `${m[3].slice(0, 3)}:${m[3].slice(3)}`
  const d = new Date(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}${tz}`)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

/** Verstaendliche Meldung zu einer GitHub-Antwort mit Fehlerstatus. */
export function githubError(status: number, rateRemaining: string | undefined, what: string): { message: string; tokenInvalid?: boolean } {
  if (status === 401) return { message: TOKEN_INVALID_MESSAGE, tokenInvalid: true }
  if (status === 404) return { message: `${what} nicht gefunden: Release „${UPDATE_TAG}“ fehlt, oder der Token darf ${UPDATE_REPO} nicht lesen (beim Token „Only select repositories: Forge“ und „Contents: Read-only“ wählen).` }
  if (status === 403 || status === 429) {
    if (rateRemaining === '0' || status === 429) return { message: 'GitHub-Abfragelimit erreicht – die App versucht es später erneut.' }
    return { message: 'GitHub verweigert den Zugriff – beim Token „Contents: Read-only“ für das Repository Forge erlauben.' }
  }
  if (status >= 500) return { message: `GitHub antwortet gerade nicht (Fehler ${status}) – später erneut versuchen.` }
  return { message: `GitHub-Fehler ${status} bei ${what}.` }
}

/** Token pruefen: kein Leerraum, nur druckbare ASCII-Zeichen, nicht zu lang. '' = loeschen. (wie src/main/updater-wire.ts) */
export function normalizeToken(raw: string): string {
  const t = String(raw ?? '').trim()
  if (!t) return ''
  if (/\s/.test(t)) throw new Error('Der Token enthält Leerzeichen oder Zeilenumbrüche – bitte nur den Token einfügen (beginnt mit github_pat_).')
  if (t.length > TOKEN_MAX_CHARS) throw new Error('Der Token ist zu lang – bitte nur den Token einfügen (beginnt mit github_pat_).')
  if (!/^[\x21-\x7e]+$/.test(t)) throw new Error('Der Token enthält unsichtbare oder ungültige Zeichen – bitte direkt aus GitHub kopieren (nur Buchstaben, Ziffern und _, beginnt mit github_pat_).')
  return t
}

const strList = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max).map((s) => s.slice(0, 2000)) : []
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min
const mitHotfix = (v: unknown): { hotfix?: number } => (isInt(v, 1) && v <= HOTFIX_MAX ? { hotfix: v } : {})

/** manifest.json pruefen (Vorlage: UpdateManifestSchema). Unbekanntes Format = null. */
export function parseManifest(raw: unknown): AppManifest | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (!isInt(o['schemaVersion'], 1) || !isInt(o['build'], 1) || !isInt(o['size'], 1)) return null
  const platform = o['platform']
  if (platform !== 'windows' && platform !== 'linux' && platform !== 'android') return null
  const sha = o['sha']
  const sha256 = o['sha256']
  const file = o['file']
  if (typeof sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(sha)) return null
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) return null
  if (typeof file !== 'string' || !file || file.length > 200 || /[/\\]/.test(file)) return null
  const history: ManifestHistoryEntry[] = []
  if (Array.isArray(o['history'])) {
    for (const h of o['history'].slice(0, 50)) {
      if (!h || typeof h !== 'object') continue
      const e = h as Record<string, unknown>
      if (!isInt(e['build'], 0) || typeof e['sha'] !== 'string') continue
      history.push({ build: e['build'], ...mitHotfix(e['hotfix']), sha: e['sha'].slice(0, 64), date: typeof e['date'] === 'string' ? e['date'].slice(0, 64) : '', changes: strList(e['changes'], 200) })
    }
  }
  return {
    schemaVersion: o['schemaVersion'] as number, platform, build: o['build'] as number, ...mitHotfix(o['hotfix']), sha, date: typeof o['date'] === 'string' ? o['date'].slice(0, 64) : '',
    file, size: o['size'] as number, sha256, changes: strList(o['changes'], 200), history,
    ...(o['neuigkeiten'] && typeof o['neuigkeiten'] === 'object' ? { neuigkeiten: parseNewsList(o['neuigkeiten'], NEWS_MANIFEST_MAX) } : {})
  }
}

interface Release { htmlUrl: string; assets: { name: string; url: string; size: number }[] }

/** Antwort von GET /releases/tags/<tag> lesen (nur die noetigen Felder). */
export function parseRelease(body: string): Release | null {
  let raw: unknown
  try { raw = JSON.parse(body) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const htmlUrl = typeof o['html_url'] === 'string' && RELEASE_URL_RE.test(o['html_url']) ? o['html_url'] : ''
  const assets: Release['assets'] = []
  if (Array.isArray(o['assets'])) {
    for (const a of o['assets']) {
      if (!a || typeof a !== 'object') continue
      const x = a as Record<string, unknown>
      if (typeof x['name'] !== 'string' || typeof x['url'] !== 'string') continue
      assets.push({ name: x['name'], url: x['url'], size: typeof x['size'] === 'number' ? x['size'] : 0 })
    }
  }
  return { htmlUrl, assets }
}

/** Fehlercode der nativen Seite (Capacitor: error.code). */
export function nativeCode(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code
  return typeof c === 'string' ? c : ''
}

/** Deutsche Meldung zu einem Fehler der nativen Seite. */
export function nativeMessage(e: unknown, what: string): { message: string; tokenInvalid?: boolean; cancelled?: boolean } {
  const code = nativeCode(e)
  const http = /^HTTP_(\d{3})$/.exec(code)
  if (http) {
    const st = Number(http[1])
    if (st === 404 && what === 'Download') return { message: 'Die Update-Datei ist im Release nicht mehr vorhanden (inzwischen neu gebaut?) – bitte „Jetzt suchen“ und erneut versuchen.' }
    return githubError(st, undefined, what)
  }
  const dl = /^DL_(\d{3})$/.exec(code)
  if (dl) return { message: `Download fehlgeschlagen (Fehler ${dl[1]}) – später erneut versuchen.` }
  switch (code) {
    case 'CANCELLED': return { message: 'Update abgebrochen.', cancelled: true }
    case 'TIMEOUT': return { message: TIMEOUT_MESSAGE }
    case 'STALLED': return { message: `Der Download hängt (${Math.round(DOWNLOAD_IDLE_MS / 1000)} s ohne Daten) – später erneut versuchen.` }
    case 'NETWORK': return { message: 'GitHub ist nicht erreichbar – keine Internetverbindung?' }
    case 'NO_SPACE': return { message: 'Nicht genug Speicherplatz auf dem Handy für das Update – Platz schaffen und erneut versuchen.' }
    case 'TOO_LARGE': return { message: what === 'Download' ? 'Die Datei ist größer als angekündigt – Download verworfen.' : `${what} ist zu groß – abgebrochen.` }
    case 'INSECURE_URL': return { message: 'Unsichere Download-Adresse abgelehnt.' }
    case 'HASH_MISMATCH': return { message: 'Prüfsumme stimmt nicht – Download verworfen, nichts wurde installiert.' }
    case 'NOT_FOUND': return { message: 'Die geladene Update-Datei fehlt (App-Speicher geleert?) – bitte erneut „Jetzt aktualisieren“.' }
    case 'NO_PERMISSION': return { message: PERMISSION_MESSAGE }
    case 'UNSUPPORTED': return { message: 'Diese Android-Version (älter als 7) kann die App nicht selbst installieren – die APK bitte über die Release-Seite laden.' }
    case 'BAD_NAME': return { message: 'Ungültiger Dateiname im Release – abgebrochen.' }
    default: {
      const m = (e as Error)?.message
      return { message: m ? `${what} fehlgeschlagen: ${m}` : `${what} fehlgeschlagen.` }
    }
  }
}

class UpdateError extends Error {
  /** ruhig: kein Fehler, sondern ein Grund zu warten (src/core/update-pause.ts); luecke = das Release wird gerade erneuert. */
  constructor(message: string, public tokenInvalid = false, public upToDate = false, public cancelled = false, public ruhig?: 'zugang' | 'limit' | 'luecke') { super(message) }
}
/** Womit die App gerade bei GitHub anfragt (wie am PC): mit dem Zugang des Benutzers, sonst ohne. Lehnt GitHub ihn ab, geht es fuer den
 *  Rest des Vorgangs ohne weiter (token leer). */
interface Ausweis {
  token: string
  /** GitHub hat den Zugang des Benutzers abgelehnt (401). */
  abgelehnt?: boolean
  /** GitHub hat ohne Zugang geantwortet: das Projekt ist oeffentlich. */
  offen?: boolean
}
const toUpdateError = (e: unknown, what: string): UpdateError => {
  if (e instanceof UpdateError) return e
  const m = nativeMessage(e, what)
  return new UpdateError(m.message, !!m.tokenInvalid, false, !!m.cancelled)
}

interface ReleaseOffer { manifest: AppManifest; fileUrl: string; releaseUrl: string }

// ---------------------------------------------------------------------------
// Updater
// ---------------------------------------------------------------------------
export class AppUpdater {
  private phase: AppUpdatePhase = 'idle'
  private available: AppOffer | null = null
  private pending: ReleaseOffer | null = null
  private ready: PendingApk | null = null
  private lastCheckAt = 0
  private lastResult: AppUpdateStatus['lastResult'] = 'none'
  private message: string | undefined
  private progress: AppUpdateStatus['progress']
  private tokenInvalid = false
  private expiresAt: string | undefined
  private needsPermission = false
  /** "Einstellung öffnen" getippt: beim Zurueckkehren (resume) mit Erlaubnis gleich installieren. */
  private awaitingSettings = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private inflight: Promise<AppUpdateStatus> | null = null
  private job: Promise<void> | null = null
  private lastProgressAt = 0
  private cancelled = false
  /** Laufendes resume(): Android meldet die Rueckkehr doppelt (visibilitychange + appStateChange) - nur einmal auswerten. */
  private resuming: Promise<void> | null = null
  /** Installationsdialog wird gerade geoeffnet (Doppeltipp/doppeltes resume -> nur ein Dialog). */
  private launching = false
  /** GitHub hat zuletzt ohne Zugang geantwortet (Projekt oeffentlich) - dann ist ein fehlender oder abgelehnter Zugang egal. */
  private ohneZugang = false
  private pause: UpdatePause | null = null
  private pauseGelesen = false
  /** Angaben zum Limit aus der letzten API-Antwort (der Download meldet nur den Status). */
  private limitKopf: LimitKopf = {}

  constructor(private deps: AppUpdaterDeps) {}

  private get api(): string { return (this.deps.apiBase ?? GITHUB_API).replace(/\/+$/, '') }
  private get repo(): string { return this.deps.repo ?? UPDATE_REPO }
  private get native(): UpdateNative { return this.deps.native }
  private get timeoutMs(): number { return this.deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS }
  private now(): number { return this.deps.now?.() ?? Date.now() }
  private log(m: string): void { this.deps.log?.(`[update] ${m}`) }

  status(): AppUpdateStatus {
    return {
      current: this.deps.current,
      native: this.native.available,
      autoCheck: this.deps.autoCheck(),
      token: { set: !!this.deps.token(), ...(this.tokenInvalid ? { invalid: true } : {}), ...(this.expiresAt ? { expiresAt: this.expiresAt } : {}) },
      ...(this.ohneZugang ? { ohneZugang: true } : {}),
      phase: this.phase,
      available: this.available,
      lastCheckAt: this.lastCheckAt,
      lastResult: this.lastResult,
      ...(this.message ? { message: this.message } : {}),
      ...(this.progress ? { progress: this.progress } : {}),
      ...(this.needsPermission ? { needsPermission: true } : {})
    }
  }

  private emit(): AppUpdateStatus {
    const s = this.status()
    try { this.deps.onStatus(s) } catch { /* Oberflaeche weg */ }
    return s
  }

  /** Laedt, prueft oder installiert gerade? (dann keine Pruefung) */
  get busy(): boolean {
    return this.phase === 'downloading' || this.phase === 'verifying' || this.phase === 'installing'
  }

  // ---- Zeitplan ----
  /** Automatische Pruefung erlaubt? Schalter an und in der Android-App; ein Token ist nicht noetig. */
  autoAllowed(): boolean {
    return this.deps.autoCheck() && this.native.available
  }

  /** Pausen gelten nur fuer Anfragen ohne Zugang. */
  private pauseMs(): number { return this.deps.token() ? 0 : pauseRest(this.pause, this.now()) }

  /** Abstand bis zur naechsten automatischen Pruefung: sechs Stunden, oder so lange die Pause noch dauert. */
  private naechste(): number { return this.pauseMs() || UPDATE_CHECK_INTERVAL_MS }

  private setPause(p: UpdatePause | null): void {
    if (!p && !this.pause) return
    this.pause = p
    void this.deps.setPause?.(p).catch((e: unknown) => this.log(`Pause nicht gespeichert: ${(e as Error)?.message ?? e}`))
  }

  /** Neustart waehrend einer Pause: Stand von vorhin zeigen, erst danach wieder fragen. */
  private pauseLaden(): void {
    if (this.pauseGelesen) return
    this.pauseGelesen = true
    this.pause = this.deps.pause?.() ?? null
    const p = this.pause
    if (!p || !this.pauseMs() || this.lastResult !== 'none') return // geladene APK wartet: die ist wichtiger
    this.lastCheckAt = p.seit
    this.lastResult = p.grund === 'limit' ? 'warten' : 'ohne-token'
    this.message = p.grund === 'limit' ? limitSatz(p.bis, this.now()) : ACCESS_MESSAGE
  }

  /**
   * App-Start: geladene APK eines frueheren Starts wiederherstellen (Android beendet die App u. U., wenn man ihr das
   * Installieren erlaubt) bzw. Reste loeschen (nach erfolgreicher Installation), dann erste Pruefung nach START_DELAY_MS.
   */
  async start(): Promise<void> {
    if (this.native.available) {
      try {
        const p = await this.deps.loadPending()
        if (p && isNewer(p.offer, this.deps.current)) {
          const { kept } = await this.native.cleanup(p.path)
          if (kept) {
            this.ready = p
            this.available = p.offer
            this.phase = 'ready'
            this.lastResult = 'neu'
            this.message = 'Update geladen und geprüft – „Installieren“ tippen.'
          } else await this.deps.savePending(null)
        } else {
          if (p) await this.deps.savePending(null)
          await this.native.cleanup()
        }
      } catch (e) { this.log(`Aufraeumen fehlgeschlagen: ${(e as Error)?.message ?? e}`) }
    }
    this.pauseLaden()
    this.emit()
    this.reschedule(Math.max(START_DELAY_MS, this.pauseMs()))
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private reschedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.autoAllowed()) return
    this.timer = setTimeout(() => { this.timer = null; void this.autoTick() }, Math.max(0, ms))
  }

  private async autoTick(): Promise<void> {
    if (!this.autoAllowed()) return
    if (!this.pauseMs() && !this.busy) await this.check() // Pause: inzwischen von Hand gesucht, GitHub hat eine neue Zeit genannt
    this.reschedule(this.naechste())
  }

  /**
   * App wieder im Vordergrund: Installationsdialog geschlossen ohne Installation -> wieder "Installieren"; aus der Einstellung
   * zurueck -> Erlaubnis neu pruefen (mit Erlaubnis gleich weiter); faellige automatische Pruefung nachholen (Timer schlafen
   * im Hintergrund).
   */
  resume(): Promise<void> {
    if (this.resuming) return this.resuming
    this.resuming = this.doResume().finally(() => { this.resuming = null })
    return this.resuming
  }

  private async doResume(): Promise<void> {
    if (this.phase === 'installing' && this.ready && !this.launching) {
      this.phase = 'ready'
      this.message = 'Noch nicht installiert – „Installieren“ tippen und im Android-Dialog bestätigen.'
    }
    if (this.phase === 'ready' && this.needsPermission) {
      const ok = await this.native.canInstall().catch(() => false)
      if (ok) {
        this.needsPermission = false
        if (this.awaitingSettings) { this.awaitingSettings = false; await this.launchInstall(); return }
        this.message = 'Erlaubt – jetzt „Installieren“ tippen.'
      }
    }
    this.emit()
    if (this.autoAllowed() && !this.busy && !this.inflight && !this.pauseMs() && this.now() - this.lastCheckAt >= UPDATE_CHECK_INTERVAL_MS) {
      await this.check()
      this.reschedule(this.naechste())
    }
  }

  /** Schalter "Automatisch nach Updates suchen" geaendert. */
  settingsChanged(): AppUpdateStatus {
    if (this.autoAllowed()) {
      const due = this.lastCheckAt ? Math.max(0, this.lastCheckAt + UPDATE_CHECK_INTERVAL_MS - this.now()) : 2_000
      if (!this.timer) this.reschedule(Math.max(due, this.pauseMs()))
    } else this.reschedule(0)
    return this.emit()
  }

  /** Token neu eingetragen oder geloescht. Neuer Token -> sofort pruefen (zeigt auch gleich, ob er gilt). Geloescht -> gleich ohne ihn
   *  pruefen, ausser die automatische Suche ist aus. */
  async tokenChanged(): Promise<AppUpdateStatus> {
    if (this.inflight) await this.inflight.catch(() => undefined)
    this.tokenInvalid = false
    this.expiresAt = undefined
    this.ohneZugang = false
    const da = !!this.deps.token()
    if (da || this.pause?.grund !== 'limit') this.setPause(null)
    if (!da) {
      if (!this.busy && !this.ready) { this.available = null; this.pending = null }
      if (!this.autoAllowed()) {
        if (!this.busy && !this.ready) { this.lastResult = 'none'; this.message = undefined }
        this.reschedule(0)
        return this.emit()
      }
    }
    const s = await this.check()
    this.reschedule(this.naechste())
    return s
  }

  // ---- Pruefen ----
  /** "Jetzt suchen" bzw. geplante Pruefung, mit oder ohne Token. */
  check(): Promise<AppUpdateStatus> {
    if (this.inflight) return this.inflight
    if (this.busy) return Promise.resolve(this.emit())
    this.inflight = this.doCheck().finally(() => {
      this.inflight = null
      if (this.timer) this.reschedule(this.naechste()) // von Hand gesucht: der Zeitplan richtet sich nach dieser Antwort
    })
    return this.inflight
  }

  private async doCheck(): Promise<AppUpdateStatus> {
    if (!this.native.available) {
      this.lastResult = 'fehler'
      this.message = NATIVE_ONLY_MESSAGE
      return this.emit()
    }
    this.pauseLaden()
    const a: Ausweis = { token: this.deps.token() }
    const limit = this.limitAktiv(a)
    if (limit) {
      this.merkeFehler(limit)
      if (this.phase === 'error') this.phase = 'idle'
      return this.emit()
    }
    const before = this.phase
    this.phase = 'checking'
    this.emit()
    let next: AppUpdatePhase = before === 'ready' ? 'ready' : 'idle'
    try {
      const offer = await this.fetchOffer(a)
      const m = offer.manifest
      if (isNewer(m, this.deps.current)) {
        if (this.ready && vergleicheAusgabe(this.ready.offer, m) !== 0) {
          // Inzwischen gibt es etwas Neueres als die geladene APK: die alte verwerfen
          await this.dropReady()
          next = 'idle'
        }
        if (!this.ready) this.setOffer(offer)
        else this.pending = offer
        this.lastResult = 'neu'
        this.message = this.ready ? 'Update geladen und geprüft – „Installieren“ tippen.' : `${ausgabeText(m)} ist verfügbar.`
      } else {
        if (this.ready) await this.dropReady()
        next = 'idle'
        this.available = null
        this.pending = null
        this.lastResult = 'aktuell'
        this.message = this.deps.current.build > 0 ? `Die App ist aktuell (${ausgabeText(this.deps.current)}).` : `Die App ist auf dem Stand von ${ausgabeText(m)}.`
      }
    } catch (e) {
      const err = toUpdateError(e, 'Prüfung')
      this.lastResult = 'fehler'
      this.message = err.message
      this.merkeFehler(err)
      if (err.ruhig === 'zugang' && !this.ready) { this.available = null; this.pending = null } // ohne Zugang auch nicht zu laden
      this.log(`${err.ruhig ? 'Pruefung wartet' : 'Pruefung fehlgeschlagen'}: ${err.message}`)
    } finally {
      this.lastCheckAt = this.now()
    }
    if (this.phase === 'checking') this.phase = next
    return this.emit()
  }

  /** Was eine Antwort von GitHub fuer Zugang, Pause und Anzeige heisst (Pruefen und Installieren). */
  private merkeFehler(e: UpdateError): void {
    if (e.tokenInvalid) this.tokenInvalid = true
    if (e.tokenInvalid || e.ruhig === 'zugang') this.ohneZugang = false
    if (!e.ruhig) return
    this.lastResult = e.ruhig === 'zugang' ? 'ohne-token' : 'warten'
    this.message = e.message
    if (e.ruhig === 'luecke') this.ohneZugang = true
    if (e.ruhig === 'zugang') this.setPause({ grund: 'zugang', seit: this.now(), bis: this.now() + ZUGANG_PAUSE_MS })
  }

  /** Ohne Zugang und GitHub hat eine Zeit genannt: bis dahin keine Anfrage. */
  private limitAktiv(a: Ausweis): UpdateError | null {
    if (a.token || this.pause?.grund !== 'limit' || !pauseRest(this.pause, this.now())) return null
    return new UpdateError(limitSatz(this.pause.bis, this.now()), false, false, false, 'limit')
  }

  /** Mit dem Zugang fragen; lehnt GitHub ihn ab (401: abgelaufen, geloescht), einmal ohne ihn - und fuer den Rest des Vorgangs dabei bleiben. */
  private async mitZugang<T>(a: Ausweis, los: (token: string) => Promise<T>, abgelehnt: (r: T | null, e: unknown) => boolean): Promise<T> {
    const einmal = (): Promise<T> => {
      const limit = this.limitAktiv(a)
      return limit ? Promise.reject(limit) : los(a.token)
    }
    if (!a.token) return einmal()
    try {
      const r = await einmal()
      if (!abgelehnt(r, null)) return r
    } catch (e) {
      if (!abgelehnt(null, e)) throw e
    }
    a.token = ''
    a.abgelehnt = true
    return einmal()
  }

  /** Meldung zu einer Antwort der API mit Fehlerstatus ohne Zugang: ruhig (Projekt noch privat, Limit, Release wird erneuert). null = wie mit Zugang. */
  private ohneZugangFehler(status: number, a: Ausweis, what: string): UpdateError | null {
    if (a.token) return null
    if (status === 403 || status === 429) {
      const bis = limitEnde(this.limitKopf, this.now())
      this.setPause({ grund: 'limit', seit: this.now(), bis, ...(a.offen || this.pause?.offen ? { offen: true } : {}) })
      return new UpdateError(limitSatz(bis, this.now()), false, false, false, 'limit')
    }
    if (status === 404 && what !== 'Download') {
      const luecke = lueckeNotiz(a.offen && !this.pause?.offen ? offenNotiz(this.now()) : this.pause, this.now())
      if (luecke) { this.setPause(luecke); return new UpdateError(ERNEUERT_SATZ, false, false, false, 'luecke') }
    }
    if ((status === 401 || status === 404) && !a.offen) return a.abgelehnt ? new UpdateError(TOKEN_INVALID_MESSAGE, true) : new UpdateError(ACCESS_MESSAGE, false, false, false, 'zugang')
    if (status === 404 && what !== 'Download') return new UpdateError(`${what} nicht gefunden: Das Release „${UPDATE_TAG}“ ist unvollständig – später erneut suchen.`)
    return null
  }

  private async get(url: string, a: Ausweis, accept: string, what: string, maxBytes: number): Promise<NativeHttpResult> {
    let r: NativeHttpResult
    try {
      r = await this.mitZugang(a, async (token) => {
        const x = await this.native.request({ url, token, accept, timeoutMs: this.timeoutMs, maxBytes })
        const exp = parseTokenExpiry(x.expiration)
        if (exp) this.expiresAt = exp
        this.limitKopf = { retryAfter: x.retryAfter, reset: x.rateReset, datum: x.date }
        return x
      }, (x) => x?.status === 401 && !x.redirected)
    } catch (e) {
      throw toUpdateError(e, what)
    }
    const ok = r.status >= 200 && r.status < 300
    if (!a.token && (ok || r.redirected)) a.offen = true
    if (ok) return r
    if (r.redirected && what !== 'Release') throw toUpdateError(Object.assign(new Error(), { code: `DL_${r.status}` }), what)
    const ruhig = this.ohneZugangFehler(r.status, a, what)
    if (ruhig) throw ruhig
    const g = githubError(r.status, r.rateRemaining, what)
    throw new UpdateError(g.message, !!g.tokenInvalid)
  }

  /** Asset-Adressen muessen auf der GitHub-API liegen - sonst ginge der Token an einen fremden Server. */
  private checkAssetUrl(url: string): void {
    if (!url.startsWith(`${this.api}/`)) throw new UpdateError('Unerwartete Download-Adresse im Release – abgebrochen.')
  }

  /** Release + manifest.json holen und pruefen (APK vorhanden, Groesse passt, Adresse auf der API). */
  private async fetchOffer(a: Ausweis): Promise<ReleaseOffer> {
    const res = await this.get(`${this.api}/repos/${this.repo}/releases/tags/${UPDATE_TAG}`, a, 'application/vnd.github+json', 'Release', RELEASE_MAX_BYTES)
    const release = parseRelease(res.body)
    if (!release) throw new UpdateError('Unerwartete Antwort von GitHub (Release).')
    const ma = release.assets.find((x) => x.name === 'manifest.json')
    if (!ma) throw new UpdateError(`Das Release „${UPDATE_TAG}“ hat noch keine manifest.json (älterer Build) – nach dem nächsten Build der App klappt die Prüfung.`)
    if (ma.size > MANIFEST_MAX_BYTES) throw new UpdateError('manifest.json ist zu groß – abgebrochen.')
    this.checkAssetUrl(ma.url)
    const mres = await this.get(ma.url, a, 'application/octet-stream', 'manifest.json', MANIFEST_MAX_BYTES)
    let raw: unknown
    try { raw = JSON.parse(mres.body) } catch { throw new UpdateError('manifest.json ist kein gültiges JSON.') }
    const manifest = parseManifest(raw)
    if (!manifest) throw new UpdateError('manifest.json hat ein unbekanntes Format – bitte die App von Hand aktualisieren (Release-Seite).')
    if (manifest.platform !== 'android') throw new UpdateError(`manifest.json gehört zu „${manifest.platform}“, nicht zur Android-App.`)
    if (manifest.size > APK_MAX_BYTES) throw new UpdateError(`Die Update-Datei ist laut manifest.json ${Math.round(manifest.size / 1048576)} MB groß – das ist keine Forge-App (höchstens ${APK_MAX_BYTES / 1048576} MB), abgebrochen.`)
    if (!APK_NAME_RE.test(manifest.file)) throw new UpdateError(`Das Release „${UPDATE_TAG}“ nennt keine APK-Datei (${manifest.file}).`)
    const file = release.assets.find((x) => x.name === manifest.file)
    if (!file) throw new UpdateError(`Im Release „${UPDATE_TAG}“ fehlt die Datei ${manifest.file}.`)
    if (file.size && file.size !== manifest.size) throw new UpdateError(`Das Release „${UPDATE_TAG}“ ist unvollständig (Größe von ${manifest.file} passt nicht zur manifest.json) – später erneut prüfen.`)
    this.checkAssetUrl(file.url)
    this.tokenInvalid = false
    this.ohneZugang = !!a.offen
    if (!a.offen) this.setPause(null)
    else if (this.pause?.grund !== 'keine' || this.pause.fehltSeit) this.setPause(offenNotiz(this.now()))
    return { manifest, fileUrl: file.url, releaseUrl: release.htmlUrl }
  }

  private setOffer(o: ReleaseOffer): void {
    const m = o.manifest
    const { changes, olderOmitted } = offerChanges(m, this.deps.current)
    const { news, newsOlderOmitted } = offerNews(m, this.deps.ownNews ?? { id: NEWS[0]?.id ?? '', datum: NEWS[0]?.datum ?? '' })
    this.available = {
      build: m.build, ...mitHotfix(m.hotfix), sha: m.sha, date: m.date, file: m.file, size: m.size, changes, olderOmitted,
      ...(news.length ? { news, newsOlderOmitted } : {}), releaseUrl: o.releaseUrl
    }
    this.pending = o
  }

  private async dropReady(): Promise<void> {
    const r = this.ready
    this.ready = null
    this.needsPermission = false
    this.awaitingSettings = false
    if (!r) return
    try { await this.native.discard(r.path) } catch { /* egal */ }
    try { await this.deps.savePending(null) } catch { /* egal */ }
  }

  // ---- Installieren ----
  /**
   * "Jetzt aktualisieren": APK laden (Fortschritt ueber onStatus), Groesse + sha256 pruefen, dann Android-Installationsdialog.
   * Ist die APK schon geladen ("Installieren"), nur den Dialog oeffnen.
   */
  async install(): Promise<AppUpdateStatus> {
    if (!this.native.available) throw new Error(NATIVE_ONLY_MESSAGE)
    if (this.busy || this.phase === 'checking') return this.status()
    if (this.ready) {
      await this.launchInstall()
      return this.status()
    }
    // pending kann fehlen (geladene APK nach einem Neustart wiederhergestellt und dann verworfen) - runDownload fragt ohnehin frisch ab
    if (!this.available) throw new Error('Kein Update verfügbar – bitte zuerst „Jetzt suchen“.')
    this.cancelled = false
    this.phase = 'downloading'
    this.message = undefined
    this.progress = { received: 0, total: this.pending?.manifest.size ?? this.available.size }
    this.emit()
    this.job = this.runDownload({ token: this.deps.token() }).catch(async (e: unknown) => {
      const err = toUpdateError(e, 'Download')
      this.progress = undefined
      this.merkeFehler(err)
      if (err.upToDate) {
        this.phase = 'idle'
        this.available = null
        this.pending = null
        this.lastResult = 'aktuell'
        this.message = err.message
      } else if (err.cancelled || this.cancelled) {
        this.phase = 'idle'
        this.message = 'Update abgebrochen.'
      } else {
        this.phase = 'error'
        this.message = err.message
        this.log(`Update fehlgeschlagen: ${err.message}`)
      }
      this.emit()
    }).finally(() => { this.job = null })
    return this.status()
  }

  /** Fuer Tests: wartet, bis Download/Pruefung beendet (oder gescheitert) ist. */
  whenSettled(): Promise<void> {
    return this.job ?? Promise.resolve()
  }

  /** Download abbrechen (die Datei wird geloescht). */
  async cancel(): Promise<AppUpdateStatus> {
    if (this.phase === 'downloading' || this.phase === 'verifying') {
      this.cancelled = true
      try { await this.native.cancel() } catch { /* egal */ }
    }
    return this.status()
  }

  private async runDownload(a: Ausweis): Promise<void> {
    // Release frisch abfragen: es wird bei jedem Push ersetzt (neue Asset-Adressen) - die Pruefung kann Stunden alt sein
    const fresh = await this.fetchOffer(a)
    if (this.cancelled) throw new UpdateError('Update abgebrochen.', false, false, true)
    if (!isNewer(fresh.manifest, this.deps.current)) throw new UpdateError(`Die App ist inzwischen aktuell (${ausgabeText(fresh.manifest)} im Release) – kein Update nötig.`, false, true)
    this.setOffer(fresh)
    const m = fresh.manifest
    this.progress = { received: 0, total: m.size }
    this.emit()
    let got: { path: string; size: number; sha256: string }
    try {
      got = await this.mitZugang(a, (token) => this.cancelled ? Promise.reject(new UpdateError('Update abgebrochen.', false, false, true)) : this.native.download(
        { url: fresh.fileUrl, token, fileName: m.file, size: m.size, timeoutMs: this.timeoutMs, idleMs: DOWNLOAD_IDLE_MS },
        (received, total) => {
          const now = this.now()
          if (now - this.lastProgressAt < PROGRESS_EVERY_MS) return
          this.lastProgressAt = now
          this.progress = { received, total: total > 0 ? total : m.size }
          this.emit()
        }
      ), (_r, e) => nativeCode(e) === 'HTTP_401')
    } catch (e) {
      const st = /^HTTP_(\d{3})$/.exec(nativeCode(e))
      throw (st && this.ohneZugangFehler(Number(st[1]), a, 'Download')) || toUpdateError(e, 'Download')
    }
    if (this.cancelled) {
      try { await this.native.discard(got.path) } catch { /* egal */ }
      throw new UpdateError('Update abgebrochen.', false, false, true)
    }
    this.phase = 'verifying'
    this.progress = { received: got.size, total: m.size }
    this.emit()
    if (got.size < m.size) {
      try { await this.native.discard(got.path) } catch { /* egal */ }
      throw new UpdateError(`Download unvollständig (${got.size} von ${m.size} Bytes) – nichts wurde installiert, bitte erneut versuchen.`)
    }
    if (got.size !== m.size || got.sha256.toLowerCase() !== m.sha256.toLowerCase()) {
      try { await this.native.discard(got.path) } catch { /* egal */ }
      throw new UpdateError('Prüfsumme stimmt nicht – Download verworfen, nichts wurde installiert.')
    }
    this.ready = { path: got.path, sha256: m.sha256.toLowerCase(), offer: this.available! }
    try { await this.deps.savePending(this.ready) } catch { /* nur Komfort */ }
    this.progress = undefined
    this.phase = 'ready'
    this.message = 'Update geladen und geprüft.'
    this.emit()
    await this.launchInstall()
  }

  /** Android-Installationsdialog oeffnen - vorher die Erlaubnis "Unbekannte Apps installieren" pruefen. */
  private async launchInstall(): Promise<void> {
    const r = this.ready
    if (!r || this.launching) return
    this.launching = true
    try { await this.launchInstallOnce(r) } finally { this.launching = false }
  }

  private async launchInstallOnce(r: PendingApk): Promise<void> {
    const allowed = await this.native.canInstall().catch(() => false)
    if (!allowed) {
      this.needsPermission = true
      this.phase = 'ready'
      this.message = PERMISSION_MESSAGE
      this.emit()
      return
    }
    this.needsPermission = false
    this.phase = 'installing'
    this.message = INSTALL_PROMPT_MESSAGE
    this.emit()
    try {
      await this.native.install({ path: r.path, sha256: r.sha256 })
    } catch (e) {
      const code = nativeCode(e)
      const err = toUpdateError(e, 'Installation')
      if (code === 'NO_PERMISSION') {
        this.needsPermission = true
        this.phase = 'ready'
        this.message = PERMISSION_MESSAGE
      } else if (code === 'HASH_MISMATCH' || code === 'NOT_FOUND') {
        await this.dropReady()
        this.phase = 'error'
        this.message = err.message
      } else {
        this.phase = 'ready'
        this.message = `Der Installationsdialog ließ sich nicht öffnen: ${err.message}`
      }
      this.log(`Installation: ${this.message}`)
      this.emit()
    }
  }

  /** "Einstellung öffnen": Android-Einstellung "Unbekannte Apps installieren" fuer Forge; beim Zurueckkehren geht es weiter. */
  async openInstallSettings(): Promise<void> {
    this.awaitingSettings = true
    try { await this.native.openInstallSettings() } catch (e) {
      this.awaitingSettings = false
      throw new Error(`Die Einstellung ließ sich nicht öffnen (${(e as Error)?.message ?? e}) – bitte von Hand: Android-Einstellungen → Apps → Forge → „Unbekannte Apps installieren“.`)
    }
  }
}
