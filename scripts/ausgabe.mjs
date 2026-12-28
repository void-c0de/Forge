// Die Nummern von Forge: „Build 115“, danach „Build 115 - Hotfix 1“, „Build 115 - Hotfix 2“ ... Sie stehen in build/ausgabe.json, je eine
// fuer Windows, Linux und die Handy-App. Vor jedem Herausgeben zaehlt man genau EINMAL hoch und legt die Datei mit in den Commit:
//   node scripts/ausgabe.mjs hotfix          kleiner Patch: nur hotfix + 1 (Windows bekommt rund 1,5 MB statt 94 MB)
//   node scripts/ausgabe.mjs gross           grosses Update: build + 1, hotfix 0 (alles wird voll gebaut)
//   ... hotfix app | gross app | gross alle  dasselbe fuer die Handy-App bzw. fuer alle drei (ohne Angabe: Windows und Linux)
//   node scripts/ausgabe.mjs                 zeigt den Stand
// In den GitHub-Actions:
//   node scripts/ausgabe.mjs env windows >> "$GITHUB_ENV"      FORGE_BUILD, FORGE_HOTFIX, FORGE_NAME
//   node scripts/ausgabe.mjs pruefen windows [--patch]         Darf dieser Stand herausgegeben werden? Schreibt weiter=ja|nein nach
//     $GITHUB_OUTPUT. Nein bei einer Nummer, die es schon gibt (jemand hat das Hochzaehlen vergessen) oder die aelter ist; derselbe
//     Commit noch einmal ersetzt sich selbst. --patch: der schnelle Job fuer Hotfixe, prueft auch, ob die Huelle noch passt.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ausGit, ausOrdner, huelleKennung } from './huelle.mjs'

export const DATEI = 'build/ausgabe.json'
export const PLATTFORMEN = ['windows', 'linux', 'app']
const GRUPPEN = { pc: ['windows', 'linux'], alle: PLATTFORMEN }
export const TAGS = { windows: 'forge-windows', linux: 'forge-linux', app: 'forge-remote' }
export const PATCH_TAG = 'forge-windows-patch'
/** Wie HOTFIX_MAX in src/core/ausgabe.ts: Am Handy bleiben dafuer zwei Stellen im versionCode. */
export const HOTFIX_MAX = 99
/** Was davon in Forge landet: Hat sich hier nichts geaendert, muss auch niemand hochzaehlen. */
const PROGRAMM = ['src', 'docs/llm', 'NEUIGKEITEN.json', 'package.json', 'package-lock.json', 'electron-builder.yml', 'electron.vite.config.ts', 'build', `:(exclude)${DATEI}`]

const zahl = (v, ab) => Number.isInteger(v) && v >= ab
export function lesen(text) {
  const j = JSON.parse(text)
  for (const p of PLATTFORMEN) {
    if (!zahl(j?.[p]?.build, 1) || !zahl(j[p].hotfix, 0) || j[p].hotfix > HOTFIX_MAX) throw new Error(`${DATEI}: „${p}“ braucht build (ab 1) und hotfix (0 bis ${HOTFIX_MAX})`)
  }
  return j
}
const schreiben = (a) => `{\n${PLATTFORMEN.map((p) => `  "${p}": { "build": ${a[p].build}, "hotfix": ${a[p].hotfix} }`).join(',\n')}\n}\n`

/** „Build 115 - Hotfix 1“ (gleich wie ausgabeText in src/core/ausgabe.ts, ein Test vergleicht beide). */
export const name = (a) => `Build ${a.build}${a.hotfix ? ` - Hotfix ${a.hotfix}` : ''}`
/** groesser 0: a ist neuer (gleich wie vergleicheAusgabe in src/core/ausgabe.ts). */
export const vergleiche = (a, b) => a.build - b.build || (a.hotfix ?? 0) - (b.hotfix ?? 0)

