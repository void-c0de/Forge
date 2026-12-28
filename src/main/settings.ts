// Einstellungen: <Datenordner>\settings.json (zod-validiert, atomar geschrieben).
// Datenordner = %APPDATA%\Forge (Windows) bzw. ~/.config/Forge (Linux) - oder ein gemeinsamer Ordner fuer Windows UND Linux
// (Dual-Boot), wenn der Zeiger <Standardordner>/datadir.json gesetzt ist (siehe datadir.ts). Ohne Zeiger exakt wie bisher.
import { app, powerMonitor } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { join } from 'node:path'
import { SettingsSchema, DEFAULT_SETTINGS, migrateSettings, type PathMapRule, type Settings } from '../core/types'
import { delocalizeSettings, localizeSettings } from '../core/paths/map'
import {
  acquireLock, clearPending, isWritable, makeLockInfo, markPending, readPending, readPointerInfo, readRoots, releaseLock, rememberRoot,
  resolveDataDir, rootsRule, setPathRulesProvider, writePointer, type LockResult, type PointerAnchor, type ResolvedDataDir
} from './datadir'
import { relocateByAnchor } from './windata'
import { addRulesToSettings, mergeLocalInto, mergeSummary } from './datamerge'
import { normPosix } from '../core/paths/map'
import { GEDULD_MS, Gesperrt, legBeiseite, liesText, merkeHinweis, ohneFalsches } from './sichere-datei'

// ---- Datenordner (einmal je Programmstart bestimmt; ein Wechsel wirkt nach Neustart) ----
let resolved: ResolvedDataDir | null = null
let lock: LockResult | null = null
let autoRules: PathMapRule[] = []
let anchorNow: (PointerAnchor & { letter: string }) | null = null
let startNote = ''
const me = makeLockInfo(typeof __FORGE_VERSION__ === 'string' ? __FORGE_VERSION__ : undefined)

/** Standardordner dieses Systems (hier liegt auch der Zeiger datadir.json). */
export function defaultDataDir(): string {
  const d = join(app.getPath('appData'), 'Forge')
  mkdirSync(d, { recursive: true })
  return d
}

export function dataDir(): string {
  if (!resolved) {
    const base = defaultDataDir()
    // Linux (Dual-Boot): Datenordner auf der Windows-Partition wiederfinden (Partition per UUID, ggf. ohne Passwortabfrage
    // einbinden) und Nur-Lesen erkennen (Windows-Schnellstart/Ruhezustand). Windows: exakt wie bisher.
    const linux = process.platform !== 'win32'
    resolved = resolveDataDir(base, linux ? { checkWritable: isWritable, relocate: (info) => relocateByAnchor(info) } : {})
    if (resolved.error) console.log(`[daten] ${resolved.error}`)
    mkdirSync(resolved.dir, { recursive: true })
    const shared = resolved.readOnlyDir ?? (resolved.pointer && resolved.pointerOk ? resolved.dir : null)
    anchorNow = linux && shared ? currentAnchor(base, shared) : null
    if (resolved.relocated && anchorNow) {
      // Partition ist jetzt woanders eingebunden (z. B. /mnt/windows nach „immer einbinden“): Zeiger und Zuordnung nachziehen
      startNote = `Gemeinsamer Datenordner an neuer Stelle gefunden: ${resolved.relocated.to}`
      console.log(`[daten] ${startNote}`)
      try {
        writePointer(base, shared!, anchorNow)
        if (!resolved.readOnlyDir) addRulesToSettings(shared!, [anchorRule(anchorNow)])
      } catch (e) {
        console.log(`[daten] Zeiger nicht aktualisiert: ${(e as Error).message}`)
      }
    }
    try {
      const rule = rootsRule(rememberRoot(resolved.dir))
      autoRules = rule ? [rule] : []
    } catch {
      const rule = rootsRule(readRoots(resolved.dir))
      autoRules = rule ? [rule] : []
    }
    if (anchorNow) autoRules = [anchorRule(anchorNow), ...autoRules]
    lock = acquireLock(resolved.dir, me)
    if (lock.state !== 'frei' && lock.state !== 'eigen') console.log(`[daten] Sperre: ${lock.message}`)
    if (lock.state !== 'besetzt' && lock.state !== 'fehler') registerLockRelease(resolved.dir)
    if (resolved.readOnlyDir) {
      // Aenderungen landen jetzt im Standardordner und werden spaeter nachgetragen (auch die neue Zuordnung nach Umzug)
      markPending(base, resolved.readOnlyDir, Date.now(), resolved.relocated && anchorNow ? [anchorRule(anchorNow)] : [])
    } else if (linux && shared && lock.state !== 'besetzt' && lock.state !== 'fehler') {
      catchUp(base, shared)
    }
  }
  mkdirSync(resolved.dir, { recursive: true })
  return resolved.dir
}

