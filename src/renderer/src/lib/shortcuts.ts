// Welle 18 (Paket B): Tastenkuerzel - EINE Quelle fuer die Uebersicht (Strg+/), die eigene Belegung (Einstellungen →
// Tastenkürzel) und die Ausfuehrung (App.tsx). Rein: kein DOM, kein Zustand (getestet in test/welle18-ui.test.tsx).
//
// Gespeichert wird eine Tastenfolge als Text in fester Reihenfolge "Ctrl+Alt+Shift+Meta+Taste", z. B. "Ctrl+Shift+F".
// Taste: Buchstabe gross ("K"), Ziffer ("0"-"9"), benannte Tasten ("ArrowUp", "F5", "Enter" ...) und Zeichen ("/", ",", ".",
// "-", "#"; "+" heisst "Plus"). Bei Zeichen zaehlt Umschalt nicht mit: "/" ist auf deutscher Tastatur Umschalt+7, auf
// US-Tastaturen eine eigene Taste - "Ctrl+/" passt auf beide.
import { hostPlatform } from '../../../core/platform'

export type ShortcutId =
  | 'palette' | 'shortcuts' | 'settings'
  | 'newChat' | 'searchInChat' | 'searchChats' | 'focusComposer' | 'prevChat' | 'nextChat' | 'navBack' | 'navForward'
  | 'sidebar' | 'sidePanel' | 'tree' | 'zeigen' | 'filesPanel' | 'terminalPanel' | 'changesPanel' | 'compact'
  | 'abortRun' | 'cycleMode' | 'sprechen'

export type ShortcutGroup = 'Allgemein' | 'Chats' | 'Ansicht' | 'Auftrag'
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ['Allgemein', 'Chats', 'Ansicht', 'Auftrag']

export interface ShortcutDef {
  id: ShortcutId
  group: ShortcutGroup
  label: string
  /** Standard-Belegung ('' = ohne Kuerzel, nur ueber die Befehls-Palette). */
  def: string
  /** Hilfetext (Einsteiger-Deutsch) fuer Uebersicht und Einstellungen. */
  hint: string
}

