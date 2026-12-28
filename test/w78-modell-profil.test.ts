// Welle 78: Modell-Profil - Forge liest an der Chat-Vorlage ab, was ein Modell beim Nachdenken kann, und schickt nur das. Echte Vorlagen
// (Qwen 3, Qwen 3.8, Qwen 4, NemoChonk) und selbst geschriebene; Nachstellung ueber mehrere Auftraege gegen kv-sim.ts. Nur erfundene Daten.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

import { effortCapsOf, effortMenu, mitStufenWahl, STUFEN_UNBEKANNT } from '../src/core/effort'
import { aufwandAngebot, denkbild, modellVorn, profilLesbar, stufeFuer, type ListenStufen, type ModellProfil } from '../src/core/llm/modell-profil'
import { oeffneVorlage, profilAusVorlage } from '../src/core/llm/vorlage'
import { fetchEngineInfo, modellProfilOf, nullIstAus, resetEngineRegistry, samplingText, setEngineInfo, setModellListe, setModellProfil, testAusProfil, thinkingWireOf } from '../src/core/llm/engine'
import { chatCompletion, DENKEN_NEBENBEI, DENKEN_WENIGER, istQwen, requestEffort, ruhig, templateKey } from '../src/core/llm/openai-client'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { rememberedProfil } from '../src/main/engine-info'
import { lerneProfil, vornFestlegen } from '../src/main/modell-profile'
import { effortCapsFor, profileNachsehen, engineReport, isRunBusy, prewarmSession, startRun, summarizeSession, waitForRun } from '../src/main/runs'
import { createSession, getSession, setSessionMeta } from '../src/main/sessions'
import { lizenzText, paketOrdner } from '../scripts/lizenzen-plugin.mjs'
import { startMockServer, type MockServer } from './mock-server'
import { measure, sourceFile, startKvSim, thought, type KvSim, type SimTurn } from './kv-sim'

const vorlage = (name: string): string => readFileSync(join(import.meta.dirname, 'vorlagen', `${name}.jinja`), 'utf8')
const profil = async (text: string): Promise<ModellProfil> => {
  const p = await profilAusVorlage(text)
  expect(p).not.toBeNull()
  return p!
}
// Welle 81: NemoChonks Vorlage nennt ihre Stufen nicht, sie stehen in der Modell-Liste
const NEMO_LISTE: ListenStufen = { stufen: ['low', 'high', 'max'], vorgabe: 'high' }
// Selbst geschrieben: Rumpf wie bei vielen Vorlagen, davor bzw. dahinter das jeweils Besondere
const RUMPF = "{% for m in messages %}<|{{ m.role }}|>{% if m.reasoning_content %}<think>{{ m.reasoning_content }}</think>{% endif %}{{ m.content }}{% endfor %}"
const EIGENE = {
  ohneDenken: '{% for m in messages %}[{{ m.role }}]{{ m.content }}{% endfor %}{% if add_generation_prompt %}[assistant]{% endif %}',
  streng: `{% if reasoning_effort is defined and reasoning_effort not in ['low', 'high'] %}{{ raise_exception('Unbekannte Stufe ' ~ reasoning_effort) }}{% endif %}[Stufe {{ reasoning_effort | default('high') }}]${RUMPF}`,
  schalterVorne: `{% if enable_thinking is defined and not enable_thinking %}[ohne Denken]{% endif %}${RUMPF}{% if add_generation_prompt %}<|assistant|>{% endif %}`,
  schalterHinten: `${RUMPF}{% if add_generation_prompt %}<|assistant|>{% if enable_thinking is defined and not enable_thinking %}<think></think>{% endif %}{% endif %}`,
  ohneSystem: `{% if messages[0].role == 'system' %}{{ raise_exception('System role not supported') }}{% endif %}${RUMPF}`,
  vonSelbstAus: `{% if reasoning_effort is defined and reasoning_effort not in ['none', 'high'] %}{{ raise_exception('none oder high') }}{% endif %}[Stufe {{ reasoning_effort | default('none') }}]${RUMPF}`,
  werkzeugAmEnde: "{% for m in messages %}{% if loop.last or m.role == 'user' and loop.index0 == messages | length - 1 %}[Werkzeuge {{ tools | length }}]{% endif %}[{{ m.role }}]{{ m.content }}{% endfor %}",
  kaputt: '{% for m in messages %}{{ m.content }',
  wirft: "{{ raise_exception('nie') }}",
  endlos: '{% for a in range(100000) %}{% for b in range(100000) %}{% endfor %}{% endfor %}x'
}

