// @vitest-environment happy-dom
// Umbau, Teil "Einstellungen": sechs Seiten, Suche, sofort gespeichert, zuruecksetzen mit "Rückgängig" - und keine alte Einstellung ist
// verschwunden. Echtes DOM, Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { getApi } from '../src/renderer/src/state/api'
import { getState, openSettings, setStateForTests } from '../src/renderer/src/state/store'
import { erlaubt, mitWerten, setzeWerte, wertVon, zuruecksetzen } from '../src/renderer/src/state/einstellungen'
import Einstellungen, { zielVon, zurueckKeys } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { BLOECKE } from '../src/renderer/src/components/einstellungen/Bloecke'
import { kennung, keysVon, ORTE, SEITEN, suchen, ZIELE } from '../src/renderer/src/components/einstellungen/felder'
import { ALTE_NAMEN } from '../src/renderer/src/components/einstellungen/altnamen'
import { DEFAULT_SETTINGS } from '../src/preload/api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** Jede Einstellung, die vor dem Umbau zu aendern war, und wo sie stand (Quelle fuer docs/design/einstellungen-umzug.md). */
const VORHER: Record<string, string[]> = {
  Verbindung: ['model.baseUrl', 'model.apiKey', 'model.model', 'model.contextWindow', 'model.temperature', 'model.maxTokens', 'model.reasoningBudget', 'model.reasoningEffort', 'model.family', 'model.vision', 'model.keepReasoning', 'model.thinking'],
  Server: ['server.exePath', 'server.configPath', 'server.autoStart', 'server.stopOnExit'],
  Agent: ['agent.defaultMode', 'agent.maxToolRounds', 'agent.commandTimeoutSec', 'agent.verifyTimeoutSec', 'agent.maxOutputLines', 'agent.compressThresholdPct', 'agent.verifyCommand', 'agent.autoVerify', 'agent.loopGuard', 'agent.directives', 'agent.syntaxCheck', 'agent.lsp', 'agent.browserCheck', 'agent.outputToFile', 'agent.finalBuild', 'agent.errorContext', 'agent.autoLearn', 'agent.projectMemory', 'agent.ruleFiles', 'agent.readBudget', 'agent.stages', 'agent.backups', 'agent.commandRules', 'agent.hooks'],
  Qualität: ['agent.criticReview', 'agent.criticSkipGreen', 'agent.compactVerify', 'agent.directStyle', 'agent.chatPromptFreeze', 'agent.autoPruefer', 'agent.projectToolPath', 'agent.prueferRegression', 'agent.testGuard', 'agent.reproFirst', 'agent.effortHints', 'agent.reflection', 'agent.reflectionLearn', 'agent.notes', 'agent.tieredVerify', 'agent.repoMap', 'agent.knownFixes', 'agent.prewarm', 'agent.keepWarm', 'agent.prueferYield', 'agent.profile', 'agent.chatSlots', 'agent.ramCacheDefault', 'agent.gitCheckpoints', 'agent.sandbox'],
  Internet: ['web.searxngUrl', 'web.searxngAutoStart', 'web.searxngDir', 'web.searchResults', 'web.fetchTimeoutSec', 'web.fetchMaxChars', 'web.searchLang', 'web.autoErrorResearch', 'web.allowSearchNoAsk', 'web.reader', 'web.readerUrl', 'web.saveDir', 'web.crawlMaxPages', 'web.crawlDepth', 'web.githubEnabled', 'web.githubToken'],
  MCP: ['mcp.enabled', 'mcp.servers'],
  Wissen: ['knowledge.sources', 'knowledge.maxResults', 'knowledge.chunkChars', 'knowledge.maxFileKb', 'knowledge.autoSearch', 'knowledge.autoSearchStrict', 'memory.learnDir', 'memory.learnOnStart', 'memory.registerAsKnowledge', 'memory.followUrls', 'memory.maxUrlsPerFile'],
  Stichwörter: ['ui.showDirectiveChips', 'ui.highlightKeywords', 'ui.showHarnessMessages', 'agent.keywordRules'],
  Fernzugriff: ['remote.enabled', 'remote.port', 'remote.lanOnly', 'remote.token'],
  Daten: ['data.pathMap', 'data.perOs', 'backup.auto'],
  Updates: ['updates.autoCheck'],
  Tastenkürzel: ['ui.shortcuts'],
  Darstellung: ['ui.fontSize', 'ui.theme', 'ui.akzent', 'ui.zoom', 'ui.chatFontSize', 'ui.codeFontSize', 'ui.compact', 'ui.animations', 'ui.smoothStreaming', 'ui.autoProject', 'ui.modelTitle', 'ui.sidebarCollapsed', 'ui.notifications', 'ui.rememberWindow', 'ui.renderOnIgpu', 'ui.winIgpu', 'ui.grafikSchonen', 'ui.tempoZeigen', 'ui.middleClickScroll', 'ui.editorCommand', 'ui.trayIcon', 'ui.closeToTray', 'ui.taskbarProgress', 'ui.doneSound', 'ui.openWithForge']
}
/** Felder des Schemas ohne Bedienelement in den Einstellungen: Forge pflegt sie selbst bzw. sie werden anderswo durch Ziehen gesetzt. */
const SELBST = ['settingsVersion', 'ui.panelSizes', 'ui.pinnedProjects', 'ui.projectNames', 'ui.newsSeenId', 'ui.newsToastId', 'knowledge.provider', 'remote.pcId']

