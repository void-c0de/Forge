// Aufbau des Fensters: linke Leiste, Seitenfenster rechts (Reiter, Datei, Dateibaum), Wechsel zwischen Chat und anderen Seiten.
// Alles, was etwas "rechts aufmacht", geht hier durch - Knoepfe, Kuerzel, Links im Chat und die Befehls-Palette tun so genau dasselbe.
// (docs/design/DESIGN.md, "Aufbau" und "Groessen ziehen"; Rechenregeln der Breiten: lib/resize.ts)
import { getState, patchState, showMemory, errText } from './store'
import { projektFenster } from './ordner'
import { getApi } from './api'
import { vorschauZugemacht } from './vorschau'
import { parsePathRef } from '../lib/paths'
import { DRAWER_AB, UEBER_AB } from '../lib/resize'

/** Feste Reiter des Seitenfensters. */
export type HauptReiter = 'vorschau' | 'aenderungen' | 'analyse' | 'hintergrund'
/** Reiter, die erst erscheinen, wenn man sie oeffnet. */
export type ZusatzReiter = 'terminal' | 'files' | 'web'
/** 'datei' = eine Datei ist offen; ohne eigenen Reiter, ✕ fuehrt zum vorigen Reiter zurueck. */
export type PanelTab = HauptReiter | ZusatzReiter | 'datei'
/** 'changes' = frueherer Name von 'aenderungen' */
export type PanelName = PanelTab | 'changes'

export const HAUPT_REITER: readonly { id: HauptReiter; label: string }[] = [
  { id: 'vorschau', label: 'Vorschau' }, { id: 'aenderungen', label: 'Änderungen' }, { id: 'analyse', label: 'Analyse' }, { id: 'hintergrund', label: 'Hintergrund' }
]
export const ZUSATZ_REITER: readonly { id: ZusatzReiter; label: string }[] = [
  { id: 'terminal', label: 'Terminal' }, { id: 'files', label: 'Dateien' }, { id: 'web', label: 'Web' }
]
const istZusatz = (t: PanelTab): t is ZusatzReiter => t === 'terminal' || t === 'files' || t === 'web'
const reiter = (t: PanelName): PanelTab => (t === 'changes' ? 'aenderungen' : t)
const breite = (): number => (typeof window === 'undefined' ? 1440 : window.innerWidth)

// ---- merken (nur Bequemlichkeit: fehlt der Speicher, gilt der Standard) ----
const MERK = 'forge.ui.seite'
function merke(): void {
  const s = getState()
  try { localStorage.setItem(MERK, JSON.stringify({ offen: !!s.panel, reiter: s.panelLast, baum: s.tree })) } catch { /* egal */ }
  aufPlatte()
}
/** Chromium schreibt Gemerktes erst spaet; nach einem Absturz ginge sonst der falsche Chat auf. */
function aufPlatte(): void { try { void getApi().window?.gemerkt?.()?.catch(() => undefined) } catch { /* egal */ } }
/** Seitenfenster so wiederherstellen, wie es beim letzten Mal stand (nicht in schmalen Fenstern: dort laege es ueber dem Chat). */
export function restoreLayout(): void {
  try {
    const m = JSON.parse(localStorage.getItem(MERK) ?? 'null') as { offen?: boolean; reiter?: string; baum?: boolean } | null
    const last = HAUPT_REITER.find((r) => r.id === m?.reiter)?.id
    if (!m || !last) return
    patchState({ panelLast: last, tree: !!m.baum, ...(m.offen && breite() >= UEBER_AB ? { panel: last } : {}) })
  } catch { /* unlesbar: Standard */ }
}

/** Zuletzt offener Chat: Er geht beim naechsten Start wieder auf. */
const MERK_CHAT = 'forge.ui.chat'
export function merkeChat(id: string): void { try { localStorage.setItem(MERK_CHAT, id) } catch { /* egal */ } aufPlatte() }
/** Mit welchem Chat beginnt Forge? Dem zuletzt offenen; gibt es ihn nicht mehr, dem neuesten, der kein Abzweig ist. liste = neueste zuerst.
 *  abgestuerzt = Chats, deren Auftrag beim letzten Mal ein Absturz abbrach: Dort steht „Weitermachen“, also beginnt Forge dort. */
export function startChat<S extends { id: string; archived?: boolean | number; parentId?: string }>(liste: readonly S[], abgestuerzt: readonly string[] = []): S | undefined {
  const da = liste.filter((x) => !x.archived)
  let id: string | null = null
  try { id = localStorage.getItem(MERK_CHAT) } catch { /* Standard */ }
  if (id === null || !abgestuerzt.includes(id)) { const x = da.find((x) => abgestuerzt.includes(x.id)); if (x) return x }
  return da.find((x) => x.id === id) ?? da.find((x) => !x.parentId) ?? da[0]
}

