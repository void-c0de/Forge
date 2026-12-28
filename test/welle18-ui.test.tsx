// Welle 18 (Paket B), Oberflaeche: Tastenkuerzel (Lesen/Schreiben/Anzeige, deutsche Tastatur, Konflikte, gesperrte Tasten),
// Befehls-Palette (Eintraege, Suche mit Umlauten, ">" nur Aktionen, Vorlagen tolerant), Verlauf mit Archiv/Status/Diff,
// Darstellung (Schrift Chat/Code, kompakt), Store-Ablaeufe gegen die Mock-API (Loeschen mit "Rückgängig", Archiv, Zoom,
// kompakter Modus) und statisches HTML der neuen Teile. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import {
  SHORTCUTS, parseCombo, comboString, normalizeCombo, comboFromEvent, comboParts, formatCombo, bindingsOf, overridesOf, matchShortcut,
  shortcutConflicts, checkCombo, isShortcutId
} from '../src/renderer/src/lib/shortcuts'
import {
  buildPaletteItems, filterPalette, foldText, scorePaletteItem, toPaletteTemplates, registerPaletteItems, extraPaletteItems,
  type PaletteActions, type PaletteContext, type PaletteItem
} from '../src/renderer/src/lib/palette'
import { leiste } from '../src/renderer/src/lib/leiste'
import { itemStatus, adjacentChat } from '../src/renderer/src/lib/history'
import { lookVars, applyLook } from '../src/renderer/src/lib/appearance'
import {
  getState, setStateForTests, trashSessionWithUndo, restoreTrashedSession, setSessionArchived, setZoom, zoomBy, toggleCompact,
  applySettingsFromMain, openPalette, openShortcutsHelp, toast, dismissToast
} from '../src/renderer/src/state/store'
import { runShortcut, nextMode } from '../src/renderer/src/state/actions'
import { getApi } from '../src/renderer/src/state/api'
import ShortcutsHelp, { shortcutHelpGroups } from '../src/renderer/src/components/ShortcutsHelp'
import ShortcutSettings, { conflictText } from '../src/renderer/src/components/ShortcutSettings'
import CommandPalette from '../src/renderer/src/components/CommandPalette'
import { zoomOptions } from '../src/renderer/src/components/einstellungen/Bloecke'
import { zahlLesen } from '../src/renderer/src/components/einstellungen/Zeilen'
import { FeldZeile } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { ORTE } from '../src/renderer/src/components/einstellungen/felder'
import SessionItem from '../src/renderer/src/components/SessionItem'
import { TABS } from '../src/renderer/src/components/CommandPalette'
import { DEFAULT_SETTINGS, TRASH_UNDO_MS, type RunSummary, type SessionSummary, type Settings } from '../src/core/types'

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
const NOW = new Date(2026, 9, 18, 12, 0).getTime()
const S = (id: string, cwd: string, ago: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: 'Chat ' + id, cwd, updatedAt: NOW - ago, ...extra })
const ev = (key: string, o: Partial<{ code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; altGraph: boolean }> = {}) => ({ key, ...o })

