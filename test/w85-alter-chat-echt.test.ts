// Welle 85, Gegenprobe: ein Chat, den wirklich der Code VOR Welle 85 geschrieben hat (Stand 376aa31, gespeichert in
// fixtures/w85-alter-chat.json: Verlauf, eingefrorener Anfang, letzte Anfrage an den Server, Gedächtnis-Ordner), wird mit dem heutigen Code
// fortgesetzt. Der Server darf dabei nichts neu einlesen: alles, was er schon kennt, kommt Zeichen für Zeichen wieder. Erfundene Daten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { MemoryStore } from '../src/core/memory/store'
import { klasse } from '../src/core/memory/einordnung'
import { HARNESS_NEW_PREFIX, REGELN_HINWEIS, TITEL_HINWEIS } from '../src/core/prompts/prompt-start'
import { HARNESS_CONTEXT_PREFIX, type ChatMessage, type PromptStart, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

interface Wire { role: string; content?: unknown }
interface Alt { history: ChatMessage[]; start: PromptStart; letzteAnfrage: { messages: Wire[]; tools: unknown[] }; gedaechtnis: Record<string, string> }

let cwd = ''
let daten = ''
let srv: MockServer | null = null
let alt: Alt
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-w85-alt-'))
  daten = mkdtempSync(join(tmpdir(), 'forge-w85-alt-daten-'))
  writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\nButter\n')
  mkdirSync(join(cwd, 'src'))
  for (let i = 0; i < 12; i++) writeFileSync(join(cwd, 'src', `teil${i}.ts`), `export const wert${i} = ${i}\n`)
  const esc = (p: string): string => JSON.stringify(p).slice(1, -1)
  alt = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'w85-alter-chat.json'), 'utf8').split('@@CWD@@').join(esc(cwd)).split('@@DATEN@@').join(esc(daten))) as Alt
  mkdirSync(join(daten, 'memory'))
  for (const [name, inhalt] of Object.entries(alt.gedaechtnis)) writeFileSync(join(daten, 'memory', name), inhalt)
})
afterEach(async () => {
  await srv?.close()
  srv = null
  rmSync(cwd, { recursive: true, force: true })
  rmSync(daten, { recursive: true, force: true })
})

const text = (c: string): MockTurn => ({ content: c, usage: { prompt_tokens: 0, completion_tokens: 5 } })
const gleich = (a: unknown[], b: unknown[]): void => expect(a.map((m) => JSON.stringify(m))).toEqual(b.map((m) => JSON.stringify(m)))

