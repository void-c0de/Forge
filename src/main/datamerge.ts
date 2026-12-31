// Daten zusammenfuehren statt ueberschreiben (Dual-Boot): wenn Linux-Forge auf den Windows-Datenordner umzieht, kommen die
// bisherigen Linux-Daten dazu, ohne dass etwas verloren geht. Bewusst OHNE Electron (mit Temp-Ordnern testbar).
//
//   Wissenspunkte  memory/index.json + <id>.md: gleiche id oder gleicher Titel = derselbe Punkt -> der neuere gewinnt,
//                  Tags werden vereinigt; sonst neu hinzugefuegt. Nie geloescht.
//   projects.json  Liste vereinigen (Ziel zuerst); projekt-ordner.json  fehlende Projekte ergaenzen
//   learned-files  Eintraege vereinigen (Ziel gewinnt)
//   settings.json  Ziel (Windows) gewinnt; dazu kommen die Linux-eigenen Programmpfade (data.perOs.linux) und die
//                  Laufwerks-Zuordnung (data.pathMap), damit auch Windows Linux-Pfade zurueckuebersetzen kann.
//   sessions, knowledge, skills, workspace, attachments (Bilder), vorschau (Zeitleiste), FORGE.md (globale Regeln): fehlende Dateien kopieren, vorhandene bleiben unveraendert.
// Vorher: Sicherung des Linux-Ordners (<Ordner>-Sicherung-<Zeit>, daneben) und jeder geaenderten Zieldatei
// (<Ziel>/sicherung-<Zeit>/...).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { MemoryPoint, PathMapRule } from '../core/types'
import { mapPath, normPosix, normWin, pathStyle, PER_OS_FIELDS, validRules } from '../core/paths/map'
import { gleicherEintrag, readMdBody, readMemoryIndex, renderMarkdown } from '../core/memory/store'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { copyData, forgeEntries, sameDir, isInside } from './datadir'

export interface MergeResult {
  memoryAdded: number
  memoryUpdated: number
  memorySkipped: number
  /** kopierte/uebersprungene Dateien (Sitzungen, Wissensquellen-Indizes, Skills ...) */
  copied: number
  skipped: number
  projectsAdded: number
  learnedAdded: number
  settingsUpdated: boolean
  /** Sicherung der geaenderten Zieldateien (null = nichts geaendert) */
  targetBackupDir: string | null
  /** Sicherung des Linux-Ordners (null = keine angelegt) */
  localBackupDir: string | null
}

export interface MergeOptions {
  now?: Date
  /** nur seitdem geaenderte Daten (Nachtragen nach Nur-Lesen-Betrieb); fehlt = alles */
  since?: number
  /** System, dessen Programmpfade unter data.perOs abgelegt werden (Standard: dieses) */
  platform?: string
  /** Laufwerks-Zuordnung, die in settings.json (data.pathMap) eingetragen wird */
  rules?: readonly PathMapRule[]
  /** Linux-Ordner vorher komplett daneben sichern */
  backupLocal?: boolean
}

/** Eintraege, die als Dateien kopiert werden (Rest wird zusammengefuehrt bzw. bleibt je System). */
// Pruefung Welle 14 Teil 2: auch die globalen Regeln (FORGE.md im Datenordner) - sonst fehlten sie nach dem Zusammenfuehren
export const COPY_ENTRIES = ['sessions', 'knowledge', 'skills', 'workspace', 'attachments', 'vorschau', 'FORGE.md'] as const

const stamp = (d: Date): string => {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

const writeJson = (path: string, data: unknown): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileAtomicSync(path, JSON.stringify(data, null, 2) + '\n')
}

/** Rohe Punkte aus index.json (unbekannte Felder bleiben erhalten). */
function rawPoints(memDir: string): MemoryPoint[] {
  const j = readJson(join(memDir, 'index.json')) as { points?: unknown } | null
  return j && Array.isArray(j.points) ? (j.points as MemoryPoint[]).filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string') : []
}

/**
 * Linux-Daten (from) in den gemeinsamen Ordner (to) einbringen. Wirft nur bei unsinnigen Ordnern; einzelne kaputte
 * Dateien werden uebersprungen.
 */