export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'palette', group: 'Allgemein', label: 'Alle Befehle', def: 'Ctrl+K', hint: 'Sucht Chats, Projekte, Einstellungen, Aktionen und Vorlagen. Mit ↑/↓ wählen, Enter ausführen, Esc schließt.' },
  { id: 'shortcuts', group: 'Allgemein', label: 'Tastenkürzel anzeigen', def: 'Ctrl+/', hint: 'Zeigt die Übersicht aller Tastenkürzel (auch die festen im Eingabefeld).' },
  { id: 'settings', group: 'Allgemein', label: 'Einstellungen', def: 'Ctrl+,', hint: 'Öffnet die Einstellungen.' },
  { id: 'newChat', group: 'Chats', label: 'Neuer Chat', def: 'Ctrl+N', hint: 'Neuer Chat ohne Projekt. In einem Projekt: das Plus neben seinem Namen.' },
  { id: 'searchInChat', group: 'Chats', label: 'In diesem Chat suchen', def: 'Ctrl+F', hint: 'Sucht im Text des offenen Chats und springt von Treffer zu Treffer.' },
  { id: 'searchChats', group: 'Chats', label: 'Alle Chats durchsuchen', def: 'Ctrl+Shift+F', hint: 'Springt in das Suchfeld der Seitenleiste (Titel, Tags, Projektnamen und Text aller Chats).' },
  { id: 'focusComposer', group: 'Chats', label: 'Ins Eingabefeld', def: 'Ctrl+L', hint: 'Setzt die Schreibmarke ins Eingabefeld, egal wo du gerade bist.' },
  { id: 'prevChat', group: 'Chats', label: 'Chat darüber öffnen', def: 'Ctrl+PageUp', hint: 'Öffnet den Chat, der in der Seitenleiste über dem aktuellen steht (Archiv ausgenommen) – wie der Tab-Wechsel im Browser.' },
  { id: 'nextChat', group: 'Chats', label: 'Chat darunter öffnen', def: 'Ctrl+PageDown', hint: 'Öffnet den Chat, der in der Seitenleiste unter dem aktuellen steht (Archiv ausgenommen) – wie der Tab-Wechsel im Browser.' },
  { id: 'navBack', group: 'Chats', label: 'Zurück', def: 'Alt+ArrowLeft', hint: 'Zum vorher geöffneten Chat (auch über „Alle Befehle“).' },
  { id: 'navForward', group: 'Chats', label: 'Vor', def: 'Alt+ArrowRight', hint: 'Wieder vor zum später geöffneten Chat (auch über „Alle Befehle“).' },
  { id: 'sidebar', group: 'Ansicht', label: 'Chats ein- und ausfahren', def: 'Ctrl+B', hint: 'Fährt die linke Leiste mit den Chats ein oder aus (wie der Knopf ganz links oben).' },
  { id: 'sidePanel', group: 'Ansicht', label: 'Seitenfenster ein- und ausfahren', def: 'Ctrl+J', hint: 'Fährt das Fenster rechts ein oder aus: Vorschau, Änderungen, Analyse und Hintergrund. Es öffnet sich mit dem zuletzt benutzten Reiter.' },
  { id: 'tree', group: 'Ansicht', label: 'Ordner auf- und zuklappen', def: 'Ctrl+Shift+E', hint: 'Zeigt die Dateien des Projekts neben dem Inhalt des Seitenfensters.' },
  { id: 'zeigen', group: 'Ansicht', label: 'Zeigen und ändern', def: 'Ctrl+Shift+C', hint: 'In der Vorschau auf eine Stelle der Webseite zeigen und dazuschreiben, was sich ändern soll.' },
  { id: 'filesPanel', group: 'Ansicht', label: 'Dateien dieses Chats', def: 'Ctrl+Shift+G', hint: 'Zeigt die Dateien, die Forge in diesem Chat gelesen oder geändert hat.' },
  { id: 'terminalPanel', group: 'Ansicht', label: 'Terminal', def: 'Ctrl+Shift+J', hint: 'Zeigt die Ausgaben der Werkzeuge (Befehle, Prüfbefehl, eigene Befehle des Projekts).' },
  { id: 'changesPanel', group: 'Ansicht', label: 'Änderungen des letzten Auftrags', def: 'Ctrl+Shift+D', hint: 'Welche Dateien der letzte Auftrag geändert hat – mit Vorschau und „Rückgängig“.' },
  { id: 'compact', group: 'Ansicht', label: 'Weniger Abstand ein/aus', def: '', hint: 'Weniger Abstand in Seitenleiste, Chat und Eingabefeld – mehr passt auf den Bildschirm. Standard: ohne Kürzel.' },
  { id: 'abortRun', group: 'Auftrag', label: 'Auftrag stoppen', def: 'Ctrl+.', hint: 'Stoppt den laufenden Auftrag dieses Chats (wie der Stopp-Knopf am Eingabefeld).' },
  { id: 'cycleMode', group: 'Auftrag', label: 'Modus wechseln', def: 'Ctrl+Shift+M', hint: 'Auto → Nachfragen → Nur Befehle fragen → Plan → Auto. Gilt ab der nächsten Nachricht.' },
  { id: 'sprechen', group: 'Auftrag', label: 'Sprechen statt tippen', def: 'Ctrl+Shift+Space', hint: 'Antippen startet die Aufnahme, noch einmal antippen schreibt den Text ins Eingabefeld. Gedrückt halten geht auch: Loslassen beendet. Esc verwirft.' }
]

/** Feste Kuerzel (nicht aenderbar) - nur fuer die Uebersicht. keys = Anzeige-Text. */
export const FIXED_SHORTCUTS: readonly { group: string; keys: string; label: string }[] = [
  { group: 'Zoom (fest)', keys: 'Strg + Plus', label: 'Größer (auch Strg + Mausrad nach oben)' },
  { group: 'Zoom (fest)', keys: 'Strg + Minus', label: 'Kleiner (auch Strg + Mausrad nach unten)' },
  { group: 'Zoom (fest)', keys: 'Strg + 0', label: 'Zurück auf 100 %' },
  { group: 'Im Eingabefeld (fest)', keys: 'Enter', label: 'Senden (während eines Auftrags: kommt vor dem nächsten Schritt dran)' },
  { group: 'Im Eingabefeld (fest)', keys: 'Umschalt + Enter', label: 'Neue Zeile' },
  { group: 'Im Eingabefeld (fest)', keys: 'Strg + Enter', label: 'Im Hintergrund starten' },
  { group: 'Im Eingabefeld (fest)', keys: 'Alt + Enter', label: 'Während eines Auftrags: einreihen für danach' },
  { group: 'Im Eingabefeld (fest)', keys: 'Umschalt + Strg + Enter', label: 'Während eines Auftrags: jetzt senden (geht sofort in den laufenden Auftrag)' },
  { group: 'Im Eingabefeld (fest)', keys: 'Strg + U', label: 'Dateien oder Fotos hinzufügen' },
  { group: 'Im Eingabefeld (fest)', keys: '↑', label: 'Im leeren Feld: letzte eigene Nachricht zurückholen' },
  { group: 'Im Eingabefeld (fest)', keys: '/', label: 'Am Anfang: Schnellbefehle (Tab vervollständigt)' },
  { group: 'Im Eingabefeld (fest)', keys: '@', label: 'Datei aus dem Projekt anhängen' },
  { group: 'Überall (fest)', keys: 'Esc', label: 'Menü oder Dialog schließen; in schmalen Fenstern auch das Seitenfenster. Ein laufender Auftrag bleibt davon unberührt.' }
]

