// @vitest-environment happy-dom
// Regeln am Handy lesen, ändern und zurücknehmen; Anzahl auf der Seite „Gedächtnis“; Notiz und Screenshot aus der Vorschau im Chat. Erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { SCREENSHOT_TAG } from '../../src/core/prompts/harness-display'
import { App } from '../src/App'
import '../src/lib/mock'
import { CH } from '../src/lib/types'
import { getClient, getState, go, resetForTests, set } from '../src/state/store'
import { fensterZu, uiStand, uiVergessen } from '../src/state/ui'
import { oeffneChat } from '../src/ui/gehen'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = async (e: HTMLElement | null | undefined): Promise<void> => { await act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click() }); await warte(5) }
/** Auf den Zustand warten, nicht auf die Uhr. */
const bis = async (f: () => unknown, ms = 5000): Promise<void> => { for (const t = Date.now(); !f() && Date.now() - t < ms;) await warte(30) }
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).find((e) => e.textContent?.includes(t))
const schreib = (t: string): Promise<void> => act(async () => { const e = q<HTMLTextAreaElement>('.feld.regeln')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(e, t); e.dispatchEvent(new Event('input', { bubbles: true })) })
const global = async (): Promise<string> => (await getClient()!.call<{ content: string }>(CH.RULES_GLOBAL_GET)).content
beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '?mock=1')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(1100)
})
afterEach(async () => { await act(async () => { root.unmount() }); vi.restoreAllMocks() })

describe('Regeln', () => {
  it('Anzahl steht auf der Seite, ändern sichert von selbst, beim Verlassen geht es mit „Rückgängig“ zurück', async () => {
    await act(async () => { go('mem') }); await bis(() => mit('[data-ebene="mem"] .kg button', 'Regeln')?.querySelector('.v') && mit('[data-ebene="mem"] .kg button', 'Quellen')?.querySelector('.v')?.textContent)
    const zeile = mit('[data-ebene="mem"] .kg button', 'Regeln')!
    expect(zeile.querySelector('.v')!.textContent).toBe('2')
    expect(mit('[data-ebene="mem"] .kg button', 'Quellen')!.querySelector('.v')!.textContent).toBe('1 Ordner')
    await tipp(zeile); await bis(() => mit('.fe .kg button', 'wetter-app')?.querySelector('.v')?.textContent)
    expect(alle('.fe .kg button').map((b) => [b.querySelector('.t')!.firstChild!.textContent, b.querySelector('.v')!.textContent]).slice(0, 2)).toEqual([['Überall', '2 Regeln'], ['wetter-app', '3 Regeln']])
    await tipp(mit('.fe .kg button', 'Überall')); await bis(() => mit('.fe .pi', 'Ändern'))
    expect(q('.fe .mk')!.textContent).toContain('Schreib zuerst einen Test')
    await tipp(mit('.fe .pi', 'Ändern'))
    await schreib('- Kurz.\n- Deutsch.\n- Immer testen.'); await bis(() => mit('.fe .note', 'Gespeichert'))
    expect(mit('.fe .note', 'Gespeichert')).toBeTruthy()
    expect(await global()).toBe('- Kurz.\n- Deutsch.\n- Immer testen.')
    await act(async () => { fensterZu() }); await bis(() => uiStand().meldung?.knopf)
    expect(uiStand().meldung).toMatchObject({ text: 'Regeln gespeichert', knopf: 'Rückgängig' })
    expect(zeile.querySelector('.v')!.textContent).toBe('3')
    await act(async () => { uiStand().meldung!.tun!() }); await bis(() => zeile.querySelector('.v')!.textContent === '2')
    expect(await global()).toContain('Schreib zuerst einen Test')
    expect(zeile.querySelector('.v')!.textContent).toBe('2')
  })
  it('am PC inzwischen geändert: nichts wird überschrieben, bis man es sagt', async () => {
    await act(async () => { go('mem') }); await bis(() => mit('[data-ebene="mem"] .kg button', 'Regeln')?.querySelector('.v') && mit('[data-ebene="mem"] .kg button', 'Quellen')?.querySelector('.v')?.textContent)
    await tipp(mit('[data-ebene="mem"] .kg button', 'Regeln')); await bis(() => mit('.fe .kg button', 'Überall'))
    await tipp(mit('.fe .kg button', 'Überall')); await bis(() => mit('.fe .pi', 'Ändern'))
    await tipp(mit('.fe .pi', 'Ändern'))
    await getClient()!.call(CH.RULES_GLOBAL_SET, { content: '- Vom PC.', expectCurrent: await global() })
    await schreib('- Vom Handy.'); await bis(() => q('.fe [role=alert]'))
    expect(q('.fe [role=alert]')!.textContent).toContain('inzwischen geändert')
    expect(await global()).toBe('- Vom PC.')
    await tipp(mit('.fe .pi', 'Meine Fassung behalten')); await bis(() => !q('.fe [role=alert]'))
    expect(await global()).toBe('- Vom Handy.')
  })
})

