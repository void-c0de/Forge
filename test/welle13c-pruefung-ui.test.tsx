// Pruefung Welle 13c (Oberflaeche Desktop): altes "Weiter"-Angebot verschwindet nach einem spaeteren Laufende derselben Sitzung,
// "Prüfbefehl jetzt ausführen" mit Zeitlimit ist kein Rot, verify neutral mit Syntaxfehlern bleibt rot. Nur erfundene Testdaten.
import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({ onEvent: null as ((e: unknown) => void) | null, verifyOut: { ok: true, command: 'npm test', output: 'VERIFY GRÜN' } }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.verify.now = async () => h.verifyOut
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, runVerifyNow } from '../src/renderer/src/state/store'
import { Schritt } from '../src/renderer/src/components/schritte'

const session = {
  id: 's-erfunden-13c-pr', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-13c-pr', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 }], stats: null
}

describe('Store', () => {
  it('spaeteres Laufende derselben Sitzung (z. B. vom Handy fortgesetzt) nimmt das alte "Weiter"-Angebot zurueck', async () => {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    setStateForTests({
      session: session as never, activeRunId: null, toasts: [],
      runs: [{ runId: 'r-handy', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }],
      continueOffer: { [session.id]: { runId: 'r-alt', message: 'Rundenlimit erreicht' } }
    })
    const ev = (e: RunEvent): void => h.onEvent!(e)
    ev({ type: 'done', runId: 'r-handy', status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    expect(getState().continueOffer[session.id]).toBeUndefined()
  })

  it('"Prüfbefehl jetzt ausführen": Zeitlimit -> Hinweis "kein Rot" statt "rot"', async () => {
    setStateForTests({ session: session as never, toasts: [] })
    h.verifyOut = { ok: false, command: 'npm test', output: 'VERIFY ZEITLIMIT (nach 600 s) – kein Rot, Ergebnis unbekannt\nTIMEOUT nach 600s' }
    await runVerifyNow()
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'info' })
    expect(getState().toasts.at(-1)!.text).toContain('kein Rot')
    h.verifyOut = { ok: false, command: 'npm test', output: 'VERIFY ROT (exit 1)\nexit 1' }
    await runVerifyNow()
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'error' })
    expect(getState().toasts.at(-1)!.text).toContain('rot')
  })
})

describe('Prüfung ohne Prüfbefehl', () => {
  it('ohne Fehler still (nur Syntax geprüft), mit Syntaxfehlern rot', () => {
    const zeile = (aus: string, ok: boolean): string => renderToStaticMarkup(<Schritt call={{ id: 'c1', name: 'verify', arguments: {} }} zustand={ok ? 'gut' : 'fehler'} aus={aus} laufId={null} />)
    expect(zeile('VERIFY NEUTRAL – kein Prüfbefehl; Syntax geprüft: ok (1 Datei)', true)).toBe('')
    const bad = zeile('VERIFY NEUTRAL – kein Prüfbefehl; Syntax geprüft: Fehler (1 Datei)', false)
    expect(bad).toContain('class="r err"')
    expect(bad).toContain('Fehler')
  })
})
