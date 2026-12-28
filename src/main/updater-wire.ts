// Welle 15: Verdrahtung des Updaters (updater.ts) mit Electron - Token (safeStorage), IPC, Zeitplan, Austausch/Neustart.
// Der Token liegt NICHT in settings.json (die wandert ggf. in einen gemeinsamen Datenordner und geht geschwaerzt an die App),
// sondern verschluesselt in <Standard-Datenordner dieses Systems>/update-token.json: Windows = DPAPI (Windows-Anmeldung),
// Linux = Schluesselbund (libsecret/KWallet). Ohne Schluesselbund: nur durch Dateirechte (0600) geschuetzt, mit Hinweis.
import { app, ipcMain, safeStorage } from 'electron'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { UpdateStatus } from '../core/types'
import { renameOverSync, tmpName } from '../core/fs-atomic'
import { defaultDataDir, loadSettings } from './settings'
import { anyRunLive } from './runs'
import { probeBestanden, UMZUG_DATEI } from './installation'
import { Updater, cleanChildEnv, helperSpawnOptions, platformKey, readPauseFile, readPinFile, writePauseFile, writePinFile, type UpdateToken } from './updater'
import { forgeFenster } from './forge-fenster'

const TOKEN_FILE = (): string => join(defaultDataDir(), 'update-token.json')
/** Welle 36: festgehaltene Version (gewaehlter aelterer Build) - je System neben dem Token, nicht in settings.json (die kann ein
 *  gemeinsamer Datenordner fuer Windows und Linux sein, deren Build-Nummern verschieden sind; aeltere Builds verwerfen unbekannte
 *  Felder beim Speichern). */
const PIN_FILE = (): string => join(defaultDataDir(), 'update-pin.json')
/** Suche ohne Zugang wartet (Projekt noch privat, Abfragelimit): bis wann - damit nicht jeder Start aufs Neue fragt. */
const PAUSE_FILE = (): string => join(defaultDataDir(), 'update-pause.json')
/** Welle 74: „Später“ zum festen Installieren - die Karte erscheint nicht noch einmal von selbst. */
const UMZUG_FILE = (): string => join(defaultDataDir(), UMZUG_DATEI)
/** Laengster erlaubter Token (Fine-grained Tokens sind ~93 Zeichen). */
export const TOKEN_MAX_CHARS = 400

const TokenFileSchema = z.object({ v: z.literal(1), mode: z.enum(['safeStorage', 'plain']), data: z.string().max(10_000) })

let cached: UpdateToken | null = null

/** Schluesselbund wirklich sicher? Linux "basic_text" = fester Schluessel (praktisch Klartext). */
function strongEncryption(): boolean {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false
    const backend = (safeStorage as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend?.()
    return backend !== 'basic_text'
  } catch {
    return false
  }
}

/** Nur fuer Tests: zwischengespeicherten Token vergessen. */
export function resetUpdateTokenCache(): void { cached = null }

export function readUpdateToken(): UpdateToken {
  if (cached) return cached
  const p = TOKEN_FILE()
  if (!existsSync(p)) return (cached = { value: '', encrypted: false })
  try {
    const f = TokenFileSchema.parse(JSON.parse(readFileSync(p, 'utf8')))
    const buf = Buffer.from(f.data, 'base64')
    if (f.mode === 'plain') return (cached = { value: buf.toString('utf8'), encrypted: false })
    if (!safeStorage.isEncryptionAvailable()) return (cached = { value: '', encrypted: false, unreadable: true })
    return (cached = { value: safeStorage.decryptString(buf), encrypted: strongEncryption() })
  } catch {
    // z. B. auf einem anderen System verschluesselt oder Schluesselbund gewechselt -> neu eintragen
    return (cached = { value: '', encrypted: false, unreadable: true })
  }
}

