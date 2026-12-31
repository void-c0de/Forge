// Welle 84 „Zwischendurch antworten“: die reine Logik (core/zwischen.ts) - Zeilen des Modells lesen, wann unterbrochen werden darf, was zu sehen
// ist. Nur erfundene Beispiele.
import { describe, expect, it } from 'vitest'
import { darfUnterbrechen, leseZeilen, mitWunsch, mitZeilen, offeneWuensche, rundenphase, wunschText, wunschZeile, wunschZeilen, ZeilenFilter, type Rundenstand, type Wunsch } from '../src/core/zwischen'
import { takeTitleTags, withTitleTag } from '../src/core/title-tag'
import { isFinishClaim } from '../src/core/agent'
import type { ChatMessage } from '../src/core/types'

const KNOPF: Wunsch = { id: 'w1', text: 'grüner Knopf', stand: 'offen' }
const DATUM: Wunsch = { id: 'w2', text: 'Datum im Dateinamen', stand: 'offen' }

describe('„Kommt dazu: …“ lesen', () => {
  it.each<[string, string, string[]]>([
    ['eigene Zeile am Ende', 'Ja, mache ich gleich.\nKommt dazu: grüner Knopf', ['grüner Knopf']],
    ['mit Leerzeile und Umbruch danach', 'Ja, mache ich.\n\nKommt dazu: grüner Knopf\n', ['grüner Knopf']],
    ['fett', 'Ja.\n**Kommt dazu:** grüner Knopf', ['grüner Knopf']],
    ['ganz fett', 'Ja.\n**Kommt dazu: grüner Knopf**', ['grüner Knopf']],
    ['als Aufzählung', 'Ja.\n- Kommt dazu: grüner Knopf', ['grüner Knopf']],
    ['mit „gleich“', 'Ja.\nKommt gleich dazu: grüner Knopf.', ['grüner Knopf']],
    ['mit Gedankenstrich', 'Ja.\nKommt dazu – grüner Knopf', ['grüner Knopf']],
    ['klein geschrieben, in Anführungszeichen', 'Ja.\nkommt dazu: „grüner Knopf“', ['grüner Knopf']],
    ['hinter dem Satz in derselben Zeile', 'Ja, mache ich. Kommt dazu: grüner Knopf', ['grüner Knopf']],
    ['zwei Wünsche', 'Gern beides.\nKommt dazu: grüner Knopf\nKommt dazu: Datum im Dateinamen', ['grüner Knopf', 'Datum im Dateinamen']],
    ['doppelt genannt', 'Gern.\nKommt dazu: grüner Knopf\nKommt dazu: Grüner Knopf', ['grüner Knopf']]
  ])('%s', (_n, text, neu) => {
    const z = leseZeilen(text)
    expect(z.neu).toEqual(neu)
    expect(z.text).not.toMatch(/dazu/i)
    expect(z.text.trim()).toMatch(/^(?:Ja|Gern)[^\n]*\.$/)
  })
  it('sagt das Modell „nichts“ oder schreibt den Platzhalter ab, gibt es keinen Wunsch - und die Zeile steht trotzdem nicht da', () => {
    for (const x of ['nichts', 'Nichts Neues.', '–', 'keine', 'kein neuer Wunsch', '<höchstens 6 Wörter>', '']) {
      const z = leseZeilen(`Die Tabelle steht schon.\nKommt dazu: ${x}`)
      expect(z.neu, x).toEqual([])
      expect(z.text.trim(), x).toBe('Die Tabelle steht schon.')
    }
  })
  it('hält sich das Modell nicht an die Form, bleibt der Text, wie er ist', () => {
    for (const t of ['Ja, das kommt dazu.', 'Was kommt dazu: eins oder zwei?', 'Das kommt noch dazu: siehe unten', 'Kommt dazu', 'Kommt dazwischen: nein', 'Erledigt: die Tabelle', 'Nicht geschafft: alles',
      'So sieht die Zeile aus:\n```\nKommt dazu: grüner Knopf\n```\nFertig.']) {
      expect(leseZeilen(t), t).toMatchObject({ text: t, neu: [], stuecke: [], stand: [] })
    }
  })
  it('zu langer Wunsch wird an der Wortgrenze gekürzt', () => {
    expect(wunschText('den Knopf auf der Exportseite bitte in einem kräftigen Grün mit weißer Schrift')).toBe('den Knopf auf der Exportseite bitte in einem …')
    expect(wunschText('x'.repeat(200)).length).toBeLessThanOrEqual(62)
    expect(wunschText('**`knopf.css`** anpassen!')).toBe('knopf.css anpassen')
  })
})

