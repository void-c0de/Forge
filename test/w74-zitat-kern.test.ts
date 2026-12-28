// Welle 74, Zitieren: Text fuers Modell, Daten fuer die Anzeige, Kuerzen, Neu senden, Export, Suche, Titel. Nur erfundene Texte.
import { describe, expect, it } from 'vitest'
import { alsEntwurf, auftragOhneZitat, eigenerText, kuerzeZitat, lesbar, mitEigenemText, mitZitaten, zitateGueltig, zitatText, zusammen, ZITAT_MODELL_MAX, type Zitat } from '../src/core/zitat'
import { visibleUserText } from '../src/core/prompts/harness-display'
import { steerMessage, userInputWithAttachments } from '../src/core/agent'
import { HARNESS_STEER_NOTE, HARNESS_STEER_QUESTION_NOTE, type ChatImage, type ChatMessage, type Session } from '../src/core/types'
import { toOpenAiMessages } from '../src/core/llm/openai-client'
import { titleForSend } from '../src/core/title'
import { sessionToMarkdown } from '../src/main/fork'
import { suche } from '../src/renderer/src/lib/chatsuche'
import { zitatAnhaenge, zitateFeld, zitateMitBildern } from '../src/main/zitate'

const A: Zitat = { id: 'a', art: 'antwort', text: 'Um 2 Uhr springt die Uhr.\n\nDanach fehlt ein Eintrag.' }
const B: Zitat = { id: 'b', art: 'datei', name: 'src/zeit.ts', von: 3, bis: 5, text: 'const tag = 24', notiz: 'Gilt das auch hier?' }
const BILD = (c: string): ChatImage => ({ name: `${c}.png`, file: `${c.repeat(64)}.png`, mime: 'image/png', tokens: 100 })

describe('Nachricht mit Zitaten schreiben', () => {
  it('Zitat als Markdown mit Herkunft, dann Notiz, dann der eigene Text', () => {
    const m = mitZitaten([A, B], ' Bitte erklären. ')
    expect(m.text).toBe('Aus deiner Antwort:\n> Um 2 Uhr springt die Uhr.\n>\n> Danach fehlt ein Eintrag.\n\nAus der Datei src/zeit.ts, Zeilen 3–5:\n> const tag = 24\n\nDazu: Gilt das auch hier?\n\nBitte erklären.')
    expect(zitateGueltig(m.text, m.zitate)).toBe(true)
    expect(eigenerText(m.text, m.zitate)).toBe('Bitte erklären.')
    expect(m.text.slice(0, m.zitate!.liste[0]!.ende)).toBe('Aus deiner Antwort:\n> Um 2 Uhr springt die Uhr.\n>\n> Danach fehlt ein Eintrag.')
    expect(m.zitate!.liste[1]!.ende).toBe(m.zitate!.laenge)
  })
  it('ohne Zitat bleibt die Nachricht genau, wie sie ist; ohne eigenen Text endet sie nach dem Zitat', () => {
    expect(mitZitaten([], ' x ')).toEqual({ text: ' x ' })
    const m = mitZitaten([A], '  ')
    expect(m.text.endsWith('> Danach fehlt ein Eintrag.')).toBe(true)
    expect(eigenerText(m.text, m.zitate)).toBe('')
  })
  it('passt der Text nicht zu den Daten, wird nichts abgeschnitten', () => {
    const m = mitZitaten([A], 'Hallo')
    expect(eigenerText('Ganz anderer Text ohne Zitat, aber lang genug fuer die Laenge des Zitats davor, wirklich lang.', m.zitate)).toMatch(/^Ganz anderer/)
    expect(zitateGueltig('kurz', m.zitate)).toBe(false)
  })
  it('lange Zitate: hoechstens 2.000 Zeichen fuers Modell (Anfang und Ende), die Anzeige behaelt alles', () => {
    const lang = Array.from({ length: 400 }, (_, i) => `Zeile ${i} mit erfundenem Inhalt 😀`).join('\n')
    const k = kuerzeZitat(lang)
    expect(k.length).toBeLessThanOrEqual(ZITAT_MODELL_MAX)
    expect(k.startsWith('Zeile 0 ')).toBe(true)
    expect(k.endsWith('Zeile 399 mit erfundenem Inhalt 😀')).toBe(true)
    expect(k).toMatch(/\n\[… [\d.]+ Zeichen ausgelassen …\]\n/)
    expect(k).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/)
    const m = mitZitaten([{ ...A, text: lang }], 'x')
    expect(m.zitate!.liste[0]!.text).toBe(lang)
    // Schnitt mitten in Zeichen: ein einziges langes Wort aus Ersatzpaaren
    expect(kuerzeZitat('😀'.repeat(3000))).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/)
  })
  it('markierter Text wird aufgeraeumt, Einrueckung bleibt', () => {
    expect(zitatText('\n  if (a) {  \r\n    b()\r\n\n\n\n  }  \n')).toBe('  if (a) {\n    b()\n\n  }')
  })
  it('Ändern und Neu senden lassen die Zitate davor Zeichen fuer Zeichen stehen', () => {
    const m = mitZitaten([A, B], 'Alt')
    const neu = mitEigenemText(m.text, m.zitate, ' Neu ')
    expect(neu.slice(0, m.zitate!.laenge)).toBe(m.text.slice(0, m.zitate!.laenge))
    expect(eigenerText(neu, m.zitate)).toBe('Neu')
    expect(mitZitaten(alsEntwurf(m.zitate), 'Alt').text).toBe(m.text)
  })
  it('mehrere wartende Nachrichten zu einer: erst alle Zitate, dann die Texte', () => {
    const z = zusammen([mitZitaten([A], 'Eins'), { text: 'Zwei' }, mitZitaten([B], '')])
    expect(z.zitate!.liste.map((x) => x.id)).toEqual(['a', 'b'])
    expect(eigenerText(z.text, z.zitate)).toBe('Eins\n\nZwei')
    expect(zusammen([{ text: 'Eins' }, { text: 'Zwei' }])).toEqual({ text: 'Eins\n\nZwei' })
  })
  it('was der Benutzer will: Notiz und eigener Text, nie das Zitierte', () => {
    const m = mitZitaten([{ ...A, text: 'Nur lesen, nichts ändern.' }, B], 'Bitte beheben')
    expect(auftragOhneZitat(m.text, m.zitate)).toBe('Gilt das auch hier?\nBitte beheben')
    expect(auftragOhneZitat('Hallo', undefined)).toBe('Hallo')
    const nur = mitZitaten([A], '')
    expect(auftragOhneZitat(nur.text, nur.zitate)).toBe('Um 2 Uhr springt die Uhr. Danach fehlt ein Eintrag.')
  })
})

