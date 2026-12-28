// Welle 18 C (Oberflaeche): Doktor-Zeile mit Ampel und "Was tun?", Meldung verwaister Server, Hinweis "Weiter" nach Absturz bzw.
// Beenden und Vorschau der Datensicherung (nur Zaehlungen). Preload-API = Mock, nur erfundene Testdaten.
import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({ dismissed: [] as unknown[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.interrupted = async () => [{ runId: 'r-erfunden-18c', sessionId: 's-erfunden-18c', title: 'Erfundener Auftrag', startedAt: 1, reason: 'absturz', detectedAt: 2 }]
  api.runs.dismissInterrupted = async (o) => { h.dismissed.push(o); return [] }
  return { getApi: () => api, isMock: () => true }
})
import { loadInterruptedRuns, interruptedText, clearContinueOffer, getState } from '../src/renderer/src/state/store'
import { DoctorItemRow, Ampel, itemsOf } from '../src/renderer/src/components/DoctorDialog'
import { orphanNoticeText } from '../src/renderer/src/components/OrphanNotice'
import { previewLines, fmtSize } from '../src/renderer/src/components/BackupPane'
import type { BackupPreview, DoctorReport } from '../src/core/types'

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('Forge-Doktor (Anzeige)', () => {
  it('roter Punkt: "Was tun?" offen, Knopf Beenden; Ampel beschriftet', () => {
    const html = renderToStaticMarkup(<DoctorItemRow item={{ id: 'orphan-31337', group: 'dienste', label: 'Verwaister Modell-Server', level: 'error', detail: 'llama-server PID 31337', fix: 'Beenden gibt den Grafikspeicher frei.', action: { kind: 'kill-orphan', label: 'Beenden', pid: 31337 } }} onDone={() => undefined} />)
    expect(html).toContain('doc-item error')
    expect(html).toMatch(/<details[^>]*open/)
    expect(visibleText(html)).toContain('Was tun?')
    expect(visibleText(html)).toContain('Beenden')
    expect(renderToStaticMarkup(<Ampel level="gelb" />)).toContain('Ampel: Gelb')
    const report: DoctorReport = { at: 1, level: 'gruen', summary: '', items: [{ id: 'a', group: 'system', label: 'A', level: 'ok', detail: '' }, { id: 'b', group: 'server', label: 'B', level: 'ok', detail: '' }] }
    expect(itemsOf(report, 'system').map((i) => i.id)).toEqual(['a'])
  })

  it('Meldung verwaister Server nennt PID und Port', () => {
    expect(orphanNoticeText([{ pid: 31337, name: 'llama-server', port: 8099 } as never])).toMatch(/31337/)
  })
})

describe('Fortsetzen nach Absturz', () => {
  it('Hinweis "Weiter" in der Unterhaltung; Schliessen vergisst ihn auch im Hauptprozess', async () => {
    await loadInterruptedRuns()
    const offer = getState().continueOffer['s-erfunden-18c']
    expect(offer?.runId).toBe('r-erfunden-18c')
    expect(offer?.message).toContain('unerwartet beendet')
    expect(interruptedText({ title: '', reason: 'beendet' })).toMatch(/^Forge wurde geschlossen/)
    clearContinueOffer('s-erfunden-18c')
    expect(getState().continueOffer['s-erfunden-18c']).toBeUndefined()
    expect(h.dismissed).toEqual([{ sessionId: 's-erfunden-18c' }])
  })
})

describe('Datensicherung (Anzeige)', () => {
  it('Vorschau zeigt nur Zaehlungen, Groessen deutsch', () => {
    const p = { counts: { sessions: 3, memory: 1, learnedFiles: 2, globalRules: true, skills: 0, projects: 1, templates: 2, commandRules: 1, hookApprovals: 1, settings: true }, sameSessions: 1 } as unknown as BackupPreview
    const lines = previewLines(p)
    expect(lines[0]).toBe('3 Chats (1 davon gibt es hier schon)')
    expect(lines[1]).toBe('1 Eintrag im Gedächtnis, 2 gelernte Dateien, globale Regeln (FORGE.md)')
    expect(lines[3]).toBe('2 Vorlagen, 2 Freigaben')
    expect(lines[4]).toMatch(/ohne Token/)
    expect(fmtSize(512)).toBe('512 B')
    expect(fmtSize(1.5 * 1024 ** 2)).toBe('1,5 MB')
  })
})

describe('Befehls-Palette', () => {
  it('bietet "Forge-Doktor" an (oeffnet den Dialog)', async () => {
    const { extraPaletteItems } = await import('../src/renderer/src/lib/palette')
    const it2 = extraPaletteItems().find((i) => i.id === 'act:doctor')
    expect(it2?.label).toBe('Forge-Doktor')
    it2!.run()
    expect(getState().doctorOpen).toBe(true)
  })
})
