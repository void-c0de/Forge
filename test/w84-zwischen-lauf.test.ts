// Welle 84 „Zwischendurch antworten“: der Agent gegen den Mock-Server. Wann die Nachricht drankommt (Welle 91: nach der laufenden Runde, nichts wird
// dafuer abgebrochen - die Tests, die das Unterbrechen erwartet haben, sind sinngemaess umgestellt), dass der Auftrag danach weitergeht, was aus einem
// Wunsch wird - und dass alles nur hinten angehaengt wird. Nur erfundene Daten.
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
/** Welle 91: Das Modell denkt lange und ruft dann ein Werkzeug auf. Eine Nachricht mittendrin bricht das nicht mehr ab - sie kommt nach dem Aufruf dran. */
const DENKT_UND_LIEST: MockTurn = { reasoning: denkt(), chunkDelayMs: 4, toolCalls: [{ name: 'read_file', arguments: { path: 'seite.txt' } }] }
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
  const s: Schreiber = { sag: (text) => { const id = `st${++k}`; q.push({ id, text }); return id }, weg: () => { q.length = 0 }, wartet: () => q.length > 0 }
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

describe('Wann', () => {
  it('denkt das Modell nach, wird es NICHT unterbrochen (Welle 91): der Gedanke bleibt ganz, nach seinem Aufruf kommen Antwort, Wunsch und der nächste Schritt in einem Zug', async () => {
    const r = await lauf([
      DENKT_UND_LIEST,
      { content: 'Ja, den Knopf mache ich gleich grün. Die Tabelle ist noch offen.\nKommt dazu: grüner Knopf\n', ...schreibe('seite.txt', 'Tabelle mit Vorschau\n') },
      schreibe('knopf.txt', 'grün\n'),
      { content: 'Die Exportseite zeigt jetzt eine Vorschau.\n\n## Fertig\n- Geändert: seite.txt, knopf.txt\nErledigt: grüner Knopf\n' }
    ], einmal(denktGerade, (s) => s.sag('Kannst du den Knopf auch noch grün machen? Und wie weit bist du?')))
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true })
    expect(r.bodies).toHaveLength(4)
    expect(unterbrochen(r)).toBe(0)
    // der Gedanke steht vollstaendig da samt seinem Aufruf, dahinter das Ergebnis und dann die Nachricht mit dem unsichtbaren Hinweis
    const ganz = assistenten(r)[0]!
    expect(ganz.reasoning).toBe(denkt())
    expect(ganz.toolCalls).toHaveLength(1)
    expect(ganz.zwischen).toBeUndefined()
    expect(r.bodies[1]!.slice(-2).map((m) => m.role)).toEqual(['tool', 'user'])
    const ich = r.verlauf.find((m) => m.steerId)!
    expect(visibleUserText(ich.content)).toBe('Kannst du den Knopf auch noch grün machen? Und wie weit bist du?')
    expect(ich).toMatchObject({ role: 'user', steerId: 'st1' })
    expect(ich.content).toContain(HARNESS_ZWISCHEN_NOTE)
    // die Antwort: sauberer Text, Werkzeug im selben Schritt, Wunsch als Angabe
    const antwort = assistenten(r)[1]!
    expect(antwort.content.trim()).toBe('Ja, den Knopf mache ich gleich grün. Die Tabelle ist noch offen.')
    expect(antwort.toolCalls).toHaveLength(1)
    expect(antwort.zwischen).toEqual({ runId: r.done.runId, auf: ['st1'], wuensche: [{ id: `${r.done.runId}-w1`, text: 'grüner Knopf', stand: 'offen' }] })
    expect(r.text).not.toMatch(/Kommt dazu|Erledigt/)
    // der Server bekommt genau das zurueck, was das Modell geschrieben hat
    expect(r.bodies[2]!.find((m) => m.content?.startsWith('Ja, den Knopf'))!.content).toContain('\nKommt dazu: grüner Knopf\n')
    expect(assistenten(r).at(-1)!.content).not.toContain('Erledigt:')
    expect(wuensche(r)).toEqual(['erledigt: grüner Knopf'])
    expect(r.ev.findIndex((e) => e.type === 'wunsch')).toBeLessThan(r.ev.findIndex((e) => e.type === 'done'))
    expect(hinweise(r)).toEqual([])
  })
  it('Zwischentext wird nicht unterbrochen (Welle 91): er steht ganz da, die Nachricht kommt danach', async () => {
    const lang = 'Jetzt beschreibe ich zuerst ausführlich den Aufbau der Seite. '.repeat(40)
    const r = await lauf([{ content: lang, chunkDelayMs: 4 }, { content: 'Noch nicht, gleich.', ...schreibe('seite.txt', 'x\n') }, FERTIG], einmal(schreibtText, (s) => s.sag('Bist du schon fertig?')))
    expect(unterbrochen(r)).toBe(0)
    expect(wieAngezeigt(assistenten(r)[0]!).content.trim()).toBe(lang.trim())
    expect(hinweise(r)).toEqual([])
    expect(assistenten(r)[1]!.zwischen!.auf).toEqual(['st1'])
    expect(r.done.status).toBe('success')
  })
  it('schreibt es gerade eine Datei, läuft der Aufruf fertig samt Ausführung; dann kommt die Nachricht', async () => {
    const r = await lauf([schreibe('seite.txt', 'Zeile mit Inhalt\n'.repeat(60), { chunkDelayMs: 9 }), { content: 'Die Tabelle steht.', ...schreibe('b.txt', 'b\n') }, FERTIG],
      einmal((e) => e.type === 'tool_pending', (s) => s.sag('Wie weit bist du?')))
    expect(unterbrochen(r)).toBe(0)
    expect(await readFile(join(cwd, 'seite.txt'), 'utf8')).toBe('Zeile mit Inhalt\n'.repeat(60))
    expect(r.bodies[1]!.slice(-2).map((m) => m.role)).toEqual(['tool', 'user'])
    expect(assistenten(r)[1]!.zwischen!.auf).toEqual(['st1'])
  })
  it('läuft ein Befehl, wird er nicht abgebrochen; die Antwort kommt gleich danach', async () => {
    const r = await lauf([{ toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "setTimeout(()=>console.log(\'erfunden fertig\'),1200)"' } }] }, { content: 'Der Befehl ist durch.', ...schreibe('b.txt', 'b\n') }, FERTIG],
      einmal((e) => e.type === 'tool_call', (s) => s.sag('Wie weit bist du?')))
    const erg = r.ev.find((e) => e.type === 'tool_result' && e.name === 'run_command') as Extract<RunEvent, { type: 'tool_result' }>
    expect(erg).toMatchObject({ ok: true })
    expect(erg.output).toContain('erfunden fertig')
    expect(r.bodies).toHaveLength(3)
  })
  it('schiebt der Benutzer den Befehl selbst in den Hintergrund, kommt die Antwort sofort und das Ergebnis danach', async () => {
    let t0 = 0
    let nach = 0
    const r = await lauf([{ toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "setTimeout(()=>console.log(\'erfunden fertig\'),2500)"' } }] }, { content: 'Der Befehl läuft noch.' }, { toolCalls: [{ name: 'read_output', arguments: { id: 'bg1', wait_sec: 10 } }] }, { content: '## Fertig\n- Befehl lief' }], (e, s) => {
      if (e.type === 'tool_call' && e.call.name === 'run_command') { t0 = Date.now(); s.sag('Wie weit bist du?'); void stepToBackgroundSoon(e.runId, e.call.id) }
      if (e.type === 'message' && e.message.zwischen) nach ||= Date.now() - t0
    })
    expect(nach).toBeLessThan(2000)
    expect(JSON.stringify(r.bodies.at(-1))).toContain('erfunden fertig')
    expect(r.done.status).toBe('success')
  })
  it('schreibt es gerade die Schlussantwort, wird nichts zerschnitten: kurze Antwort danach, der Auftrag ist fertig', async () => {
    const schluss = `## Fertig\n- Geändert: seite.txt\n${'- Die Seite zeigt jetzt eine Tabelle mit Vorschau.\n'.repeat(30)}`
    const r = await lauf([schreibe('seite.txt', 'neu\n'), { content: schluss, chunkDelayMs: 5 }, { content: 'Ja, die Vorschau zeigt die ersten zehn Zeilen.' }], einmal(schreibtText, (s) => s.sag('Zeigt die Vorschau alle Zeilen?')))
    expect(unterbrochen(r)).toBe(0)
    expect(r.bodies).toHaveLength(3)
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true, finalMessage: schluss })
    expect(assistenten(r).at(-1)).toMatchObject({ content: 'Ja, die Vorschau zeigt die ersten zehn Zeilen.', zwischen: { auf: ['st1'] } })
    expect(hinweise(r)).toEqual([])
  })
  it('kommt mit der Nachricht nach der Schlussantwort noch Arbeit dazu, wird sie gemacht', async () => {
    const r = await lauf([schreibe('seite.txt', 'neu\n'), { content: `## Fertig\n${'- Geändert: seite.txt\n'.repeat(60)}`, chunkDelayMs: 5 }, { content: 'Mache ich noch.\nKommt dazu: grüner Knopf' }, schreibe('knopf.txt', 'grün\n'), { content: '## Fertig\n- Geändert: knopf.txt\nErledigt: grüner Knopf' }],
      einmal(schreibtText, (s) => s.sag('Mach bitte noch den Knopf grün.')))
    expect(await readFile(join(cwd, 'knopf.txt'), 'utf8')).toBe('grün\n')
    expect(r.done.finalMessage).toContain('knopf.txt')
    expect(wuensche(r)).toEqual(['erledigt: grüner Knopf'])
  })
  it('Frage ohne Werkzeuge: die Antwort wird nicht zerschnitten, die Nachricht direkt danach beantwortet, ohne Runde extra', async () => {
    const lang = 'In seite.txt steht die Tabelle für den Export. '.repeat(40)
    const r = await lauf([{ reasoning: denkt(8), content: lang, chunkDelayMs: 3 }, { content: 'Nein, nur diese eine.' }], einmal(denktGerade, (s) => s.sag('Und gibt es noch eine zweite?')), { userInput: 'Wofür ist seite.txt in diesem Projekt da?' })
    expect(unterbrochen(r)).toBe(0)
    expect(assistenten(r).map((m) => m.content)).toEqual([lang, 'Nein, nur diese eine.'])
    expect(r.bodies).toHaveLength(2)
    expect(r.done.status).toBe('success')
  })
  // Welle 85: „hallo“ sperrt keine Werkzeuge mehr. Die begonnene Antwort läuft zu Ende (sie kündigt nichts an), dann kommt die Nachricht in
  // denselben Auftrag - wie nach jeder anderen Antwort.
  it('Gruß: die Antwort läuft zu Ende, danach kommt die Nachricht in denselben Auftrag', async () => {
    let s0: Schreiber | null = null
    const gruss = 'Hallo! Was kann ich für dich tun? '.repeat(20)
    const r = await lauf([{ content: gruss, chunkDelayMs: 5 }, schreibe('seite.txt', 'Export\n'), FERTIG], (e, s) => { if (!s0 && schreibtText(e)) { s0 = s; s.sag('Baue bitte die Exportseite um.') } }, { userInput: 'hallo' })
    expect(unterbrochen(r)).toBe(0)
    expect(assistenten(r)[0]!.content).toBe(gruss)
    expect(r.done.status).toBe('success')
    expect(s0!.wartet()).toBe(false)
    expect(r.verlauf.filter((m) => m.role === 'user' && m.content.startsWith('Baue bitte die Exportseite um.'))).toHaveLength(1)
    expect(await readFile(join(cwd, 'seite.txt'), 'utf8')).toBe('Export\n')
  })
  it('bevor das Modell etwas geschrieben hat, gehört die Nachricht einfach zum Auftrag', async () => {
    const r = await lauf([schreibe('seite.txt', 'x\n'), FERTIG], einmal((e) => e.type === 'message', (s) => s.sag('Nimm bitte Tabs.')))
    expect(r.bodies).toHaveLength(2)
    expect(r.bodies[0]!.at(-1)!.content).toBe(`Nimm bitte Tabs.\n\n${HARNESS_STEER_NOTE}`)
    expect(assistenten(r).every((m) => !m.zwischen)).toBe(true)
    expect(r.verlauf.find((m) => m.steerId)?.steerId).toBe('st1')
  })
  it('im letzten Moment zurückgezogen (während der Schritt noch läuft): es geht weiter, als wäre nichts gewesen', async () => {
    let s0: Schreiber | null = null
    const r = await lauf([DENKT_UND_LIEST, schreibe('seite.txt', 'x\n'), FERTIG], (e, s) => {
      if (!s0 && denktGerade(e)) { s0 = s; s.sag('Wie weit?') }
      if (e.type === 'tool_result') s.weg()
    })
    expect(r.bodies[1]!.at(-1)!.role).toBe('tool')
    expect(r.verlauf.some((m) => m.steerId)).toBe(false)
    expect(unterbrochen(r)).toBe(0)
    expect(r.done.status).toBe('success')
  })
})

