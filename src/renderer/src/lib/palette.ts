// Welle 18 (Paket B): Befehls-Palette (Strg+K) - Eintraege bauen und durchsuchen. Rein: die Aktionen kommen als Rueckrufe
// herein (PaletteActions), getestet in test/welle18-ui.test.tsx. Anzeige und Tastatur: components/CommandPalette.tsx.
import { neuZeit } from '../../../core/chat-ordnung'
import type { Mode, SessionSummary } from '../../../core/types'
import { basename } from './paths'
import { chatTitel } from './history'
import { formatCombo, type Bindings, type ShortcutId } from './shortcuts'

export type PaletteSection = 'aktion' | 'chat' | 'projekt' | 'einstellung' | 'vorlage'
export const PALETTE_SECTIONS: readonly PaletteSection[] = ['chat', 'aktion', 'projekt', 'einstellung', 'vorlage']
export const SECTION_LABEL: Record<PaletteSection, string> = { aktion: 'Aktionen', chat: 'Chats', projekt: 'Projekte', einstellung: 'Einstellungen', vorlage: 'Vorlagen' }

export interface PaletteItem {
  id: string
  section: PaletteSection
  label: string
  /** Zweite Zeile/rechts: Projekt, Pfad, Erklaerung. */
  detail?: string
  /** Weitere Suchwoerter (nicht angezeigt). */
  keywords?: string
  /** Tastenkuerzel zur Anzeige (z. B. "Strg+N"). */
  kbd?: string
  /** Haken: aktueller Zustand (z. B. gewaehlter Modus). */
  checked?: boolean
  /** Erscheint erst, wenn gesucht wird (sonst waere die Liste endlos). */
  nurSuche?: boolean
  run: () => void
}

/** Gespeicherte Vorlage (Paket A: templates.json) in der Form, die die Palette braucht. */
export interface PaletteTemplate { id: string; name: string; text: string }

export interface PaletteActions {
  /** Welle 74: im offenen Chat suchen, Fenster „Kontext“ */
  find?(): void
  context?(): void
  openChat(id: string): void
  openProject(cwd: string): void
  openSettingsTab(tab: string): void
  useTemplate(t: PaletteTemplate): void
  newChat(): void
  openFolder(): void
  newProject?(): void
  startServer(): void
  stopServer(): void
  setMode(m: Mode): void
  prewarm(): void
  compress(method: 'drop_tool_outputs' | 'summarize'): void
  checkUpdates(): void
  verifyNow(): void
  exportChat(): void
  toggleSidebar(): void
  panel(p: 'terminal' | 'files' | 'web' | 'changes' | 'vorschau' | 'hintergrund'): void
  sidePanel(): void
  tree(): void
  back(): void
  forward(): void
  sandbox(): void
  memory(): void
  usage(): void
  usageAll(): void
  keywords(): void
  shortcuts(): void
  toggleCompact(): void
  zoom(dir: 1 | -1 | 0): void
  keepAwake(on: boolean): void
  abort(): void
}

export interface PaletteContext {
  sessions: SessionSummary[]
  currentId: string | null
  projects: string[]
  tabs: readonly { id: string; label: string; detail?: string; keywords?: string; nurSuche?: boolean }[]
  templates: PaletteTemplate[]
  mode: Mode
  modes: readonly { value: Mode; label: string; desc?: string }[]
  /** Zustand des Modell-Servers; canStop = Forge darf ihn stoppen (eigener bzw. stoppbarer Server). */
  server: { state: 'stopped' | 'starting' | 'running' | 'foreign' | 'error'; canStop: boolean } | null
  runActive: boolean
  hasSession: boolean
  compact: boolean
  zoom: number
  keepAwake: boolean
  /** In einer Kopie arbeiten (Sandkasten) fuer die naechsten Auftraege */
  sandbox?: boolean
  bindings: Bindings
  act: PaletteActions
  /** Erweiterungen anderer Teile (z. B. Forge-Doktor), siehe registerPaletteItems. */
  extra?: PaletteItem[]
}

