// Welle 74: erfundene Chats fuer die Vorschau im Browser (mockApi.ts, npm run ui-shots): jede Schritt-Art mit echt geformten Ausgaben der
// Werkzeuge, dieselben zwei Auftraege wie in der freigegebenen Vorlage (docs/design/quelle/logik.js, LOG und LOG2). Kein echter Inhalt.
import type { ChatMessage, MemoryPoint, RunChanges, RunEvent, RunFileCompare, Session, StepDiff, StepImage, ToolCall } from '../../../core/types'
import { computeHunks } from '../../../core/diff/hunks'

const T0 = Date.now() - 26 * 60_000
const bild = (w: number, h: number, titel: string): string => {
  const b = Array.from({ length: 24 }, (_, i) => { const y = 30 + 34 * Math.sin(i / 3.4); return `<rect x="${60 + i * ((w - 120) / 24)}" y="${h * .62 - y * h / 260}" width="${(w - 120) / 32}" height="${y * h / 260 + 6}" fill="#5b7ba0"/>` }).join('')
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#f6f4ee"/><text x="60" y="${h * .14}" font-family="sans-serif" font-size="${Math.round(h / 16)}" fill="#26241f">Wetter in Neustadt</text><text x="60" y="${h * .22}" font-family="sans-serif" font-size="${Math.round(h / 28)}" fill="#726f68">${titel}</text>${b}</svg>`)}`
}
const SHOTS: [string, number, number][] = [['Ganze Seite', 1280, 800], ['29. März, 23 Stunden', 1280, 800], ['25. Oktober, 25 Stunden', 1280, 800], ['Handy', 390, 844], ['Handy, Woche', 390, 844]]
export const demoBilder: Record<string, string> = {}
const shot = (i: number): StepImage => { const [name, w, h] = SHOTS[i]; const file = `${String(i).repeat(64)}.png`; demoBilder[file] = bild(w, h, name); return { name, file, w, h } }

const ZEIT_ALT = `export interface Stunde { uhr: string; grad: number }

/** Alle Stunden eines Tages in der Zeitzone des Ortes. */
export function stunden(tag: string, zone: string): Stunde[] {
  const liste: Stunde[] = []
  for (let i = 0; i < 24; i++) {
    const d = new Date(tag + 'T00:00:00')
    d.setHours(i)
    liste.push({
      grad: messwert(d),
      uhr: d.getHours() + ':00' })
  }
  return liste
}
`
const ZEIT_NEU = `export interface Stunde { uhr: string; grad: number }

/** Alle Stunden eines Tages in der Zeitzone des Ortes. */
export function stunden(tag: string, zone: string): Stunde[] {
  const liste: Stunde[] = []
  const anfang = tagesanfang(tag, zone)
  const ende = tagesanfang(naechsterTag(tag), zone)
  // echte Stunden zaehlen: im März sind es 23, im Oktober 25
  for (let t = anfang; t < ende; t += 3_600_000) {
    const d = new Date(t)
    liste.push({
      grad: messwert(d),
      uhr: uhrzeit(d, zone) })
  }
  return liste
}

function naechsterTag(tag: string): string {
  const d = new Date(tag + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
`
const VERLAUF_ALT = `import { stunden } from './zeit'

export function zeichneTag(tag: string): void {
  const heute = stunden(tag, 'Europe/Berlin')
  const jetzt = new Date()
  const i = jetzt.getHours()
  markiere(heute[i])
  const letzte = new Date(jetzt)
  letzte.setHours(letzte.getHours() - 1)
  zeichne(heute, i)
}
`
const VERLAUF_NEU = `import { stunden, uhrzeit } from './zeit'

export function zeichneTag(tag: string, zone: string): void {
  const heute = stunden(tag, zone)
  const i = heute.findIndex((h) => h.uhr === uhrzeit(new Date(), zone))
  markiere(heute[i])
  zeichne(heute, i)
}
`
const TEST_NEU = `import { describe, expect, it } from 'vitest'
import { stunden } from '../src/zeit'

describe('Zeitumstellung', () => {
  it('zeigt am 29. März 23 Stunden', () => {
    const h = stunden('2026-03-29', 'Europe/Berlin')
    expect(h).toHaveLength(23)
    expect(h[1].uhr).toBe('01:00')
    expect(h[2].uhr).toBe('03:00')
  })
})
`
/** plus/minus: Zahlen wie in der Vorlage (die gezeigten Zeilen sind ein Auszug). */
const diff = (path: string, a: string | null, b: string, plus?: number, minus?: number): StepDiff => {
  const h = computeHunks(a ?? '', b, 2)
  return { path, kind: a === null ? 'created' : 'modified', added: plus ?? h.reduce((s, x) => s + x.added, 0), removed: minus ?? h.reduce((s, x) => s + x.removed, 0), lines: h.flatMap((x) => x.lines.map((l) => ({ k: l.kind, t: l.text, n: l.kind === '-' ? l.oldNo : l.newNo }))) }
}
const nummern = (t: string, ab: number, n: number): string => t.split('\n').slice(ab - 1, ab - 1 + n).map((l, i) => `${String(ab + i).padStart(3, '0')}|${l}`).join('\n')

