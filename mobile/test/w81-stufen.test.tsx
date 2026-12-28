// @vitest-environment happy-dom
// Handy, Welle 81: Denkstufen und Modellnamen stehen woertlich da, wie sie vom Modell bzw. vom Server kommen. Nur erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import { modellName, waehleModell } from '../src/blatt/Modell'
import '../src/lib/mock'
import { chatTune, tuneDefaultsOf } from '../src/lib/tune'
import { CH, type ChatMessage, type ModelsInfo, type Session, type TuneDefaults } from '../src/lib/types'
import { getClient, getState, resetForTests, set } from '../src/state/store'
import { allesZu, uiVergessen } from '../src/state/ui'

const NAME = 'NemoChonk_Nano-95B-A7B (lokal, Q4_K_M)'
// So schickt der PC die Stufen eines Modells mit Eintrag in der Modell-Liste (none, low, high, max)
const NEMO = { family: 'default' as const, early: true, angebot: { wahl: ['off', 'low', 'high', 'max'], zeigt: { '': 'high', minimal: 'low', low: 'low', medium: 'high', high: 'high', xhigh: 'max', max: 'max', none: 'off' }, namen: { off: 'none' } } }
const info = (): ModelsInfo => ({ status: 'ok', models: [{ id: 'nemo-lokal', name: NAME, loaded: false }, { id: 'Qwen3.8-27B-lokal' }], current: 'nemo-lokal', fromCache: false, fetchedAt: 1, effortCapsJe: { 'nemo-lokal': NEMO } })
const verlauf: ChatMessage[] = [{ role: 'user', content: 'a', createdAt: 1 }, { role: 'assistant', content: 'b', createdAt: 2 }]
const chat = (o: Partial<Session> = {}): Session => ({ id: 's', title: 'x', cwd: '/x', mode: 'auto', model: 'nemo-lokal', createdAt: 0, updatedAt: 0, messages: verlauf, stats: null, ...o })
const pc: TuneDefaults = { profile: 'gruendlich', reasoningEffort: 'medium', thinking: 'adaptive' }

let root: Root | null = null
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).filter((e) => e.textContent?.includes(t)).at(-1)
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })
afterEach(async () => { if (root) { await act(async () => { root!.unmount() }); root = null; allesZu(); uiVergessen(); resetForTests() } })

describe('Aufwand', () => {
  it('wörtlich, auch wenn das Modell nicht geladen ist; ein alter Chat mit „xhigh“ zeigt „max“', () => {
    const t = chatTune(null, pc, info(), 'nemo-lokal')
    expect([t.options.map((o) => o.label), t.effortLabel, t.effortText]).toEqual([['none', 'low', 'high', 'max'], 'high', ''])
    expect(chatTune(chat({ effortPick: 'xhigh' }), pc, info(), 'nemo-lokal')).toMatchObject({ effort: 'max', effortLabel: 'max', reread: true })
    expect(chatTune(chat({ effortPick: 'off' }), pc, info(), 'nemo-lokal').effortLabel).toBe('none')
    // Modellwechsel zu Qwen: naechstliegende bekannte Stufe
    expect(chatTune(chat({ effortPick: 'max', model: 'Qwen3.8-27B-lokal' }), pc, info(), 'Qwen3.8-27B-lokal').effortLabel).toBe('xhigh')
  })
  it('laufender Chat: es gilt, was vorne steht, bis man neu wählt', () => {
    expect(chatTune(chat({ modellVorn: { modell: 'nemo-lokal', stufe: 'low' } }), pc, info(), 'nemo-lokal').effortLabel).toBe('low')
    expect(chatTune(chat({ modellVorn: { modell: 'nemo-lokal', stufe: '' } }), { ...pc, reasoningEffort: 'max' }, info(), 'nemo-lokal').effortLabel).toBe('high')
    expect(chatTune(chat({ effortPick: 'max', modellVorn: { modell: 'nemo-lokal', stufe: 'low', wahl: 'offen' } }), pc, info(), 'nemo-lokal').effortLabel).toBe('max')
    expect(chatTune(chat({ modellVorn: { modell: 'anderes', stufe: 'low' } }), pc, info(), 'nemo-lokal').effortLabel).toBe('high')
  })
  it('Modell ohne Abschalten: bei „nie nachdenken“ steht die Stufe da, die wirklich gilt', () => {
    const muse = { family: 'default' as const, early: true, angebot: { wahl: ['low', 'medium', 'high', 'xhigh'], zeigt: { '': 'xhigh', '?': 'xhigh', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'xhigh' }, namen: {} } }
    const i: ModelsInfo = { ...info(), effortCapsJe: { 'nemo-lokal': muse } }
    expect(chatTune(null, { ...pc, reasoningEffort: 'high', thinking: 'off' }, i, 'nemo-lokal')).toMatchObject({ effort: 'high', effortLabel: 'high' })
    expect(chatTune(chat({ effortPick: 'mega', messages: [] }), pc, i, 'nemo-lokal').effortLabel).toBe('xhigh')
  })
  it('Einstellung vom PC: jedes gültige Wort, kein Unsinn', () => {
    const d = (reasoningEffort: unknown): unknown => tuneDefaultsOf({ model: { reasoningEffort } })?.reasoningEffort
    expect([d('max'), d('ultra'), d('off'), d('mit leer'), d(5)]).toEqual(['max', 'ultra', undefined, undefined, undefined])
  })
})

