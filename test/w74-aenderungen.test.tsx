// @vitest-environment happy-dom
// Welle 74: Reiter "Änderungen" - Summe, je Datei eine Zeile mit Unterschied, Datei und Auftrag zuruecksetzen (mit Rueckfrage), Commit,
// Sprung aus der Endzeile. Erfundene Daten, die Aufrufe zum Hauptprozess sind nachgebaut.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DEFAULT_SETTINGS, type Session } from '../src/preload/api'
import type { RunChanges } from '../src/core/types'
import Aenderungen, { alsDiff } from '../src/renderer/src/components/panel/Aenderungen'
import { fetchChanges, openChanges } from '../src/renderer/src/components/ChangesPanel'
import { getState, setStateForTests } from '../src/renderer/src/state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let stand: RunChanges
const calls: [string, unknown][] = []
const basis = (): RunChanges => ({
  runId: 'r1', sessionId: 's1', cwd: '/p', canUndo: true, undone: false,
  changes: [{ path: 'src/a.ts', kind: 'modified', backedUp: true, added: 14, removed: 8 }, { path: 'src/neu.ts', kind: 'created', backedUp: true, added: 25, removed: 0 }],
  git: { root: '/p', branch: 'main', head: 'a'.repeat(40), before: 'b', after: 'c', files: [{ path: 'src/a.ts', kind: 'modified' }], suggestion: 'Erfundene Änderung' } as RunChanges['git']
})
;(window as unknown as { forge: unknown }).forge = {
  runs: { start: async () => ({}), onEvent: () => () => undefined },
  changes: {
    get: async () => structuredClone(stand),
    fileCompare: async (o: { path: string }) => ({ runId: 'r1', path: o.path, kind: 'modified', before: 'eins\nzwei\ndrei\n', after: 'eins\nZWEI\ndrei\n', exists: true, conflict: false, restorable: true, truncated: false }),
    restoreFile: async (o: unknown) => { calls.push(['datei', o]); stand.changes = stand.changes.filter((c) => c.path !== (o as { path: string }).path); return structuredClone(stand) },
    undo: async (id: string) => { calls.push(['alles', id]); stand = { ...stand, undone: true, canUndo: false }; return structuredClone(stand) },
    gitCommit: async (o: unknown) => { calls.push(['commit', o]); stand.git = { ...stand.git!, committed: 'd'.repeat(40) }; return structuredClone(stand) }
  }
}
let host: HTMLDivElement
let root: Root
beforeEach(async () => {
  document.documentElement.dataset.anim = 'off'
  stand = basis(); calls.length = 0
  setStateForTests({ settings: DEFAULT_SETTINGS, runs: [], session: { id: 's1', title: 't', cwd: '/p', stats: null, messages: [{ role: 'user', content: 'Alt', createdAt: 1, runId: 'r0' }, { role: 'user', content: 'Bau das um', createdAt: 2, runId: 'r1' }, { role: 'user', content: 'Danke', createdAt: 3, runId: 'r2' }],
    runRecords: { r0: { status: 'success', endedAt: 1, added: 3, removed: 0 }, r1: { status: 'success', endedAt: 2, added: 39, removed: 8 }, r2: { status: 'success', endedAt: 3, added: 0, removed: 0 } } } as unknown as Session })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  await act(async () => { openChanges(); await fetchChanges('r1') })
  await act(async () => { root.render(<Aenderungen />) })
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })
const klick = async (el: Element | null | undefined): Promise<void> => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 0)) }) }
const knopf = (t: string): HTMLButtonElement | undefined => [...document.querySelectorAll('button')].find((b) => b.textContent === t)
const text = (s: string): string => (document.querySelector(s)?.textContent ?? '').replace(/\u00a0/g, ' ')

