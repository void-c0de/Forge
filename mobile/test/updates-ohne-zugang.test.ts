// App-Update ohne Zugang zu GitHub (src/lib/updater.ts, ../src/core/update-pause.ts): dieselben Regeln wie am PC (test/updates-ohne-zugang.test.ts
// im Hauptordner). Oeffentliches Projekt ohne Token, noch privat (404), abgelehnter Token (401), Abfragelimit (403/429), Schalter aus, Laden
// ohne Token. Die native Seite samt GitHub ist eine Attrappe (kein Netz), alle Daten sind erfunden.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_MESSAGE, AppUpdater, START_DELAY_MS, TOKEN_INVALID_MESSAGE, UPDATE_CHECK_INTERVAL_MS, type AppUpdaterDeps, type AppUpdateStatus, type NativeHttpResult, type UpdateNative } from '../src/lib/updater'
import { updatePill } from '../src/lib/update-view'
import { ERNEUERT_SATZ, type UpdatePause } from '../../src/core/update-pause'

const REPO = 'https://api.github.com/repos/void-c0de/Forge'
const TOKEN = 'github_pat_ERFUNDEN_app_ohne_zugang'
const TAG_MS = 24 * 3600_000
const manifest = { schemaVersion: 1, platform: 'android', build: 42, sha: 'b'.repeat(40), date: '2026-12-20T10:00:00.000Z', file: 'Forge-Remote.apk', size: 1000, sha256: 'd'.repeat(64), changes: ['Erfundene Aenderung'], history: [] }

let anfragen: { url: string; token: string; art: 'request' | 'download' }[]
let gh: { oeffentlich: boolean; gueltig: string; limit: null | Partial<NativeHttpResult>; ladeFehler: string }
let zustaende: AppUpdateStatus[]
let token: string
let auto: boolean
let pause: UpdatePause | null
let installiert: number

/** Antwort der API auf eine Adresse mit bzw. ohne Token. */
function api(url: string, tok: string): NativeHttpResult {
  if (tok && tok !== gh.gueltig) return { status: 401, body: '' }
  if (!tok && gh.limit) return { status: 403, body: '', ...gh.limit }
  if (!tok && !gh.oeffentlich) return { status: 404, body: '' }
  if (url.endsWith('/releases/tags/forge-remote')) return { status: 200, body: JSON.stringify({ html_url: 'https://github.com/void-c0de/Forge/releases/tag/forge-remote', assets: [{ name: 'manifest.json', size: 500, url: `${REPO}/releases/assets/1` }, { name: 'Forge-Remote.apk', size: 1000, url: `${REPO}/releases/assets/2` }] }) }
  if (url.endsWith('/assets/1')) return { status: 200, body: JSON.stringify(manifest), redirected: true }
  return { status: 404, body: '' }
}
const native = (): UpdateNative => ({
  available: true,
  async request(o) { anfragen.push({ url: o.url, token: o.token, art: 'request' }); return api(o.url, o.token) },
  async download(o) {
    anfragen.push({ url: o.url, token: o.token, art: 'download' })
    const fehler = gh.ladeFehler || (o.token && o.token !== gh.gueltig ? 'HTTP_401' : !o.token && gh.limit ? 'HTTP_403' : !o.token && !gh.oeffentlich ? 'HTTP_404' : '')
    if (fehler) throw Object.assign(new Error(fehler), { code: fehler })
    return { path: '/cache/updates/Forge-Remote.apk', size: 1000, sha256: manifest.sha256 }
  },
  cancel: async () => undefined, discard: async () => undefined, cleanup: async () => ({ kept: false }), canInstall: async () => true, openInstallSettings: async () => undefined,
  install: async () => { installiert++ }
})
const mk = (over: Partial<AppUpdaterDeps> = {}): AppUpdater => new AppUpdater({
  current: { build: 40, sha: 'a'.repeat(40) }, native: native(), token: () => token, autoCheck: () => auto, onStatus: (s) => zustaende.push(s),
  savePending: async () => undefined, loadPending: async () => null, pause: () => pause, setPause: async (p) => { pause = p }, ...over
})

beforeEach(() => {
  anfragen = []; zustaende = []; installiert = 0; pause = null
  gh = { oeffentlich: true, gueltig: TOKEN, limit: null, ladeFehler: '' }
  token = ''
  auto = true
})
afterEach(() => { vi.useRealTimers() })

