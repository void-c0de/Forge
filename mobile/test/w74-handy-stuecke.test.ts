// Welle 74, Handy: aus den Nachrichten wird der ruhige Verlauf - eine Zeile je Block von Schritten, Endzeile nur nach echter Arbeit, jeder
// Schritt aufklappbar. Dazu die Rechnung fuer Pille und Wischen, die Chatzeile und die Hintergrund-Zeile. Nur erfundene Daten.
import { describe, expect, it } from 'vitest'
import { ALL_TOOLS } from '../../src/core/tools/registry'
import { feldUnter, fensterZiel, mitte, pille, pilleWeiter, rastet, richtung, zeilenStufe, zeilenWeg } from '../src/lib/federn'
import { istHell, lookAus } from '../src/lib/look'
import { beispielChat } from '../src/lib/mock-daten'
import { standVon } from '../src/lib/stand'
import { geradeSatz, gruppenSatz, satzIst, satzWar, schrittErgebnis, stuecke, type Quelle, type Schritt } from '../src/lib/stuecke'
import type { ChatMessage, SessionSummary, ToolCall } from '../src/lib/types'
import { bgAnteil, bgZeile } from '../src/screens/Hintergrund'
import type { BgTaskInfo } from '../src/lib/types'

const ich = (content: string, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content, createdAt: 1, runId: 'r', ...x })
const forge = (content: string, toolCalls?: ToolCall[], x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'assistant', content, createdAt: 2, ...(toolCalls ? { toolCalls } : {}), ...x })
const erg = (toolCallId: string, toolName: string, content: string, ok = true, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'tool', toolCallId, toolName, content, ok, createdAt: 3, ...x })
const ruf = (id: string, name: string, a: Record<string, unknown> = {}): ToolCall => ({ id, name, arguments: a })
const gruppen = (q: Quelle): Schritt[][] => stuecke(q).flatMap((s) => (s.art === 'gruppe' ? [s.schritte] : []))

