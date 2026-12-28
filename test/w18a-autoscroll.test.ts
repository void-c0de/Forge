// Welle 18 Paket A: Mittelklick-Schnellscrollen - Blink-Schalter (main/blink.ts) und Ersatz im Renderer (lib/autoscroll.ts)
// ohne Electron/DOM: Attrappen fuer Fenster, Elemente und Bildwechsel. Der echte Ablauf im gebauten Electron steht in
// w18a-autoscroll-e2e.test.ts. Nur erfundene Daten.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeBlinkFeatures, applyBlinkFeatures, readUiFlag, MIDDLE_CLICK_FEATURE } from '../src/main/blink'
import { writePointer } from '../src/main/datadir'
import {
  autoscrollSpeed, DEAD_ZONE, MAX_SPEED, findScrollable, isAutoscrollBlocked, isEditableTarget, scrollDirection, installAutoscroll,
  type AutoscrollDeps, type ElLike, type MarkerLike, type NativeState
} from '../src/renderer/src/lib/autoscroll'
import { DEFAULT_SETTINGS, SettingsSchema } from '../src/core/types'

// ---------------------------------------------------------------------------
// Blink-Schalter (Main)
// ---------------------------------------------------------------------------
describe('Blink-Schalter MiddleClickAutoscroll', () => {
  it('fuehrt mit vorhandenen Merkmalen zusammen, nichts doppelt', () => {
    expect(mergeBlinkFeatures('', [MIDDLE_CLICK_FEATURE])).toBe('MiddleClickAutoscroll')
    expect(mergeBlinkFeatures(undefined, [MIDDLE_CLICK_FEATURE])).toBe('MiddleClickAutoscroll')
    expect(mergeBlinkFeatures('CSSPaintAPI, Foo', [MIDDLE_CLICK_FEATURE])).toBe('CSSPaintAPI,Foo,MiddleClickAutoscroll')
    expect(mergeBlinkFeatures('MiddleClickAutoscroll,Foo', [MIDDLE_CLICK_FEATURE])).toBe('MiddleClickAutoscroll,Foo')
  })

  const fakeCmd = (initial = ''): { getSwitchValue(n: string): string; appendSwitch(n: string, v?: string): void; calls: [string, string?][] } => {
    const values: Record<string, string> = { 'enable-blink-features': initial }
    const calls: [string, string?][] = []
    return { calls, getSwitchValue: (n) => values[n] ?? '', appendSwitch: (n, v) => { calls.push([n, v]); values[n] = v ?? '' } }
  }

  it('setzt den Schalter standardmaessig, behaelt fremde Merkmale; aus in den Einstellungen bzw. FORGE_BLINK_AUTOSCROLL=0 = nichts', () => {
    const base = mkdtempSync(join(tmpdir(), 'forge-w18a-blink-'))
    const cmd = fakeCmd('Foo')
    expect(applyBlinkFeatures(cmd, base, {})).toBe('Foo,MiddleClickAutoscroll')
    expect(cmd.calls).toEqual([['enable-blink-features', 'Foo,MiddleClickAutoscroll']])
    // Einstellung aus
    writeFileSync(join(base, 'settings.json'), JSON.stringify({ ui: { middleClickScroll: false } }))
    const off = fakeCmd()
    expect(applyBlinkFeatures(off, base, {})).toBeNull()
    expect(off.calls).toEqual([])
    // Fehlersuche/Test: Schalter weglassen
    const base2 = mkdtempSync(join(tmpdir(), 'forge-w18a-blink2-'))
    const env = fakeCmd()
    expect(applyBlinkFeatures(env, base2, { FORGE_BLINK_AUTOSCROLL: '0' })).toBeNull()
    expect(env.calls).toEqual([])
  })

  it('liest die Einstellung auch aus dem gemeinsamen Datenordner (Zeiger) und ist bei kaputter Datei an', () => {
    const base = mkdtempSync(join(tmpdir(), 'forge-w18a-ptr-'))
    const shared = mkdtempSync(join(tmpdir(), 'forge-w18a-shared-'))
    mkdirSync(shared, { recursive: true })
    writeFileSync(join(shared, 'settings.json'), JSON.stringify({ ui: { middleClickScroll: false } }))
    writePointer(base, shared)
    expect(readUiFlag(base, 'middleClickScroll', true)).toBe(false)
    const broken = mkdtempSync(join(tmpdir(), 'forge-w18a-kaputt-'))
    writeFileSync(join(broken, 'settings.json'), '{ kaputt')
    expect(readUiFlag(broken, 'middleClickScroll', true)).toBe(true)
    writeFileSync(join(broken, 'settings.json'), JSON.stringify({ ui: { middleClickScroll: 'ja' } }))
    expect(readUiFlag(broken, 'middleClickScroll', true)).toBe(true) // kein boolean -> Standard
  })

  it('Einstellung ui.middleClickScroll ist standardmaessig an, Editor-Befehl standardmaessig code', () => {
    expect(DEFAULT_SETTINGS.ui.middleClickScroll).toBe(true)
    expect(DEFAULT_SETTINGS.ui.editorCommand).toBe('code')
    expect(SettingsSchema.parse({ ui: { editorCommand: 42 } }).ui.editorCommand).toBe('code') // Unsinn -> Standard
    expect(SettingsSchema.parse({ ui: { editorCommand: '' } }).ui.editorCommand).toBe('') // leer = Standardprogramm
  })
})

