// Welle 74: Wie laeuft dieses Forge - fest installiert (Forge-Setup.exe), als einzelne Forge.exe (entpackt sich bei jedem Start) oder als
// AppImage? Und: gehoert dieser Start eigentlich einer anderen Fassung auf demselben PC (startWeiche)? Klein und ohne schwere Importe -
// start.ts fragt das, bevor das eigentliche Forge geladen wird. Kein Electron.
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, win32 } from 'node:path'
import { windowsCmdExe } from '../core/platform'

export type InstallArt = 'installiert' | 'einzeldatei' | 'appimage' | 'ordner' | 'entwicklung'
export interface InstallLage {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  packaged: boolean
  execPath?: string
  exists?(p: string): boolean
}

/** Windows-Pfade auch in Tests unter Linux richtig zerlegen. */
const w = win32
/** Der Installer legt seine Entfernen-Datei neben die Forge.exe - daran ist eine feste Installation zu erkennen. */
export const UNINSTALLER = 'Uninstall Forge.exe'

export function installArt(l: InstallLage): InstallArt {
  if (!l.packaged) return 'entwicklung'
  if (l.platform === 'win32') {
    if (l.env['PORTABLE_EXECUTABLE_FILE']) return 'einzeldatei'
    return l.execPath && (l.exists ?? existsSync)(l.execPath.replace(/[^\\/]+$/, UNINSTALLER)) ? 'installiert' : 'ordner'
  }
  return l.env['APPIMAGE'] ? 'appimage' : 'ordner'
}

/** Dorthin installiert Forge-Setup.exe beim ersten Mal (electron-builder.yml nsis: je Benutzer; Ordnername = Paketname). */
export function installZiel(env: Record<string, string | undefined>): string | null {
  const base = env['LOCALAPPDATA']
  return base ? w.join(base, 'Programs', 'forge', 'Forge.exe') : null
}

// ---- Merkdateien in <Standard-Datenordner dieses Systems> ----
/** Die feste Installation traegt sich hier ein: { exe, build, offen } - offen = Starts in Folge, bei denen kein Fenster kam. */
export const INSTALLIERT_DATEI = 'installiert.json'
/** Fruehere Version ohne Installer (gewaehlt unter „Andere Version“): liegt als einzelne Datei hier, solange sie festgehalten ist. */
export const FRUEHER_ORDNER = 'fruehere-version'
export const FRUEHER_DATEI = 'version.json'
/** Gleiche Datei wie updater-wire.ts PIN_FILE (gibt es seit Welle 36, aeltere Versionen schreiben und loeschen sie auch). */
const PIN_DATEI = 'update-pin.json'
/** Hat der Benutzer „Später“ zum festen Installieren gesagt? Dann nur noch in den Einstellungen. */
export const UMZUG_DATEI = 'umzug.json'
/** Legt das Hilfsskript an, wenn die Installation nicht geklappt hat. */
export const FEHLER_DATEI = 'update-fehler.txt'

const lies = (p: string): Record<string, unknown> | null => {
  try {
    const j = JSON.parse(readFileSync(p, 'utf8')) as unknown
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : null
  } catch { return null }
}
const exeUndBuild = (j: Record<string, unknown> | null): { exe: string; build: number; offen: number } | null =>
  j && typeof j['exe'] === 'string' && Number.isInteger(j['build']) ? { exe: j['exe'], build: j['build'] as number, offen: Number(j['offen']) || 0 } : null
/** So oft darf die Installation hintereinander ohne Fenster bleiben, bevor die einzelne Forge.exe wieder selbst laeuft (Rueckfall). */
const OFFEN_MAX = 2

export function festgehalten(dataDir: string): number {
  const j = lies(`${dataDir}/${PIN_DATEI}`)
  return j && j['platform'] === 'windows' && Number.isInteger(j['build']) ? (j['build'] as number) : 0
}