describe('App-Update ohne Token', () => {
  it('oeffentlich: findet und laedt das Update mit denselben Anfragen, ohne Anmeldung', async () => {
    const u = mk()
    expect(await u.check()).toMatchObject({ lastResult: 'neu', ohneZugang: true, available: { build: 42 } })
    expect(anfragen.map((a) => a.url)).toEqual([`${REPO}/releases/tags/forge-remote`, `${REPO}/releases/assets/1`])
    await u.install()
    await u.whenSettled()
    expect(installiert).toBe(1)
    expect(anfragen.at(-1)).toEqual({ url: `${REPO}/releases/assets/2`, token: '', art: 'download' })
    expect(anfragen.every((a) => a.token === '')).toBe(true)
  })

  it('sucht von selbst 15 s nach dem Start und alle 6 Stunden; Schalter aus: nie, nur auf Tippen', async () => {
    vi.useFakeTimers()
    const u = mk()
    await u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(anfragen).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(anfragen).toHaveLength(4)
    auto = false
    u.settingsChanged()
    await vi.advanceTimersByTimeAsync(TAG_MS * 2)
    await u.resume()
    expect(anfragen).toHaveLength(4)
    await u.check()
    expect(anfragen).toHaveLength(6)
    await vi.advanceTimersByTimeAsync(TAG_MS * 2)
    expect(anfragen).toHaveLength(6)
    u.stop()
  })

  it('noch privat: ruhiger Satz, von selbst nur einmal am Tag - auch nach Neustarts und beim Zurueckkehren in die App', async () => {
    vi.useFakeTimers()
    gh.oeffentlich = false
    let u = mk()
    await u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(u.status()).toMatchObject({ lastResult: 'ohne-token', message: ACCESS_MESSAGE, phase: 'idle' })
    expect(ACCESS_MESSAGE).toBe('Für Updates braucht Forge gerade noch deinen Zugang zu GitHub. Eintragen: in den Einstellungen unter „App-Update“.')
    expect(updatePill(u.status()).kind).toBeNull()
    for (let i = 0; i < 3; i++) {
      u.stop()
      u = mk()
      await u.start()
      expect(u.status().lastResult).toBe('ohne-token')
      await vi.advanceTimersByTimeAsync(7 * 3600_000)
      await u.resume()
    }
    expect(anfragen).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(3 * 3600_000)
    expect(anfragen).toHaveLength(2)
    gh.oeffentlich = true
    expect((await u.check()).lastResult).toBe('neu')
    expect(pause).toMatchObject({ grund: 'keine', bis: 0, offen: true })
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(anfragen).toHaveLength(6)
    u.stop()
  })

  it('Release fehlt kurz (jeder Build legt es neu an): Angebot bleibt, ruhiger Satz, nach 6 Stunden wieder - auch nach einem Neustart', async () => {
    vi.useFakeTimers()
    let u = mk()
    await u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    gh.oeffentlich = false
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(u.status()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ, ohneZugang: true, phase: 'idle', available: { build: 42 } })
    gh.oeffentlich = true
    const n = anfragen.length
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(anfragen).toHaveLength(n + 2)
    expect(u.status().lastResult).toBe('neu')
    u.stop()
    // Neustart, und genau die erste Suche trifft die Luecke
    gh.oeffentlich = false
    u = mk()
    await u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(u.status()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ })
    // fehlt es einen ganzen Tag, gilt das Projekt wieder als privat
    await vi.advanceTimersByTimeAsync(TAG_MS + UPDATE_CHECK_INTERVAL_MS)
    expect(u.status()).toMatchObject({ lastResult: 'ohne-token', message: ACCESS_MESSAGE, available: null })
    expect(pause).toMatchObject({ grund: 'zugang' })
    u.stop()
  })

  it('Zugang vom PC oder eingetippt: gilt sofort', async () => {
    gh.oeffentlich = false
    const u = mk()
    await u.check()
    token = TOKEN
    expect(await u.tokenChanged()).toMatchObject({ lastResult: 'neu', available: { build: 42 } })
    expect(pause).toBeNull()
    u.stop()
  })
})