describe('Tastenkuerzel: lesen, schreiben, anzeigen', () => {
  it('parseCombo versteht Strg/Umschalt, Plus und Pfeile; feste Reihenfolge beim Schreiben', () => {
    expect(comboString(parseCombo('strg+umschalt+f')!)).toBe('Ctrl+Shift+F')
    expect(comboString(parseCombo('Shift+Ctrl+k')!)).toBe('Ctrl+Shift+K')
    expect(comboString(parseCombo('Ctrl++')!)).toBe('Ctrl+Plus')
    expect(comboString(parseCombo('Ctrl+Shift++')!)).toBe('Ctrl+Plus') // bei Zeichen zaehlt Umschalt nicht
    expect(comboString(parseCombo('Alt+Up')!)).toBe('Alt+ArrowUp')
    expect(comboString(parseCombo('f5')!)).toBe('F5')
    expect(parseCombo('Hyper+K')).toBeNull()
    expect(parseCombo('')).toBeNull()
    expect(normalizeCombo('')).toBe('')
    expect(normalizeCombo('ctrl+,')).toBe('Ctrl+,')
    expect(normalizeCombo('Ctrl+Foo')).toBeNull()
  })

  it('comboFromEvent: deutsche Tastatur (Strg+Umschalt+7 = "/"), Zeichen ohne Umschalt, AltGr und reine Umschalttasten = nichts', () => {
    expect(comboFromEvent(ev('/', { code: 'Digit7', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+/') // deutsch
    expect(comboFromEvent(ev('/', { code: 'Slash', ctrlKey: true }))).toBe('Ctrl+/') // US
    expect(comboFromEvent(ev('K', { code: 'KeyK', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K')
    expect(comboFromEvent(ev('k', { code: 'KeyK', ctrlKey: true }))).toBe('Ctrl+K')
    expect(comboFromEvent(ev('!', { code: 'Digit1', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+!') // Zeichen: Umschalt zaehlt nicht
    expect(comboFromEvent(ev('1', { code: 'Digit1', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+1') // z. B. franzoesisch
    expect(comboFromEvent(ev('1', { code: 'Numpad1', altKey: true }))).toBe('Alt+1')
    expect(comboFromEvent(ev('End', { code: 'Numpad1', altKey: true }))).toBe('Alt+End') // Ziffernblock ohne NumLock
    expect(comboFromEvent(ev('ArrowUp', { code: 'ArrowUp', altKey: true }))).toBe('Alt+ArrowUp')
    expect(comboFromEvent(ev('.', { code: 'Period', ctrlKey: true }))).toBe('Ctrl+.')
    expect(comboFromEvent(ev('@', { code: 'KeyQ', ctrlKey: true, altKey: true, altGraph: true }))).toBeNull() // AltGr+Q = @
    expect(comboFromEvent(ev('Control', { code: 'ControlLeft', ctrlKey: true }))).toBeNull()
    expect(comboFromEvent(ev('Dead', { code: 'Equal' }))).toBeNull()
    expect(comboFromEvent(ev(' ', { code: 'Space', ctrlKey: true }))).toBe('Ctrl+Space')
  })

  it('Anzeige auf Deutsch', () => {
    expect(formatCombo('Ctrl+Shift+F')).toBe('Strg Umschalt F')
    expect(formatCombo('Alt+ArrowLeft')).toBe('Alt ←')
    expect(formatCombo('Ctrl+Plus')).toBe('Strg +')
    expect(formatCombo('')).toBe('—')
    expect(comboParts('Ctrl+K')).toEqual(['Strg', 'K'])
  })

  it('Belegung: Standard + eigene, kaputte Eintraege ignoriert, "" = aus; gespeichert werden nur Abweichungen', () => {
    const b = bindingsOf({ palette: 'ctrl+p', newChat: '', unbekannt: 'Ctrl+X', sidebar: 'Ctrl+Foo' })
    expect(b.palette).toBe('Ctrl+P')
    expect(b.newChat).toBe('')
    expect(b.sidebar).toBe('Ctrl+B') // kaputt -> Standard
    expect(isShortcutId('unbekannt')).toBe(false)
    expect(overridesOf({ ...bindingsOf({}), palette: 'Ctrl+P' })).toEqual({ palette: 'Ctrl+P' })
    expect(overridesOf(bindingsOf({}))).toEqual({})
    expect(matchShortcut('Ctrl+P', b)).toBe('palette')
    expect(matchShortcut('Ctrl+K', b)).toBeNull() // nicht mehr belegt
    expect(matchShortcut('Ctrl+N', b)).toBeNull() // aus
    expect(matchShortcut(null, b)).toBeNull()
  })

  it('Standard-Belegung ist eindeutig, gueltig und frei von gesperrten Tasten', () => {
    const b = bindingsOf({})
    expect(shortcutConflicts(b).size).toBe(0)
    for (const s of SHORTCUTS) {
      if (!s.def) continue
      expect(normalizeCombo(s.def)).toBe(s.def)
      expect(checkCombo(s.def).error).toBeUndefined()
      expect(s.hint.length).toBeGreaterThan(10) // jedes Kuerzel mit Hilfetext
    }
    expect(b.palette).toBe('Ctrl+K')
    expect(b.shortcuts).toBe('Ctrl+/')
  })

  it('Konflikte werden gemeldet; die Aktion weiter oben gewinnt', () => {
    const b = bindingsOf({ terminalPanel: 'Ctrl+K' })
    const c = shortcutConflicts(b)
    expect(c.get('palette')).toEqual(['terminalPanel'])
    expect(c.get('terminalPanel')).toEqual(['palette'])
    expect(matchShortcut('Ctrl+K', b)).toBe('palette')
    expect(conflictText('terminalPanel', ['palette'])).toContain('ausgeführt wird „Alle Befehle“')
    expect(conflictText('palette', ['terminalPanel'])).toContain('ausgeführt wird diese Aktion')
  })

  it('checkCombo: Textbearbeitung und fester Zoom gesperrt, ohne Strg/Alt nur F-Tasten, Warnung bei eingebauten Fenster-Tasten', () => {
    expect(checkCombo('Ctrl+C').error).toContain('Kopieren')
    expect(checkCombo('Ctrl+V').error).toContain('Einfügen')
    expect(checkCombo('Ctrl+Plus').error).toContain('Zoom')
    expect(checkCombo('Ctrl+0').error).toContain('Zoom')
    expect(checkCombo('K').error).toContain('Strg, Alt oder Win')
    expect(checkCombo('Shift+K').error).toContain('Strg, Alt oder Win')
    expect(checkCombo('F2')).toEqual({})
    expect(checkCombo('Ctrl+R').warning).toContain('Neu laden')
    expect(checkCombo('Ctrl+Alt+E').warning).toContain('AltGr')
    expect(checkCombo('Ctrl+Shift+P')).toEqual({})
  })
})

const noop = (): void => undefined
function fakeActions(log: string[]): PaletteActions {
  return new Proxy({} as PaletteActions, { get: (_t, k: string) => (...a: unknown[]) => { log.push(`${k}${a.length ? ':' + a.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(',') : ''}`) } })
}
function ctx(over: Partial<PaletteContext> = {}, log: string[] = []): PaletteContext {
  return {
    sessions: [S('a', '/home/erfunden/projekt-alpha', 100, { title: 'Parser reparieren' }), S('b', '/home/erfunden/beta', 50, { title: 'Änderungen prüfen', archived: true }), S('c', '/tmp/ws/2026-10-18', 10, { title: 'Regex fürs Datum', noFolder: true })],
    currentId: 'a', projects: ['/home/erfunden/projekt-alpha', '/home/erfunden/beta'], tabs: TABS,
    templates: [{ id: 't1', name: 'Fehler beheben', text: 'Behebe den Fehler in {datei}' }],
    mode: 'auto', modes: [{ value: 'auto', label: 'Auto' }, { value: 'manual', label: 'Manuell' }, { value: 'accept_edits', label: 'Bearbeitungen automatisch' }, { value: 'plan', label: 'Plan' }],
    server: { state: 'stopped', canStop: false }, runActive: false, hasSession: true, compact: false, zoom: 1, keepAwake: false,
    bindings: bindingsOf({}), act: fakeActions(log), ...over
  }
}

describe('Befehls-Palette: Eintraege', () => {
  it('Chats, Aktionen, Projekte, Einstellungen-Tabs und Vorlagen; Server nur passend; Abbrechen nur mit Lauf', () => {
    const items = buildPaletteItems(ctx())
    const ids = items.map((i) => i.id)
    expect(ids).toContain('chat:a')
    expect(items.find((i) => i.id === 'chat:b')?.detail).toContain('Archiv')
    expect(items.find((i) => i.id === 'chat:c')?.detail).toContain('Ohne Projekt')
    expect(ids).toContain('act:new')
    expect(ids).toContain('act:server-start')
    expect(ids).not.toContain('act:server-stop')
    expect(ids).not.toContain('act:abort')
    expect(ids).toContain('proj:/home/erfunden/beta')
    expect(ids).toContain('set:feld:block:tasten')
    expect(ids).toContain('set:aussehen')
    expect(ids).toContain('tpl:t1')
    expect(items.find((i) => i.id === 'act:mode:auto')?.checked).toBe(true)
    expect(items.find((i) => i.id === 'act:new')?.kbd).toBe('Strg N')
    const running = buildPaletteItems(ctx({ server: { state: 'running', canStop: true }, runActive: true }))
    expect(running.map((i) => i.id)).toEqual(expect.arrayContaining(['act:server-stop', 'act:abort']))
    expect(running.map((i) => i.id)).not.toContain('act:server-start')
    const foreign = buildPaletteItems(ctx({ server: { state: 'foreign', canStop: false } })).map((i) => i.id)
    expect(foreign).not.toContain('act:server-stop')
    expect(foreign).not.toContain('act:server-start') // fremder Server: Forge startet keinen zweiten
    const noSession = buildPaletteItems(ctx({ hasSession: false })).map((i) => i.id)
    expect(noSession).not.toContain('act:compress-sum')
  })

  it('Ausfuehren ruft die passende Aktion', () => {
    const log: string[] = []
    const items = buildPaletteItems(ctx({}, log))
    const run = (id: string): void => items.find((i) => i.id === id)!.run()
    run('chat:b'); run('act:mode:plan'); run('proj:/home/erfunden/beta'); run('set:feld:block:tasten'); run('tpl:t1'); run('act:zoom-in'); run('act:compress-drop'); run('act:panel-changes'); run('act:settings')
    expect(log).toEqual(['openChat:b', 'setMode:plan', 'openProject:/home/erfunden/beta', 'openSettingsTab:feld:block:tasten', 'useTemplate:{"id":"t1","name":"Fehler beheben","text":"Behebe den Fehler in {datei}"}', 'zoom:1', 'compress:drop_tool_outputs', 'panel:changes', 'openSettingsTab:'])
  })

  it('Erweiterungen (z. B. Forge-Doktor) lassen sich anmelden und wieder abmelden', () => {
    const off = registerPaletteItems(() => [{ id: 'act:doktor', section: 'aktion', label: 'Forge-Doktor', run: noop }])
    const broken = registerPaletteItems(() => { throw new Error('kaputt') })
    // Welle 28: andere Teile (Funktionen, Neuigkeiten) melden sich ebenfalls an - hier zaehlt nur der eigene Eintrag
    const own = (): string[] => extraPaletteItems().map((i) => i.id).filter((id) => id === 'act:doktor')
    expect(own()).toEqual(['act:doktor'])
    expect(buildPaletteItems(ctx({ extra: extraPaletteItems() })).map((i) => i.id)).toContain('act:doktor')
    off(); broken()
    expect(own()).toEqual([])
  })
})

describe('Befehls-Palette: Suche', () => {
  const items = buildPaletteItems(ctx())
  const top = (q: string, n = 3): string[] => filterPalette(items, q).slice(0, n).map((i) => i.id)

  it('Anfang des Titels vor Wortanfang vor Treffer im Text; Umlaute egal', () => {
    expect(top('neue', 1)).toEqual(['act:new'])
    expect(top('pars', 1)).toEqual(['chat:a'])
    expect(top('aenderungen')).toContain('chat:b')
    expect(top('änd')).toContain('chat:b')
    expect(top('änderungen des', 1)).toEqual(['act:panel-changes'])
    expect(foldText('Größe')).toBe('groesse')
  })

  it('alle Woerter muessen passen; Abschnittsname zaehlt mit; nichts gefunden = leer', () => {
    expect(filterPalette(items, 'einstellungen tasten').map((i) => i.id)).toContain('set:feld:block:tasten')
    expect(scorePaletteItem('vorlage', items.find((i) => i.id === 'tpl:t1')!)).toBeGreaterThan(0)
    expect(filterPalette(items, 'xyzzy-erfunden')).toEqual([])
  })

  it('">" = nur Aktionen; leere Suche zeigt je Abschnitt (Chats hoechstens 8) in fester Reihenfolge', () => {
    const acts = filterPalette(items, '>')
    expect(acts.length).toBeGreaterThan(5)
    expect(acts.every((i) => i.section === 'aktion')).toBe(true)
    expect(filterPalette(items, '> zoom').every((i) => i.id.startsWith('act:zoom'))).toBe(true)
    const many = buildPaletteItems(ctx({ sessions: Array.from({ length: 12 }, (_, i) => S(`s${i}`, '/p', i)) }))
    const empty = filterPalette(many, '')
    expect(empty.filter((i) => i.section === 'chat')).toHaveLength(8)
    const order = [...new Set(empty.map((i) => i.section))]
    expect(order).toEqual(['chat', 'aktion', 'projekt', 'einstellung', 'vorlage'])
    expect([...new Set(filterPalette(buildPaletteItems(ctx({ templates: [] })), '').map((i) => i.section))]).not.toContain('vorlage')
  })

  it('Vorlagen werden tolerant gelesen (Name/Titel, Text/Inhalt), kaputte verworfen', () => {
    expect(toPaletteTemplates([{ id: 'x', name: 'A', text: 't' }, { title: 'B', body: 'u' }, { name: '', text: 'z' }, null, 'quatsch', { name: 'C' }])).toEqual([
      { id: 'x', name: 'A', text: 't' }, { id: 't1', name: 'B', text: 'u' }
    ])
    expect(toPaletteTemplates({ templates: [{ label: 'D', content: 'v' }] })).toEqual([{ id: 't0', name: 'D', text: 'v' }])
    expect(toPaletteTemplates(undefined)).toEqual([])
  })
})

describe('Verlauf: Archiv, Status-Punkt, Diff-Zaehler', () => {
  const R = (sessionId: string, status: RunSummary['status'], runId = 'r-' + sessionId, endedAgo?: number): RunSummary =>
    ({ runId, sessionId, title: '', status, startedAt: NOW - 3600_000, endedAt: endedAgo === undefined ? undefined : NOW - endedAgo, verifyGreen: false })

  it('archivierte Chats (auch angeheftete) nur im Archiv; Suche findet sie dort', () => {
    const list = [S('a', '/p/x', 10), S('b', '/p/x', 20, { archived: true }), S('c', '/p/y', 30, { archived: true, pinned: true, title: 'Regex für Datumsangaben' }), S('d', '/p/y', 40, { pinned: true })]
    const l = leiste({ sessions: list, runs: [], projects: ['/p/x'] })
    expect(l.archiv.map((i) => i.summary.id)).toEqual(['b', 'c'])
    expect(l.gruppen.flatMap((g) => g.chats.map((c) => c.item.summary.id))).toEqual(['a', 'd'])
    expect(leiste({ sessions: list, runs: [], suche: 'regex' }).archiv.map((i) => i.summary.id)).toEqual(['c'])
  })

  it('Status: wartet auf Freigabe, gemerktes Laufende nach Neustart (rot bleibt, der volle Punkt bis zum Ansehen)', () => {
    const NEU = (): boolean => true
    expect(itemStatus('a', [R('a', 'running', 'r1')], NEU, new Set(['r1']))).toBe('waiting')
    expect(itemStatus('a', [R('a', 'running', 'r1')], NEU, new Set(['r9']))).toBe('running')
    expect(itemStatus('a', [], NEU, undefined, { status: 'incomplete', endedAt: NOW - 86_400_000 * 30 })).toBe('failed')
    expect(itemStatus('a', [], NEU, undefined, { status: 'success', endedAt: NOW - 60_000 })).toBe('done')
    expect(itemStatus('a', [], (ende) => ende > NOW - 30_000, undefined, { status: 'success', endedAt: NOW - 60_000 })).toBeNull()
    expect(itemStatus('a', [], NEU, undefined, { status: 'aborted', endedAt: NOW })).toBeNull()
    // ein Lauf im Speicher geht dem gemerkten vor
    expect(itemStatus('a', [R('a', 'success', 'r2', 1000)], NEU, undefined, { status: 'error', endedAt: NOW - 5000 })).toBe('done')
    const l = leiste({ sessions: [S('a', '/p', 1, { lastRun: { status: 'error', endedAt: NOW - 10 } })], runs: [] })
    expect(l.gruppen[0]!.chats[0]!.item.status).toBe('failed')
  })

  it('Nachbar-Chat und kurze Zahlen', () => {
    expect(adjacentChat(['a', 'b', 'c'], 'b', 1)).toBe('c')
    expect(adjacentChat(['a', 'b', 'c'], 'b', -1)).toBe('a')
    expect(adjacentChat(['a', 'b', 'c'], 'c', 1)).toBeNull()
    expect(adjacentChat(['a', 'b', 'c'], null, 1)).toBe('a')
    expect(adjacentChat(['a', 'b', 'c'], 'x', -1)).toBe('c')
    expect(adjacentChat([], 'a', 1)).toBeNull()
  })

  it('Eintrag in der linken Leiste: +/− nur beim offenen Chat, Punkt wenn er auf dich wartet, Archiv blasser', () => {
    const item = { summary: S('a', '/p', 5, { diff: { added: 12, removed: 3 } }), status: 'waiting' as const, isFork: false }
    const offen = renderToStaticMarkup(<SessionItem item={item} active />)
    expect(text(offen)).toContain('+12')
    expect(text(offen)).toContain('−3')
    expect(offen).toContain('Wartet auf dich')
    const zu = renderToStaticMarkup(<SessionItem item={item} active={false} />)
    expect(text(zu)).not.toContain('+12')
    expect(zu).toContain('sb-st fragt') // Welle 77: steht still und hat einen Ring, der blinkende Punkt gehört dem Chat, der arbeitet
    expect(renderToStaticMarkup(<SessionItem item={{ summary: S('b', '/p', 5, { archived: true }), status: null, isFork: false }} active={false} />)).toContain(' archived')
  })
})

describe('Darstellung: Schrift fuer Chat/Code, kompakter Modus', () => {
  it('lookVars: Standard und Grenzen', () => {
    expect(lookVars({ fontSize: 13 })).toEqual({ fontSize: '13px', chatFont: 'var(--fs-15)', codeFont: 'var(--fs-code)', density: 'normal', theme: 'dark', akzent: 'glut' })
    expect(lookVars({ fontSize: 14, chatFontSize: 16, codeFontSize: 12, compact: true, theme: 'light', akzent: 'patina' })).toEqual({ fontSize: '14px', chatFont: '16px', codeFont: '12px', density: 'compact', theme: 'light', akzent: 'patina' })
    expect(lookVars({ theme: 'bunt', akzent: 'rosa' } as never)).toMatchObject({ theme: 'dark', akzent: 'glut' })
    expect(lookVars({ fontSize: 99, chatFontSize: 3 })).toMatchObject({ fontSize: '24px', chatFont: '9px' })
    expect(lookVars(undefined).fontSize).toBe('14px')
  })

  it('applyLook setzt CSS-Variablen und data-density; ein schlichtes Test-Dokument ohne setProperty stoert nicht', () => {
    const props = new Map<string, string>()
    const root = { style: { fontSize: '', setProperty: (k: string, v: string) => props.set(k, v) }, dataset: {} as Record<string, string> } as unknown as HTMLElement
    applyLook({ fontSize: 15, chatFontSize: 17, compact: true, theme: 'system', akzent: 'stahl' }, root)
    expect(root.style.fontSize).toBe('15px')
    expect(props.get('--chat-fs')).toBe('17px')
    expect(props.get('--code-fs')).toBe('var(--fs-code)')
    expect(root.dataset).toMatchObject({ density: 'compact', theme: 'system', akzent: 'stahl' })
    const plain = { style: {} } as unknown as HTMLElement
    expect(() => applyLook({ fontSize: 12 }, plain)).not.toThrow()
    expect(() => applyLook({ fontSize: 12 }, null)).not.toThrow()
  })

  it('Felder: 0/leer = Standard, Zoom-Auswahl enthaelt auch einen abweichenden Wert', () => {
    const chat = ORTE.find((o) => o.feld.art === 'zahl' && o.feld.key === 'ui.chatFontSize')!.feld as Parameters<typeof zahlLesen>[0]
    expect(zahlLesen(chat, '0')).toEqual({ wert: 0 }) // waechst mit der Grundgroesse
    expect(zahlLesen(chat, '15')).toEqual({ wert: 15 })
    expect(zahlLesen(chat, '99').fehler).toBe('Zwischen 0 und 32.')
    expect(zoomOptions(1)).toContain(1)
    expect(zoomOptions(1.33)).toContain(1.33)
    setStateForTests({ settings: { ...structuredClone(DEFAULT_SETTINGS), ui: { ...DEFAULT_SETTINGS.ui, zoom: 1.25 } } })
    const zoom = ORTE.find((o) => o.feld.art === 'block' && o.feld.block === 'zoom')!.feld
    expect(text(renderToStaticMarkup(<FeldZeile f={zoom} />))).toContain('125 %')
  })
})

describe('Store gegen die Mock-API', () => {
  const api = getApi()
  beforeEach(async () => {
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), sessions: await api.sessions.list(), session: null, toasts: [], navHistory: [], navIndex: -1, paletteOpen: false, shortcutsOpen: false, mode: 'auto', activeRunId: null })
  })

  it('Loeschen mit "Rückgängig": sofort weg, Hinweis 10 s mit Knopf; Rueckgaengig holt sie zurueck und oeffnet sie wieder', async () => {
    const first = getState().sessions[0]
    setStateForTests({ session: await api.sessions.get(first.id), navHistory: [first.id], navIndex: 0 })
    expect(await trashSessionWithUndo(first.id)).toBe(true)
    expect(getState().sessions.some((s) => s.id === first.id)).toBe(false)
    expect(getState().session).toBeNull()
    expect(getState().navHistory).toEqual([])
    const t = getState().toasts.at(-1)!
    expect(t.text).toContain('gelöscht')
    expect(t.action?.label).toBe('Rückgängig')
    expect(t.ms).toBe(TRASH_UNDO_MS)
    expect((await api.sessions.list()).some((s) => s.id === first.id)).toBe(false)
    expect(await restoreTrashedSession(first.id, true)).toBe(true)
    expect(getState().sessions.some((s) => s.id === first.id)).toBe(true)
    expect(getState().session?.id).toBe(first.id)
    expect(getState().toasts.at(-1)?.text).toContain('wiederhergestellt')
    expect(getState().toasts.filter((x) => x.key === 'trash')).toHaveLength(1) // Hinweis ersetzt, nicht doppelt
    expect(await restoreTrashedSession('gibt-es-nicht')).toBe(false)
  })

  it('Archivieren mit Rueckgaengig im Hinweis; Holen entfernt die Markierung', async () => {
    const id = getState().sessions[0].id
    expect(await setSessionArchived(id, true)).toBe(true)
    expect(getState().sessions.find((s) => s.id === id)?.archived).toBe(true)
    const t = getState().toasts.at(-1)!
    expect(t.action?.label).toBe('Rückgängig')
    t.action!.run()
    await new Promise((r) => setTimeout(r, 0))
    expect(getState().sessions.find((s) => s.id === id)?.archived).toBeUndefined()
    expect(await setSessionArchived(id, true, { quiet: true })).toBe(true)
    expect(await setSessionArchived(id, false)).toBe(true)
    expect('archived' in getState().sessions.find((s) => s.id === id)!).toBe(false)
  })

  it('Zoom und kompakter Modus: gespeichert, ein Hinweis (ersetzt statt gestapelt)', async () => {
    await setZoom(1.25)
    expect(getState().settings.ui.zoom).toBe(1.25)
    await zoomBy(1)
    expect(getState().settings.ui.zoom).toBe(1.5)
    await zoomBy(0)
    expect(getState().settings.ui.zoom).toBe(1)
    expect(getState().toasts.filter((t) => t.key === 'zoom')).toHaveLength(1)
    expect(getState().toasts.find((t) => t.key === 'zoom')?.text).toBe('Zoom 100 %')
    applySettingsFromMain({ ...getState().settings, ui: { ...getState().settings.ui, zoom: 0.9 } } as Settings)
    expect(getState().toasts.find((t) => t.key === 'zoom')?.text).toContain('Zoom 90 %')
    await toggleCompact()
    expect(getState().settings.ui.compact).toBe(true)
    await toggleCompact()
    expect(getState().settings.ui.compact).toBe(false)
  })

  it('Tastenkuerzel-Aktionen: Palette/Uebersicht umschalten, Modus durchschalten', () => {
    runShortcut('palette')
    expect(getState().paletteOpen).toBe(true)
    runShortcut('shortcuts')
    expect(getState().paletteOpen).toBe(false)
    expect(getState().shortcutsOpen).toBe(true)
    runShortcut('shortcuts')
    expect(getState().shortcutsOpen).toBe(false)
    expect(nextMode('auto')).toBe('manual')
    expect(nextMode('plan')).toBe('auto')
    runShortcut('cycleMode')
    expect(getState().mode).toBe('manual')
    expect(getState().toasts.at(-1)?.text).toContain('Modus: Nachfragen')
  })

  it('Hinweis mit Knopf: dismissToast entfernt ihn sofort', () => {
    toast('Erfundener Hinweis', 'info', { action: { label: 'Los', run: noop }, ms: 5000 })
    const t = getState().toasts.at(-1)!
    expect(t.action?.label).toBe('Los')
    dismissToast(t.id)
    expect(getState().toasts.some((x) => x.id === t.id)).toBe(false)
  })
})

describe('Statisches HTML: Palette, Uebersicht, Einstellungen', () => {
  beforeEach(async () => {
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), sessions: await getApi().sessions.list(), session: null, paletteOpen: false, shortcutsOpen: false })
  })

  it('Palette: Suchfeld mit Hilfetext, Abschnitte, Tastenkuerzel; geschlossen = nichts', () => {
    expect(renderToStaticMarkup(<CommandPalette />)).toBe('')
    openPalette(true)
    const html = renderToStaticMarkup(<CommandPalette />)
    expect(html).toContain('role="listbox"')
    expect(html).toContain('title="Tippen zum Suchen')
    const t = text(html)
    expect(t).toContain('Chats')
    expect(t).toContain('Aktionen')
    expect(t).toContain('Einstellungen: Aussehen')
    expect(t).not.toContain('Grafikkarte schonen') // einzelne Einstellungen erst beim Suchen
    expect(t).toContain('Strg N')
    expect(t).toContain('Enter führt aus')
    openPalette(false)
  })

  it('Uebersicht (Strg+/): eigene und feste Kuerzel, Link zu den Einstellungen', () => {
    expect(renderToStaticMarkup(<ShortcutsHelp />)).toBe('')
    openShortcutsHelp(true)
    setStateForTests({ settings: { ...structuredClone(DEFAULT_SETTINGS), ui: { ...DEFAULT_SETTINGS.ui, shortcuts: { palette: 'Ctrl+P' } } } })
    const t = text(renderToStaticMarkup(<ShortcutsHelp />))
    expect(t).toContain('Alle Befehle')
    expect(t).toContain('Strg P') // eigene Belegung (als <kbd>-Teile)
    expect(t).toContain('Zoom (fest)')
    expect(t).toContain('Die meisten lassen sich ändern')
    const groups = shortcutHelpGroups(bindingsOf({}))
    expect(groups.map((g) => g.title)).toEqual(['Allgemein', 'Chats', 'Ansicht', 'Auftrag', 'Zoom (fest)', 'Im Eingabefeld (fest)', 'Überall (fest)'])
    openShortcutsHelp(false)
  })

  it('Einstellungen → Tastenkürzel: je Zeile Hilfetext, Ändern/Aus/Standard, Konflikt-Warnung, Alle zuruecksetzen', () => {
    const html = renderToStaticMarkup(<ShortcutSettings ui={{ ...DEFAULT_SETTINGS.ui, shortcuts: { terminalPanel: 'Ctrl+K' } }} u={noop} />)
    const t = text(html)
    expect(t).toContain('Gleiches Kürzel wie')
    expect(t).toContain('Alle zurücksetzen')
    expect((html.match(/class="sc-keys"/g) ?? []).length).toBe(SHORTCUTS.length)
    expect((html.match(/, ändern"/g) ?? []).length).toBe(SHORTCUTS.length) // jede Zeile sagt dem Bildschirmleser, was sie tut
    expect((html.match(/aria-label="Zurück auf Standard/g) ?? []).length).toBe(1) // nur bei der geaenderten
    const clean = renderToStaticMarkup(<ShortcutSettings ui={DEFAULT_SETTINGS.ui} u={noop} />)
    expect(clean).not.toContain('Gleiches Kürzel wie')
    expect(clean).toContain('disabled=""') // "Alle zuruecksetzen" ohne eigene Belegung gesperrt
  })

  it('die Palette kennt jede Seite und jede einzelne Einstellung', () => {
    const items: PaletteItem[] = buildPaletteItems(ctx())
    expect(items.filter((i) => i.section === 'einstellung' && !i.nurSuche).map((i) => i.label)).toEqual(['Allgemein', 'Modell', 'Verhalten', 'Aussehen', 'Wissen & Werkzeuge', 'System'].map((x) => `Einstellungen: ${x}`))
    expect(filterPalette(items, 'eigene tasten')[0]?.id).toBe('set:feld:block:tasten')
    expect(filterPalette(items, 'grafikkarte')[0]?.id).toBe('set:feld:ui.grafikSchonen')
    expect(filterPalette(items, '').some((i) => i.nurSuche)).toBe(false)
  })
})
