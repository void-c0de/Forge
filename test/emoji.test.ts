// Emoji-Kurzcodes (:joy: -> 😂): Umwandlung im Text und im Markdown (nicht in Code, nicht in Uhrzeiten), Vorschlagsliste im
// Eingabefeld, nichts im Harness entfernt Emoji. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import {
  applyEmoji, emojiFor, emojiList, emojiQueryAt, emojifyOutsideCode, emojifyText, firstShortcodeIndex, searchEmoji
} from '../src/core/emoji'
import { renderMarkdown } from '../src/renderer/src/lib/markdown'
import { estimateTokens } from '../src/core/context/tokens'

describe('Emoji-Tabelle', () => {
  it('kennt die gaengigen GitHub-Kurzcodes', () => {
    expect(emojiFor('joy')).toBe('😂')
    expect(emojiFor('smile')).toBe('😄')
    expect(emojiFor('rocket')).toBe('🚀')
    expect(emojiFor('+1')).toBe('👍')
    expect(emojiFor('-1')).toBe('👎')
    expect(emojiFor('white_check_mark')).toBe('✅')
    expect(emojiFor('heart')).toBe('❤️')
    expect(emojiFor('tada')).toBe('🎉')
    expect(emojiFor('gibtsnicht')).toBeUndefined()
    expect(emojiList().length).toBeGreaterThan(1500)
  })
})

describe('emojifyText', () => {
  it('ersetzt bekannte Kurzcodes, unbekannte bleiben', () => {
    expect(emojifyText('Ja, klar! :joy:')).toBe('Ja, klar! 😂')
    expect(emojifyText(':+1: und :white_check_mark: fertig :rocket:')).toBe('👍 und ✅ fertig 🚀')
    expect(emojifyText('Das :gibtsnicht: bleibt')).toBe('Das :gibtsnicht: bleibt')
    expect(emojifyText(':joy::joy:')).toBe('😂😂')
    expect(emojifyText('(:smile:)')).toBe('(😄)')
  })
  it('Uhrzeiten, Verhaeltnisse und URLs bleiben unveraendert', () => {
    expect(emojifyText('Start 12:30:45 Uhr')).toBe('Start 12:30:45 Uhr')
    expect(emojifyText('Score 1:100:2')).toBe('Score 1:100:2')
    expect(emojifyText('http://host:smile:8080')).toBe('http://host:smile:8080')
    expect(emojifyText('a:joy:b')).toBe('a:joy:b')
    expect(emojifyText('Gross :Joy: bleibt')).toBe('Gross :Joy: bleibt')
  })
  it('firstShortcodeIndex ueberspringt Unbekanntes', () => {
    expect(firstShortcodeIndex('x :nix: y :joy:')).toBe(10)
    expect(firstShortcodeIndex('12:30:45')).toBe(-1)
  })
})

describe('emojifyOutsideCode (Benutzer-Text)', () => {
  it('laesst Inline-Code und Code-Bloecke unberuehrt', () => {
    const src = 'Hallo :wave: `a :joy: b` und ``x :joy: `y` ``\n```js\nconst s = ":joy:"\n```\nfertig :tada:'
    expect(emojifyOutsideCode(src)).toBe('Hallo 👋 `a :joy: b` und ``x :joy: `y` ``\n```js\nconst s = ":joy:"\n```\nfertig 🎉')
  })
  it('offener Code-Block am Ende bleibt Code; einzelner Backtick ist normaler Text', () => {
    expect(emojifyOutsideCode(':smile:\n~~~\n:smile:')).toBe('😄\n~~~\n:smile:')
    expect(emojifyOutsideCode('ein ` Backtick :smile:')).toBe('ein ` Backtick 😄')
  })
  it('Text ohne Doppelpunkt bleibt dasselbe Objekt', () => {
    const s = 'nichts zu tun'
    expect(emojifyOutsideCode(s)).toBe(s)
  })
})

