// Webseite am Handy, schwierige Faelle im echten Electron (main/handy-seite.ts und der Weg des Handys, mobile/src/lib/seite.ts): Schliessen, waehrend
// das Handy noch fragt; Schreiben, wenn die Seite von selbst ins naechste Feld springt; Druckfenster; eine Seite, die haengt. Erfundene Seiten.
// Braucht eine (virtuelle) Anzeige: xvfb-run -a npx vitest run <diese Datei>.
import { beforeAll, describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const anzeige = process.platform !== 'linux' || !!process.env['DISPLAY']
const quelle = (p: string): string => JSON.stringify(join(root, p).replace(/\\/g, '/'))
const FORM = `<!doctype html><title>Form</title><meta name="viewport" content="width=device-width"><style>body{margin:0}input,button,select{display:block;height:34px;width:200px;margin:3px;box-sizing:border-box}#c,#k{display:flex}#c input,#k input{width:40px}</style>
<input id="nam" aria-label="Name" onkeydown="if(event.key==='Enter')ort.focus()"><input id="ort" aria-label="Ort">
<div id="c"><input maxlength="1" id="c1" aria-label="c1"><input maxlength="1" id="c2" aria-label="c2"><input maxlength="1" id="c3" aria-label="c3"><input maxlength="1" id="c4" aria-label="c4"></div><div id="k"><input maxlength="1" id="k1" aria-label="k1"><input maxlength="1" id="k2" aria-label="k2"><input maxlength="1" id="k3" aria-label="k3"></div>
<input id="menge" aria-label="Menge" value="7" onkeydown="if(event.key==='Enter'){s2.focus()}"><select id="s1" aria-label="s1"><option>A<option>B</select><select id="s2" aria-label="s2"><option>C<option>D</select>
<input id="tag" type="date" aria-label="Tag"><button id="waehl" onclick="tag.showPicker()">Tag</button><button id="wahl2" onclick="s1.showPicker()">Liste</button>
<button id="schleife" onclick="for(;;);">Schleife</button><button id="laerm" onclick="new Worker(window.URL.createObjectURL(new Blob(['for(;;)console.log(1)'])))">Lärm</button><button id="zu" onclick="window.close();this.textContent='bleibt'">Zu</button><button id="druck" onclick="this.textContent='vor';document.execCommand('print');document.execCommand('PRINT',false);print();this.textContent='nach'">Drucken</button>
<script>for (const e of document.querySelectorAll('#c input')) e.oninput = () => { if (e.value) e.nextElementSibling?.focus() }
for (const e of document.querySelectorAll('#k input')) e.onkeyup = () => { if (e.value) e.nextElementSibling?.focus() }
document.title = 'Form da'</script>`
const DRUCK = FORM.replace("document.title = 'Form da'", "document.execCommand('print'); document.title = 'Druck da'")
const RAHMEN = `<!doctype html><title>Rahmen</title><iframe id="r" sandbox="allow-scripts allow-modals" srcdoc="<script>print();document.execCommand('print');parent.postMessage('weiter','*')</script>"></iframe><script>onmessage = () => { document.title = 'Rahmen da' }</script>`
const HAUPT = `
import { app } from 'electron'
import { seiteAuf, handySeiten } from ${quelle('src/main/handy-dienste.ts')}
import { meldeSchemaAn } from ${quelle('src/main/preview-guard.ts')}
import { SeitenVerbindung } from ${quelle('mobile/src/lib/seite.ts')}
meldeSchemaAn()
app.on('window-all-closed', () => undefined)
const r = { fehler: [] }
process.on('uncaughtException', (e) => r.fehler.push(e.message))
process.on('unhandledRejection', (e) => r.fehler.push(String(e?.message ?? e)))
const w = (ms) => new Promise((ok) => setTimeout(ok, ms))
const bis = async (f, ms = 6000) => { const t = Date.now(); while (!(await f()) && Date.now() - t < ms) await w(15); return !!(await f()) }
const E = process.env, NUR = E.P_NUR || ''
const d = { dataDir: () => E.P_DATEN, ordner: () => E.P_CWD, server: () => [] }
/** Ein Handy mit so viel Verzoegerung je Weg; t = was im Schreibfeld der App steht. */
function handy(adresse, ms = 0) {
  const h = { t: '', nr: -1, st: null, bilder: 0, gruende: [], seite: null, id: '' }
  const ruf = async (ch, o) => {
    await w(ms)
    try {
      if (ch.endsWith('-auf')) { const x = seiteAuf(d, o); h.id = x.id; h.seite = handySeiten.hole(x.id); return x }
      if (ch.endsWith('-bild')) return await handySeiten.hole(o.id).warte(o.nach)
      if (ch.endsWith('-tun')) { await handySeiten.hole(o.id).tun(o.nr, o.taten); return true }
      return handySeiten.zu(o.id)
    } finally { await w(ms) }
  }
  h.v = new SeitenVerbindung(ruf, 's1', () => ({ breite: 372, hoehe: 700, dichte: 1 }), () => false, {
    offen: () => undefined, pause: (g) => h.gruende.push(g), zuAlt: () => undefined,
    stand: (s) => { h.st = s; if (s.bild) h.bilder++; const f = s.feld; if (!f) h.nr = -1; else if (f.nr !== h.nr) { h.nr = f.nr; h.t = h.v.anfang ? h.v.anfang(f) : f.wert } } // wie Schreiben in blatt/Vorschau.tsx
  }, String, () => false)
  h.js = (c) => Promise.race([h.seite.win.webContents.mainFrame.executeJavaScript(c), w(1500).then(() => 'stumm')])
  h.tipp = async (sel) => { const [x, y] = await h.js('(()=>{const r=document.querySelector("' + sel + '").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'); h.v.tu({ a: 'ab', x, y }, { a: 'auf', x, y }) }
  h.schreibe = (z) => { const vor = h.t; h.t += z; h.v.tu({ a: 'text', wert: h.t, nr: h.nr, vor }) }
  h.loesche = () => { const vor = h.t; h.t = h.t.slice(0, -1); h.v.tu({ a: 'text', wert: h.t, nr: h.nr, vor }) }
  h.auf = async () => { h.v.start(adresse); await bis(() => h.bilder > 0 && h.st && !h.st.laedt); await w(150) }
  h.leer = () => h.js("for(const e of document.querySelectorAll('input'))e.value='';document.activeElement.blur();menge.value='7'")
  h.feld = async (sel, name) => { await h.tipp(sel); await bis(() => h.st.feld?.name === name); await w(40) }
  return h
}
const teile = {
  drucken: async () => {
    const h = handy('druck.html'); h.v.start('druck.html'); r.druckLaden = await bis(() => h.st?.titel === 'Druck da')
    if (!r.druckLaden) return
    await w(200); await h.tipp('#druck'); r.druckKnopf = await bis(async () => (await Promise.race([h.js('druck.textContent'), w(300)])) === 'nach', 2500)
    await h.tipp('#zu'); await w(300); r.schliessen = h.seite.win.isDestroyed() ? 'zu' : await h.js('zu.textContent')
    await h.tipp('#waehl'); r.picker = [await bis(() => h.st.feld?.art === 'date', 2000)]; await h.js('document.activeElement.blur()'); await h.tipp('#wahl2'); r.picker.push(await bis(() => h.st.feld?.art === 'auswahl', 2000))
    const g = h.seite.win.getContentSize(); await h.js('resizeTo(900, 900); moveTo(5, 5); 1'); await w(200); r.groesse = [g, h.seite.win.getContentSize()]
    h.v.stop()
    const k = handy('rahmen.html'); k.v.start('rahmen.html'); r.druckRahmen = await bis(() => k.st?.titel === 'Rahmen da', 4000); k.v.stop()
  },
  schreiben: async () => {
    r.text = {}
    for (const ms of [0, 80]) {
      const h = handy('index.html', ms), o = (r.text[ms] = {}); await h.auf()
      const werte = (...ids) => h.js('[' + ids.map((i) => i + '.value').join(',') + ']')
      // Enter springt ins naechste Feld, die Hand schreibt einfach weiter
      await h.feld('#nam', 'Name'); for (const z of 'Anna') { h.schreibe(z); await w(70) } h.v.tu({ a: 'taste', taste: 'Enter' }); for (const z of 'Ulm') { h.schreibe(z); await w(70) } await w(500 + ms * 4)
      o.enter = await werte('nam', 'ort'); h.schreibe('!'); await w(300 + ms * 3); o.weiter = await werte('nam', 'ort'); o.app = [h.t, h.st.feld?.name, h.st.feld?.wert]
      // ohne jede Pause, mit einem Tippfehler im neuen Feld
      await h.leer(); await w(300 + ms * 3); await h.feld('#nam', 'Name'); for (const z of 'Bo') h.schreibe(z); h.v.tu({ a: 'taste', taste: 'Enter' }); for (const z of 'Kieö') h.schreibe(z); h.loesche(); h.schreibe('l'); await w(600 + ms * 5); o.schnell = await werte('nam', 'ort')
      // im neuen Feld steht schon etwas: nur das Neue kommt dazu
      await h.leer(); await h.js("ort.value='Bad ';1"); await w(300 + ms * 3); await h.feld('#nam', 'Name'); h.schreibe('A'); h.v.tu({ a: 'taste', taste: 'Enter' }); h.schreibe('E'); h.schreibe('m'); h.schreibe('x'); h.loesche(); h.schreibe('s'); await w(600 + ms * 5); o.vorher = await werte('nam', 'ort')
      // Zifferncode: jedes Feld springt nach einem Zeichen weiter
      for (const takt of [100, 40]) { await h.leer(); await w(300 + ms * 3); await h.feld('#c1', 'c1'); for (const z of '1234') { h.schreibe(z); await w(takt) } await w(600 + ms * 5); o['code' + takt] = await werte('c1', 'c2', 'c3', 'c4') }
      await h.leer(); await w(300 + ms * 3); await h.feld('#k1', 'k1'); for (const z of '789') h.schreibe(z); await w(600 + ms * 5); o.taste = await werte('k1', 'k2', 'k3')
      // Auswahl gilt nur der Liste, die das Handy zeigt
      await h.leer(); await h.feld('#s1', 's1'); const alt = h.st.feld.nr; await h.js('s2.focus()'); h.v.tu({ a: 'wahl', i: [1], nr: alt }); await w(300 + ms * 3); o.wahl = await werte('s1', 's2')
      h.v.stop(); await w(100)
    }
    // Aeltere App ohne Nummer: wie bisher das Feld mit dem Zeiger
    const h = handy('index.html'); await h.auf(); await h.feld('#nam', 'Name'); h.v.tu({ a: 'text', wert: 'Eva' }); await w(300); r.ohneNummer = await h.js('nam.value'); h.v.stop()
  },
  haengt: async () => {
    const h = handy('index.html'); await h.auf()
    const n0 = h.bilder; await h.tipp('#schleife'); r.stumm = [await bis(() => /reagiert nicht/.test(h.st.fehler ?? '') && !h.st.laedt, 9000), h.st.fehler]
    await h.tipp('#nam').catch(() => 0) // Tippen auf eine stehende Seite darf nichts verstopfen
    const t0 = Date.now(); h.v.tu({ a: 'neu' }); r.wieder = [await bis(() => !h.st.laedt && !h.st.fehler && h.bilder > n0 && h.st.titel === 'Form da', 9000), Date.now() - t0]
    await w(300); await h.feld('#nam', 'Name'); h.schreibe('lebt'); await w(300); r.danach = [await h.js('nam.value'), await h.js('matchMedia("(pointer:coarse)").matches'), h.st.fehler ?? null]
    await h.js('document.activeElement.blur()'); await h.tipp('#druck'); r.danachDruck = await bis(() => h.js('druck.textContent === "nach"'), 2000)
    const n1 = h.bilder; await h.js('document.body.style.background="red";1'); r.danachBild = await bis(() => h.bilder > n1, 3000)
    // Gleich nach dem Tipp, ohne auf die Meldung zu warten
    await h.tipp('#schleife'); await w(200); const n2 = h.bilder; h.v.tu({ a: 'neu' }); r.sofort = await bis(() => !h.st.laedt && h.bilder > n2 && !h.st.fehler, 9000)
    // Offene Frage der Seite: neu laden geht trotzdem
    await h.js('setTimeout(() => alert("halt"), 0); 1'); r.frage = [await bis(() => h.st.frage?.text === 'halt')]; const n3 = h.bilder; h.v.tu({ a: 'neu' }); r.frage.push(await bis(() => !h.st.frage && !h.st.laedt && h.bilder > n3 && !h.st.fehler, 9000), await h.js('druck.textContent'))
    // Schreibt ohne Ende Meldungen (jede geht durch den Hauptprozess): angehalten, danach geht „Neu laden“
    await h.tipp('#laerm'); r.laerm = [await bis(() => /ohne Ende/.test(h.st.fehler ?? ''), 8000)]; const n4 = h.bilder; h.v.tu({ a: 'neu' }); r.laerm.push(await bis(() => !h.st.laedt && !h.st.fehler && h.bilder > n4, 9000)); await h.feld('#ort', 'Ort'); h.schreibe('da'); await w(300); r.laerm.push(await h.js('ort.value'))
    // haengt schon beim Laden, kommt dann von selbst zurueck
    h.v.tu({ a: 'gehe', adresse: 'lahm.html' }); r.lahm = [await bis(() => /reagiert nicht/.test(h.st.fehler ?? ''), 8000), await bis(() => !h.st.fehler && h.st.titel === 'Lahm da' && !h.st.laedt, 8000)]
    h.v.stop()
  },
  schliessen: async () => {
    const h = handy('index.html'); await h.auf()
    h.v.stop(); await w(2600); r.nachSchliessen = r.fehler.slice()
    const k = handy('index.html'); await k.auf(); k.seite.win.destroy(); await w(2600); r.nachEnde = [r.fehler.slice(), k.gruende.length > 0 || k.bilder > 0]; k.v.stop()
    const l = handy('index.html'); await l.auf(); handySeiten.alleZu(); l.v.stop(); await w(2600)
  }
}
void app.whenReady().then(async () => {
  for (const [k, f] of Object.entries(teile)) if (!NUR || NUR.split(',').includes(k)) { const t = Date.now(); await f().catch((e) => r.fehler.push(k + ': ' + e.stack)); handySeiten.alleZu(); console.log(k, Date.now() - t) }
  console.log('ERGEBNIS' + JSON.stringify(r))
  app.exit(0)
})`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let r: any
describe.skipIf(!anzeige)('Webseite am Handy: schwierige Faelle', () => {
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-handy-befunde-')), cwd = join(dir, 'projekt')
    mkdirSync(cwd)
    writeFileSync(join(cwd, 'index.html'), FORM)
    writeFileSync(join(cwd, 'druck.html'), DRUCK)
    writeFileSync(join(cwd, 'rahmen.html'), RAHMEN)
    writeFileSync(join(cwd, 'lahm.html'), '<title>Lahm</title><p>lahm</p><script>const t = Date.now(); while (Date.now() - t < 8500); document.title = "Lahm da"</script>')
    const js = join(dir, 'haupt.cjs')
    await build({ stdin: { contents: HAUPT, resolveDir: root, loader: 'ts' }, outfile: js, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error', define: { 'import.meta.dirname': JSON.stringify(join(dir, 'main')) } })
    await build({ entryPoints: [join(root, 'src/preload/seite-handy.ts')], outfile: join(dir, 'preload/seite-handy.cjs'), bundle: true, platform: 'browser', format: 'cjs', external: ['electron'], logLevel: 'error' })
    const env: NodeJS.ProcessEnv = { ...process.env, P_CWD: cwd, P_DATEN: dir }
    delete env['ELECTRON_RUN_AS_NODE']
    delete env['NODE_OPTIONS']
    const aus = await new Promise<string>((ok, nein) => {
      const p = spawn(createRequire(import.meta.url)('electron') as string, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), js], { env })
      let t = ''
      const uhr = setTimeout(() => p.kill('SIGKILL'), 110_000)
      p.stdout.on('data', (b: Buffer) => { t += String(b) })
      p.stderr.on('data', (b: Buffer) => { t += String(b) })
      p.on('error', nein)
      p.on('close', () => { clearTimeout(uhr); ok(t) })
    })
    rmSync(dir, { recursive: true, force: true })
    const z = aus.split('\n').find((l) => l.startsWith('ERGEBNIS'))
    if (process.env['ZEIGE']) writeFileSync(process.env['ZEIGE']!, `${aus.slice(-1500)}\n${z ? JSON.stringify(JSON.parse(z.slice(8)), null, 1) : ''}`)
    expect(z, aus.slice(-2500)).toBeTruthy()
    r = JSON.parse(z!.slice(8))
  }, 120_000)

  it('schliessen, waehrend das Handy noch fragt: nichts faellt um (Vorschau zu, Seite weg, Fernzugriff aus)', () => {
    expect(r.nachSchliessen).toEqual([])
    expect(r.nachEnde[0]).toEqual([])
    expect(r.fehler).toEqual([])
  })
  it('springt die Seite von selbst ins naechste Feld, landet das weiter Getippte dort und nur dort - auch auf langsamer Leitung', () => {
    for (const ms of ['0', '80']) {
      const o = r.text[ms]
      expect(o.enter, ms).toEqual(['Anna', 'Ulm'])
      expect(o.weiter, ms).toEqual(['Anna', 'Ulm!'])
      expect(o.app, ms).toEqual(['Ulm!', 'Ort', 'Ulm!']) // das Handy zeigt dasselbe
      expect(o.schnell, ms).toEqual(['Bo', 'Kiel'])
      expect(o.vorher, ms).toEqual(['A', 'Bad Ems'])
      expect(o.code100, ms).toEqual(['1', '2', '3', '4'])
      expect(o.code40, ms).toEqual(['1', '2', '3', '4'])
      expect(o.taste, ms).toEqual(['7', '8', '9'])
      expect(o.wahl, ms).toEqual(['A', 'C'])
    }
    expect(r.ohneNummer).toBe('Eva')
  })
  it('kein Druckfenster am PC: beim Laden, auf Knopfdruck und in eingebetteten Seiten; die Seite schliesst und vergroessert sich nicht selbst', () => {
    expect([r.druckLaden, r.druckKnopf, r.druckRahmen]).toEqual([true, true, true])
    expect(r.schliessen).toBe('bleibt')
    expect(r.groesse[1]).toEqual(r.groesse[0])
    expect(r.picker).toEqual([true, true]) // Auswahl, die ein Knopf der Seite aufklappt: am Handy, nicht am PC
  })
  it('haengt die Seite: Bescheid ans Handy, „Neu laden“ holt sie zurueck, danach geht alles wie vorher', () => {
    expect(r.stumm).toEqual([true, 'Die Seite reagiert nicht.'])
    expect(r.wieder[0]).toBe(true)
    expect(r.danach).toEqual(['lebt', true, null])
    expect([r.danachDruck, r.danachBild, r.sofort]).toEqual([true, true, true])
    expect(r.frage).toEqual([true, true, 'Drucken'])
    expect(r.laerm).toEqual([true, true, 'da'])
    expect(r.lahm).toEqual([true, true]) // nur lange beschaeftigt: der Hinweis geht von selbst wieder weg
  })
})
