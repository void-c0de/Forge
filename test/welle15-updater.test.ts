// Welle 15: Auto-Update (src/main/updater.ts) gegen ein Mock-GitHub auf 127.0.0.1 - kein echter Token, kein Internet.
// Geprueft: neuer Build -> Angebot mit Aenderungen, Token nie an den Download-Server, 401 -> klare
// Meldung, sha256 falsch -> Abbruch ohne Austausch, Austausch je Plattform (Linux AppImage atomar + Neustart, Windows .cmd),
// Warten auf das Auftragsende, Zeitplan (Start + 6 h, nie waehrend eines Auftrags). Nur erfundene Testdaten.
// Ohne Token (oeffentlich, noch privat, Limit, abgelehnter Token): test/updates-ohne-zugang.test.ts.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, rmSync, mkdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  Updater, type UpdaterDeps, installTarget, isNewer, sameSha, offerChanges, parseTokenExpiry, githubError, windowsReplaceScript,
  windowsReplaceCommand, downloadPath, cleanChildEnv, platformKey, ACCESS_MESSAGE, TOKEN_INVALID_MESSAGE, RUN_BUSY_MESSAGE, DEV_HINT, START_DELAY_MS, BUSY_RETRY_MS,
  helperSpawnOptions, leftoverFiles, LEFTOVER_MAX_AGE_MS, TIMEOUT_MESSAGE
} from '../src/main/updater'
import { UpdateManifestSchema, UPDATE_CHECK_INTERVAL_MS, type UpdateManifest, type UpdateStatus } from '../src/core/types'

const TOKEN = 'github_pat_ERFUNDEN_nur_fuer_tests_123'
const OLD_SHA = 'a'.repeat(40)
const NEW_SHA = 'b'.repeat(40)

interface Req { path: string; auth?: string; accept?: string }
interface Gh {
  server: Server
  base: string
  reqs: Req[]
  file: Buffer
  manifest: Record<string, unknown> | null
  releaseStatus: number
  expiry?: string
  slow: boolean
  foreignAsset: boolean
  platformTag: string
  fileName: string
  /** Asset-IDs (das Release wird bei jedem Push neu angelegt -> neue IDs, alte liefern 404) */
  ids: { m: string; f: string }
  /** Datei-Download: Antwort kommt nie (Zeitlimit) bzw. bricht nach so vielen Bytes ab (ohne Content-Length) */
  hangFile: boolean
  hangRelease: boolean
  cutAfter: number
  htmlUrl?: string
}

function sha(b: Buffer): string { return createHash('sha256').update(b).digest('hex') }

function manifestFor(g: Gh, over: Partial<UpdateManifest> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1, platform: g.platformTag === 'forge-windows' ? 'windows' : 'linux', build: 42, sha: NEW_SHA, date: '2026-10-15T10:00:00.000Z', file: g.fileName,
    size: g.file.length, sha256: sha(g.file), changes: ['Erfundene Aenderung C'],
    history: [
      { build: 42, sha: NEW_SHA, date: '2026-10-15T10:00:00.000Z', changes: ['Erfundene Aenderung C'] },
      { build: 41, sha: 'c'.repeat(40), date: '2026-10-14T10:00:00.000Z', changes: ['Erfundene Aenderung B', 'Erfundene Aenderung C'] },
      { build: 40, sha: OLD_SHA, date: '2026-10-13T10:00:00.000Z', changes: ['Erfundene Aenderung A'] }
    ],
    ...over
  }
}

async function startGh(platformTag = 'forge-linux', fileName = 'Forge.AppImage'): Promise<Gh> {
  const g = { reqs: [] as Req[], file: Buffer.from('ERFUNDENES-APPIMAGE-'.repeat(4000)), manifest: null, releaseStatus: 200, slow: false, foreignAsset: false, platformTag, fileName, ids: { m: '1', f: '2' }, hangFile: false, cutAfter: 0 } as unknown as Gh
  g.server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x')
    g.reqs.push({ path: url.pathname, auth: req.headers['authorization'] as string | undefined, accept: req.headers['accept'] as string | undefined })
    if (g.expiry) res.setHeader('github-authentication-token-expiration', g.expiry)
    const authed = req.headers['authorization'] === `Bearer ${TOKEN}`
    if (url.pathname === `/repos/void-c0de/Forge/releases/tags/${g.platformTag}`) {
      if (g.hangRelease) return // Antwort kommt nie
      if (g.releaseStatus !== 200) { res.writeHead(g.releaseStatus, { 'content-type': 'application/json' }); res.end('{"message":"x"}'); return }
      if (!authed) { res.writeHead(g.reqs.at(-1)!.auth ? 401 : 404); res.end('{"message":"Bad credentials"}'); return } // privates Projekt: ohne Token 404
      const assetBase = g.foreignAsset ? 'https://boese.example' : g.base
      const assets = [{ name: g.fileName, url: `${assetBase}/repos/void-c0de/Forge/releases/assets/${g.ids.f}`, size: g.file.length }]
      if (g.manifest) assets.unshift({ name: 'manifest.json', url: `${assetBase}/repos/void-c0de/Forge/releases/assets/${g.ids.m}`, size: JSON.stringify(g.manifest).length })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ html_url: g.htmlUrl ?? `https://github.com/void-c0de/Forge/releases/tag/${g.platformTag}`, assets }))
      return
    }
    const m = /^\/repos\/void-c0de\/Forge\/releases\/assets\/(\d+)$/.exec(url.pathname)
    if (m) {
      if (!authed) { res.writeHead(g.reqs.at(-1)!.auth ? 401 : 404); res.end(); return }
      if (req.headers['accept'] !== 'application/octet-stream') { res.writeHead(415); res.end(); return }
      const kind = m[1] === g.ids.m ? 'm' : m[1] === g.ids.f ? 'f' : ''
      if (!kind) { res.writeHead(404); res.end('{"message":"Not Found"}'); return }
      if (kind === 'f' && g.hangFile) return // Antwort kommt nie
      res.writeHead(302, { location: `${g.base}/signed/${kind}?sig=erfunden` })
      res.end()
      return
    }
    const d = /^\/signed\/([mf])$/.exec(url.pathname)
    if (d) {
      if (req.headers['authorization']) { res.writeHead(400); res.end('Token darf hier nicht ankommen'); return }
      if (d[1] === 'm') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(JSON.stringify(g.manifest)); return }
      if (g.cutAfter > 0) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(g.file.subarray(0, g.cutAfter)); return }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(g.file.length) })
      if (!g.slow) { res.end(g.file); return }
      // langsam: in Stuecken mit Pausen (fuer Abbrechen)
      let i = 0
      const step = (): void => {
        if (res.destroyed) return
        if (i >= g.file.length) { res.end(); return }
        res.write(g.file.subarray(i, i + 4096))
        i += 4096
        setTimeout(step, 30)
      }
      step()
      return
    }
    res.writeHead(404); res.end()
  })
  await new Promise<void>((r) => g.server.listen(0, '127.0.0.1', () => r()))
  const addr = g.server.address() as { port: number }
  g.base = `http://127.0.0.1:${addr.port}`
  g.manifest = manifestFor(g)
  return g
}

