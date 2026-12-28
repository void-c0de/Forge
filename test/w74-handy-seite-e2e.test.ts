// Bild der Projektseite fuer die Handy-App im echten Electron (main/handy-dienste.ts): richtige Breite, eigene Dateien geladen, nichts aus dem Netz,
// kein Haengen bei alert(). Erfundene Seite. Braucht eine (virtuelle) Anzeige: xvfb-run -a npx vitest run <diese Datei>.
import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const anzeige = process.platform !== 'linux' || !!process.env['DISPLAY']
const HAUPT = `
import { app, nativeImage } from 'electron'
import { seitenBild } from ${JSON.stringify(join(root, 'src/main/handy-dienste.ts').replace(/\\/g, '/'))}
import { meldeSchemaAn } from ${JSON.stringify(join(root, 'src/main/preview-guard.ts').replace(/\\/g, '/'))}
meldeSchemaAn()
app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  const cwd = process.env.PROBE_CWD
  const d = { dataDir: () => cwd, ordner: () => cwd, server: () => (process.env.PROBE_SERVER ? [process.env.PROBE_SERVER] : []) }
  const farbe = (b) => { const i = nativeImage.createFromDataURL(b); const { width, height } = i.getSize(); const p = i.toBitmap(); const k = (Math.floor(height / 2) * width + 4) * 4; return { width, height, bgr: [p[k], p[k + 1], p[k + 2]] } }
  const raus = []
  for (const o of JSON.parse(process.env.PROBE_FRAGEN)) { const r = await seitenBild(d, { sessionId: 's1', breite: 400, ...o }); raus.push({ ...r, bild: r.bild ? farbe(r.bild) : null }) }
  console.log('ERGEBNIS' + JSON.stringify(raus))
  app.exit(0)
})`
interface Raus { adresse: string; titel: string; seiten: string[]; fehler?: string; bild: { width: number; height: number; bgr: number[] } | null }

describe.skipIf(!anzeige)('Seite des Projekts als Bild fuers Handy', () => {
  it('Datei und Server: Breite des Handys, eigene Dateien ja, Netz nein, alert() haelt nichts auf', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-handy-seite-'))
    const cwd = join(dir, 'projekt')
    mkdirSync(join(cwd, 'alt'), { recursive: true })
    const gefragt: string[] = []
    // steht fuer „draussen“: ein anderer Name als dieser PC
    const s = createServer((q, a) => { gefragt.push(q.headers.host ?? ''); a.writeHead(200, { 'content-type': 'text/html' }); a.end('<title>Probe-Server</title><body style="background:#00f;height:1200px">') })
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
    const port = (s.address() as AddressInfo).port
    writeFileSync(join(cwd, 'stil.css'), 'body { margin: 0; height: 1500px; background: rgb(255, 0, 0); }')
    writeFileSync(join(cwd, 'index.html'), `<title>Probe</title><link rel="stylesheet" href="stil.css"><script>alert('x');print();document.execCommand('print')</script><img src="http://beispiel.invalid:${port}/zaehler.png"><script>fetch('file:///etc/hostname').then(() => { document.title = 'ausgebrochen' }).catch(() => undefined)</script>`)
    writeFileSync(join(cwd, 'alt/index.html'), '<div id="app"></div><script type="module" src="/src/main.tsx"></script>')
    const js = join(dir, 'haupt.cjs')
    await build({ stdin: { contents: HAUPT, resolveDir: root, loader: 'ts' }, outfile: js, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error', define: { 'import.meta.dirname': JSON.stringify(join(dir, 'main')) } })
    await build({ entryPoints: [join(root, 'src/preload/seite-handy.ts')], outfile: join(dir, 'preload/seite-handy.cjs'), bundle: true, platform: 'browser', format: 'cjs', external: ['electron'], logLevel: 'error' })
    const env: NodeJS.ProcessEnv = { ...process.env, PROBE_CWD: cwd, PROBE_SERVER: `http://127.0.0.1:${port}/`, PROBE_FRAGEN: JSON.stringify([{}, { adresse: 'index.html' }, { adresse: 'alt/index.html' }, { adresse: 'https://beispiel.invalid/' }]) }
    delete env['ELECTRON_RUN_AS_NODE']
    delete env['NODE_OPTIONS']
    const aus = await new Promise<string>((ok, nein) => {
      const p = spawn(createRequire(import.meta.url)('electron') as string, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), js], { env })
      let t = ''
      p.stdout.on('data', (b: Buffer) => { t += String(b) })
      p.stderr.on('data', (b: Buffer) => { t += String(b) })
      p.on('error', nein)
      p.on('close', () => ok(t))
    })
    s.close()
    rmSync(dir, { recursive: true, force: true })
    const z = aus.split('\n').find((l) => l.startsWith('ERGEBNIS'))
    expect(z, aus.slice(-2000)).toBeTruthy()
    const [server, datei, bau, fremd] = JSON.parse(z!.slice(8)) as Raus[]
    expect(server).toMatchObject({ adresse: `http://127.0.0.1:${port}/`, titel: 'Probe-Server', seiten: [`http://127.0.0.1:${port}/`, 'index.html', 'alt/index.html'] })
    expect(server!.bild!.width).toBe(400)
    expect(server!.bild!.bgr[0]).toBeGreaterThan(200) // blau
    expect(datei).toMatchObject({ adresse: 'index.html', titel: 'Probe' }) // nicht „ausgebrochen“
    expect(datei!.bild!.height).toBeGreaterThanOrEqual(1500) // die ganze Seite, mit ihrem Stil
    expect(datei!.bild!.bgr[2]).toBeGreaterThan(200) // rot
    expect(bau!.bild).toBeNull()
    expect(bau!.fehler).toContain('Entwicklungsserver')
    expect(fremd!.adresse).toBe(`http://127.0.0.1:${port}/`) // fremde Adressen gelten nicht
    expect(gefragt.every((h) => h.startsWith('127.0.0.1'))).toBe(true)
  }, 90_000)
})
