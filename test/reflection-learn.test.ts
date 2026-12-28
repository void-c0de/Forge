// Gewinner-Gedanke: die Reflexion, die zu Gruen gefuehrt hat, wird ein Wissenspunkt (mit falschen Faehrten).
// Nur erfundene Testdaten, Modell = Mock-Server, Gedaechtnis = Fake im Speicher.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, MemoryApi, MemoryPoint, RunEvent, RunOptions } from '@core/types'
import { HARNESS_KNOWN_FIX_PREFIX, SettingsSchema } from '@core/types'
import { errorKey, ERROR_TAG_PREFIX, LEARN_TAG } from '@core/memory/learn'
import { buildReflectionPoint, changedFiles, pickWinner, REFLECTION_TAG, FINGERPRINT_TAG_PREFIX } from '@core/memory/reflection-learn'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-refl-'))
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

/** Fake-Gedaechtnis wie der echte Speicher: gleicher Titel -> derselbe Punkt wird aktualisiert. */
function fakeMemory(): MemoryApi & { points: MemoryPoint[] } {
  const points: MemoryPoint[] = []
  let n = 0
  return {
    points,
    recall: () => [],
    list: () => points,
    remember: (i) => {
      const p = points.find((x) => x.title.toLowerCase() === i.title.toLowerCase())
      if (p) {
        p.body = i.body
        p.tags = [...new Set([...p.tags, ...(i.tags ?? [])])]
        p.updatedAt = Date.now()
        return p
      }
      const np: MemoryPoint = { id: `m${++n}`, title: i.title, body: i.body, tags: i.tags ?? [], links: [], project: i.project ?? null, createdAt: Date.now(), updatedAt: Date.now(), uses: 0 }
      points.push(np)
      return np
    }
  }
}