interface Teil { compressed?: NonNullable<NonNullable<ChatMessage['extra']>['compressed']>; denken?: [string, number]; text?: string; tool?: [string, Record<string, unknown>, string, Partial<ChatMessage>?] }
function verlauf(frage: string, runId: string, at: number, teile: Teil[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'user', content: frage, createdAt: at, runId }]
  let n = 0
  let t = at
  let denken: Teil['denken']
  let zusammen: Teil['compressed']
  for (const x of teile) {
    t += 4000
    if (x.denken) { denken = x.denken; continue }
    if (x.compressed) { zusammen = x.compressed; continue }
    const d = { ...(denken ? { reasoning: denken[0], ms: denken[1] } : {}), ...(zusammen ? { extra: { compressed: zusammen } } : {}) }
    zusammen = undefined
    denken = undefined
    if (x.text !== undefined) { out.push({ role: 'assistant', content: x.text, createdAt: t, ...d }); continue }
    const [name, args, aus, extra] = x.tool!
    const id = `${runId}-${++n}`
    out.push({ role: 'assistant', content: '', createdAt: t, toolCalls: [{ id, name, arguments: args }], ...d })
    out.push({ role: 'tool', content: aus, toolCallId: id, toolName: name, ok: true, createdAt: t + 900, ms: 900, ...extra })
  }
  return out
}

export const DEMO_GEDAECHTNIS: MemoryPoint[] = [
  ['aaaaaa01', 'Antworten kurz und auf Deutsch', 'Kurze Sätze, keine Vorrede. Fachwörter nur mit Erklärung.', ['regel'], null, 41],
  ['aaaaaa02', 'Tests zuerst schreiben, dann ändern', 'Ein Test, der den Fehler zeigt, kommt vor der Korrektur.', ['regel'], null, 12],
  ['aaaaaa03', 'Prüfen mit npm test', 'Das Projekt benutzt vitest; der ganze Lauf dauert etwa 3 Sekunden.', ['fakt'], 'P', 9],
  ['aaaaaa04', 'Zeitumstellung: Stunden nie mit setHours zählen', 'Am 29. März hat der Tag 23, am 25. Oktober 25 Stunden. Immer von Tagesanfang bis Tagesanfang in der Zeitzone des Ortes zählen.', ['fehler:zeit'], 'P', 0],
  ['aaaaaa05', 'Wetterdienst: Adresse ohne „api.“ davor', 'Der Rechnername in der Anleitung ist veraltet. Richtig ist beispiel-wetter.test/v1/forecast.', ['fakt'], 'P', 0]
].map(([id, title, body, tags, project, uses]) => ({ id, title, body, tags, project, uses, links: [], createdAt: T0, updatedAt: T0 }) as unknown as MemoryPoint)