// ---- Erweiterungen: andere Teile von Forge koennen eigene Eintraege beisteuern (z. B. "Forge-Doktor") ----
type PaletteProvider = () => PaletteItem[]
const providers = new Set<PaletteProvider>()
/** Eigene Eintraege fuer die Palette anmelden; liefert die Abmeldung. */
export function registerPaletteItems(p: PaletteProvider): () => void {
  providers.add(p)
  return () => { providers.delete(p) }
}
/** Eintraege aller angemeldeten Erweiterungen (fehlerhafte werden uebersprungen). */
export function extraPaletteItems(): PaletteItem[] {
  const out: PaletteItem[] = []
  for (const p of providers) {
    try { out.push(...p()) } catch { /* Erweiterung kaputt - Palette bleibt nutzbar */ }
  }
  return out
}

const kbd = (b: Bindings, id: ShortcutId): string | undefined => (b[id] ? formatCombo(b[id]) : undefined)

/** Alle Eintraege der Palette in Grundreihenfolge (Chats zuletzt benutzt zuerst). */
export function buildPaletteItems(c: PaletteContext): PaletteItem[] {
  const a = c.act
  const items: PaletteItem[] = []
  const add = (it: PaletteItem): void => { items.push(it) }

  // ---- Chats ----
  const chats = [...c.sessions].sort((x, y) => neuZeit(y) - neuZeit(x))
  for (const s of chats) {
    const where = s.noFolder ? 'Ohne Projekt' : basename(s.cwd) || s.cwd
    add({
      id: `chat:${s.id}`, section: 'chat', label: chatTitel(s.title),
      detail: `${where}${s.archived ? ' · Archiv' : ''}${s.id === c.currentId ? ' · offen' : ''}`,
      keywords: `${(s.tags ?? []).join(' ')} ${s.archived ? 'archiv archiviert' : ''} ${s.pinned ? 'angeheftet' : ''}`,
      run: () => a.openChat(s.id)
    })
  }

  // ---- Aktionen ----
  add({ id: 'act:new', section: 'aktion', label: 'Neuer Chat', kbd: kbd(c.bindings, 'newChat'), keywords: 'chat neu new', run: a.newChat })
  if (a.newProject) add({ id: 'act:project', section: 'aktion', label: 'Neues Projekt …', detail: 'Name und einen oder mehrere Ordner festlegen', keywords: 'projekt ordner anlegen hinzufügen', run: a.newProject })
  add({ id: 'act:folder', section: 'aktion', label: 'Ordner öffnen …', detail: 'Projektordner wählen und dort einen neuen Chat beginnen', keywords: 'projekt ordner open', run: a.openFolder })
  const srv = c.server?.state ?? 'stopped'
  if (srv === 'stopped' || srv === 'error') add({ id: 'act:server-start', section: 'aktion', label: 'Modell-Server starten', detail: 'llama-swap starten (Forge startet nie einen zweiten Server)', keywords: 'llama server start modell', run: a.startServer })
  if ((srv === 'running' || srv === 'foreign') && c.server?.canStop) add({ id: 'act:server-stop', section: 'aktion', label: 'Modell-Server stoppen', keywords: 'llama server stop modell', run: a.stopServer })
  for (const m of c.modes) {
    add({ id: `act:mode:${m.value}`, section: 'aktion', label: `Modus: ${m.label}`, detail: m.desc, checked: c.mode === m.value, keywords: 'modus mode wechseln', run: () => a.setMode(m.value) })
  }
  add({ id: 'act:prewarm', section: 'aktion', label: 'Verlauf vorab einlesen', detail: 'Damit deine nächste Nachricht sofort dran ist', keywords: 'kontext vorwärmen vorwaermen vorlesen schon einlesen prewarm cache kv', run: a.prewarm })
  if (c.hasSession) {
    if (a.find) add({ id: 'act:find', section: 'aktion', label: 'In diesem Chat suchen', kbd: kbd(c.bindings, 'searchInChat'), keywords: 'finden suchen text treffer', run: a.find })
    if (a.context) add({ id: 'act:context', section: 'aktion', label: 'Kontext: alle Einzelheiten', detail: 'Belegung, letzte Runden, zusammenfassen und vorab einlesen', keywords: 'kontext token cache runden', run: a.context })
    add({ id: 'act:compress-drop', section: 'aktion', label: 'Alte Ausgaben entfernen', detail: 'Schafft Platz im Kontext, sofort und ohne das Modell', keywords: 'werkzeug tool-ausgaben komprimieren kompression compact kontext', run: () => a.compress('drop_tool_outputs') })
    add({ id: 'act:compress-sum', section: 'aktion', label: 'Verlauf zusammenfassen', detail: 'Das Modell fasst den bisherigen Chat zusammen, danach ist wieder Platz', keywords: 'komprimieren kompression compact zusammenfassen summarize kontext', run: () => a.compress('summarize') })
    add({ id: 'act:verify', section: 'aktion', label: 'Prüfbefehl jetzt ausführen', detail: 'Prüfbefehl des Projekts, ohne einen Auftrag zu starten', keywords: 'verify pruefen test', run: a.verifyNow })
    add({ id: 'act:export', section: 'aktion', label: 'Chat exportieren', detail: 'Als Markdown-Datei speichern', keywords: 'export markdown speichern', run: a.exportChat })
  }
  if (c.runActive) add({ id: 'act:abort', section: 'aktion', label: 'Auftrag stoppen', kbd: kbd(c.bindings, 'abortRun'), keywords: 'stop abbrechen abort', run: a.abort })
  add({ id: 'act:updates', section: 'aktion', label: 'Nach Updates suchen', detail: 'Neue Forge-Version bei GitHub prüfen', keywords: 'update aktualisieren version', run: a.checkUpdates })
  add({ id: 'act:sidebar', section: 'aktion', label: 'Chats ein- und ausfahren', kbd: kbd(c.bindings, 'sidebar'), keywords: 'sidebar leiste', run: a.toggleSidebar })
  add({ id: 'act:side', section: 'aktion', label: 'Seitenfenster ein- und ausfahren', kbd: kbd(c.bindings, 'sidePanel'), keywords: 'panel rechts seitenfenster', run: a.sidePanel })
  add({ id: 'act:tree', section: 'aktion', label: 'Ordner auf- und zuklappen', detail: 'Dateien des Projekts im Seitenfenster', kbd: kbd(c.bindings, 'tree'), keywords: 'dateibaum dateien ordner baum explorer', run: a.tree })
  add({ id: 'act:panel-preview', section: 'aktion', label: 'Vorschau', detail: 'Webseite im Seitenfenster ansehen', keywords: 'vorschau preview webseite html', run: () => a.panel('vorschau') })
  add({ id: 'act:panel-bg', section: 'aktion', label: 'Hintergrund', detail: 'Aufträge, die nebenher laufen', keywords: 'hintergrund background aufgaben', run: () => a.panel('hintergrund') })
  add({ id: 'act:back', section: 'aktion', label: 'Zurück zum vorigen Chat', kbd: kbd(c.bindings, 'navBack'), keywords: 'zurueck back', run: a.back })
  add({ id: 'act:forward', section: 'aktion', label: 'Vor zum nächsten Chat', kbd: kbd(c.bindings, 'navForward'), keywords: 'vor forward', run: a.forward })
  add({ id: 'act:sandbox', section: 'aktion', label: c.sandbox ? 'Nicht mehr in einer Kopie arbeiten' : 'In einer Kopie arbeiten', detail: 'Gilt für die nächsten Aufträge in diesem Fenster; danach übernimmst oder verwirfst du die Änderungen', checked: c.sandbox, keywords: 'sandkasten sandbox worktree kopie', run: a.sandbox })
  add({ id: 'act:panel-files', section: 'aktion', label: 'Dateien dieses Chats', kbd: kbd(c.bindings, 'filesPanel'), keywords: 'dateien files panel', run: () => a.panel('files') })
  add({ id: 'act:panel-terminal', section: 'aktion', label: 'Terminal', kbd: kbd(c.bindings, 'terminalPanel'), keywords: 'terminal ausgabe panel', run: () => a.panel('terminal') })
  add({ id: 'act:panel-web', section: 'aktion', label: 'Web-Ergebnisse', detail: 'Letzte Suchen und geladene Seiten', keywords: 'web internet suche panel', run: () => a.panel('web') })
  add({ id: 'act:panel-changes', section: 'aktion', label: 'Änderungen des letzten Auftrags', kbd: kbd(c.bindings, 'changesPanel'), keywords: 'aenderungen diff rueckgaengig undo panel', run: () => a.panel('changes') })
  add({ id: 'act:memory', section: 'aktion', label: 'Gedächtnis', detail: 'Gemerktes, Regeln, Ordner zum Nachschlagen, Skills', keywords: 'wissen gedaechtnis memory galaxie regeln quellen skills forge.md', run: a.memory })
  add({ id: 'act:usage', section: 'aktion', label: 'Analyse', detail: 'Nutzung, Token und Zeiten', keywords: 'analyse nutzung nutzungsuebersicht statistik token usage', run: a.usage })
  add({ id: 'act:usageAll', section: 'aktion', label: 'Nutzung insgesamt', detail: 'Aufträge, Token und Zeiten aller Chats', keywords: 'analyse nutzung nutzungsuebersicht insgesamt alle chats statistik token usage', run: a.usageAll })
  add({ id: 'act:keywords', section: 'aktion', label: 'Stichwörter anzeigen', keywords: 'stichwoerter keywords hilfe', run: a.keywords })
  add({ id: 'act:shortcuts', section: 'aktion', label: 'Tastenkürzel anzeigen', kbd: kbd(c.bindings, 'shortcuts'), keywords: 'tastenkuerzel shortcuts tasten hilfe', run: a.shortcuts })
  add({ id: 'act:settings', section: 'aktion', label: 'Einstellungen öffnen', kbd: kbd(c.bindings, 'settings'), keywords: 'einstellungen settings optionen', run: () => a.openSettingsTab('') })
  add({ id: 'act:compact', section: 'aktion', label: c.compact ? 'Normaler Abstand' : 'Weniger Abstand', kbd: kbd(c.bindings, 'compact'), checked: c.compact, keywords: 'kompakt kompakter modus dichte abstand compact', run: a.toggleCompact })
  add({ id: 'act:zoom-in', section: 'aktion', label: 'Vergrößern', detail: `Zoom jetzt ${Math.round(c.zoom * 100)} %`, kbd: 'Strg +', keywords: 'zoom groesser', run: () => a.zoom(1) })
  add({ id: 'act:zoom-out', section: 'aktion', label: 'Verkleinern', detail: `Zoom jetzt ${Math.round(c.zoom * 100)} %`, kbd: 'Strg −', keywords: 'zoom kleiner', run: () => a.zoom(-1) })
  add({ id: 'act:zoom-reset', section: 'aktion', label: 'Originalgröße (100 %)', kbd: 'Strg 0', keywords: 'zoom zuruecksetzen', run: () => a.zoom(0) })
  add({ id: 'act:awake', section: 'aktion', label: c.keepAwake ? 'Computer nicht mehr wach halten' : 'Computer wach halten', detail: 'Bis du Forge beendest', checked: c.keepAwake, keywords: 'wach energie schlaf awake', run: () => a.keepAwake(!c.keepAwake) })
  for (const x of c.extra ?? []) add(x)

  // ---- Projekte ----
  for (const p of c.projects) add({ id: `proj:${p}`, section: 'projekt', label: basename(p) || p, detail: p, keywords: 'projekt ordner', run: () => a.openProject(p) })

  // ---- Einstellungen ----
  for (const t of c.tabs) add({ id: `set:${t.id}`, section: 'einstellung', label: t.label, detail: t.detail, keywords: `einstellungen settings optionen ${t.keywords ?? ''}`, ...(t.nurSuche ? { nurSuche: true } : {}), run: () => a.openSettingsTab(t.id) })

  // ---- Vorlagen ----
  for (const t of c.templates) add({ id: `tpl:${t.id}`, section: 'vorlage', label: t.name, detail: oneLine(t.text, 80), keywords: 'vorlage template', run: () => a.useTemplate(t) })
  return items
}

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