describe('aus der Vorschau am PC', () => {
  it('Notiz als Karte, Antippen zeigt die Stelle auf der Seite; Screenshot als Zeile mit Bild', async () => {
    await act(async () => { oeffneChat('s1') }); await warte(500)
    await act(async () => {
      set((s) => ({ session: { ...s.session!, messages: [...s.session!.messages,
        { role: 'user', content: `${SCREENSHOT_TAG} localhost:5173`, createdAt: 9e12, images: [{ name: 'a.png', file: 'mock-2.png', mime: 'image/png', tokens: 1 }] },
        { role: 'user', content: 'Größer bitte\n\n[Anhang: Notiz 2 – Überschrift.txt]\n```\nSeite: localhost:5173\n| Selektor: h1\n```', attachments: ['Notiz 2 – Überschrift.txt'], createdAt: 9e12 + 1 }] } }))
    }); await warte(50)
    const karte = alle('.me').at(-1)!
    expect(karte.querySelector('.nh')!.textContent).toBe('Überschrift')
    expect(karte.querySelector('.mt')!.textContent).toBe('Größer bitte')
    expect(karte.querySelector('.anh')).toBeNull()
    expect(mit('.ln', '1 Screenshot')).toBeTruthy()
    const rufe: unknown[] = []
    const c = getClient()!, echt = c.call.bind(c)
    vi.spyOn(c, 'call').mockImplementation(((ch: string, o: { taten?: unknown[] }) => {
      if (ch === CH.REMOTE_SEITE_AUF) return Promise.resolve({ id: 'h', adresse: 'http://localhost:5173/', seiten: ['http://localhost:5173/'] })
      if (ch === CH.REMOTE_SEITE_BILD) return (o as { nach?: number }).nach === -1 ? Promise.resolve({ nr: 1, bild: 'data:image/jpeg;base64,AA==', y: 0, yMax: 0, tat: 0, adresse: 'http://localhost:5173/', titel: 'x', laedt: false, zurueck: false, feld: null, frage: null, hinweis: null }) : new Promise(() => undefined)
      if (ch === CH.REMOTE_SEITE_TUN) { rufe.push(...o.taten!); return Promise.resolve(true) }
      return echt(ch, o)
    }) as never)
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close: () => undefined }))
    await tipp(karte.querySelector<HTMLElement>('.nh')); await bis(() => rufe.length)
    expect(rufe).toEqual([{ a: 'zeige', sel: 'h1' }])
    expect(getState().screen).toBe('chat')
  })
})

describe('Prüfbefehl, den Forge sich gemerkt hat', () => {
  it('Zeile im Verlauf mit Ändern und Vergessen, „Rückgängig“ holt ihn zurück; ohne Karte und ohne Nachfrage', async () => {
    await act(async () => { oeffneChat('s1') }); await bis(() => getState().session)
    await act(async () => {
      set((s) => ({ session: { ...s.session!, messages: [...s.session!.messages, { role: 'user', content: 'Weiter', createdAt: 9e12, runId: 'x' },
        { role: 'assistant', content: '', createdAt: 9e12 + 1, toolCalls: [{ id: 'pv', name: 'propose_verify', arguments: { command: 'npm test' } }] },
        { role: 'tool', toolName: 'propose_verify', toolCallId: 'pv', content: 'ok', ok: true, createdAt: 9e12 + 2, extra: { pruefbefehl: { befehl: 'npm test', gemerkt: true } } },
        { role: 'assistant', content: '', createdAt: 9e12 + 3, toolCalls: [{ id: 'pw', name: 'propose_verify', arguments: { command: 'make' } }] },
        { role: 'tool', toolName: 'propose_verify', toolCallId: 'pw', content: 'ok', ok: true, createdAt: 9e12 + 4, extra: { pruefbefehl: { befehl: 'make', gemerkt: false } } }] } }))
    }); await warte(30)
    const zeile = alle('.pg.chat .ln').at(-1)!
    expect(zeile.textContent).toBe('Gemerkt: npm test prüft dieses Projekt') // der verfallene Vorschlag steht nirgends
    await tipp(zeile); await bis(() => mit('.fe .pi', 'Ändern'))
    await tipp(mit('.fe .pi', 'Ändern'))
    const f = q<HTMLInputElement>('.fe input')!
    expect(f.value).toBe('npm test')
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(f, 'npm run pruef'); f.dispatchEvent(new Event('input', { bubbles: true })) })
    await tipp(mit('.fe .pi', 'Speichern')); await bis(() => q('.fe .p')?.textContent?.includes('npm run pruef'))
    await tipp(mit('.fe .pi', 'Vergessen')); await bis(() => uiStand().meldung?.knopf)
    expect(q('.fe .note')!.textContent).toContain('Inzwischen vergessen')
    await act(async () => { uiStand().meldung!.tun!() }); await bis(() => mit('.fe .pi', 'Vergessen'))
    expect(await getClient()!.call(CH.VERIFY_REMEMBERED)).toMatchObject([{ command: 'npm run pruef' }])
  })
  it('steht auch im Gedächtnis beim Projekt', async () => {
    await act(async () => { go('mem') }); await bis(() => mit('[data-ebene="mem"] .kg button', 'prüft dieses Projekt'))
    const z = mit('[data-ebene="mem"] .kg button', 'prüft dieses Projekt')!
    expect(z.closest('section')!.querySelector('.se')!.textContent).toBe('wetter-app')
    await tipp(z); await bis(() => mit('.fe .pi', 'Vergessen'))
    expect(q('.fe .p')!.textContent).toBe('npm test prüft dieses Projekt')
  })
})
