// @vitest-environment happy-dom
// Welle 85, Schritt 7: Oberfläche zum Gedächtnis - Filter „Gebaut“, Karte eines Arbeitsstands, „Chat gelöscht“, Knopf „Weiterbauen“
// (Anhang an genau einer Nachricht, Chat ohne Ordner im selben Arbeitsordner, kein neues Projekt), Schalter „In jedem Chat zeigen“,
// Vermerk „passt nicht mehr hinein“. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => { throw new Error('nicht im Test') }
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { getApi } from '../src/renderer/src/state/api'
import { getState, send, setStateForTests } from '../src/renderer/src/state/store'
import { leereWeiterbauFuerTests, weiterbauVon } from '../src/renderer/src/state/weiterbauen'
import Gedaechtnis from '../src/renderer/src/components/gedaechtnis/Gedaechtnis'
import { artVon } from '../src/renderer/src/components/gedaechtnis/art'
import { FILTER, gliedern, standZeilen } from '../src/renderer/src/components/gedaechtnis/daten'
import { eintragText, gedaechtnisAnhang, kennungen, ohnePlatz, UEBERBLICK_BENUTZER_MAX } from '../src/core/memory/uebersicht'
import { arbeitsordnerVon, createSession, listProjects, workspaceRoot } from '../src/main/sessions'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import type { MemoryPoint } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const A = 'C:\\Erfunden\\wetter'
const P = (id: string, o: Partial<MemoryPoint> = {}): MemoryPoint => ({ id, title: `Satz ${id}`, body: '', tags: [], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 0, ...o })
const WETTER = P('bbbbbb01', { title: 'Wetter-Verlauf', project: A, sessionId: 'chat-da', art: 'stand', updatedAt: Date.UTC(2026, 11, 28, 12), stand: { auto: true, dateien: ['src/verlauf.ts', 'src/zeit.ts'], ergebnisse: [{ am: 5, text: 'Stunden zählen jetzt richtig.', n: 2 }], start: 'npm run dev', pruefung: { befehl: 'npm test', gruen: true }, offen: ['Test für den Oktober'] } })
const CAFE = P('bbbbbb02', { title: 'Café-Webseite bauen', sessionId: 'chat-weg', art: 'stand', stand: { auto: true, ohneOrdner: true, ort: '/erfunden/workspace/2026-12-26/cafe', dateien: ['index.html'], ergebnisse: [{ am: 3, text: 'Startseite fertig.', n: 1 }], ende: 'abgebrochen' } })

describe('Daten für die Karte', () => {
  it('Arbeitsstand: eigene Art, eigener Filter, Zeilen nur aus Tatsachen', () => {
    expect(artVon(WETTER)).toEqual({ name: 'Gebaut', symbol: 'box' })
    expect(FILTER).toContain('Gebaut')
    const g = gliedern([P('aaaaaa01', { tags: ['regel'] }), WETTER, CAFE], { filter: 'Gebaut' })
    expect(g.gruppen.map((x) => [x.projekt, !!x.ohneOrdner, x.punkte.map((p) => p.id)])).toEqual([[null, true, ['bbbbbb02']], [A, false, ['bbbbbb01']]])
    expect(standZeilen(WETTER)).toEqual([['Stand', 'Stunden zählen jetzt richtig.'], ['Dateien', 'src/verlauf.ts, src/zeit.ts'], ['Offen', 'Test für den Oktober'], ['Start', 'npm run dev'], ['Prüfung', 'npm test, zuletzt grün']])
    expect(standZeilen(CAFE)).toEqual([['Stand', 'Startseite fertig.'], ['Nicht abgeschlossen', 'abgebrochen'], ['Ort', '/erfunden/workspace/2026-12-26/cafe'], ['Dateien', 'index.html']])
    expect(standZeilen(P('x'))).toEqual([])
  })
  it('ein Arbeitsstand ohne Ordner steht nicht unter „Überall“; die Suche findet ihn über eine Datei', () => {
    const g = gliedern([P('aaaaaa01'), CAFE], { q: 'index.html' })
    expect(g.gruppen).toHaveLength(1)
    expect(g.gruppen[0]!.ohneOrdner).toBe(true)
  })
  it('„passt nicht mehr hinein“: nur Einträge des Benutzers, die im Überblick keinen Platz mehr haben', () => {
    const lang = 'x'.repeat(UEBERBLICK_BENUTZER_MAX - 100)
    const punkte = [P('aaaaaa01', { art: 'benutzer', title: 'Erster', body: lang, createdAt: 1 }), P('aaaaaa02', { art: 'benutzer', title: 'Zweiter', body: 'y'.repeat(200), createdAt: 2 }), P('aaaaaa03', { art: 'benutzer', title: 'Kurz', createdAt: 3 }), P('aaaaaa04', { title: 'Notiz', body: lang })]
    expect([...ohnePlatz(punkte)]).toEqual(['aaaaaa02'])
    expect(ohnePlatz([WETTER, CAFE]).size).toBe(0)
  })
  it('Anhang von „Weiterbauen“ ist derselbe Text wie beim Nachlesen', () => {
    const alle = [WETTER, CAFE]
    const a = gedaechtnisAnhang(alle, 'bbbbbb02', () => false)!
    expect(a.name).toBe('Gedächtnis: Café-Webseite bauen')
    expect(a.path).toBe('gedaechtnis:bbbbbb02')
    expect(a.content).toBe(eintragText(CAFE, kennungen(alle).get('bbbbbb02')!, false))
    expect(a.content).toContain('Ordner nicht mehr da')
    expect(gedaechtnisAnhang(alle, 'gibtsnicht')).toBeNull()
  })
})