// ---------------------------------------------------------------------------
// Suche
// ---------------------------------------------------------------------------
/** Fuer die Suche: klein, Umlaute als ae/oe/ue/ss (so findet "aend" und "änd" beide "Änderungen"). */
export function foldText(s: string): string {
  return s.toLocaleLowerCase('de-DE').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
}

/** Buchstaben von w der Reihe nach in t (mit Luecken)? */
function subsequence(w: string, t: string): boolean {
  let i = 0
  for (let j = 0; j < t.length && i < w.length; j++) if (t[j] === w[i]) i++
  return i === w.length
}

/** Punkte eines Suchworts gegen einen Text (0 = kein Treffer). Tippfehler-tolerant nur innerhalb EINES Wortes des Titels
 *  ("prfbef" findet "Prüfbefehl"), sonst passte bei langen Titeln fast alles. */
function wordScore(w: string, label: string, rest: string): number {
  const words = label.split(/[\s→/\\:._()-]+/).filter(Boolean)
  if (label.startsWith(w)) return 100
  if (words.some((p) => p.startsWith(w))) return 80
  if (label.includes(w)) return 55
  if (rest.split(/[\s/\\:._()-]+/).some((p) => p.startsWith(w))) return 40
  if (rest.includes(w)) return 30
  if (w.length >= 2 && words.some((p) => subsequence(w, p))) return 15
  return 0
}