/** Welle 85: Schalter ohne Wirkung - was sie taten, macht das Modell jetzt selbst bzw. es entfällt (SPEC.md „Welle 85“). Sie stehen eine Ausgabe
 *  lang noch im Schema, damit alte settings.json ohne Meldung laden, werden aber nicht mehr gezeigt und nicht mehr gelesen. */
const ENTFALLEN = ['agent.autoLearn', 'agent.reflectionLearn', 'agent.reproFirst', 'agent.scout', 'knowledge.autoSearch', 'knowledge.autoSearchStrict']

describe('Keine Einstellung verschwindet', () => {
  const da = new Map<string, (typeof ORTE)[number]>()
  for (const o of ORTE) for (const k of keysVon(o.feld)) da.set(k, o)
  it('jede frühere Einstellung hat genau einen neuen Platz', () => {
    expect(Object.values(VORHER).flat().filter((k) => !da.has(k) && !ENTFALLEN.includes(k))).toEqual([])
    expect(ENTFALLEN.filter((k) => da.has(k)), 'entfallene Schalter werden nicht mehr gezeigt').toEqual([])
    const alle = ORTE.flatMap((o) => keysVon(o.feld))
    expect(alle.filter((k, i) => alle.indexOf(k) !== i)).toEqual([])
  })
  it('auch jeder andere Schalter des Schemas ist erreichbar', () => {
    const blaetter = Object.entries(DEFAULT_SETTINGS).flatMap(([k, v]) => (v && typeof v === 'object' ? Object.keys(v).map((x) => `${k}.${x}`) : [k]))
    expect(blaetter.filter((k) => !da.has(k) && !SELBST.includes(k) && !ENTFALLEN.includes(k))).toEqual([])
  })
  it('die Liste „alter Platz → neuer Platz“ in docs/design ist vollständig', () => {
    const pfad = join(import.meta.dirname, '..', 'docs/design/einstellungen-umzug.md')
    const zeilen = Object.entries(VORHER).flatMap(([alt, keys]) => keys.map((k) => { const o = da.get(k); return `| ${alt} | \`${k}\` | ${o ? `${o.seite.titel}${o.erweitert ? ', Erweitert' : ''} › ${o.abschnitt.titel} › ${o.feld.name}` : 'entfallen (Welle 85)'} |` }))
    if (process.env.UMZUG_SCHREIBEN) { require('node:fs').writeFileSync(pfad, `# Einstellungen: alter Platz, neuer Platz\n\nErzeugt und geprüft von \`test/w74-einstellungen.test.tsx\` (neu schreiben: \`UMZUG_SCHREIBEN=1 npx vitest run test/w74-einstellungen.test.tsx\`).\nOrdner zum Nachschlagen, Skills, globale Regeln und gelernte Dateien stehen auf der Seite „Gedächtnis“.\n\n| Früher unter | Schlüssel | Jetzt |\n|---|---|---|\n${zeilen.join('\n')}\n`) }
    expect(existsSync(pfad)).toBe(true)
    const t = readFileSync(pfad, 'utf8')
    expect(zeilen.filter((z) => !t.includes(z))).toEqual([])
  })
})

