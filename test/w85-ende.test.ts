// Welle 85 Schritt 5: Wann ein Auftrag endet - ohne Wortlisten. Eine Antwort ohne Werkzeug-Aufruf beendet den Zug. Weiter geht es nur aus
// messbaren Gründen: abgeschnitten, leer, Aufruf kaputt, eine Nachricht wartet, geändert und noch nicht grün geprüft. Vorerst bleibt ein
// Baustein beim Alten, bis er am echten Modell gemessen ist: kündigt die Antwort Arbeit nur an, stößt Forge an (gelesen wird die Antwort
// des Modells, nie die Nachricht des Benutzers). Nur erfundene Testdaten, Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { HARNESS_NUDGE, HARNESS_TODO_PREFIX, TASKS_TOOL, type ChatMessage, type RunEvent, type RunOptions, type SteerMessage } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-w85-ende-'))
  writeFileSync(join(cwd, 'a.txt'), 'eins\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  rmSync(cwd, { recursive: true, force: true })
})

const OK = 'node -e "process.exit(require(\'fs\').readFileSync(\'a.txt\',\'utf8\').includes(\'drei\')?0:1)"'
const text = (content: string, mehr: Partial<MockTurn> = {}): MockTurn => ({ content, ...mehr })
const schreibe = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const lies: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }

async function lauf(script: MockTurn[], over: Partial<RunOptions> = {}, hoeren?: (e: RunEvent) => void): Promise<{ ev: RunEvent[]; done: Extract<RunEvent, { type: 'done' }>; anstoesse: number; verlauf: ChatMessage[] }> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await new ForgeAgent().startRun({
    runId: `ende-${++n}`, sessionId: `s-ende-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.', maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: OK, modelTitle: false,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, thinking: 'adaptive' }, ...over
  }, (e) => { ev.push(e); hoeren?.(e) })
  return {
    ev, done: ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>,
    anstoesse: ev.filter((e) => e.type === 'loop_guard' && e.kind === 'nudge').length,
    verlauf: ev.flatMap((e) => (e.type === 'message' ? [e.message] : []))
  }
}

describe('Welle 85: eine Antwort ohne Werkzeug-Aufruf beendet den Zug', () => {
  it.each([
    ['Lieber hell oder dunkel?', 'Hell passt besser.'],
    ['Schreib mir ein Gedicht über Listen', 'Eine Liste, kurz und klar,\nsagt dir, was zu holen war.'],
    ['Ergänze in a.txt die Zeile drei.', 'Das wäre in a.txt die dritte Zeile.'],
    ['Kannst du mir einen Kalender bauen, oder findest du einen fertigen?', 'Ein fertiger wäre schneller. Welchen Dienst nutzt du?']
  ])('„%s“: eine Anfrage, kein Anstoß, Erfolg', async (userInput, antwort) => {
    const r = await lauf([text(antwort), text('zweite Antwort, die nie gebraucht wird')], { userInput })
    expect(srv!.requests).toHaveLength(1)
    expect(r.anstoesse).toBe(0)
    expect(r.done).toMatchObject({ status: 'success', finalMessage: antwort })
  })

  it('geändert → rot → geändert → grün: Forge prüft selbst und der Auftrag endet mit Erfolg', async () => {
    const r = await lauf([schreibe('eins\nzwei\n'), text('Die Zeile ist drin.'), schreibe('eins\nzwei\ndrei\n'), text('Jetzt steht sie da.')])
    expect(r.ev.flatMap((e) => (e.type === 'verify_result' ? [e.ok] : []))).toEqual([false, true])
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true })
    expect(r.anstoesse).toBe(0)
    expect(readFileSync(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\n')
  })

  it('kündigt die Antwort Arbeit nur an, wird angestoßen - gleich, was der Benutzer geschrieben hat; der Hinweis verlangt kein „## Fertig“', async () => {
    const r = await lauf([text('Ich schaue mir die Datei an.'), lies, text('In a.txt steht eine Zeile.')], { userInput: 'hallo' })
    expect(r.anstoesse).toBe(1)
    expect(r.verlauf.filter((m) => m.role === 'user').map((m) => m.content)).toContain(HARNESS_NUDGE)
    expect(HARNESS_NUDGE).not.toContain('## Fertig')
    expect(r.done).toMatchObject({ status: 'success', finalMessage: 'In a.txt steht eine Zeile.' })
  })

  it('abgeschnittene Antwort läuft weiter, kaputter Aufruf bekommt den Hinweis zum Aufruf', async () => {
    const ab = await lauf([text('Die Zeile ist', { finishReason: 'length' }), text('Die Zeile ist noch nicht drin.')])
    expect(srv!.requests).toHaveLength(2)
    expect(ab.done.status).toBe('success')
    await srv!.close()
    const kaputt = await lauf([{ toolCalls: [{ name: 'write_file', arguments: {}, rawArguments: '{"path":"a.txt","content":"eins' }] }, schreibe('eins\nzwei\ndrei\n'), text('Steht drin.')])
    expect(readFileSync(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\n')
    expect(kaputt.done).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('wartet eine Nachricht des Benutzers, wird sie eingespeist statt abzuschließen', async () => {
    const wartend: SteerMessage[] = []
    let schon = false
    const r = await lauf([text('Die Zeile fehlt noch.'), schreibe('eins\ndrei\nvier\n'), text('Beide Zeilen stehen drin.')], { steer: { pending: () => wartend.length > 0, take: () => wartend.splice(0) } },
      (e) => { if (e.type === 'token' && !schon) { schon = true; wartend.push({ id: 'n1', text: 'Nimm bitte auch vier dazu.', at: 1 } as SteerMessage) } })
    expect(r.verlauf.filter((m) => m.role === 'user' && m.content.startsWith('Nimm bitte auch vier dazu.'))).toHaveLength(1)
    expect(r.done).toMatchObject({ status: 'success', finalMessage: 'Beide Zeilen stehen drin.' })
  })
})

describe('Welle 85: Antwort nur aus dem Titel-Tag', () => {
  it('auf einen Gruß: ein Neuversuch ohne Nachdenken, dann die echte Antwort', async () => {
    const r = await lauf([text('<titel>Kurzer Gruß</titel>'), text('Hallo! Was steht an?')], { userInput: 'hallo', modelTitle: true })
    expect(srv!.requests).toHaveLength(2)
    expect(r.done).toMatchObject({ status: 'success', finalMessage: 'Hallo! Was steht an?' })
  })
  it('auf einen Bau-Auftrag: Neuversuch, die Arbeit geht weiter - der Titel wird nicht zur Antwort', async () => {
    const r = await lauf([text('<titel>Zeile ergänzen</titel>'), schreibe('eins\nzwei\ndrei\n'), text('Die Zeile steht drin.')], { modelTitle: true })
    expect(r.done).toMatchObject({ status: 'success', verifyGreen: true, finalMessage: 'Die Zeile steht drin.' })
    expect(r.ev.filter((e) => e.type === 'model_title')).toHaveLength(1)
  })
})

describe('Welle 85: offene Punkte der eigenen Liste - einmal als Tatsache', () => {
  const liste: MockTurn = { toolCalls: [{ name: TASKS_TOOL, arguments: { todo: true, tasks: [{ title: 'Zeile drei ergänzen', status: 'done' }, { title: 'Doku nachziehen' }] } }] }
  it('bleibt das Modell dabei, endet der Auftrag mit „Offen: …“ und nie als fertig', async () => {
    const r = await lauf([liste, text('Die Zeile ist drin.'), text('Die Doku mache ich nicht mehr.'), text('nie gebraucht')], { verifyCommand: 'node -e "0"' })
    const hinweise = r.verlauf.filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_TODO_PREFIX)).map((m) => m.content)
    expect(hinweise).toEqual([`${HARNESS_TODO_PREFIX}: In deiner Liste noch offen: t2 Doku nachziehen. Sind sie erledigt, hake sie ab; bleiben sie offen, sag es dem Benutzer.`])
    expect(srv!.requests).toHaveLength(3)
    expect(r.done).toMatchObject({ status: 'incomplete', reason: 'open_todos', canContinue: true })
    expect(r.verlauf.at(-1)!.content).toContain('Offen: t2 Doku nachziehen')
  })
  it('hakt das Modell ab, endet er mit Erfolg', async () => {
    const fertig: MockTurn = { toolCalls: [{ name: TASKS_TOOL, arguments: { todo: true, tasks: [{ title: 'Zeile drei ergänzen', status: 'done' }, { title: 'Doku nachziehen', status: 'done' }] } }] }
    const r = await lauf([liste, text('Die Zeile ist drin.'), fertig, text('Alles erledigt.')], { verifyCommand: 'node -e "0"' })
    expect(r.done).toMatchObject({ status: 'success', finalMessage: 'Alles erledigt.' })
  })
})

describe('Welle 85: Etappen', () => {
  const etappen: MockTurn = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'a.txt ergänzen', files: ['a.txt'] }] } }] }
  it('zwei Versuche ohne einen Werkzeug-Aufruf und ohne Änderung: die Etappe bleibt offen, der Auftrag ist unvollständig', async () => {
    const r = await lauf([etappen, text('Die Etappe ist klar.'), text('Die Etappe ist klar.'), text('nie gebraucht')])
    expect(srv!.requests).toHaveLength(3)
    const tasks = r.ev.flatMap((e) => (e.type === 'tasks' ? [e.tasks] : [])).at(-1)!
    expect(tasks.map((t) => t.status)).toEqual(['open'])
    expect(r.done).toMatchObject({ status: 'incomplete', reason: 'stage_failed', canContinue: true })
    expect(r.done.finalMessage).toContain('keinen Werkzeug-Aufruf und keine geänderte Datei')
    const zweiter = r.verlauf.filter((m) => m.role === 'user' && m.content.startsWith('[Harness] Etappe'))[1]!.content
    expect(zweiter).toContain('Zweiter Versuch. Im ersten Versuch: kein Werkzeug-Aufruf und keine geänderte Datei.')
    expect(zweiter).not.toContain('## Fertig')
  })
  it('hat das Modell nachgesehen und nichts ändern müssen, gilt die Etappe wie bisher als erledigt (ohne Änderung)', async () => {
    const r = await lauf([etappen, lies, text('In a.txt fehlt nichts.'), lies, text('In a.txt fehlt nichts.')], { verifyCommand: 'node -e "0"' })
    const tasks = r.ev.flatMap((e) => (e.type === 'tasks' ? [e.tasks] : [])).at(-1)!
    expect(tasks.map((t) => [t.status, t.summary?.startsWith('(ohne Änderung)')])).toEqual([['done', true]])
    expect(r.done.status).toBe('success')
  })
})

describe('Welle 85: Texte, die neue Chats erreichen, verlangen kein „## Fertig“ mehr', () => {
  const wurzel = join(__dirname, '..')
  const alle = (dir: string): string[] => readdirSync(join(wurzel, dir)).flatMap((x) => {
    const p = `${dir}/${x}`
    return statSync(join(wurzel, p)).isDirectory() ? alle(p) : /\.ts$/.test(x) && !/\.test\.ts$/.test(x) ? [p] : []
  })
  it('im Kern steht „## Fertig“ nur noch dort, wo Forge alte Chats erkennt oder selbst die Etappen-Meldung schreibt - auch nicht im Systemprompt', () => {
    const treffer = alle('src/core').flatMap((p) => readFileSync(join(wurzel, p), 'utf8').split('\n')
      .filter((l) => l.includes('## Fertig') && !/^\s*(?:\/\/|\*|\/\*)/.test(l) && !/\/\/[^'`"]*## Fertig[^'`"]*$/.test(l))
      .map((l) => `${p}: ${l.trim().slice(0, 60)}`))
    const erlaubt = [
      /^src\/core\/agent\.ts: const finishText = `## Fertig – /, // Forges eigene Abschlusszeile nach Etappen (Anzeige: stage-cards.ts)
      /^src\/core\/stage-cards\.ts: const FINISH_RE = /,
      /^src\/core\/prompts\/prompt-start\.ts: export const REGELN_HINWEIS = /, // sagt alten Chats, dass es nicht mehr nötig ist
      /^src\/core\/types\.ts: (?:Ist es später umgesetzt|Möchte er, dass du aufhörst|export const HARNESS_ZWISCHEN_WEITER = )/ // „Antwort zwischendurch“: eine Antwort ohne Aufruf heisst dort „geht weiter“, das Ende braucht deshalb ein eigenes Zeichen
    ]
    expect(treffer.filter((t) => !erlaubt.some((re) => re.test(t)))).toEqual([])
  })
})
