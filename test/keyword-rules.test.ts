// Stichwort-/Absichts-Erkennung (Regeltabelle RULES): grosse Beispieltabelle positiv/negativ, Fehlalarme, eigene Stichwoerter.
// Nur erfundene Testsaetze.
import { describe, expect, it } from 'vitest'
import { RULES, matchRules, parseDirectives, isSmallTalk, isKnowledgeQuestion, directiveSpans, maskText, compileCustomRules, customPatternToRegex, editDistance } from '../src/core/prompts/directive-patterns'
import { directivesNote } from '../src/core/prompts/directives'
import type { CustomKeywordRule } from '../src/core/types'

const ids = (t: string): string[] => matchRules(t).map((h) => h.rule.id)
const none = { found: [], missing: [], skipped: [] }

// [Satz, erwartete Regel-ID]
const POSITIVE: [string, string][] = [
  // Fehler beheben
  ['fix den Login', 'fix'], ['fixe bitte main.cpp', 'fix'], ['Behebe den Fehler in der Suche', 'fix'], ['kannst du das reparieren?', 'fix'],
  ['korrigiere die Berechnung', 'fix'], ['bugfix für den Export', 'fix'], ['mach das wieder lauffähig', 'fix'], ['please fix the crash', 'fix'],
  ['der Build geht nicht', 'broken'], ['das funktioniert nicht mehr', 'broken'], ['Login ist kaputt', 'fix'], ['there is a bug in the parser', 'fix'],
  ['the button is not working', 'broken'], ['klappt nicht', 'broken'], ['es kompiliert nicht', 'broken'], ['die App startet nicht', 'broken'], ['läuft net', 'broken'],
  // Debuggen
  ['debugge das bitte', 'debug'], ['das Programm stürzt ab', 'debug'], ['segfault beim Start', 'debug'], ['warum kommt diese Exception?', 'debug'],
  ['hier der stack trace', 'debug'], ['die App hängt sich auf', 'debug'], ['crash nach dem Speichern', 'debug'], ['Absturz beim Laden', 'debug'],
  // Feature
  ['baue einen Dunkelmodus ein', 'feature'], ['füge einen Export-Knopf hinzu', 'feature'], ['implementiere die Suche', 'feature'], ['neues Feature: Login per Token', 'feature'],
  ['add a dark mode', 'feature'], ['Erstelle eine Funktion add(a, b)', 'feature'], ['schreib mir ein Skript, das Logs zippt', 'feature'], ['ich brauche eine neue Einstellung für den Port', 'feature'],
  ['Export als CSV hinzufügen', 'feature'], ['implement a cache layer', 'feature'], ['mach eine neue Seite für Statistiken', 'feature'],
  // Refactoring
  ['refactor die Klasse Parser', 'refactor'], ['räum den Code auf', 'refactor'], ['vereinfache die Funktion', 'refactor'], ['bau das um', 'refactor'],
  ['clean up the module', 'refactor'], ['refaktoriere das bitte', 'refactor'], ['strukturiere das um, umstrukturieren', 'refactor'], ['mach den Code lesbarer machen', 'refactor'],
  // Erklaeren
  ['erkläre mir die Funktion parse', 'explain'], ['was macht dieser Code', 'explain'], ['wie funktioniert der Cache?', 'explain'], ['explain this function', 'explain'],
  ['erklaer das bitte', 'explain'], ['kannst du mir das erklären', 'explain'], ['wozu dient die Klasse', 'explain'], ['was bedeutet dieser Fehler', 'explain'],
  // Review
  ['review den Code', 'review'], ['mach ein Code-Review', 'review'], ['schau dir das mal durch', 'review'], ['überprüfe den Code auf Fehler', 'review'],
  ['was hältst du von der Lösung', 'review'], ['guck mal drüber', 'review'], ['Verbesserungsvorschläge für die API?', 'review'],
  // Tests
  ['schreib Tests für parse()', 'tests'], ['ergänze Unit-Tests', 'tests'], ['füge Testfälle hinzu', 'tests'], ['write unit tests for the parser', 'tests'],
  ['Testabdeckung erhöhen', 'tests'], ['mach einen Test für den Login', 'tests'], ['Tests schreiben für die API', 'tests'],
  // Performance
  ['mach das schneller', 'perf'], ['optimiere die Schleife', 'perf'], ['das ist zu langsam', 'perf'], ['Speicherverbrauch senken', 'perf'],
  ['speed up the build', 'perf'], ['wo ist der Flaschenhals', 'perf'], ['memory leak im Server', 'perf'], ['Performance verbessern', 'perf'],
  // Doku
  ['dokumentiere die API', 'docs'], ['schreib eine README', 'docs'], ['ergänze Kommentare', 'docs'], ['Docstrings hinzufügen', 'docs'], ['write the docs', 'docs'], ['aktualisiere die Doku', 'docs'],
  // Plan
  ['plane die Umstellung auf Vite', 'plan'], ['erstelle einen Plan', 'plan'], ['wie würdest du vorgehen?', 'plan'], ['mach ein Konzept für den Login', 'plan'], ['how would you approach this', 'plan'],
  // Dringend
  ['dringend!', 'urgent'], ['asap bitte', 'urgent'], ['so schnell wie möglich fixen', 'urgent'], ['es eilt', 'urgent'],
  // Antwort/Format
  ['antworte kurz', 'brief'], ['fass dich kurz', 'brief'], ['kurz und knapp bitte', 'brief'], ['in einem Satz', 'brief'], ['tl;dr', 'brief'], ['keep it short', 'brief'], ['bitte kurz antworten', 'brief'], ['kurz erklären reicht', 'brief'],
  ['nur Code bitte', 'codeOnly'], ['ohne Erklärung', 'codeOnly'], ['keine Erklärung, nur der Code', 'codeOnly'], ['just the code', 'codeOnly'], ['no explanation please', 'codeOnly'],
  ['antworte auf Englisch', 'lang'], ['answer in German', 'lang'], ['schreib mir bitte auf Spanisch', 'lang'], ['Erklär das, auf Englisch bitte', 'lang'], ['auf Englisch', 'lang'],
  ['als Tabelle bitte', 'table'], ['stell das tabellarisch dar', 'table'], ['as a table', 'table'],
  ['als Liste', 'list'], ['in Stichpunkten', 'list'], ['stichpunktartig', 'list'], ['as bullet points', 'list'],
  // Gespraech
  ['ja', 'confirm'], ['ja, mach', 'confirm'], ['mach weiter', 'confirm'], ['weiter', 'confirm'], ['los', 'confirm'], ['ok', 'confirm'], ['okay!', 'confirm'],
  ['klingt gut, mach das', 'confirm'], ['go ahead', 'confirm'], ['jap bitte', 'confirm'], ['ja bitte', 'confirm'], ['passt, leg los', 'confirm'],
  ['stopp', 'stop'], ['stop!', 'stop'], ['lass es', 'stop'], ['vergiss es', 'stop'], ['hör auf', 'stop'], ['abbrechen', 'stop'], ['nicht weitermachen', 'stop'], ['bitte stopp', 'stop'],
  ['wo wird die Config geladen?', 'question'], ['welche Dateien nutzen den Parser?', 'question'], ['gibt es einen Test dafür?', 'question'],
  // Arbeitsweise (Welle 8, unveraendert)
  ['nur lesen bitte', 'readOnly'], ['Analysiere den Code, nichts ändern', 'readOnly'], ['fass nichts an', 'readOnly'], ['ändere nichts', 'readOnly'],
  ['ohne verify', 'noVerify'], ['nicht prüfen', 'noVerify'], ['skip verify', 'noVerify'], ['ohne Nachdenken', 'thinkOff'], ['denk gründlich nach', 'thinkHard'],
  ['überleg dir das genau', 'thinkHard'], ['lies alles', 'readAll'], ['in Etappen', 'stagesOn'], ['ohne Etappen', 'stagesOff'], ['merke dir: Tabs', 'remember'],
  ['recherchiere das', 'web'], ['such im Internet nach SFML 3', 'web'], ['Prüfbefehl: npm test', 'verifyCommand'], ['ändere nur main.cpp', 'focus'], ['lerne aus notizen.md', 'learn'],
  ['crawle die Doku', 'crawl']
]

