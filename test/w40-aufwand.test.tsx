// Welle 40: Aufwand (Denkstufe) je Chat im Modell-Menue der Titelleiste. Auswahl Lauf > Chat > festgehaltene Stufe > Einstellung,
// ausdrueckliche Wahl ueberstimmt die Festlegung (Welle 27 Punkt 18), Abbildung je Modellfamilie inkl. "high" und "Aus",
// Menue-Markup (ohne jsdom, renderToStaticMarkup). Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatMessage, EffortChoice, ReasoningEffort, Session, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({
  settings: null as unknown as Settings,
  saved: [] as Partial<Session>[],
  sessions: new Map<string, { messages: ChatMessage[]; effort?: ReasoningEffort; effortPick?: EffortChoice }>()
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: () => undefined }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, model: { ...DEFAULT_SETTINGS.model, model: 'Qwen3.8-27B-lokal' } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => '/tmp/forge-w40-erfunden' }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  getSession: (id: string) => {
    const s = h.sessions.get(id)
    if (!s) throw new Error('Sitzung nicht gefunden')
    return { id, title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-w40', mode: 'auto', model: 'Qwen3.8-27B-lokal', createdAt: 1, updatedAt: 1, stats: null, ...s }
  },
  applyAutoTitle: () => null,
  appendMessages: () => undefined,
  saveSession: (s: Session) => {
    h.saved.push(s)
    const cur = h.sessions.get(s.id)
    if (cur) h.sessions.set(s.id, { ...cur, ...(s.effort ? { effort: s.effort } : {}) })
  },
  setMessageDelivery: () => undefined
}))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { resolveEffort, effortChoiceOf, effortMenu, KEINE_STUFEN, STUFEN_NICHT_GENANNT, STUFEN_SCHLAEFT, STUFEN_UNBEKANNT } from '../src/core/effort'
import { wireEffort, defaultEffort, qwen4Effort } from '../src/core/llm/model-caps'
import { requestEffort, templateKey, slotKey } from '../src/core/llm/openai-client'
import { setTemplateTest, resetEngineRegistry } from '../src/core/llm/engine'
import { SettingsSchema, DEFAULT_SETTINGS, type ModelConfig } from '../src/core/types'
import { applyChatEffort, effortCapsFor } from '../src/main/runs'
import { ModellMenue } from '../src/renderer/src/components/eingabe/Menues'
import { chatEffortInfo, setChatEffort, getState, setStateForTests } from '../src/renderer/src/state/store'

const msg = (content: string): ChatMessage => ({ role: 'user', content, createdAt: 1 })
const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const cfg = (over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: 'http://127.0.0.1:1', apiKey: 'x', model: 'Qwen3.8-27B-lokal', contextWindow: 0, maxTokens: 100, ...over })
// Schluessel des Template-Selbsttests wie in runs.ts: Server|Modell (je Familie)
const lockAll = (model: string, early: boolean): void => {
  setTemplateTest(`${slotKey(cfg({ baseUrl: DEFAULT_SETTINGS.model.baseUrl }))}|${model}`, { at: 1, model, effortEarly: early, effortDiffAt: early ? 10 : -1, appendPrefix: true })
}