export function mergeLocalInto(from: string, to: string, opts: MergeOptions = {}): MergeResult {
  if (sameDir(from, to)) throw new Error('Quelle und Ziel sind derselbe Ordner.')
  if (isInside(to, from) || isInside(from, to)) throw new Error('Die Ordner dürfen nicht ineinander liegen.')
  const now = opts.now ?? new Date()
  const platform = opts.platform ?? process.platform
  const since = opts.since
  const res: MergeResult = {
    memoryAdded: 0, memoryUpdated: 0, memorySkipped: 0, copied: 0, skipped: 0, projectsAdded: 0, learnedAdded: 0,
    settingsUpdated: false, targetBackupDir: null, localBackupDir: null
  }

  // 1. Linux-Ordner sichern (daneben, nie hinein)
  if (opts.backupLocal && forgeEntries(from).length) {
    const dst = join(dirname(from), `${basename(from)}-Sicherung-${stamp(now)}`)
    copyData(from, dst, { now })
    res.localBackupDir = dst
  }

  // Zieldatei vor der ersten Aenderung sichern
  const backupRoot = join(to, `sicherung-${stamp(now)}`)
  const backedUp = new Set<string>()
  const backup = (rel: string): void => {
    if (backedUp.has(rel)) return
    backedUp.add(rel)
    const src = join(to, rel)
    if (!existsSync(src)) return
    const dst = join(backupRoot, rel)
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
    res.targetBackupDir = backupRoot
  }

  // 2. Wissenspunkte
  const fromMem = join(from, 'memory')
  const toMem = join(to, 'memory')
  const local = readMemoryIndex(fromMem).filter((p) => since === undefined || (p.updatedAt ?? 0) >= since)
  if (local.length) {
    const target = rawPoints(toMem)
    const changedMd: MemoryPoint[] = []
    const hier = (x: MemoryPoint): MemoryPoint => (x.project ? { ...x, project: mapPath(x.project, opts.rules ?? [], opts.platform ?? process.platform) } : x)
    const idMap = new Map<string, string>() // gleicher Titel, andere id: Verweise der Linux-Punkte auf die Windows-id umbiegen
    for (const lp of local) {
      const { readOnly: _ro, ...clean } = lp
      // Welle 85: derselbe Eintrag = gleicher Titel, gleiches Projekt (über die Laufwerks-Zuordnung verglichen), gleiche Art - nicht der Titel
      // allein, sonst verschmelzen zwei gleichnamige Arbeitsstände aus zwei Projekten
      const t = target.find((x) => x.id === lp.id) ?? target.find((x) => gleicherEintrag(hier(x), hier(lp)))
      if (!t) {
        target.push({ ...clean })
        changedMd.push(clean)
        res.memoryAdded++
        continue
      }
      if (t.id !== lp.id) idMap.set(lp.id, t.id)
      const tags = [...new Set([...(t.tags ?? []), ...(lp.tags ?? [])])]
      const newer = (lp.updatedAt ?? 0) > (t.updatedAt ?? 0)
      if (!newer && tags.length === (t.tags ?? []).length) {
        res.memorySkipped++
        continue
      }
      if (newer) {
        t.body = lp.body || t.body || readMdBody(toMem, t.id) || ''
        t.updatedAt = lp.updatedAt
        if (lp.project) t.project = lp.project
        t.uses = Math.max(t.uses ?? 0, lp.uses ?? 0)
        // Welle 85: Art und Arbeitsstand gehören zum neueren Stand dazu
        if (lp.art) t.art = lp.art
        else delete t.art
        if (lp.stand) t.stand = lp.stand
        else delete t.stand
      } else if (!t.body) {
        t.body = readMdBody(toMem, t.id) ?? ''
      }
      t.tags = tags
      t.links ??= []
      changedMd.push(t)
      res.memoryUpdated++
    }
    if (changedMd.length) {
      const ids = new Set(target.map((p) => p.id))
      for (const p of target) p.links = [...new Set((p.links ?? []).map((l) => idMap.get(l) ?? l))].filter((l) => ids.has(l) && l !== p.id)
      backup('memory/index.json')
      mkdirSync(toMem, { recursive: true })
      for (const p of changedMd) {
        const md = join(toMem, `${p.id}.md`)
        if (existsSync(md)) backup(`memory/${p.id}.md`)
        writeFileAtomicSync(md, renderMarkdown({ ...p, body: p.body ?? '' }))
      }
      writeFileAtomicSync(join(toMem, 'index.json'), JSON.stringify({ version: 1, points: target }, null, 2))
    }
  }

  // 3. Projektliste
  const lProj = readJson(join(from, 'projects.json'))
  if (Array.isArray(lProj) && lProj.length) {
    const tRaw = readJson(join(to, 'projects.json'))
    const tProj: string[] = Array.isArray(tRaw) ? tRaw.filter((x): x is string => typeof x === 'string') : []
    const add = lProj.filter((x): x is string => typeof x === 'string' && !tProj.includes(x))
    if (add.length) {
      backup('projects.json')
      writeJson(join(to, 'projects.json'), [...tProj, ...add])
      res.projectsAdded = add.length
    }
  }

  // 3b. Welle 74: weitere Ordner je Projekt (Ziel gewinnt, fehlende Projekte kommen dazu)
  const lOrd = readJson(join(from, 'projekt-ordner.json')) as { projects?: Record<string, unknown> } | null
  if (lOrd?.projects && typeof lOrd.projects === 'object') {
    const t = (readJson(join(to, 'projekt-ordner.json')) ?? {}) as { projects?: Record<string, unknown>; recent?: unknown[] }
    const neu = Object.entries(lOrd.projects).filter(([k]) => !(k in (t.projects ?? {})))
    if (neu.length) {
      backup('projekt-ordner.json')
      writeJson(join(to, 'projekt-ordner.json'), { v: 1, recent: Array.isArray(t.recent) ? t.recent : [], projects: { ...(t.projects ?? {}), ...Object.fromEntries(neu) } })
    }
  }

  // 4. Gelernte Dateien
  const lLearn = readJson(join(from, 'learned-files.json')) as { files?: Record<string, unknown> } | null
  if (lLearn?.files && typeof lLearn.files === 'object') {
    const tRaw = readJson(join(to, 'learned-files.json')) as { files?: Record<string, unknown> } | null
    const tFiles: Record<string, unknown> = tRaw?.files && typeof tRaw.files === 'object' ? { ...tRaw.files } : {}
    let n = 0
    for (const [k, v] of Object.entries(lLearn.files)) {
      if (!(k in tFiles)) {
        tFiles[k] = v
        n++
      }
    }
    if (n) {
      backup('learned-files.json')
      writeJson(join(to, 'learned-files.json'), { ...(tRaw ?? {}), files: tFiles })
      res.learnedAdded = n
    }
  }

  // 5. Einstellungen
  res.settingsUpdated = mergeSettings(join(from, 'settings.json'), join(to, 'settings.json'), platform, opts.rules ?? [], backup)

  // 6. Sitzungen, Wissensquellen-Indizes, Skills, Arbeitsordner: nur Fehlendes kopieren
  const c = copyData(from, to, { entries: COPY_ENTRIES, now, ...(since !== undefined ? { since } : {}) })
  res.copied = c.copied
  res.skipped = c.skipped
  return res
}

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})

