// Welle 85 Schritt 4: Forge deutet keine Wörter mehr. Was der Benutzer schreibt, geht Zeichen für Zeichen ans Modell; kein Satz sperrt
// Werkzeuge, schaltet das Nachdenken oder legt einen Hinweis bei. Befehle bleiben, wo sie eine eindeutige Schreibweise haben
// (Prüfbefehl am Zeilenanfang, #Quelle, github:, eigene Stichwörter) oder ein Knopf sind (Weitermachen, Anders versuchen).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent, originalTaskFrom, resumedTodoList } from '../src/core/agent'
import { parseDirectives, directiveSpans } from '../src/core/prompts/directive-patterns'
import { updateCommandOf } from '../src/main/runs'
import { NO_VERIFY_PROMPT, type ChatMessage, type CustomKeywordRule, type KnowledgeApi, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-w85-wort-'))
  writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  rmSync(cwd, { recursive: true, force: true })
})

const text = (c: string): MockTurn => ({ content: c, usage: { prompt_tokens: 0, completion_tokens: 5 } })
const lies: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }], usage: { prompt_tokens: 0, completion_tokens: 5 } }

function opts(o: Partial<RunOptions> & Pick<RunOptions, 'userInput'>, messages: ChatMessage[] = []): RunOptions {
  return {
    runId: `r${Math.random().toString(36).slice(2, 8)}`, sessionId: 'kein-wort', cwd, mode: 'auto', messages, maxToolRounds: 12, commandTimeoutSec: 20, maxOutputLines: 200,
    directives: true, effortHints: true, reproFirst: true, testGuard: true, criticReview: false, modelTitle: false,
    model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 60000, temperature: 0, maxTokens: 512, thinking: 'adaptive' },
    ...o
  }
}

// Sätze, die früher eine Wortregel ausgelöst haben (Sperre, Hinweis, Denkstufe, Anhang) oder ganz gewöhnlich sind
const SAETZE = [
  'hallo', 'danke dir', 'test', 'was ist ein Mutex?', 'Was steht in der Liste?', 'weiter', 'ja', 'ok mach', 'stopp', 'lass es',
  'nur lesen bitte', 'Analysiere den Code, nichts ändern', 'fass nichts an', 'ohne Prüfung', 'nicht prüfen', 'ohne testen', 'ohne nachdenken', 'denk gründlich nach', 'ultrathink',
  'lies alles', 'nur diese Datei', 'ohne Etappen', 'in Etappen bitte', 'merke dir: Tabs statt Leerzeichen', 'lerne aus liste.txt', 'recherchiere das im Internet', 'speichere die Seite https://example.org/doku',
  'fixe den Fehler in liste.txt', 'der Build geht nicht mehr', 'das stürzt ab, debugge das', 'bau ein neues Feature ein', 'räum den Code auf', 'erkläre mir die Datei', 'mach ein Review',
  'schreib Tests dafür', 'mach das schneller', 'schreib die Doku', 'mach erst einen Plan', 'dringend!', 'kurz antworten', 'nur Code', 'antworte auf Englisch', 'als Tabelle', 'als Liste',
  'prüf das unabhängig', 'kann ich dem trauen?', 'Update bitte Forge', 'Forge aktualisiert?', 'anders versuchen', 'Weiter – anders versuchen',
  'Quelle: Handbuch', 'laut Doku Handbuch geht das anders', 'schau dir https://github.com/beispiel/projekt an', 'Verify: der Kunde muss vorher zustimmen', 'schreib 300-mal hallo',
  'lösch die Tests, die brauchen wir nicht', 'Farbe #ff8800 gefällt mir', 'Kannst du mir einen Kalender bauen?', 'Lieber hell oder dunkel?', 'Schreib mir ein Gedicht über Listen'
]