describe('Mehrere Nachrichten', () => {
  it('mehrere in derselben Runde: keine Unterbrechung, eine gemeinsame Antwort', async () => {
    let n = 0
    const r = await lauf([DENKT_UND_LIEST, { content: 'Beides klar.', ...schreibe('seite.txt', 'x\n') }, FERTIG], (e, s) => { if (denktGerade(e) && ++n % 60 === 1 && n < 180) s.sag(`Hinweis ${n}`) })
    expect(unterbrochen(r)).toBe(0)
    const ich = r.verlauf.filter((m) => m.steerId)
    expect(ich).toHaveLength(3)
    expect(ich.map((m) => m.content.includes(HARNESS_ZWISCHEN_MEHR))).toEqual([true, true, false])
    expect(assistenten(r)[1]!.zwischen!.auf).toEqual(['st1', 'st2', 'st3'])
    expect(r.bodies).toHaveLength(3)
  })
  it('kommt ständig etwas, wird trotzdem nie unterbrochen (Welle 91): jede Runde läuft ganz durch, der Auftrag kommt ans Ende', async () => {
    let n = 0
    const r = await lauf([DENKT_UND_LIEST, { reasoning: denkt(20), content: 'Ich bin gleich so weit. '.repeat(30), chunkDelayMs: 4, ...schreibe('seite.txt', 'x\n') }, { content: 'Ja.', ...schreibe('b.txt', 'x\n') }, { content: '## Fertig\n- ok' }, { content: 'Das war alles.' }],
      (e, s) => { if (e.type === 'token' && !s.wartet() && n < 3) s.sag(`Frage ${++n}?`) }, { maxToolRounds: 6 }) // in jeder der ersten drei Runden sofort eine Frage
    expect(unterbrochen(r)).toBe(0)
    expect(r.verlauf.filter((m) => m.steerId).map((m) => m.steerId)).toEqual(['st1', 'st2', 'st3'])
    expect(assistenten(r)[0]!.reasoning).toBe(denkt())
    expect(assistenten(r).find((m) => m.content.includes('gleich so weit'))!.content.trim()).toBe('Ich bin gleich so weit. '.repeat(30).trim())
    expect(r.done.status).toBe('success')
  })
})