describe('Zitate in der Unterhaltung', () => {
  const m = mitZitaten([A], 'Bitte im Test festhalten')
  it('Titel: aus dem eigenen Text, nicht aus dem Zitat', () => {
    const leer = { title: 'Neue Unterhaltung', messages: [] }
    expect(titleForSend({ ...leer, messages: [{ role: 'user', content: `${m.text}\n\n[Harness] Hinweis`, zitate: m.zitate }] })).toBe(titleForSend(leer, 'Bitte im Test festhalten'))
  })
  it('Export und Suche lesen Zitat und Text aus der Nachricht', () => {
    const s = { id: 's', title: 'T', cwd: '/p', model: 'x', mode: 'auto', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: userInputWithAttachments(`${m.text}\n\n[Harness] Hinweis`, []), createdAt: 1, zitate: m.zitate }] } as unknown as Session
    const md = sessionToMarkdown(s)
    expect(md).toContain('Aus deiner Antwort:\n> Um 2 Uhr springt die Uhr.')
    expect(md).toContain('Bitte im Test festhalten')
    expect(md).not.toContain('[Harness]')
    expect(visibleUserText(s.messages[0]!.content)).toBe(m.text)
  })
  it('Suche im Chat (Strg F) und in der Liste findet Zitat, Notiz und Text, aber nicht das, was nur das Modell liest', () => {
    const n = mitZitaten([B], 'Bitte ändern')
    expect(lesbar(n.text, n.zitate)).toBe('const tag = 24\nGilt das auch hier?\nBitte ändern')
    const msg: ChatMessage[] = [{ role: 'user', content: `${n.text}\n\n[Harness] Hinweis`, createdAt: 1, zitate: n.zitate }]
    expect(suche(msg, 'tag = 24')).toHaveLength(1)
    expect(suche(msg, 'auch hier')).toHaveLength(1)
    expect(suche(msg, 'Aus der Datei')).toHaveLength(0)
  })
  it('eingespeiste Nachricht: Frage oder Anweisung entscheidet der eigene Text; die Daten gehen mit', () => {
    const frage = mitZitaten([{ ...A, text: 'Soll ich das ändern?' }], 'Lass es so.')
    const s = steerMessage({ id: '1', text: frage.text, zitate: frage.zitate })
    expect(s.content).toBe(`${frage.text}\n\n${HARNESS_STEER_NOTE}`)
    expect(s.zitate).toEqual(frage.zitate)
    const q = mitZitaten([A], 'Warum?')
    expect(steerMessage({ id: '1', text: q.text, zitate: q.zitate }).content).toContain(HARNESS_STEER_QUESTION_NOTE)
  })
})

