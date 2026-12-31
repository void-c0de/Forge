// @vitest-environment happy-dom
// Welle 91, Gegenprobe: Abstände wie im Entwurf „Am Eingabefeld“ und der Griff des Felds liegt nicht mehr auf dem Kopf der Karte.
// Echte Oberfläche gegen die Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getState, openSession, setStateForTests } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const lies = (p: string): string => readFileSync(join(__dirname, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const css = lies('../src/renderer/src/styles/composer.css')
const regel = (s: string): string => new RegExp(`(?:^|\\n)${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''

describe('Griff zum Höherziehen und Karte', () => {
  let root: Root
  beforeEach(async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
    localStorage.clear()
    setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, asks: [], permissions: [], toasts: [], steering: {}, queued: {}, tasks: {}, runNotes: {}, activeRunId: null, waitProgress: null, continueOffer: {}, mode: 'auto', panel: null })
    document.body.innerHTML = '<div id="root"></div>'
    root = createRoot(document.querySelector('#root')!)
    await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
    const id = getState().sessions.find((s) => s.id === 'mock-session-1')?.id ?? getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
    await act(async () => { await openSession(id) })
    await act(async () => { setStateForTests({ toasts: [], runs: [], hooksPrompt: null }) })
  })
  afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks() })

  it('die Karte steht unmittelbar vor dem Feld, auch mit wartenden Nachrichten; nur dann greift die Regel für den Griff', async () => {
    const sid = getState().session!.id
    await act(async () => {
      setStateForTests({
        activeRunId: 'r-1', runs: [{ runId: 'r-1', sessionId: sid, title: 'Erfunden', status: 'running', startedAt: Date.now() - 5000, verifyGreen: false }],
        tasks: { 'r-1': [{ id: 't0', title: 'Erfundene Etappe', status: 'running', files: [] }] },
        steering: { 'r-1': [{ id: 's1', text: 'Erfundener Hinweis' }] }, queued: { [sid]: [{ id: 1, text: 'Erfundene Nachricht', attachments: [], at: 1 }] }
      } as never)
    })
    const karte = document.querySelector('.stg')!
    expect(karte.nextElementSibling?.classList.contains('box')).toBe(true)
    expect(karte.nextElementSibling!.querySelector('.griff.oben')).not.toBeNull() // der Griff sitzt im Feld (Textfeld.tsx), nicht direkt darunter
  })
  it('mit Karte ragt der Griff nicht mehr über das Feld: der Kopf der Karte bleibt bis zum Rand anklickbar, der Strich bleibt auf dem Rand', () => {
    expect(lies('../src/renderer/src/styles/bausteine.css')).toMatch(/\.griff\.oben \{[^}]*top: -9px; height: 17px;/) // ohne Karte wie bisher
    expect(regel('.stg + .box .griff.oben')).toMatch(/top: 0; height: 8px;/)
    expect(regel('.stg + .box .griff.oben::after')).toMatch(/top: -2px;/) // -9 + 7 = -2: dieselbe Stelle wie ohne Karte
  })
})

describe('Abstände wie im Entwurf', () => {
  it('Kopf 44 px, Liste 2/6 px Luft, Fuß 6/8 px mit einem 36 px hohen Knopf', () => {
    expect(regel('.stg-zeile')).toMatch(/height: 44px;/)
    expect(regel('.etl')).toMatch(/padding: 2px 14px 6px;/)
    expect(regel('.et-z')).toMatch(/min-height: 34px;/)
    expect(regel('.stg-fuss')).toMatch(/padding: 6px 8px 8px 14px;/)
    expect(regel('.stg-fuss .sbtn')).toMatch(/height: 36px; padding: 0 12px; border-radius: var\(--r2\);/)
    expect(regel('.stg')).toMatch(/margin: 0 14px calc\(-1 \* var\(--r3\)\); padding-bottom: var\(--r3\);/)
  })
})
