// @vitest-environment happy-dom
// Welle 81: Oberflaeche am PC - Denkstufen und Modellnamen stehen woertlich so da, wie sie vom Modell bzw. vom Server kommen. Nur erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { aufwandAngebot, denkbild } from '../src/core/llm/modell-profil'
import { leseDenkstufen } from '../src/core/llm/modell-liste'
import { DEFAULT_SETTINGS, type EffortCaps, type ModelsInfo } from '../src/core/types'
import { ModellMenue } from '../src/renderer/src/components/eingabe/Menues'
import { FeldZeile } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { ORTE, suchen } from '../src/renderer/src/components/einstellungen/felder'
import UsageView from '../src/renderer/src/components/UsageView'
import { getApi } from '../src/renderer/src/state/api'
import { chatEffortInfo, getState, modelleBeimOeffnen, setChatEffort, setStateForTests } from '../src/renderer/src/state/store'

const NAME = 'NemoChonk_Nano-95B-A7B (lokal, Q4_K_M)'
const caps = (metadata: object): EffortCaps => ({ family: 'default', early: true, angebot: aufwandAngebot(denkbild(undefined, leseDenkstufen({ meta: { llamaswap: metadata } }))!, false) })
const NEMO = caps({ denkstufen: ['none', 'low', 'high', 'max'], denkstufe_vorgabe: 'high', denkstufe_aus: 'none' })
const info = (mehr: Partial<ModelsInfo> = {}): ModelsInfo => ({ status: 'ok', models: [{ id: 'nemo-lokal', name: NAME, loaded: false }, { id: 'ohne-namen_lokal.gguf' }], current: 'nemo-lokal', fromCache: false, fetchedAt: 1, effortCapsJe: { 'nemo-lokal': NEMO }, ...mehr })
let root: Root | null = null
const zeichne = async (x: React.ReactNode): Promise<void> => {
  document.body.innerHTML = '<div id="r"></div>'
  root = createRoot(document.getElementById('r')!)
  await act(async () => { root!.render(x); await new Promise((r) => setTimeout(r, 20)) })
}
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const klick = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click(); await new Promise((r) => setTimeout(r, 220)) })
afterEach(async () => { await act(async () => { root?.unmount() }); root = null })

describe('Modell-Menü', () => {
  it('Modell nicht geladen: Stufen der Liste wörtlich und in ihrer Reihenfolge, die geltende ist gewählt; Name wie vom Server', async () => {
    const frag = vi.spyOn(getApi().modelsInfo, 'get').mockImplementation(async () => info())
    setStateForTests({ settings: DEFAULT_SETTINGS, session: null, draftEffort: null, model: 'nemo-lokal', modelsInfo: info() })
    await zeichne(<ModellMenue />)
    expect($$('.pl.modell')[0]!.textContent).toBe(`${NAME}high`)
    await klick($$('.pl.modell')[0])
    // beim Oeffnen wird die Liste frisch geholt, auch wenn die Stufen schon bekannt sind
    expect(frag.mock.calls.map(([o]) => o?.refresh)).toContain(true)
    const punkte = (): string[] => $$('.menu-pop [role=menuitemradio]').map((e) => e.textContent!)
    expect(punkte().slice(0, 6)).toEqual([NAME, 'ohne-namen_lokal.gguf', 'none', 'low', 'high', 'max'])
    expect($$('.menu-pop [aria-checked="true"]').map((e) => e.textContent)).toEqual([NAME, 'high', expect.any(String)])
    await klick($$('.menu-pop [role=menuitemradio]').find((e) => e.textContent === 'max'))
    expect(getState().draftEffort).toBe('max')
    expect($$('.pl.modell .dim')[0]!.textContent).toBe('max')
    frag.mockRestore()
  })
  it('Modell ohne Abschalten und „nie nachdenken“: gewählt ist die Stufe, die wirklich gilt', async () => {
    const muse = info({ effortCapsJe: { 'nemo-lokal': caps({ denkstufen: ['low', 'medium', 'high', 'xhigh'], denkstufe_vorgabe: 'xhigh' }) } })
    setStateForTests({ settings: { ...DEFAULT_SETTINGS, model: { ...DEFAULT_SETTINGS.model, reasoningEffort: 'high', thinking: 'off' } }, session: null, draftEffort: null, model: 'nemo-lokal', modelsInfo: muse })
    await zeichne(<ModellMenue />)
    expect($$('.pl.modell .dim')[0]!.textContent).toBe('high')
  })
  it('laufender Chat: es gilt, was vorne steht; eine neue Wahl zeigt sich sofort', async () => {
    const s = { id: 'w81', title: 'Erfunden', cwd: '/tmp/x', mode: 'auto', model: 'nemo-lokal', createdAt: 1, updatedAt: 1, stats: null, messages: [{ role: 'user', content: 'a', createdAt: 1 }, { role: 'assistant', content: 'b', createdAt: 2 }], effortPick: 'xhigh', modellVorn: { modell: 'nemo-lokal', stufe: 'max', wahl: 'fest' } }
    setStateForTests({ settings: DEFAULT_SETTINGS, session: s as never, model: 'nemo-lokal', modelsInfo: info({ effortCapsJe: { 'nemo-lokal': caps({ denkstufen: ['low', 'high', 'max', 'ultra'], denkstufe_vorgabe: 'low' }) } }) })
    await zeichne(<ModellMenue />)
    expect($$('.pl.modell .dim')[0]!.textContent).toBe('max')
    const setMeta = vi.spyOn(getApi().sessions, 'setMeta').mockResolvedValue({} as never)
    await act(async () => { await setChatEffort('ultra') })
    expect(setMeta).toHaveBeenCalledWith({ sessionId: 'w81', meta: { effort: 'ultra' } })
    expect(chatEffortInfo()).toMatchObject({ value: 'ultra' })
    expect(chatEffortInfo().vorn).toBeUndefined()
    expect($$('.pl.modell .dim')[0]!.textContent).toBe('ultra')
    setMeta.mockRestore()
  })
  it('antwortet der Server beim Öffnen nicht, bleibt die Liste stehen', async () => {
    const frag = vi.spyOn(getApi().modelsInfo, 'get').mockImplementation(async (o) => { if (o?.refresh) throw new Error('weg'); return info() })
    setStateForTests({ settings: DEFAULT_SETTINGS, session: null, model: 'nemo-lokal', modelsInfo: info() })
    await modelleBeimOeffnen()
    expect(getState().modelsInfo?.models).toHaveLength(2)
    frag.mockRestore()
  })
})

