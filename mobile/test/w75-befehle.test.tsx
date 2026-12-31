// @vitest-environment happy-dom
// Welle 75: "/" am Handy zeigt alle Befehle, die dort gehen, und jeder tut wirklich etwas - nichts davon geht als Nachricht ans Modell.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import '../src/lib/mock'
import { SLASH_COMMANDS } from '../../src/core/befehle'
import { NUR_PC } from '../src/lib/slash-commands'
import { CH } from '../src/lib/types'
import { getClient, getState, resetForTests, set } from '../src/state/store'
import { befehl } from '../src/ui/befehle'
import { uiStand, uiVergessen } from '../src/state/ui'

let root: Root
let rufe: { ch: string; a: Record<string, unknown> }[] = []
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const bis = (f: () => unknown): Promise<void> => vi.waitFor(async () => { await warte(5); if (!f()) throw new Error('noch nicht so weit') }, { timeout: 8000, interval: 10 })
const feld = (): HTMLTextAreaElement => q<HTMLTextAreaElement>('#feld')!
const schreib = (t: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(feld(), t)
  feld().dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 5))
})
const zeile = (t: string): HTMLElement => { const e = alle('.vor-liste button').find((x) => x.querySelector('span')!.textContent === t); if (!e) throw new Error(`${t} fehlt`); return e }
const waehle = async (t: string): Promise<void> => { await schreib('/'); await act(async () => { zeile(t).click(); await new Promise((r) => setTimeout(r, 20)) }) }
const sende = async (t: string): Promise<void> => { await schreib(t); await act(async () => { q('.chat .go')!.click(); await new Promise((r) => setTimeout(r, 20)) }) }
const zuletzt = (ch: string): Record<string, unknown> | undefined => rufe.filter((x) => x.ch === ch).at(-1)?.a

beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen(); rufe = []
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '?mock=1&screen=chat')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await vi.waitFor(async () => { await warte(100); expect(feld() && getState().session).toBeTruthy() }, { timeout: 9000 })
  const c = getClient()!, echt = c.call.bind(c)
  c.call = ((ch: string, ...a: unknown[]) => { rufe.push({ ch, a: (a[0] ?? {}) as Record<string, unknown> }); return echt(ch, ...a) }) as typeof c.call
})
afterEach(async () => { await act(async () => { root.unmount() }) })