describe('Profil aus der Vorlage', () => {
  it('Tests mit einem Wert dahinter (Muse: „is sameas false“): gleichbedeutend gelesen, Text und Zeichenketten bleiben (Welle 79)', async () => {
    const malen = async (v: string, felder: Record<string, unknown> = {}): Promise<string | null> => {
      const w = await oeffneVorlage(v)
      try { return (await w.zeichne([{ messages: [], felder } as never]))[0]! } finally { w.ende() }
    }
    const v = "{% if x is sameas false %}aus{% elif x is not sameas(false) and x is defined %}an{% else %}leer{% endif %}"
    expect([await malen(v, { x: false }), await malen(v, { x: true }), await malen(v), await malen(v, { x: '' }), await malen(v, { x: 0 }), await malen(v, { x: null })]).toEqual(['aus', 'an', 'leer', 'an', 'an', 'an'])
    expect(await malen("{{ a is eq 'x y' }} {{ a is not equalto(\"z\") }} {{ n is divisibleby 2 }} {{ n is not divisibleby(2) }} {{ a is in ['x y'] }} {{ a is not in ['x y'] }}", { a: 'x y', n: 3 })).toBe('true true false true true false')
    expect(await malen("Wer is in Rom, is sameas false? {{ 'er is eq x' }}")).toBe('Wer is in Rom, is sameas false? er is eq x')
    // Aufbau wie bei Muse: Schalter und Stufe nur ueber sameas
    const muse = "{% set e = reasoning_effort if reasoning_effort is defined and reasoning_effort is not sameas false else 'high' %}{% if e not in ['low','medium','high','xhigh'] %}{{ raise_exception('unbekannt') }}{% endif %}<s>Denken: {{ e }}\n{% for m in messages %}<{{ m.role }}>{% if m.reasoning_content is defined and m.reasoning_content is not sameas none %}<think>{{ m.reasoning_content }}</think>{% endif %}{{ m.content }}\n{% endfor %}{% if add_generation_prompt %}<assistant>{% if enable_thinking is sameas false %}<think></think>{% else %}<think>{% endif %}{% endif %}"
    expect(await profil(muse)).toMatchObject({ denkt: true, stufen: ['low', 'medium', 'high', 'xhigh'], vorgabe: 'high', schalterHinten: expect.arrayContaining(['']) })
  })
  it('Qwen 3, Qwen 3.8, Qwen 4, Muse und NemoChonk: Stufen, Schalter, vorne oder hinten', async () => {
    expect(await profil(vorlage('qwen3'))).toMatchObject({ denkt: true, stufen: [], stufeVorne: false, schalter: [''], schalterHinten: [''], anhaengenDenktext: false })
    // „high“ ist dort nur ein zweiter Name fuer „xhigh“; Nachdenken aus laesst den Anfang nur bei „medium“ gleich
    expect(await profil(vorlage('qwen38'))).toMatchObject({ stufen: ['low', 'medium', 'xhigh'], vorgabe: 'xhigh', stufeVorne: true, schalterHinten: ['medium'], anhaengen: true, anhaengenDenktext: true, zeigtDenktext: true })
    expect(await profil(vorlage('qwen4'))).toMatchObject({ stufen: ['low', 'high', 'xhigh'], vorgabe: 'high', aus: 'off', stufeVorne: true, schalter: [''], schalterHinten: [] })
    const nemo = await profil(vorlage('nemochonk'))
    expect(nemo).toMatchObject({ denkt: true, stufen: [], vorgabe: 'high', reicht: true, ohneStufe: true, stufeVorne: true, schalter: [], schalterHinten: [], anhaengenDenktext: true, zeigtDenktext: true })
    expect(nemo.aus).toBeUndefined()
    const muse = await profil(vorlage('muse'))
    expect(muse).toMatchObject({ denkt: true, stufen: ['low', 'medium', 'high', 'xhigh'], vorgabe: 'xhigh', stufeVorne: true, schalter: [] })
    for (const k of ['aus', 'reicht', 'ohneStufe'] as const) expect(muse[k], k).toBeUndefined()
    expect(profilLesbar(JSON.parse(JSON.stringify(nemo)))).toEqual(nemo)
    expect(profilLesbar({ ...nemo, v: 0 })).toBeUndefined()
  })
  it('eigene Vorlagen: ganz ohne Denken, strenge Stufen, Schalter vorne bzw. hinten', async () => {
    expect(await profil(EIGENE.ohneDenken)).toMatchObject({ denkt: false, stufen: [], schalter: [], stufeVorne: false })
    expect(await profil(EIGENE.streng)).toMatchObject({ stufen: ['low', 'high'], vorgabe: 'high', abgelehnt: ['minimal', 'medium', 'xhigh', 'max'], stufeVorne: true })
    expect(await profil(EIGENE.schalterVorne)).toMatchObject({ schalter: [''], schalterHinten: [] })
    expect(await profil(EIGENE.schalterHinten)).toMatchObject({ schalter: [''], schalterHinten: [''] })
  })
  it('ohne Systemprompt, Vorgabe „nicht nachdenken“, Vorlage ganz ohne Denktext', async () => {
    expect(await profil(EIGENE.ohneSystem)).toMatchObject({ stufen: [], anhaengen: true, anhaengenDenktext: true })
    // Mistral Small 4: ohne Angabe denkt es nicht nach - das Menue sagt „Aus“ statt „Mittel“, „Hoch“ schaltet es ein
    const aus = await profil(EIGENE.vonSelbstAus)
    expect(aus).toMatchObject({ stufen: ['high'], aus: 'none', vorgabeAus: true })
    expect(aufwandAngebot(aus, false)).toMatchObject({ wahl: ['off', 'high'], zeigt: { low: 'high', medium: 'off', high: 'high', xhigh: 'high', max: 'high', '': 'off' }, namen: { off: 'none' } })
    const menu = effortMenu('default', aufwandAngebot(aus, false), 'medium')
    expect([menu.label, menu.options.map((o) => o.label), menu.options.some((o) => o.recommended)]).toEqual(['none', ['none', 'high'], false])
    // was nie gezeigt wird, kann auch nicht wegfallen: kein Hinweis „wirft das Nachdenken weg“
    const spaet = await profil(EIGENE.werkzeugAmEnde)
    expect(spaet).toMatchObject({ zeigtDenktext: false, anhaengen: false })
    expect([thinkingWireOf(testAusProfil(spaet, 'x')), testAusProfil(spaet, 'x').appendPrefix]).toEqual([undefined, false])
    expect(thinkingWireOf(testAusProfil(await profil(vorlage('qwen3')), 'x'))).toBe('drops')
  })
  it('eine Vorlage, die jede Stufe durchreicht, ohne sie zu nennen: geraten wird nichts, auch nicht am Namen des Modells (Welle 81)', async () => {
    const durch = `[MODUS {{ reasoning_effort | default('x') }}]${RUMPF}`
    expect(await profil(durch)).toMatchObject({ stufen: [], reicht: true, stufeVorne: true })
  })
  it('kaputt, immer Fehler, endlos, riesig: unbekannt statt Stillstand', async () => {
    expect(await profilAusVorlage(EIGENE.kaputt)).toBeNull()
    expect(await profilAusVorlage(EIGENE.wirft)).toBeNull()
    expect(await profilAusVorlage('x'.repeat(300_000))).toBeNull()
    expect(await profilAusVorlage('{%'.repeat(100_000))).toBeNull()
    let takte = 0
    const uhr = setInterval(() => takte++, 10)
    const t0 = Date.now()
    expect(await profilAusVorlage(EIGENE.endlos, 500)).toBeNull()
    clearInterval(uhr)
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(takte).toBeGreaterThan(10) // Forge lief derweil weiter
  })
  it('Vorlagen mit Uhrzeit sehen bei jedem Rendern gleich aus', async () => {
    const v = await oeffneVorlage("{{ strftime_now('%d %B %Y %H:%M:%S') }}")
    const [a] = await v.zeichne([{ messages: [] }])
    await new Promise((r) => setTimeout(r, 1100))
    expect(await v.zeichne([{ messages: [] }])).toEqual([a])
    v.ende()
    await expect(v.zeichne([{ messages: [] }])).rejects.toThrow()
  })
})

