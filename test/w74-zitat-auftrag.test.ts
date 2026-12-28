// Welle 74, Zitieren: Was Forge als Auftrag versteht. Das Zitierte ist nie selbst ein Auftrag, und die eigenen Worte stehen ueberall vorn, wo
// nur der Anfang behalten wird (Kritiker, Zusammenfassung, Hinweise im Lauf, unabhaengiger Pruefer). Erfundene Daten.
import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../src/core/types'

vi.mock('electron', () => ({}))
import { aufgabeMitZitat, auftragOhneZitat, eigeneWorte, mitZitaten, type Zitat } from '../src/core/zitat'
import { HARNESS_STEER_NOTE, HARNESS_STEER_QUESTION_NOTE } from '../src/core/types'
import { isAnswerOnlyRequest, originalTaskFrom, steerMessage } from '../src/core/agent'
import { auftragVon } from '../src/core/context/compressor'
import { criticPrompt } from '../src/core/review/critic'
import { parseDirectives } from '../src/core/prompts/directives'
import { isContinuationText, taskFromMessages } from '../src/main/pruefer-flow'

const LANG = 'Ein langer erfundener Satz aus der Antwort. '.repeat(80)
const z = (text: string, o: Partial<Zitat> = {}): Zitat => ({ id: `z${text.length}`, art: 'antwort', text, ...o })
const u = (l: Zitat[], t: string, at = 1): ChatMessage => { const m = mitZitaten(l, t); return { role: 'user', content: m.text, ...(m.zitate ? { zitate: m.zitate } : {}), createdAt: at } as ChatMessage }

describe('eigene Worte', () => {
  it('nur Notizen und eigener Text; nur zitiert = nichts (Titel und Anzeige nehmen dann den Anfang des Zitats)', () => {
    const nur = u([z('Nur lesen, nichts ändern.')], '')
    expect(eigeneWorte(nur.content, nur.zitate)).toBe('')
    expect(auftragOhneZitat(nur.content, nur.zitate)).toBe('Nur lesen, nichts ändern.')
    const m = u([z('Nur lesen.', { notiz: 'Gilt das hier?' })], 'Bitte beheben')
    expect(eigeneWorte(m.content, m.zitate)).toBe('Gilt das hier?\nBitte beheben')
    expect(eigeneWorte('Hallo', undefined)).toBe('Hallo')
  })
  it('zitierte Stichwörter, Dateien und Adressen lösen nichts aus', () => {
    for (const t of ['Soll ich das ohne Prüfung machen?', 'nur src/a.ts ändern', 'Siehe https://github.com/fremd/repo', 'Ich habe noch keinen Code geändert, nur erklärt.']) {
      const m = u([z(t)], '')
      const d = parseDirectives(eigeneWorte(m.content, m.zitate))
      expect(d.labels, t).toEqual([])
      expect(d.github ?? [], t).toEqual([])
      expect(isAnswerOnlyRequest(eigeneWorte(m.content, m.zitate), d.intents ?? []), t).toBe(false)
    }
  })
})

