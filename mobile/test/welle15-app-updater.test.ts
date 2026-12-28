// Welle 15 (Android-App): Auto-Update (src/lib/updater.ts) gegen ein Mock-GitHub auf 127.0.0.1 - kein echter Token, kein Internet.
// Die native Seite (ForgeUpdatePlugin.java) ist hier eine Node-Attrappe mit denselben Regeln: Token nur an die erste Adresse,
// Weiterleitungen ohne Token, Download in einen Ordner mit sha256, Fehlercodes. Geprueft: neuer Build ->
// Angebot mit Aenderungen, 401 -> "Token abgelaufen oder ungueltig", sha falsch -> verworfen, Erlaubnis fehlt -> Hinweis + Einstellung
// + weiter nach dem Zurueckkehren, geladene APK ueberlebt einen Neustart, Token vom PC. Nur erfundene Testdaten.
// Ohne Token (oeffentlich, noch privat, Limit, abgelehnter Token): updates-ohne-zugang.test.ts.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, existsSync, readdirSync, rmSync, unlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import {
  AppUpdater, type AppUpdaterDeps, type AppUpdateStatus, type UpdateNative, type NativeHttpResult, type PendingApk,
  isNewer, sameSha, offerChanges, parseManifest, parseRelease, parseTokenExpiry, normalizeToken, nativeMessage, githubError,
  TOKEN_INVALID_MESSAGE, ACCESS_MESSAGE, PERMISSION_MESSAGE, NATIVE_ONLY_MESSAGE, START_DELAY_MS, UPDATE_CHECK_INTERVAL_MS,
  INSTALL_PROMPT_MESSAGE, APK_MAX_BYTES
} from '../src/lib/updater'
import { updatePill, primaryAction, tokenLine, resultLine, versionLine, progressPct, fmtBytes, tokenDaysLeft } from '../src/lib/update-view'

const TOKEN = 'github_pat_ERFUNDEN_app_test_789'
const OLD_SHA = 'a'.repeat(40)
const NEW_SHA = 'b'.repeat(40)
const APK = 'Forge-Remote.apk'

interface Req { host: 'api' | 'dl'; path: string; auth?: string; accept?: string }
interface Gh {
  api: Server; dl: Server
  base: string; dlBase: string
  reqs: Req[]
  file: Buffer
  manifest: Record<string, unknown> | null
  releaseStatus: number
  expiry?: string
  serveBytes: Buffer | null
  ids: { m: string; f: string }
  foreignAsset: boolean
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

function manifestFor(g: Gh, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1, platform: 'android', build: 42, sha: NEW_SHA, date: '2026-10-15T10:00:00.000Z', file: APK, size: g.file.length, sha256: sha(g.file),
    changes: ['Erfundene App-Aenderung C'],
    history: [
      { build: 42, sha: NEW_SHA, date: '2026-10-15T10:00:00.000Z', changes: ['Erfundene App-Aenderung C'] },
      { build: 41, sha: 'c'.repeat(40), date: '2026-10-14T10:00:00.000Z', changes: ['Erfundene App-Aenderung B', 'Erfundene App-Aenderung C'] },
      { build: 40, sha: OLD_SHA, date: '2026-10-13T10:00:00.000Z', changes: ['Erfundene App-Aenderung A'] }
    ],
    ...over
  }
}

