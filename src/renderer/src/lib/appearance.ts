// Welle 18 (Paket B): Darstellung anwenden - Grundschrift, Schrift fuer Chat und Code, kompakter Modus. Alles ueber das
// <html>-Element (font-size, CSS-Variablen --chat-fs/--code-fs, data-density, data-theme, data-akzent); das CSS liest nur diese Werte.
// Welle 74: EINE Grundgroesse (html font-size, Standard 14 px) skaliert alles - die Groessen in styles/tokens.css sind Anteile davon.
// Der Zoom des ganzen Fensters laeuft getrennt im Hauptprozess (webContents.setZoomFactor, main/session-extras.ts).
import type { Settings, UiAkzent, UiTheme } from '../../../core/types'

export interface LookVars {
  /** Grundgroesse aller Texte (html font-size). */
  fontSize: string
  /** Nachrichten im Chat (--chat-fs); ohne eigene Angabe die Lesegroesse des Entwurfs (15 von 14). */
  chatFont: string
  /** Code-Bloecke, Tool-Ausgaben, Vorschau (--code-fs); ohne eigene Angabe 12,5 von 14. */
  codeFont: string
  density: 'compact' | 'normal'
  theme: UiTheme
  akzent: UiAkzent
}
export const CHAT_FONT = 'var(--fs-15)'
export const CODE_FONT = 'var(--fs-code)'
const THEMES: readonly UiTheme[] = ['dark', 'light', 'system']
const AKZENTE: readonly UiAkzent[] = ['glut', 'patina', 'stahl']
const LOOK_KEY = 'forge.ui.look'

const px = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(Math.min(max, Math.max(min, v))) : null

/** Reine Berechnung (testbar): 0 bzw. fehlend = Standard. */
export function lookVars(ui: Partial<Settings['ui']> | null | undefined): LookVars {
  const base = px(ui?.fontSize, 9, 24) ?? 14
  const chat = px(ui?.chatFontSize, 9, 32)
  const code = px(ui?.codeFontSize, 8, 32)
  return {
    fontSize: `${base}px`, chatFont: chat ? `${chat}px` : CHAT_FONT, codeFont: code ? `${code}px` : CODE_FONT, density: ui?.compact ? 'compact' : 'normal',
    theme: THEMES.find((t) => t === ui?.theme) ?? 'dark', akzent: AKZENTE.find((a) => a === ui?.akzent) ?? 'glut'
  }
}

/** Auf das Dokument anwenden (beim Start, nach dem Speichern der Einstellungen und bei Aenderungen aus dem Hauptprozess). */
export function applyLook(ui: Partial<Settings['ui']> | null | undefined, root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null): void {
  if (!root) return
  const v = lookVars(ui)
  // Vorsichtig: Tests ersetzen document durch ein schlichtes Objekt (nur style ohne setProperty, ohne dataset)
  const st = root.style as Partial<CSSStyleDeclaration> | undefined
  if (st) {
    st.fontSize = v.fontSize
    if (typeof st.setProperty === 'function') {
      st.setProperty('--chat-fs', v.chatFont)
      st.setProperty('--code-fs', v.codeFont)
    }
  }
  if (root.dataset) {
    root.dataset.density = v.density
    root.dataset.theme = v.theme
    root.dataset.akzent = v.akzent
  }
  try { localStorage.setItem(LOOK_KEY, JSON.stringify({ theme: v.theme, akzent: v.akzent, fontSize: ui?.fontSize })) } catch { /* nur fuer den naechsten Start */ }
}

/** Beim Start sofort das zuletzt benutzte Aussehen setzen (main.tsx) - die Einstellungen kommen erst einen Moment spaeter vom Hauptprozess. */
export function applyRememberedLook(): void {
  try {
    const raw = localStorage.getItem(LOOK_KEY)
    if (raw) applyLook(JSON.parse(raw) as Partial<Settings['ui']>)
  } catch { /* erster Start */ }
}