describe('Reiter Änderungen', () => {
  it('zeigt den juengsten Auftrag, der etwas geaendert hat (auch nach einem Neustart), mit Summe und Zeilen je Datei', async () => {
    expect(text('h3')).toBe('2 Dateien +39 −8')
    expect(document.querySelectorAll('.ges i').length).toBe(2)
    expect([...document.querySelectorAll('.file > button')].map((b) => b.textContent)).toEqual(['src/a.ts+14 −8', 'src/neu.ts+25'])
    await klick(document.querySelector('.auftrag'))
    expect([...document.querySelectorAll('[role^=menuitem]')].map((e) => e.textContent)).toEqual([expect.stringContaining('Bau das um'), expect.stringContaining('Alt')]) // ohne "Danke": nichts geaendert
  })
  it('Datei klappt den Unterschied mit Zeilennummern auf und laesst sich nach Rueckfrage zuruecksetzen', async () => {
    await klick(document.querySelector('.file > button'))
    expect(text('.dif .d')).toBe('2− zwei')
    expect(text('.dif .a')).toBe('2+ ZWEI')
    await klick(knopf('Datei zurücksetzen'))
    expect(calls).toEqual([]) // erst fragen
    expect(text('[role=alertdialog]')).toContain('src/a.ts wird auf den Stand vor dem Auftrag zurückgesetzt')
    await klick(knopf('Zurücksetzen'))
    expect(calls).toEqual([['datei', { runId: 'r1', path: 'src/a.ts', force: false }]])
    expect([...document.querySelectorAll('.file > button')].map((b) => b.textContent)).toEqual(['src/neu.ts+25', 'src/a.tszurückgesetzt'])
  })
  it('Sprung aus der Endzeile oeffnet die Datei; "Alles zurücksetzen" fragt vorher', async () => {
    await act(async () => { openChanges('r1', 'src/neu.ts'); await new Promise((r) => setTimeout(r, 0)) })
    expect([...document.querySelectorAll('.file > button')].map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    await klick(knopf('Alles zurücksetzen'))
    expect(text('[role=alertdialog]')).toContain('Alle 2 Dateien')
    expect(text('[role=alertdialog]')).toContain('Neu angelegte Dateien werden gelöscht')
    await klick(knopf('Zurücksetzen'))
    expect(calls).toEqual([['alles', 'r1']])
    expect(text('h3')).toBe('2 Dateien zurückgesetzt')
    expect(knopf('Alles zurücksetzen')).toBeUndefined()
  })
  it('Rückfragen mit der Tastatur: Fokus auf „Abbrechen“, Esc schließt nur sie und gibt den Fokus an den Knopf zurück', async () => {
    const weiter = vi.fn(); window.addEventListener('keydown', weiter)
    const esc = (): Promise<void> => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)) })
    for (const name of ['Alles zurücksetzen', 'Datei zurücksetzen']) {
      if (name === 'Datei zurücksetzen') await klick(document.querySelector('.file > button'))
      await klick(knopf(name))
      expect(document.activeElement?.textContent).toBe('Abbrechen')
      await esc()
      expect(document.querySelector('[role=alertdialog]')).toBeNull()
      expect(document.activeElement).toBe(knopf(name))
      await klick(knopf(name)); await klick(knopf('Abbrechen'))
      expect(document.activeElement).toBe(knopf(name))
    }
    expect(weiter).not.toHaveBeenCalled() // Esc hier schließt nicht auch noch das Seitenfenster
    window.removeEventListener('keydown', weiter)
    expect(calls).toEqual([])
  })
  it('Committen zeigt den Vorschlag und committet erst auf Knopfdruck', async () => {
    await klick(knopf('Committen'))
    expect(document.querySelector('textarea')!.value).toBe('Erfundene Änderung')
    expect(calls).toEqual([])
    await klick(knopf('Commit erstellen'))
    expect(calls).toEqual([['commit', { runId: 'r1', message: 'Erfundene Änderung' }]])
    expect(document.body.textContent).toContain('Festgehalten als Commit ddddddd')
  })
  it('alsDiff: nur geaenderte Stellen mit zwei Zeilen Umgebung', () => {
    const z = Array.from({ length: 20 }, (_, i) => `z${i + 1}`)
    const d = alsDiff({ path: 'a', kind: 'modified', before: z.join('\n'), after: z.map((x, i) => (i === 1 || i === 15 ? 'neu' : x)).join('\n'), truncated: false })
    expect([d.added, d.removed, d.lines.filter((l) => l.k === '…').length]).toEqual([2, 2, 1])
  })
})
void getState
