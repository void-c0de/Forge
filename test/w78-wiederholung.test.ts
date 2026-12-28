// Welle 78: Bremse gegen Text, der sich innerhalb einer Antwort endlos wiederholt. Leitsatz: im Zweifel laufen lassen. Zuerst rein (was nie
// bremsen darf, was erkannt werden muss), dann ganze Laeufe gegen die Server-Attrappe fuer jede Stufe. Nur erfundene Texte.
// Die grosse Gegenprobe mit echten Dateien: node scripts/bremse-gegenprobe.mjs
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_WIEDERHOLUNG_PREFIX, klingtFertig, kuerzeWiederholung, verlangtWiederholung, WiederholungsWache, WIEDERHOLUNG_ENDE } from '@core/review/text-wiederholung'
import { setModellProfil } from '@core/llm/engine'
import { DENKEN_NEBENBEI } from '@core/llm/openai-client'
import { profilAusVorlage } from '@core/llm/vorlage'
import { gebremst } from '@core/llm/gebremst'
import type { ChatRequest, CompletionResult } from '@core/llm/openai-client'
import { ohneVermerk } from '@core/prompts/harness-display'
import { HARNESS_WIEDERHOLT_NOTE, type ChatMessage, type ModelConfig, type RunEvent, type RunOptions, type SteerMessage } from '@core/types'
import { buildItems } from '../src/renderer/src/components/ChatView'
import { stuecke } from '../mobile/src/lib/stuecke'
import { blindCompleter } from '../src/main/pruefer'
import { kennung, suchen } from '../src/renderer/src/components/einstellungen/felder'
import { SettingsSchema } from '@core/types'

/** Wie ein Strom: Stuecke von 1 bis 7 Zeichen. null = nie gebremst, sonst die gekuerzte Antwort und wie viel bis dahin kam. */
function strom(text: string): { text: string; davor: string; bis: number } | null {
  const w = new WiederholungsWache()
  for (let i = 0, n = 0; i < text.length; n++) {
    const t = text.slice(i, i + 1 + (n % 7))
    i += t.length
    const p = w.push(t)
    if (p >= 0) return { ...kuerzeWiederholung(text.slice(0, i), p), bis: i }
  }
  return null
}
let saat = 1
const würfel = (): number => (saat = (saat * 48271) % 2147483647)
const SATZ = 'Ich prüfe jetzt noch einmal, ob die Datei wirklich vorhanden ist. '
const ABSATZ = Array.from({ length: 12 }, (_, i) => `Punkt ${i + 1} beschreibt die erfundene Anlage im Hof und ihre Pumpe.`).join(' ')
const ZUSAMMENFASSUNG = '## Zusammenfassung\n\n- Die Anmeldung merkt sich den Namen.\n- Der Knopf ist jetzt größer.\n- Alle 14 Tests sind grün.\n\nDamit ist der Auftrag aus meiner Sicht erledigt.\n\n'

