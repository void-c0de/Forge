// Welle 81: Forge benennt nichts um. Denkstufen kommen aus der Modell-Liste des Servers, sonst aus der Chat-Vorlage, und gehen woertlich ans Modell.
// Echte Vorlagen (Qwen 3.8, Qwen 4, NemoChonk, Muse), Nachstellung ueber mehrere Auftraege gegen kv-sim.ts. Nur erfundene Daten.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModelConfig, Session, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), start: async () => ({ ok: true }) }, broadcast: () => undefined }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { effortCapsOf, effortChoiceOf, effortMenu, isEffortChoice, mitStufenWahl, resolveEffort, STUFEN_OFFEN, vornGilt } from '../src/core/effort'
import { leseDenkstufen } from '../src/core/llm/modell-liste'
import { aufwandAngebot, denkbild, kurzzeichen, modellVorn, profilLesbar, stufeFuer, type Denkbild, type ListenStufen, type ModellProfil } from '../src/core/llm/modell-profil'
import { profilAusVorlage } from '../src/core/llm/vorlage'
import { denkbildOf, modellNameOf, resetEngineRegistry, setEngineInfo, setModellListe, setModellProfil } from '../src/core/llm/engine'
import { chatCompletion, requestEffort, templateKey } from '../src/core/llm/openai-client'
import { modelLoadReason } from '../src/core/llm/wait-watch'
import { adaptiveThinkingBudget } from '../src/core/llm/thinking-budget'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { modelFallbackText } from '../src/core/model-fallback'
import { SettingsSchema } from '../src/core/types'
import { rememberedProfil, rememberProfil } from '../src/main/engine-info'
import { lerneProfil, profilBereit, vornFestlegen } from '../src/main/modell-profile'
import { getModelsInfo, resetModelsCache, resolveModelId } from '../src/main/models'
import { applyChatEffort, effortCapsFor, engineReport, isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession, getSession, saveSession, setSessionMeta } from '../src/main/sessions'
import { startMockServer, type MockServer } from './mock-server'
import { measure, startKvSim, thought, type KvSim, type SimTurn } from './kv-sim'

const vorlage = (name: string): string => readFileSync(join(import.meta.dirname, 'vorlagen', `${name}.jinja`), 'utf8')
const profil = async (name: string): Promise<ModellProfil> => (await profilAusVorlage(vorlage(name)))!
const eintrag = (metadata: unknown, mehr: object = {}): object => ({ id: 'erfunden', meta: { llamaswap: metadata }, ...mehr })
const NEMO = { denkstufen: ['none', 'low', 'high', 'max'], denkstufe_vorgabe: 'high', denkstufe_aus: 'none' }
/** Menue als Woerter; die geltende Stufe dahinter. */
const zeig = (d: Denkbild, wahl = 'medium', nullIstAus = false): [string[], string] => {
  const m = effortMenu('default', aufwandAngebot(d, nullIstAus), wahl)
  return [m.options.map((o) => o.label), m.label]
}

describe('Modell-Liste lesen', () => {
  it('vollständig, teilweise, leer, fehlend', () => {
    expect(leseDenkstufen(eintrag(NEMO))).toEqual({ stufen: ['none', 'low', 'high', 'max'], vorgabe: 'high', aus: 'none' })
    expect(leseDenkstufen(eintrag({ denkstufen: ['low', 'ultra'] }))).toEqual({ stufen: ['low', 'ultra'] })
    expect(leseDenkstufen(eintrag({ denkstufe_vorgabe: 'high' }))).toEqual({ vorgabe: 'high' })
    expect(leseDenkstufen(eintrag({ denkstufen: [] }))).toEqual({ stufen: [] })
    for (const x of [eintrag({}), eintrag({ max_output_tokens: 5 }), eintrag(null), { id: 'x' }, { id: 'x', meta: { n_ctx: 5 } }, null, undefined, 'x', 7, []]) expect(leseDenkstufen(x)).toBeUndefined()
  })
  it('Unsinn wird übergangen, nie ein Fehler', () => {
    expect(leseDenkstufen(eintrag({ denkstufen: ['low', 3, null, '', 'zu lang'.repeat(9), 'mit leer', '<b>', 'x'.repeat(25), 'low', { a: 1 }, 'x'.repeat(24)] }))).toEqual({ stufen: ['low', 'x'.repeat(24)] })
    expect(leseDenkstufen(eintrag({ denkstufen: [1, 2], denkstufe_vorgabe: { a: 1 }, denkstufe_aus: 5 }))).toBeUndefined()
    expect(leseDenkstufen(eintrag({ denkstufen: 'low, high' }))).toBeUndefined()
    expect(leseDenkstufen(eintrag({ denkstufen: ['low', 'high'], denkstufe_vorgabe: 'max', denkstufe_aus: 'none' }))).toEqual({ stufen: ['low', 'high'] }) // steht nicht in der Liste
    expect(leseDenkstufen(eintrag({ denkstufen: Array.from({ length: 30 }, (_, i) => `s${i}`) }))!.stufen).toHaveLength(12)
  })
  it('ohne „denkstufen“ gilt llama-swaps eigene Angabe reasoning.efforts', () => {
    expect(leseDenkstufen(eintrag({ reasoning: { efforts: ['low', 'high'] } }))).toEqual({ stufen: ['low', 'high'] })
    expect(leseDenkstufen(eintrag({ ...NEMO, reasoning: { efforts: ['low'] } }))!.stufen).toEqual(NEMO.denkstufen)
    expect(leseDenkstufen(eintrag({ reasoning: { efforts: [] } }))).toBeUndefined()
    expect(leseDenkstufen(eintrag({ reasoning: 'ja' }))).toBeUndefined()
  })
})

