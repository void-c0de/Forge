// Breiten von linker Leiste, Seitenfenster und Chat samt Eingabefeld (gezogen wird mit components/ui/Griff.tsx, die Hoehe des Eingabefelds rechnet lib/feldhoehe.ts).
// Groessen bleiben in localStorage erhalten. Reine Rechenfunktionen sind ohne DOM/Electron testbar.

export interface PanelLimit {
  readonly key: string
  readonly min: number
  readonly max: number
  readonly def: number
  /** frueherer Standard (vor Welle 74) */
  readonly was?: number
}

/** Bis zu dieser Fensterbreite liegt die linke Leiste als Schublade ueber dem Chat. */
export const DRAWER_AB = 820
/** Ab dieser Fensterbreite schiebt das Seitenfenster den Chat, darunter liegt es darueber. */
export const UEBER_AB = 1180
/** So breit bleibt der Chat mindestens, wenn das Seitenfenster schiebt. */
export const CHAT_MIN = 340
/** Unter dieser Breite (beim Ziehen) klappt die Flaeche ein. */
export const LEISTE_ZU = 130
export const PANEL_ZU = 220
export const PANEL_MIN = 320
/** Dateibaum als Spalte: so breit ist er, ab dieser Panelbreite passt er daneben, sonst wird das Fenster auf MIT_BAUM verbreitert. */
export const BAUM_B = 232
const BAUM_AB = 540
const MIT_BAUM = 652
/** Ueber dem Chat steht noch das ✕ in der Reiterzeile: so breit, dass alles nebeneinander passt */
const UEBER_NORM = 500

export interface PanelFrage {
  /** Breite des Fensters */
  fenster: number
  /** Breite der linken Leiste (0 = zu oder Schublade) */
  leiste: number
  /** Vorschau, Datei oder offener Dateibaum: eigene, breitere Voreinstellung */
  breit: boolean
  baum: boolean
  /** vom Benutzer gezogene Breite; undefined = Standard */
  gemerkt?: number
}
/** Breite des Seitenfensters und ob der Dateibaum ueber dem Inhalt liegen muss (Vorlage: weit()). */
export function panelMass({ fenster, leiste, breit, baum, gemerkt }: PanelFrage): { w: number; baumUeber: boolean } {
  const schiebt = fenster >= UEBER_AB
  // Der Chat behaelt CHAT_MIN; ueber dem Chat (schmales Fenster) bleibt links ein Streifen zum Wegklicken
  const max = fenster <= DRAWER_AB ? fenster : Math.max(PANEL_MIN, schiebt ? fenster - leiste - CHAT_MIN : fenster - 40)
  const grund = gemerkt ?? Math.max(schiebt ? 0 : UEBER_NORM, breit ? Math.min(860, Math.round(fenster * 0.46)) : PANEL_LIMITS.sidePanel.def)
  const w = fenster <= DRAWER_AB ? fenster : clampSize(grund, PANEL_MIN, max)
  if (!baum) return { w, baumUeber: false }
  if (w >= BAUM_AB) return { w, baumUeber: false }
  if (MIT_BAUM <= max) return { w: MIT_BAUM, baumUeber: false }
  return { w, baumUeber: true }
}
/** Groesste Breite der linken Leiste: der Chat behaelt CHAT_MIN neben einem schiebenden Seitenfenster. */
export function leisteMax(fenster: number, panel: number): number {
  return Math.max(PANEL_LIMITS.sidebar.min, Math.min(PANEL_LIMITS.sidebar.max, fenster - (fenster >= UEBER_AB ? panel : 0) - CHAT_MIN))
}

