// Gegenprobe der Bremse gegen endlose Wiederholung (src/core/review/text-wiederholung.ts): laesst echte Dateien Stueck fuer Stueck wie eine
// Modellantwort durchlaufen, einmal als reinen Text und einmal im Codeblock. Erwartet: kein Treffer. Jeder Treffer wird mit Stelle gezeigt und
// ist einzeln anzusehen. Liest nur Dateien dieses Repositorys (ohne FORGE.md) und node_modules, kein Modell, kein Netz.
//   node scripts/bremse-gegenprobe.mjs [MB aus node_modules, Standard 120]
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from 'esbuild'

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..')
const quelle = transformSync(readFileSync(join(wurzel, 'src/core/review/text-wiederholung.ts'), 'utf8'), { loader: 'ts', format: 'esm' }).code
const { WiederholungsWache, kuerzeWiederholung } = await import(`data:text/javascript;base64,${Buffer.from(quelle).toString('base64')}`)
const grenze = (Number(process.argv[2]) || 120) * 1e6

const GUT = /\.(?:m?[jt]sx?|cjs|cts|json|css|scss|html?|md|markdown|txt|ya?ml|svg|py|c|h|cc|cpp|gyp|java|gradle|xml|sh|ps1|map)$|^(?:readme|licen[cs]e|changelog|history|authors|notice)/i
const dateien = execFileSync('git', ['ls-files', '-z'], { cwd: wurzel, encoding: 'utf8' }).split('\0').filter((f) => f && f !== 'node_modules').map((f) => join(wurzel, f))
const eigene = dateien.length
const sammle = (ordner) => {
  for (const e of readdirSync(ordner, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(ordner, e.name)
    if (e.isDirectory()) sammle(p)
    else if (e.isFile() && GUT.test(e.name)) dateien.push(p)
  }
}
sammle(join(wurzel, 'node_modules'))

let zufall = 1
const stueck = () => { zufall = (zufall * 48271) % 2147483647; return 1 + (zufall % 11) } // 1 bis 11 Zeichen wie Token
const treffer = []
const mb = { eigene: 0, module: 0 }
/** Wie eine Antwort: nach einem Treffer beginnt eine neue, damit auch der Rest der Datei geprueft wird. */
const lauf = (datei, text, art) => {
  const vorn = art === 'code' ? '``````\n' : ''
  let w = new WiederholungsWache()
  if (vorn) w.push(vorn)
  let ab = 0
  for (let i = 0; i < text.length;) {
    const t = text.slice(i, i += stueck())
    const p = w.push(t)
    if (p < 0) continue
    const k = kuerzeWiederholung(text.slice(ab, i), p)
    treffer.push({ datei: relative(wurzel, datei), art, stelle: i, abschnitt: p, zeichen: i - ab - k.text.length, text: text.slice(i - Math.min(160, Math.max(60, p * 2)), i) })
    ab = i
    w = new WiederholungsWache()
    if (vorn) w.push(vorn)
  }
}
const t0 = Date.now()
for (const [i, datei] of dateien.entries()) {
  if (basename(datei) === 'FORGE.md') continue
  if (i >= eigene && mb.module >= grenze) break
  let roh
  try { if (!statSync(datei).isFile() || statSync(datei).size > 6e6) continue; roh = readFileSync(datei) } catch { continue }
  if (roh.subarray(0, 4000).includes(0)) continue // keine Textdatei
  const text = roh.toString('utf8')
  mb[i < eigene ? 'eigene' : 'module'] += roh.length
  lauf(datei, text, 'text')
  lauf(datei, text, 'code')
}
for (const x of treffer) console.log(`\nTREFFER (${x.art}) ${x.datei} bei Zeichen ${x.stelle}: Abschnitt ${x.abschnitt} Zeichen, ${x.zeichen} Zeichen Wiederholung\n  …${JSON.stringify(x.text)}`)
console.log(`\nGeprüft: ${(mb.eigene / 1e6).toFixed(1)} MB aus diesem Repository, ${(mb.module / 1e6).toFixed(1)} MB aus node_modules, je einmal als Text und als Codeblock (${((mb.eigene + mb.module) * 2 / 1e6).toFixed(0)} MB durch die Bremse, ${Math.round((Date.now() - t0) / 1000)} s).`)
console.log(`Treffer: ${treffer.length}.`)
process.exitCode = treffer.length ? 1 : 0