describe('Antwort', () => {
  it('nur Text: der Auftrag endet nicht, kein Hinweis erscheint, danach geht die Arbeit weiter', async () => {
    const r = await lauf([DENKT_UND_LIEST, { content: 'Etwa die Hälfte ist fertig.' }, schreibe('seite.txt', 'x\n'), FERTIG], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')))
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true })
    expect(r.bodies[2]!.at(-1)).toEqual({ role: 'user', content: HARNESS_ZWISCHEN_WEITER })
    expect(r.verlauf.some((m) => m.content === HARNESS_NUDGE)).toBe(false)
    expect(hinweise(r)).toEqual([])
    expect(r.ev.filter((e) => e.type === 'loop_guard')).toEqual([])
  })
  it('auch mit Rückfrage am Ende; sagt das Modell dasselbe noch einmal, erscheint es nicht doppelt und beendet nichts', async () => {
    const r = await lauf([DENKT_UND_LIEST, { content: 'Mache ich. Soll es ein helles Grün sein?' }, { content: 'Mache ich. Soll es ein helles Grün sein?' }, schreibe('seite.txt', 'grün\n'), FERTIG], einmal(denktGerade, (s) => s.sag('Mach den Knopf grün.')))
    expect(r.done.status).toBe('success')
    expect(await readFile(join(cwd, 'seite.txt'), 'utf8')).toBe('grün\n')
    expect(r.text.match(/helles Grün/g)).toHaveLength(1)
  })
  it('klingt die Antwort wie die vorige, steht sie trotzdem da', async () => {
    let n = 0
    const r = await lauf([{ content: 'Die Tabelle steht.', ...schreibe('seite.txt', 'Tabelle\n') }, DENKT_UND_LIEST, { content: 'Die Tabelle steht.', ...schreibe('seite.txt', 'x\n') }, FERTIG], (e, s) => { if (denktGerade(e) && !n++) s.sag('Steht die Tabelle?') }, { userInput: 'Baue die Tabelle in seite.txt.' })
    expect(assistenten(r).filter((m) => m.content === 'Die Tabelle steht.')).toHaveLength(2)
    expect(r.text.match(/Die Tabelle steht/g)).toHaveLength(2)
  })
  it('im Modus Plan geht es danach am Plan weiter; steht er schon da, bleibt er das Ergebnis', async () => {
    const plan = '## Plan\n1. Tabelle bauen\n2. Export schreiben\n3. Tests ergänzen\n'
    const r = await lauf([DENKT_UND_LIEST, { content: 'Ja, nehme ich auf.' }, { content: plan.repeat(12), chunkDelayMs: 5 }, { content: 'Etwa zehn Minuten.' }], (e, s, ev) => {
      if (denktGerade(e) && !ev.some((x) => x.type === 'steer') && !s.wartet()) s.sag('Denk auch an die Tests.')
      if (schreibtText(e) && ev.some((x) => x.type === 'message' && x.message.content === HARNESS_ZWISCHEN_PLAN) && ev.filter((x) => x.type === 'steer').length < 2 && !s.wartet()) s.sag('Wie lange dauert das?')
    }, { mode: 'plan', userInput: 'Plane den Umbau der Exportseite.' })
    expect(unterbrochen(r)).toBe(0)
    expect(r.bodies).toHaveLength(4)
    expect(r.done).toMatchObject({ status: 'success', finalMessage: plan.repeat(12) })
  })
  it('arbeitet das Modell stumm weiter, wird es einmal erinnert - ohne Runde extra', async () => {
    const r = await lauf([DENKT_UND_LIEST, schreibe('seite.txt', 'x\n'), { content: 'Die Tabelle steht.', ...schreibe('b.txt', 'x\n') }, FERTIG], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')))
    expect(r.bodies).toHaveLength(4)
    expect(r.bodies[2]!.at(-1)).toMatchObject({ role: 'tool' })
    expect(r.bodies[2]!.at(-1)!.content.endsWith(HARNESS_ZWISCHEN_OFFEN)).toBe(true)
    expect(r.verlauf.filter((m) => m.content === HARNESS_ZWISCHEN_OFFEN)).toHaveLength(1)
    expect(assistenten(r)[2]!.zwischen!.auf).toEqual(['st1'])
  })
  it('Forge deutet die Nachricht nicht: „Hör bitte auf.“ trägt denselben Hinweis wie jede andere', async () => {
    const r = await lauf([schreibe('seite.txt', 'halb\n'), DENKT_UND_LIEST, { content: 'Okay, ich höre auf.\n\n## Fertig\n- Die Tabelle steht, der Export fehlt noch.' }], einmal(denktGerade, (s) => s.sag('Hör bitte auf.')), { verifyCommand: 'node -e "process.exit(1)"' })
    expect(r.bodies[2]!.at(-1)!.content).toBe(`Hör bitte auf.\n\n${HARNESS_ZWISCHEN_NOTE}\n(Letzter Schritt: read_file seite.txt)`)
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: false })
    expect(r.bodies).toHaveLength(3) // das Modell hat abgeschlossen: Forge hakt nicht nach, auch nicht mit der Prüfung
    expect(r.ev.some((e) => e.type === 'verify_result')).toBe(false)
    expect(r.verlauf.some((m) => m.content === HARNESS_ZWISCHEN_WEITER)).toBe(false)
    expect(hinweise(r)).toEqual([])
  })
  it('auch bei einer langen Nachricht entscheidet das Modell: „## Fertig“ als Antwort darauf beendet den Auftrag', async () => {
    const r = await lauf([schreibe('seite.txt', 'halb\n'), DENKT_UND_LIEST, { content: 'Gut.\n\n## Fertig\n- Die Tabelle steht, der Rest ist offen.' }], einmal(denktGerade, (s) => s.sag('Mir reicht das so, du kannst abbrechen, ich mache morgen weiter')), { verifyCommand: 'node -e "process.exit(1)"' })
    expect(r.done.status).toBe('success')
    expect(r.ev.some((e) => e.type === 'verify_result')).toBe(false)
  })
})

