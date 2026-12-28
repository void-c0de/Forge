// Welle 33 Punkte 1-4: Vertrauensbericht kompakt - minimiert als Standard, auf-/zuklappbar, schliessbar und wieder aufrufbar,
// Zustand je Sitzung und Bericht gespeichert, Position beim geprueften Lauf, kein Hochspringen (PC und App). Nur erfundene Daten.
import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import PrueferCard from '../src/renderer/src/components/PrueferCard'
import { prueferIndex } from '../src/renderer/src/components/ChatView'
import { jumpLabel } from '../src/renderer/src/components/JumpToEnd'
import { setStateForTests } from '../src/renderer/src/state/store'
import { loadTrustView, onTrustView, saveTrustView, trustAlert, trustLine, trustViewKey } from '../src/renderer/src/lib/trust'
import { extraPaletteItems } from '../src/renderer/src/lib/palette'
import * as appTrust from '../mobile/src/lib/trust'
import { jumpLabel as appJumpLabel } from '../mobile/src/lib/chatcomfort'
import { endeVon, stuecke } from '../mobile/src/lib/stuecke'
import type { ChatMessage, TrustReport } from '../src/core/types'

const report: TrustReport = {
  task: 'Erfundene Aufgabe', at: 1700000000000, level: 'kompiliert', levelText: 'nur kompiliert/gestartet', summary: 'Kein unabhängiger Test belegt das Verhalten.',
  tests: 1, green: 0, red: 0, cases: 3, edgeCases: [], found: 0, fixed: 0, rounds: 0, verdicts: [], discarded: [],
  notChecked: Array.from({ length: 7 }, (_, i) => ({ what: `Punkt ${i}`, why: 'kein Werkzeug' })),
  checklist: Array.from({ length: 6 }, (_, i) => `Selbst ansehen ${i}`),
  files: [{ file: '.forge/pruefer/a.test.mjs', status: 'nicht_ausgefuehrt' }]
}

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string): string | null { return this.m.get(k) ?? null }
  setItem(k: string, v: string): void { this.m.set(k, v) }
}

beforeEach(() => {
  ;(globalThis as { localStorage?: unknown }).localStorage = new MemStorage()
})

