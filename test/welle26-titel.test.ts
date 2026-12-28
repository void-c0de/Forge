// Welle 26 A: automatische Chat-Titel - rein lokal, regelbasiert, ohne Modell-Aufruf. Nur erfundene Beispiel-Prompts.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoTitle, clipTitle, isDefaultTitle, TITLE_MAX, DEFAULT_TITLE } from '../src/core/title'
import { toOpenAiMessages } from '../src/core/llm/openai-client'

const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('../src/main/settings', () => ({
  dataDir: () => {
    mkdirSync(h.dir, { recursive: true })
    return h.dir
  },
  writeJsonAtomic: (p: string, d: unknown) => {
    writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8')
    renameSync(p + '.tmp', p)
  },
  loadSettings: () => {
    throw new Error('nicht im Test')
  }
}))
import { appendMessages, createSession, getSession, renameSession, saveSession, setSessionMeta, sessionTitleFor } from '../src/main/sessions'

describe('Welle 26: autoTitle – Beispiele (erfunden)', () => {
  const cases: [string, string][] = [
    // Objekt + Zweck
    ['Ich will ein Tool, mit dem ich PDF-Dateien analysieren kann', 'Tool: PDF-Dateien analysieren'],
    ['Ich möchte gerne ein Programm, mit dem man MP3-Dateien umbenennen kann.', 'Programm: MP3-Dateien umbenennen'],
    ['Kannst du mir ein Tool bauen, mit dem ich PDFs zusammenfügen kann?', 'Tool: PDFs zusammenfügen'],
    ['Baue mir einen Emulator für den Game Boy in C++, um alte ROMs zu testen', 'Emulator für Game Boy bauen'],
    // Fehlerbehebung
    ['Fix den Bug in parser.ts wo leere Zeilen übersprungen werden', 'Bug in parser.ts beheben'],
    ['Behebe bitte den Absturz in render.cpp, wenn das Fenster minimiert wird', 'Absturz in render.cpp beheben'],
    ['bitte die Tests in foo.test.ts reparieren', 'Tests in foo.test.ts reparieren'],
    ['Can you please fix the bug in main.cpp where the loop never ends?', 'Fix bug in main.cpp'],
    // Fragen
    ['Wie funktioniert der KV-Cache in llama.cpp?', 'Wie KV-Cache in llama.cpp funktioniert'],
    ['Kannst du mir erklären, wie Promises in JavaScript funktionieren?', 'Wie Promises in JavaScript funktionieren'],
    ['Hey Forge, was ist der Unterschied zwischen TCP und UDP?', 'Unterschied zwischen TCP und UDP'],
    ['How does async/await work in Python?', 'How does async/await work in Python'],
    // Bitten / Erstellen
    ['Hallo! Kannst du mir bitte ein Python-Skript schreiben, das CSV-Dateien zusammenführt? Danke!', 'Python-Skript: CSV-Dateien zusammenführen'],
    ['Schreib mir eine REST-API in Go mit JWT-Login 😊', 'REST-API in Go mit JWT-Login schreiben'],
    ['I want a CLI tool that converts PNG to WebP', 'CLI tool'],
    ['Ich möchte, dass du die README.md auf Englisch übersetzt.', 'README.md auf Englisch übersetzen'],
    ['Ich brauche Hilfe: Mein Docker-Container startet nicht', 'Docker-Container startet nicht'],
    ['Implementiere Dark Mode in React', 'Dark Mode in React implementieren'],
    // Befehle/Dateinamen bleiben klein
    ['npm run build schlägt fehl mit Fehler TS2345', 'npm run build schlägt fehl'],
    ['parser.ts liefert falsche Zeilennummern', 'parser.ts liefert falsche Zeilennummern'],
    // Grenzfaelle
    ['', DEFAULT_TITLE],
    ['   \n\t ', DEFAULT_TITLE],
    ['🚀🔥✨', DEFAULT_TITLE],
    ['hallo', DEFAULT_TITLE],
    ['```python\nprint("hi")\n```', DEFAULT_TITLE]
  ]
  for (const [input, want] of cases) {
    it(`${JSON.stringify(input.slice(0, 50))} → ${JSON.stringify(want)}`, () => expect(autoTitle(input)).toBe(want))
  }
})