/** Anker des Zeigers mit dem aktuellen Einhaengepunkt (Datenordner minus Pfad in der Partition). */
function currentAnchor(base: string, shared: string): (PointerAnchor & { letter: string }) | null {
  const a = readPointerInfo(base)?.anchor
  if (!a) return null
  const rel = '/' + a.rel.split('/').filter(Boolean).join('/')
  const d = normPosix(shared)
  const mount = d.toLowerCase().endsWith(rel.toLowerCase()) ? normPosix(d.slice(0, d.length - rel.length) || '/') : a.mount
  return { ...a, mount, letter: a.letter ?? 'C:' }
}

const anchorRule = (a: { letter: string; mount: string }): PathMapRule => ({ windows: `${a.letter}\\`, linux: a.mount })

/** Nach einem Nur-Lesen-Betrieb (oder einer Einrichtung bei gesperrter Partition) die Linux-Aenderungen nachtragen. */
function catchUp(base: string, shared: string): void {
  const p = readPending(base)
  if (!p) return
  if (!sameTarget(p.target, shared)) {
    clearPending(base)
    return
  }
  try {
    const r = mergeLocalInto(base, shared, { ...(p.since > 0 ? { since: p.since } : { backupLocal: true }), rules: p.rules ?? [] })
    clearPending(base)
    // Nichts nachzutragen (z. B. nach „gemeinsam nutzen“ bis zum Neustart nichts Neues entstanden): keine Meldung
    if (!r.memoryAdded && !r.memoryUpdated && !r.copied && !r.projectsAdded && !r.learnedAdded && !r.settingsUpdated) return
    startNote = `Linux-Änderungen, die noch nicht im gemeinsamen Datenordner waren, wurden nachgetragen: ${mergeSummary(r)}`
    console.log(`[daten] ${startNote}`)
  } catch (e) {
    startNote = `Nachtragen fehlgeschlagen (${(e as Error).message}) – die Änderungen liegen weiter sicher in ${base}.`
    console.log(`[daten] ${startNote}`)
  }
}

const sameTarget = (a: string, b: string): boolean => normPosix(a) === normPosix(b)

/** Nur lesbarer gemeinsamer Datenordner (Windows-Partition gesperrt) oder null. */
export function readOnlyDataDir(): string | null {
  dataDir()
  return resolved?.readOnlyDir ?? null
}

let releaseRegistered = false
function registerLockRelease(dir: string): void {
  if (releaseRegistered) return
  releaseRegistered = true
  const release = (): void => void releaseLock(dir, me)
  app.on('will-quit', release)
  process.on('exit', release)
  // Herunterfahren/Neustart mit offenem Forge (typisch beim Wechsel Windows -> Linux): will-quit kommt dann oft nicht mehr.
  // Windows meldet das am Fenster (session-end), Linux/macOS ueber powerMonitor (shutdown). Sonst sieht das andere System
  // beim naechsten Start eine falsche "noch gesperrt"-Warnung.
  app.on('browser-window-created', (_e, w) => w.on('session-end', release))
  void app.whenReady().then(() => powerMonitor.on('shutdown', release)).catch(() => undefined)
}

/** Zustand fuer die Oberflaeche (datadir-ipc.ts). */
export function dataDirState(): { resolved: ResolvedDataDir; lock: LockResult; me: typeof me; autoRules: PathMapRule[]; anchor: (PointerAnchor & { letter: string }) | null; note: string } {
  dataDir()
  return { resolved: resolved!, lock: lock!, me, autoRules, anchor: anchorNow, note: startNote }
}

/** Sperre bewusst uebernehmen (Knopf in den Einstellungen). */
export function forceLock(): LockResult {
  const dir = dataDir()
  lock = acquireLock(dir, me, { force: true })
  if (lock.state !== 'fehler') registerLockRelease(dir)
  return lock
}

/** JSON atomar schreiben (tmp + rename, mit Rueckfall auf Kopieren - z. B. NTFS unter Linux), UTF-8, LF. flush: siehe core/fs-atomic.ts */
export function writeJsonAtomic(path: string, data: unknown, o: { flush?: boolean } = {}): void {
  writeFileAtomicSync(path, JSON.stringify(data, null, 2), o)
}

// ---- Einstellungen ----
// rawCache = Datei-Inhalt (gemeinsam fuer alle Systeme), cache = fuer dieses System aufbereitet (Pfade abgebildet).
let rawCache: Settings | null = null
let cache: Settings | null = null
/** Die Datei ist da, war aber noch nie lesbar: Es gelten die Standardwerte, und gespeichert wird nichts, sonst waere alles weg. */
let gesperrt = false
let wiederDa: () => void = () => undefined
/** Die Einstellungen liessen sich beim Start nicht lesen und sind jetzt da: Fenster und Dienste neu einstellen (ipc.ts). */
export function onEinstellungenWiederDa(f: () => void): void { wiederDa = f }
const NEUER_VERSUCH_MS = 1000