/** Die beiden Auftraege der Vorlage. */
export function demoChats(cwd: string, model: string): Session[] {
  for (const p of DEMO_GEDAECHTNIS) if (p.project === 'P') p.project = cwd
  const s = (o: Partial<Session> & { id: string; title: string; messages: ChatMessage[] }): Session => ({ cwd, mode: 'auto', model, createdAt: T0, updatedAt: T0, stats: null, ...o } as Session)
  const ref = (i: number): { id: string; title: string } => ({ id: DEMO_GEDAECHTNIS[i].id, title: DEMO_GEDAECHTNIS[i].title })
  const gruen = (n: number): string => `VERIFY GRÜN\nexit 0 in 3100ms\n✓ test/zeit.test.ts     8 Tests\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\n\n      Tests  ${n} passed (${n})`
  const zeit = s({
    id: 'demo-zeitumstellung', title: 'Zeitumstellung im Stundenverlauf', updatedAt: Date.now() - 60_000,
    messages: verlauf('Im Stundenverlauf fehlt am 29. März eine Stunde, und danach ist alles verschoben. Finde das und bau einen Test dafür.', 'demo-r1', T0, [
      { denken: ['Am 29. März 2026 ist Zeitumstellung. Um 2 Uhr springt die Uhr auf 3 Uhr, der Tag hat nur 23 Stunden. Wenn der Code immer 24 Stunden zählt, verrutscht alles danach. Zuerst die Stellen suchen, die Stunden zählen.', 6200] },
      { tool: ['read_file', { path: 'src/zeit.ts' }, `src/zeit.ts (Zeilen 3-14 von 148)\nhash(3-14)=1a2b3c4d\n${nummern(ZEIT_ALT, 3, 12)}\n… (134 weitere Zeilen folgen)`] },
      { tool: ['read_file', { path: 'src/verlauf.ts' }, `src/verlauf.ts (Zeilen 1-11 von 201)\nhash(1-11)=1a2b3c4d\n${nummern(VERLAUF_ALT, 1, 11)}\n… (190 weitere Zeilen folgen)`] },
      { tool: ['read_file', { path: 'test/zeit.test.ts' }, `test/zeit.test.ts (Zeilen 1-5 von 63)\nhash(1-5)=1a2b3c4d\n${nummern(TEST_NEU, 1, 5)}\n… (58 weitere Zeilen folgen)`] },
      { tool: ['grep', { pattern: 'getHours|setHours' }, 'src/zeit.ts:41:     d.setHours(i)\nsrc/zeit.ts:44:       uhr: d.getHours()\nsrc/verlauf.ts:88:   const i = jetzt.getHours()\nsrc/verlauf.ts:93:     letzte.setHours(letzte.getHours() - 1)'] },
      { text: 'Der Verlauf zählt immer 24 Stunden mit `setHours()`. Am 29. März gibt es 2 Uhr nicht, deshalb fehlt ein Eintrag und alle späteren rutschen um eine Stunde. Ich schreibe zuerst einen Test, der genau das zeigt.' },
      { tool: ['write_file', { path: 'test/zeit.test.ts', content: TEST_NEU }, 'geschrieben: test/zeit.test.ts (12 Zeilen)\n[Harness] Syntaxprüfung ok (tsc)', { extra: { diffs: [diff('test/zeit.test.ts', 'import { describe, expect, it } from \'vitest\'\nimport { stunden } from \'../src/zeit\'\n', TEST_NEU, 22, 0)] } }] },
      { tool: ['run_command', { command: 'npm test' }, 'exit 1 in 3400ms\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\nFAIL  test/zeit.test.ts\n  zeigt am 29. März 23 Stunden\n  erwartet 23, bekommen 24\n\n      Tests  1 failed | 48 passed (49)', { ok: false }] },
      { tool: ['edit_file', { path: 'src/zeit.ts', start_line: 6, end_line: 12 }, 'bearbeitet: src/zeit.ts (Zeilen 6-12: 7 entfernt, 9 eingefuegt; jetzt 156 Zeilen)', { extra: { diffs: [diff('src/zeit.ts', ZEIT_ALT, ZEIT_NEU, 14, 8)] } }] },
      { tool: ['multi_edit', { path: 'src/verlauf.ts', edits: [] }, 'bearbeitet: src/verlauf.ts (2 Änderungen: 5 Zeilen entfernt, 3 eingefügt; jetzt 199 Zeilen)', { extra: { diffs: [diff('src/verlauf.ts', VERLAUF_ALT, VERLAUF_NEU, 3, 5)] } }] },
      { tool: ['verify', {}, gruen(49), { extra: { command: 'npm test' }, ms: 3100 }] },
      ...[1, 0, 2, 3, 4].map((i): Teil => ({ tool: ['browser_check', { url: 'http://localhost:5173', screenshot: true }, 'BROWSER OK: http://localhost:5173 — Titel: „Wetter“\nLayout: body 1280×800 px', { extra: { images: [shot(i)] } }] })),
      { text: '## Fertig\nBehoben. Der Verlauf zählt jetzt echte Stunden zwischen Tagesanfang und Tagesende in deiner Zeitzone. Am 29. März sind das 23, am 25. Oktober 25. Der neue Test deckt die Umstellung im März ab, den Oktober noch nicht.' }
    ]),
    stats: { contextWindow: 131_072, usedTokens: 36_700, usedPct: 28, lastPromptTokens: 36_100, lastCompletionTokens: 600, tokensPerSecond: 78, lastResponseMs: 8400, compressThresholdPct: 85, parts: { system: 2500, tools: 5300, files: 14_200, talk: 14_700 } },
    runRecords: { 'demo-r1': { status: 'success', endedAt: T0 + 134_000, added: 39, removed: 13, applied: [ref(0), ref(1), ref(2)], appliedTokens: 210, learned: [ref(3)], telemetry: { totalMs: 134_000, prefillMs: 27_000, thinkingMs: 21_000, outputMs: 34_300, toolsMs: 48_600, verifyMs: 3100, rounds: 11, toolCalls: 14, cacheHitPct: 84, outTokens: 4310, firstTokenMs: 1100, cachedTokens: 178_800, newTokens: 28_900, rereadTokens: 6200 } } }
  })
  const wetter = s({
    id: 'demo-wochendiagramm', title: 'Diagramm für sieben Tage', updatedAt: Date.now() - 120_000,
    messages: verlauf('Bau ein Diagramm für die nächsten sieben Tage ein. Schau vorher nach, welche Wetterdaten wir kostenlos bekommen.', 'demo-r2', T0 - 3_600_000, [
      { tool: ['set_tasks', { tasks: [{ title: 'Datenquelle finden und testen' }, { title: 'Abruf und Diagramm bauen' }, { title: 'Prüfen, auch auf dem Handy' }] }, '3 Etappen angelegt.'] },
      { tool: ['use_skill', { name: 'diagramme' }, '# Skill: diagramme\n\nRegeln für Diagramme in diesem Projekt: `src/diagramm/` benutzt reines SVG, keine Bibliothek.\n\nAchsen beschriften, Farben aus `anzeige.css`, höchstens zwei Linien.'] },
      { tool: ['web_search', { query: 'kostenlose Wetter-API 7 Tage ohne Schlüssel' }, '1. Wetterdaten offen und ohne Anmeldung\n   https://beispiel-wetter.test/docs\n   Vorhersage für 16 Tage, stündlich und täglich, ohne Schlüssel für private Projekte.\n2. Vergleich: fünf freie Wetterdienste\n   https://beispiel-blog.test/wetter-api\n   Nur zwei liefern Tageswerte ohne Anmeldung.\n3. Tageswerte abrufen, Beispiel in TypeScript\n   https://beispiel-code.test/tageswerte\n   fetch mit latitude, longitude und daily=temperature_2m_max.'] },
      { tool: ['web_fetch', { url: 'https://beispiel-wetter.test/docs' }, 'Titel: Wetterdaten: Tageswerte\nURL: https://beispiel-wetter.test/docs\nStatus: 200\n\nAdresse: /v1/forecast?latitude=…&longitude=…&daily=…\n\ntemperature_2m_max und temperature_2m_min in Grad Celsius, precipitation_sum in Millimeter.\n\nGrenze: 10.000 Abrufe am Tag. Antworten eine Stunde zwischenspeichern.'] },
      { tool: ['run_command', { command: 'curl -s "https://api.beispiel-wetter.test/v1/forecast?daily=temperature_2m_max"' }, 'exit 6 in 300ms\ncurl: (6) Host nicht gefunden: api.beispiel-wetter.test', { ok: false }] },
      { text: 'Der Rechnername in der Anleitung ist veraltet. Ich nehme die Adresse ohne `api.` davor und speichere die Antwort eine Stunde.' },
      { tool: ['ask_user', { questions: [{ header: 'Einheit', question: 'Sollen die Temperaturen in Celsius oder Fahrenheit stehen?', options: [{ label: 'Celsius' }, { label: 'Fahrenheit' }, { label: 'Umschaltbar' }] }] }, 'Antwort des Benutzers:\nFrage 1 (Einheit): Celsius\nArbeite mit diesen Antworten weiter (keine erneute Bestätigung nötig).'] },
      { tool: ['mcp', { action: 'call', server: 'datenbank', tool: 'abfragen', arguments: { abfrage: 'select name, breite, laenge from orte limit 3' } }, '[{"name":"Neustadt","breite":50.94,"laenge":6.96},{"name":"Bremen","breite":53.08,"laenge":8.8},{"name":"Jena","breite":50.93,"laenge":11.59}]'] },
      { tool: ['write_file', { path: 'src/diagramm/woche.ts', content: '' }, 'geschrieben: src/diagramm/woche.ts (148 Zeilen)', { extra: { diffs: [{ path: 'src/diagramm/woche.ts', kind: 'created', added: 148, removed: 0, more: 143, lines: ['export function wochenDiagramm(tage: Tag[], breite = 640) {', '  const max = Math.max(...tage.map((t) => t.max))', '  const min = Math.min(...tage.map((t) => t.min))', '  return svg(breite, 220, [linie(tage, max, min), achse(tage)])', '}'].map((t, i) => ({ k: '+' as const, t, n: i + 1 })) }] } }] },
      { tool: ['edit_file', { path: 'src/verlauf.ts', start_line: 9, end_line: 9 }, 'bearbeitet: src/verlauf.ts', { extra: { diffs: [{ path: 'src/verlauf.ts', kind: 'modified', added: 64, removed: 48, more: 110, lines: [{ k: '-', t: 'zeichne(stunden(tag, zone))', n: 12 }, { k: '+', t: "zeichne(ansicht === 'woche' ? wochenDiagramm(tage) : stunden(tag, zone))", n: 12 }] }] } }] },
      { tool: ['run_background', { command: 'npm run dev', wait_for: 'ready' }, 'Hintergrund-Prozess bg1 gestartet (PID 4242).\nbg1 (npm run dev): läuft seit 2 s\n„ready“ in der Ausgabe gefunden.\nNeue Ausgabe:\n  ready in 412 ms\n  Local: http://localhost:5173/'] },
      { text: '', compressed: { before: 52300, after: 18900, method: 'summarize', text: 'Ziel: Diagramm für sieben Tage, Daten ohne Anmeldung, eine Stunde Zwischenspeicher.\n\nFertig: Abruf, `woche.ts`, Umschalter. Offen: Test und Handy-Ansicht.' } },
      { tool: ['verify', {}, gruen(46).replace('test/zeit.test.ts     8', 'test/diagramm.test.ts  5'), { extra: { command: 'npm test' }, ms: 3000 }] },
      { tool: ['remember', { title: DEMO_GEDAECHTNIS[4].title, body: DEMO_GEDAECHTNIS[4].body }, `Gemerkt: ${DEMO_GEDAECHTNIS[4].title} (aaaaaa05, Verweise: 0)`] },
      { text: '## Fertig\nDas Diagramm ist da. Über dem Stundenverlauf kannst du jetzt zwischen „Tag“ und „Woche“ umschalten, die Daten werden höchstens einmal pro Stunde geholt.' }
    ]),
    runRecords: { 'demo-r2': { status: 'success', endedAt: T0 - 3_308_000, added: 212, removed: 48, telemetry: { totalMs: 292_000, prefillMs: 40_000, thinkingMs: 80_000, outputMs: 90_000, toolsMs: 70_000, verifyMs: 3000, rounds: 14, toolCalls: 13 } } }
  })
  return [zeit, wetter]
}