let run = 0
async function start(script: MockTurn[], memory: MemoryApi, over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  await new ForgeAgent().startRun({
    runId: `refl-${++run}`, sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Repariere rechner.js.', maxToolRounds: 20,
    commandTimeoutSec: 20, maxOutputLines: 80, compressThresholdPct: 90, verifyCommand: VERIFY, stages: false, autoLearn: false,
    reflection: true, reflectionLearn: true, knownFixes: true, memory, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }, (e) => events.push(e))
  return events
}
const VERIFY = `node -e "const s=require('fs').readFileSync('rechner.js','utf8');if(s.includes('a - b')){console.error('rechner.js:2:10: error: summe liefert falschen Wert');process.exit(1)}console.log('ok')"`
const BAD = 'function summe(a, b) {\n  return a - b\n}\n'
const GOOD = 'function summe(a, b) {\n  return a + b\n}\n'
const write = (content: string, text?: string): MockTurn => ({ ...(text ? { content: text } : {}), toolCalls: [{ name: 'write_file', arguments: { path: 'rechner.js', content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const WRONG = 'Hypothese: Der Export von summe fehlt\nBeleg: error: summe liefert falschen Wert\nÄnderung: module.exports ergänzen'
const RIGHT = 'Hypothese: Der Operator ist Minus statt Plus\nBeleg: summe liefert falschen Wert\nÄnderung: a - b durch a + b ersetzen'
const msgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const memEvents = (ev: RunEvent[]) => ev.filter((e) => e.type === 'memory') as Extract<RunEvent, { type: 'memory' }>[]

describe('Gewinner-Gedanke (rein)', () => {
  it('letzte Reflexion gewinnt, fruehere desselben Fingerabdrucks sind falsche Faehrten', () => {
    const r = (h: string, key = 'k') => ({ hypothesis: h, evidence: 'e', change: 'c', key })
    const p = pickWinner([r('Export fehlt'), r('Anderer Fehler', 'x'), r('Operator vertauscht')])!
    expect(p.winner.hypothesis).toBe('Operator vertauscht')
    expect(p.wrong).toEqual(['Export fehlt'])
    expect(pickWinner([])).toBeNull()
    expect(changedFiles(['src/a.ts neu geschrieben (Anfang):\nx', 'src/a.ts Zeilen 1-2 ersetzt durch:\ny', 'Befehl: ls'])).toEqual(['src/a.ts'])
    const out = 'VERIFY ROT (exit 1)\n/home/x/p/rechner.js:2:10: error: summe liefert falschen Wert\n'
    const b = buildReflectionPoint([r('Export fehlt', errorKey(out)), r('Operator vertauscht', errorKey(out))], out, ['rechner.js'], { language: 'javascript', projectType: 'node' })!
    expect(b.title).toBe('error: summe liefert falschen wert: Ursache war Operator vertauscht')
    expect(b.body).toContain('Nicht die Ursache war: Export fehlt')
    expect(b.body).not.toContain('/home/x')
    expect(b.tags).toEqual(expect.arrayContaining([REFLECTION_TAG, LEARN_TAG, 'javascript', FINGERPRINT_TAG_PREFIX + errorKey(out), ERROR_TAG_PREFIX + errorKey(out)]))
  })
})

describe('Gewinner-Gedanke (Agent)', () => {
  it('rot -> falsche Reflexion -> rot -> richtige Reflexion -> gruen: genau ein Punkt; zweiter Lauf bekommt Hinweis; keine Dublette', async () => {
    await writeFile(join(cwd, 'rechner.js'), BAD)
    const mem = fakeMemory()
    const ev = await start([verify, write(BAD + '\nmodule.exports = { summe }\n', WRONG), verify, write(GOOD, RIGHT), verify, { content: '## Fertig' }], mem)
    expect(mem.points).toHaveLength(1)
    const p = mem.points[0]
    expect(p.title).toContain('Ursache war Der Operator ist Minus statt Plus')
    expect(p.body).toContain('Gewinner-Hypothese: Der Operator ist Minus statt Plus')
    expect(p.body).toContain('Änderung: a - b durch a + b ersetzen')
    expect(p.body).toContain('Nicht die Ursache war: Der Export von summe fehlt')
    expect(p.body).toContain('Dateien: rechner.js')
    expect(p.tags).toEqual(expect.arrayContaining([REFLECTION_TAG, LEARN_TAG]))
    expect(memEvents(ev)).toHaveLength(1) // Event 'memory' (Galaxie)
    // kein zusaetzlicher learnFromFix-Aufruf (alle Anfragen mit Tool-Liste)
    expect(srv!.requests.every((r) => r.body.tools)).toBe(true)
    // FORGE.md bekommt die kurze Regel
    expect(existsSync(join(cwd, 'FORGE.md')) && readFileSync(join(cwd, 'FORGE.md'), 'utf8')).toContain('Ursache war Der Operator')
    await srv!.close()

    // zweiter Lauf, gleicher Fehler: Hinweis "pruefe zuerst ...; nicht ..."
    await writeFile(join(cwd, 'rechner.js'), BAD)
    const ev2 = await start([verify, write(GOOD, RIGHT), verify, { content: '## Fertig' }], mem)
    const hint = msgs(ev2).find((m) => m.role === 'user' && m.content.startsWith(HARNESS_KNOWN_FIX_PREFIX))
    expect(hint?.content).toContain('Prüfe zuerst: Der Operator ist Minus statt Plus')
    expect(hint?.content).toContain('Nicht die Ursache war damals: Der Export von summe fehlt')
    // keine Dublette: derselbe Punkt aktualisiert, falsche Faehrte bleibt erhalten
    expect(mem.points).toHaveLength(1)
    expect(mem.points[0].body).toContain('Nicht die Ursache war: Der Export von summe fehlt')
  })

  it('ohne Gruen kein Punkt; Schalter aus -> kein Reflexions-Punkt', async () => {
    await writeFile(join(cwd, 'rechner.js'), BAD)
    const mem = fakeMemory()
    await start([verify, write(BAD + '\n', WRONG), verify, { content: 'Ich gebe auf.' }, { content: 'Ich gebe auf.' }, { content: 'Ich gebe auf.' }], mem, { maxToolRounds: 6 })
    expect(mem.points).toHaveLength(0)
    await srv!.close()
    await writeFile(join(cwd, 'rechner.js'), BAD)
    const mem2 = fakeMemory()
    await start([verify, write(GOOD, RIGHT), verify, { content: 'KEINE' }, { content: '## Fertig' }], mem2, { reflectionLearn: false })
    expect(mem2.points.filter((p) => p.tags.includes(REFLECTION_TAG))).toHaveLength(0)
  })

  it('Einstellung Standard an', () => {
    expect(SettingsSchema.parse({}).agent.reflectionLearn).toBe(true)
  })
})
