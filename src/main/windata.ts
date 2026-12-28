// Linux: Forge-Daten auf der Windows-Partition finden, Partition einbinden, Nur-Lesen erkennen, fstab-Zeile vorbereiten.
// Gemeinsamer Ort fuer beide Systeme ist der Windows-Datenordner selbst (C:\Users\<name>\AppData\Roaming\Forge) - unter
// Windows aendert sich damit nichts. Bewusst OHNE Electron: Befehle (lsblk, udisksctl) laufen ueber einen injizierbaren
// Runner, Dateisystem-Zugriffe nur lesend (bis auf den Schreibtest) - mit Temp-Ordnern und gemockter lsblk-Ausgabe testbar.
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { NtfsPartition, PathMapRule, WinDataCandidate, WinDriveSuggestion, FstabPlan } from '../core/types'
import { pathStyle, normPosix } from '../core/paths/map'
import { isWritable, readRoots, type PointerInfo } from './datadir'
import { countData } from './datamerge'

// ---------------------------------------------------------------------------
// Befehle
// ---------------------------------------------------------------------------

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  /** z. B. ENOENT = Programm fehlt */
  error?: string
}
export type Runner = (cmd: string, args: string[], timeoutMs: number) => RunResult
/** Wie Runner, aber ohne den Main-Prozess zu blockieren (Passwortabfrage kann dauern). */
export type AsyncRunner = (cmd: string, args: string[], timeoutMs: number) => Promise<RunResult>

/** Standard-Runner: spawnSync ohne Shell (Argumente werden nie von einer Shell ausgewertet). */
export const runSync: Runner = (cmd, args, timeoutMs) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } })
  return {
    code: r.status,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    ...(r.error ? { error: (r.error as NodeJS.ErrnoException).code ?? r.error.message } : {})
  }
}

export const runAsync: AsyncRunner = (cmd, args, timeoutMs) =>
  new Promise((res) => {
    execFile(cmd, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null
      res({
        code: e ? (typeof e.code === 'number' ? e.code : null) : 0,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        ...(e && typeof e.code === 'string' ? { error: e.code } : e && e.killed ? { error: 'ETIMEDOUT' } : {})
      })
    })
  })

// ---------------------------------------------------------------------------
// lsblk / /proc/self/mounts
// ---------------------------------------------------------------------------

export const LSBLK_ARGS = ['-J', '-b', '-o', 'NAME,PATH,FSTYPE,LABEL,UUID,MOUNTPOINT,SIZE,TYPE']

interface LsblkNode {
  name?: string
  path?: string
  fstype?: string | null
  label?: string | null
  uuid?: string | null
  mountpoint?: string | null
  mountpoints?: (string | null)[]
  size?: number | string | null
  type?: string
  children?: LsblkNode[]
}

/** Ausgabe von `lsblk -J ...` flach machen; nur Partitionen mit Dateisystem. Kaputte Ausgabe = leere Liste. */
export function parseLsblk(text: string): NtfsPartition[] {
  let j: { blockdevices?: LsblkNode[] }
  try {
    j = JSON.parse(text) as { blockdevices?: LsblkNode[] }
  } catch {
    return []
  }
  const out: NtfsPartition[] = []
  const walk = (n: LsblkNode): void => {
    if (n.fstype) {
      const mp = n.mountpoint ?? n.mountpoints?.find((m): m is string => !!m) ?? null
      out.push({
        device: n.path || `/dev/${n.name ?? ''}`,
        fstype: String(n.fstype),
        label: n.label ?? '',
        uuid: n.uuid ?? '',
        size: Number(n.size ?? 0) || 0,
        mountpoint: mp && mp !== '[SWAP]' ? mp : null,
        bitlocker: /^bitlocker$/i.test(String(n.fstype))
      })
    }
    for (const c of n.children ?? []) walk(c)
  }
  for (const n of j.blockdevices ?? []) walk(n)
  return out
}

/** NTFS (oder BitLocker) = Windows-Partition. */
export const isWindowsFs = (p: NtfsPartition): boolean => /^(ntfs|ntfs3|ntfs-3g|fuseblk)$/i.test(p.fstype) || p.bitlocker

/** Kleine Partitionen (Wiederherstellung, EFI, „Reserviert“) nie automatisch einbinden. */
export const MIN_MOUNT_BYTES = 2 * 1024 ** 3