describe('Texte', () => {
  it('jede Zeile hat Namen und einen kurzen Hilfetext in Klartext', () => {
    for (const o of ORTE) {
      const f = o.feld
      expect(f.name.length, f.name).toBeLessThanOrEqual(48)
      expect(f.hilfe.length, f.name).toBeGreaterThan(9)
      expect(f.hilfe.length, `${f.name}: ${f.hilfe}`).toBeLessThanOrEqual(130)
      expect(`${f.name} ${f.hilfe} ${f.mehr ?? ''}`, f.name).not.toMatch(/[\u{1F000}-\u{1FFFF}→←↑↓✓✕]|„Speichern“|\bSicher: an/u)
    }
    expect(SEITEN.map((s) => s.titel)).toEqual(['Allgemein', 'Modell', 'Verhalten', 'Aussehen', 'Wissen & Werkzeuge', 'System'])
    // Welle 91: „Zwischenstände melden“ gehört direkt unter „Benachrichtigungen“ - Allgemein hat damit neun Zeilen, alle anderen höchstens acht
    for (const s of SEITEN) expect(s.oben.flatMap((a) => a.felder).length, s.titel).toBeLessThanOrEqual(s.id === 'allgemein' ? 9 : 8)
    for (const o of ORTE) if (o.feld.art === 'block') expect(BLOECKE[o.feld.block], o.feld.block).toBeTypeOf('function')
  })
})

describe('Suche', () => {
  const erste = (q: string): string | undefined => suchen(q)[0] && kennung(suchen(q)[0]!.feld)
  it('findet Namen, Hilfetexte und die alten Begriffe; Umlaute egal', () => {
    expect(erste('schriftgröße')).toBe('ui.fontSize')
    expect(erste('schriftgroesse')).toBe('ui.fontSize')
    expect(suchen('kritiker').map((o) => kennung(o.feld))).toContain('agent.criticReview')
    expect(suchen('fernzugriff').map((o) => kennung(o.feld))).toContain('block:handy')
    expect(suchen('searxng').map((o) => kennung(o.feld))).toContain('web.searxngUrl')
    expect(suchen('sandkasten').map((o) => kennung(o.feld))).toEqual(['agent.sandbox'])
    expect(suchen('')).toEqual([])
    expect(suchen('gibtesnichtxyz')).toEqual([])
  })
  it('wer den Namen von früher tippt, findet die Einstellung', () => {
    for (const [k, alt] of Object.entries(ALTE_NAMEN)) if (!/Igpu$/i.test(k) && !ENTFALLEN.includes(k)) expect(suchen(alt).some((o) => keysVon(o.feld).includes(k)), `${k}: ${alt}`).toBe(true)
    expect(Object.keys(ALTE_NAMEN).length).toBeGreaterThan(100)
  })
  it('alle alten Sprungziele führen auf eine Seite, die es gibt', () => {
    for (const [k, z] of Object.entries(ZIELE)) {
      const s = SEITEN.find((x) => x.id === z.seite)
      expect(s, k).toBeTruthy()
      if (z.abschnitt) expect([...s!.oben, ...s!.erweitert].some((a) => a.id === z.abschnitt), k).toBe(true)
    }
    expect(zielVon('feld:web.githubToken')).toEqual({ seite: 'wissen', feld: 'web.githubToken', erweitert: true })
    expect(zielVon('feld:ui.theme')).toEqual({ seite: 'aussehen', feld: 'block:farben', erweitert: false })
  })
})

