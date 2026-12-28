// Welle 18 (Paket B): Befehls-Palette (Strg+K) - Chats, Projekte, Einstellungen, Aktionen und Vorlagen durchsuchen, ganz mit
// der Tastatur (↑/↓, Enter, Esc). Eintraege und Suche: lib/palette.ts (rein, getestet).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  useStore, openPalette, openSession, switchProject, openSettings, pickProject, newSession, openProjectDialog, startServer, stopServer, setMode, prewarmNow,
  compress, checkUpdates, runVerifyNow, exportSession, toggleSidebar, togglePanel, toggleSidePanel, toggleTree, leaveViews, navBack, navForward, toggleSandbox, sandboxOn, openMemory, openKeywordHelp,
  openShortcutsHelp, openContextDialog, toggleCompact, zoomBy, setKeepAwake, abortRun, insertIntoComposer, toast, getState, type SettingsTab
} from '../state/store'
import { openAnalyse } from '../state/zahlen'
import { autoValues, fillTemplate } from '../lib/templates'
import { getApi } from '../state/api'
import { focusComposer } from '../state/actions'
import { buildPaletteItems, extraPaletteItems, filterPalette, toPaletteTemplates, SECTION_LABEL, type PaletteActions, type PaletteItem, type PaletteTemplate } from '../lib/palette'
import { bindingsOf } from '../lib/shortcuts'
import { openChanges } from './ChangesPanel'
import { MODES } from '../lib/modus'
import { openChatSuche } from './eingabe/ChatSuche'
import { ORTE, SEITEN, hier, kennung } from './einstellungen/felder'
import Dialog from './ui/Dialog'
import { Icon, type IconName } from './ui/Icon'

/** Vorlagen (Paket A, templates.json) - nur wenn die Forge-Version sie kennt; die Form wird tolerant gelesen. */
async function loadTemplates(): Promise<PaletteTemplate[]> {
  const t = (getApi() as unknown as { templates?: { list?: () => Promise<unknown> } }).templates
  if (!t || typeof t.list !== 'function') return []
  try { return toPaletteTemplates(await t.list()) } catch { return [] }
}

/** Seiten der Einstellungen und jede einzelne Einstellung (die einzelnen erscheinen erst beim Suchen). */
export const TABS = [
  ...SEITEN.map((s) => ({ id: s.id as string, label: `Einstellungen: ${s.titel}` })),
  ...ORTE.filter((o) => hier(o.feld)).map((o) => ({ id: `feld:${kennung(o.feld)}`, label: o.feld.name, detail: o.feld.hilfe, keywords: `${o.feld.suche ?? ''} ${o.abschnitt.titel}`, nurSuche: true }))
]

const actions: PaletteActions = {
  openChat: (id) => { leaveViews(); void openSession(id) },
  openProject: (cwd) => { leaveViews(); void switchProject(cwd) },
  openSettingsTab: (tab) => { if (tab) openSettings(true, tab as SettingsTab); else openSettings(true) },
  // Platzhalter {datei}/{projekt}/{datum} wie im Eingabefeld (Paket A) fuellen; offene nennt der Hinweis
  useTemplate: (t) => {
    const st = getState()
    const { text, open } = fillTemplate(t.text, autoValues({ previewPath: st.preview && !st.previewError ? st.preview.path : null, cwd: st.session?.cwd ?? st.draftCwd }))
    insertIntoComposer(text)
    focusComposer()
    if (open.length) toast(`Vorlage „${t.name}“ eingefügt. Noch ausfüllen: ${open.map((p) => `{${p}}`).join(', ')}`)
  },
  newChat: () => { void newSession() },
  newProject: () => openProjectDialog(),
  openFolder: () => { void pickProject().then((p) => { if (p) void newSession(p) }).catch(() => undefined) },
  startServer: () => { void startServer() },
  stopServer: () => { void stopServer() },
  setMode: (m) => { setMode(m); toast(`Modus: ${MODES.find((x) => x.value === m)?.label ?? m}, ab der nächsten Nachricht`, 'info', { key: 'modus' }) },
  prewarm: () => { void prewarmNow() },
  compress: (method) => { void compress(method) },
  checkUpdates: () => { openSettings(true, 'updates'); void checkUpdates() },
  verifyNow: () => { void runVerifyNow() },
  exportChat: () => { void exportSession() },
  toggleSidebar,
  panel: (p) => { if (p === 'changes') openChanges(); else togglePanel(p) },
  sidePanel: () => toggleSidePanel(),
  tree: () => toggleTree(),
  back: () => navBack(),
  forward: () => navForward(),
  sandbox: () => toggleSandbox(),
  memory: () => openMemory(),
  usage: () => openAnalyse(),
  usageAll: () => openAnalyse(undefined, 'alles'),
  find: () => { openChatSuche() },
  context: () => openContextDialog(true),
  keywords: () => openKeywordHelp(true),
  shortcuts: () => openShortcutsHelp(true),
  toggleCompact: () => { void toggleCompact() },
  zoom: (dir) => { void zoomBy(dir) },
  keepAwake: (on) => { void setKeepAwake(on) },
  abort: () => { void abortRun() }
}

/** Welle 28: Palette-Eintraege mit dem aktuellen Zustand (ohne Vorlagen) - fuer „Ausprobieren“ auf der Seite „Was kann Forge?“,
 *  damit dort genau dieselben Aktionen laufen wie in der Palette. */