async function listen(s: Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`
}

/** Zwei Server: "api.github.com" (mit Token) und der signierte Download-Server (ohne Token). */
async function startGh(): Promise<Gh> {
  const g = { reqs: [] as Req[], file: Buffer.from('ERFUNDENE-APK-'.repeat(5000)), manifest: null, releaseStatus: 200, serveBytes: null, ids: { m: '11', f: '12' }, foreignAsset: false } as unknown as Gh
  g.api = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x')
    g.reqs.push({ host: 'api', path: url.pathname, auth: req.headers['authorization'] as string | undefined, accept: req.headers['accept'] as string | undefined })
    if (g.expiry) res.setHeader('github-authentication-token-expiration', g.expiry)
    const authed = req.headers['authorization'] === `Bearer ${TOKEN}`
    if (url.pathname === '/repos/void-c0de/Forge/releases/tags/forge-remote') {
      if (g.releaseStatus !== 200) { res.writeHead(g.releaseStatus); res.end('{"message":"x"}'); return }
      if (!authed) { res.writeHead(g.reqs.at(-1)!.auth ? 401 : 404); res.end('{"message":"Bad credentials"}'); return } // privates Projekt: ohne Token 404
      const base = g.foreignAsset ? 'https://boese.example' : g.base
      const assets = [{ name: APK, url: `${base}/repos/void-c0de/Forge/releases/assets/${g.ids.f}`, size: g.file.length }]
      if (g.manifest) assets.unshift({ name: 'manifest.json', url: `${g.base}/repos/void-c0de/Forge/releases/assets/${g.ids.m}`, size: JSON.stringify(g.manifest).length })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ html_url: 'https://github.com/void-c0de/Forge/releases/tag/forge-remote', assets }))
      return
    }
    const m = /^\/repos\/void-c0de\/Forge\/releases\/assets\/(\d+)$/.exec(url.pathname)
    if (m) {
      if (!authed) { res.writeHead(g.reqs.at(-1)!.auth ? 401 : 404); res.end(); return }
      if (req.headers['accept'] !== 'application/octet-stream') { res.writeHead(415); res.end(); return }
      const kind = m[1] === g.ids.m ? 'm' : m[1] === g.ids.f ? 'f' : ''
      if (!kind) { res.writeHead(404); res.end(); return }
      res.writeHead(302, { location: `${g.dlBase}/signed/${kind}?sig=erfunden` })
      res.end()
      return
    }
    res.writeHead(404); res.end()
  })
  g.dl = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    g.reqs.push({ host: 'dl', path: url.pathname, auth: req.headers['authorization'] as string | undefined, accept: req.headers['accept'] as string | undefined })
    if (req.headers['authorization']) { res.writeHead(400); res.end('Token darf hier nicht ankommen'); return }
    if (url.pathname === '/signed/m') { res.writeHead(200); res.end(JSON.stringify(g.manifest)); return }
    if (url.pathname === '/signed/f') { res.writeHead(200); res.end(g.serveBytes ?? g.file); return }
    res.writeHead(404); res.end()
  })
  g.base = await listen(g.api)
  g.dlBase = await listen(g.dl)
  g.manifest = manifestFor(g)
  return g
}

const nerr = (code: string, msg = code): Error => Object.assign(new Error(msg), { code })

/** Node-Attrappe von ForgeUpdatePlugin.java (gleiche Regeln; http nur, weil das Mock-GitHub auf 127.0.0.1 laeuft). */
function nodeNative(dir: string): UpdateNative & { allowed: boolean; installs: { path: string; sha256: string }[]; settingsOpened: number; available: boolean } {
  let current: AbortController | null = null
  async function open(url: string, token: string, accept: string, signal?: AbortSignal): Promise<{ res: Response; expiration?: string; rate?: string }> {
    let u = url
    let auth = token
    let expiration: string | undefined
    let rate: string | undefined
    for (let hop = 0; hop <= 5; hop++) {
      const headers: Record<string, string> = { Accept: accept, 'User-Agent': 'Forge-Updater' }
      if (auth) headers['Authorization'] = `Bearer ${auth}`
      let res: Response
      try { res = await fetch(u, { headers, redirect: 'manual', signal }) } catch (e) {
        if (signal?.aborted) throw nerr('CANCELLED')
        throw nerr('NETWORK', (e as Error).message)
      }
      if (hop === 0) { expiration = res.headers.get('github-authentication-token-expiration') ?? undefined; rate = res.headers.get('x-ratelimit-remaining') ?? undefined }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) throw nerr('NETWORK')
        u = new URL(loc, u).toString()
        auth = '' // nie an einen anderen Server
        continue
      }
      return { res, expiration, rate }
    }
    throw nerr('NETWORK')
  }
  const n = {
    available: true,
    allowed: true,
    installs: [] as { path: string; sha256: string }[],
    settingsOpened: 0,
    async request(o: { url: string; token: string; accept: string; maxBytes: number }): Promise<NativeHttpResult> {
      const { res, expiration, rate } = await open(o.url, o.token, o.accept)
      const body = res.ok ? await res.text() : ''
      if (body.length > o.maxBytes) throw nerr('TOO_LARGE')
      return { status: res.status, body, ...(expiration ? { expiration } : {}), ...(rate ? { rateRemaining: rate } : {}) }
    },
    async download(o: { url: string; token: string; fileName: string; size: number }, onProgress: (r: number, t: number) => void) {
      if (!/^[\w.-]{1,120}\.apk$/.test(o.fileName)) throw nerr('BAD_NAME')
      current = new AbortController()
      const { res } = await open(o.url, o.token, 'application/octet-stream', current.signal)
      if (!res.ok) throw nerr(`HTTP_${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (current.signal.aborted) throw nerr('CANCELLED')
      if (buf.length > o.size) throw nerr('TOO_LARGE')
      onProgress(Math.floor(buf.length / 2), o.size)
      onProgress(buf.length, o.size)
      const path = join(dir, o.fileName)
      writeFileSync(path, buf)
      current = null
      return { path, size: buf.length, sha256: sha(buf) }
    },
    async cancel() { current?.abort() },
    async discard(path: string) { if (existsSync(path)) unlinkSync(path) },
    async cleanup(keep?: string) {
      let kept = false
      for (const f of readdirSync(dir)) {
        const p = join(dir, f)
        if (keep && p === keep) { kept = true; continue }
        unlinkSync(p)
      }
      return { kept }
    },
    async canInstall() { return n.allowed },
    async openInstallSettings() { n.settingsOpened++ },
    async install(o: { path: string; sha256: string }) {
      if (!n.allowed) throw nerr('NO_PERMISSION')
      if (!existsSync(o.path)) throw nerr('NOT_FOUND')
      if (sha(readFileSync(o.path)) !== o.sha256) { unlinkSync(o.path); throw nerr('HASH_MISMATCH') }
      n.installs.push(o)
    }
  }
  return n
}