const DATEIEN: Record<string, [string, string | null, string, number, number][]> = {
  'demo-r1': [['test/zeit.test.ts', 'import { describe, expect, it } from \'vitest\'\nimport { stunden } from \'../src/zeit\'\n', TEST_NEU, 22, 0], ['src/zeit.ts', ZEIT_ALT, ZEIT_NEU, 14, 8], ['src/verlauf.ts', VERLAUF_ALT, VERLAUF_NEU, 3, 5]],
  'demo-r2': [['src/diagramm/woche.ts', null, 'export function wochenDiagramm() {}\n', 148, 0], ['src/verlauf.ts', VERLAUF_ALT, VERLAUF_NEU, 64, 48]]
}
export function demoAenderungen(runId: string, cwd: string): RunChanges | null {
  const d = DATEIEN[runId]
  return d ? { runId, sessionId: '', cwd, changes: d.map(([path, a, , added, removed]) => ({ path, kind: a === null ? 'created' : 'modified', backedUp: true, added, removed })), canUndo: true, undone: false, git: { root: cwd, branch: 'main', head: 'a1b2c3d4e5f6', before: 'f'.repeat(40), after: 'e'.repeat(40), files: d.map(([path, a]) => ({ path, kind: a === null ? 'created' as const : 'modified' as const })), suggestion: 'Stundenverlauf: Zeitumstellung richtig zählen' } } : null
}
export function demoVergleich(runId: string, path: string): RunFileCompare | null {
  const d = DATEIEN[runId]?.find((x) => x[0] === path)
  return d ? { runId, path, kind: d[1] === null ? 'created' : 'modified', before: d[1] ?? '', after: d[2], exists: true, conflict: false, restorable: true, truncated: false } : null
}

