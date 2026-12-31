// Welle 84 „Zwischendurch antworten“, Gegenprobe: Faelle, die den Kern kaputt machen sollten (verlorene Nachricht, endloser Lauf, falsches „Erledigt“).
// Der Agent laeuft gegen den Mock-Server. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { stepToBackgroundSoon } from '../src/core/step-background'
import { visibleUserText, wieAngezeigt } from '../src/core/prompts/harness-display'
import {
  HARNESS_INTERRUPTED_NOTE, HARNESS_NUDGE, HARNESS_STEER_NOTE, HARNESS_ZWISCHEN_MEHR, HARNESS_ZWISCHEN_NOTE, HARNESS_ZWISCHEN_OFFEN, HARNESS_ZWISCHEN_PLAN, HARNESS_ZWISCHEN_WEITER,
  type ChatMessage, type RunEvent, type RunOptions, type SteerMessage
} from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let nr = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w82-'))
  await writeFile(join(cwd, 'seite.txt'), 'Tabelle\n')
})
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

type Msg = { role: string; content: string; reasoning_content?: string; tool_calls?: unknown[] }
interface Erg { ev: RunEvent[]; verlauf: ChatMessage[]; done: Extract<RunEvent, { type: 'done' }>; bodies: Msg[][]; text: string }
interface Schreiber { sag: (text: string) => string; weg: () => void; wartet: () => boolean }
const GEDANKE = 'Erst sehe ich mir die Exportseite an, dann baue ich die Tabelle um. '
const denkt = (n = 40): string => GEDANKE.repeat(n)
const schreibe = (path: string, content: string, mehr: Partial<MockTurn> = {}): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }], ...mehr })
const FERTIG: MockTurn = { content: '## Fertig\n- Geändert: seite.txt' }
const dateiHat = (wort: string): string => `node -e "process.exit(require('fs').readFileSync('seite.txt','utf8').includes('${wort}')?0:1)"`

/** Ein Auftrag. bei = wird bei jedem Ereignis gefragt und darf schreiben (wie der Benutzer im Fenster). */
async function lauf(turns: MockTurn[], bei: (e: RunEvent, s: Schreiber, ev: RunEvent[]) => void, over: Partial<RunOptions> & { komprimiert?: true } = {}, agent = new ForgeAgent()): Promise<Erg> {
  srv = await startMockServer(turns)
  const q: SteerMessage[] = []
  let k = 0
  const o: RunOptions = {
    runId: `w82-${++nr}`, sessionId: `s-w82-${nr}`, cwd, mode: 'auto', messages: [], userInput: 'Baue die Exportseite in seite.txt um.', maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', stages: true, autoLearn: false, projectMemory: false, zwischenantwort: true,
    steer: { pending: () => q.length > 0, take: () => q.splice(0) }, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) } as RunOptions['model']
  }
  const s: Schreiber = { sag: (text) => { const id = `st${++k}`; q.push({ id, text }); agent.zwischenruf(o.runId); return id }, weg: () => { q.length = 0 }, wartet: () => q.length > 0 }
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => { ev.push(e); bei(e, s, ev) })
  const verlauf = ev.flatMap((e) => (e.type === 'message' ? [e.message] : []))
  const bodies = srv.requests.map((r) => r.body.messages as unknown as Msg[])
  // Grundregel fuer jeden Lauf: es wird nur hinten angehaengt, Werkzeugliste und tool_choice bleiben gleich
  for (let i = 1; i < bodies.length && !over.komprimiert; i++) {
    expect(bodies[i]!.slice(0, bodies[i - 1]!.length), `Anfrage ${i}`).toEqual(bodies[i - 1])
    for (const f of ['tools', 'tool_choice', 'reasoning_effort'] as const) expect(srv.requests[i]!.body[f], `${f} in Anfrage ${i}`).toEqual(srv.requests[i - 1]!.body[f])
    expect(bodies[i]!.at(-1)!.role).not.toBe('assistant')
  }
  const text = ev.flatMap((e) => (e.type === 'token' && e.channel === 'content' ? [e.text] : [])).join('')
  return { ev, verlauf, done: ev.find((e) => e.type === 'done') as Erg['done'], bodies, text }
}
const einmal = (wann: (e: RunEvent) => boolean, tu: (s: Schreiber) => void): ((e: RunEvent, s: Schreiber) => void) => { let schon = false; return (e, s) => { if (!schon && wann(e)) { schon = true; tu(s) } } }
const denktGerade = (e: RunEvent): boolean => e.type === 'token' && e.channel === 'reasoning'
const schreibtText = (e: RunEvent): boolean => e.type === 'token' && e.channel === 'content'
const assistenten = (r: Erg): ChatMessage[] => r.verlauf.filter((m) => m.role === 'assistant')
const wuensche = (r: Erg): string[] => r.ev.flatMap((e) => (e.type === 'wunsch' ? [`${e.stand}: ${e.text}`] : []))
const hinweise = (r: Erg): string[] => r.ev.flatMap((e) => (e.type === 'error' ? [e.message] : e.type === 'loop_guard' && e.kind === 'nudge' ? [e.detail] : []))
const unterbrochen = (r: Erg): number => r.verlauf.filter((m) => m.role === 'assistant' && m.content.endsWith(HARNESS_INTERRUPTED_NOTE)).length
const gelesen = (r: Erg): string[] => r.verlauf.flatMap((m) => (m.role === 'user' && m.steerId ? m.steerId.split(' ') : []))
const wunschFrage = (): ReturnType<typeof einmal> => einmal(denktGerade, (s) => s.sag('Mach noch den Knopf grün.'))
const mitWunsch = (rest: MockTurn[], zeile = 'Kommt dazu: grüner Knopf'): MockTurn[] => [{ reasoning: denkt(), chunkDelayMs: 4 }, { content: `Gern.\n${zeile}`, ...schreibe('seite.txt', 'x\n') }, ...rest]