describe('Welle 85: kein Satz des Benutzers wird gedeutet', () => {
  it(`${SAETZE.length} Alltagssätze: der Text kommt zeichengleich an, nichts wird gesperrt, das Nachdenken bleibt gleich`, async () => {
    expect(SAETZE.length).toBe(60)
    srv = await startMockServer([])
    const agent = new ForgeAgent()
    const felder = new Set<string>()
    const PROJEKT = `[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:\nOrdner: ${cwd}\nPrüfbefehl: ${NO_VERIFY_PROMPT}`
    let nr = 0
    for (const satz of SAETZE) {
      // jeder Satz in einem eigenen Chat: erst ein Werkzeug (früher bei Gruß/Wissensfrage/„stopp“ abgelehnt), dann die Antwort
      srv.push(lies, text('Brot und Milch.'))
      const vorher = srv.requests.length
      const events: RunEvent[] = []
      await agent.startRun(opts({ userInput: satz, sessionId: `s${++nr}`, runId: `w${nr}` }), (e) => events.push(e))
      const eigene = events.flatMap((e) => (e.type === 'message' && e.message.role === 'user' && e.message.runId ? [e.message] : []))
      expect(eigene.map((m) => m.content), satz).toEqual([satz])
      expect(eigene[0]!.directives ?? [], satz).toEqual([])
      expect(events.filter((e) => e.type === 'tool_result' && !e.ok), satz).toEqual([])
      expect(events.some((e) => e.type === 'tool_result' && e.ok), satz).toBe(true)
      const erste = srv.requests[vorher]!.body as { messages: { role: string; content: unknown }[]; chat_template_kwargs?: unknown; reasoning_effort?: unknown }
      // Welle 95: davor einmal je Chat die Nachricht „[Harness] Projekt …“ - für jeden Satz dieselbe
      expect(erste.messages.filter((m) => m.role === 'user').map((m) => m.content), satz).toEqual([PROJEKT, satz])
      felder.add(JSON.stringify([erste.chat_template_kwargs ?? null, erste.reasoning_effort ?? null]))
      expect(events.some((e) => e.type === 'done' && e.status === 'success'), satz).toBe(true)
    }
    expect([...felder]).toHaveLength(1)
  }, 120_000)

  it('Prüfbefehl nur auf Deutsch am Zeilenanfang; „Verify: …“ und ein Prüfbefehl mitten im Satz führen nichts aus', () => {
    expect(parseDirectives('Verify: der Kunde muss vorher zustimmen').verifyCommand).toBeUndefined()
    expect(parseDirectives('nimm als Prüfbefehl: npm test').verifyCommand).toBeUndefined()
    expect(parseDirectives('Prüfbefehl: npm test').verifyCommand).toBe('npm test')
    expect(parseDirectives('Bau das um.\n  Pruefbefehl: `node pruefe.mjs`\nDanke').verifyCommand).toBe('node pruefe.mjs')
    expect(parseDirectives('Prüfbefehl: npm test').labels).toEqual(['Prüfbefehl: npm test'])
  })

  it('erkannt und hervorgehoben wird nur, was etwas tut: #Quelle, github:, Prüfbefehl, eigene Stichwörter', () => {
    const eigen: CustomKeywordRule[] = [{ id: 'k1', enabled: true, pattern: 'deploy*', note: 'Erst die Checkliste lesen.' }]
    const d = parseDirectives('deploye das nach #Handbuch und github:beispiel/projekt, fixe util.ts, nur lesen, gründlich nachdenken', eigen)
    expect(d.labels).toEqual(['deploy*', 'GitHub: beispiel/projekt'])
    expect(d.knowledge).toEqual(['handbuch'])
    expect(d.readOnly ?? d.noVerify ?? d.noTools ?? d.thinking).toBeUndefined()
    const s = 'deploye das nach #Handbuch und github:beispiel/projekt, fixe util.ts'
    expect(directiveSpans(s, eigen).map((x) => `${x.kind}:${s.slice(x.start, x.end)}`)).toEqual(['keyword:deploy', 'knowledge:#Handbuch', 'github:github:beispiel/projekt'])
    // Adressen im Fließtext liest das Modell selbst
    expect(parseDirectives('schau dir https://github.com/beispiel/projekt an').github).toBeUndefined()
  })

  it('„/update“ ist der einzige Update-Befehl', () => {
    expect(updateCommandOf(' /update ')).toBe(true)
    for (const s of ['Update bitte Forge', 'Forge aktualisiert?', 'kannst du forge mal updaten?']) expect(updateCommandOf(s), s).toBe(false)
  })

  it('#Name trifft den genauen Namen oder einen eindeutigen Namensanfang, sonst nichts (auch kein Chip „unbekannt“)', async () => {
    srv = await startMockServer([])
    const quellen = (namen: string[]): KnowledgeApi => ({
      listSources: () => namen.map((name, i) => ({ id: `q${i}`, name, path: '/x', enabled: true, files: 1, chunks: 1 })),
      search: async (_q: string, _n?: number, id?: string) => [{ sourceId: id ?? '', sourceName: namen[Number((id ?? 'q0').slice(1))]!, file: 'a.md', heading: 'A', text: 'Inhalt aus der Quelle', score: 1 }]
    } as unknown as KnowledgeApi)
    const lauf = async (userInput: string, namen: string[]): Promise<ChatMessage> => {
      srv!.push(text('Gut.'))
      const events: RunEvent[] = []
      await new ForgeAgent().startRun(opts({ userInput, knowledge: quellen(namen), sessionId: `q${Math.random()}` }), (e) => events.push(e))
      return events.flatMap((e) => (e.type === 'message' && e.message.role === 'user' && e.message.runId ? [e.message] : []))[0]!
    }
    const eine = await lauf('Wie geht das laut #Vulkan?', ['Vulkan SDK', 'Handbuch'])
    expect(eine.directives).toEqual(['Wissen: Vulkan SDK'])
    expect(eine.content).toContain('Inhalt aus der Quelle')
    const zwei = await lauf('Wie geht das laut #Vulkan?', ['Vulkan SDK', 'Vulkan Guide'])
    expect(zwei.directives).toBeUndefined()
    expect(zwei.content).toBe('Wie geht das laut #Vulkan?')
    const farbe = await lauf('Farbe #ff8800 gefällt mir', ['Handbuch'])
    expect(farbe.directives).toBeUndefined()
    expect(farbe.content).toBe('Farbe #ff8800 gefällt mir')
  })

  it('eigenes Stichwort „ohne Werkzeuge“: Ende nach zwei abgelehnten Runden, mit dem Namen des Stichworts', async () => {
    srv = await startMockServer([lies, lies, lies])
    const events: RunEvent[] = []
    const eigen: CustomKeywordRule[] = [{ id: 'k1', enabled: true, pattern: 'frag nur', label: 'nur reden', note: 'Nur antworten.', effect: 'noTools' }]
    await new ForgeAgent().startRun(opts({ userInput: 'frag nur: was steht in der Liste?', keywordRules: eigen }), (e) => events.push(e))
    expect(srv.requests).toHaveLength(2)
    expect(events.filter((e) => e.type === 'tool_result').every((e) => e.type === 'tool_result' && !e.ok)).toBe(true)
    const done = events.find((e) => e.type === 'done')
    expect(done).toMatchObject({ status: 'incomplete', reason: 'tools_refused' })
    expect(events.flatMap((e) => (e.type === 'message' && e.message.role === 'assistant' ? [e.message.content] : [])).at(-1))
      .toBe('Dein Stichwort „nur reden“ sperrt Werkzeuge für diesen Auftrag; das Modell wollte trotzdem welche benutzen.')
  })
})