describe('Was gilt: Liste vor Vorlage', () => {
  it('die vier echten Vorlagen ohne Liste: wörtlich, mit ihrer Vorgabe', async () => {
    expect(zeig(denkbild(await profil('qwen38'))!)).toEqual([['Aus', 'low', 'medium', 'xhigh'], 'medium'])
    expect(zeig(denkbild(await profil('qwen4'))!)).toEqual([['off', 'low', 'high', 'xhigh'], 'high'])
    expect(zeig(denkbild(await profil('muse'))!)).toEqual([['low', 'medium', 'high', 'xhigh'], 'medium'])
    // NemoChonks Vorlage nennt nur ihre Vorgabe; mehr behauptet Forge ohne Liste nicht
    const nemo = denkbild(await profil('nemochonk'))!
    expect(zeig(nemo)).toEqual([['high'], 'high'])
    expect(effortMenu('default', aufwandAngebot(nemo, false), 'medium').text).toBe(STUFEN_OFFEN)
  })
  it('die vier echten Vorlagen mit Liste: Reihenfolge und Wörter der Liste, die geltende Stufe ist gewählt', async () => {
    const mit = async (name: string, liste: object, wahl?: string): Promise<[string[], string]> => zeig(denkbild(await profil(name), leseDenkstufen(eintrag(liste)))!, wahl)
    expect(await mit('nemochonk', NEMO)).toEqual([['none', 'low', 'high', 'max'], 'high'])
    expect(await mit('nemochonk', NEMO, 'xhigh')).toEqual([['none', 'low', 'high', 'max'], 'max'])
    expect(await mit('muse', { denkstufen: ['low', 'medium', 'high', 'xhigh'], denkstufe_vorgabe: 'xhigh' }, 'max')).toEqual([['low', 'medium', 'high', 'xhigh'], 'xhigh'])
    expect(await mit('qwen4', { denkstufen: ['xhigh', 'high', 'low', 'off'], denkstufe_vorgabe: 'high', denkstufe_aus: 'off' })).toEqual([['xhigh', 'high', 'low', 'off'], 'high'])
    // „denkstufe_aus“ fehlt: das Abschalten bleibt das der Vorlage (reiner Schalter: Aus)
    expect(await mit('qwen38', { denkstufen: ['low', 'medium', 'xhigh'] })).toEqual([['Aus', 'low', 'medium', 'xhigh'], 'medium'])
    // Liste nennt nur die Vorgabe: die Stufen kommen aus der Vorlage
    const muse = denkbild(await profil('muse'), { vorgabe: 'low' })!
    expect(muse).toMatchObject({ stufen: ['low', 'medium', 'high', 'xhigh'], vorgabe: 'low', vorgabeSenden: true, ohne: 'xhigh' })
    // leere Liste: keine Stufen
    expect(zeig(denkbild(await profil('muse'), { stufen: [] })!)).toEqual([[], ''])
  })
  it('mehr Stufen als Forges vier: jede ist wählbar und geht wörtlich hinaus, auch unbekannte', () => {
    const d = denkbild(undefined, { stufen: ['minimal', 'low', 'high', 'xhigh', 'max', 'ultra'], vorgabe: 'high' })!
    for (const s of d.stufen) {
      expect(stufeFuer(d, s)).toBe(s)
      expect(zeig(d, s)[1]).toBe(s)
      expect(isEffortChoice(s)).toBe(true)
    }
    // Woerter, die auch Eigenschaften jedes Objekts sind, bringen nichts durcheinander
    const komisch = denkbild(undefined, { stufen: ['constructor', 'toString'], vorgabe: 'toString' })!
    expect(zeig(komisch)).toEqual([['constructor', 'toString'], 'toString'])
    expect(effortMenu('default', aufwandAngebot(d, false), 'constructor').label).toBe('high')
  })
  it('nächstliegende Stufe beim Modellwechsel; unbekanntes Wort: Vorgabe', () => {
    const muse = { stufen: ['low', 'medium', 'high', 'xhigh'] }, nemo = { stufen: ['low', 'high', 'max'] }
    expect(['max', 'minimal', 'ultra', 'medium'].map((s) => stufeFuer(muse, s))).toEqual(['xhigh', 'low', '', 'medium'])
    expect(['xhigh', 'minimal', 'ultra', 'medium'].map((s) => stufeFuer(nemo, s))).toEqual(['max', 'low', '', ''])
    expect(stufeFuer({ stufen: ['ultra', 'sparsam'], vorgabe: 'ultra', vorgabeSenden: true }, 'high')).toBe('ultra')
  })
  it('Vorgabe der Liste ist die der Vorlage: nichts schicken; ist sie es nicht, wird sie mitgeschickt', async () => {
    const p = await profil('nemochonk')
    expect(modellVorn(denkbild(p, { stufen: ['low', 'high', 'max'], vorgabe: 'high' }), 'medium', false)).toEqual({ stufe: '' })
    expect(modellVorn(denkbild(p, { stufen: ['low', 'high', 'max'], vorgabe: 'max' }), 'medium', false)).toEqual({ stufe: 'max' })
    expect(modellVorn(denkbild(p, leseDenkstufen(eintrag({ ...NEMO, denkstufe_vorgabe: 'none' }))), 'medium', false)).toEqual({ stufe: 'none' })
    expect(zeig(denkbild(p, leseDenkstufen(eintrag({ ...NEMO, denkstufe_vorgabe: 'none' })))!)[1]).toBe('none')
  })
})

