// Misst Whisper large-v3-turbo q5_0 ueber whisper.cpp (eigenes Programm, je Datei ein Aufruf; Ladezeit wird abgezogen).
// Aufruf: node mess-wcpp.cjs <sprache-Ordner> <kerne> <art,...>
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const [S, kerne, nurText] = process.argv.slice(2); const nur = nurText.split(',');
const cli = S + '/wcpp/whisper.cpp-1.8.2/build/bin/whisper-cli', modell = S + '/wcpp/modell/ggml-large-v3-turbo-q5_0.bin';
const liste = JSON.parse(fs.readFileSync(S + '/material/liste.json', 'utf8')).filter(e => nur.includes(e.art) || nur.includes(e.id)); const erg = []; let laden = 0, rssMax = 0;
const lauf = (datei) => new Promise((ok) => { // eigener Aufruf, Speicher-Spitze aus /proc lesen
  const k = spawn(cli, ['-m', modell, '-l', 'de', '-t', String(kerne), '-nt', '-f', datei]); let out = '', err = '', hwm = 0;
  const t = setInterval(() => { try { const m = fs.readFileSync('/proc/' + k.pid + '/status', 'utf8').match(/VmHWM:\s+(\d+)/); if (m) hwm = Math.max(hwm, Number(m[1])); } catch { } }, 100);
  k.stdout.on('data', (d) => out += d); k.stderr.on('data', (d) => err += d); k.on('close', () => { clearInterval(t); ok({ stdout: out, stderr: err, hwm }); });
});
(async () => {
for (const e of liste) {
  const r = await lauf(path.join(S, 'material', e.datei));
  const zahl = (name) => { const m = r.stderr.match(new RegExp(name + '\\s*=\\s*([0-9.]+) ms')); return m ? Number(m[1]) : 0; };
  laden = zahl('load time'); const ms = Math.round(zahl('total time') - laden); const rss = Math.round(r.hwm / 1024); rssMax = Math.max(rssMax, rss);
  const hyp = r.stdout.replace(/\s+/g, ' ').trim(); erg.push({ id: e.id, art: e.art, sek: e.sek, hyp, hypVad: hyp, ms, msVad: ms, rss }); process.stderr.write(`${e.id} ${ms} ms: ${hyp.slice(0, 90)}\n`);
}
fs.writeFileSync(S + '/mess/wcpp-turbo-q5-k' + kerne + '.json', JSON.stringify({ modell: 'wcpp-turbo-q5', zusatz: '', kerne: Number(kerne), ladenMs: Math.round(laden), ersterTextMs: erg[0] ? erg[0].ms : 0, startBisErsterTextMs: Math.round(laden) + (erg[0] ? erg[0].ms : 0), rssNachLadenMb: 0, rssSpitzeMb: rssMax, ergebnisse: erg }, null, 1));
console.log('fertig', erg.length, 'Laden ms', laden, 'RSS', rssMax);
})();