// ---- Seitenfenster ----
/** Reiter oeffnen; ohne Angabe den zuletzt benutzten. */
export function openPanel(tab?: PanelName): void {
  const s = getState()
  const t = tab ? reiter(tab) : s.panelLast
  patchState({
    panel: t,
    ...(t === 'datei' ? {} : { panelLast: t }),
    ...(istZusatz(t) && !s.extraTabs.includes(t) ? { extraTabs: [...s.extraTabs, t] } : {})
  })
  merke()
}
export function closePanel(): void {
  if (getState().panel === null) return
  if (getState().panel === 'vorschau') vorschauZugemacht()
  patchState({ panel: null })
  merke()
}
/** Knopf im Kopf: oeffnet den Reiter, ein zweiter Klick schliesst das Seitenfenster. */
export function togglePanel(tab: PanelName): void {
  if (getState().panel === reiter(tab)) closePanel()
  else openPanel(tab)
}
/** Leisten-Knopf rechts (Strg J): ganzes Seitenfenster ein- und ausfahren, mit dem zuletzt benutzten Reiter. */
export function toggleSidePanel(): void {
  const s = getState()
  if (s.panel) closePanel()
  else openPanel(s.preview ? 'datei' : undefined)
}
/** Zusatz-Reiter (Terminal, Dateien, Web) wieder wegnehmen. */
export function closeTab(tab: ZusatzReiter): void {
  const s = getState()
  const extraTabs = s.extraTabs.filter((t) => t !== tab)
  const last = s.panelLast === tab ? 'vorschau' : s.panelLast
  patchState({ extraTabs, panelLast: last, ...(s.panel === tab ? { panel: last } : {}) })
  merke()
}

// ---- Datei und Dateibaum ----
/**
 * Datei im Seitenfenster zeigen; path darf eine Zeilenangabe tragen (datei.ts:12-20), sie wird dort hervorgehoben.
 * Der Reiter, der vorher offen war, bleibt gemerkt: ✕ in der Datei fuehrt dorthin zurueck (closeFile).
 */
export async function openFile(path: string): Promise<void> {
  const s = getState().session
  // Neuer Chat: der Baum zeigt das gewaehlte Projekt - den Inhalt liest die Datei-Ansicht selbst (panel/Datei.tsx)
  if (!s) { patchState({ preview: { path, content: '', language: 'plaintext' }, previewError: null }); openPanel('datei'); return }
  const show = (preview: NonNullable<ReturnType<typeof getState>['preview']>, previewError: string | null): void => {
    if (getState().session?.id !== s.id) return // inzwischen ist ein anderer Chat offen
    patchState({ preview, previewError })
    openPanel('datei')
  }
  try {
    const f = await getApi().files.read({ sessionId: s.id, path: parsePathRef(path).path })
    show({ ...f, path }, null)
  } catch (e) {
    show({ path, content: '', language: 'plaintext' }, errText(e))
  }
}
/** Datei schliessen: zurueck zum Reiter davor. */
export function closeFile(): void {
  const s = getState()
  patchState({ preview: null, previewError: null, ...(s.panel === 'datei' ? { panel: s.panelLast } : {}) })
}
/** Dateibaum neben dem Inhalt auf- oder zuklappen (Strg Umschalt E). Ist das Seitenfenster zu, faehrt es dafuer aus. */
export function toggleTree(on?: boolean): void {
  const s = getState()
  const next = on ?? !(s.tree && !!s.panel)
  if (next && !s.panel) patchState({ panel: s.preview ? 'datei' : s.panelLast })
  patchState({ tree: next })
  merke()
}
/** Baum oeffnen, alle Ordner bis zu dieser Datei aufklappen und sie zeigen (Dateibaum liest treeReveal). */
export function revealInTree(path: string): void {
  patchState((s) => ({ treeReveal: { path: parsePathRef(path).path, nonce: (s.treeReveal?.nonce ?? 0) + 1 } }))
  toggleTree(true)
}

// ---- Linke Leiste in schmalen Fenstern ----
/** Unter 820 px liegt die linke Leiste als Schublade ueber dem Chat. */
export function openDrawer(open: boolean): void { if (getState().drawerOpen !== open) patchState({ drawerOpen: open }) }
export const isDrawer = (): boolean => breite() <= DRAWER_AB
/** Seitenfenster liegt ueber dem Chat, statt ihn zu schieben. */
export const isOverlay = (): boolean => breite() < UEBER_AB

// ---- Seiten ----
/** Hilfetext ueberall, wo es zum Chat zurueckgeht. */
export const ZURUECK = 'Zurück zum Chat (Esc)'
/** Zurueck zum Chat: jede andere Seite verlassen. Ein Klick auf einen Chat fuehrt immer zu ihm. */
export function leaveViews(): void {
  const s = getState()
  if (s.memoryOpen) showMemory(false)
  if (s.settingsOpen) patchState({ settingsOpen: false })
  openDrawer(false)
}
/** Seite „Gedächtnis“ oeffnen; id = diesen Eintrag gleich aufgeklappt zeigen. */
export function openMemory(id?: string): void {
  openDrawer(false)
  showMemory(true, id ?? null)
}
/**
 * Fenster „Neues Projekt“ bzw. (mit project) „Ordner verwalten“. danach bekommt den Hauptordner des angelegten Projekts,
 * z. B. um einen Chat gleich dorthin zu verschieben; ohne danach beginnt dort ein neuer Chat.
 */
export function openProjectDialog(project?: string, danach?: (cwd: string) => void): void {
  openDrawer(false)
  projektFenster(project, danach)
}
