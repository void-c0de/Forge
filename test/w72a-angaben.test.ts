// Welle 72: Was sich in einem Chat aendert (Pruefbefehl, Regeldateien, Schalter, Modus, Forge-Version), steht genau EINMAL hinten in der
// naechsten Nachricht - vorne bleibt alles byte-gleich. Kern-Tests mit dem Mock-Server und erfundenen Dateien.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent, SettingsSchema } from '@core/index'
import { HARNESS_MODE_PREFIX, HARNESS_NEW_PREFIX, RULE_NOTE_MAX_CHARS, knownState, modeNote, promptChanges, promptStateOf, type PromptFacts } from '@core/prompts/prompt-start'
import { toOpenAiTools, ALL_TOOLS } from '@core/tools/registry'
import { appendLearned } from '@core/memory/project'
import { SUMMARY_PREFIX } from '@core/context/compressor'
import type { ChatMessage, PromptStart, RunEvent, RunOptions } from '@core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let cwd: string
let srv: MockServer
let agent: ForgeAgent
let history: ChatMessage[]
let saved: PromptStart | undefined

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w72a-ang-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
  agent = new ForgeAgent()
  history = []
  saved = undefined
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

/** Eine Nachricht im selben Chat (wie runs.ts: Verlauf und Prompt-Anfang gespeichert mitgeben). */
async function say(userInput: string, over: Partial<RunOptions> = {}, model: Partial<RunOptions['model']> = {}): Promise<RunEvent[]> {
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `r-${history.length}`, sessionId: 's-ang', cwd, mode: 'auto', messages: [...history], userInput, maxToolRounds: 6, commandTimeoutSec: 10, maxOutputLines: 60,
    ...(saved ? { promptStart: saved } : {}), onPromptStart: (p) => { saved = JSON.parse(JSON.stringify(p)) as PromptStart }, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, maxTokens: 512, ...model }
  }
  await agent.startRun(opts, (e) => { events.push(e); if (e.type === 'message') history.push(e.message) })
  return events
}
const start = (i: number): string => JSON.stringify([srv.requests[i]!.body.tools, (srv.requests[i]!.body.messages as object[])[0]])
const lastUsers = (i: number): string => (srv.requests[i]!.body.messages as { role: string; content: string }[]).slice(-2).filter((m) => m.role === 'user').map((m) => m.content).join('\n')
const ok = (n: number): MockTurn[] => Array.from({ length: n }, () => ({ content: '## Fertig\n- ok' }))