const DEF = new Map<ShortcutId, ShortcutDef>(SHORTCUTS.map((s) => [s.id, s]))
export const isShortcutId = (id: string): id is ShortcutId => DEF.has(id as ShortcutId)
export const shortcutDef = (id: ShortcutId): ShortcutDef => DEF.get(id)!

// ---------------------------------------------------------------------------
// Tastenfolge lesen, schreiben, anzeigen
// ---------------------------------------------------------------------------
const NAMED = ['Enter', 'Escape', 'Tab', 'Space', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Plus']
const NAMED_LC = new Map(NAMED.map((n) => [n.toLowerCase(), n]))
const KEY_ALIASES: Record<string, string> = { esc: 'Escape', del: 'Delete', entf: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', leertaste: 'Space', ' ': 'Space', '+': 'Plus' }
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS', 'Super', 'Hyper', 'Fn', 'FnLock', 'CapsLock', 'NumLock', 'ScrollLock', 'Symbol', 'SymbolLock'])

export interface Combo { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; key: string }

/** Zeichen-Taste (Umschalt zaehlt nicht mit)? Buchstaben, Ziffern, F-Tasten und benannte Tasten sind keine. */
function isSymbolKey(key: string): boolean {
  if (key === 'Plus') return true
  if (key.length !== 1) return false
  if (/^\d$/.test(key)) return false
  const up = key.toUpperCase()
  return !(up !== key.toLowerCase() && up.length === 1)
}

/** Taste normalisieren ("k" -> "K", "esc" -> "Escape", "f5" -> "F5", "+" -> "Plus"); null = unbekannt. */
function normKey(raw: string): string | null {
  if (!raw) return null
  const alias = KEY_ALIASES[raw.toLowerCase()] ?? KEY_ALIASES[raw]
  if (alias) return alias
  const named = NAMED_LC.get(raw.toLowerCase())
  if (named) return named
  const f = /^f(\d{1,2})$/i.exec(raw)
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return `F${Number(f[1])}`
  if (raw.length === 1) {
    const up = raw.toUpperCase()
    return up !== raw.toLowerCase() && up.length === 1 ? up : raw
  }
  return null
}

/** Text -> Tastenfolge ("Strg+Umschalt+f", "ctrl++", "Alt+Up" werden verstanden); null = ungueltig. */
export function parseCombo(text: string): Combo | null {
  const t = text.trim()
  if (!t) return null
  let parts = t.split('+')
  // "Ctrl++" bzw. "+" allein: die Taste ist das Plus
  if (t.endsWith('+')) parts = [...t.slice(0, -1).split('+').filter((p, i, a) => i < a.length - 1 || p !== ''), '+']
  const keyRaw = parts.pop()?.trim() ?? ''
  const c: Combo = { ctrl: false, alt: false, shift: false, meta: false, key: '' }
  for (const p of parts) {
    const m = p.trim().toLowerCase()
    if (m === 'ctrl' || m === 'control' || m === 'strg') c.ctrl = true
    else if (m === 'alt') c.alt = true
    else if (m === 'shift' || m === 'umschalt' || m === '⇧') c.shift = true
    else if (m === 'meta' || m === 'win' || m === 'cmd' || m === 'super') c.meta = true
    else return null
  }
  const key = normKey(keyRaw)
  if (!key) return null
  c.key = key
  if (isSymbolKey(key)) c.shift = false
  return c
}

/** Tastenfolge -> gespeicherter Text in fester Reihenfolge. */
export function comboString(c: Combo): string {
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Meta', c.key].filter(Boolean).join('+')
}

/** Gespeicherten Text bereinigen ('' bleibt '' = aus); ungueltig -> null. */
export function normalizeCombo(text: string): string | null {
  if (text.trim() === '') return ''
  const c = parseCombo(text)
  return c ? comboString(c) : null
}

/** Was ein KeyboardEvent (bzw. ein Objekt mit denselben Feldern) liefert. altGraph = getModifierState('AltGraph'). */
export interface KeyLike { key: string; code?: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean; altGraph?: boolean }

/**
 * Tastendruck -> gespeicherter Text (z. B. "Ctrl+K"); null = nur eine Umschalt-/Strg-Taste, AltGr (Sonderzeichen tippen),
 * Tottaste oder unbekannte Taste. Massgeblich ist das erzeugte Zeichen (deutsche Tastatur: Strg+Umschalt+7 = "Ctrl+/");
 * Aufnahme in den Einstellungen und Ausfuehrung nutzen dieselbe Funktion, darum passt es immer zusammen.
 */
export function comboFromEvent(e: KeyLike): string | null {
  const k = e.key
  if (!k || k === 'Dead' || k === 'Unidentified' || k === 'Process' || MODIFIER_KEYS.has(k) || e.altGraph) return null
  const key = k === ' ' ? 'Space' : normKey(k)
  if (!key) return null
  const c: Combo = { ctrl: !!e.ctrlKey, alt: !!e.altKey, shift: !!e.shiftKey && !isSymbolKey(key), meta: !!e.metaKey, key }
  return comboString(c)
}

const KEY_LABEL: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', Space: 'Leertaste',
  Backspace: 'Rücktaste', Delete: 'Entf', Insert: 'Einfg', Home: 'Pos1', End: 'Ende', PageUp: 'Bild ↑', PageDown: 'Bild ↓', Plus: '+'
}

/** Anzeige in Einsteiger-Deutsch als Einzelteile (fuer <kbd>): ["Strg", "Umschalt", "F"]; '' -> []. */
export function comboParts(text: string): string[] {
  const c = parseCombo(text)
  if (!c) return []
  const meta = hostPlatform() === 'win32' ? 'Win' : 'Super'
  return [c.ctrl && 'Strg', c.alt && 'Alt', c.shift && 'Umschalt', c.meta && meta, KEY_LABEL[c.key] ?? c.key].filter((x): x is string => !!x)
}

/** Kuerzel fuer Knoepfe und Menues: „Strg Umschalt E“ (ohne Pluszeichen); '' = ohne Belegung. */
export function kurzTaste(combo: string): string {
  return combo ? formatCombo(combo) : ''
}
/** Anzeige als Text: „Strg Umschalt F“, ueberall dieselbe Schreibweise; ohne Kuerzel "—". */
export function formatCombo(text: string): string {
  const p = comboParts(text)
  return p.length ? p.join(' ') : '—'
}

// ---------------------------------------------------------------------------
// Belegung, Konflikte, Pruefung
// ---------------------------------------------------------------------------
export type Bindings = Record<ShortcutId, string>

/** Standard + eigene Belegung (settings.ui.shortcuts). Unbekannte Aktionen und kaputte Eintraege werden ignoriert; '' = aus. */
export function bindingsOf(overrides?: Record<string, string> | null): Bindings {
  const out = {} as Bindings
  for (const s of SHORTCUTS) out[s.id] = s.def
  for (const [id, v] of Object.entries(overrides ?? {})) {
    if (!isShortcutId(id) || typeof v !== 'string') continue
    const n = normalizeCombo(v)
    if (n !== null) out[id] = n
  }
  return out
}

/** Eigene Belegung zum Speichern: nur Abweichungen vom Standard (so wirken spaetere neue Standards automatisch). */
export function overridesOf(b: Partial<Bindings>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const s of SHORTCUTS) {
    const v = b[s.id]
    if (v !== undefined && v !== s.def) out[s.id] = v
  }
  return out
}

