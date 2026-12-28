// Updates ohne Zugang zu GitHub (src/main/updater.ts, src/core/update-pause.ts): oeffentliches Projekt ohne Token, noch privates Projekt
// (404), abgelehnter Token (401) mit Rueckfall, Abfragelimit (403/429), Schalter aus, Download ohne Token. GitHub ist hier eine Attrappe
// (kein Netz), alle Daten sind erfunden.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ACCESS_MESSAGE, readPauseFile, START_DELAY_MS, TOKEN_INVALID_MESSAGE, TOKEN_UNREADABLE_MESSAGE, Updater, writePauseFile, type UpdaterDeps } from '../src/main/updater'
import { UPDATE_CHECK_INTERVAL_MS, type UpdateStatus } from '../src/core/types'
import { ERNEUERT_SATZ, limitEnde, limitSatz, LIMIT_PAUSE_MS, parsePause, pauseRest, ZUGANG_PAUSE_MS } from '../src/core/update-pause'

const API = 'https://api.github.com'
const REPO = `${API}/repos/void-c0de/Forge`
const SIGNIERT = 'https://release-assets.githubusercontent.com/erfunden'
const TOKEN = 'github_pat_ERFUNDEN_ohne_zugang'
const TAG_MS = 24 * 3600_000
const datei = Buffer.from('ERFUNDENES-APPIMAGE-'.repeat(50))
const manifest = { schemaVersion: 1, platform: 'linux', build: 42, sha: 'b'.repeat(40), date: '2026-12-20T10:00:00.000Z', file: 'Forge.AppImage', size: datei.length, sha256: createHash('sha256').update(datei).digest('hex'), changes: ['Erfundene Aenderung'], history: [] }
const versions = { schemaVersion: 1, platform: 'linux', builds: [{ build: 42, sha: 'b'.repeat(40), date: '', title: 'Neu', changes: [], size: datei.length, sha256: manifest.sha256 }, { build: 39, sha: 'c'.repeat(40), date: '', title: 'Alt', changes: [], size: datei.length, sha256: manifest.sha256 }] }

interface Anfrage { url: string; auth: string | undefined; kopf: Record<string, string> }
let anfragen: Anfrage[]
/** Zustand von „GitHub“. */
let gh: { oeffentlich: boolean; gueltig: string; limit: null | { status: number; kopf?: Record<string, string> }; offline: boolean }
let zustaende: UpdateStatus[]
let token: { value: string; encrypted: boolean; unreadable?: boolean }
let auto: boolean
let dir: string
let neustarts: string[]

const json = (o: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(o), { status, headers })
const hole = async (url: string, init?: RequestInit): Promise<Response> => {
  const kopf = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>))
  anfragen.push({ url, auth: kopf['Authorization'], kopf })
  if (gh.offline) throw new TypeError('fetch failed')
  if (url.startsWith(SIGNIERT)) {
    if (kopf['Authorization']) return json({ message: 'Token darf hier nicht ankommen' }, 400)
    const f = url.slice(SIGNIERT.length + 1).split('?')[0]
    return f === 'manifest' ? json(manifest) : f === 'versions' ? json(versions) : new Response(datei)
  }
  if (!url.startsWith(`${REPO}/`)) throw new Error(`fremde Adresse: ${url}`)
  const mit = kopf['Authorization']
  if (mit && mit !== `Bearer ${gh.gueltig}`) return json({ message: 'Bad credentials' }, 401)
  if (!mit && gh.limit) return json({ message: 'API rate limit exceeded' }, gh.limit.status, gh.limit.kopf)
  if (!mit && !gh.oeffentlich) return json({ message: 'Not Found' }, 404)
  const tag = /\/releases\/tags\/(.+)$/.exec(url)?.[1]
  if (tag) {
    if (tag !== 'forge-linux') return json({ message: 'Not Found' }, 404)
    return json({ html_url: 'https://github.com/void-c0de/Forge/releases/tag/forge-linux', assets: [['manifest.json', 'manifest', 500], ['versions.json', 'versions', 500], ['Forge.AppImage', 'datei', datei.length]].map(([name, id, size]) => ({ name, size, url: `${REPO}/releases/assets/${id}` })) })
  }
  if (kopf['Accept'] !== 'application/octet-stream') return json({}, 415)
  return new Response(null, { status: 302, headers: { location: `${SIGNIERT}/${url.split('/').pop()}?sig=erfunden` } })
}
const api = (): Anfrage[] => anfragen.filter((a) => a.url.startsWith(API))
const pauseDatei = (): string => join(dir, 'update-pause.json')
/** Nach einer Antwort ohne Zugang: keine Pause mehr, gemerkt ist nur, dass das Projekt oeffentlich ist. */
const nurOffen = (): void => { expect(readPauseFile(pauseDatei())).toMatchObject({ grund: 'keine', bis: 0, offen: true }) }