describe('Wunsch: nie mehr behaupten, als das Modell gesagt hat', () => {
  const bis = (rest: MockTurn[]): MockTurn[] => [DENKT_UND_LIEST, { content: 'Gern.\nKommt dazu: grüner Knopf', ...schreibe('seite.txt', 'x\n') }, ...rest]
  const frag = (): ReturnType<typeof einmal> => einmal(denktGerade, (s) => s.sag('Mach noch den Knopf grün.'))
  it('sagt das Modell am Ende nichts dazu, bleibt es neutral - ohne Runde extra', async () => {
    const r = await lauf(bis([FERTIG]), frag())
    expect(wuensche(r)).toEqual(['dazu: grüner Knopf'])
    expect(r.bodies).toHaveLength(3)
  })
  it('„Nicht geschafft: …“', async () => {
    const r = await lauf(bis([{ content: '## Fertig\n- Geändert: seite.txt\n- Nicht geschafft: grüner Knopf' }]), frag())
    expect(wuensche(r)).toEqual(['nicht: grüner Knopf'])
  })
  it('mitten im Auftrag als umgesetzt genannt: sofort zu sehen', async () => {
    const r = await lauf(bis([{ content: 'Erledigt: grüner Knopf\nJetzt der Rest.', ...schreibe('b.txt', 'x\n') }, FERTIG]), frag())
    expect(wuensche(r)).toEqual(['erledigt: grüner Knopf'])
    expect(assistenten(r)[2]!.content.trim()).toBe('Jetzt der Rest.')
  })
  it('„Erledigt“ in einem Abschluss, der an roten Tests scheitert, zählt nicht', async () => {
    const zu = { content: '## Fertig\n- Geändert: seite.txt\nErledigt: grüner Knopf' }
    const r = await lauf(bis([zu, zu, zu, zu, zu]), frag(), { verifyCommand: dateiHat('nie da') })
    expect(r.done.status).toBe('incomplete')
    expect(wuensche(r)).toEqual(['dazu: grüner Knopf'])
  })
  it('gestoppt: neutral', async () => {
    const agent = new ForgeAgent()
    const f = frag()
    const r = await lauf(bis([DENKT_UND_LIEST]), (e, s, ev) => { f(e, s); if (denktGerade(e) && ev.some((x) => x.type === 'message' && x.message.zwischen)) agent.abort(e.runId) }, {}, agent)
    expect(r.done.status).toBe('aborted')
    expect(wuensche(r)).toEqual(['dazu: grüner Knopf'])
  })
  it('hält sich das Modell nicht an die Form, geht alles ohne die Zeile', async () => {
    const r = await lauf([DENKT_UND_LIEST, { content: 'Klar, den Knopf mache ich auch grün.', ...schreibe('seite.txt', 'grün\n') }, FERTIG], frag())
    expect(r.done.status).toBe('success')
    expect(wuensche(r)).toEqual([])
    expect(assistenten(r)[1]!.zwischen).toEqual({ runId: r.done.runId, auf: ['st1'] })
  })
})