describe('Sofort gespeichert', () => {
  beforeEach(async () => {
    await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [] })
  })
  it('wirkt gleich in der Oberfläche und landet danach im Speicher', async () => {
    const p = setzeWerte({ 'agent.backups': false })
    expect(getState().settings.agent.backups).toBe(false)
    await p
    expect((await getApi().settings.get()).agent.backups).toBe(false)
  })
  it('schnell hintereinander geändert: nichts geht verloren, auch wenn das Speichern dauert', async () => {
    const api = getApi().settings
    const echt = api.set
    const spy = vi.spyOn(api, 'set').mockImplementation(async (s) => { await new Promise((r) => setTimeout(r, 15)); return echt.call(api, s) })
    void setzeWerte({ 'ui.fontSize': 16 })
    void setzeWerte({ 'agent.backups': false })
    await new Promise((r) => setTimeout(r, 5))
    const p = setzeWerte({ 'agent.stages': false })
    expect([getState().settings.ui.fontSize, getState().settings.agent.backups, getState().settings.agent.stages]).toEqual([16, false, false])
    await p
    const st = await api.get()
    expect([st.ui.fontSize, st.agent.backups, st.agent.stages]).toEqual([16, false, false])
    expect(getState().settings.agent.stages).toBe(false)
    spy.mockRestore()
  })
  it('überschreibt nichts, was der Hauptprozess inzwischen selbst geändert hat', async () => {
    const st = await getApi().settings.get()
    await getApi().settings.set({ ...st, remote: { ...st.remote, enabled: true } })
    await setzeWerte({ 'agent.notes': false })
    expect((await getApi().settings.get()).remote.enabled).toBe(true)
    expect(getState().settings.remote.enabled).toBe(true)
  })
  it('schlägt das Speichern fehl, steht der alte Wert wieder da und ein Hinweis sagt warum', async () => {
    const spy = vi.spyOn(getApi().settings, 'set').mockRejectedValueOnce(new Error('Platte voll'))
    await setzeWerte({ 'ui.fontSize': 18 })
    expect(getState().settings.ui.fontSize).toBe(14)
    expect(getState().toasts.at(-1)?.text).toContain('Platte voll')
    spy.mockRestore()
  })
  it('zurücksetzen: nur Abweichendes, mit „Rückgängig“; Listen, Zugänge und Kopplung bleiben', async () => {
    await setzeWerte({ 'agent.backups': false, 'agent.stages': false, 'web.githubToken': 'geheim' })
    const verhalten = SEITEN.find((s) => s.id === 'verhalten')!
    const keys = zurueckKeys([...verhalten.oben, ...verhalten.erweitert].flatMap((a) => a.felder))
    expect(keys).toContain('agent.backups')
    for (const k of ['agent.commandRules', 'agent.keywordRules']) expect(keys).not.toContain(k)
    expect(zurueckKeys(SEITEN.flatMap((s) => [...s.oben, ...s.erweitert].flatMap((a) => a.felder)))).not.toContain('web.githubToken')
    zuruecksetzen(keys, 'Zurückgesetzt')
    expect(getState().settings.agent.backups).toBe(true)
    getState().toasts.at(-1)!.action!.run()
    await vi.waitFor(async () => expect((await getApi().settings.get()).agent.backups).toBe(false))
    expect(getState().settings.agent.stages).toBe(false)
  })
  it('prüft Werte am Schema', () => {
    expect(erlaubt('ui.fontSize', 14)).toBe(true)
    expect(erlaubt('ui.fontSize', 99)).toBe(false)
    expect(erlaubt('agent.verifyCommand', undefined)).toBe(true)
    expect(wertVon(mitWerten(DEFAULT_SETTINGS, [['ui.zoom', 1.5], ['agent.verifyCommand', undefined]]), 'ui.zoom')).toBe(1.5)
  })
})

