// Welle 28 (PC): Seite „Was kann Forge?“ (lib/features.ts, FeaturesDialog), Knopf/Dialog „Neuigkeiten“ (NewsButton), Update-Karte mit
// Neuigkeiten statt Commit-Liste, Palette-Eintraege „Funktionen“ und „Neuigkeiten“. Preload-API = Mock, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UpdateStatus } from '../src/core/types'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { getState, setStateForTests } from '../src/renderer/src/state/store'
import { FEATURES, FEATURE_AREAS, TRY_PALETTE, filterFeatures } from '../src/renderer/src/lib/features'
import { SHORTCUTS, isShortcutId, bindingsOf } from '../src/renderer/src/lib/shortcuts'
import { buildPaletteItems, extraPaletteItems, filterPalette, type PaletteActions } from '../src/renderer/src/lib/palette'
import FeaturesDialog, { FeaturesBody, openFeatures, runTry } from '../src/renderer/src/components/FeaturesDialog'
import { NewsBody, NewsHost, openNews } from '../src/renderer/src/components/NewsButton'
import '../src/renderer/src/components/DoctorDialog'
import { UpdateCardBody } from '../src/renderer/src/components/UpdateButton'
import { TABS } from '../src/renderer/src/components/CommandPalette'
import { SEITEN } from '../src/renderer/src/components/einstellungen/felder'
import { MODES } from '../src/renderer/src/components/Composer'
import { NEWS, LATEST_NEWS_ID } from '../src/core/neuigkeiten'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const noop = (): void => undefined
const act = new Proxy({}, { get: () => noop }) as unknown as PaletteActions

/** Alle Palette-Eintraege, die es geben kann (Chat offen, Auftrag laeuft, Server gestoppt) - samt Erweiterungen. */
function allItems() {
  return buildPaletteItems({
    sessions: [], currentId: 's1', projects: [], tabs: TABS, templates: [], mode: 'auto', modes: MODES,
    server: { state: 'stopped', canStop: false }, runActive: true, hasSession: true, compact: false, zoom: 1, keepAwake: false,
    bindings: bindingsOf({}), act, extra: extraPaletteItems()
  })
}

beforeEach(() => {
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], paletteOpen: false, shortcutsOpen: false })
  openFeatures(false)
  openNews(false)
})