/** "Lauf abspielen": Nachdenken, eine Aenderung, eine Pruefung mit Live-Ausgabe, ein Screenshot. */
export async function demoLauf(o: { runId: string; emit: (e: RunEvent) => void; sag: (m: ChatMessage) => void; warte: (ms: number) => Promise<void>; weg: () => boolean }): Promise<void> {
  const { runId, emit, sag, warte, weg } = o
  const denk = 'Der Oktober-Tag hat 25 Stunden, 2 Uhr kommt zweimal vor. Der Test muss prüfen, dass beide Einträge da sind.'
  for (const w of denk.split(/(?<= )/)) { if (weg()) return; emit({ type: 'token', runId, text: w, channel: 'reasoning' }); await warte(60) }
  const schritt = async (call: ToolCall, ms: number, aus: string, x: { ok?: boolean; extra?: ChatMessage['extra'] } = {}, denken?: string, live?: string[]): Promise<boolean> => {
    sag({ role: 'assistant', content: '', toolCalls: [call], createdAt: Date.now(), ...(denken ? { reasoning: denken, ms: 5200 } : {}) })
    emit({ type: 'tool_call', runId, call })
    const je = live ? ms / live.length : ms
    for (const l of live ?? ['']) { await warte(je); if (weg()) return false; if (l) emit({ type: 'tool_output', runId, callId: call.id, text: l + '\n' }) }
    emit({ type: 'tool_result', runId, callId: call.id, name: call.name, ok: x.ok !== false, output: aus, durationMs: ms, ...(x.extra ? { extra: x.extra } : {}) })
    sag({ role: 'tool', content: aus, toolCallId: call.id, toolName: call.name, ok: x.ok !== false, ms, createdAt: Date.now(), ...(x.extra ? { extra: x.extra } : {}) })
    return true
  }
  const id = (n: number): string => `${runId}-${n}`
  const okt = TEST_NEU.replace(/\}\)\n$/, "\n  it('zeigt am 25. Oktober 25 Stunden', () => {\n    const h = stunden('2026-10-25', 'Europe/Berlin')\n    expect(h).toHaveLength(25)\n  })\n})\n")
  if (!await schritt({ id: id(1), name: 'edit_file', arguments: { path: 'test/zeit.test.ts', start_line: 11, end_line: 11 } }, 1200, 'bearbeitet: test/zeit.test.ts', { extra: { diffs: [diff('test/zeit.test.ts', TEST_NEU, okt)] } }, denk)) return
  if (!await schritt({ id: id(2), name: 'run_command', arguments: { command: 'npm test' } }, 9000, 'exit 0 in 9000ms\n✓ test/zeit.test.ts  9 Tests\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\n\n      Tests  50 passed (50)', {}, undefined, ['  vitest', '', '✓ test/zeit.test.ts  9 Tests', '  test/verlauf.test.ts  7 von 18', '✓ test/verlauf.test.ts  18 Tests', '  test/anzeige.test.ts  12 von 23', '✓ test/anzeige.test.ts  23 Tests'])) return
  if (!await schritt({ id: id(3), name: 'browser_check', arguments: { url: 'http://localhost:5173', screenshot: true } }, 700, 'BROWSER OK: http://localhost:5173\nLayout: body 1280×800 px', { extra: { images: [shot(2)] } })) return
  sag({ role: 'assistant', content: 'Der Oktober ist jetzt auch abgedeckt. Am 25. Oktober hat der Tag 25 Stunden, und 2 Uhr kommt zweimal vor.', createdAt: Date.now() })
}