describe('Aenderungen im Chat: vorne nichts, hinten einmal', () => {
  it('neue package.json -> Pruefbefehl einmal als "[Harness] Neu", danach Ruhe; neuer Chat hat ihn gleich in „[Harness] Projekt …“ (Welle 95: gleicher Anfang)', async () => {
    srv = await startMockServer(ok(4))
    await say('Eins.')
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ scripts: { test: 'node t.js' } }))
    await say('Zwei.')
    await say('Drei.')
    expect([start(1), start(2)]).toEqual([start(0), start(0)])
    expect(lastUsers(1)).toContain(`${HARNESS_NEW_PREFIX}: der Prüfbefehl ist jetzt: npm test.`)
    expect(lastUsers(2)).not.toContain(HARNESS_NEW_PREFIX)
    history = []
    saved = undefined
    await say('Neuer Chat.')
    // Welle 95: Systemprompt und Werkzeugliste hängen nicht mehr vom Prüfbefehl ab - er steht in der Nachricht direkt vor der ersten
    expect(start(3)).toBe(start(0))
    expect(start(3)).not.toContain('npm test')
    expect(lastUsers(3)).toContain('\nPrüfbefehl: npm test')
    expect(lastUsers(3)).not.toContain(HARNESS_NEW_PREFIX)
  })

  it('CLAUDE.md: kleine Aenderung mit Inhalt, grosse zum Nachlesen, geloescht = gilt nicht mehr; gelernte Zeilen nur die neuen', async () => {
    srv = await startMockServer(ok(6))
    await writeFile(join(cwd, 'CLAUDE.md'), '# Regeln\n- erfunden 1\n')
    await say('Eins.')
    await writeFile(join(cwd, 'CLAUDE.md'), '# Regeln\n- erfunden 2\n')
    await say('Zwei.')
    expect(lastUsers(1)).toContain('Projektregeln aus CLAUDE.md – seit Beginn dieser Unterhaltung geändert, die Fassung oben gilt nicht mehr. Jetzt gilt (beachte es):\n# Regeln\n- erfunden 2')
    await writeFile(join(cwd, 'CLAUDE.md'), `# Regeln\n${'- erfundene lange Regel\n'.repeat(Math.ceil(RULE_NOTE_MAX_CHARS / 20))}`)
    await say('Drei.')
    expect(lastUsers(2)).toContain('Lies die Datei mit read_file path="CLAUDE.md"')
    expect(lastUsers(2)).not.toContain('- erfundene lange Regel')
    await unlink(join(cwd, 'CLAUDE.md'))
    appendLearned(cwd, 'Erfundene Regel A')
    await say('Vier.')
    expect(lastUsers(3)).toContain('Projektregeln aus CLAUDE.md gibt es nicht mehr')
    expect(lastUsers(3)).toContain('neu gelernt (beachte es):\n- Erfundene Regel A')
    appendLearned(cwd, 'Erfundene Regel B')
    await say('Fünf.')
    expect(lastUsers(4)).toContain('- Erfundene Regel B')
    expect(lastUsers(4)).not.toContain('- Erfundene Regel A')
    await say('Sechs.')
    expect(lastUsers(5)).not.toContain('seit Beginn dieser Unterhaltung')
    expect(new Set([0, 1, 2, 3, 4, 5].map(start)).size).toBe(1)
  })

  it('Neustart von Forge: gespeicherter Prompt-Anfang gilt weiter, schon Gesagtes kommt nicht noch einmal; Zurueckspulen vor den Hinweis bringt ihn wieder', async () => {
    srv = await startMockServer(ok(4))
    await say('Eins.')
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ scripts: { test: 'node t.js' } }))
    await say('Zwei.', { readBudget: 3 })
    expect(lastUsers(1)).toContain('höchstens 3 Lesevorgänge hintereinander')
    agent = new ForgeAgent()
    await say('Drei.', { readBudget: 3 })
    expect(start(2)).toBe(start(0))
    expect(lastUsers(2)).not.toContain(HARNESS_NEW_PREFIX)
    history = history.slice(0, history.findIndex((m) => m.content.startsWith('Zwei.')))
    await say('Zwei neu.', { readBudget: 3 })
    expect(start(3)).toBe(start(0))
    expect(lastUsers(3)).toContain('höchstens 3 Lesevorgänge hintereinander')
  })

  it('Forge-Update mitten im Chat: alte Tool-Liste bleibt byte-gleich, geaenderte Parameter kommen einmal als Hinweis', async () => {
    srv = await startMockServer([{ content: 'x' }, { toolCalls: [{ name: 'altes_werkzeug', arguments: {} }] }, ...ok(2)])
    await say('Eins?')
    // Der Chat stammt aus einer aelteren Version: ein Werkzeug hiess anders beschrieben, eines hatte andere Parameter, eines gibt es nicht mehr
    const tools = saved!.tools as { function: { name: string; description: string; parameters: object } }[]
    tools[0]!.function.description = 'Beschreibung der alten Version'
    tools[1]!.function.parameters = { type: 'object', properties: { alt: { type: 'string' } } }
    tools.push({ type: 'function', function: { name: 'altes_werkzeug', description: 'weg', parameters: { type: 'object', properties: {} } } } as never)
    await say('Zwei.')
    await say('Drei.')
    expect(JSON.stringify(srv.requests[1]!.body.tools)).toBe(JSON.stringify(tools))
    expect(start(3)).toBe(start(1))
    expect(lastUsers(1)).toContain(`das Werkzeug list_files hat jetzt diese Parameter: ${JSON.stringify(ALL_TOOLS[1]!.parameters)}`)
    expect(lastUsers(1)).toContain('das Werkzeug altes_werkzeug gibt es nicht mehr')
    expect(history.find((m) => m.role === 'tool')?.content).toContain('Unbekanntes Tool: altes_werkzeug')
    expect(lastUsers(3)).not.toContain(HARNESS_NEW_PREFIX)
  })

  it('Modus: Hinweis bei plan immer, sonst nur beim Wechsel; Einmal-Pruefbefehl gilt nur fuer den einen Auftrag', async () => {
    srv = await startMockServer([...ok(5), { toolCalls: [{ name: 'verify', arguments: {} }] }, ...ok(1), { toolCalls: [{ name: 'verify', arguments: {} }] }, ...ok(1)])
    const o = { verifyCommand: 'node -e "console.log(\'fest\')"', compactVerify: false }
    await say('Eins.', o)
    await say('Zwei.', { ...o, mode: 'plan' })
    await say('Drei.', { ...o, mode: 'plan' })
    await say('Vier.', { ...o, mode: 'manual' })
    await say('Fünf.', { ...o, mode: 'manual' })
    const notes = history.filter((m) => m.role === 'user' && !m.content.startsWith('[Harness]')).map((m) => new RegExp(`${HARNESS_MODE_PREFIX.replace(/[[\]]/g, '\\$&')}: (\\w+)`).exec(m.content)?.[1])
    expect(notes).toEqual([undefined, 'plan', 'plan', 'manual', undefined])
    await say('Prüfbefehl: node -e "console.log(\'einmal\')"\nSechs.', { ...o, mode: 'auto' })
    await say('Sieben.', { ...o, mode: 'auto' })
    const verify = history.filter((m) => m.role === 'tool' && m.toolName === 'verify').map((m) => m.content)
    expect(verify[0]).toContain('einmal')
    expect(verify[1]).toContain('fest')
    expect(new Set(srv.requests.map((_, i) => start(i))).size).toBe(1)
    expect(lastUsers(6)).not.toContain(HARNESS_NEW_PREFIX)
  })

  it('nach einer Zusammenfassung stehen Modus und geaenderte Angaben wieder im Verlauf', async () => {
    const viel = `Erfundener langer Auftrag. ${'Beschreibung ohne Bedeutung. '.repeat(700)}`
    srv = await startMockServer([{ content: 'ok?' }, { content: 'Ziel: erfunden. Nächster Schritt: weiter.' }, { content: '1. Plan' }])
    await say('Eins?', { verifyCommand: 'npm run eins' })
    history.push(...[1, 2, 3, 4, 5].flatMap((k): ChatMessage[] => [{ role: 'user', content: `${k} ${viel}`, createdAt: k }, { role: 'assistant', content: `Antwort ${k}`, createdAt: k }]))
    const ev = await say('Wie weiter?', { mode: 'plan', verifyCommand: 'npm run zwei' }, { contextWindow: 48000 })
    expect(ev.find((e) => e.type === 'compressed')).toMatchObject({ method: 'summarize' })
    const sent = srv.requests.at(-1)!.body.messages as { role: string; content: string }[]
    expect(sent[1]!.content.startsWith(SUMMARY_PREFIX)).toBe(true)
    expect(sent.at(-1)!.content).toContain(`${HARNESS_MODE_PREFIX}: plan`)
    // Welle 95: „[Harness] Projekt …“ kommt mit dem Stand von jetzt wieder (statt einer Zeile „Neu“ zum Prüfbefehl)
    expect(sent.at(-1)!.content).toContain('[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:')
    expect(sent.at(-1)!.content).toContain('\nPrüfbefehl: npm run zwei')
    expect(sent.at(-1)!.content).not.toContain('npm run eins')
    expect(start(srv.requests.length - 1)).toBe(start(0))
  })

  it('freezePrompt false (Einstellung „Prompt je Chat festhalten“ aus): die Tool-Liste bleibt gleich; Welle 95: der Prüfbefehl steht nicht mehr im Systemprompt und kommt als „Neu“', async () => {
    srv = await startMockServer(ok(2))
    await say('Eins.', { freezePrompt: false, verifyCommand: 'make eins' })
    await say('Zwei.', { freezePrompt: false, verifyCommand: 'make zwei' })
    expect(start(1)).toBe(start(0))
    expect(JSON.stringify(srv.requests[1]!.body.tools)).toBe(JSON.stringify(srv.requests[0]!.body.tools))
    expect(lastUsers(1)).toContain(`${HARNESS_NEW_PREFIX}: der Prüfbefehl ist jetzt: make zwei.`)
  })

  it('search_docs und use_skill erreichen Wissensquellen und Skills auch im Lauf', async () => {
    srv = await startMockServer([{ toolCalls: [{ name: 'use_skill', arguments: { name: 'erfunden' } }, { name: 'search_docs', arguments: { query: 'umlaufbahn' } }] }, ...ok(1)])
    await say('Eins.', {
      skills: { list: () => [{ name: 'erfunden', description: 'x' }], read: (n: string) => (n === 'erfunden' ? 'Schritt 1: erfunden' : null) } as unknown as RunOptions['skills'],
      knowledge: { listSources: () => [{ id: 'q', name: 'Quelle', enabled: true }], search: async () => [{ sourceId: 'q', sourceName: 'Quelle', file: 'x.md', startLine: 1, endLine: 2, text: 'Umlaufbahn erfunden', score: 1 }] } as unknown as RunOptions['knowledge']
    })
    const out = history.filter((m) => m.role === 'tool').map((m) => m.content)
    expect(out[0]).toContain('Schritt 1: erfunden')
    expect(out[1]).toContain('Umlaufbahn erfunden')
  })
})