describe('Alltag eines lokalen Modells: nie bremsen', () => {
  const liste = '- [x] Anmeldung bauen\n- [x] Knopf vergrößern\n- [ ] Tests ergänzen\n- [ ] Hilfetext schreiben\n\n'
  const faelle: Record<string, string> = {
    'dieselbe Zusammenfassung dreimal': `Fertig.\n\n${ZUSAMMENFASSUNG.repeat(3)}`,
    'eine lange Zusammenfassung fünfmal': (ABSATZ + '\n\n').repeat(5),
    'derselbe Satz fünfmal': SATZ.repeat(5),
    'derselbe Satz dreißigmal, dann geht es weiter': `${SATZ.repeat(30)}Sie ist da.`,
    '„Ich prüfe das noch einmal“ zwischen vielen Schritten': Array.from({ length: 200 }, (_, i) => `Schritt ${i + 1}: Modul ${String.fromCharCode(97 + (i % 26))}${i} gelesen. Ich prüfe das noch einmal.\n`).join(''),
    'dieselbe Aufgabenliste nach jeder Etappe': Array.from({ length: 40 }, (_, i) => `Etappe ${i + 1} ist fertig, geändert wurde die Datei teil${i}.ts.\n\n${liste}`).join(''),
    'ein Refrain': Array.from({ length: 6 }, (_, i) => `Strophe ${i + 1} erzählt vom Meer und Schiff Nummer ${i}.\n\nHe ho, wir fahren hinaus,\nhe ho, wir kommen nach Haus.\nHe ho, wir fahren hinaus,\nhe ho, wir kommen nach Haus.\n\n`).join(''),
    'zehn gleiche Testzeilen': '```\n' + 'PASS  test/anmeldung.test.ts\n'.repeat(10) + '```\nAlles grün.',
    'zehn gleiche Testzeilen ohne Codeblock': 'ok - anmeldung merkt sich den Namen\n'.repeat(10),
    'lange Tabelle mit gleichen Zellen': '| Tag | Wert | Notiz |\n|---|---|---|\n' + '| frei | 0 | keine |\n'.repeat(2000),
    'Tabelle ohne Randstriche, mit Leerzeilen': 'Tag | Wert | Notiz\n--- | --- | ---\n' + 'frei | 0 | keine\n\n'.repeat(2000),
    'eine Zelle nach der anderen': '| a | b |\n|---|---|\n|' + ' 0 |'.repeat(4000),
    'Zeilen, die sich nur in der Nummer unterscheiden': Array.from({ length: 3000 }, (_, i) => `Zeile ${i + 1}: Der Wert ist in Ordnung.\n`).join(''),
    'Nullen im Codeblock': '```c\nint feld[] = {' + '0, '.repeat(5000) + '};\n```\n',
    'gleiche Zeilen Code ohne Codeblock': '[\n' + '  { "x": 0, "y": 0 },\n'.repeat(900) + ']\n',
    'Base64 ohne Codeblock': 'data:font/woff2;base64,' + 'AAEAAAALAIAAAwAwT1MvMg8SBfAAAAC8'.repeat(500),
    'gleiche Zeilen im Codeblock': '```css\n' + '.a { color: red; }\n'.repeat(900) + '```\n',
    'Aufruf als Text mit gleichförmiger Datei': '<tool_call>\n<function=write_file>\n<parameter=path>\nkarte.txt\n</parameter>\n<parameter=content>\n' + '..........\n'.repeat(6000),
    'Aufruf als JSON': '```json\n{"name": "write_file", "arguments": {"path": "karte.txt", "content": "' + 'leer '.repeat(9000),
    'Trennlinien': `${'-'.repeat(120)}\n`.repeat(30),
    'umformuliert, aber immer dasselbe': Array.from({ length: 600 }, () => ['Ich schaue nach.', 'Ich sehe nach.', 'Ich prüfe es.', 'Kurz nachsehen.', 'Moment, ich prüfe.'][würfel() % 5]).join(' ')
  }
  it.each(Object.keys(faelle))('%s', (name) => { expect(strom(faelle[name]!)).toBeNull() })
  // Gegenprobe: was Leute sich ohne eine Zahl in der Frage wünschen und was ohne Codeblock ausgegeben wird
  it.each<[string, string, number]>([
    ['Anwesenheitsliste mit leeren Linien', 'Name: ____________________  Unterschrift: ____________________\n', 200],
    ['Checkliste mit gleichen Zeilen', '- [ ] Feuerlöscher geprüft, Datum und Kürzel eingetragen\n', 120],
    ['Atemübung für 15 Minuten', 'Einatmen, zwei, drei, vier. Halten, zwei, drei, vier. Ausatmen, zwei, drei, vier.\n', 60],
    ['Mantra 108 Mal', 'Ich bin ruhig, ich bin gelassen, ich bin bei mir.\n', 108],
    ['60 Einladungskarten', 'Einladung zur Feier\nSamstag, 18 Uhr, großer Saal\nWir freuen uns auf dich!\n\n', 60],
    ['Adressetiketten', 'Muster GmbH\nBeispielweg 1\n12345 Musterstadt\n\n', 300],
    ['CSV ohne Codeblock', 'unbekannt,offen,0\n', 900],
    ['CSV mit Tabulator', 'unbekannt\toffen\tkeiner\n', 700],
    ['CSV nur Nullen', '0,0,0,0,0,0,0,0\n', 900],
    ['Nullmatrix', '[0, 0, 0, 0, 0, 0, 0, 0, 0, 0],\n', 600],
    ['Koordinaten', '(52.5200, 13.4050), ', 800],
    ['Base64 mit Zeilenumbruch', `${'A'.repeat(76)}\n`, 200],
    ['Hexdump', '00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00\n', 400],
    ['YAML', '- name: leer\n  wert: 0\n', 700],
    ['Python', '    turtle.forward(10)\n    turtle.left(90)\n', 400],
    ['LaTeX', '\\item Platzhalter\n', 700],
    ['Fortschritt immer gleich', '[##########----------] 50%\n', 500],
    ['Karte aus Punkten', `${'.'.repeat(100)}\n`, 100],
    ['Emoji-Bild', `${'🟦'.repeat(60)}\n`, 60],
    ['Tabelle mit zwei Spalten ohne Randstriche', 'frei | niemand\n', 4000],
    ['Tabelle mit Rahmen', '│ a  │ b  │\n├────┼────┤\n', 4000]
  ])('Gegenprobe: %s', (_n, stueck, mal) => { expect(strom(`So sieht es aus:\n\n${stueck.repeat(mal)}`)).toBeNull() })
  it('knapp unter der Grenze: 8 Wiederholungen reichen nicht, wenn es unter 6000 Zeichen bleibt, und umgekehrt', () => {
    expect(strom(SATZ.repeat(100))).toBeNull() // viele Male, aber wenig Text
    const lang = Array.from({ length: 30 }, (_, i) => `Wort${i}wort`).join(' ') + '. ' // rund 290 Zeichen
    expect(strom(lang.repeat(8))).toBeNull()
    expect(strom(`Teil eins. ${ABSATZ} Teil zwei. ${ABSATZ}\n\n`.repeat(6))).toBeNull()
  })
})