describe('Markdown im Chat (PC)', () => {
  it('Kurzcodes im Fliesstext werden Emoji', () => {
    const html = renderMarkdown('Ja, klar! :joy: **fett :rocket:** _:white_check_mark:_')
    expect(html).toContain('Ja, klar! 😂')
    expect(html).toContain('<strong>fett 🚀</strong>')
    expect(html).toContain('✅')
    expect(html).not.toContain(':joy:')
  })
  it(':white_check_mark: wird nicht als Kursiv zerlegt', () => {
    expect(renderMarkdown('ok :white_check_mark: gut')).toContain('ok ✅ gut')
  })
  it('nicht in Inline-Code und Code-Bloecken, nicht in Uhrzeiten, Unbekanntes bleibt', () => {
    const html = renderMarkdown('Zeit 12:30:45 `:joy:` :nix:\n\n```\nlog(":joy:")\n```')
    expect(html).toContain('12:30:45')
    expect(html).toContain('<code>:joy:</code>')
    expect(html).toContain(':nix:')
    expect(html).toContain(':joy:')
    expect(html).not.toContain('😂')
  })
  it('Link-Ziele bleiben unveraendert, Link-Text wird umgewandelt', () => {
    const html = renderMarkdown('[los :rocket:](https://example.invalid/a:joy:b)')
    expect(html).toContain('href="https://example.invalid/a:joy:b"')
    expect(html).toContain('los 🚀')
  })
  it('echte Emoji vom Modell bleiben erhalten', () => {
    expect(renderMarkdown('Fertig 🎉👍🏽 ❤️')).toContain('Fertig 🎉👍🏽 ❤️')
  })
})

describe('Vorschlagsliste im Eingabefeld', () => {
  it('erkennt den angefangenen Kurzcode vor der Schreibmarke', () => {
    expect(emojiQueryAt('Super :jo', 9)).toEqual({ start: 6, query: 'jo' })
    expect(emojiQueryAt(':+1', 3)).toEqual({ start: 0, query: '+1' })
    expect(emojiQueryAt('(:sm', 4)).toEqual({ start: 1, query: 'sm' })
  })
  it('oeffnet nicht bei zu kurzer Anfrage, Uhrzeiten, URLs oder in Code', () => {
    expect(emojiQueryAt('Super :j', 8)).toBeNull()
    expect(emojiQueryAt('um 12:30', 8)).toBeNull()
    expect(emojiQueryAt('http:sm', 7)).toBeNull()
    expect(emojiQueryAt('a `x :jo', 8)).toBeNull()
    expect(emojiQueryAt('```\n:jo', 7)).toBeNull()
    expect(emojiQueryAt(':jo ', 4)).toBeNull()
  })
  it('sortiert: genau, dann Anfang, dann Wortteil, dann enthalten; ohne doppelte Emoji', () => {
    const jo = searchEmoji('jo')
    expect(jo[0]).toEqual({ name: 'joy', emoji: '😂' })
    expect(jo.map((e) => e.name)).toContain('joy_cat')
    const smile = searchEmoji('smile', 20)
    expect(smile[0].name).toBe('smile')
    expect(smile.findIndex((e) => e.name === 'smiley')).toBeLessThan(smile.findIndex((e) => e.name === 'cat_smile' || e.name === 'smile_cat'))
    expect(new Set(smile.map((e) => e.emoji)).size).toBe(smile.length)
    expect(searchEmoji('check').some((e) => e.name === 'white_check_mark')).toBe(true)
    expect(searchEmoji('rock', 3).length).toBeLessThanOrEqual(3)
    expect(searchEmoji('zzzzqq')).toEqual([])
    expect(searchEmoji('')).toEqual([])
  })
  it('applyEmoji ersetzt die Anfrage samt mitgetipptem Rest', () => {
    const q = emojiQueryAt('Super :jo', 9)!
    expect(applyEmoji('Super :jo', q, 9, '😂')).toEqual({ text: 'Super 😂 ', caret: 9 })
    const q2 = emojiQueryAt('a :jo und weiter', 5)!
    expect(applyEmoji('a :jo und weiter', q2, 5, '😂')).toEqual({ text: 'a 😂 und weiter', caret: 4 })
    const q3 = emojiQueryAt('a :joy:', 5)!
    expect(applyEmoji('a :joy:', q3, 5, '😂').text).toBe('a 😂 ')
  })
})

describe('Harness laesst Emoji stehen', () => {
  it('Token-Schaetzung zaehlt Emoji normal', () => {
    expect(estimateTokens('😂😂😂😂')).toBeGreaterThan(0)
  })
})