describe('Einstellungen', () => {
  const feld = ORTE.find((o) => o.feld.art === 'wahl' && o.feld.key === 'model.reasoningEffort')!.feld
  const auswahl = (): [string[], string] => { const s = document.querySelector('select')!; return [[...s.options].map((o) => o.textContent!), s.selectedOptions[0]!.textContent!] }
  const mit = (reasoningEffort: string, modell = 'nemo-lokal', i: ModelsInfo | null = info()): void => setStateForTests({ settings: { ...DEFAULT_SETTINGS, model: { ...DEFAULT_SETTINGS.model, model: modell, reasoningEffort } }, modelsInfo: i })
  it('„Nachdenken: wie gründlich“ bietet die Stufen des Modells an und zeigt die, die gilt', async () => {
    mit('xhigh')
    await zeichne(<FeldZeile f={feld} />)
    expect(auswahl()).toEqual([['low', 'high', 'max'], 'max'])
    mit('medium')
    await zeichne(<FeldZeile f={feld} />)
    expect(auswahl()).toEqual([['low', 'high', 'max'], 'high'])
    // Modell noch unbekannt: die üblichen Wörter, ein gespeichertes fremdes bleibt sichtbar
    mit('ultra', 'nie-gesehen')
    await zeichne(<FeldZeile f={feld} />)
    expect(auswahl()).toEqual([['low', 'medium', 'high', 'xhigh', 'ultra'], 'ultra'])
    mit('high', 'Qwen3.8-27B-lokal', null)
    await zeichne(<FeldZeile f={feld} />)
    expect(auswahl()).toEqual([['low', 'medium', 'xhigh'], 'xhigh'])
  })
  it('die alten deutschen Wörter finden die Einstellung weiter', () => {
    for (const q of ['sehr hoch', 'niedrig', 'mittel denk', 'xhigh', 'denkstufe']) expect(suchen(q).map((o) => (o.feld.art === 'wahl' ? o.feld.key : '')), q).toContain('model.reasoningEffort')
  })
})

describe('Nutzung', () => {
  it('nennt Modelle, wie der Server sie nennt; ein verschwundenes mit seiner ID', async () => {
    const echt = await getApi().usage.stats({ range: 'all' })
    const stats = vi.spyOn(getApi().usage, 'stats').mockResolvedValue({ ...echt, byModel: [{ model: 'nemo-lokal', messages: 3, tokens: 9 }, { model: 'altes_modell-lokal', messages: 1, tokens: 2 }] })
    setStateForTests({ modelsInfo: info() })
    await zeichne(<UsageView />)
    await act(async () => { await new Promise((r) => setTimeout(r, 60)) })
    expect(document.body.textContent).toContain(NAME)
    expect(document.body.textContent).toContain('altes_modell-lokal')
    stats.mockRestore()
  })
})
