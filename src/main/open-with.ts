// Welle 18 (Paket D, eigene Idee 15): "Mit Forge oeffnen" im Datei-Explorer bzw. Dateimanager (Einstellung ui.openWithForge,
// Standard aus). Startet Forge mit "--forge-open-folder <Ordner>"; laeuft Forge schon, reicht der Single-Instance-Lock den
// Ordner an das offene Fenster weiter (neuer Chat-Entwurf in diesem Ordner).
// - Windows: Kontextmenue fuer Ordner und Ordner-Hintergrund unter HKCU\Software\Classes (kein Administrator noetig).
//   reg.exe mit vollem System32-Pfad, execFile OHNE Shell (Pfade mit Leerzeichen/Umlauten gehen als ein Argument durch).
//   Befehl = Pfad der portablen Forge.exe (PORTABLE_EXECUTABLE_FILE), sonst der laufenden exe, in Anfuehrungszeichen.
// - Linux: Dateien im Benutzerordner (~/.local/share), je erkanntem Dateimanager: Nautilus/Dateien (Skript), Dolphin
//   (Servicemenue = .desktop-Datei mit Aktion), Nemo (Aktion). Bewusst KEINE MimeType=inode/directory in einer Programm-
//   .desktop-Datei - sonst koennte Forge zum Standardprogramm fuer Ordner werden (xdg-open). Befehl = AppImage bzw. Programm.
// Beim Ausschalten entfernt Forge nur Eintraege mit seiner Kennung. Ohne Electron-Import (execFile/Dateisystem einschiebbar).
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { windowsSystemTool } from '../core/platform'
import { renameOverSync, tmpName } from '../core/fs-atomic'
import { parseRegSz, type ExecFileLike } from './gpu-win'
import { OPEN_FOLDER_FLAG } from './launch-args'
import { ICON_MARKER, encodePng, forgeIconRgba } from './tray-icon'

export const OPEN_WITH_LABEL = 'Mit Forge öffnen'
/** Eigene Schluessel (eindeutig, App-ID wie in electron-builder.yml): Rechtsklick auf einen Ordner bzw. in einen Ordner (Hintergrund). */
export const WIN_MENU_VERB = 'app.forge.desktop'
const WIN_MENU_ROOTS = ['HKCU\\Software\\Classes\\Directory\\shell', 'HKCU\\Software\\Classes\\Directory\\Background\\shell']
export const winMenuKeys = (verb: string = WIN_MENU_VERB): string[] => WIN_MENU_ROOTS.map((r) => `${r}\\${verb}`)
/** Dateien von Forge unter einem anderen Namen. Geloescht wird nur, was auch Forges Kennung traegt. */
const OTHER_FILE = /-ordner\.(desktop|nemo_action|png)$/
/** Kennung in jeder Linux-Datei (nur Dateien mit Kennung werden ersetzt bzw. beim Ausschalten entfernt). */
export const LINUX_MARKER = ICON_MARKER

/** Programm + feste Argumente, die vor "--forge-open-folder <Ordner>" stehen. */
export interface LaunchTarget { exe: string; args: string[] }

/** Ergebnis: written = eingetragen/aktualisiert, unchanged = stimmte schon, removed = entfernt, absent = aus und nichts da,
 *  skipped = nicht moeglich (Entwicklungsstart, anderes System, kein Dateimanager), error = Schreiben fehlgeschlagen. */
export type OpenWithResult = 'written' | 'unchanged' | 'removed' | 'absent' | 'skipped' | 'error'

export interface OpenWithReport {
  result: OpenWithResult
  /** Wo der Eintrag steht (Anzeige in den Einstellungen), z. B. ["Explorer"] oder ["Dateien (Nautilus)", "Dolphin"]. */
  targets: string[]
  message: string
}

/**
 * Was der Eintrag startet. Nur die gebaute App (gepackt): im Entwicklungsstart waere execPath das gemeinsame electron und der
 * Single-Instance-Lock ist dort aus. Windows: die portable Forge.exe (die laufende liegt nur entpackt im Temp-Ordner).
 * Linux: das AppImage (APPIMAGE) bzw. das Programm (deb, tar.gz); --no-sandbox nur, wenn Forge selbst so laeuft.
 */
