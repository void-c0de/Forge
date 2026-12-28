// @vitest-environment happy-dom
// Welle 74, Teil „Liste“: Angefangene neue Chats ueberleben den Neustart - Text, Projekt, selbst gewaehlte Ordner und ihr Platz in der Leiste.
// Oberflaeche mit Mock-API, gespeichert mit dem echten Code des Hauptprozesses in einem Temp-Ordner. „Neustart“ = alles neu laden. Erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Entwurf } from '../src/core/types'

vi.mock('../src/main/settings', async () => { const { writeFileSync: w } = await import('node:fs'); return { writeJsonAtomic: (p: string, d: unknown) => w(p, JSON.stringify(d)) } })
import { ENTWUERFE_DATEI, EntwurfSpeichernSchema, ladeEntwuerfe, speichereEntwurf } from '../src/main/entwuerfe'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const A = '/home/demo/projekte/wetter', B = '/home/demo/projekte/notizen'
let dir = '', store: typeof import('../src/renderer/src/state/store'), neu: typeof import('../src/renderer/src/state/neuer-chat'), ordner: typeof import('../src/renderer/src/state/ordner'), zitate: typeof import('../src/renderer/src/state/zitate')
let zu: () => Promise<void> = async () => undefined
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const tut = (f: () => unknown, ms = 5): Promise<void> => act(async () => { await f(); await new Promise((r) => setTimeout(r, ms)) })
const feld = (): HTMLTextAreaElement => $('.composer textarea') as HTMLTextAreaElement
const tippe = (t: string, ms = 350): Promise<void> => tut(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(feld(), t); feld().dispatchEvent(new Event('input', { bubbles: true })) }, ms)
const neue = (): [string, string][] => [...document.querySelectorAll<HTMLElement>('.sb-item[data-id^="entwurf:"]')].map((e) => [e.closest('.sb-proj')!.querySelector('.pj-name')!.textContent!, e.dataset.id!])
const datei = (): Record<string, Entwurf> => { try { return JSON.parse(readFileSync(join(dir, ENTWUERFE_DATEI), 'utf8')) as Record<string, Entwurf> } catch { return {} } }

async function starte(): Promise<void> {
  await zu()
  vi.resetModules()
  const { getApi } = await import('../src/renderer/src/state/api')
  store = await import('../src/renderer/src/state/store')
  neu = await import('../src/renderer/src/state/neuer-chat')
  ordner = await import('../src/renderer/src/state/ordner')
  zitate = await import('../src/renderer/src/state/zitate')
  const React = await import('react'), { createRoot } = await import('react-dom/client'), { default: App } = await import('../src/renderer/src/App')
  const api = getApi() as unknown as Record<string, unknown> & ReturnType<typeof getApi>
  api['drafts'] = { load: async () => ladeEntwuerfe(dir, () => true), save: async (o: unknown) => { const { id, ...e } = EntwurfSpeichernSchema.parse(o); speichereEntwurf(dir, id, e) } }
  const liste = api.projects.list
  api.projects.list = async () => [A, B, ...(await liste())]
  document.body.innerHTML = '<div id="root"></div>'
  const root = createRoot($('#root')!)
  await act(async () => { root.render(React.createElement(App)) })
  await vi.waitFor(() => { if (!$('.sb-item.active')) throw new Error('lädt noch') }, { timeout: 15_000 }) // unter Last dauert das Laden
  zu = async () => { await act(async () => { window.dispatchEvent(new Event('pagehide')) }); await act(async () => root.unmount()); window.dispatchEvent(new Event('pageshow')); zu = async () => undefined }
}
beforeEach(async () => { Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true }); localStorage.clear(); dir = mkdtempSync(join(tmpdir(), 'forge-neustart-')); await starte() })
afterEach(async () => { await zu(); rmSync(dir, { recursive: true, force: true }) })

