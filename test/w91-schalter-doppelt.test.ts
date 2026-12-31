// Welle 91 (Gegenprobe): Steht ein Schalter mehrfach im Startbefehl (in llama-swap üblich: Grundbefehl als Baustein, dahinter die
// Angaben des einzelnen Modells), gilt bei llama-server die letzte Angabe. Forge muss dieselbe lesen - sonst zeigt der Doktor eine
// Stufe, mit der der Server gar nicht rechnet, und die Warnung bei q4 fehlt oder kommt zu Unrecht.
import { describe, expect, it } from 'vitest'
import { cacheGenauigkeit, mtpStand, parseEngineCmd } from '../src/core/llm/engine'

const lies = (cmd: string): ReturnType<typeof parseEngineCmd> & { cmdKnown: true } => ({ ...parseEngineCmd(cmd), cmdKnown: true })

describe('Welle 91 Gegenprobe: doppelte Schalter - die letzte Angabe gilt', () => {
  it('Genauigkeit: erst q8_0, dahinter q4_0 -> q4_0 (mit Warnung)', () => {
    const e = lies('llama-server -m modell.gguf -ctk q8_0 -ctv q8_0 --port 9001 --cache-type-k q4_0 --cache-type-v=q4_0')
    expect(e.cacheTypK).toBe('q4_0')
    expect(e.cacheTypV).toBe('q4_0')
    expect(cacheGenauigkeit(e)).toEqual({ text: 'q4_0', grob: true })
  })
  it('Genauigkeit: erst q4_0, dahinter q8_0 -> q8_0 (keine Warnung)', () => {
    const e = lies('llama-server -m modell.gguf --cache-type-k q4_0 --cache-type-v q4_0 -ctk=q8_0 -ctv q8_0')
    expect(cacheGenauigkeit(e)).toEqual({ text: 'q8_0', grob: false })
  })
  it('MTP: erst draft-mtp, dahinter none -> aus; umgekehrt -> an', () => {
    expect(mtpStand(lies('llama-server -m modell.gguf --spec-type draft-mtp --spec-type none'))).toBe('aus')
    expect(mtpStand(lies('llama-server -m modell.gguf --spec-type=none --spec-type draft-mtp'))).toBe('an')
  })
  it('eine spätere Angabe ohne Wert verdrängt die frühere nicht', () => {
    expect(lies('llama-server -ctk q4_0 -ctk').cacheTypK).toBe('q4_0')
    expect(lies('llama-server -ctk q4_0 -ctk --port 9001').cacheTypK).toBe('q4_0')
  })
  it('Schreibweisen: Großbuchstaben, Anführungszeichen, nur eine der beiden Angaben', () => {
    const e = lies('"C:\\Programme\\llama\\llama-server.exe" -m "D:\\Modelle\\ein modell.gguf" -ctk "Q4_0"')
    expect(e.cacheTypK).toBe('q4_0')
    expect(e.cacheTypV).toBeUndefined()
    expect(cacheGenauigkeit(e)).toEqual({ text: 'Schlüssel q4_0, Werte f16 (Standard)', grob: true })
  })
})