function mk(over: Partial<UpdaterDeps> = {}): Updater {
  return new Updater({
    current: { version: '0.1.0', build: 40, sha: 'a'.repeat(40), commit: 'aaaaaaa', builtAt: '' }, platform: 'linux', packaged: true, env: { APPIMAGE: join(dir, 'Forge.AppImage') },
    token: () => token, autoCheck: () => auto, isBusy: () => false, onStatus: (s) => zustaende.push(s), tempDir: () => dir, spawnHelper: async () => 0,
    relaunch: (p) => { neustarts.push(p) }, quit: () => undefined, fetch: hole, pause: () => readPauseFile(pauseDatei()), setPause: (p) => writePauseFile(pauseDatei(), p),
    ...over
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forge-ohne-zugang-'))
  writeFileSync(join(dir, 'Forge.AppImage'), 'ALTE-VERSION')
  anfragen = []; zustaende = []; neustarts = []
  gh = { oeffentlich: true, gueltig: TOKEN, limit: null, offline: false }
  token = { value: '', encrypted: false }
  auto = true
})
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })

describe('Oeffentliches Projekt, kein Token', () => {
  it('findet das Update mit denselben zwei Anfragen, nur an api.github.com und die signierte Adresse, ohne Anmeldung und ohne Angaben', async () => {
    const s = await mk().check()
    expect(s).toMatchObject({ lastResult: 'neu', ohneZugang: true, available: { build: 42 }, token: { set: false } })
    expect(anfragen.map((a) => a.url)).toEqual([`${REPO}/releases/tags/forge-linux`, `${REPO}/releases/assets/manifest`, `${SIGNIERT}/manifest?sig=erfunden`])
    for (const a of anfragen) {
      expect(Object.keys(a.kopf).filter((k) => !['Accept', 'X-GitHub-Api-Version', 'User-Agent'].includes(k))).toEqual([])
      expect(a.kopf['User-Agent']).toBe('Forge-Updater')
    }
    nurOffen()
  })

  it('sucht von selbst: 20 s nach dem Start, dann jede Stunde', async () => {
    vi.useFakeTimers()
    const u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(api()).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(api()).toHaveLength(4)
    u.stop()
  })

  it('Schalter aus: von selbst keine Anfrage; „Jetzt suchen“ geht trotzdem', async () => {
    vi.useFakeTimers()
    auto = false
    const u = mk()
    u.start()
    u.settingsChanged()
    await vi.advanceTimersByTimeAsync(TAG_MS * 3)
    expect(anfragen).toEqual([])
    expect((await u.check()).available?.build).toBe(42)
    const n = anfragen.length
    await vi.advanceTimersByTimeAsync(TAG_MS * 3)
    expect(anfragen).toHaveLength(n) // die Suche von Hand startet keinen Zeitplan
    u.stop()
  })

  it('laedt und installiert ohne Token: Datei ueber api.github.com, dann die signierte Adresse', async () => {
    const u = mk()
    await u.check()
    anfragen = []
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(readFileSync(join(dir, 'Forge.AppImage'))).toEqual(datei)
    expect(neustarts).toEqual([join(dir, 'Forge.AppImage')])
    expect(anfragen.slice(-2).map((a) => a.url)).toEqual([`${REPO}/releases/assets/datei`, `${SIGNIERT}/datei?sig=erfunden`])
    expect(anfragen.at(-2)!.kopf['Accept']).toBe('application/octet-stream')
    expect(anfragen.every((a) => a.auth === undefined)).toBe(true)
  })

  it('zeigt auch die Versionsliste; ein Build, den es nicht mehr gibt, ist kein Zugangs-Problem', async () => {
    const u = mk()
    expect((await u.listVersions()).builds.map((b) => b.build)).toEqual([42, 39])
    u.install({ whenIdle: false, build: 39 })
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/forge-linux-b39“ gibt es auf GitHub nicht/) })
    expect(u.status().lastResult).not.toBe('ohne-token')
    nurOffen()
  })

  it('einzelne Forge.exe: bietet das feste Installieren erst an, wenn GitHub geantwortet hat', async () => {
    const u = mk({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: join(dir, 'Forge.exe'), LOCALAPPDATA: dir }, fetch: async (url, init) => {
      const r = await hole(url.replace('forge-windows', 'forge-linux'), init)
      return url.includes('/manifest?') ? json({ ...manifest, platform: 'windows' }) : r
    } })
    expect(u.status().umzug).toEqual({ anbieten: false })
    expect((await u.check()).umzug).toEqual({ anbieten: true })
  })
})