describe('Welle 85: ein echter Chat von vor dem Update geht weiter, ohne dass der Server neu einliest', () => {
  it('Anfang, Werkzeugliste und jede alte Nachricht bleiben Zeichen für Zeichen; Neues hängt nur hinten an', async () => {
    srv = await startMockServer([])
    const memory = new MemoryStore(() => join(daten, 'memory'))
    const history = [...alt.history]
    let start = alt.start
    const agent = new ForgeAgent()
    let nr = 0
    const sende = async (userInput: string, turns: MockTurn[]): Promise<RunEvent[]> => {
      srv!.push(...turns)
      const events: RunEvent[] = []
      const o = {
        runId: `neu-${++nr}`, sessionId: 'alter-chat', cwd, mode: 'auto', messages: [...history], userInput, maxToolRounds: 12, commandTimeoutSec: 20, maxOutputLines: 200,
        memory, criticReview: false, effortHints: true, directives: true, testGuard: true, stages: false, modelTitle: true, titelSteht: true,
        promptStart: start, onPromptStart: (s: PromptStart) => { start = s },
        model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, thinking: 'adaptive' }
      } as RunOptions
      await agent.startRun(o, (e) => { events.push(e); if (e.type === 'message') history.push(e.message) })
      return events
    }
    const body = (i: number): { messages: Wire[]; tools: unknown[] } => srv!.requests[i]!.body as never
    const alte = alt.letzteAnfrage.messages

    // 1. Nachricht mit dem neuen Code: ein Satz, der früher als „Bestätigung“ gegolten hätte
    await sende('ja, und schreib noch Käse dazu', [text('Käse steht jetzt auch drin.')])
    expect(srv.requests).toHaveLength(1) // kein Anstoß mehr
    const erste = body(0)
    expect(JSON.stringify(erste.tools)).toBe(JSON.stringify(alt.letzteAnfrage.tools))
    gleich(erste.messages.slice(0, alte.length), alte)
    expect(erste.messages[0]!.content).toBe(alt.start.system)
    // danach: die alte letzte Antwort, dann genau EINE neue Benutzer-Nachricht - der Satz zuerst, unverändert
    expect(erste.messages[alte.length]).toMatchObject({ role: 'assistant', content: 'Ein Mutex ist eine Sperre, die immer nur einer halten kann.' })
    const neu = erste.messages.slice(alte.length + 1)
    expect(neu.filter((m) => m.role === 'user')).toHaveLength(neu.length)
    expect(String(neu[0]!.content).startsWith('ja, und schreib noch Käse dazu')).toBe(true)
    const beilage = neu.map((m) => String(m.content)).join('\n')
    expect(beilage.split(HARNESS_NEW_PREFIX).length - 1).toBe(1)
    expect(beilage).toContain(REGELN_HINWEIS)
    expect(beilage).not.toContain('Erkannte Stichwörter')
    expect(beilage).toContain(TITEL_HINWEIS) // der Titel steht fest: einmal gesagt
    // der Überblick kommt einmal: die Notiz zum Projekt als Zeile mit Kennung, ihr Text liegt nicht mehr wegen eines gleichen Worts bei
    expect(beilage.split(HARNESS_CONTEXT_PREFIX).length - 1).toBe(1)
    expect(beilage).toMatch(/- \[[0-9a-f]{4}\] Fehler in liste\.txt: Butter fehlt oft\n|- \[[0-9a-f]{4}\] Fehler in liste\.txt: Butter fehlt oft$/)
    expect(beilage).not.toContain('meckert der Koch')

    // 2. und 3. Nachricht: jede Anfrage setzt die vorige nur fort, und Forge legt nichts mehr bei
    await sende('weiter', [text('Womit soll ich weitermachen?')])
    await sende('hallo', [text('Hallo!')])
    expect(srv.requests).toHaveLength(3)
    for (const i of [1, 2]) {
      const vor = body(i - 1).messages
      gleich(body(i).messages.slice(0, vor.length), vor)
      expect(JSON.stringify(body(i).tools)).toBe(JSON.stringify(alt.letzteAnfrage.tools))
      const dazu = body(i).messages.slice(vor.length)
      expect(dazu.map((m) => [m.role, m.content])).toEqual([['assistant', i === 1 ? 'Käse steht jetzt auch drin.' : 'Womit soll ich weitermachen?'], ['user', i === 1 ? 'weiter' : 'hallo']])
    }
    // im gespeicherten Verlauf ist keine alte Nachricht angefasst
    gleich(history.slice(0, alt.history.length), alt.history)
  }, 60_000)

  it('der Gedächtnis-Ordner der alten Fassung bleibt, wie er war: Laden und ein Auftrag ändern keine Datei; die alte Fassung kann Neues weiter lesen', async () => {
    const ordner = join(daten, 'memory')
    const memory = new MemoryStore(() => ordner)
    const punkte = memory.list()
    expect(punkte.map((p) => p.title).sort()).toEqual(['Fehler in liste.txt: Butter fehlt oft', 'Schreibe Kommentare auf Deutsch'])
    expect(punkte.map((p) => klasse(p)).sort()).toEqual(['benutzer', 'notiz']) // nur eingeordnet, nichts umgeschrieben
    srv = await startMockServer([text('Hallo!')])
    await new ForgeAgent().startRun({
      runId: 'neu-g', sessionId: 'neuer-chat', cwd, mode: 'auto', messages: [], userInput: 'hallo', maxToolRounds: 4, commandTimeoutSec: 20, maxOutputLines: 200, memory, criticReview: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    } as RunOptions, () => undefined)
    memory.sichern()
    for (const name of readdirSync(ordner)) expect(readFileSync(join(ordner, name), 'utf8'), name).toBe(alt.gedaechtnis[name])
    expect(readdirSync(ordner).sort()).toEqual(Object.keys(alt.gedaechtnis).sort())

    // Schreibt die neue Fassung dazu, bleiben die alten Einträge mit allen Feldern stehen, und die Datei hat weiter die Form, die die
    // alte Fassung liest ({ version: 1, points: [{ id, title, … }] }; unbekannte Felder wie art und stand überliest sie).
    const st = memory.schreibeStand({ title: 'Einkaufsliste bauen', project: cwd, sessionId: 'neuer-chat', stand: { auto: true, dateien: ['liste.txt'], ergebnisse: [{ am: 1, text: 'Liste angelegt', n: 1 }] } })!
    const index = JSON.parse(readFileSync(join(ordner, 'index.json'), 'utf8')) as { version: number; points: Record<string, unknown>[] }
    const vorher = (JSON.parse(alt.gedaechtnis['index.json']!) as { points: Record<string, unknown>[] }).points
    expect(index.version).toBe(1)
    for (const a of vorher) expect(index.points.find((p) => p.id === a.id)).toMatchObject(a)
    expect(index.points.find((p) => p.id === st.id)).toMatchObject({ title: 'Einkaufsliste bauen', body: '', tags: [], links: [], uses: 0, art: 'stand' })
    // die .md-Datei des Arbeitsstands: Kopf endet wie bisher mit „- geaendert:“, danach die freie Notiz (so schneidet auch die alte Fassung)
    const md = readFileSync(join(ordner, `${st.id}.md`), 'utf8')
    expect(md.startsWith('# Einkaufsliste bauen\n\n- id: ')).toBe(true)
    expect(md.indexOf('- art: stand')).toBeLessThan(md.indexOf('- geaendert:'))
    expect(md.slice(md.indexOf('\n\n', md.indexOf('- geaendert:')) + 2).trim()).toBe('')
  }, 60_000)
})
