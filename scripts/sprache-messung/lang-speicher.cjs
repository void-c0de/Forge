// Arbeitsspeicher bei langem Diktat: am Stueck gegen in Sprechpausen geteilt (Parakeet).
// Aufruf: node lang-speicher.cjs <sprache-Ordner> <direkt|pausen>
const path = require('path'); const [S, art] = process.argv.slice(2); const sherpa = require(path.join(S, 'npm/node_modules/sherpa-onnx-node')); const M = S + '/modelle';
const rec = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { transducer: { encoder: M + '/parakeet/encoder.int8.onnx', decoder: M + '/parakeet/decoder.int8.onnx', joiner: M + '/parakeet/joiner.int8.onnx' }, tokens: M + '/parakeet/tokens.txt', modelType: 'nemo_transducer', numThreads: 4, provider: 'cpu', debug: 0 } });
const erkenne = (x) => { const s = rec.createStream(); s.acceptWaveform({ sampleRate: 16000, samples: x }); rec.decode(s); return rec.getResult(s).text; };
const samples = sherpa.readWave(S + '/material/lang3.wav', false).samples; const a = Date.now(); let n = 1;
if (art === 'direkt') erkenne(samples); else {
  const vad = new sherpa.Vad({ sileroVad: { model: M + '/vad/silero_vad.onnx', threshold: 0.5, minSilenceDuration: 0.4, minSpeechDuration: 0.25, maxSpeechDuration: 25, windowSize: 512 }, sampleRate: 16000, numThreads: 1, debug: 0 }, 180);
  const teile = []; for (let i = 0; i + 512 <= samples.length; i += 512) { vad.acceptWaveform(samples.subarray(i, i + 512)); while (!vad.isEmpty()) { teile.push(Float32Array.from(vad.front(false).samples)); vad.pop(); } }
  vad.flush(); while (!vad.isEmpty()) { teile.push(Float32Array.from(vad.front(false).samples)); vad.pop(); } n = teile.length; teile.forEach(erkenne);
}
console.log(art, 'Stuecke', n, 'ms', Date.now() - a, 'Spitze MB', Math.round(process.resourceUsage().maxRSS / 1024));