describe('Gegenprobe: der Auftrag endet nicht mit einem Versprechen', () => {
  it('A Arbeitsbitte während der Schlussantwort, das Modell sagt nur „mache ich“ (ohne Zeile): der Auftrag geht weiter', async () => {
    const r = await lauf([schreibe('seite.txt', 'neu\n'), { content: `## Fertig\n${'- Geändert: seite.txt\n'.repeat(60)}`, chunkDelayMs: 5 }, { content: 'Klar, den Knopf mache ich noch grün.' }, schreibe('knopf.txt', 'grün\n'), { content: '## Fertig\n- Geändert: knopf.txt' }],
      einmal(schreibtText, (s) => s.sag('Mach bitte noch den Knopf grün.')))
    expect(await readFile(join(cwd, 'knopf.txt'), 'utf8').catch(() => 'fehlt')).toBe('grün\n')
    expect(r.done.finalMessage).toContain('knopf.txt')
  })
})

describe('Gegenprobe: nie „Erledigt“, wenn das Modell es nicht gesagt hat', () => {
  it('B „Erledigt: Tabelle, der grüne Knopf fehlt noch“ ist kein Erledigt', async () => {
    const r = await lauf(mitWunsch([{ content: '## Fertig\n- Geändert: seite.txt\nErledigt: Tabelle umgebaut, der grüne Knopf fehlt noch' }]), wunschFrage())
    expect(wuensche(r)).toEqual(['dazu: grüner Knopf'])
  })
  it('B2 „Erledigt: grüner Knopf leider nicht“ und „Erledigt: alles außer grüner Knopf“', async () => {
    for (const z of ['Erledigt: grüner Knopf leider nicht', 'Erledigt: alles außer grüner Knopf', 'Erledigt: grüner Knopf noch offen', 'Erledigt: kein grüner Knopf', 'Erledigt: grüner Knopf? Nein.']) {
      const r = await lauf(mitWunsch([{ content: `## Fertig\n- Geändert: seite.txt\n${z}` }]), wunschFrage())
      expect(wuensche(r), z).toEqual(['dazu: grüner Knopf'])
      await srv!.close(); srv = null
    }
  })
  it('C zwei ähnliche Wünsche: nur der genannte wird erledigt', async () => {
    let n = 0
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Gern.\nKommt dazu: Knopf\nKommt dazu: Knopf grün färben', ...schreibe('seite.txt', 'x\n') }, { content: '## Fertig\n- ok\nErledigt: Knopf grün färben' }], (e, s) => { if (denktGerade(e) && !n++) s.sag('Mach noch einen Knopf und färbe ihn grün.') })
    expect(wuensche(r).sort()).toEqual(['dazu: Knopf', 'erledigt: Knopf grün färben'])
  })
  it('D Erledigt-Zeile in einem Codeblock oder als Zitat der Aufgabe zählt nicht', async () => {
    const r = await lauf(mitWunsch([{ content: '## Fertig\n- Geändert: seite.txt\n```\nErledigt: grüner Knopf\n```' }]), wunschFrage())
    expect(wuensche(r)).toEqual(['dazu: grüner Knopf'])
    expect(assistenten(r).at(-1)!.content).toContain('Erledigt: grüner Knopf')
  })
  it('E der abgeschriebene Platzhalter und leere Zeilen ergeben keinen Wunsch und stehen nie roh da', async () => {
    for (const z of ['Kommt dazu: <höchstens 6 Wörter>', 'Kommt dazu:', 'Kommt dazu: nichts', 'Kommt dazu: -', '**Kommt dazu:** keine neue Arbeit']) {
      const r = await lauf(mitWunsch([FERTIG], z), wunschFrage())
      expect(wuensche(r), z).toEqual([])
      expect(r.text, z).not.toMatch(/Kommt dazu/)
      expect(r.verlauf.some((m) => m.role === 'assistant' && /Kommt dazu/.test(m.content)), z).toBe(false)
      expect(r.done.status, z).toBe('success')
      await srv!.close(); srv = null
    }
  })
  it('F falsche Form: fett, Aufzählung, Gedankenstrich, alles in einer Zeile', async () => {
    for (const [z, w] of [['- **Kommt dazu:** grüner Knopf', 'grüner Knopf'], ['Kommt gleich dazu – grüner Knopf.', 'grüner Knopf'], ['> Kommt dazu: `grüner Knopf`', 'grüner Knopf']] as const) {
      const r = await lauf(mitWunsch([FERTIG], z), wunschFrage())
      expect(wuensche(r), z).toEqual([`dazu: ${w}`])
      expect(r.text, z).not.toMatch(/Kommt (gleich )?dazu/)
      await srv!.close(); srv = null
    }
  })
})