describe('echte Schleifen: erkannt, der Abschnitt bleibt genau einmal stehen', () => {
  const VOR = 'Der Leuchtturm steht am Meer. '
  const endlos = (s: string): string => VOR + s.repeat(Math.ceil(60_000 / s.length))
  it.each<[string, string, string]>([
    ['ein Wort', 'und ', 'und'],
    ['zwei Zeilen ohne Punkt am Ende', 'Ich lese jetzt die Datei:\n\nIch sehe noch einmal nach:\n\n', 'Ich lese jetzt die Datei:\n\nIch sehe noch einmal nach:'],
    ['Chinesisch', '我正在检查这个文件。', '我正在检查这个文件。'],
    ['ein Satz', SATZ, SATZ.trim()],
    ['ein Absatz mit 700 Zeichen', ABSATZ + '\n\n', ABSATZ],
    ['zwei Sätze im Wechsel', 'Ich lese die Datei. Ich lese sie noch einmal. ', 'Ich lese die Datei. Ich lese sie noch einmal.'],
    ['eine ganze Zusammenfassung', ZUSAMMENFASSUNG, ZUSAMMENFASSUNG.trim()],
    ['Satz mit wechselndem Leerraum', 'Es ist gut.  Es ist\ngut.\n\n', 'Es ist gut.']
  ])('%s', (_n, stueck, einmal) => {
    const r = strom(endlos(stueck))!
    expect(r.text).toBe(VOR + einmal)
    expect(r.davor.startsWith('Der Leuchtturm steht am Meer')).toBe(true)
    expect(r.bis).toBeLessThan(12_000)
  })
  it('alles, was kein Satz ist, erst ab 30.000 Zeichen: Codeblock, ein einzelnes Zeichen, ein Emoji', () => {
    for (const s of ['a', '😀', 'wert_eins = 0\n']) { const e = strom(endlos(s))!; expect(e.text, s).toBe(VOR + s.trim()); expect(e.bis, s).toBeGreaterThan(30_000) }
    const r = strom('Hier der Code:\n```js\n' + '  tuNichts(jetzt)\n'.repeat(5000))!
    expect(r.text).toBe('Hier der Code:\n```js\n  tuNichts(jetzt)')
    expect(r.bis).toBeGreaterThan(30_000)
  })
  it('nach einem geschlossenen Codeblock und nach einer Tabelle gilt wieder die normale Grenze', () => {
    expect(strom('```js\nfoo()\n```\n' + SATZ.repeat(500))!.bis).toBeLessThan(8000)
    expect(strom('| a | b |\n|---|---|\n| 1 | 2 |\n\nDas ist die Tabelle.\n\n' + SATZ.repeat(500))!.bis).toBeLessThan(8000)
  })
  it('nur noch Leerraum', () => { expect(strom('Hallo.' + '\n'.repeat(9000))!.text).toBe('Hallo.') })
  it('Ende des Satzes davor gleicht zufällig dem Ende des Abschnitts: trotzdem kein halber Satz', () => {
    expect(strom('Das (kleine) Haus ist da. ' + 'Der (große) Hund ist da. '.repeat(400))!.text).toBe('Das (kleine) Haus ist da. Der (große) Hund ist da.')
  })
  it('jedes Stück kostet deutlich unter einer Millisekunde, auch im ungünstigsten Fall', () => {
    const satz = Array.from({ length: 1000 }, (_, i) => ((i * 48271) % 99991).toString(36)).join(' ')
    const text = (satz + '\n\n').repeat(8)
    const best: number[] = []
    for (let r = 0; r < 5; r++) {
      const w = new WiederholungsWache()
      for (let i = 0, k = 0; i < text.length; i += 5, k++) { const t0 = performance.now(); w.push(text.slice(i, i + 5)); best[k] = Math.min(best[k] ?? 99, performance.now() - t0) }
    }
    expect(Math.max(...best)).toBeLessThan(1)
  })
})