/**
 * Laufwerks-Regeln in eine pathMap eintragen. Gleiche Windows-Seite mit anderem Linux-Ort (Partition jetzt woanders
 * eingebunden): neue Regel VOR die alte - Linux nimmt die erste passende, Windows versteht weiterhin beide Linux-Orte
 * (schon gespeicherte Pfade bleiben lesbar). Hoechstens 3 Linux-Orte je Laufwerk.
 */
export function upsertRules(pathMap: readonly PathMapRule[], rules: readonly PathMapRule[]): { list: PathMapRule[]; changed: boolean } {
  let list = pathMap.map((r) => ({ windows: r.windows, linux: r.linux }))
  let changed = false
  const winKey = (w: string): string => normWin(w).toLowerCase()
  for (const v of validRules(rules)) {
    const r = { windows: /^[A-Za-z]:$/.test(v.windows) ? v.windows + '\\' : v.windows, linux: v.linux } // "C:\" wie in der Oberflaeche
    const key = v.windows.toLowerCase()
    const same = list.filter((x) => x.windows.trim() && winKey(x.windows) === key)
    if (same[0] && normPosix(same[0].linux) === r.linux) continue
    const at = same[0] ? list.indexOf(same[0]) : list.length
    list = list.filter((x) => !(x.windows.trim() && winKey(x.windows) === key && normPosix(x.linux) === r.linux))
    list.splice(Math.min(at, list.length), 0, r)
    let n = 0
    list = list.filter((x) => !(x.windows.trim() && winKey(x.windows) === key) || ++n <= 3)
    changed = true
  }
  return { list, changed }
}