describe('prompt-start (rein)', () => {
  const facts = (over: Partial<PromptFacts> = {}): PromptFacts => ({ verify: 'make', readBudget: 8, stages: true, directStyle: true, tools: { mcp: false, notes: true }, extras: '', memory: '', globalRules: '', rules: [], ...over })
  const tools = toOpenAiTools(ALL_TOOLS)
  const start: PromptStart = { v: 1, key: 'k', system: 's', tools, state: promptStateOf(facts()) }
  it('ohne Aenderung kein Text; mehrere Aenderungen in EINER Zeile; Stand danach bekannt', () => {
    expect(promptChanges(start.state, facts(), start, tools)).toEqual({ note: '', blocks: [], state: {} })
    const f = facts({ verify: null, readBudget: 0, stages: false, directStyle: false, tools: { mcp: true, notes: false }, extras: 'Wissensquellen: a' })
    const c = promptChanges(start.state, f, start, tools)
    expect(c.note.split('\n')).toHaveLength(1)
    for (const t of ['kein Prüfbefehl', 'kein Lese-Budget mehr', 'Etappen (set_tasks) sind jetzt aus', 'gilt nicht mehr', 'das Werkzeug mcp ist jetzt verfügbar', 'das Werkzeug notes ist jetzt aus']) expect(c.note).toContain(t)
    expect(c.blocks).toEqual(['Wissensquellen/Skills – seit Beginn dieser Unterhaltung neu hinzugekommen:\nWissensquellen: a'])
    const known = knownState(start, [{ role: 'user', content: 'x', createdAt: 1, promptState: c.state }])
    expect(promptChanges(known, f, start, tools).note).toBe('')
    // wieder zurueck: auch das ist eine Neuigkeit
    expect(promptChanges(known, facts(), start, tools).note).toContain('der Prüfbefehl ist jetzt: make')
  })
  it('modeNote: auto ohne Vorgeschichte still, zurueck auf auto mit klarer Freigabe', () => {
    expect(modeNote('auto', undefined)).toBe('')
    expect(modeNote('auto', 'plan')).toBe('[Harness] Modus: auto. Du kannst wieder ändern und ausführen.')
    expect(modeNote('plan', 'plan')).toContain('plan (nur lesen)')
    expect(modeNote('plan', 'auto', true)).toContain('gilt nur für diesen Auftrag')
    expect(modeNote('manual', 'manual')).toBe('')
  })
  it('alte settings.json mit smartToolDiet laedt weiter, der Schalter wirkt nicht mehr', () => {
    const s = SettingsSchema.parse({ agent: { smartToolDiet: true, readBudget: 5 } })
    expect(s.agent.readBudget).toBe(5)
    expect('smartToolDiet' in s.agent).toBe(false)
  })
})
