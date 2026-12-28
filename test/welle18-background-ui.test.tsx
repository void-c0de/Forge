// Welle 18 (Paket D, Oberflaeche): "Mit Forge öffnen" -> neuer Chat-Entwurf im Ordner, Befehle aus dem Infobereich (laufenden
// Auftrag zeigen), leiser Ton beim Fertigwerden (nur ohne Fokus, Web Audio als Attrappe), Einstellungen → Darstellung →
// "Im Hintergrund" mit Hilfetexten, neue Einstellungen mit Standardwerten, Kanaele nicht im Fernzugriff.
// Preload-API = Mock, nur erfundene Ordner und Auftraege.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AppCommand, OpenFolderTake, RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({
  take: [] as OpenFolderTake[],
  takes: 0,
  cmd: null as null | ((c: AppCommand) => void),
  runEvent: null as null | ((e: RunEvent) => void)
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.background = {
    takeOpenFolder: async () => { h.takes++; return h.take.length ? h.take.shift()! : null },
    openWithStatus: async () => ({ platform: 'linux', available: true, enabled: true, installed: true, targets: ['Dolphin'], message: 'Eingetragen für Dolphin.' }),
    onCommand: (cb) => { h.cmd = cb; return () => undefined }
  }
  const onEvent = api.runs.onEvent.bind(api.runs)
  api.runs.onEvent = (cb) => { h.runEvent = cb; return onEvent(cb) }
  return { getApi: () => api, isMock: () => true }
})

import { getState, setStateForTests } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import {
  chimeFor, chimeOnEvent, CHIMES, CHIME_GAIN, handleAppCommand, openPendingFolder, playChime, resetBackgroundUiForTests, startBackground, type AudioLike
} from '../src/renderer/src/lib/background'
import { FeldZeile } from '../src/renderer/src/components/einstellungen/Einstellungen'
import { ORTE } from '../src/renderer/src/components/einstellungen/felder'
import { DEFAULT_SETTINGS, SettingsSchema } from '../src/core/types'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const done = (runId: string, status: 'success' | 'incomplete' | 'aborted'): RunEvent => ({ type: 'done', runId, status, finalMessage: '', verifyGreen: status === 'success' })
const ui = (over: Partial<typeof DEFAULT_SETTINGS.ui> = {}) => ({ ...DEFAULT_SETTINGS.ui, ...over })

/** Web-Audio-Attrappe: merkt sich Frequenzen, Lautstaerke-Verlauf und Start/Stopp. */
function fakeAudio(state = 'running') {
  const osc: { freq: number[]; start: number[]; stop: number[] }[] = []
  const gains: number[][] = []
  let resumed = 0
  const ctx: AudioLike = {
    currentTime: 10,
    state,
    destination: {},
    resume: async () => { resumed++ },
    createOscillator: () => {
      const o = { freq: [] as number[], start: [] as number[], stop: [] as number[] }
      osc.push(o)
      return { type: '', frequency: { setValueAtTime: (v: number) => { o.freq.push(v) } }, connect: () => undefined, start: (t: number) => { o.start.push(t) }, stop: (t: number) => { o.stop.push(t) } }
    },
    createGain: () => {
      const g: number[] = []
      gains.push(g)
      return { gain: { setValueAtTime: (v: number) => { g.push(v) }, exponentialRampToValueAtTime: (v: number) => { g.push(v) } }, connect: () => undefined }
    }
  }
  return { ctx, osc, gains, resumed: () => resumed }
}

beforeEach(() => {
  resetBackgroundUiForTests()
  h.take = []
  h.takes = 0
  setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: null, draftCwd: null, toasts: [], memoryOpen: false })
})