/** Laufwerks-Regeln direkt in <dir>/settings.json eintragen (z. B. Partition an neuer Stelle). true = geaendert. */
export function addRulesToSettings(dir: string, rules: readonly PathMapRule[]): boolean {
  const path = join(dir, 'settings.json')
  const raw = readJson(path)
  if (!raw || typeof raw !== 'object') return false
  const t = raw as Raw
  const data = obj(t['data'])
  const up = upsertRules(Array.isArray(data['pathMap']) ? (data['pathMap'] as PathMapRule[]) : [], rules)
  if (!up.changed) return false
  t['data'] = { ...data, pathMap: up.list, perOs: obj(data['perOs']) }
  writeJson(path, t)
  return true
}

function mergeSettings(fromPath: string, toPath: string, platform: string, rules: readonly PathMapRule[], backup: (rel: string) => void): boolean {
  const lRaw = readJson(fromPath)
  const tRaw = readJson(toPath)
  if (!tRaw || typeof tRaw !== 'object') {
    // Ziel hat keine (lesbaren) Einstellungen: die Linux-Einstellungen uebernehmen, sonst nichts tun
    if (lRaw && typeof lRaw === 'object') {
      const s = structuredClone(lRaw) as Raw
      const data = obj(s['data'])
      s['data'] = { ...data, pathMap: upsertRules((data['pathMap'] as PathMapRule[]) ?? [], rules).list, perOs: obj(data['perOs']) }
      writeJson(toPath, s)
      return true
    }
    return false
  }
  const t = tRaw as Raw
  const data = obj(t['data'])
  const perOs = obj(data['perOs']) as Record<string, Record<string, string>>
  let changed = false
  // Linux-eigene Programmpfade (llama-swap, SearXNG) mitnehmen, wenn das Ziel noch keine hat
  if (platform !== 'win32' && lRaw && typeof lRaw === 'object') {
    const l = lRaw as Raw
    const lOwn = obj(obj(obj(l['data'])['perOs'])[platform]) as Record<string, string>
    const own: Record<string, string> = { ...(perOs[platform] ?? {}) }
    for (const f of PER_OS_FIELDS) {
      const [g, k] = f.split('.') as [string, string]
      const top = obj(l[g])[k]
      const v = typeof lOwn[f] === 'string' && lOwn[f] ? lOwn[f] : typeof top === 'string' && pathStyle(top) === 'posix' ? top : ''
      if (v && !own[f]) {
        own[f] = v
        changed = true
      }
    }
    if (changed) perOs[platform] = own
  }
  const up = upsertRules(Array.isArray(data['pathMap']) ? (data['pathMap'] as PathMapRule[]) : [], rules)
  if (!changed && !up.changed) return false
  backup('settings.json')
  t['data'] = { ...data, pathMap: up.list, perOs }
  writeJson(toPath, t)
  return true
}

/** Kurzfassung fuer Meldungen. */
export function mergeSummary(r: MergeResult): string {
  const parts = [
    `${r.memoryAdded} Wissenspunkt(e) von Linux hinzugefügt, ${r.memoryUpdated} aktualisiert`,
    r.copied ? `${r.copied} Datei(en) (Chats, Skills …) ergänzt` : '',
    r.projectsAdded ? `${r.projectsAdded} Projekt(e) ergänzt` : '',
    r.settingsUpdated ? 'Einstellungen ergänzt (Linux-Programmpfade, Laufwerks-Zuordnung)' : '',
    r.localBackupDir ? `Sicherung der Linux-Daten: ${r.localBackupDir}` : '',
    r.targetBackupDir ? `geänderte Dateien vorher gesichert in ${r.targetBackupDir}` : ''
  ]
  return parts.filter(Boolean).join(', ') + '.'
}

/** Anzahl Wissenspunkte/Chats in einem Forge-Datenordner (nur zaehlen, keine Inhalte lesen). */
export function countData(dir: string): { memory: number; sessions: number } {
  let memory = rawPoints(join(dir, 'memory')).length
  if (!memory) {
    try {
      memory = readdirSync(join(dir, 'memory')).filter((f) => /^[0-9a-f]{8}\.md$/.test(f)).length
    } catch {
      memory = 0
    }
  }
  let sessions = 0
  try {
    sessions = readdirSync(join(dir, 'sessions')).filter((f) => f.endsWith('.json')).length
  } catch {
    sessions = 0
  }
  return { memory, sessions }
}