describe('Gegenprobe: kein endloser Lauf', () => {
  it('G das Modell antwortet immer nur mit Text: höchstens ein paar Runden, dann ist Schluss', async () => {
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, ...Array.from({ length: 30 }, (_, i) => ({ content: `Ich bin dran, Stand ${i}.` }))], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')))
    expect(r.bodies.length).toBeLessThanOrEqual(8)
    expect(r.done).toBeTruthy()
    expect(gelesen(r)).toEqual(['st1'])
  })
  it('H das Modell antwortet leer auf die Nachricht', async () => {
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: '' }, { content: '' }, { content: '' }, { content: '' }, { content: '' }, { content: '' }], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')))
    expect(r.bodies.length).toBeLessThanOrEqual(8)
    expect(r.done).toBeTruthy()
    expect(gelesen(r)).toEqual(['st1'])
  })
  it('I das Modell schreibt nur die Zeile „Kommt dazu“ - jede Runde eine neue', async () => {
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, ...Array.from({ length: 30 }, (_, i) => ({ content: `Kommt dazu: Sache Nummer ${i}` }))], einmal(denktGerade, (s) => s.sag('Mach noch den Knopf grün.')))
    expect(r.bodies.length).toBeLessThanOrEqual(8)
    expect(r.done).toBeTruthy()
  })
  it('J das Modell hängt in einer Schleife fest, als die Antwort kommen soll', async () => {
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Ich mache gleich weiter. '.repeat(400) }, { content: 'Ich mache gleich weiter. '.repeat(400) }, { content: 'Ich mache gleich weiter. '.repeat(400) }, { content: 'Ich mache gleich weiter. '.repeat(400) }, { content: 'Ich mache gleich weiter. '.repeat(400) }], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')))
    expect(r.bodies.length).toBeLessThanOrEqual(8)
    expect(r.done).toBeTruthy()
  })
  it('K der Benutzer schreibt bei jedem Zeichen: der Lauf kommt trotzdem ans Ende, jede Nachricht steht genau einmal im Verlauf', async () => {
    let n = 0
    // Welle 85: zwei leere Antworten nacheinander beenden den Auftrag mit „keine Antwort“ - hier denkt das Modell deshalb nur zweimal ohne Text
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 3 }, { reasoning: denkt(), chunkDelayMs: 3 }, { content: 'Alles klar.', ...schreibe('seite.txt', 'x\n') }, { content: 'Ja.', ...schreibe('b.txt', 'x\n') }, FERTIG, FERTIG, FERTIG],
      (e, s) => { if (e.type === 'token' && n < 25) { n++; s.sag(`Nachricht ${n}`) } })
    const ids = gelesen(r)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length + (r.done ? 0 : 0)).toBe(25)
    expect(unterbrochen(r)).toBeLessThanOrEqual(2)
    expect(r.done.status).toBe('success')
  })
})

