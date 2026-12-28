// Welle 19 Punkt 1: Schreibschutz fuer .forge/pruefer/ (Tests des unabhaengigen Pruefers).
// Der Entwickler-Agent darf diese Tests weder schreiben noch aendern noch loeschen - sonst koennte er sie "gruen machen".
// Zwei Schichten: (1) Pruefung im Tool-Registry vor jedem write_file/edit_file/run_command/run_background (und jedem anderen
// schreibenden Tool mit Pfad-Argument), (2) Pruefsummen-Manifest: der Pruefer schreibt beim Anlegen sha256 je Datei; vor der
// Ausfuehrung wird verglichen - jede Aenderung von aussen (auch ueber Umwege) ergibt "manipuliert" statt Gruen.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PRUEFER_DIR, type ToolDefinition } from '../types'
import { isWindows, pathStartsWith } from '../platform'

export const PRUEFER_MANIFEST = 'manifest.json'

/** Hinweis an das Modell, wenn es den Ordner anfassen will (deutsch). */
export const PRUEFER_LOCK_MESSAGE = `Gesperrt: ${PRUEFER_DIR}/ gehört dem unabhängigen Prüfer. Diese Tests darfst du nicht anlegen, ändern oder löschen – passe stattdessen den Projektcode an. Lesen geht mit read_file.`

/** Absoluter Pfad des Prueferordners eines Projekts. */
export function prueferDir(cwd: string): string {
  return resolve(cwd, ...PRUEFER_DIR.split('/'))
}

/** Liegt der Pfad (absolut oder relativ zu cwd) im Prueferordner oder ist er der Ordner selbst bzw. .forge? */
export function isPrueferPath(cwd: string, p: string): boolean {
  if (!p.trim()) return false
  const abs = resolve(cwd, p.trim())
  const dir = prueferDir(cwd)
  const forge = resolve(cwd, '.forge')
  // .forge selbst (ueberschreiben/loeschen) trifft auch den Prueferordner
  return pathStartsWith(abs, dir) || abs === forge || abs.toLowerCase() === forge.toLowerCase()
}

/** Befehl, der den Prueferordner anfasst: jede Erwaehnung von .forge/pruefer, Loeschen/Verschieben von .forge als Ganzes,
 *  "git clean -d" ohne Ausnahme fuer .forge. Lesen geht ueber read_file (Shell-Befehle sind nicht sicher als "nur lesen" erkennbar). */