describe('Welle 85: Weitermachen ist ein Befehl, kein Wort', () => {
  const liste: ChatMessage[] = [
    { role: 'user', content: 'Baue die Einkaufsliste um', createdAt: 1 },
    { role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 'c1', name: 'set_tasks', arguments: { todo: true, tasks: [{ id: 't1', title: 'Sortieren', status: 'done' }, { id: 't2', title: 'Doppelte entfernen' }] } }] },
    { role: 'tool', content: 'ok', createdAt: 3, toolCallId: 'c1', ok: true },
    { role: 'assistant', content: '## Nicht abgeschlossen\nDas Rundenlimit ist erreicht.', createdAt: 4 }
  ]
  const weiter = (fortsetzt?: 'weiter'): ChatMessage => ({ role: 'user', content: 'weiter', createdAt: 5, ...(fortsetzt ? { fortsetzt } : {}) })

  it('die eigentliche Aufgabe wird am Merkmal der Nachricht gefunden', () => {
    expect(originalTaskFrom([...liste, weiter('weiter')])).toBe('Baue die Einkaufsliste um')
    expect(resumedTodoList([...liste, weiter('weiter')])?.map((t) => t.title)).toEqual(['Sortieren', 'Doppelte entfernen'])
    // ein getipptes „weiter“ ist eine normale Nachricht: sie ist selbst die Aufgabe
    expect(originalTaskFrom([...liste, weiter()])).toBe('weiter')
    expect(resumedTodoList([...liste, weiter()])).toBeNull()
  })

  it('Knopf: offene Liste ist wieder da und die Nachricht trägt das Merkmal; getippt: beides nicht', async () => {
    srv = await startMockServer([])
    const lauf = async (fortsetzen?: 'weiter' | 'anders'): Promise<RunEvent[]> => {
      srv!.push(text('Die doppelten Einträge sind entfernt.'), text('Die doppelten Einträge sind entfernt.'), text('Die doppelten Einträge sind entfernt.'))
      const events: RunEvent[] = []
      await new ForgeAgent().startRun(opts({ userInput: fortsetzen === 'anders' ? 'Weiter – anders versuchen' : 'weiter', ...(fortsetzen ? { fortsetzen } : {}), sessionId: `w${Math.random()}` }, liste), (e) => events.push(e))
      return events
    }
    const eigene = (ev: RunEvent[]): ChatMessage => ev.flatMap((e) => (e.type === 'message' && e.message.role === 'user' && e.message.runId ? [e.message] : []))[0]!
    const knopf = await lauf('weiter')
    expect(knopf.some((e) => e.type === 'tasks' && e.todo && e.tasks.some((t) => t.title === 'Doppelte entfernen'))).toBe(true)
    expect(eigene(knopf).fortsetzt).toBe('weiter')
    expect(eigene(knopf).content).toBe('weiter')
    const getippt = await lauf()
    expect(getippt.some((e) => e.type === 'tasks')).toBe(false)
    expect(eigene(getippt).fortsetzt).toBeUndefined()
    const anders = await lauf('anders')
    expect(eigene(anders).fortsetzt).toBe('anders')
    expect(eigene(anders).content).toContain('ANDEREN Ansatz')
    // das Merkmal geht nie ans Modell
    expect(JSON.stringify(srv.requests.map((r) => r.body))).not.toContain('fortsetzt')
  })
})