// [Satz, Regel-ID, die NICHT greifen darf] - Fehlalarme
const NEGATIVE: [string, string][] = [
  ['ich teste gerade', 'tests'], ['test', 'tests'], ['nur ein test', 'tests'], ['teste ob der Build geht', 'tests'], ['schreib keine Tests', 'tests'], ['ohne Tests bitte', 'tests'],
  ['benenne `stop()` in `halt()` um', 'stop'], ['stop the server and restart it', 'stop'], ['stopp, das ist falsch: nimm int statt long', 'stop'],
  ['öffne fix.cpp', 'fix'], ['die Datei `fixture.json` laden', 'fix'], ['prefix und suffix setzen', 'fix'], ['nicht fixen, nur erklären', 'fix'], ['https://example.com/fix-it lesen', 'fix'],
  ['keine Refactorings bitte', 'refactor'], ['ohne Umbau', 'refactor'], ['refactor.ts öffnen', 'refactor'],
  ['der Plan-Modus ist an', 'plan'], ['der Plan ist gut', 'plan'], ['Planet Erde', 'plan'],
  ['ja das ist falsch, ändere X', 'confirm'], ['ja, aber nimm den anderen Parser', 'confirm'], ['ok, jetzt fix den Login', 'confirm'], ['weiter so mit dem Export und dann Tests', 'confirm'],
  ['Recherchiere kurz', 'brief'], ['kurz danach stürzt es ab', 'brief'], ['ein kurzer Test', 'brief'],
  ['übersetze den Text auf Englisch', 'lang'], ['die Doku liegt auf Englisch vor', 'lang'],
  ['warum ist der Himmel blau?', 'debug'], ['ist das schnell genug?', 'perf'],
  ['kein Code-Review nötig', 'review'], ['der Server läuft', 'broken'], ['funktioniert jetzt', 'broken'], ['das ist kein Bug', 'broken'],
  ['speichere die Doku', 'docs'], ['lies die Doku', 'docs'],
  ['Was ist der Stand?', 'explain'], ['fixe den Login und füge Tests hinzu?', 'question'], ['kannst du den Login fixen?', 'question'],
  ['"nur lesen" ist ein Stichwort', 'readOnly'], ['in `stages.ts` die Etappen prüfen', 'stagesOn'],
  // Verneinung DANACH (Pruefung)
  ['erkläre nicht, mach einfach', 'explain'], ['das stürzt nicht mehr ab, danke', 'debug'], ['Review nicht nötig, einfach umsetzen', 'review']
]