describe('Befehle am Handy', () => {
  it('„/“ zeigt jeden Befehl, der am Handy geht, unter dem Namen vom PC; Emoji und Dateien bleiben kurz', async () => {
    await schreib('/')
    expect(alle('.vor-liste button')).toHaveLength(SLASH_COMMANDS.length - NUR_PC.size)
    expect(alle('.vor-liste button span').map((e) => e.textContent)).toEqual(['/neu', '/plan', '/prüfen', '/komprimieren', '/modell', '/skill', '/denken', '/stichwörter', '/bg', '/update'])
    await schreib(':s')
    expect(alle('.vor-liste button').length).toBeLessThanOrEqual(5)
  })
  it('keiner wird als Nachricht verschickt', async () => {
    for (const t of ['/prüfen', '/komprimieren', '/modell', '/skill', '/denken', '/stichwörter', '/plan', '/bg']) {
      await waehle(t)
      if (t === '/komprimieren') await bis(() => Object.values(getState().kuerzend)[0]?.stand === 'fertig') // Welle 91: die Zeile im Chat sagt es, keine Meldung mehr
      uiVergessen()
    }
    for (const t of ['/export', '/vorlage', '/lernen', '/init']) { await sende(t); expect(feld().value).toBe(t); expect(uiStand().meldung?.text).toContain('nur am PC') }
    expect(zuletzt(CH.RUN_START)).toBeUndefined()
  })
  it('/update geht an den PC (er sucht und installiert); läuft hier ein Auftrag, sagt die App es; ohne PC kommt das Fenster für die App', async () => {
    const lauf = getState().activeRunId, conn = getState().conn
    await act(async () => { set({ activeRunId: 'r1' }) })
    await sende('/update')
    expect([zuletzt(CH.RUN_START), zuletzt(CH.RUN_STEER), feld().value]).toEqual([undefined, undefined, '/update'])
    expect(uiStand().meldung?.text).toContain('In einem neuen Chat geht es sofort')
    await act(async () => { set({ activeRunId: lauf }) })
    await sende('/update')
    expect(zuletzt(CH.RUN_START)).toMatchObject({ sessionId: getState().session!.id, userInput: '/update' })
    uiVergessen()
    await act(async () => { set({ conn: 'connecting', activeRunId: null }) })
    await act(async () => { expect(await befehl(getState().session!.id, '/update', () => undefined)).toEqual({ art: 'weg' }) }) // der Senden-Knopf geht ohne PC nicht
    expect(uiStand().seiten.at(-1)?.name).toBe('App-Update')
    await act(async () => { set({ conn }) })
  })
  it('/prüfen läuft am PC und nennt das Ergebnis, dauert es länger, wartet die App weiter', async () => {
    const c = getClient()!, vorher = c.call; let n = 0
    c.call = ((ch: string, ...a: unknown[]) => (ch === CH.VERIFY_NOW && ++n < 3 ? Promise.reject(Object.assign(new Error('Der PC antwortet gerade nicht.'), { zuSpaet: true })) : vorher(ch, ...a))) as typeof c.call
    await waehle('/prüfen')
    await bis(() => uiStand().meldung?.text === 'Geprüft: grün')
    expect(n).toBe(3)
    expect(zuletzt(CH.VERIFY_NOW)).toEqual({ sessionId: getState().session!.id })
    await act(async () => { uiStand().meldung!.tun!() })
    expect(q('.fe, [role="dialog"]')?.textContent ?? document.body.textContent).toContain('Tests  49 passed (49)')
  })
  it('/plan plant nur diesen Auftrag, der Chat behält seine Berechtigung; ohne Text füllt er nur das Feld', async () => {
    await waehle('/plan')
    expect(feld().value).toBe('/plan ')
    const vorher = getState().mode
    await sende('/plan Bau das Datum ein')
    await bis(() => zuletzt(CH.RUN_START))
    expect(zuletzt(CH.RUN_START)).toMatchObject({ userInput: 'Bau das Datum ein', mode: 'plan', keepSessionMode: true })
    expect(getState().mode).toBe(vorher)
    expect(feld().value).toBe('')
  })
  it('/bg startet im Hintergrund, /skill und /modell öffnen eine Auswahl, /neu einen neuen Chat', async () => {
    await sende('/bg Räum die Tests auf')
    expect(zuletzt(CH.BG_TASK_START)).toMatchObject({ prompt: 'Räum die Tests auf', sessionId: getState().session!.id })
    expect(feld().value).toBe('')
    await waehle('/skill')
    await bis(() => uiStand().seiten.at(-1)?.name === 'Skills')
    await act(async () => { alle('.kg button').find((e) => e.textContent?.includes('testfaelle'))!.click(); await new Promise((r) => setTimeout(r, 20)) })
    expect(feld().value).toBe('Nutze den Skill testfaelle: ')
    await waehle('/modell')
    expect(uiStand().seiten.at(-1)?.name).toBe('Modell')
    await act(async () => { uiVergessen() })
    const alt = getState().session!
    await waehle('/neu')
    await bis(() => getState().session && getState().session!.id !== alt.id)
    expect(getState().session!.cwd).toBe(alt.cwd)
  })
  it('kein Befehl: ein Text mit „/“ am Anfang geht wie bisher als Nachricht raus', async () => {
    await sende('/home/ich/projekt fehlt eine Datei')
    await bis(() => zuletzt(CH.RUN_START))
    expect(zuletzt(CH.RUN_START)).toMatchObject({ userInput: '/home/ich/projekt fehlt eine Datei' })
  })
})
