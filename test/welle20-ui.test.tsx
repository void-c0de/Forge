// @vitest-environment happy-dom
// Welle 20 (Oberflaeche): Endzeile mit Testprogrammen im Projekt; Einordnung der neuen Cache-Gruende
// ohne Server-Flags; App-Kopie fasst wie der Kern nur identische Befehle zusammen. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Endzeile } from '../src/renderer/src/components/schritte/Endzeile'
import { setStateForTests, getState } from '../src/renderer/src/state/store'
import { missHint } from '../src/renderer/src/lib/cache'
import * as core from '../src/core/review/loop-brake'
import * as app from '../mobile/src/lib/loop'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
async function menueDerEndzeile(strayFiles: Record<string, string[]>): Promise<{ host: HTMLElement; weg: () => void }> {
  setStateForTests({ strayFiles, session: { id: 's1', title: 't', cwd: '/p', messages: [], stats: null, runRecords: { r1: { status: 'success', endedAt: 1, added: 3, removed: 0 } } } as never })
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<Endzeile runId="r1" sessionId="s1" />) })
  await act(async () => { host.querySelector<HTMLElement>('.ep')!.click() })
  return { host: document.body, weg: () => { act(() => root.unmount()); document.body.innerHTML = '' } }
}

describe('Welle 20: Endzeile und Hinweise', () => {
  it('Testprogramme im Projekt: „⋯“ der Endzeile bietet sie zum Löschen an, nur auf Klick', async () => {
    const { host, weg } = await menueDerEndzeile({ r1: ['a.out', 'src/probe.o'] })
    const punkt = [...host.querySelectorAll<HTMLElement>('[role=menuitem]')].find((e) => /Testprogramme/.test(e.textContent ?? ''))!
    expect(punkt.textContent).toContain('2 Testprogramme löschen')
    expect(punkt.title).toContain('a.out')
    expect(getState().strayFiles.r1).toHaveLength(2) // nichts von selbst
    weg()
    const ohne = await menueDerEndzeile({})
    expect(ohne.host.textContent).not.toContain('Testprogramm')
    ohne.weg()
    setStateForTests({ strayFiles: {}, session: null })
  })

  it('Einordnung der Cache-Gründe nennt keine Server-Flags', () => {
    const e = missHint('Engine hat den Cache verworfen (Präfix unverändert, kein Forge-Zwischenaufruf dazwischen)')!
    expect(e).toContain('Server-Einstellungen bitte nicht ändern')
    expect(e).not.toMatch(/--cache|ttl/)
    expect(missHint('Chat-Vorlage hat die bisherigen Schritte neu gerendert (neue Benutzer-Nachricht nach Werkzeugschritten, ab Nachricht 2)')).toContain('nichts einzustellen')
  })

  it('App-Kopie: gleicher Schlüssel für identische Befehle wie am PC', () => {
    const samples: [string, Record<string, unknown>][] = [
      ['run_command', { command: "sed -i 's/a/b/'  t.cpp &&  g++ t.cpp" }], ['run_command', { command: "sed -i 's/a/c/' t.cpp && g++ t.cpp" }],
      ['edit_file', { path: 'a.ts', old_string: 'x  y', new_string: 'z' }], ['verify', { target: 'npm test' }], ['verify', {}]
    ]
    for (const [n, a] of samples) expect(app.exactCallKey(n, a)).toBe(core.exactCallKey(n, a))
  })
})