describe('Hat der Benutzer selbst Wiederholung verlangt?', () => {
  it.each(['Schreib 200-mal „Ich darf nicht schwätzen“.', 'schreib mir 500 mal hallo', 'Schreibe tausendmal das Wort Haus', 'Gib 5000 Nullen aus', 'Wiederhole das Wort Hund immer wieder', 'schreib endlos la la la', 'Bitte sag 50x Danke', 'Write "I will not talk" 100 times', 'repeat the word forever', 'Erzeuge 20 Absätze Blindtext', 'Schreib 100 gleiche Zeilen', '200x hallo bitte', 'mach mal 300 mal das Wort Test', 'Mach mir 100 Einladungskarten zum Ausdrucken', 'mach daraus 50 Kopien untereinander', 'Ich brauche 500 Zeilen Testdaten, alle gleich', 'Fülle eine Seite mit dem Wort Test', 'spam mir hallo', 'Nochmal, aber 400 mal'])('ja: %s', (t) => { expect(verlangtWiederholung(t)).toBe(true) })
  it.each(['Warum wiederholst du dich immer wieder?', 'Schreib nicht immer wieder dasselbe', 'Hör auf, das 20 mal zu schreiben', 'Schau mal in die Datei', 'Behebe den Fehler in a.ts', 'Der Test lief 200 mal gut, jetzt ist er rot.', 'Schreib mir eine Geschichte über einen Hund', 'Wiederhole dich bitte nicht', 'Schreib ein Spiel mit 800 x 600 Fenster', 'Erstelle ein Bild mit 1920x1080', 'Mach die Schrift 20 mal größer', 'Du hast das schon 50 mal geschrieben', 'Erstelle 12 Tests'])('nein: %s', (t) => { expect(verlangtWiederholung(t)).toBe(false) })
})
it('klingtFertig: ganzer Satz ja, mitten in Aufzählung, Codeblock oder Satz nein', () => {
  for (const t of ['Hallo! Was kann ich tun?', 'Gern geschehen 😊', 'Das ist **gut.**', 'So:\n```js\na()\n```']) expect(klingtFertig(t), t).toBe(true)
  for (const t of ['', 'Es gibt drei Gründe:', '1. Der erste Grund.\n2. Der zweite.', 'und dann', '```js\na()', '## Teil 2', '<think>Ich überlege.']) expect(klingtFertig(t), t).toBe(false)
})