/** Token pruefen: kein Leerraum, nicht zu lang. '' = loeschen. */
export function normalizeToken(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  if (/\s/.test(t)) throw new Error('Der Token enthält Leerzeichen oder Zeilenumbrüche – bitte nur den Token einfügen (beginnt mit github_pat_).')
  if (t.length > TOKEN_MAX_CHARS) throw new Error('Der Token ist zu lang – bitte nur den Token einfügen (beginnt mit github_pat_).')
  // GitHub-Tokens bestehen nur aus Buchstaben, Ziffern und _ ; unsichtbare Zeichen aus dem Kopieren (z. B. U+200B) oder
  // Umlaute koennten nicht als HTTP-Kopf gesendet werden (sonst irrefuehrend "keine Internetverbindung")
  if (!/^[\x21-\x7e]+$/.test(t)) throw new Error('Der Token enthält unsichtbare oder ungültige Zeichen – bitte direkt aus GitHub kopieren (nur Buchstaben, Ziffern und _, beginnt mit github_pat_).')
  return t
}

export function writeUpdateToken(raw: string): UpdateToken {
  const value = normalizeToken(raw)
  const p = TOKEN_FILE()
  cached = null
  if (!value) {
    try { if (existsSync(p)) unlinkSync(p) } catch { /* egal */ }
    return readUpdateToken()
  }
  let mode: 'safeStorage' | 'plain' = 'plain'
  let data = Buffer.from(value, 'utf8').toString('base64')
  try {
    if (safeStorage.isEncryptionAvailable()) {
      data = safeStorage.encryptString(value).toString('base64')
      mode = 'safeStorage'
    }
  } catch { /* Rueckfall: nur Dateirechte */ }
  // Von Anfang an nur fuer den Benutzer lesbar (auch die tmp-Datei - sonst laege der Token ohne Schluesselbund kurz offen)
  const tmp = tmpName(p)
  try {
    writeFileSync(tmp, JSON.stringify({ v: 1, mode, data }), { encoding: 'utf8', mode: 0o600 })
    renameOverSync(tmp, p)
  } catch (e) {
    try { unlinkSync(tmp) } catch { /* nie angelegt */ }
    throw e
  }
  try { chmodSync(p, 0o600) } catch { /* Windows: Rechte des Benutzerordners */ }
  return readUpdateToken()
}

function sendStatus(s: UpdateStatus): void {
  // Nur lokale Fenster - nie an den Fernzugriff (kein emitToSinks)
  for (const w of forgeFenster()) w.webContents.send(IPC.UPDATE_STATUS_CHANGED, s)
}

export const updater = new Updater({
  current: {
    version: typeof __FORGE_VERSION__ === 'string' ? __FORGE_VERSION__ : '0.0.0',
    build: typeof __FORGE_BUILD__ === 'number' ? __FORGE_BUILD__ : 0,
    hotfix: typeof __FORGE_HOTFIX__ === 'number' ? __FORGE_HOTFIX__ : 0,
    huelle: typeof __FORGE_HUELLE__ === 'string' ? __FORGE_HUELLE__ : '',
    sha: typeof __FORGE_SHA__ === 'string' ? __FORGE_SHA__ : '',
    commit: typeof __FORGE_COMMIT__ === 'string' ? __FORGE_COMMIT__ : '',
    builtAt: typeof __FORGE_BUILT_AT__ === 'string' ? __FORGE_BUILT_AT__ : ''
  },
  platform: process.platform,
  // Test-Mocks von "electron" haben tein "app"-Export: der Zugriff auf die Bindung kann werfen -> tolerieren
  packaged: (() => { try { return app.isPackaged === true } catch { return false } })(),
  env: process.env,
  execPath: process.execPath,
  dataDir: () => defaultDataDir(),
  umzugGefragt: () => existsSync(UMZUG_FILE()),
  setUmzugGefragt: () => writeFileSync(UMZUG_FILE(), JSON.stringify({ v: 1, gefragt: true }), 'utf8'),
  token: readUpdateToken,
  autoCheck: () => loadSettings().updates?.autoCheck !== false,
  isBusy: anyRunLive,
  onStatus: sendStatus,
  tempDir: () => tmpdir(),
  // Windows: erste Stufe des Hilfsskripts mit unsichtbarer Konsole (helperSpawnOptions); erfuellt sich mit ihrem Exit-Code
  spawnHelper: (cmd, args, env, cwd) => new Promise((resolve, reject) => {
    const child = spawn(cmd, args, helperSpawnOptions(cleanChildEnv(process.env, env), cwd))
    child.once('error', reject)
    child.once('exit', (code) => resolve(code))
    child.unref()
  }),
  relaunch: (execPath) => app.relaunch({ execPath, args: process.argv.slice(1) }),
  quit: () => app.quit(),
  log: (m) => console.log(m),
  pinnedBuild: () => readPinFile(PIN_FILE(), platformKey(process.platform)),
  setPinnedBuild: (b) => writePinFile(PIN_FILE(), platformKey(process.platform), b),
  pause: () => readPauseFile(PAUSE_FILE()),
  setPause: (p) => writePauseFile(PAUSE_FILE(), p)
})

