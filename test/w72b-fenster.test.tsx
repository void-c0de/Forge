// @vitest-environment happy-dom
// Welle 72 B, Fenster und Kern-Bausteine: Tippen/Maus als echtes Signal, Vorwaermen nur beim Tippen, ehrliche Anzeige "vorgewärmt",
// Qualitaetsprofil Standard/Gründlich/Schnell, Strata ohne angenommenen RAM-Cache, einmalige Umstellung alter Einstellungen.
// Nur erfundene Testdaten; die Preload-API ist eine Attrappe.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrewarmResult } from '../src/core/types'

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], meta: [] as unknown[], result: { ok: true, promptTokens: 9000 } as PrewarmResult, gate: null as Promise<void> | null }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.prewarm = async (o) => { h.calls.push(o as Record<string, unknown>); if (h.gate) await h.gate; return h.result }
  api.sessions.setMeta = async (o) => { h.meta.push((o as { meta: unknown }).meta); return {} as never }
  return { getApi: () => api, isMock: () => true }
})
import { chatProfile, checkWarm, getState, onSlotDisplaced, PREWARM_DEBOUNCE_MS, prewarmKey, requestPrewarm, setChatProfile, setStateForTests } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { startActivityReports, ACTIVITY_THROTTLE_MS } from '../src/core/user-activity'
import { createIdleGate } from '../src/main/idle-gate'
import { DEFAULT_SETTINGS as CORE_DEFAULTS, migrateSettings, SETTINGS_VERSION, SettingsSchema } from '../src/core/types'
import { effectiveCacheRamMiB, engineSummary, ramNote, ramVerdict, type EngineInfo } from '../src/core/llm/engine'
import { forgetSlot, lastOnSlot, markSentAborted, onSlotChange, promptSegments, recordSentPrompt, releaseSlotOwner, resetKvRegistry, slotOwnerTag, type SlotChange } from '../src/core/llm/kvcache'
import { changeSummary, criticPrompt, splitKnownChanges } from '../src/core/review/critic'
import { ALLOWED_CALLS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

const session = { id: 's-72b', title: 'Erfunden', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: 'Frage', createdAt: 1 }], stats: null }
beforeEach(() => {
  vi.useFakeTimers()
  h.calls.length = 0
  h.meta.length = 0
  h.result = { ok: true, promptTokens: 9000 }
  h.gate = null
  resetKvRegistry()
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], prewarmed: null, draftCwd: null, draftProfile: null, mode: 'auto', model: 'm', toasts: [] })
})
afterEach(() => { vi.useRealTimers() })
const ablauf = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

