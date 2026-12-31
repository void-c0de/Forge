// @vitest-environment happy-dom
// Welle 92 (Schritt 26): Skills-Seite (Gedächtnis → Quellen) zeigt je Skill die Zahlen und die früheren Fassungen; „Zurückholen“ auf Klick,
// ohne Nachfrage, mit „Rückgängig“ in der Meldung (die Rücknahme ist selbst umkehrbar). Nur erfundene Daten (Demo-Daten des Mocks).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { getApi } from '../src/renderer/src/state/api'
import { getState, setStateForTests } from '../src/renderer/src/state/store'
import Quellen, { skillBenutzt } from '../src/renderer/src/components/gedaechtnis/Quellen'
import { DEFAULT_SETTINGS } from '../src/preload/api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Welle 92: Zahlen in einem Satz', () => {
  it('nie benutzt, nur geladen, mit Ausgang - einfache Worte, Einzahl und Mehrzahl', () => {
    expect(skillBenutzt(undefined)).toBe('Noch nie geladen.')
    expect(skillBenutzt({ geladen: 0, zuletzt: 0, gruen: 0, rot: 0 })).toBe('Noch nie geladen.')
    expect(skillBenutzt({ geladen: 1, zuletzt: 0, gruen: 0, rot: 0 })).toBe('1-mal geladen.')
    const s = skillBenutzt({ geladen: 7, zuletzt: Date.now(), gruen: 4, rot: 1 })
    expect(s).toMatch(/^7-mal geladen, zuletzt heute, \d\d:\d\d Uhr\. Aufträge damit: 4 mit grüner Prüfung beendet, 1 nicht fertig geworden\.$/)
    expect(skillBenutzt({ geladen: 2, zuletzt: 0, gruen: 0, rot: 3 })).toBe('2-mal geladen. Aufträge damit: 3 nicht fertig geworden.')
  })
})

describe('Welle 92: Skills-Seite', () => {
  let host: HTMLDivElement
  let root: Root
  const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
  const zeile = (t: string): HTMLElement => alle('.gz').find((z) => z.querySelector('.tt')!.textContent === t)!
  const tut = (fn: () => unknown): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, 5)) })
  const klick = (e: HTMLElement): Promise<void> => tut(() => e.click())
  beforeEach(async () => {
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    setStateForTests({ projects: ['C:\\Erfunden\\wetter'], toasts: [], settings: structuredClone(DEFAULT_SETTINGS) })
    await tut(() => root.render(<Quellen />))
    await vi.waitFor(() => expect(zeile('api-neu')).toBeTruthy())
  })
  afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); document.body.innerHTML = '' })

  it('aufgeklappt: Zahlen und frühere Fassungen; ein Skill ohne Fassungen zeigt keine Liste', async () => {
    await klick(zeile('api-neu'))
    const det = document.querySelector('.det')!
    expect(det.textContent).toContain('3-mal geladen')
    expect(det.textContent).toContain('2 mit grüner Prüfung beendet, 1 nicht fertig geworden')
    expect(det.textContent).toContain('Frühere Fassungen')
    expect(alle('.det button').filter((b) => b.textContent === 'Zurückholen').length).toBe(2)
    await klick(zeile('api-neu'))
    await klick(zeile('cmake-release'))
    expect(document.querySelector('.det')!.textContent).toContain('Noch nie geladen.')
    expect(document.querySelector('.det')!.textContent).not.toContain('Frühere Fassungen')
  })

  it('„Zurückholen“ ohne Nachfrage: Anleitung ist die alte, der Stand von eben ist eine neue Fassung, „Rückgängig“ holt ihn wieder', async () => {
    const vorher = await getApi().skills.read({ name: 'api-neu' })
    await klick(zeile('api-neu'))
    await klick(alle('.det button').filter((b) => b.textContent === 'Zurückholen')[1]!)
    await vi.waitFor(() => expect(getState().toasts.length).toBe(1))
    const nachher = await getApi().skills.read({ name: 'api-neu' })
    expect(nachher).not.toBe(vorher)
    expect(document.querySelector('.gskill')!.textContent).toBe(nachher)
    await vi.waitFor(() => expect(alle('.det button').filter((b) => b.textContent === 'Zurückholen').length).toBe(3))
    const t = getState().toasts.at(-1)!
    expect(t.text).toMatch(/^„api-neu“ ist wieder auf dem Stand von .+\. Der Stand von eben liegt bei den früheren Fassungen\.$/)
    expect(t.action!.label).toBe('Rückgängig')
    await tut(() => t.action!.run())
    await vi.waitFor(async () => expect(await getApi().skills.read({ name: 'api-neu' })).toBe(vorher))
  })
})
