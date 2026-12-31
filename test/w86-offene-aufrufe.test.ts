// Welle 86: Nach „Stopp“ oder einem Absturz bleibt kein Werkzeug-Aufruf ohne Ergebnis im Verlauf. Gezählt wird in der NÄCHSTEN Anfrage an
// das Modell (Mock-Server): Aufrufe ohne Ergebnis (erwartet 0, genau 1 Ergebnis je Aufruf) und geänderte Nachrichten vor der Anhängestelle
// (erwartet 0 - sonst läse der Server den Verlauf neu ein). Nur erfundene Testdaten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { AUFRUF_NICHT_AUSGEFUEHRT, AUFRUF_UNTERBROCHEN, offeneAufrufeNachtragen } from '../src/core/offene-aufrufe'
import { letzterStand, pruefungVon } from '../src/core/pruefstand'
import { beschreibe, zustandVon } from '../src/renderer/src/components/schritte/sicht'
import { HARNESS_OFFEN_PREFIX, type ChatMessage, type RunEvent, type RunOptions, type SteerMessage } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let nr = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w86-offen-'))
  await writeFile(join(cwd, 'seite.txt'), 'Tabelle\n')
})
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

type Msg = { role: string; content: string; tool_calls?: { id: string }[]; tool_call_id?: string }
const LANG = 'node -e "setTimeout(()=>{},20000)"' // läuft, bis „Stopp“ kommt
const lies: MockTurn['toolCalls'] = [{ name: 'read_file', arguments: { path: 'seite.txt' } }, { name: 'grep', arguments: { pattern: 'Tabelle' } }]
const FERTIG: MockTurn = { content: '## Fertig\n- nichts weiter' }