export function windowsPartitions(lsblkJson: string): NtfsPartition[] {
  return parseLsblk(lsblkJson).filter(isWindowsFs)
}

export interface MountEntry {
  device: string
  mount: string
  fstype: string
  options: string[]
}

/** /proc/self/mounts lesen (Leerzeichen im Pfad stehen dort als \040). */
export function parseMounts(text: string): MountEntry[] {
  const un = (s: string): string => s.replace(/\\([0-7]{3})/g, (_m, o: string) => String.fromCharCode(parseInt(o, 8)))
  return text
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => f.length >= 4)
    .map(([device, mount, fstype, opts]) => ({ device: un(device!), mount: un(mount!), fstype: fstype!, options: opts!.split(',') }))
}

export function readMountsText(): string {
  try {
    return readFileSync('/proc/self/mounts', 'utf8')
  } catch {
    return ''
  }
}

/** Ist der Einhaengepunkt (oder der Ordner darin) nur lesbar eingebunden? */
export function isReadOnlyMount(dir: string, mounts: MountEntry[]): boolean {
  const m = mountOf(dir, mounts)
  return !!m && m.options.includes('ro')
}

/** Laengster Einhaengepunkt, unter dem dir liegt. */
export function mountOf(dir: string, mounts: MountEntry[]): MountEntry | null {
  const d = normPosix(dir)
  let best: MountEntry | null = null
  for (const m of mounts) {
    const mp = normPosix(m.mount)
    if (d === mp || d.startsWith(mp === '/' ? '/' : mp + '/')) if (!best || mp.length > normPosix(best.mount).length) best = m
  }
  return best
}

// ---------------------------------------------------------------------------
// Forge-Daten auf eingebundenen Partitionen finden
// ---------------------------------------------------------------------------

/** Typische Einhaengeorte unter Linux: /media/<du> (Ubuntu), /run/media/<du> (Fedora/Arch), /mnt. */
export function scanRoots(user: string): string[] {
  return [`/media/${user}`, `/run/media/${user}`, '/mnt', '/media']
}

const listDirs = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => join(dir, e.name))
  } catch {
    return []
  }
}

/** Kandidaten fuer Partitions-Wurzeln: Unterordner der Einhaengeorte, die Orte selbst und bekannte Einhaengepunkte. */
export function mountCandidates(roots: readonly string[], partitions: readonly NtfsPartition[] = []): string[] {
  const out: string[] = []
  const add = (p: string): void => {
    if (p && !out.includes(p)) out.push(p)
  }
  for (const p of partitions) if (p.mountpoint) add(p.mountpoint)
  for (const r of roots) {
    add(r)
    for (const d of listDirs(r)) add(d)
  }
  return out
}

/** Eintrag in einem Ordner ohne Gross/Klein suchen (NTFS: "Users", "AppData" ...). */
function childCi(dir: string, name: string): string | null {
  const exact = join(dir, name)
  if (existsSync(exact)) return exact
  try {
    const hit = readdirSync(dir).find((e) => e.toLowerCase() === name.toLowerCase())
    return hit ? join(dir, hit) : null
  } catch {
    return null
  }
}

const SKIP_USERS = new Set(['public', 'default', 'default user', 'all users', 'defaultapppool', 'wdagutilityaccount'])

/** Sieht ein Ordner wie ein Forge-Datenordner aus (settings.json oder memory/)? */
export function looksLikeForgeDir(dir: string): boolean {
  return existsSync(join(dir, 'settings.json')) || existsSync(join(dir, 'memory'))
}

export interface FoundForgeDir {
  dir: string
  mount: string
  winUser: string
}

/** <Wurzel>/Users/<name>/AppData/Roaming/Forge mit settings.json oder memory/ suchen. */
export function findForgeDirs(mounts: readonly string[]): FoundForgeDir[] {
  const out: FoundForgeDir[] = []
  for (const m of mounts) {
    const users = childCi(m, 'Users')
    if (!users) continue
    for (const u of listDirs(users)) {
      const name = u.slice(users.length + 1)
      if (SKIP_USERS.has(name.toLowerCase())) continue
      const appData = childCi(u, 'AppData')
      const roaming = appData && childCi(appData, 'Roaming')
      const forge = roaming && childCi(roaming, 'Forge')
      if (!forge || !looksLikeForgeDir(forge)) continue
      let real = forge
      try {
        real = realpathSync(forge)
      } catch {
        /* bleibt */
      }
      if (out.some((o) => o.dir === real)) continue
      out.push({ dir: real, mount: m, winUser: name })
    }
  }
  return out
}

