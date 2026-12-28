// @vitest-environment happy-dom
// Umbau, Teil "Einstellungen": die uebrigen Fenster. Jedes nimmt den Fokus, haelt ihn, schliesst mit Esc und gibt ihn zurueck. Keine Emoji.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { openDoctor, openInitDialog, openKeywordHelp, openPalette, openShortcutsHelp, setStateForTests } from '../src/renderer/src/state/store'
import CommandPalette from '../src/renderer/src/components/CommandPalette'
import DoctorDialog from '../src/renderer/src/components/DoctorDialog'
import FeaturesDialog, { openFeatures } from '../src/renderer/src/components/FeaturesDialog'
import InitDialog from '../src/renderer/src/components/InitDialog'
import KeywordHelp from '../src/renderer/src/components/KeywordHelp'
import { NewsHost, openNews } from '../src/renderer/src/components/NewsButton'
import ShortcutsHelp from '../src/renderer/src/components/ShortcutsHelp'
import FrageHost, { fragen } from '../src/renderer/src/components/ui/Frage'
import { DEFAULT_SETTINGS } from '../src/preload/api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement
let root: Root
const tut = (fn: () => unknown): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, 20)) })
const fenster = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="dialog"]')
beforeEach(async () => {
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), toasts: [], paletteOpen: false, shortcutsOpen: false, keywordHelpOpen: false, initDraft: null })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await tut(() => root.render(<><button id="vorher">vorher</button><CommandPalette /><ShortcutsHelp /><KeywordHelp /><FeaturesDialog /><NewsHost /><DoctorDialog /><InitDialog /><FrageHost /></>))
})
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); document.body.innerHTML = '' })

const FENSTER: [string, () => unknown][] = [
  ['Befehls-Palette', () => openPalette(true)], ['Tastenkürzel', () => openShortcutsHelp(true)], ['Stichwörter', () => openKeywordHelp(true)], ['Was kann Forge?', () => openFeatures(true)],
  ['Neuigkeiten', () => openNews(true)], ['Forge-Doktor', () => openDoctor(true)],
  ['FORGE.md', () => openInitDialog({ sessionId: 's', cwd: 'C:\\Erfunden', path: 'C:\\Erfunden\\FORGE.md', exists: false, current: '', draft: '# Erfunden', verifyCommand: 'npm test' } as never)],
  ['Wirklich?', () => { void fragen({ titel: 'Wirklich?', text: 'Erfunden', ja: 'Ja' }) }]
]
describe('Fenster', () => {
  for (const [name, auf] of FENSTER) {
    it(`${name}: Fokus hinein, Esc schließt und gibt ihn zurück`, async () => {
      const vorher = document.getElementById('vorher')!
      vorher.focus()
      await tut(auf)
      const f = fenster()
      expect(f, name).not.toBeNull()
      expect(f!.contains(document.activeElement), `${name}: Fokus`).toBe(true)
      expect(f!.textContent).not.toMatch(/[\u{1F000}-\u{1FFFF}]/u)
      await tut(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
      expect(fenster(), `${name}: zu`).toBeNull()
      expect(document.activeElement).toBe(vorher)
    })
  }
  it('Rückfrage: Enter bzw. der Knopf sagt ja, Esc sagt nein', async () => {
    let r: boolean | undefined
    await tut(() => { void fragen({ titel: 'Weg damit?', ja: 'Löschen', weg: true }).then((x) => { r = x }) })
    expect(document.activeElement!.textContent).toBe('Löschen') // liegt schon im Fokus, Enter genuegt
    await tut(() => (document.activeElement as HTMLElement).click())
    expect(r).toBe(true)
    await tut(() => { void fragen({ titel: 'Noch einmal?', ja: 'Ja' }).then((x) => { r = x }) })
    await tut(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(r).toBe(false)
  })
  it('Rückfrage mit vorsicht („Wirklich ersetzen?“): der Fokus steht auf „Abbrechen“, ein Enter überschreibt nichts', async () => {
    let r: boolean | undefined
    await tut(() => { void fragen({ titel: 'Wirklich ersetzen?', ja: 'Ersetzen', weg: true, vorsicht: true }).then((x) => { r = x }) })
    expect(document.activeElement!.textContent).toBe('Abbrechen')
    await tut(() => (document.activeElement as HTMLElement).click())
    expect(r).toBe(false)
  })
})