interface Lauf { ev: RunEvent[]; verlauf: ChatMessage[]; anfragen: Msg[][]; tools: unknown[] }
/** Ein Auftrag gegen den Mock. stopp(e) = true: „Stopp“ (nachMs später, 0 = sofort). */
async function lauf(agent: ForgeAgent, sessionId: string, turns: MockTurn[], over: Partial<RunOptions>, stopp?: (e: RunEvent) => boolean, nachMs = 0): Promise<Lauf> {
  srv!.push(...turns)
  const ab = srv!.requests.length
  const o: RunOptions = {
    runId: `w86-${++nr}`, sessionId, cwd, mode: 'auto', messages: [], userInput: 'Baue die Exportseite in seite.txt um.', maxToolRounds: 20, commandTimeoutSec: 30, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', autoLearn: false, projectMemory: false, syntaxCheck: false, ...over,
    model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  const ev: RunEvent[] = []
  let schon = false
  await agent.startRun(o, (e) => {
    ev.push(e)
    if (!schon && stopp?.(e)) { schon = true; if (nachMs) setTimeout(() => agent.abort(o.runId), nachMs); else agent.abort(o.runId) }
  })
  const neu = srv!.requests.slice(ab)
  return { ev, verlauf: ev.flatMap((e) => (e.type === 'message' ? [e.message] : [])), anfragen: neu.map((r) => r.body.messages as unknown as Msg[]), tools: neu.map((r) => r.body.tools) }
}
const status = (l: Lauf): string => (l.ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined)?.status ?? 'kein Ende'
/** Aufrufe ohne genau ein Ergebnis in einer Anfrage. */
const ohneErgebnis = (body: Msg[]): number => body.flatMap((m) => m.tool_calls ?? []).filter((c) => body.filter((m) => m.role === 'tool' && m.tool_call_id === c.id).length !== 1).length
const aufrufBeginnt = (n: number) => { let k = 0; return (e: RunEvent): boolean => e.type === 'tool_call' && ++k === n }
const antwortMitAufrufen = (e: RunEvent): boolean => e.type === 'message' && e.message.role === 'assistant' && !!e.message.toolCalls?.length

/** Was der Hauptprozess vor dem nächsten Start tut (runs.ts): am Ende des gespeicherten Verlaufs nachtragen. */
const wieGespeichert = (verlauf: ChatMessage[]): ChatMessage[] => [...verlauf, ...offeneAufrufeNachtragen(verlauf)]
/** Absturz: nach der Antwort mit den Aufrufen wurden nur noch `ergebnisse` Werkzeug-Ergebnisse gespeichert. */
const absturz = (verlauf: ChatMessage[], ergebnisse: number): ChatMessage[] => {
  const i = verlauf.findIndex((m) => m.role === 'assistant' && !!m.toolCalls?.length)
  return verlauf.slice(0, i + 1 + ergebnisse)
}

interface Fall { name: string; erster: MockTurn; stopp?: (e: RunEvent) => boolean; nachMs?: number; absturzNach?: number; weiter?: true; zwischen?: true; erwartet: string[] }
const FAELLE: Fall[] = [
  { name: 'Stopp, während der erste von zwei Befehlen läuft', erster: { toolCalls: [{ name: 'run_command', arguments: { command: LANG } }, { name: 'write_file', arguments: { path: 'b.txt', content: 'b' } }] }, stopp: aufrufBeginnt(1), nachMs: 250, erwartet: ['echt|U', 'U'] },
  { name: 'Stopp zwischen zwei Aufrufen (einer von dreien ist fertig)', erster: { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'a' } }, { name: 'run_command', arguments: { command: LANG } }, { name: 'read_file', arguments: { path: 'seite.txt' } }] }, stopp: aufrufBeginnt(2), nachMs: 250, erwartet: ['echt', 'echt|U', 'echt|N'] },
  { name: 'Stopp, bevor der erste Aufruf beginnt (nur lesende Aufrufe)', erster: { toolCalls: lies }, stopp: antwortMitAufrufen, erwartet: ['echt|N', 'echt|N'] },
  { name: 'Absturz: nach der Antwort wurde nichts mehr gespeichert', erster: { toolCalls: [{ name: 'edit_file', arguments: { path: 'seite.txt', old_text: 'Tabelle', new_text: 'Liste' } }, { name: 'read_file', arguments: { path: 'seite.txt' } }] }, absturzNach: 0, erwartet: ['U', 'N'] },
  { name: 'Absturz: ein Ergebnis von dreien war schon gespeichert', erster: { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'a' } }, { name: 'run_command', arguments: { command: 'node -e "1"' } }, { name: 'grep', arguments: { pattern: 'Tabelle' } }] }, absturzNach: 1, erwartet: ['echt', 'U', 'N'] },
  { name: 'Stopp, danach der Knopf „Weitermachen“', erster: { toolCalls: [{ name: 'run_command', arguments: { command: LANG } }, { name: 'read_file', arguments: { path: 'seite.txt' } }] }, stopp: aufrufBeginnt(1), nachMs: 250, weiter: true, erwartet: ['echt|U', 'echt|N'] },
  { name: 'Stopp, während eine Nachricht für die „Antwort zwischendurch“ wartet', erster: { toolCalls: [{ name: 'run_command', arguments: { command: LANG } }, { name: 'write_file', arguments: { path: 'b.txt', content: 'b' } }] }, stopp: aufrufBeginnt(1), nachMs: 250, zwischen: true, erwartet: ['echt|U', 'U'] }
]