/** Welche Aktion gehoert zu dieser Tastenfolge? Bei doppelter Belegung gewinnt die erste in der Liste. */
export function matchShortcut(combo: string | null, b: Bindings): ShortcutId | null {
  if (!combo) return null
  for (const s of SHORTCUTS) if (b[s.id] && b[s.id] === combo) return s.id
  return null
}

/** Doppelt belegte Tastenfolgen: Aktion -> die anderen Aktionen mit derselben Folge. */
export function shortcutConflicts(b: Bindings): Map<ShortcutId, ShortcutId[]> {
  const byCombo = new Map<string, ShortcutId[]>()
  for (const s of SHORTCUTS) {
    const v = b[s.id]
    if (!v) continue
    byCombo.set(v, [...(byCombo.get(v) ?? []), s.id])
  }
  const out = new Map<ShortcutId, ShortcutId[]>()
  for (const ids of byCombo.values()) if (ids.length > 1) for (const id of ids) out.set(id, ids.filter((x) => x !== id))
  return out
}

/** Tastenfolgen, die Forge nie belegt (Textbearbeitung, fester Zoom, System) - mit Grund. */
const BLOCKED: Record<string, string> = {
  'Ctrl+C': 'Kopieren', 'Ctrl+V': 'Einfügen', 'Ctrl+X': 'Ausschneiden', 'Ctrl+A': 'Alles markieren', 'Ctrl+Z': 'Rückgängig beim Tippen',
  'Ctrl+Y': 'Wiederholen beim Tippen', 'Ctrl+Shift+Z': 'Wiederholen beim Tippen', 'Ctrl+Backspace': 'Wort löschen', 'Ctrl+Delete': 'Wort löschen',
  'Ctrl+ArrowLeft': 'wortweise springen', 'Ctrl+ArrowRight': 'wortweise springen', 'Ctrl+Shift+ArrowLeft': 'wortweise markieren',
  'Ctrl+Shift+ArrowRight': 'wortweise markieren', 'Ctrl+Home': 'an den Anfang springen', 'Ctrl+End': 'ans Ende springen',
  'Ctrl+Plus': 'Zoom (fest belegt)', 'Ctrl+-': 'Zoom (fest belegt)', 'Ctrl+0': 'Zoom (fest belegt)', 'Ctrl+=': 'Zoom (fest belegt)',
  'Ctrl+Enter': 'Im Hintergrund starten (Eingabefeld)', 'Shift+Enter': 'neue Zeile im Eingabefeld', 'Alt+F4': 'Fenster schließen (System)',
  'Ctrl+Insert': 'Kopieren', 'Shift+Insert': 'Einfügen', 'Shift+Delete': 'Ausschneiden'
}
/** Belegbar, aber mit Warnung: ersetzt eine eingebaute Funktion des Fensters. */
const WARN: Record<string, string> = {
  'Ctrl+R': 'Neu laden', 'Ctrl+Shift+R': 'Neu laden', 'F5': 'Neu laden', 'Ctrl+Shift+I': 'Entwicklerwerkzeuge', 'F12': 'Entwicklerwerkzeuge',
  'Ctrl+W': 'Fenster schließen', 'F11': 'Vollbild'
}

