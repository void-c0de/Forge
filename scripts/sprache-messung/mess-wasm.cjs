// Vergleich: dasselbe Parakeet-Modell ueber die WASM-Fassung (npm-Paket sherpa-onnx), nur kurze Saetze.
// Aufruf: node mess-wasm.cjs <sprache-Ordner>
const fs = require('fs'), path = require('path'); const S = process.argv[2];
const t0 = Date.now(); const so = require(path.join(S, 'npm-wasm/node_modules/sherpa-onnx')); const M = S + '/modelle/parakeet';
const rec = so.createOfflineRecognizer({ modelConfig: { transducer: { encoder: M + '/encoder.int8.onnx', decoder: M + '/decoder.int8.onnx', joiner: M + '/joiner.int8.onnx' }, tokens: M + '/tokens.txt', modelType: 'nemo_transducer', numThreads: 4, provider: 'cpu', debug: 0 } });
const geladen = Date.now() - t0;
const liste = JSON.parse(fs.readFileSync(S + '/material/liste.json', 'utf8')).filter(e => e.art === 'code' || e.id === 'fleurs01' || e.id === 'fleurs02').slice(0, 14);
let ms = 0, sek = 0;
for (const e of liste) { const w = so.readWave(S + '/material/' + e.datei); const a = Date.now(); const s = rec.createStream(); s.acceptWaveform(w.sampleRate, w.samples); rec.decode(s); const t = rec.getResult(s).text; s.free(); const d = Date.now() - a; ms += d; sek += e.sek; console.error(e.id, d, 'ms', t.slice(0, 80)); }
console.log(JSON.stringify({ weg: 'wasm', ladenMs: geladen, zeitJeSekundeTon: +(ms / 1000 / sek).toFixed(3), rssSpitzeMb: Math.round(process.resourceUsage().maxRSS / 1024) }));