describe('Nächste Anfrage nach Stopp oder Absturz: jeder Aufruf hat genau ein Ergebnis, davor ändert sich nichts', () => {
  for (const f of FAELLE) {
    it(f.name, async () => {
      srv = await startMockServer([])
      const agent = new ForgeAgent()
      const sessionId = `s-w86-${nr + 1}`
      const q: SteerMessage[] = []
      const zw: Partial<RunOptions> = f.zwischen ? { zwischenantwort: true, steer: { pending: () => q.length > 0, take: () => q.splice(0) } } : {}
      const eins = await lauf(agent, sessionId, f.absturzNach === undefined ? [f.erster] : [f.erster, FERTIG], zw, f.zwischen
        ? (e) => { if (e.type === 'tool_call' && !q.length) { q.push({ id: 'st1', text: 'Nimm bitte Blau für die Kopfzeile.' }); agent.zwischenruf(`w86-${nr}`); return true } return false }
        : f.stopp, f.nachMs)
      if (f.absturzNach === undefined) expect(status(eins)).toBe('aborted')
      // gespeichert ist, was der Lauf gemeldet hat; beim Absturz endet es mitten in der Runde
      const gespeichert = f.absturzNach === undefined ? eins.verlauf : absturz(eins.verlauf, f.absturzNach)
      // ein gestoppter Lauf hinterlässt selbst nichts Offenes (der Abbruch-Zweig trägt nach)
      if (f.absturzNach === undefined) expect(offeneAufrufeNachtragen(gespeichert), 'nach dem Stopp ist schon alles nachgetragen').toEqual([])
      const vorher = wieGespeichert(gespeichert)
      const frage = eins.anfragen[0]!
      const zwei = await lauf(agent, sessionId, [FERTIG], { messages: vorher, userInput: f.zwischen ? 'Nimm bitte Blau für die Kopfzeile.' : f.weiter ? 'weiter' : 'Und jetzt bitte die Fußzeile.', ...(f.weiter ? { fortsetzen: 'weiter' as const } : {}) })
      const body = zwei.anfragen[0]!
      // 1. Kein Aufruf ohne Ergebnis, keiner mit zweien
      expect(ohneErgebnis(body), 'Aufrufe ohne genau ein Ergebnis').toBe(0)
      // 2. Vor der Anhängestelle ändert sich nichts: die letzte Anfrage des ersten Laufs steht unverändert vorn, dann die Antwort des Modells
      expect(body.slice(0, frage.length), 'geänderte Nachrichten vor der Anhängestelle').toEqual(frage)
      expect(zwei.tools[0]).toEqual(eins.tools[0])
      const antwort = body[frage.length]!
      expect(antwort.role).toBe('assistant')
      expect(antwort.tool_calls).toHaveLength(f.erster.toolCalls!.length)
      // 3. Die Ergebnisse stehen direkt hinter der Antwort, in der Reihenfolge der Aufrufe; nachgetragen ist einer der zwei festen Sätze
      const erg = body.slice(frage.length + 1, frage.length + 1 + antwort.tool_calls!.length)
      expect(erg.map((m) => m.role)).toEqual(antwort.tool_calls!.map(() => 'tool'))
      expect(new Set(erg.map((m) => m.tool_call_id))).toEqual(new Set(antwort.tool_calls!.map((c) => c.id)))
      antwort.tool_calls!.forEach((c, i) => {
        const text = erg.find((m) => m.tool_call_id === c.id)!.content
        const art = text.startsWith(AUFRUF_UNTERBROCHEN) ? 'U' : text.startsWith(AUFRUF_NICHT_AUSGEFUEHRT) ? 'N' : 'echt'
        expect(f.erwartet[i]!.split('|'), `Aufruf ${i + 1}: ${text.slice(0, 80)}`).toContain(art)
      })
      // 4. Der neue Auftrag steht dahinter, der Lauf endet normal
      expect(body.at(-1)!.role).toBe('user')
      expect(status(zwei)).toBe('success')
      if (f.weiter) expect(zwei.verlauf.find((m) => m.role === 'user')?.fortsetzt).toBe('weiter')
    })
  }
})

