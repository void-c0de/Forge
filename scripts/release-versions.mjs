// Welle 36: versions.json fuer die Versionswahl (Zurueckgehen auf einen aelteren Build) erzeugen und alte Build-Releases ausduennen.
// Jeder Bau legt neben dem wandernden Release (forge-windows / forge-linux / forge-remote) ein unveraenderliches Release
// "<tag>-b<build>" an (z. B. forge-linux-b57) mit derselben Datei und ihrer manifest.json. Dieses Skript
//   - liest die neue manifest.json, die versions.json des vorigen Baus und die Liste aller Release-Tags (gh api),
//   (Hotfixe: Unter Windows liegt immer nur der neueste in forge-windows-patch, scripts/patch.mjs. Eine neue Handy-App mit Hotfix ersetzt das
//   Release ihres Builds, damit die zwei aelteren Builds erhalten bleiben.)
//   - behaelt die neuesten --keep Builds (Standard 3 = aktueller und zwei aeltere; der aktuelle Build immer),
//   - schreibt versions.json (neueste zuerst: Build, Commit, Datum, Datei, Groesse, sha256, Ueberschrift der Neuigkeit) und
//   - schreibt die Tags der zu loeschenden aelteren Build-Releases zeilenweise nach --prune-out.
// Aufruf (linux.yml, windows.yml, android.yml):
//   node scripts/release-versions.mjs --moving forge-linux --manifest manifest.json --prev prev-versions.json \
//        --tags release-tags.txt --keep 3 --out versions.json --prune-out prune-tags.txt
// Der Client (src/main/updater.ts) liest versions.json mit einer Abfrage und laedt die gewaehlte Datei aus "<tag>-b<build>".
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const MOVING_TAGS = { windows: 'forge-windows', linux: 'forge-linux', android: 'forge-remote' }
export const KEEP_DEFAULT = 3
export const KEEP_MAX = 100
export const ENTRY_CHANGES_MAX = 5

/** Tag des unveraenderlichen Releases eines Builds. */
export function versionTag(moving, build) {
  return `${moving}-b${build}`
}

/** Build-Nummer aus einem Tag "<moving>-b<zahl>", sonst null (z. B. forge-linux selbst oder fremde Tags). */
export function parseBuildTag(moving, tag) {
  const t = String(tag ?? '').trim()
  const prefix = `${moving}-b`
  if (!t.startsWith(prefix)) return null
  const rest = t.slice(prefix.length)
  if (!/^[1-9]\d{0,9}$/.test(rest)) return null
  return Number(rest)
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')

/** Eintrag der versions.json aus einer manifest.json (scripts/release-manifest.mjs). */
export function entryFromManifest(m) {
  const news = Array.isArray(m?.neuigkeiten?.eintraege) ? m.neuigkeiten.eintraege[0] : null
  const changes = (Array.isArray(m.changes) ? m.changes : []).filter((c) => typeof c === 'string' && c.trim()).map((c) => c.slice(0, 400)).slice(0, ENTRY_CHANGES_MAX)
  const title = news && typeof news.titel === 'string' && news.titel.trim() ? news.titel.trim() : (changes[0] ?? '')
  return {
    build: m.build, ...(m.hotfix ? { hotfix: m.hotfix } : {}), sha: str(m.sha, 64), date: str(m.date, 64), file: str(m.file, 200), size: Number.isInteger(m.size) ? m.size : 0,
    sha256: str(m.sha256, 64), title: title.slice(0, 300), ...(news && typeof news.id === 'string' ? { newsId: news.id.slice(0, 80) } : {}), changes
  }
}

/** Vorige versions.json lesen (fehlt/kaputt/andere Plattform = []): nur gueltige Eintraege. */
export function readPrevIndex(path, platform) {
  if (!path || !existsSync(path)) return []
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    if (!raw || raw.platform !== platform || !Array.isArray(raw.builds)) return []
    return raw.builds.filter((b) => b && typeof b === 'object' && Number.isInteger(b.build) && b.build > 0)
  } catch {
    return []
  }
}

/** Tag-Liste lesen (eine Zeile je Tag; fehlt = null = unbekannt). */
export function readTags(path) {
  if (!path || !existsSync(path)) return null
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.length ? lines : null
}