describe('Einstellungen: neue Felder', () => {
  it('Standardwerte: Symbol an, Schliessen in den Infobereich aus, Taskleiste an, Mit Forge öffnen aus, Ton aus', () => {
    expect(DEFAULT_SETTINGS.ui).toMatchObject({ trayIcon: true, closeToTray: false, taskbarProgress: true, openWithForge: false, doneSound: false })
    const old = SettingsSchema.parse({ ui: { fontSize: 14 } })
    expect(old.ui).toMatchObject({ fontSize: 14, trayIcon: true, closeToTray: false, openWithForge: false, doneSound: false })
    expect(SettingsSchema.parse({ ui: { closeToTray: true, doneSound: true } }).ui).toMatchObject({ closeToTray: true, doneSound: true })
  })
  it('neue Kanaele gehen nie ueber den Fernzugriff (nur lokale Fenster)', () => {
    for (const ch of [IPC.APP_TAKE_OPEN_FOLDER, IPC.OPEN_WITH_STATUS]) expect(ALLOWED_CALLS.has(ch)).toBe(false)
    expect(FORWARD_EVENTS.has(IPC.APP_COMMAND)).toBe(false)
  })
})

describe('Leiser Ton beim Fertigwerden', () => {
  it('nur mit Einstellung und ohne Fokus; fertig steigend, offen/Fehler fallend, Abbruch still', () => {
    const on = { doneSound: true }
    expect(chimeFor(done('r', 'success'), on, false)).toBe('success')
    expect(chimeFor(done('r', 'incomplete'), on, false)).toBe('other')
    expect(chimeFor(done('r', 'aborted'), on, false)).toBeNull()
    expect(chimeFor({ type: 'error', runId: 'r', message: 'kaputt', fatal: true }, on, false)).toBe('other')
    expect(chimeFor({ type: 'error', runId: 'r', message: 'Hinweis', fatal: false }, on, false)).toBeNull()
    expect(chimeFor(done('r', 'success'), on, true)).toBeNull() // Fenster im Fokus: du schaust ja hin
    expect(chimeFor(done('r', 'success'), { doneSound: false }, false)).toBeNull()
    expect(chimeFor(done('r', 'success'), {}, false)).toBeNull()
    expect(chimeFor({ type: 'token', runId: 'r', text: 'x', channel: 'content' }, on, false)).toBeNull()
  })
  it('Web Audio: zwei leise Sinus-Toene, Lautstaerke hoechstens CHIME_GAIN, ein AudioContext fuer alle', () => {
    const a = fakeAudio('suspended')
    let made = 0
    expect(playChime('success', () => { made++; return a.ctx })).toBe(true)
    expect(playChime('other', () => { made++; return a.ctx })).toBe(true)
    expect(made).toBe(1)
    expect(a.resumed()).toBe(2)
    expect(a.osc.map((o) => o.freq[0])).toEqual([...CHIMES.success, ...CHIMES.other].map((n) => n.freq))
    expect(CHIMES.success[1]!.freq).toBeGreaterThan(CHIMES.success[0]!.freq)
    expect(CHIMES.other[1]!.freq).toBeLessThan(CHIMES.other[0]!.freq)
    expect(Math.max(...a.gains.flat())).toBe(CHIME_GAIN)
    expect(CHIME_GAIN).toBeLessThanOrEqual(0.08)
    for (const o of a.osc) expect(o.stop[0]!).toBeGreaterThan(o.start[0]!)
    expect(Math.max(...a.osc.map((o) => o.stop[0]! - 10))).toBeLessThan(1) // kurz: unter einer Sekunde
  })
  it('ohne Audioausgabe: false statt Fehler', () => {
    expect(playChime('success', () => null)).toBe(false)
    resetBackgroundUiForTests()
    expect(playChime('success', () => { throw new Error('kein Audio') })).toBe(false)
  })
  it('hoechstens ein Ton je Lauf', () => {
    setStateForTests({ settings: { ...structuredClone(DEFAULT_SETTINGS), ui: ui({ doneSound: true }) } })
    const played: string[] = []
    const play = (k: string): boolean => { played.push(k); return true }
    expect(chimeOnEvent({ type: 'error', runId: 'r1', message: 'x', fatal: true }, false, play)).toBe('other')
    expect(chimeOnEvent(done('r1', 'incomplete'), false, play)).toBeNull()
    expect(chimeOnEvent(done('r2', 'success'), true, play)).toBeNull()
    expect(chimeOnEvent(done('r2', 'success'), false, play)).toBe('success')
    expect(played).toEqual(['other', 'success'])
  })
})