describe('Verlauf: eine ruhige Zeile je Block', () => {
  const b = beispielChat(1_760_000_000_000)
  const l = stuecke({ messages: b.messages, records: b.runRecords })
  it('Beispiel-Chat der Vorlage: Nachricht, Zeile, Text, Zeile, Bilder, Text, Endzeile', () => {
    expect(l.map((x) => x.art)).toEqual(['ich', 'gruppe', 'text', 'gruppe', 'bilder', 'text', 'ende'])
    const g = gruppen({ messages: b.messages, records: b.runRecords })
    expect(gruppenSatz(g[0]!)).toMatchObject({ text: '3 Dateien gelesen, 1 Suche (1 fehlgeschlagen)', symbol: 'file', schlecht: 1 })
    expect(gruppenSatz(g[1]!)).toMatchObject({ text: '3 Dateien geändert, 1 Befehl (1 fehlgeschlagen)', symbol: 'pen', schlecht: 1 }) // der Test, der den Fehler zeigt, ist rot
    expect(g[0]!.map((s) => s.satz)).toEqual(['Erinnert: Antworten kurz und auf Deutsch', 'Nachgedacht', '`src/zeit.ts` gelesen', '`src/verlauf.ts` gelesen', 'Fehlgeschlagen: `src/stunden.ts` lesen', 'Nach `getHours|setHours` gesucht'])
    expect(g[1]!.map((s) => schrittErgebnis(s).text)).toMatchObject({ 0: '+22', 1: '1 rot', 2: '+14 −8', 3: '+3 −5', 4: '49 grün', 5: '4 Bilder' })
    expect(l.at(-1)).toMatchObject({ ende: { zahl: 49, text: 'Tests grün', gut: true, plus: 39, minus: 13, dateien: 3 } })
  })
  it('Plaudern: nur die Antwort, keine Schritte, keine Endzeile', () => {
    expect(stuecke({ messages: [ich('Moin'), forge('Moin! Was steht an?')], records: { r: { status: 'success', endedAt: 9, added: 0, removed: 0 } } }).map((x) => x.art)).toEqual(['ich', 'text'])
  })
  it('ohne Tests zaehlt die Endzeile die Dateien; angehalten, Fehler und unvollstaendig stehen genauso klar da', () => {
    const m = [ich('x'), forge('', [ruf('1', 'write_file', { path: 'a.ts' }), ruf('2', 'edit_file', { path: 'A.ts' })]), erg('1', 'write_file', 'ok'), erg('2', 'edit_file', 'ok'), forge('Gemacht.')]
    const ende = (status: 'success' | 'aborted' | 'error' | 'incomplete') => stuecke({ messages: m, records: { r: { status, endedAt: 1, added: 5, removed: 1 } } }).at(-1)
    expect(ende('success')).toMatchObject({ ende: { zahl: 1, text: 'Datei geändert', gut: true } })
    expect(ende('aborted')).toMatchObject({ ende: { text: 'Angehalten', gut: false } })
    expect(ende('error')).toMatchObject({ ende: { text: 'Mit einem Fehler beendet', gut: false } })
    expect(ende('incomplete')).toMatchObject({ ende: { text: 'Nicht ganz fertig geworden', gut: false } })
  })
  it('laeuft: keine Endzeile, der laufende Schritt steht nicht als fertig da', () => {
    const m = [ich('x'), forge('', [ruf('1', 'run_command', { command: 'npm test' })])]
    const l1 = stuecke({ messages: m, laufId: 'r', meta: { 1: { status: 'running' } } })
    expect(l1.map((x) => x.art)).toEqual(['ich'])
    const o = { messages: m, laeuft: { 1: { status: 'running' } }, liveStep: null, liveContent: false, liveReasoning: false }
    expect(geradeSatz(o)?.text).toBe('Führt `npm test` aus')
    expect(geradeSatz({ ...o, frage: true })?.text).toBe('Wartet auf deine Antwort')
    expect(geradeSatz({ ...o, messages: [ich('x')], liveContent: true })).toBeNull()
    expect(geradeSatz({ ...o, messages: [ich('x')] })?.text).toBe('Denkt nach')
  })
  it('„## Fertig“ und das Gerüst darunter erscheinen nie', () => {
    const t = stuecke({ messages: [ich('x'), forge('## Fertig ✅\n\n- Ergebnis: Läuft.\n- Prüfbefehl: npm test')] }).find((x) => x.art === 'text')
    expect(t?.art === 'text' && t.text).toBe('Läuft.')
  })
  it('gemerkt nach dem Ende: eigene Zeile, auch ohne Aenderungen', () => {
    const l2 = stuecke({ messages: [ich('x'), forge('Gut.')], records: { r: { status: 'success', endedAt: 1, added: 0, removed: 0, learned: [{ id: 'm1', title: 'Zeiten mit Zone' }] } } })
    expect(l2.at(-1)).toMatchObject({ art: 'gruppe', schritte: [{ art: 'gemerkt', satz: 'Gemerkt: Zeiten mit Zone' }] })
  })
  it('jedes Werkzeug hat einen lesbaren Satz in beiden Zeiten, nie rohes JSON', () => {
    for (const t of ALL_TOOLS) {
      const c = ruf('1', t.name, { path: 'src/a.ts', command: 'npm test', query: 'wetter', url: 'http://localhost:1', pattern: 'x', title: 'Satz', name: 'n', text: 'Notiz', target: '' })
      for (const s of [satzWar(c), satzIst(c), satzWar(c, 'fehler'), satzWar(c, 'abgelehnt')]) { expect(s, t.name).not.toMatch(/[{}]|_|undefined/); expect(s.length, t.name).toBeGreaterThan(3) }
    }
  })
})