describe('Aufgabe mit den eigenen Worten vorn', () => {
  it('erst die eigenen Worte, dann kurz das Zitierte mit Herkunft', () => {
    const m = u([z('Danach fehlt ein Eintrag.', { notiz: 'Warum?' }), z('const tag = 24', { art: 'datei', name: 'src/zeit.ts', von: 3 })], 'Bitte beheben')
    expect(aufgabeMitZitat(m.content, m.zitate)).toBe('Warum?\nBitte beheben\n\n(Dazu zitiert. Aus deiner Antwort: „Danach fehlt ein Eintrag.“ Aus der Datei src/zeit.ts, Zeile 3: „const tag = 24“)')
    expect(aufgabeMitZitat('Hallo', undefined)).toBe('Hallo')
    const nur = u([z('Danach fehlt ein Eintrag.')], '')
    expect(aufgabeMitZitat(nur.content, nur.zitate)).toBe('(Nur zitiert, ohne eigenen Text. Aus deiner Antwort: „Danach fehlt ein Eintrag.“)')
    const viele = u(Array.from({ length: 12 }, (_, i) => z(`${i} ${LANG}`)), 'Runde ab statt auf.')
    expect(aufgabeMitZitat(viele.content, viele.zitate).length).toBeLessThan(900)
  })
  it('Kritiker und Zusammenfassung behalten den Wunsch auch hinter langen Zitaten', () => {
    const m = u([z(LANG, { art: 'datei', name: 'src/zeit.ts', von: 1, bis: 90 }), z(LANG)], 'Runde ab statt auf.')
    expect(m.content.length).toBeGreaterThan(4000)
    expect(criticPrompt(aufgabeMitZitat(m.content, m.zitate), 'diff')).toContain('Runde ab statt auf.')
    expect(auftragVon(m)).toContain('Runde ab statt auf.')
    expect(originalTaskFrom([m, { role: 'assistant', content: 'ok', createdAt: 2 } as ChatMessage, { role: 'user', content: 'weiter', createdAt: 3 } as ChatMessage])).toContain('Runde ab statt auf.')
  })
  it('„weiter“ mit Zitat ist eine Fortsetzung, ein zitiertes „weiter“ nicht', () => {
    const erste = { role: 'user', content: 'Baue den Zähler um', createdAt: 1 } as ChatMessage
    expect(originalTaskFrom([erste, u([z('Schritt 2 fehlt noch.')], 'weiter', 3)])).toBe('Baue den Zähler um')
    expect(originalTaskFrom([erste, u([z('Ja, mach weiter.')], 'Baue zuerst den Export.', 3)])).toContain('Baue zuerst den Export.')
  })
  it('Harness-Hinweise und Anhänge zählen nicht zum Auftrag', () => {
    const m = u([z('eins')], 'Bitte beheben')
    expect(auftragVon({ ...m, content: `${m.content}\n\n[Harness] Hinweis\n\n[Anhang: a.txt]\nx` })).toBe('Bitte beheben\n\n(Dazu zitiert. Aus deiner Antwort: „eins“)')
  })
})

describe('Nachricht mitten im Lauf', () => {
  it('eine Frage in der Notiz ist eine Zwischenfrage; nur zitiert ist keine', () => {
    const q = mitZitaten([z('Der Test prüft das nicht.', { notiz: 'Warum nicht?' })], '')
    expect(steerMessage({ id: '1', text: q.text, zitate: q.zitate }).content).toContain(HARNESS_STEER_QUESTION_NOTE)
    const nur = mitZitaten([z('Soll ich das ändern?')], '')
    expect(steerMessage({ id: '1', text: nur.text, zitate: nur.zitate }).content).toBe(`${nur.text}\n\n${HARNESS_STEER_NOTE}`)
  })
})

describe('Unabhängiger Prüfer', () => {
  const erste = { role: 'user', content: 'Baue eine Funktion rabatt(preis), 10 % ab 100 Euro.', createdAt: 1 } as ChatMessage
  const aend: Partial<Zitat> = { art: 'aenderung', name: 'src/r.js', von: 3, bis: 3 }
  const CODE = 'return preis > 100 ? preis * 0.9 : preis'
  it('„weiter“ mit einer zitierten Codezeile ist keine Aufgabe', () => {
    expect(taskFromMessages([erste, u([z(CODE, aend)], 'weiter', 3)])).toBe(erste.content)
    expect(isContinuationText('weiter')).toBe(true)
  })
  it('zitierter Code kommt nie zum blinden Tester, der eigene Wunsch immer; Zitate aus dem Gespräch sind als solche gekennzeichnet', () => {
    const t = taskFromMessages([erste, u([z(CODE, aend), z(LANG)], 'Runde ab statt auf.', 3)])
    expect(t).toContain('Runde ab statt auf.')
    expect(t).not.toContain('0.9')
    expect(t).toContain('Dazu zitiert, keine Anforderung')
    for (const art of ['datei', 'schritt', 'gedanke', 'aenderung'] as const) expect(taskFromMessages([erste, u([z(CODE, { art })], 'Das ist falsch.', 3)]), art).not.toContain('0.9')
  })
  it('nur zitiert ist keine Anforderung, und zitierte Auslöser starten keine Prüfung', () => {
    expect(taskFromMessages([erste, u([z(CODE, aend)], '', 3)])).toBe(erste.content)
    expect(taskFromMessages([erste, u([z('Soll ich das unabhängig prüfen?')], 'Nein, baue den Export.', 3)])).toContain('baue den Export.')
  })
})
