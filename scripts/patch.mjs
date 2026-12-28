// Kleiner Patch („Build 115 - Hotfix 1“) fuer das fest installierte Forge unter Windows. Das Programm steckt vollstaendig in
// resources/app.asar, also genuegt diese eine Datei. Der schnelle Job in .github/workflows/windows.yml baut sie unter Linux mit
// electron-builder (--linux dir): Heraus kommt Byte fuer Byte dieselbe app.asar wie unter Windows.
//   node scripts/patch.mjs packen --asar <app.asar> --sha <commit> --prev <Text des vorigen Patch-Releases> --out <ordner>
//     legt in <ordner> ab: die mit brotli gepackte Datei (eigener Name je Inhalt) und text.md, den Text des Releases mit allen Angaben als
//     eine Zeile JSON (UpdatePatchSchema in src/core/types.ts). So braucht Forge nur eine Anfrage, um den Patch zu finden.
//   node scripts/patch.mjs probe <programmdatei>
//     startet die entpackte App wirklich (braucht eine Anzeige: xvfb-run -a) und wartet, bis ihr Fenster sich gemeldet hat. Ein Patch, der
//     nicht startet, geht so gar nicht erst hinaus.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, constants } from 'node:zlib'
import { DATEI, lesen, letzterGrosser, name, patchAusText, vergleiche } from './ausgabe.mjs'
import { ausOrdner, huelleKennung } from './huelle.mjs'
import { buildManifest, commitSubjects, readNews } from './release-manifest.mjs'

/** GitHub nimmt hoechstens 125000 Zeichen als Text eines Releases. */
export const TEXT_MAX = 100_000
/** So viele Neuigkeiten kommen mit: Wer den Patch bekommt, hat schon denselben Build. */
const NEWS_IM_PATCH = 10
const sha256 = (b) => createHash('sha256').update(b).digest('hex')

/** app.asar packen. Stufe 9 braucht hier 0,8 s, die hoechste 9 s fuer 0,1 MB weniger. */
export function pressen(roh) {
  return brotliCompressSync(roh, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: roh.length } })
}

/** Text des Releases. Wird er zu lang, fallen zuerst die aeltesten Aenderungen weg, dann die aeltesten Neuigkeiten. */
export function patchText(manifest) {
  const m = structuredClone(manifest)
  const text = () => `Kleiner Patch für das fest installierte Forge unter Windows, ${name(m)}. Forge holt ihn sich selbst (Einstellungen, System, „Jetzt suchen“), von Hand ist hier nichts herunterzuladen. Forge neu installieren: Release „forge-windows“.\n\n\`\`\`json\n${JSON.stringify(m)}\n\`\`\`\n`
  while (text().length > TEXT_MAX && m.history.length > 1) m.history.pop()
  while (text().length > TEXT_MAX && m.neuigkeiten?.eintraege.length > 1) m.neuigkeiten.eintraege.pop()
  return text()
}