describe('Abschalten auf Strata', () => {
  it('„none“ nur, wo Strata den Stufen-Block wirklich weglässt (NemoChonk); bei Muse hieße es dort „low“, also nicht', async () => {
    const nemo = await profil('nemochonk'), muse = await profil('muse')
    expect(denkbild(nemo, undefined, true)).toMatchObject({ aus: 'none', ausWort: true })
    expect(denkbild(nemo, undefined, false)!.aus).toBeUndefined()
    expect(denkbild(nemo, { stufen: ['low', 'high', 'max'] }, true)!.aus).toBe('none')
    expect(denkbild(muse, undefined, true)!.aus).toBeUndefined()
    // Qwen hat seinen eigenen Weg, die Vorlage kennt das Abschalten schon
    expect(denkbild(await profil('qwen38'), undefined, true)!.aus).toBeUndefined()
    expect(denkbild(await profil('qwen4'), undefined, true)!.aus).toBe('off')
    // die Liste sagt etwas anderes: das gilt
    expect(denkbild(nemo, { stufen: ['aus-damit', 'low'], aus: 'aus-damit' }, true)).toMatchObject({ aus: 'aus-damit', ausWort: true, stufen: ['low'] })
    expect(modellVorn(denkbild(nemo, undefined, true), 'max', true)).toEqual({ stufe: 'none' })
  })
  it('kennt die Vorlage das Wort der Liste nicht, hat aber einen Schalter, dann über den', () => {
    const p = { denkt: true, stufen: [], schalter: [''], schalterHinten: [''] } as unknown as ModellProfil
    const d = denkbild(p, { stufen: ['none', 'an'], aus: 'none' })! // was ohne Angabe gilt, sagt hier niemand: ein eigener Punkt „Vorgabe“
    expect([d.ausWort, modellVorn(d, 'an', true)]).toEqual([undefined, { stufe: '' }]) // enable_thinking=false je Anfrage, der Anfang bleibt
    expect(zeig(d, 'off')).toEqual([['Vorgabe', 'none', 'an'], 'none'])
  })
})

describe('Was gesendet wird', () => {
  let srv: MockServer
  const cfg = (model: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: srv.url, apiKey: 'local', model, contextWindow: 0, maxTokens: 400, thinking: 'adaptive', ...over })
  const sende = async (model: ModelConfig, o: { noThinking?: boolean; reasoningBudget?: number } = {}): Promise<Record<string, unknown>> => {
    srv.push({ content: 'ok' })
    await chatCompletion({ model, messages: [{ role: 'user', content: 'x', createdAt: 1 }], ...o })
    return srv.requests.at(-1)!.body
  }
  beforeAll(async () => { srv = await startMockServer() })
  afterAll(async () => { await srv.close() })
  beforeEach(() => { resetEngineRegistry(); resetKvRegistry() })

  it('Vorlage noch unbekannt, Liste da: die Stufe geht wörtlich hinaus; Abschalten heißt genau das Wort der Liste', async () => {
    const m = cfg('neues-modell')
    setModellListe(srv.url, [{ id: m.model, denken: { stufen: ['nix', 'low', 'ultra'], vorgabe: 'low', aus: 'nix' } }])
    expect(await sende({ ...m, reasoningEffort: 'ultra' })).toMatchObject({ reasoning_effort: 'ultra', chat_template_kwargs: { reasoning_effort: 'ultra' } })
    const aus = await sende({ ...m, thinking: 'off', reasoningBudget: 900 }, { noThinking: true, reasoningBudget: 0 })
    expect(aus).toMatchObject({ reasoning_effort: 'nix', max_tokens: 400 })
    expect(aus).not.toHaveProperty('reasoning_budget_tokens')
    // ohne Eintrag wie bisher: nichts Eigenes
    setModellListe(srv.url, [])
    const ohne = await sende({ ...m, reasoningEffort: 'ultra' })
    for (const f of ['reasoning_effort', 'chat_template_kwargs']) expect(ohne).not.toHaveProperty(f)
  })
  it('NemoChonk auf Strata: „none“ für den ganzen Chat, in jeder Anfrage gleich, ohne Schalter und ohne Denk-Budget', async () => {
    const m = cfg('nemochonk-nano-95b-a7b', { thinking: 'off' })
    setModellProfil(m, await profil('nemochonk'))
    setEngineInfo(srv.url, { cmdKnown: true, strata: true, modell: m.model, at: 1 })
    for (const o of [{}, { noThinking: true }, { noThinking: true, reasoningBudget: 0 }]) {
      const b = await sende(m, o)
      expect(b).toMatchObject({ reasoning_effort: 'none', chat_template_kwargs: { reasoning_effort: 'none' }, max_tokens: 400 })
      expect(b).not.toHaveProperty('reasoning_budget_tokens')
    }
    // nur fuer einen Auftrag aus: der Anfang bleibt, wie er ist
    expect(await sende({ ...m, effortOnce: 'off' })).not.toHaveProperty('reasoning_effort')
  })
  it('Qwen: Byte für Byte wie bisher, auch mit Liste; ein fremdes Wort wird zur nächstliegenden Stufe', async () => {
    const q38 = cfg('Qwen3.8-27B-lokal'), q4 = cfg('Qwen4-35B-A3B')
    const alle = (): string[] => ['low', 'medium', 'high', 'xhigh'].flatMap((e) => [q38, q4].flatMap((q) => [{}, { thinking: 'off' as const }].map((x) => JSON.stringify([requestEffort({ ...q, reasoningEffort: e, ...x }), requestEffort({ ...q, reasoningEffort: e, ...x }, true), templateKey({ ...q, reasoningEffort: e, ...x })]))))
    const vorher = alle()
    expect(vorher[0]).toBe('[{"top":"low","kwargs":{"reasoning_effort":"low"},"key":"reasoning_effort=low"},{"top":"low","kwargs":{"reasoning_effort":"low","enable_thinking":false},"key":"reasoning_effort=low"},"reasoning_effort=low"]')
    setModellListe(srv.url, [{ id: q38.model, denken: { stufen: ['none', 'low', 'medium', 'xhigh'], vorgabe: 'xhigh', aus: 'none' } }, { id: q4.model, denken: { stufen: ['off', 'low', 'high', 'xhigh', 'ultra'], vorgabe: 'high', aus: 'off' } }])
    setModellProfil(q38, await profil('qwen38'))
    setModellProfil(q4, await profil('qwen4'))
    expect(alle()).toEqual(vorher)
    // Chat kam von einem anderen Modell („max“, „minimal“): naechstliegende bekannte Stufe; steht das Wort in der Liste, geht es woertlich
    const top = (q: ModelConfig, e: string): string | undefined => requestEffort({ ...q, reasoningEffort: e }).top
    expect(['max', 'minimal', 'ultra', 'quatsch'].map((e) => top(q38, e))).toEqual(['xhigh', 'low', 'medium', 'medium'])
    expect(['max', 'minimal', 'ultra', 'quatsch'].map((e) => top(q4, e))).toEqual(['xhigh', 'low', 'ultra', 'high'])
  })
  it('die Bremse beim Suchen gilt nicht für die höchsten Stufen, egal wie sie heißen', () => {
    const b = (reasoningEffort: string): number | undefined => adaptiveThinkingBudget({ enabled: true, round: 1, hasEdited: false, verifyRedStreak: 0, reasoningEffort })
    expect(['low', 'medium', 'high'].map(b)).toEqual([1024, 4096, 4096]) // Welle 93: „low“ ist wirklich kürzer
    expect([b('xhigh'), b('max'), b('ultra')]).toEqual([undefined, undefined, undefined])
  })
})