describe('Gegenprobe: keine Nachricht geht verloren', () => {
  it('L Nachricht, während der Werkzeug-Aufruf als Text geschrieben wird: er läuft fertig', async () => {
    const r = await lauf([{ content: 'Ich schreibe die Datei.', toolCalls: [{ name: 'write_file', arguments: { path: 'seite.txt', content: 'Zeile mit Inhalt\n'.repeat(80) } }], textToolCalls: true, chunkDelayMs: 6 }, { content: 'Die Tabelle steht.', ...schreibe('b.txt', 'b\n') }, FERTIG],
      (() => { let t = ''; let schon = false; return (e: RunEvent, s: Schreiber) => { if (e.type === 'token' && e.channel === 'content') t += e.text; if (!schon && (e.type === 'tool_pending' || e.type === 'tool_text' || /Zeile mit Inhalt/.test(t))) { schon = true; s.sag('Wie weit bist du?') } } })())
    expect(unterbrochen(r)).toBe(0)
    expect(await readFile(join(cwd, 'seite.txt'), 'utf8')).toBe('Zeile mit Inhalt\n'.repeat(80))
    expect(gelesen(r)).toEqual(['st1'])
  })
  it('M genau beim Ende und während der Prüfung: die Nachricht steht im Verlauf oder wartet noch (der Hauptprozess macht einen Auftrag daraus)', async () => {
    for (const wann of [(e: RunEvent) => e.type === 'done', (e: RunEvent) => e.type === 'tool_call' && e.call.name === 'verify', (e: RunEvent) => e.type === 'verify_result']) {
      let s0: Schreiber | null = null
      const r = await lauf([schreibe('seite.txt', 'neu\n'), FERTIG, { content: 'Ja.' }, FERTIG], (e, s) => { if (!s0 && wann(e)) { s0 = s; s.sag('Passt das so?') } }, { verifyCommand: 'node -e "setTimeout(()=>process.exit(0),300)"' })
      expect(s0, 'Auslöser kam nicht').not.toBeNull()
      expect(gelesen(r).length + (s0!.wartet() ? 1 : 0)).toBe(1)
      expect(r.done.status).toBe('success')
      await srv!.close(); srv = null
    }
  })
  it('N Stopp direkt nach der Nachricht: keine weitere Anfrage, der Lauf endet als gestoppt', async () => {
    const agent = new ForgeAgent()
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Ja.' }, FERTIG], einmal(denktGerade, (s) => { s.sag('Wie weit?'); setTimeout(() => agent.abort(`w82-${nr}`), 5) }), {}, agent)
    expect(r.done.status).toBe('aborted')
    expect(r.bodies).toHaveLength(1)
  })
  it('O zwischen zwei Etappen: die Nachricht wird in der nächsten Etappe beantwortet, genau einmal', async () => {
    const etappen: MockTurn = { toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Tabelle', files: ['seite.txt'] }, { title: 'Export', files: ['export.txt'] }] } }] }
    const r = await lauf([etappen, schreibe('seite.txt', 'x\n'), { content: '## Fertig\n- Tabelle' }, { content: 'Etappe eins ist durch.', ...schreibe('export.txt', 'x\n') }, { content: '## Fertig\n- Export' }],
      einmal((e) => e.type === 'message' && e.message.role === 'user' && e.message.content.includes('Etappe 2/2'), (s) => s.sag('Wie weit bist du?')))
    expect(r.done.status).toBe('success')
    expect(gelesen(r)).toEqual(['st1'])
    expect(assistenten(r).some((m) => m.zwischen?.auf.includes('st1'))).toBe(true)
  })
  it('P während die Freigabe offen ist: nach dem Schritt beantwortet', async () => {
    let s0: Schreiber | null = null
    let fragen = 0
    const r = await lauf([schreibe('seite.txt', 'neu\n'), { content: 'Die Datei ist geschrieben.', ...schreibe('b.txt', 'b\n') }, FERTIG], (e, s) => { s0 ??= s }, {
      mode: 'manual', askPermission: async () => { if (!s0!.wartet() && !fragen++) s0!.sag('Wie weit bist du?'); await new Promise((x) => setTimeout(x, 60)); return true }
    })
    expect(gelesen(r)).toEqual(['st1'])
    expect(r.done.status).toBe('success')
  })
  it('Q Ändern im letzten Moment: das Modell bekommt den Text, der beim Einspeisen galt - genau einmal', async () => {
    const q: SteerMessage[] = []
    const agent = new ForgeAgent()
    let schon = false
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Ja.', ...schreibe('seite.txt', 'x\n') }, FERTIG], (e) => {
      if (!schon && denktGerade(e)) { schon = true; q.push({ id: 'a', text: 'alt' }); agent.zwischenruf(e.runId) }
      if (e.type === 'message' && e.message.content.endsWith(HARNESS_INTERRUPTED_NOTE) && q[0]) q[0] = { ...q[0], text: 'neu' }
    }, { steer: { pending: () => q.length > 0, take: () => q.splice(0) } }, agent)
    const ich = r.verlauf.filter((m) => m.steerId)
    expect(ich.map((m) => visibleUserText(m.content))).toEqual(['neu'])
    expect(r.done.status).toBe('success')
  })
})

