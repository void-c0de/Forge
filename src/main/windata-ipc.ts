// Linux (Dual-Boot): Forge-Daten von Windows finden und gemeinsam nutzen - IPC, Startangebot, Einbinden, fstab.
// Die Logik steckt Electron-frei in windata.ts (Suchen/Einbinden) und datamerge.ts (Zusammenfuehren).
// Diese Kanaele sind bewusst NICHT fuer den Fernzugriff (Android-App) freigegeben.
import { ipcMain } from 'electron'
import { readFileSync, existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { FstabPlan, NtfsPartition, WinAdoptResult, WinDataScan } from '../core/types'
import { POINTER_FILE, clearPending, isWritable, markPending, readPending, readPointer, sameDir, writePointer } from './datadir'
import { mergeLocalInto, mergeSummary, countData } from './datamerge'
import {
  LSBLK_ARGS, MIN_MOUNT_BYTES, applyFstab, describeCandidate, driveRules, findForgeDirs, fstabPlan, isReadOnlyMount, looksLikeForgeDir,
  mountCandidates, mountOf, mountPartition, mountPartitionAsync, parseMounts, readMountsText, runAsync, runSync, scanRoots,
  systemLetter, windowsPartitions, type Runner
} from './windata'
import { dataDir, dataDirState, defaultDataDir } from './settings'
import { flushSessions } from './sessions'
import { e2eConfigPath } from './e2e'

const OFFER_FILE = 'windows-daten.json'

/** Suchorte; in E2E-Tests (nur mit FORGE_E2E_DATA) per FORGE_WINDATA_SCAN=<ordner>:<ordner> ersetzbar. */
function roots(): string[] {
  const env = process.env['FORGE_WINDATA_SCAN']
  if (env && process.env['FORGE_E2E_DATA']) return env.split(':').filter(Boolean)
  return scanRoots(userInfo().username)
}

function partitions(run: Runner = runSync): NtfsPartition[] {
  if (process.env['FORGE_WINDATA_SCAN'] && process.env['FORGE_E2E_DATA']) return [] // Test: keine echten Laufwerke
  const r = run('lsblk', LSBLK_ARGS, 10_000)
  return r.code === 0 ? windowsPartitions(r.stdout) : []
}

const partName = (p: NtfsPartition): string => `${p.label || p.device}${p.size ? ` (${Math.round(p.size / 1024 ** 3)} GB)` : ''}`
const mountable = (p: NtfsPartition): boolean => !p.mountpoint && !p.bitlocker && p.size >= MIN_MOUNT_BYTES

/**
 * Windows-Daten suchen. mount: nicht eingebundene Windows-Partitionen einbinden; interactive: dabei darf polkit nach dem
 * Passwort fragen (Knopf), sonst nur still (Programmstart).
 */
export async function scanWindowsData(opts: { mount: boolean; interactive: boolean }): Promise<WinDataScan> {
  const platform = process.platform
  if (platform !== 'linux') {
    return { platform, candidates: [], partitions: [], messages: ['Nur unter Linux nötig – unter Windows liegen die Forge-Daten schon am gemeinsamen Ort (%APPDATA%\\Forge).'] }
  }
  const messages: string[] = []
  const parts = partitions()
  if (opts.mount) {
    for (const p of parts.filter(mountable)) {
      const r = opts.interactive ? await mountPartitionAsync(p.device, runAsync, true) : mountPartition(p.device, runSync, false)
      if (r.ok) {
        p.mountpoint = r.mount
        messages.push(`${partName(p)}: ${r.message}`)
      } else if (opts.interactive) messages.push(`${partName(p)}: ${r.message}`)
    }
  }
  for (const p of parts.filter((x) => x.bitlocker)) messages.push(`${partName(p)} ist mit BitLocker verschlüsselt – Linux kann sie nicht lesen.`)
  const mounts = parseMounts(readMountsText())
  const { resolved } = dataDirState()
  const active = [resolved.dir, ...(resolved.readOnlyDir ? [resolved.readOnlyDir] : [])]
  const candidates = findForgeDirs(mountCandidates(roots(), parts)).map((f) => describeCandidate(f, parts, mounts, active))
  if (!candidates.length) {
    if (parts.some(mountable)) messages.push('Es gibt Windows-Partitionen, die noch nicht eingebunden sind – „Windows-Daten suchen“ bindet sie ein (ggf. mit Passwortabfrage).')
    else if (parts.length) messages.push('Windows-Partition gefunden, aber kein Forge-Datenordner darauf (Users\\<Name>\\AppData\\Roaming\\Forge mit settings.json oder memory).')
    else messages.push('Keine Windows-Partition gefunden.')
  }
  return { platform, candidates, partitions: parts, messages }
}

const offerPath = (): string => join(defaultDataDir(), OFFER_FILE)
const dismissed = (): boolean => {
  try {
    return (JSON.parse(readFileSync(offerPath(), 'utf8')) as { dismissed?: boolean }).dismissed === true
  } catch {
    return false
  }
}

let offerAsked = false
/**
 * Angebot beim Start (einmal je Programmstart): nur Linux, nur ohne eingestellten gemeinsamen Ordner und wenn nicht
 * „Nicht mehr fragen“. Gefunden -> Dialog „Deine Forge-Daten von Windows gefunden …“.
 */
export async function windowsOffer(): Promise<WinDataScan | null> {
  if (offerAsked) return null
  offerAsked = true
  if (process.platform !== 'linux') return null
  if (e2eConfigPath() && !process.env['FORGE_WINDATA_SCAN']) return null // andere E2E-Tests nicht stoeren
  const base = defaultDataDir()
  // Schon einmal bewusst entschieden (Zeiger gesetzt oder „Zurück zum Standardordner“) oder „Nicht mehr fragen“: nicht fragen
  if (readPointer(base) || existsSync(join(base, POINTER_FILE)) || dismissed()) return null
  const scan = await scanWindowsData({ mount: true, interactive: false })
  const fresh = scan.candidates.filter((c) => !c.active)
  if (fresh.length) return { ...scan, candidates: fresh }
  if (scan.partitions.some(mountable)) return { ...scan, candidates: [] }
  return null
}

/** Partitionswurzel eines Datenordners: alles vor "/Users/" (NTFS: ohne Gross/Klein). */
export function partitionRoot(dir: string): string | null {
  const i = dir.toLowerCase().lastIndexOf(`${sep}users${sep}`)
  return i > 0 ? dir.slice(0, i) : null
}

/**
 * Windows-Datenordner gemeinsam nutzen: Linux-Daten sichern und zusammenfuehren, Zeiger + Anker + Laufwerks-Zuordnung
 * setzen. Nur lesbar -> Zeiger trotzdem setzen, Linux-Daten werden nachgetragen, sobald die Partition schreibbar ist.
 */
export function adoptWindowsData(input: { dir: string; drives: { letter: string; mount: string | null }[] }): WinAdoptResult {
  const fail = (message: string): WinAdoptResult => ({ ok: false, dir: null, readOnly: false, restartNeeded: false, message })
  if (process.platform === 'win32') return fail('Unter Windows nicht nötig.')
  const dir = resolve(input.dir)
  if (!existsSync(dir) || !looksLikeForgeDir(dir)) return fail(`„${dir}“ ist kein Forge-Datenordner (settings.json oder memory fehlt).`)
  const base = defaultDataDir()
  const current = dataDir()
  const mounts = parseMounts(readMountsText())
  const root = partitionRoot(dir) ?? mountOf(dir, mounts)?.mount
  if (!root) return fail('Partition des Ordners nicht erkannt.')
  const part = partitions().find((p) => p.mountpoint && sameDir(p.mountpoint, root)) ?? null
  const letter = systemLetter(dir)
  const anchor = { uuid: part?.uuid ?? '', mount: root, rel: relative(root, dir).split(sep).join('/'), letter, label: part?.label ?? '' }
  const rules = driveRules(letter, root, input.drives)
  const writable = !isReadOnlyMount(dir, mounts) && isWritable(dir)
  const counts = countData(dir)
  const what = `${counts.memory} Wissenspunkte, ${counts.sessions} Chats`
  if (sameDir(current, dir)) return { ok: true, dir, readOnly: false, restartNeeded: false, message: 'Dieser Ordner ist bereits aktiv.' }
  if (writable) {
    let summary: string
    const t0 = Date.now()
    try {
      flushSessions() // Welle 72: kopiert werden die Dateien
      summary = mergeSummary(mergeLocalInto(current, dir, { rules, backupLocal: true }))
    } catch (e) {
      return fail(`Zusammenführen fehlgeschlagen: ${(e as Error).message} Es wurde nichts umgestellt.`)
    }
    writePointer(base, dir, anchor)
    const p = readPending(base)
    if (p && !sameDir(p.target, dir)) clearPending(base)
    // Bis zum Neustart arbeitet Forge noch im bisherigen Ordner: was dort jetzt noch entsteht (Wissenspunkte, Chats), traegt
    // der naechste Start nach - sonst laege es nur unsichtbar unter Linux.
    if (sameDir(current, base)) markPending(base, dir, t0)
    return {
      ok: true, dir, readOnly: false, restartNeeded: true,
      message: `Erledigt: Nach dem Neustart benutzt Forge deine Windows-Daten (${what}) – unter Windows und Linux dieselben Dateien. ${summary}`
    }
  }
  writePointer(base, dir, anchor)
  markPending(base, dir, 0, rules) // 0 = beim ersten schreibbaren Start ALLE Linux-Daten zusammenfuehren
  return {
    ok: true, dir, readOnly: true, restartNeeded: true,
    message: `Eingestellt. Die Windows-Partition ist aber gerade nur lesbar (Windows-Schnellstart oder Ruhezustand): Nach dem Neustart siehst und benutzt Forge deine Windows-Wissenspunkte (${what}), speichert Neues aber vorerst unter Linux und trägt es automatisch nach, sobald die Partition schreibbar ist. Abhilfe: Windows starten, PowerShell als Administrator: powercfg /h off, Windows ganz herunterfahren.`
  }
}

/** Partition fuer "immer einbinden": die mit dem aktiven gemeinsamen Ordner, sonst die angegebene. */
function fstabFor(device: string | undefined): FstabPlan {
  const parts = partitions()
  const { resolved } = dataDirState()
  const shared = resolved.readOnlyDir ?? (resolved.pointer && resolved.pointerOk ? resolved.dir : null)
  const mounts = parseMounts(readMountsText())
  const sharedDev = shared ? mountOf(shared, mounts)?.device : undefined
  // sonst: die einzige Windows-Partition bzw. die mit dem Windows-Systemordner (Laufwerk C:)
  const system = parts.filter((x) => !x.bitlocker && x.mountpoint && existsSync(join(x.mountpoint, 'Windows', 'System32')))
  const p = parts.find((x) => x.device === (device || sharedDev)) ?? (parts.length === 1 ? parts[0] : system.length === 1 ? system[0] : undefined)
  const empty: FstabPlan = { ok: false, device: device ?? '', uuid: '', mountPoint: '', line: '', command: '', canPkexec: false, already: false, message: 'Keine passende Windows-Partition gefunden. Erst „Windows-Daten suchen“.' }
  if (process.platform !== 'linux') return { ...empty, message: 'Nur unter Linux.' }
  if (!p) return empty
  let fstab = ''
  try {
    fstab = readFileSync('/etc/fstab', 'utf8')
  } catch {
    /* fehlt */
  }
  const hasPkexec = ['/usr/bin/pkexec', '/bin/pkexec'].some((f) => existsSync(f))
  const isData = (!!sharedDev && p.device === sharedDev) || (!sharedDev && system[0]?.device === p.device)
  return fstabPlan(p, isData || parts.length === 1, process.getuid?.() ?? 1000, process.getgid?.() ?? 1000, fstab, hasPkexec)
}

export function registerWinDataIpc(): void {
  ipcMain.handle(IPC.WINDATA_SCAN, (_e, o: unknown) => scanWindowsData(z.object({ mount: z.boolean().default(true), interactive: z.boolean().default(true) }).parse(o ?? {})))
  ipcMain.handle(IPC.WINDATA_OFFER, () => windowsOffer())
  ipcMain.handle(IPC.WINDATA_ADOPT, (_e, o: unknown) =>
    adoptWindowsData(z.object({ dir: z.string().min(1), drives: z.array(z.object({ letter: z.string(), mount: z.string().nullable() })).default([]) }).parse(o))
  )
  ipcMain.handle(IPC.WINDATA_DISMISS, async () => {
    const { writeJson } = await import('./datadir')
    writeJson(offerPath(), { dismissed: true, at: Date.now() })
  })
  ipcMain.handle(IPC.WINDATA_FSTAB_PREVIEW, (_e, o: unknown) => fstabFor(z.object({ device: z.string().optional() }).parse(o ?? {}).device))
  ipcMain.handle(IPC.WINDATA_FSTAB_APPLY, (_e, o: unknown) => applyFstab(fstabFor(z.object({ device: z.string().optional() }).parse(o ?? {}).device), runAsync))
}