describe('Modellname', () => {
  it('wie vom Server, sonst die ID - nichts gekürzt', () => {
    expect([modellName('nemo-lokal', info()), modellName('Qwen3.8-27B-lokal', info()), modellName('modell_x-Q4_K_M.gguf', info()), modellName('', info())]).toEqual([NAME, 'Qwen3.8-27B-lokal', 'modell_x-Q4_K_M.gguf', 'Modell'])
  })
  it('im Fenster: Name und Stufen wörtlich, die Liste wird beim Öffnen frisch geholt; „/modell“ findet Name und ID', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
    history.replaceState(null, '', '?mock=1&screen=chat&chat=s4')
    document.body.innerHTML = '<div id="root"></div>'
    root = createRoot(document.getElementById('root')!)
    await act(async () => { root!.render(<App />) })
    await warte(1500)
    const c = getClient()!, echt = c.call.bind(c), rufe: unknown[] = []
    c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { if (ch !== CH.MODELS_INFO) return echt<T>(ch, ...a); rufe.push(a[0]); return Promise.resolve(info() as T) }) as typeof c.call
    await act(async () => { set((s) => ({ model: 'nemo-lokal', modelsInfo: info(), session: { ...s.session!, model: 'nemo-lokal' } })) })
    expect(alle('.br .md')[0]!.textContent).toBe(`${NAME}high`)
    await tipp(alle('.br .md')[0])
    expect(rufe).toEqual([{ refresh: false }, { refresh: true }])
    expect(mit('.fe [role=radio]', NAME)).toBeTruthy()
    await tipp(mit('.fe .kg button', 'Aufwand'))
    expect(alle('.fe [role=radio]').map((b) => b.querySelector('.t')!.firstChild!.textContent)).toEqual(['none', 'low', 'high', 'max'])
    await tipp(mit('.fe [role=radio]', 'max'))
    expect(getState().session!.effortPick).toBe('max')
    expect(alle('.br .md')[0]!.textContent).toBe(`${NAME}max`)
    await act(async () => { expect(waehleModell('qwen3.8')).toBe(true) })
    expect(getState().model).toBe('Qwen3.8-27B-lokal')
    await act(async () => { expect(waehleModell('q4_k_m')).toBe(true) })
    expect(getState().model).toBe('nemo-lokal')
  })
})