/** Windows-Laufwerk der Partition mit dem Datenordner: aus datadir-roots.json (Windows hat ihn sich gemerkt), sonst C:. */
export function systemLetter(forgeDir: string): string {
  const w = readRoots(forgeDir)['win32']
  const m = w ? /^([A-Za-z]):/.exec(w) : null
  return m ? m[1]!.toUpperCase() + ':' : 'C:'
}

/** Pfad des Datenordners unter Windows (fuer die Anzeige): C:\Users\<name>\AppData\Roaming\Forge. */
export function winDirFor(forgeDir: string, mount: string, letter: string): string {
  const rel = relative(mount, forgeDir).split(sep).join('\\')
  return `${letter}\\${rel}`
}

// ---------------------------------------------------------------------------
// Weitere Laufwerke (D:, E: ...) zuordnen
// ---------------------------------------------------------------------------

/** Alle absoluten Windows-Pfade aus settings.json und projects.json (Wissensquellen, Projekte, Lernordner ...). */
export function collectWinPaths(forgeDir: string): string[] {
  const out = new Set<string>()
  const walk = (v: unknown, depth: number): void => {
    if (depth > 8) return
    if (typeof v === 'string') {
      if (pathStyle(v) === 'windows' && /^[A-Za-z]:/.test(v)) out.add(v)
    } else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1)
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1)
  }
  for (const f of ['settings.json', 'projects.json']) {
    try {
      walk(JSON.parse(readFileSync(join(forgeDir, f), 'utf8')), 0)
    } catch {
      /* fehlt */
    }
  }
  return [...out]
}

const existsCi = (base: string, rest: string): boolean => {
  let cur = base
  for (const part of rest.split(/[\\/]+/).filter(Boolean)) {
    const next = childCi(cur, part)
    if (!next) return false
    cur = next
  }
  return true
}

/**
 * Vorschlag je weiterem Laufwerk: die eingebundene Partition, auf der die gespeicherten Pfade wirklich existieren.
 * Eindeutig -> mount gesetzt; sonst null (Auswahl im Dialog, options = alle anderen Partitionen).
 */