describe('Was gesendet wird', () => {
  let srv: MockServer
  const cfg = (model: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: srv.url, apiKey: 'local', model, contextWindow: 0, maxTokens: 400, thinking: 'adaptive', ...over })
  const strata = (): void => setEngineInfo(srv.url, { cmdKnown: true, strata: true, at: 1 })
  const llama = (): void => setEngineInfo(srv.url, { cmdKnown: true, llama: true, at: 1 })
  const sende = async (model: ModelConfig, o: { noThinking?: boolean; reasoningBudget?: number } = {}): Promise<Record<string, unknown>> => {
    srv.push({ content: 'ok' })
    await chatCompletion({ model, messages: [{ role: 'user', content: 'x', createdAt: 1 }], ...o })
    return srv.requests.at(-1)!.body
  }
  beforeAll(async () => { srv = await startMockServer() })
  afterAll(async () => { await srv.close() })
  beforeEach(() => { resetEngineRegistry(); resetKvRegistry() })

  it('naechstliegende Stufe: NemoChonk low/high/max, „Mittel“ = Vorgabe des Modells', () => {
    const nemo = { stufen: ['low', 'high', 'max'] }
    expect((['low', 'medium', 'high', 'xhigh'] as const).map((e) => stufeFuer(nemo, e))).toEqual(['low', '', 'high', 'max'])
    expect((['low', 'medium', 'high', 'xhigh'] as const).map((e) => stufeFuer({ stufen: ['low', 'medium', 'xhigh'] }, e))).toEqual(['low', 'medium', 'xhigh', 'xhigh'])
    expect((['low', 'medium', 'high', 'xhigh'] as const).map((e) => stufeFuer({ stufen: ['high', 'max'] }, e))).toEqual(['high', '', 'high', 'max'])
    expect(stufeFuer({ stufen: [] }, 'high')).toBe('')
  })

  it('NemoChonk: nie enable_thinking, Anfang immer gleich, weniger nachdenken ueber das Denk-Budget', async () => {
    const m = cfg('nemochonk-nano-95b-a7b')
    setModellProfil(m, await profil(vorlage('nemochonk')))
    setModellListe(srv.url, [{ id: m.model, denken: NEMO_LISTE }])
    strata()
    const denkt = await sende(m, { reasoningBudget: 4096 })
    const weniger = await sende(m, { noThinking: true })
    const neben = await sende(m, { noThinking: true, reasoningBudget: 0 })
    for (const b of [denkt, weniger, neben]) {
      expect(b).not.toHaveProperty('reasoning_effort')
      expect(b).not.toHaveProperty('chat_template_kwargs')
      expect(b).not.toHaveProperty('temperature')
    }
    expect([denkt, weniger, neben].map((b) => b.reasoning_budget_tokens)).toEqual([4096, DENKEN_WENIGER, DENKEN_NEBENBEI])
    // 0 hiesse bei Strata „keine Grenze“; der Nebenaufruf bekommt Platz fuers Denken UND die Antwort
    expect(neben.max_tokens).toBe(400 + DENKEN_NEBENBEI + 64)
    expect([denkt, weniger].map((b) => b.max_tokens)).toEqual([400, 400])
    // Titel (80 Tokens, 20 s Frist): noch knapper
    expect(await sende({ ...m, maxTokens: 80 }, { noThinking: true, reasoningBudget: 0 })).toMatchObject({ reasoning_budget_tokens: 160, max_tokens: 304 })
    // auf llama-server heisst 0 wirklich „aus“
    llama()
    expect(await sende(m, { noThinking: true, reasoningBudget: 0 })).toMatchObject({ reasoning_budget_tokens: 0, max_tokens: 400 })
    // Vorwaermen (1 Token) bleibt bei 1 Token, auch mit „Nie nachdenken“
    strata()
    expect((await sende({ ...m, thinking: 'off', maxTokens: 1 })).max_tokens).toBe(1)
    // eigene Stufe und eigene Temperatur des Benutzers gelten
    const hoch = await sende({ ...m, reasoningEffort: 'xhigh', temperature: 0.4 }, { noThinking: true })
    expect(hoch).toMatchObject({ reasoning_effort: 'max', chat_template_kwargs: { reasoning_effort: 'max' }, temperature: 0.4 })
    expect(templateKey({ ...m, reasoningEffort: 'xhigh' })).toBe('reasoning_effort=max')
  })

  it('Schalter: hinten je Runde, vorne nur fuer den ganzen Chat; ohne Denken wird gar nichts geschickt', async () => {
    const m = cfg('erfunden-1')
    strata()
    setModellProfil(m, await profil(EIGENE.schalterHinten))
    expect(await sende(m, { noThinking: true })).toMatchObject({ chat_template_kwargs: { enable_thinking: false } })
    expect((await sende(m)).chat_template_kwargs).toBeUndefined()
    expect(templateKey({ ...m, thinking: 'off' })).toBe(templateKey(m))
    setModellProfil(m, await profil(EIGENE.schalterVorne))
    expect(await sende(m, { noThinking: true })).toMatchObject({ reasoning_budget_tokens: DENKEN_WENIGER })
    expect((await sende(m, { noThinking: true })).chat_template_kwargs).toBeUndefined()
    expect(await sende({ ...m, thinking: 'off' })).toMatchObject({ chat_template_kwargs: { enable_thinking: false } })
    // „Aus“ nur fuer einen Auftrag darf den Anfang nicht aendern
    expect((await sende({ ...m, thinking: 'off', effortOnce: 'off' })).chat_template_kwargs).toBeUndefined()
    setModellProfil(m, await profil(EIGENE.ohneDenken))
    const b = await sende({ ...m, reasoningEffort: 'high' }, { noThinking: true, reasoningBudget: 0 })
    for (const f of ['reasoning_effort', 'chat_template_kwargs', 'reasoning_budget_tokens', 'temperature']) expect(b).not.toHaveProperty(f)
    expect(b.max_tokens).toBe(400)
  })

  it('ein Server, mehrere Modelle (llama-swap): die Werte des zuletzt gelesenen gelten nicht fuer die anderen', async () => {
    const nemo = cfg('nemochonk-nano-95b-a7b')
    setModellProfil(nemo, await profil(vorlage('nemochonk')))
    setEngineInfo(srv.url, { cmdKnown: true, llama: true, modell: 'Qwen3.8-27B-lokal', at: 1 })
    // Budget 0 und tool_choice "none" sind nur bei llama-server richtig: Strata denkt mit 0 ohne Grenze und liest ohne Werkzeuge alles neu
    srv.push({ content: 'ok' })
    await chatCompletion({ model: nemo, messages: [{ role: 'user', content: 'x', createdAt: 1 }], tools: [{ type: 'function' }], toolChoice: 'none', noThinking: true, reasoningBudget: 0 })
    expect(srv.requests.at(-1)!.body).toMatchObject({ reasoning_budget_tokens: DENKEN_NEBENBEI, tool_choice: 'auto' })
    // Menue: was beim letzten Mal galt, bleibt gemerkt, auch wenn gerade ein anderes Modell laeuft; dafuer wird nichts neu gerendert
    const dir = mkdtempSync(join(tmpdir(), 'forge-w78e-'))
    try {
      const info = { cmdKnown: true, vorlage: vorlage('nemochonk'), modell: nemo.model, at: 1 }
      lerneProfil(dir, nemo as Settings['model'], { ...info, llama: true })
      expect([nullIstAus(nemo), nullIstAus(nemo, true), rememberedProfil(dir, nemo.model)?.llama]).toEqual([false, true, true])
      lerneProfil(dir, nemo as Settings['model'], { ...info, strata: true })
      expect([nullIstAus(nemo, true), rememberedProfil(dir, nemo.model)?.strata]).toEqual([false, true])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('unbekanntes Modell: nichts Eigenes, Nebenaufrufe mit Platz; unbekanntes Qwen wie bisher', async () => {
    const b = await sende(cfg('neues-modell', { reasoningEffort: 'high' }), { noThinking: true, reasoningBudget: 0 })
    for (const f of ['reasoning_effort', 'chat_template_kwargs', 'reasoning_budget_tokens']) expect(b).not.toHaveProperty(f)
    expect(b.max_tokens).toBeGreaterThan(400)
    expect(await sende(cfg('Qwen3-Coder-Next'), { noThinking: true })).toMatchObject({ reasoning_effort: 'medium', chat_template_kwargs: { reasoning_effort: 'medium', enable_thinking: false }, max_tokens: 400 })
    // erkannt auch an der Architektur und an der Einstellung - aber nicht an der eines anderen Modells auf demselben Server
    setEngineInfo(srv.url, { cmdKnown: false, arch: 'qwen35', modell: 'mein-coder', at: 1 })
    expect([istQwen(cfg('mein-coder')), istQwen(cfg('anderes')), istQwen(cfg('anderes', { family: 'qwen3' }))]).toEqual([true, false, true])
    // die Einstellung gilt fuer alle Modelle: verraet die Vorlage etwas anderes, zaehlt die Vorlage
    setModellProfil(cfg('anderes'), await profil(vorlage('nemochonk')))
    expect(istQwen(cfg('anderes', { family: 'qwen3' }))).toBe(false)
  })

  it('Qwen 3.8 und Qwen 4: jede Anfrage Byte fuer Byte wie bisher, auch mit gelesenem Profil', async () => {
    const rest = { stream_options: { include_usage: true }, return_progress: true }
    const kopf = (model: string, extra: object): object => ({ model, messages: [{ role: 'user', content: 'x' }], stream: true, max_tokens: 400, ...extra, cache_prompt: true })
    for (const [name, mit] of [['qwen38', false], ['qwen38', true], ['qwen4', false], ['qwen4', true]] as const) {
      resetEngineRegistry()
      const q38 = cfg('Qwen3.8-27B-lokal'), q4 = cfg('Qwen4-35B-A3B')
      if (mit) { setModellProfil(q38, await profil(vorlage('qwen38'))); setModellProfil(q4, await profil(vorlage('qwen4'))) }
      const erwartet = async (m: ModelConfig, o: { noThinking?: boolean; reasoningBudget?: number }, soll: object): Promise<void> => expect(JSON.stringify(await sende(m, o))).toBe(JSON.stringify(soll))
      if (name === 'qwen38') {
        await erwartet(q38, {}, { ...kopf(q38.model, {}), reasoning_effort: 'medium', chat_template_kwargs: { reasoning_effort: 'medium' }, ...rest })
        await erwartet({ ...q38, reasoningEffort: 'high' }, { noThinking: true, reasoningBudget: 0 }, { ...kopf(q38.model, {}), reasoning_effort: 'xhigh', chat_template_kwargs: { reasoning_effort: 'xhigh', enable_thinking: false }, ...rest })
        await erwartet(ruhig(q38), { noThinking: true }, { ...kopf(q38.model, { temperature: 0 }), reasoning_effort: 'medium', chat_template_kwargs: { reasoning_effort: 'medium', enable_thinking: false }, ...rest })
      } else {
        await erwartet(q4, { noThinking: true }, { ...kopf(q4.model, {}), reasoning_effort: 'high', chat_template_kwargs: { reasoning_effort: 'high' }, ...rest })
        await erwartet({ ...q4, thinking: 'off' }, {}, { model: q4.model, messages: [{ role: 'user', content: 'x' }], stream: true, max_tokens: 400, reasoning_budget_tokens: 0, reasoning_budget_message: '', cache_prompt: true, reasoning_effort: 'high', chat_template_kwargs: { reasoning_effort: 'high' }, ...rest })
      }
      expect(templateKey(q38)).toBe('reasoning_effort=medium')
      expect(requestEffort(q4).key).toBe('reasoning_effort=high')
    }
  })

  it('Temperatur 0 der Lernaufrufe nur bei Qwen', () => {
    expect(ruhig(cfg('Qwen3.8-27B-lokal')).temperature).toBe(0)
    expect(ruhig(cfg('nemochonk-nano-95b-a7b')).temperature).toBeUndefined()
    expect(ruhig(cfg('nemochonk-nano-95b-a7b', { temperature: 0.7 })).temperature).toBe(0.7)
  })
})

describe('Auswahl im Modell-Menue', () => {
  it('nur bekannte Stufen, „Aus“ nur, wenn es das gibt', async () => {
    const nemo = denkbild(await profil(vorlage('nemochonk')), NEMO_LISTE)!
    expect(aufwandAngebot(nemo, false)).toMatchObject({ wahl: ['low', 'high', 'max'], zeigt: { minimal: 'low', low: 'low', medium: 'high', high: 'high', xhigh: 'max', max: 'max', '': 'high' } })
    expect(aufwandAngebot(nemo, true).wahl).toEqual(['off', 'low', 'high', 'max']) // llama-server: Denk-Budget 0
    expect(aufwandAngebot(await profil(vorlage('qwen38')), true).wahl).toEqual(['off', 'low', 'medium', 'xhigh'])
    expect(aufwandAngebot(await profil(vorlage('qwen4')), true)).toMatchObject({ wahl: ['off', 'low', 'high', 'xhigh'], zeigt: { medium: 'high' } })
    expect(aufwandAngebot(await profil(vorlage('qwen3')), false).wahl).toEqual(['off', 'medium']) // An und Aus
    expect(aufwandAngebot(await profil(EIGENE.ohneDenken), true).wahl).toEqual([])
    expect(modellVorn(nemo, 'xhigh', true)).toEqual({ stufe: 'max' }) // nicht abschaltbar: die Stufe bleibt
    const menu = effortMenu('default', aufwandAngebot(nemo, false), 'medium')
    expect([menu.options.map((o) => o.label), menu.label, menu.text]).toEqual([['low', 'high', 'max'], 'high', ''])
    expect(effortMenu('default', aufwandAngebot(nemo, false), 'off').label).toBe('high') // „Aus“ gibt es dort nicht
  })
  it('gefragt wird nach dem Modell des Chats, nicht nach dem der Einstellung', () => {
    const angebot = { wahl: ['low' as const], zeigt: {} }
    const info = { current: 'Qwen3.8-27B-lokal', effortCaps: { family: 'default' as const, early: true }, effortCapsJe: { nemo: { family: 'default' as const, early: true, angebot } } }
    expect(effortCapsOf(info, 'nemo').angebot).toBe(angebot)
    expect(effortCapsOf(info, 'Qwen3.8-27B-lokal')).toEqual({ family: 'default', early: true })
    expect(effortCapsOf(info, 'anderes')).toEqual({ family: 'default', early: null, angebot: null })
    expect(effortMenu('default', effortCapsOf(null, 'anderes').angebot, 'medium').text).toBe(STUFEN_UNBEKANNT)
    expect(effortCapsOf(null, 'Qwen4-35B-A3B')).toEqual({ family: 'qwen4', early: null })
    // aelterer PC ohne Liste je Modell: wie bisher
    expect(effortCapsOf({ current: 'a', effortCaps: { family: 'qwen4', early: null } }, 'b')).toEqual({ family: 'qwen4', early: null })
  })
})

describe('Prompt-Anfang je Chat', () => {
  const m = (over: Partial<ModelConfig> = {}): Settings['model'] => ({ baseUrl: 'http://127.0.0.1:1', apiKey: 'x', model: 'nemochonk-nano-95b-a7b', contextWindow: 0, maxTokens: 100, thinking: 'adaptive', reasoningEffort: 'medium', ...over }) as Settings['model']
  const antwort = [{ role: 'user' as const, content: 'a', createdAt: 1 }, { role: 'assistant' as const, content: 'b', createdAt: 2 }]
  beforeEach(() => resetEngineRegistry())
  it('vor dem Kennenlernen begonnen: der Chat bleibt, wie er war; neue Chats und eine ausdrueckliche Wahl nutzen das Profil', async () => {
    const neu = vornFestlegen({ messages: [] }, m({ reasoningEffort: 'high' }))
    expect(neu).toEqual({ modell: 'nemochonk-nano-95b-a7b', stufe: '' })
    setModellProfil(m(), await profil(vorlage('nemochonk')))
    setModellListe(m().baseUrl, [{ id: m().model, denken: NEMO_LISTE }])
    const alt = m({ reasoningEffort: 'high' }), frisch = m({ reasoningEffort: 'high' }), gewaehlt = m({ reasoningEffort: 'high' })
    expect(vornFestlegen({ messages: antwort, modellVorn: neu }, alt)).toBeUndefined()
    expect(vornFestlegen({ messages: [], modellVorn: neu }, frisch)).toEqual({ modell: 'nemochonk-nano-95b-a7b', stufe: 'high' })
    expect(vornFestlegen(mitStufenWahl({ messages: antwort, modellVorn: neu }, 'high'), gewaehlt)).toMatchObject({ wahl: 'fest' })
    expect([alt.vorn, frisch.vorn, gewaehlt.vorn]).toEqual([{ stufe: '' }, { stufe: 'high' }, { stufe: 'high' }])
    // nur An und Aus: ausdruecklich „An“ wird geschickt (Ling auf Strata denkt sonst nicht nach), ohne Wahl gilt die Vorgabe des Servers
    const ling = (): Settings['model'] => m({ model: 'nur-schalter' })
    setModellProfil(ling(), await profil(EIGENE.schalterVorne))
    expect(vornFestlegen({ messages: [] }, ling())).toEqual({ modell: 'nur-schalter', stufe: '' })
    const an = ling()
    expect(vornFestlegen({ messages: antwort, effortPick: 'medium' }, an)).toEqual({ modell: 'nur-schalter', stufe: '', an: true, wahl: 'fest' })
    expect(requestEffort(an)).toEqual({ kwargs: { enable_thinking: true }, key: 'reasoning_effort=- enable_thinking=true' })
    const qwen = m({ model: 'Qwen3.8-27B-lokal' })
    expect(vornFestlegen({ messages: antwort }, qwen)).toBeUndefined()
    expect(qwen).not.toHaveProperty('vorn')
  })
})

describe('Ganzer Weg mit NemoChonk auf Strata (echte Vorlage)', () => {
  let sim: KvSim
  const dirs: string[] = []
  const ordner = (): string => { const d = mkdtempSync(join(tmpdir(), 'forge-w78-')); dirs.push(d); return d }
  const read = (path: string): SimTurn => ({ reasoning: thought(`Lese ${path}`, 600), calls: [{ name: 'read_file', arguments: { path } }] })
  const send = async (id: string, text: string, turns: SimTurn[], ende = 'success'): Promise<void> => {
    sim.turns = [...turns]
    const r = startRun({ sessionId: id, userInput: text, mode: 'auto', model: sim.model })
    const s = await waitForRun(r.runId, undefined, 15)
    expect(s?.status, `${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe(ende)
    while (isRunBusy()) await new Promise((x) => setTimeout(x, 5))
    await new Promise((x) => setTimeout(x, 60))
  }
  beforeAll(async () => {
    h.dir = ordner()
    sim = await startKvSim({ model: 'nemochonk-nano-95b-a7b', vorlage: vorlage('nemochonk'), liste: { denkstufen: ['low', 'high', 'max'], denkstufe_vorgabe: 'high' } })
  })
  afterAll(async () => { await sim.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
  beforeEach(async () => {
    const { DEFAULT_SETTINGS } = await import('../src/core/types')
    h.settings = structuredClone(DEFAULT_SETTINGS)
    h.settings.model.baseUrl = sim.url
    h.settings.model.model = sim.model
    h.settings.server.autoStart = false
    h.settings.web.autoErrorResearch = false
    sim.loaded = true
    sim.reqs.length = 0
    resetEngineRegistry()
    resetKvRegistry()
  })

  it('Auftrag endet mit Fehler, danach eine neue Nachricht: nichts wird neu eingelesen (Bild des Benutzers: 48.400 Token von vorn)', async () => {
    const dir = ordner()
    mkdirSync(join(dir, 'src'))
    for (const k of [1, 2]) writeFileSync(join(dir, 'src', `modul${k}.js`), sourceFile(k, 60))
    const s = createSession(dir, 'auto', sim.model)
    const fertig: SimTurn = { reasoning: thought('Abschluss', 300), content: '## Fertig\n- erledigt' }
    await send(s.id, 'Lies modul1 und sag mir, was es tut.', [read('src/modul1.js'), fertig])
    await send(s.id, 'Und modul2?', [read('src/modul2.js'), { status: 400 }], 'error')
    sim.reqs.splice(0, sim.reqs.length - 1)
    await send(s.id, 'Mach bitte weiter.', [fertig])
    expect(sim.reqs.length).toBeGreaterThanOrEqual(2)
    const rows = measure(sim.reqs)
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows)).toBeLessThan(50)
  })
  it('mehrere Auftraege samt Titel, Vorwaermen und Zusammenfassen: gleicher Anfang in allen Anfragen, nie enable_thinking, nichts doppelt gelesen', async () => {
    const dir = ordner()
    mkdirSync(join(dir, 'src'))
    for (const k of [1, 2, 3]) writeFileSync(join(dir, 'src', `modul${k}.js`), sourceFile(k, 60))
    writeFileSync(join(dir, 'pruef.js'), "console.log('1 passed')\n")
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node pruef.js' } }))
    const s = createSession(dir, 'auto', sim.model)
    const fertig: SimTurn = { reasoning: thought('Abschluss', 300), content: '## Fertig\n- erledigt' }
    await send(s.id, 'Lies die drei Module und sag mir, was sie tun.', [read('src/modul1.js'), read('src/modul2.js'), read('src/modul3.js'), fertig])
    await send(s.id, 'Ergänze in modul1 eine Funktion.', [
      { reasoning: thought('Aendern', 600), calls: [{ name: 'edit_file', arguments: { path: 'src/modul1.js', old_text: 'export function rechne1_0(a, b) {', new_content: 'export function neu(a) { return a }\nexport function rechne1_0(a, b) {' } }] },
      { reasoning: thought('Pruefen', 300), calls: [{ name: 'verify', arguments: {} }] }, fertig])
    await prewarmSession({ sessionId: s.id, mode: 'auto', model: sim.model })
    await send(s.id, 'Danke. Was war die erste Funktion?', [fertig])
    await summarizeSession(s.id, getSession(s.id).messages)

    expect(sim.reqs.length).toBeGreaterThanOrEqual(8)
    const anfang = (p: string): string => p.slice(0, p.indexOf('[/MODEL_SETTINGS]') + 17)
    expect(new Set(sim.reqs.map((r) => anfang(r.prompt))).size).toBe(1)
    expect(anfang(sim.reqs[0]!.prompt)).toMatch(/\[MODEL_SETTINGS\]\{"reasoning_effort": "high"\}\[\/MODEL_SETTINGS\]$/)
    for (const r of sim.reqs) {
      expect(JSON.stringify(r.body)).not.toContain('enable_thinking')
      expect(r.body).not.toHaveProperty('reasoning_effort')
      expect(r.body).not.toHaveProperty('temperature')
      expect(r.prompt).not.toContain('[THINK][/THINK]')
      expect(r.body.reasoning_budget_tokens).not.toBe(0)
    }
    // Denktext bleibt im Verlauf (Modellkarte), und der Server liest nichts, was er schon hatte
    expect(sim.reqs.at(-2)!.prompt).toContain('[THINK]Lese src/modul1.js')
    const rows = measure(sim.reqs)
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows)).toBeLessThan(50)
    expect(getSession(s.id)).toMatchObject({ modellVorn: { modell: sim.model, stufe: '' }, keepReasoning: true } satisfies Partial<Session>)
  })

  it('nach einem Neustart (Modell noch nicht geladen) stimmt schon die erste Anfrage; Menue und Doktor nennen die Stufen', async () => {
    expect(rememberedProfil(h.dir, sim.model)).toMatchObject({ stufen: [], reicht: true, strata: true }) // die Stufen selbst stehen nur in der Liste
    sim.loaded = false
    h.settings.model.reasoningEffort = 'xhigh'
    expect(modellProfilOf(h.settings.model)).toBeUndefined()
    const s = createSession(ordner(), 'auto', sim.model)
    await send(s.id, 'Sag kurz Hallo zur erfundenen Aufgabe.', [{ content: '## Fertig\n- Hallo' }])
    expect(sim.reqs[0]!.body).toMatchObject({ reasoning_effort: 'max', chat_template_kwargs: { reasoning_effort: 'max' } })
    // Strata schaltet NemoChonk bei "none" selbst ab, also steht das Wort im Menue (Welle 81)
    expect(effortCapsFor(sim.model)).toMatchObject({ family: 'default', early: true, angebot: { wahl: ['off', 'low', 'high', 'max'], zeigt: { low: 'low', medium: 'high', high: 'high', xhigh: 'max' }, namen: { off: 'none' } } })
    // Wahl im Menue wirkt im laufenden Chat, danach bleibt sie
    setSessionMeta(s.id, { effort: 'low' })
    await send(s.id, 'Und noch einmal.', [{ content: '## Fertig\n- Hallo' }])
    expect(sim.reqs.at(-1)!.body.reasoning_effort).toBe('low')
    sim.loaded = true
    const r = await engineReport()
    expect(r.model).toContain('Denkstufen laut Modell-Liste: low, high, max (ohne Angabe gilt high), abschalten: none')
    expect(r.model).toContain('Vorgaben des Modells laut Server: Zufall 1, top_p 1, min_p 0,005')
    expect(r.template).toContain('Denkstufe steht vorne im Prompt')
  })

  it('allererster Auftrag, Modell noch nicht geladen: das Profil kommt, sobald es laeuft - Anfang gleich, Denk-Grenzen ab der naechsten Runde', async () => {
    const neu = 'nemochonk-frisch-angebunden'
    const war = sim.model
    sim.model = neu
    sim.loaded = false
    h.settings.model.model = neu
    const dir = ordner()
    writeFileSync(join(dir, 'a.txt'), 'erfunden\n')
    const s = createSession(dir, 'auto', neu)
    const uhr = setInterval(() => { if (sim.reqs.length) sim.loaded = true }, 1) // llama-swap laedt mit der ersten Anfrage
    const lies: SimTurn = { reasoning: thought('Lesen', 200), calls: [{ name: 'run_command', arguments: { command: 'sleep 0.4' } }] }
    try {
      await send(s.id, 'Lies a.txt.', [lies, lies, lies, { content: '## Fertig\n- gelesen' }])
      const b = sim.reqs.filter((r) => r.kind === 'main').map((r) => r.body)
      expect(b[0]).not.toHaveProperty('reasoning_budget_tokens')
      expect(b[2]!.reasoning_budget_tokens).toBe(DENKEN_WENIGER)
      expect(new Set(sim.reqs.map((r) => r.prompt.slice(0, r.prompt.indexOf('[/MODEL_SETTINGS]')))).size).toBe(1)
      expect(getSession(s.id).modellVorn).toEqual({ modell: neu, stufe: 'high' }) // Vorgabe der Liste, solange die Vorlage noch unbekannt ist
      expect(rememberedProfil(h.dir, neu)?.reicht).toBe(true)
    } finally { clearInterval(uhr); sim.model = war }
  })

  it('andere Vorlage unter demselben Namen: wird neu gelesen; ein nie gesehenes Modell ist erst unbekannt', async () => {
    expect(effortCapsFor('nie-gesehen')).toMatchObject({ angebot: null })
    sim.vorlage = EIGENE.schalterHinten.replace("reasoning_content", "reasoning_content is defined and m.reasoning_content")
    const s = createSession(ordner(), 'auto', sim.model)
    try {
      await send(s.id, 'Noch eine erfundene Aufgabe.', [{ content: '## Fertig\n- ok' }])
      expect(rememberedProfil(h.dir, sim.model)).toMatchObject({ stufen: [], schalterHinten: [''] })
    } finally { sim.vorlage = vorlage('nemochonk') }
  })

  it('Modell-Menue offen, Modell geladen, noch kein Auftrag: Denkstufen gleich lesen; ein nicht geladenes Modell wird nicht angefasst (Welle 79)', async () => {
    const war = sim.model
    sim.model = 'nemochonk-nur-geladen'
    try {
      expect(effortCapsFor(sim.model)).toMatchObject({ angebot: null })
      await profileNachsehen([]) // die Liste nennt kein geladenes Modell
      expect(effortCapsFor(sim.model)).toMatchObject({ angebot: null })
      sim.loaded = false // inzwischen entladen: /props wuerde es laden, also nicht fragen
      await profileNachsehen([sim.model])
      expect(effortCapsFor(sim.model)).toMatchObject({ angebot: null })
      sim.loaded = true
      await profileNachsehen([sim.model])
      expect(effortCapsFor(sim.model).angebot).toMatchObject({ wahl: ['off', 'medium'], namen: { off: 'none', medium: 'high' }, offen: true }) // ohne Liste: nur, was die Vorlage verraet
      expect(sim.reqs).toEqual([]) // kein einziger Auftrag ans Modell
    } finally { sim.model = war }
    // Server weg: wirft nicht
    const url = h.settings.model.baseUrl
    h.settings.model.baseUrl = 'http://127.0.0.1:1'
    await expect(profileNachsehen(['irgendwas'])).resolves.toBeUndefined()
    h.settings.model.baseUrl = url
  })

  it('/props von Strata und llama-server: Engine, Vorlage und Vorgaben', async () => {
    const info = await fetchEngineInfo({ baseUrl: sim.url, apiKey: 'x', model: sim.model })
    expect(info).toMatchObject({ strata: true, modell: sim.model, sampling: { temperature: 1, top_p: 1, min_p: 0.005, repeat_penalty: 1 } })
    expect(info!.vorlage).toBe(vorlage('nemochonk'))
    expect(info!.llama).toBeUndefined()
    expect(samplingText({ temperature: 0.6, repeat_penalty: 1.1 })).toBe('Vorgaben des Modells laut Server: Zufall 0,6, Strafe für Wiederholungen 1,1')
    expect(samplingText(undefined)).toBe('')
  })
})

describe('Lizenz', () => {
  it('der Vorlagen-Rechner landet in LIZENZEN.txt', () => {
    const o = paketOrdner(join(import.meta.dirname, '../node_modules/@huggingface/jinja/dist/index.cjs?raw'))
    expect(lizenzText([o!])).toMatch(/^@huggingface\/jinja 0\.5\.13 \(MIT\)[\s\S]*Permission is hereby granted/)
  })
})
