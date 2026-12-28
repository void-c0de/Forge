// Welle 15: manifest.json fuer ein Release (forge-windows, forge-linux, forge-remote) erzeugen.
// Aufruf in den GitHub-Actions (windows.yml, linux.yml, android.yml):
//   node scripts/release-manifest.mjs --platform windows --file dist/Forge.exe --build 57 --sha <commit> \
//        --prev prev-manifest.json --out manifest.json --exclude mobile
// Welle 81: --hotfix 1 (nur die Handy-App wird bei einem Hotfix voll gebaut; fehlt = 0) und --huelle <kennung> (Windows, scripts/huelle.mjs:
// daran erkennt der schnelle Job, ob ein kleiner Patch auf diesen Build passt).
// Inhalt: Build-Nummer (build/ausgabe.json), Commit, Datum, Dateiname, Groesse, sha256 der Datei, Aenderungen (Commit-Betreffs seit dem
// letzten Build dieser Plattform) und ein kurzer Verlauf der letzten Builds (damit ein Geraet, das mehrere Builds ausgelassen hat,
// alle Aenderungen sieht). Forge prueft beim Update Groesse und sha256, bevor es die Datei austauscht.
// Welle 28: --neuigkeiten NEUIGKEITEN.json legt die neuesten Eintraege des Aenderungsprotokolls als Feld `neuigkeiten: { eintraege }`
// ins Manifest (neueste zuerst). Die Update-Karte zeigt dann deren Stichpunkte statt der Commit-Betreffs; ein Build vergleicht mit
// seiner eingebauten neuesten ID, welche Eintraege neuer sind. Fehlt die Datei oder ist sie kaputt, bleibt das Feld weg (Rueckfall).
// Welle 74 (nur Windows): --installer dist/Forge-Setup.exe traegt die Installationsdatei desselben Builds als Feld `installer` ein. `file` bleibt
// die einzelne Forge.exe: Versionen vor Welle 74 kennen nur sie und aktualisieren sich damit weiter. Fehlt die Datei: Feld bleibt weg.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { name, vergleiche } from './ausgabe.mjs'

export const PLATFORMS = ['windows', 'linux', 'android']
/** So viele Builds behaelt der Verlauf; so viele Betreffs je Build hoechstens. */
export const HISTORY_MAX = 20
export const CHANGES_MAX = 40
export const SUBJECT_MAX_CHARS = 400
/** Ohne bekannten Vorgaenger: die letzten so vielen Commits. */
export const FALLBACK_COMMITS = 15
/** So viele Neuigkeiten-Eintraege kommen ins Manifest (= NEWS_MANIFEST_MAX in src/core/neuigkeiten.ts). */
export const NEWS_MAX = 30
export const NEWS_POINTS_MAX = 8

export function parseArgs(argv) {
  const out = { platform: '', file: '', build: 0, hotfix: 0, huelle: '', sha: '', prev: '', out: 'manifest.json', include: [], exclude: [], cwd: process.cwd(), neuigkeiten: '', installer: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const v = argv[i + 1]
    if (a === '--platform') { out.platform = String(v); i++ }
    else if (a === '--file') { out.file = String(v); i++ }
    else if (a === '--build') { out.build = Number(v); i++ }
    else if (a === '--hotfix') { out.hotfix = Number(v); i++ }
    else if (a === '--huelle') { out.huelle = String(v); i++ }
    else if (a === '--sha') { out.sha = String(v).toLowerCase(); i++ }
    else if (a === '--prev') { out.prev = String(v); i++ }
    else if (a === '--out') { out.out = String(v); i++ }
    else if (a === '--include') { out.include.push(String(v)); i++ }
    else if (a === '--exclude') { out.exclude.push(String(v)); i++ }
    else if (a === '--cwd') { out.cwd = String(v); i++ }
    else if (a === '--neuigkeiten') { out.neuigkeiten = String(v); i++ }
    else if (a === '--installer') { out.installer = String(v); i++ }
  }
  if (!PLATFORMS.includes(out.platform)) throw new Error(`--platform muss ${PLATFORMS.join('|')} sein`)
  if (!out.file) throw new Error('--file fehlt')
  if (!Number.isInteger(out.build) || out.build <= 0) throw new Error('--build muss eine positive Zahl sein (build/ausgabe.json)')
  if (!Number.isInteger(out.hotfix) || out.hotfix < 0) throw new Error('--hotfix muss eine Zahl ab 0 sein (build/ausgabe.json)')
  if (!/^[0-9a-f]{7,40}$/.test(out.sha)) throw new Error('--sha muss ein Commit-Hash sein (github.sha)')
  return out
}

/** Vorheriges manifest.json (aus dem alten Release) lesen; fehlt oder kaputt = null. */
export function readPrev(path) {
  if (!path || !existsSync(path)) return null
  try {
    const m = JSON.parse(readFileSync(path, 'utf8'))
    return m && typeof m === 'object' && typeof m.sha === 'string' && Number.isInteger(m.build) ? m : null
  } catch {
    return null
  }
}

/**
 * Neuigkeiten (NEUIGKEITEN.json: { eintraege: [{ id, welle?, datum, titel, punkte, build?, app? }] }) fuers Manifest lesen: Pflichtfelder,
 * Stichpunkte gekuerzt, doppelte IDs weg, hoechstens NEWS_MAX. Datei fehlt/kaputt = null (Feld bleibt weg).
 */
