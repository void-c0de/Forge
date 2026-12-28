// @vitest-environment happy-dom
// Welle 79, dieselben kleinen Mängel im Gespräch am Handy: „Anhalten“ hält an (Eingereihtes wartet auf „Jetzt“), Zwischenstände sind keine Fehler,
// „Prüfen“ heißt wie am PC und sagt dasselbe, Vorleser hören Namen. Erfundene Daten.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
import { PROFILE_HELP } from '../src/lib/tune'
import { CH, type RunEvent } from '../src/lib/types'
import { getClient, getState, queueLater, resetForTests, set } from '../src/state/store'
import { menue, uiVergessen } from '../src/state/ui'
import { warteSatz } from '../src/state/verlauf'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })
const ereignis = (e: RunEvent): Promise<void> => act(async () => { (getClient() as unknown as { emit: (ch: string, p: unknown) => void }).emit(CH.RUN_EVENT, e); await new Promise((r) => setTimeout(r, 30)) })
const lauf = (id: string): Promise<void> => act(async () => { set((s) => ({ activeRunId: id, runs: [{ runId: id, sessionId: s.session!.id, title: 'x', status: 'running', startedAt: Date.now(), verifyGreen: false }, ...s.runs] })) })

beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  history.replaceState(null, '', '?mock=1&screen=chat')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(1500)
})
afterEach(async () => { await act(async () => { root?.unmount() }); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Eingereihte Nachricht', () => {
  it('„Anhalten“ sendet sie nicht; „Jetzt“ tut es', async () => {
    const id = getState().session!.id
    const gesendet: unknown[] = []
    const c = getClient()!, echt = c.call.bind(c)
    c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { if (ch !== CH.RUN_START) return echt<T>(ch, ...a); gesendet.push(a[0]); return Promise.resolve({ runId: 'neu' } as T) }) as typeof c.call
    await lauf('rx')
    await act(async () => { queueLater(id, 'Danach die Fußzeile') })
    const zeile = (): HTMLElement => alle('.wt').find((e) => e.textContent!.includes('Danach die Fußzeile'))!
    expect(zeile().textContent).toContain('danach')
    await ereignis({ type: 'done', runId: 'rx', status: 'aborted', finalMessage: '', verifyGreen: false })
    expect(gesendet).toEqual([])
    expect(zeile().textContent).not.toContain('danach')
    await tipp([...zeile().querySelectorAll('button')].find((b) => b.textContent === 'Jetzt'))
    expect(gesendet).toMatchObject([{ sessionId: id, userInput: 'Danach die Fußzeile' }])
    expect(getState().queued[id]).toEqual([])
  })
})

describe('Meldungen und Wartezeile', () => {
  it('ein Zwischenstand ist kein Fehler; der Server-Start heißt auch hier so', async () => {
    await lauf('rx')
    await ereignis({ type: 'error', runId: 'rx', message: 'Der Modell-Server startet. Dein Auftrag beginnt danach von selbst.', fatal: false, hinweis: true })
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'info', text: 'Der Modell-Server startet. Dein Auftrag beginnt danach von selbst.' })
    await ereignis({ type: 'error', runId: 'rx', message: 'Sicherung von a.ts fehlgeschlagen', fatal: false })
    expect(getState().toasts.at(-1)!.kind).toBe('error')
    expect(warteSatz({ phase: 'prep', detail: 'Server-Start', at: 0 })).toBe('Der Modell-Server startet')
    expect(warteSatz({ phase: 'prep', detail: 'Wissenssuche', at: 0 })).toBe('Bereitet sich vor')
  })
})

describe('Prüfen', () => {
  it('heißt wie im Modell-Menü am PC und sagt dasselbe', async () => {
    const pc = readFileSync(join(__dirname, '../../src/renderer/src/components/eingabe/Menues.tsx'), 'utf8')
    for (const [wert, satz] of Object.entries(PROFILE_HELP)) expect(pc).toContain(`value: '${wert}'`), expect(pc).toContain(`desc: '${satz}'`)
    await tipp(q('.md'))
    const zeile = alle('button').find((b) => b.textContent!.startsWith('Prüfen'))
    expect(document.body.textContent).not.toContain('Gründlichkeit')
    await tipp(zeile)
    expect(q('[role="radiogroup"][aria-label="Prüfen"], [aria-label="Prüfen"]')).not.toBeNull()
  })
})

describe('Vorleser', () => {
  it('Menü und „Nicht erreichbar“ haben einen Namen', async () => {
    await act(async () => { menue(q('button')!, [{ symbol: 'up', text: 'Eins', tun: () => undefined }]) })
    expect(q('.pop')!.getAttribute('aria-label')).toBe('Menü')
    await act(async () => { set({ conn: 'offline' } as never) })
    await warte(3100)
    const g = q('.getrennt')!
    expect(g.getAttribute('aria-label')).toBe(g.querySelector('[role="status"]')!.textContent)
    expect(g.getAttribute('aria-label')).toBeTruthy()
  })
})
