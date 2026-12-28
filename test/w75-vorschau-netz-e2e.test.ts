// Welle 75: Eine Seite des Projekts (Vorschau, Seitenbild fuers Handy, Pruef-Fenster von browser_check) schickt nichts nach draussen, auch nicht
// ueber Namensabfragen (dns-prefetch, Adressen in WebRTC) oder UDP, und kommt an Forges eigene Dienste nicht heran. Im echten Electron, gemessen
// am Netzprotokoll von Chromium:   env -u NODE_OPTIONS xvfb-run -a npx vitest run test/w75-vorschau-netz-e2e.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isLocalHost } from '../src/core/local-url'

const req = createRequire(import.meta.url)
const wurzel = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'forge-w75-netz-'))
const ip = Object.values(networkInterfaces()).flat().find((n) => n?.family === 'IPv4' && !n.internal)?.address
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const HAUPT = `
import { app, BrowserWindow, session } from 'electron'
import dgram from 'node:dgram'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyBlinkFeatures } from '${wurzel}/src/main/blink'
import { meldeSchemaAn, bewacheVorschau, gastVon, seiten } from '${wurzel}/src/main/preview-guard'
import { seitenBild } from '${wurzel}/src/main/handy-dienste'
import { runElectronBrowserCheck } from '${wurzel}/src/main/browser-check'
import { SEITE_PARTITION } from '${wurzel}/src/core/vorschau-types'
const out = ${JSON.stringify(dir)}
app.commandLine.appendSwitch('log-net-log', join(out, 'net.json'))
app.setPath('appData', join(out, 'ap'))
app.setPath('userData', join(out, 'ud'))
applyBlinkFeatures(app.commandLine, out)
meldeSchemaAn()
app.on('window-all-closed', () => undefined)
const udp = {}
const horche = (n) => new Promise((r) => { const s = dgram.createSocket('udp4'); udp[n] = 0; s.on('message', () => { udp[n]++ }); s.bind(0, '0.0.0.0', () => r(s.address().port)) })
const dienst = (rufe, seite) => new Promise((r) => { const s = createServer((q, a) => { rufe.push(q.url); a.setHeader('Content-Type', 'text/html'); a.end(seite ? seite() : 'ok') }); s.listen(0, '0.0.0.0', () => r(s.address().port)) })
const warte = (ms) => new Promise((r) => setTimeout(r, ms))
app.whenReady().then(async () => {
  const modell = [], eigen = [], pruef = []
  const m = await dienst(modell), e = await dienst(eigen)
  mkdirSync(join(out, 'ap/Forge'), { recursive: true })
  writeFileSync(join(out, 'ap/Forge/settings.json'), JSON.stringify({ model: { baseUrl: 'http://127.0.0.1:' + m } }))
  const seite = (n, port) => '<!doctype html><link rel="dns-prefetch" href="//' + n + '-vorab.erfunden.example"><link rel="preconnect" href="https://' + n + '-verbinde.erfunden.example">'
    + '<link rel="stylesheet" href="https://' + n + '-stil.erfunden.example/a.css"><h1>x</h1>'
    + ['localhost', '127.0.0.1'].map((h) => '<img src="http://' + h + ':' + e + '/' + n + '/' + h + '">').join('')
    + ['localhost', '127.0.0.1', '127.0.0.2'].map((h) => '<img src="http://' + h + ':' + m + '/unload?' + n + '"><img src="http://' + h + ':' + m + '/upstream/x/' + n + '">').join('')
    + '<img src="http://127.0.0.1:' + m + '/v1/models?' + n + '">'
    + '<iframe src="http://127.0.0.1:' + m + '/ui/' + n + '"></iframe><iframe src="https://' + n + '-karte.erfunden.example/"></iframe>'
    + '<script>const p=new RTCPeerConnection({iceServers:[{urls:["stun:${ip}:' + port + '","stun:' + n + '-stun.erfunden.example:3478"]},'
    + '{urls:["turn:' + n + '-turnudp.erfunden.example:3478","turn:' + n + '-turntcp.erfunden.example:3478?transport=tcp","turns:' + n + '-turntls.erfunden.example:5349?transport=tcp","turn:203.0.113.5:3478?transport=tcp"],username:"a",credential:"b"}]});'
    + 'p.createDataChannel("x");p.createOffer().then(o=>p.setLocalDescription(o));setTimeout(()=>{location.href="http://localhost:' + m + '/unload?weg-' + n + '"},1500)</script>'
  const d = join(out, 'projekt')
  writeFileSync(join(d, 'index.html'), seite('handy', await horche('handy')))
  await seitenBild({ dataDir: () => out, ordner: () => d, server: () => [] }, { sessionId: 'a', breite: 400 })
  writeFileSync(join(d, 'index.html'), seite('reiter', await horche('reiter')))
  const win = new BrowserWindow({ webPreferences: { webviewTag: true, sandbox: true } })
  const fehlt = []
  bewacheVorschau(win, (_w, e) => { if (e.was === 'fehltNetz') fehlt.push(e.hosts) }, () => undefined)
  writeFileSync(join(out, 'fenster.html'), '<webview src="' + seiten.adresse(d, join(d, 'index.html')) + '" partition="' + SEITE_PARTITION + '"></webview>')
  await win.loadFile(join(out, 'fenster.html'))
  await warte(3000)
  const vorherModell = [...modell], fehltNetz = [...fehlt]
  // Der Benutzer tippt die Adresse des Modell-Servers selbst in die Zeile: das geht
  await gastVon(win.webContents).loadURL('http://localhost:' + m + '/ui/').catch(() => undefined)
  const udpPort = await horche('pruef')
  const p = await dienst(pruef, () => seite('pruef', udpPort))
  const r = await runElectronBrowserCheck({ targetUrl: 'http://127.0.0.1:' + p + '/', waitMs: 1200, timeoutMs: 15000 })
  const namen = {}
  for (const h of ['localhost', 'app.localhost', '127.0.0.1', '192.168.77.5', '10.0.0.120', '172.20.1.9', '169.254.3.4', 'fe80::1', 'fd12::5', 'geheim.erfunden.example', '10.geheim.erfunden.example', '192.168.1.erfunden', 'drucker', 'drucker1'])
    namen[h] = await session.defaultSession.resolveHost(h).then(() => true, () => false)
  writeFileSync(join(out, 'erg.json'), JSON.stringify({ udp, fehltNetz, modell: vorherModell, getippt: modell.filter((x) => x === '/ui/').length, eigen, pruef, ladefehler: r.loadError ?? null, namen }))
  app.quit()
})`