export function loadSettings(): Settings {
  if (cache) return cache
  try { lies(GEDULD_MS) } catch (e) {
    if (!(e instanceof Gesperrt)) throw e
    console.log(`[daten] Einstellungen gerade nicht lesbar (${e.message})`)
    gesperrt = true
    rawCache = null
    cache = DEFAULT_SETTINGS
    const nochmal = setInterval(() => { if (versuche()) clearInterval(nochmal) }, NEUER_VERSUCH_MS)
    nochmal.unref?.()
  }
  return cache!
}
/** Wieder lesbar? Dann gelten ab jetzt die echten Einstellungen. */
function versuche(): boolean {
  if (!gesperrt) return true
  try { lies(0) } catch { return false }
  gesperrt = false
  wiederDa()
  return true
}
/** Fuellt rawCache und cache. Wirft Gesperrt, wenn die Datei da, aber gerade nicht lesbar ist. */
function lies(geduldMs: number): void {
  const eigene = join(dataDir(), 'settings.json')
  let p = eigene
  // Nur-Lesen-Betrieb: noch keine eigenen Einstellungen -> die des gemeinsamen Ordners lesen (gespeichert wird hier)
  const ro = resolved?.readOnlyDir
  if (!existsSync(p) && ro && existsSync(join(ro, 'settings.json'))) p = join(ro, 'settings.json')
  const text = liesText(p, geduldMs)
  let roh: unknown
  try {
    // Welle 13b: alte Standardwerte (Temperatur 0.2, 16384 Tokens, Denk-Budget 8192, Kompression 40 %) auf Server-Vorgaben umstellen
    roh = text === null ? null : migrateSettings(JSON.parse(text))
    if (text !== null && (!roh || typeof roh !== 'object' || Array.isArray(roh))) throw new Error('keine Einstellungen')
  } catch {
    if (p === eigene) merkeHinweis(`Die Datei mit deinen Einstellungen war beschädigt, darum gelten wieder die Standard-Einstellungen. Deine Chats sind davon nicht betroffen. Die alte Datei liegt hier: ${legBeiseite(p)}`)
    roh = null
  }
  if (roh === null) {
    rawCache = null
    cache = DEFAULT_SETTINGS
    return
  }
  const { wert, weg } = ohneFalsches(SettingsSchema, roh)
  if (weg.length && p === eigene) {
    const kopie = legBeiseite(p, true)
    merkeHinweis(`In deinen Einstellungen war etwas nicht lesbar. Dafür gilt wieder der Standard, alles andere ist geblieben: ${weg.join(', ')}. Die alte Datei liegt hier: ${kopie}`)
    try { writeJsonAtomic(p, wert, { flush: true }) } catch { /* beim naechsten Speichern */ }
  }
  rawCache = wert as Settings
  cache = localizeSettings(rawCache, process.platform, autoRules)
}

export function saveSettings(s: unknown): Settings {
  const current = loadSettings() // auch rawCache fuellen (Werte des anderen Systems erhalten)
  if (gesperrt) { // s beruht auf den Standardwerten: auch wenn die Datei jetzt wieder lesbar ist, darf es sie nicht ersetzen
    throw new Error(versuche() ? 'Deine Einstellungen waren kurz nicht lesbar und sind jetzt wieder da. Bitte ändere es noch einmal.' : 'Deine Einstellungen lassen sich gerade nicht lesen, weil ein anderes Programm die Datei offen hält. Bitte versuche es gleich noch einmal.')
  }
  // Aeltere Absender (z. B. Android-App) kennen den Abschnitt "data" nicht -> Pfad-Zuordnung nicht versehentlich leeren
  if (s && typeof s === 'object' && !('data' in s)) s = { ...(s as object), data: current.data }
  // Welle 15: dasselbe fuer den Abschnitt "updates" (sonst schaltete ein alter Absender die automatische Pruefung wieder ein)
  if (s && typeof s === 'object' && !('updates' in s)) s = { ...(s as object), updates: current.updates }
  const parsed = SettingsSchema.parse(s) as Settings
  const raw = delocalizeSettings(parsed, rawCache, process.platform)
  writeJsonAtomic(join(dataDir(), 'settings.json'), raw, { flush: true })
  rawCache = raw
  cache = localizeSettings(raw, process.platform, autoRules)
  return cache
}

// Pfad-Zuordnung zur Laufzeit: Regeln des Benutzers + automatische Regel fuer den Datenordner (Windows <-> Linux).
setPathRulesProvider(() => [...loadSettings().data.pathMap, ...autoRules])