describe('Modell-Liste vom Server (GET /v1/models)', () => {
  let srv: http.Server, url = '', daten: object[] = []
  beforeAll(async () => {
    srv = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(q.url === '/v1/models' ? { data: daten } : { running: [] })) })
    await new Promise<void>((x) => srv.listen(0, '127.0.0.1', () => x()))
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  })
  afterAll(() => { srv.close() })
  beforeEach(() => { resetEngineRegistry(); resetModelsCache(); h.dir = mkdtempSync(join(tmpdir(), 'forge-w81-l-')); h.settings.model.baseUrl = url })
  const deps = (model = 'nemo'): Parameters<typeof getModelsInfo>[0] => ({ model: { baseUrl: url, apiKey: 'x', model, contextWindow: 0, maxTokens: 1 }, configPath: '/gibt/es/nicht.yaml' })
  const woerter = (id: string): string[] => effortMenu('default', effortCapsFor(id).angebot, 'medium', false).options.map((o) => o.label)

  it('Modell nicht geladen und nie benutzt: die Stufen stehen trotzdem da; eine geänderte Liste gilt nach dem Neulesen', async () => {
    daten = [eintrag(NEMO, { id: 'nemo', name: 'NemoChonk Nano (95B)' }), { id: 'ohne' }, eintrag({ denkstufen: 7 }, { id: 'kaputt' })]
    const info = await getModelsInfo(deps(), true)
    expect(info.models[0]).toEqual({ id: 'nemo', name: 'NemoChonk Nano (95B)', loaded: false, denken: { stufen: NEMO.denkstufen, vorgabe: 'high', aus: 'none' } })
    expect(woerter('nemo')).toEqual(['none', 'low', 'high', 'max'])
    expect([effortCapsFor('ohne').angebot, effortCapsFor('kaputt').angebot]).toEqual([null, null])
    daten = [eintrag({ denkstufen: ['low', 'ultra'] }, { id: 'nemo' })]
    await getModelsInfo(deps()) // 30 s Zwischenspeicher
    expect(woerter('nemo')).toEqual(['none', 'low', 'high', 'max'])
    await getModelsInfo(deps(), true) // so fragt das Menue beim Oeffnen
    expect(woerter('nemo')).toEqual(['Vorgabe', 'low', 'ultra'])
    daten = [{ id: 'nemo' }]
    await getModelsInfo(deps(), true)
    expect(effortCapsFor('nemo').angebot).toBeNull()
  })
  it('Zweitname (aliases) aus der llama-swap-Konfiguration: dieselben Stufen, derselbe Name', async () => {
    daten = [eintrag(NEMO, { id: 'nemo', name: 'NemoChonk Nano (95B)' })]
    writeFileSync(join(h.dir, 'swap.yaml'), 'models:\n  "nemo":\n    aliases: ["kurz"]\n')
    const d = { ...deps('kurz'), configPath: join(h.dir, 'swap.yaml') }
    expect((await getModelsInfo(d, true)).fallback).toBeUndefined()
    expect(woerter('kurz')).toEqual(['none', 'low', 'high', 'max'])
    expect(modellNameOf({ baseUrl: url, model: 'kurz' })).toBe('NemoChonk Nano (95B)')
    await getModelsInfo(d) // auch aus dem Zwischenspeicher
    expect(woerter('kurz')).toEqual(['none', 'low', 'high', 'max'])
  })
  it('Ersatz-Modell: die Meldung nennt den Namen vom Server', async () => {
    daten = [eintrag(NEMO, { id: 'nemo', name: 'NemoChonk Nano (95B)' })]
    expect(await resolveModelId(deps('weg'))).toEqual({ id: 'nemo', fallbackFrom: 'weg', name: 'NemoChonk Nano (95B)' })
    expect(modelFallbackText('weg', 'nemo', 'NemoChonk Nano (95B)')).toContain('Forge nutzt „NemoChonk Nano (95B)“')
    expect(modelFallbackText('weg', 'nemo')).toContain('Forge nutzt „nemo“')
    // auch beim Wechsel, während ein anderes Modell noch geladen ist
    expect([modellNameOf({ baseUrl: url, model: 'nemo' }), modellNameOf({ baseUrl: url, model: 'fremd' })]).toEqual(['NemoChonk Nano (95B)', 'fremd'])
    expect(modelLoadReason([{ model: 'nemo', state: 'ready' }], 'anderes', undefined, (id) => modellNameOf({ baseUrl: url, model: id }))).toBe('Wechsel von NemoChonk Nano (95B)')
  })
})

