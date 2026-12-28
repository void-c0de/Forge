// Webseite am Handy bedienen, im echten Electron (main/handy-seite.ts): tippen, wischen mit Schwung, schreiben, auswaehlen, Fragen der Seite
// beantworten, Dateien geben, Adressen draussen, Bilder nur bei Bedarf und genau zum Rollstand, Ende ohne Frage. Erfundene Seite.
// Braucht eine (virtuelle) Anzeige: xvfb-run -a npx vitest run <diese Datei>.
import { beforeAll, describe, expect, it } from 'vitest'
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
const quelle = (p: string): string => JSON.stringify(join(root, p).replace(/\\/g, '/'))
const SEITE = `<!doctype html><title>Probe</title><meta name="viewport" content="width=device-width"><style>body{margin:0;font:16px sans-serif}button,input,select,a{display:block;height:36px;margin:4px;box-sizing:border-box;width:200px}.quer{display:flex;overflow-x:auto}.quer b{flex:none;width:300px;height:60px}.z{height:40px}</style>
<button id="k" onclick="this.n=(this.n||0)+1;this.textContent=this.n+(event.pointerType||'')">Knopf</button>
<button id="ja" onclick="this.textContent=confirm('Wirklich löschen?')?'ja':'nein'">Frage</button>
<button id="ein" onclick="this.textContent=prompt('Wie heißt du?','Anna')">Eingabe</button>
<label>E-Mail<input id="t" type="email" onkeyup="window.tasten=(window.tasten||0)+1"></label>
<input id="g" type="password" aria-label="Kennwort"><select id="s" onchange="this.title=this.value"><option>Rot<option>Blau<option>Grün</select><input id="d" type="date" onchange="this.title=this.value">
<input id="f" type="file"><a id="innen" href="zwei.html">Zwei</a><a id="aussen" href="https://beispiel.invalid/x" target="_blank">Draußen</a>
<div class="quer" id="q"><b style="background:#fcc">1</b><b style="background:#cfc">2</b><b style="background:#ccf">3</b></div>
<div id="lang"></div><script>const S=[20,127,235];for(let i=0;i<100;i++){const e=document.createElement('div');e.className='z';e.style.background='rgb('+[i%3,Math.floor(i/3)%3,Math.floor(i/9)%3].map(x=>S[x])+')';lang.append(e)};window.print()</script>`
const HAUPT = `
import { app, dialog } from 'electron'
import { seiteAuf, handySeiten, seitenBild } from ${quelle('src/main/handy-dienste.ts')}
import { meldeSchemaAn } from ${quelle('src/main/preview-guard.ts')}
import { writeFileSync } from 'node:fs'
meldeSchemaAn()
let fenster = 0
for (const k of ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog']) dialog[k] = () => { fenster++; return new Promise(() => undefined) }
app.on('window-all-closed', () => undefined)
const w = (ms) => new Promise((r) => setTimeout(r, ms))
void app.whenReady().then(async () => {
  const E = process.env, r = {}
  const d = { dataDir: () => E.P_DATEN, ordner: () => E.P_CWD, server: () => [E.P_SERVER] }
  const auf = (adresse) => seiteAuf(d, { sessionId: 's1', breite: 372, hoehe: 600, dichte: 2.5, dunkel: true, adresse })
  const o = auf('index.html')
  r.offen = { adresse: o.adresse, seiten: o.seiten }
  const s = handySeiten.hole(o.id), wc = s.win.webContents
  let nach = -1, st = null, bild = '', bilder = 0, n = 0, aus = false, verlauf = []
  const frage = (async () => { while (!aus) { const x = await s.warte(nach); nach = x.nr; if (x.bild) { bild = x.bild; bilder++; verlauf.push({ y: x.y, l: x.bild.length }) } st = x } })()
  const bis = async (f, ms = 6000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await w(15); return f() }
  const js = (c) => wc.executeJavaScript(c)
  const tun = (...t) => { const p = s.tun(n, t); n += t.length; return p }
  const ort = (sel) => js('(()=>{const r=document.querySelector("' + sel + '").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
  const tipp = async (sel) => { const [x, y] = await ort(sel); await tun({ a: 'ab', x, y }, { a: 'auf', x, y }) }
  await bis(() => bilder > 0 && !st.laedt); await w(300)
  r.start = { adresse: st.adresse, titel: st.titel, zurueck: st.zurueck, dunkel: await js('matchMedia("(prefers-color-scheme:dark)").matches'), finger: await js('matchMedia("(pointer:coarse)").matches') }
  const { nativeImage } = await import('electron')
  r.groesse = nativeImage.createFromDataURL(bild).getSize()
  // Ruhe: kein einziges Bild
  let b0 = bilder; await w(1500); r.ruhe = bilder - b0
  // Tippen
  await tipp('#k'); await w(150); r.knopf = await js('k.textContent')
  // Frage der Seite
  await tipp('#ja').catch(() => 0); await bis(() => st.frage); r.frage = st.frage; await tun({ a: 'antwort', ok: true }); await bis(() => !st.frage); await w(150); r.ja = await js('ja.textContent')
  await tipp('#ein').catch(() => 0); await bis(() => st.frage); r.eingabe = st.frage; await tun({ a: 'antwort', ok: true, text: 'Bärbel "B" \\u{1F642}' }); await bis(() => !st.frage); await w(150); r.ein = await js('ein.textContent')
  // Schreiben: E-Mail-Feld (kennt keine Markierung), Kennwort bleibt am PC geheim
  await tipp('#t'); await bis(() => st.feld); r.feld = st.feld
  await tun({ a: 'text', wert: 'anna@' }, { a: 'text', wert: 'anna@beispiel.de' }, { a: 'text', wert: 'anne@beispiel.de' }); await w(120); r.text = await js('[t.value, tasten]')
  await tipp('#g'); await bis(() => st.feld?.geheim); await tun({ a: 'text', wert: 'geheim1' }); await w(200); r.geheim = { feld: st.feld, wert: await js('g.value') }
  // Auswahl und Datum: ohne Fenster am PC
  await tipp('#s'); await bis(() => st.feld?.art === 'auswahl'); r.auswahl = st.feld.punkte; await tun({ a: 'wahl', i: [2] }); await w(100); r.gewaehlt = await js('s.title')
  await tipp('#d'); await bis(() => st.feld?.art === 'date'); await tun({ a: 'text', wert: '2026-12-24' }); await w(100); r.datum = await js('d.title'); await tun({ a: 'fertig' }); r.ohneFeld = st.feld === null || await bis(() => st.feld === null)
  // Datei: nur, was das Handy abgelegt hat
  await tipp('#f'); await bis(() => st.frage); r.datei = st.frage
  await tun({ a: 'dateien', pfade: [E.P_FREMD] }).catch((e) => { r.fremd = e.message })
  await tipp('#f'); await bis(() => st.frage); await tun({ a: 'dateien', pfade: [E.P_EIGEN] }); await w(150); r.dateiname = await js('f.files[0]?.name + " " + await_(f.files[0])').catch(() => js('f.files[0]?.name'))
  // Wischen: quer im Karussell, dann die Seite mit Schwung; jedes Bild passt zu seinem Rollstand
  const [, qy] = await ort('#q'); await tun({ a: 'ab', x: 300, y: qy }); for (let i = 1; i <= 15; i++) { await tun({ a: 'zug', x: 300 - i * 12, y: qy }); await w(12) } await tun({ a: 'auf', x: 120, y: qy }); await w(500); r.quer = await js('q.scrollLeft')
  await w(400); verlauf = []; b0 = bilder
  await tun({ a: 'ab', x: 180, y: 500 }); for (let i = 1; i <= 20; i++) { await tun({ a: 'zug', x: 180, y: 500 - i * 12 }); await w(14) } r.gehalten = await js('scrollY'); await tun({ a: 'auf', x: 180, y: 260 }); await w(1500)
  r.grenze = [st.yMax, await js('document.documentElement.scrollHeight-innerHeight'), st.grund]; r.gerollt = await js('scrollY'); r.wisch = { bilder: bilder - b0, steigt: verlauf.every((v, i) => !i || v.y >= verlauf[i - 1].y), ende: verlauf.at(-1), klein: Math.min(...verlauf.map((v) => v.l)) }
  r.schuss = await (async () => { const i = nativeImage.createFromDataURL(bild), { width, height } = i.getSize(), b = i.toBitmap(), k = width / 372, id = (y) => { const o = (Math.min(height - 1, Math.round(y * k)) * width + 20) * 4; return [b[o + 2], b[o + 1], b[o]].map((v) => v < 70 ? 0 : v < 180 ? 1 : 2).reduce((a, v, j) => a + v * 3 ** j, 0) }; const nr = await js('(()=>{const e=document.elementFromPoint(10,300);return [...lang.children].indexOf(e)%27})()'); return [id(300), nr] })()
  // Notiz: zu ihrer Stelle rollen und sagen, wo sie ist; unbekannte Stelle = Hinweis
  await tun({ a: 'zeige', sel: '#lang > div:nth-child(60)' }); await bis(() => st.stelle); await w(400); r.stelle = [st.stelle, await js('scrollY'), st.y]; await tun({ a: 'zeige', sel: '#gibtesnicht' }); await bis(() => st.hinweis); r.ohneStelle = st.hinweis?.text; const hn = st.hinweis.nr
  // Links: innen geht es weiter, draussen gibt es einen Hinweis
  await js('scrollTo(0,0)'); await w(200); await tipp('#aussen'); await bis(() => st.hinweis.nr > hn); r.draussen = st.hinweis
  await tipp('#innen'); await bis(() => st.titel === 'Zwei'); r.zwei = { adresse: st.adresse, zurueck: st.zurueck }; await tun({ a: 'zurueck' }); await bis(() => st.titel === 'Probe'); r.wieder = st.adresse
  await tun({ a: 'gehe', adresse: 'https://beispiel.invalid/' }); await tun({ a: 'gehe', adresse: E.P_SERVER + 'zwei' }); await bis(() => st.titel === 'Server'); r.server = st.adresse
  // Von selbst bewegte Seite: hoechstens vier Bilder je Sekunde
  await w(1200); b0 = bilder; await w(2000); r.bewegt = bilder - b0
  // Datei geaendert: laedt neu
  await tun({ a: 'gehe', adresse: 'zwei.html' }); await bis(() => st.titel === 'Zwei'); await w(300); writeFileSync(E.P_CWD + '/zwei.html', '<title>Zwei neu</title>'); r.neu = await bis(() => st.titel === 'Zwei neu')
  // Zu viel auf einmal
  r.zuviel = await (async () => { try { for (let i = 0; i < 20; i++) await s.tun(0, Array.from({ length: 80 }, () => ({ a: 'zug', x: 1, y: 1 }))); return 'nein' } catch (e) { return e.message } })()
  // Niemand fragt mehr: Bilder ruhen, dann ist die Seite zu
  aus = true; await frage; const t0 = Date.now(); while (!s.win.isDestroyed() && Date.now() - t0 < 16000) await w(100); r.leine = Date.now() - t0
  r.zu = (() => { try { handySeiten.hole(o.id); return 'offen' } catch (e) { return e.message } })()
  const a = auf('index.html'), b = auf('index.html'), c = auf('zwei.html'); r.zweiHandys = handySeiten.alle().length + ' ' + handySeiten.zu(a.id); handySeiten.alleZu(); r.keine = handySeiten.alle().length
  r.fenster = fenster
  console.log('ERGEBNIS' + JSON.stringify(r))
  app.exit(0)
}).catch((e) => { console.log('FEHLER ' + e.stack); app.exit(1) })`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let r: any
describe.skipIf(!anzeige)('Webseite am Handy bedienen', () => {
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-handy-bedienen-'))
    const cwd = join(dir, 'projekt'), daten = join(dir, 'daten')
    mkdirSync(cwd); mkdirSync(join(daten, 'attachments', 'handy'), { recursive: true })
    writeFileSync(join(cwd, 'index.html'), SEITE)
    writeFileSync(join(cwd, 'zwei.html'), '<title>Zwei</title><p>zwei')
    writeFileSync(join(daten, 'attachments', 'handy', 'foto.txt'), 'x'); writeFileSync(join(daten, 'geheim.txt'), 'x')
    const srv = createServer((_q, a) => { a.writeHead(200, { 'content-type': 'text/html' }); a.end('<title>Server</title><style>@keyframes a{to{margin-left:200px}}i{display:block;width:40px;height:40px;background:red;animation:a 1s linear infinite}</style><i></i>') })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const js = join(dir, 'haupt.cjs')
    await build({ stdin: { contents: HAUPT, resolveDir: root, loader: 'ts' }, outfile: js, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error', define: { 'import.meta.dirname': JSON.stringify(join(dir, 'main')) } })
    await build({ entryPoints: [join(root, 'src/preload/seite-handy.ts')], outfile: join(dir, 'preload/seite-handy.cjs'), bundle: true, platform: 'browser', format: 'cjs', external: ['electron'], logLevel: 'error' })
    const env: NodeJS.ProcessEnv = { ...process.env, P_CWD: cwd, P_DATEN: daten, P_SERVER: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, P_FREMD: join(daten, 'geheim.txt'), P_EIGEN: join(daten, 'attachments', 'handy', 'foto.txt') }
    delete env['ELECTRON_RUN_AS_NODE']
    delete env['NODE_OPTIONS']
    const aus = await new Promise<string>((ok, nein) => {
      const p = spawn(createRequire(import.meta.url)('electron') as string, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), js], { env })
      let t = ''
      const uhr = setTimeout(() => p.kill('SIGKILL'), 80_000)
      p.stdout.on('data', (b: Buffer) => { t += String(b) })
      p.stderr.on('data', (b: Buffer) => { t += String(b) })
      p.on('error', nein)
      p.on('close', () => { clearTimeout(uhr); ok(t) })
    })
    srv.close()
    rmSync(dir, { recursive: true, force: true })
    const z = aus.split('\n').find((l) => l.startsWith('ERGEBNIS'))
    expect(z, aus.slice(-2500)).toBeTruthy()
    r = JSON.parse(z!.slice(8))
    if (process.env['ZEIGE']) writeFileSync(process.env['ZEIGE']!, JSON.stringify(r, null, 1))
  }, 90_000)

  it('oeffnet die Startseite scharf, wie an einem Handy (Finger statt Maus, dunkel), und ruht dann', () => {
    expect(r.offen.adresse).toBe('index.html')
    expect(r.start).toEqual({ adresse: 'index.html', titel: 'Probe', zurueck: false, dunkel: true, finger: true })
    expect(Math.abs(r.groesse.width - 372 * 2.5)).toBeLessThan(2)
    expect(r.ruhe).toBe(0)
  })
  it('tippen, Ja/Nein und Eingabe der Seite: die Antwort kommt vom Handy, am PC geht nie ein Fenster auf', () => {
    expect(r.knopf).toBe('1touch')
    expect(r.frage).toEqual({ art: 'janein', text: 'Wirklich löschen?' })
    expect(r.ja).toBe('ja')
    expect(r.eingabe).toEqual({ art: 'eingabe', text: 'Wie heißt du?', vorgabe: 'Anna' })
    expect(r.ein).toBe('Bärbel "B" 🙂')
    expect(r.fenster).toBe(0)
  })
  it('schreiben: Feld mit Beschriftung und passender Tastatur, Tasten kommen an, ein Kennwort verlaesst den PC nicht', () => {
    expect(r.feld).toMatchObject({ art: 'text', name: 'E-Mail', wert: '', tastatur: 'email' })
    expect(r.text).toEqual(['anne@beispiel.de', 3])
    expect(r.geheim.wert).toBe('geheim1')
    expect(r.geheim.feld).toMatchObject({ name: 'Kennwort', wert: '', geheim: true })
  })
  it('Auswahl, Datum und Datei: mit den Mitteln des Handys, Dateien nur aus der Ablage des Handys', () => {
    expect(r.auswahl).toEqual([{ t: 'Rot', an: true }, { t: 'Blau' }, { t: 'Grün' }])
    expect(r.gewaehlt).toBe('Grün')
    expect(r.datum).toBe('2026-12-24')
    expect(r.ohneFeld).toBe(true)
    expect(r.datei).toMatchObject({ art: 'datei' })
    expect(r.fremd).toContain('dieses Handy')
    expect(r.dateiname).toContain('foto.txt')
  })
  it('wischen: quer im Karussell, die Seite mit Schwung; Bilder in Reihenfolge und zuletzt ein scharfes zum Endstand', () => {
    expect(r.quer).toBeGreaterThan(100)
    expect(r.gehalten).toBeGreaterThan(200)
    expect(r.gerollt).toBeGreaterThanOrEqual(r.gehalten)
    expect(r.wisch.bilder).toBeGreaterThan(5)
    expect(r.wisch.steigt).toBe(true)
    expect(Math.abs(r.wisch.ende.y - r.gerollt)).toBeLessThan(1.5)
    expect(r.wisch.ende.l).toBeGreaterThan(r.wisch.klein)
    expect(r.schuss[0]).toBe(r.schuss[1])
    expect(r.grenze).toEqual([r.grenze[1], r.grenze[1], 'rgb(255, 255, 255)']) // damit rechnet das Handy voraus
    expect(r.grenze[1]).toBeGreaterThan(3_000)
  })
  it('Notiz aus der Vorschau: die Seite rollt hin, das Handy weiß, wo der Rahmen hingehört', () => {
    const [stelle, y, bildY] = r.stelle
    expect(stelle).toMatchObject({ x: 0, b: 372, h: 40 })
    expect(stelle.y).toBeGreaterThan(y) // zu sehen
    expect(stelle.y).toBeLessThan(y + 600)
    expect(Math.abs(bildY - y)).toBeLessThan(1.5)
    expect(r.ohneStelle).toContain('gerade nicht zu sehen')
  })
  it('Links: im Projekt weiter und zurueck, Server dieses Chats ja, draussen nur ein Hinweis', () => {
    expect(r.draussen).toMatchObject({ url: 'https://beispiel.invalid/x' })
    expect(r.zwei).toEqual({ adresse: 'zwei.html', zurueck: true })
    expect(r.wieder).toBe('index.html')
    expect(r.server).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/zwei$/)
  })
  it('sparsam: bewegte Seite hoechstens vier Bilder je Sekunde, laedt bei Aenderungen neu, zu viele Eingaben abgelehnt, ohne Frage zu', () => {
    expect(r.bewegt).toBeGreaterThan(3)
    expect(r.bewegt).toBeLessThanOrEqual(10)
    expect(r.neu).toBe(true)
    expect(r.zuviel).toContain('Zu viele')
    expect(r.leine).toBeGreaterThan(9_000)
    expect(r.leine).toBeLessThan(14_500)
    expect(r.zu).toBe('Die Seite ist zu.')
    expect(r.zweiHandys).toBe('2 false')
    expect(r.keine).toBe(0)
  })
})