export function hochzaehlen(a, wie, wer) {
  const neu = structuredClone(a)
  for (const p of wer) {
    if (wie === 'gross') neu[p] = { build: a[p].build + 1, hotfix: 0 }
    else if (a[p].hotfix >= HOTFIX_MAX) throw new Error(`Mehr als ${HOTFIX_MAX} Hotfixe je Build gehen nicht: jetzt ein großes Update (node scripts/ausgabe.mjs gross)`)
    else neu[p] = { build: a[p].build, hotfix: a[p].hotfix + 1 }
  }
  return neu
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

/** Der letzte Commit, bevor der erste Hotfix auf diesen Build kam (noch keiner: HEAD). null = Build steht nicht in der Geschichte. */
export function letzterGrosser(plattform, build, cwd) {
  let c = 'HEAD'
  try {
    for (const x of git(['log', '--first-parent', '--format=%H', '--', DATEI], cwd).split('\n').filter(Boolean)) {
      const a = lesen(git(['show', `${x}:${DATEI}`], cwd))[plattform]
      if (a.build !== build) return null
      if (a.hotfix === 0) return git(['rev-parse', c], cwd).trim()
      c = `${x}^`
    }
  } catch { /* kein Git, oder die Geschichte reicht nicht so weit */ }
  return null
}

/** Darf dieser Stand heraus? da = was schon veroeffentlicht ist (null = nichts). */
export function entscheide(eigene, sha, da) {
  const v = da ? vergleiche(eigene, da) : 1
  if (v > 0) return 'neu'
  if (v < 0) return 'aelter'
  return String(da.sha).toLowerCase() === String(sha).toLowerCase() ? 'nochmal' : 'gleiche-nummer'
}

/** Was schon veroeffentlicht ist, ueber die GitHub-API. hole = fetch (Tests setzen ihn). */
export function github({ repo, token, api = 'https://api.github.com', hole = fetch }) {
  const get = async (url, accept) => {
    const r = await hole(url, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Forge-Actions' } })
    if (r.status === 404) return null
    // Unklar ist nicht dasselbe wie „gibt es nicht“: lieber abbrechen, als einen neueren Stand zu ueberschreiben
    if (!r.ok) throw new Error(`GitHub antwortet mit ${r.status} auf ${url}`)
    return r
  }
  const release = async (tag) => (await get(`${api}/repos/${repo}/releases/tags/${tag}`, 'application/vnd.github+json'))?.json() ?? null
  const manifest = async (tag) => {
    const url = (await release(tag))?.assets?.find((x) => x.name === 'manifest.json')?.url
    return url ? (await get(url, 'application/octet-stream'))?.json() ?? null : null
  }
  const patch = async () => patchAusText((await release(PATCH_TAG))?.body ?? '')
  return { release, manifest, patch }
}

/** Die Angaben zum Patch stehen als eine Zeile JSON im Text des Releases (scripts/patch.mjs schreibt sie, src/main/updater.ts liest sie). */
export function patchAusText(text) {
  try { return JSON.parse(/```json\r?\n([^\r\n]+)\r?\n```/.exec(text)?.[1] ?? 'null') } catch { return null }
}

const GROSS = 'Dieser Stand braucht ein großes Update (node scripts/ausgabe.mjs gross).'

/** Ergebnis: { weiter, satz, art: 'notice' | 'error' }. error = der Lauf wird rot. */
export async function pruefen({ plattform, patch = false, sha, gh, cwd = process.cwd() }) {
  const eigene = lesen(readFileSync(join(cwd, DATEI), 'utf8'))[plattform]
  const nein = (satz, art = 'notice') => ({ weiter: false, satz, art })
  if (plattform !== 'app' && !patch && eigene.hotfix) return nein(plattform === 'windows' ? `${name(eigene)} ist ein kleiner Patch: Den baut der schnelle Job, die volle Fassung nicht.` : `${name(eigene)} ist ein kleiner Patch: Linux bekommt die Änderungen mit dem nächsten großen Update.`)
  if (patch && !eigene.hotfix) return nein(`${name(eigene)} ist ein großes Update: Der schnelle Job hat hier nichts zu tun.`)

  const voll = await gh.manifest(TAGS[plattform])
  const klein = patch ? await gh.patch() : null
  const da = klein && (!voll || vergleiche(klein, voll) > 0) ? klein : voll
  const e = entscheide(eigene, sha, da)
  if (e === 'aelter') return nein(`Nichts veröffentlicht: Es gibt schon ${name(da)}, dieser Lauf ist mit ${name(eigene)} älter.`)
  if (e === 'gleiche-nummer') {
    let anders = true
    try { anders = !!git(['diff', '--no-renames', '--name-only', da.sha, sha, '--', ...PROGRAMM], cwd).trim() } catch { /* Commit unbekannt: lieber melden */ }
    // Die App baut bei jeder Aenderung an geteiltem Code an, auch wenn es am Handy nichts Neues gibt: nur sagen, nicht rot werden
    if (plattform === 'app') return nein(`Keine neue App: ${name(da)} gibt es schon. Soll die Änderung aufs Handy, fehlt das Hochzählen (node scripts/ausgabe.mjs hotfix app).`)
    if (!anders) return nein(`Nichts veröffentlicht: Am Programm hat sich seit ${name(da)} nichts geändert.`)
    return nein(`Nichts veröffentlicht: ${name(da)} gibt es schon, und am Programm hat sich etwas geändert. Jemand hat das Hochzählen vergessen (node scripts/ausgabe.mjs hotfix oder gross).`, 'error')
  }

  let hinweis = ''
  if (patch) {
    // Massgeblich ist der veroeffentlichte Bau. Laeuft er noch, zaehlt der Stand, aus dem er gerade entsteht.
    const m = await gh.manifest(`${TAGS.windows}-b${eigene.build}`)
    const c = m ? null : letzterGrosser('windows', eigene.build, cwd)
    if (!m) hinweis = ` Build ${eigene.build} selbst ist noch nicht veröffentlicht: Bricht sein Bau ab, bekommt niemand diesen Hotfix. Dann den Lauf wiederholen oder ein großes Update herausgeben.`
    if (!m && !c) return nein(`Build ${eigene.build} gibt es noch nicht, darauf kann kein Hotfix kommen. ${GROSS}`, 'error')
    if (m && !m.huelle) return nein(`Build ${eigene.build} kennt noch keine kleinen Patches. ${GROSS}`, 'error')
    if ((m ? m.huelle : huelleKennung(ausGit(c, cwd))) !== huelleKennung(ausOrdner(cwd))) return nein(`Seit Build ${eigene.build} hat sich etwas außerhalb des Programms geändert (Electron, Installer, Symbole oder Bauanleitung). ${GROSS}`, 'error')
  }
  return { weiter: true, satz: `${name(eigene)} wird gebaut${e === 'nochmal' ? ' und ersetzt denselben Stand' : da ? `, veröffentlicht ist ${name(da)}` : ''}.${hinweis}`, art: 'notice' }
}

async function main([befehl = 'zeigen', ...rest]) {
  const cwd = process.cwd()
  const a = lesen(readFileSync(join(cwd, DATEI), 'utf8'))
  if (befehl === 'env' || befehl === 'pruefen') {
    const p = rest[0]
    if (!PLATTFORMEN.includes(p)) throw new Error(`${befehl} braucht ${PLATTFORMEN.join(', ')}`)
    if (befehl === 'env') return void console.log(`FORGE_BUILD=${a[p].build}\nFORGE_HOTFIX=${a[p].hotfix}\nFORGE_NAME=${name(a[p])}`)
    const env = process.env
    const r = await pruefen({ plattform: p, patch: rest.includes('--patch'), sha: env.GITHUB_SHA ?? '', gh: github({ repo: env.GITHUB_REPOSITORY ?? '', token: env.GH_TOKEN ?? '', api: env.GITHUB_API_URL || undefined }), cwd })
    console.log(`::${r.art} title=${name(a[p])}::${r.satz}`)
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `weiter=${r.weiter ? 'ja' : 'nein'}\n`)
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${r.satz}\n`)
    if (r.art === 'error') process.exitCode = 1
    return
  }
  if (befehl === 'hotfix' || befehl === 'gross') {
    const wer = [...new Set((rest.length ? rest : ['pc']).flatMap((x) => GRUPPEN[x] ?? [x]))]
    const falsch = wer.find((x) => !PLATTFORMEN.includes(x))
    if (falsch) throw new Error(`„${falsch}“ gibt es nicht: ${[...PLATTFORMEN, ...Object.keys(GRUPPEN)].join(', ')}`)
    if (befehl === 'hotfix' && wer.includes('windows')) {
      const c = letzterGrosser('windows', a.windows.build, cwd)
      if (c && huelleKennung(ausGit(c, cwd)) !== huelleKennung(ausOrdner(cwd))) throw new Error(`Seit Build ${a.windows.build} hat sich etwas außerhalb des Programms geändert (Electron, Installer, Symbole oder Bauanleitung). ${GROSS}`)
    }
    writeFileSync(join(cwd, DATEI), schreiben(hochzaehlen(a, befehl, wer)))
  } else if (befehl !== 'zeigen') throw new Error(`„${befehl}“ gibt es nicht: hotfix, gross, zeigen, env, pruefen`)
  const jetzt = lesen(readFileSync(join(cwd, DATEI), 'utf8'))
  for (const p of PLATTFORMEN) console.log(`${p.padEnd(8)} ${name(jetzt[p])}${vergleiche(jetzt[p], a[p]) ? `   (vorher ${name(a[p])})` : ''}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message}` : e.message); process.exit(1) })
}
