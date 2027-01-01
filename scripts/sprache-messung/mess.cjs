// Misst ein Modell auf dem ganzen Testmaterial. Jeder Aufruf ist ein eigener Prozess (Startzeit, Arbeitsspeicher).
// Aufruf: node mess.cjs <sprache-Ordner> <modell> <kerne> [nur-art,...] [zusatz]
const fs = require('fs'), path = require('path');
const [S, modell, kerneText, nurText, zusatz] = process.argv.slice(2);
const kerne = Number(kerneText || 4); const nur = nurText && nurText !== '-' ? nurText.split(',') : null;
const t0 = process.hrtime.bigint(); const ms = () => Number(process.hrtime.bigint() - t0) / 1e6;
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
const sherpa = require(path.join(S, 'npm/node_modules/sherpa-onnx-node'));
const tBib = ms();
const M = path.join(S, 'modelle');
const konf = {
  parakeet: { transducer: { encoder: M + '/parakeet/encoder.int8.onnx', decoder: M + '/parakeet/decoder.int8.onnx', joiner: M + '/parakeet/joiner.int8.onnx' }, tokens: M + '/parakeet/tokens.txt', modelType: 'nemo_transducer' },
  qwen: { qwen3Asr: { convFrontend: M + '/qwen/conv_frontend.onnx', encoder: M + '/qwen/encoder.int8.onnx', decoder: M + '/qwen/decoder.int8.onnx', tokenizer: M + '/qwen/tokenizer', maxTotalLen: 1024, maxNewTokens: 512, temperature: 1e-6, topP: 0.8, seed: 42, hotwords: zusatz === 'hotwords' ? 'Button,Header,Footer,Sidebar,Commit,Branch,Pull Request,TypeScript,React,npm,Dev-Server,Refactoring,Deployen,Padding,Toggle,Dropdown' : '' }, tokens: '' },
  turbo: { whisper: { encoder: M + '/turbo/turbo-encoder.int8.onnx', decoder: M + '/turbo/turbo-decoder.int8.onnx', language: 'de', task: 'transcribe' }, tokens: M + '/turbo/turbo-tokens.txt' },
  small: { whisper: { encoder: M + '/small/small-encoder.int8.onnx', decoder: M + '/small/small-decoder.int8.onnx', language: 'de', task: 'transcribe' }, tokens: M + '/small/small-tokens.txt' },
}[modell];
// Zusatz "hotwords" bei Parakeet: Fachwoerter-Liste mit Strahlsuche bevorzugen
const extra = modell === 'parakeet' && zusatz === 'hotwords' ? { decodingMethod: 'modified_beam_search', maxActivePaths: 4, hotwordsFile: path.join(__dirname, 'fachwoerter.txt'), hotwordsScore: 2.0 } : {};
if (extra.hotwordsFile) Object.assign(konf, { modelingUnit: 'bpe', bpeVocab: M + '/parakeet/bpe.vocab' });
const rec = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { ...konf, numThreads: kerne, provider: 'cpu', debug: 0 }, ...extra });
const tGeladen = ms(); const rssGeladen = rss();
const erkenne = (samples) => { const s = rec.createStream(); if (konf.whisper) s.setOption('max_tokens_per_second', '14'); s.acceptWaveform({ sampleRate: 16000, samples }); rec.decode(s); return (rec.getResult(s).text || '').trim(); };
const liste = JSON.parse(fs.readFileSync(path.join(S, 'material/liste.json'), 'utf8'));
const lies = (e) => sherpa.readWave(path.join(S, 'material', e.datei), false).samples;
// erster Text: kurzer Satz direkt nach dem Laden (das spuert der Benutzer beim ersten Klick)
const a0 = ms(); erkenne(lies(liste.find(e => e.id === 'code01'))); const tErster = ms();
// Sprechpausen-Erkennung (Silero VAD) fuer lange Diktate: in Stuecke bis 25 s teilen
const vad = new sherpa.Vad({ sileroVad: { model: M + '/vad/silero_vad.onnx', threshold: 0.5, minSilenceDuration: 0.4, minSpeechDuration: 0.25, maxSpeechDuration: 25, windowSize: 512 }, sampleRate: 16000, numThreads: 1, debug: 0 }, 180);
const mitVad = (samples) => {
  const teile = []; vad.reset && vad.reset();
  for (let i = 0; i + 512 <= samples.length; i += 512) { vad.acceptWaveform(samples.subarray(i, i + 512)); while (!vad.isEmpty()) { teile.push(Float32Array.from(vad.front(false).samples)); vad.pop(); } }
  vad.flush(); while (!vad.isEmpty()) { teile.push(Float32Array.from(vad.front(false).samples)); vad.pop(); }
  return { text: teile.map(erkenne).filter(Boolean).join(' '), stuecke: teile.length };
};
const erg = [];
for (const e of liste) {
  if (nur && !nur.includes(e.art)) continue;
  const samples = lies(e); const r = { id: e.id, art: e.art, sek: e.sek };
  let a = ms(); try { r.hyp = erkenne(samples); } catch (err) { r.hyp = ''; r.fehler = String(err); } r.ms = Math.round(ms() - a);
  if (e.art === 'lang' || e.art === 'stille') { a = ms(); const v = mitVad(samples); r.hypVad = v.text; r.stuecke = v.stuecke; r.msVad = Math.round(ms() - a); }
  r.rss = rss(); erg.push(r);
  process.stderr.write(`${e.id} ${r.ms} ms: ${r.hyp.slice(0, 90)}\n`);
}
const aus = { modell, zusatz: zusatz || '', kerne, bibliothekMs: Math.round(tBib), ladenMs: Math.round(tGeladen - tBib), ersterTextMs: Math.round(tErster - a0), startBisErsterTextMs: Math.round(tErster), rssNachLadenMb: rssGeladen, rssSpitzeMb: Math.round(process.resourceUsage().maxRSS / 1024), ergebnisse: erg };
fs.mkdirSync(path.join(S, 'mess'), { recursive: true });
fs.writeFileSync(path.join(S, 'mess', `${modell}${zusatz ? '-' + zusatz : ''}-k${kerne}${nur ? '-' + nur.join('+') : ''}.json`), JSON.stringify(aus, null, 1));
console.log(JSON.stringify({ ...aus, ergebnisse: erg.length }));
