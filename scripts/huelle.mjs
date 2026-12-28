// Kennung der Huelle: eine kurze Pruefsumme ueber alles, was an Forge NICHT in resources/app.asar steckt (Electron, Installer, Symbole,
// Angaben in der Forge.exe). Ein kleiner Patch tauscht nur die app.asar. Er passt darum nur auf ein Forge mit genau derselben Huelle.
//   node scripts/huelle.mjs        gibt die Kennung dieses Ordners aus
// Eingebaut wird sie von electron.vite.config.ts (__FORGE_HUELLE__), ins manifest.json kommt sie ueber release-manifest.mjs --huelle.
// Unter Windows und Linux gleich: Zeilenenden werden angeglichen, die Reihenfolge ist fest.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Diese Angaben aus package.json landen in der Forge.exe, im Installer oder bestimmen den Installationsordner. */
const PAKET_FELDER = ['name', 'productName', 'version', 'description', 'author', 'homepage', 'desktopName']
/** Womit die Huelle gebaut wird; es zaehlt die Fassung, die package-lock.json festschreibt. */
const WERKZEUGE = ['electron', 'electron-builder', 'app-builder-lib']
/** Die Nummern zaehlt jeder Hotfix hoch, sie stecken nicht in der Huelle. */
const OHNE = ['build/ausgabe.json']

/** Quelle: ein Ordner auf der Platte ... */
export const ausOrdner = (dir) => ({
  liste: () => readdirSync(join(dir, 'build'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).replace(/\\/g, '/')),
  lies: (p) => readFileSync(join(dir, p))
})
/** ... oder der Stand eines Commits. */
export const ausGit = (commit, cwd) => ({
  liste: () => execFileSync('git', ['ls-tree', '-r', '--name-only', commit, 'build/'], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean),
  lies: (p) => execFileSync('git', ['show', `${commit}:${p}`], { cwd, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
})

/** Textdateien mit einheitlichen Zeilenenden (Git legt sie unter Windows mit \r\n ab); Bilder enthalten Nullbytes und bleiben, wie sie sind. */
const gleich = (b) => (b.includes(0) ? b : Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n')))

export function huelleKennung(quelle) {
  const paket = JSON.parse(String(quelle.lies('package.json')))
  const sperre = JSON.parse(String(quelle.lies('package-lock.json'))).packages ?? {}
  const h = createHash('sha256')
  const rein = (name, wert) => { h.update(`${name}\0${wert.length}\0`); h.update(wert) }
  for (const f of PAKET_FELDER) rein(f, Buffer.from(String(paket[f] ?? '')))
  for (const w of WERKZEUGE) {
    const version = sperre[`node_modules/${w}`]?.version
    if (!version) throw new Error(`package-lock.json nennt keine Fassung von ${w}`)
    rein(w, Buffer.from(version))
  }
  // Ein geaenderter Kommentar in der Bauanleitung aendert nichts am Ergebnis
  rein('electron-builder.yml', Buffer.from(gleich(quelle.lies('electron-builder.yml')).toString('utf8').split('\n').filter((z) => !/^\s*(#|$)/.test(z)).join('\n')))
  for (const p of quelle.liste().filter((x) => !OHNE.includes(x)).sort()) rein(p, gleich(quelle.lies(p)))
  return h.digest('hex').slice(0, 16)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(huelleKennung(ausOrdner(process.cwd())))