/**
 * Rein, testbar: welche Builds bleiben, was kommt in versions.json, welche Build-Releases werden geloescht.
 * tags = alle Release-Tags des Repos (null = unbekannt -> dann gelten die Builds der vorigen versions.json als vorhanden).
 * Der aktuelle Build bleibt immer; geloescht werden nur Tags der Form "<moving>-b<zahl>".
 */
export function planVersions({ moving, manifest, prevBuilds = [], tags = null, keep = KEEP_DEFAULT }) {
  const k = Math.max(1, Math.min(KEEP_MAX, Number.isInteger(keep) ? keep : KEEP_DEFAULT))
  const cur = manifest.build
  const existing = new Map() // build -> tag
  if (tags) {
    for (const t of tags) {
      const b = parseBuildTag(moving, t)
      if (b !== null) existing.set(b, t)
    }
  } else {
    for (const p of prevBuilds) existing.set(p.build, versionTag(moving, p.build))
  }
  existing.set(cur, versionTag(moving, cur))
  const sorted = [...existing.keys()].sort((a, b) => b - a)
  const kept = sorted.filter((b) => b === cur || sorted.indexOf(b) < k)
  // Der aktuelle Build zaehlt immer mit - liegt er ausnahmsweise nicht unter den neuesten (Neu-Lauf eines alten Baus), faellt
  // dafuer der aelteste der uebrigen weg
  while (kept.length > k) {
    const drop = kept.filter((b) => b !== cur).pop()
    kept.splice(kept.indexOf(drop), 1)
  }
  const keptSet = new Set(kept)
  const prune = sorted.filter((b) => !keptSet.has(b)).map((b) => existing.get(b))
  const byBuild = new Map()
  for (const p of prevBuilds) if (keptSet.has(p.build) && !byBuild.has(p.build)) byBuild.set(p.build, p)
  byBuild.set(cur, entryFromManifest(manifest))
  const builds = kept.map((b) => byBuild.get(b) ?? { build: b, sha: '', date: '', file: '', size: 0, sha256: '', title: '', changes: [] })
  return {
    index: { schemaVersion: 1, platform: manifest.platform, keep: k, updated: str(manifest.date, 64), builds },
    prune
  }
}

export function parseArgs(argv) {
  const out = { moving: '', manifest: 'manifest.json', prev: '', tags: '', keep: KEEP_DEFAULT, out: 'versions.json', pruneOut: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const v = argv[i + 1]
    if (a === '--moving') { out.moving = String(v); i++ }
    else if (a === '--manifest') { out.manifest = String(v); i++ }
    else if (a === '--prev') { out.prev = String(v); i++ }
    else if (a === '--tags') { out.tags = String(v); i++ }
    else if (a === '--keep') { out.keep = Number(v); i++ }
    else if (a === '--out') { out.out = String(v); i++ }
    else if (a === '--prune-out') { out.pruneOut = String(v); i++ }
  }
  if (!Object.values(MOVING_TAGS).includes(out.moving)) throw new Error(`--moving muss ${Object.values(MOVING_TAGS).join('|')} sein`)
  if (!Number.isInteger(out.keep) || out.keep < 1) throw new Error('--keep muss eine positive Zahl sein')
  return out
}

export function main(argv) {
  const a = parseArgs(argv)
  const manifest = JSON.parse(readFileSync(a.manifest, 'utf8'))
  if (!Number.isInteger(manifest?.build) || manifest.build <= 0 || MOVING_TAGS[manifest.platform] !== a.moving) {
    throw new Error(`manifest.json passt nicht zu ${a.moving} (Plattform ${manifest?.platform}, Build ${manifest?.build})`)
  }
  const plan = planVersions({ moving: a.moving, manifest, prevBuilds: readPrevIndex(a.prev, manifest.platform), tags: readTags(a.tags), keep: a.keep })
  writeFileSync(a.out, JSON.stringify(plan.index, null, 2) + '\n')
  if (a.pruneOut) writeFileSync(a.pruneOut, plan.prune.map((t) => `${t}\n`).join(''))
  console.log(`versions.json: ${a.moving}, ${plan.index.builds.length} Builds (${plan.index.builds.map((b) => b.build).join(', ')}), zu loeschen: ${plan.prune.length ? plan.prune.join(', ') : 'keine'}`)
  return plan
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)) } catch (e) { console.error(`release-versions: ${e.message}`); process.exit(1) }
}