describe('„Erledigt: …“ und „Nicht geschafft: …“', () => {
  it('zählen nur, wenn sie einen bekannten Wunsch nennen; auch gebeugt und in anderer Reihenfolge', () => {
    for (const t of ['Erledigt: grüner Knopf', '- Erledigt: Knopf ist jetzt grün', '**Erledigt:** grüner Knopf.', 'Umgesetzt: der grüne Knopf']) {
      const z = leseZeilen(`## Fertig\n- Geändert: seite.css\n${t}\n`, [KNOPF, DATUM])
      expect(z.stand, t).toEqual([{ id: 'w1', stand: 'erledigt' }])
      expect(z.text, t).toBe('## Fertig\n- Geändert: seite.css\n')
    }
    expect(leseZeilen('Erledigt: grüner Knopf', []).text).toBe('Erledigt: grüner Knopf')
    expect(leseZeilen('Erledigt: rote Überschrift', [KNOPF]).stand).toEqual([])
  })
  it('mehrere Wünsche in einer Zeile', () => {
    expect(leseZeilen('Erledigt: grüner Knopf, Datum im Dateinamen', [KNOPF, DATUM])).toMatchObject({ text: '', stand: [{ id: 'w1', stand: 'erledigt' }, { id: 'w2', stand: 'erledigt' }] })
  })
  it('steht noch anderes in der Zeile, bleibt sie zu lesen', () => {
    const t = 'Nicht geschafft: Datum im Dateinamen, weil die Bibliothek dafür fehlt'
    expect(leseZeilen(t, [KNOPF, DATUM])).toMatchObject({ text: t, stand: [{ id: 'w2', stand: 'nicht' }] })
  })
})

describe('Strom und Verlauf sagen dasselbe', () => {
  const TEXTE = [
    'Ja, den Knopf mache ich gleich grün. Die Tabelle steht schon.\n\nKommt dazu: grüner Knopf\n\nIch schreibe jetzt weiter.',
    'Gern! Kommt dazu: Datum im Dateinamen\nWeiter geht es.', 'Kommt dazu: grüner Knopf', '  - **Kommt dazu:** grüner Knopf\nText', 'Erst dies.\nErledigt: grüner Knopf\nDann das. Erledigt: alles andere.',
    'Er ist da. Kommt Zeit, kommt Rat.\nNicht jetzt.\n- Punkt\n* Stern\n', '```js\nKommt dazu: x\n```\nKommt dazu: y', 'Ende mit halber Zeile\nKommt da', '---\n\nKommt noch dazu: z\n'
  ]
  it.each([1, 3, 7, 1000])('in Stücken von %i Zeichen', (n) => {
    for (const t of TEXTE) {
      const f = new ZeilenFilter([KNOPF])
      let live = ''
      for (let i = 0; i < t.length; i += n) {
        live += f.push(t.slice(i, i + n))
        expect(live.replace(/```[^]*?(?:```|$)/g, ''), t).not.toMatch(/Kommt (?:noch )?dazu/)
      }
      live += f.flush()
      const z = leseZeilen(t, [KNOPF])
      expect(live).toBe(z.text)
      expect(f.neu).toEqual(z.neu)
      expect(f.stuecke).toEqual(z.stuecke)
    }
  })
  it('beim Senden steht alles wieder an seiner Stelle, auch zusammen mit dem Titel-Tag', () => {
    for (const t of [...TEXTE, '<titel>Export bauen</titel>\nJa.\nKommt dazu: grüner Knopf\nWeiter.', 'Ja.\nKommt dazu: grüner Knopf\n<titel>Export bauen</titel>\nWeiter.', '<titel>Export bauen</titel>\nKommt dazu: grüner Knopf\n']) {
      const titel = takeTitleTags(t, 'Gedanke\n<titel>Export bauen</titel>\n')
      const z = leseZeilen(titel.content, [KNOPF])
      const tag = mitZeilen(titel.titleTag, z.stuecke)
      expect(withTitleTag(z.text, tag), t).toBe(t)
      expect(withTitleTag(titel.reasoning, tag, 'reasoning')).toBe('Gedanke\n<titel>Export bauen</titel>\n')
    }
    expect(mitZeilen(undefined, [])).toBeUndefined()
  })
})