export const PANEL_LIMITS = {
  sidebar: { key: 'forge.ui.sidebarW', min: 200, max: 460, def: 252, was: 220 },
  /** Vorschau, Datei, offener Dateibaum. def 0 = 46 % des Fensters */
  preview: { key: 'forge.ui.previewW', min: 320, max: 2400, def: 0, was: 440 },
  /** Vorlage: 420 px. 40 mehr, damit alle vier Reiter neben den Fensterknoepfen Platz haben (die Vorlage hat keine). */
  sidePanel: { key: 'forge.ui.panelW', min: 320, max: 2400, def: 460, was: 440 },
  /** Verlauf und Eingabefeld sind gleich breit (--col); gezogen wird am Eingabefeld */
  composerWidth: { key: 'forge.ui.composerW', min: 480, max: 1400, def: 720, was: 860 }
} as const satisfies Record<string, PanelLimit>

/** Begrenzt einen Pixelwert auf [min, max] und rundet auf ganze Pixel. */
export function clampSize(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  const hi = Math.max(min, max)
  return Math.round(Math.max(min, Math.min(hi, value)))
}

/** Liest eine gespeicherte Panel-Groesse aus localStorage (mit Fallback def). */
export function loadPanelSize(
  limit: PanelLimit,
  storage: Pick<Storage, 'getItem'> | null = safeStorage()
): number {
  if (!storage) return limit.def
  try {
    const raw = storage.getItem(limit.key)
    if (raw === null || raw === '') return limit.def
    const n = Number(raw)
    if (!Number.isFinite(n)) return limit.def
    if (limit.def === 0 && n <= 0) return 0
    return clampSize(n, limit.min, limit.max)
  } catch {
    return limit.def
  }
}

/** Speichert eine Panel-Groesse in localStorage (bei def/0 wird der Eintrag entfernt). */
export function savePanelSize(
  limit: PanelLimit,
  value: number,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()
): void {
  if (!storage) return
  try {
    if (value <= 0 && limit.def === 0) {
      storage.removeItem(limit.key)
    } else {
      storage.setItem(limit.key, String(clampSize(value, limit.min, limit.max)))
    }
  } catch {
    /* Speicher voll/gesperrt: ignorieren */
  }
}

function safeStorage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

/** Schreibt eine CSS-Groessenvariable auf :root. */
export function setCssPx(varName: string, px: number | null): void {
  if (typeof document === 'undefined') return
  if (px === null) document.documentElement.style.removeProperty(varName)
  else document.documentElement.style.setProperty(varName, `${Math.round(px)}px`)
}

/** Liest eine CSS-Groessenvariable von :root als Zahl (oder fallback). */
export function getCssPx(varName: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const v = parseFloat(document.documentElement.style.getPropertyValue(varName))
  return Number.isFinite(v) ? v : fallback
}

/** Wendet gespeicherte Panel-Groessen (settings.ui.panelSizes > localStorage) auf :root an. */
export function applySavedLayoutSizes(saved?: {
  sidebar?: number
  preview?: number
  sidePanel?: number
  composerWidth?: number
}): void {
  if (typeof document === 'undefined') return
  const pick = (k: keyof typeof PANEL_LIMITS, v?: number): number => {
    const lim: PanelLimit = PANEL_LIMITS[k]
    // Welle 74: wer nie gezogen hat, bekommt das neue Mass (der alte Standard konnte gespeichert sein)
    if (lim.was !== undefined && (v ?? loadPanelSize(lim)) === lim.was) { savePanelSize(lim, lim.def); return lim.def }
    if (typeof v === 'number' && Number.isFinite(v)) {
      const clamped = lim.def === 0 && v <= 0 ? 0 : clampSize(v, lim.min, lim.max)
      savePanelSize(lim, clamped)
      return clamped
    }
    return loadPanelSize(lim)
  }
  const sb = pick('sidebar', saved?.sidebar)
  setCssPx('--sb-w', sb !== PANEL_LIMITS.sidebar.def ? sb : null)
  const col = pick('composerWidth', saved?.composerWidth)
  setCssPx('--col', col !== PANEL_LIMITS.composerWidth.def ? col : null)
  // Seitenfenster: die Breite haengt vom Fenster ab und wird in components/panel/Seitenfenster.tsx gesetzt
  pick('preview', saved?.preview)
  pick('sidePanel', saved?.sidePanel)
}