describe('Regeltabelle: Aufbau', () => {
  it('jede Regel hat id, Gruppe, Chip, Hilfetext und Beispiele; ids eindeutig', () => {
    const seen = new Set<string>()
    for (const r of RULES) {
      expect(r.id && r.label && r.help && r.group, r.id).toBeTruthy()
      expect(r.examples.length, r.id).toBeGreaterThan(0)
      expect(seen.has(r.id), r.id).toBe(false)
      seen.add(r.id)
      expect(!!(r.re || r.test || r.helpOnly), r.id).toBe(true)
    }
  })
  it('die Beispiele jeder Regel loesen sie aus (Hilfe = Wahrheit)', () => {
    for (const r of RULES) {
      for (const ex of r.examples) {
        if (r.id === 'smalltalk') { expect(isSmallTalk(ex), ex).toBe(true); continue }
        if (r.id === 'knowledgeQ') { expect(isKnowledgeQuestion(ex), ex).toBe(true); continue }
        const got = ids(ex)
        const same = r.id === 'broken' ? got.includes('broken') || got.includes('fix') : got.includes(r.id)
        expect(same, `${r.id}: "${ex}" -> ${got.join(',')}`).toBe(true)
      }
    }
  })
  it(`mindestens 150 Beispielsaetze (${POSITIVE.length + NEGATIVE.length})`, () => {
    expect(POSITIVE.length + NEGATIVE.length).toBeGreaterThanOrEqual(150)
  })
})

describe('Regeltabelle: positiv', () => {
  it.each(POSITIVE)('„%s“ -> %s', (t, id) => {
    expect(ids(t), ids(t).join(',')).toContain(id)
  })
})

describe('Regeltabelle: Fehlalarme', () => {
  it.each(NEGATIVE)('„%s“ -> nicht %s', (t, id) => {
    expect(ids(t), ids(t).join(',')).not.toContain(id)
  })
})