describe('offeneAufrufeNachtragen (rein)', () => {
  const a = (ids: string[], extra: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'assistant', content: '', createdAt: 1, toolCalls: ids.map((id) => ({ id, name: id.startsWith('l') ? 'read_file' : id.startsWith('b') ? 'run_command' : 'write_file', arguments: {} })), ...extra })
  const t = (id: string): ChatMessage => ({ role: 'tool', content: 'ok', toolCallId: id, createdAt: 2, ok: true })
  const u: ChatMessage = { role: 'user', content: 'Erfundener Auftrag', createdAt: 0 }

  it('nur am Ende: je offenem Aufruf eine Werkzeug-Nachricht, in der Reihenfolge der Aufrufe, lesend und schreibend/ausführend getrennt', () => {
    const nach = offeneAufrufeNachtragen([u, a(['l1', 's1', 'b1', 'l2']), t('s1')])
    expect(nach.map((m) => [m.role, m.toolCallId, m.toolName, m.ok, m.content])).toEqual([
      ['tool', 'l1', 'read_file', false, AUFRUF_NICHT_AUSGEFUEHRT], ['tool', 'b1', 'run_command', false, AUFRUF_UNTERBROCHEN], ['tool', 'l2', 'read_file', false, AUFRUF_NICHT_AUSGEFUEHRT]
    ])
    expect(AUFRUF_NICHT_AUSGEFUEHRT).toMatch(/^\[Harness\] .*nicht mehr ausgeführt/)
    expect(AUFRUF_UNTERBROCHEN).toMatch(/^\[Harness\] .*unterbrochen.*Wirkung/)
    expect(AUFRUF_UNTERBROCHEN.startsWith(AUFRUF_NICHT_AUSGEFUEHRT)).toBe(false)
  })

  it('ein unbekanntes Werkzeug gilt als ausführend (Wirkung unbekannt)', () => {
    const nach = offeneAufrufeNachtragen([u, { role: 'assistant', content: '', createdAt: 1, toolCalls: [{ id: 'x1', name: 'gibt_es_nicht', arguments: {} }] }])
    expect(nach.map((m) => m.content)).toEqual([AUFRUF_UNTERBROCHEN])
  })

  it('vollständiger Verlauf, Antwort ohne Aufrufe, leerer Verlauf: nichts', () => {
    expect(offeneAufrufeNachtragen([])).toEqual([])
    expect(offeneAufrufeNachtragen([u, a(['l1', 's1']), t('l1'), t('s1')])).toEqual([])
    expect(offeneAufrufeNachtragen([u, { role: 'assistant', content: '## Fertig', createdAt: 1 }])).toEqual([])
  })

  it('nie in der Mitte: ein offener Aufruf, hinter dem schon etwas anderes steht, bleibt wie er ist', () => {
    expect(offeneAufrufeNachtragen([u, a(['l1']), u])).toEqual([])
    expect(offeneAufrufeNachtragen([u, a(['l1']), { role: 'assistant', content: 'Text', createdAt: 3 }])).toEqual([])
    expect(offeneAufrufeNachtragen([u, a(['s1']), u, a(['l2']), t('l2')])).toEqual([])
  })

  it('verändert den übergebenen Verlauf nicht; ein Fix-Lauf behält sein Merkmal', () => {
    const verlauf = [u, a(['l1'], { fixRun: 'fix-1' })]
    const kopie = structuredClone(verlauf)
    expect(offeneAufrufeNachtragen(verlauf)[0]).toMatchObject({ fixRun: 'fix-1', toolCallId: 'l1' })
    expect(verlauf).toEqual(kopie)
  })
})

describe('Anzeige bleibt wie bisher: ein nachgetragenes Ergebnis ist kein Fehler und keine rote Prüfung', () => {
  it('Schritt-Zeile (PC und App): „abgebrochen“ mit dem bisherigen Satz, der Harness-Text erscheint nicht', () => {
    for (const aus of [AUFRUF_NICHT_AUSGEFUEHRT, AUFRUF_UNTERBROCHEN]) {
      expect(aus.startsWith(HARNESS_OFFEN_PREFIX)).toBe(true)
      expect(zustandVon({ aus, ok: false, aktiv: false, wartet: false })).toBe('abgebrochen')
      const b = beschreibe({ call: { id: 'c1', name: 'run_command', arguments: { command: 'npm test' } }, zustand: 'abgebrochen', aus })
      expect([b.ergebnis, b.ton]).toEqual(['abgebrochen', undefined])
      expect(JSON.stringify(b.sichten)).toContain('Der Auftrag endete, bevor dieser Schritt fertig war.')
      expect(JSON.stringify(b)).not.toMatch(/Harness|Dieser Aufruf/)
    }
  })

  it('Endzeile und Chatliste: eine Prüfung, die nicht mehr lief, zählt nicht – es gilt die letzte echte davor', () => {
    expect(pruefungVon([{ name: 'verify', aus: AUFRUF_UNTERBROCHEN, ok: false }])).toBeNull()
    expect(pruefungVon([{ name: 'verify', aus: 'VERIFY GRÜN: npm test · 12 passed (12)', ok: true }, { name: 'verify', aus: AUFRUF_UNTERBROCHEN, ok: false }])).toEqual({ text: '12 Tests grün', gut: true })
    const verlauf = [
      { role: 'user', content: 'Erfundener Auftrag', runId: 'r1' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'write_file', arguments: { path: 'a.txt' } }, { id: 'c2', name: 'verify', arguments: {} }] },
      { role: 'tool', content: 'geschrieben: a.txt', toolName: 'write_file', toolCallId: 'c1', ok: true },
      { role: 'tool', content: AUFRUF_UNTERBROCHEN, toolName: 'verify', toolCallId: 'c2', ok: false }
    ]
    expect(letzterStand(verlauf)).toEqual({ text: '1 Datei geändert', gut: true })
  })
})