export function registerUpdaterIpc(): void {
  // Das Fenster fragt das bei jedem Start: Damit laeuft auch die Oberflaeche, ein kleiner Patch hat seine Probe bestanden
  ipcMain.handle(IPC.UPDATE_STATUS, () => { probeBestanden(); return updater.status() })
  ipcMain.handle(IPC.UPDATE_CHECK, () => updater.check())
  ipcMain.handle(IPC.UPDATE_INSTALL, (_e, o: unknown) => updater.install(z.object({ whenIdle: z.boolean().default(false), build: z.number().int().positive().optional() }).parse(o ?? {})))
  // Welle 36: Versionswahl ("Version auswählen") und "Neueste wieder zulassen" - nur lokale Fenster, nicht in ALLOWED_CALLS
  ipcMain.handle(IPC.UPDATE_VERSIONS, () => updater.listVersions())
  ipcMain.handle(IPC.UPDATE_UNPIN, () => updater.unpin())
  // Welle 74: einzelne Forge.exe fest installieren (start) bzw. „Später“ - nur lokale Fenster
  ipcMain.handle(IPC.UPDATE_UMZUG, (_e, o: unknown) => {
    const { start, whenIdle } = z.object({ start: z.boolean(), whenIdle: z.boolean().default(false) }).parse(o)
    return start ? updater.install({ whenIdle, umzug: true }) : updater.umzugSpaeter()
  })
  ipcMain.handle(IPC.UPDATE_CANCEL, () => updater.cancel())
  ipcMain.handle(IPC.UPDATE_SET_TOKEN, (_e, o: unknown) => {
    const { token } = z.object({ token: z.string().max(10_000) }).parse(o)
    writeUpdateToken(token)
    return updater.tokenChanged()
  })
}

/**
 * Welle 15 (App): gespeicherten Token an GENAU ein verbundenes Handy schicken - nur, wenn der Benutzer am PC "An Handy senden"
 * tippt (IPC update:sendToken, nur lokales Fenster, nicht in ALLOWED_CALLS). push = RemoteServer.pushToDevice (nur angemeldete
 * Verbindung, nur private Adresse). Die App speichert ihn in ihrem privaten Speicher und prueft sofort.
 */
export function sendTokenToDevice(o: unknown, push: (id: string, channel: string, payload: unknown) => { device: string }): { device: string } {
  const { clientId } = z.object({ clientId: z.string().min(1).max(100) }).parse(o ?? {})
  const tok = readUpdateToken()
  if (!tok.value) {
    throw new Error(tok.unreadable ? 'Der gespeicherte Token lässt sich auf diesem System nicht entschlüsseln – bitte oben neu eintragen.' : 'Kein Zugang für Updates eingetragen – zuerst oben speichern.')
  }
  return push(clientId, IPC.UPDATE_TOKEN_PUSH, { token: tok.value, pc: hostname() })
}

/** Nach dem Start: erste Pruefung nach 20 s, dann stündlich (Schalter an, gepackt, ohne laufenden Auftrag; Pausen s. core/update-pause.ts). */
export function startUpdater(): void {
  updater.start()
}