export function readNews(path) {
  if (!path || !existsSync(path)) return null
  let raw
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.eintraege) ? raw.eintraege : null
  if (!list) return null
  const seen = new Set()
  const eintraege = []
  for (const e of list) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id.trim() || typeof e.titel !== 'string' || !e.titel.trim() || !Array.isArray(e.punkte)) continue
    const id = e.id.trim().slice(0, 40)
    if (seen.has(id)) continue
    const punkte = e.punkte.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim().slice(0, 400)).slice(0, NEWS_POINTS_MAX)
    if (!punkte.length) continue
    seen.add(id)
    eintraege.push({
      id, ...(typeof e.welle === 'string' && e.welle ? { welle: e.welle.slice(0, 20) } : {}),
      datum: typeof e.datum === 'string' ? e.datum.slice(0, 32) : '', titel: e.titel.trim().slice(0, 200), punkte,
      // Welle 78: Build-Nummern, soweit bekannt
      ...Object.fromEntries(['build', 'hotfix', 'app', 'appHotfix', 'bisBuild', 'bisApp'].filter((k) => Number.isInteger(e[k]) && e[k] > 0).map((k) => [k, e[k]]))
    })
    if (eintraege.length >= NEWS_MAX) break
  }
  return eintraege.length ? { eintraege } : null
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

/** Betreffzeilen bereinigen: keine Merge-Commits, gekuerzt, ohne Doppelte, hoechstens CHANGES_MAX. */
export function cleanSubjects(lines) {
  const seen = new Set()
  const out = []
  for (const raw of lines) {
    const s = String(raw).replace(/\s+/g, ' ').trim()
    if (!s || /^Merge (branch|pull request|remote-tracking)/i.test(s) || seen.has(s)) continue
    seen.add(s)
    out.push(s.length > SUBJECT_MAX_CHARS ? `${s.slice(0, SUBJECT_MAX_CHARS - 1)}…` : s)
    if (out.length >= CHANGES_MAX) break
  }
  return out
}

/**
 * Commit-Betreffs seit dem letzten Build (prevSha..sha), eingeschraenkt auf Pfade (include) bzw. ohne Pfade (exclude).
 * Ist der Vorgaenger unbekannt oder nicht in der Historie (z. B. nach force-push): die letzten FALLBACK_COMMITS Commits.
 */
export function commitSubjects({ prevSha, sha, include = [], exclude = [], cwd = process.cwd() }) {
  const spec = include.length ? ['--', ...include] : exclude.length ? ['--', '.', ...exclude.map((p) => `:(exclude)${p}`)] : []
  let range = ['-n', String(FALLBACK_COMMITS), sha]
  if (prevSha && prevSha !== sha) {
    try {
      git(['cat-file', '-e', `${prevSha}^{commit}`], cwd)
      git(['merge-base', '--is-ancestor', prevSha, sha], cwd)
      range = [`${prevSha}..${sha}`]
    } catch { /* Vorgaenger fehlt -> letzte Commits */ }
  } else if (prevSha === sha) {
    return []
  }
  try {
    return cleanSubjects(git(['log', '--no-merges', '--format=%s', ...range, ...spec], cwd).split('\n'))
  } catch {
    return []
  }
}

export function sha256File(path) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')))
  })
}

/** Manifest zusammensetzen (rein, testbar). prev = vorheriges Manifest oder null. */
export function buildManifest({ platform, file, size, sha256, build, hotfix = 0, sha, changes, prev, news = null, installer = null, huelle = '', date = new Date().toISOString() }) {
  const nr = (a) => ({ build: a.build, ...(a.hotfix ? { hotfix: a.hotfix } : {}) }) // ohne Hotfix fehlt das Feld, wie in allen frueheren Manifesten
  const entry = { ...nr({ build, hotfix }), sha, date, changes }
  const older = prev ? (Array.isArray(prev.history) && prev.history.length ? prev.history : [{ ...nr(prev), sha: prev.sha, date: prev.date ?? '', changes: Array.isArray(prev.changes) ? prev.changes : [] }]) : []
  const history = [entry, ...older.filter((h) => h && Number.isInteger(h.build) && vergleiche(h, entry) < 0)]
    .map((h) => ({ ...nr(h), sha: String(h.sha), date: String(h.date ?? ''), changes: cleanSubjects(Array.isArray(h.changes) ? h.changes : []) }))
    .slice(0, HISTORY_MAX)
  return { schemaVersion: 1, platform, ...nr({ build, hotfix }), sha, date, file, size, sha256, changes, history, ...(installer ? { installer } : {}), ...(huelle ? { huelle } : {}), ...(news ? { neuigkeiten: news } : {}) }
}

export async function main(argv) {
  const a = parseArgs(argv)
  const prev = readPrev(a.prev)
  const changes = commitSubjects({ prevSha: prev?.sha, sha: a.sha, include: a.include, exclude: a.exclude, cwd: a.cwd })
  const installer = a.installer && existsSync(a.installer) ? { file: basename(a.installer), size: statSync(a.installer).size, sha256: await sha256File(a.installer) } : null
  const manifest = buildManifest({
    installer,
    platform: a.platform, file: basename(a.file), size: statSync(a.file).size, sha256: await sha256File(a.file),
    build: a.build, hotfix: a.hotfix, huelle: a.huelle, sha: a.sha, changes, prev, news: readNews(a.neuigkeiten)
  })
  writeFileSync(a.out, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`manifest.json: ${a.platform} ${name(a)} (${a.sha.slice(0, 7)}), ${manifest.size} Bytes${installer ? `, Setup ${installer.size} Bytes` : ''}, ${changes.length} Änderungen${prev ? ` seit ${name(prev)}` : ''}${manifest.neuigkeiten ? `, Neuigkeiten bis ${manifest.neuigkeiten.eintraege[0].id}` : ''}`)
  return manifest
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`release-manifest: ${e.message}`); process.exit(1) })
}