export function launchTarget(o: { platform: string; packaged: boolean; execPath: string; env: Record<string, string | undefined>; noSandbox?: boolean }): LaunchTarget | null {
  if (!o.packaged) return null
  if (o.platform === 'win32') {
    const exe = (o.env['PORTABLE_EXECUTABLE_FILE'] || o.execPath || '').trim()
    return /^([A-Za-z]:[\\/]|[\\/]{2})/.test(exe) && !/["\r\n]/.test(exe) ? { exe, args: [] } : null
  }
  if (o.platform === 'linux') {
    const exe = (o.env['APPIMAGE'] || o.execPath || '').trim()
    return exe.startsWith('/') && !/[\r\n\0]/.test(exe) ? { exe, args: o.noSandbox ? ['--no-sandbox'] : [] } : null
  }
  return null
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

/** Ein Argument fuer eine Windows-Befehlszeile (Regeln von CommandLineToArgvW): bei Leerzeichen in Anfuehrungszeichen. */
export function winQuoteArg(a: string): string {
  if (a && !/[\s"]/.test(a)) return a
  // Backslashes vor einem Anfuehrungszeichen bzw. vor dem schliessenden Anfuehrungszeichen verdoppeln
  return '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"'
}

/** Befehl im Registry-Eintrag: "<Forge.exe>" [Argumente] --forge-open-folder "%V" (Ordner zuletzt, s. launch-args.ts). */
export function winMenuCommand(t: LaunchTarget): string {
  return [`"${t.exe}"`, ...t.args.map(winQuoteArg), OPEN_FOLDER_FLAG, '"%V"'].join(' ')
}
export const winMenuIcon = (t: LaunchTarget): string => `"${t.exe}",0`

const defaultExec: ExecFileLike = (file, args, opts, cb) => {
  execFile(file, args, { ...opts, encoding: 'utf8' }, (err, stdout, stderr) => cb(err, String(stdout ?? ''), String(stderr ?? '')))
}

function run(exec: ExecFileLike, file: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    try {
      exec(file, args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve({ ok: !err, stdout: stdout ?? '' }))
    } catch {
      resolve({ ok: false, stdout: '' })
    }
  })
}

/** reg.exe gibt Umlaute in der OEM-Codepage aus (kommt als Ersatzzeichen an) - Vergleich nur ueber druckbares ASCII. */
const asciiKey = (s: string): string => s.replace(/[^\x20-\x7e]/g, '?')
/** Forges Beschriftung, das ö in jeder Form, in der reg.exe es ausgibt. */
const OWN_LABEL = /^Mit Forge .{1,3}ffnen$/

/** Forges Eintraege unter einem anderen Schluessel entfernen - sonst stuende "Mit Forge öffnen" doppelt da. Erkannt am Inhalt: Forges
 *  Beschriftung und Forges Startangabe. Meldet, ob es welche gab. nur = bloss diese Schluessel ansehen (Tests auf echtem Windows). */
export async function removeOldWinMenus(exec: ExecFileLike = defaultExec, reg: string = windowsSystemTool('reg'), nur?: RegExp): Promise<boolean> {
  let removed = false
  for (const root of WIN_MENU_ROOTS) {
    const names = (await run(exec, reg, ['query', root])).stdout.split(/\r?\n/)
      .filter((l) => /^HKEY_CURRENT_USER\\/i.test(l)).map((l) => l.trim().slice(l.lastIndexOf('\\') + 1))
    for (const name of names.filter((n) => n && n !== WIN_MENU_VERB && (!nur || nur.test(n)))) {
      const q = await run(exec, reg, ['query', `${root}\\${name}\\command`, '/ve'])
      if (!q.ok || !q.stdout.includes(OPEN_FOLDER_FLAG)) continue
      const l = await run(exec, reg, ['query', `${root}\\${name}`, '/ve'])
      if (l.ok && OWN_LABEL.test(parseRegSz(l.stdout) ?? '') && (await run(exec, reg, ['delete', `${root}\\${name}`, '/f'])).ok) removed = true
    }
  }
  return removed
}

/** Kontextmenue eintragen (an) bzw. Forges Schluessel entfernen (aus). Wirft nie. */
export async function applyWinOpenWith(o: {
  enabled: boolean
  target: LaunchTarget | null
  exec?: ExecFileLike
  env?: Record<string, string | undefined>
  verb?: string
}): Promise<OpenWithResult> {
  try {
    const exec = o.exec ?? defaultExec
    const reg = windowsSystemTool('reg', o.env)
    const keys = winMenuKeys(o.verb)
    if (o.enabled) {
      if (!o.target) return 'skipped'
      if (!o.verb) await removeOldWinMenus(exec, reg)
      const cmd = winMenuCommand(o.target)
      let same = true
      for (const k of keys) {
        const q = await run(exec, reg, ['query', `${k}\\command`, '/ve'])
        const cur = q.ok ? parseRegSz(q.stdout) : null
        if (cur === null || asciiKey(cur) !== asciiKey(cmd)) { same = false; break }
      }
      if (same) return 'unchanged'
      for (const k of keys) {
        const steps: string[][] = [
          ['add', k, '/ve', '/t', 'REG_SZ', '/d', OPEN_WITH_LABEL, '/f'],
          ['add', k, '/v', 'Icon', '/t', 'REG_SZ', '/d', winMenuIcon(o.target), '/f'],
          ['add', `${k}\\command`, '/ve', '/t', 'REG_SZ', '/d', cmd, '/f']
        ]
        for (const args of steps) if (!(await run(exec, reg, args)).ok) return 'error'
      }
      return 'written'
    }
    let removed = !o.verb && (await removeOldWinMenus(exec, reg))
    for (const k of keys) {
      if (!(await run(exec, reg, ['query', k])).ok) continue // Exit-Code 1 = Schluessel fehlt
      if (!(await run(exec, reg, ['delete', k, '/f'])).ok) return 'error'
      removed = true
    }
    return removed ? 'removed' : 'absent'
  } catch {
    return 'error'
  }
}

// ---------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------

export type FileManager = 'nautilus' | 'dolphin' | 'nemo'
export const FILE_MANAGER_LABELS: Record<FileManager, string> = { nautilus: 'Dateien (Nautilus)', dolphin: 'Dolphin', nemo: 'Nemo' }
const FM_BINARIES: Record<FileManager, string[]> = { nautilus: ['nautilus'], dolphin: ['dolphin'], nemo: ['nemo'] }
const FM_DESKTOP_FILES: Record<FileManager, string[]> = {
  nautilus: ['org.gnome.Nautilus.desktop'], dolphin: ['org.kde.dolphin.desktop'], nemo: ['nemo.desktop']
}

/** Benutzer-Datenordner: $XDG_DATA_HOME bzw. ~/.local/share. */
export function xdgDataHome(env: Record<string, string | undefined>, home: string): string {
  const x = (env['XDG_DATA_HOME'] ?? '').trim()
  return x.startsWith('/') ? x : join(home, '.local', 'share')
}

/** Welche Dateimanager gibt es? (Programm im PATH oder deren .desktop-Datei in den Programmordnern) */
export function detectFileManagers(env: Record<string, string | undefined>, home: string, exists: (p: string) => boolean = existsSync): FileManager[] {
  const bins = (env['PATH'] ?? '').split(delimiter).filter((d) => d.startsWith('/'))
  const dataDirs = [xdgDataHome(env, home), ...(env['XDG_DATA_DIRS'] || '/usr/local/share:/usr/share').split(':').filter((d) => d.startsWith('/')), '/var/lib/flatpak/exports/share']
  return (Object.keys(FM_BINARIES) as FileManager[]).filter((fm) =>
    FM_BINARIES[fm].some((b) => bins.some((d) => exists(join(d, b)))) ||
    FM_DESKTOP_FILES[fm].some((f) => dataDirs.some((d) => exists(join(d, 'applications', f))))
  )
}

/** Argument fuer Exec= einer .desktop-Datei (freedesktop: Anfuehrungszeichen, \\ " ` $ maskieren, danach String-Escapes, % -> %%). */
export function desktopExecArg(a: string): string {
  if (/^[A-Za-z0-9_\-./,:+=@]+$/.test(a)) return a
  const quoted = '"' + a.replace(/([\\"`$])/g, '\\$1') + '"'
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')
}

/** Argument fuer eine POSIX-Shell (einfache Anfuehrungszeichen). */
export function shellQuote(a: string): string {
  return /^[A-Za-z0-9_\-./,:+=@]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`
}

export interface LinuxEntryFile { fm: FileManager | 'icon'; path: string; content: string | Buffer; mode: number }

/** Name der eigenen Dateien und des Symbols. */
export const ICON_NAME = `${WIN_MENU_VERB}-ordner`

/** Dateien fuer die erkannten Dateimanager (plus Symbol im Benutzer-Symbolordner). */
export function linuxEntryFiles(t: LaunchTarget, dataHome: string, fms: FileManager[]): LinuxEntryFile[] {
  const head = `${LINUX_MARKER}: „${OPEN_WITH_LABEL}“ (Forge → Einstellungen → Allgemein). Beim Ausschalten entfernt Forge diese Datei wieder.`
  const out: LinuxEntryFile[] = []
  if (fms.includes('nautilus')) {
    out.push({
      fm: 'nautilus', path: join(dataHome, 'nautilus', 'scripts', OPEN_WITH_LABEL), mode: 0o755,
      content: [
        '#!/bin/sh',
        `# ${head}`,
        '# Dateien (Nautilus): Rechtsklick auf einen Ordner → Skripte → Mit Forge öffnen.',
        'ziel=$(printf \'%s\\n\' "$NAUTILUS_SCRIPT_SELECTED_FILE_PATHS" | head -n 1)',
        '[ -n "$ziel" ] || ziel="${1:-$PWD}"',
        'case "$ziel" in /*) ;; *) ziel="$PWD/$ziel" ;; esac',
        `exec ${[t.exe, ...t.args, OPEN_FOLDER_FLAG].map(shellQuote).join(' ')} "$ziel"`,
        ''
      ].join('\n')
    })
  }
  if (fms.includes('dolphin')) {
    out.push({
      fm: 'dolphin', path: join(dataHome, 'kio', 'servicemenus', `${ICON_NAME}.desktop`), mode: 0o755,
      content: [
        `# ${head}`,
        '[Desktop Entry]',
        'Type=Service',
        'MimeType=inode/directory;',
        'Actions=forgeOrdnerOeffnen;',
        'X-KDE-ServiceTypes=KonqPopupMenu/Plugin',
        'X-KDE-Priority=TopLevel',
        '',
        '[Desktop Action forgeOrdnerOeffnen]',
        `Name=${OPEN_WITH_LABEL}`,
        `Icon=${ICON_NAME}`,
        `Exec=${[t.exe, ...t.args, OPEN_FOLDER_FLAG].map(desktopExecArg).join(' ')} %f`,
        ''
      ].join('\n')
    })
  }
  if (fms.includes('nemo')) {
    out.push({
      fm: 'nemo', path: join(dataHome, 'nemo', 'actions', `${ICON_NAME}.nemo_action`), mode: 0o644,
      content: [
        `# ${head}`,
        '[Nemo Action]',
        `Name=${OPEN_WITH_LABEL}`,
        'Comment=Ordner als neuen Chat in Forge öffnen',
        `Exec=${[t.exe, ...t.args, OPEN_FOLDER_FLAG].map(shellQuote).join(' ')} %F`,
        `Icon-Name=${ICON_NAME}`,
        'Selection=s',
        'Extensions=dir;',
        'Quote=double',
        ''
      ].join('\n')
    })
  }
  if (out.length) {
    out.push({ fm: 'icon', path: join(dataHome, 'icons', 'hicolor', '64x64', 'apps', `${ICON_NAME}.png`), mode: 0o644, content: encodePng(forgeIconRgba(64), 64, 64, LINUX_MARKER) })
  }
  return out
}

/** Alle Pfade, die Forge je anlegt (zum Entfernen - auch fuer inzwischen deinstallierte Dateimanager). */
export function allLinuxEntryPaths(dataHome: string): string[] {
  return linuxEntryFiles({ exe: '/x', args: [] }, dataHome, ['nautilus', 'dolphin', 'nemo']).map((f) => f.path)
}

export interface LinuxFs {
  exists(p: string): boolean
  read(p: string): Buffer
  write(p: string, data: string | Buffer, mode: number): void
  remove(p: string): void
  mode(p: string): number
  list(dir: string): string[]
}

export const nodeLinuxFs: LinuxFs = {
  exists: (p) => existsSync(p),
  read: (p) => readFileSync(p),
  write: (p, data, mode) => {
    mkdirSync(dirname(p), { recursive: true })
    const tmp = tmpName(p)
    try {
      writeFileSync(tmp, data, { mode })
    } catch (e) {
      try { unlinkSync(tmp) } catch { /* nie angelegt */ }
      throw e
    }
    renameOverSync(tmp, p)
    chmodSync(p, mode)
  },
  remove: (p) => unlinkSync(p),
  mode: (p) => statSync(p).mode & 0o777,
  list: (dir) => { try { return readdirSync(dir) } catch { return [] } }
}

const ours = (fs: LinuxFs, p: string): boolean => {
  try {
    return fs.read(p).includes(LINUX_MARKER)
  } catch {
    return false
  }
}

/** Dateien mit Forges Kennung unter einem anderen Namen entfernen (das Nautilus-Skript hiess schon immer so wie heute). */
function removeOldLinuxFiles(fs: LinuxFs, dataHome: string): boolean {
  let removed = false
  for (const dir of new Set(allLinuxEntryPaths(dataHome).map((p) => dirname(p)))) {
    for (const n of fs.list(dir)) if (OTHER_FILE.test(n) && !n.startsWith(`${ICON_NAME}.`) && ours(fs, join(dir, n))) { fs.remove(join(dir, n)); removed = true }
  }
  return removed
}

/** Linux: Eintraege schreiben (an) bzw. Forges Dateien entfernen (aus). Fremde Dateien gleichen Namens bleiben unberuehrt. */
export function applyLinuxOpenWith(o: {
  enabled: boolean
  target: LaunchTarget | null
  dataHome: string
  fileManagers: FileManager[]
  fs?: LinuxFs
}): { result: OpenWithResult; targets: FileManager[]; foreign: string[] } {
  const fs = o.fs ?? nodeLinuxFs
  try {
    if (!o.enabled) {
      let removed = removeOldLinuxFiles(fs, o.dataHome)
      for (const p of allLinuxEntryPaths(o.dataHome)) {
        if (fs.exists(p) && ours(fs, p)) { fs.remove(p); removed = true }
      }
      return { result: removed ? 'removed' : 'absent', targets: [], foreign: [] }
    }
    if (o.target) removeOldLinuxFiles(fs, o.dataHome)
    if (!o.target || !o.fileManagers.length) return { result: 'skipped', targets: [], foreign: [] }
    let written = false
    const targets: FileManager[] = []
    const foreign: string[] = []
    for (const f of linuxEntryFiles(o.target, o.dataHome, o.fileManagers)) {
      const data = typeof f.content === 'string' ? Buffer.from(f.content, 'utf8') : f.content
      if (fs.exists(f.path)) {
        if (!ours(fs, f.path)) { foreign.push(f.path); continue } // Datei des Benutzers gleichen Namens: nie ueberschreiben
        if (fs.read(f.path).equals(data) && fs.mode(f.path) === f.mode) { if (f.fm !== 'icon') targets.push(f.fm); continue }
      }
      fs.write(f.path, data, f.mode)
      written = true
      if (f.fm !== 'icon') targets.push(f.fm)
    }
    if (!targets.length) return { result: 'error', targets, foreign }
    return { result: written ? 'written' : 'unchanged', targets, foreign }
  } catch {
    return { result: 'error', targets: [], foreign: [] }
  }
}

/** Deutsche Zeile fuer die Einstellungen. */
export function openWithMessage(platform: string, r: OpenWithResult, targets: string[], extra = '', enabled = true): string {
  const where = targets.join(', ')
  const how = platform === 'win32'
    ? 'Rechtsklick auf einen Ordner (Windows 11: „Weitere Optionen anzeigen“) → „Mit Forge öffnen“.'
    : 'Rechtsklick auf einen Ordner → „Mit Forge öffnen“ (Dateien/Nautilus: unter „Skripte“).'
  switch (r) {
    case 'written':
    case 'unchanged':
      return `Eingetragen${where ? ` für ${where}` : ''}. ${how}${extra}`
    case 'removed':
      return 'Eintrag entfernt.'
    case 'absent':
      return 'Aus – kein Eintrag im Dateimanager.'
    case 'skipped':
      return platform === 'win32' || platform === 'linux'
        ? `Nicht verfügbar: ${extra || 'nur in der gebauten Forge-Version (nicht beim Start aus dem Quelltext).'}`
        : 'Nicht verfügbar auf diesem System.'
    default:
      return `${enabled ? 'Eintragen' : 'Entfernen'} fehlgeschlagen.${extra}`
  }
}