describe('Funktionen-Daten (lib/features.ts)', () => {
  it('jede Kürzel-Referenz existiert in shortcuts.ts', () => {
    const refs = FEATURES.filter((f) => f.kuerzel)
    expect(refs.length).toBeGreaterThan(10)
    for (const f of refs) expect(isShortcutId(f.kuerzel!), `${f.id}: ${f.kuerzel}`).toBe(true)
    // jedes aenderbare Kuerzel kommt mindestens einmal vor (ausser Zurueck/Vor bzw. Chat darueber, die mit nextChat erklaert sind)
    const used = new Set(refs.map((f) => f.kuerzel))
    for (const s of SHORTCUTS) if (!['navBack', 'navForward', 'prevChat', 'settings'].includes(s.id)) expect(used.has(s.id), s.id).toBe(true)
  })

  it('jede Ausprobieren-Aktion existiert in der Befehls-Palette', () => {
    const ids = new Set(allItems().map((i) => i.id))
    const tries = FEATURES.filter((f) => f.ausprobieren)
    expect(tries.length).toBeGreaterThan(20)
    for (const f of tries) expect(f.ausprobieren === TRY_PALETTE || ids.has(f.ausprobieren!), `${f.id}: ${f.ausprobieren}`).toBe(true)
  })

  it('eindeutige IDs, jeder Bereich hat Einträge, Texte kurz und deutsch', () => {
    expect(new Set(FEATURES.map((f) => f.id)).size).toBe(FEATURES.length)
    for (const a of FEATURE_AREAS) expect(FEATURES.some((f) => f.area === a.id), a.id).toBe(true)
    for (const f of FEATURES) {
      expect(f.text.length, f.id).toBeLessThan(260)
      expect(f.text.split(/[.!?](\s|$)/).filter((s) => s && s.trim().length > 2).length, f.id).toBeLessThanOrEqual(3)
    }
  })

  it('die geforderten Punkte stehen drin', () => {
    const ids = new Set(FEATURES.map((f) => f.id))
    for (const id of [
      'palette', 'kuerzel', 'cmd-plan', 'cmd-init', 'cmd-vorlage', 'cmd-modell', 'cmd-lernen', 'cmd-pruefen', 'cmd-compact', 'neuer-chat',
      'steuern', 'rueckfrage', 'lesebestaetigung', 'weiter', 'plan-umsetzen', 'zurueckspulen', 'hunks', 'codebloecke', 'dateien-ziehen',
      'html-vorschau', 'anheften', 'titel', 'live-code', 'fertig', 'compile-gate', 'pruefer', 'kritiker', 'schleife', 'hintergrund',
      'freigaben', 'hooks', 'regeln', 'lernen', 'kontext-ring', 'kompression', 'vorwaermen', 'sparsam-lesen', 'cache-anzeige', 'engine-test',
      'doktor', 'igpu', 'verwaist', 'updates', 'tray', 'taskleiste', 'open-with', 'ton', 'sicherung', 'absturz', 'fernzugriff', 'app-wischen', 'app-fotos'
    ]) expect(ids.has(id), id).toBe(true)
    for (const t of SEITEN) expect(ids.has(`set-${t.id}`), `Einstellungs-Reiter ${t.id}`).toBe(true)
    const slash = FEATURES.map((f) => f.tasten ?? '').join(' ')
    for (const c of ['/plan', '/init', '/vorlage', '/modell', '/lernen', '/pruefen', '/compact', '/neu']) expect(slash).toContain(c)
  })

  it('Suche: Umlaute und Groß/Klein egal, mehrere Wörter', () => {
    expect(filterFeatures(FEATURES, 'prüfer').map((f) => f.id)).toContain('pruefer')
    expect(filterFeatures(FEATURES, 'PRUEFER').map((f) => f.id)).toContain('pruefer')
    expect(filterFeatures(FEATURES, 'plan umsetzen').map((f) => f.id)).toContain('plan-umsetzen')
    expect(filterFeatures(FEATURES, 'xyzgibtesnicht')).toEqual([])
  })
})

describe('Befehls-Palette', () => {
  it('findet „Funktionen“ und „Neuigkeiten“', () => {
    const items = allItems()
    expect(filterPalette(items, 'Funktionen')[0]?.id).toBe('act:features')
    expect(filterPalette(items, 'Neuigkeiten')[0]?.id).toBe('act:news')
    expect(filterPalette(items, 'was kann forge').map((i) => i.id)).toContain('act:features')
  })

  it('Ausprobieren führt den Palette-Eintrag aus (Tastenkürzel-Übersicht, Palette selbst, Neuigkeiten)', () => {
    const items = allItems().map((i) => i.id === 'act:shortcuts' ? { ...i, run: () => setStateForTests({ shortcutsOpen: true }) } : i)
    expect(runTry('act:shortcuts', items)).toBe(true)
    expect(getState().shortcutsOpen).toBe(true)
    expect(runTry(TRY_PALETTE, [])).toBe(true)
    expect(getState().paletteOpen).toBe(true)
    expect(runTry('act:gibt-es-nicht', items)).toBe(false)
  })
})

describe('Dialog „Was kann Forge?“', () => {
  it('zeigt Bereiche, die eigene Tastenbelegung live und Ausprobieren nur, wenn verfügbar', () => {
    const b = bindingsOf({ palette: 'Ctrl+Shift+P' })
    const html = renderToStaticMarkup(<FeaturesBody query="" bindings={b} available={new Set(['act:shortcuts'])} onTry={noop} />)
    for (const a of FEATURE_AREAS) expect(html).toContain(a.title.replace('&', '&amp;'))
    const card = /data-feature="palette"[\s\S]*?<\/article>/.exec(html)![0]
    expect(text(card)).toMatch(/Strg\s*Umschalt\s*P|Ctrl\s*Shift\s*P/)
    const sc = /data-feature="kuerzel"[\s\S]*?<\/article>/.exec(html)![0]
    expect(sc).not.toContain('disabled')
    const verify = /data-feature="cmd-pruefen"[\s\S]*?<\/article>/.exec(html)![0]
    expect(verify).toContain('disabled')
  })

  it('Suche ohne Treffer zeigt einen Hinweis; geschlossen rendert nichts', () => {
    expect(text(renderToStaticMarkup(<FeaturesBody query="xyzgibtesnicht" bindings={bindingsOf({})} available={new Set()} onTry={noop} />))).toContain('Nichts gefunden')
    expect(renderToStaticMarkup(<FeaturesDialog />)).toBe('')
  })
})