/** Punkte eines Eintrags fuer die Suche (0 = passt nicht). Alle Woerter muessen passen. */
export function scorePaletteItem(query: string, it: PaletteItem): number {
  const words = foldText(query).split(/\s+/).filter(Boolean)
  if (!words.length) return 1
  const label = foldText(it.label)
  const rest = foldText(`${it.detail ?? ''} ${it.keywords ?? ''} ${SECTION_LABEL[it.section]}`)
  let sum = 0
  for (const w of words) {
    const s = wordScore(w, label, rest)
    if (!s) return 0
    sum += s
  }
  return sum
}

/**
 * Durchsuchen. Leere Suche: je Abschnitt die ersten Eintraege (Chats: die 8 zuletzt benutzten) in der Reihenfolge
 * PALETTE_SECTIONS. ">" am Anfang = nur Aktionen (wie in VS Code). Sonst nach Punkten, bei Gleichstand Abschnitt und
 * Grundreihenfolge.
 */
export function filterPalette(items: PaletteItem[], query: string, limit = 90): PaletteItem[] {
  let q = query.trim()
  let pool = items
  if (q.startsWith('>')) {
    pool = items.filter((i) => i.section === 'aktion')
    q = q.slice(1).trim()
  }
  if (!q) {
    const out: PaletteItem[] = []
    for (const sec of PALETTE_SECTIONS) {
      const list = pool.filter((i) => i.section === sec && !i.nurSuche)
      out.push(...(sec === 'chat' ? list.slice(0, 8) : list))
    }
    return out.slice(0, limit)
  }
  const rank = new Map(PALETTE_SECTIONS.map((s, i) => [s, i]))
  return pool
    .map((it, i) => ({ it, i, s: scorePaletteItem(q, it) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (rank.get(a.it.section)! - rank.get(b.it.section)!) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.it)
}

/** Vorlagen aus einer beliebigen Liste (Paket A, templates.json) lesen: Name/Titel und Text/Inhalt, kaputte Eintraege weg. */
export function toPaletteTemplates(raw: unknown): PaletteTemplate[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { templates?: unknown }).templates) ? (raw as { templates: unknown[] }).templates : []
  const out: PaletteTemplate[] = []
  list.forEach((x, i) => {
    if (!x || typeof x !== 'object') return
    const o = x as Record<string, unknown>
    const name = [o.name, o.title, o.label].find((v): v is string => typeof v === 'string' && v.trim() !== '')
    const text = [o.text, o.body, o.content, o.prompt].find((v): v is string => typeof v === 'string')
    if (!name || text === undefined) return
    out.push({ id: typeof o.id === 'string' && o.id ? o.id : `t${i}`, name: name.trim(), text })
  })
  return out
}
