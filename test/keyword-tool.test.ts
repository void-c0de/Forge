// Tool keyword_rules: Modell versteht die Stichwort-Struktur und legt eigene Stichwoerter an (nur erfundene Testdaten).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { callKind, getTool, planRefusal } from '@core/tools/registry'
import { keywordRulesTool, keywordPermissionPreview } from '@core/tools/keyword_rules'
import { addKeywordRule, KEYWORD_RULES_MAX } from '@core/keyword-rules'
import { matchRules, parseDirectives } from '@core/prompts/directive-patterns'
import { createKeywordRulesApi } from '../src/main/keyword-rules'
import { DEFAULT_SETTINGS, SettingsSchema, type CustomKeywordRule, type KeywordRulesApi, type RunEvent, type RunOptions, type Settings, type ToolContext } from '@core/types'

/** Fake-API im Speicher (gleiche Pruefungen wie Main). */
function fakeApi(start: CustomKeywordRule[] = []): KeywordRulesApi & { rules: CustomKeywordRule[] } {
  let s: Settings = { ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, keywordRules: start } }
  const api = createKeywordRulesApi({ load: () => s, save: (n) => (s = n) })
  Object.defineProperty(api, 'rules', { get: () => s.agent.keywordRules ?? [] })
  return api as KeywordRulesApi & { rules: CustomKeywordRule[] }
}
const ctxOf = (keywords?: KeywordRulesApi): ToolContext => ({ cwd: '.', commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, keywords })

describe('keyword_rules Tool', () => {
  it('ist registriert, im Plan-Modus enthalten, schreibend mit lesenden Aktionen list/test', () => {
    const t = getTool('keyword_rules')!
    expect(t.kind).toBe('write')
    expect(t.readActions).toEqual(['list', 'test'])
    expect(t.askInAcceptEdits).toBe(true)
    for (const [action, ok] of [['list', true], ['test', true], ['add', false], ['remove', false]] as const) expect(planRefusal(t, { action }, callKind(t, { action })) === null).toBe(ok)
    expect(t.description).toContain('leg ein Stichwort an')
  })

  it('list zeigt eingebaute und eigene Regeln', async () => {
    const api = fakeApi([{ id: 'k1', enabled: true, pattern: 'mach hübsch', note: 'Formatiere den Code.', effect: 'none' }])
    const r = await keywordRulesTool.run({ action: 'list' }, ctxOf(api))
    expect(r.ok).toBe(true)
    expect(r.output).toContain('readOnly „nur lesen“')
    expect(r.output).toContain('k1: Muster "mach hübsch"')
  })

  it('add -> test -> update -> remove', async () => {
    const api = fakeApi()
    const add = await keywordRulesTool.run({ action: 'add', pattern: 'deploy*', name: 'Deploy', note: 'Erst bauen und testen.', effect: 'noVerify' }, ctxOf(api))
    expect(add.ok).toBe(true)
    expect(api.rules).toHaveLength(1)
    const id = api.rules[0].id
    expect(api.rules[0]).toMatchObject({ pattern: 'deploy*', label: 'Deploy', effect: 'noVerify', enabled: true })
    const t = await keywordRulesTool.run({ action: 'test', sentence: 'bitte deployen, nur lesen' }, ctxOf(api))
    expect(t.output).toContain(`eigenes ${id}`)
    expect(t.output).toContain('eingebaut readOnly')
    const up = await keywordRulesTool.run({ action: 'update', id, note: 'Erst bauen.', enabled: false }, ctxOf(api))
    expect(up.ok).toBe(true)
    expect(api.rules[0]).toMatchObject({ note: 'Erst bauen.', enabled: false, pattern: 'deploy*' })
    const rm1 = await keywordRulesTool.run({ action: 'remove', id }, ctxOf(api))
    expect(rm1.ok).toBe(true)
    expect(api.rules).toHaveLength(0)
  })

  it('lehnt ungueltige Regex, Dubletten, leere Felder, unbekannte id und mehr als 200 Regeln ab', async () => {
    const api = fakeApi([{ id: 'k1', enabled: true, pattern: 'Mach  Hübsch', note: 'x', effect: 'none' }])
    expect((await keywordRulesTool.run({ action: 'add', pattern: '([', regex: true, note: 'n' }, ctxOf(api))).output).toContain('Ungültiger regulärer Ausdruck')
    expect((await keywordRulesTool.run({ action: 'add', pattern: 'mach hübsch', note: 'n' }, ctxOf(api))).output).toContain('gibt es schon')
    expect((await keywordRulesTool.run({ action: 'add', pattern: 'neu', note: ' ' }, ctxOf(api))).ok).toBe(false)
    expect((await keywordRulesTool.run({ action: 'add', pattern: 'neu', note: 'n', effect: 'alles' }, ctxOf(api))).output).toContain('Unbekannte Wirkung')
    expect((await keywordRulesTool.run({ action: 'remove', id: 'gibtsnicht' }, ctxOf(api))).ok).toBe(false)
    expect(api.rules).toHaveLength(1)
    const many = Array.from({ length: KEYWORD_RULES_MAX }, (_, i) => ({ id: `k${i}`, enabled: true, pattern: `w${i}`, note: 'n', effect: 'none' as const }))
    expect(() => addKeywordRule(many, { pattern: 'neu', note: 'n' })).toThrow(/200/)
    expect((await keywordRulesTool.run({ action: 'list' }, ctxOf())).ok).toBe(false)
  })

  it('Freigabe-Vorschau ist lesbar', () => {
    const p = keywordPermissionPreview({ action: 'add', pattern: 'kurz', note: 'Antworte in zwei Sätzen.' }, undefined)
    expect(p.newText).toContain('Neues Stichwort')
    expect(p.newText).toContain('„kurz“')
    expect(p.exists).toBe(false)
  })
})

