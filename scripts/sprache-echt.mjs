// Welle 96: echter Durchlauf „Sprechen statt tippen“ - gebautes Forge, echte Bibliothek, echtes Modell, Mikrofon aus einer Tondatei.
// Gehoert nicht zur normalen Testreihe (braucht die rund 683 MB Modell-Dateien auf der Platte und ein paar Minuten).
//
//   npm run build
//   node scripts/sprache-echt.mjs --dateien=<Ordner mit den Modell-Dateien und dem .tgz der Bibliothek> --ton=<aufnahme.wav>
//        [--bilder=<Ordner>] [--daten=<Ordner, bleibt fuer den naechsten Lauf>] [--sekunden=20] [--groesse=1280x820] [--hell] [--loeschen]
//        [--leerlauf=4000  Arbeiter endet im Test schon nach 4 s ohne Ton] [--app=<app.asar>  gepacktes Forge statt des Ordners]
//
// Ein kleiner Dienst auf 127.0.0.1 liefert die Dateien aus dem Ordner aus (mit Fortsetzen, auf Wunsch langsam oder kaputt), damit auch
// Fehler, Anhalten und Weiterladen durchlaufen. Forge prueft jede Datei gegen die festen Pruefsummen aus src/core/sprache.ts.
// Keine echte Stimme noetig: oeffentliche Testsaetze oder eine kuenstliche Stimme (siehe scripts/sprache-messung).
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { Transform } from 'node:stream'

const root = resolve(import.meta.dirname, '..')
const arg = (n) => process.argv.slice(2).find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const hat = (n) => process.argv.includes(`--${n}`)
const dateien = arg('dateien'), ton = arg('ton')
if (!dateien || !ton || !existsSync(ton)) { console.error('Aufruf: node scripts/sprache-echt.mjs --dateien=<Ordner> --ton=<wav> [--bilder=<Ordner>] [--daten=<Ordner>] [--sekunden=20] [--groesse=1280x820] [--hell] [--loeschen]'); process.exit(2) }
if (!existsSync(join(root, 'out/main/sprache-arbeiter.js'))) { console.error('Erst bauen: npm run build'); process.exit(2) }

// Dateien nach ihrem Namen finden (Unterordner bis drei Ebenen)
const nach = new Map()
const geh = (dir, tiefe) => { for (const n of readdirSync(dir)) { const p = join(dir, n); const s = statSync(p); if (s.isDirectory()) { if (tiefe < 3) geh(p, tiefe + 1) } else if (!nach.has(n)) nach.set(n, p) } }
geh(resolve(dateien), 0)

let modus = 'schnell'
let zahl = 0
const bereiche = []
const bremse = (bytesJeSek) => { let frei = Date.now(); return new Transform({ transform(stueck, _k, ok) { frei = Math.max(frei, Date.now()) + (stueck.length / bytesJeSek) * 1000; setTimeout(() => ok(null, stueck), Math.max(0, frei - Date.now())) } }) }
const dienst = createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1')
  if (u.pathname === '/__modus') { modus = u.searchParams.get('m') ?? 'schnell'; res.end(modus); return }
  if (u.pathname === '/__zahl') { res.end(String(zahl)); return }
  if (u.pathname === '/__bereiche') { res.end(JSON.stringify(bereiche)); return }
  zahl++
  const datei = nach.get(basename(u.pathname))
  if (modus === 'kaputt' || !datei) { res.statusCode = datei ? 503 : 404; res.end('nein'); return }
  const groesse = statSync(datei).size
  const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
  const ab = m ? Number(m[1]) : 0
  if (m) bereiche.push(`${basename(datei)} ab ${ab}`)
  if (ab >= groesse) { res.statusCode = 416; res.end(); return }
  res.writeHead(m ? 206 : 200, { 'Content-Length': groesse - ab, ...(m ? { 'Content-Range': `bytes ${ab}-${groesse - 1}/${groesse}` } : {}) })
  const strom = createReadStream(datei, { start: ab, highWaterMark: 256 * 1024 })
  ;(modus === 'langsam' ? strom.pipe(bremse(30e6)) : strom).pipe(res)
  res.on('close', () => strom.destroy())
})
await new Promise((ok) => dienst.listen(0, '127.0.0.1', ok))
const quelle = `http://127.0.0.1:${dienst.address().port}`

const daten = arg('daten') ? resolve(arg('daten')) : mkdtempSync(join(tmpdir(), 'forge-sprechen-daten-'))
mkdirSync(join(daten, 'Forge'), { recursive: true })
const cwd = mkdtempSync(join(tmpdir(), 'forge-sprechen-projekt-'))
writeFileSync(join(cwd, 'lies-mich.txt'), 'Erfundenes Projekt für den Durchlauf.\n')
const bilder = arg('bilder') ? resolve(arg('bilder')) : undefined
if (bilder) mkdirSync(bilder, { recursive: true })
const cfg = join(daten, 'e2e-sprechen.json')
writeFileSync(cfg, JSON.stringify({
  baseUrl: 'http://127.0.0.1:9/v1', cwd, steps: [], probe: 'sprechen', ...(bilder ? { screenshotDir: bilder } : {}),
  sprechen: { quelle, sekunden: Number(arg('sekunden') ?? 20), groesse: arg('groesse') ?? '1280x820', loeschen: hat('loeschen'), leerlauf: !!arg('leerlauf') },
  ui: hat('hell') ? { theme: 'light' } : {}
}))

const electron = createRequire(import.meta.url)('electron')
const env = { ...process.env, FORGE_E2E_CONFIG: cfg, FORGE_E2E_DATA: daten, FORGE_SPRACHE_QUELLE: quelle, ...(arg('leerlauf') ? { FORGE_SPRACHE_LEERLAUF_MS: arg('leerlauf') } : {}) }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
const schalter = [arg('app') ? resolve(arg('app')) : root, ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []), '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve(ton)}`]
const ohneBild = process.platform === 'linux' && !process.env.DISPLAY
const p = spawn(ohneBild ? 'xvfb-run' : electron, ohneBild ? ['-a', '-s', '-screen 0 1920x1200x24', electron, ...schalter] : schalter, { cwd: root, env })
let aus = ''
p.stdout.on('data', (d) => { aus += d })
p.stderr.on('data', (d) => { aus += d })
const uhr = setTimeout(() => p.kill('SIGKILL'), 20 * 60_000)
p.on('close', (code) => {
  clearTimeout(uhr)
  dienst.close()
  const zeile = aus.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  if (!zeile) { console.error(aus.slice(-4000)); process.exit(1) }
  const r = JSON.parse(zeile.slice('FORGE_E2E_RESULT '.length))
  console.log(JSON.stringify({ ...r, datenordner: daten }, null, 1))
  process.exit(r.error || code ? 1 : 0)
})