describe('App-Update: Token abgelehnt (401)', () => {
  beforeEach(() => { token = 'github_pat_ERFUNDEN_abgelaufen' })

  it('oeffentlich: einmal ohne ihn, dann ohne ihn weiter - keine Beschwerde, auch beim Laden', async () => {
    const u = mk()
    expect(await u.check()).toMatchObject({ lastResult: 'neu', ohneZugang: true, token: { set: true } })
    expect(anfragen.map((a) => !!a.token)).toEqual([true, false, false])
    await u.install()
    await u.whenSettled()
    expect(installiert).toBe(1)
    expect(zustaende.some((z) => z.token.invalid)).toBe(false)
  })

  it('privat: erst dann ist der Token schuld; laeuft er genau vor dem Laden ab, ebenso', async () => {
    gh.oeffentlich = false
    expect(await mk().check()).toMatchObject({ lastResult: 'fehler', message: TOKEN_INVALID_MESSAGE, token: { invalid: true } })
    expect(anfragen.map((a) => !!a.token)).toEqual([true, false])
    for (const oeffentlich of [false, true]) {
      token = TOKEN
      gh = { oeffentlich, gueltig: TOKEN, limit: null, ladeFehler: '' }
      installiert = 0
      const n = native()
      const u = mk({ native: { ...n, download: (o, f) => { gh.gueltig = 'x'; return n.download(o, f) } } })
      await u.check()
      await u.install()
      await u.whenSettled()
      if (oeffentlich) expect(installiert).toBe(1)
      else expect(u.status()).toMatchObject({ phase: 'error', message: TOKEN_INVALID_MESSAGE, token: { invalid: true } })
    }
  })

  it('gueltiger Token: alles wie bisher, nie ohne ihn', async () => {
    token = TOKEN
    gh.oeffentlich = false
    const s = await mk().check()
    expect(s.lastResult).toBe('neu')
    expect(s.ohneZugang).toBeUndefined()
    expect(anfragen.every((a) => a.token === TOKEN)).toBe(true)
  })
})

describe('App-Update: Abfragelimit ohne Token', () => {
  it('ruhig; bis zu der Zeit, die GitHub nennt, keine Anfrage, auch nicht auf Tippen oder nach einem Neustart', async () => {
    vi.useFakeTimers()
    gh.limit = { rateRemaining: '0', rateReset: String(Math.floor(Date.now() / 1000) + START_DELAY_MS / 1000 + 25 * 60), date: undefined }
    let u = mk()
    await u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(u.status()).toMatchObject({ lastResult: 'warten', phase: 'idle', message: expect.stringMatching(/Ab \d\d:\d\d Uhr geht es wieder/) })
    gh.limit = null
    expect((await u.check()).lastResult).toBe('warten')
    u.stop()
    u = mk()
    await u.start()
    await vi.advanceTimersByTimeAsync(24 * 60_000)
    expect(anfragen).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(61_000)
    expect(u.status().lastResult).toBe('neu')
    u.stop()
  })

  it('429 mit retry-after; Limit beim Laden: Meldung mit Uhrzeit, Angebot bleibt; Fehler des Download-Servers ist kein Limit', async () => {
    gh.limit = { status: 429, retryAfter: '600' }
    const t = Date.now()
    await mk().check()
    expect(pause!.grund).toBe('limit')
    expect(Math.round((pause!.bis - t) / 1000)).toBeGreaterThanOrEqual(600)
    expect(Math.round((pause!.bis - t) / 1000)).toBeLessThan(605)
    gh.limit = null
    pause = null
    const n = native()
    const u = mk({ native: { ...n, download: (o, f) => { gh.limit = {}; return n.download(o, f) } } })
    await u.check()
    await u.install()
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/keine weiteren Anfragen an\. Ab /), available: { build: 42 } })
    expect(await u.check()).toMatchObject({ phase: 'idle', lastResult: 'warten' })
    gh.limit = null
    pause = null
    gh.ladeFehler = 'DL_403'
    const v = mk()
    await v.check()
    await v.install()
    await v.whenSettled()
    expect(v.status()).toMatchObject({ phase: 'error', message: 'Download fehlgeschlagen (Fehler 403) – später erneut versuchen.' })
    expect(pause).toMatchObject({ grund: 'keine', offen: true })
  })
})