describe('Pille und Wischen (Werte der Vorlage)', () => {
  it('die Pille kommt beim Ziel an und schlaeft dann', () => {
    const p = pille()
    p.x.p = mitte(0, 412); p.x.z = mitte(2, 412); p.g.v = 2.6
    let n = 0, groesste = 1
    while (pilleWeiter(p, 16.7) && n < 400) { n++; groesste = Math.max(groesste, p.h.p) }
    expect(p.x.p).toBe(mitte(2, 412))
    expect(n).toBeLessThan(120) // unter zwei Sekunden Ruhe
    expect(p.g.p).toBeCloseTo(1, 2)
    expect(groesste).toBeGreaterThan(1.0 - 1) // dehnt sich unterwegs
  })
  it('Feld unter dem Finger, Richtung, Einrasten nach Weg oder Tempo', () => {
    expect([10, 150, 230, 999].map((x) => feldUnter(x, 412))).toEqual([0, 1, 2, 3])
    expect(richtung(5, 2)).toBeNull()
    expect(richtung(20, 4)).toBe('quer')
    expect(richtung(4, 20)).toBe('hoch')
    expect([rastet(0.39, 0), rastet(0.1, 0.5), rastet(0.3, 0.2)]).toEqual([true, true, false])
    expect([20, 60, 180].map(zeilenStufe)).toEqual([0, 1, 2])
    expect(zeilenWeg(-30)).toBe(0)
    expect(zeilenWeg(330)).toBe(260)
    expect([fensterZiel(120, 0), fensterZiel(30, 0.7), fensterZiel(-60, 0), fensterZiel(40, 0)]).toEqual(['zu', 'zu', 'gross', 'bleibt'])
  })
})

describe('Kleine Regeln', () => {
  const s: SessionSummary = { id: 'a', title: 'T', cwd: '/p', updatedAt: 0, messageCount: 3, lastRun: { status: 'success', endedAt: 5 }, diff: { added: 39, removed: 13 } }
  it('Chatzeile: laeuft und wartet in Signalfarbe, neu voll, Fehler rot, sonst ruhig', () => {
    const run = { runId: 'r', sessionId: 'a', title: '', status: 'running' as const, startedAt: 0, verifyGreen: false }
    const o = { runs: [], permissions: [], asks: [] }
    expect(standVon(s, o)).toEqual({ text: '+39 −13 Zeilen', punkt: '' })
    expect(standVon(s, { ...o, neu: true }).punkt).toBe('n')
    expect(standVon(s, { ...o, runs: [run] })).toEqual({ text: 'arbeitet gerade', punkt: 'l' })
    expect(standVon(s, { ...o, runs: [run], asks: [{ runId: 'r', askId: 'q', questions: [] }] })).toEqual({ text: 'wartet auf deine Antwort', punkt: 'l' })
    expect(standVon({ ...s, lastRun: { status: 'error', endedAt: 1 } }, o)).toEqual({ text: 'mit einem Fehler beendet', punkt: 'f' })
  })
  it('Hintergrund: Stand in Worten, Balken nur, wenn der Befehl selbst einen Stand meldet', () => {
    const t: BgTaskInfo = { id: 'b', sessionId: 's', cwd: '', prompt: 'x', title: 'x', status: 'running', startedAt: 0, step: '34 von 120', sandboxed: false }
    expect(bgAnteil(t.step)).toBe(28)
    expect(bgAnteil('liest src/a.ts')).toBeNull()
    expect(bgZeile(t, 180_000)).toBe('34 von 120, seit 3 Minuten')
    expect(bgZeile({ ...t, waiting: 'frage' })).toBe('Wartet auf deine Antwort')
    expect(bgZeile({ ...t, status: 'aborted', finishedAt: 60_000 }, 180_000)).toMatch(/^angehalten, /)
  })
  it('Aussehen: kaputter Speicher faellt auf den Standard zurueck, „wie das Handy“ folgt dem System', () => {
    expect(lookAus('{kaputt')).toEqual({ thema: 'dunkel', akzent: 'glut', groesse: 'normal' })
    expect(lookAus('{"thema":"hell","akzent":"lila","groesse":"gross"}')).toEqual({ thema: 'hell', akzent: 'glut', groesse: 'gross' })
    expect([istHell('system', true), istHell('system', false), istHell('hell', true), istHell('dunkel', false)]).toEqual([false, true, true, false])
  })
})
