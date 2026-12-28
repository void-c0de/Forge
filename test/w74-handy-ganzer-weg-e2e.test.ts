// Der ganze Weg in der GEBAUTEN App: Handy-Client (derselbe Code wie in der Android-App) meldet sich verschluesselt an, oeffnet die Webseite
// eines Projekts, tippt darauf und bekommt das Bild; ohne Anmeldung geht nichts, beim Trennen ist die Seite sofort zu. Dazu Regeln und Pruefbefehl
// vom Handy. Eigener Datenordner, alles erfunden. Braucht eine Anzeige (Linux: xvfb-run -a), sonst uebersprungen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket as NodeWs } from 'ws'
import type { SeiteOffen, SeitenStand } from '../src/core/handy-seite'
import { ForgeClient, type WsCtor } from '../mobile/src/lib/client'
import { SeitenVerbindung } from '../mobile/src/lib/seite'
import { CH, type Session } from '../mobile/src/lib/types'
import { waehle } from '../mobile/src/lib/verbinden'

const root = join(__dirname, '..')
const an = process.platform !== 'linux' || !!process.env['DISPLAY']
const TOKEN = 'erfundener-token-abcdefghijklmnop', PC = '0123456789abcdef'.repeat(2)
const Ws = NodeWs as unknown as WsCtor
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const bis = async (f: () => boolean, ms = 15_000): Promise<void> => { for (const t = Date.now(); !f();) { if (Date.now() - t > ms) throw new Error('Zeitlimit'); await warte(20) } }