describe('Laufende Chats behalten, was vorne steht', () => {
  const m = (over: Partial<ModelConfig> = {}): Settings['model'] => ({ baseUrl: 'http://127.0.0.1:1', apiKey: 'x', model: 'nemo', contextWindow: 0, maxTokens: 100, thinking: 'adaptive', reasoningEffort: 'medium', ...over }) as Settings['model']
  const verlauf = [{ role: 'user' as const, content: 'a', createdAt: 1 }, { role: 'assistant' as const, content: 'b', createdAt: 2 }]
  const liste = (denken?: ListenStufen): void => setModellListe(m().baseUrl, [{ id: 'nemo', ...(denken ? { denken } : {}) }])
  const NEMO_L = leseDenkstufen(eintrag(NEMO))!
  /** So hat Forge NemoChonk bis Welle 80 gelesen (Stufen aus einer festen Tabelle). */
  const altesProfil = async (): Promise<ModellProfil> => { const { reicht: _r, ohneStufe: _o, ...p } = await profil('nemochonk'); return { ...p, v: 1, stufen: ['low', 'high', 'max'] } }
  type Chat = Pick<Session, 'messages' | 'effortPick' | 'modellVorn'>
  /** Ein Auftrag: legt den Anfang fest wie runs.ts und merkt ihn. */
  const auftrag = (s: Chat, over: Partial<ModelConfig> = {}): string => {
    const aus = s.effortPick === 'off'
    const mod = m({ ...(s.effortPick && !aus ? { reasoningEffort: s.effortPick } : {}), ...(aus ? { thinking: 'off' as const } : {}), ...over })
    const neu = vornFestlegen(s, mod)
    if (neu) s.modellVorn = neu
    return mod.vorn!.aus ? 'schalter aus' : mod.vorn!.stufe
  }
  const gilt = (s: Chat, wahl = s.effortPick ?? 'medium'): string => {
    const caps = effortCapsFor('nemo')
    return effortMenu('default', caps.angebot, wahl, undefined, vornGilt(s, 'nemo', caps.early)).label
  }
  beforeEach(() => { resetEngineRegistry(); h.dir = mkdtempSync(join(tmpdir(), 'forge-w81-c-')); h.settings.model.baseUrl = m().baseUrl; h.settings.model.reasoningEffort = 'medium' })

  it('alter gespeicherter Chat mit „xhigh“ bei NemoChonk: vorne bleibt „max“, das Menü zeigt „max“ - auch wenn die Liste es später streicht', async () => {
    const s: Chat = { messages: verlauf, effortPick: 'xhigh', modellVorn: { modell: 'nemo', stufe: 'max' } }
    setModellProfil(m(), await altesProfil())
    expect(auftrag(s)).toBe('max')
    liste(NEMO_L)
    expect([auftrag(s), gilt(s)]).toEqual(['max', 'max'])
    expect(s.modellVorn).toEqual({ modell: 'nemo', stufe: 'max', wahl: 'fest' })
    liste({ stufen: ['low', 'high'], vorgabe: 'high' })
    expect([auftrag(s), gilt(s)]).toEqual(['max', 'max']) // keiner der Punkte, aber das, was wirklich gilt
    liste({ stufen: [] })
    expect(auftrag(s)).toBe('max')
    // derselbe Chat, nie wieder geoeffnet seit dem Update, und die Liste kennt „max“ nicht: auch dann
    const alt: Chat = { messages: verlauf, effortPick: 'xhigh', modellVorn: { modell: 'nemo', stufe: 'max' } }
    liste({ stufen: ['low', 'high'], vorgabe: 'high' })
    expect(auftrag(alt)).toBe('max')
    // ein neuer Chat nimmt die Liste von heute
    expect(auftrag({ messages: [], effortPick: 'xhigh' })).toBe('high')
  })
  it('ohne Wahl: Einstellung und Vorgabe der Liste ändern einen laufenden Chat nicht, und das Menü sagt, was wirklich gilt', async () => {
    setModellProfil(m(), await profil('nemochonk'))
    liste(NEMO_L)
    const s: Chat = { messages: verlauf, modellVorn: { modell: 'nemo', stufe: '' } }
    expect([auftrag(s, { reasoningEffort: 'max' }), gilt(s, 'max')]).toEqual(['', 'high'])
    liste({ ...NEMO_L, vorgabe: 'max' })
    expect([auftrag(s), gilt(s)]).toEqual(['', 'high']) // nichts geschickt: die Vorlage nimmt high
    expect(auftrag({ messages: [] })).toBe('max')
  })
  it('Wahl im Menü mitten im Chat gilt einmal, danach steht sie fest; „none“ genauso', async () => {
    setModellProfil(m(), await profil('nemochonk'))
    setEngineInfo('http://127.0.0.1:1', { cmdKnown: true, strata: true, modell: 'nemo', at: 1 })
    let s: Chat = { messages: verlauf, modellVorn: { modell: 'nemo', stufe: '' } }
    // „Aus“ war schon vor Welle 81 gespeichert, konnte aber nichts bewirken: dadurch wird nichts neu gelesen
    s.effortPick = 'off'
    expect([auftrag(s), gilt(s)]).toEqual(['', 'high'])
    s = mitStufenWahl(s, 'off')
    expect(gilt(s)).toBe('none')
    expect([auftrag(s), auftrag(s), gilt(s)]).toEqual(['none', 'none', 'none'])
    liste(NEMO_L)
    s = mitStufenWahl(s, 'max')
    expect([gilt(s), auftrag(s), gilt(s)]).toEqual(['max', 'max', 'max'])
  })
  it('Wahl, bevor Forge das Modell kennt: sie gilt, sobald es bekannt ist (wie bisher)', async () => {
    let s: Chat = { messages: verlauf, modellVorn: { modell: 'nemo', stufe: '' } }
    s = mitStufenWahl(s, 'low')
    expect([auftrag(s), s.modellVorn!.wahl]).toEqual(['', 'offen'])
    liste(NEMO_L)
    expect([auftrag(s), s.modellVorn!.wahl]).toEqual(['low', 'fest'])
  })
  it('Modellwechsel mitten im Chat: nächstliegende bekannte Stufe, genau die steht im Menü; Qwen bekommt sein eigenes Wort', async () => {
    setModellListe(m().baseUrl, [{ id: 'nemo', denken: NEMO_L }, { id: 'muse', denken: { stufen: ['low', 'medium', 'high', 'xhigh'], vorgabe: 'xhigh' } }])
    const s: Chat = { messages: verlauf, effortPick: 'max' }
    expect(auftrag(s)).toBe('max')
    expect(auftrag(s, { model: 'muse' })).toBe('xhigh')
    const muse = effortCapsFor('muse')
    expect(effortMenu('default', muse.angebot, 'max', undefined, vornGilt(s, 'muse', muse.early)).label).toBe('xhigh')
    const q = effortCapsFor('Qwen3.8-27B-lokal')
    expect(effortMenu(q.family, q.angebot, 'max').label).toBe('xhigh')
    expect(vornFestlegen(s, m({ model: 'Qwen3.8-27B-lokal', reasoningEffort: 'max' }))).toBeUndefined()
    expect(requestEffort(m({ model: 'Qwen3.8-27B-lokal', reasoningEffort: 'max' })).top).toBe('xhigh')
  })
  it('gemerktes Profil von früher: gilt weiter, wird beim nächsten Lesen ergänzt und verliert seine Stufen nicht', async () => {
    const alt = await altesProfil()
    expect(profilLesbar(JSON.parse(JSON.stringify(alt)))).toMatchObject({ v: 1, stufen: ['low', 'high', 'max'] })
    rememberProfil(h.dir, 'nemo', alt)
    lerneProfil(h.dir, m(), { cmdKnown: true, strata: true, modell: 'nemo', vorlage: vorlage('nemochonk'), at: 1 })
    await profilBereit(m())
    expect(rememberedProfil(h.dir, 'nemo')).toMatchObject({ v: 2, stufen: ['low', 'high', 'max'], reicht: true, ohneStufe: true, strata: true })
    expect(denkbildOf(m())).toMatchObject({ stufen: ['low', 'high', 'max'], vorgabe: 'high', aus: 'none' })
    // laesst sich dieselbe Vorlage diesmal nicht lesen, bleibt das Profil, wie es war
    const kaputt = '{% for m in messages %}{{ m.content }'
    rememberProfil(h.dir, 'krumm', { ...alt, vorlage: kurzzeichen(kaputt) })
    lerneProfil(h.dir, m({ model: 'krumm' }), { cmdKnown: true, modell: 'krumm', vorlage: kaputt, at: 1 })
    await profilBereit(m({ model: 'krumm' }))
    expect(rememberedProfil(h.dir, 'krumm')).toMatchObject({ v: 1, stufen: ['low', 'high', 'max'] })
    // eine andere Vorlage unter demselben Namen: die alten Stufen gelten nicht mehr
    lerneProfil(h.dir, m(), { cmdKnown: true, strata: true, modell: 'nemo', vorlage: `${vorlage('nemochonk')} `, at: 1 })
    await profilBereit(m())
    expect(rememberedProfil(h.dir, 'nemo')!.stufen).toEqual([])
  })
})