/**
 * Pruefung einer neuen Belegung: error = nicht moeglich (Grund), warning = moeglich, ersetzt aber etwas Eingebautes.
 * Ohne Strg/Alt/Win geht nur eine F-Taste - sonst loeste schon das Tippen im Eingabefeld das Kuerzel aus.
 */
export function checkCombo(text: string): { error?: string; warning?: string } {
  const c = parseCombo(text)
  if (!c) return { error: 'Diese Taste kann Forge nicht als Kürzel verwenden.' }
  const s = comboString(c)
  if (BLOCKED[s]) return { error: `${formatCombo(s)} ist fest vergeben (${BLOCKED[s]}).` }
  const fkey = /^F\d{1,2}$/.test(c.key)
  if (!c.ctrl && !c.alt && !c.meta && !fkey) return { error: 'Bitte mit Strg, Alt oder Win kombinieren (oder eine F-Taste nehmen) – sonst würde schon das Tippen im Eingabefeld das Kürzel auslösen.' }
  if (c.alt && c.ctrl && !c.meta && c.key.length === 1) return { warning: 'Strg Alt ist unter Windows auch AltGr (z. B. für @ oder €) – das Kürzel kann dort beim Tippen auslösen.' }
  if (WARN[s]) return { warning: `Ersetzt „${WARN[s]}“ (${formatCombo(s)}).` }
  return {}
}