// ---------------------------------------------------------------------------
// Ersatz im Renderer: reine Helfer
// ---------------------------------------------------------------------------
describe('Tempo und Ziele', () => {
  it('Tempo: Totzone, waechst mit dem Abstand, Vorzeichen, Obergrenze', () => {
    expect(autoscrollSpeed(0)).toBe(0)
    expect(autoscrollSpeed(DEAD_ZONE)).toBe(0)
    expect(autoscrollSpeed(-DEAD_ZONE)).toBe(0)
    const a = autoscrollSpeed(40)
    const b = autoscrollSpeed(120)
    expect(a).toBeGreaterThan(0)
    expect(b).toBeGreaterThan(a * 3)
    expect(autoscrollSpeed(-120)).toBe(-b)
    expect(autoscrollSpeed(100000)).toBe(MAX_SPEED)
    expect(autoscrollSpeed(Number.NaN)).toBe(0)
  })

  it('Richtung fuer Cursor/Anker', () => {
    expect(scrollDirection(0, 0)).toBe('')
    expect(scrollDirection(0, -50)).toBe('n')
    expect(scrollDirection(0, 50)).toBe('s')
    expect(scrollDirection(50, 50)).toBe('se')
    expect(scrollDirection(-50, -50)).toBe('nw')
    expect(scrollDirection(5, 5)).toBe('')
  })

  const el = (o: Partial<ElLike> & { sel?: string[] } = {}): ElLike & { ov?: string; ox?: string } => ({
    tagName: 'DIV', scrollTop: 0, scrollLeft: 0, scrollHeight: 100, scrollWidth: 100, clientHeight: 100, clientWidth: 100,
    closest: (s: string) => (o.sel ?? []).some((x) => s.split(',').map((p) => p.trim()).some((p) => p.startsWith(x))) ? {} : null,
    ...o
  })

  it('nie in Eingabefeldern, Links, Galaxie (canvas); normale Bereiche schon', () => {
    expect(isAutoscrollBlocked(el({ sel: ['textarea'] }))).toBe(true)
    expect(isAutoscrollBlocked(el({ sel: ['input'] }))).toBe(true)
    expect(isAutoscrollBlocked(el({ sel: ['a[href]'] }))).toBe(true)
    expect(isAutoscrollBlocked(el({ sel: ['canvas'] }))).toBe(true)
    expect(isAutoscrollBlocked(el({ isContentEditable: true }))).toBe(true)
    expect(isAutoscrollBlocked(null)).toBe(true)
    expect(isAutoscrollBlocked(el())).toBe(false)
    expect(isEditableTarget(el({ sel: ['textarea'] }))).toBe(true)
    expect(isEditableTarget(el({ sel: ['a[href]'] }))).toBe(false)
  })

  it('findet den naechsten scrollbaren Vorfahren (overflow auto/scroll und wirklich mehr Inhalt)', () => {
    const outer = el({ scrollHeight: 3000, clientHeight: 500 }) as ElLike & { ov: string }
    outer.ov = 'auto'
    const hidden = el({ scrollHeight: 3000, clientHeight: 500, parentElement: outer }) as ElLike & { ov: string }
    hidden.ov = 'hidden'
    const flat = el({ parentElement: hidden }) as ElLike & { ov: string }
    flat.ov = 'auto' // auto, aber nicht laenger als sichtbar
    const style = (e: ElLike): { overflowY: string; overflowX: string } => ({ overflowY: (e as { ov?: string }).ov ?? 'visible', overflowX: 'visible' })
    expect(findScrollable(flat, style)?.el).toBe(outer)
    expect(findScrollable(flat, style)).toMatchObject({ canY: true, canX: false })
    expect(findScrollable(el(), style)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Ersatz im Renderer: Steuerung mit Attrappen
// ---------------------------------------------------------------------------
interface Harness {
  deps: AutoscrollDeps
  fire(type: string, ev?: Partial<{ button: number; clientX: number; clientY: number; key: string; target: unknown; defaultPrevented: boolean }>): { prevented: boolean; stopped: boolean }
  frames(n: number, ms?: number): void
  timers(): void
  markers: (MarkerLike & { removed: boolean })[]
  shielded: unknown[]
  state: { native: NativeState; dir: string | null }
  advance(ms: number): void
  enabled: { v: boolean }
}

function harness(): Harness {
  const handlers = new Map<string, ((e: never) => void)[]>()
  let raf: ((t: number) => void)[] = []
  let tq: (() => void)[] = []
  let now = 1000
  const markers: (MarkerLike & { removed: boolean })[] = []
  const shielded: unknown[] = []
  const state = { native: 'unknown' as NativeState, dir: null as string | null }
  const enabled = { v: true }
  const deps: AutoscrollDeps = {
    addEventListener: (t, fn, c) => { const k = `${t}:${c}`; handlers.set(k, [...(handlers.get(k) ?? []), fn as never]) },
    removeEventListener: (t, fn, c) => { const k = `${t}:${c}`; handlers.set(k, (handlers.get(k) ?? []).filter((f) => f !== (fn as never))) },
    requestAnimationFrame: (fn) => { raf.push(fn); return raf.length },
    cancelAnimationFrame: () => { raf = [] },
    setTimeout: (fn) => { tq.push(fn); return 0 },
    now: () => now,
    style: (e) => ({ overflowY: (e as { ov?: string }).ov ?? 'visible', overflowX: 'visible' }),
    createMarker: () => {
      const m = { className: '', style: { left: '', top: '' }, innerHTML: '', removed: false, attrs: {} as Record<string, string>, remove() { this.removed = true }, setAttribute(n: string, v: string) { this.attrs[n] = v } }
      markers.push(m)
      return m
    },
    setRootState: (native, dir) => { state.native = native; state.dir = dir },
    enabled: () => enabled.v,
    shieldEditable: (t) => { shielded.push(t) }
  }
  return {
    deps, markers, shielded, state, enabled,
    fire(type, ev = {}) {
      const r = { prevented: false, stopped: false }
      const e = { type, button: 0, clientX: 0, clientY: 0, defaultPrevented: false, ...ev, preventDefault() { r.prevented = true; this.defaultPrevented = true }, stopPropagation() { r.stopped = true } }
      for (const c of [true, false]) for (const fn of handlers.get(`${type}:${c}`) ?? []) (fn as (x: typeof e) => void)(e)
      return r
    },
    frames(n, ms = 16) {
      for (let i = 0; i < n; i++) {
        now += ms
        const q = raf
        raf = []
        for (const f of q) f(now)
      }
    },
    timers() { const q = tq; tq = []; for (const f of q) f() },
    advance(ms) { now += ms }
  }
}

const scroller = (): ElLike & { ov: string } => ({ tagName: 'DIV', ov: 'auto', scrollTop: 0, scrollLeft: 0, scrollHeight: 5000, scrollWidth: 300, clientHeight: 400, clientWidth: 300, isConnected: true, closest: () => null })
const child = (parent: ElLike): ElLike => ({ tagName: 'P', parentElement: parent, scrollTop: 0, scrollLeft: 0, scrollHeight: 20, scrollWidth: 20, clientHeight: 20, clientWidth: 20, closest: () => null })

describe('Ersatz-Scrollen: Erkennung und Ablauf', () => {
  it('Chromium scrollt selbst (kein auxclick nach dem Mittelklick) -> works, Forge zeigt keinen Anker', () => {
    const h = harness()
    installAutoscroll(h.deps)
    const s = scroller()
    const down = h.fire('mousedown', { button: 1, clientX: 100, clientY: 100, target: child(s) })
    expect(down.prevented).toBe(false) // Chromium darf uebernehmen
    h.fire('mouseup', { button: 1, clientX: 100, clientY: 100 })
    h.timers()
    expect(h.state.native).toBe('works')
    expect(h.markers).toHaveLength(0)
    // naechster Mittelklick: Forge haelt sich ganz heraus
    expect(h.fire('mousedown', { button: 1, clientX: 100, clientY: 100, target: child(s) }).prevented).toBe(false)
    expect(h.markers).toHaveLength(0)
  })

  it('auxclick kommt (Chromium scrollt nicht) -> broken, Anker, Tempo nach Abstand, Esc beendet', () => {
    const h = harness()
    installAutoscroll(h.deps)
    const s = scroller()
    h.fire('mousedown', { button: 1, clientX: 100, clientY: 100, target: child(s) })
    h.fire('mouseup', { button: 1, clientX: 100, clientY: 100 })
    h.fire('auxclick', { button: 1, clientX: 100, clientY: 100 })
    h.timers()
    expect(h.state.native).toBe('broken')
    expect(h.markers).toHaveLength(1)
    expect(h.markers[0].style).toEqual({ left: '100px', top: '100px' })
    expect(h.markers[0].className).toContain('can-y')
    // in der Totzone: steht still
    h.fire('mousemove', { clientX: 104, clientY: 106 })
    h.frames(10)
    expect(s.scrollTop).toBe(0)
    // weit darunter: scrollt nach unten, weiter weg = schneller
    h.fire('mousemove', { clientX: 100, clientY: 160 })
    h.frames(30)
    const slow = s.scrollTop
    expect(slow).toBeGreaterThan(50)
    expect(h.state.dir).toBe('s')
    expect(h.markers[0].className).toContain('dir-s')
    h.fire('mousemove', { clientX: 100, clientY: 300 })
    h.frames(30)
    expect(s.scrollTop - slow).toBeGreaterThan(slow * 3)
    // nach oben
    const before = s.scrollTop
    h.fire('mousemove', { clientX: 100, clientY: 20 })
    h.frames(10)
    expect(s.scrollTop).toBeLessThan(before)
    // Esc beendet (und geht nicht an die Oberflaeche weiter)
    const esc = h.fire('keydown', { key: 'Escape' })
    expect(esc.prevented && esc.stopped).toBe(true)
    expect(h.markers[0].removed).toBe(true)
    const at = s.scrollTop
    h.frames(10)
    expect(s.scrollTop).toBe(at)
    expect(h.state.dir).toBeNull()
  })

  it('broken: gedrueckt halten und ziehen endet beim Loslassen; kurzer Klick scrollt bis zum naechsten Klick, der verschluckt wird', () => {
    const h = harness()
    installAutoscroll(h.deps)
    const s = scroller()
    // Erkennung
    h.fire('mousedown', { button: 1, clientX: 50, clientY: 50, target: child(s) })
    h.fire('mouseup', { button: 1 })
    h.fire('auxclick', { button: 1, clientX: 50, clientY: 50 })
    h.fire('keydown', { key: 'Escape' })
    // Halten + Ziehen
    const d = h.fire('mousedown', { button: 1, clientX: 100, clientY: 100, target: child(s) })
    expect(d.prevented).toBe(true) // Chromium kommt nicht dazwischen
    expect(h.markers).toHaveLength(2)
    h.fire('mousemove', { clientX: 100, clientY: 200 })
    h.frames(5)
    h.fire('mouseup', { button: 1, clientX: 100, clientY: 200 })
    expect(h.markers[1].removed).toBe(true)
    // Kurzer Klick: bleibt aktiv
    h.fire('mousedown', { button: 1, clientX: 100, clientY: 100, target: child(s) })
    h.advance(80)
    h.fire('mouseup', { button: 1, clientX: 101, clientY: 101 })
    expect(h.markers[2].removed).toBe(false)
    // Linksklick beendet; der Klick selbst wird nicht ausgeloest
    const left = h.fire('mousedown', { button: 0, clientX: 300, clientY: 300, target: child(s) })
    expect(left.prevented).toBe(true)
    expect(h.markers[2].removed).toBe(true)
    expect(h.fire('click', { button: 0 }).prevented).toBe(true)
    expect(h.fire('click', { button: 0 }).prevented).toBe(false) // nur genau einer
  })

  it('Mausrad und Fenster verlassen beenden; entferntes Element beendet von selbst', () => {
    const h = harness()
    installAutoscroll(h.deps)
    const s = scroller()
    h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: child(s) })
    h.fire('mouseup', { button: 1 })
    h.fire('auxclick', { button: 1, clientX: 10, clientY: 10 })
    h.fire('wheel')
    expect(h.markers[0].removed).toBe(true)
    h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: child(s) })
    h.fire('blur')
    expect(h.markers[1].removed).toBe(true)
    h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: child(s) })
    s.isConnected = false
    h.frames(2)
    expect(h.markers[2].removed).toBe(true)
  })

  it('Eingabefeld: nie Ersatz, Chromiums Scrollen wird fuer diesen Klick abgeschirmt (Einfuegen bleibt)', () => {
    const h = harness()
    installAutoscroll(h.deps)
    const s = scroller()
    const field: ElLike = { ...child(s), tagName: 'TEXTAREA', closest: (sel: string) => (sel.includes('textarea') ? {} : null) }
    const r = h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: field })
    expect(r.prevented).toBe(false) // Schreibmarke + Einfuegen (Linux) unberuehrt
    expect(h.shielded).toEqual([field])
    h.fire('mouseup', { button: 1 })
    h.fire('auxclick', { button: 1 })
    h.timers()
    expect(h.state.native).toBe('unknown') // Eingabefelder zaehlen nicht fuer die Erkennung
    expect(h.markers).toHaveLength(0)
  })

  it('Einstellung aus: Mittelklick ueber scrollbarem Bereich unterdrueckt auch Chromiums Scrollen, kein Anker', () => {
    const h = harness()
    installAutoscroll(h.deps)
    h.enabled.v = false
    const s = scroller()
    expect(h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: child(s) }).prevented).toBe(true)
    h.fire('mouseup', { button: 1 })
    h.fire('auxclick', { button: 1 })
    expect(h.markers).toHaveLength(0)
  })

  it('anderer Handler fängt den Mittelklick ab -> keine Wertung (bleibt unknown); dispose haengt alles ab', () => {
    const h = harness()
    const handle = installAutoscroll(h.deps)
    const s = scroller()
    h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: child(s), defaultPrevented: true })
    h.fire('mouseup', { button: 1 })
    h.fire('auxclick', { button: 1 })
    h.timers()
    expect(handle.state()).toEqual({ native: 'unknown', active: false })
    handle.dispose()
    h.fire('mousedown', { button: 1, clientX: 10, clientY: 10, target: child(s) })
    h.fire('mouseup', { button: 1 })
    h.fire('auxclick', { button: 1 })
    expect(handle.state().native).toBe('unknown')
    expect(h.markers).toHaveLength(0)
  })
})