describe('Bilder am Zitat', () => {
  const m = mitZitaten([{ ...A, bilder: [BILD('a').file] }, B, { ...A, id: 'c', bilder: [BILD('b').file] }], 'Mein Text')
  const msg: ChatMessage = { role: 'user', content: m.text, createdAt: 1, zitate: m.zitate, images: [BILD('a'), BILD('b'), BILD('c')] }
  it('gehen in der Reihenfolge Zitat, seine Bilder, naechstes Zitat, Text, uebrige Bilder ans Modell - und jedes Mal gleich', () => {
    const sende = (): { content: { type: string; text?: string; image_url?: { url: string } }[] } => toOpenAiMessages([msg], { vision: true, hashOnly: true })[0] as never
    const c = sende().content
    expect(c.map((p) => (p.type === 'text' ? 'text' : p.image_url!.url.slice(12, 13)))).toEqual(['text', 'a', 'text', 'b', 'text', 'c'])
    expect(c.filter((p) => p.type === 'text').map((p) => p.text).join('')).toBe(m.text)
    expect(JSON.stringify(sende())).toBe(JSON.stringify(sende()))
  })
  it('ohne Bildverstaendnis steht der ganze Text mit Platzhaltern da; Nachrichten ohne Zitat bleiben, wie sie waren', () => {
    const o = toOpenAiMessages([msg], { vision: false })[0] as { content: string }
    expect(o.content.startsWith(m.text)).toBe(true)
    expect(o.content.match(/\[Bild: /g)).toHaveLength(3)
    const alt = toOpenAiMessages([{ role: 'user', content: 'Hallo', createdAt: 1, images: [BILD('a')] }], { vision: true, hashOnly: true })[0]
    expect(JSON.stringify(alt)).toBe(`{"role":"user","content":[{"type":"text","text":"Hallo"},{"type":"image_url","image_url":{"url":"forge-image:${BILD('a').file}"}}]}`)
  })
  it('Hauptprozess: Bilder der Zitate zuerst, hoechstens acht Dateien, gespeicherte Namen werden wieder zu Pfaden', () => {
    const e = mitZitaten([{ ...A, bilder: ['/tmp/x.png', BILD('d').file] }], 'Text')
    const r = zitatAnhaenge('/daten', e.text, e.zitate, ['/p/notiz.txt', '/tmp/x.png'])
    expect(r.paths).toEqual(['/tmp/x.png', `/daten/attachments/${BILD('d').file}`, '/p/notiz.txt'])
    expect(zitatAnhaenge('/daten', 'Nur Text', undefined, Array.from({ length: 12 }, (_, i) => `/p/${i}`)).paths).toHaveLength(8)
    const fertig = zitateMitBildern(r.zitate, [{ path: '/tmp/x.png', name: 'x.png', content: '', truncated: false, chars: 0, image: BILD('e') }, { path: r.paths[1]!, name: 'd', content: 'geht nicht', truncated: false, chars: 0 }])
    expect(fertig!.liste[0]!.bilder).toEqual([BILD('e').file]) // was kein Bild wurde, faellt weg
  })
  it('kaputte oder fremde Angaben aus App und Fenster: die Nachricht kommt trotzdem an', () => {
    expect(zitateFeld.parse({ laenge: 'x', liste: [] })).toBeUndefined()
    expect(zitateFeld.parse(undefined)).toBeUndefined()
    const ok = mitZitaten([{ ...A, stelle: { n: 1, rolle: 'assistant', ab: 0, lang: 5, kopf: 'Um2Uh', fuss: 'Um2Uh' } }], 'x').zitate
    expect(zitateFeld.parse(JSON.parse(JSON.stringify(ok)))).toEqual(ok)
  })
})
