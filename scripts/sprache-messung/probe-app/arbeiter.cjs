// Arbeiter im utilityProcess: laedt die Bibliothek aus einem Ordner AUSSERHALB der App (wie spaeter aus dem Datenordner).
const path = require('path'); const S = process.argv[2]; const t0 = Date.now();
const sherpa = require(path.join(S, 'npm/node_modules/sherpa-onnx-node')); const M = S + '/modelle/parakeet';
const rec = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { transducer: { encoder: M + '/encoder.int8.onnx', decoder: M + '/decoder.int8.onnx', joiner: M + '/joiner.int8.onnx' }, tokens: M + '/tokens.txt', modelType: 'nemo_transducer', numThreads: 4, provider: 'cpu', debug: 0 } });
process.parentPort.postMessage({ geladenMs: Date.now() - t0, electron: process.versions.electron, typ: process.type });
process.parentPort.on('message', (e) => {
  const w = sherpa.readWave(e.data.datei, false); const a = Date.now(); const s = rec.createStream(); s.acceptWaveform({ sampleRate: w.sampleRate, samples: w.samples }); rec.decode(s);
  process.parentPort.postMessage({ fertig: true, text: rec.getResult(s).text, ms: Date.now() - a, rssMb: Math.round(process.memoryUsage().rss / 1048576) });
});