describe('Gegenprobe: halbe Sätze und alte Wünsche', () => {
  it('R mitten in der Zeile „Erledigt: …“ unterbrochen: belegt nichts', async () => {
    const agent = new ForgeAgent()
    const q: SteerMessage[] = []
    let k = 0
    let text = ''
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Gern.\nKommt dazu: grüner Knopf', ...schreibe('seite.txt', 'x\n') }, { content: 'Zwischenstand notiert.\nErledigt: grüner Knopf', hangAfterTokens: true }, { content: 'Ja.', ...schreibe('b.txt', 'x\n') }, FERTIG], (e) => {
      if (denktGerade(e) && k === 0) { k = 1; q.push({ id: 'a', text: 'Mach noch den Knopf grün.' }); agent.zwischenruf(e.runId) }
      if (e.type === 'token' && e.channel === 'content') { text += e.text; if (text.includes('Zwischenstand notiert.') && k === 1) { k = 2; setTimeout(() => { q.push({ id: 'b', text: 'Und wie weit?' }); agent.interrupt(e.runId) }, 150) } }
    }, { steer: { pending: () => q.length > 0, take: () => q.splice(0) } }, agent)
    expect(r.done.status).toBe('success')
    expect(gelesen(r)).toEqual(['a', 'b'])
    expect(wuensche(r)).toEqual(['dazu: grüner Knopf'])
    expect(r.text).not.toMatch(/Erledigt:/)
  })
  it('S ein Wunsch aus einem früheren Auftrag wird nur wörtlich genannt erledigt', async () => {
    const vorher: ChatMessage[] = [
      { role: 'user', content: 'Baue die Exportseite in seite.txt um.', createdAt: 1, runId: 'alt' },
      { role: 'assistant', content: 'Gern.\n', createdAt: 2, zwischen: { runId: 'alt', auf: ['s'], wuensche: [{ id: 'alt-w1', text: 'Tests', stand: 'dazu' }] }, titleTag: { at: 6, text: 'Kommt dazu: Tests' } },
      { role: 'assistant', content: '## Fertig\n- ok', createdAt: 3 }
    ]
    const r = await lauf([schreibe('seite.txt', 'grün\n'), { content: '## Fertig\n- Geändert: seite.txt\n- Erledigt: Tests laufen grün' }], () => undefined, { messages: vorher, userInput: 'Mach die Kopfzeile in seite.txt fett.' })
    expect(r.done.status).toBe('success')
    expect(wuensche(r)).toEqual([])
    expect(assistenten(r).at(-1)!.content).toContain('Erledigt: Tests laufen grün')
  })
  it('Z Forge deutet keine Wörter: „Stopp.“ beendet nichts, solange das Modell nicht abschließt; nach weiterer Arbeit ist „## Fertig“ ein gewöhnlicher Abschluss', async () => {
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Ich bringe erst die Vorschau zu Ende.' }, schreibe('seite.txt', 'Vorschau\n'), FERTIG], einmal(denktGerade, (s) => s.sag('Stopp.')), { verifyCommand: dateiHat('Vorschau') })
    expect(r.verlauf.filter((m) => m.content === HARNESS_ZWISCHEN_WEITER)).toHaveLength(1)
    expect(await readFile(join(cwd, 'seite.txt'), 'utf8')).toBe('Vorschau\n')
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true })
    const r2 = await (async () => { await srv!.close(); srv = null; return lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, schreibe('seite.txt', 'halb\n'), { content: 'Das reicht jetzt.\n\n## Fertig\n- Geändert: seite.txt' }, schreibe('seite.txt', 'Vorschau\n'), FERTIG], einmal(denktGerade, (s) => s.sag('Schluss mit der alten Tabelle, nimm die Vorschau.')), { verifyCommand: dateiHat('Vorschau') }) })()
    expect(r2.ev.some((e) => e.type === 'tool_call' && e.call.name === 'verify')).toBe(true)
    expect(r2.done).toMatchObject({ status: 'success', verifyGreen: true })
  })
})