describe('wann das Modell unterbrochen werden darf', () => {
  const lage = (x: Partial<Rundenstand>): string => rundenphase({ content: '', reasoning: '', aufruf: false, gespraech: false, textIstSchluss: false, antwortOffen: false, ...x }, isFinishClaim)
  it.each<[string, Partial<Rundenstand>, string, boolean]>([
    ['noch kein Zeichen: der Prompt wird gelesen', {}, 'liest', false],
    ['denkt nach', { reasoning: 'Ich sehe mir' }, 'denkt', true],
    ['schreibt Zwischentext', { reasoning: 'x', content: 'Jetzt schreibe ich' }, 'text', true],
    ['schreibt einen Werkzeug-Aufruf', { reasoning: 'x', content: 'Jetzt', aufruf: true }, 'aufruf', false],
    ['schreibt „## Fertig“', { content: 'Alles steht.\n\n## Fertig\n- Geändert' }, 'schluss', false],
    ['fängt gerade damit an', { content: 'Alles steht.\n\n## Fer' }, 'schluss', false],
    ['nur die Raute', { content: '## ' }, 'schluss', false],
    ['andere Überschrift', { content: '## Nächster Schritt' }, 'text', true],
    ['Text ist hier das Ergebnis', { content: 'Der Cache hält', textIstSchluss: true }, 'schluss', false],
    ['beantwortet gerade eine Nachricht', { content: 'Ja, gern', antwortOffen: true }, 'antwort', false],
    ['denkt über eine Nachricht nach', { reasoning: 'Er will', antwortOffen: true }, 'denkt', true],
    ['reines Gespräch', { reasoning: 'Er grüßt', gespraech: true }, 'gespraech', false]
  ])('%s', (_n, x, phase, darf) => {
    expect(lage(x)).toBe(phase)
    expect(darfUnterbrechen(lage(x) as never)).toBe(darf)
  })
})

describe('Anzeige', () => {
  const m = (wuensche: Wunsch[]): ChatMessage => ({ role: 'assistant', content: 'Ja.', createdAt: 1, zwischen: { runId: 'r1', auf: ['s1'], wuensche } })
  it('„Kommt gleich dazu“ nur, solange dieser Auftrag läuft; behauptet wird nichts', () => {
    expect(wunschZeilen(m([KNOPF]), 'r1')).toEqual([{ art: 'gleich', wort: 'Kommt gleich dazu', text: 'grüner Knopf' }])
    expect(wunschZeilen(m([KNOPF]), null)[0]).toMatchObject({ art: 'dazu', wort: 'Kam dazu' })
    expect(wunschZeilen(m([KNOPF]), 'anderer')[0]).toMatchObject({ wort: 'Kam dazu' })
    expect(wunschZeile({ text: 'x', stand: 'erledigt' }, false).wort).toBe('Erledigt')
    expect(wunschZeile({ text: 'x', stand: 'nicht' }, true).wort).toBe('Nicht geschafft')
    expect(wunschZeilen({}, 'r1')).toEqual([])
  })
  it('neuer Stand ersetzt genau diesen Wunsch; ohne Änderung bleibt die Liste dieselbe', () => {
    const l = [m([KNOPF, DATUM])]
    const neu = mitWunsch(l, { id: 'w1', stand: 'erledigt' })
    expect(neu[0]!.zwischen!.wuensche!.map((w) => w.stand)).toEqual(['erledigt', 'offen'])
    expect(l[0]!.zwischen!.wuensche![0]!.stand).toBe('offen')
    expect(mitWunsch(neu, { id: 'w1', stand: 'erledigt' })).toBe(neu)
    expect(mitWunsch(l, { id: 'fremd', stand: 'erledigt' })).toBe(l)
    expect(offeneWuensche([m([{ ...KNOPF, stand: 'erledigt' }, { ...DATUM, stand: 'dazu' }])], 0)).toEqual([DATUM])
  })
})
