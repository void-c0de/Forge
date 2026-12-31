// Welle 18 C Punkt 9: Forge-Doktor - prueft Werkzeuge, Modell-Server, Dienste und System und zeigt je Punkt eine Ampel mit
// "Was tun?". Bewusst OHNE Electron-Import: alle Abfragen kommen als Abhaengigkeiten (robust-wire.ts), damit vitest jede Lage mit
// erfundenen Werten pruefen kann. Der Doktor aendert nichts - Knoepfe (Beenden, Server starten, Einstellungen) loest die Oberflaeche aus.
// Netz: nur der eigene Modell-Server (127.0.0.1) und SearXNG; GitHub wird NICHT nach Updates gefragt (Stand der letzten
// Pruefung des Updaters), das Kontextfenster nur abgefragt, wenn das Modell schon geladen ist (sonst wuerde llama-swap es laden).
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  ContextWindowSource, DataLockState, EngineReport, DoctorGroup, DoctorItem, DoctorLevel, DoctorReport, ModelsInfo, ServerStatus, Settings, UpdateStatus
} from '../core/types'
import { CACHE_TYP_GROB_SATZ } from '../core/types'
import { orphanText } from './server'
import { ZUGANG_SATZ } from '../core/update-pause'

/** Ergebnis der Suche nach einem Programm (PATH) samt "--version". */
export interface ProgramProbe { found: boolean; name?: string; path?: string; version?: string; note?: string }

export type GpuCheck =
  | {
      kind: 'linux'
      enabled: boolean
      driPrime?: string
      chosen?: { node: string; driver?: string }
      nodes: number
      /** tatsaechlich genutzter Knoten aus /proc/<GPU-Prozess>/cmdline; null = GPU-Prozess ohne Override, undefined = nicht lesbar */
      actual?: { node: string | null; driver?: string; vramBytes?: number; pci?: string; bootVga?: boolean } | null
      /** DRI_PRIME gesetzt, aber keinem Render-Knoten zuordenbar */
      driPrimeUnresolved?: boolean
    }
  | { kind: 'win'; enabled: boolean; packaged: boolean; set: boolean | null }
  | { kind: 'other' }

export interface DoctorDeps {
  platform: string
  /** erstes vorhandene Programm aus names (PATH) mit "--version" befragen */
  probe(names: readonly string[]): Promise<ProgramProbe>
  settings: Pick<Settings, 'model' | 'server' | 'web'>
  llama: { exe: string; config: string; exeExists: boolean; configExists: boolean; modelCount: number }
  serverStatus(): Promise<ServerStatus>
  modelsInfo(): Promise<ModelsInfo>
  modelLoadState(): Promise<'loaded' | 'loading' | 'unknown'>
  probeWindow(): Promise<{ contextWindow: number; source: ContextWindowSource }>
  fallbackWindow(): { contextWindow: number; source: ContextWindowSource }
  searxng(): Promise<{ alive: boolean; installed: boolean; url: string; autoStart: boolean; dir: string }>
  updateStatus(): UpdateStatus | null
  gpu(): Promise<GpuCheck>
  disk(): { dir: string; freeBytes: number | null }
  dataDir(): { dir: string; writable: boolean; readOnlyDir?: string | null; error?: string; lock: { state: DataLockState; message: string } }
  now(): number
  /** Welle 33 B3: Sprachserver im PATH (nur gesucht, nicht gestartet) und ob LSP eingeschaltet ist. Fehlt = Punkt entfaellt. */
  lsp?(): { enabled: boolean; servers: { id: string; label: string; path: string | null }[] }
  /** Welle 27 Punkte 17/18: Engine-Werte (nur lesend) und Template-Selbsttest. Fehlt = Punkt entfaellt. */
  engine?(): Promise<EngineReport | null>
}

const GIB = 1024 ** 3
const fmtGb = (b: number): string => `${(b / GIB).toFixed(b < 10 * GIB ? 1 : 0).replace('.', ',')} GB`
const fmtTok = (n: number): string => n.toLocaleString('de-DE')
const day = (iso: string): string => {
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('de-DE') : iso
}

/** Promise mit Zeitlimit - Rueckfallwert statt endlosem Warten (ein haengender Dienst darf den Doktor nie blockieren). */
export async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let t: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([p.catch(() => fallback), new Promise<T>((r) => { t = setTimeout(() => r(fallback), ms) })])
  } finally {
    if (t) clearTimeout(t)
  }
}

// ---------------------------------------------------------------------------
// Programme im PATH (ohne Shell; Windows: nur .exe/.com, wie libuv sie startet)
// ---------------------------------------------------------------------------

/** Programm im PATH suchen. Windows: Name + .exe/.com (ohne Endung), Trenner ";". Gibt den vollen Pfad zurueck. */
export function findProgram(name: string, env: Record<string, string | undefined> = process.env, platform: string = process.platform): string | null {
  const win = platform === 'win32'
  const pathVar = env['PATH'] ?? env['Path'] ?? ''
  const exts = win ? (/\.(exe|com)$/i.test(name) ? [''] : ['.exe', '.com']) : ['']
  for (const raw of pathVar.split(win ? ';' : ':')) {
    const d = raw.trim().replace(/^"|"$/g, '')
    if (!d) continue
    for (const e of exts) {
      const p = win ? `${d.replace(/[\\/]+$/, '')}\\${name}${e}` : join(d, name + e)
      try {
        if (statSync(p).isFile()) return p
      } catch {
        /* weiter */
      }
    }
  }
  return null
}

/** Erste nicht leere Zeile (gekuerzt). */
export function firstLine(text: string): string {
  return (text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '').slice(0, 120)
}

export type ExecLike = (file: string, args: string[], opts: { timeout: number; windowsHide: boolean; cwd: string }, cb: (err: Error | null, stdout: string, stderr: string) => void) => void