describe('Punkt 1: echtes Aktivitaets-Signal', () => {
  it('5 Minuten tippen = alle 5 s eine Meldung (vorher 0); Maus zaehlt, ruhende Maus und automatisches Scrollen nicht', async () => {
    const got: boolean[] = []
    const off = startActivityReports(window, (typing) => got.push(typing))
    const feld = document.createElement('textarea')
    document.body.appendChild(feld)
    for (let i = 0; i < 150; i++) { feld.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); await ablauf(2000) }
    expect(got.length).toBeGreaterThanOrEqual(45)
    expect(got.length).toBeLessThanOrEqual(300_000 / ACTIVITY_THROTTLE_MS + 1)
    expect(got.every(Boolean)).toBe(true)
    got.length = 0
    await ablauf(ACTIVITY_THROTTLE_MS)
    const maus = (x: number): void => { const e = new Event('pointermove', { bubbles: true }); Object.assign(e, { screenX: x, screenY: 5 }); window.dispatchEvent(e) }
    maus(10)
    for (let i = 0; i < 20; i++) { maus(10); window.dispatchEvent(new Event('scroll')); await ablauf(1000) } // Inhalt laeuft unter der Maus durch
    expect(got).toEqual([])
    maus(11)
    expect(got).toEqual([false])
    window.dispatchEvent(new Event('wheel'))
    expect(got).toEqual([false]) // gedrosselt
    await ablauf(ACTIVITY_THROTTLE_MS)
    window.dispatchEvent(new Event('wheel'))
    expect(got).toEqual([false, false])
    off()
    await ablauf(ACTIVITY_THROTTLE_MS)
    window.dispatchEvent(new Event('wheel'))
    expect(got).toHaveLength(2)
    feld.remove()
  })

  it('Tippen wird auch gleich nach einer Mausbewegung gemeldet (/bg wartet nur auf Tipp-Pausen)', () => {
    const got: boolean[] = []
    const off = startActivityReports(window, (typing) => got.push(typing))
    window.dispatchEvent(new Event('pointerdown'))
    const feld = document.createElement('textarea')
    document.body.appendChild(feld)
    feld.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(got).toEqual([false, true])
    off()
    feld.remove()
  })

  it('die App darf den Kanal benutzen; nach einem langen Lauf beginnt die Zeit "weg" erst am Laufende', async () => {
    expect(ALLOWED_CALLS.has(IPC.USER_ACTIVITY)).toBe(true)
    let busy = true
    const g = createIdleGate({ idleMs: 180_000, busy: () => busy })
    let gerufen = 0
    g.onActivity(() => { gerufen++ })
    g.note()
    await ablauf(10 * 60_000) // Auftrag dauert 10 Minuten, der Benutzer sieht nur zu
    busy = false
    g.runEnded()
    expect(g.idle()).toBe(false)
    await ablauf(179_000)
    expect(g.idle()).toBe(false)
    await ablauf(1000)
    expect(g.idle()).toBe(true)
    expect(gerufen).toBe(1) // das Laufende ist keine Aktivitaet
  })
})

describe('Punkt 3: Fenster waermt nur beim Tippen', () => {
  it('Oeffnen fragt nur nach (open), Tippen waermt; derselbe Stand nur einmal', async () => {
    h.result = { ok: false, skipped: 'later' }
    checkWarm()
    await ablauf(PREWARM_DEBOUNCE_MS)
    expect(h.calls).toEqual([{ sessionId: 's-72b', mode: 'auto', model: 'm', open: true }])
    expect(getState().prewarmed).toBeNull()
    expect(getState().prewarmNote).toBeNull()
    h.result = { ok: true, promptTokens: 9000 }
    for (let i = 0; i < 5; i++) { requestPrewarm(); await ablauf(100) }
    await ablauf(PREWARM_DEBOUNCE_MS)
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]).toEqual({ sessionId: 's-72b', mode: 'auto', model: 'm' })
    expect(getState().prewarmed?.key).toBe(prewarmKey())
    requestPrewarm()
    await ablauf(PREWARM_DEBOUNCE_MS)
    expect(h.calls).toHaveLength(2)
  })

  it('Entwurf ohne Chat: Oeffnen fragt gar nicht; Tippen waehrend des Nachsehens geht nicht verloren', async () => {
    setStateForTests({ session: null, draftCwd: '/tmp/erfunden' })
    checkWarm()
    await ablauf(PREWARM_DEBOUNCE_MS)
    expect(h.calls).toEqual([])
    setStateForTests({ session: session as never, draftCwd: null })
    let weiter = (): void => undefined
    h.gate = new Promise<void>((r) => { weiter = r })
    h.result = { ok: false, skipped: 'later' }
    checkWarm(0)
    await ablauf(1)
    requestPrewarm(0)
    await ablauf(1)
    expect(h.calls).toHaveLength(1)
    h.gate = null
    weiter()
    await ablauf(5)
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]!.open).toBeUndefined()
  })

  it('"vorgewärmt" erlischt, wenn der Platz verdraengt wird (auch durch /bg aus demselben Chat) oder das Modell nach ttl entladen ist', async () => {
    h.result = { ok: true, promptTokens: 9000, ttlSec: 60 }
    requestPrewarm(0)
    await ablauf(1)
    expect(getState().prewarmed).not.toBeNull()
    onSlotDisplaced({ tag: 'bg:erfunden' })
    expect(getState().prewarmed).toBeNull()
    requestPrewarm(0)
    await ablauf(1)
    expect(getState().prewarmed).not.toBeNull()
    await ablauf(60_000)
    expect(getState().prewarmed).toBeNull()
  })
})

