// Welle 91: Eingebaute Beschleunigung des Modells (MTP, llama.cpp --spec-type draft-mtp) nur LESEN und im Doktor nennen.
// Erfundene Startbefehle, kein Server, kein Netz.
import { describe, expect, it } from 'vitest'
import { mtpStand, parseEngineCmd, type EngineInfo } from '../src/core/llm/engine'
import { mtpItem } from '../src/main/doctor'

const info = (cmd: string | null, mehr: Partial<EngineInfo> = {}): EngineInfo => ({ cmdKnown: cmd !== null, at: 1, ...(cmd === null ? {} : parseEngineCmd(cmd)), ...mehr })
const rep = { summary: 'Engine: erfunden.', template: 'Template-Selbsttest: ok.', ram: '' }

describe('Welle 91: --spec-type aus dem Startbefehl lesen', () => {
  it('beide Schreibweisen: getrennt und mit Gleichheitszeichen', () => {
    expect(parseEngineCmd('llama-server -m /m/q.gguf --spec-type draft-mtp --spec-draft-n-max 2 --parallel 1').specType).toBe('draft-mtp')
    expect(parseEngineCmd('llama-server -m /m/q.gguf --spec-type=draft-mtp').specType).toBe('draft-mtp')
    expect(parseEngineCmd('llama-server -m /m/q.gguf --spec-type "draft-mtp"').specType).toBe('draft-mtp')
    expect(parseEngineCmd('llama-server -m /m/q.gguf --spec-type=ngram-simple').specType).toBe('ngram-simple')
  })

  it('fehlt der Schalter, bleibt das Feld weg (kein erfundener Wert)', () => {
    expect(parseEngineCmd('llama-server -m /m/q.gguf --parallel 1')).toEqual({ parallel: 1 })
    expect(parseEngineCmd('llama-server --spec-type')).toEqual({}) // Schalter ohne Wert am Zeilenende
    expect(parseEngineCmd('llama-server --spec-type --parallel 1')).toEqual({ parallel: 1 }) // naechster Schalter ist kein Wert
  })

  it('mtpStand: an / aus / unbekannt', () => {
    expect(mtpStand(info('llama-server --spec-type draft-mtp'))).toBe('an')
    expect(mtpStand(info('llama-server --spec-type=ngram-simple,draft-mtp'))).toBe('an')
    expect(mtpStand(info('llama-server --spec-type none'))).toBe('aus')
    expect(mtpStand(info('llama-server -c 4096'))).toBe('aus')
    expect(mtpStand(info(null))).toBeUndefined() // Startbefehl nicht gemeldet
    expect(mtpStand(info('python strata.py serve', { strata: true }))).toBeUndefined() // andere Engine
    expect(mtpStand(undefined)).toBeUndefined()
  })
})

describe('Welle 91: Doktor-Zeile „Eingebaute Beschleunigung“', () => {
  it('aus: ruhige Auskunft (Info, kein „Was tun?“), ohne Behauptung über die Modelldatei', () => {
    const it1 = mtpItem({ ...rep, mtp: 'aus' })!
    expect(it1).toMatchObject({ id: 'mtp', group: 'server', level: 'info' })
    expect(it1.label).toBe('Eingebaute Beschleunigung (MTP)')
    expect(it1.detail).toMatch(/^Aus\b/)
    expect(it1.detail).toContain('--spec-type draft-mtp')
    expect(it1.detail).toMatch(/kann Forge nicht sehen/)
    expect(it1.detail).toMatch(/keine Störung/)
    expect(it1.fix).toBeUndefined()
  })

  it('an: Info mit dem gelesenen Schalter; weiter keine Behauptung über die Modelldatei', () => {
    const it1 = mtpItem({ ...rep, mtp: 'an', specType: 'draft-mtp' })!
    expect(it1.level).toBe('info')
    expect(it1.detail).toMatch(/^An\b/)
    expect(it1.detail).toContain('--spec-type draft-mtp')
    expect(it1.detail).toMatch(/kann Forge nicht sehen/)
    expect(it1.fix).toBeUndefined()
  })

  it('aus mit anderer Einstellung: der gelesene Wert wird genannt', () => {
    expect(mtpItem({ ...rep, mtp: 'aus', specType: 'ngram-simple' })!.detail).toContain('--spec-type ngram-simple')
  })

  it('unbekannt (Startbefehl nicht gemeldet, alte Hauptversion, Server aus): keine Zeile', () => {
    expect(mtpItem({ ...rep })).toBeNull()
    expect(mtpItem(null)).toBeNull()
  })
})