describe('Welle 33: Vertrauensbericht kompakt (PC)', () => {
  it('eine Zeile als Standard, Kennzahlen kurz', () => {
    expect(trustLine(report)).toBe('Vertrauensbericht: nur kompiliert/gestartet · 0/1 grün · 6 selbst prüfen · 7 nicht geprüft')
    setStateForTests({ pruefer: { s1: { sessionId: 's1', runId: 'r1', trigger: 'knopf', phase: 'fertig', progress: '', round: 0, startedAt: 1, updatedAt: 1, report } } })
    const html = renderToStaticMarkup(<PrueferCard sessionId="s1" />)
    expect(html).toContain('trust-compact')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Unabhängig geprüft') // Welle 74: eine Schritt-Zeile wie jede andere
    expect(html).not.toContain('Selbst ansehen 0') // Inhalt erst nach dem Aufklappen
    expect(html).not.toContain('trust-alert')
  })

  it('aufgeklappt, zugeklappt und geschlossen - Zustand je Sitzung und Bericht gespeichert', () => {
    setStateForTests({ pruefer: { s1: { sessionId: 's1', runId: 'r1', trigger: 'knopf', phase: 'fertig', progress: '', round: 0, startedAt: 1, updatedAt: 1, report } } })
    const key = trustViewKey('s1', report.at)
    let calls = 0
    const off = onTrustView(() => { calls++ })
    saveTrustView(key, 'offen')
    let html = renderToStaticMarkup(<PrueferCard sessionId="s1" />)
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('Selbst ansehen 5')
    expect(html).toContain('Ausblenden')
    expect(html).not.toMatch(/\bverify\b/)
    saveTrustView(key, 'zu')
    expect(renderToStaticMarkup(<PrueferCard sessionId="s1" />)).not.toContain('Selbst ansehen 5')
    saveTrustView(key, 'geschlossen')
    html = renderToStaticMarkup(<PrueferCard sessionId="s1" />)
    expect(html).toBe('') // ausgeblendet; zurueck ueber „⋯“ der Endzeile bzw. Strg+K
    expect(calls).toBe(3)
    off()
    // anderer Bericht derselben Sitzung bzw. andere Sitzung: wieder minimiert
    expect(loadTrustView(trustViewKey('s1', report.at + 1))).toBe('zu')
    expect(loadTrustView(trustViewKey('s2', report.at))).toBe('zu')
    // ohne Speicher (privates Fenster): minimiert, kein Absturz
    expect(loadTrustView(key, null)).toBe('zu')
    expect(() => saveTrustView(key, 'offen', null)).not.toThrow()
  })

  it('Strg+K → „Vertrauensbericht“ öffnet ihn wieder', () => {
    setStateForTests({ session: { id: 's1' } as never, pruefer: { s1: { sessionId: 's1', runId: 'r1', trigger: 'knopf', phase: 'fertig', progress: '', round: 0, startedAt: 1, updatedAt: 1, report } } })
    saveTrustView(trustViewKey('s1', report.at), 'geschlossen')
    const it = extraPaletteItems().find((x) => x.id === 'act:trust')
    expect(it?.label).toBe('Vertrauensbericht')
    ;(globalThis as { document?: unknown }).document = { querySelector: () => null }
    it!.run()
    delete (globalThis as { document?: unknown }).document
    expect(loadTrustView(trustViewKey('s1', report.at))).toBe('offen')
    setStateForTests({ session: null, pruefer: {} })
    expect(extraPaletteItems().find((x) => x.id === 'act:trust')).toBeUndefined()
  })

  it('Rot oder „Prüfer konnte nicht testen“: Zeile farbig, bleibt aber zu', () => {
    const red = { ...report, red: 1, files: [{ file: '.forge/pruefer/a.test.mjs', status: 'rot' as const }] }
    expect(trustAlert(red)).toBe(true)
    expect(trustAlert({ ...report, level: 'pruefer_fehler' })).toBe(true)
    expect(trustAlert({ ...report, files: [{ file: 'x', status: 'manipuliert' }] })).toBe(true)
    expect(trustAlert(report)).toBe(false)
    setStateForTests({ pruefer: { s1: { sessionId: 's1', trigger: 'knopf', phase: 'fertig', progress: '', round: 0, startedAt: 1, updatedAt: 1, report: red } } })
    const html = renderToStaticMarkup(<PrueferCard sessionId="s1" />)
    expect(html).toContain('trust-alert')
    expect(html).toContain('aria-expanded="false"')
  })

  it('Position: unter der letzten Antwort des geprüften Laufs; unbekannt = am Ende', () => {
    const ends = new Map<number, string>([[2, 'r1'], [5, 'r2']])
    const roles = ['user', 'assistant', 'assistant', 'user', 'assistant', 'assistant']
    expect(prueferIndex(ends, roles, 'r1')).toBe(2)
    expect(prueferIndex(ends, roles, 'r2')).toBe(5)
    expect(prueferIndex(ends, roles, 'fremd')).toBeNull()
    expect(prueferIndex(ends, roles, undefined)).toBeNull()
    expect(prueferIndex(new Map([[3, 'r1']]), roles, 'r1')).toBeNull() // Lauf ohne Antwort
    const chat = readFileSync(join(process.cwd(), 'src/renderer/src/components/ChatView.tsx'), 'utf8')
    expect(chat).toContain('{prueferAt === idx && <PrueferCard')
    expect(chat).toContain('prueferAt === null && <PrueferCard')
  })

  it('kein Hochspringen: Mitscrollen hängt nicht am Prüfer, Knopf meldet „Prüfbericht da“', () => {
    expect(jumpLabel(0, false, 'Prüfbericht da')).toBe('Prüfbericht da')
    expect(jumpLabel(2, false, 'Prüfbericht da')).toBe('2 neue Nachrichten · Prüfbericht da')
    expect(jumpLabel(0, true, 'Prüfbericht da')).toBe('Neue Antwort')
    expect(jumpLabel(1, false)).toBe('1 neue Nachricht')
    const chat = readFileSync(join(process.cwd(), 'src/renderer/src/components/ChatView.tsx'), 'utf8')
    const deps = chat.match(/if \(el && stickRef\.current\) el\.scrollTop = el\.scrollHeight\n\s*\}, \[([^\]]*)\]/)?.[1] ?? ''
    expect(deps).not.toMatch(/pruefer|report/i)
    expect(chat).toContain("'Prüfbericht da'")
  })
})

describe('Welle 33: Vertrauensbericht kompakt (App)', () => {
  it('gleiche Zeile, gleiche Markierung, gleicher Speicher-Zustand', () => {
    expect(appTrust.trustLine(report)).toBe(trustLine(report))
    expect(appTrust.trustAlert({ ...report, red: 2 })).toBe(true)
    appTrust.saveTrustView(appTrust.trustViewKey('s9', 5), 'geschlossen')
    expect(appTrust.loadTrustView('s9:5')).toBe('geschlossen')
    expect(appJumpLabel(0, false, 'Prüfbericht da')).toBe('Prüfbericht da')
  })

  it('Position beim geprüften Lauf (nach dessen letztem Block)', () => {
    const msgs = [
      { role: 'user', content: 'a', createdAt: 1, runId: 'r1' },
      { role: 'assistant', content: 'erledigt', createdAt: 2 },
      { role: 'user', content: 'b', createdAt: 3, runId: 'r2' },
      { role: 'assistant', content: '## Fertig', createdAt: 4 }
    ] as ChatMessage[]
    const l = stuecke({ messages: msgs })
    expect(endeVon(l, 'r1')).toBe('t1')
    expect(endeVon(l, 'r2')).toBe('u2') // „## Fertig“ allein erscheint nicht: der Bericht steht hinter der Nachricht
    expect(endeVon(l, 'r3')).toBeNull()
    expect(endeVon(l, undefined)).toBeNull()
  })
})