describe('Chat ohne Ordner im selben Arbeitsordner', () => {
  beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-w85-')) })
  afterEach(() => { rmSync(h.dir, { recursive: true, force: true }) })
  it('nimmt den vorhandenen Ordner unter workspace/, nie einen anderen, und legt kein Projekt an', () => {
    const alt = join(workspaceRoot(), '2026-12-26')
    mkdirSync(join(alt, 'cafe'), { recursive: true })
    expect(arbeitsordnerVon(join(alt, 'cafe'))).toBe(alt)
    expect(arbeitsordnerVon(alt)).toBe(alt)
    expect(arbeitsordnerVon(join(workspaceRoot(), '2026-01-01', 'weg'))).toBeNull() // gibt es nicht mehr
    expect(arbeitsordnerVon(workspaceRoot())).toBeNull()
    expect(arbeitsordnerVon(join(h.dir, 'sessions'))).toBeNull() // außerhalb von workspace/
    expect(arbeitsordnerVon('cafe')).toBeNull()
    const s = createSession('', 'auto', 'm', { arbeitsort: join(alt, 'cafe') })
    expect(s).toMatchObject({ cwd: alt, noFolder: true })
    expect(s.project).toBeUndefined()
    expect(listProjects()).toEqual([])
    const fremd = createSession('', 'auto', 'm', { arbeitsort: join(h.dir, 'sessions') })
    expect(fremd.cwd.startsWith(workspaceRoot())).toBe(true)
    expect(fremd.cwd).not.toBe(alt)
    expect(existsSync(fremd.cwd)).toBe(true)
  })
})