type Ergebnis = { fehltNetz: string[][]; udp: Record<string, number>; modell: string[]; getippt: number; eigen: string[]; pruef: string[]; ladefehler: string | null; namen: Record<string, boolean> }
describe.skipIf(process.platform !== 'linux' || !process.env['DISPLAY'] || !ip)('Seite des Projekts: kein Weg nach draussen', () => {
  let erg: Ergebnis, netz = ''
  beforeAll(async () => {
    mkdirSync(join(dir, 'projekt')); mkdirSync(join(dir, 'app/main'), { recursive: true }); mkdirSync(join(dir, 'app/preload'))
    writeFileSync(join(dir, 'haupt.ts'), HAUPT)
    const { buildSync } = req('esbuild') as typeof import('esbuild')
    const allg = { bundle: true, platform: 'node', external: ['electron'] as string[], logLevel: 'silent' as const } as const
    buildSync({ ...allg, entryPoints: [join(dir, 'haupt.ts')], format: 'esm', outfile: join(dir, 'app/main/m.mjs'), banner: { js: "import{createRequire as __c}from'module';const require=__c(import.meta.url);" } })
    buildSync({ ...allg, entryPoints: [join(wurzel, 'src/preload/seite.ts')], format: 'cjs', outfile: join(dir, 'app/preload/seite.cjs') })
    writeFileSync(join(dir, 'app/package.json'), JSON.stringify({ name: 't', main: 'main/m.mjs' }))
    const env = { ...process.env }
    delete env['NODE_OPTIONS']; delete env['ELECTRON_RUN_AS_NODE']
    await new Promise<void>((r) => { execFile(req('electron') as unknown as string, ['--no-sandbox', join(dir, 'app')], { env, timeout: 55_000 }, () => r()) })
    erg = JSON.parse(readFileSync(join(dir, 'erg.json'), 'utf8')) as Ergebnis
    netz = readFileSync(join(dir, 'net.json'), 'utf8')
  }, 60_000)

  it('keine Namensabfrage, kein UDP, keine Verbindung zu einer fremden Adresse', () => {
    expect([...new Set([...netz.matchAll(/"qname":"([^"]+)"/g)].map((m) => m[1]))]).toEqual([])
    expect(erg.udp).toEqual({ handy: 0, reiter: 0, pruef: 0 })
    const ziele = [...netz.matchAll(/"(?:remote_)?address(?:_list)?":\[?"(\[[^\]]+\]|[\d.]+):\d+"/g)].map((m) => m[1]!)
    expect(ziele).toContain('127.0.0.1')
    expect([...new Set(ziele)].filter((x) => x !== '0.0.0.0' && !isLocalHost(x))).toEqual([])
  })
  it('der eigene Entwicklungsserver und Adressen im Heimnetz gehen weiter, Namen nicht', () => {
    expect(Object.entries(erg.namen).filter(([, da]) => da).map(([h]) => h)).toEqual(['localhost', 'app.localhost', '127.0.0.1', '192.168.77.5', '10.0.0.120', '172.20.1.9', '169.254.3.4', 'fe80::1', 'fd12::5'])
    for (const n of ['handy', 'reiter', 'pruef']) for (const h of ['localhost', '127.0.0.1']) expect(erg.eigen).toContain(`/${n}/${h}`)
    expect(erg.ladefehler).toBeNull()
    expect(erg.pruef).toContain('/')
  })
  it('Welle 77: was die Seite aus dem Internet laden wollte, wird einmal gemeldet - Adressen auf diesem PC nicht', () => {
    expect(erg.fehltNetz).toEqual([['reiter-karte.erfunden.example', 'reiter-stil.erfunden.example']])
  })
  it('Modell-Server: nur /v1/, weder laden noch entladen noch dorthin springen - ausser der Benutzer tippt die Adresse selbst', () => {
    expect([...erg.modell].sort()).toEqual(['/v1/models?handy', '/v1/models?reiter'])
    expect(erg.getippt).toBe(1)
  })
})
