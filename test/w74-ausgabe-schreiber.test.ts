// @vitest-environment happy-dom
// Welle 74 „Ausgabe": Live-Text wird Stueck fuer Stueck in die Seite geschrieben - am Ende steht dasselbe da wie in der fertigen Nachricht,
// unterwegs bleiben vorhandene Knoten stehen (kein Flackern, Markierungen ueberleben). Nur erfundene Texte.
import { describe, expect, it } from 'vitest'
import { KlarSchreiber, MarkdownSchreiber, offeneZeichen, ohneAngefangenes } from '../src/renderer/src/lib/live-schreiber'
import { fertigeBloecke, renderMarkdown } from '../src/renderer/src/lib/markdown'
import { TeilJson } from '../src/core/teil-json'

const TEXT = `Ich sehe mir die **Zeitumstellung** genauer an: In \`src/zeit.ts\` wird *eine* Stunde doppelt gezählt.
Das fällt nur im Oktober auf.

## Was ich ändere

1. Die Zeiten in **UTC** vergleichen
2. Den Wechsel mit \`A\` und \`B\` kennzeichnen
   - in der Anzeige
   - im Export
3. Einen Test schreiben

| Stadt | Stunde |
|---|---|
| Berlin | 25 |
| Lissabon | 24 |

\`\`\`ts
export function stunden(tag: Date): number {
  const a = 1

  return a * 25
}
\`\`\`

> Hinweis: siehe [die Regeln](https://example.org/regeln) dazu.

Zum Schluss ~~nichts~~ noch ein Satz mit a_b_c und 2 * 3 * 4.`

const klar = (el: HTMLElement): string => { const k = el.cloneNode(true) as HTMLElement; k.querySelectorAll('.cur, .cur-rest').forEach((x) => x.remove()); return (k.textContent ?? '').replace(/\s+/g, ' ').trim() }
const soll = (md: string): string => { const d = document.createElement('div'); d.innerHTML = renderMarkdown(md); return klar(d) }