let dir: string
let gh: Gh
let statuses: AppUpdateStatus[]
let token: string
let auto: boolean
let pending: PendingApk | null
let native: ReturnType<typeof nodeNative>

function make(over: Partial<AppUpdaterDeps> = {}): AppUpdater {
  return new AppUpdater({
    current: { build: 40, sha: OLD_SHA },
    native,
    token: () => token,
    autoCheck: () => auto,
    onStatus: (s) => statuses.push(s),
    savePending: async (p) => { pending = p },
    loadPending: async () => pending,
    apiBase: gh.base,
    requestTimeoutMs: 5000,
    ...over
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w15-app-'))
  gh = await startGh()
  statuses = []
  token = TOKEN
  auto = true
  pending = null
  native = nodeNative(dir)
})
afterEach(async () => {
  vi.useRealTimers()
  await new Promise<void>((r) => gh.api.close(() => r()))
  await new Promise<void>((r) => gh.dl.close(() => r()))
  rmSync(dir, { recursive: true, force: true })
})

describe('Reine Hilfen (wie am PC)', () => {
  it('isNewer/sameSha, offerChanges aus dem Verlauf, Ablaufdatum, Token-Pruefung', () => {
    expect(sameSha(NEW_SHA, NEW_SHA.slice(0, 7))).toBe(true)
    expect(isNewer({ build: 42, sha: NEW_SHA }, { build: 40, sha: OLD_SHA })).toBe(true)
    expect(isNewer({ build: 42, sha: NEW_SHA }, { build: 42, sha: OLD_SHA })).toBe(false)
    expect(isNewer({ build: 43, sha: OLD_SHA }, { build: 40, sha: OLD_SHA.slice(0, 7) })).toBe(false) // gleicher Commit
    const m = parseManifest(manifestFor(gh))!
    expect(offerChanges(m, 40)).toEqual({ changes: ['Erfundene App-Aenderung C', 'Erfundene App-Aenderung B'], olderOmitted: false })
    expect(offerChanges(m, 0).olderOmitted).toBe(true)
    expect(parseTokenExpiry('2026-11-15 12:00:00 UTC')).toBe('2026-11-15T12:00:00.000Z')
    expect(normalizeToken('  github_pat_ABC_123  ')).toBe('github_pat_ABC_123')
    expect(() => normalizeToken('github_pat_ABC 123')).toThrow(/Leerzeichen/)
    expect(() => normalizeToken('github_pat_​ABC')).toThrow(/unsichtbare/)
    expect(normalizeToken('')).toBe('')
  })

  it('manifest.json und Release werden streng gelesen', () => {
    expect(parseManifest({ ...manifestFor(gh), sha256: 'kaputt' })).toBeNull()
    expect(parseManifest({ ...manifestFor(gh), file: '../boese.apk' })).toBeNull()
    expect(parseManifest({ ...manifestFor(gh), platform: 'ios' })).toBeNull()
    expect(parseManifest({ ...manifestFor(gh), history: 'x', changes: [1, 'a'] })).toMatchObject({ history: [], changes: ['a'] })
    expect(parseRelease('kein json')).toBeNull()
    expect(parseRelease(JSON.stringify({ html_url: 'https://boese.example/x', assets: [{ name: 'a', url: 'u', size: 1 }, { name: 2 }] }))).toEqual({ htmlUrl: '', assets: [{ name: 'a', url: 'u', size: 1 }] })
  })

  it('Fehlercodes der nativen Seite werden zu deutschen Meldungen', () => {
    expect(nativeMessage(nerr('HTTP_401'), 'Download')).toEqual({ message: TOKEN_INVALID_MESSAGE, tokenInvalid: true })
    expect(nativeMessage(nerr('HTTP_404'), 'Download').message).toMatch(/nicht mehr vorhanden/)
    expect(nativeMessage(nerr('CANCELLED'), 'Download').cancelled).toBe(true)
    expect(nativeMessage(nerr('NO_SPACE'), 'Download').message).toMatch(/Speicherplatz/)
    expect(nativeMessage(nerr('STALLED'), 'Download').message).toMatch(/hängt/)
    expect(nativeMessage(nerr('NO_PERMISSION'), 'Installation').message).toBe(PERMISSION_MESSAGE)
    expect(nativeMessage(new Error('kaputt'), 'Prüfung').message).toBe('Prüfung fehlgeschlagen: kaputt')
    expect(githubError(403, '0', 'Release').message).toMatch(/Abfragelimit/)
  })
})

describe('Pruefen gegen forge-remote', () => {
  it('ohne Token, Projekt privat: eine Anfrage ohne Anmeldung, ruhiger Hinweis', async () => {
    token = ''
    const s = await make().check()
    expect(gh.reqs.map((r) => r.auth)).toEqual([undefined])
    expect(s.lastResult).toBe('ohne-token')
    expect(s.message).toBe(ACCESS_MESSAGE)
    expect(updatePill(s).kind).toBeNull()
  })

  it('mit "Von selbst suchen" aus: start() plant nichts und fragt nie, mit und ohne Token', async () => {
    vi.useFakeTimers()
    auto = false
    const u = make()
    await u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS + UPDATE_CHECK_INTERVAL_MS + 1000)
    token = ''
    u.settingsChanged()
    await u.resume()
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS + 1000)
    expect(gh.reqs).toEqual([])
  })

  it('im Browser (ohne natives Plugin): keine Anfrage, Hinweis', async () => {
    native.available = false
    const s = await make().check()
    expect(gh.reqs).toEqual([])
    expect(s.native).toBe(false)
    expect(s.message).toBe(NATIVE_ONLY_MESSAGE)
  })

  it('neuer Build -> Angebot mit Aenderungen seit dem eigenen Build; Token nie am Download-Server', async () => {
    gh.expiry = '2026-12-01 08:00:00 UTC'
    const s = await make().check()
    expect(s.lastResult).toBe('neu')
    expect(s.available).toMatchObject({ build: 42, file: APK, changes: ['Erfundene App-Aenderung C', 'Erfundene App-Aenderung B'], releaseUrl: 'https://github.com/void-c0de/Forge/releases/tag/forge-remote' })
    expect(s.token).toEqual({ set: true, expiresAt: '2026-12-01T08:00:00.000Z' })
    expect(updatePill(s)).toMatchObject({ kind: 'update', label: 'Update' })
    expect(gh.reqs.filter((r) => r.host === 'api').every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true)
    expect(gh.reqs.filter((r) => r.host === 'dl').map((r) => r.auth)).toEqual([undefined])
    expect(gh.reqs.map((r) => `${r.host}${r.path}`)).toEqual(['api/repos/void-c0de/Forge/releases/tags/forge-remote', 'api/repos/void-c0de/Forge/releases/assets/11', 'dl/signed/m'])
  })

  it('gleicher Build -> aktuell, kein Knopf', async () => {
    const s = await make({ current: { build: 42, sha: NEW_SHA } }).check()
    expect(s.lastResult).toBe('aktuell')
    expect(s.available).toBeNull()
    expect(s.message).toBe('Die App ist aktuell (Build 42).')
  })

  it('401 -> "Token abgelaufen oder ungültig", Warnknopf statt Update-Knopf', async () => {
    token = 'github_pat_ERFUNDEN_falsch'
    const s = await make().check()
    expect(s.token.invalid).toBe(true)
    expect(s.message).toBe(TOKEN_INVALID_MESSAGE)
    expect(updatePill(s)).toMatchObject({ kind: 'token', label: 'Update-Token' })
    expect(tokenLine(s).text).toBe('Token abgelaufen oder ungültig – neuen eintragen.')
  })

  it('falsche Plattform, fehlende APK, fremde Asset-Adresse, alte Releases ohne manifest.json', async () => {
    gh.manifest = manifestFor(gh, { platform: 'linux' })
    expect((await make().check()).message).toMatch(/gehört zu „linux“/)
    gh.manifest = manifestFor(gh, { file: 'Forge.AppImage' })
    expect((await make().check()).message).toMatch(/nennt keine APK-Datei/)
    gh.manifest = manifestFor(gh)
    gh.foreignAsset = true
    expect((await make().check()).message).toMatch(/Unerwartete Download-Adresse/)
    gh.foreignAsset = false
    gh.manifest = null
    expect((await make().check()).message).toMatch(/noch keine manifest\.json/)
    expect(gh.reqs.some((r) => r.host === 'dl' && r.auth)).toBe(false)
  })
})