describe('Die Seite', () => {
  let host: HTMLDivElement
  let root: Root
  const $ = <T extends Element = HTMLElement>(s: string): T => host.querySelector<T>(s)!
  const tut = (fn: () => unknown): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, 0)) })
  const tippen = async (e: HTMLInputElement, wert: string): Promise<void> => tut(() => { e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(e, wert); e.dispatchEvent(new Event('input', { bubbles: true })) })
  const taste = (e: Element, key: string): Promise<void> => tut(() => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  beforeEach(async () => {
    await getApi().settings.set(structuredClone(DEFAULT_SETTINGS))
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], settingsTab: 'allgemein', settingsNonce: 0 })
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    await tut(() => root.render(<Einstellungen />))
  })
  afterEach(async () => { await act(async () => { root.unmount() }); host.remove() })

  it('zeigt auf jeder Seite jede Zeile, nach „Öffnen“ auch die unter Erweitert', async () => {
    for (const s of SEITEN) {
      await tut(() => $(`[data-tab="${s.id}"]`).click())
      const auf = [...host.querySelectorAll<HTMLElement>('.opt button[aria-expanded="false"]')].find((b) => b.textContent === 'Öffnen')
      if (auf) await tut(() => auf.click())
      const da = [...host.querySelectorAll('[data-feld]')].map((e) => e.getAttribute('data-feld'))
      const soll = [...s.oben, ...s.erweitert].flatMap((a) => a.felder).filter((f) => !f.nur || (f.nur === 'linux' ? process.platform === 'linux' : f.nur === process.platform))
      expect(da, s.titel).toEqual(soll.map(kennung))
      for (const e of host.querySelectorAll('[data-feld]')) expect(e.textContent!.length, e.getAttribute('data-feld')!).toBeGreaterThan(8)
    }
  })
  it('Schalter speichern sofort; Zahlen mit Enter, falsche mit einem Satz und ohne Speichern; Esc nimmt zurück', async () => {
    await tut(() => openSettings(true, 'feld:ui.fontSize'))
    const feld = $<HTMLInputElement>('[data-feld="ui.fontSize"] input')
    await tippen(feld, '99'); await taste(feld, 'Enter')
    expect($('[data-feld="ui.fontSize"] .opt-fehler').textContent).toBe('Zwischen 9 und 24.')
    expect(getState().settings.ui.fontSize).toBe(14)
    await taste(feld, 'Escape')
    expect(feld.value).toBe('14')
    await tippen(feld, '16'); await taste(feld, 'Enter')
    expect((await getApi().settings.get()).ui.fontSize).toBe(16)
    await tut(() => $('[data-feld="ui.fontSize"] .opt-zurueck').click())
    expect(getState().settings.ui.fontSize).toBe(14)
    await tut(() => $<HTMLInputElement>('[data-feld="ui.animations"] input').click())
    expect((await getApi().settings.get()).ui.animations).toBe(false)
  })
  it('Suchen: Treffer mit Ort, Enter springt hin, öffnet Erweitert und hebt die Zeile hervor', async () => {
    const q = $<HTMLInputElement>('.set-kopf input')
    await tippen(q, 'github zugang')
    expect($('.fund[aria-selected="true"] .fund-name').textContent).toBe('GitHub für Projekte')
    expect($('.fund[aria-selected="true"] .fund-ort').textContent).toBe('Wissen & Werkzeuge, GitHub')
    await taste(q, 'Enter')
    expect($('[data-tab="wissen"]').getAttribute('aria-selected')).toBe('true')
    expect($('[data-feld="web.githubToken"]').classList.contains('gefunden')).toBe(true)
    expect($<HTMLInputElement>('.set-kopf input').value).toBe('')
  })
  it('Farben wirken sofort am Fenster', async () => {
    await tut(() => openSettings(true, 'aussehen'))
    await tut(() => $('[data-tab="light"]').click())
    expect(document.documentElement.dataset.theme).toBe('light')
    expect((await getApi().settings.get()).ui.theme).toBe('light')
  })
})
