// Ein ganzer Auftrag in der gebauten App, bedient wie von Hand: neues Projekt, Ordner-Frage, Test schreiben (rot), beheben (grün),
// Screenshot, Entwicklungsserver im Hintergrund mit Vorschau, Endzeile, Neuladen mitten im Text, Neustart. Alle Daten sind erfunden, das
// "Modell" ist ein kleiner Skript-Server auf 127.0.0.1.
//
//   npm run build && xvfb-run -a npm run ganzer-lauf            (unter Windows/Linux mit Bildschirm ohne xvfb-run)
//   npm run ganzer-lauf -- --bilder=/pfad                       Bilder der Stationen dort ablegen
//
// Braucht Playwright (wie scripts/ui-shots.mjs), bewusst keine Abhaengigkeit des Projekts. Ende mit 1, wenn etwas fehlt.
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as netServer } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
let electron
try { ({ _electron: electron } = require('playwright')) } catch {
  console.error('Playwright fehlt. Einmalig installieren: npm i -g playwright (unter Linux ggf. NODE_PATH="$(npm root -g)" setzen).')
  process.exit(1)
}
const root = resolve(import.meta.dirname, '..')
if (!existsSync(join(root, 'out/main/index.js'))) { console.error('Erst bauen: npm run build'); process.exit(1) }
const bilder = process.argv.find((a) => a.startsWith('--bilder='))?.slice(9)
if (bilder) mkdirSync(bilder, { recursive: true })

const base = realpathSync(mkdtempSync(join(tmpdir(), 'forge-ganz-')))
const app = join(base, 'projekte/wetter'), farben = join(base, 'projekte/farben'), daten = join(base, 'daten')
for (const d of [app, farben, join(daten, 'Forge')]) mkdirSync(d, { recursive: true })
writeFileSync(join(app, 'stunden.mjs'), 'export const stunden = () => 24\n')
writeFileSync(join(app, 'test.mjs'), "import { stunden } from './stunden.mjs'\nif (stunden('normal') !== 24) { console.log(' Tests  1 failed (1)'); process.exit(1) }\nconsole.log(' Tests  1 passed (1)')\n")
writeFileSync(join(app, 'forge.json'), JSON.stringify({ verify: 'node test.mjs' }))
writeFileSync(join(farben, 'farben.css'), ':root { --ton: #7fa8c9; }\n')
const port = await new Promise((ok) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) }) })
const SERVER = `import { createServer } from 'node:http'\ncreateServer((q, a) => { a.writeHead(200, { 'content-type': 'text/html' }); a.end('<title>Wetter</title><h1>Wetter laeuft</h1>') }).listen(${port}, '127.0.0.1', () => console.log('Local: http://127.0.0.1:${port}/'))\n`