describe('Punkt 4: wem gehoert der Cache-Platz? (KV-Register)', () => {
  const segs = (...texte: string[]): ReturnType<typeof promptSegments> => promptSegments('m', '', [{ role: 'system', content: 'S'.repeat(8000) }, ...texte.map((t) => ({ role: 'user', content: t }))])
  const lang = 'x'.repeat(20_000)
  it('Fortsetzung laesst den Chat stehen; /bg mit gleichem System verdraengt ihn und meldet es; danach gehoert der Platz niemandem mehr', () => {
    const seen: SlotChange[] = []
    const off = onSlotChange((c) => seen.push(c))
    recordSentPrompt('srv', 'main:a', segs('eins', lang))
    recordSentPrompt('srv', 'Kritiker', segs('eins', lang, 'prüfe'))
    recordSentPrompt('srv', 'Lernen', segs('eins', lang, 'lerne'))
    expect(slotOwnerTag('srv')).toBe('main:a')
    expect(seen.map((c) => c.displaced)).toEqual([false, false, false])
    // kleiner Chat: mehr als die Haelfte (System + Werkzeuge) ist gleich - trotzdem ist sein Verlauf weg
    recordSentPrompt('srv', 'main:klein', segs('y'.repeat(6000)))
    recordSentPrompt('srv', 'bg:1', segs('Hintergrund'))
    expect(seen.at(-1)).toMatchObject({ tag: 'bg:1', displaced: true })
    expect(slotOwnerTag('srv')).toBe('bg:1')
    releaseSlotOwner('bg:1')
    expect(slotOwnerTag('srv')).toBeUndefined()
    off()
  })
  it('abgebrochener Aufruf und entladenes Modell: kein Besitzer', () => {
    const e = recordSentPrompt('srv', 'main:a', segs('eins', lang))
    markSentAborted(e)
    expect(slotOwnerTag('srv')).toBeUndefined()
    recordSentPrompt('srv', 'main:a', segs('eins', lang))
    forgetSlot('srv')
    expect([slotOwnerTag('srv'), lastOnSlot('srv')]).toEqual([undefined, undefined])
  })
})

