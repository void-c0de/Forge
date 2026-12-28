// Webseite am Handy, kleine Funde im echten Electron (main/handy-seite.ts): Stelle in einer eingebetteten Seite, Adressen mit ? und #, Kopieren-Knoepfe,
// Anruf und E-Mail, Seiten, die Titel, Fragen und „debugger“ ohne Ende ausloesen. Erfundene Seiten. Linux: xvfb-run -a npx vitest run <diese Datei>.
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
const KOPF = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0}button,a,input,textarea,select{display:block;height:30px;width:200px;margin:2px;box-sizing:border-box}</style>'
const SEITEN: Record<string, string> = {
  'index.html': `${KOPF}<title>Start</title><a id="zwei" href="seite2.html?artikel=7#unten">Zwei</a><a id="ruf" href="tel:+49301234">Ruf</a><a id="post" href="mailto:anna@beispiel.invalid?subject=Hallo">Post</a>
<input type="color" id="farbe" aria-label="Farbe"><button id="farbknopf" onclick="farbe.click()">Farbe</button>`,
  'seite2.html': `${KOPF}<title>Zwei</title><p id="s"></p><div style="height:1500px">lang</div><p id="unten">unten</p><script>s.textContent = location.search + location.hash</script>`,
  // Die Stelle liegt weit unten in einem Rahmen, der selbst weit unten liegt
  'rahmen.html': `${KOPF}<title>Rahmen</title><div style="height:1200px"></div><iframe class="karte" src="teil.html" style="border:5px solid;width:300px;height:200px;margin-left:20px"></iframe><div style="height:900px"></div>`,
  'teil.html': `${KOPF}<div style="height:700px"></div><h2 id="innen" style="margin:0 0 0 30px;width:100px;height:40px">Innen</h2><div style="height:700px"></div>`,
  'kopie.html': `${KOPF}<title>Kopie</title><textarea id="t">Zeile eins
Zeile „zwei“</textarea><p id="p">Ein Satz im Absatz</p><p id="raus"></p>
<button id="k1" onclick="raus.textContent='';t.select();raus.textContent='k1 '+document.execCommand('copy')">Text</button>
<button id="k2" onclick="const g=getSelection();g.selectAllChildren(p);raus.textContent='k2 '+document.execCommand('Copy')">Absatz</button>
<button id="k3" onclick="document.addEventListener('copy',e=>{e.clipboardData.setData('text/plain','selbst bestimmt');e.preventDefault()},{once:true});raus.textContent='k3 '+document.execCommand('copy')">Ereignis</button>
<button id="k4" onclick="t.select();raus.textContent='k4 '+document.execCommand('cut')+' '+t.value.length">Ausschneiden</button>
<button id="k5" onclick="navigator.clipboard.writeText('neuer Weg').then(()=>raus.textContent='k5 ja',e=>raus.textContent='k5 '+e.name)">Neu</button>
<button id="k6" onclick="navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob(['als Eintrag'],{type:'text/plain'})})]).then(()=>raus.textContent='k6 ja',e=>raus.textContent='k6 '+e.name)">Eintrag</button>
<button id="k7" onclick="navigator.clipboard.writeText('x'.repeat(300000)).then(()=>raus.textContent='k7 ja',e=>raus.textContent='k7 '+e.name)">Lang</button>
<button id="lesen" onclick="t.focus();t.value='';const ok=document.execCommand('paste');navigator.clipboard.readText().then(x=>raus.textContent='las '+x,e=>raus.textContent='lesen '+ok+t.value+' '+e.name)">Lesen</button>
<iframe id="r" srcdoc="<textarea id=t>aus dem Rahmen</textarea><button id=b style='width:200px;height:40px' onclick='t.select();document.execCommand(&quot;copy&quot;)'>Kopieren</button>" style="width:300px;height:120px;border:0"></iframe>
<script>raus.textContent = 'laden ' + (t.select(), document.execCommand('copy'))</script>`,
  'titel.html': `${KOPF}<title>Titel</title><script>let n = 0; setInterval(() => { document.title = 'Titel ' + ++n }, 0)</script>`,
  'fenster.html': `${KOPF}<title>Fenster</title><button id="los" onclick="let n = 0; setInterval(() => window.open('https://beispiel.invalid/' + ++n), 5)">Los</button>`,
  'frage.html': `${KOPF}<title>Frage</title><button id="los" onclick="const x = 'a'.repeat(3e7); (function forgeFrage(t, v) { debugger })(x, x)">Los</button>`,
  'halt.html': `${KOPF}<title>Halt</title><p id="p">0</p><button id="fragen" onclick="p.textContent = String(prompt('Wie?'))">Fragen</button><script>let n = 0; setInterval(() => { for (let i = 0; i < 20; i++) { debugger } n++ }, 0)</script>`,
  'gut.html': `${KOPF}<title>Gut</title><p id="p">0</p><button id="fragen" onclick="p.textContent = String(prompt('Wie?'))">Fragen</button>`
}
const HAUPT = `
import { app, clipboard } from 'electron'
import { seiteAuf, handySeiten } from ${quelle('src/main/handy-dienste.ts')}
import { meldeSchemaAn } from ${quelle('src/main/preview-guard.ts')}
import { SeitenVerbindung } from ${quelle('mobile/src/lib/seite.ts')}
meldeSchemaAn()
app.on('window-all-closed', () => undefined)
const r = { fehler: [] }, E = process.env, NUR = E.P_NUR || ''
process.on('uncaughtException', (e) => r.fehler.push(e.message))
process.on('unhandledRejection', (e) => r.fehler.push(String(e?.message ?? e)))
const w = (ms) => new Promise((ok) => setTimeout(ok, ms))
const bis = async (f, ms = 4000) => { const t = Date.now(); while (!(await f()) && Date.now() - t < ms) await w(15); return !!(await f()) }
const d = { dataDir: () => E.P_DATEN, ordner: () => E.P_CWD, server: () => [] }
/** Ein Handy am ganzen Weg der App; alles = jede Antwort des PCs. */
function handy() {
  const h = { st: null, bilder: 0, alles: [], kopien: [], groesste: 0, seite: null, auf: [] }
  const ruf = async (ch, o) => {
    if (ch.endsWith('-auf')) { h.auf.push(o.adresse); const x = seiteAuf(d, o); h.seite = handySeiten.hole(x.id); return x }
    if (ch.endsWith('-bild')) return handySeiten.hole(o.id).warte(o.nach)
    if (ch.endsWith('-tun')) { await handySeiten.hole(o.id).tun(o.nr, o.taten); return true }
    return handySeiten.zu(o.id)
  }
  h.v = new SeitenVerbindung(ruf, 's1', () => ({ breite: 372, hoehe: 700, dichte: 1 }), () => false, {
    offen: () => undefined, pause: () => undefined, zuAlt: () => undefined,
    stand: (s) => { h.st = s; h.alles.push(Date.now()); h.groesste = Math.max(h.groesste, JSON.stringify({ ...s, bild: '' }).length); if (s.bild) h.bilder++; if (s.kopie) h.kopien.push(s.kopie.text) }
  }, String, () => false)
  h.js = (c) => Promise.race([h.seite.win.webContents.mainFrame.executeJavaScript(c), w(1500).then(() => 'stumm')])
  h.tippe = (x, y) => h.v.tu({ a: 'ab', x, y }, { a: 'auf', x, y })
  h.tipp = async (sel) => { const [x, y] = await h.js('(()=>{const r=document.querySelector("' + sel + '").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'); h.tippe(x, y) }
  h.start = async (adresse) => { h.v.start(adresse); await bis(() => h.bilder > 0 && h.st && !h.st.laedt); await w(150) }
  h.gehe = async (adresse) => { h.v.tu({ a: 'gehe', adresse }); await bis(() => h.st.adresse === adresse && !h.st.laedt); await w(150) }
  h.je = async (ms) => { const n = h.alles.length; await w(ms); return Math.round((h.alles.length - n) / ms * 1000) }
  return h
}
const teile = {
  adressen: async () => {
    const h = handy(); await h.start('index.html')
    await h.tipp('#farbknopf'); r.farbe = await bis(() => h.st.feld?.art === 'color'); h.v.tu({ a: 'fertig' }); await w(200)
    r.links = []; for (const x of ['#ruf', '#post']) { const n = h.st.hinweis?.nr ?? 0; await h.tipp(x); await bis(() => (h.st.hinweis?.nr ?? 0) > n, 2000); r.links.push([h.st.hinweis?.text, h.st.hinweis?.url, h.st.adresse]) }
    await h.tipp('#zwei'); await bis(() => h.st.titel === 'Zwei' && !h.st.laedt); await w(300); r.zwei = h.st.adresse
    h.v.stop(); await w(100); h.bilder = 0; await h.start(); r.wieder = [h.auf.at(-1), h.st.adresse, await h.js('s.textContent'), await h.js('scrollY > 500')] // Handy kurz gesperrt
    h.v.tu({ a: 'gehe', adresse: 'seite2.html?artikel=7#s' }); await w(700); r.sprung = [h.st.adresse, h.st.laedt]
    h.v.tu({ a: 'gehe', adresse: '../geheim.html?x' }); await bis(() => /gehört nicht/.test(h.st.hinweis?.text ?? '')); r.fremd = [h.st.hinweis?.text, h.st.adresse]
    await h.gehe('rahmen.html'); h.v.tu({ a: 'zeige', sel: 'iframe.karte >>> #innen' }); await bis(() => h.st.stelle, 2000); await w(200)
    const s = h.st.stelle; r.stelle = s && [s.x, s.y - h.st.y >= 0 && s.y - h.st.y + s.h <= 700, s.b, s.h, await h.js('(()=>{const f=document.querySelector("iframe"),a=f.getBoundingClientRect(),b=f.contentDocument.querySelector("#innen").getBoundingClientRect();return Math.round(a.top+f.clientTop+b.top+scrollY)})()') - s.y]
    r.keine = []; for (const sel of ['iframe.karte >>> #gibtsnicht', '#gibtsnicht >>> h2', 'iframe >>> [[']) { const n = h.st.hinweis?.nr ?? 0; h.v.tu({ a: 'zeige', sel }); r.keine.push(await bis(() => (h.st.hinweis?.nr ?? 0) > n && /nicht zu sehen/.test(h.st.hinweis.text), 2000)) }
    h.v.stop()
  },
  kopieren: async () => {
    await clipboard.writeText('liegt am PC')
    const h = handy(); await h.start('kopie.html'); r.laden = [await h.js('raus.textContent'), h.kopien.length]
    r.kopien = {}
    for (const k of ['k1', 'k2', 'k3', 'k5', 'k6', 'k7', 'k4']) { const n = h.kopien.length; await h.tipp('#' + k); await bis(async () => (await h.js('raus.textContent')).startsWith(k), 2000); await w(150); r.kopien[k] = [await h.js('raus.textContent'), h.kopien.slice(n).join('|')] }
    r.zuLang = h.st.hinweis?.text
    await h.tipp('#lesen'); await w(400); r.lesen = await h.js('raus.textContent')
    const [x, y] = await h.js('(()=>{const f=document.querySelector("#r").getBoundingClientRect(),b=document.querySelector("#r").contentDocument.querySelector("#b").getBoundingClientRect();return [f.x+b.x+50,f.y+b.y+20]})()'); h.tippe(x, y); await w(300); r.rahmen = h.kopien.at(-1)
    r.nochmal = await h.js('document.body.style.background="red";1') && (await w(500), h.kopien.length) // der Text geht nur einmal hinaus
    r.amPc = await clipboard.readText()
    h.v.stop()
  },
  laerm: async () => {
    const h = handy(); await h.start('titel.html'); r.titel = await h.je(1500); r.titelKommt = /^Titel \\d+$/.test(h.st.titel)
    await h.gehe('fenster.html'); await h.tipp('#los'); await w(300); r.fenster = await h.je(1500)
    await h.gehe('frage.html'); h.groesste = 0; await h.tipp('#los'); r.lang = [await bis(() => h.st.frage?.art === 'eingabe', 8000), h.st.frage?.text.length, h.groesste < 10000]
    h.v.stop(); await w(100)
    const k = handy(); await k.start('halt.html'); r.halt = [await bis(() => /debugger/.test(k.st.hinweis?.text ?? ''), 6000)]; await w(300)
    const v = process.cpuUsage(), t0 = Date.now(); await w(1500); const n = process.cpuUsage(v); r.last = Math.round((n.user + n.system) / 10 / (Date.now() - t0))
    await k.tipp('#fragen'); await w(500); r.halt.push(await k.js('p.textContent'))
    await k.gehe('gut.html'); await k.tipp('#fragen'); r.halt.push(await bis(() => k.st.frage?.text === 'Wie?', 2000)); void k.v.antworte({ a: 'antwort', ok: true, text: 'So' }); await w(400); r.halt.push(await k.js('p.textContent'))
    k.v.stop()
  }
}
void app.whenReady().then(async () => {
  for (const [k, f] of Object.entries(teile)) if (!NUR || NUR.split(',').includes(k)) { const t = Date.now(); await f().catch((e) => r.fehler.push(k + ': ' + e.stack)); handySeiten.alleZu(); console.log(k, Date.now() - t) }
  console.log('ERGEBNIS' + JSON.stringify(r))
  app.exit(0)
})`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let r: any
describe.skipIf(!anzeige)('Webseite am Handy: kleine Funde', () => {
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-handy-funde-')), cwd = join(dir, 'projekt')
    mkdirSync(cwd)
    for (const [n, t] of Object.entries(SEITEN)) writeFileSync(join(cwd, n), t)
    writeFileSync(join(dir, 'geheim.html'), 'geheim')
    const js = join(dir, 'haupt.cjs')
    await build({ stdin: { contents: HAUPT, resolveDir: root, loader: 'ts' }, outfile: js, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error', define: { 'import.meta.dirname': JSON.stringify(join(dir, 'main')) } })
    await build({ entryPoints: [join(root, 'src/preload/seite-handy.ts')], outfile: join(dir, 'preload/seite-handy.cjs'), bundle: true, platform: 'browser', format: 'cjs', external: ['electron'], logLevel: 'error' })
    const env: NodeJS.ProcessEnv = { ...process.env, P_CWD: cwd, P_DATEN: dir }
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
    rmSync(dir, { recursive: true, force: true })
    const z = aus.split('\n').find((l) => l.startsWith('ERGEBNIS'))
    if (process.env['ZEIGE']) writeFileSync(process.env['ZEIGE']!, `${aus.slice(-1500)}\n${z ? JSON.stringify(JSON.parse(z.slice(8)), null, 1) : ''}`)
    expect(z, aus.slice(-2500)).toBeTruthy()
    r = JSON.parse(z!.slice(8))
  }, 90_000)

  it('nichts faellt um; Farbe, die ein Knopf der Seite aufklappt, waehlt man am Handy', () => {
    expect(r.fehler).toEqual([])
    expect(r.farbe).toBe(true)
  })
  it('Adressen behalten, was hinter ? und # steht: nach dem Sperren geht es genau dort weiter; fremde Dateien bleiben draussen', () => {
    expect(r.zwei).toBe('seite2.html?artikel=7#unten')
    expect(r.wieder).toEqual(['seite2.html?artikel=7#unten', 'seite2.html?artikel=7#unten', '?artikel=7#unten', true])
    expect(r.sprung).toEqual(['seite2.html?artikel=7#s', false]) // nur gesprungen: „lädt“ bleibt nicht stehen
    expect(r.fremd).toEqual(['Diese Seite gehört nicht zu diesem Chat', 'seite2.html?artikel=7#s'])
  })
  it('Notiz auf einer Stelle in einer eingebetteten Seite: hingerollt und eingerahmt; gibt es sie nicht, ein Hinweis', () => {
    expect(r.stelle).toEqual([55, true, 100, 40, 0]) // 20 Rand + 5 Rahmen + 30 darin
    expect(r.keine).toEqual([true, true, true])
  })
  it('Anruf und E-Mail: Bescheid ans Handy, die Seite bleibt stehen', () => {
    expect(r.links).toEqual([['Diese Nummer anrufen', 'tel:+49301234', 'index.html'], ['Eine E-Mail schreiben', 'mailto:anna@beispiel.invalid?subject=Hallo', 'index.html']])
  })
  it('Kopieren-Knoepfe: der Text kommt einmal beim Handy an, die Zwischenablage des PCs bleibt unberuehrt und ungelesen', () => {
    expect(r.amPc).toBe('liegt am PC')
    expect(r.kopien).toEqual({
      k1: ['k1 true', 'Zeile eins\nZeile „zwei“'], k2: ['k2 true', 'Ein Satz im Absatz'], k3: ['k3 true', 'selbst bestimmt'], k4: ['k4 true 0', 'Zeile eins\nZeile „zwei“'],
      k5: ['k5 ja', 'neuer Weg'], k6: ['k6 ja', 'als Eintrag'], k7: ['k7 NotAllowedError', '']
    })
    expect(r.zuLang).toContain('zu lang')
    expect(r.rahmen).toBe('aus dem Rahmen')
    expect(r.laden).toEqual(['laden false', 0]) // wie im Browser: ohne Tippen kopiert keine Seite
    expect(r.nochmal).toBe(7)
    expect(r.lesen).toBe('lesen false NotAllowedError')
  })
  it('Titel und Hinweise ohne Ende: wenige Antworten je Sekunde, der Titel kommt trotzdem', () => {
    expect(r.titel).toBeLessThan(26)
    expect(r.titelKommt).toBe(true)
    expect(r.fenster).toBeLessThan(50)
  })
  it('eine Frage der Seite ist hoechstens 2000 Zeichen lang, auch wenn sie die Haltestelle selbst nachbaut', () => { expect(r.lang).toEqual([true, 2000, true]) })
  it('endloses „debugger“: Forge haelt nicht mehr mit, sagt Bescheid, und auf der naechsten Seite gehen Eingabefragen wieder', () => {
    expect(r.halt).toEqual([true, 'null', true, 'So'])
    expect(r.last).toBeLessThan(25)
  })
})