describe('Auswahl: Lauf > Chat > festgehaltene Stufe > Einstellung', () => {
  const setting = { reasoningEffort: 'medium' as const, thinking: 'adaptive' as const }
  it('ohne alles gilt die Einstellung; Lauf schlaegt Chat; Chat schlaegt Einstellung', () => {
    expect(resolveEffort({ hasMessages: false, locked: false, setting })).toEqual({ effort: 'medium', thinking: 'adaptive', source: 'setting', pinNote: false })
    expect(resolveEffort({ pick: 'low', hasMessages: true, locked: false, setting })).toMatchObject({ effort: 'low', source: 'chat' })
    expect(resolveEffort({ run: 'xhigh', pick: 'low', hasMessages: true, locked: false, setting })).toMatchObject({ effort: 'xhigh', source: 'run' })
    expect(resolveEffort({ hasMessages: true, locked: false, setting: {} })).toMatchObject({ effort: 'medium', thinking: 'adaptive' })
  })
  it('festgehaltene Stufe gilt nur bei Template-Festlegung und vorhandenem Verlauf; ausdrueckliche Wahl ueberstimmt sie', () => {
    expect(resolveEffort({ pinned: 'xhigh', hasMessages: true, locked: true, setting })).toMatchObject({ effort: 'xhigh', source: 'pin', pinNote: true })
    expect(resolveEffort({ pinned: 'xhigh', hasMessages: false, locked: true, setting })).toMatchObject({ effort: 'medium', pinNote: false })
    expect(resolveEffort({ pinned: 'xhigh', hasMessages: true, locked: false, setting })).toMatchObject({ effort: 'medium', pinNote: false })
    expect(resolveEffort({ pick: 'low', pinned: 'xhigh', hasMessages: true, locked: true, setting })).toMatchObject({ effort: 'low', source: 'chat', pinNote: false })
  })
  it('"Aus" = Nachdenken aus, Stufe (Prompt-Anfang) bleibt; Stufe waehlen schaltet Nachdenken wieder ein', () => {
    const off = resolveEffort({ pick: 'off', pinned: 'xhigh', hasMessages: true, locked: true, setting })
    expect(off).toMatchObject({ effort: 'xhigh', thinking: 'off', pinNote: false })
    expect(effortChoiceOf(off)).toBe('off')
    const on = resolveEffort({ pick: 'high', hasMessages: true, locked: false, setting: { reasoningEffort: 'low', thinking: 'off' } })
    expect(on).toMatchObject({ effort: 'high', thinking: 'adaptive' })
    expect(effortChoiceOf(resolveEffort({ hasMessages: false, locked: false, setting: { thinking: 'off' } }))).toBe('off')
  })
})

describe('Abbildung je Modellfamilie (high, Aus)', () => {
  it('Standard (Qwen 3.8): low/medium/xhigh unveraendert, high -> xhigh; Qwen 4: medium -> high, Aus -> none', () => {
    expect(wireEffort('default', 'low')).toEqual({ top: 'low', kwargs: 'low' })
    expect(wireEffort('default', 'medium')).toEqual({ top: 'medium', kwargs: 'medium' })
    expect(wireEffort('default', 'high')).toEqual({ top: 'xhigh', kwargs: 'xhigh' })
    expect(wireEffort('default', 'xhigh')).toEqual({ top: 'xhigh', kwargs: 'xhigh' })
    expect(defaultEffort('high')).toBe('xhigh')
    expect(wireEffort('qwen4', 'medium')).toEqual({ top: 'high', kwargs: 'high' })
    expect(wireEffort('qwen4', 'high')).toEqual({ top: 'high', kwargs: 'high' })
    expect(wireEffort('qwen4', 'low')).toEqual({ top: 'low', kwargs: 'low' })
    expect(wireEffort('qwen4', 'xhigh')).toEqual({ top: 'xhigh', kwargs: 'xhigh' })
    expect(wireEffort('qwen4', 'high', true)).toEqual({ top: 'none' })
    expect(qwen4Effort('high')).toBe('high')
  })
  it('Request: Standard sendet bei high xhigh, bei Aus enable_thinking=false; Qwen 4 behaelt bei Aus die Stufe (Denk-Budget 0, Welle 72)', () => {
    const d = requestEffort(cfg({ family: 'qwen3', reasoningEffort: 'high' }))
    expect(d.top).toBe('xhigh')
    expect(d.kwargs).toEqual({ reasoning_effort: 'xhigh' })
    expect(templateKey(cfg({ family: 'qwen3', reasoningEffort: 'high' }))).toBe('reasoning_effort=xhigh')
    expect(templateKey(cfg({ family: 'qwen3', reasoningEffort: 'medium' }))).toBe('reasoning_effort=medium') // unveraendert (KV-Cache)
    expect(requestEffort(cfg({ family: 'qwen3', reasoningEffort: 'low', thinking: 'off' })).kwargs).toEqual({ reasoning_effort: 'low', enable_thinking: false })
    const q = requestEffort(cfg({ family: 'qwen4', model: 'Qwen4-35B-A3B', reasoningEffort: 'high', thinking: 'off' }))
    expect(q).toEqual({ top: 'high', kwargs: { reasoning_effort: 'high' }, key: 'reasoning_effort=high' })
    expect(requestEffort(cfg({ family: 'qwen4', model: 'Qwen4-35B-A3B', reasoningEffort: 'high' })).top).toBe('high')
  })
  it('Welle 78: das Menue bietet nur Stufen an, die das Modell kennt; die gespeicherte Stufe zeigt auf die, die wirklich gilt', () => {
    const d = effortMenu('default', undefined, 'high')
    expect(d.options.map((o) => o.value)).toEqual(['off', 'low', 'medium', 'xhigh'])
    expect(d.options.find((o) => o.value === 'medium')).toMatchObject({ recommended: true })
    expect(d.options.map((o) => o.label)).toEqual(['Aus', 'low', 'medium', 'xhigh']) // Welle 81: woertlich; ein Schalter ohne eigenes Wort bleibt „Aus“
    expect(d.options.find((o) => o.value === 'off')?.note).toContain('ohne nachzudenken')
    expect([d.value, d.label, d.text]).toEqual(['xhigh', 'xhigh', ''])
    const q = effortMenu('qwen4', undefined, 'medium')
    expect(q.options.map((o) => o.value)).toEqual(['off', 'low', 'high', 'xhigh'])
    expect(q.options.find((o) => o.value === 'high')).toMatchObject({ recommended: true })
    expect([q.value, q.label, q.options[0]!.label]).toEqual(['high', 'high', 'off'])
    // noch nicht gelesen bzw. ganz ohne Stufen: ein Satz, keine toten Knoepfe; nur Schalter: An und Aus
    expect(effortMenu('default', null, 'medium')).toEqual({ options: [], label: '', text: STUFEN_UNBEKANNT })
    expect(effortMenu('default', null, 'medium', false).text).toBe(STUFEN_SCHLAEFT) // nicht geladen
    expect(effortMenu('default', null, 'medium', true).text).toBe(STUFEN_NICHT_GENANNT) // geladen, der Server nennt nichts
    expect(effortMenu('default', { wahl: [], zeigt: {} }, 'medium')).toEqual({ options: [], label: '', text: KEINE_STUFEN })
    const an = effortMenu('default', { wahl: ['off', 'medium'], zeigt: { low: 'medium', high: 'medium', xhigh: 'medium' } }, 'xhigh')
    expect(an.options.map((o) => o.label)).toEqual(['Aus', 'An'])
    expect([an.value, an.label, an.text]).toEqual(['medium', 'An', KEINE_STUFEN])
  })
  it('Einstellungen: "high" ist gueltig, Standard bleibt medium, alte Dateien bleiben gueltig', () => {
    expect(SettingsSchema.parse({}).model.reasoningEffort).toBe('medium')
    expect(SettingsSchema.parse({ model: { reasoningEffort: 'high' } }).model.reasoningEffort).toBe('high')
    expect(SettingsSchema.parse({ model: { reasoningEffort: 'xhigh', thinking: 'adaptive' } }).model.reasoningEffort).toBe('xhigh')
  })
})

