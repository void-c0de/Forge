// Gemeinsame Daten Windows <-> Linux (Dual-Boot): Pfad-Zuordnung als reine Funktionen (kein fs, kein Electron, testbar).
// Sitzungen, Projekte, Gedaechtnis, Lernordner und Wissensquellen speichern absolute Pfade. Liegt der Datenordner auf einer
// Partition, die beide Systeme lesen, sieht Linux z. B. "C:\Users\anna\proj" und Windows "/mnt/windows/Users/anna/proj".
// Eine Regel { windows: 'C:\', linux: '/mnt/windows' } bildet beide Richtungen ab. Gespeichert wird immer im Stil des
// Systems, das gerade schreibt; das andere System bildet beim Lesen zurueck - Hin- und Herwechseln ist verlustfrei.
// Pfade, auf die keine Regel passt, bleiben unveraendert (nie raten, nie loeschen).
import type { PathMapRule, Settings } from '../types'

export type PathStyle = 'windows' | 'posix'

/** Stil eines absoluten Pfads: Laufwerk ("C:\", "c:/") oder UNC ("\\server\freigabe") = windows, "/..." = posix, sonst null. */
export function pathStyle(p: string): PathStyle | null {
  if (/^[A-Za-z]:([\\/]|$)/.test(p)) return 'windows'
  if (/^\\\\[^\\/]+/.test(p)) return 'windows' // UNC mit Backslashes
  if (p.startsWith('/')) return 'posix'
  return null
}

/** Pfadstil des Systems (win32 = windows, alles andere = posix). */
export function styleOf(platform: string): PathStyle {
  return platform === 'win32' ? 'windows' : 'posix'
}

/** Absoluter Pfad im Stil des anderen Systems (auf diesem System so nicht benutzbar)? */
export function isForeignPath(p: string, platform: string): boolean {
  const s = pathStyle(p)
  return s !== null && s !== styleOf(platform)
}