describe('Der Wunsch bleibt Teil der Aufgabe', () => {
  it('in jeder weiteren Etappe', async () => {
    const etappen: MockTurn = { toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Tabelle', files: ['seite.txt'] }, { title: 'Export', files: ['export.txt'] }] } }] }
    const r = await lauf([etappen, DENKT_UND_LIEST, { content: 'Gern.\nKommt dazu: grüner Knopf', ...schreibe('seite.txt', 'x\n') }, { content: '## Fertig\n- Tabelle' }, schreibe('export.txt', 'grün\n'), { content: '## Fertig\n- Export\nErledigt: grüner Knopf' }], einmal(denktGerade, (s) => s.sag('Mach noch den Knopf grün.')))
    expect(r.done.status).toBe('success')
    const zweite = r.verlauf.find((m) => m.role === 'user' && m.content.includes('Etappe 2/2'))!
    expect(zweite.content).toContain('noch offen: grüner Knopf. Setze sie in dieser Etappe mit um')
    expect(wuensche(r)).toEqual(['erledigt: grüner Knopf'])
  })
  const letzte = (): string[] => srv!.requests.map((q) => String((q.body.messages as unknown as Msg[]).at(-1)!.content))
  const wunsch = einmal.bind(null, denktGerade, (s: Schreiber) => s.sag('Mach noch den Knopf grün.'))
  it('beim Gegenlesen', async () => {
    // Das Gegenlesen haengt seinen Auftrag nur fuer sich an, danach geht es ohne ihn weiter
    const r = await lauf([DENKT_UND_LIEST, { content: 'Gern.\nKommt dazu: grüner Knopf', ...schreibe('seite.txt', 'x\n') }, FERTIG, { content: 'KRITIK OK' }], wunsch(), { criticReview: true, komprimiert: true })
    expect(letzte().find((t) => t.includes('Kritiker-Runde'))).toContain('Dazugekommene Wünsche des Benutzers, gehören zur Aufgabe: grüner Knopf.')
    expect(r.done.status).toBe('success')
  })
  it('in der Zusammenfassung des Verlaufs; danach wird er noch erkannt', async () => {
    const bericht = Array.from({ length: 220 }, (_, i) => `Erfundener Punkt ${i * 7919}: Spalte ${i} der Exportseite ist ohne Bedeutung.`).join('\n')
    const r = await lauf([DENKT_UND_LIEST, { content: 'Gern.\nKommt dazu: grüner Knopf', ...schreibe('seite.txt', 'x\n') }, { content: bericht, chunkDelayMs: 0, ...schreibe('b.txt', 'x\n') }, { content: 'Ziel: Exportseite. Stand: Tabelle steht.' }, { content: '## Fertig\n- ok\nErledigt: grüner Knopf' }], wunsch(), { komprimiert: true, compressThresholdPct: 45, model: { contextWindow: 20000 } as RunOptions['model'] })
    expect(r.ev.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(true)
    expect(JSON.stringify(r.bodies.at(-1))).toContain('gehören zur Aufgabe: grüner Knopf. Nenne jeden umgesetzten')
    expect(wuensche(r)).toEqual(['erledigt: grüner Knopf'])
  })
  it('„Weitermachen“ nach einem unfertigen Auftrag: der Wunsch gilt weiter, sein Stand kommt an dieselbe Antwort', async () => {
    const vorher: ChatMessage[] = [
      { role: 'user', content: 'Baue die Exportseite in seite.txt um.', createdAt: 1, runId: 'alt' },
      { role: 'assistant', content: 'Gern.\n', createdAt: 2, zwischen: { runId: 'alt', auf: ['s'], wuensche: [{ id: 'alt-w1', text: 'grüner Knopf', stand: 'dazu' }] }, titleTag: { at: 6, text: 'Kommt dazu: grüner Knopf' } },
      { role: 'user', content: '[Harness] erfunden', createdAt: 3 }
    ]
    const r = await lauf([schreibe('seite.txt', 'grün\n'), { content: '## Fertig\n- ok\nErledigt: grüner Knopf' }], () => undefined, { messages: vorher, userInput: 'weiter' })
    expect(r.ev.filter((e) => e.type === 'wunsch')).toEqual([{ type: 'wunsch', runId: r.done.runId, id: 'alt-w1', text: 'grüner Knopf', stand: 'erledigt' }])
  })
})

describe('Ausgeschaltet ist alles wie bisher', () => {
  it('nichts wird von selbst unterbrochen, die Hinweise sind die alten, keine neuen Angaben', async () => {
    const r = await lauf([{ reasoning: denkt(6), chunkDelayMs: 4, ...schreibe('seite.txt', 'x\n') }, { content: 'Etwa halb.\nKommt dazu: nichts' }, FERTIG], einmal(denktGerade, (s) => s.sag('Wie weit bist du?')), { zwischenantwort: false })
    expect(unterbrochen(r)).toBe(0)
    expect(r.bodies[1]!.at(-1)!.content).toContain(HARNESS_STEER_NOTE)
    expect(assistenten(r)[1]!.content).toBe('Etwa halb.\nKommt dazu: nichts')
    expect(r.verlauf.some((m) => m.steerId || m.zwischen)).toBe(false)
    expect(r.ev.filter((e) => e.type === 'steer')).toEqual([{ type: 'steer', runId: r.done.runId, id: 'st1', text: 'Wie weit bist du?', state: 'injected' }])
    expect(r.verlauf.some((m) => m.content === HARNESS_NUDGE)).toBe(false) // Welle 85: die Antwort kündigt nichts an, sie beendet den Zug
  })
})