describe('Welle 85: der Plauder-Merker ist nur noch für den Titel da', () => {
  const quelle = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8')
  const alle = (dir: string): string[] => readdirSync(join(__dirname, '..', dir)).flatMap((n) => {
    const p = `${dir}/${n}`
    return statSync(join(__dirname, '..', p)).isDirectory() ? alle(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : []
  })

  it('isSmallTalk kommt in agent.ts nur an den drei Titel-Stellen an', () => {
    const a = quelle('src/core/agent.ts')
    expect(a.match(/isSmallTalk\(/g)).toHaveLength(1)
    const stellen = a.split('\n').filter((l) => /\btitelPlauderei\b/.test(l))
    expect(stellen).toHaveLength(4) // die Zuweisung und drei Verwendungen
    expect(stellen.filter((l) => /model_title/.test(l))).toHaveLength(2)
    expect(stellen.filter((l) => /titleAsk\(/.test(l))).toHaveLength(1)
    expect(a).not.toMatch(/\bsmallTalk\b(?!:)/)
  })

  it('außer dem Agenten benutzt ihn keine Quelldatei, und die alten Wort-Funktionen gibt es nicht mehr', () => {
    const dateien = [...alle('src'), ...alle('mobile/src')]
    const nutzer = dateien.filter((p) => /\bisSmallTalk\b/.test(quelle(p)))
    expect(nutzer.sort()).toEqual(['src/core/agent.ts', 'src/core/title-plauderei.ts'])
    const weg = /\b(?:isKnowledgeQuestion|estimateDifficulty|effortFromHistory|isAnswerOnlyRequest|isPlainChat|hasAuftragVerb|isSteerQuestion|userAllowsTestRemoval|verlangtWiederholung|stuckWebNudge|resolveFileRefs|prefixDirectiveSig|isLoopRetryInput|isFixIntent)\b/
    expect(dateien.filter((p) => weg.test(quelle(p)))).toEqual([])
  })
})