/** Windows-Pfad vereinheitlichen: "\" als Trenner, doppelte Trenner weg (UNC-Anfang bleibt), ohne Schluss-"\", Laufwerk gross. */
export function normWin(p: string): string {
  let s = p.trim().replace(/\//g, '\\')
  const unc = s.startsWith('\\\\')
  s = s.replace(/\\{2,}/g, '\\')
  if (unc) s = '\\' + s
  s = s.replace(/\\+$/, '')
  if (/^[a-z]:/.test(s)) s = s[0]!.toUpperCase() + s.slice(1)
  return s
}

/** Linux-Pfad vereinheitlichen: doppelte "/" weg, ohne Schluss-"/" (ausser Wurzel "/"). */
export function normPosix(p: string): string {
  const s = p.trim().replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  return s || '/'
}

/** Regel pruefen; null = in Ordnung, sonst deutscher Hinweis fuer die Oberflaeche. */
export function ruleError(r: PathMapRule): string | null {
  const w = (r.windows ?? '').trim()
  const l = (r.linux ?? '').trim()
  if (!w && !l) return 'Leere Zeile – wird ignoriert.'
  if (pathStyle(w) !== 'windows') return 'Windows-Seite muss mit einem Laufwerk (z. B. C:\\) oder \\\\Server\\Freigabe beginnen.'
  if (!l.startsWith('/') || l.startsWith('//')) return 'Linux-Seite muss ein absoluter Pfad sein (beginnt mit /, z. B. /mnt/windows).'
  return null
}

/** Nur gueltige Regeln, laengste Praefixe zuerst (spezifischere Regel gewinnt). */
export function validRules(rules: readonly PathMapRule[]): PathMapRule[] {
  return rules.filter((r) => r && ruleError(r) === null).map((r) => ({ windows: normWin(r.windows), linux: normPosix(r.linux) }))
}

const isBareDrive = (w: string): boolean => /^[A-Za-z]:$/.test(w)

function winToPosix(p: string, rules: PathMapRule[]): string | null {
  const wp = normWin(p)
  const low = wp.toLowerCase()
  const sorted = [...rules].sort((a, b) => b.windows.length - a.windows.length)
  for (const r of sorted) {
    const pre = r.windows.toLowerCase()
    if (low !== pre && !low.startsWith(pre + '\\')) continue
    const rest = wp.slice(r.windows.length).replace(/^\\+/, '')
    if (!rest) return r.linux
    return (r.linux === '/' ? '' : r.linux) + '/' + rest.split('\\').join('/')
  }
  return null
}

function posixToWin(p: string, rules: PathMapRule[]): string | null {
  const pp = normPosix(p)
  const sorted = [...rules].sort((a, b) => b.linux.length - a.linux.length)
  for (const r of sorted) {
    const pre = r.linux
    if (pp !== pre && !pp.startsWith(pre === '/' ? '/' : pre + '/')) continue
    const rest = pp.slice(pre.length).replace(/^\/+/, '')
    if (!rest) return isBareDrive(r.windows) ? r.windows + '\\' : r.windows
    return r.windows + '\\' + rest.split('/').join('\\')
  }
  return null
}

/**
 * Pfad auf das System `platform` abbilden. Schon passende Pfade, relative Pfade und Pfade ohne passende Regel kommen
 * unveraendert zurueck. Windows-Praefixe: Gross/Klein egal, "/" und "\" gleichwertig. Linux-Praefixe: exakt.
 */
export function mapPath(p: string, rules: readonly PathMapRule[], platform: string): string {
  if (!p) return p
  const style = pathStyle(p)
  const target = styleOf(platform)
  if (!style || style === target) return p
  const valid = validRules(rules)
  if (!valid.length) return p
  const out = target === 'posix' ? winToPosix(p, valid) : posixToWin(p, valid)
  return out ?? p
}

/** Gleicher Ort auf diesem System? Beide Pfade werden zuerst abgebildet; Windows ohne Gross/Klein und Trenner-Unterschiede. */
export function samePathMapped(a: string, b: string, rules: readonly PathMapRule[], platform: string): boolean {
  const key = (p: string): string => {
    const m = mapPath(p, rules, platform)
    return pathStyle(m) === 'windows' ? normWin(m).toLowerCase() : pathStyle(m) === 'posix' ? normPosix(m) : m
  }
  return key(a) === key(b)
}

/** Liste abbilden und Doppelte (gleicher Ort) entfernen, Reihenfolge bleibt (erstes Vorkommen gewinnt). */
export function mapPathList(list: readonly string[], rules: readonly PathMapRule[], platform: string): string[] {
  const out: string[] = []
  for (const p of list) {
    const m = mapPath(p, rules, platform)
    if (!out.some((o) => samePathMapped(o, m, rules, platform))) out.push(m)
  }
  return out
}

/** Schluessel eines Objekts (z. B. learned-files.json: Datei -> Eintrag) abbilden; bei Doppelten gewinnt der spaetere Eintrag. */
export function mapRecordKeys<T>(rec: Record<string, T>, rules: readonly PathMapRule[], platform: string): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(rec)) out[mapPath(k, rules, platform)] = v
  return out
}

// ---------------------------------------------------------------------------
// Einstellungen: Pfadfelder fuer dieses System aufbereiten und beim Speichern zurueckfuehren
// ---------------------------------------------------------------------------

/**
 * Felder, die je System verschieden sein MUESSEN (Programme/Installationsordner, z. B. llama-swap.exe vs. llama-swap).
 * Windows nutzt wie bisher das Feld selbst; andere Systeme speichern ihren Wert unter data.perOs[<plattform>][<feld>],
 * damit ein gemeinsamer Datenordner den Windows-Wert nie ueberschreibt.
 */
export const PER_OS_FIELDS = ['server.exePath', 'server.configPath', 'web.searxngDir', 'ui.editorCommand'] as const // Welle 18: Editor-Programm je System
type PerOsField = (typeof PER_OS_FIELDS)[number]

function getField(s: Settings, f: PerOsField): string {
  const [g, k] = f.split('.') as [string, string]
  const v = (s as unknown as Record<string, Record<string, unknown>>)[g]?.[k]
  return typeof v === 'string' ? v : ''
}
function setField(s: Settings, f: PerOsField, v: string): void {
  const [g, k] = f.split('.') as [string, string]
  const grp = (s as unknown as Record<string, Record<string, unknown>>)[g]
  if (grp && (k in grp || v !== '')) grp[k] = v
}

/**
 * Gespeicherte Einstellungen (roh) fuer dieses System aufbereiten: Pfade abbilden (Wissensquellen, Lernordner,
 * Projektreihenfolge, Speicherordner), systemeigene Felder einsetzen. Gibt eine Kopie zurueck.
 * `extraRules` = automatische Regeln (z. B. Datenordner Windows <-> Linux), stehen hinter den Regeln des Benutzers.
 */