export function currentPaletteItems(): PaletteItem[] {
  const s = getState()
  const ui = s.settings.ui
  return buildPaletteItems({
    sessions: s.sessions, currentId: s.session?.id ?? null, projects: s.projects, tabs: TABS, templates: [], mode: s.mode, modes: MODES,
    server: s.serverStatus ? { state: s.serverStatus.state, canStop: !!(s.serverStatus.managedByForge || s.serverStatus.canStop) } : null,
    runActive: !!s.activeRunId, hasSession: !!s.session?.id, compact: !!ui.compact, zoom: ui.zoom ?? 1, keepAwake: s.keepAwake, sandbox: sandboxOn(s),
    bindings: bindingsOf(ui.shortcuts), act: actions, extra: extraPaletteItems()
  })
}

export default function CommandPalette(): React.JSX.Element | null {
  const open = useStore((s) => s.paletteOpen)
  if (!open) return null
  return <PaletteDialog />
}

function PaletteDialog(): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const currentId = useStore((s) => s.session?.id ?? null)
  const projects = useStore((s) => s.projects)
  const mode = useStore((s) => s.mode)
  const server = useStore((s) => s.serverStatus)
  const ownRun = useStore((s) => !!s.activeRunId) // "Auftrag abbrechen" gilt dem Lauf der offenen Unterhaltung
  const ui = useStore((s) => s.settings.ui)
  const keepAwake = useStore((s) => s.keepAwake)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [templates, setTemplates] = useState<PaletteTemplate[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    void loadTemplates().then((t) => { if (alive) setTemplates(t) })
    inputRef.current?.focus()
    return () => { alive = false }
  }, [])

  const items = useMemo(() => buildPaletteItems({
    sessions, currentId, projects, tabs: TABS, templates, mode, modes: MODES,
    server: server ? { state: server.state, canStop: !!(server.managedByForge || server.canStop) } : null,
    runActive: ownRun, hasSession: !!currentId, compact: !!ui.compact, zoom: ui.zoom ?? 1, keepAwake,
    bindings: bindingsOf(ui.shortcuts), act: actions, extra: extraPaletteItems()
  }), [sessions, currentId, projects, templates, mode, server, ownRun, ui.compact, ui.zoom, ui.shortcuts, keepAwake])
  const shown = useMemo(() => filterPalette(items, q), [items, q])
  const cur = Math.min(sel, Math.max(0, shown.length - 1))

  useEffect(() => { setSel(0) }, [q])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-sel="1"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [cur, shown])

  const runItem = (it: PaletteItem | undefined): void => {
    if (!it) return
    openPalette(false)
    try { it.run() } catch (e) { toast(`Aktion fehlgeschlagen: ${(e as Error).message}`, 'error') }
  }
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    const n = shown.length
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); runItem(shown[cur]); return }
    if (!n) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((cur + 1) % n) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((cur - 1 + n) % n) }
    else if (e.key === 'PageDown') { e.preventDefault(); setSel(Math.min(n - 1, cur + 8)) }
    else if (e.key === 'PageUp') { e.preventDefault(); setSel(Math.max(0, cur - 8)) }
    else if (e.key === 'Tab') e.preventDefault() // Fokus bleibt in der Suche
  }

  const grouped = q.trim() === '' || q.trim() === '>'
  let lastSection = ''
  return (
    <Dialog bare className="palette" overlayClassName="palette-overlay" label="Alle Befehle" onClose={() => openPalette(false)}>
        <div className="palette-search">
          <Icon name="search" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} spellCheck={false}
            placeholder="Chats, Projekte, Einstellungen, Aktionen, Vorlagen"
            title="Tippen zum Suchen (Umlaute und Groß/Klein egal). „>“ am Anfang zeigt nur Aktionen. Pfeiltasten wählen, Enter führt aus, Esc schließt."
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={shown[cur] ? `pal-${cur}` : undefined} aria-label="Alle Befehle durchsuchen" />
          <kbd className="palette-esc" title="Schließen">Esc</kbd>
        </div>
        <div className="palette-list" id="palette-list" role="listbox" aria-label="Treffer" ref={listRef}>
          {shown.map((it, i) => {
            const head = grouped && it.section !== lastSection ? SECTION_LABEL[it.section] : null
            lastSection = it.section
            return (
              <React.Fragment key={it.id}>
                {head && <div className="palette-head" role="presentation">{head}</div>}
                <div id={`pal-${i}`} role="option" aria-selected={i === cur} data-sel={i === cur ? '1' : undefined}
                  className={`palette-item${i === cur ? ' sel' : ''}`} title={it.detail ? `${it.label}\n${it.detail}` : it.label}
                  onMouseMove={() => { if (i !== cur) setSel(i) }} onMouseDown={(e) => e.preventDefault()} onClick={() => runItem(it)}>
                  <span className={`palette-ico pal-${it.section}`} aria-hidden><Icon name={it.checked ? 'check' : ICON[it.section]} /></span>
                  <span className="palette-main">
                    <span className="palette-label">{it.label}</span>
                    {it.detail && <span className="palette-detail muted">{it.detail}</span>}
                  </span>
                  {!grouped && <span className="palette-sec muted">{SECTION_LABEL[it.section]}</span>}
                  {it.kbd && <kbd className="palette-kbd">{it.kbd}</kbd>}
                </div>
              </React.Fragment>
            )
          })}
          {shown.length === 0 && <div className="palette-empty muted">Nichts gefunden. Chats findet die Suche links auch im Text.</div>}
        </div>
        <div className="palette-foot muted">Pfeiltasten wählen, Enter führt aus, „&gt;“ zeigt nur Aktionen</div>
    </Dialog>
  )
}

const ICON: Record<PaletteItem['section'], IconName> = { chat: 'quote', aktion: 'right', projekt: 'folder', einstellung: 'gear', vorlage: 'template' }