let dir: string
let gh: Gh
let statuses: UpdateStatus[]
let relaunched: string[]
let quits: number
let spawned: { cmd: string; args: string[]; env: Record<string, string>; cwd: string }[]

function deps(over: Partial<UpdaterDeps> = {}): UpdaterDeps {
  return {
    current: { version: '0.1.0', build: 40, sha: OLD_SHA, commit: OLD_SHA.slice(0, 7), builtAt: '2026-10-13T10:00:00.000Z' },
    platform: 'linux',
    packaged: true,
    env: { APPIMAGE: join(dir, 'Forge.AppImage') },
    token: () => ({ value: TOKEN, encrypted: true }),
    autoCheck: () => true,
    isBusy: () => false,
    onStatus: (s) => statuses.push(s),
    tempDir: () => dir,
    spawnHelper: async (cmd, args, env, cwd) => { spawned.push({ cmd, args, env, cwd }); return 0 },
    relaunch: (p) => { relaunched.push(p) },
    quit: () => { quits++ },
    apiBase: gh.base,
    pid: 4242,
    waitPollMs: 20,
    ...over
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'forge-w15-'))
  statuses = []
  relaunched = []
  quits = 0
  spawned = []
  gh = await startGh()
  writeFileSync(join(dir, 'Forge.AppImage'), 'ALTE-VERSION')
})
afterEach(async () => {
  vi.useRealTimers()
  await new Promise<void>((r) => gh.server.close(() => r()))
  rmSync(dir, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
describe('Pruefen gegen Mock-GitHub', () => {
  it('ohne Token, Projekt privat: eine Anfrage ohne Anmeldung, klarer Hinweis statt Fehler', async () => {
    const u = new Updater(deps({ token: () => ({ value: '', encrypted: false }) }))
    const s = await u.check()
    expect(gh.reqs).toEqual([{ path: '/repos/void-c0de/Forge/releases/tags/forge-linux', auth: undefined, accept: 'application/vnd.github+json' }])
    expect(s.lastResult).toBe('ohne-token')
    expect(s.message).toBe(ACCESS_MESSAGE)
    expect(s.token.set).toBe(false)
    expect(u.autoAllowed()).toBe(true)
  })

  it('neuer Build: Angebot mit allen Aenderungen seit dem eigenen Build, Token nur an die API, nie an den Download-Server', async () => {
    gh.expiry = '2026-11-20 12:00:00 UTC'
    const u = new Updater(deps())
    const s = await u.check()
    expect(s.lastResult).toBe('neu')
    expect(s.available?.build).toBe(42)
    expect(s.available?.changes).toEqual(['Erfundene Aenderung C', 'Erfundene Aenderung B']) // ohne Doppelte, Build 40 (eigener) nicht
    expect(s.available?.olderOmitted).toBe(false)
    expect(s.available?.releaseUrl).toContain('forge-linux')
    expect(s.token.expiresAt).toBe('2026-11-20T12:00:00.000Z')
    expect(s.canInstall).toBe(true)
    const api = gh.reqs.filter((r) => r.path.startsWith('/repos/'))
    expect(api.length).toBeGreaterThanOrEqual(2)
    expect(api.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true)
    const signed = gh.reqs.filter((r) => r.path.startsWith('/signed/'))
    expect(signed).toHaveLength(1)
    expect(signed[0].auth).toBeUndefined()
    // Zustandsmeldungen: erst "checking", dann Ergebnis
    expect(statuses.map((x) => x.phase)).toContain('checking')
    expect(statuses.at(-1)?.phase).toBe('idle')
  })

  it('gleicher Build bzw. gleicher Commit: aktuell, kein Knopf', async () => {
    const u = new Updater(deps({ current: { version: '0.1.0', build: 42, sha: NEW_SHA, commit: 'bbbbbbb', builtAt: '' } }))
    const s = await u.check()
    expect(s.lastResult).toBe('aktuell')
    expect(s.available).toBeNull()
    expect(s.message).toMatch(/aktuell \(Build 42\)/)
    // anderer Build-Zaehler, aber derselbe Commit (z. B. erneut gebaut): auch kein Update
    const u2 = new Updater(deps({ current: { version: '0.1.0', build: 3, sha: NEW_SHA.slice(0, 7), commit: 'bbbbbbb', builtAt: '' } }))
    expect((await u2.check()).available).toBeNull()
  })

  it('401: "Token abgelaufen oder ungültig – neuen eintragen", Merker invalid', async () => {
    const u = new Updater(deps({ token: () => ({ value: 'github_pat_FALSCH', encrypted: true }) }))
    const s = await u.check()
    expect(s.lastResult).toBe('fehler')
    expect(s.token.invalid).toBe(true)
    expect(s.message).toBe(TOKEN_INVALID_MESSAGE)
    expect(s.message).toMatch(/^Der Zugang für Updates ist abgelaufen oder ungültig – neuen eintragen/)
  })

  it('404 und 5xx: verstaendliche Meldungen; 404 nennt die Token-Berechtigung', async () => {
    gh.releaseStatus = 404
    const u = new Updater(deps())
    let s = await u.check()
    expect(s.message).toMatch(/Only select repositories: Forge/)
    expect(s.token.invalid).toBeFalsy()
    gh.releaseStatus = 503
    s = await u.check()
    expect(s.message).toMatch(/Fehler 503/)
  })

  it('Release ohne manifest.json (alter Build) bzw. fremde Plattform/kaputtes Manifest: Meldung, kein Angebot', async () => {
    gh.manifest = null
    const u = new Updater(deps())
    let s = await u.check()
    expect(s.available).toBeNull()
    expect(s.message).toMatch(/noch keine manifest\.json/)
    gh.manifest = { ...manifestFor(gh), platform: 'windows' }
    s = await u.check()
    expect(s.message).toMatch(/gehört zu „windows“/)
    gh.manifest = { ...manifestFor(gh), sha256: 'kaputt' }
    s = await u.check()
    expect(s.message).toMatch(/unbekanntes Format/)
  })

  it('Asset-Adresse auf fremdem Server: abgelehnt, der Token geht nicht dorthin', async () => {
    gh.foreignAsset = true
    const seen: string[] = []
    const u = new Updater(deps({ fetch: (url, init) => { seen.push(url); return fetch(url, init) } }))
    const s = await u.check()
    expect(s.lastResult).toBe('fehler')
    expect(s.message).toMatch(/Unerwartete Download-Adresse/)
    expect(seen.some((x) => x.includes('boese.example'))).toBe(false)
  })

  it('Netz weg: Meldung statt Absturz', async () => {
    const u = new Updater(deps({ apiBase: 'http://127.0.0.1:9' }))
    const s = await u.check()
    expect(s.lastResult).toBe('fehler')
    expect(s.message).toMatch(/nicht erreichbar/)
  })
})

// ---------------------------------------------------------------------------
describe('Installieren', () => {
  it('Linux (AppImage): Download mit Fortschritt, sha256 ok -> atomar ersetzt (ausfuehrbar), Neustart der neuen Datei, Forge beendet', async () => {
    const u = new Updater(deps())
    await u.check()
    const s = u.install({ whenIdle: false })
    expect(s.phase).toBe('downloading')
    await u.whenSettled()
    const target = join(dir, 'Forge.AppImage')
    expect(readFileSync(target)).toEqual(gh.file)
    expect(statSync(target).mode & 0o111).not.toBe(0)
    expect(relaunched).toEqual([target])
    expect(quits).toBe(1)
    expect(readdirSync(dir).filter((f) => f.includes('.update-'))).toEqual([]) // keine Reste
    const phases = statuses.map((x) => x.phase)
    expect(phases).toContain('verifying')
    expect(phases.at(-1)).toBe('installing')
    expect(statuses.some((x) => x.progress && x.progress.total === gh.file.length)).toBe(true)
  })

  it('sha256 falsch: Abbruch, nichts ersetzt, Download geloescht, kein Neustart', async () => {
    gh.manifest = manifestFor(gh, { sha256: 'f'.repeat(64) })
    const u = new Updater(deps())
    await u.check()
    u.install({ whenIdle: false })
    await u.whenSettled()
    const st = u.status()
    expect(st.phase).toBe('error')
    expect(st.message).toMatch(/Prüfsumme stimmt nicht/)
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('ALTE-VERSION')
    expect(readdirSync(dir)).toEqual(['Forge.AppImage'])
    expect(relaunched).toEqual([])
    expect(quits).toBe(0)
    expect(st.available?.build).toBe(42) // erneut versuchen moeglich
  })

  it('Windows (portable exe): Forge.new.exe neben der exe, .cmd mit Warten/Ersetzen/Neustart, Pfade ueber Umgebung, Forge beendet', async () => {
    await new Promise<void>((r) => gh.server.close(() => r()))
    gh = await startGh('forge-windows', 'Forge.exe')
    const exe = join(dir, 'Forge.exe')
    writeFileSync(exe, 'ALTE-EXE')
    const u = new Updater(deps({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: exe } }))
    expect((await u.check()).available?.build).toBe(42)
    u.install({ whenIdle: false })
    await u.whenSettled()
    const neu = join(dir, 'Forge.new.exe')
    expect(readFileSync(neu)).toEqual(gh.file)
    expect(readFileSync(exe, 'utf8')).toBe('ALTE-EXE') // ersetzt erst das Hilfsskript nach dem Beenden
    expect(spawned).toHaveLength(1)
    expect(spawned[0].cmd).toBe('cmd.exe')
    const script = spawned[0].args[4].replace(/^""|""$/g, '')
    expect(spawned[0].env).toEqual({ FORGE_UPD_SRC: neu, FORGE_UPD_DST: exe, FORGE_UPD_PID: '4242', FORGE_UPD_SCRIPT: script })
    expect(spawned[0].cwd).toBe(dir) // Ordner der exe, nicht der Temp-Ordner des portablen Entpackers
    const text = readFileSync(script, 'utf8')
    expect(text).toContain('move /y "%FORGE_UPD_SRC%" "%FORGE_UPD_DST%"')
    expect(text).toContain('start "" "%FORGE_UPD_DST%"')
    expect(quits).toBe(1)
    expect(relaunched).toEqual([])
  })

  it('Auftrag laeuft: ohne whenIdle Frage (Fehler RUN_BUSY_MESSAGE), mit whenIdle erst nach dem Auftrag austauschen', async () => {
    let busy = true
    const u = new Updater(deps({ isBusy: () => busy }))
    await u.check()
    expect(() => u.install({ whenIdle: false })).toThrow(RUN_BUSY_MESSAGE)
    u.install({ whenIdle: true })
    await vi.waitFor(() => expect(u.status().phase).toBe('waiting'), { timeout: 5000 })
    expect(u.status().afterRun).toBe(true)
    expect(quits).toBe(0)
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('ALTE-VERSION')
    busy = false
    await u.whenSettled()
    expect(readFileSync(join(dir, 'Forge.AppImage'))).toEqual(gh.file)
    expect(quits).toBe(1)
  })

  it('Abbrechen waehrend des Downloads: nichts ersetzt, Teil-Download geloescht', async () => {
    gh.slow = true
    const u = new Updater(deps())
    await u.check()
    u.install({ whenIdle: false })
    await vi.waitFor(() => expect(u.status().progress?.received ?? 0).toBeGreaterThan(0), { timeout: 5000 })
    u.cancel()
    await u.whenSettled()
    expect(u.status().phase).toBe('idle')
    expect(u.status().message).toBe('Update abgebrochen.')
    expect(readdirSync(dir)).toEqual(['Forge.AppImage'])
    expect(quits).toBe(0)
  })

  it('Entwicklungsumgebung bzw. kein AppImage/keine portable exe: kein Austausch, nur Hinweis', async () => {
    const dev = new Updater(deps({ packaged: false }))
    await dev.check()
    expect(dev.status().dev).toBe(true)
    expect(dev.status().canInstall).toBe(false)
    expect(dev.status().installHint).toBe(DEV_HINT)
    expect(() => dev.install({ whenIdle: false })).toThrow(/Entwicklungsumgebung/)
    expect(dev.autoAllowed()).toBe(false) // keine automatische Pruefung aus npm run dev
    const deb = new Updater(deps({ env: {} }))
    expect(deb.status().installHint).toMatch(/Nur das AppImage/)
  })

  it('ohne Angebot: install verweigert', () => {
    const u = new Updater(deps())
    expect(() => u.install({ whenIdle: false })).toThrow(/Kein Update verfügbar/)
  })
})

// ---------------------------------------------------------------------------
describe('Zeitplan', () => {
  function fakeDeps(over: Partial<UpdaterDeps> = {}): { d: UpdaterDeps; calls: string[] } {
    const calls: string[] = []
    const d = deps({
      fetch: async (url) => { calls.push(url); return new Response('{"message":"x"}', { status: 404 }) },
      ...over
    })
    return { d, calls }
  }

  it('Start: erste Pruefung nach 20 s, dann alle 6 h; waehrend eines Auftrags 5 min spaeter', async () => {
    vi.useFakeTimers()
    let busy = false
    const { d, calls } = fakeDeps({ isBusy: () => busy })
    const u = new Updater(d)
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS - 1)
    expect(calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toHaveLength(1)
    busy = true
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(calls).toHaveLength(1) // Auftrag laeuft -> verschoben
    busy = false
    await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS)
    expect(calls).toHaveLength(2)
    u.stop()
  })

  it('Schalter aus: keine Anfrage, auch nach Stunden, mit und ohne Token', async () => {
    vi.useFakeTimers()
    let auto = false
    const { d, calls } = fakeDeps({ autoCheck: () => auto })
    const u = new Updater(d)
    u.start()
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 2)
    expect(calls).toHaveLength(0)
    auto = true
    u.settingsChanged() // Schalter an -> bald pruefen
    await vi.advanceTimersByTimeAsync(3000)
    expect(calls).toHaveLength(1)
    auto = false
    u.settingsChanged()
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 2)
    expect(calls).toHaveLength(1)
    const { d: d2, calls: c2 } = fakeDeps({ autoCheck: () => false, token: () => ({ value: '', encrypted: false }) })
    const u2 = new Updater(d2)
    u2.start()
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 30)
    expect(c2).toHaveLength(0)
  })

  it('neuer Token: sofort pruefen; Token geloescht: Angebot weg, gleich einmal ohne ihn gefragt - mit Schalter aus gar nicht', async () => {
    let tok = TOKEN
    let auto = true
    const u = new Updater(deps({ token: () => ({ value: tok, encrypted: true }), autoCheck: () => auto }))
    const s = await u.tokenChanged()
    expect(s.available?.build).toBe(42)
    const n = gh.reqs.length
    tok = ''
    const s2 = await u.tokenChanged()
    expect(s2.available).toBeNull()
    expect(s2.lastResult).toBe('ohne-token')
    expect(gh.reqs.slice(n).map((r) => r.auth)).toEqual([undefined])
    tok = TOKEN
    expect((await u.tokenChanged()).available?.build).toBe(42)
    const n2 = gh.reqs.length
    tok = ''
    auto = false
    expect(await u.tokenChanged()).toMatchObject({ available: null, lastResult: 'none' })
    expect(gh.reqs.length).toBe(n2)
    u.stop()
  })
})