describe('Welle 26: autoTitle – lange Prompts, Code, Stacktraces', () => {
  it('Spezifikation: erste aussagekräftige Überschrift (generische wie „Kontext“ zählen nicht)', () => {
    const spec = '## Kontext\nWir haben ein altes System.\n\n# Spezifikation: Rechnungs-Export als CSV\n\n- src/export.ts\n- src/csv.ts\n\n## Anforderungen\n1. Spalten …'
    expect(autoTitle(spec)).toBe('Rechnungs-Export als CSV')
  })
  it('ohne Überschrift: erste aussagekräftige Zeile, Pfad-Listen und Code-Blöcke werden übersprungen', () => {
    const t = '- src/a.ts\n- src/b/c.tsx\n```ts\nconst x = 1;\n```\nDie Seitenleiste soll sich die Breite merken.\nDetails folgen.'
    expect(autoTitle(t)).toBe('Seitenleiste: Breite merken')
  })
  it('nur eine Fehlermeldung eingefügt: Art und eigene Datei', () => {
    const t = "TypeError: Cannot read properties of undefined (reading 'map')\n    at App (src/App.tsx:12:5)\n    at renderWithHooks (react-dom.js:1:2)"
    expect(autoTitle(t)).toBe('TypeError in App.tsx')
  })
  it('Python-Traceback vor dem Satz: der Satz zählt', () => {
    const t = 'Traceback (most recent call last):\n  File "main.py", line 3, in <module>\nWarum stürzt main.py beim Start ab?'
    expect(autoTitle(t)).toBe('main.py stürzt beim Start ab')
  })
  it('nur Code: kein Titel aus der ersten Code-Zeile', () => {
    expect(autoTitle('#include <stdio.h>\nint main() { return 0; }')).toBe(DEFAULT_TITLE)
  })
  it('nie ein halber Satz: höchstens TITLE_MAX Zeichen und 6 Wörter, nie „…“, kein Punkt am Ende', () => {
    const t = autoTitle('Erstelle eine sehr lange Beschreibung einer Anwendung zur Verwaltung von Rezepten mit Kategorien und Bildern.')
    expect(t.length).toBeLessThanOrEqual(TITLE_MAX)
    expect(t).not.toContain('…')
    expect(t.split(' ').length).toBeLessThanOrEqual(6)
    expect(isDefaultTitle(autoTitle('Teste die Datei.'))).toBe(true) // sagt nicht, welche
  })
  it('Emojis und Höflichkeiten am Ende fallen weg, Akronyme/Sprachen bleiben', () => {
    expect(autoTitle('🙂 Bitte portiere den Parser von Python nach C++, danke! 🙏')).toBe('Parser von Python nach C++ portieren')
  })
  it('Markdown-Links und Inline-Code werden zu Text', () => {
    expect(autoTitle('Wie nutze ich `useEffect` mit [React](https://react.dev)?')).toBe('useEffect mit React nutzen')
  })
  it('clipTitle kürzt an der Wortgrenze ohne hängendes Bindewort', () => {
    expect(clipTitle('kurz')).toBe('kurz')
    expect(clipTitle('a'.repeat(100)).length).toBe(TITLE_MAX)
    expect(clipTitle('Ausgaben-App mit Monatsübersicht und Kategorien')).toBe('Ausgaben-App mit Monatsübersicht')
  })
  it('jede Ausgabe: nicht leer, <= TITLE_MAX, ohne Zeilenumbruch und ohne Punkt am Ende', () => {
    const inputs = ['x', '???', '...', '1234', 'a\nb', '# \n', '> Zitat: Bitte prüfen.', '| a | b |\n|---|---|', 'https://example.invalid/pfad', '    at foo (a.js:1:1)']
    for (const i of inputs) {
      const t = autoTitle(i)
      expect(t.length).toBeGreaterThan(0)
      expect(t.length).toBeLessThanOrEqual(60)
      expect(t).not.toMatch(/\n/)
      expect(t).not.toMatch(/\.$/)
    }
  })
})

describe('Welle 26: Sitzungstitel im Hauptprozess', () => {
  beforeEach(async () => { h.dir = await mkdtemp(join(tmpdir(), 'forge-w26-')) })
  afterEach(async () => { await rm(h.dir, { recursive: true, force: true }) })
  const user = (content: string): { role: 'user'; content: string; createdAt: number } => ({ role: 'user', content, createdAt: 1 })

  it('erste Benutzer-Nachricht ergibt den regelbasierten Titel', () => {
    const s = createSession('', 'auto', 'm')
    appendMessages(s.id, [user('Ich will ein Tool, mit dem ich PDF-Dateien analysieren kann')], null)
    expect(getSession(s.id).title).toBe('Tool: PDF-Dateien analysieren')
  })
  it('Harness-Block und Anhänge zählen nicht', () => {
    const content = 'Fix den Bug in parser.ts wo es hakt\n\n[Harness] Nutze verify.\n\n[Anhang: geheim.txt]\n```\n# Überschrift im Anhang\n```'
    expect(sessionTitleFor(content)).toBe('Bug in parser.ts beheben')
    expect(sessionTitleFor('\n\n[Anhang: nur.txt]\n```\nInhalt\n```')).toBe(DEFAULT_TITLE)
  })
  it('vom Benutzer umbenannt (rename/setMeta) wird nie überschrieben – auch nicht „Neue Unterhaltung“', () => {
    const a = createSession('', 'auto', 'm')
    renameSession(a.id, DEFAULT_TITLE)
    appendMessages(a.id, [user('Wie funktioniert X?')], null)
    expect(getSession(a.id).title).toBe(DEFAULT_TITLE)
    expect(getSession(a.id).titleManual).toBe(true)
    const b = createSession('', 'auto', 'm')
    setSessionMeta(b.id, { title: 'Mein Titel' })
    appendMessages(b.id, [user('Wie funktioniert Y?')], null)
    expect(getSession(b.id).title).toBe('Mein Titel')
  })
  it('alte Sitzungen ohne Feld titleManual: bestehender Titel bleibt, Standardtitel wird ersetzt', () => {
    const s = createSession('', 'auto', 'm')
    const old = getSession(s.id)
    delete (old as { titleManual?: boolean }).titleManual
    old.title = 'Alter Titel aus Welle 9'
    saveSession(old)
    appendMessages(s.id, [user('Wie funktioniert Z?')], null)
    expect(getSession(s.id).title).toBe('Alter Titel aus Welle 9')
  })
  it('der Titel geht nie ans Modell', () => {
    const s = createSession('', 'auto', 'm')
    appendMessages(s.id, [user('Wie funktioniert der Planer?')], null)
    const sess = getSession(s.id)
    const wire = JSON.stringify(toOpenAiMessages(sess.messages))
    expect(sess.title).toBe('Wie Planer funktioniert')
    expect(wire).not.toContain('"Wie funktioniert der Planer"')
    expect(wire).not.toContain('titleManual')
  })
})