describe('Smalltalk', () => {
  const YES = ['hallo', 'Hallo!', 'hallooo', 'hi', 'hey forge', 'moin moin', 'servus zusammen', 'guten Morgen!', 'gute nacht', 'na du?', 'yo', 'huhu',
    'danke', 'danke dir!', 'vielen Dank', 'dankeschön', 'thx', 'thanks a lot', 'merci', 'super, danke', 'top danke', 'perfekt, danke dir',
    'das hat geholfen super, danke dir', 'hat geklappt, danke', 'gut gemacht', 'cool', 'nice', 'lol', 'haha',
    'test', 'Test', 'test test', 'testing 123', 'ich teste gerade', 'Ich teste gerade ob du antwortest', 'nur ein test', 'ping', 'bist du da?', 'hörst du mich?',
    'wie gehts?', 'wie geht es dir?', 'was geht ab', 'alles klar?', 'wer bist du', 'was kannst du', 'was kannst du alles machen?', 'who are you', 'how are you',
    'dnake', 'hallp', 'thnaks', 'tschüss', 'bis später', '👍', ':)']
  const NO = ['ja', 'ok', 'weiter', 'mach weiter', 'fix main.cpp', 'baue einen Dunkelmodus ein', 'teste ob der Build geht', 'teste die Funktion add',
    'ich teste gerade die neue Funktion', 'lies README.md', 'Erstelle eine Funktion add(a, b)', 'hallo, fix bitte den Login', 'danke, jetzt noch Tests schreiben',
    'test.ts anpassen', '`test`', 'hallo\nzweite Zeile', 'Dark Mode', 'warum ist der Build rot?', 'was ist ein Mutex?', 'super, jetzt baue X ein', 'hallo #Doku',
    'danke! Außerdem noch eine Sache: kannst du die Hinweise unsichtbar machen und die Erkennung ausbauen, damit es besser funktioniert?',
    // "testen" ist meist ein Auftrag (Tests laufen lassen) - Smalltalk wuerde Werkzeuge sperren
    'nochmal testen', 'jetzt testen', 'teste nochmal', 'kurz testen', 'testen', 'tests', 'testlauf']
  it.each(YES)('Smalltalk: „%s“', (t) => expect(isSmallTalk(t)).toBe(true))
  it.each(NO)('kein Smalltalk: „%s“', (t) => expect(isSmallTalk(t)).toBe(false))
})

describe('Wissensfrage (ohne Tools)', () => {
  const YES = ['was ist ein Mutex?', 'Was ist der Unterschied zwischen TCP und UDP?', 'erklär mir Rekursion', 'wie funktioniert TCP?', 'what is a closure?',
    'was bedeutet Idempotenz', 'warum braucht man einen Mutex?', 'Was ist der Unterschied zwischen let und const?', 'warum gibt es Generics?', 'Kannst du mir Pointer erklären?', 'wie funktioniert ein Hash-Set?', 'explain dependency injection']
  const NO = ['was ist in main.cpp?', 'was macht parseDirectives?', 'wie funktioniert der Cache in diesem Projekt?', 'was ist der Stand?', 'was ist hier los?',
    'was ist das?', 'was ist die aktuelle Version von Node?', 'erklär mir `foo()`', 'was ist #Doku?', 'wie funktioniert unser Build?', 'was ist kaputt?',
    'erkläre mir den Fehler und fixe ihn', 'Erklär mir die API.', 'explain the parser', 'hallo', 'was ist ein Mutex? recherchiere bitte', 'what is my_var used for?',
    // Bestimmter Artikel/Pronomen = etwas im Projekt (sonst wuerden Werkzeuge gesperrt)
    'was ist der Fehler?', 'wie funktioniert der Parser?', 'warum ist das so langsam?', 'wie funktioniert das Login?', 'wer hat das geschrieben?',
    'wann wurde das geändert?', 'was ist mit den Tests?', 'what is wrong?', 'how does this work?', 'was ist die Ursache?']
  it.each(YES)('Wissensfrage: „%s“', (t) => {
    expect(isKnowledgeQuestion(t)).toBe(true)
    const d = parseDirectives(t)
    expect(d.noTools).toBe(true)
    expect(d.labels).toContain('Wissensfrage')
    expect(d.labels).not.toContain('Frage')
    expect(directivesNote(d, none)).toContain('KEINE Tools')
  })
  it.each(NO)('keine Wissensfrage: „%s“', (t) => expect(isKnowledgeQuestion(t)).toBe(false))
})

