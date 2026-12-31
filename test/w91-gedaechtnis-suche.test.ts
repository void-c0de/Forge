// Welle 91: Das Modell sucht mit mehr Wörtern, als im Eintrag stehen („zuletzt gebaut GSAP Demo“) - der passende Eintrag kommt trotzdem gleich ganz.
import { describe, expect, it } from 'vitest'
import { leseGedaechtnis } from '../src/core/memory/uebersicht'
import type { MemoryPoint } from '../src/core/types'

const punkt = (id: string, title: string, body: string, updatedAt: number): MemoryPoint =>
  ({ id, title, body, tags: [], createdAt: updatedAt, updatedAt } as unknown as MemoryPoint)
const PUNKTE = [
  punkt('7a6f0001', 'GSAP Fullstack Demo', 'Start mit node server.js', 300),
  punkt('b1c20002', 'Wetter-Seite', 'Demo mit Balken', 200),
  punkt('c3d40003', 'Rechner', 'Taschenrechner in Python', 100)
]

describe('Gedächtnis-Suche mit überzähligen Wörtern', () => {
  it('der Eintrag mit den meisten Wörtern kommt ganz, ohne Fehler', () => {
    const r = leseGedaechtnis(PUNKTE, 'zuletzt gebaut GSAP Fullstack Demo')
    expect(r.ok).toBe(true)
    expect(r.gelesen).toEqual(['7a6f0001'])
    expect(r.output).toContain('node server.js')
    expect(r.output).toContain('Nicht alle Wörter')
  })
  it('gleich gut passende Einträge stehen als Liste da', () => {
    const r = leseGedaechtnis(PUNKTE, 'alte Demo')
    expect(r.ok).toBe(true)
    expect(r.gelesen).toEqual([])
    expect(r.output).toContain('GSAP Fullstack Demo')
    expect(r.output).toContain('Wetter-Seite')
    expect(r.output).not.toContain('Rechner')
  })
  it('passt kein Wort, kommt die Liste des Vorhandenen als Auskunft, nicht als Fehler', () => {
    const r = leseGedaechtnis(PUNKTE, 'Raumschiff')
    expect(r.ok).toBe(true)
    expect(r.gelesen).toEqual([])
    expect(r.output).toContain('Kein Eintrag mit „Raumschiff“')
    expect(r.output).toContain('Rechner')
  })
  it('kommen alle Wörter vor, bleibt alles wie bisher', () => {
    expect(leseGedaechtnis(PUNKTE, 'python rechner')).toMatchObject({ ok: true, gelesen: ['c3d40003'] })
    expect(leseGedaechtnis(PUNKTE, 'python rechner').output).not.toContain('Nicht alle Wörter')
  })
})
