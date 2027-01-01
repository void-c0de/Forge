// Welle 18 (Paket B): Aktionen fuer Tastenkuerzel und Befehls-Palette - eine Stelle, damit Kuerzel, Palette und Menues
// genau dasselbe tun. Die Zuordnung Taste -> Aktion steht in lib/shortcuts.ts.
import { openChatSuche } from '../components/eingabe/ChatSuche'
import {
  getState, newSession, toggleSidebar, togglePanel, abortRun, setMode, navBack, navForward, openSettings, openSession, leaveViews, isDrawer, openDrawer,
  toggleSidePanel, toggleTree, toast, openPalette, openShortcutsHelp, toggleCompact, sessionFilter
} from './store'
import { oeffneEntwurf } from './neuer-chat'
import { sprechenPerTaste } from './sprache'
import { openChanges } from '../components/ChangesPanel'
import { MODES } from '../components/Composer'
import { adjacentChat } from '../lib/history'
import { zeigenUmschalten } from './vorschau'
import { istEntwurf, leiste, reihenfolge } from '../lib/leiste'
import { pathStyleKey } from '../../../core/platform'
import type { ShortcutId } from '../lib/shortcuts'
import type { Mode } from '../../../core/types'

/** Nach dem naechsten Zeichnen ausfuehren (z. B. wenn die Seitenleiste erst aufklappen muss). */
function afterPaint(fn: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(fn))
  else setTimeout(fn, 0)
}

/** Schreibmarke ins Eingabefeld (andere Seiten vorher verlassen - dort gibt es kein Eingabefeld). */
export function focusComposer(): void {
  leaveViews()
  afterPaint(() => {
    const ta = document.querySelector<HTMLTextAreaElement>('.composer textarea')
    if (!ta) return
    ta.focus()
    const n = ta.value.length
    ta.setSelectionRange(n, n)
  })
}

/** In das Suchfeld der Seitenleiste springen (eingeklappte Seitenleiste vorher aufklappen). */
export function focusChatSearch(): void {
  if (isDrawer()) openDrawer(true)
  else if (getState().sidebarCollapsed) toggleSidebar()
  afterPaint(() => {
    const el = document.querySelector<HTMLInputElement>('.sb-search input')
    if (!el) return
    el.focus()
    el.select()
  })
}

/** In das Suchfeld der offenen Seite (Einstellungen, Gedächtnis); false = dort gibt es keins. */
function focusSeitenSuche(): boolean {
  const el = document.querySelector<HTMLInputElement>('.seite .find input')
  el?.focus()
  el?.select()
  return !!el
}

/** Chat ueber (-1) bzw. unter (1) dem aktuellen in der Seitenleiste oeffnen (Reihenfolge wie angezeigt, ohne Archiv). */
export function openAdjacentChat(dir: 1 | -1): void {
  const s = getState()
  const suche = sessionFilter()
  const l = leiste({ sessions: s.sessions, runs: s.runs, suche, projects: s.projects, angeheftet: s.settings.ui.pinnedProjects ?? [], entwuerfe: s.entwuerfe })
  const in_ = (liste: readonly string[]) => (cwd: string): boolean => liste.some((p) => pathStyleKey(p) === pathStyleKey(cwd))
  const offen = s.session?.id ?? s.entwurf
  const id = adjacentChat(reihenfolge(l, { zu: suche.trim() ? undefined : in_(s.projekteZu), ganz: suche.trim() ? () => true : in_(s.projekteGanz), offen }), offen, dir)
  if (!id || id === offen) return
  leaveViews()
  if (istEntwurf(id)) oeffneEntwurf(id)
  else void openSession(id)
}

/** Reihenfolge beim Durchschalten: Auto -> Nachfragen -> Nur Befehle fragen -> Plan -> Auto. */
export function nextMode(m: Mode): Mode {
  const i = MODES.findIndex((x) => x.value === m)
  return MODES[(i + 1) % MODES.length].value
}

export function cycleMode(): void {
  const m = nextMode(getState().mode)
  setMode(m)
  const label = MODES.find((x) => x.value === m)?.label ?? m
  toast(`Modus: ${label} – gilt ab der nächsten Nachricht.`, 'info', { key: 'modus' })
}

/** Aktion eines Tastenkuerzels ausfuehren. */
export function runShortcut(id: ShortcutId): void {
  const s = getState()
  // Palette bzw. Uebersicht schliessen sich, sobald ein anderes Kuerzel etwas tut (sonst laegen sie ueber dem Ergebnis)
  if (id !== 'palette' && s.paletteOpen) openPalette(false)
  if (id !== 'shortcuts' && s.shortcutsOpen) openShortcutsHelp(false)
  switch (id) {
    case 'palette': openShortcutsHelp(false); openPalette(!s.paletteOpen); return
    case 'shortcuts': openPalette(false); openShortcutsHelp(!s.shortcutsOpen); return
    case 'settings': openPalette(false); openSettings(true); return
    case 'newChat': void newSession(); return
    case 'searchInChat': if ((s.settingsOpen || s.memoryOpen) && focusSeitenSuche()) return; if (!openChatSuche()) focusChatSearch(); return
    case 'searchChats': focusChatSearch(); return
    case 'focusComposer': focusComposer(); return
    case 'prevChat': openAdjacentChat(-1); return
    case 'nextChat': openAdjacentChat(1); return
    case 'navBack': navBack(); return
    case 'navForward': navForward(); return
    case 'sidebar': toggleSidebar(); return
    case 'sidePanel': toggleSidePanel(); return
    case 'tree': toggleTree(); return
    case 'zeigen': zeigenUmschalten(); return
    case 'filesPanel': togglePanel('files'); return
    case 'terminalPanel': togglePanel('terminal'); return
    case 'changesPanel': if (s.panel === 'aenderungen') togglePanel('aenderungen'); else openChanges(); return
    case 'compact': void toggleCompact(); return
    case 'abortRun': if (s.activeRunId) void abortRun(); return
    case 'cycleMode': cycleMode(); return
    case 'sprechen': sprechenPerTaste(); return // Welle 96
  }
}