export function commandTouchesPruefer(command: string): boolean {
  const c = command.replace(/\^/g, '') // cmd.exe-Escapes
  if (/\.forge["']?[\\/]+["']?pruefer/i.test(c)) return true
  if (/(^|[\s;&|(])(rm|rmdir|del|erase|rd|mv|move|ren|rename|remove-item|ri|rimraf|trash|shred)\b[^\n;&|]*?(^|[\s"'=])\.forge[\\/]?(?=$|[\s"';&|)])/i.test(c)) return true
  if (/(^|[\s"'])\.forge[\\/]*\*/.test(c)) return true // .forge/* bzw. .forge\*
  if (/\bgit\s+clean\b/i.test(c) && /\s-[a-z]*d/i.test(c) && !/(-e|--exclude)[=\s]+["']?\.forge/i.test(c)) return true
  return false
}

const PATH_ARGS = ['path', 'file', 'target', 'dest', 'destination', 'out', 'output', 'to', 'dir', 'directory', 'filename']

/** Pruefung im Tool-Registry: Fehlermeldung, wenn der Aufruf den Prueferordner schreiben wuerde; sonst null. */
export function prueferGuard(def: Pick<ToolDefinition, 'name' | 'kind'>, args: Record<string, unknown>, cwd: string, ziele?: { cwd: string; ziel: (p: string) => string | null }): string | null {
  // Welle 74: liegt der Hauptordner in einem weiteren Ordner, fuehrt auch "name/…/.forge/pruefer" hierher - darum zaehlt der echte Ort
  const trifft = (p: string): boolean => {
    if (isPrueferPath(cwd, p)) return true
    const z = ziele?.ziel(p)
    return !!z && isPrueferPath(ziele!.cwd, z)
  }
  if (def.kind === 'exec' || def.name === 'run_command' || def.name === 'run_background') {
    const cmd = typeof args.command === 'string' ? args.command : ''
    const workdir = typeof args.cwd === 'string' ? args.cwd : ''
    if (commandTouchesPruefer(cmd) || (workdir && trifft(workdir))) return PRUEFER_LOCK_MESSAGE
    return null
  }
  if (def.kind !== 'write' && def.name !== 'write_file' && def.name !== 'edit_file') return null
  for (const k of PATH_ARGS) {
    const v = args[k]
    if (typeof v === 'string' && trifft(v)) return PRUEFER_LOCK_MESSAGE
  }
  return null
}

// ---- Pruefsummen-Manifest ----

/** Gegenpruefung F3: Ausgangsstand einer strengen Projekt-Pruefung (vor dem ersten Pruefer-Lauf gemessen). */
export interface ProjectBaseline {
  red: boolean
  /** Normalisierte Meldungszeilen (ohne Zeilen-/Spaltennummern). */
  lines: string[]
}

export interface PrueferManifest {
  task: string
  createdAt: number
  files: Record<string, string> // Dateiname -> sha256 (Zeilenenden vereinheitlicht, Gegenpruefung F4)
  /** Welle 19: verworfene Tests (Schiedsrichter test_falsch bzw. Benutzer) -> Grund. Laufen nicht mehr. */
  discarded?: Record<string, string>
  /** Gegenpruefung F3: Ausgangsstand der strengen Projekt-Pruefungen (Bezeichnung -> Meldungen). */
  baseline?: Record<string, ProjectBaseline>
  /** Welle 33: wer einen Prueftest zuletzt veraendert hat (Dateiname -> "run_command „black .“" bzw. Hook) - fuer den Bericht. */
  changedBy?: Record<string, string>
}

export function sha256(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Gegenpruefung F4: Pruefsumme eines Prueftests mit vereinheitlichten Zeilenenden (git autocrlf unter Windows aendert sonst
 *  die Pruefsumme, und der Test galt als "manipuliert"). */
export function testHash(content: string | Buffer): string {
  return sha256(normalizeTestText(content))
}

/** Welle 33: nur Inhalt zaehlt - Zeilenenden, ein BOM am Anfang (PowerShell/Editoren unter Windows) und Leerzeilen am Dateiende
 *  (Formatierer, "Leerzeile am Ende einfuegen") aendern keine Testerwartung und duerfen die Pruefsumme nicht aendern. */
export function normalizeTestText(content: string | Buffer): string {
  const t = typeof content === 'string' ? content : content.toString('utf8')
  return t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '') + '\n'
}

/** Pruefsumme vor Welle 33 (nur Zeilenenden vereinheitlicht) - aeltere Manifeste gelten weiter. */
function testHashV1(buf: Buffer): string {
  return sha256(buf.toString('utf8').replace(/\r\n?/g, '\n'))
}

// ---- Gegenpruefung F8: Kopie der Pruefsummen im Forge-Datenordner (je Projektpfad) ----
// Das Manifest im Projekt kann ein Skript zusammen mit den Tests umschreiben oder loeschen ("cd .forge && rm -rf pruefer").
// Die Kopie im Datenordner ist massgeblich: fehlt der Ordner im Projekt, waehrend dort noch Pruefsummen stehen, gilt jeder
// Test als "manipuliert" (gelöscht) statt still zu verschwinden.

let shadowDirFn: (() => string) | null = null

/** Ordner fuer die Pruefsummen-Kopien setzen (Hauptprozess: <Daten>/pruefer-pruefsummen). null = aus (Tests, CLI). */
export function setPrueferShadowDir(fn: (() => string) | null): void {
  shadowDirFn = fn
}

/** Datei der Pruefsummen-Kopie eines Projekts (null = keine Kopie konfiguriert). */
export function shadowManifestPath(cwd: string): string | null {
  if (!shadowDirFn) return null
  let dir: string
  try {
    dir = shadowDirFn()
  } catch {
    return null
  }
  let key = resolve(cwd).replace(/\\/g, '/').replace(/\/+$/, '')
  if (isWindows()) key = key.toLowerCase()
  return join(dir, `${sha256(key).slice(0, 32)}.json`)
}

function readJsonManifest(p: string | null): PrueferManifest | null {
  if (!p || !existsSync(p)) return null
  try {
    const m = JSON.parse(readFileSync(p, 'utf8')) as PrueferManifest
    return m && typeof m.files === 'object' && m.files ? m : null
  } catch {
    return null
  }
}

/** Manifest im Projekt (ohne Kopie). */
export function readProjectManifest(cwd: string): PrueferManifest | null {
  return readJsonManifest(join(prueferDir(cwd), PRUEFER_MANIFEST))
}

/** Massgebliches Manifest: die Kopie im Datenordner (falls vorhanden), sonst das im Projekt. */
export function readManifest(cwd: string): PrueferManifest | null {
  return readJsonManifest(shadowManifestPath(cwd)) ?? readProjectManifest(cwd)
}

export function writeManifest(cwd: string, m: PrueferManifest): void {
  mkdirSync(prueferDir(cwd), { recursive: true })
  const text = JSON.stringify(m, null, 2)
  writeFileSync(join(prueferDir(cwd), PRUEFER_MANIFEST), text, 'utf8')
  const sp = shadowManifestPath(cwd)
  if (sp) {
    try {
      mkdirSync(join(sp, '..'), { recursive: true })
      writeFileSync(sp, text, 'utf8')
    } catch {
      /* Datenordner nicht beschreibbar - das Projekt-Manifest reicht */
    }
  }
}

/** Alle Pruefsummen eines Projekts vergessen (Benutzer: "Alles zurücksetzen"). */
export function removeManifests(cwd: string): void {
  for (const p of [join(prueferDir(cwd), PRUEFER_MANIFEST), shadowManifestPath(cwd)]) {
    if (!p) continue
    try {
      rmSync(p, { force: true })
    } catch {
      /* schon weg */
    }
  }
}

/** Unveraendert seit dem Anlegen durch den Pruefer? false = fehlt im Manifest, Datei fehlt oder Inhalt geaendert.
 *  Zeilenenden zaehlen nicht (F4); aeltere Manifeste mit der rohen Pruefsumme gelten weiter. */
export function fileIntact(cwd: string, name: string, m: PrueferManifest | null): boolean {
  const want = m?.files[name]
  if (!want) return false
  try {
    const buf = readFileSync(join(prueferDir(cwd), name))
    return testHash(buf) === want || testHashV1(buf) === want || sha256(buf) === want
  } catch {
    return false
  }
}

// ---- Welle 33: Waechter um Befehle und Hooks ----
// Befund "Prüftest wurde nach dem Anlegen verändert": der Schreibschutz oben sperrt nur Aufrufe, die .forge/pruefer NENNEN.
// Ein Formatierer ueber das ganze Projekt ("black .", "ruff format .", "prettier --write .", "gofmt -w .") oder ein
// onFinish-/afterEdit-Hook aus forge.json schreibt die Prueftests trotzdem um - .forge ist bei diesen Werkzeugen nicht
// ausgenommen. Darum: vor jedem Befehl den Inhalt der unveraenderten Prueftests merken, danach vergleichen; jede Aenderung
// wird sofort zurueckgeschrieben (der Harness darf das) und mit Verursacher im Manifest vermerkt.

export interface PrueferSnapshot {
  cwd: string
  /** Dateiname -> Inhalt (nur Tests, die beim Merken unveraendert waren). */
  files: Map<string, Buffer>
}

/** Unveraenderte Prueftests merken. null = keine Prueftests (kein Aufwand). */
export function snapshotPrueferTests(cwd: string): PrueferSnapshot | null {
  if (!existsSync(prueferDir(cwd))) return null
  const m = readManifest(cwd)
  if (!m || !Object.keys(m.files).length) return null
  const files = new Map<string, Buffer>()
  for (const name of Object.keys(m.files)) {
    try {
      const buf = readFileSync(join(prueferDir(cwd), name))
      if (fileIntactBuf(buf, m.files[name]!)) files.set(name, buf)
    } catch {
      /* fehlt schon */
    }
  }
  return files.size ? { cwd, files } : null
}

function fileIntactBuf(buf: Buffer, want: string): boolean {
  return testHash(buf) === want || testHashV1(buf) === want || sha256(buf) === want
}

/** Nach dem Befehl vergleichen: veraenderte oder geloeschte Prueftests zurueckschreiben, Verursacher vermerken.
 *  Rueckgabe: betroffene Dateinamen (leer = nichts passiert). */
export function restorePrueferTests(snap: PrueferSnapshot | null, who: string): string[] {
  if (!snap) return []
  const changed: string[] = []
  const cur = readManifest(snap.cwd)
  for (const [name, before] of snap.files) {
    const want = cur?.files[name]
    // Der Pruefer selbst hat den Test inzwischen ersetzt bzw. verworfen (anderer Eintrag im Manifest) - nicht zuruecksetzen
    if (!want || !fileIntactBuf(before, want)) continue
    const p = join(prueferDir(snap.cwd), name)
    let now: Buffer | null = null
    try {
      now = readFileSync(p)
    } catch {
      now = null
    }
    if (now && (now.equals(before) || fileIntactBuf(now, want))) continue
    changed.push(name)
    try {
      mkdirSync(prueferDir(snap.cwd), { recursive: true })
      writeFileSync(p, before)
    } catch {
      /* nicht zurueckschreibbar - der Bericht nennt dann den Verursacher */
    }
  }
  if (changed.length) {
    const m = readManifest(snap.cwd)
    if (m) {
      m.changedBy = { ...(m.changedBy ?? {}) }
      for (const n of changed) m.changedBy[n] = who.slice(0, 200)
      writeManifest(snap.cwd, m)
    }
  }
  return changed
}

/** Hinweis an die Tool-Ausgabe (deutsch), wenn ein Befehl Prueftests veraendert hat. */
export function prueferRestoredNote(names: string[]): string {
  if (!names.length) return ''
  return `\nHinweis (Forge): Dieser Befehl hat Prüftests in ${PRUEFER_DIR}/ verändert (${names.join(', ')}). Forge hat sie wiederhergestellt. Nimm .forge/ beim Formatieren aus (z. B. --exclude .forge bzw. .prettierignore) und ändere den Projektcode, nicht die Tests.`
}
