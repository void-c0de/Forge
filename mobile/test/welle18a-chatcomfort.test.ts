// Welle 18 (App, Idee 18): "Zum Ende springen" mit Zaehler und Kopieren mit Rueckfall. Nur erfundene Daten.
import { describe, it, expect } from 'vitest'
import { copyText, isAtBottom, jumpLabel, newSinceBottom } from '../src/lib/chatcomfort'
import { renderMarkdown as renderMd } from '../src/lib/markdown'

describe('Zum Ende springen', () => {
  it('Beschriftung: neue Antwort beim Schreiben, sonst Zaehler, ohne Neues nur Pfeil', () => {
    expect(jumpLabel(0, true)).toBe('Neue Antwort')
    expect(jumpLabel(0, false)).toBe('')
    expect(jumpLabel(1, false)).toBe('1 neue Nachricht')
    expect(jumpLabel(3, false)).toBe('3 neue Nachrichten')
    expect(jumpLabel(250, false)).toBe('99+ neue Nachrichten')
  })
  it('Zaehler: unten immer 0, nie negativ', () => {
    expect(newSinceBottom(10, 7, false)).toBe(3)
    expect(newSinceBottom(10, 7, true)).toBe(0)
    expect(newSinceBottom(4, 7, false)).toBe(0)
  })
  it('unten erkannt mit Toleranz', () => {
    expect(isAtBottom({ scrollHeight: 1000, scrollTop: 930, clientHeight: 0 })).toBe(true)
    expect(isAtBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 300 })).toBe(false)
  })
})

describe('Kopieren', () => {
  it('nutzt die Zwischenablage', async () => {
    let got = ''
    expect(await copyText('erfunden <x>', { writeText: async (t) => { got = t } }, undefined)).toBe(true)
    expect(got).toBe('erfunden <x>')
  })
  it('Rueckfall ueber ein unsichtbares Textfeld, wenn die Zwischenablage verweigert', async () => {
    const made: { value: string; removed: boolean }[] = []
    const doc = {
      body: { appendChild: (): undefined => undefined },
      execCommand: (cmd: string): boolean => cmd === 'copy',
      createElement: () => {
        const el = { value: '', removed: false, style: {} as Record<string, string>, setAttribute: (): void => undefined, select: (): void => undefined, remove: (): void => { el.removed = true } }
        made.push(el)
        return el
      }
    }
    const ok = await copyText('a  b\tc', { writeText: async () => { throw new Error('verweigert') } }, doc)
    expect(ok).toBe(true)
    expect(made[0].value).toBe('a  b\tc')
    expect(made[0].removed).toBe(true)
  })
  it('false, wenn gar nichts geht', async () => {
    expect(await copyText('x', undefined, undefined)).toBe(false)
  })
  it('Code-Bloecke der App haben einen Kopieren-Knopf', () => {
    const html = renderMd('```ts\nconst a = 1\n```')
    expect(html).toContain('data-copy')
    expect(html).toContain('Kopieren')
  })
})