describe('Installieren', () => {
  it('Download mit Fortschritt, sha256 ok -> Android-Dialog mit der geprueften Datei; Token nie am Download-Server', async () => {
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    const s = u.status()
    expect(s.phase).toBe('installing')
    expect(native.installs).toHaveLength(1)
    expect(native.installs[0].sha256).toBe(sha(gh.file))
    expect(basename(native.installs[0].path)).toBe(APK)
    expect(statuses.some((x) => x.phase === 'downloading' && x.progress && x.progress.received > 0)).toBe(true)
    expect(statuses.some((x) => x.phase === 'verifying')).toBe(true)
    expect(pending?.offer.build).toBe(42)
    expect(gh.reqs.filter((r) => r.host === 'dl').every((r) => !r.auth)).toBe(true)
    expect(updatePill(s).label).toBe('Installiert …')
  })

  it('Pruefsumme falsch -> verworfen, nichts installiert', async () => {
    gh.serveBytes = Buffer.concat([gh.file.subarray(0, gh.file.length - 1), Buffer.from('X')])
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    const s = u.status()
    expect(s.phase).toBe('error')
    expect(s.message).toBe('Prüfsumme stimmt nicht – Download verworfen, nichts wurde installiert.')
    expect(native.installs).toEqual([])
    expect(readdirSync(dir)).toEqual([])
    expect(pending).toBeNull()
    expect(primaryAction(s)).toEqual({ label: 'Erneut versuchen', show: true })
  })

  it('Download unvollstaendig -> Meldung, nichts installiert', async () => {
    gh.serveBytes = gh.file.subarray(0, 1000)
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    expect(u.status().message).toMatch(/Download unvollständig \(1000 von/)
    expect(native.installs).toEqual([])
  })

  it('Erlaubnis fehlt -> Hinweis + "Einstellung öffnen"; nach dem Zurueckkehren mit Erlaubnis geht es gleich weiter', async () => {
    native.allowed = false
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    let s = u.status()
    expect(s.phase).toBe('ready')
    expect(s.needsPermission).toBe(true)
    expect(s.message).toBe(PERMISSION_MESSAGE)
    expect(updatePill(s).label).toBe('Erlauben')
    expect(primaryAction(s).show).toBe(false)
    await u.openInstallSettings()
    expect(native.settingsOpened).toBe(1)
    await u.resume() // noch nicht erlaubt
    expect(u.status().needsPermission).toBe(true)
    expect(native.installs).toEqual([])
    native.allowed = true
    await u.resume()
    s = u.status()
    expect(s.phase).toBe('installing')
    expect(native.installs).toHaveLength(1)
  })

  it('Installationsdialog abgebrochen -> beim Zurueckkehren wieder "Installieren" (ohne neuen Download)', async () => {
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    const downloads = gh.reqs.filter((r) => r.path === '/signed/f').length
    await u.resume()
    const s = u.status()
    expect(s.phase).toBe('ready')
    expect(primaryAction(s)).toEqual({ label: 'Installieren', show: true })
    await u.install()
    expect(native.installs).toHaveLength(2)
    expect(gh.reqs.filter((r) => r.path === '/signed/f').length).toBe(downloads)
  })

  it('geladene APK ueberlebt einen Neustart der App; nach erfolgreicher Installation wird aufgeraeumt', async () => {
    native.allowed = false
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    expect(pending).not.toBeNull()
    writeFileSync(join(dir, 'alt-Forge-Remote.apk'), 'alter Rest')
    // Android beendet die App (z. B. beim Erteilen der Erlaubnis): neuer Start, gleicher Build
    statuses = []
    const u2 = make()
    await u2.start()
    let s = u2.status()
    expect(s.phase).toBe('ready')
    expect(s.available?.build).toBe(42)
    expect(readdirSync(dir)).toEqual([APK])
    expect(gh.reqs.filter((r) => r.path === '/signed/f')).toHaveLength(1)
    // Neue Version installiert: Start mit Build 42 -> Rest weg, kein Angebot
    const u3 = make({ current: { build: 42, sha: NEW_SHA } })
    await u3.start()
    s = u3.status()
    expect(s.phase).toBe('idle')
    expect(s.available).toBeNull()
    expect(readdirSync(dir)).toEqual([])
    expect(pending).toBeNull()
  })

  it('neuerer Build als die geladene APK -> alte verworfen, neues Angebot', async () => {
    native.allowed = false
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    gh.manifest = manifestFor(gh, { build: 43, sha: 'd'.repeat(40) })
    const s = await u.check()
    expect(s.phase).toBe('idle')
    expect(s.available?.build).toBe(43)
    expect(readdirSync(dir)).toEqual([])
    expect(pending).toBeNull()
  })

  it('401 beim Installieren -> Token-Hinweis', async () => {
    const u = make()
    await u.check()
    token = 'github_pat_ERFUNDEN_abgelaufen'
    await u.install()
    await u.whenSettled()
    const s = u.status()
    expect(s.token.invalid).toBe(true)
    expect(s.message).toBe(TOKEN_INVALID_MESSAGE)
  })

  it('Release inzwischen nicht mehr neuer -> kein Fehler, Angebot weg', async () => {
    const u = make()
    await u.check()
    gh.manifest = manifestFor(gh, { build: 40, sha: OLD_SHA })
    await u.install()
    await u.whenSettled()
    const s = u.status()
    expect(s.phase).toBe('idle')
    expect(s.available).toBeNull()
    expect(s.lastResult).toBe('aktuell')
  })

  it('im Browser: Installieren meldet "nur in der Android-App"', async () => {
    native.available = false
    await expect(make().install()).rejects.toThrow(NATIVE_ONLY_MESSAGE)
  })
})

describe('Pruefung Welle 15 (App): Wettlaeufe und Wiederanlauf', () => {
  it('Android meldet die Rueckkehr aus der Einstellung doppelt (visibilitychange + appStateChange): ein Dialog, richtige Meldung', async () => {
    native.allowed = false
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    await u.openInstallSettings()
    native.allowed = true
    // Bruecke unterschiedlich schnell: 1. Abfrage 10 ms, 2. Abfrage 30 ms, danach 5 ms
    const delays = [10, 30]
    native.canInstall = async () => { await new Promise((r) => setTimeout(r, delays.shift() ?? 5)); return native.allowed }
    await Promise.all([u.resume(), u.resume()])
    await new Promise((r) => setTimeout(r, 50))
    const s = u.status()
    expect(native.installs).toHaveLength(1)
    expect(s.phase).toBe('installing')
    expect(s.message).toBe(INSTALL_PROMPT_MESSAGE)
  })

  it('Doppeltipp auf "Installieren" oeffnet den Android-Dialog nur einmal', async () => {
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    await u.resume() // Dialog abgebrochen -> wieder "Installieren"
    expect(u.status().phase).toBe('ready')
    native.canInstall = async () => { await new Promise((r) => setTimeout(r, 10)); return true }
    await Promise.all([u.install(), u.install()])
    expect(native.installs).toHaveLength(2) // 1x beim Laden, 1x nach dem Doppeltipp
  })

  it('geladene APK nach Neustart wiederhergestellt, dann vom System geloescht -> "Erneut versuchen" laedt neu (statt "Kein Update verfügbar")', async () => {
    native.allowed = false
    const u = make()
    await u.check()
    await u.install()
    await u.whenSettled()
    const u2 = make()
    await u2.start()
    expect(u2.status().phase).toBe('ready')
    rmSync(join(dir, APK)) // Android hat den Cache geleert
    native.allowed = true
    await u2.install()
    let s = u2.status()
    expect(s.phase).toBe('error')
    expect(s.message).toMatch(/fehlt/)
    expect(primaryAction(s)).toEqual({ label: 'Erneut versuchen', show: true })
    await u2.install()
    await u2.whenSettled()
    s = u2.status()
    expect(s.phase).toBe('installing')
    expect(native.installs).toHaveLength(1)
    expect(native.installs[0].sha256).toBe(sha(gh.file))
  })

  it('manifest.json mit riesiger Dateigroesse -> abgelehnt, bevor etwas geladen wird', async () => {
    gh.manifest = manifestFor(gh, { size: APK_MAX_BYTES + 1 })
    const s = await make().check()
    expect(s.message).toMatch(/keine Forge-App/)
    expect(s.available).toBeNull()
    expect(gh.reqs.some((r) => r.path === '/signed/f')).toBe(false)
  })
})

describe('Zeitplan und Token', () => {
  it('Start: erste Pruefung nach START_DELAY_MS, dann alle 6 h; beim Zurueckkehren nur, wenn faellig', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const u = make()
    await u.start()
    expect(gh.reqs).toEqual([])
    await vi.advanceTimersByTimeAsync(START_DELAY_MS + 10)
    await vi.waitFor(() => expect(u.status().lastResult).toBe('neu'))
    const n = gh.reqs.length
    await u.resume()
    expect(gh.reqs.length).toBe(n) // noch nicht faellig
    u.stop()
  })

  it('neuer Token -> sofort pruefen; Token entfernt -> einmal ohne ihn gefragt, mit Schalter aus gar nicht', async () => {
    token = ''
    const u = make()
    token = TOKEN
    const s = await u.tokenChanged()
    expect(s.lastResult).toBe('neu')
    const n = gh.reqs.length
    token = ''
    const s2 = await u.tokenChanged()
    expect(s2.message).toBe(ACCESS_MESSAGE)
    expect(s2.available).toBeNull()
    expect(gh.reqs.slice(n).map((r) => r.auth)).toEqual([undefined])
    token = TOKEN
    await u.tokenChanged()
    const n2 = gh.reqs.length
    token = ''
    auto = false
    expect(await u.tokenChanged()).toMatchObject({ available: null, lastResult: 'none' })
    expect(gh.reqs.length).toBe(n2)
    u.stop()
  })
})