export function packen({ asar, sha, prev = '', out, cwd = process.cwd() }) {
  const nr = lesen(readFileSync(join(cwd, DATEI), 'utf8')).windows
  if (!nr.hotfix) throw new Error(`${name(nr)} ist ein großes Update, kein kleiner Patch`)
  // Ein eigenes Programmteil (.node, .exe) laege neben der app.asar und kaeme mit dem Patch nicht mit - und waere hier auch das fuer Linux
  if (existsSync(`${asar}.unpacked`)) throw new Error('Neben der app.asar liegt app.asar.unpacked: Das Programm steckt nicht mehr vollständig in einer Datei, kleine Patches gehen so nicht')
  const roh = readFileSync(asar), klein = pressen(roh)
  // Der vorige Patch zaehlt nur, wenn er zum selben Build gehoert; der erste Hotfix sammelt alles seit dem grossen Update
  const alt = prev && existsSync(prev) ? patchAusText(readFileSync(prev, 'utf8')) : null
  const vorher = alt && alt.build === nr.build && vergleiche(alt, nr) < 0 && typeof alt.sha === 'string' ? alt : null
  const news = readNews(join(cwd, 'NEUIGKEITEN.json'))
  const manifest = {
    ...buildManifest({
      platform: 'windows', ...nr, sha, huelle: huelleKennung(ausOrdner(cwd)), file: `app-${nr.build}-${nr.hotfix}-${sha256(klein).slice(0, 8)}.asar.br`, size: klein.length, sha256: sha256(klein),
      changes: commitSubjects({ prevSha: vorher?.sha ?? letzterGrosser('windows', nr.build, cwd) ?? undefined, sha, exclude: ['mobile'], cwd }),
      prev: vorher, news: news && { eintraege: news.eintraege.slice(0, NEWS_IM_PATCH) }
    }),
    asar: { size: roh.length, sha256: sha256(roh) }
  }
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, manifest.file), klein)
  writeFileSync(join(out, 'text.md'), patchText(manifest))
  console.log(`${name(nr)}: ${manifest.file}, ${klein.length} Bytes (entpackt ${roh.length}), ${manifest.changes.length} Änderungen${vorher ? ` seit ${name(vorher)}` : ''}`)
  return manifest
}

/**
 * Die entpackte App starten, bis ihr Fenster sich gemeldet hat. Woran man es sieht: Forge loescht dann die danebenliegende app.asar.alt
 * (src/main/installation.ts probeBestanden) - genau darauf achtet auch das Hilfsskript beim Einspielen. Eigener leerer Datenordner.
 */
export async function probe(exe, { ms = 60_000, env = {}, daten } = {}) {
  const dir = daten ?? mkdtempSync(join(tmpdir(), 'forge-patch-probe-'))
  const alt = join(dirname(exe), 'resources', 'app.asar.alt')
  writeFileSync(alt, 'Probe')
  const umgebung = { ...process.env, FORGE_UPD_PROBE: '1', XDG_CONFIG_HOME: dir, APPDATA: dir, HOME: dir, ...env }
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete umgebung[k]
  // Ohne Sandbox: In den GitHub-Actions und als root laesst Linux sie nicht zu
  const p = spawn(exe, process.platform === 'linux' ? ['--no-sandbox'] : [], { cwd: dir, env: umgebung, stdio: ['ignore', 'pipe', 'pipe'] })
  let ausgabe = '', ende = null
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { ausgabe = (ausgabe + d).slice(-8000) })
  const zu = new Promise((r) => { p.once('exit', (code, signal) => { ende = code ?? signal; r() }); p.once('error', (e) => { ende = e.message; r() }) })
  const start = Date.now()
  while (ende === null && existsSync(alt) && Date.now() - start < ms) await new Promise((r) => setTimeout(r, 50))
  const dauer = Date.now() - start, gut = !existsSync(alt)
  if (ende === null) p.kill('SIGKILL') // der Datenordner ist leer und nur fuer diese Probe da
  await zu
  rmSync(alt, { force: true })
  if (!daten) rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  return { gut, dauer, ende: gut ? null : ende, ausgabe }
}

async function main([befehl, ...rest]) {
  if (befehl === 'packen') {
    const o = {}
    for (let i = 0; i < rest.length; i += 2) o[rest[i].replace(/^--/, '')] = rest[i + 1]
    if (!o.asar || !o.sha || !o.out) throw new Error('packen braucht --asar, --sha und --out')
    return void packen(o)
  }
  if (befehl === 'probe') {
    const r = await probe(resolve(rest[0] ?? ''))
    if (!r.gut) throw new Error(`Das Fenster hat sich nicht gemeldet (${r.ende === null ? 'Zeit abgelaufen' : `beendet mit ${r.ende}`}):\n${r.ausgabe}`)
    return void console.log(`Start klappt, das Fenster steht nach ${(r.dauer / 1000).toFixed(1)} s`)
  }
  throw new Error('packen oder probe')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message}` : e.message); process.exit(1) })
}
