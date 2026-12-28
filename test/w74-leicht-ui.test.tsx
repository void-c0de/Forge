// @vitest-environment happy-dom
// Welle 74 (leicht): Oberflaeche zum festen Installieren (einzelne Forge.exe unter Windows) - Knopf in der Leiste, Karte, Zeile in den Einstellungen.
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { UmzugKarte, updatePill } from '../src/renderer/src/components/UpdateButton'
import type { UpdateStatus } from '../src/core/types'

const st = (x: Partial<UpdateStatus> = {}): UpdateStatus => ({
  current: { version: '0.1.0', build: 60, sha: 'a', commit: 'a', builtAt: '' }, platform: 'windows', dev: false, autoCheck: true, token: { set: true, encrypted: true }, phase: 'idle', available: null, lastCheckAt: 0, lastResult: 'aktuell', canInstall: true, umzug: { anbieten: true }, ...x
})
let root: Root | null = null
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = '' })
const zeig = (el: React.JSX.Element): HTMLElement => { const d = document.body.appendChild(document.createElement('div')); act(() => { root = createRoot(d); root.render(el) }); return d }
const knopf = (d: HTMLElement, text: string): HTMLButtonElement | undefined => [...d.querySelectorAll('button')].find((b) => b.textContent === text)

describe('Fest installieren', () => {
  it('Knopf in der Leiste: nur beim ersten Mal und waehrend es laeuft; ein echtes Update geht vor', () => {
    expect(updatePill(st()).kind).toBe('umzug')
    expect(updatePill(st({ umzug: { anbieten: false } })).kind).toBeNull()
    expect(updatePill(st({ umzug: undefined })).kind).toBeNull()
    expect(updatePill(st({ phase: 'downloading', progress: { received: 50, total: 100 }, umzug: { anbieten: false, laeuft: true } }))).toMatchObject({ kind: 'umzug', label: 'Lädt 50 %' })
    expect(updatePill(st({ available: { build: 61, sha: 'b', date: '', file: 'Forge.exe', size: 1, changes: [], olderOmitted: false, releaseUrl: '' } })).kind).toBe('update')
  })

  it('Karte: Installieren und Spaeter tun etwas; beim Laden nur Abbrechen; laeuft ein Auftrag, fragt sie', () => {
    const f = { onInstall: vi.fn(), onAfterRun: vi.fn(), onAskCancel: vi.fn(), onCancel: vi.fn(), onLater: vi.fn() }
    const d = zeig(<UmzugKarte u={st()} ask={false} {...f} />)
    act(() => knopf(d, 'Jetzt installieren')!.click())
    act(() => knopf(d, 'Später')!.click())
    expect([f.onInstall, f.onLater].map((x) => x.mock.calls.length)).toEqual([1, 1])
    act(() => root!.render(<UmzugKarte u={st({ phase: 'downloading', progress: { received: 1, total: 4 }, umzug: { anbieten: true, laeuft: true } })} ask={false} {...f} />))
    expect(d.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('25')
    expect(knopf(d, 'Jetzt installieren')).toBeUndefined()
    act(() => knopf(d, 'Abbrechen')!.click())
    expect(f.onCancel).toHaveBeenCalled()
    act(() => root!.render(<UmzugKarte u={st()} ask {...f} />))
    act(() => knopf(d, 'Nach dem Auftrag installieren')!.click())
    expect(f.onAfterRun).toHaveBeenCalled()
  })
})
