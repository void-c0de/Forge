// Welle 91: Genauigkeit des Server-Zwischenspeichers (--cache-type-k/-v bzw. -ctk/-ctv) nur LESEN und anzeigen; gewarnt wird nur bei
// der gröbsten Stufe (q4) und nur im Doktor bzw. im Kontext-Fenster. Erfundene Startbefehle, kein Server, kein Netz.
import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import { cacheGenauigkeit, engineSummary, parseEngineCmd, type EngineInfo } from '../src/core/llm/engine'
import { cacheTypItem } from '../src/main/doctor'
import { EngineZeilen } from '../src/renderer/src/components/ContextMeter'

const info = (cmd: string | null, mehr: Partial<EngineInfo> = {}): EngineInfo => ({ cmdKnown: cmd !== null, at: 1, ...(cmd === null ? {} : parseEngineCmd(cmd)), ...mehr })
const rep = { summary: 'Engine: erfunden.', template: 'Template-Selbsttest: ok.', ram: '' }

describe('Welle 91: --cache-type-k/-v lesen (lange und kurze Schreibweise)', () => {
  it('lang, kurz, mit Gleichheitszeichen, Großschreibung', () => {
    expect(parseEngineCmd('llama-server --cache-type-k q8_0 --cache-type-v q8_0')).toEqual({ cacheTypK: 'q8_0', cacheTypV: 'q8_0' })
    expect(parseEngineCmd('llama-server -ctk q4_0 -ctv q4_0 -c 4096')).toEqual({ cacheTypK: 'q4_0', cacheTypV: 'q4_0', ctxSize: 4096 })
    expect(parseEngineCmd('llama-server --cache-type-k=Q8_0 -ctv=q4_1')).toEqual({ cacheTypK: 'q8_0', cacheTypV: 'q4_1' })
  })

  it('fehlende Angaben: Feld bleibt weg; -c wird nicht mit -ctk verwechselt', () => {
    expect(parseEngineCmd('llama-server -c 8192 --parallel 1')).toEqual({ ctxSize: 8192, parallel: 1 })
    expect(parseEngineCmd('llama-server -ctk q8_0')).toEqual({ cacheTypK: 'q8_0' })
    expect(parseEngineCmd('llama-server -ctk')).toEqual({})
    expect(parseEngineCmd('llama-server -ctk -ctv q8_0')).toEqual({ cacheTypV: 'q8_0' })
  })
})

describe('Welle 91: cacheGenauigkeit – Anzeige, grob nur bei q4', () => {
  it('nichts angegeben: volle Genauigkeit laut Standard, keine Warnung', () => {
    const g = cacheGenauigkeit(info('llama-server -c 4096'))!
    expect(g.grob).toBe(false)
    expect(g.text).toMatch(/nichts angegeben/)
    expect(g.text).toContain('f16')
  })
  it('q8: nur anzeigen', () => {
    const g = cacheGenauigkeit(info('llama-server -ctk q8_0 -ctv q8_0'))!
    expect(g).toEqual({ text: 'q8_0', grob: false })
  })
  it('q4 (auch nur an einer der beiden Stellen, auch q4_1 und iq4_nl): grob', () => {
    expect(cacheGenauigkeit(info('llama-server -ctk q4_0 -ctv q4_0'))).toEqual({ text: 'q4_0', grob: true })
    const halb = cacheGenauigkeit(info('llama-server -ctk q8_0 -ctv q4_1'))!
    expect(halb.grob).toBe(true)
    expect(halb.text).toBe('Schlüssel q8_0, Werte q4_1')
    expect(cacheGenauigkeit(info('llama-server --cache-type-v iq4_nl'))!.grob).toBe(true)
    expect(cacheGenauigkeit(info('llama-server --cache-type-v iq4_nl'))!.text).toBe('Schlüssel f16 (Standard), Werte iq4_nl')
  })
  it('andere Stufen (q5, f32, Tippfehler) werden nur gezeigt', () => {
    expect(cacheGenauigkeit(info('llama-server -ctk q5_1 -ctv q5_1'))).toEqual({ text: 'q5_1', grob: false })
    expect(cacheGenauigkeit(info('llama-server -ctk f32 -ctv f32'))!.grob).toBe(false)
    expect(cacheGenauigkeit(info('llama-server -ctk quark -ctv quark'))).toEqual({ text: 'quark', grob: false })
  })
  it('nicht feststellbar: Startbefehl nicht gemeldet, andere Engine, Server aus', () => {
    expect(cacheGenauigkeit(info(null))).toBeUndefined()
    expect(cacheGenauigkeit(info('python strata.py serve', { strata: true }))).toBeUndefined()
    expect(cacheGenauigkeit(undefined)).toBeUndefined()
  })
  it('die Kurzzeile der Engine-Werte bleibt, wie sie war (keine Warnung außerhalb von Doktor und Kontext-Fenster)', () => {
    expect(engineSummary(info('llama-server -ctk q4_0 -ctv q4_0'))).not.toMatch(/q4|Genauigkeit/)
  })
})

describe('Welle 91: Doktor-Zeile „Genauigkeit des Server-Zwischenspeichers“', () => {
  it('q8 bzw. Standard: Info ohne „Was tun?“', () => {
    const it1 = cacheTypItem({ ...rep, cacheTyp: 'q8_0', cacheTypGrob: false })!
    expect(it1).toMatchObject({ id: 'cachetyp', group: 'server', level: 'info', label: 'Genauigkeit des Server-Zwischenspeichers' })
    expect(it1.detail).toContain('q8_0')
    expect(it1.fix).toBeUndefined()
  })
  it('q4: gelb, mit dem Satz „spart Speicher, kostet … Genauigkeit“; Forge ändert nichts', () => {
    const it1 = cacheTypItem({ ...rep, cacheTyp: 'q4_0', cacheTypGrob: true })!
    expect(it1.level).toBe('warn')
    expect(it1.detail).toContain('q4_0')
    expect(it1.detail).toMatch(/spart Speicher, kostet bei langen Chats/)
    expect(it1.fix).toMatch(/Forge ändert nichts am Server/)
  })
  it('nicht feststellbar: keine Zeile', () => {
    expect(cacheTypItem({ ...rep })).toBeNull()
    expect(cacheTypItem(null)).toBeNull()
  })
})

describe('Welle 91: Kontext-Fenster zeigt die Genauigkeit', () => {
  it('q8: eine Zeile, keine Warnung', () => {
    const html = renderToStaticMarkup(<EngineZeilen engine={{ ...rep, cacheTyp: 'q8_0', cacheTypGrob: false }} />)
    expect(html).toContain('Genauigkeit des Server-Zwischenspeichers: q8_0')
    expect(html).not.toMatch(/kostet/)
  })
  it('q4: Zeile mit Warnsatz', () => {
    const html = renderToStaticMarkup(<EngineZeilen engine={{ ...rep, cacheTyp: 'q4_0', cacheTypGrob: true }} />)
    expect(html).toContain('Genauigkeit des Server-Zwischenspeichers: q4_0')
    expect(html).toMatch(/spart Speicher, kostet bei langen Chats/)
  })
  it('ohne Angabe (alte Hauptversion, Startbefehl nicht gemeldet): Zeile fehlt, der Rest steht wie bisher', () => {
    const html = renderToStaticMarkup(<EngineZeilen engine={rep} />)
    expect(html).not.toMatch(/Genauigkeit/)
    expect(html).toContain('Engine: Engine: erfunden.')
    expect(html).toContain('Template-Selbsttest: ok.')
  })
})