// ---------------------------------------------------------------------------
describe('Hilfsfunktionen', () => {
  it('Build-Vergleich, Commit-Vergleich, Plattform', () => {
    expect(isNewer({ build: 5, sha: NEW_SHA }, { build: 4, sha: OLD_SHA })).toBe(true)
    expect(isNewer({ build: 5, sha: NEW_SHA }, { build: 5, sha: OLD_SHA })).toBe(false)
    expect(isNewer({ build: 5, sha: NEW_SHA }, { build: 0, sha: '' })).toBe(true) // eigener Build ohne Nummer
    expect(isNewer({ build: 5, sha: NEW_SHA }, { build: 0, sha: NEW_SHA.slice(0, 7) })).toBe(false)
    expect(sameSha('abcdef1', 'ABCDEF1234')).toBe(true)
    expect(sameSha('', '')).toBe(false)
    expect(platformKey('win32')).toBe('windows')
    expect(platformKey('linux')).toBe('linux')
    expect(platformKey('darwin')).toBe('andere')
  })

  it('Aenderungen: eigener Build vor dem Verlauf -> "ältere nicht aufgeführt"', () => {
    const m = UpdateManifestSchema.parse({ ...manifestFor(gh) })
    expect(offerChanges(m, 30).olderOmitted).toBe(true)
    expect(offerChanges(m, 0).olderOmitted).toBe(true)
    expect(offerChanges(m, 41)).toEqual({ changes: ['Erfundene Aenderung C'], olderOmitted: false })
    const ohneVerlauf = UpdateManifestSchema.parse({ ...manifestFor(gh), history: [] })
    expect(offerChanges(ohneVerlauf, 41).changes).toEqual(['Erfundene Aenderung C'])
  })

  it('Token-Ablauf aus dem GitHub-Kopf', () => {
    expect(parseTokenExpiry('2026-11-20 12:00:00 UTC')).toBe('2026-11-20T12:00:00.000Z')
    expect(parseTokenExpiry('2026-11-20 13:00:00 +0100')).toBe('2026-11-20T12:00:00.000Z')
    expect(parseTokenExpiry('Quatsch')).toBeUndefined()
    expect(parseTokenExpiry(null)).toBeUndefined()
  })

  it('GitHub-Fehler: 401 = Token, Limit, 403', () => {
    const h = new Headers()
    expect(githubError(401, h, 'Release', 'forge-linux')).toEqual({ message: TOKEN_INVALID_MESSAGE, tokenInvalid: true })
    expect(githubError(403, new Headers({ 'x-ratelimit-remaining': '0' }), 'Release', 'forge-linux').message).toMatch(/Abfragelimit/)
    expect(githubError(403, h, 'Release', 'forge-linux').message).toMatch(/Contents: Read-only/)
  })

  it('Austauschpfade je Plattform', () => {
    expect(installTarget('win32', { PORTABLE_EXECUTABLE_FILE: 'C:\\Tools\\Forge.exe' }, true)).toEqual({ canInstall: true, art: 'einzeldatei', target: 'C:\\Tools\\Forge.exe' })
    expect(installTarget('win32', {}, true).canInstall).toBe(false)
    expect(installTarget('linux', { APPIMAGE: '/home/erfunden/Apps/Forge.AppImage' }, true)).toEqual({ canInstall: true, art: 'appimage', target: '/home/erfunden/Apps/Forge.AppImage' })
    expect(installTarget('linux', { APPIMAGE: '/x/Forge.AppImage' }, false).canInstall).toBe(false)
    expect(installTarget('darwin', {}, true).canInstall).toBe(false)
    expect(downloadPath('linux', '/home/erfunden/Apps/Forge.AppImage', 'ab12')).toBe('/home/erfunden/Apps/.Forge.AppImage.update-ab12')
    expect(downloadPath('win32', join(dir, 'Forge.exe'))).toBe(join(dir, 'Forge.new.exe'))
  })

  it('Windows-Hilfsskript: CRLF, wartet per PID, wiederholt das Ersetzen, startet neu, loescht sich; Aufruf mit /s und Doppel-Anfuehrung', () => {
    const s = windowsReplaceScript()
    expect(s).toContain('\r\n')
    expect(s).toMatch(/tasklist\.exe" \/FI "PID eq %FORGE_UPD_PID%"/)
    expect(s).toContain('PING.EXE" -n 2 127.0.0.1 >nul') // kein "timeout" (scheitert ohne Konsole)
    // Pruefung Welle 15 Punkt 8: Systemprogramme mit vollem Pfad (kein Unix-find aus Git/MSYS2, PATH ohne System32 egal)
    expect(s).toContain('set "FORGE_SYS=%SystemRoot%\\System32"')
    expect(s).toContain('| "%FORGE_SYS%\\find.exe" " %FORGE_UPD_PID% " >nul')
    expect(s).not.toMatch(/^(tasklist|find|ping) /im)
    expect(s).not.toMatch(/C:\\|\/home\//) // keine festen Pfade - alles ueber Umgebungsvariablen
    expect(s).toContain('del "%~f0"')
    // zwei Stufen: Stufe 1 startet sich per start /b in derselben unsichtbaren Konsole neu (Pfad erst in Stufe 2 ausgewertet)
    expect(s).toContain('setlocal DisableDelayedExpansion')
    expect(s).toContain('if "%FORGE_UPD_STAGE%"=="2" goto stufe2')
    expect(s).toContain('start "" /b "%FORGE_SYS%\\cmd.exe" /d /v:off /s /c ""%%FORGE_UPD_SCRIPT%%""') // Gegenpruefung: voller Pfad
    expect(s.indexOf('exit /b 0')).toBeLessThan(s.indexOf(':stufe2'))
    expect(s.indexOf('set "FORGE_UPD_STAGE="')).toBeLessThan(s.indexOf('start "" "%FORGE_UPD_DST%"')) // neues Forge erbt Stufe 2 nicht
    expect(s).not.toMatch(/[^\x00-\x7f]/) // nur ASCII (Codepage der Konsole egal)
    expect(windowsReplaceCommand('C:\\Users\\Erfunden Name\\AppData\\Local\\Temp\\forge-update-1.cmd', {})).toEqual({ cmd: 'cmd.exe', args: ['/d', '/v:off', '/s', '/c', '""C:\\Users\\Erfunden Name\\AppData\\Local\\Temp\\forge-update-1.cmd""'] })
    // Pruefung Welle 15 Punkt 8: cmd mit vollem Pfad (ComSpec, sonst System32)
    expect(windowsReplaceCommand('x.cmd', { ComSpec: 'C:\\WINDOWS\\system32\\cmd.exe' }).cmd).toBe('C:\\WINDOWS\\system32\\cmd.exe')
    expect(windowsReplaceCommand('x.cmd', { SystemRoot: 'C:\\WINDOWS' }).cmd).toBe('C:\\WINDOWS\\System32\\cmd.exe')
    // nicht losgeloest (sonst eigene Konsolenfenster fuer tasklist/ping), unsichtbar, Pfade woertlich
    expect(helperSpawnOptions({ A: '1' }, 'C:\\Tools')).toEqual({ detached: false, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, env: { A: '1' }, cwd: 'C:\\Tools' })
  })

  it('Umgebung fuer Neustart/Hilfsskript ohne Electron-/Portable-Variablen der alten Instanz', () => {
    const env = cleanChildEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', PORTABLE_EXECUTABLE_FILE: 'x', FORGE_UPD_SRC: 'alt', HOME: undefined }, { FORGE_UPD_SRC: 'neu' })
    expect(env).toEqual({ PATH: '/bin', FORGE_UPD_SRC: 'neu' })
  })

  it('Status verraet nie den Token', async () => {
    const u = new Updater(deps())
    await u.check()
    expect(JSON.stringify(u.status())).not.toContain(TOKEN)
    expect(JSON.stringify(statuses)).not.toContain(TOKEN)
    expect(existsSync(join(dir, 'Forge.AppImage'))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Pruefung Welle 15 (adversarial): Datei-Fehler, veraltete Asset-Adressen, Zeitlimits, Windows-Hilfsskript, Token-Wechsel, Reste
describe('Pruefung Welle 15: Robustheit beim Installieren', () => {
  async function winGh(): Promise<string> {
    await new Promise<void>((r) => gh.server.close(() => r()))
    gh = await startGh('forge-windows', 'Forge.exe')
    const exe = join(dir, 'Forge.exe')
    writeFileSync(exe, 'ALTE-EXE')
    return exe
  }

  it('Update-Datei laesst sich nicht anlegen (gesperrt/Ordner): Fehlermeldung statt Absturz oder ewigem "Lädt"', async () => {
    const exe = await winGh()
    mkdirSync(join(dir, 'Forge.new.exe')) // z. B. von einem Virenscanner gesperrt - hier: ein Ordner gleichen Namens
    const u = new Updater(deps({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: exe } }))
    await u.check()
    u.install({ whenIdle: false })
    const r = await Promise.race([u.whenSettled().then(() => 'fertig'), new Promise((res) => setTimeout(() => res('haengt'), 4000))])
    expect(r).toBe('fertig')
    const st = u.status()
    expect(st.phase).toBe('error')
    expect(st.message).toMatch(/lässt sich nicht anlegen/)
    expect(readFileSync(exe, 'utf8')).toBe('ALTE-EXE')
    expect(spawned).toHaveLength(0)
    expect(quits).toBe(0)
  })

  it('Release inzwischen neu gebaut (alte Asset-Adressen 404): Installieren fragt frisch ab und laedt den neuesten Build', async () => {
    const u = new Updater(deps())
    expect((await u.check()).available?.build).toBe(42)
    // naechster Push: Release geloescht und neu angelegt -> neue IDs, neue Datei, Build 43
    gh.ids = { m: '11', f: '12' }
    gh.file = Buffer.from('ERFUNDENES-APPIMAGE-BUILD-43-'.repeat(3000))
    gh.manifest = manifestFor(gh, { build: 43, sha: 'd'.repeat(40) })
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status().phase).toBe('installing')
    expect(u.status().available?.build).toBe(43)
    expect(readFileSync(join(dir, 'Forge.AppImage'))).toEqual(gh.file)
    expect(gh.reqs.some((r) => r.path.endsWith('/assets/2'))).toBe(false) // alte Adresse nie benutzt
    expect(quits).toBe(1)
  })

  it('Release beim Installieren nicht mehr neuer (z. B. von Hand aktualisiert): kein Fehler, Angebot weg, nichts ersetzt', async () => {
    const u = new Updater(deps())
    await u.check()
    gh.manifest = manifestFor(gh, { build: 40, sha: OLD_SHA })
    u.install({ whenIdle: false })
    await u.whenSettled()
    const st = u.status()
    expect(st.phase).toBe('idle')
    expect(st.available).toBeNull()
    expect(st.lastResult).toBe('aktuell')
    expect(st.message).toMatch(/inzwischen aktuell/)
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('ALTE-VERSION')
    expect(quits).toBe(0)
  })

  it('Download-Antwort kommt nie: Zeitlimit statt ewig 0 %; Abbrechen waehrend der Abfrage wirkt sofort', async () => {
    gh.hangFile = true
    const u = new Updater(deps({ requestTimeoutMs: 300 }))
    await u.check()
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status().phase).toBe('error')
    expect(u.status().message).toMatch(/Zeitlimit beim Download/)
    expect(readdirSync(dir)).toEqual(['Forge.AppImage'])
    // Abbrechen, waehrend die Antwort aussteht
    const u2 = new Updater(deps({ requestTimeoutMs: 20_000 }))
    await u2.check()
    u2.install({ whenIdle: false })
    await new Promise((r) => setTimeout(r, 150))
    u2.cancel()
    await u2.whenSettled()
    expect(u2.status().phase).toBe('idle')
    expect(u2.status().message).toBe('Update abgebrochen.')
  })

  it('GitHub haengt beim erneuten Abfragen vor dem Download: deutsche Zeitlimit-Meldung (kein englischer DOMException-Text)', async () => {
    const u = new Updater(deps({ requestTimeoutMs: 300 }))
    await u.check()
    gh.hangRelease = true
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status().phase).toBe('error')
    expect(u.status().message).toBe(TIMEOUT_MESSAGE)
    const c = await u.check()
    expect(c.message).toBe(TIMEOUT_MESSAGE)
  })

  it('Verbindung endet vorzeitig: "Download unvollständig", nichts ersetzt', async () => {
    gh.cutAfter = 5000
    const u = new Updater(deps())
    await u.check()
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status().phase).toBe('error')
    expect(u.status().message).toMatch(/Download unvollständig \(5000 von/)
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('ALTE-VERSION')
    expect(readdirSync(dir)).toEqual(['Forge.AppImage'])
  })

  it('Windows: Forge beendet sich erst, wenn Stufe 1 des Hilfsskripts fertig ist; Fehler der Stufe 1 = kein Beenden, Datei weg', async () => {
    const exe = await winGh()
    let done: (c: number) => void = () => undefined
    const u = new Updater(deps({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: exe }, spawnHelper: (cmd, args, env, cwd) => { spawned.push({ cmd, args, env, cwd }); return new Promise((r) => { done = r }) } }))
    await u.check()
    u.install({ whenIdle: false })
    await vi.waitFor(() => expect(spawned).toHaveLength(1), { timeout: 5000 })
    await new Promise((r) => setTimeout(r, 50))
    expect(quits).toBe(0) // Stufe 1 laeuft noch - Beenden wuerde sie mitreissen
    done(0)
    await u.whenSettled()
    expect(quits).toBe(1)
    // Stufe 1 scheitert
    spawned = []
    quits = 0
    rmSync(join(dir, 'Forge.new.exe'), { force: true })
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.cmd'))) rmSync(join(dir, f)) // gehoerte dem (erfolgreichen) Hilfsskript
    const u2 = new Updater(deps({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: exe }, spawnHelper: async (cmd, args, env, cwd) => { spawned.push({ cmd, args, env, cwd }); return 1 } }))
    await u2.check()
    u2.install({ whenIdle: false })
    await u2.whenSettled()
    expect(u2.status().phase).toBe('error')
    expect(u2.status().message).toMatch(/Hilfsskript ist fehlgeschlagen \(Code 1\)/)
    expect(quits).toBe(0)
    expect(existsSync(join(dir, 'Forge.new.exe'))).toBe(false)
    expect(readdirSync(dir).filter((f) => f.endsWith('.cmd'))).toEqual([])
    // Start scheitert ganz (spawn-Fehler)
    const u3 = new Updater(deps({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: exe }, spawnHelper: async () => { throw new Error('ENOENT cmd.exe') } }))
    await u3.check()
    u3.install({ whenIdle: false })
    await u3.whenSettled()
    expect(u3.status().message).toMatch(/ließ sich nicht starten/)
    expect(quits).toBe(0)
  })

  it('neuer Token waehrend einer laufenden Pruefung mit dem alten: Ergebnis gilt fuer den neuen Token (nicht "ungültig")', async () => {
    let tok = 'github_pat_ALT_UND_FALSCH'
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => { release = r })
    const u = new Updater(deps({
      token: () => ({ value: tok, encrypted: true }),
      fetch: async (url, init) => { if (url.includes('/releases/tags/') && (init?.headers as Record<string, string>).Authorization.includes('ALT')) await gate; return fetch(url, init) }
    }))
    const alt = u.check() // laeuft mit dem alten Token und bekommt gleich 401
    tok = TOKEN
    const neu = u.tokenChanged()
    release()
    await alt
    const s = await neu
    expect(s.token.invalid).toBeFalsy()
    expect(s.available?.build).toBe(42)
    u.stop()
  })

  it('Release-Seite nur auf github.com verlinkt', async () => {
    gh.htmlUrl = 'javascript:alert(1)'
    const u = new Updater(deps())
    expect((await u.check()).available?.releaseUrl).toBe('')
  })

  it('Reste abgebrochener Updates werden beim Start geloescht (nur aeltere als 10 min)', () => {
    const app = join(dir, 'Forge.AppImage')
    const alt = join(dir, '.Forge.AppImage.update-aaaa')
    const frisch = join(dir, '.Forge.AppImage.update-bbbb')
    writeFileSync(alt, 'x')
    writeFileSync(frisch, 'y')
    writeFileSync(join(dir, 'anderes.update-cccc'), 'z')
    const old = (Date.now() - LEFTOVER_MAX_AGE_MS - 60_000) / 1000
    utimesSync(alt, old, old)
    expect(leftoverFiles('linux', app).sort()).toEqual([alt, frisch].sort())
    const u = new Updater(deps({ autoCheck: () => false }))
    u.start()
    u.stop()
    expect(existsSync(alt)).toBe(false)
    expect(existsSync(frisch)).toBe(true)
    expect(existsSync(app)).toBe(true)
    // Windows: Forge.new.exe neben der exe
    const exe = join(dir, 'Forge.exe')
    const neu = join(dir, 'Forge.new.exe')
    writeFileSync(exe, 'E')
    writeFileSync(neu, 'N')
    utimesSync(neu, old, old)
    expect(leftoverFiles('win32', exe)).toEqual([neu, join(dirname(exe), 'resources', 'app.asar.neu'), join(dirname(exe), 'resources', 'app.asar.probe.cmd')]) // Welle 81: Rest eines kleinen Patches
    const w = new Updater(deps({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: exe }, autoCheck: () => false }))
    w.start()
    w.stop()
    expect(existsSync(neu)).toBe(false)
    expect(existsSync(exe)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Welle 28: Update-Karte zeigt die Stichpunkte aus NEUIGKEITEN.json (Feld neuigkeiten im Manifest), sonst die Commit-Liste
describe('Welle 28: Neuigkeiten im Manifest', () => {
  const news = [
    { id: 'w93', datum: '2026-10-17', titel: 'Erfunden C', punkte: ['Neu C1', 'Neu C2'] },
    { id: 'w92', datum: '2026-10-16', titel: 'Erfunden B', punkte: ['Neu B1'] },
    { id: 'w91', datum: '2026-10-15', titel: 'Erfunden A', punkte: ['Neu A1'] }
  ]

  it('Manifest mit neuigkeiten: die Karte bekommt nur die Punkte des neuen Eintrags', async () => {
    gh.manifest = manifestFor(gh, { neuigkeiten: { eintraege: news } } as Partial<UpdateManifest>)
    const u = new Updater(deps({ ownNews: { id: 'w92', datum: '2026-10-16' } }))
    const s = await u.check()
    expect(s.available?.news?.map((n) => n.id)).toEqual(['w93'])
    expect(s.available?.news?.[0].punkte).toEqual(['Neu C1', 'Neu C2'])
    expect(s.available?.newsOlderOmitted).toBe(false)
  })

  it('mehrere neuere Einträge: gruppiert, neueste oben', async () => {
    gh.manifest = manifestFor(gh, { neuigkeiten: { eintraege: news } } as Partial<UpdateManifest>)
    const u = new Updater(deps({ ownNews: { id: 'w91', datum: '2026-10-15' } }))
    const s = await u.check()
    expect(s.available?.news?.map((n) => n.titel)).toEqual(['Erfunden C', 'Erfunden B'])
  })

  it('altes Manifest ohne Feld: Commit-Liste wie bisher, keine zusätzliche Anfrage', async () => {
    const u = new Updater(deps({ ownNews: { id: 'w91', datum: '2026-10-15' } }))
    const before = gh.reqs.length
    const s = await u.check()
    expect(s.available?.news).toBeUndefined()
    expect(s.available?.changes).toEqual(['Erfundene Aenderung C', 'Erfundene Aenderung B'])
    // gleiche Anfragen wie ohne Neuigkeiten: Release, Manifest-Asset, signierte Adresse
    expect(gh.reqs.length - before).toBe(3)
  })
})
