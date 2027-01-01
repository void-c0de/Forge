// Wertet die Messdateien aus: Wortfehler, Fachwoerter, Gross-/Kleinschreibung, Satzzeichen, Stille, Tempo.
// Aufruf: node auswertung.cjs <sprache-Ordner> <messdatei.json> [...]
const fs = require('fs'), path = require('path');
const S = process.argv[2]; const dateien = process.argv.slice(3);
const liste = JSON.parse(fs.readFileSync(path.join(S, 'material/liste.json'), 'utf8')); const nachId = Object.fromEntries(liste.map(e => [e.id, e]));
const zahl = { null: '0', eins: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9', zehn: '10', elf: '11', zwölf: '12', sechzehn: '16', zwanzig: '20', dreißig: '30', zweihundert: '200', vierhunderteins: '401', vierhundertvier: '404', dreitausend: '3000' };
// Woerter mit Original-Schreibung (fuer Gross/Klein und Satzzeichen) und normalisierter Form (fuer Wortfehler)
const woerter = (t) => t.replace(/[-–—\/]/g, ' ').split(/\s+/).filter(Boolean).map(roh => {
  const kern = roh.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); let n = kern.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); n = zahl[n] || n;
  const m = roh.match(/[.,!?;:]+["“”']*$/); return { roh, kern, n, zeichen: m ? m[0].replace(/[^.,!?;:]/g, '')[0] : '' };
}).filter(w => w.n);
// Abgleich (Levenshtein) mit Rueckverfolgung
const gleiche_ab = (r, h) => {
  const R = r.length, H = h.length; const d = Array.from({ length: R + 1 }, () => new Int32Array(H + 1));
  for (let i = 0; i <= R; i++) d[i][0] = i; for (let j = 0; j <= H; j++) d[0][j] = j;
  for (let i = 1; i <= R; i++) for (let j = 1; j <= H; j++) d[i][j] = Math.min(d[i - 1][j - 1] + (r[i - 1].n === h[j - 1].n ? 0 : 1), d[i - 1][j] + 1, d[i][j - 1] + 1);
  const paare = []; let i = R, j = H;
  while (i > 0 && j > 0) { if (r[i - 1].n === h[j - 1].n && d[i][j] === d[i - 1][j - 1]) { paare.push([r[i - 1], h[j - 1]]); i--; j--; } else if (d[i][j] === d[i - 1][j - 1] + 1) { i--; j--; } else if (d[i][j] === d[i - 1][j] + 1) i--; else j--; }
  return { fehler: d[R][H], paare };
};
const platt = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const proz = (a, b) => b ? (100 * a / b).toFixed(1) : '-';
const zeilen = [];
for (const datei of dateien) {
  const m = JSON.parse(fs.readFileSync(datei, 'utf8')); const z = { modell: m.modell + (m.zusatz ? '+' + m.zusatz : ''), kerne: m.kerne };
  const arten = {}; const add = (k, f, n, ms, sek) => { const a = arten[k] = arten[k] || { f: 0, n: 0, ms: 0, sek: 0 }; a.f += f; a.n += n; a.ms += ms; a.sek += sek; };
  let fachN = 0, fachTreffer = 0, fachGenau = 0, caseN = 0, caseOk = 0, zRef = 0, zHyp = 0, zOk = 0, endeN = 0, endeOk = 0, anfangOk = 0; const stille = []; const kurzMs = [];
  for (const r of m.ergebnisse) {
    const e = nachId[r.id]; if (!e) continue; if (process.env.NUR && !process.env.NUR.split(',').includes(e.art)) continue;
    if (e.art === 'stille') { stille.push({ id: r.id, direkt: r.hyp, mitVad: r.hypVad, ms: r.ms }); continue; }
    const ref = woerter(e.text), hyp = woerter(r.hyp); const g = gleiche_ab(ref, hyp); add(e.art, g.fehler, ref.length, r.ms, r.sek);
    if (e.art === 'lang') { const gv = gleiche_ab(ref, woerter(r.hypVad || '')); add('lang+Pausen', gv.fehler, ref.length, r.msVad, r.sek); }
    if (e.art === 'code' || e.art === 'umgang') kurzMs.push(r.ms);
    const beste = e.art === 'lang' ? (r.hypVad || r.hyp) : r.hyp;
    for (const f of e.fach || []) { fachN++; if (platt(beste).includes(platt(f))) fachTreffer++; const muster = f.replace(/[-\s]/g, '[- ]?').replace(/\./g, '\\.'); if (new RegExp('(^|[^\\p{L}\\p{N}])' + muster + '($|[^\\p{L}\\p{N}])', 'u').test(beste)) fachGenau++; }
    if (e.art === 'fleurs' || e.art === 'code' || e.art === 'umgang') {
      for (const [a, b] of g.paare) { if (/\p{L}/u.test(a.kern)) { caseN++; if (a.kern[0] === b.kern[0]) caseOk++; } if (a.zeichen) zRef++; if (b.zeichen) zHyp++; if (a.zeichen && a.zeichen === b.zeichen) zOk++; }
      endeN++; if (/[.!?]["“”']?$/.test(r.hyp.trim())) endeOk++; if (/^["„]?\p{Lu}/u.test(r.hyp.trim())) anfangOk++;
    }
  }
  const w = (k) => arten[k] ? proz(arten[k].f, arten[k].n) : '-'; const rtf = (k) => arten[k] ? (arten[k].ms / 1000 / arten[k].sek).toFixed(3) : '-';
  const sprache = ['fleurs', 'code', 'umgang', 'rausch'].filter(k => arten[k]); const sumMs = sprache.reduce((s, k) => s + arten[k].ms, 0), sumSek = sprache.reduce((s, k) => s + arten[k].sek, 0);
  kurzMs.sort((a, b) => a - b);
  Object.assign(z, {
    werFleurs: w('fleurs'), werCode: w('code'), werUmgang: w('umgang'), werRausch: w('rausch'), werLangDirekt: w('lang'), werLangPausen: w('lang+Pausen'),
    fachTrefferProz: proz(fachTreffer, fachN), fachGenauProz: proz(fachGenau, fachN), fachAnzahl: fachN,
    grossKleinProz: proz(caseOk, caseN), satzzeichenTrefferProz: proz(zOk, zRef), satzzeichenGenauigkeitProz: proz(zOk, zHyp), satzendeProz: proz(endeOk, endeN), satzanfangGrossProz: proz(anfangOk, endeN),
    zeitJeSekundeTon: sumSek ? (sumMs / 1000 / sumSek).toFixed(3) : '-', zeitJeSekundeLangDirekt: rtf('lang'), zeitJeSekundeLangPausen: rtf('lang+Pausen'), kurzerSatzMsMitte: kurzMs.length ? kurzMs[kurzMs.length >> 1] : '-',
    ladenMs: m.ladenMs, ersterTextMs: m.ersterTextMs, startBisErsterTextMs: m.startBisErsterTextMs, rssNachLadenMb: m.rssNachLadenMb, rssSpitzeMb: m.rssSpitzeMb, stille,
  });
  zeilen.push(z);
}
console.log(JSON.stringify(zeilen, null, 1));