const defaultExec: ExecLike = (file, args, opts, cb) => {
  execFile(file, args, { ...opts, encoding: 'utf8', maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => cb(err, String(stdout ?? ''), String(stderr ?? '')))
}

/** names der Reihe nach: im PATH suchen, mit "--version" starten (8 s). Microsoft-Store-Platzhalter (python.exe) zaehlt nicht. */
export async function probeProgram(names: readonly string[], o: { env?: Record<string, string | undefined>; platform?: string; exec?: ExecLike; find?: (n: string) => string | null } = {}): Promise<ProgramProbe> {
  const platform = o.platform ?? process.platform
  const find = o.find ?? ((n: string) => findProgram(n, o.env ?? process.env, platform))
  const exec = o.exec ?? defaultExec
  let note: string | undefined
  for (const name of names) {
    const path = find(name)
    if (!path) continue
    const r = await new Promise<{ ok: boolean; out: string }>((resolve) => {
      try {
        exec(path, ['--version'], { timeout: 8000, windowsHide: true, cwd: tmpdir() }, (err, stdout, stderr) => resolve({ ok: !err, out: firstLine(stdout) || firstLine(stderr) }))
      } catch {
        resolve({ ok: false, out: '' })
      }
    })
    if (r.ok) return { found: true, name, path, version: r.out || 'Version unbekannt' }
    note = /[\\/]WindowsApps[\\/]/i.test(path) ? 'nur der Microsoft-Store-Platzhalter gefunden (kein echtes Programm)' : `${path} lässt sich nicht starten`
  }
  return { found: false, ...(note ? { note } : {}) }
}

// ---------------------------------------------------------------------------
// Pruefpunkte
// ---------------------------------------------------------------------------

const item = (group: DoctorGroup, id: string, label: string, level: DoctorLevel, detail: string, fix?: string, action?: DoctorItem['action']): DoctorItem =>
  ({ id, group, label, level, detail, ...(fix ? { fix } : {}), ...(action ? { action } : {}) })

function toolItem(id: string, label: string, p: ProgramProbe, missingFix: string, level: DoctorLevel = 'warn'): DoctorItem {
  if (p.found) return item('werkzeuge', id, label, 'ok', `${p.version}${p.path ? ` · ${p.path}` : ''}`)
  return item('werkzeuge', id, label, level, p.note ? `nicht gefunden – ${p.note}` : 'nicht gefunden', missingFix)
}

export async function toolItems(d: Pick<DoctorDeps, 'platform' | 'probe'>): Promise<DoctorItem[]> {
  const win = d.platform === 'win32'
  const [node, py, cxx, git, make, cmake] = await Promise.all([
    d.probe(['node']),
    d.probe(win ? ['python', 'py'] : ['python3', 'python']),
    d.probe(['g++', 'clang++']),
    d.probe(['git']),
    d.probe(win ? ['make', 'mingw32-make'] : ['make']),
    d.probe(['cmake'])
  ])
  const restart = ' Danach Forge neu starten, damit es das Programm findet.'
  const items = [
    toolItem('node', 'Node.js', node, (win
      ? 'Für JavaScript-/TypeScript-Projekte (npm, Prüfbefehle wie „npm test“): Node.js LTS von nodejs.org installieren.'
      : 'Für JavaScript-/TypeScript-Projekte: „sudo apt install nodejs npm“ (Ubuntu/Debian) bzw. „sudo dnf install nodejs“ (Fedora).') + restart),
    toolItem('python', 'Python', py, (win
      ? 'Für Python-Projekte und Skripte: python.org → Download; beim Installieren „Add python.exe to PATH“ anhaken. Der Platzhalter aus dem Microsoft Store reicht nicht.'
      : 'Für Python-Projekte und Skripte: „sudo apt install python3“ bzw. „sudo dnf install python3“.') + restart),
    toolItem('cxx', 'C/C++-Compiler (g++/clang)', cxx, (win
      ? 'Für C/C++-Projekte und die Syntaxprüfung nach jeder Änderung: MSYS2 (msys2.org) installieren, dort „pacman -S mingw-w64-ucrt-x86_64-gcc“ ausführen und den Ordner „…\\msys64\\ucrt64\\bin“ zum PATH hinzufügen. Alternativ LLVM (clang).'
      : 'Für C/C++-Projekte und die Syntaxprüfung nach jeder Änderung: „sudo apt install build-essential“ (Ubuntu/Debian) bzw. „sudo dnf install gcc-c++“ (Fedora).') + restart),
    toolItem('git', 'git', git, (win
      ? 'git-scm.com → Download für Windows. Ohne git merkt sich Forge vor einem Auftrag keinen Stand und schlägt keinen Commit vor: Was ein Befehl löscht oder überschreibt, lässt sich dann nicht zurückholen.'
      : '„sudo apt install git“ bzw. „sudo dnf install git“. Ohne git merkt sich Forge vor einem Auftrag keinen Stand und schlägt keinen Commit vor: Was ein Befehl löscht oder überschreibt, lässt sich dann nicht zurückholen.') + restart)
  ]
  if (make.found || cmake.found) {
    const parts = [make.found ? make.version : 'make fehlt', cmake.found ? cmake.version : 'cmake fehlt']
    items.push(item('werkzeuge', 'build', 'Build-Werkzeuge (make/cmake)', 'ok', parts.join(' · ')))
  } else {
    items.push(item('werkzeuge', 'build', 'Build-Werkzeuge (make/cmake)', 'warn', 'weder make noch cmake gefunden', (win
      ? 'Für C/C++-Projekte mit Makefile oder CMakeLists.txt (Abschluss-Build mit Linken): CMake von cmake.org bzw. make über MSYS2 („pacman -S make“).'
      : 'Für C/C++-Projekte mit Makefile oder CMakeLists.txt (Abschluss-Build mit Linken): „sudo apt install make cmake“ bzw. „sudo dnf install make cmake“.') + restart))
  }
  return items
}

/** Welle 33 B3: Sprachserver (LSP). Fehlt einer, ist das nur ein Hinweis - Forge faellt still auf Syntaxpruefung/Wortsuche zurueck. */
export function lspItem(platform: string, l: { enabled: boolean; servers: { id: string; label: string; path: string | null; note?: string }[] }): DoctorItem {
  const label = 'Sprachserver (LSP)'
  if (!l.enabled) return item('werkzeuge', 'lsp', label, 'info', 'ausgeschaltet (Einstellungen → Verhalten → „Sprachserver benutzen“)')
  const found = l.servers.filter((s) => s.path)
  const missing = l.servers.filter((s) => !s.path)
  const win = platform === 'win32'
  const how: Record<string, string> = {
    clangd: win ? 'clangd: LLVM von llvm.org installieren (enthält clangd)' : 'clangd: „sudo apt install clangd“ bzw. „sudo dnf install clang-tools-extra“',
    typescript: 'TypeScript/JavaScript: „npm install -g typescript typescript-language-server“',
    pyright: 'Python: „npm install -g pyright“'
  }
  const fix = missing.length ? `Optional – mit Sprachserver sieht das Modell Typfehler direkt nach jeder Änderung und findet Definitionen genauer. ${missing.map((m) => how[m.id] ?? m.label).join('; ')}. Danach Forge neu starten.` : undefined
  if (!found.length) return item('werkzeuge', 'lsp', label, 'info', `keiner gefunden (${l.servers.map((s) => s.label).join(', ')}) – Forge nutzt Syntaxprüfung und Wortsuche`, fix)
  // Welle 34: Einstellungen je Server (zuletzt genutztes Projekt); nichts davon liegt im Projekt des Benutzers
  const notes = found.filter((s) => s.note).map((s) => `${s.label}: ${s.note}`)
  const cfg = notes.length ? ` · ${notes.join(' · ')}` : ' · Konfiguration automatisch (ohne Dateien im Projekt)'
  return item('werkzeuge', 'lsp', label, 'ok', `${found.map((s) => s.label).join(', ')}${missing.length ? ` · fehlt: ${missing.map((s) => s.label).join(', ')}` : ''}${cfg}`, fix)
}

const up = (st: ServerStatus | null): boolean => st?.state === 'running' || st?.state === 'foreign'

export function llamaItems(d: Pick<DoctorDeps, 'platform' | 'llama'>, st: ServerStatus | null): DoctorItem[] {
  const running = up(st)
  // Laeuft schon ein Modell-Server, muss Forge llama-swap nicht selbst starten - fehlende Pfade sind dann nur ein Hinweis
  const missing: DoctorLevel = running ? 'info' : 'error'
  const settings = { kind: 'open-settings' as const, label: 'Einstellungen → Modell → Server', tab: 'server' }
  const exe = d.llama.exeExists
    ? item('server', 'llama-exe', 'llama-swap (Programm)', 'ok', d.llama.exe)
    : item('server', 'llama-exe', 'llama-swap (Programm)', missing, `nicht gefunden: ${d.llama.exe}`,
      `${running ? 'Ein Modell-Server läuft schon – Forge braucht llama-swap nur, um ihn selbst zu starten. ' : 'Ohne llama-swap kann Forge den Modell-Server nicht starten. '}Einstellungen → Modell → Server eintragen (Programm von github.com/mostlygeek/llama-swap/releases).`, settings)
  const cfg = !d.llama.configExists
    ? item('server', 'llama-config', 'llama-swap (Konfiguration)', missing, `nicht gefunden: ${d.llama.config}`,
      `Die Konfiguration listet deine Modelle. Einstellungen → Modell → Server eintragen.`, settings)
    : d.llama.modelCount === 0
      ? item('server', 'llama-config', 'llama-swap (Konfiguration)', 'warn', `${d.llama.config} · keine Modelle eingetragen`, 'In der Datei unter „models:“ mindestens ein Modell eintragen (Name, Startbefehl mit llama-server).')
      : item('server', 'llama-config', 'llama-swap (Konfiguration)', 'ok', `${d.llama.config} · ${d.llama.modelCount} ${d.llama.modelCount === 1 ? 'Modell' : 'Modelle'}`)
  return [exe, cfg]
}

/** fehlt: Programm oder Konfiguration von llama-swap ist nicht da - dann hilft „Server starten“ nicht, sondern nur der richtige Pfad. */
export function serverItem(st: ServerStatus | null, autoStart: boolean, fehlt = false): DoctorItem {
  const label = 'Modell-Server erreichbar'
  if (!st) return item('server', 'server', label, 'warn', 'Zustand nicht feststellbar', 'Später erneut prüfen.')
  const start = fehlt ? { kind: 'open-settings' as const, label: 'Einstellungen → Modell → Server', tab: 'server' } : { kind: 'start-server' as const, label: 'Server starten' }
  const eintragen = 'Erst das Programm bzw. die Konfiguration eintragen, siehe oben.'
  switch (st.state) {
    case 'running':
      return item('server', 'server', label, 'ok', `läuft auf ${st.baseUrl}${st.managedByForge ? ' (von Forge gestartet)' : ''}`)
    case 'foreign':
      return item('server', 'server', label, 'ok', `läuft auf ${st.baseUrl} (nicht von Forge gestartet – Forge benutzt ihn)`)
    case 'starting':
      return item('server', 'server', label, 'info', 'startet gerade …', 'Ein paar Sekunden warten und erneut prüfen.')
    case 'error': {
      const hint = st.error?.hint ?? ''
      const log = st.logPath && !hint.includes(st.logPath) ? `Protokoll: ${st.logPath}` : ''
      return item('server', 'server', label, 'error', st.error?.message ?? 'Fehler beim Start', fehlt ? eintragen : [hint, log].filter(Boolean).join(' ') || undefined, start)
    }
    default:
      if (st.otherModelProcesses?.length) {
        return item('server', 'server', label, 'warn', `aus – ein anderer Modell-Server läuft (${st.otherModelProcesses.join(', ')}), Forge startet keinen zweiten`,
          st.orphanModelProcesses?.length ? 'Der andere Server ist verwaist (siehe oben) – „Beenden“ gibt den Grafikspeicher frei, danach kann Forge starten.' : 'Den anderen Server selbst beenden oder die Adresse auf ihn umstellen (Einstellungen → Modell).')
      }
      if (fehlt) return item('server', 'server', label, autoStart ? 'info' : 'warn', 'aus – Forge kann ihn noch nicht starten', eintragen, start)
      return autoStart
        ? item('server', 'server', label, 'info', 'aus – Forge startet ihn beim ersten Auftrag automatisch', 'Nichts zu tun. Sofort starten: Knopf rechts bzw. die Zeile „Modell-Server ist aus“ unten links.', start)
        : item('server', 'server', label, 'warn', 'aus – automatischer Start ist ausgeschaltet', 'Knopf „Server starten“ oder Einstellungen → Modell → „Server bei Bedarf starten“ einschalten.', start)
  }
}

export async function modelItems(d: Pick<DoctorDeps, 'settings' | 'modelsInfo' | 'modelLoadState' | 'probeWindow' | 'fallbackWindow'>, st: ServerStatus | null): Promise<DoctorItem[]> {
  const model = d.settings.model.model
  const fb = d.fallbackWindow()
  const srcText: Record<ContextWindowSource, string> = { server: 'vom Server gemeldet', settings: 'aus den Einstellungen', remembered: 'zuletzt gemessen', estimated: 'geschätzt' }
  if (!up(st)) {
    return [
      item('server', 'model', 'Modell-ID', 'info', `„${model}“ – nicht prüfbar, solange der Server nicht läuft`),
      item('server', 'nctx', 'Kontextfenster (n_ctx)', 'info', `${fmtTok(fb.contextWindow)} Token (${srcText[fb.source]}) – genau misst Forge beim nächsten Auftrag`)
    ]
  }
  const [info, load] = await Promise.all([withTimeout(d.modelsInfo(), 6000, null), withTimeout(d.modelLoadState(), 4000, 'unknown' as const)])
  const out: DoctorItem[] = []
  const pick = { kind: 'open-settings' as const, label: 'Einstellungen → Modell', tab: 'verbindung' }
  const nameVon = (id: string): string => info?.models.find((m) => m.id === id)?.name ?? id // so, wie der Server es nennt
  if (!info || info.status !== 'ok') {
    out.push(item('server', 'model', 'Modell-ID', 'warn', info?.error ? info.error.message : 'Modell-Liste nicht abrufbar', info?.error?.hint ?? 'Später erneut prüfen.'))
  } else if (info.fallback) {
    out.push(item('server', 'model', 'Modell-ID', 'warn', `„${info.fallback.wanted}“ fehlt auf dem Server – Forge nutzt „${nameVon(info.fallback.used)}“`, 'Einstellungen → Modell → „Modell für neue Chats“ auswählen, das der Server kennt (oder den Namen in der llama-swap-Konfiguration anpassen).', pick))
  } else if (!info.models.length) {
    out.push(item('server', 'model', 'Modell-ID', 'warn', 'der Server meldet keine Modelle', 'Die llama-swap-Konfiguration prüfen (Abschnitt „models:“).'))
  } else {
    const m = info.models.find((x) => x.id === model)
    out.push(item('server', 'model', 'Modell-ID', 'ok', `„${nameVon(model)}“${m?.name && m.name !== model ? ` (${model})` : ''} vorhanden${m?.loaded ? ' · geladen' : load === 'loading' ? ' · noch nicht geladen' : ''}`))
  }
  // Kontextfenster nur abfragen, wenn das Modell schon geladen ist bzw. kein llama-swap davor sitzt - sonst wuerde llama-swap
  // das Modell nur fuer den Doktor laden (Grafikspeicher, bis ~60 s)
  if (load === 'loading') {
    out.push(item('server', 'nctx', 'Kontextfenster (n_ctx)', 'info', `Modell noch nicht geladen – bekannt: ${fmtTok(fb.contextWindow)} Token (${srcText[fb.source]})`, 'Nichts zu tun – Forge misst die Größe beim nächsten Auftrag.'))
    return out
  }
  const w = await withTimeout(d.probeWindow(), 6000, fb)
  if (w.source === 'estimated') {
    out.push(item('server', 'nctx', 'Kontextfenster (n_ctx)', 'warn', `geschätzt ${fmtTok(w.contextWindow)} Token – der Server meldet keine Kontextgröße`,
      'In der llama-swap-Konfiguration beim Modell „--ctx-size“ (bzw. „-c“) setzen oder unter Einstellungen → Modell das Kontextfenster eintragen. Sonst rechnet Forge mit einer Schätzung.', pick))
  } else {
    out.push(item('server', 'nctx', 'Kontextfenster (n_ctx)', w.source === 'remembered' ? 'info' : 'ok', `${fmtTok(w.contextWindow)} Token (${srcText[w.source]})`))
  }
  return out
}

export function orphanItems(st: ServerStatus | null): DoctorItem[] {
  const orphans = st?.orphanModelProcesses ?? []
  if (orphans.length) {
    return orphans.map((o) => item('dienste', `orphan-${o.pid}`, 'Verwaister Modell-Server', 'error', `${orphanText([o])} – läuft ohne llama-swap`,
      'Er ist vermutlich übrig geblieben, nachdem llama-swap abgestürzt ist oder hart beendet wurde, und belegt Grafikspeicher (VRAM). Solange er läuft, startet Forge keinen Modell-Server. „Beenden“ beendet genau diesen einen Prozess (nach Rückfrage).',
      { kind: 'kill-orphan', label: 'Beenden', pid: o.pid }))
  }
  if (st?.otherModelProcesses?.length) {
    return [item('dienste', 'other-servers', 'Anderer Modell-Server', 'warn', `${st.otherModelProcesses.join(', ')} läuft (nicht von Forge, nicht auf ${st.baseUrl})`,
      'Gehört wohl zu einem anderen Programm. Forge startet keinen zweiten Modell-Server – beende ihn selbst oder stelle die Adresse auf ihn um (Einstellungen → Modell).')]
  }
  return [item('dienste', 'orphan', 'Verwaiste Modell-Server', 'ok', 'keiner')]
}

export function searxngItem(s: { alive: boolean; installed: boolean; url: string; autoStart: boolean; dir: string } | null): DoctorItem {
  const label = 'SearXNG (Websuche)'
  const settings = { kind: 'open-settings' as const, label: 'Einstellungen → Wissen & Werkzeuge', tab: 'internet' }
  if (!s) return item('dienste', 'searxng', label, 'warn', 'Zustand nicht feststellbar')
  if (s.alive) return item('dienste', 'searxng', label, 'ok', `läuft (${s.url})`)
  if (s.installed) {
    return item('dienste', 'searxng', label, 'warn', `installiert (${s.dir}), läuft aber nicht`, s.autoStart
      ? 'Startet automatisch zusammen mit dem Modell-Server. Bis dahin kann das Modell nicht im Internet suchen.'
      : 'Der automatische Start ist aus (Einstellungen → Wissen & Werkzeuge → „Suchmaschine mitstarten“).', settings)
  }
  return item('dienste', 'searxng', label, 'warn', `nicht gefunden (${s.dir})`,
    'Ohne SearXNG kann das Modell nicht im Internet suchen (web_search); Seiten laden (web_fetch) geht trotzdem. Installation: siehe START.txt bzw. LINUX.md; den Ordner unter Einstellungen → Wissen & Werkzeuge eintragen.', settings)
}

/** Updates: gehen ohne Zugang (Projekt oeffentlich) oder mit dem Token des Benutzers. Nur der Stand der letzten Suche, keine Anfrage. */
export function updateItem(u: UpdateStatus | null, now: number): DoctorItem {
  const label = 'Updates'
  const settings = { kind: 'open-settings' as const, label: 'Einstellungen → System', tab: 'updates' }
  if (!u) return item('dienste', 'update-token', label, 'info', 'Updater nicht verfügbar')
  if (u.dev) return item('dienste', 'update-token', label, 'info', 'Entwicklungsumgebung – hier wird nicht aktualisiert')
  const res = u.lastResult === 'aktuell' ? ' · Forge ist aktuell' : u.lastResult === 'neu' ? ' · Update verfügbar' : u.lastCheckAt ? '' : ' · noch nicht geprüft'
  const suchen = 'Später erneut prüfen (Einstellungen → System → „Jetzt suchen“).'
  // Forge ist oeffentlich: ein fehlender, abgelehnter oder unlesbarer Token stoert nicht
  if (u.ohneZugang) {
    if (u.lastResult === 'fehler' && u.message) return item('dienste', 'update-token', label, 'warn', `letzte Prüfung: ${u.message}`, suchen, settings)
    return item('dienste', 'update-token', label, 'ok', `gehen ohne eigenen Zugang${u.lastResult === 'warten' && u.message ? ` · ${u.message}` : res}`)
  }
  if (u.token.unreadable) return item('dienste', 'update-token', label, 'error', 'der gespeicherte Token lässt sich auf diesem System nicht entschlüsseln', 'Den Token unter Einstellungen → System neu eintragen.', settings)
  if (!u.token.set) {
    if (u.lastResult === 'ohne-token') return item('dienste', 'update-token', label, 'info', ZUGANG_SATZ, `Unter Einstellungen → System einen Lese-Token von GitHub eintragen (Anleitung dort).${u.autoCheck === false ? '' : ' Ohne ihn sieht Forge einmal am Tag nach, ob es auch so geht.'}`, settings)
    if (u.lastResult === 'fehler' && u.message) return item('dienste', 'update-token', label, 'warn', `letzte Prüfung: ${u.message}`, suchen, settings)
    return item('dienste', 'update-token', label, 'info', u.lastResult === 'warten' && u.message ? u.message : u.autoCheck === false ? 'automatische Suche ist aus' : 'noch nicht geprüft', suchen, settings)
  }
  if (u.token.invalid) return item('dienste', 'update-token', label, 'error', 'Zugang für Updates abgelaufen oder ungültig – GitHub lehnt ihn ab', 'Auf GitHub einen neuen Token erzeugen und unter Einstellungen → System eintragen.', settings)
  const exp = u.token.expiresAt ? new Date(u.token.expiresAt).getTime() : NaN
  if (Number.isFinite(exp) && exp <= now) return item('dienste', 'update-token', label, 'error', `Zugang für Updates abgelaufen am ${day(u.token.expiresAt!)}`, 'Auf GitHub einen neuen Token erzeugen und unter Einstellungen → System eintragen.', settings)
  if (Number.isFinite(exp) && exp - now < 14 * 86_400_000) return item('dienste', 'update-token', label, 'warn', `Zugang für Updates läuft am ${day(u.token.expiresAt!)} ab`, 'Rechtzeitig einen neuen Token erzeugen und eintragen (Einstellungen → System).', settings)
  if (u.lastResult === 'fehler' && u.message) return item('dienste', 'update-token', label, 'warn', `Zugang eingetragen – letzte Prüfung: ${u.message}`, suchen, settings)
  return item('dienste', 'update-token', label, 'ok', `Zugang eingetragen${u.token.expiresAt ? `, gültig bis ${day(u.token.expiresAt)}` : ''}${res}`)
}

export function gpuItem(g: GpuCheck | null): DoctorItem {
  const label = 'Grafik der Oberfläche (iGPU)'
  const look = { kind: 'open-settings' as const, label: 'Einstellungen → Aussehen', tab: 'darstellung' }
  if (!g || g.kind === 'other') return item('system', 'gpu', label, 'info', 'auf diesem System nicht nötig')
  if (g.kind === 'linux') {
    // Welle 29: was der GPU-Prozess wirklich nutzt (aus /proc/<pid>/cmdline), nicht nur was Forge angefordert hat.
    const a = g.actual
    const desc = (x: { node: string; driver?: string; vramBytes?: number; pci?: string }): string => {
      const parts = [x.driver, x.vramBytes ? `${Math.round((x.vramBytes / 1024 ** 3) * 10) / 10} GB VRAM` : '', x.pci ? `PCI ${x.pci}` : ''].filter(Boolean)
      return parts.length ? `${x.node} (${parts.join(', ')})` : x.node
    }
    const big = (x: { vramBytes?: number }): boolean => (x.vramBytes ?? 0) > 4 * 1024 ** 3
    const pre = g.driPrime ? `DRI_PRIME=${g.driPrime} · ` : ''
    if (a && a.node) {
      const txt = `${pre}GPU-Prozess rendert auf ${desc({ ...a, node: a.node })}`
      if (big(a) && g.nodes >= 2) return item('system', 'gpu', label, 'warn', `${txt} – das ist die große Karte, ihr VRAM fehlt dem Modell`,
        'DRI_PRIME auf die Prozessor-Grafik setzen (z. B. DRI_PRIME=pci-0000_05_00_0) oder Einstellungen → Aussehen einschalten, dann Forge neu starten.', look)
      return item('system', 'gpu', label, 'ok', `${txt}${g.nodes >= 2 ? ' – die große Karte bleibt frei fürs Modell' : ''}`)
    }
    if (a && a.node === null && g.nodes >= 2) return item('system', 'gpu', label, 'warn', `${pre}GPU-Prozess ohne festen Render-Knoten – Chromium nimmt die Karte des Monitors`,
      g.driPrimeUnresolved ? `DRI_PRIME=${g.driPrime} passt zu keinem Render-Knoten. Form pci-0000_05_00_0 verwenden (siehe ls -l /dev/dri/by-path).` : 'Einstellungen → Aussehen einschalten oder Forge mit DRI_PRIME=pci-<Adresse> starten, dann neu starten.', look)
    if (g.driPrimeUnresolved) return item('system', 'gpu', label, 'warn', `DRI_PRIME=${g.driPrime} passt zu keinem Render-Knoten – Standard-Rendering`, 'Form pci-0000_05_00_0 verwenden (siehe ls -l /dev/dri/by-path), dann Forge neu starten.')
    if (!g.enabled && !g.driPrime) return item('system', 'gpu', label, 'info', 'ausgeschaltet (Einstellungen → Aussehen)', 'Einschalten, wenn das Modell den Grafikspeicher der großen Karte ganz braucht (wirkt nach Neustart).', look)
    if (g.chosen) return item('system', 'gpu', label, 'ok', `${pre}Oberfläche auf ${g.chosen.node}${g.chosen.driver ? ` (${g.chosen.driver})` : ''} angefordert – GPU-Prozess nicht lesbar`)
    if (g.nodes < 2) return item('system', 'gpu', label, 'ok', 'nur eine Grafikkarte – nichts zu tun')
    return item('system', 'gpu', label, 'warn', 'zwei Grafikkarten, aber keine Prozessor-Grafik erkannt – die Oberfläche läuft auf der Standardkarte',
      'Kein Fehler, kostet nur etwas Grafikspeicher. Wer es selbst steuern will: Forge mit DRI_PRIME=pci-<Adresse> starten.')
  }
  if (!g.enabled) return item('system', 'gpu', label, 'info', 'ausgeschaltet (Einstellungen → Aussehen)', 'Einschalten, damit die große Grafikkarte ihren Speicher ganz dem Modell lassen kann.', look)
  if (!g.packaged) return item('system', 'gpu', label, 'info', 'gilt nur für die gepackte Forge.exe (Entwicklungsumgebung)')
  if (g.set === true) return item('system', 'gpu', label, 'ok', 'Forge.exe steht in Windows auf „Energiesparen“ (iGPU)')
  if (g.set === false) {
    return item('system', 'gpu', label, 'warn', 'noch nicht in Windows eingetragen',
      'Wirkt ab dem nächsten Start von Forge. Bleibt es dabei: Windows → Einstellungen → System → Anzeige → Grafik → Forge.exe → „Energiesparen“.')
  }
  return item('system', 'gpu', label, 'info', 'Windows-Einstellung nicht lesbar')
}

export function diskItem(disk: { dir: string; freeBytes: number | null }): DoctorItem {
  const label = 'Freier Speicher (Datenordner)'
  if (disk.freeBytes === null) return item('system', 'disk', label, 'info', 'nicht feststellbar')
  const fix = `Platz schaffen (Papierkorb leeren, alte Downloads löschen, in Forge unter „Alle Befehle“ → „Gelöschte Chats zurückholen“ endgültig löschen) – sonst kann Forge Chats, Wissen und Sicherungen nicht mehr speichern. Ordner: ${disk.dir}`
  if (disk.freeBytes < GIB) return item('system', 'disk', label, 'error', `nur noch ${fmtGb(disk.freeBytes)} frei`, fix)
  if (disk.freeBytes < 5 * GIB) return item('system', 'disk', label, 'warn', `nur noch ${fmtGb(disk.freeBytes)} frei`, fix)
  return item('system', 'disk', label, 'ok', `${fmtGb(disk.freeBytes)} frei`)
}

export function dataDirItem(d: ReturnType<DoctorDeps['dataDir']>, platform: string): DoctorItem {
  const label = 'Datenordner und Sperre'
  const daten = { kind: 'open-settings' as const, label: 'Einstellungen → System → Datenordner', tab: 'daten' }
  if (!d.writable) {
    return item('system', 'datadir', label, 'error', `${d.dir} ist nicht beschreibbar`, platform === 'win32'
      ? 'Rechte des Ordners prüfen (Eigenschaften → Sicherheit) oder unter Einstellungen → System → Datenordner einen anderen Ordner wählen.'
      : 'Liegt er auf einer Windows-Partition (NTFS): Windows ganz herunterfahren (Schnellstart aus, siehe START.txt) und die Partition mit Schreibrechten einbinden.', daten)
  }
  if (d.readOnlyDir) return item('system', 'datadir', label, 'warn', `der gemeinsame Ordner ${d.readOnlyDir} ist nur lesbar – Forge speichert vorerst in ${d.dir}`, 'Windows ganz herunterfahren (powercfg /h off, Schnellstart aus) – danach trägt Forge alles automatisch nach.')
  if (d.error) return item('system', 'datadir', label, 'warn', d.error, 'Einstellungen → System → Datenordner prüfen (Partition eingebunden?).', daten)
  switch (d.lock.state) {
    case 'frei':
    case 'eigen':
      return item('system', 'datadir', label, 'ok', `${d.dir} · gehört dieser Forge-Instanz`)
    case 'uebernommen':
      return item('system', 'datadir', label, 'info', d.lock.message)
    case 'fremd':
      return item('system', 'datadir', label, 'warn', d.lock.message, 'Denselben Datenordner nie auf zwei Systemen gleichzeitig benutzen – Windows immer ganz herunterfahren (Schnellstart aus).')
    case 'besetzt':
      return item('system', 'datadir', label, 'error', d.lock.message, 'Nur ein Forge-Fenster benutzen und das andere schließen. Nur wenn sicher keines mehr läuft: Einstellungen → System → Datenordner.', daten)
    default:
      return item('system', 'datadir', label, 'error', d.lock.message, 'Einstellungen → System → Datenordner prüfen.', daten)
  }
}

/** Gesamt-Ampel und Kurztext. */
export function summarize(items: readonly DoctorItem[]): { level: DoctorReport['level']; summary: string } {
  const errors = items.filter((i) => i.level === 'error').length
  const warns = items.filter((i) => i.level === 'warn').length
  const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`
  if (errors) return { level: 'rot', summary: `${n(errors, 'Problem', 'Probleme')}${warns ? `, ${n(warns, 'Hinweis', 'Hinweise')}` : ''} – unten steht jeweils, was zu tun ist.` }
  if (warns) return { level: 'gelb', summary: `Forge läuft, ${n(warns, 'Punkt verdient', 'Punkte verdienen')} einen Blick.` }
  return { level: 'gruen', summary: 'Alles bereit.' }
}

/** Welle 27 Punkte 17/18: Engine-Werte und Template-Selbsttest als Info-Punkt (Forge aendert keine Server-Flags). */
export function engineItem(r: EngineReport | null): DoctorItem {
  if (!r) return item('server', 'engine', 'Engine (KV-Cache)', 'info', 'nicht prüfbar – der Modell-Server antwortet nicht')
  const warn = /Achtung: Anhängen verändert frühere Runden/.test(r.template) // nicht bei „… verändert frühere Runden nicht“
  // Welle 39 Punkt 5: Template wirft den Denktext frueherer Antworten weg (supports_preserve_reasoning = false) - bei Hybrid-Modellen
  // (koennen nur zu Checkpoints zurueck) heisst das: nach JEDER Antwort springt der Server zurueck und liest ein Stueck neu ein
  const dropsReasoning = r.preserveReasoning === false && r.hybrid !== false
  const fixes = [
    warn ? 'Das Chat-Template rendert frühere Runden beim Anhängen neu – der Server muss dann viel neu einlesen. Forge ändert keine Server-Einstellungen; ein anderes Template bzw. eine neuere llama.cpp-Version hilft.' : '',
    dropsReasoning ? PRESERVE_REASONING_FIX : ''
  ].filter(Boolean)
  return item('server', 'engine', 'Engine (KV-Cache)', warn || dropsReasoning ? 'warn' : 'info', [r.summary, r.model ? `${r.model}.` : '', r.template, r.ram, dropsReasoning ? PRESERVE_REASONING_DETAIL : ''].filter(Boolean).join(' '),
    fixes.length ? fixes.join(' ') : undefined)
}

/** Welle 91: eingebaute Vorhersage-Stufe des Modells (MTP) - nur aus dem Startbefehl gelesen, immer eine ruhige Auskunft (nie gelb,
 *  kein „Was tun?“). null = nicht feststellbar (Startbefehl nicht gemeldet, andere Engine, Server aus): dann keine Zeile. */
export function mtpItem(r: EngineReport | null): DoctorItem | null {
  if (!r?.mtp) return null
  const datei = 'Ob deine Modelldatei diese Stufe enthält, kann Forge nicht sehen.'
  const detail = r.mtp === 'an'
    ? `An – im Startbefehl des Servers steht --spec-type ${r.specType ?? 'draft-mtp'}. ${datei} Laut Hersteller der Modelldateien braucht das rund 2 GB mehr Speicher; mit Bildern wurden Abstürze berichtet.`
    : `Aus – im Startbefehl des Servers steht ${r.specType ? `--spec-type ${r.specType}` : 'kein --spec-type'}. Manche Modelle (z. B. Qwen 3.6 und 3.8) bringen eine Vorhersage-Stufe mit, ` +
      `die das Schreiben schneller machen kann; der Server nutzt sie nur mit dem Startschalter --spec-type draft-mtp. ${datei} Das ist keine Störung, und Forge ändert nichts am Server.`
  return item('server', 'mtp', 'Eingebaute Beschleunigung (MTP)', 'info', detail)
}

/** Welle 91: Genauigkeit des Server-Zwischenspeichers (--cache-type-k/-v) - angezeigt; gelb nur bei der gröbsten Stufe q4.
 *  null = nicht feststellbar: dann keine Zeile. */
export function cacheTypItem(r: EngineReport | null): DoctorItem | null {
  if (!r?.cacheTyp) return null
  const label = 'Genauigkeit des Server-Zwischenspeichers'
  if (!r.cacheTypGrob) return item('server', 'cachetyp', label, 'info', r.cacheTyp)
  return item('server', 'cachetyp', label, 'warn', `${r.cacheTyp}. ${CACHE_TYP_GROB_SATZ}`,
    'Genauer rechnet der Server mit q8_0 oder ohne die Schalter --cache-type-k und --cache-type-v (-ctk, -ctv) im Startbefehl; das braucht mehr Grafikspeicher. Deine Entscheidung – Forge ändert nichts am Server.')
}

/** Welle 91: Befund aus Messwerten - der Server liest bei einem Modell mit Rückspring-Punkten mehrmals hintereinander fast alles neu,
 *  obwohl der Anfang unverändert war. Wortlaut „wahrscheinlich“; Forge ändert nichts. null = kein Befund: keine Zeile. */
export function cacheFehlerItem(r: EngineReport | null): DoctorItem | null {
  const f = r?.cacheFehler
  if (!f) return null
  const schalter = (name: string, v: number | undefined): string => `${name} ${v ?? 'nicht angegeben'}`
  return item('server', 'cachefehler', 'Zwischenspeicher des Servers', 'warn',
    `Wahrscheinlich ein bekannter Fehler des Modell-Servers: Er hat ${f.runden}-mal hintereinander fast den ganzen Chat neu gelesen, obwohl sich am Anfang nichts geändert hat ` +
    '(kein Modellwechsel, kein anderer Chat dazwischen, nichts gekürzt, Modell nicht neu geladen). Modelle wie Qwen 3.5, 3.6 und 3.8 können im Zwischenspeicher nur zu ' +
    'gespeicherten Punkten zurückspringen; mehrere Stände von llama.cpp aus 2026 werfen diese Punkte fälschlich weg. Dann wartest du bei jeder Nachricht, als wäre der Chat neu. ' +
    `Server-Stand: ${f.serverStand ?? 'nicht gemeldet'}. Im Startbefehl: ${schalter('--ctx-checkpoints', f.ctxCheckpoints)}, ${schalter('--checkpoint-min-step', f.checkpointMinStep)}.`,
    'llama.cpp auf einen neueren Stand bringen – das ist deine Entscheidung, Forge ändert nichts am Server. Bis dahin sind kürzere Chats schneller. Die Zeile verschwindet, sobald der Server wieder verwendet, was er schon gelesen hat, oder nach einem Neustart von Forge.')
}

/** Welle 39 Punkt 5: Befund, wenn /props supports_preserve_reasoning = false meldet. */
export const PRESERVE_REASONING_DETAIL = 'Achtung: Die Chat-Vorlage des geladenen Modells verwirft den Denktext früherer Antworten (Server meldet supports_preserve_reasoning = false).'
/** Welle 39 Punkt 5: Erklaerung und Abhilfe (Forge schreibt nie die llama-swap-Konfiguration). */
export const PRESERVE_REASONING_FIX =
  'Folge: Nach jeder Antwort sieht der nächste Request am Ende anders aus, als das Modell es erzeugt hat (der Denkblock fehlt). ' +
  'Ein Hybrid-Modell (z. B. Qwen 3.5/3.6/4) kann nur zu gespeicherten Checkpoints zurückspringen – der Server liest darum bei jeder Nachricht ' +
  'ein Stück des Verlaufs neu ein (je nach --checkpoint-min-step einige hundert bis tausend Token), statt nur die neue Nachricht. ' +
  'Abhilfe (deine Entscheidung, Forge ändert keine Server-Einstellungen): In der llama-swap-Konfiguration für dieses Modell eine Chat-Vorlage ' +
  'angeben, die den Denktext früherer Antworten behält (--chat-template-file <Datei>.jinja, z. B. die Vorlage aus dem Modell-Repository mit ' +
  'reasoning_content/„preserve thinking“), und llama-swap neu starten. Danach steht hier „Denktext im Verlauf: ja“. ' +
  'Eine fertige Vorlage erzeugt Forge bewusst nicht: Vorlagen unterscheiden sich je Modell, ein automatisch geänderter Text könnte das Modell verschlechtern.'

/** Alle Pruefungen (parallel, mit Zeitlimits). Wirft nie. */
export async function runDoctor(d: DoctorDeps): Promise<DoctorReport> {
  const st = await withTimeout(d.serverStatus(), 8000, null)
  const [tools, models, searx, gpu, engine] = await Promise.all([
    withTimeout(toolItems(d), 15_000, [item('werkzeuge', 'tools', 'Werkzeuge', 'warn', 'Prüfung dauerte zu lange')]),
    withTimeout(modelItems(d, st), 15_000, []),
    withTimeout(d.searxng(), 4000, null),
    withTimeout(d.gpu(), 6000, null),
    d.engine && up(st) ? withTimeout(d.engine(), 8000, null) : Promise.resolve(undefined)
  ])
  let dataItem: DoctorItem
  try {
    dataItem = dataDirItem(d.dataDir(), d.platform)
  } catch (e) {
    dataItem = item('system', 'datadir', 'Datenordner und Sperre', 'error', (e as Error).message)
  }
  let disk: DoctorItem
  try {
    disk = diskItem(d.disk())
  } catch {
    disk = diskItem({ dir: '', freeBytes: null })
  }
  let upd: DoctorItem
  try {
    upd = updateItem(d.updateStatus(), d.now())
  } catch {
    upd = updateItem(null, d.now())
  }
  let lsp: DoctorItem[] = []
  try {
    lsp = d.lsp ? [lspItem(d.platform, d.lsp())] : []
  } catch { /* ohne LSP-Punkt */ }
  const items: DoctorItem[] = [
    ...tools,
    ...lsp,
    ...llamaItems(d, st),
    serverItem(st, d.settings.server.autoStart, !d.llama.exeExists || !d.llama.configExists),
    ...models,
    ...(engine !== undefined ? [engineItem(engine), ...[cacheFehlerItem(engine), mtpItem(engine), cacheTypItem(engine)].filter((i): i is DoctorItem => !!i)] : []),
    ...orphanItems(st),
    searxngItem(searx),
    upd,
    gpuItem(gpu),
    disk,
    dataItem
  ]
  return { at: d.now(), ...summarize(items), items }
}