export interface WeicheLage extends InstallLage { build: number; dataDir: string }
export const eigeneLage = (appData: string, packaged: boolean): WeicheLage => ({
  platform: process.platform, env: process.env, packaged, execPath: process.execPath, build: typeof __FORGE_BUILD__ === 'number' ? __FORGE_BUILD__ : 0, dataDir: w.join(appData, 'Forge')
})
/**
 * Soll statt dieser Datei eine andere starten? null = nein, hier weiter. Nur Windows.
 * - Einzelne Forge.exe, aber Forge ist inzwischen fest installiert (gleicher Stand oder neuer): die Installation starten - alte Verknuepfungen
 *   fuehren so ans richtige Ziel. Eine NEUERE einzelne Datei und eine festgehaltene Version laufen selbst; auch, wenn die Installation
 *   zuletzt nie bis zum Fenster kam.
 * - Feste Installation, aber festgehalten ist eine fruehere Version, die es nur als einzelne Datei gibt: die starten.
 * FORGE_WEICHE=1 setzt, wer weitergeleitet hat - nie im Kreis.
 */
export function startWeiche(l: WeicheLage): string | null {
  if (l.platform !== 'win32' || !l.packaged || l.env['FORGE_WEICHE'] || l.build <= 0) return null
  const exists = l.exists ?? existsSync
  const art = installArt(l)
  const pin = festgehalten(l.dataDir)
  if (art === 'einzeldatei') {
    const da = exeUndBuild(lies(`${l.dataDir}/${INSTALLIERT_DATEI}`))
    if (!da || da.offen >= OFFEN_MAX || pin === l.build || !exists(da.exe)) return null
    const frueher = (l.env['PORTABLE_EXECUTABLE_FILE'] ?? '').replace(/\\/g, '/').toLowerCase().startsWith(`${l.dataDir}/${FRUEHER_ORDNER}/`.replace(/\\/g, '/').toLowerCase())
    return frueher || da.build >= l.build ? da.exe : null
  }
  if (art === 'installiert') {
    const alt = exeUndBuild(lies(`${l.dataDir}/${FRUEHER_ORDNER}/${FRUEHER_DATEI}`))
    return alt && pin === alt.build && exists(alt.exe) ? alt.exe : null
  }
  return null
}

/** Start der festen Installation (fenster = false) bzw. ihr Fenster steht (true): eintragen. Wirft nie. */
export function installationMerken(l: WeicheLage, fenster: boolean): void {
  if (installArt(l) !== 'installiert' || !l.execPath) return
  try {
    const p = `${l.dataDir}/${INSTALLIERT_DATEI}`
    const offen = fenster ? 0 : (exeUndBuild(lies(p))?.offen ?? 0) + 1
    mkdirSync(l.dataDir, { recursive: true })
    writeFileSync(p, JSON.stringify({ v: 1, exe: l.execPath, build: l.build, offen }))
    if (!fenster) return
    // Eine nicht mehr festgehaltene fruehere Version wegraeumen
    const ordner = `${l.dataDir}/${FRUEHER_ORDNER}`
    const frueher = exeUndBuild(lies(`${ordner}/${FRUEHER_DATEI}`))
    if (existsSync(ordner) && (!frueher || festgehalten(l.dataDir) !== frueher.build)) rmSync(ordner, { recursive: true, force: true })
  } catch { /* beim naechsten Start */ }
}

// ---- Welle 81: kleiner Patch auf Probe (updater.ts windowsPatchScript) ----
/** Das Programm von Forge steckt vollstaendig in dieser Datei neben der Forge.exe; ein kleiner Patch (Hotfix) tauscht nur sie aus. */
export const asarPfad = (exe: string): string => join(dirname(exe), 'resources', 'app.asar')
/** Vorige Fassung, solange die neue noch nicht gezeigt hat, dass sie laeuft. Liegt sie nicht mehr da, ist der Patch gelungen. */
export const asarAlt = (exe: string): string => `${asarPfad(exe)}.alt`