describe('parseDirectives: Wirkungen und Hinweise', () => {
  it('mit Anhang (📎) keine Wissensfrage', () => {
    expect(parseDirectives('was ist ein Mutex?', [], { attachments: 1 }).noTools).toBeUndefined()
  })
  it('Abbruch -> keine Tools, Hinweis', () => {
    const d = parseDirectives('stopp!')
    expect(d.noTools).toBe(true)
    expect(directivesNote(d, none)).toContain('Abbruch')
  })
  it('Antwortsprache mit Sprache im Chip und Hinweis', () => {
    const d = parseDirectives('Erklär die Klasse, antworte bitte auf Englisch')
    expect(d.labels).toContain('Antwort: Englisch')
    expect(directivesNote(d, none)).toContain('Antworte auf Englisch.')
  })
  it('mehrere Absichten, Hinweise ohne Dubletten (fix + broken teilen den Hinweis)', () => {
    const d = parseDirectives('Der Login geht nicht, bitte fixen und Tests schreiben, kurz und knapp antworten')
    expect(d.intents).toEqual(expect.arrayContaining(['fix', 'tests', 'brief']))
    expect(d.labels.filter((l) => l === 'Fehler beheben')).toHaveLength(1)
    const note = directivesNote(d, none)
    expect(note.match(/Absicht Fehler beheben/g)).toHaveLength(1)
  })
  it('Code in Backticks und Dateinamen loesen nichts aus', () => {
    expect(parseDirectives('benenne `stop()` um in test.ts').intents ?? []).not.toContain('stop')
    expect(maskText('a `b` c').length).toBe('a `b` c'.length)
  })
  it('Hervorhebung: Absicht blau, ganze Fragen nicht', () => {
    const t = 'bitte refactor die Klasse'
    expect(directiveSpans(t).map((s) => t.slice(s.start, s.end))).toEqual(['refactor'])
    expect(directiveSpans('wo wird die Config geladen?')).toEqual([])
    const v = 'Prüfbefehl: npm test'
    expect(directiveSpans(v).map((s) => v.slice(s.start, s.end))).toEqual(['Prüfbefehl: npm test'])
  })
  it('Tippfehler-Abstand', () => {
    expect(editDistance('dnake', 'danke')).toBe(1)
    expect(editDistance('hallo', 'hello')).toBe(1)
    expect(editDistance('fix', 'fox')).toBe(1)
  })
})

describe('Eigene Stichwoerter', () => {
  const rules: CustomKeywordRule[] = [
    { id: 'k1', enabled: true, pattern: 'release*', note: 'Erhöhe die Version in package.json.', label: 'Release', effect: 'none' },
    { id: 'k2', enabled: true, pattern: 'nur gucken', note: 'Nur anschauen.', effect: 'readOnly' },
    { id: 'k3', enabled: true, pattern: '^sql:', regex: true, note: 'Antworte nur mit SQL.', effect: 'noTools' },
    { id: 'k4', enabled: false, pattern: 'aus', note: 'nie', effect: 'none' },
    { id: 'k5', enabled: true, pattern: '([', regex: true, note: 'kaputt', effect: 'none' }
  ]
  it('einfacher Text mit *, Wortgrenzen, Gross/Klein egal', () => {
    expect(customPatternToRegex('release*', false).test('mach ein Release-Build')).toBe(true)
    expect(customPatternToRegex('nur gucken', false).test('Nur   Gucken bitte')).toBe(true)
    expect(customPatternToRegex('test', false).test('ich teste')).toBe(false)
    expect(customPatternToRegex('a*b', false).test('a und b')).toBe(true)
  })
  it('Regeln wirken: Chip, Hinweis, Wirkung; aus/kaputt ignoriert', () => {
    const d = parseDirectives('Release vorbereiten, nur gucken', rules)
    expect(d.labels).toEqual(expect.arrayContaining(['Release', 'nur gucken']))
    expect(d.readOnly).toBe(true)
    const note = directivesNote(d, none)
    expect(note).toContain('Eigenes Stichwort „Release“: Erhöhe die Version in package.json.')
    expect(parseDirectives('SQL: alle Nutzer', rules).noTools).toBe(true)
    expect(parseDirectives('aus', rules).labels).not.toContain('aus')
    const compiled = compileCustomRules(rules)
    expect(compiled.find((c) => c.rule.id === 'k5')?.re).toBeNull()
    expect(compiled.find((c) => c.rule.id === 'k5')?.error).toBeTruthy()
    expect(compiled.some((c) => c.rule.id === 'k4')).toBe(false)
  })
  it('Hervorhebung zeigt eigene Stichwoerter', () => {
    const t = 'bitte Release bauen'
    expect(directiveSpans(t, rules).map((s) => t.slice(s.start, s.end))).toContain('Release')
  })
})