describe('"Mit Forge öffnen" in der Oberflaeche', () => {
  it('Ordner -> neuer Chat-Entwurf in diesem Ordner, Galaxie/Nutzung zu, Hinweis', async () => {
    const api = getApi()
    const s = await api.sessions.get((await api.sessions.list())[0]!.id)
    setStateForTests({ session: s, memoryOpen: true })
    h.take = [{ path: 'C:\\Users\\Erfunden\\Mein Projekt – Ä' }]
    expect(await openPendingFolder()).toBe(true)
    expect(getState().session).toBeNull()
    expect(getState().draftCwd).toBe('C:\\Users\\Erfunden\\Mein Projekt – Ä')
    expect(getState().memoryOpen).toBe(false)
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'success', text: 'Neuer Chat im Ordner „Mein Projekt – Ä“' })
  })
  it('Ordner fehlt -> Fehlermeldung; nichts offen -> nichts', async () => {
    h.take = [{ error: 'Ordner nicht gefunden: /home/erfunden/weg' }]
    expect(await openPendingFolder()).toBe(false)
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'error', text: 'Ordner nicht gefunden: /home/erfunden/weg' })
    expect(await openPendingFolder()).toBe(false)
    expect(getState().draftCwd).toBeNull()
  })
  it('Start: erst abonnieren, dann den Ordner vom Start abholen; danach kommen Befehle an', async () => {
    h.take = [{ path: '/home/erfunden/Start Ordner' }]
    await startBackground()
    expect(h.cmd).not.toBeNull()
    expect(h.runEvent).not.toBeNull()
    expect(getState().draftCwd).toBe('/home/erfunden/Start Ordner')
    await startBackground() // zweiter Aufruf (React StrictMode) abonniert nicht doppelt
    expect(h.takes).toBe(1)
    h.take = [{ path: '/home/erfunden/Zweiter Start' }]
    h.cmd!({ kind: 'openFolder' })
    await new Promise((r) => setTimeout(r, 5))
    expect(getState().draftCwd).toBe('/home/erfunden/Zweiter Start')
  })
  it('Klick auf den laufenden Auftrag im Infobereich zeigt seine Unterhaltung', async () => {
    const id = (await getApi().sessions.list())[0]!.id
    setStateForTests({ memoryOpen: true })
    await handleAppCommand({ kind: 'openSession', sessionId: id })
    expect(getState().session?.id).toBe(id)
    expect(getState().memoryOpen).toBe(false)
    await handleAppCommand({ kind: 'openSession', sessionId: 'gibt-es-nicht' })
    expect(getState().toasts.at(-1)?.kind).toBe('error')
    await handleAppCommand(null as never) // kaputte Nachricht wird ignoriert
  })
})

describe('Einstellungen: Infobereich, Taskleiste, Ton, „Mit Forge öffnen“', () => {
  const feld = (k: string): React.JSX.Element => { const f = ORTE.find((o) => (o.feld.art === 'block' ? `block:${o.feld.block}` : o.feld.key) === k)!.feld; return <FeldZeile f={f} /> }
  it('jede Zeile hat Namen und Hilfetext; weiterlaufen beim Schließen geht nur mit Symbol', () => {
    setStateForTests({ settings: { ...structuredClone(DEFAULT_SETTINGS), ui: ui() } })
    for (const [k, name] of [['ui.trayIcon', 'Symbol im Infobereich'], ['ui.closeToTray', 'Beim Schließen weiterlaufen'], ['ui.doneSound', 'Leiser Ton, wenn ein Auftrag fertig ist'], ['block:ton', 'Ton anhören'], ['block:oeffnenMit', 'Mit Forge öffnen'], ['ui.taskbarProgress', 'Fortschritt']]) {
      const html = renderToStaticMarkup(feld(k))
      expect(text(html)).toContain(name)
      expect(html).toMatch(/<small>[^<]{15,}/)
    }
    expect(renderToStaticMarkup(feld('ui.closeToTray'))).not.toContain('disabled=""')
    setStateForTests({ settings: { ...structuredClone(DEFAULT_SETTINGS), ui: ui({ trayIcon: false, closeToTray: true }) } })
    const zu = renderToStaticMarkup(feld('ui.closeToTray'))
    expect(zu).toMatch(/role="switch"[^>]*disabled=""/)
    expect(zu).not.toContain('checked=""')
    expect(text(zu)).toContain('Wirkt nur mit „Symbol im Infobereich“')
  })
})