/** Das Hilfsskript liegt neben der app.asar, solange die Probe laeuft (raeumt sich selbst weg). */
export const patchSkript = (exe: string): string => `${asarPfad(exe)}.probe.cmd`
export interface PatchUmgebung { FORGE_UPD_SRC: string; FORGE_UPD_DST: string; FORGE_UPD_ALT: string; FORGE_UPD_ERR: string; FORGE_UPD_EXE: string; FORGE_UPD_NAME: string; FORGE_UPD_SCRIPT: string }
export const patchUmgebung = (exe: string, dataDir: string): PatchUmgebung => ({
  FORGE_UPD_SRC: `${asarPfad(exe)}.neu`, FORGE_UPD_DST: asarPfad(exe), FORGE_UPD_ALT: asarAlt(exe), FORGE_UPD_ERR: join(dataDir, FEHLER_DATEI), FORGE_UPD_EXE: exe, FORGE_UPD_NAME: basename(exe), FORGE_UPD_SCRIPT: patchSkript(exe)
})

let probeEnde: (() => void) | null = null
/**
 * start.ts, vor allem anderen: Hat das Hilfsskript diese Fassung gerade eingespielt und gestartet, beendet ein Fehler beim Start Forge. Sonst
 * zeigte Electron ein Fenster mit dem Fehler und liefe ohne Oberflaeche weiter. Das Skript sieht das Ende und holt die vorige Fassung zurueck.
 * Liegt die vorige Fassung noch da, ohne dass uns das Skript gestartet hat (PC waehrend der Probe aus, Skript beendet), gilt dasselbe:
 * wache startet es noch einmal, nur zum Aufpassen. So bleibt nie eine kaputte Fassung zurueck, die niemand mehr zuruecknimmt.
 */
export function probeBeginnen(beenden: () => void, env: Record<string, string | undefined> = process.env, exe: string = process.execPath, wache?: () => void): void {
  if (env['FORGE_UPD_PROBE'] !== '1') {
    if (!wache || !existsSync(asarAlt(exe)) || !existsSync(patchSkript(exe))) return
    wache()
  }
  delete env['FORGE_UPD_PROBE']
  const fehler = (e: unknown): void => { try { console.error(e) } catch { /* ohne Konsole */ } beenden() }
  process.on('uncaughtException', fehler)
  probeEnde = () => process.off('uncaughtException', fehler)
}
/** Hat sich gemeldet bzw. hat die laufende Fassung gesichert und raeumt sie nicht mehr weg (je Forge.exe; mehrere gibt es nur in Tests). */
const bestanden = new Set<string>(), gesichert = new Set<string>()
/** Gesperrt (Virenscanner)? Dann gleich noch einmal: Bliebe sie liegen, hielte das Hilfsskript das naechste Beenden fuer einen Fehlstart. */
function altWeg(exe: string, versuche: number): void {
  if (gesichert.has(exe)) return
  try { rmSync(asarAlt(exe), { force: true }) } catch { if (versuche > 1) setTimeout(() => altWeg(exe, versuche - 1), 1000).unref() }
}
/** Das Fenster hat sich gemeldet: Diese Fassung laeuft, die vorige kann weg. Zaehlt nur beim ersten Mal, wirft nie. */
export function probeBestanden(exe: string = process.execPath): void {
  probeEnde?.()
  probeEnde = null
  if (bestanden.has(exe)) return
  bestanden.add(exe)
  altWeg(exe, 60)
}
/** Vor dem Einspielen: die laufende Fassung (6 MB) und das Hilfsskript danebenlegen, beide wirklich auf der Platte (Stromausfall). Dieser Start
 *  raeumt sie nicht mehr weg, das entscheidet die neue. */