describe('Release fehlt kurz (jeder Build loescht es und legt es neu an)', () => {
  it('einmal 404 bei einer stuendlichen Suche: Angebot bleibt, ruhiger Satz, nach einer Stunde wieder', async () => {
    vi.useFakeTimers()
    const u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS + UPDATE_CHECK_INTERVAL_MS)
    gh.oeffentlich = false
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(u.status()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ, ohneZugang: true, phase: 'idle', available: { build: 42 } })
    expect(ERNEUERT_SATZ).toContain('Das Release wird vielleicht gerade erneuert')
    gh.oeffentlich = true
    const n = api().length
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(api()).toHaveLength(n + 2)
    expect(u.status()).toMatchObject({ lastResult: 'neu', available: { build: 42 } })
    nurOffen()
    u.stop()
  })

  it('auch gleich nach einem Neustart und mit abgelaufenem Token: gemerkt ist, dass es schon ohne ging', async () => {
    vi.useFakeTimers()
    await mk().check()
    gh.oeffentlich = false
    for (const t of ['', 'github_pat_ERFUNDEN_abgelaufen']) {
      token = { value: t, encrypted: true }
      const u = mk()
      u.start()
      await vi.advanceTimersByTimeAsync(START_DELAY_MS)
      expect(u.status()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ, ohneZugang: true })
      expect(u.status().token.invalid).toBeUndefined()
      u.stop()
    }
  })

  it('fehlt es zwischen zwei Anfragen einer Suche oder beim Installieren: derselbe Satz, Angebot bleibt, nichts ersetzt', async () => {
    const u = mk({ fetch: (url, init) => (url.endsWith('/assets/manifest') && !gh.oeffentlich ? Promise.resolve(json({}, 404)) : url.includes('/tags/') ? Promise.resolve().then(() => { const o = gh.oeffentlich; gh.oeffentlich = true; return hole(url, init).finally(() => { gh.oeffentlich = o }) }) : hole(url, init)) })
    await u.check()
    gh.oeffentlich = false
    expect(await u.check()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ, available: { build: 42 } })
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', message: ERNEUERT_SATZ, available: { build: 42 } })
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('ALTE-VERSION')
  })

  it('fehlt es einen ganzen Tag, gilt das Projekt wieder als privat; ein Limit dazwischen vergisst nichts', async () => {
    vi.useFakeTimers()
    const u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    gh.limit = { status: 429, kopf: { 'retry-after': '600' } }
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(readPauseFile(pauseDatei())).toMatchObject({ grund: 'limit', offen: true })
    gh.limit = null
    gh.oeffentlich = false
    await vi.advanceTimersByTimeAsync(601_000)
    expect(u.status()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ })
    await vi.advanceTimersByTimeAsync(TAG_MS - UPDATE_CHECK_INTERVAL_MS)
    expect(u.status()).toMatchObject({ lastResult: 'warten', message: ERNEUERT_SATZ })
    await vi.advanceTimersByTimeAsync(2 * UPDATE_CHECK_INTERVAL_MS)
    expect(u.status()).toMatchObject({ lastResult: 'ohne-token', message: ACCESS_MESSAGE, available: null })
    expect(readPauseFile(pauseDatei())).toMatchObject({ grund: 'zugang' })
    expect(readPauseFile(pauseDatei())!.offen).toBeUndefined()
    u.stop()
  })
})