// ---------------------------------------------------------------------------------------------------------------------------
let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w78-')); await writeFile(join(cwd, 'a.txt'), 'eins\n') })
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

async function lauf(script: MockTurn[], x: Partial<RunOptions> = {}, mithoeren?: (e: RunEvent, unterbrich: () => void) => void, modell: Partial<ModelConfig> = {}, vorher?: (url: string) => Promise<void>): Promise<{ ev: RunEvent[]; verlauf: ChatMessage[]; pc: string[]; handy: string[]; done: Extract<RunEvent, { type: 'done' }>; hinweise: string[] }> {
  srv = await startMockServer(script)
  await vorher?.(srv.url)
  const ev: RunEvent[] = []
  const agent = new ForgeAgent()
  const runId = `w78-${++n}`
  await agent.startRun({
    runId, sessionId: 's', cwd, mode: 'auto', messages: [], userInput: 'Lies a.txt und ergänze, was fehlt.', maxToolRounds: 12, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90,
    autoLearn: false, projectMemory: false, model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...modell }, ...x
  }, (e) => { ev.push(e); mithoeren?.(e, () => agent.interrupt(runId)) })
  const verlauf = ev.flatMap((e) => (e.type === 'message' ? [e.message] : []))
  return {
    ev, verlauf,
    pc: buildItems(verlauf).filter((i) => i.msg.role === 'assistant').flatMap((i) => [...(i.msg.reasoning ? [`denkt: ${i.msg.reasoning}`] : []), ...(i.msg.content.trim() ? [i.msg.content] : []), ...(i.schnitt ? [`(${i.schnitt})`] : [])]),
    handy: stuecke({ messages: verlauf } as Parameters<typeof stuecke>[0]).flatMap((s) => (s.art === 'text' || s.art === 'schnitt' ? [s.text] : [])),
    done: ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>,
    hinweise: verlauf.filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_WIEDERHOLUNG_PREFIX)).map((m) => m.content)
  }
}
const schleife = (s = SATZ, vor = ''): MockTurn => ({ content: vor + s.repeat(Math.ceil(11_000 / s.length)), chunkDelayMs: 0 })
const lies: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
const FERTIG: MockTurn = { content: '## Fertig\n- Ergebnis: ok' }
const EINMAL = SATZ.trim()