describe.skipIf(!an)('Handy und gebaute App', () => {
  let dir = '', cwd = '', p: ChildProcess, port = 0, pruefPort = 0
  /** Im Hauptprozess der laufenden App nachsehen (Node-Pruefanschluss, nur in diesem Test offen). E = Electron. */
  const drin = async <T,>(code: string): Promise<T> => {
    const [z] = (await (await fetch(`http://127.0.0.1:${pruefPort}/json`)).json()) as { webSocketDebuggerUrl: string }[]
    const w = new NodeWs(z!.webSocketDebuggerUrl)
    await new Promise((ok, nein) => { w.once('open', ok); w.once('error', nein) })
    w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(async () => { const E = process.getBuiltinModule('node:module').createRequire('/x.js')('electron'); ${code} })()`, awaitPromise: true, returnByValue: true } }))
    const r = await new Promise<{ result: { result: { value: T }; exceptionDetails?: unknown } }>((ok) => w.on('message', (b) => { const m = JSON.parse(String(b)); if (m.id === 1) ok(m) }))
    w.close()
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  const handy = (token = TOKEN): ForgeClient => new ForgeClient({ device: 'Testhandy', deviceId: 'geraet-1', WebSocketImpl: Ws, backoffMinMs: 50, backoffMaxMs: 300, waehlen: (signal) => waehle({ wege: [{ host: '127.0.0.1', port }], daten: { token, pcId: PC, device: 'Testhandy', deviceId: 'geraet-1', Ws, fristMs: 2000 }, signal }) })
  beforeAll(async () => {
    if (!existsSync(join(root, 'out/main/haupt.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
    dir = mkdtempSync(join(tmpdir(), 'forge-w74-weg-'))
    cwd = join(dir, 'laden')
    mkdirSync(cwd); mkdirSync(join(dir, 'Forge'))
    writeFileSync(join(cwd, 'index.html'), '<title>Laden</title><button style="position:fixed;left:0;top:0;width:200px;height:100px" onclick="document.title=\'Bestellt\'">Bestellen</button>')
    const frei = (): Promise<number> => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const n = (s.address() as AddressInfo).port; s.close(() => ok(n)) }) })
    port = await frei(); pruefPort = await frei()
    writeFileSync(join(dir, 'Forge', 'projects.json'), JSON.stringify([cwd])) // am PC schon benutzt: neue Ordner waehlt man nur dort
    writeFileSync(join(dir, 'Forge', 'settings.json'), JSON.stringify({ remote: { enabled: true, port, token: TOKEN, pcId: PC, lanOnly: true } }))
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: dir, APPDATA: dir, HOME: dir }
    for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) delete env[k]
    p = spawn(createRequire(import.meta.url)('electron') as unknown as string, [`--inspect=127.0.0.1:${pruefPort}`, join(root, 'out/main/index.js'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { cwd: dir, env, stdio: 'ignore' })
  }, 180_000)
  afterAll(async () => { if (p.exitCode !== null || p.signalCode) { rmSync(dir, { recursive: true, force: true }); return } const zu = new Promise((r) => p.once('exit', r)); p.kill('SIGTERM'); await Promise.race([zu, warte(8_000).then(() => p.kill('SIGKILL'))]); rmSync(dir, { recursive: true, force: true }) })

  it('Seite öffnen, antippen, Bild bekommen; falscher Token kommt nicht hinein; getrennt = Seite zu', async () => {
    const c = handy()
    c.connect()
    await bis(() => c.state === 'connected', 45_000)
    await expect(c.call(CH.SESSION_CREATE, { cwd: tmpdir(), mode: 'auto' })).rejects.toThrow('am PC')
    const s = await c.call<Session>(CH.SESSION_CREATE, { cwd, mode: 'auto' })
    const offen: SeiteOffen[] = [], staende: SeitenStand[] = []
    const v = new SeitenVerbindung((ch, o) => c.call(ch, o), s.id, () => ({ breite: 360, hoehe: 500, dichte: 2 }), () => false, { offen: (o) => offen.push(o), stand: (x) => staende.push(x), pause: () => undefined, zuAlt: () => undefined }, String, () => false)
    v.start()
    await bis(() => staende.some((x) => !!x.bild) && staende.at(-1)!.titel === 'Laden' && !staende.at(-1)!.laedt)
    expect(offen[0]).toMatchObject({ adresse: 'index.html', seiten: ['index.html'] })
    expect(staende.find((x) => x.bild)!.bild!.startsWith('data:image/jpeg;base64,')).toBe(true)
    await warte(400)
    v.tu({ a: 'ab', x: 50, y: 50 }, { a: 'auf', x: 50, y: 50 })
    await bis(() => staende.at(-1)!.titel === 'Bestellt')
    // Fremde Adressen und Taten ausserhalb der Regeln lehnt der PC ab
    await expect(c.call(CH.REMOTE_SEITE_TUN, { id: offen[0]!.id, nr: 99, taten: [{ a: 'skript', code: 'x' }] })).rejects.toThrow()
    const falsch = handy('ein-ganz-anderer-token-xyz')
    falsch.connect(); await warte(1200)
    expect(falsch.state).not.toBe('connected')
    falsch.close()
    // Verbindung weg: beim naechsten Mal gibt es die Seite nicht mehr
    c.close(); await warte(600)
    const d = handy()
    d.connect(); await bis(() => d.state === 'connected')
    await expect(d.call(CH.REMOTE_SEITE_BILD, { id: offen[0]!.id, nach: -1 })).rejects.toThrow('Die Seite ist zu')
    v.stop()
    // Welle 75: Vorschau am Handy schliessen, waehrend dessen Frage nach dem naechsten Bild offen ist. Danach hielt ein Fehlerfenster den PC an
    const w = new SeitenVerbindung((ch, o) => d.call(ch, o), s.id, () => ({ breite: 360, hoehe: 500, dichte: 2 }), () => false, { offen: (o) => offen.push(o), stand: (x) => staende.push(x), pause: () => undefined, zuAlt: () => undefined }, String, () => false)
    staende.length = 0
    w.start()
    await bis(() => staende.some((x) => !!x.bild) && !staende.at(-1)!.laedt)
    await warte(300)
    w.stop()
    await warte(3_000)
    const antwort = await Promise.race([d.call(CH.SESSION_LIST).then(() => 'da'), warte(5_000).then(() => 'stumm')])
    expect(antwort).toBe('da')
    d.close()
  }, 120_000)

  it('Regeln und gemerkter Prüfbefehl: landen im Datenordner, eine forge.json schreibt das Handy nie', async () => {
    const c = handy()
    c.connect(); await bis(() => c.state === 'connected')
    await c.call(CH.RULES_GLOBAL_SET, { content: '- Kurz und auf Deutsch.', expectCurrent: '' })
    expect(readFileSync(join(dir, 'Forge', 'FORGE.md'), 'utf8')).toBe('- Kurz und auf Deutsch.\n')
    await expect(c.call(CH.RULES_GLOBAL_SET, { content: '- Anders.', expectCurrent: '' })).rejects.toThrow('inzwischen geändert')
    await expect(c.call(CH.RULES_PROJECT_SET, { cwd: '/tmp', content: 'x', expectCurrent: '' })).rejects.toThrow('kennt Forge nicht')
    await c.call(CH.VERIFY_SET, { cwd, merken: 'npm test' })
    expect(await c.call(CH.VERIFY_REMEMBERED)).toMatchObject([{ cwd, command: 'npm test' }])
    await expect(c.call(CH.VERIFY_SET, { cwd, command: 'npm test' })).rejects.toThrow('am PC')
    await expect(c.call(CH.VERIFY_SET, { cwd: tmpdir(), merken: 'npm test' })).rejects.toThrow('kennt Forge nicht')
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    c.close()
  }, 60_000)

  // Zuletzt, denn danach ist Forge zu
  it('Fenster von Forge zu, während das Handy die Seite zeigt: Forge beendet sich, statt ohne Fenster weiterzulaufen', async () => {
    const c = handy()
    c.connect(); await bis(() => c.state === 'connected')
    const s = await c.call<Session>(CH.SESSION_CREATE, { cwd, mode: 'auto' })
    const staende: SeitenStand[] = []
    const v = new SeitenVerbindung((ch, o) => c.call(ch, o), s.id, () => ({ breite: 360, hoehe: 500, dichte: 2 }), () => false, { offen: () => undefined, stand: (x) => staende.push(x), pause: () => undefined, zuAlt: () => undefined }, String, () => false)
    v.start()
    await bis(() => staende.some((x) => !!x.bild))
    const fenster = await drin<{ titel: string; zu_sehen: boolean }[]>("return E.BrowserWindow.getAllWindows().map((w) => ({ titel: w.webContents.getTitle(), zu_sehen: w.isVisible() }))")
    expect(fenster.map((f) => f.titel).sort()).toEqual(['Forge', 'Laden'])
    expect(fenster.find((f) => f.titel === 'Laden')!.zu_sehen).toBe(false)
    // Nachrichten aus Forge kommen nie im Prozess der fremden Seite an
    const post = await drin<string[]>("const raus = []; for (const w of E.BrowserWindow.getAllWindows()) { const s = w.webContents.send; w.webContents.send = function (k, ...a) { raus.push(w.webContents.getTitle()); return s.call(this, k, ...a) } } globalThis.__post = raus; return raus")
    expect(post).toEqual([])
    await c.call(CH.SESSION_CREATE, { cwd, mode: 'auto' }); await warte(300)
    expect(new Set(await drin<string[]>('return globalThis.__post'))).not.toContain('Laden')
    const zu = new Promise<string>((ok) => p.once('exit', () => ok('beendet')))
    await drin("setTimeout(() => E.BrowserWindow.getAllWindows().find((w) => w.webContents.getTitle() === 'Forge').close(), 50); return 1")
    expect(await Promise.race([zu, warte(10_000).then(() => 'laeuft ohne Fenster weiter')])).toBe('beendet')
    v.stop(); c.close()
  }, 60_000)
})