describe('Neustart mit angefangenen neuen Chats', () => {
  it('Text und Platz kommen wieder, auch das zuletzt Getippte und nach dem Umziehen; keine Kennung doppelt', async () => {
    await tut(() => neu.neuerChat(null)); await tippe('halber Text ohne Projekt')
    await tut(() => neu.neuerChat(null)) // derselbe leere Ort: bleibt einer
    await tut(() => neu.neuerChat(A)); await tippe('halber Text im Wetter')
    await tut(() => ordner.waehleProjekt(B)) // zieht um, ohne dass noch etwas getippt wird
    await tippe('halber Text in den Notizen', 0) // und sofort geschlossen
    await tut(() => undefined, 0)
    await starte()
    const da = neue()
    expect(da.map((x) => x[0])).toEqual(['notizen', 'Ohne Projekt'])
    expect(new Set(da.map((x) => x[1])).size).toBe(2)
    await tut(() => neu.oeffneEntwurf(da[0]![1])); expect(feld().value).toBe('halber Text in den Notizen')
    expect(store.getState().draftCwd).toBe(B)
    await tut(() => neu.oeffneEntwurf(da[1]![1])); expect(feld().value).toBe('halber Text ohne Projekt')
    await tut(() => neu.neuerChat(A))
    expect(new Set(neue().map((x) => x[1])).size).toBe(3)
  })
  it('selbst gewählte Ordner kommen wieder, auch ohne Text; ein ganz leerer neuer Chat nicht', async () => {
    await tut(() => neu.neuerChat(B))
    await tut(() => neu.neuerChat(null))
    await tut(() => ordner.dazu([{ path: '/home/demo/bilder' }, { path: '/home/demo/texte' }]))
    await starte()
    expect(neue().map((x) => x[0])).toEqual(['Ohne Projekt'])
    await tut(() => neu.oeffneEntwurf(neue()[0]![1]))
    expect(ordner.ordnerStand().entwurf).toEqual([{ path: '/home/demo/bilder', access: 'aendern' }, { path: '/home/demo/texte', access: 'lesen' }])
    // Ordner wieder heraus bzw. Zeile geloescht: nach dem naechsten Neustart ist nichts mehr da
    await tut(() => neu.entwurfWeg(neue()[0]![1]))
    await starte()
    expect(neue()).toEqual([])
    expect(datei()).toEqual({})
  })
  it('abgeschickt: der Entwurf ist weg und kommt nicht wieder', async () => {
    await tut(() => neu.neuerChat(null)); await tippe('Schreib ein Gedicht')
    await tut(() => store.send('Schreib ein Gedicht'), 30)
    await tut(() => undefined, 350)
    await starte()
    expect(neue()).toEqual([])
  })
  it('großer eingefügter Text: nach dem Neustart steht er ganz da, nicht nur sein Platzhalter', async () => {
    const lang = Array.from({ length: 60 }, (_x, i) => `Erfundene Zeile ${i}`).join('\n')
    await tut(() => neu.neuerChat(null)); await tippe('Fasse zusammen: ', 0)
    const e = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { files: [], items: [], types: ['text/plain'], getData: () => lang } })
    await tut(() => { feld().selectionStart = feld().selectionEnd = feld().value.length; feld().dispatchEvent(e) }, 350)
    expect(feld().value).not.toContain('Erfundene Zeile 5\n')
    await starte()
    await tut(() => neu.oeffneEntwurf(neue()[0]![1]))
    expect(feld().value).toContain(lang)
  })
  it('zieht ein neuer Chat an einen Ort, an dem schon einer mit Zitat oder Ordnern liegt, bleiben beide', async () => {
    await tut(() => neu.neuerChat(null)); await tut(() => ordner.dazu([{ path: '/home/demo/bilder' }]))
    await tut(() => neu.neuerChat(B))
    await tut(() => { zitate.legeZitat({ id: 'z', art: 'antwort', text: 'Erfunden' } as never) })
    await tut(() => neu.neuerChat(A)); await tut(() => ordner.waehleProjekt(B))
    expect(neue().map((x) => x[0]).sort()).toEqual(['Ohne Projekt', 'notizen', 'notizen'])
    await tut(() => ordner.waehleProjekt(null))
    expect(neue()).toHaveLength(3)
  })
})
