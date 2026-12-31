// Welle 88, Gegenprobe zu Teil a: Der Vergleich muss wirklich rot werden. Ein einziges geändertes Zeichen in einer Werkzeug-Beschreibung,
// im Systemprompt oder ein anderes Zeilenende fällt auf - an der richtigen Stelle. Geändert wird nur eine Kopie im Speicher.
import { describe, it, expect } from 'vitest'
import { ersteAbweichung, FAELLE, oberflaeche, vergleiche } from './prompt-oberflaeche'

describe('Welle 88 Gegenprobe: Prompt-Anfang als Datei', () => {
  it('w88: ein geändertes Zeichen in einer Werkzeug-Beschreibung macht den Vergleich rot (jede Plattform)', async () => {
    for (const f of FAELLE) {
      expect(vergleiche(f, await oberflaeche(f))).toBeNull()
      const anders = await oberflaeche(f, (tools) => {
        const t = tools.find((x) => (x.function as unknown as { name: string }).name === 'edit_file')!
        t.function.description = t.function.description.replace('Bearbeitet', 'Bearbeite')
      })
      expect(vergleiche(f, anders)).toMatch(/^tools \(.+\) weicht ab Byte \d+ ab/)
    }
  })

  it('w88: ein Zeichen im Systemprompt, ein angehängtes Leerzeichen und ein CRLF fallen auf', async () => {
    const f = FAELLE[0]!
    const o = await oberflaeche(f)
    expect(vergleiche(f, { ...o, system: o.system.replace('Coding-Agent', 'Coding-Agend') })).toMatch(/^system \(win32\) weicht ab/)
    expect(vergleiche(f, { ...o, systemKnapp: o.systemKnapp + ' ' })).toMatch(/^systemKnapp \(win32\) weicht ab/)
    expect(vergleiche(f, { ...o, system: o.system.replace('\n', '\r\n') })).toMatch(/^system \(win32\) weicht ab/)
    expect(vergleiche(f, { ...o, tools: o.tools.replace(/\n/g, '\r\n') })).toMatch(/^tools \(win32\) weicht ab/)
  })

  it('w88: erste Abweichung - Stelle stimmt, auch bei unterschiedlicher Länge', () => {
    expect(ersteAbweichung(Buffer.from('abc'), Buffer.from('abc'))).toBeNull()
    expect(ersteAbweichung(Buffer.from('abc'), Buffer.from('abd'))).toBe(2)
    expect(ersteAbweichung(Buffer.from('abc'), Buffer.from('abcd'))).toBe(3)
    expect(ersteAbweichung(Buffer.from(''), Buffer.from('a'))).toBe(0)
  })
})
