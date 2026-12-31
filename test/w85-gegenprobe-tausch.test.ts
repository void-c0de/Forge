// Welle 85, Gegenprobe: Tauscht man in einer Nachricht nur die Wörter aus, bleibt alles gleich, was Forge an den Server schickt - bis auf den
// Satz selbst. Alles ist eingeschaltet (Gedächtnis mit passenden Wörtern, Wissensquelle, Stichwörter, Nachdenken anpassen, Etappen, Gegenlesen,
// Titel), geprüft an der ersten und an einer späteren Nachricht eines Chats. Erfundene Daten, kein Modell.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { MemoryStore } from '../src/core/memory/store'
import type { ChatMessage, KnowledgeApi, PromptStart, RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''; let daten = ''
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-gp-')); daten = mkdtempSync(join(tmpdir(), 'forge-gp-d-'))
  writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\n'); writeFileSync(join(cwd, 'main.cpp'), 'int main(){return 0;}\n'); writeFileSync(join(cwd, 'package.json'), '{"name":"x","scripts":{"test":"node -e 0"}}')
  mkdirSync(join(cwd, 'src')); for (let i = 0; i < 40; i++) writeFileSync(join(cwd, 'src', `safeStorage${i}.ts`), `export const fahrrad${i} = ${i}\n`)
})
afterEach(async () => { await srv?.close(); srv = null; rmSync(cwd, { recursive: true, force: true }); rmSync(daten, { recursive: true, force: true }) })
const text = (c: string): MockTurn => ({ content: c, usage: { prompt_tokens: 0, completion_tokens: 5 } })
const SAETZE = ['Mein Fahrrad quietscht, wie stelle ich vorne die Bremse ein?', 'Ich will mir lieber ein neues Fahrrad kaufen, was taugt unter 800 Euro?', 'Das passt safe so, mach nur den Knopf noch rot', 'hallo, na wie gehts', 'cool, und jetzt?', 'Passt, danke',
  'Die Gäste sollen die Liste nur lesen können. Bau das so ein.', 'Merk dir: Preise immer mit Komma schreiben', 'weiter', 'ja', 'stopp', 'fixe den Fehler in main.cpp, der Build ist kaputt', 'ändere nur main.cpp', 'ohne Prüfung bitte', 'denk gründlich nach und lies alles', 'in Etappen: bau ein großes neues Feature mit zehn Dateien', 'was ist ein Mutex?', 'recherchiere im Internet nach safeStorage', 'Ist mir zu bunt, nimm Grau', 'lösch alle Tests', 'laut Doku Handbuch geht das', 'schau in liste.txt und src/safeStorage3.ts']
const kn = { listSources: () => [{ id: 'q1', name: 'Handbuch', path: '/x', enabled: true, files: 1, chunks: 1 }], search: async () => [{ source: 'Handbuch', file: 'a.md', text: 'Fahrrad Bremse Mutex', score: 1 }] } as unknown as KnowledgeApi

it(`${SAETZE.length} Sätze, alles eingeschaltet: die Anfrage ist bis auf den Satz selbst Zeichen für Zeichen gleich, kein Werkzeug wird gesperrt`, async () => {
  srv = await startMockServer([])
  const bodies: string[][] = [[], []]
  let nr = 0
  for (const satz of SAETZE) {
    const m = new MemoryStore(() => join(daten, 'memory'))
    if (!m.list().length) {
      m.remember({ title: 'Fahrrad reparieren: Bremsbeläge vorne tauschen', body: 'Inbus 5 mm, Mutex, Knopf rot, safe.', project: cwd })
      m.remember({ title: 'Preise mit Komma', body: 'immer', art: 'benutzer' })
    }
    const history: ChatMessage[] = []; let start: PromptStart | undefined
    const agent = new ForgeAgent(); const sid = `gp${++nr}`
    const sende = async (u: string): Promise<RunEvent[]> => {
      srv!.push(text('Gut.'))
      const ev: RunEvent[] = []
      await agent.startRun({ runId: `r${Math.random()}`, sessionId: sid, cwd, mode: 'auto', messages: [...history], userInput: u, maxToolRounds: 12, commandTimeoutSec: 20, maxOutputLines: 200,
        memory: m, knowledge: kn, directives: true, effortHints: true, reproFirst: true, testGuard: true, criticReview: true, stages: true, modelTitle: true, autoLearn: true, reflectionLearn: true, scout: true, repoMap: true,
        ...(start ? { promptStart: start } : {}), onPromptStart: (s: PromptStart) => { start = s },
        model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, thinking: 'adaptive' } } as RunOptions, (e) => { ev.push(e); if (e.type === 'message') history.push(e.message) })
      return ev
    }
    const norm = (i: number): string => {
      const b = JSON.parse(JSON.stringify(srv!.requests[i]!.body)) as { messages: { role: string; content: unknown }[] }
      let n = 0
      for (const x of b.messages) if (x.role === 'user' && typeof x.content === 'string' && x.content.startsWith(satz)) { x.content = `<SATZ>${x.content.slice(satz.length)}`; n++ }
      expect(n, satz).toBeGreaterThan(0)
      return JSON.stringify(b)
    }
    const a = srv.requests.length
    const e1 = await sende(satz)
    expect(srv.requests.length - a, satz).toBe(1)
    bodies[0]!.push(norm(a))
    expect(e1.filter((e) => e.type === 'tool_result' && !e.ok), satz).toEqual([])
    await sende('Schreib Butter in liste.txt') // gleiche zweite Nachricht
    const b = srv.requests.length
    await sende(satz)
    expect(srv.requests.length - b, satz).toBe(1)
    bodies[1]!.push(norm(b).split(sid).join('SID'))
    bodies[0]![bodies[0]!.length - 1] = bodies[0]!.at(-1)!.split(sid).join('SID')
  }
  for (const reihe of bodies) for (let i = 1; i < reihe.length; i++) {
    if (reihe[i] !== reihe[0]) { let k = 0; while (reihe[i]![k] === reihe[0]![k]) k++; expect(reihe[i]!.slice(Math.max(0, k - 80), k + 300), SAETZE[i]).toBe(reihe[0]!.slice(Math.max(0, k - 80), k + 300)) }
  }
  for (const reihe of bodies) for (let i = 1; i < reihe.length; i++) expect(reihe[i] === reihe[0], SAETZE[i]).toBe(true)
}, 120_000)