export function suggestDrives(forgeDir: string, mainLetter: string, mainMount: string, otherMounts: readonly { mount: string; label: string }[]): WinDriveSuggestion[] {
  const byLetter = new Map<string, string[]>()
  for (const p of collectWinPaths(forgeDir)) {
    const letter = p.slice(0, 1).toUpperCase() + ':'
    if (letter === mainLetter.toUpperCase()) continue
    const l = byLetter.get(letter) ?? []
    if (l.length < 12) l.push(p)
    byLetter.set(letter, l)
  }
  const others = otherMounts.filter((m) => normPosix(m.mount) !== normPosix(mainMount))
  const options = others.map((m) => m.mount)
  const out: WinDriveSuggestion[] = []
  for (const [letter, samples] of [...byLetter.entries()].sort()) {
    const scored = others
      .map((m) => ({ m, s: samples.filter((p) => existsCi(m.mount, p.slice(2))).length }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
    let mount: string | null = null
    if (scored.length === 1 || (scored.length > 1 && scored[0]!.s > scored[1]!.s)) mount = scored[0]!.m.mount
    else if (!scored.length) {
      // Bezeichnung wie "D" oder "Daten (D:)"
      const byLabel = others.filter((m) => new RegExp(`(^|[^A-Za-z])${letter[0]}(:|\\)|$)`, 'i').test(m.label.trim()))
      if (byLabel.length === 1) mount = byLabel[0]!.mount
      else if (others.length === 1 && byLetter.size === 1) mount = others[0]!.mount
    }
    out.push({ letter, mount, options, samples: samples.slice(0, 3) })
  }
  return out
}

/** Regeln fuer die Pfad-Zuordnung: Laufwerk der Datenpartition + gewaehlte weitere Laufwerke. */
export function driveRules(mainLetter: string, mainMount: string, drives: readonly { letter: string; mount: string | null }[]): PathMapRule[] {
  const rules: PathMapRule[] = [{ windows: `${mainLetter}\\`, linux: normPosix(mainMount) }]
  for (const d of drives) if (d.mount && /^[A-Za-z]:$/.test(d.letter)) rules.push({ windows: `${d.letter.toUpperCase()}\\`, linux: normPosix(d.mount) })
  return rules
}

// ---------------------------------------------------------------------------
// Kandidaten aufbereiten (Anzahl Wissenspunkte/Chats, schreibbar?)
// ---------------------------------------------------------------------------

export function describeCandidate(
  found: FoundForgeDir,
  partitions: readonly NtfsPartition[],
  mounts: MountEntry[],
  activeDirs: readonly string[],
  writable: (dir: string) => boolean = isWritable
): WinDataCandidate {
  const part = partitions.find((p) => p.mountpoint && normPosix(p.mountpoint) === normPosix(found.mount))
  const letter = systemLetter(found.dir)
  const counts = countData(found.dir)
  const roMount = isReadOnlyMount(found.dir, mounts)
  const canWrite = !roMount && writable(found.dir)
  const otherMounts = partitions
    .filter((p) => p.mountpoint && isWindowsFs(p) && normPosix(p.mountpoint) !== normPosix(found.mount))
    .map((p) => ({ mount: p.mountpoint!, label: p.label }))
  return {
    dir: found.dir,
    mount: found.mount,
    winUser: found.winUser,
    winDir: winDirFor(found.dir, found.mount, letter),
    letter,
    memoryCount: counts.memory,
    sessionCount: counts.sessions,
    hasSettings: existsSync(join(found.dir, 'settings.json')),
    writable: canWrite,
    active: activeDirs.some((d) => normPosix(d) === normPosix(found.dir)),
    device: part?.device ?? '',
    uuid: part?.uuid ?? '',
    label: part?.label ?? '',
    drives: suggestDrives(found.dir, letter, found.mount, otherMounts)
  }
}

// ---------------------------------------------------------------------------
// Einbinden (udisksctl - ohne sudo, polkit fragt ggf. grafisch nach dem Passwort)
// ---------------------------------------------------------------------------

/** "Mounted /dev/sda3 at /media/du/Windows" (aeltere Versionen mit Punkt am Ende). */
export function parseUdisksMount(out: string): string | null {
  const m = /Mounted\s+\S+\s+at\s+(.+?)\.?\s*$/m.exec(out)
  return m ? m[1]!.trim() : null
}

/** Fehlertext von udisksctl/mount in einen deutschen Hinweis uebersetzen. */
export function mountErrorHint(stderr: string, error?: string): string {
  const s = stderr + ' ' + (error ?? '')
  if (/ENOENT/.test(error ?? '')) return 'Das Programm „udisksctl“ fehlt (Paket udisks2). Unter Ubuntu ist es normalerweise installiert – sonst: sudo apt install udisks2.'
  if (/hibernat|unsafe state|dirty|unclean|fast ?start|Windows is|wrong fs type|bad superblock/i.test(s)) return 'Windows ist im Ruhezustand oder der Schnellstart ist an – Linux darf die Partition dann nicht beschreiben. Windows starten, Schnellstart ausschalten (PowerShell als Administrator: powercfg /h off) und Windows ganz herunterfahren.'
  if (/NotAuthorized|not authorized|dismissed|cancel/i.test(s)) return 'Einbinden wurde nicht erlaubt (Passwortabfrage abgebrochen oder fehlende Rechte).'
  if (/AlreadyMounted|already mounted/i.test(s)) return 'Die Partition ist bereits eingebunden.'
  if (/bitlocker|crypt/i.test(s)) return 'Die Partition ist mit BitLocker verschlüsselt – Linux kann sie so nicht lesen. Unter Windows BitLocker für dieses Laufwerk aussetzen oder einen Datenordner auf einer Partition ohne BitLocker wählen.'
  if (/timed? ?out|ETIMEDOUT/i.test(s)) return 'Keine Antwort beim Einbinden (Passwortabfrage zu lange offen?).'
  return (stderr.trim() || error || 'unbekannter Fehler').slice(0, 300)
}

export interface MountResult {
  ok: boolean
  mount: string | null
  readOnly: boolean
  message: string
}

/**
 * Partition einbinden. interactive=false: ohne Passwortabfrage (beim Start - klappt, wenn polkit es erlaubt).
 * Verweigert Windows-Ruhezustand/Schnellstart das Schreiben, wird nur lesend eingebunden (Daten sind dann wenigstens lesbar).
 */
export function mountPartition(device: string, run: Runner, interactive: boolean): MountResult {
  const it = mountSteps(device, interactive)
  let step = it.next()
  while (!step.done) step = it.next(run(...step.value))
  return step.value
}

/** Wie mountPartition, blockiert den Main-Prozess aber nicht (fuer Knoepfe mit Passwortabfrage). */
export async function mountPartitionAsync(device: string, run: AsyncRunner, interactive: boolean): Promise<MountResult> {
  const it = mountSteps(device, interactive)
  let step = it.next()
  while (!step.done) step = it.next(await run(...step.value))
  return step.value
}

/** Ablauf des Einbindens als Schritte (Befehl rein, Ergebnis raus) - einmal geschrieben, synchron und asynchron benutzt. */
function* mountSteps(device: string, interactive: boolean): Generator<[string, string[], number], MountResult, RunResult> {
  if (!/^\/dev\/[\w./-]+$/.test(device)) return { ok: false, mount: null, readOnly: false, message: 'Ungültiges Gerät.' }
  const base = ['mount', '-b', device, ...(interactive ? [] : ['--no-user-interaction'])]
  const t = interactive ? 120_000 : 20_000
  const r: RunResult = yield ['udisksctl', base, t]
  const mp = r.code === 0 ? parseUdisksMount(r.stdout) : null
  if (mp) return { ok: true, mount: mp, readOnly: false, message: `Eingebunden: ${mp}` }
  const hint = mountErrorHint(r.stderr, r.error)
  if (/Ruhezustand|Schnellstart/.test(hint)) {
    const ro: RunResult = yield ['udisksctl', [...base, '--options', 'ro'], t]
    const rmp = ro.code === 0 ? parseUdisksMount(ro.stdout) : null
    if (rmp) return { ok: true, mount: rmp, readOnly: true, message: `Nur lesend eingebunden: ${rmp}. ${hint}` }
  }
  return { ok: false, mount: null, readOnly: false, message: hint }
}

// ---------------------------------------------------------------------------
// Datenordner wiederfinden (Anker: Partition per UUID), z. B. nach "immer einbinden" an neuer Stelle
// ---------------------------------------------------------------------------

export interface RelocateDeps {
  mountsText: () => string
  /** /dev/disk/by-uuid/<uuid> aufloesen (null = Partition nicht vorhanden) */
  deviceOf: (uuid: string) => string | null
  run: Runner
}

export const defaultRelocateDeps: RelocateDeps = {
  mountsText: readMountsText,
  deviceOf: (uuid) => {
    if (!/^[\w-]+$/.test(uuid)) return null
    try {
      return realpathSync(`/dev/disk/by-uuid/${uuid}`)
    } catch {
      return null
    }
  },
  run: runSync
}

/** Neuer Pfad des Datenordners (Partition woanders oder gar nicht eingebunden -> ohne Passwortabfrage einbinden) oder null. */
export function relocateByAnchor(info: PointerInfo, deps: RelocateDeps = defaultRelocateDeps): string | null {
  const a = info.anchor
  if (!a?.uuid || !a.rel) return null
  const dev = deps.deviceOf(a.uuid)
  if (!dev) return null
  const hit = parseMounts(deps.mountsText()).find((m) => m.device === dev)
  let mount = hit?.mount ?? null
  if (!mount) mount = mountPartition(dev, deps.run, false).mount
  if (!mount) return null
  const dir = join(mount, ...a.rel.split('/').filter(Boolean))
  try {
    return statSync(dir).isDirectory() ? dir : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Beim Systemstart einbinden: fstab-Zeile (pkexec-Helfer mit Sicherung von /etc/fstab)
// ---------------------------------------------------------------------------

const SAFE_UUID = /^[0-9A-Fa-f-]{4,64}$/
const SAFE_MP = /^\/[A-Za-z0-9._/-]+$/

/** Fester Einhaengepunkt: /mnt/windows fuer die Partition mit dem Datenordner, sonst /mnt/<bezeichnung>. */
export function fstabMountPoint(p: NtfsPartition, isDataPartition: boolean): string {
  if (isDataPartition) return '/mnt/windows'
  const label = p.label.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  return `/mnt/${label || 'windows-' + (p.uuid.slice(0, 4).toLowerCase() || 'daten')}`
}

/** Shell-Skript, das pkexec als root ausfuehrt. $1 = UUID, $2 = Einhaengepunkt, $3 = fstab-Zeile (alle vorher geprueft). */
export const FSTAB_SCRIPT = [
  'set -e',
  'uuid="$1"; mp="$2"; line="$3"',
  'if grep -qs "UUID=$uuid" /etc/fstab; then echo "Steht schon in /etc/fstab."; exit 0; fi',
  'cp -p /etc/fstab "/etc/fstab.forge-sicherung-$(date +%Y%m%d-%H%M%S)"',
  'mkdir -p "$mp"',
  'printf "\\n# Forge: Windows-Partition beim Systemstart einbinden (Dual-Boot)\\n%s\\n" "$line" >> /etc/fstab',
  'systemctl daemon-reload 2>/dev/null || true',
  'echo "Eingetragen."'
].join('\n')

export function fstabPlan(p: NtfsPartition, isDataPartition: boolean, uid: number, gid: number, fstabText: string, hasPkexec: boolean): FstabPlan {
  const mountPoint = fstabMountPoint(p, isDataPartition)
  const base: FstabPlan = { ok: false, device: p.device, uuid: p.uuid, mountPoint, line: '', command: '', canPkexec: hasPkexec, already: false, message: '' }
  if (p.bitlocker) return { ...base, message: 'BitLocker-Partition – Linux kann sie nicht einbinden.' }
  if (!SAFE_UUID.test(p.uuid)) return { ...base, message: 'Die Partition hat keine UUID – bitte per Hand einbinden (START.txt).' }
  if (!SAFE_MP.test(mountPoint)) return { ...base, message: 'Kein gültiger Einhängepunkt.' }
  const line = `UUID=${p.uuid}  ${mountPoint}  ntfs3  uid=${uid},gid=${gid},umask=022,windows_names,nofail,x-gvfs-show  0  0`
  const already = new RegExp(`^\\s*UUID=${p.uuid.replace(/-/g, '\\-')}\\s`, 'mi').test(fstabText)
  const command = [
    `sudo cp -p /etc/fstab /etc/fstab.forge-sicherung`,
    `sudo mkdir -p ${mountPoint}`,
    `echo '${line}' | sudo tee -a /etc/fstab`,
    'sudo systemctl daemon-reload'
  ].join(' && ')
  return {
    ...base,
    ok: !already,
    line,
    command,
    already,
    message: already
      ? 'Diese Partition steht schon in /etc/fstab – sie wird beim Systemstart eingebunden.'
      : `Beim nächsten Linux-Start wird die Partition automatisch unter ${mountPoint} eingebunden (schreibbar für dich, Linux startet auch ohne sie). Vorher wird /etc/fstab gesichert.`
  }
}

/** fstab-Zeile per pkexec eintragen (grafische Passwortabfrage). Werte werden vor dem Aufruf geprueft. */
export async function applyFstab(plan: FstabPlan, run: AsyncRunner): Promise<{ ok: boolean; message: string }> {
  if (!plan.ok || !plan.line) return { ok: false, message: plan.message || 'Nichts zu tun.' }
  if (!SAFE_UUID.test(plan.uuid) || !SAFE_MP.test(plan.mountPoint) || /['"`$\\\n]/.test(plan.line)) return { ok: false, message: 'Ungültige Werte – abgebrochen.' }
  const r = await run('pkexec', ['/bin/sh', '-c', FSTAB_SCRIPT, 'forge-fstab', plan.uuid, plan.mountPoint, plan.line], 180_000)
  if (r.error === 'ENOENT') return { ok: false, message: 'pkexec fehlt – bitte den angezeigten Befehl im Terminal ausführen.' }
  if (r.code === 0) return { ok: true, message: `${r.stdout.trim() || 'Eingetragen.'} Ab dem nächsten Linux-Start ist die Partition unter ${plan.mountPoint} eingebunden; Forge findet den Datenordner dort automatisch.` }
  if (r.code === 126 || r.code === 127) return { ok: false, message: 'Passwortabfrage abgebrochen oder nicht erlaubt – nichts geändert.' }
  return { ok: false, message: `Fehler beim Eintragen (${(r.stderr || r.error || String(r.code)).trim().slice(0, 200)}) – /etc/fstab wurde nicht verändert oder vorher gesichert.` }
}
