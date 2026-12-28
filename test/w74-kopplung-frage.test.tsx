// @vitest-environment happy-dom
// Welle 74: Dialog am PC "<Gerät> möchte sich verbinden" - nur ein Mensch erlaubt, nichts ist vorgewaehlt, fremder Name bleibt Text.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { KopplungsFrage } from '../src/core/types'
import KopplungFrage from '../src/renderer/src/components/KopplungFrage'
import { getState } from '../src/renderer/src/state/store'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let melde: (f: KopplungsFrage | null) => void = () => undefined
let gilt = true
const antworten: unknown[] = []
const F: KopplungsFrage = { id: 'k1', geraet: '<img src=x> Handy 1', adresse: '192.168.178.31', code: '482913', bis: 0 }
;(window as unknown as { forge: unknown }).forge = {
  runs: { start: async () => ({}), onEvent: () => () => undefined },
  remote: { pairState: async () => null, onPairAsk: (cb: typeof melde) => { melde = cb; return () => undefined }, pairReply: async (o: unknown) => { antworten.push(o); return gilt } }
}
let root: Root
beforeEach(async () => {
  antworten.length = 0; gilt = true
  const h = document.createElement('div'); document.body.appendChild(h); root = createRoot(h)
  await act(async () => { root.render(<KopplungFrage />) })
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })
const zeige = async (f: KopplungsFrage | null): Promise<void> => { await act(async () => { melde(f) }) }
const klick = async (t: string): Promise<void> => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === t)!; await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)) }) }

const lies = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 1_550)) }) } // so lange ist "Erlauben" gesperrt

describe('Koppel-Frage am PC', () => {
  it('zeigt Geraet und Zahl als Text; kein Knopf hat den Fokus; Erlauben und Ablehnen antworten genau einmal', async () => {
    expect(document.querySelector('.kopplung')).toBeNull()
    await zeige(F)
    const d = document.querySelector('.kopplung')!
    expect(d.textContent).toContain('<img src=x> Handy 1 möchte sich verbinden')
    expect(d.textContent).toContain('Steht dort auch 482 913?')
    expect(d.querySelector('img')).toBeNull()
    expect(document.activeElement?.tagName).not.toBe('BUTTON')
    expect([...d.querySelectorAll('button')].map((b) => b.textContent).filter(Boolean)).toEqual(['Ablehnen', 'Erlauben']) // kein "immer"
    await lies()
    await klick('Erlauben')
    expect(antworten).toEqual([{ id: 'k1', erlauben: true }])
    expect(document.querySelector('.kopplung')).toBeNull()
    await zeige({ ...F, id: 'k2' })
    await klick('Ablehnen')
    expect(antworten[1]).toEqual({ id: 'k2', erlauben: false })
  })
  it('Doppelklick auf "Erlauben": die naechste Frage an derselben Stelle wird davon nicht erlaubt, Ablehnen geht sofort', async () => {
    await zeige(F)
    await klick('Erlauben') // zu frueh: gesperrt
    expect(antworten).toEqual([])
    await lies()
    await klick('Erlauben')
    await zeige({ ...F, id: 'untergeschoben', code: '111222' })
    await klick('Erlauben')
    expect(antworten).toEqual([{ id: 'k1', erlauben: true }])
    await klick('Ablehnen')
    expect(antworten[1]).toEqual({ id: 'untergeschoben', erlauben: false })
  })
  it('abgelaufen: Dialog verschwindet von selbst; zu spaet erlaubt: ehrlicher Hinweis', async () => {
    await zeige(F)
    await zeige(null)
    expect(document.querySelector('.kopplung')).toBeNull()
    gilt = false
    await zeige(F)
    await lies()
    await klick('Erlauben')
    expect(getState().toasts.at(-1)?.text).toMatch(/gilt nicht mehr/)
  })
  it('die App kann weder fragen lassen noch antworten', () => {
    for (const ch of [IPC.REMOTE_PAIR_STATE, IPC.REMOTE_PAIR_REPLY]) expect(ALLOWED_CALLS.has(ch)).toBe(false)
    expect(FORWARD_EVENTS.has(IPC.REMOTE_PAIR_ASK)).toBe(false)
  })
})