describe('Neuigkeiten', () => {
  it('Fenster: das neueste oben, die drei davor offen, der Rest gezählt unter „Ältere Updates“ (Verhalten nach einem Update: test/w78-neuigkeiten-fenster.test.tsx)', () => {
    const html = renderToStaticMarkup(<NewsBody />)
    expect([...html.matchAll(/data-news="([^"]+)"/g)].map((m) => m[1])).toEqual(NEWS.slice(0, 4).map((e) => e.id))
    expect(html).toContain(`<span>Ältere Updates</span><small>${NEWS.length - 4}</small>`)
  })

  it('Öffnen gilt als gelesen (gemerkt in den Einstellungen)', async () => {
    setStateForTests({ settings: { ...structuredClone(DEFAULT_SETTINGS), ui: { ...DEFAULT_SETTINGS.ui, newsSeenId: 'w1', newsToastId: 'w1' } } })
    expect(renderToStaticMarkup(<NewsHost />)).toBe('')
    openNews(true)
    expect(renderToStaticMarkup(<NewsHost />)).toContain('news-dialog')
    await vi.waitFor(() => expect(getState().settings.ui.newsSeenId).toBe(LATEST_NEWS_ID))
    openNews(false)
    expect(renderToStaticMarkup(<NewsHost />)).toBe('')
  })
})

describe('Update-Karte', () => {
  function status(over: Partial<NonNullable<UpdateStatus['available']>> = {}): UpdateStatus {
    return {
      current: { version: '0.1.0', build: 40, sha: 'a'.repeat(40), commit: 'aaaaaaa', builtAt: '' },
      platform: 'linux', dev: false, autoCheck: true, token: { set: true, encrypted: true }, phase: 'idle',
      available: { build: 42, sha: 'b'.repeat(40), date: '', file: 'Forge.AppImage', size: 1024, changes: ['Erfundener Commit-Betreff'], olderOmitted: false, releaseUrl: '', ...over },
      lastCheckAt: 1, lastResult: 'neu', canInstall: true
    }
  }
  const card = (u: UpdateStatus): string => text(renderToStaticMarkup(<UpdateCardBody u={u} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />))

  it('mit Neuigkeiten: nur deren Stichpunkte, keine Commit-Betreffe', () => {
    const t = card(status({ news: [{ id: 'w9', datum: '2026-10-18', titel: 'Erfundener Titel', punkte: ['Erfundener Punkt 1', 'Erfundener Punkt 2'] }] }))
    expect(t).toContain('Neu in diesem Update')
    expect(t).toContain('Erfundener Punkt 1')
    expect(t).not.toContain('Erfundener Commit-Betreff')
  })

  it('mehrere: gruppiert mit Titel und Datum, neueste oben', () => {
    const t = card(status({ news: [
      { id: 'w9', datum: '2026-10-18', titel: 'Titel Neu', punkte: ['Punkt Neu'] },
      { id: 'w8', datum: '2026-10-10', titel: 'Titel Alt', punkte: ['Punkt Alt'] }
    ] }))
    expect(t.indexOf('Titel Neu')).toBeLessThan(t.indexOf('Titel Alt'))
    expect(t).toContain('18.10.2026')
    expect(t.indexOf('Punkt Neu')).toBeLessThan(t.indexOf('Titel Alt'))
  })

  it('altes Manifest (ohne Neuigkeiten): Commit-Liste als Rückfall', () => {
    const t = card(status())
    expect(t).toContain('Änderungen')
    expect(t).toContain('Erfundener Commit-Betreff')
  })
})
