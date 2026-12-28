// Welle 15: Auto-Update ueber GitHub-Releases (forge-windows / forge-linux) - ohne Electron-Import (testbar gegen Mock-GitHub).
// Ablauf: Release der eigenen Plattform per GitHub-API holen (ohne Zugang, oder mit dem Lese-Token des Benutzers, falls er einen hat),
// manifest.json laden, Build mit dem eigenen vergleichen. "Jetzt aktualisieren": Datei mit Fortschritt laden, Groesse + sha256
// pruefen, dann austauschen - Linux: AppImage atomar umbenennen und neu starten; Windows (portable Forge.exe): ein kleines
// .cmd wartet, bis Forge beendet ist, ersetzt die exe und startet sie neu. Laeuft ein Auftrag, wird erst danach getauscht.
// Welle 74: Windows kennt zwei Wege. Fest installiert (Forge-Setup.exe): das Setup desselben Builds laden, pruefen und still ausfuehren
// (windowsSetupScript). Einzelne Forge.exe: wie bisher austauschen - und einmal anbieten, sich fest zu installieren (umziehen).
// Welle 81: Kleiner Patch („Build 115 - Hotfix 1“, core/ausgabe.ts) nur fuer das fest installierte Forge unter Windows: Das Programm steckt
// vollstaendig in resources/app.asar, also wird nur diese Datei geladen (gepackt rund 1,5 statt 94 MB) und getauscht (windowsPatchScript). Eine
// weitere Anfrage: Das Release forge-windows-patch traegt alle Angaben in seinem Text. Der Patch gilt nur fuer genau diesen Build und genau diese
// Huelle (scripts/huelle.mjs); fehlt er oder ist etwas faul daran, bleibt es beim grossen Update.
// Regel 5 (CLAUDE.md): einzige Netz-Ausnahme neben dem Fernzugriff - abschaltbar, nur GitHub, ohne Angaben ueber den Benutzer.
// Mit "Automatisch suchen" aus geht von selbst keine einzige Anfrage hinaus, nur auf Klick.
// Ohne Token: antwortet GitHub mit 404 (Projekt privat), sagt Forge ruhig, dass es noch den Zugang braucht, und fragt nur noch einmal am
// Tag; beim Abfragelimit erst nach der Zeit, die GitHub nennt (core/update-pause.ts). Ein abgelehnter Token (401) faellt nur auf, wenn es
// auch ohne ihn nicht geht.
import { createHash, randomBytes } from 'node:crypto'
import { accessSync, chmodSync, constants as fsc, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { asarAlt, asarPfad, asarSichern, cleanChildEnv, FEHLER_DATEI, FRUEHER_DATEI, FRUEHER_ORDNER, helperSpawnOptions, installArt, installZiel, patchSkript, patchUmgebung, windowsReplaceCommand, type InstallArt } from './installation'
import { brotliDecompress } from 'node:zlib'
import { z } from 'zod'
import {
  UPDATE_CHECK_INTERVAL_MS, UPDATE_PATCH_TAG, UPDATE_REPO, UPDATE_TAGS, UpdateManifestSchema, UpdatePatchSchema, UpdateVersionEntrySchema, UpdateVersionIndexSchema, updateVersionTag,
  type UpdateBuildInfo, type UpdateInstaller, type UpdateManifest, type UpdateOffer, type UpdatePatch, type UpdateStatus, type UpdateVersionEntry, type UpdateVersionList
} from '../core/types'
import { ausgabeText, vergleicheAusgabe, type Ausgabe, type AusgabeOderBuild } from '../core/ausgabe'
import { NEWS, newerNews, parseNewsList, NEWS_MANIFEST_MAX } from '../core/neuigkeiten'
import { ERNEUERT_SATZ, limitEnde, limitSatz, lueckeNotiz, offenNotiz, parsePause, pauseRest, ZUGANG_PAUSE_MS, ZUGANG_SATZ, type UpdatePause } from '../core/update-pause'

export const GITHUB_API = 'https://api.github.com'
/** Erste automatische Pruefung kurz nach dem Start (der Start selbst bleibt frei). */
export const START_DELAY_MS = 20_000
/** Laeuft bei einer geplanten Pruefung ein Auftrag: so viel spaeter erneut versuchen. */
export const BUSY_RETRY_MS = 5 * 60_000
/** Warten auf das Ende des Auftrags vor dem Austausch: Abfrage-Abstand. */
export const WAIT_POLL_MS = 3_000
/** Download haengt: so lange ohne neue Daten -> Abbruch. */
export const DOWNLOAD_IDLE_MS = 60_000
/** Zeitlimit fuer die API-Anfragen (Release, manifest.json). */
export const REQUEST_TIMEOUT_MS = 30_000
/** manifest.json hoechstens so gross (Schutz vor falschen Dateien). */
const MANIFEST_MAX_BYTES = 1024 * 1024
/** Fortschritt hoechstens so oft an die Oberflaeche melden. */
const PROGRESS_EVERY_MS = 250
/** Windows: so lange auf das Ende der ersten Stufe des Hilfsskripts warten (sie startet nur die zweite Stufe und endet). */
export const HELPER_START_TIMEOUT_MS = 10_000
/** Reste abgebrochener Updates (Forge.new.exe bzw. .<AppImage>.update-*) beim Start loeschen, wenn aelter als das. */
export const LEFTOVER_MAX_AGE_MS = 10 * 60_000
/** Nur Release-Seiten auf github.com verlinken (Link in der Karte). */
const RELEASE_URL_RE = /^https:\/\/github\.com\/[^\s"'<>]+$/

export const TOKEN_INVALID_MESSAGE = 'Der Zugang für Updates ist abgelaufen oder ungültig – neuen eintragen (Einstellungen → System).'
/** GitHub zeigt das Projekt ohne Zugang (noch) nicht. */
export const ACCESS_MESSAGE = `${ZUGANG_SATZ} Eintragen: Einstellungen → System.`
export const TOKEN_UNREADABLE_MESSAGE = 'Der gespeicherte Token lässt sich auf diesem System nicht entschlüsseln – bitte neu eintragen.'
export const RUN_BUSY_MESSAGE = 'Ein Auftrag läuft gerade. Nach dem Auftrag aktualisieren?'
export const TIMEOUT_MESSAGE = 'GitHub antwortet nicht (Zeitlimit) – später erneut versuchen.'
export const DEV_HINT = 'Entwicklungsumgebung (npm run dev bzw. nicht gepackt): hier wird nichts ausgetauscht. Neuen Stand mit git pull holen und neu bauen.'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>
export type UpdatePlatformKey = UpdateStatus['platform']

export interface UpdateToken { value: string; encrypted: boolean; unreadable?: boolean }

export interface UpdaterDeps {
  current: UpdateBuildInfo
  platform: NodeJS.Platform
  /** Gepackte App (app.isPackaged); false = npm run dev / electron . -> kein Austausch. */
  packaged: boolean
  /** Umgebung (APPIMAGE, PORTABLE_EXECUTABLE_FILE). */
  env: Record<string, string | undefined>
  /** Welle 74: laufende Programmdatei (Windows: daneben liegt bei einer festen Installation das Entfernen-Programm). */
  execPath?: string
  /** Welle 74: Standard-Datenordner dieses Systems (Fehlermeldung des Hilfsskripts, fruehere Version als einzelne Datei). */
  dataDir?(): string
  /** Welle 74: „Später“ beim Angebot, sich fest zu installieren - lesen und merken. */
  umzugGefragt?(): boolean
  setUmzugGefragt?(): void
  token(): UpdateToken
  autoCheck(): boolean
  /** Laeuft (oder wartet) ein Auftrag? */
  isBusy(): boolean
  onStatus(s: UpdateStatus): void
  /** Ordner fuer das Windows-Hilfsskript (os.tmpdir()). */
  tempDir(): string
  /** Windows: erste Stufe des Hilfsskripts starten (unsichtbare Konsole, s. helperSpawnOptions); erfuellt sich mit dem
   *  Exit-Code, sobald sie beendet ist (dann laeuft die zweite Stufe, die nicht mehr zu Forge gehoert). */
  spawnHelper(cmd: string, args: string[], env: Record<string, string>, cwd: string): Promise<number | null>
  /** Linux: nach dem Beenden diese Datei neu starten (app.relaunch). */
  relaunch(execPath: string): void
  quit(): void
  fetch?: FetchLike
  apiBase?: string
  repo?: string
  pid?: number
  log?(m: string): void
  now?(): number
  /** Abfrage-Abstand beim Warten auf das Auftragsende (Standard WAIT_POLL_MS; Tests kuerzer). */
  waitPollMs?: number
  /** Zeitlimit fuer Anfragen bzw. bis die Download-Antwort beginnt (Standard REQUEST_TIMEOUT_MS; Tests kuerzer). */
  requestTimeoutMs?: number
  /** Welle 28: Stand der eingebauten Neuigkeiten (Standard: neuester Eintrag aus NEUIGKEITEN.json; Tests setzen ihn). */
  ownNews?: { id: string; datum: string }
  /** Welle 36: festgehaltener Build (0 = keiner) - gewaehlte aeltere Version, die automatische Pruefung bietet dann nichts an. */
  pinnedBuild?(): number
  /** Welle 36: festgehaltenen Build speichern (0 = "Neueste wieder zulassen"). */
  setPinnedBuild?(build: number): void
  /** Gemerkte Pause der automatischen Suche ohne Zugang (ueberlebt einen Neustart, sonst fragte jeder Start aufs Neue). */
  pause?(): UpdatePause | null
  setPause?(p: UpdatePause | null): void
}

// ---------------------------------------------------------------------------
// Reine Hilfsfunktionen (Unit-Tests)
// ---------------------------------------------------------------------------
export function platformKey(p: NodeJS.Platform): UpdatePlatformKey {
  return p === 'win32' ? 'windows' : p === 'linux' ? 'linux' : 'andere'
}

/** Kann sich diese Installation selbst austauschen, und welche Datei? */
export function installTarget(platform: NodeJS.Platform, env: Record<string, string | undefined>, packaged: boolean, o: { execPath?: string; exists?: (p: string) => boolean } = {}): { canInstall: boolean; art: InstallArt; target?: string; hint?: string } {
  const art = installArt({ platform, env, packaged, ...o })
  if (art === 'entwicklung') return { canInstall: false, art, hint: DEV_HINT }
  if (art === 'einzeldatei') return { canInstall: true, art, target: env['PORTABLE_EXECUTABLE_FILE'] }
  if (art === 'installiert') return { canInstall: true, art, target: o.execPath }
  if (art === 'appimage') return { canInstall: true, art, target: env['APPIMAGE'] }
  if (platform === 'win32') return { canInstall: false, art, hint: 'Nur ein installiertes Forge (Forge-Setup.exe) und die einzelne Forge.exe aus dem Release „forge-windows“ können sich selbst austauschen. Diesen Ordner (win-unpacked) bitte von Hand ersetzen.' }
  if (platform === 'linux') return { canInstall: false, art, hint: 'Nur das AppImage (Release „forge-linux“) kann sich selbst austauschen. Diese Installation (deb, tar.gz oder Ordner) bitte von Hand ersetzen.' }
  return { canInstall: false, art, hint: 'Für dieses Betriebssystem gibt es keine Forge-Builds.' }
}

/** Gleicher Commit (kurz oder lang geschrieben)? */
export function sameSha(a: string, b: string): boolean {
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  if (x.length < 7 || y.length < 7) return false
  return x.startsWith(y) || y.startsWith(x)
}

type Stand = Pick<UpdateBuildInfo, 'build' | 'hotfix' | 'sha'>
/** Ist das Release neuer als dieser Build? (hoehere Nummer - Build, dann Hotfix - und anderer Commit) */
export function isNewer(m: Stand, cur: Stand): boolean {
  return vergleicheAusgabe(m, cur) > 0 && !sameSha(m.sha, cur.sha)
}

/** Angaben zum kleinen Patch aus dem Text seines Releases: eine Zeile JSON in einem Codeblock (scripts/patch.mjs). null = keine oder kaputt. */
export function parsePatch(text: string): UpdatePatch | null {
  try {
    const p = UpdatePatchSchema.safeParse(JSON.parse(/```json\r?\n([^\r\n]+)\r?\n```/.exec(text)?.[1] ?? 'null'))
    return p.success && p.data.platform === 'windows' ? p.data : null
  } catch { return null }
}
/** Gehoert der Patch zu diesem Forge? Derselbe Build, hoeherer Hotfix und genau dieselbe Huelle. */
export function patchPasst(p: UpdatePatch, cur: UpdateBuildInfo): boolean {
  return p.build === cur.build && isNewer(p, cur) && !!cur.huelle && p.huelle === cur.huelle
}

/** Aenderungen seit dem eigenen Build aus dem Verlauf des Manifests (neueste zuerst, ohne Doppelte). */
export function offerChanges(m: UpdateManifest, cur: AusgabeOderBuild): { changes: string[]; olderOmitted: boolean } {
  const hist = m.history.length ? m.history : [{ build: m.build, hotfix: m.hotfix, sha: m.sha, date: m.date, changes: m.changes }]
  const newer = hist.filter((h) => vergleicheAusgabe(h, cur) > 0).sort((a, b) => vergleicheAusgabe(b, a))
  const seen = new Set<string>()
  const changes: string[] = []
  for (const h of newer) for (const c of h.changes) if (!seen.has(c)) { seen.add(c); changes.push(c) }
  // Der eigene Build liegt vor dem Verlauf (oder ist unbekannt) -> es gab noch aeltere Aenderungen, die nicht aufgefuehrt sind
  return { changes: changes.slice(0, 120), olderOmitted: vergleicheAusgabe(cur, 0) === 0 || !hist.some((h) => vergleicheAusgabe(h, cur) <= 0) }
}

/**
 * Welle 28: Neuigkeiten fuer die Update-Karte - alle Eintraege des Manifests, die neuer sind als der eigene Stand (neueste zuerst).
 * Altes Manifest ohne Feld bzw. nichts Neues: news leer -> die Karte zeigt die Commit-Liste (Rueckfall).
 */
export function offerNews(m: UpdateManifest, own: { id: string; datum: string }): { news: UpdateOffer['news']; newsOlderOmitted: boolean } {
  const list = parseNewsList(m.neuigkeiten?.eintraege ?? [], NEWS_MANIFEST_MAX)
  const r = newerNews(list, own.id, own.datum)
  return { news: r.entries, newsOlderOmitted: r.olderOmitted && r.entries.length > 0 }
}

/** Ablaufdatum aus dem GitHub-Kopf "github-authentication-token-expiration" ("2026-11-15 12:00:00 UTC" / "+0100") als ISO. */
export function parseTokenExpiry(h: string | null | undefined): string | undefined {
  if (!h) return undefined
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/.exec(h.trim())
  if (!m) return undefined
  const tz = !m[3] || m[3] === 'UTC' || m[3] === 'Z' ? 'Z' : m[3].includes(':') ? m[3] : `${m[3].slice(0, 3)}:${m[3].slice(3)}`
  const d = new Date(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}${tz}`)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

/** Verstaendliche Meldung zu einer GitHub-Antwort mit Fehlerstatus. */
export function githubError(status: number, headers: Headers, what: string, tag: string): { message: string; tokenInvalid?: boolean } {
  if (status === 401) return { message: TOKEN_INVALID_MESSAGE, tokenInvalid: true }
  if (status === 404) return { message: `${what} nicht gefunden: Release „${tag}“ fehlt, oder der Token darf ${UPDATE_REPO} nicht lesen (beim Token „Only select repositories: Forge“ und „Contents: Read-only“ wählen).` }
  if (status === 403 || status === 429) {
    if (headers.get('x-ratelimit-remaining') === '0' || status === 429) return { message: 'GitHub-Abfragelimit erreicht – Forge versucht es später erneut.' }
    return { message: 'GitHub verweigert den Zugriff – beim Token „Contents: Read-only“ für das Repository Forge erlauben.' }
  }
  if (status >= 500) return { message: `GitHub antwortet gerade nicht (Fehler ${status}) – später erneut versuchen.` }
  return { message: `GitHub-Fehler ${status} bei ${what}.` }
}

/**
 * Windows-Hilfsskript: wartet auf das Ende von Forge, ersetzt die exe (mit Wiederholung, solange sie gesperrt ist - die portable
 * Forge.exe ist ein Entpacker, der erst nach dem Aufraeumen seines Temp-Ordners endet), startet sie neu und loescht sich.
 * Zwei Stufen: Forge startet Stufe 1 NICHT losgeloest, sondern mit unsichtbarer Konsole (helperSpawnOptions). Stufe 1 startet
 * sich per "start /b" in derselben unsichtbaren Konsole als Stufe 2 und endet. Stufe 2 gehoert nicht mehr zum Job-Objekt von
 * Forge (Node/libuv: Kindeskinder brechen still aus) und laeuft weiter, wenn Forge beendet ist; tasklist/find/ping erben die
 * unsichtbare Konsole. (Losgeloest = ohne Konsole: dann oeffnete jedes Hilfsprogramm ein eigenes Konsolenfenster.)
 * Pfade kommen ueber Umgebungsvariablen (Unicode-sicher, Leerzeichen/&/()/%/! im Pfad harmlos, keine Kodierungsprobleme im
 * .cmd); %%FORGE_UPD_SCRIPT%% wird erst in Stufe 2 ausgewertet. ping = Warten ohne Tastatur ("timeout" scheitert ohne Eingabe).
 */
export function windowsReplaceScript(): string {
  return [
    '@echo off',
    'rem Forge-Update (Welle 15): wartet, bis Forge beendet ist, ersetzt die Forge.exe und startet sie neu.',
    'setlocal DisableDelayedExpansion',
    // Pruefung Welle 15 Punkt 8: Systemprogramme mit vollem Pfad - ein "find" aus Git/MSYS2 vorne im PATH (Unix-find) oder ein
    // PATH ohne System32 liess das Warten auf das Ende von Forge sonst sofort durchlaufen bzw. scheitern. Gegenpruefung: auch
    // cmd.exe fuer Stufe 2 - cmd sucht ein Programm ohne Pfad zuerst im Arbeitsordner (= Ordner der Forge.exe, z. B. Downloads);
    // eine dort liegende cmd.exe liefe sonst statt Stufe 2 (Forge beendet, nichts ersetzt, kein Neustart)
    'if not defined SystemRoot set "SystemRoot=%windir%"',
    'set "FORGE_SYS=%SystemRoot%\\System32"',
    'if "%FORGE_UPD_STAGE%"=="2" goto stufe2',
    'set "FORGE_UPD_STAGE=2"',
    'start "" /b "%FORGE_SYS%\\cmd.exe" /d /v:off /s /c ""%%FORGE_UPD_SCRIPT%%""',
    'exit /b 0',
    ':stufe2',
    'set "n=0"',
    ':warte',
    '"%FORGE_SYS%\\tasklist.exe" /FI "PID eq %FORGE_UPD_PID%" /NH 2>nul | "%FORGE_SYS%\\find.exe" " %FORGE_UPD_PID% " >nul',
    'if errorlevel 1 goto tausche0',
    'set /a n+=1',
    'if %n% geq 240 goto starte',
    '"%FORGE_SYS%\\PING.EXE" -n 2 127.0.0.1 >nul',
    'goto warte',
    ':tausche0',
    'set "n=0"',
    ':tausche',
    'move /y "%FORGE_UPD_SRC%" "%FORGE_UPD_DST%" >nul 2>&1',
    'if not errorlevel 1 goto starte',
    'set /a n+=1',
    'if %n% geq 240 goto starte',
    '"%FORGE_SYS%\\PING.EXE" -n 2 127.0.0.1 >nul',
    'goto tausche',
    ':starte',
    'set "FORGE_UPD_STAGE="',
    'start "" "%FORGE_UPD_DST%"',
    '(goto) 2>nul & del "%~f0"',
    ''
  ].join('\r\n')
}

/**
 * Welle 74: Hilfsskript fuer das Setup. Wie oben zwei Stufen und Warten auf das Ende von Forge (sonst beendet das Setup Forge hart). Dann das
 * Setup still ausfuehren und die installierte Forge.exe starten. Klappt etwas nicht (Setup meldet einen Fehler, Datei fehlt, Forge endet
 * nicht), startet die bisherige Fassung wieder (FORGE_UPD_ALT) und findet eine Meldung vor (FORGE_UPD_ERR) - es gibt immer ein laufendes Forge.
 */
export function windowsSetupScript(): string {
  const kopf = windowsReplaceScript().split('\r\n')
  const bis = kopf.indexOf(':tausche0')
  return [
    ...kopf.slice(0, bis).map((z) => z.replace('goto tausche0', 'goto setup').replace('goto starte', 'goto zurueck').replace('ersetzt die Forge.exe und startet sie neu', 'fuehrt das Setup still aus und startet Forge')),
    ':setup',
    'set "FORGE_UPD_STAGE="',
    'start "" /wait "%FORGE_UPD_SRC%" /S %FORGE_UPD_ARGS%',
    'set "FORGE_UPD_CODE=%errorlevel%"',
    'if not "%FORGE_UPD_CODE%"=="0" goto zurueck',
    'if not exist "%FORGE_UPD_DST%" goto zurueck',
    'del "%FORGE_UPD_SRC%" >nul 2>&1',
    'start "" "%FORGE_UPD_DST%"',
    'goto ende',
    ':zurueck',
    'set "FORGE_UPD_STAGE="',
    '> "%FORGE_UPD_ERR%" echo Fehler %FORGE_UPD_CODE%',
    'del "%FORGE_UPD_SRC%" >nul 2>&1',
    'start "" "%FORGE_UPD_ALT%"',
    ':ende',
    '(goto) 2>nul & del "%~f0"',
    ''
  ].join('\r\n')
}

/**
 * Welle 81: Hilfsskript fuer den kleinen Patch. Wie oben zwei Stufen und Warten auf das Ende von Forge. Die vorige app.asar hat Forge schon
 * danebengelegt (FORGE_UPD_ALT), getauscht wird durch Umbenennen ueber die alte Datei: Eine der beiden liegt immer an ihrem Platz, auch wenn
 * genau dann der Strom ausfaellt. Danach startet die neue Fassung auf Probe: Meldet sich ihr Fenster, loescht sie FORGE_UPD_ALT - fertig. Endet
 * sie vorher (dreimal hintereinander kein Prozess mehr da), kommt die vorige zurueck und startet mit einer Meldung (FORGE_UPD_ERR). Solange sie
 * laeuft, wartet das Skript nur zu (rund eine halbe Stunde): Ein langsamer PC loest nie einen Rueckfall aus, und das Zurueckholen scheitert
 * ohnehin, solange ein laufendes Forge die Datei offen haelt.
 * Hat der Benutzer Forge vor dem Tausch selbst noch einmal gestartet, ist die gesicherte Fassung schon weggeraeumt: dann neu sichern.
 * FORGE_UPD_WACHE=1 (installation.ts probeBeginnen): Getauscht ist schon, nur aufpassen.
 */
export function windowsPatchScript(): string {
  const kopf = windowsReplaceScript().split('\r\n')
  const bis = kopf.indexOf(':starte')
  return [
    // „starte“ heisst dort zweierlei: getauscht (weiter mit der Probe) oder nach vier Minuten aufgegeben
    ...kopf.slice(0, bis).map((z) => z.replace('if not errorlevel 1 goto starte', 'if not errorlevel 1 goto probe').replace('goto starte', 'goto fehler').replace('ersetzt die Forge.exe und startet sie neu', 'tauscht nur die app.asar und startet Forge neu'))
      .flatMap((z) => (z === ':stufe2' ? [z, 'if "%FORGE_UPD_WACHE%"=="1" goto wache'] : z.startsWith('move ') ? ['if not exist "%FORGE_UPD_ALT%" copy /b /y "%FORGE_UPD_DST%" "%FORGE_UPD_ALT%" >nul 2>&1', z] : [z])),
    ':probe',
    'set "FORGE_UPD_STAGE="',
    'set "FORGE_UPD_PROBE=1"',
    'start "" "%FORGE_UPD_EXE%"',
    ':wache',
    'set "n=0"',
    ':lebt',
    'set "weg=0"',
    ':schau',
    '"%FORGE_SYS%\\PING.EXE" -n 3 127.0.0.1 >nul',
    'if not exist "%FORGE_UPD_ALT%" goto ende',
    'set /a n+=1',
    'if %n% geq 900 goto ende',
    '"%FORGE_SYS%\\tasklist.exe" /FI "IMAGENAME eq %FORGE_UPD_NAME%" /NH 2>nul | "%FORGE_SYS%\\find.exe" /I "%FORGE_UPD_NAME%" >nul',
    'if not errorlevel 1 goto lebt',
    'set /a weg+=1',
    'if %weg% lss 3 goto schau',
    'move /y "%FORGE_UPD_ALT%" "%FORGE_UPD_DST%" >nul 2>&1',
    'if exist "%FORGE_UPD_ALT%" goto lebt',
    ':fehler',
    'set "FORGE_UPD_STAGE="',
    'set "FORGE_UPD_PROBE="',
    '> "%FORGE_UPD_ERR%" echo Patch nicht eingespielt',
    'del "%FORGE_UPD_SRC%" "%FORGE_UPD_ALT%" >nul 2>&1',
    'start "" "%FORGE_UPD_EXE%"',
    ':ende',
    '(goto) 2>nul & del "%~f0"',
    ''
  ].join('\r\n')
}

/** Zieldateien fuer den Download: Windows "<Name>.new.exe" neben der exe, Linux versteckt neben dem AppImage (gleiches Laufwerk). */
export function downloadPath(platform: NodeJS.Platform, target: string, rand = randomBytes(4).toString('hex')): string {
  const dir = dirname(target)
  if (platform === 'win32') return join(dir, `${basename(target, extname(target)) || 'Forge'}.new.exe`)
  return join(dir, `.${basename(target)}.update-${rand}`)
}

/** Setup bzw. gepackter Patch im Temp-Ordner: eigener Name je Versuch, Reste raeumt der naechste Start weg. */
const SETUP_RE = /^forge-(setup-[0-9a-f]{8}\.exe|patch-[0-9a-f]{8}\.br)$/i
export const setupPath = (tempDir: string, rand = randomBytes(4).toString('hex')): string => join(tempDir, `forge-setup-${rand}.exe`)
const patchPath = (tempDir: string): string => join(tempDir, `forge-patch-${randomBytes(4).toString('hex')}.br`)
export function leftoverSetups(tempDir: string): string[] {
  try { return readdirSync(tempDir).filter((f) => SETUP_RE.test(f)).map((f) => join(tempDir, f)) } catch { return [] }
}

/** Neue app.asar, entpackt und geprueft, bis das Hilfsskript sie an ihren Platz schiebt. */
const asarNeu = (exe: string): string => `${asarPfad(exe)}.neu`

/** Reste frueherer, abgebrochener Updates neben der Zieldatei (Windows: <Name>.new.exe, resources/app.asar.neu und .probe.cmd, Linux: .<Name>.update-*). */
export function leftoverFiles(platform: NodeJS.Platform, target: string): string[] {
  const dir = dirname(target)
  if (platform === 'win32') return [downloadPath('win32', target), asarNeu(target), patchSkript(target)]
  const prefix = `.${basename(target)}.update-`
  try {
    return readdirSync(dir).filter((f) => f.startsWith(prefix)).map((f) => join(dir, f))
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// Welle 36: Versionswahl (versions.json) und Festhalten einer aelteren Version
// ---------------------------------------------------------------------------
/** versions.json hoechstens so gross. */
const VERSIONS_MAX_BYTES = 1024 * 1024

/**
 * versions.json lesen: nur Eintraege, die dem Schema genuegen, ohne Doppelte, neueste zuerst. Gehoert die Liste zu einer anderen
 * Plattform oder ist sie kaputt -> null. Unbekannte Felder (neuere Skripte) werden ignoriert.
 */
export function parseVersionIndex(raw: unknown, platform: UpdatePlatformKey): UpdateVersionEntry[] | null {
  const idx = UpdateVersionIndexSchema.safeParse(raw)
  if (!idx.success || idx.data.platform !== platform) return null
  const seen = new Set<number>()
  const out: UpdateVersionEntry[] = []
  for (const e of idx.data.builds) {
    const p = UpdateVersionEntrySchema.safeParse(e)
    if (!p.success || seen.has(p.data.build)) continue
    seen.add(p.data.build)
    out.push(p.data)
  }
  return out.sort((a, b) => b.build - a.build)
}

/** Ist das Festhalten wirksam? Nur solange dieser Build nicht neuer ist als der festgehaltene (von Hand neuer = Festhalten veraltet). */
export function pinActive(pinned: number, current: AusgabeOderBuild): boolean {
  return pinned > 0 && vergleicheAusgabe(current, 0) > 0 && vergleicheAusgabe(current, pinned) <= 0
}

/** Soll eine automatische/manuelle Pruefung dieses Manifest anbieten? (neuer und nicht festgehalten) */
export function shouldOffer(m: Stand, cur: Stand, pinned: number): boolean {
  return isNewer(m, cur) && !pinActive(pinned, cur)
}

/** Nach dem Installieren einer gewaehlten Version festhalten? Nur wenn sie aelter ist als die neueste bekannte (Build ohne Hotfix waehlen,
 *  waehrend sein Hotfix laeuft, zaehlt auch: Forge boete ihn sonst gleich wieder an). */
export function pinAfterInstall(selected: number, newestKnown: AusgabeOderBuild): number {
  return selected > 0 && vergleicheAusgabe(selected, newestKnown) < 0 ? selected : 0
}

/** Eintraege fuer die Oberflaeche: "aktuell installiert" markieren (gleiche Nummer bzw. gleicher Commit). */
export function markInstalled(list: UpdateVersionEntry[], cur: Stand): UpdateVersionList['builds'] {
  return list.map((e) => ({ ...e, installed: cur.build > 0 && (vergleicheAusgabe(e.build, cur) === 0 || (!!e.sha && !!cur.sha && sameSha(e.sha, cur.sha))) }))
}

const PinFileSchema = z.object({ v: z.literal(1), platform: z.string().max(20), build: z.number().int().nonnegative() })

/** Festgehaltenen Build lesen (Datei je System, nicht settings.json: die kann zwischen Windows und Linux geteilt sein). */
export function readPinFile(path: string, platform: UpdatePlatformKey): number {
  try {
    if (!existsSync(path)) return 0
    const p = PinFileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
    return p.success && p.data.platform === platform ? p.data.build : 0
  } catch {
    return 0
  }
}

/** Festgehaltenen Build schreiben; 0 = Datei loeschen. */
export function writePinFile(path: string, platform: UpdatePlatformKey, build: number): void {
  if (!build) {
    try { if (existsSync(path)) unlinkSync(path) } catch { /* egal */ }
    return
  }
  writeFileSync(path, JSON.stringify({ v: 1, platform, build }), 'utf8')
}

/** Pause der automatischen Suche lesen und schreiben (null = Datei loeschen). */
export function readPauseFile(path: string): UpdatePause | null {
  try { return existsSync(path) ? parsePause(JSON.parse(readFileSync(path, 'utf8'))) : null } catch { return null }
}
export function writePauseFile(path: string, p: UpdatePause | null): void {
  if (p) writeFileSync(path, JSON.stringify({ v: 1, ...p }), 'utf8')
  else if (existsSync(path)) unlinkSync(path)
}

const ReleaseSchema = z.object({
  // nur github.com verlinken (die Karte oeffnet die Adresse im Browser)
  body: z.string().catch(''),
  html_url: z.string().catch('').transform((u) => (RELEASE_URL_RE.test(u) ? u : '')),
  assets: z.array(z.object({ name: z.string(), url: z.string(), size: z.number().catch(0) })).catch([])
})
type Release = z.infer<typeof ReleaseSchema>

class UpdateError extends Error {
  /** ruhig: kein Fehler, sondern ein Grund zu warten (core/update-pause.ts); luecke = das Release wird gerade erneuert. */
  constructor(message: string, public tokenInvalid = false, public upToDate = false, public ruhig?: 'zugang' | 'limit' | 'luecke') { super(message) }
}

/** Womit Forge gerade bei GitHub anfragt: mit dem Zugang des Benutzers, sonst ohne. Lehnt GitHub ihn ab, geht es fuer den Rest des
 *  Vorgangs ohne weiter (token leer). */
interface Ausweis {
  token: string
  /** GitHub hat den Zugang des Benutzers abgelehnt (401). */
  abgelehnt?: boolean
  /** GitHub hat ohne Zugang geantwortet: das Projekt ist oeffentlich. */
  offen?: boolean
}

/** Ergebnis einer Abfrage des Releases: Manifest + Download-Adresse (API) der Datei. patch: kleiner Patch statt des grossen Updates. */
interface ReleaseOffer { manifest: UpdateManifest; fileUrl: string; releaseUrl: string; setup?: UpdateInstaller & { url: string }; patch?: UpdatePatch }
/** Was geladen wird und wie es an seinen Platz kommt: Datei austauschen, Setup ausfuehren, nur die app.asar tauschen (patch) oder (feste
 *  Installation, gewaehlte Version ohne Setup) als einzelne Datei in den Datenordner legen. */
interface Ladung { weg: 'tauschen' | 'setup' | 'fruehere' | 'patch'; url: string; size: number; sha256: string; name: string; target: string; asar?: UpdatePatch['asar'] }

/** Zeitlimit/Abbruch einer fetch-Anfrage (DOMException, englischer Text) - wird zur deutschen Meldung. */
const isTimeout = (e: unknown): boolean => !(e instanceof UpdateError) && ((e as Error)?.name === 'AbortError' || (e as Error)?.name === 'TimeoutError')

const sleep = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve) => {
  const t = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve() }, { once: true })
})

// ---------------------------------------------------------------------------
// Updater
// ---------------------------------------------------------------------------
export class Updater {
  private phase: UpdateStatus['phase'] = 'idle'
  private available: UpdateOffer | null = null
  private pending: ReleaseOffer | null = null
  private lastCheckAt = 0
  private lastResult: UpdateStatus['lastResult'] = 'none'
  private message: string | undefined
  private progress: UpdateStatus['progress']
  private tokenInvalid = false
  private expiresAt: string | undefined
  private afterRun = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private inflight: Promise<UpdateStatus> | null = null
  private job: Promise<void> | null = null
  private ctl: AbortController | null = null
  private tmpFile: string | null = null
  private lastProgressAt = 0
  /** Welle 36: zuletzt geladene Versionsliste und die gerade gewaehlte Version (Installieren einer bestimmten Version). */
  private versions: UpdateVersionEntry[] | null = null
  private selected: UpdateVersionEntry | null = null
  /** Welle 74: gerade wird das feste Installieren vorbereitet. */
  private umzug = false
  /** Welle 81: Es gibt einen kleinen Patch, aber Forge laeuft als einzelne Forge.exe. */
  private patchNurFest: Ausgabe | undefined
  /** GitHub hat zuletzt ohne Zugang geantwortet (Projekt oeffentlich) - dann ist ein fehlender oder abgelehnter Zugang egal. */
  private ohneZugang = false
  private pause: UpdatePause | null = null
  private pauseGelesen = false
  /** Welle 80: wer gerade auf das Ende des Ladens wartet (installiereUndMelde). */
  private readonly lauscher = new Set<(s: UpdateStatus) => void>()

  constructor(private deps: UpdaterDeps) {}

  private pinned(): number {
    try { return this.deps.pinnedBuild?.() ?? 0 } catch { return 0 }
  }

  private get api(): string { return (this.deps.apiBase ?? GITHUB_API).replace(/\/+$/, '') }
  private get repo(): string { return this.deps.repo ?? UPDATE_REPO }
  private get key(): UpdatePlatformKey { return platformKey(this.deps.platform) }
  private get tag(): string { return this.key === 'andere' ? '' : UPDATE_TAGS[this.key] }
  private now(): number { return this.deps.now?.() ?? Date.now() }
  private log(m: string): void { this.deps.log?.(`[update] ${m}`) }
  private fetchFn(): FetchLike { return this.deps.fetch ?? ((u, i) => fetch(u, i)) }
  private ziel(): ReturnType<typeof installTarget> { return installTarget(this.deps.platform, this.deps.env, this.deps.packaged, { execPath: this.deps.execPath }) }
  private get dev(): boolean { return !this.deps.packaged }

  status(): UpdateStatus {
    const tok = this.deps.token()
    const t = this.ziel()
    return {
      current: this.deps.current,
      platform: this.key,
      dev: this.dev,
      autoCheck: this.deps.autoCheck(),
      token: { set: !!tok.value || !!tok.unreadable, encrypted: tok.encrypted, ...(this.tokenInvalid ? { invalid: true } : {}), ...(this.expiresAt ? { expiresAt: this.expiresAt } : {}), ...(tok.unreadable ? { unreadable: true } : {}) },
      ...(this.ohneZugang ? { ohneZugang: true } : {}),
      phase: this.phase,
      available: this.available,
      lastCheckAt: this.lastCheckAt,
      lastResult: this.lastResult,
      ...(this.message ? { message: this.message } : {}),
      ...(this.progress ? { progress: this.progress } : {}),
      canInstall: t.canInstall,
      ...(t.hint ? { installHint: t.hint } : {}),
      ...(t.target ? { target: t.target } : {}),
      ...(this.afterRun ? { afterRun: true } : {}),
      ...(pinActive(this.pinned(), this.deps.current) ? { pinnedBuild: this.pinned() } : {}),
      ...(this.selected ? { installingBuild: this.selected.build } : {}),
      ...(t.art === 'einzeldatei' && this.deps.current.build > 0 && installZiel(this.deps.env) ? { umzug: { anbieten: this.umzugAnbieten(tok), ...(this.umzug ? { laeuft: true } : {}), ...(this.patchNurFest ? { patch: this.patchNurFest } : {}) } } : {})
    }
  }

  /** Einmal von selbst anbieten: nur, wenn Forge die Datei auch bekommt (Zugang da oder Projekt oeffentlich), ohne festgehaltene aeltere
   *  Version, und nur bis „Später“. */
  private umzugAnbieten(tok: UpdateToken): boolean {
    if ((!tok.value && !this.ohneZugang) || pinActive(this.pinned(), this.deps.current)) return false
    try { return !(this.deps.umzugGefragt?.() ?? false) } catch { return false }
  }

  /** „Später“: nicht noch einmal von selbst fragen (Einstellungen → System → Updates bietet es weiter an). */
  umzugSpaeter(): UpdateStatus {
    try { this.deps.setUmzugGefragt?.() } catch (e) { this.log(`Merken nicht moeglich: ${(e as Error).message}`) }
    return this.emit()
  }

  private emit(): UpdateStatus {
    const s = this.status()
    try { this.deps.onStatus(s) } catch { /* Fenster weg */ }
    for (const l of [...this.lauscher]) l(s)
    return s
  }

  /** Arbeitet der Updater gerade an einem Austausch (Download, Pruefen, Warten, Installieren)? */
  get installing(): boolean {
    return this.phase === 'downloading' || this.phase === 'verifying' || this.phase === 'waiting' || this.phase === 'installing'
  }

  // ---- Zeitplan ----
  /** Automatische Pruefung erlaubt? Schalter an, gepackte App und bekannte Plattform; ein Token ist nicht noetig. */
  autoAllowed(): boolean {
    return this.deps.autoCheck() && !this.dev && this.key !== 'andere'
  }

  /** Pausen gelten nur fuer Anfragen ohne Zugang. */
  private pauseMs(): number { return this.deps.token().value ? 0 : pauseRest(this.pause, this.now()) }

  /** Abstand bis zur naechsten automatischen Pruefung: eine Stunde, oder so lange die Pause noch dauert. */
  private naechste(): number { return this.pauseMs() || UPDATE_CHECK_INTERVAL_MS }

  private setPause(p: UpdatePause | null): void {
    if (!p && !this.pause) return
    this.pause = p
    try { this.deps.setPause?.(p) } catch (e) { this.log(`Pause nicht gespeichert: ${(e as Error).message}`) }
  }

  /** Neustart waehrend einer Pause: Stand von vorhin zeigen, erst danach wieder fragen. */
  private pauseLaden(): void {
    if (this.pauseGelesen) return
    this.pauseGelesen = true
    try { this.pause = this.deps.pause?.() ?? null } catch { /* keine */ }
    const p = this.pause
    if (!p || !this.pauseMs()) return
    this.lastCheckAt = p.seit
    this.lastResult = p.grund === 'limit' ? 'warten' : 'ohne-token'
    this.message = p.grund === 'limit' ? limitSatz(p.bis, this.now()) : this.zugangFehlt()
    this.emit()
  }

  private zugangFehlt(): string { return this.deps.token().unreadable ? TOKEN_UNREADABLE_MESSAGE : ACCESS_MESSAGE }

  /** Nach dem App-Start: erste Pruefung nach START_DELAY_MS, dann stündlich. */
  start(): void {
    this.cleanupLeftovers()
    this.pauseLaden()
    this.setupFehler()
    // Welle 36: veraltetes Festhalten (inzwischen von Hand neuer installiert) vergessen
    const pin = this.pinned()
    if (pin > 0 && this.deps.current.build > 0 && !pinActive(pin, this.deps.current)) {
      try { this.deps.setPinnedBuild?.(0) } catch { /* egal */ }
    }
    this.reschedule(Math.max(START_DELAY_MS, this.pauseMs()))
  }

  /** Das Hilfsskript konnte das Setup nicht ausfuehren: einmal sagen, die bisherige Fassung laeuft weiter. */
  private setupFehler(): void {
    const p = this.deps.dataDir ? join(this.deps.dataDir(), FEHLER_DATEI) : ''
    if (!p || !existsSync(p)) return
    try { unlinkSync(p) } catch { /* naechstes Mal noch einmal */ }
    this.phase = 'error'
    this.lastResult = 'fehler'
    this.message = 'Die Installation hat nicht geklappt – Forge läuft unverändert weiter. Du kannst es noch einmal versuchen.'
    this.emit()
  }

  /** Reste abgebrochener Updates (Absturz waehrend des Downloads, Windows-Hilfsskript konnte nicht ersetzen) loeschen -
   *  nur aeltere als LEFTOVER_MAX_AGE_MS (eine zweite Forge-Instanz koennte gerade laden). */
  cleanupLeftovers(): void {
    const t = this.ziel()
    if (!t.canInstall || !t.target) return
    for (const f of [...leftoverFiles(this.deps.platform, t.target), ...(this.deps.platform === 'win32' ? leftoverSetups(this.deps.tempDir()) : [])]) {
      try {
        const st = statSync(f)
        if (st.isFile() && this.now() - st.mtimeMs > LEFTOVER_MAX_AGE_MS) { unlinkSync(f); this.log(`Rest eines alten Updates geloescht: ${basename(f)}`) }
      } catch { /* fehlt oder gesperrt - beim naechsten Start */ }
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.ctl?.abort()
  }

  private reschedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.autoAllowed()) return
    this.timer = setTimeout(() => { this.timer = null; void this.autoTick() }, Math.max(0, ms))
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  private async autoTick(): Promise<void> {
    if (!this.autoAllowed()) return
    const rest = this.pauseMs() // inzwischen von Hand gesucht: GitHub hat eine neue Zeit genannt
    if (rest) { this.reschedule(rest); return }
    if (this.deps.isBusy() || this.installing) { this.reschedule(BUSY_RETRY_MS); return }
    await this.check()
    this.reschedule(this.naechste())
  }

  /** Einstellungen gespeichert (Schalter "Automatisch suchen"): Zeitplan anpassen, Zustand melden. */
  settingsChanged(): void {
    if (this.autoAllowed()) {
      const due = this.lastCheckAt ? Math.max(0, this.lastCheckAt + UPDATE_CHECK_INTERVAL_MS - this.now()) : 2_000
      if (!this.timer) this.reschedule(Math.max(due, this.pauseMs()))
    } else this.reschedule(0)
    this.emit()
  }

  /** Token neu eingetragen oder geloescht. Neuer Token -> sofort pruefen (zeigt auch gleich, ob er gilt). Geloescht -> gleich ohne ihn
   *  pruefen, ausser die automatische Suche ist aus. */
  async tokenChanged(): Promise<UpdateStatus> {
    // Laeuft noch eine Pruefung mit dem alten Token, deren Ergebnis (z. B. 401) nicht dem neuen Token zuschreiben
    if (this.inflight) await this.inflight.catch(() => undefined)
    this.tokenInvalid = false
    this.expiresAt = undefined
    this.ohneZugang = false
    const da = !!this.deps.token().value
    if (da || this.pause?.grund !== 'limit') this.setPause(null)
    if (!da) {
      if (!this.installing) { this.available = null; this.pending = null }
      if (!this.autoAllowed()) {
        this.lastResult = 'none'
        this.message = undefined
        this.reschedule(0)
        return this.emit()
      }
    }
    const s = await this.check()
    this.reschedule(this.naechste())
    return s
  }

  // ---- Pruefen ----
  private headers(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
    return { ...(token ? { Authorization: `Bearer ${token}` } : {}), Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Forge-Updater' }
  }

  /** "Jetzt suchen" bzw. geplante Pruefung, mit oder ohne Token. */
  check(): Promise<UpdateStatus> {
    if (this.inflight) return this.inflight
    if (this.installing) return Promise.resolve(this.emit())
    this.inflight = this.doCheck().finally(() => {
      this.inflight = null
      if (this.timer) this.reschedule(this.naechste()) // von Hand gesucht: der Zeitplan richtet sich nach dieser Antwort
    })
    return this.inflight
  }

  private async doCheck(): Promise<UpdateStatus> {
    if (this.key === 'andere') {
      this.lastResult = 'fehler'
      this.message = 'Für dieses Betriebssystem gibt es keine Forge-Updates.'
      return this.emit()
    }
    this.pauseLaden()
    const a: Ausweis = { token: this.deps.token().value }
    const limit = this.limitAktiv(a)
    if (limit) {
      this.merkeFehler(limit)
      if (this.phase === 'error') this.phase = 'idle'
      return this.emit()
    }
    this.phase = 'checking'
    this.emit()
    try {
      const offer = await this.fetchBeste(a, null)
      const manifest = offer.manifest
      const pin = this.pinned()
      if (isNewer(manifest, this.deps.current) && pinActive(pin, this.deps.current)) {
        // Welle 36: gewaehlte aeltere Version festgehalten -> nichts anbieten, nur Hinweis
        this.available = null
        this.pending = null
        this.lastResult = 'aktuell'
        this.message = `Version ${ausgabeText(this.deps.current)} ist festgehalten – ${ausgabeText(manifest)} wird nicht angeboten („Neueste wieder zulassen“ unter Einstellungen → System).`
      } else if (shouldOffer(manifest, this.deps.current, pin)) {
        this.setOffer(offer)
        this.lastResult = 'neu'
        this.message = `${ausgabeText(manifest)} ist verfügbar.`
      } else {
        this.available = null
        this.pending = null
        this.lastResult = 'aktuell'
        this.message = this.deps.current.build > 0
          ? `Forge ist aktuell (${ausgabeText(this.deps.current)}).${this.patchNurFest ? ` Den kleinen Patch „${ausgabeText(this.patchNurFest)}“ gibt es nur für ein fest installiertes Forge.` : ''}`
          : `Forge ist auf dem Stand von ${ausgabeText(manifest)}.`
      }
    } catch (e) {
      const err = e as UpdateError
      this.lastResult = 'fehler'
      this.message = isTimeout(err) ? TIMEOUT_MESSAGE : err.message || String(e)
      this.merkeFehler(err)
      if (err.ruhig === 'zugang') { this.available = null; this.pending = null } // ohne Zugang auch nicht zu laden
      this.log(`${err.ruhig ? 'Pruefung wartet' : 'Pruefung fehlgeschlagen'}: ${this.message}`)
    } finally {
      this.lastCheckAt = this.now()
      if (this.phase === 'checking') this.phase = 'idle'
    }
    return this.emit()
  }

  private get timeoutMs(): number { return this.deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS }

  /** Zeitlimit fuer eine Anfrage, auf Wunsch zusaetzlich abbrechbar (Abbrechen-Knopf beim Installieren). */
  private reqSignal(signal: AbortSignal | null): AbortSignal {
    const t = AbortSignal.timeout(this.timeoutMs)
    return signal ? AbortSignal.any([signal, t]) : t
  }

  /** Was eine Antwort von GitHub fuer Zugang, Pause und Anzeige heisst (Pruefen, Versionsliste und Installieren). */
  private merkeFehler(e: UpdateError): void {
    if (e.tokenInvalid) this.tokenInvalid = true
    if (e.tokenInvalid || e.ruhig === 'zugang') this.ohneZugang = false
    if (!e.ruhig) return
    this.lastResult = e.ruhig === 'zugang' ? 'ohne-token' : 'warten'
    this.message = e.message
    if (e.ruhig === 'luecke') this.ohneZugang = true
    if (e.ruhig === 'zugang') this.setPause({ grund: 'zugang', seit: this.now(), bis: this.now() + ZUGANG_PAUSE_MS })
  }

  private gelungen(a: Ausweis): void {
    this.tokenInvalid = false
    this.ohneZugang = !!a.offen
    if (!a.offen) this.setPause(null)
    else if (this.pause?.grund !== 'keine' || this.pause.fehltSeit) this.setPause(offenNotiz(this.now()))
  }

  /** Ohne Zugang und GitHub hat eine Zeit genannt: bis dahin keine Anfrage. */
  private limitAktiv(a: Ausweis): UpdateError | null {
    if (a.token || this.pause?.grund !== 'limit' || !pauseRest(this.pause, this.now())) return null
    return new UpdateError(limitSatz(this.pause.bis, this.now()), false, false, 'limit')
  }

  /** Eine Anfrage an die GitHub-API. Lehnt GitHub den Zugang ab (401: abgelaufen, geloescht), einmal ohne ihn - und fuer den Rest des
   *  Vorgangs dabei bleiben. signal je Anfrage frisch (Zeitlimit). */
  private async anfrage(url: string, a: Ausweis, accept: string, signal: () => AbortSignal): Promise<Response> {
    const los = async (): Promise<Response> => {
      const limit = this.limitAktiv(a)
      if (limit) throw limit
      const res = await this.fetchFn()(url, { headers: this.headers(a.token, accept), redirect: 'manual', signal: signal() })
      const exp = parseTokenExpiry(res.headers.get('github-authentication-token-expiration'))
      if (exp) this.expiresAt = exp
      return res
    }
    let res = await los()
    if (res.status === 401 && a.token) {
      void res.body?.cancel().catch(() => undefined)
      a.token = ''
      a.abgelehnt = true
      res = await los()
    }
    if (!a.token && res.status < 400) a.offen = true
    return res
  }

  /** Meldung zu einer Antwort mit Fehlerstatus: mit Zugang wie immer, ohne ruhig (Projekt noch privat, Limit, Release wird erneuert). */
  private apiFehler(res: Response, a: Ausweis, what: string, tag: string): UpdateError {
    const h = res.headers
    if (!a.token && (res.status === 403 || res.status === 429)) {
      const bis = limitEnde({ retryAfter: h.get('retry-after'), reset: h.get('x-ratelimit-reset'), datum: h.get('date') }, this.now())
      this.setPause({ grund: 'limit', seit: this.now(), bis, ...(a.offen || this.pause?.offen ? { offen: true } : {}) })
      return new UpdateError(limitSatz(bis, this.now()), false, false, 'limit')
    }
    if (!a.token && res.status === 404 && tag === this.tag) {
      const luecke = lueckeNotiz(a.offen && !this.pause?.offen ? offenNotiz(this.now()) : this.pause, this.now())
      if (luecke) { this.setPause(luecke); return new UpdateError(ERNEUERT_SATZ, false, false, 'luecke') }
    }
    if (!a.token && (res.status === 401 || res.status === 404) && !a.offen) {
      if (a.abgelehnt) return new UpdateError(TOKEN_INVALID_MESSAGE, true)
      if (tag === this.tag) return new UpdateError(this.zugangFehlt(), false, false, 'zugang')
    }
    if (!a.token && res.status === 404) return new UpdateError(`${what} nicht gefunden: Das Release „${tag}“ gibt es auf GitHub nicht (mehr) – später erneut suchen.`)
    const g = githubError(res.status, h, what, tag)
    return new UpdateError(g.message, !!g.tokenInvalid)
  }

  /** Release + manifest.json holen und pruefen (Datei vorhanden, Groesse passt, Adresse auf der API). */
  private async fetchOffer(a: Ausweis, signal: AbortSignal | null, tag = this.tag): Promise<ReleaseOffer> {
    const release = await this.fetchRelease(a, signal, tag)
    const manifest = await this.fetchManifest(a, release, signal, tag)
    const file = release.assets.find((a) => a.name === manifest.file)
    if (!file) throw new UpdateError(`Im Release „${tag}“ fehlt die Datei ${manifest.file}.`)
    if (file.size && file.size !== manifest.size) throw new UpdateError(`Das Release „${tag}“ ist unvollständig (Größe von ${manifest.file} passt nicht zur manifest.json) – später erneut prüfen.`)
    this.checkAssetUrl(file.url)
    this.gelungen(a)
    // Welle 74: Setup nur, wenn es wirklich vollstaendig im Release liegt
    const i = manifest.installer
    const s = i ? release.assets.find((a) => a.name === i.file) : undefined
    if (s) this.checkAssetUrl(s.url)
    return { manifest, fileUrl: file.url, releaseUrl: release.html_url, ...(i && s && (!s.size || s.size === i.size) ? { setup: { ...i, url: s.url } } : {}) }
  }

  /**
   * Welle 81: das Neueste fuer dieses Forge. Liegt im grossen Release nichts Neueres, zaehlt der kleine Patch - eine weitere Anfrage, nur unter
   * Windows (die einzelne Forge.exe bekommt nur gesagt, dass es ihn gibt). Klappt dabei etwas nicht, gilt das Ergebnis der normalen Suche;
   * nur wenn gerade dieser Patch installiert werden soll (pflicht), ist es ein Fehler.
   */
  private async fetchBeste(a: Ausweis, signal: AbortSignal | null, pflicht = false): Promise<ReleaseOffer> {
    const voll = await this.fetchOffer(a, signal)
    this.patchNurFest = undefined
    const art = this.ziel().art, cur = this.deps.current
    if ((art !== 'installiert' && art !== 'einzeldatei') || this.key !== 'windows' || cur.build <= 0 || !cur.huelle || isNewer(voll.manifest, cur)) return voll
    try {
      const release = await this.fetchRelease(a, signal, UPDATE_PATCH_TAG)
      const p = parsePatch(release.body)
      const datei = p && patchPasst(p, cur) ? release.assets.find((x) => x.name === p.file) : undefined
      if (p && datei && (!datei.size || datei.size === p.size)) {
        this.checkAssetUrl(datei.url)
        if (art === 'installiert') return { manifest: p, fileUrl: datei.url, releaseUrl: release.html_url, patch: p }
        this.patchNurFest = { build: p.build, hotfix: p.hotfix }
      }
    } catch (e) {
      if (pflicht || signal?.aborted) throw e
      this.log(`Kleiner Patch nicht gefunden: ${isTimeout(e) ? TIMEOUT_MESSAGE : (e as Error).message}`)
    }
    if (pflicht) throw new UpdateError('Diesen kleinen Patch gibt es nicht mehr, vermutlich kommt gerade ein neueres Update – in ein paar Minuten noch einmal suchen.', false, true)
    return voll
  }

  private setOffer(o: ReleaseOffer): void {
    const m = o.manifest
    const { changes, olderOmitted } = offerChanges(m, this.deps.current)
    const s = this.ziel().art === 'installiert' ? o.setup : undefined
    const { news, newsOlderOmitted } = offerNews(m, this.deps.ownNews ?? { id: NEWS[0]?.id ?? '', datum: NEWS[0]?.datum ?? '' })
    this.available = {
      build: m.build, ...(m.hotfix ? { hotfix: m.hotfix } : {}), sha: m.sha, date: m.date, file: s?.file ?? m.file, size: s?.size ?? m.size, changes, olderOmitted,
      ...(news?.length ? { news, newsOlderOmitted } : {}), releaseUrl: o.releaseUrl
    }
    this.pending = o
  }

  private async get(url: string, a: Ausweis, accept: string, what: string, signal: AbortSignal | null = null, tag = this.tag): Promise<Response> {
    let res: Response
    try {
      res = await this.anfrage(url, a, accept, () => this.reqSignal(signal))
    } catch (e) {
      if (signal?.aborted) throw new UpdateError('Update abgebrochen.')
      if (e instanceof UpdateError) throw e
      const n = (e as Error).name
      if (n === 'AbortError' || n === 'TimeoutError') throw e
      throw new UpdateError('GitHub ist nicht erreichbar – keine Internetverbindung?')
    }
    if (res.status >= 300 && res.status < 400) return this.followRedirect(res, url, signal, true)
    if (!res.ok) throw this.apiFehler(res, a, what, tag)
    return res
  }

  /** Weiterleitung zum signierten Download (GitHub -> objects.githubusercontent.com): OHNE Token folgen - der Schluessel
   *  steckt in der Adresse, und der Token soll nie an einen anderen Server gehen. */
  private async followRedirect(res: Response, from: string, signal: AbortSignal | null, limitBody: boolean): Promise<Response> {
    const loc = res.headers.get('location')
    if (!loc) throw new UpdateError('GitHub hat eine Weiterleitung ohne Ziel geschickt.')
    const target = new URL(loc, from)
    const httpOk = this.api.startsWith('http://') // nur Tests (Mock-GitHub auf 127.0.0.1)
    if (target.protocol !== 'https:' && !(httpOk && target.protocol === 'http:')) throw new UpdateError('Unsichere Download-Adresse abgelehnt.')
    let r: Response
    try {
      // limitBody: kleine Antworten (manifest.json) - Zeitlimit fuer alles; Download: signal bricht ab, das Zeitlimit bis zur
      // Antwort setzt openAsset, danach wacht der Leerlauf-Waechter in download()
      r = await this.fetchFn()(target.toString(), { headers: { Accept: 'application/octet-stream', 'User-Agent': 'Forge-Updater' }, redirect: 'follow', signal: limitBody ? this.reqSignal(signal) : (signal ?? this.reqSignal(null)) })
    } catch (e) {
      if (signal?.aborted) throw new UpdateError('Update abgebrochen.')
      const n = (e as Error).name
      if (n === 'AbortError' || n === 'TimeoutError') throw e
      throw new UpdateError('Download-Server nicht erreichbar – keine Internetverbindung?')
    }
    if (!r.ok) throw new UpdateError(`Download fehlgeschlagen (Fehler ${r.status}) – später erneut versuchen.`)
    return r
  }

  /** Asset-Adressen muessen auf der GitHub-API liegen - sonst ginge der Token an einen fremden Server. */
  private checkAssetUrl(url: string): void {
    if (!url.startsWith(`${this.api}/`)) throw new UpdateError('Unerwartete Download-Adresse im Release – abgebrochen.')
  }

  private async fetchRelease(a: Ausweis, signal: AbortSignal | null, tag = this.tag): Promise<Release> {
    const res = await this.get(`${this.api}/repos/${this.repo}/releases/tags/${tag}`, a, 'application/vnd.github+json', 'Release', signal, tag)
    const parsed = ReleaseSchema.safeParse(await res.json().catch(() => null))
    if (!parsed.success) throw new UpdateError('Unerwartete Antwort von GitHub (Release).')
    return parsed.data
  }

  private async fetchManifest(a: Ausweis, release: Release, signal: AbortSignal | null, tag = this.tag): Promise<UpdateManifest> {
    const datei = release.assets.find((x) => x.name === 'manifest.json')
    if (!datei) throw new UpdateError(`Das Release „${tag}“ hat noch keine manifest.json (älterer Build) – nach dem nächsten Build klappt die Prüfung.`)
    if (datei.size > MANIFEST_MAX_BYTES) throw new UpdateError('manifest.json ist zu groß – abgebrochen.')
    this.checkAssetUrl(datei.url)
    const res = await this.get(datei.url, a, 'application/octet-stream', 'manifest.json', signal, tag)
    const text = await res.text()
    if (text.length > MANIFEST_MAX_BYTES) throw new UpdateError('manifest.json ist zu groß – abgebrochen.')
    let raw: unknown
    try { raw = JSON.parse(text) } catch { throw new UpdateError('manifest.json ist kein gültiges JSON.') }
    const m = UpdateManifestSchema.safeParse(raw)
    if (!m.success) throw new UpdateError('manifest.json hat ein unbekanntes Format – bitte Forge von Hand aktualisieren.')
    if (m.data.platform !== this.key) throw new UpdateError(`manifest.json gehört zu „${m.data.platform}“, nicht zu diesem System.`)
    return m.data
  }

  // ---- Welle 36: Versionswahl ----
  /**
   * Liste der verfuegbaren Builds (versions.json im wandernden Release) - eine Abfrage des Releases plus die kleine Datei.
   * Nur auf Klick des Benutzers (Regel 5).
   */
  async listVersions(): Promise<UpdateVersionList> {
    if (this.key === 'andere') throw new Error('Für dieses Betriebssystem gibt es keine Forge-Builds.')
    const a: Ausweis = { token: this.deps.token().value }
    try {
      const release = await this.fetchRelease(a, null)
      const datei = release.assets.find((x) => x.name === 'versions.json')
      const pin = this.pinned()
      const pinnedBuild = pinActive(pin, this.deps.current.build) ? pin : 0
      if (!datei) {
        this.versions = []
        this.gelungen(a)
        return { builds: [], newestBuild: 0, pinnedBuild, message: `Im Release „${this.tag}“ gibt es noch keine Versionsliste – sie entsteht ab dem nächsten Build (danach sind ältere Builds hier wählbar).` }
      }
      if (datei.size > VERSIONS_MAX_BYTES) throw new UpdateError('versions.json ist zu groß – abgebrochen.')
      this.checkAssetUrl(datei.url)
      const res = await this.get(datei.url, a, 'application/octet-stream', 'versions.json')
      const text = await res.text()
      if (text.length > VERSIONS_MAX_BYTES) throw new UpdateError('versions.json ist zu groß – abgebrochen.')
      let raw: unknown
      try { raw = JSON.parse(text) } catch { throw new UpdateError('versions.json ist kein gültiges JSON.') }
      const list = parseVersionIndex(raw, this.key)
      if (!list) throw new UpdateError('versions.json hat ein unbekanntes Format oder gehört zu einem anderen System.')
      this.versions = list
      this.gelungen(a)
      return { builds: markInstalled(list, this.deps.current), newestBuild: list[0]?.build ?? 0, pinnedBuild }
    } catch (e) {
      const err = e as UpdateError
      if (err.tokenInvalid || err.ruhig) { this.merkeFehler(err); this.emit() }
      throw new Error(isTimeout(err) ? TIMEOUT_MESSAGE : err.message || String(e))
    }
  }

  /** "Neueste wieder zulassen": Festhalten aufheben und gleich pruefen. */
  async unpin(): Promise<UpdateStatus> {
    try { this.deps.setPinnedBuild?.(0) } catch (e) { throw new Error(`Einstellung ließ sich nicht speichern: ${(e as Error).message}`) }
    if (this.key === 'andere') return this.emit()
    const s = await this.check()
    this.reschedule(this.naechste())
    return s
  }

  // ---- Installieren ----
  /**
   * "Jetzt aktualisieren": laedt im Hintergrund (Fortschritt ueber onStatus) und tauscht dann aus. Laeuft ein Auftrag und
   * whenIdle ist nicht gesetzt -> Fehler RUN_BUSY_MESSAGE (die Oberflaeche fragt "Nach dem Auftrag aktualisieren?").
   */
  install(o: { whenIdle: boolean; build?: number; umzug?: boolean }): UpdateStatus {
    if (this.installing) {
      if (o.whenIdle && !this.afterRun) { this.afterRun = true; return this.emit() }
      return this.status()
    }
    // Welle 36: bestimmte Version aus der Liste ("Version auswählen")
    let selected: UpdateVersionEntry | null = null
    if (o.umzug) {
      if (this.ziel().art !== 'einzeldatei' || !installZiel(this.deps.env)) throw new Error('Forge ist schon fest installiert.')
    } else if (o.build !== undefined) {
      selected = this.versions?.find((v) => v.build === o.build) ?? null
      if (!selected) throw new Error(`Build ${o.build} steht nicht (mehr) in der Versionsliste – Liste neu laden.`)
      if (this.deps.current.build > 0 && vergleicheAusgabe(selected.build, this.deps.current) === 0) throw new Error(`Build ${selected.build} ist bereits installiert.`)
    } else if (!this.available || !this.pending) throw new Error('Kein Update verfügbar – bitte zuerst „Jetzt suchen“.')
    const t = this.ziel()
    if (!t.canInstall || !t.target) throw new Error(t.hint ?? 'Diese Installation kann sich nicht selbst aktualisieren.')
    if (this.deps.isBusy() && !o.whenIdle) throw new Error(RUN_BUSY_MESSAGE)
    this.afterRun = o.whenIdle
    const ctl = new AbortController()
    this.ctl = ctl
    const patchPflicht = !selected && !o.umzug && !!this.pending?.patch
    // Ein vorhandenes Angebot (neuester Build) waehrend einer gewaehlten Installation zuruecklegen - die Karte oben rechts soll
    // nicht "Build <neuester>" laden zeigen; scheitert es, kommt das Angebot zurueck
    const keptOffer = selected || o.umzug ? { available: this.available, pending: this.pending } : null
    if (keptOffer) { this.available = null; this.pending = null }
    this.selected = selected
    this.umzug = o.umzug === true
    this.phase = 'downloading'
    this.message = undefined
    this.progress = { received: 0, total: selected ? selected.size : this.pending ? (this.available?.size ?? this.pending.manifest.size) : 0 }
    this.emit()
    this.job = this.runInstall(t.target, ctl.signal, selected, this.umzug, patchPflicht).catch((e: unknown) => {
      this.cleanupTmp()
      this.selected = null
      this.umzug = false
      if (keptOffer && !this.available) { this.available = keptOffer.available; this.pending = keptOffer.pending }
      const aborted = ctl.signal.aborted
      const err = e as UpdateError
      this.afterRun = false
      this.progress = undefined
      this.merkeFehler(err)
      if (err.upToDate) {
        // Release inzwischen nicht mehr neuer (z. B. von Hand aktualisiert): kein Fehler, Angebot weg
        this.phase = 'idle'
        this.available = null
        this.pending = null
        this.lastResult = 'aktuell'
        this.message = err.message
      } else {
        this.phase = aborted ? 'idle' : 'error'
        this.message = aborted ? 'Update abgebrochen.' : isTimeout(err) ? TIMEOUT_MESSAGE : err.message || String(e)
        if (!aborted) this.log(`Installation fehlgeschlagen: ${this.message}`)
      }
      this.emit()
    }).finally(() => { this.job = null; if (this.ctl === ctl) this.ctl = null })
    return this.status()
  }

  /** Welle 80 („/update“ im Chat, auch vom Handy): das gefundene Update installieren und melden, sobald es geladen ist - kurz BEVOR Forge sich
   *  beendet (installing), auf einen Auftrag wartet (waiting) oder wenn es scheitert. */
  installiereUndMelde(): Promise<UpdateStatus> {
    const laedt = (s: UpdateStatus): boolean => s.phase === 'downloading' || s.phase === 'verifying'
    return new Promise((resolve, reject) => {
      const hoert = (s: UpdateStatus): void => { if (!laedt(s)) { this.lauscher.delete(hoert); resolve(s) } }
      this.lauscher.add(hoert)
      try {
        const s = this.install({ whenIdle: true })
        if (!laedt(s)) hoert(s)
      } catch (e) { this.lauscher.delete(hoert); reject(e as Error) }
    })
  }

  /** Fuer Tests: wartet, bis Download/Austausch beendet (oder gescheitert) ist. */
  whenSettled(): Promise<void> {
    return this.job ?? Promise.resolve()
  }

  /** Download bzw. Warten abbrechen (die heruntergeladene Datei wird geloescht). */
  cancel(): UpdateStatus {
    if (this.phase === 'installing') return this.status() // Austausch laeuft schon - nicht mehr abbrechen
    this.ctl?.abort()
    return this.status()
  }

  private cleanupTmp(): void {
    if (this.tmpFile) {
      try { if (existsSync(this.tmpFile)) unlinkSync(this.tmpFile) } catch { /* egal */ }
      this.tmpFile = null
    }
  }

  /** Welle 74: Welche Datei aus dem Release, und wie kommt sie an ihren Platz? */
  private ladung(o: ReleaseOffer, target: string, umzug: boolean): Ladung {
    const m = o.manifest
    const datei = { url: o.fileUrl, size: m.size, sha256: m.sha256, name: m.file }
    if (o.patch) return { weg: 'patch', ...datei, target: asarPfad(target), asar: o.patch.asar }
    if (umzug) {
      if (!o.setup) throw new UpdateError('In diesem Release gibt es noch keine Installationsdatei – nach dem nächsten Build klappt es. Forge läuft so weiter.')
      return { weg: 'setup', url: o.setup.url, size: o.setup.size, sha256: o.setup.sha256, name: o.setup.file, target: installZiel(this.deps.env)! }
    }
    if (this.ziel().art !== 'installiert') return { weg: 'tauschen', ...datei, target }
    if (o.setup) return { weg: 'setup', url: o.setup.url, size: o.setup.size, sha256: o.setup.sha256, name: o.setup.file, target }
    // Aeltere Versionen gibt es nur als einzelne Datei: neben den Daten ablegen; start.ts startet sie, solange sie festgehalten ist
    if (this.selected && this.deps.dataDir) return { weg: 'fruehere', ...datei, target: join(this.deps.dataDir(), FRUEHER_ORDNER, 'Forge.exe') }
    throw new UpdateError('In diesem Release fehlt die Installationsdatei – bitte später erneut versuchen oder von der Release-Seite laden.')
  }

  private async runInstall(ownFile: string, signal: AbortSignal, selected: UpdateVersionEntry | null = null, umzug = false, patchPflicht = false): Promise<void> {
    const beschreibbar = (dir: string): void => { try { accessSync(dir, fsc.W_OK) } catch { throw new UpdateError(this.notWritable(dir)) } }
    if (this.ziel().art !== 'installiert' && !umzug) beschreibbar(dirname(ownFile))
    const a: Ausweis = { token: this.deps.token().value }
    let fresh: ReleaseOffer
    if (selected) {
      // Welle 36: unveraenderliches Release dieses Builds (forge-<plattform>-b<build>) mit eigener manifest.json (sha256)
      if (this.key === 'andere') throw new UpdateError('Für dieses Betriebssystem gibt es keine Forge-Builds.')
      const tag = updateVersionTag(this.key, selected.build)
      fresh = await this.fetchOffer(a, signal, tag)
      if (signal.aborted) throw new UpdateError('Update abgebrochen.')
      if (fresh.manifest.build !== selected.build) throw new UpdateError(`Das Release „${tag}“ enthält Build ${fresh.manifest.build} statt ${selected.build} – abgebrochen.`)
      if (selected.sha256 && selected.sha256.toLowerCase() !== fresh.manifest.sha256.toLowerCase()) throw new UpdateError(`Prüfsummen von Build ${selected.build} in versions.json und manifest.json passen nicht zusammen – abgebrochen.`)
    } else {
      // 0) Release frisch abfragen: es wird bei jedem Push ersetzt (neue Asset-Adressen) - die Pruefung kann Stunden alt sein
      fresh = await (umzug ? this.fetchOffer(a, signal) : this.fetchBeste(a, signal, patchPflicht))
      if (signal.aborted) throw new UpdateError('Update abgebrochen.')
      if (umzug) {
        if (fresh.manifest.build < this.deps.current.build) throw new UpdateError(`Im Release liegt noch Build ${fresh.manifest.build}, hier läuft schon Build ${this.deps.current.build} – später erneut versuchen.`)
      } else if (!isNewer(fresh.manifest, this.deps.current)) throw new UpdateError(`Forge ist inzwischen aktuell (${ausgabeText(fresh.manifest)} im Release) – kein Update nötig.`, false, true)
      else this.setOffer(fresh)
    }
    const l = this.ladung(fresh, ownFile, umzug)
    if (l.weg === 'fruehere') mkdirSync(dirname(l.target), { recursive: true })
    this.progress = { received: 0, total: l.size }
    this.emit()
    let tmp = l.weg === 'setup' ? setupPath(this.deps.tempDir()) : l.weg === 'patch' ? patchPath(this.deps.tempDir()) : downloadPath(this.deps.platform, l.target)
    this.tmpFile = tmp
    // 1) Laden (mit Fortschritt, Leerlauf-Abbruch) und dabei sha256 rechnen
    const res = await this.openAsset(l.url, a, signal)
    const got = await this.download(res, tmp, l.size, signal)
    if (signal.aborted) throw new UpdateError('Update abgebrochen.')
    // 2) Pruefen
    this.phase = 'verifying'
    this.emit()
    if (got.size < l.size) throw new UpdateError(`Download unvollständig (${got.size} von ${l.size} Bytes) – nichts wurde ersetzt, bitte erneut versuchen.`)
    if (got.size !== l.size || got.sha256.toLowerCase() !== l.sha256.toLowerCase()) {
      throw new UpdateError('Prüfsumme stimmt nicht – Download verworfen, nichts wurde ersetzt.')
    }
    if (l.asar) tmp = await this.entpacken(tmp, asarNeu(ownFile), l.asar)
    if (signal.aborted) throw new UpdateError('Update abgebrochen.')
    // 3) Laeuft ein Auftrag: erst danach austauschen
    if (this.deps.isBusy()) {
      this.phase = 'waiting'
      this.afterRun = true
      this.message = 'Update geladen – wird nach dem laufenden Auftrag installiert.'
      this.emit()
      while (this.deps.isBusy() && !signal.aborted) await sleep(this.deps.waitPollMs ?? WAIT_POLL_MS, signal)
      if (signal.aborted) throw new UpdateError('Update abgebrochen.')
    }
    // 4) Austauschen
    this.phase = 'installing'
    this.message = umzug ? 'Forge wird fest installiert und startet neu …' : selected ? `Build ${selected.build} wird installiert, Forge startet neu …` : 'Forge wird aktualisiert und neu gestartet …'
    this.progress = undefined
    this.emit()
    // Welle 36: gewaehlte aeltere Version festhalten (sonst boete die naechste Pruefung sofort wieder den neuesten Build an);
    // den neuesten Build bzw. ein normales Update installieren hebt das Festhalten auf. Scheitert der Austausch: alter Wert zurueck.
    const prevPin = this.pinned()
    const newestKnown = (this.versions ?? []).reduce<AusgabeOderBuild>((n, v) => (vergleicheAusgabe(v.build, n) > 0 ? v.build : n), this.deps.current)
    const nextPin = selected ? pinAfterInstall(selected.build, newestKnown) : 0
    const setPin = (b: number): void => {
      try { if (b !== this.pinned()) this.deps.setPinnedBuild?.(b) } catch (e) { this.log(`Festhalten nicht gespeichert: ${(e as Error).message}`) }
    }
    setPin(nextPin)
    try {
      if (l.weg === 'fruehere') writeFileSync(join(dirname(l.target), FRUEHER_DATEI), JSON.stringify({ v: 1, exe: l.target, build: fresh.manifest.build }))
      if (umzug) try { this.deps.setUmzugGefragt?.() } catch { /* egal */ }
      await this.apply(l, tmp, ownFile)
    } catch (e) {
      setPin(prevPin)
      throw e
    }
  }

  private notWritable(dir: string): string {
    return `Der Ordner ${dir} ist nicht beschreibbar – Forge bitte in einen eigenen Ordner legen (z. B. ${this.deps.platform === 'win32' ? 'Dokumente\\Forge' : '~/Programme'}) und von dort starten.`
  }

  /** Kleiner Patch: gepackte Datei entpacken (nie mehr als angekuendigt), pruefen und neben die laufende app.asar legen. */
  private async entpacken(von: string, nach: string, soll: UpdatePatch['asar']): Promise<string> {
    const roh = await new Promise<Buffer>((ok, nein) => brotliDecompress(readFileSync(von), { maxOutputLength: soll.size }, (e, b) => (e ? nein(e) : ok(b))))
      .catch(() => { throw new UpdateError('Der kleine Patch lässt sich nicht entpacken – nichts wurde ersetzt, bitte später erneut versuchen.') })
    if (roh.length !== soll.size || createHash('sha256').update(roh).digest('hex') !== soll.sha256.toLowerCase()) throw new UpdateError('Prüfsumme des entpackten Patches stimmt nicht – verworfen, nichts wurde ersetzt.')
    this.cleanupTmp()
    this.tmpFile = nach
    let fh: FileHandle | undefined
    try {
      fh = await open(nach, 'w')
      await fh.writeFile(roh)
      await fh.sync() // vor dem Umbenennen wirklich auf der Platte (Stromausfall)
    } catch (e) {
      throw this.patchSchreibfehler(e, dirname(nach))
    } finally { await fh?.close().catch(() => undefined) }
    return nach
  }

  private patchSchreibfehler(e: unknown, ordner: string): UpdateError {
    const c = (e as NodeJS.ErrnoException).code
    return new UpdateError(c === 'ENOSPC' ? 'Nicht genug Speicherplatz für das Update – Platz schaffen und erneut versuchen.'
      : `Forge kann in seinen Programmordner ${ordner} nicht schreiben (${c ?? (e as Error).message}) – nichts wurde ersetzt. Hilft ein neuer Versuch nicht, Forge-Setup.exe von der Release-Seite noch einmal ausführen.`)
  }

  private async openAsset(url: string, a: Ausweis, signal: AbortSignal): Promise<Response> {
    this.checkAssetUrl(url)
    // Zeitlimit nur bis die Antwort beginnt (danach wacht der Leerlauf-Waechter in download); Abbrechen wirkt immer
    const ctl = new AbortController()
    const onAbort = (): void => ctl.abort()
    signal.addEventListener('abort', onAbort, { once: true })
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; ctl.abort() }, this.timeoutMs)
    let res: Response
    try {
      res = await this.anfrage(url, a, 'application/octet-stream', () => ctl.signal)
      if (res.status >= 300 && res.status < 400) res = await this.followRedirect(res, url, ctl.signal, false)
    } catch (e) {
      if (signal.aborted) throw new UpdateError('Update abgebrochen.')
      if (timedOut) throw new UpdateError('GitHub antwortet nicht (Zeitlimit beim Download) – später erneut versuchen.')
      if (e instanceof UpdateError) throw e
      throw new UpdateError(`GitHub ist nicht erreichbar – keine Internetverbindung? (${(e as Error).message})`)
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) {
      signal.removeEventListener('abort', onAbort)
      if (res.status === 404 && (a.token || a.offen)) throw new UpdateError('Die Update-Datei ist im Release nicht mehr vorhanden (inzwischen neu gebaut?) – bitte „Jetzt suchen“ und erneut versuchen.')
      throw this.apiFehler(res, a, 'Download', this.tag)
    }
    return res
  }

  /** Datei schreiben (FileHandle: Fehler wie "Ordner gesperrt"/"Platte voll" werden zu Meldungen statt Absturz/Haengen). */
  private async download(res: Response, file: string, expected: number, signal: AbortSignal): Promise<{ size: number; sha256: string }> {
    if (!res.body) throw new UpdateError('Leere Antwort beim Download.')
    let fh: FileHandle
    try {
      fh = await open(file, 'w', 0o755)
    } catch (e) {
      void res.body.cancel().catch(() => undefined)
      const c = (e as NodeJS.ErrnoException).code
      if (c === 'EACCES' || c === 'EPERM') throw new UpdateError(this.notWritable(dirname(file)))
      throw new UpdateError(`Die Update-Datei ${basename(file)} lässt sich nicht anlegen (${c ?? (e as Error).message}) – ${this.deps.platform === 'win32' ? 'ist sie noch geöffnet oder gesperrt (Virenscanner)? ' : ''}später erneut versuchen.`)
    }
    const hash = createHash('sha256')
    const reader = res.body.getReader()
    let size = 0
    let idle: ReturnType<typeof setTimeout> | null = null
    let stalled = false
    const arm = (): void => {
      if (idle) clearTimeout(idle)
      idle = setTimeout(() => { stalled = true; void reader.cancel().catch(() => undefined) }, DOWNLOAD_IDLE_MS)
    }
    const onAbort = (): void => { void reader.cancel().catch(() => undefined) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      arm()
      for (;;) {
        const { done, value } = await reader.read()
        if (done || signal.aborted || stalled) break
        arm()
        size += value.byteLength
        if (size > expected) throw new UpdateError('Die Datei ist größer als angekündigt – Download verworfen.')
        hash.update(value)
        for (let off = 0; off < value.byteLength;) {
          const { bytesWritten } = await fh.write(value, off, value.byteLength - off)
          off += bytesWritten
        }
        const now = this.now()
        if (now - this.lastProgressAt >= PROGRESS_EVERY_MS) {
          this.lastProgressAt = now
          this.progress = { received: size, total: expected }
          this.emit()
        }
      }
      if (!signal.aborted && !stalled) await fh.sync() // vor dem Umbenennen wirklich auf der Platte (Stromausfall)
    } catch (e) {
      void reader.cancel().catch(() => undefined)
      if (signal.aborted) throw new UpdateError('Update abgebrochen.')
      if (e instanceof UpdateError) throw e
      const c = (e as NodeJS.ErrnoException).code
      if (c === 'ENOSPC') throw new UpdateError('Nicht genug Speicherplatz für das Update – Platz schaffen und erneut versuchen.')
      throw new UpdateError(`Download unterbrochen: ${(e as Error).message}`)
    } finally {
      if (idle) clearTimeout(idle)
      signal.removeEventListener('abort', onAbort)
      await fh.close().catch(() => undefined)
    }
    if (signal.aborted) throw new UpdateError('Update abgebrochen.')
    if (stalled) throw new UpdateError(`Der Download hängt (${Math.round(DOWNLOAD_IDLE_MS / 1000)} s ohne Daten) – später erneut versuchen.`)
    this.progress = { received: size, total: expected }
    return { size, sha256: hash.digest('hex') }
  }

  /** Austausch je Plattform; danach beendet sich Forge (Linux startet die neue Datei, Windows das Hilfsskript). */
  private async apply(l: Ladung, tmp: string, ownFile: string): Promise<void> {
    const target = l.target
    if (this.deps.platform === 'win32') {
      const script = l.weg === 'patch' ? patchSkript(ownFile) : join(this.deps.tempDir(), `forge-update-${randomBytes(4).toString('hex')}.cmd`)
      if (l.weg !== 'patch') writeFileSync(script, l.weg === 'setup' ? windowsSetupScript() : windowsReplaceScript(), 'utf8')
      // Setup: --updated laesst Verknuepfungen in Ruhe und legt die alte Fassung zurueck, wenn der Austausch scheitert; die erste
      // Installation legt Startmenue und Desktop-Symbol an
      const FORGE_UPD_ERR = join(this.deps.dataDir?.() ?? this.deps.tempDir(), FEHLER_DATEI)
      const extra: Record<string, string> = l.weg === 'setup' ? { FORGE_UPD_ALT: ownFile, FORGE_UPD_ERR, FORGE_UPD_ARGS: ownFile === target ? '--updated' : '' }
        : l.weg === 'patch' ? { ...patchUmgebung(ownFile, dirname(FORGE_UPD_ERR)) } : {}
      const { cmd, args } = windowsReplaceCommand(script)
      const verwerfen = (): void => { for (const f of [script, ...(l.weg === 'patch' ? [asarAlt(ownFile)] : [])]) try { unlinkSync(f) } catch { /* egal */ } }
      if (l.weg === 'patch') try { asarSichern(ownFile, windowsPatchScript()) } catch (e) { verwerfen(); throw this.patchSchreibfehler(e, dirname(target)) }
      let code: number | null
      try {
        // Erst beenden, wenn Stufe 1 die zweite Stufe gestartet hat und selbst fertig ist - sonst risse das Beenden von Forge
        // Stufe 1 mit (Job-Objekt) und nichts wuerde ersetzt.
        code = await Promise.race([
          this.deps.spawnHelper(cmd, args, { FORGE_UPD_SRC: tmp, FORGE_UPD_DST: target, FORGE_UPD_PID: String(this.deps.pid ?? process.pid), FORGE_UPD_SCRIPT: script, ...extra }, l.weg === 'setup' || l.weg === 'patch' ? this.deps.tempDir() : dirname(target)),
          sleep(HELPER_START_TIMEOUT_MS).then(() => null)
        ])
      } catch (e) {
        verwerfen()
        throw new UpdateError(`Das Windows-Hilfsskript ließ sich nicht starten (${(e as Error).message}) – Forge.exe bitte von Hand ersetzen (Release-Seite).`)
      }
      if (code !== null && code !== 0) {
        verwerfen()
        throw new UpdateError(`Das Windows-Hilfsskript ist fehlgeschlagen (Code ${code}) – Forge.exe bitte von Hand ersetzen (Release-Seite).`)
      }
      this.tmpFile = null // gehoert jetzt dem Hilfsskript
      this.log(`Windows: ${basename(tmp)} ersetzt ${basename(target)} nach dem Beenden`)
    } else {
      chmodSync(tmp, 0o755)
      renameSync(tmp, target) // gleiches Laufwerk -> atomar; das laufende AppImage bleibt bis zum Beenden eingehaengt
      this.tmpFile = null
      this.log(`Linux: ${basename(target)} ersetzt, Neustart`)
      this.deps.relaunch(target)
    }
    this.deps.quit()
  }
}

export { cleanChildEnv, helperSpawnOptions, windowsReplaceCommand }