describe('Die Seite', () => {
  let host: HTMLDivElement
  let root: Root
  const $ = <T extends Element = HTMLElement>(s: string): T => document.querySelector<T>(s)!
  const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
  const zeile = (t: string): HTMLElement => alle('.gz').find((z) => z.querySelector('.tt')!.textContent === t)!
  const knopf = (t: string): HTMLElement => alle('button').find((b) => b.textContent === t)!
  const tut = (fn: () => unknown): Promise<void> => act(async () => { await fn(); await new Promise((r) => setTimeout(r, 5)) })
  const klick = (e: HTMLElement): Promise<void> => tut(() => e.click())
  const start = async (liste: MemoryPoint[]): Promise<void> => {
    const da = await getApi().memory.list()
    await getApi().memory.delete(da.map((p) => p.id))
    await getApi().memory.restoreAll!(structuredClone(liste))
    setStateForTests({ memory: await getApi().memory.list(), projects: [A], sessions: [{ id: 'chat-da', title: 'Zeitumstellung', cwd: A, updatedAt: 1, createdAt: 1 }], session: null, activeRunId: null, memoryOpen: true, memoryFocus: null, toasts: [], settings: structuredClone(DEFAULT_SETTINGS) })
    await tut(() => root.render(<Gedaechtnis />))
  }
  beforeEach(() => { leereWeiterbauFuerTests(); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
  afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); document.body.innerHTML = ''; vi.restoreAllMocks() })

  it('Karte unter „Gebaut“: Stand, Dateien, Offen, Start, Herkunft; kein Schalter, kein „Gilt für“', async () => {
    await start([WETTER, CAFE, P('aaaaaa01', { title: 'Kurz antworten', tags: ['regel'] })])
    await klick(knopf('Gebaut'))
    expect(alle('.gz .tt').map((e) => e.textContent)).toEqual(['Café-Webseite bauen', 'Wetter-Verlauf'])
    expect(alle('.gg').map((e) => e.textContent)).toEqual(['Ohne Projektordner gebaut1', 'wetter1'])
    await klick(zeile('Wetter-Verlauf'))
    const k = $('.det .mk')
    expect([...k.querySelectorAll('dt')].map((e) => e.textContent)).toEqual(['Stand', 'Dateien', 'Offen', 'Start', 'Prüfung'])
    expect(k.textContent).toContain('Aus „Zeitumstellung“')
    expect(k.textContent).not.toContain('Chat gelöscht')
    expect(k.querySelector('.switch')).toBeNull()
    expect(k.querySelector('[title="Gilt für"]')).toBeNull()
    expect([...k.querySelectorAll('.acts button')].map((e) => e.textContent)).toEqual(['Weiterbauen', 'Bearbeiten', 'Vergessen'])
    await klick(zeile('Wetter-Verlauf'))
    await klick(zeile('Café-Webseite bauen'))
    expect($('.det .mk').textContent).toContain('Chat gelöscht')
    expect($('.det .mk').textContent).toContain('Ohne Projektordner')
  })
  it('„Weiterbauen“: neuer Chat am Ort, der Eintrag hängt an genau einer Nachricht', async () => {
    await start([WETTER])
    await klick(zeile('Wetter-Verlauf'))
    await klick(knopf('Weiterbauen'))
    expect(getState().memoryOpen).toBe(false)
    expect(getState().session).toBeNull() // noch ein Entwurf: ohne Nachricht entsteht kein Chat
    expect(weiterbauVon()).toEqual({ id: 'bbbbbb01', titel: 'Wetter-Verlauf' })
    const anlegen = vi.spyOn(getApi().sessions, 'create')
    const starten = vi.spyOn(getApi().runs, 'start')
    await tut(() => send('Schreib den Test für den Oktober'))
    expect(anlegen.mock.calls[0]![0]).toMatchObject({ cwd: A, gedaechtnisEintrag: 'bbbbbb01' })
    expect(starten.mock.calls[0]![0]).toMatchObject({ userInput: 'Schreib den Test für den Oktober', gedaechtnisEintrag: 'bbbbbb01' })
    expect(getState().session!.messages.find((m) => m.role === 'user')!.attachments).toEqual(['Gedächtnis: Wetter-Verlauf'])
    expect(weiterbauVon()).toBeUndefined()
  })
  it('Eintrag ohne Ordner: der neue Chat hat keinen Ordner, der Hauptprozess bekommt nur die Kennung', async () => {
    await start([CAFE])
    await klick(zeile('Café-Webseite bauen'))
    await klick(knopf('Weiterbauen'))
    const anlegen = vi.spyOn(getApi().sessions, 'create')
    await tut(() => send('Bau das Kontaktformular fertig'))
    expect(anlegen.mock.calls[0]![0]).toMatchObject({ cwd: '', gedaechtnisEintrag: 'bbbbbb02' })
    expect(JSON.stringify(anlegen.mock.calls[0]![0])).not.toContain('workspace')
  })
  it('Schalter „In jedem Chat zeigen“: an, aus - auch bei einem älteren Eintrag, den Forge am Zeichen „regel“ erkennt', async () => {
    await start([P('aaaaaa01', { title: 'Notiz vom Handy' }), P('aaaaaa02', { title: 'Kurz antworten', tags: ['regel', 'stil'] })])
    expect(zeile('Kurz antworten').querySelector('.r')!.textContent).toBe('in jedem Chat')
    expect(zeile('Notiz vom Handy').querySelector('.r')!.textContent).toBe('nie')
    await klick(zeile('Notiz vom Handy'))
    const schalter = (): HTMLInputElement => $<HTMLInputElement>('.det .mk .switch')
    expect(schalter().checked).toBe(false)
    expect(schalter().closest('label')!.textContent).toBe('In jedem Chat zeigen')
    expect(schalter().closest('label')!.title.length).toBeGreaterThan(20) // Hilfetext
    await klick(schalter())
    expect(getState().memory.find((p) => p.id === 'aaaaaa01')!.art).toBe('benutzer')
    expect(zeile('Notiz vom Handy').querySelector('.r')!.textContent).toBe('in jedem Chat')
    await klick(schalter())
    expect(getState().memory.find((p) => p.id === 'aaaaaa01')!.art).toBeUndefined()
    await klick(zeile('Notiz vom Handy'))
    await klick(zeile('Kurz antworten'))
    expect(schalter().checked).toBe(true)
    await klick(schalter())
    expect(getState().memory.find((p) => p.id === 'aaaaaa02')).toMatchObject({ tags: ['stil'] })
    expect(zeile('Kurz antworten').querySelector('.r')!.textContent).toBe('nie')
  })
  it('Vermerk „passt nicht mehr hinein“ an der Zeile und auf der Karte', async () => {
    await start([P('aaaaaa01', { art: 'benutzer', title: 'Erster', body: 'x'.repeat(UEBERBLICK_BENUTZER_MAX - 50), createdAt: 1 }), P('aaaaaa02', { art: 'benutzer', title: 'Zweiter', body: 'y'.repeat(300), createdAt: 2 })])
    expect(zeile('Zweiter').querySelector('.r')!.textContent).toBe('passt nicht mehr hinein')
    expect(zeile('Erster').querySelector('.r')!.textContent).toBe('in jedem Chat')
    await klick(zeile('Zweiter'))
    expect($('.det .mk').textContent).toContain('Passt nicht mehr hinein')
  })
  it('unter der Liste steht, was ein neuer Chat bekommt', async () => {
    await start([WETTER])
    expect(document.body.textContent).toContain('Jeder neue Chat bekommt eine kurze Übersicht')
    expect(document.body.textContent).not.toContain('höchstens acht passende')
  })
})