describe('Gegenprobe: Menü und Anfrage sagen dasselbe', () => {
  const url = 'http://127.0.0.1:1'
  const chatMit = (mehr: Partial<Session> = {}): Session => ({ messages: [{ role: 'user', content: 'a', createdAt: 1 }, { role: 'assistant', content: 'b', createdAt: 2 }], ...mehr }) as Session
  /** Menue und Anfrage eines Chats bei dieser Einstellung, beides auf dem Weg der App bzw. eines Auftrags. */
  const beides = (id: string, s: Session, einst: string, denken: 'adaptive' | 'off' = 'adaptive'): { menue: string; punkte: string[]; draht: ReturnType<typeof requestEffort>; model: Settings['model'] } => {
    const model = { ...h.settings.model, baseUrl: url, model: id, reasoningEffort: einst, thinking: denken }
    const caps = effortCapsFor(id)
    const r = resolveEffort({ pick: s.effortPick, pinned: s.effort, hasMessages: s.messages.length > 0, locked: caps.early === true, setting: model })
    const menu = effortMenu(caps.family, caps.angebot, effortChoiceOf(r), true, vornGilt(s, id, caps.early), r.effort)
    Object.assign(model, { reasoningEffort: r.effort, thinking: r.thinking })
    const neu = vornFestlegen(s, model)
    if (neu) s.modellVorn = neu
    return { menue: menu.label, punkte: menu.options.map((o) => o.label), draht: requestEffort(model), model }
  }
  beforeEach(() => { resetEngineRegistry(); h.dir = mkdtempSync(join(tmpdir(), 'forge-w81-g-')); h.settings.model.baseUrl = url })

  it('jede Einstellung und jede Wahl, neuer und laufender Chat, mit und ohne Liste, auf Strata und llama-server', async () => {
    const LISTEN: Record<string, ListenStufen[]> = {
      nemochonk: [leseDenkstufen(eintrag(NEMO))!, { stufen: ['ultra'] }, { vorgabe: 'low' }], muse: [{ stufen: ['low', 'medium', 'high', 'xhigh'], vorgabe: 'xhigh' }, { stufen: ['low', 'xhigh'] }],
      qwen38: [{ stufen: ['low', 'medium', 'xhigh'], vorgabe: 'xhigh' }, { stufen: ['low', 'xhigh'], vorgabe: 'xhigh' }], qwen4: [{ stufen: ['off', 'low', 'high', 'xhigh'], vorgabe: 'high', aus: 'off' }, { stufen: ['low', 'xhigh'] }]
    }
    const falsch: string[] = []
    for (const [v, listen] of Object.entries(LISTEN)) for (const strata of [true, false]) for (const l of [undefined, ...listen]) {
      const id = v.replace('qwen38', 'Qwen3.8-27B')
      resetEngineRegistry()
      setEngineInfo(url, { cmdKnown: true, modell: id, at: 1, ...(strata ? { strata: true } : { llama: true }) })
      setModellProfil({ baseUrl: url, model: id }, await profil(v))
      setModellListe(url, [{ id, ...(l ? { denken: l } : {}) }])
      const d = denkbildOf({ baseUrl: url, model: id })!
      for (const einst of ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']) for (const denken of ['adaptive', 'off'] as const) for (const effortPick of [undefined, 'off', 'low', 'medium', 'high', 'xhigh', 'max', 'mega']) {
        const s = chatMit({ messages: [], ...(effortPick ? { effortPick } : {}) })
        for (const wann of ['neu', 'laufend']) {
          const { menue, draht, model } = beides(id, s, einst, denken)
          const aus = model.thinking === 'off' && (/^qwen/i.test(id) || !strata) || (!!d.aus && draht.top === d.aus)
          const gilt = aus ? d.aus ?? 'Aus' : draht.top ?? d.ohne
          if (menue !== gilt) falsch.push(`${id} ${strata ? 'Strata' : 'llama'} ${JSON.stringify(l)} Einstellung ${einst}/${denken}, Wahl ${effortPick}, ${wann}: Menü ${menue}, es gilt ${gilt}`)
          s.messages = chatMit().messages
        }
      }
    }
    expect(falsch.slice(0, 5)).toEqual([])
  })
  it('Modell ohne Abschalten (Muse auf Strata) und „nie nachdenken“: das Menü zeigt die Stufe dahinter, nicht „medium“', async () => {
    setEngineInfo(url, { cmdKnown: true, strata: true, modell: 'muse', at: 1 })
    setModellProfil({ baseUrl: url, model: 'muse' }, await profil('muse'))
    expect(beides('muse', chatMit({ messages: [] }), 'xhigh', 'off')).toMatchObject({ menue: 'xhigh', draht: { top: 'xhigh' } })
    expect(beides('muse', chatMit({ messages: [], effortPick: 'off' }), 'low')).toMatchObject({ menue: 'low', draht: { top: 'low' } })
    // ein Wort, das dieses Modell nicht kennt: es gilt seine Vorgabe, obwohl es „medium“ hat
    const x = beides('muse', chatMit({ messages: [], effortPick: 'mega' }), 'medium')
    expect([x.menue, x.draht.top]).toEqual(['xhigh', undefined])
  })
  it('Stufen nur aus der Liste, die Vorlage liest gar keine: ein laufender Chat bekommt sie erst, wenn man sie wählt', () => {
    setModellProfil({ baseUrl: url, model: 'nur-schalter' }, { v: 2, vorlage: 'x', denkt: true, stufen: [], abgelehnt: [], stufeVorne: false, schalter: [''], schalterHinten: [''], anhaengen: true, anhaengenDenktext: true, zeigtDenktext: true })
    const s = chatMit({ modellVorn: { modell: 'nur-schalter', stufe: '' } })
    expect(beides('nur-schalter', s, 'low').draht.top).toBeUndefined()
    setModellListe(url, [{ id: 'nur-schalter', denken: { stufen: ['low', 'high'], vorgabe: 'high' } }])
    expect(beides('nur-schalter', s, 'low')).toMatchObject({ menue: 'high', draht: { kwargs: null } })
    expect(beides('nur-schalter', mitStufenWahl(s, 'low'), 'low')).toMatchObject({ menue: 'low', draht: { top: 'low' } })
  })
  it('das Wort zum Abschalten heißt in der Liste erst später so: eine alte Wahl schaltet trotzdem ab; steht vorne noch das Wort der Vorlage, gilt es als aus', async () => {
    setModellListe(url, [{ id: 'm', denken: { stufen: ['pause', 'low'], vorgabe: 'low', aus: 'pause' } }])
    expect(beides('m', chatMit({ messages: [], effortPick: 'pause' }), 'medium')).toMatchObject({ menue: 'pause', draht: { top: 'pause' } })
    setModellProfil({ baseUrl: url, model: 'm' }, { ...(await profil('muse')), aus: 'no_think' })
    const m = { ...h.settings.model, baseUrl: url, model: 'm', thinking: 'off' as const, vorn: { stufe: 'no_think' } }
    const srv = await startMockServer()
    try {
      setModellProfil({ baseUrl: srv.url, model: 'm' }, { ...(await profil('muse')), aus: 'no_think' })
      setModellListe(srv.url, [{ id: 'm', denken: { stufen: ['pause', 'low'], vorgabe: 'low', aus: 'pause' } }])
      srv.push({ content: 'ok' })
      await chatCompletion({ model: { ...m, baseUrl: srv.url }, messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
      expect(srv.requests.at(-1)!.body).not.toHaveProperty('reasoning_budget_tokens')
    } finally { await srv.close() }
  })
})

describe('Ganzer Weg mit NemoChonk auf Strata und Modell-Liste', () => {
  let sim: KvSim
  const dirs: string[] = []
  const ordner = (): string => { const d = mkdtempSync(join(tmpdir(), 'forge-w81-')); dirs.push(d); return d }
  const send = async (id: string, text: string, turns: SimTurn[]): Promise<void> => {
    sim.turns = [...turns]
    const r = startRun({ sessionId: id, userInput: text, mode: 'auto', model: sim.model })
    const s = await waitForRun(r.runId, undefined, 15)
    expect(s?.status, `${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe('success')
    while (isRunBusy()) await new Promise((x) => setTimeout(x, 5))
    await new Promise((x) => setTimeout(x, 60))
  }
  const lies: SimTurn = { calls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
  const fertig: SimTurn = { content: '## Fertig\n- erledigt' }
  const anfang = (p: string): string => p.slice(0, p.indexOf('[INST]'))
  beforeAll(async () => {
    h.dir = ordner()
    resetModelsCache()
    sim = await startKvSim({ model: 'nemochonk-nano-95b-a7b', vorlage: vorlage('nemochonk'), liste: NEMO })
  })
  afterAll(async () => { await sim.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
  beforeEach(async () => {
    const { DEFAULT_SETTINGS } = await import('../src/core/types')
    h.dir = dirs[0]!
    h.settings = structuredClone(DEFAULT_SETTINGS)
    h.settings.model.baseUrl = sim.url
    h.settings.model.model = sim.model
    h.settings.server.autoStart = false
    h.settings.web.autoErrorResearch = false
    sim.reqs.length = 0
    resetEngineRegistry()
    resetKvRegistry()
  })

  it('„none“ im Menü: der ganze Chat ohne Nachdenken, in jeder Anfrage gleich, nichts wird doppelt gelesen', async () => {
    const dir = ordner()
    writeFileSync(join(dir, 'a.txt'), 'erfundene Zeile\n'.repeat(400))
    const s = createSession(dir, 'auto', sim.model)
    setSessionMeta(s.id, { effort: 'off' })
    await send(s.id, 'Lies a.txt.', [lies, fertig])
    await send(s.id, 'Noch einmal.', [lies, fertig])
    expect(sim.reqs.length).toBeGreaterThanOrEqual(4)
    for (const r of sim.reqs) {
      expect(r.body).toMatchObject({ reasoning_effort: 'none', chat_template_kwargs: { reasoning_effort: 'none' } })
      expect(JSON.stringify(r.body)).not.toContain('enable_thinking')
      expect(r.body).not.toHaveProperty('reasoning_budget_tokens')
      expect(r.prompt).not.toContain('[MODEL_SETTINGS]')
      expect(r.prompt.endsWith('[THINK][/THINK]')).toBe(true)
    }
    expect(new Set(sim.reqs.map((r) => anfang(r.prompt))).size).toBe(1)
    const rows = measure(sim.reqs)
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows)).toBeLessThan(80) // hoechstens die letzte Antwort
    expect(getSession(s.id).modellVorn).toEqual({ modell: sim.model, stufe: 'none', wahl: 'fest' })
  })
  it('alter Chat mit gespeichertem „xhigh“: gleiche Anfrage, kein Neulesen; danach „low“ gewählt: genau einmal', async () => {
    const dir = ordner()
    writeFileSync(join(dir, 'a.txt'), 'erfundene Zeile\n'.repeat(400))
    const s = createSession(dir, 'auto', sim.model)
    setSessionMeta(s.id, { effort: 'xhigh' })
    await send(s.id, 'Lies a.txt.', [{ ...lies, reasoning: thought('Lesen', 200) }, fertig])
    expect(sim.reqs[0]!.body.reasoning_effort).toBe('max')
    // so lag er vor Welle 81 auf der Platte
    const alt = structuredClone(getSession(s.id))
    delete alt.modellVorn!.wahl
    saveSession(alt)
    await send(s.id, 'Weiter.', [fertig])
    expect(Math.max(...measure(sim.reqs).map((r) => r.reread))).toBeLessThan(50)
    expect(new Set(sim.reqs.map((r) => r.body.reasoning_effort))).toEqual(new Set(['max']))
    setSessionMeta(s.id, { effort: 'low' })
    const n = sim.reqs.length
    await send(s.id, 'Und jetzt kurz.', [lies, fertig])
    const rows = measure(sim.reqs).slice(n)
    expect(rows.map((r) => r.reread > 200), JSON.stringify(rows)).toEqual(rows.map((_, i) => i === 0))
    expect(new Set(sim.reqs.slice(n).map((r) => r.body.reasoning_effort))).toEqual(new Set(['low']))
  })
  it('Doktor und Hinweis im Chat nennen die Wörter des Modells', async () => {
    h.settings.model.reasoningEffort = 'max'
    const r = await engineReport()
    expect(r.model).toContain('Denkstufen laut Modell-Liste: low, high, max (ohne Angabe gilt high), abschalten: none')
    expect(r.model).toContain('gesendete Denkstufe: max (Einstellung „max“)')
    const s = createSession(ordner(), 'auto', sim.model)
    saveSession({ ...getSession(s.id), messages: [{ role: 'user', content: 'a', createdAt: 1 }, { role: 'assistant', content: 'b', createdAt: 2 }], effort: 'xhigh', modellVorn: { modell: sim.model, stufe: 'max' } })
    const note = applyChatEffort(s.id, { ...h.settings.model, reasoningEffort: 'low' })
    expect(note).toContain('Denkstufe bleibt in diesem Chat bei „max“')
    // auch bei „nie nachdenken“ geht es um die Stufe, nicht ums Abschalten
    saveSession({ ...getSession(s.id), modellVorn: undefined })
    expect(applyChatEffort(s.id, { ...h.settings.model, reasoningEffort: 'low', thinking: 'off' })).toContain('Denkstufe bleibt in diesem Chat bei „max“')
  })
})

describe('Gespeicherte Werte', () => {
  it('Einstellungen und Chats von heute gelten weiter, neue Wörter gehen, Unsinn nicht', () => {
    for (const e of ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'x_1.2-b']) expect(SettingsSchema.parse({ model: { reasoningEffort: e } }).model.reasoningEffort).toBe(e)
    expect(SettingsSchema.parse({}).model.reasoningEffort).toBe('medium')
    for (const e of ['off', '', 'mit leer', 'x'.repeat(25), 5]) expect(SettingsSchema.safeParse({ model: { reasoningEffort: e } }).success).toBe(false)
  })
  it('Oberfläche mit älterem PC (ohne Namen): An und Aus bleiben, der Rest steht wörtlich da', () => {
    expect(effortMenu('default', { wahl: ['off', 'medium'], zeigt: {} }, 'medium').options.map((o) => o.label)).toEqual(['Aus', 'An'])
    expect(effortMenu('default', { wahl: ['low', 'high', 'xhigh'], zeigt: { medium: 'high' } }, 'medium').label).toBe('high')
    expect(effortMenu('default', effortCapsOf(null, 'fremd').angebot, 'max').options).toEqual([])
  })
})