describe('Main: applyChatEffort (Festlegung und ausdrueckliche Wahl)', () => {
  beforeEach(() => {
    resetEngineRegistry()
    h.saved = []
    h.sessions.clear()
  })
  const model = (): Settings['model'] => ({ ...DEFAULT_SETTINGS.model, model: 'Qwen3.8-27B-lokal', family: 'qwen3', reasoningEffort: 'medium', thinking: 'adaptive' })

  it('ohne Wahl: festgehaltene Stufe bleibt (mit Hinweis), wie Welle 27 Punkt 18', () => {
    lockAll('Qwen3.8-27B-lokal', true)
    h.sessions.set('s-w40-a', { messages: [msg('erfunden')], effort: 'xhigh' })
    const m = model()
    const note = applyChatEffort('s-w40-a', m)
    expect(m.reasoningEffort).toBe('xhigh')
    expect(note).toContain('Denkstufe bleibt in diesem Chat bei „xhigh“')
    expect(note).toContain('„Nachdenken“')
  })
  it('ausdrueckliche Wahl im Menue ueberstimmt die Festlegung (kein Hinweis) und wird die neue festgehaltene Stufe', () => {
    lockAll('Qwen3.8-27B-lokal', true)
    h.sessions.set('s-w40-b', { messages: [msg('erfunden')], effort: 'xhigh', effortPick: 'low' })
    const m = model()
    expect(applyChatEffort('s-w40-b', m)).toBe('')
    expect(m.reasoningEffort).toBe('low')
    expect(h.saved.at(-1)?.effort).toBe('low')
  })
  it('Welle 72: Lauf-Wahl aendert die Stufe am Prompt-Anfang nicht (Chat-Wahl bleibt), wirkt ueber das Denk-Budget und wird nicht festgehalten; "Aus" laesst die Stufe stehen', () => {
    lockAll('Qwen3.8-27B-lokal', true)
    h.sessions.set('s-w40-c', { messages: [msg('erfunden')], effort: 'xhigh', effortPick: 'low' })
    const m = model()
    applyChatEffort('s-w40-c', m, 'xhigh')
    expect([m.reasoningEffort, m.effortOnce, m.thinking]).toEqual(['low', 'xhigh', 'auto'])
    expect(h.sessions.get('s-w40-c')?.effort).toBe('low') // die Chat-Stufe, nicht die des einen Auftrags
    const off = model()
    applyChatEffort('s-w40-c', off, 'off')
    expect([off.reasoningEffort, off.effortOnce, off.thinking]).toEqual(['low', 'off', 'off'])
    // Nachricht danach ohne Lauf-Wahl: wieder genau wie vorher
    const next = model()
    applyChatEffort('s-w40-c', next)
    expect([next.reasoningEffort, next.effortOnce, next.thinking]).toEqual(['low', undefined, 'adaptive'])
    h.sessions.set('s-w40-d', { messages: [msg('erfunden')], effort: 'xhigh', effortPick: 'off' })
    const m2 = model()
    expect(applyChatEffort('s-w40-d', m2)).toBe('')
    expect(m2.thinking).toBe('off')
    expect(m2.reasoningEffort).toBe('xhigh')
  })
  it('ohne Festlegung (Template rendert die Stufe nicht vorne): keine Schreibzugriffe, Einstellung bzw. Wahl gilt', () => {
    lockAll('Qwen3.8-27B-lokal', false)
    h.sessions.set('s-w40-e', { messages: [msg('erfunden')], effort: 'xhigh' })
    const m = model()
    expect(applyChatEffort('s-w40-e', m)).toBe('')
    expect(m.reasoningEffort).toBe('medium')
    expect(h.saved).toEqual([])
  })
  it('effortCapsFor: Familie und Festlegung fuer das Menue (nur Zwischenspeicher)', () => {
    expect(effortCapsFor('Qwen4-35B-A3B').family).toBe('qwen4')
    lockAll('Qwen3.8-27B-lokal', true)
    expect(effortCapsFor('Qwen3.8-27B-lokal')).toEqual({ family: 'default', early: true })
  })
})