const ruf = (name, args) => ({ tool_calls: [{ index: 0, id: 'c' + Math.random().toString(36).slice(2, 8), type: 'function', function: { name, arguments: JSON.stringify(args) } }] })
const TEST = "import { stunden } from './stunden.mjs'\nif (stunden('normal') !== 24) { console.log(' Tests  2 failed (2)'); process.exit(1) }\nif (stunden('umstellung') !== 23) { console.log(' Tests  1 failed | 1 passed (2)'); process.exit(1) }\nconsole.log(' Tests  2 passed (2)')\n"
const folge = [
  // erster Auftrag
  { reasoning_content: 'Erst die Farben ansehen, dann ein Test.', ...ruf('read_file', { path: '../farben/farben.css' }) },
  ruf('write_file', { path: 'test.mjs', content: TEST }),
  ruf('run_command', { command: 'node test.mjs' }),
  ruf('write_file', { path: 'stunden.mjs', content: "export const stunden = (tag) => (tag === 'umstellung' ? 23 : 24)\n" }),
  ruf('write_file', { path: 'index.html', content: '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Wetter</title><style>body{margin:40px;font:28px sans-serif;background:#7fa8c9}</style></head><body><h1>23 Stunden</h1></body></html>' }),
  ruf('verify', {}),
  ruf('browser_check', { path: 'index.html', screenshot: true }),
  { content: '<titel>Stunden am Umstellungstag</titel>\nDer Umstellungstag hat jetzt 23 Stunden.\n\n## Fertig\n- Geändert: stunden.mjs, test.mjs, index.html\n- Ergebnis: 2 Tests grün.' },
  // zweiter Auftrag: Server im Hintergrund
  ruf('write_file', { path: 'server.mjs', content: SERVER }),
  ruf('run_background', { command: 'node server.mjs', wait_for: 'Local', wait_sec: 10 }),
  ruf('verify', {}),
  { content: '## Fertig\n- Geändert: server.mjs\n- Ergebnis: Der Server läuft.' },
  // dritter Auftrag: langsamer Text, mittendrin wird das Fenster neu geladen
  { langsam: Array.from({ length: 60 }, (_, i) => `Satz ${i + 1} steht hier. `) }
]
const anfragen = []
const modell = createServer((q, r) => {
  let b = ''
  q.on('data', (d) => { b += d })
  q.on('end', async () => {
    if (q.url.endsWith('/models')) { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ data: [{ id: 'probe' }] })) }
    if (!q.url.endsWith('/chat/completions')) { r.statusCode = 404; return r.end('{}') }
    const body = JSON.parse(b)
    const letzte = JSON.stringify(body.messages.at(-1)?.content ?? '')
    const neben = body.max_tokens === 1 || (body.tool_choice === 'none' && /titel/i.test(letzte))
    if (!neben) anfragen.push(body)
    const d = neben ? { content: '<titel>Stunden am Umstellungstag</titel>' } : folge.shift() ?? { content: 'ok' }
    r.setHeader('content-type', 'text/event-stream')
    const schick = (delta, fertig) => r.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, ...(fertig ? { finish_reason: fertig } : {}) }] }) + '\n\n')
    if (d.langsam) for (const t of d.langsam) { schick({ content: t }); await new Promise((ok) => setTimeout(ok, 90)) }
    else schick({ role: 'assistant', ...d })
    schick({}, d.tool_calls ? 'tool_calls' : 'stop')
    r.end('data: [DONE]\n\n')
  })
})
await new Promise((ok) => modell.listen(0, '127.0.0.1', ok))
writeFileSync(join(daten, 'Forge/settings.json'), JSON.stringify({
  model: { baseUrl: `http://127.0.0.1:${modell.address().port}/v1`, model: 'probe', contextWindow: 100000 }, server: { autoStart: false },
  agent: { autoLearn: false, prewarm: false, criticReview: false, reproFirst: false, scout: false }
}))

let rot = 0
const ok = (n, v, x = '') => { if (!v) rot++; console.log(v ? 'ok    ' : 'FEHLT ', n, v ? '' : String(x).slice(0, 300)) }
const fehler = []
async function starte() {
  const env = { ...process.env, XDG_CONFIG_HOME: daten, APPDATA: daten, HOME: base }
  delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS
  const e = await electron.launch({ executablePath: require(join(root, 'node_modules/electron')), args: [join(root, 'out/main/index.js'), '--no-sandbox', `--user-data-dir=${join(daten, 'Forge')}`], cwd: root, env, timeout: 40_000 })
  const p = await e.firstWindow()
  p.on('pageerror', (x) => fehler.push(x.message))
  await p.waitForSelector('.app', { timeout: 30_000 })
  await p.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
  return { e, p }
}
const bild = async (p, n) => { if (bilder) await p.screenshot({ path: join(bilder, `${n}.png`) }) }
const bis = (p, f, a, ms = 25_000) => p.waitForFunction(f, a, { timeout: ms }).then(() => true, () => false)
const schreib = async (p, t) => { await p.fill('.composer textarea', t); await p.press('.composer textarea', 'Enter') }
const fertig = (p, n) => bis(p, (n) => document.querySelectorAll('.laufende').length >= n, n, 60_000)
const schritte = (p) => p.$$eval('.chat-inner .schritt', (l) => l.map((x) => x.textContent.replace(/\s+/g, ' ').trim()))