describe('MarkdownSchreiber', () => {
  for (const schritt of [1, 3, 7, 50]) {
    it(`Schritte zu ${schritt} Zeichen: am Ende gleicher Inhalt und gleicher Aufbau wie die fertige Nachricht`, () => {
      const el = document.createElement('div')
      const s = new MarkdownSchreiber(el)
      for (let i = schritt; i < TEXT.length + schritt; i += schritt) s.zeige(TEXT, Math.min(i, TEXT.length))
      expect(klar(el)).toBe(soll(TEXT))
      const auf = (d: HTMLElement): string[] => [...d.children].map((c) => c.tagName)
      const fertig = document.createElement('div')
      fertig.innerHTML = renderMarkdown(TEXT)
      expect(auf(el)).toEqual(auf(fertig))
    })
  }

  it('unterwegs stehen nie rohe Zeichen da (**, `, |---|, [Text](…)', () => {
    const el = document.createElement('div')
    const s = new MarkdownSchreiber(el)
    for (let i = 1; i <= TEXT.length; i++) {
      s.zeige(TEXT, i)
      const t = klar(el)
      expect(t, `nach ${i} Zeichen`).not.toMatch(/\*\*|`|\|---|\]\(|~~/)
    }
  })

  it('gewöhnliche Buchstaben verlängern denselben Textknoten, fertige Blöcke bleiben dieselben Knoten', () => {
    const el = document.createElement('div')
    const s = new MarkdownSchreiber(el)
    const t = 'Erster Absatz ist fertig.\n\nZweiter Absatz waechst Wort fuer Wort weiter'
    s.zeige(t, 45)
    const erster = el.firstElementChild
    const p = el.querySelectorAll('p')[1]!
    const knoten = p.firstChild
    s.zeige(t, t.length)
    expect(el.firstElementChild).toBe(erster)
    expect(el.querySelectorAll('p')[1]).toBe(p)
    expect(p.firstChild).toBe(knoten)
    expect(klar(el)).toBe('Erster Absatz ist fertig. Zweiter Absatz waechst Wort fuer Wort weiter')
  })

  it('der Rest des entstehenden Worts ist unsichtbar schon gesetzt (kein Sprung in die nächste Zeile)', () => {
    const el = document.createElement('div')
    const s = new MarkdownSchreiber(el)
    s.zeige('Das Wort Zeitumstellung kommt', 13)
    expect(klar(el)).toBe('Das Wort Zeit')
    expect(el.querySelector('.cur-rest')?.textContent).toBe('umstellung')
    s.zeige('Das Wort Zeitumstellung kommt', 24)
    expect(el.querySelector('.cur-rest')).toBeNull()
  })

  it('offener Code hängt nur an: Zeilennummern wachsen, der Block bleibt derselbe', () => {
    const zeilen = Array.from({ length: 130 }, (_, i) => `const wert${i} = ${i}`).join('\n')
    const t = 'Hier:\n\n```ts\n' + zeilen + '\n```\n\nFertig.'
    const el = document.createElement('div')
    const s = new MarkdownSchreiber(el)
    s.zeige(t, 60)
    const block = el.querySelector('.code-block')!
    for (let i = 61; i < 13 + zeilen.length; i += 9) s.zeige(t, i)
    expect(el.querySelector('.code-block')).toBe(block)
    expect(block.querySelectorAll('.code-stueck').length).toBeGreaterThan(3)
    s.zeige(t, t.length)
    expect(klar(el)).toBe(soll(t))
    expect(el.querySelector('.code-ln')?.textContent?.split('\n').length).toBe(130)
  })

  it('beginnt der Text von vorn, fängt auch die Anzeige von vorn an', () => {
    const el = document.createElement('div')
    const s = new MarkdownSchreiber(el)
    s.zeige('Alte Antwort', 12)
    s.zeige('Neu', 3)
    expect(klar(el)).toBe('Neu')
  })
})

describe('Bausteine', () => {
  it('offene Formatierungen werden geschlossen, angefangene Zeichen weggelassen', () => {
    expect(offeneZeichen('das ist **fett und *schraeg')).toBe('***')
    expect(offeneZeichen('ein `code')).toBe('`')
    expect(offeneZeichen('- **a**\n- b')).toBe('')
    expect(offeneZeichen('name_mit_strichen')).toBe('')
    expect(ohneAngefangenes('Text **')).toBe('Text ')
    expect(ohneAngefangenes('siehe [die Regeln](https://exa')).toBe('siehe die Regeln')
    expect(ohneAngefangenes('Ergebnis:')).toBe('Ergebnis:')
  })
  it('fertige Blöcke: alles vor dem letzten', () => {
    expect(fertigeBloecke('Eins\n\nZwei')).toBe(6)
    expect(fertigeBloecke('Eins')).toBe(0)
    expect(fertigeBloecke('- a\n- b')).toBe(0)
  })
  it('Klartext (Gedanken, Ausgaben): vollständig, in Stücken', () => {
    const t = Array.from({ length: 200 }, (_, i) => `Zeile ${i}`).join('\n')
    const el = document.createElement('div')
    const s = new KlarSchreiber(el)
    for (let i = 5; i < t.length + 5; i += 5) s.zeige(t, Math.min(i, t.length))
    expect([...el.children].map((c) => c.textContent).join('\n')).toBe(t)
    expect(el.children.length).toBeGreaterThan(3)
  })
  it('Teil-JSON: liest den Code heraus, auch zerhackt und mit Fluchtzeichen', () => {
    const roh = JSON.stringify({ path: 'src/a.ts', content: 'const a = "ä\\n"\n\tb\u2026', n: 1 })
    for (const n of [1, 2, 5, 100]) {
      const j = new TeilJson()
      let aus = ''
      for (let i = 0; i < roh.length; i += n) aus += j.dazu(roh.slice(i, i + n))
      expect(aus).toBe('const a = "ä\\n"\n\tb\u2026')
    }
    const m = new TeilJson()
    expect(m.dazu(JSON.stringify({ path: 'x', edits: [{ start_line: 1, new_content: 'eins' }, { new_content: 'zwei' }] }))).toBe('eins\nzwei')
  })
})

describe('sehr lange Ausgaben', () => {
  it('von zehntausend Zeilen bleiben nur die letzten Stücke in der Seite', () => {
    const el = document.createElement('div')
    const s = new KlarSchreiber(el)
    const t = Array.from({ length: 10_000 }, (_, i) => `Zeile ${i}`).join('\n')
    s.zeige(t, t.length)
    expect(el.childElementCount).toBeLessThanOrEqual(25)
    expect(el.textContent).toContain('Zeile 9999')
  })
  it('der Puffer eines Befehls wächst nicht ohne Ende; die Anzeige beginnt dann neu', async () => {
    const { stromAn, stromDazu, stromAlles, stromText } = await import('../src/renderer/src/lib/strom')
    const el = document.createElement('div')
    const s = new KlarSchreiber(el)
    let folge = 0
    const aus = stromAn('ausgabe', 'x', (st) => { if (st.folge !== folge) { if (folge) s.leer(); folge = st.folge } return s.zeige(st.text, st.gezeigt) })
    for (let i = 0; i < 500; i++) stromDazu('ausgabe', 'x', `Zeile ${i} mit etwas Text\n`, 4000)
    stromAlles()
    expect(stromText('ausgabe', 'x').length).toBeLessThanOrEqual(4000)
    expect(el.textContent).toContain('Zeile 499')
    aus()
  })
})

describe('„## Fertig" blitzt auch beim Schreiben nicht auf', () => {
  const faelle: [string, string][] = [
    ['## Fertig\n- Geändert: src/zeit.ts\n- Prüfbefehl: npm test → grün\n- Ergebnis: Die Stunde fehlt nicht mehr.', '- Geändert: src/zeit.ts\n\nDie Stunde fehlt nicht mehr.'],
    ['## Fertig\n\nHallo! Womit kann ich helfen?', 'Hallo! Womit kann ich helfen?'],
    ['Erst ein Satz.\n\n## Fertig\n- Geändert: nichts\n- Ergebnis: Nichts zu tun.', 'Erst ein Satz.\n\nNichts zu tun.'],
    ['## Ferien\n- Punkt eins\n- Prüfbefehl: bleibt, weil nichts fertig ist', '## Ferien\n- Punkt eins\n- Prüfbefehl: bleibt, weil nichts fertig ist'],
    ['## Fertig\n- **Geändert:** a.ts\n- verschiedene Dinge\n- Gestern: egal', '- **Geändert:** a.ts\n- verschiedene Dinge\n- Gestern: egal']
  ]
  for (const n of [1, 4, 100]) {
    it(`Stücke zu ${n} Zeichen`, async () => {
      const { OhneFertig } = await import('../src/renderer/src/lib/live-fertig')
      for (const [roh, soll] of faelle) {
        const f = new OhneFertig()
        let vorher = ''
        for (let i = n; i < roh.length + n; i += n) {
          f.lies(roh.slice(0, i))
          expect(f.aus.startsWith(vorher), 'nur anhängen').toBe(true)
          vorher = f.aus
          if (/^## Fertig/m.test(roh)) expect(f.aus).not.toMatch(/## F|Prüfb/)
        }
        f.lies(roh + '\n')
        expect(f.aus.trim()).toBe(soll)
        expect(f.stelle(roh.length + 1)).toBe(f.aus.length)
        expect(f.stelle(0)).toBe(0)
      }
    })
  }
})