describe('Stichwort-Erkennung "Stichwort anlegen"', () => {
  for (const s of ['leg ein Stichwort an: kurz heißt zwei Sätze', 'Leg mir bitte ein neues Stichwort an', 'neues Stichwort für Commits', 'merk dir: wenn ich „deploy“ sage, baue zuerst', 'immer wenn ich kurz schreibe, antworte knapp', 'Stichwort anlegen']) {
    it(`erkennt: ${s}`, () => {
      const ids = matchRules(s).map((h) => h.rule.id)
      expect(ids).toContain('keywordRule')
      expect(ids).not.toContain('remember')
      expect(parseDirectives(s).notes?.join(' ')).toContain('keyword_rules')
    })
  }
  for (const s of ['merke dir: Tabs statt Leerzeichen', 'was ist ein Stichwort?', 'wenn ich das lese, verstehe ich es nicht']) {
    it(`nicht: ${s}`, () => expect(matchRules(s).map((h) => h.rule.id)).not.toContain('keywordRule'))
  }
})

describe('keyword_rules im Agenten', () => {
  let srv: MockServer
  let cwd: string
  beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-kw-')) })
  afterEach(async () => { await srv?.close(); await rm(cwd, { recursive: true, force: true }) })

  async function run(script: MockTurn[], over: Partial<RunOptions>): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const events: RunEvent[] = []
    await new ForgeAgent().startRun({
      runId: 'r1', sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'leg ein Stichwort an: kurz = zwei Sätze', maxToolRounds: 5,
      commandTimeoutSec: 5, maxOutputLines: 100, compressThresholdPct: 40, autoVerify: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 32768, temperature: 0, maxTokens: 256 }, ...over
    }, (e) => events.push(e))
    return events
  }
  const addCall: MockTurn = { toolCalls: [{ name: 'keyword_rules', arguments: { action: 'add', pattern: 'kurz', note: 'Antworte in zwei Sätzen.' } }] }
  const result = (ev: RunEvent[]) => ev.find((e) => e.type === 'tool_result' && e.name === 'keyword_rules') as Extract<RunEvent, { type: 'tool_result' }> | undefined

  for (const mode of ['manual', 'accept_edits'] as const) {
    it(`${mode}: add braucht Freigabe (abgelehnt -> nichts gespeichert), Vorschau dabei`, async () => {
      const api = fakeApi()
      const asked: string[] = []
      const ev = await run([addCall, { content: 'ok' }], { mode, keywords: api, askPermission: async (c) => { asked.push(c.name); return false } })
      expect(asked).toEqual(['keyword_rules'])
      const perm = ev.find((e) => e.type === 'permission_request') as Extract<RunEvent, { type: 'permission_request' }>
      expect(perm.preview?.newText).toContain('„kurz“')
      expect(api.rules).toHaveLength(0)
    })
  }

  it('manual: list ohne Freigabe; auto: add ohne Rueckfrage', async () => {
    const api = fakeApi()
    const asked: string[] = []
    await run([{ toolCalls: [{ name: 'keyword_rules', arguments: { action: 'list' } }] }, { content: 'ok' }], { mode: 'manual', keywords: api, askPermission: async (c) => { asked.push(c.name); return true } })
    expect(asked).toEqual([])
    const ev = await run([addCall, { content: 'ok' }], { mode: 'auto', keywords: api })
    expect(result(ev)?.ok).toBe(true)
    expect(api.rules[0]).toMatchObject({ pattern: 'kurz' })
  })

  it('plan: add wird abgelehnt, test erlaubt', async () => {
    const api = fakeApi()
    const ev = await run([addCall, { toolCalls: [{ name: 'keyword_rules', arguments: { action: 'test', sentence: 'nur lesen' } }] }, { content: '1. fertig' }], { mode: 'plan', keywords: api })
    const res = ev.filter((e) => e.type === 'tool_result' && e.name === 'keyword_rules') as Extract<RunEvent, { type: 'tool_result' }>[]
    expect(api.rules).toHaveLength(0)
    expect(res.some((r) => r.output.includes('nur die Aktionen list/test'))).toBe(true)
  })
})

describe('Main-Implementierung mit Temp-Datenordner', () => {
  it('speichert in settings.json, laedt erneut und meldet die Oberflaeche', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-kwmain-'))
    try {
      await mkdir(dir, { recursive: true })
      const file = join(dir, 'settings.json')
      await writeFile(file, JSON.stringify(DEFAULT_SETTINGS))
      const { readFileSync, writeFileSync } = await import('node:fs')
      const notified: Settings[] = []
      const api = createKeywordRulesApi({
        load: () => SettingsSchema.parse(JSON.parse(readFileSync(file, 'utf8'))) as Settings,
        save: (s) => { const p = SettingsSchema.parse(s) as Settings; writeFileSync(file, JSON.stringify(p)); return p },
        notify: (s) => notified.push(s)
      })
      const r = api.add({ pattern: 'kurz', note: 'Antworte in zwei Sätzen.' })
      const disk = JSON.parse(await readFile(file, 'utf8')) as Settings
      expect(disk.agent.keywordRules?.[0]).toMatchObject({ id: r.id, pattern: 'kurz', enabled: true })
      expect(notified.at(-1)?.agent.keywordRules).toHaveLength(1)
      api.update(r.id, { label: 'Kurz' })
      expect(api.list()[0].label).toBe('Kurz')
      api.remove(r.id)
      expect(api.list()).toEqual([])
      expect(() => api.add({ pattern: '(', regex: true, note: 'x' })).toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