let { e, p } = await starte()
try {
  // ---- neues Projekt ueber das Fenster ----
  await p.click('.pj.np')
  await p.fill('.dlg .nf input', 'Wetter')
  await p.click('.dlg .da button >> nth=0')
  await p.fill('.ow input', app)
  await p.waitForSelector('.ow .oz:not(:disabled)')
  await p.press('.ow input', 'Enter')
  if (!(await p.$('.dz'))) await p.click('.ow button:has-text("Hinzufügen")') // ein Klick mehr, wenn die Liste zum Ankreuzen offen bleibt
  await p.waitForSelector('.dz')
  await p.click('.dlg .btn.voll')
  await p.waitForSelector('.dlg', { state: 'detached' })
  ok('neues Projekt steht über dem Eingabefeld', (await p.textContent('.leiste .haupt')).includes('Wetter'))

  // ---- erster Auftrag: Ordner-Frage, Test rot, behoben, gruen, Screenshot ----
  await schreib(p, 'Am Tag der Zeitumstellung fehlt eine Stunde. Nimm die Farben aus dem Ordner farben.')
  await p.waitForSelector('.ordner-frage', { timeout: 20_000 })
  ok('Forge fragt nach dem fremden Ordner', (await p.textContent('.ordner-frage .pfad')) === farben, await p.textContent('.ordner-frage'))
  await bild(p, '1-ordner-frage')
  await p.click('.ordner-frage .ao >> nth=0')
  ok('erster Auftrag wird fertig', await fertig(p, 1), await p.textContent('.chat-inner'))
  await p.waitForTimeout(1200)
  const s = await schritte(p)
  const hat = (...w) => s.some((x) => w.every((y) => x.includes(y)))
  ok('Schritte: gelesen, Ordner dabei', hat('Gelesen', 'farben.css') && hat('Ordner dabei', 'farben', 'nur lesen'), s.join(' | '))
  ok('Schritte: Test rot, dann grün', hat('Ausgeführt', 'node test.mjs', '1 rot') && hat('Geprüft', 'node test.mjs', '2 grün'), s.join(' | '))
  ok('Schritte: Screenshot mit Bild', hat('Screenshot') && (await p.$$('.chat-inner .schritt img')).length > 0, s.join(' | '))
  const ende = (await p.textContent('.laufende')).replace(/\s+/g, ' ')
  ok('Endzeile: Dauer, 3 Dateien, grün', /Fertig in/.test(ende) && /3 Dateien geändert/.test(ende) && /2 Tests grün/.test(ende), ende)
  ok('Titel gefunden, in Leiste und Kopf', await bis(p, () => document.querySelector('.top .ttl')?.textContent.includes('Stunden am Umstellungstag') && [...document.querySelectorAll('.sb-item')].some((x) => x.textContent.includes('Stunden am Umstellungstag')), null, 8000), await p.textContent('.top .ttl'))
  ok('das Wort „verify“ und „## Fertig“ stehen nirgends', !/verify|## Fertig/.test(await p.evaluate(() => document.querySelector('.chat-inner').innerText)))
  const anf = anfragen.map((r) => JSON.stringify([r.messages[0], r.tools]))
  ok(`Anfang aller ${anf.length} Anfragen gleich (nichts wird neu eingelesen)`, new Set(anf).size === 1)
  await bild(p, '2-erster-auftrag')

  // ---- zweiter Auftrag: Server im Hintergrund, Vorschau ----
  await schreib(p, 'Starte den Entwicklungsserver.')
  ok('zweiter Auftrag wird fertig', await fertig(p, 2), await p.textContent('.chat-inner'))
  ok('oben steht „1“ läuft nebenher', await bis(p, () => document.querySelector('.tb .jb')?.textContent.includes('1'), null, 8000))
  await p.click('.tb[title="Hintergrund"]')
  await p.waitForSelector('.job')
  ok('Hintergrund zeigt den Server', /node server\.mjs/.test(await p.textContent('.job')), await p.textContent('.job'))
  await p.click('.job .bt:has-text("Vorschau")')
  ok('„Vorschau“ öffnet ihn im Reiter, nicht im Browser', await bis(p, (port) => document.querySelector('.url input')?.value.includes(`:${port}`) || document.querySelector('.url')?.textContent.includes(`:${port}`), port, 8000), await p.evaluate(() => document.querySelector('.pan')?.innerText.slice(0, 200)))
  await p.waitForTimeout(800)
  await bild(p, '3-server-vorschau')

  // ---- dritter Auftrag: Fenster mitten im Text neu geladen ----
  const chat = await p.evaluate(() => document.querySelector('.sb-item.active').dataset.id)
  await schreib(p, 'Erzähl etwas Langes.')
  await bis(p, () => /Satz 12 steht hier/.test(document.querySelector('.chat-inner')?.innerText ?? ''), null, 15_000)
  await p.reload()
  await p.waitForSelector('.app')
  await p.waitForSelector(`.sb-item[data-id="${chat}"]`)
  await p.click(`.sb-item[data-id="${chat}"]`)
  ok('nach dem Neuladen steht der Anfang der laufenden Antwort wieder da', await bis(p, () => /Satz 1 steht hier\. Satz 2/.test(document.querySelector('.chat-inner')?.innerText ?? ''), null, 5000), await p.evaluate(() => document.querySelector('.chat-inner')?.innerText.slice(-300)))
  ok('und sie läuft weiter bis zum Schluss', await bis(p, () => /Satz 60 steht hier/.test(document.querySelector('.chat-inner')?.innerText ?? ''), null, 20_000))
  const text = await p.evaluate(() => document.querySelector('.chat-inner').innerText)
  ok('ohne Lücke und ohne Doppeltes', Array.from({ length: 60 }, (_, i) => text.split(`Satz ${i + 1} steht hier.`).length === 2).every(Boolean))

  // ---- angefangene Nachricht mit Datei, dann Neustart ----
  await p.fill('.composer textarea', 'Noch nicht fertig')
  await p.waitForTimeout(1600)
  await e.close()
  ok('der Chat liegt auf der Platte', existsSync(join(daten, 'Forge/sessions', `${chat}.json`)))
  ok('der angefangene Text auch', /Noch nicht fertig/.test(readFileSync(join(daten, 'Forge/entwuerfe.json'), 'utf8')))
  ok('der Entwicklungsserver ist mit beendet', await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }).then(() => false, () => true))
  ;({ e, p } = await starte())
  await p.click(`.sb-item[data-id="${chat}"]`)
  ok('nach dem Neustart: Schritte, Endzeilen und Bild sind da', await bis(p, () => document.querySelectorAll('.laufende').length >= 2 && document.querySelectorAll('.chat-inner .schritt img').length > 0, null, 10_000), await p.textContent('.chat-inner'))
  ok('nach dem Neustart: der angefangene Text steht im Feld', (await p.inputValue('.composer textarea')) === 'Noch nicht fertig', await p.inputValue('.composer textarea'))
  await p.waitForTimeout(500)
  ok('nach dem Neustart: der Chat steht ganz unten', await p.evaluate(() => { const c = document.querySelector('.chat'); return c.scrollHeight - c.scrollTop - c.clientHeight < 4 }))
  await bild(p, '4-nach-dem-neustart')
} catch (x) {
  rot++
  console.log('ABBRUCH', String(x).slice(0, 700))
  await bild(p, '9-abbruch').catch(() => undefined)
}
ok('keine Fehler im Fenster', fehler.length === 0, fehler.slice(0, 3).join(' | '))
await e.close().catch(() => undefined)
modell.close()
modell.closeAllConnections?.()
if (!process.env.FORGE_BEHALTEN) rmSync(base, { recursive: true, force: true })
console.log(rot ? `${rot} Punkt(e) fehlen.` : 'Alles da.')
process.exit(rot ? 1 : 0)