describe('Anzeige', () => {
  it('Knopf-Beschriftungen, Fortschritt, Zeilen', () => {
    const base: AppUpdateStatus = {
      current: { build: 40, sha: OLD_SHA }, native: true, autoCheck: true, token: { set: true }, phase: 'downloading', lastCheckAt: 0, lastResult: 'neu',
      available: { build: 42, sha: NEW_SHA, date: '', file: APK, size: 2000, changes: [], olderOmitted: false, releaseUrl: '' }, progress: { received: 500, total: 2000 }
    }
    expect(updatePill(base).label).toBe('Lädt 25 %')
    expect(updatePill({ ...base, phase: 'verifying' }).label).toBe('Prüft …')
    expect(primaryAction(base).show).toBe(false)
    expect(primaryAction({ ...base, phase: 'idle' })).toEqual({ label: 'Jetzt aktualisieren', show: true })
    expect(primaryAction({ ...base, phase: 'idle', native: false }).show).toBe(false)
    expect(progressPct({ received: 3, total: 0 })).toBe(0)
    expect(fmtBytes(9_800_000)).toBe('9,3 MB')
    expect(versionLine({ current: { build: 0, sha: '' } })).toBe('eigener Build (ohne Nummer) · Commit unbekannt')
    expect(versionLine(base)).toBe(`Build 40 · Commit ${OLD_SHA.slice(0, 7)}`)
    expect(tokenLine({ ...base, token: { set: false } }).text).toBe('Kein Token eingetragen. Nur nötig, solange Forge auf GitHub nicht öffentlich ist.')
    expect(tokenLine({ ...base, token: { set: true, expiresAt: '2020-01-01T00:00:00.000Z' }, ohneZugang: true })).toEqual({ text: expect.stringMatching(/Updates kommen auch ohne ihn/), bad: false })
    expect(resultLine({ ...base, phase: 'idle', lastResult: 'warten', message: 'x' }).bad).toBe(false)
    const now = Date.parse('2026-11-25T08:00:00Z')
    expect(tokenDaysLeft('2026-12-01T08:00:00.000Z', now)).toBe(6)
    expect(tokenLine({ ...base, token: { set: true, expiresAt: '2026-12-01T08:00:00.000Z' } }, now).text).toMatch(/in 6 Tagen/)
    expect(resultLine({ ...base, phase: 'idle', lastResult: 'fehler', message: 'x' }).bad).toBe(true)
  })
})

