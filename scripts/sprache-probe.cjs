// Welle 96: kleinste echte Probe der Spracherkennung - laeuft als Electron-Hauptskript (Windows und Linux), ohne Fenster:
//   electron scripts/sprache-probe.cjs <Ordner "sprache" mit Bibliothek und Modell> <aufnahme.wav>
// Startet den gebauten Arbeiter (out/main/sprache-arbeiter.js) als utilityProcess - genau wie Forge -, laesst ihn die Bibliothek aus dem
// Ordner laden, reicht die Aufnahme in Stuecken von 100 ms hinein und gibt das Ergebnis als eine Zeile aus: SPRACHE_PROBE {"text": ...}.
// Benutzt von test/w96-sprache-echt.test.ts (nur mit FORGE_SPRACHE_ECHT=1) und vom Job „sprache“ in .github/workflows/pruefung.yml.
const { app, utilityProcess } = require('electron')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const [ordner, ton] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
let gemeldet = false
const aus = (o) => { if (gemeldet) return; gemeldet = true; process.stdout.write(`SPRACHE_PROBE ${JSON.stringify(o)}\n`); app.exit(o.fehler ? 1 : 0) }

/** 16-Bit-WAV (ein Kanal) lesen und auf 16 kHz bringen (geradlinig zwischen zwei Werten). */
function lies(datei) {
  const b = readFileSync(datei)
  let p = 12, rate = 16000, kanaele = 1
  while (p + 8 <= b.length && b.toString('ascii', p, p + 4) !== 'data') {
    if (b.toString('ascii', p, p + 4) === 'fmt ') { kanaele = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12) }
    p += 8 + b.readUInt32LE(p + 4)
  }
  const n = Math.floor(Math.min(b.readUInt32LE(p + 4), b.length - p - 8) / 2 / kanaele)
  const roh = new Float32Array(n)
  for (let i = 0; i < n; i++) roh[i] = b.readInt16LE(p + 8 + i * 2 * kanaele) / 32768
  if (rate === 16000) return roh
  const ziel = new Float32Array(Math.floor((n * 16000) / rate))
  for (let i = 0; i < ziel.length; i++) { const x = (i * rate) / 16000; const a = Math.floor(x); ziel[i] = roh[a] + ((roh[Math.min(n - 1, a + 1)] - roh[a]) * (x - a)) }
  return ziel
}

app.disableHardwareAcceleration()
app.whenReady().then(() => {
  if (!ordner || !ton) return aus({ fehler: 'Aufruf: electron scripts/sprache-probe.cjs <Ordner> <wav>' })
  const bib = process.platform === 'win32' ? 'bib-win-x64' : `bib-${process.platform}-x64`
  const t0 = Date.now()
  const uhr = setTimeout(() => aus({ fehler: 'keine Antwort nach 120 s' }), 120_000)
  const kind = utilityProcess.fork(join(__dirname, '..', 'out', 'main', 'sprache-arbeiter.js'), [], { serviceName: 'Forge Spracherkennung', stdio: 'pipe' })
  let fehlerAusgabe = ''
  kind.stderr?.on('data', (d) => { fehlerAusgabe += d })
  const teile = []
  kind.on('message', (m) => {
    if (m.art === 'teil') teile.push(m.text)
    else if (m.art === 'fertig') { clearTimeout(uhr); aus({ text: m.text, teile: teile.length, ms: Date.now() - t0, plattform: process.platform, electron: process.versions.electron }) }
    else if (m.art === 'fehler') { clearTimeout(uhr); aus({ fehler: m.text, ausgabe: fehlerAusgabe.slice(-2000) }) }
  })
  kind.on('exit', (code) => { clearTimeout(uhr); aus({ fehler: `Der Arbeiter endete von selbst (Code ${code})`, ausgabe: fehlerAusgabe.slice(-2000) }) })
  kind.once('spawn', () => {
    kind.postMessage({ art: 'start', id: 1, bibliothek: join(ordner, bib, 'sherpa-onnx.node'), kerne: 2, pfade: { encoder: join(ordner, 'parakeet', 'encoder.int8.onnx'), decoder: join(ordner, 'parakeet', 'decoder.int8.onnx'), joiner: join(ordner, 'parakeet', 'joiner.int8.onnx'), tokens: join(ordner, 'parakeet', 'tokens.txt'), vad: join(ordner, 'vad', 'silero_vad.onnx') } })
    const samples = lies(ton)
    // eine halbe Sekunde Ruhe davor und danach, wie bei einer echten Aufnahme
    const alles = new Float32Array(samples.length + 16000)
    alles.set(samples, 8000)
    for (let i = 0; i < alles.length; i += 1600) kind.postMessage({ art: 'ton', id: 1, samples: alles.slice(i, i + 1600) })
    kind.postMessage({ art: 'ende', id: 1 })
  })
})