describe('Gegenprobe: das Modell entscheidet, Forge führt aus', () => {
  const etappen: MockTurn = { toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Tabelle', files: ['seite.txt'] }, { title: 'Export', files: ['export.txt'] }] } }] }
  it('T schließt das Modell auf eine Nachricht hin ab, bleiben die übrigen Etappen offen - keine Anfrage mehr', async () => {
    const r = await lauf([etappen, schreibe('seite.txt', 'x\n'), { reasoning: denkt(), chunkDelayMs: 4 }, { content: 'In Ordnung, ich höre hier auf.\n\n## Fertig\n- Tabelle steht, Export fehlt.' }, schreibe('export.txt', 'x\n'), FERTIG],
      einmal(denktGerade, (s) => s.sag('Lass den Rest bitte sein.')))
    expect(r.done.status).toBe('success')
    expect(r.bodies).toHaveLength(4)
    expect(await readFile(join(cwd, 'export.txt'), 'utf8').catch(() => 'fehlt')).toBe('fehlt')
    const stand = r.ev.flatMap((e) => (e.type === 'tasks' ? [e.tasks.map((t) => t.status)] : [])).at(-1)
    expect(stand?.[1]).not.toBe('done')
    expect(gelesen(r)).toEqual(['st1'])
  })
  it('U dieselben Worte ohne Abschluss des Modells: die nächste Etappe läuft wie geplant', async () => {
    const r = await lauf([etappen, schreibe('seite.txt', 'x\n'), { reasoning: denkt(), chunkDelayMs: 4 }, { content: 'Die Tabelle ist gleich so weit.', ...schreibe('seite.txt', 'y\n') }, { content: '## Fertig\n- Tabelle' }, schreibe('export.txt', 'x\n'), { content: '## Fertig\n- Export' }],
      einmal(denktGerade, (s) => s.sag('Stopp, das reicht.')))
    expect(r.done.status).toBe('success')
    expect(await readFile(join(cwd, 'export.txt'), 'utf8')).toBe('x\n')
  })
  it('V Abschluss auf eine Nachricht hin, während schon die nächste wartet: erst wird sie gelesen', async () => {
    let n = 0
    const r = await lauf([schreibe('seite.txt', 'x\n'), { reasoning: denkt(), chunkDelayMs: 4 }, { content: `Gut.\n\n## Fertig\n${'- Geändert: seite.txt\n'.repeat(60)}`, chunkDelayMs: 5 }, { content: 'Ja, das bleibt so.\n\n## Fertig\n- Geändert: seite.txt' }],
      (e, s) => { if (denktGerade(e) && n === 0) { n = 1; s.sag('Reicht mir so.') } else if (schreibtText(e) && n === 1) { n = 2; s.sag('Bleibt die Tabelle so?') } })
    expect(gelesen(r)).toEqual(['st1', 'st2'])
    expect(r.done.status).toBe('success')
    expect(assistenten(r).at(-1)!.zwischen?.auf).toEqual(['st2'])
  })
  it('W Komprimieren, solange die Nachricht unbeantwortet ist: sie steht weiter im Verlauf und wird genau einmal beantwortet', async () => {
    const viel = Array.from({ length: 220 }, (_, i) => `Erfundener Punkt ${i * 7919}: Spalte ${i} der Exportseite ist ohne Bedeutung.`).join('\n')
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, schreibe('b.txt', viel), { content: 'Ziel: Exportseite. Stand: Tabelle steht.' }, { content: 'Die Tabelle steht schon.', ...schreibe('seite.txt', 'x\n') }, FERTIG],
      einmal(denktGerade, (s) => s.sag('Wie weit bist du?')), { komprimiert: true, compressThresholdPct: 45, model: { contextWindow: 20000 } as RunOptions['model'] })
    expect(r.ev.some((e) => e.type === 'compressed')).toBe(true)
    expect(gelesen(r)).toEqual(['st1'])
    expect(JSON.stringify(r.bodies.at(-1))).toContain('Wie weit bist du?')
    expect(assistenten(r).filter((m) => m.zwischen?.auf.includes('st1'))).toHaveLength(1)
    expect(r.done.status).toBe('success')
  })
  it('X falsche Form: die Antwort steht nur im Denkteil, dann als JSON - der Lauf endet, die Nachricht ist gelesen', async () => {
    const r = await lauf([{ reasoning: denkt(), chunkDelayMs: 4 }, { reasoning: 'Ich antworte: bin bei der Tabelle.' }, { content: '{"antwort": "bin bei der Tabelle"}' }, schreibe('seite.txt', 'x\n'), FERTIG, FERTIG], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')))
    expect(gelesen(r)).toEqual(['st1'])
    expect(r.done).toBeTruthy()
    expect(r.bodies.length).toBeLessThanOrEqual(7)
  })
})