// Welle 28: Neuigkeiten im Manifest -> Karte zeigt deren Stichpunkte; altes Manifest -> Commit-Liste
describe('Welle 28: Neuigkeiten im Manifest (App)', () => {
  const news = [
    { id: 'w93', datum: '2026-10-17', titel: 'Erfunden C', punkte: ['Neu C1'] },
    { id: 'w92', datum: '2026-10-16', titel: 'Erfunden B', punkte: ['Neu B1'] },
    { id: 'w91', datum: '2026-10-15', titel: 'Erfunden A', punkte: ['Neu A1'] }
  ]
  it('nur die neueren Einträge, gruppiert, neueste oben; ohne Feld die Commit-Liste', async () => {
    gh.manifest = manifestFor(gh, { neuigkeiten: { eintraege: news } })
    const u = make({ ownNews: { id: 'w92', datum: '2026-10-16' } })
    await u.check()
    expect(u.status().available?.news?.map((n) => n.id)).toEqual(['w93'])
    const u2 = make({ ownNews: { id: 'w91', datum: '2026-10-15' } })
    await u2.check()
    expect(u2.status().available?.news?.map((n) => n.titel)).toEqual(['Erfunden C', 'Erfunden B'])
    gh.manifest = manifestFor(gh)
    const u3 = make({ ownNews: { id: 'w91', datum: '2026-10-15' } })
    await u3.check()
    expect(u3.status().available?.news).toBeUndefined()
    expect(u3.status().available?.changes).toEqual(['Erfundene App-Aenderung C', 'Erfundene App-Aenderung B'])
  })
})
