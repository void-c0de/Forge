// Vorschau am PC im echten Electron, ohne die ganze App: Eine Seite, die neu laedt, waehrend sie niemand sieht, haelt danach wieder still; dazu
// die Masse der Adresszeile mit den echten Stilen. Erfundene Seiten. Linux: xvfb-run -a npx vitest run <diese Datei>.
import { beforeAll, describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const anzeige = process.platform !== 'linux' || !!process.env['DISPLAY']
const pfad = (p: string): string => join(root, p).replace(/\\/g, '/')
const quelle = (p: string): string => JSON.stringify(pfad(p))
// Jeder Takt merkt sich, wann er lief: An der laengsten Pause sieht man, ob die Seite stillstand
const SEITE = (stand: string): string => `<!doctype html><title>${stand}</title><p>${stand}</p><script>const t = [Date.now()]; setInterval(() => t.push(Date.now()), 50)</script>`
const HAUPT = `
import { app, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { bewacheVorschau, gastVon, meldeSchemaAn, seiten } from ${quelle('src/main/preview-guard.ts')}
import { angehalten } from ${quelle('src/main/preview-ruhe.ts')}
meldeSchemaAn()
const r = {}, E = process.env, w = (ms) => new Promise((ok) => setTimeout(ok, ms))
const bis = async (f, ms = 6000) => { const t = Date.now(); while (!(await f()) && Date.now() - t < ms) await w(30); return !!(await f()) }
void app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 900, height: 700, webPreferences: { webviewTag: true } })
  bewacheVorschau(win, () => undefined, () => undefined)
  const url = seiten.adresse(E.P_CWD, E.P_CWD + '/index.html')
  writeFileSync(E.P_DATEN + '/fenster.html', E.P_FENSTER.replace('URL', url))
  await win.loadFile(E.P_DATEN + '/fenster.html')
  r.masse = await win.webContents.executeJavaScript('[document.querySelector(".adr").getBoundingClientRect().height, document.querySelector(".url").getBoundingClientRect().height]')
  const g = () => gastVon(win.webContents), js = (c) => g().executeJavaScript(c)
  await bis(async () => g() && (await js('document.title')) === 'eins')
  win.hide(); r.ruht = await bis(() => angehalten(g()), 9000)
  writeFileSync(E.P_CWD + '/index.html', E.P_ZWEI); g().reload() // wie die Oberflaeche nach einer Aenderung
  await w(1500); r.ruhtWieder = angehalten(g()); await w(4500)
  const weg = Date.now(); win.show(); await w(600)
  r.neu = await js('document.title')
  r.pause = await js('Math.max(...t.slice(1).map((x, i) => x - t[i]))')
  r.weiter = await js('t.filter((x) => x > ' + weg + ').length')
  console.log('ERGEBNIS' + JSON.stringify(r)); app.exit(0)
}).catch((e) => { console.log('FEHLER ' + e.stack); app.exit(1) })`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let r: any
describe.skipIf(!anzeige)('Vorschau am PC: Ruhe und Masse', () => {
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-ruhe-')), cwd = join(dir, 'projekt')
    mkdirSync(cwd)
    writeFileSync(join(cwd, 'index.html'), SEITE('eins'))
    const js = join(dir, 'main/haupt.cjs')
    const define = { 'import.meta.dirname': JSON.stringify(join(dir, 'main')) }
    await build({ stdin: { contents: HAUPT, resolveDir: root, loader: 'ts' }, outfile: js, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error', define })
    await build({ entryPoints: [join(root, 'src/preload/seite.ts')], outfile: join(dir, 'preload/seite.cjs'), bundle: true, platform: 'browser', format: 'cjs', external: ['electron'], logLevel: 'error' })
    const stile = ['tokens', 'base', 'vorschau'].map((s) => `<link rel="stylesheet" href="file://${pfad(`src/renderer/src/styles/${s}.css`)}">`).join('')
    const env: NodeJS.ProcessEnv = { ...process.env, P_CWD: cwd, P_DATEN: dir, P_ZWEI: SEITE('zwei'), P_FENSTER: `<!doctype html>${stile}<div class="url"><button class="icon-btn"></button><input class="adr" type="text" value="index.html"></div><webview partition="forge-vorschau" src="URL" style="width:600px;height:400px"></webview>` }
    delete env['ELECTRON_RUN_AS_NODE']
    delete env['NODE_OPTIONS']
    const aus = await new Promise<string>((ok, nein) => {
      const p = spawn(createRequire(import.meta.url)('electron') as string, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), js], { env })
      let t = ''
      const uhr = setTimeout(() => p.kill('SIGKILL'), 45_000)
      p.stdout.on('data', (b: Buffer) => { t += String(b) })
      p.stderr.on('data', (b: Buffer) => { t += String(b) })
      p.on('error', nein)
      p.on('close', () => { clearTimeout(uhr); ok(t) })
    })
    rmSync(dir, { recursive: true, force: true })
    const z = aus.split('\n').find((l) => l.startsWith('ERGEBNIS'))
    expect(z, aus.slice(-2500)).toBeTruthy()
    r = JSON.parse(z!.slice(8))
    if (process.env['ZEIGE']) console.log(JSON.stringify(r))
  }, 60_000)

  it('laedt die Seite neu, waehrend sie niemand sieht, steht auch die neue still und laeuft beim Zurueckkommen weiter', () => {
    expect(r.ruht).toBe(true)
    expect(r.ruhtWieder).toBe(true)
    expect(r.neu).toBe('zwei')
    expect(r.pause).toBeGreaterThan(4000) // nur gebremst waere es rund eine Sekunde
    expect(r.weiter).toBeGreaterThan(3)
  })
  it('Adresszeile wie im Entwurf: Feld 32, Zeile 40', () => { expect(r.masse).toEqual([32, 40]) })
})