describe('Projekt noch privat, kein Token (404)', () => {
  beforeEach(() => { gh.oeffentlich = false })

  it('ruhiger Satz mit dem Weg zum Zugang, kein Fehler', async () => {
    const s = await mk().check()
    expect(s).toMatchObject({ lastResult: 'ohne-token', message: ACCESS_MESSAGE, phase: 'idle', available: null })
    expect(ACCESS_MESSAGE).toContain('Für Updates braucht Forge gerade noch deinen Zugang zu GitHub')
    expect(ACCESS_MESSAGE).toContain('Einstellungen → System')
    expect(s.token.invalid).toBeUndefined()
    expect(anfragen).toHaveLength(1)
  })

  it('fragt von selbst nur noch einmal am Tag, auch nach Neustarts; von Hand geht es sofort und danach wieder stuendlich', async () => {
    vi.useFakeTimers()
    let u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(anfragen).toHaveLength(1)
    for (let i = 0; i < 5; i++) { // Forge fuenfmal neu gestartet
      u.stop()
      u = mk()
      u.start()
      expect(u.status()).toMatchObject({ lastResult: 'ohne-token', message: ACCESS_MESSAGE })
      expect(u.status().lastCheckAt).toBeGreaterThan(0)
      await vi.advanceTimersByTimeAsync(3600_000)
    }
    expect(anfragen).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(TAG_MS - 5 * 3600_000)
    expect(anfragen).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(TAG_MS / 2)
    expect(anfragen).toHaveLength(2)
    gh.oeffentlich = true
    expect((await u.check()).lastResult).toBe('neu')
    nurOffen()
    const n = api().length
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(api()).toHaveLength(n + 2)
    u.stop()
  })

  it('Zugang eingetragen: gilt sofort, dann stuendlich wie immer', async () => {
    vi.useFakeTimers()
    const u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    token = { value: TOKEN, encrypted: true }
    expect(await u.tokenChanged()).toMatchObject({ lastResult: 'neu', available: { build: 42 } })
    expect(existsSync(pauseDatei())).toBe(false)
    const n = api().length
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(api().slice(n).map((a) => a.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`])
    u.stop()
  })

  it('kein Netz ist weiter eine klare Meldung und zaehlt nicht als „privat“', async () => {
    gh.offline = true
    expect(await mk().check()).toMatchObject({ lastResult: 'fehler', message: expect.stringMatching(/nicht erreichbar/) })
    expect(readPauseFile(pauseDatei())).toBeNull()
  })
})

describe('Token abgelehnt (401)', () => {
  beforeEach(() => { token = { value: 'github_pat_ERFUNDEN_abgelaufen', encrypted: true } })

  it('oeffentlich: einmal ohne ihn wiederholt, dann ohne ihn weiter - keine Beschwerde, auch beim Laden', async () => {
    const u = mk()
    const s = await u.check()
    expect(s).toMatchObject({ lastResult: 'neu', ohneZugang: true, available: { build: 42 } })
    expect(s.token).toEqual({ set: true, encrypted: true })
    expect(api().map((a) => !!a.auth)).toEqual([true, false, false]) // Release mit, ohne; manifest.json gleich ohne
    expect(zustaende.some((z) => z.token.invalid)).toBe(false)
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(readFileSync(join(dir, 'Forge.AppImage'))).toEqual(datei)
    expect(anfragen.filter((a) => a.url.startsWith(SIGNIERT)).every((a) => !a.auth)).toBe(true)
    expect(zustaende.some((z) => z.token.invalid)).toBe(false)
  })

  it('privat: erst wenn es auch ohne ihn nicht geht, ist der Token schuld; danach heilt es von selbst', async () => {
    gh.oeffentlich = false
    const u = mk()
    expect(await u.check()).toMatchObject({ lastResult: 'fehler', message: TOKEN_INVALID_MESSAGE, token: { invalid: true } })
    expect(api().map((a) => !!a.auth)).toEqual([true, false])
    gh.oeffentlich = true
    const s = await u.check()
    expect(s.lastResult).toBe('neu')
    expect(s.token.invalid).toBeUndefined()
  })

  it('laeuft der Token genau vor dem Laden ab, ist im privaten Projekt er schuld, im oeffentlichen geht es weiter', async () => {
    for (const oeffentlich of [false, true]) {
      gh = { oeffentlich, gueltig: TOKEN, limit: null, offline: false }
      token = { value: TOKEN, encrypted: true }
      neustarts = []
      const u = mk({ fetch: (url, init) => { if (url.endsWith('/assets/datei')) gh.gueltig = 'x'; return hole(url, init) } })
      await u.check()
      u.install({ whenIdle: false })
      await u.whenSettled()
      if (oeffentlich) expect(neustarts).toHaveLength(1)
      else expect(u.status()).toMatchObject({ phase: 'error', message: TOKEN_INVALID_MESSAGE, token: { invalid: true } })
    }
  })

  it('gueltiger Token: alles wie bisher, nie eine Anfrage ohne ihn', async () => {
    token = { value: TOKEN, encrypted: true }
    gh.oeffentlich = false
    const s = await mk().check()
    expect(s.lastResult).toBe('neu')
    expect(s.ohneZugang).toBeUndefined()
    expect(api().every((a) => a.auth === `Bearer ${TOKEN}`)).toBe(true)
    expect(anfragen.at(-1)!.auth).toBeUndefined() // signierte Adresse
  })

  it('nicht entschluesselbar: geht ohne ihn, wenn oeffentlich; sonst der Satz dazu', async () => {
    token = { value: '', encrypted: false, unreadable: true }
    expect(await mk().check()).toMatchObject({ lastResult: 'neu', ohneZugang: true })
    gh.oeffentlich = false
    rmSync(pauseDatei()) // noch nie oeffentlich gewesen
    expect(await mk().check()).toMatchObject({ lastResult: 'ohne-token', message: TOKEN_UNREADABLE_MESSAGE })
  })
})

describe('Abfragelimit ohne Token (403/429)', () => {
  const inS = (s: number): string => String(Math.floor(Date.now() / 1000) + s)

  it('ruhig, naechster Versuch nach der Zeit, die GitHub nennt; bis dahin auch auf Klick und nach einem Neustart keine Anfrage', async () => {
    vi.useFakeTimers()
    gh.limit = { status: 403, kopf: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inS(START_DELAY_MS / 1000 + 25 * 60) } }
    let u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(anfragen).toHaveLength(1)
    expect(u.status()).toMatchObject({ lastResult: 'warten', phase: 'idle', message: expect.stringMatching(/Ab \d\d:\d\d Uhr geht es wieder/) })
    gh.limit = null
    expect((await u.check()).lastResult).toBe('warten')
    await expect(u.listVersions()).rejects.toThrow(/keine weiteren Anfragen/)
    u.stop()
    u = mk()
    u.start()
    expect(u.status().lastResult).toBe('warten')
    await vi.advanceTimersByTimeAsync(24 * 60_000)
    expect(anfragen).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(61_000)
    expect(u.status()).toMatchObject({ lastResult: 'neu', available: { build: 42 } })
    nurOffen()
    u.stop()
  })

  it('429 mit retry-after; ein schon gefundenes Update bleibt stehen', async () => {
    vi.useFakeTimers()
    const u = mk()
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    gh.limit = { status: 429, kopf: { 'retry-after': '600' } }
    const n = anfragen.length
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(anfragen).toHaveLength(n + 1)
    expect(u.status()).toMatchObject({ lastResult: 'warten', available: { build: 42 } })
    gh.limit = null
    await vi.advanceTimersByTimeAsync(601_000)
    expect(u.status().lastResult).toBe('neu')
    u.stop()
  })

  it('Limit beim Laden: klare Meldung mit Uhrzeit, nichts ersetzt', async () => {
    const u = mk({ fetch: (url, init) => { if (url.endsWith('/assets/datei')) gh.limit = { status: 403, kopf: { 'retry-after': '120' } }; return hole(url, init) } })
    await u.check()
    u.install({ whenIdle: false })
    await u.whenSettled()
    expect(u.status()).toMatchObject({ phase: 'error', message: expect.stringMatching(/keine weiteren Anfragen an\. Ab /), available: { build: 42 } })
    expect(readFileSync(join(dir, 'Forge.AppImage'), 'utf8')).toBe('ALTE-VERSION')
    // „Jetzt suchen“ danach: ruhig, kein roter Rest
    expect(await u.check()).toMatchObject({ phase: 'idle', lastResult: 'warten' })
  })

  it('ein Token umgeht das Limit sofort', async () => {
    gh.limit = { status: 403, kopf: { 'retry-after': '1800' } }
    const u = mk()
    await u.check()
    token = { value: TOKEN, encrypted: true }
    expect((await u.tokenChanged()).lastResult).toBe('neu')
    u.stop()
  })
})

describe('Pause (rein)', () => {
  const now = Date.parse('2026-12-20T10:00:00Z')
  it('Zeit aus retry-after (Sekunden, Datum), sonst reset, sonst eine Stunde; mit der Uhr von GitHub gerechnet', () => {
    expect(limitEnde({ retryAfter: '90', reset: '1' }, now)).toBe(now + 90_000)
    expect(limitEnde({ retryAfter: 'Sun, 20 Dec 2026 10:05:00 GMT' }, now)).toBe(now + 300_000)
    expect(limitEnde({ reset: String(now / 1000 + 1200) }, now)).toBe(now + 1_200_000)
    // Uhr des PCs geht zwei Stunden vor bzw. nach
    for (const falsch of [-7_200_000, 7_200_000]) expect(limitEnde({ reset: String(now / 1000 + 1200), datum: new Date(now).toUTCString() }, now + falsch)).toBe(now + falsch + 1_200_000)
    expect(limitEnde({}, now)).toBe(now + LIMIT_PAUSE_MS)
    expect(limitEnde({ retryAfter: 'Quatsch', reset: '-5' }, now)).toBe(now + LIMIT_PAUSE_MS)
    expect(limitEnde({ retryAfter: '0' }, now)).toBe(now + 60_000)
    expect(limitEnde({ retryAfter: '99999999' }, now)).toBe(now + TAG_MS)
  })
  it('Satz mit Uhrzeit, an einem anderen Tag mit Datum', () => {
    const mittag = new Date(2026, 11, 20, 12, 0, 0).getTime()
    expect(limitSatz(mittag + 90_500, mittag)).toContain('Ab 12:02 Uhr geht es wieder.')
    expect(limitSatz(mittag + 13 * 3600_000, mittag)).toMatch(/Ab 21\.12\.?, 01:00 Uhr/)
  })
  it('gemerkte Pause: kaputt, abgelaufen oder weit in der Zukunft (Uhr verstellt) zaehlt nicht', () => {
    expect(parsePause({ grund: 'zugang', seit: 1, bis: 2 })).toEqual({ grund: 'zugang', seit: 1, bis: 2 })
    expect(parsePause({ grund: 'keine', seit: 1, bis: 0, offen: true, fehltSeit: 5, v: 1 })).toEqual({ grund: 'keine', seit: 1, bis: 0, offen: true, fehltSeit: 5 })
    for (const x of [null, 'x', {}, { grund: 'sonst', seit: 1, bis: 2 }, { grund: 'limit', seit: '1', bis: 2 }, { grund: 'limit', seit: 1, bis: Infinity }]) expect(parsePause(x)).toBeNull()
    expect(pauseRest({ grund: 'zugang', seit: now, bis: now + ZUGANG_PAUSE_MS }, now)).toBe(ZUGANG_PAUSE_MS)
    expect(pauseRest({ grund: 'zugang', seit: 0, bis: now - 1 }, now)).toBe(0)
    expect(pauseRest({ grund: 'zugang', seit: now, bis: now + 3 * TAG_MS }, now)).toBe(0)
    writeFileSync(pauseDatei(), 'kaputt')
    expect(readPauseFile(pauseDatei())).toBeNull()
  })
})