describe('Oberflaeche: Modell-Knopf mit Nachdenken (das Menue selbst: test/w74-eingabe.test.tsx)', () => {
  it('Chip zeigt Modell und Aufwand kompakt', () => {
    setStateForTests({
      settings: DEFAULT_SETTINGS, session: null, draftEffort: null, model: 'Qwen4-35B-A3B',
      modelsInfo: { status: 'ok', models: [{ id: 'Qwen4-35B-A3B', name: 'Qwen4-35B-A3B (lokal, Bilder)', loaded: true }], current: 'Qwen4-35B-A3B', fromCache: false, fetchedAt: 1, effortCaps: { family: 'qwen4', early: true } }
    })
    const t = text(renderToStaticMarkup(<ModellMenue />))
    expect(t).toContain('Qwen4-35B-A3B (lokal, Bilder) high') // Welle 78: medium kennt Qwen 4 nicht, es gilt high
    setStateForTests({ draftEffort: 'off' })
    expect(text(renderToStaticMarkup(<ModellMenue />))).toMatch(/\(lokal, Bilder\) off$/)
  })
  it('Store: Entwurf merkt die Wahl (gilt beim ersten Senden); offener Chat speichert sie am Chat', async () => {
    setStateForTests({ settings: DEFAULT_SETTINGS, session: null, draftEffort: null, model: 'Qwen3.8-27B-lokal', modelsInfo: null })
    expect(chatEffortInfo().value).toBe('medium')
    await setChatEffort('xhigh')
    expect(getState().draftEffort).toBe('xhigh')
    expect(chatEffortInfo()).toMatchObject({ value: 'xhigh', explicit: true, hasMessages: false, family: 'default' })
    // festgehaltene Stufe eines Chats wird angezeigt, wenn das Template sie vorne rendert
    const sess = { id: 's-w40-ui', title: 'Erfunden', cwd: '/tmp/erfunden-w40', mode: 'auto', model: 'Qwen3.8-27B-lokal', createdAt: 1, updatedAt: 1, stats: null, messages: [msg('erfunden')], effort: 'low' }
    setStateForTests({ session: sess as never, modelsInfo: { status: 'ok', models: [], current: 'Qwen3.8-27B-lokal', fromCache: false, fetchedAt: 1, effortCaps: { family: 'default', early: true } } })
    expect(chatEffortInfo()).toMatchObject({ value: 'low', explicit: false, early: true, hasMessages: true })
  })
})