export function localizeSettings(raw: Settings, platform: string, extraRules: readonly PathMapRule[] = []): Settings {
  const s = structuredClone(raw)
  const rules = [...(s.data?.pathMap ?? []), ...extraRules]
  const map = (p: string): string => mapPath(p, rules, platform)
  s.knowledge.sources = s.knowledge.sources.map((src) => ({ ...src, path: map(src.path) }))
  s.memory.learnDir = map(s.memory.learnDir)
  // Welle 14: dauerhafte Freigaben gelten je Projektordner - auch nach dem Wechsel Windows <-> Linux
  if (s.agent.commandRules?.length) s.agent.commandRules = s.agent.commandRules.map((r) => ({ ...r, cwd: map(r.cwd) }))
  // Ohne gueltige Regel exakt wie bisher (auch keine Doppelten-Bereinigung)
  if (validRules(rules).length) s.ui.pinnedProjects = mapPathList(s.ui.pinnedProjects, rules, platform)
  if (validRules(rules).length && s.ui.projectNames) s.ui.projectNames = mapRecordKeys(s.ui.projectNames, rules, platform)
  // Speicherordner: auf diesem System nicht benutzbar (fremder Stil, keine Regel) -> wie leer behandeln (Projekt/docs/web)
  const saveDir = map(s.web.saveDir ?? '')
  s.web.saveDir = isForeignPath(saveDir, platform) ? '' : saveDir
  if (platform === 'win32') {
    for (const f of PER_OS_FIELDS) if (isForeignPath(getField(s, f), platform)) setField(s, f, '')
  } else {
    const own = s.data?.perOs?.[platform] ?? {}
    for (const f of PER_OS_FIELDS) {
      const top = getField(s, f)
      setField(s, f, own[f] ?? (pathStyle(top) === 'windows' ? '' : top))
    }
  }
  return s
}

/**
 * Gegenstueck zu localizeSettings beim Speichern: `next` (vom Renderer, im Stil dieses Systems) wird so abgelegt, dass
 * Werte des anderen Systems erhalten bleiben. `prevRaw` = bisher gespeicherte Rohfassung (null = noch keine Datei).
 */
export function delocalizeSettings(next: Settings, prevRaw: Settings | null, platform: string): Settings {
  const s = structuredClone(next)
  // Werte anderer Systeme kommen von der Platte (Wahrheit), nicht aus dem (evtl. alten) Entwurf des Renderers
  const perOs: Record<string, Record<string, string>> = structuredClone(prevRaw ? (prevRaw.data?.perOs ?? {}) : (next.data?.perOs ?? {}))
  // Speicherordner: leer gelassen, weil der gespeicherte Wert hier fremd war -> alten Wert behalten
  const prevSave = prevRaw?.web.saveDir ?? ''
  if (!(s.web.saveDir ?? '').trim() && prevSave && isForeignPath(mapPath(prevSave, prevRaw?.data?.pathMap ?? [], platform), platform)) s.web.saveDir = prevSave
  if (platform !== 'win32') {
    // Feld selbst gehoert Windows (wie bisher); der Wert dieses Systems liegt unter data.perOs[<plattform>]
    const own: Record<string, string> = { ...(perOs[platform] ?? {}) }
    for (const f of PER_OS_FIELDS) {
      own[f] = getField(s, f)
      setField(s, f, prevRaw ? getField(prevRaw, f) : '')
    }
    perOs[platform] = own
  }
  s.data = { pathMap: s.data?.pathMap ?? [], perOs }
  return s
}

// ---------------------------------------------------------------------------
// Dateinamen
// ---------------------------------------------------------------------------

const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/** Dateiname, der auf Windows (NTFS) und Linux gueltig ist: ohne <>:"/\|?* und Steuerzeichen, ohne Punkt/Leerzeichen am Ende. */
export function safeFileName(name: string, fallback = 'datei'): string {
  // eslint-disable-next-line no-control-regex
  let s = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  if (!s) s = fallback
  if (WIN_RESERVED.test(s)) s = '_' + s
  return s.slice(0, 120)
}

/** Ist der Name auf beiden Systemen ohne Aenderung gueltig? */
export function isSafeFileName(name: string): boolean {
  return name.length > 0 && safeFileName(name) === name
}