export function asarSichern(exe: string, skript?: string): void {
  gesichert.add(exe)
  // Electron behandelt „….asar“ in fs als Ordner. Fuer den echten Dateizugriff kurz abschalten; dazwischen laeuft nichts anderes (synchron)
  const p = process as { noAsar?: boolean }, vorher = p.noAsar
  p.noAsar = true
  try {
    copyFileSync(asarPfad(exe), asarAlt(exe))
    if (skript) writeFileSync(patchSkript(exe), skript, 'utf8')
    for (const d of [asarAlt(exe), ...(skript ? [patchSkript(exe)] : [])]) { const f = openSync(d, 'r+'); try { fsyncSync(f) } finally { closeSync(f) } }
  } finally { p.noAsar = vorher }
}
/** So lange darf ein geladenes Fenster still bleiben bzw. darf es bis zum Fenster dauern, bevor „der Benutzer hat es wieder zugemacht“ kein gutes
 *  Zeichen mehr ist. Gemessen meldet sich ein Fenster 0,04 s, nachdem die Seite steht; wer ein weisses sieht, schliesst es nach ein paar Sekunden. */
const STILL_MS = 3_000, START_MS = 60_000
/** Forge wird ordentlich beendet. geladenAm = Seite stand (0 = noch nicht): Wer ein langsames Forge gleich wieder schliesst, hat keinen kaputten
 *  Patch - nur ein Fenster, das laengst da ist und sich nie gemeldet hat, ist einer. Im Zweifel lieber die vorige Fassung: Die laeuft sicher. */
export function probeBeimBeenden(geladenAm: number, jetzt = Date.now(), exe: string = process.execPath, laeuftMs = process.uptime() * 1000): void {
  if (bestanden.has(exe)) altWeg(exe, 1)
  else if (geladenAm ? jetzt - geladenAm < STILL_MS : laeuftMs < START_MS) probeBestanden(exe)
}

/**
 * Aufruf der ersten Stufe eines Hilfsskripts (updater.ts): cmd /d /v:off /s /c ""pfad"" (mit windowsVerbatimArguments - Leerzeichen/& im Pfad
 * bleiben heil). Pruefung Welle 15 Punkt 8: cmd mit vollem Pfad (%ComSpec%, sonst System32) - Node sucht "cmd.exe" sonst im Arbeitsordner und in PATH.
 */
export function windowsReplaceCommand(script: string, env: Record<string, string | undefined> = process.env): { cmd: string; args: string[] } {
  const comspec = (env['ComSpec'] ?? env['COMSPEC'] ?? '').trim()
  // Gegenpruefung: nur ein ABSOLUTER ComSpec zaehlt (ein relativer wuerde wieder im Arbeitsordner = Ordner der exe gesucht)
  return { cmd: /^([A-Za-z]:[\\/]|[\\/]{2})/.test(comspec) ? comspec : windowsCmdExe(env), args: ['/d', '/v:off', '/s', '/c', `""${script}""`] }
}

/**
 * spawn-Optionen fuer die erste Stufe (Electron: updater-wire.ts, start.ts; Windows-Test in der Action: test/welle15-win-replace.test.ts).
 * Nicht detached: Node/libuv gibt der Kindkonsole dann CREATE_NO_WINDOW (unsichtbar, wird an Stufe 2 und deren Hilfsprogramme
 * vererbt). cwd = Ordner der Forge.exe, nicht der Temp-Ordner des portablen Entpackers (den raeumt der beim Beenden weg).
 */
export function helperSpawnOptions(env: Record<string, string>, cwd: string): { detached: false; stdio: 'ignore'; windowsHide: true; windowsVerbatimArguments: true; env: Record<string, string>; cwd: string } {
  return { detached: false, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, env, cwd }
}

/** Umgebung fuer Hilfsskript, Neustart und Weiterleitung: ohne Electron-/Entpacker-Variablen der alten Instanz. */
export function cleanChildEnv(env: Record<string, string | undefined>, extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || /^(ELECTRON_|PORTABLE_EXECUTABLE_|FORGE_UPD_|FORGE_WEICHE$)/i.test(k)) continue
    out[k] = v
  }
  return { ...out, ...extra }
}
