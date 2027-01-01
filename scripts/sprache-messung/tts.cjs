// Spricht die Testsaetze mit kuenstlichen Stimmen (Piper ueber sherpa-onnx 1.13.8, weil 2.x Piper nicht mehr selbst in Laute umsetzt).
// Aufruf: node tts.cjs <sprache-Ordner>
const fs = require('fs'), path = require('path'); const S = process.argv[2];
const sh = require(path.join(S, 'npm-tts/node_modules/sherpa-onnx-node'));
const saetze = JSON.parse(fs.readFileSync(path.join(__dirname, 'saetze.json'), 'utf8'));
const aus = path.join(S, 'tts-roh'); fs.mkdirSync(aus, { recursive: true });
const daten = path.join(S, 'tts/thorsten/espeak-ng-data');
const mk = (m, t) => new sh.OfflineTts({ model: { vits: { model: m, tokens: t, dataDir: daten }, numThreads: 2, provider: 'cpu' }, maxNumSentences: 1 });
const stimmen = { thorsten: mk(path.join(S, 'tts/thorsten/de_DE-thorsten-medium.onnx'), path.join(S, 'tts/thorsten/tokens.txt')), kerstin: mk(path.join(S, 'tts/kerstin/de_DE-kerstin-low.onnx'), path.join(S, 'tts/kerstin/tokens.txt')) };
const tempi = [1.0, 1.1, 0.95, 1.15]; const plan = [];
for (const art of ['code', 'umgang']) saetze[art].forEach((s, i) => plan.push({ id: art + String(i + 1).padStart(2, '0'), stimme: i % 2 ? 'kerstin' : 'thorsten', tempo: tempi[i % 4], sprich: s.sprich }));
saetze.lang.forEach((s, i) => plan.push({ id: 'lang' + (i + 1), stimme: s.stimme, tempo: 0.8, pause: 0.9, sprich: s.sprich }));
for (const p of plan) {
  // lange Diktate satzweise sprechen und Sprechpausen einfuegen (wie beim echten Diktieren)
  const teile = p.pause ? p.sprich.match(/[^.!?]+[.!?]/g).map(x => x.trim()) : [p.sprich]; const stuecke = []; let rate = 0;
  for (const t of teile) { const a = stimmen[p.stimme].generate({ text: t, sid: 0, speed: p.tempo }); rate = a.sampleRate; stuecke.push(a.samples); if (p.pause) stuecke.push(new Float32Array(Math.round(rate * p.pause))); }
  const ges = new Float32Array(stuecke.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of stuecke) { ges.set(a, o); o += a.length; }
  sh.writeWave(path.join(aus, p.id + '.wav'), { samples: ges, sampleRate: rate });
}
fs.writeFileSync(path.join(aus, 'plan.json'), JSON.stringify(plan));
console.log('gesprochen:', plan.length);