describe('Punkt 5: Kritiker bekommt Namen statt Diff', () => {
  it('nur was noch im Verlauf steht; Geloeschtes und per Befehl Geaendertes bleibt als Diff', () => {
    const c = [{ path: 'a.ts', before: 'eins\n', after: 'eins\nzwei\n' }, { path: 'b.ts', before: 'x\n', after: null }, { path: 'c.ts', before: 'x\n', after: 'y\n' }]
    const r = splitKnownChanges(c, [{ name: 'edit_file', path: './a.ts' }, { name: 'write_file', path: 'b.ts' }], (a, b) => a.replace(/^\.\//, '') === b)
    expect(r.known.map((x) => x.path)).toEqual(['a.ts'])
    expect(r.unknown.map((x) => x.path)).toEqual(['b.ts', 'c.ts'])
    expect(r.known.map(changeSummary)).toEqual(['a.ts (+1/−0)'])
    const nurNamen = criticPrompt('Aufgabe', '', [], 1, 2, [], ['a.ts (+1/−0)'])
    expect(nurNamen).not.toContain('```diff')
    expect(criticPrompt('Aufgabe', '--- a\n+++ b', [], 1, 2, [], ['a.ts (+1/−0)'])).toContain('Weitere Änderungen dieses Laufs (Diff)')
  })
})

describe('Punkt 6: Strata', () => {
  const strata = { cmdKnown: true, at: 1, strata: true } as EngineInfo
  it('kein angenommener 8-GB-RAM-Cache; nur eine echte Messung zaehlt; Texte nennen keine erfundene Groesse', () => {
    expect(effectiveCacheRamMiB(strata)).toBeUndefined()
    expect(effectiveCacheRamMiB({ cmdKnown: true })).toBe(8192) // llama-server: unveraendert
    expect(effectiveCacheRamMiB({ ...strata, cacheRamMiB: 2048 })).toBe(2048) // meldet sie einen, gilt er
    expect(ramVerdict(strata, undefined, 50_000)).toBe('evicts')
    expect(ramVerdict(strata, { fitMax: 60_000 }, 50_000)).toBe('fits')
    expect(ramNote(strata, 'evicts', 50_000)).toBe('Strata meldet keinen RAM-Cache – der Verlauf (50k) wird neu eingelesen')
    expect(engineSummary(strata)).toContain('Strata (kein RAM-Cache gemeldet)')
    expect(engineSummary(strata)).not.toContain('8 GB')
  })
})

describe('Punkt 8: alte Einstellungen einmalig umstellen', () => {
  // so schreibt Forge die Datei: alle Standardwerte ausgeschrieben
  const alt = (): Record<string, unknown> => { const s = structuredClone(CORE_DEFAULTS) as unknown as { settingsVersion: number; agent: Record<string, unknown> }; s.settingsVersion = 3; s.agent.criticSkipGreen = false; return s as unknown as Record<string, unknown> }
  it('Kritiker-Standard kommt an, sonst bleibt alles wie es war', () => {
    const vorher = alt()
    ;(vorher.agent as Record<string, unknown>).maxToolRounds = 40 // eigene Wahl unter Version 3 (vorher waere sie hier ueberschrieben worden)
    ;(vorher.agent as Record<string, unknown>).autoPruefer = false
    const s = SettingsSchema.parse(migrateSettings(vorher))
    expect(s.settingsVersion).toBe(SETTINGS_VERSION)
    expect(s.agent).toEqual({ ...(vorher.agent as object), criticSkipGreen: true })
    expect({ ...s, agent: null, settingsVersion: 0 }).toEqual({ ...vorher, agent: null, settingsVersion: 0 })
  })
  it('nur einmal: wer den Schalter danach ausmacht, behaelt das', () => {
    const s = SettingsSchema.parse(migrateSettings(alt()))
    const aus = { ...s, agent: { ...s.agent, criticSkipGreen: false } }
    expect(SettingsSchema.parse(migrateSettings(JSON.parse(JSON.stringify(aus)))).agent.criticSkipGreen).toBe(false)
    expect([SettingsSchema.parse({}).agent.criticSkipGreen, SettingsSchema.parse({}).agent.autoPruefer]).toEqual([true, true])
  })
})

/** Reihenfolge der Auswahl im Menü am Eingabefeld. */
const WEITER = { standard: 'gruendlich', gruendlich: 'schnell', schnell: 'standard' } as const

describe('Qualitaetsprofil: Standard / Gründlich / Schnell', () => {
  it('jede Stufe lässt sich wählen; „Gründlich“ wird ausdruecklich gespeichert, „Standard“ folgt der Einstellung', async () => {
    expect(chatProfile()).toBe('standard')
    await setChatProfile(WEITER[chatProfile()])
    expect(chatProfile()).toBe('gruendlich')
    await setChatProfile(WEITER[chatProfile()])
    expect(chatProfile()).toBe('schnell')
    await setChatProfile(WEITER[chatProfile()])
    expect(chatProfile()).toBe('standard')
    expect(h.meta).toEqual([{ profile: 'gruendlich' }, { profile: 'schnell' }, { profile: null }])
    setStateForTests({ settings: { ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, profile: 'schnell' } } })
    expect(chatProfile()).toEqual('schnell')
  })
})