describe('ganze Läufe', () => {
  it('1. Mal: nur diese Antwort endet, der Auftrag läuft von selbst weiter; ruhige Zeile, kein Hinweisfenster', async () => {
    const r = await lauf([schleife(SATZ, 'In a.txt steht eine Zeile.\n\n'), lies, FERTIG])
    expect(r.done).toMatchObject({ status: 'success' })
    expect(r.hinweise).toHaveLength(1)
    expect(r.pc.slice(0, 2)).toEqual([`In a.txt steht eine Zeile.\n\n${EINMAL}`, '(wiederholt)'])
    expect(r.handy.slice(0, 2)).toEqual([`In a.txt steht eine Zeile.\n\n${EINMAL}`, 'Wiederholung gekürzt'])
    expect(r.ev.filter((e) => e.type === 'error' || e.type === 'loop_guard')).toEqual([])
    // Auch das Modell bekommt die Wiederholungen nicht noch einmal, und der Verlauf bleibt gueltig (Nutzer-Nachricht nach der Antwort)
    const gesendet = srv!.requests[1]!.body.messages as { role: string; content: string }[]
    expect(gesendet.filter((m) => m.role === 'assistant').map((m) => m.content)).toEqual([`In a.txt steht eine Zeile.\n\n${EINMAL}${HARNESS_WIEDERHOLT_NOTE}`])
    expect(gesendet[gesendet.length - 1]!.role).toBe('user')
    // Der Strom endete frueh statt bis zum Schluss durchzulaufen
    expect(r.ev.flatMap((e) => (e.type === 'token' ? [e.text] : [])).join('').length).toBeLessThan(8000)
  })
  it('ein Aufruf als Text vor der Wiederholung wird ausgeführt, nicht verworfen', async () => {
    const r = await lauf([{ content: `<tool_call>\n<function=write_file>\n<parameter=path>\nb.txt\n</parameter>\n<parameter=content>\nzwei\n</parameter>\n</function>\n</tool_call>\n${SATZ.repeat(170)}`, chunkDelayMs: 0 }, FERTIG])
    expect(r.verlauf.filter((m) => m.role === 'tool' && m.toolName === 'write_file').map((m) => m.ok)).toEqual([true])
    expect(r.hinweise).toEqual([])
    expect(r.done.status).toBe('success')
  })
  it('„Jetzt senden“ kurz vor der Grenze: die Nachricht kommt an, kein Hinweis zusätzlich', async () => {
    const wartend: SteerMessage[] = []
    let z = 0
    const r = await lauf([schleife(), lies, FERTIG], { steer: { pending: () => wartend.length > 0, take: () => wartend.splice(0) } },
      (e, stopp) => { if (e.type === 'token' && z < 7000 && (z += e.text.length) >= 7000) { wartend.push({ id: 'n1', text: 'Nimm die zweite Zeile', at: 1 } as SteerMessage); stopp() } })
    expect(r.done).toMatchObject({ status: 'success' })
    expect(r.hinweise).toEqual([])
    expect(r.verlauf.filter((m) => m.role === 'user' && m.content.includes('Nimm die zweite Zeile'))).toHaveLength(1)
  })
  it('2. Mal: ein anderer Hinweis, es läuft weiter', async () => {
    const r = await lauf([schleife(), schleife('Die Zeile fehlt noch immer in der Datei. '), lies, FERTIG])
    expect(r.done).toMatchObject({ status: 'success' })
    expect(r.hinweise).toHaveLength(2)
    expect(r.hinweise[0]).not.toBe(r.hinweise[1])
    expect(r.hinweise[1]).toContain('anderen nächsten Schritt')
  })
  it('3. Mal ohne Fortschritt: hält an, Grund loop mit „Weiter“', async () => {
    const r = await lauf([schleife(), schleife('Die Zeile fehlt noch immer. '), schleife('Es klappt so nicht recht. '), FERTIG])
    expect(srv!.requests).toHaveLength(3)
    expect(r.done).toMatchObject({ status: 'incomplete', reason: 'loop', canContinue: true })
    expect(r.verlauf[r.verlauf.length - 1]!.content).toContain(WIEDERHOLUNG_ENDE)
    // „Weiter“ danach: Rollen wechseln sich ab (manche Vorlagen verlangen das) und der Anfang bleibt bytegleich (kein Neu-Einlesen)
    const q = srv!.requests.map((x) => (x.body.messages as unknown[]).map((m) => JSON.stringify(m)))
    for (let i = 1; i < q.length; i++) expect(q[i]!.slice(0, q[i - 1]!.length)).toEqual(q[i - 1])
    await srv!.close()
    await lauf([lies, FERTIG], { messages: r.verlauf, userInput: 'weiter' })
    const rollen = (srv!.requests[0]!.body.messages as { role: string }[]).map((m) => m.role)
    expect(rollen.filter((x, i) => i && x === rollen[i - 1])).toEqual([])
  })
  it('ein gelungener Schritt dazwischen setzt den Zähler zurück', async () => {
    const r = await lauf([schleife(), schleife('Die Zeile fehlt noch immer. '), lies, schleife('Es klappt so nicht recht. '), schleife('Ich komme nicht voran. '), { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\n' } }] }, schleife('Jetzt ist es drin. '), FERTIG])
    expect(r.done).toMatchObject({ status: 'success' })
    expect(r.hinweise).toHaveLength(5)
  })
  it('eine neue Nachricht des Benutzers auch', async () => {
    const wartend: SteerMessage[] = []
    let schon = 0
    const r = await lauf([schleife(), schleife('Die Zeile fehlt noch immer. '), schleife('Es klappt so nicht recht. '), schleife('Ich komme nicht voran. '), lies, FERTIG],
      { steer: { pending: () => wartend.length > 0, take: () => wartend.splice(0) } },
      (e) => { if (e.type === 'message' && e.message.role === 'assistant' && ++schon === 2) wartend.push({ id: 'n1', text: 'Nimm die zweite Zeile', at: 1 } as SteerMessage) })
    expect(r.done).toMatchObject({ status: 'success' })
  })
  it('nur der Denktext steckt fest: das Nachdenken endet, die nächste Runde denkt nicht - so, wie das Modell es kennt', async () => {
    const nemo = 'nemochonk-nano-95b-a7b'
    const vorlage = await readFile(join(import.meta.dirname, 'vorlagen', 'nemochonk.jinja'), 'utf8')
    for (const [name, x, felder] of [
      ['Qwen', { family: 'qwen3' }, { chat_template_kwargs: { reasoning_effort: 'medium', enable_thinking: false } }],
      ['NemoChonk', { model: nemo }, { chat_template_kwargs: undefined, reasoning_budget_tokens: DENKEN_NEBENBEI }], // kennt kein "aus": nur knapp denken
      ['unbekannt', {}, { chat_template_kwargs: undefined, reasoning_effort: undefined }]
    ] as const) {
      const r = await lauf([{ reasoning: `Der Benutzer will eine zweite Zeile. ${'Moment, ich denke noch einmal nach. '.repeat(400)}`, content: 'nie gesendet', chunkDelayMs: 0 }, lies, FERTIG], {}, undefined, x,
        async (url) => { if (name === 'NemoChonk') setModellProfil({ baseUrl: url, model: nemo } as ModelConfig, (await profilAusVorlage(vorlage))!) })
      expect(r.done, name).toMatchObject({ status: 'success' })
      expect(r.pc.slice(0, 2), name).toEqual(['denkt: Der Benutzer will eine zweite Zeile. Moment, ich denke noch einmal nach.', '(wiederholt)'])
      expect(r.hinweise[0], name).toContain('Nachdenken')
      expect(r.ev.filter((e) => e.type === 'error'), name).toEqual([])
      const b = srv!.requests[1]!.body as Record<string, unknown>
      for (const [k, v] of Object.entries(felder)) expect(b[k], `${name} ${k}`).toEqual(v)
      await srv!.close()
    }
  })
  it('Plaudern: die Antwort war schon fertig - sie bleibt stehen, kein zweiter Aufruf', async () => {
    for (const [frage, vor, satz] of [['hallo', '', 'Hallo! Was kann ich für dich tun? '], ['Was ist ein Leuchtturm?', 'Ein Leuchtturm zeigt Schiffen den Weg. ', 'Frag gern weiter. ']] as const) {
      const r = await lauf([schleife(satz, vor), { content: 'zu viel' }], { userInput: frage })
      expect(srv!.requests, frage).toHaveLength(1)
      expect(r.done).toMatchObject({ status: 'success', finalMessage: vor + satz.trim() })
      expect(r.pc).toEqual([vor + satz.trim(), '(wiederholt)'])
      await srv!.close()
    }
  })
  it('„## Fertig“ vor der Wiederholung: normaler Abschluss samt Prüfung', async () => {
    const r = await lauf([{ toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'zwei\n' } }] }, schleife('Ergebnis: ok, alles grün.\n', '## Fertig\n- Geändert: b.txt\n')], { verifyCommand: 'node -e "process.exit(0)"' })
    expect(srv!.requests).toHaveLength(2)
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true })
    expect(r.hinweise).toEqual([])
  })
  it('sagt das Modell nach dem Hinweis dasselbe noch einmal, steht es nur einmal im Chat', async () => {
    const r = await lauf([lies, schleife('In a.txt steht nur eine Zeile. '), { content: 'In a.txt steht nur eine Zeile.' }])
    expect(r.pc.filter((t) => t.startsWith('In a.txt'))).toEqual(['In a.txt steht nur eine Zeile.'])
    expect(r.done.status).toBe('success')
  })
  it('Schalter aus: Forge greift nie ein', async () => {
    const r = await lauf([{ content: `${SATZ.repeat(170)}\n\n## Fertig`, chunkDelayMs: 0 }], { repeatGuard: false })
    expect(srv!.requests).toHaveLength(1)
    expect(r.pc[0]).toContain(SATZ.repeat(170))
    expect(r.hinweise).toEqual([])
  })
  it('vom Benutzer verlangte Wiederholung kommt ganz an', async () => {
    const r = await lauf([{ content: 'Ich darf nicht schwätzen.\n'.repeat(400), chunkDelayMs: 0 }], { userInput: 'Schreib 400-mal „Ich darf nicht schwätzen.“' })
    expect(r.verlauf.find((m) => m.role === 'assistant')!.content.split('schwätzen').length).toBe(401)
    await srv!.close()
    const r2 = await lauf([{ content: 'Ich darf nicht schwätzen!\n'.repeat(400), chunkDelayMs: 0 }], { messages: r.verlauf, userInput: 'nochmal bitte, aber lauter' })
    expect(r2.verlauf.find((m) => m.role === 'assistant')!.content.split('schwätzen').length).toBe(401)
  })
  it('ein Werkzeug-Aufruf mit gleichförmigem Inhalt läuft durch', async () => {
    const inhalt = '..........\n'.repeat(900)
    const r = await lauf([{ toolCalls: [{ name: 'write_file', arguments: { path: 'karte.txt', content: inhalt } }] }, { textToolCalls: true, chunkDelayMs: 0, toolCalls: [{ name: 'write_file', arguments: { path: 'karte2.txt', content: inhalt } }] }, FERTIG])
    expect(r.verlauf.filter((m) => m.role === 'tool' && m.toolName === 'write_file').map((m) => m.ok)).toEqual([true, true])
    expect(r.hinweise).toEqual([])
  })
  it('der unabhängige Prüfer nutzt dieselbe Bremse', async () => {
    srv = await startMockServer([schleife(SATZ, '### FÄLLE\n- leer: nichts\n\n'), schleife()])
    const model = { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 } as RunOptions['model']
    const auftrag: ChatMessage[] = [{ role: 'user', content: 'Prüfe', createdAt: 1 }]
    expect(await blindCompleter(model, (fn) => fn())(auftrag)).toBe(`### FÄLLE\n- leer: nichts\n\n${EINMAL}`)
    expect((await blindCompleter(model, (fn) => fn(), 'P', 'P', false)(auftrag)).length).toBeGreaterThan(10_000)
  })
})
it('Server ohne Streaming: hat das Modell die Antwort selbst beendet, bleibt sie, wie sie ist', async () => {
  const r = await gebremst(true, {} as ChatRequest, {}, async (_q, cb) => { cb.onContent?.(SATZ.repeat(200)); return { content: SATZ.repeat(200), reasoning: '', toolCalls: [], finishReason: 'stop' } as unknown as CompletionResult })
  expect(r).toMatchObject({ content: SATZ.repeat(200) })
  expect(r.festgefahren).toBeUndefined()
})
it('der Vermerk ist nur für das Modell', () => { expect(ohneVermerk(`Text.${HARNESS_WIEDERHOLT_NOTE}`)).toBe('Text.') })
it('Schalter: Standard an, unter Verhalten, über die Suche zu finden', () => {
  expect(SettingsSchema.parse({}).agent.repeatGuard).toBe(true)
  for (const q of ['endlose wiederholung', 'dauerschleife', 'loop']) expect(suchen(q).find((o) => kennung(o.feld) === 'agent.repeatGuard')?.seite.id, q).toBe('verhalten')
})
