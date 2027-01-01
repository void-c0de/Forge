// Baut das Testmaterial: echte FLEURS-Aufnahmen, kuenstliche Stimmen, Stille, Rauschen.
// Aufruf: node material.cjs <sprache-Ordner>
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const S = process.argv[2];
const sherpa = require(path.join(S, 'npm/node_modules/sherpa-onnx-node'));
const aus = path.join(S, 'material'); fs.mkdirSync(aus, { recursive: true });
const saetze = JSON.parse(fs.readFileSync(path.join(__dirname, 'saetze.json'), 'utf8'));
const liste = [];
const zu16k = (von, nach) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', von, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', nach]);
const lies = (p) => sherpa.readWave(p).samples;
const schreib = (p, samples) => sherpa.writeWave(p, { samples, sampleRate: 16000 });
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
// einfacher, fest geseedeter Zufall, damit das Material wiederholbar ist
let seed = 12345; const zufall = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const rosa = (n) => { // rosa Rauschen (Voss-McCartney, grob)
  const out = new Float32Array(n); const r = new Float32Array(8); let sum = 0;
  for (let i = 0; i < n; i++) { for (let k = 0; k < 8; k++) if (i % (1 << k) === 0) { sum -= r[k]; r[k] = zufall() * 2 - 1; sum += r[k]; } out[i] = (sum + zufall() * 2 - 1) / 9; }
  return out;
};
const mische = (sprache, snrDb) => {
  const n = rosa(sprache.length); const f = rms(sprache) / (rms(n) * Math.pow(10, snrDb / 20));
  const out = new Float32Array(sprache.length); let max = 0;
  for (let i = 0; i < out.length; i++) { out[i] = sprache[i] + n[i] * f; max = Math.max(max, Math.abs(out[i])); }
  if (max > 0.99) for (let i = 0; i < out.length; i++) out[i] *= 0.99 / max;
  return out;
};

// 1) FLEURS (echte Aufnahmen, CC-BY-4.0)
const tsv = fs.readFileSync(path.join(S, 'fleurs/dev.tsv'), 'utf8').trim().split('\n').map(z => z.split('\t'));
const vorhanden = new Set(fs.readdirSync(path.join(S, 'fleurs/roh/dev')));
const gesehen = new Set(); const fleurs = [];
for (const z of tsv) { if (!vorhanden.has(z[1]) || gesehen.has(z[0])) continue; gesehen.add(z[0]); fleurs.push(z); }
console.log('FLEURS: verschiedene Saetze vorhanden:', fleurs.length);
fleurs.slice(0, 24).forEach((z, i) => {
  const id = 'fleurs' + String(i + 1).padStart(2, '0'); const p = path.join(aus, id + '.wav');
  zu16k(path.join(S, 'fleurs/roh/dev', z[1]), p);
  liste.push({ id, art: 'fleurs', datei: id + '.wav', text: z[2], fach: [], quelle: 'FLEURS de_de dev ' + z[1] + ' (' + z[6] + ')' });
});
// langes echtes Diktat: weitere FLEURS-Saetze mit Pausen aneinander
{
  const teile = []; const texte = []; let dauer = 0;
  for (const z of fleurs.slice(24)) { if (dauer > 95) break; const t = path.join(aus, '_t.wav'); zu16k(path.join(S, 'fleurs/roh/dev', z[1]), t); const s = lies(t); teile.push(s, new Float32Array(9600)); texte.push(z[2]); dauer += s.length / 16000 + 0.6; }
  const ges = new Float32Array(teile.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of teile) { ges.set(a, o); o += a.length; }
  schreib(path.join(aus, 'lang3.wav'), ges); fs.rmSync(path.join(aus, '_t.wav'));
  liste.push({ id: 'lang3', art: 'lang', datei: 'lang3.wav', text: texte.join(' '), fach: [], quelle: 'FLEURS, ' + texte.length + ' Saetze verschiedener Sprecher hintereinander' });
}

// 2) kuenstliche Stimmen: vorher mit tts.cjs gesprochen, hier nur auf 16 kHz gebracht
const sprich = (stimme, text, speed, ziel) => zu16k(path.join(S, 'tts-roh', path.basename(ziel)), ziel);
const tempi = [1.0, 1.1, 0.95, 1.15];
for (const [art, arr] of [['code', saetze.code], ['umgang', saetze.umgang]]) arr.forEach((s, i) => {
  const id = art + String(i + 1).padStart(2, '0'); const stimme = i % 2 ? 'kerstin' : 'thorsten';
  sprich(stimme, s.sprich, tempi[i % 4], path.join(aus, id + '.wav'));
  liste.push({ id, art, datei: id + '.wav', text: s.text, fach: s.fach, quelle: 'kuenstliche Stimme ' + stimme + ', Tempo ' + tempi[i % 4] });
});
saetze.lang.forEach((s, i) => {
  const id = 'lang' + (i + 1); sprich(s.stimme, s.sprich, 1.0, path.join(aus, id + '.wav'));
  liste.push({ id, art: 'lang', datei: id + '.wav', text: s.text, fach: s.fach, quelle: 'kuenstliche Stimme ' + s.stimme });
});

// 3) Rauschen ueber Sprache (rosa Rauschen, 10 dB und 5 dB Abstand)
for (const [id, snr] of [['code01', 10], ['code02', 10], ['code05', 10], ['code08', 10], ['code13', 5], ['code14', 5], ['code19', 5], ['code24', 5], ['fleurs01', 10], ['fleurs02', 10], ['fleurs03', 10], ['fleurs04', 5], ['fleurs05', 5], ['fleurs06', 5]]) {
  const q = liste.find(x => x.id === id); const nid = id + '_r' + snr;
  schreib(path.join(aus, nid + '.wav'), mische(lies(path.join(aus, q.datei)), snr));
  liste.push({ ...q, id: nid, art: 'rausch', datei: nid + '.wav', quelle: q.quelle + ' + rosa Rauschen, Abstand ' + snr + ' dB' });
}

// 4) Stille und reines Rauschen (erwarteter Text: leer)
const leer = (id, samples, quelle) => { schreib(path.join(aus, id + '.wav'), samples); liste.push({ id, art: 'stille', datei: id + '.wav', text: '', fach: [], quelle }); };
leer('stille05', new Float32Array(16000 * 5), 'digitale Stille, 5 s');
leer('stille30', new Float32Array(16000 * 30), 'digitale Stille, 30 s');
leer('raum10', rosa(16000 * 10).map(x => x * 0.003), 'leises Raumrauschen, 10 s');
leer('laut10', rosa(16000 * 10).map(x => x * 0.08), 'lautes Rauschen (Luefter), 10 s');
{ // Tastatur-Klicks: kurze Impulse auf leisem Rauschen
  const a = rosa(16000 * 10).map(x => x * 0.003);
  for (let k = 0; k < 40; k++) { const p = Math.floor(zufall() * (a.length - 400)); for (let j = 0; j < 300; j++) a[p + j] += (zufall() * 2 - 1) * 0.25 * Math.exp(-j / 40); }
  leer('tasten10', a, 'Tastatur-Klicks auf leisem Rauschen, 10 s');
}
for (const e of liste) e.sek = +(lies(path.join(aus, e.datei)).length / 16000).toFixed(2);
fs.writeFileSync(path.join(aus, 'liste.json'), JSON.stringify(liste, null, 1));
const nach = {}; for (const e of liste) { nach[e.art] = nach[e.art] || [0, 0]; nach[e.art][0]++; nach[e.art][1] += e.sek; }
console.log(nach);
