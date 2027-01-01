// Welle 95 Teil B, Gegenprobe: Der Teil „[Harness] Projekt …“ (Ordner, Prüfbefehl, Regeln des Projekts) kommt auf jedem Weg beim Modell an -
// Abzweig, Zurückspulen, Ordnerwechsel, Plan-Modus, Etappen, Hintergrund-Aufgabe, „Prompt je Chat festhalten“ aus - und jeweils genau einmal.
// Alte Chats bekommen ihn auch auf diesen Wegen nicht. Ausschließlich erfundene Ordner und Regeln; kein Modell (Cache-Nachstellung kv-sim.ts).
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { PROJEKT_KOPF } from '../src/core/prompts/system'
import type { ChatMessage, PromptStart, RunEvent, RunOptions } from '../src/core/types'
import { measure, sourceFile, startKvSim, type KvSim, type SimReq, type SimTurn } from './kv-sim'

let sim: KvSim | null = null
const dirs: string[] = []
afterEach(async () => {
  await sim?.close()
  sim = null
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function ordner(regeln: string): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w95w-'))
  dirs.push(d)
  writeFileSync(join(d, 'liste.txt'), 'Brot\nMilch\n')
  writeFileSync(join(d, 'CLAUDE.md'), regeln)
  return d
}

interface Chat { agent: ForgeAgent; sessionId: string; cwd: string; history: ChatMessage[]; start?: PromptStart; sende: (text: string, turns?: SimTurn[], over?: Partial<RunOptions>) => Promise<RunEvent[]> }
let nr = 0
function chat(cwd: string, von?: Chat): Chat {
  const c: Chat = {
    agent: new ForgeAgent(), sessionId: `w95w-${++nr}`, cwd, history: von ? structuredClone(von.history) : [], ...(von?.start ? { start: von.start } : {}),
    sende: async (userInput, turns = [{ content: 'Gut.' }], over = {}) => {
      sim!.turns = [...turns]
      const events: RunEvent[] = []
      await c.agent.startRun({
        runId: `w95w-lauf-${++nr}`, sessionId: c.sessionId, cwd: c.cwd, mode: 'auto', messages: [...c.history], userInput, maxToolRounds: 8, commandTimeoutSec: 10, maxOutputLines: 60,
        criticReview: false, stages: true, autoLearn: false, verifyCommand: 'node -e "process.exit(0)"',
        ...(c.start ? { promptStart: c.start } : {}), onPromptStart: (s: PromptStart) => { c.start = s }, ...over,
        model: { baseUrl: sim!.url, apiKey: 'local', model: sim!.model, contextWindow: 98304, temperature: 0, maxTokens: 256, ...over.model }
      }, (e) => { events.push(e); if (e.type === 'message' && !over.cacheTag) c.history.push(e.message) })
      return events
    }
  }
  return c
}
const texte = (r: SimReq): string[] => r.body.messages.map((m) => String(m.content ?? ''))
const haupt = (): SimReq[] => sim!.reqs.filter((r) => r.kind === 'main')
const projektTeile = (r: SimReq): string[] => texte(r).filter((t) => t.includes(`${PROJEKT_KOPF}:\nOrdner: `))
const anfang = (r: SimReq): string => JSON.stringify([r.body.messages[0], r.body.tools])
const REGELN = '# Regeln\n- erfunden: Kommentare auf Deutsch\n'

describe('Welle 95 B: der Teil „Projekt“ kommt auf jedem Weg an', () => {
  it('Abzweig: Verlauf und Anfang sind kopiert - der Teil steht weiter genau einmal vorn, nichts wird neu eingelesen', async () => {
    sim = await startKvSim()
    const c = chat(ordner(REGELN))
    await c.sende('hi')
    await c.sende('Und jetzt?')
    const zweig = chat(c.cwd, c)
    await zweig.sende('Im Abzweig weiter')
    const r = haupt().at(-1)!
    expect(projektTeile(r)).toHaveLength(1)
    expect(texte(r)[1]).toBe(projektTeile(r)[0])
    expect(texte(r).at(-1)).toBe('Im Abzweig weiter')
    expect(anfang(r)).toBe(anfang(haupt()[0]!))
    expect(measure(sim.reqs).at(-1)!.reread).toBe(0)
  })

  it('Zurückspulen: vor die erste Nachricht -> die neue erste Nachricht bringt den Teil mit; hinter die erste -> er bleibt, wo er war', async () => {
    sim = await startKvSim()
    const cwd = ordner(REGELN)
    const c = chat(cwd)
    await c.sende('hi')
    await c.sende('Und jetzt?')
    // hinter den ersten Wortwechsel zurück
    c.history.splice(2)
    await c.sende('Anders weiter')
    let r = haupt().at(-1)!
    expect(texte(r).slice(1)).toEqual([projektTeile(r)[0], 'hi', 'Gut.', 'Anders weiter'])
    // ganz zurück: der Chat ist wieder leer
    c.history.splice(0)
    await c.sende('Noch einmal von vorn')
    r = haupt().at(-1)!
    expect(texte(r).slice(1)).toEqual([projektTeile(r)[0], 'Noch einmal von vorn'])
    expect(projektTeile(r)[0]).toContain(`Ordner: ${cwd}\n`)
    expect(c.history[0]!.vorab).toBe(projektTeile(r)[0])
  })

  it('Ordnerwechsel im Chat: der Teil kommt mit dem neuen Ordner und dessen Regeln direkt vor der nächsten Nachricht, danach nicht noch einmal', async () => {
    sim = await startKvSim()
    const a = ordner('# Regeln\n- erfunden: Ordner A\n')
    const b = ordner('# Regeln\n- erfunden: Ordner B\n')
    const c = chat(a)
    await c.sende('hi')
    c.cwd = b
    await c.sende('Jetzt im anderen Ordner')
    let r = haupt().at(-1)!
    expect(projektTeile(r)).toHaveLength(2)
    expect(texte(r).slice(-2)).toEqual([projektTeile(r)[1], 'Jetzt im anderen Ordner'])
    expect(projektTeile(r)[1]).toContain(`Ordner: ${b}\n`)
    expect(projektTeile(r)[1]).toContain('Projektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden: Ordner B')
    expect(texte(r).join('\n')).not.toContain('seit Beginn dieser Unterhaltung') // die Regeln stehen im Teil, nicht noch einmal als Neuigkeit
    await c.sende('Und weiter')
    r = haupt().at(-1)!
    expect(projektTeile(r)).toHaveLength(2)
    expect(texte(r).at(-1)).toBe('Und weiter')
  })

  it('Plan-Modus: der Teil steht vor der ersten Nachricht, der Modus wie bisher an ihr', async () => {
    sim = await startKvSim()
    const c = chat(ordner(REGELN))
    await c.sende('Wie würdest du die Liste sortieren?', [{ content: 'So.' }], { mode: 'plan' })
    const t = texte(haupt()[0]!)
    expect(t[1]).toBe(projektTeile(haupt()[0]!)[0])
    expect(t[1]).toContain('Projektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden: Kommentare auf Deutsch')
    expect(t[2]!.startsWith('Wie würdest du die Liste sortieren?\n\n[Harness] Modus: plan')).toBe(true)
  })

  it('Etappen: jede Anfrage jeder Etappe enthält den Teil genau einmal, der Anfang bleibt gleich', async () => {
    sim = await startKvSim()
    const cwd = ordner(REGELN)
    const c = chat(cwd)
    const schreibe = (inhalt: string): SimTurn => ({ calls: [{ name: 'write_file', arguments: { path: 'liste.txt', content: inhalt } }] })
    const liste: SimTurn = { calls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Butter eintragen', files: ['liste.txt'] }, { title: 'Käse eintragen', files: ['liste.txt'] }] } }] }
    const ev = await c.sende('Trag Butter und Käse ein.', [liste, schreibe('Brot\nMilch\nButter\n'), { content: 'Butter steht drin.' }, schreibe('Brot\nMilch\nButter\nKäse\n'), { content: 'Käse steht auch drin.' }])
    expect(ev.some((e) => e.type === 'tasks')).toBe(true)
    expect(haupt().length).toBeGreaterThanOrEqual(5)
    for (const r of haupt()) {
      expect(projektTeile(r)).toHaveLength(1)
      expect(texte(r)[1]).toBe(projektTeile(r)[0])
      expect(anfang(r)).toBe(anfang(haupt()[0]!))
    }
  })

  it('Zusammenfassen mitten im Lauf des ERSTEN Auftrags: der Teil steht danach wieder im Kontext, genau einmal', async () => {
    sim = await startKvSim({ nCtx: 20000 })
    const c = chat(ordner(REGELN))
    const lies = (n: number): SimTurn => ({ content: `Teil ${n}:\n${sourceFile(n, 40)}`, calls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }] })
    const ev = await c.sende('Lies die Liste mehrmals.', [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(lies), { content: 'Fertig gelesen.' }], { maxToolRounds: 14, stages: false, loopGuard: false, model: { contextWindow: 20000 } as RunOptions['model'], compressThresholdPct: 40 })
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(true)
    const letzte = haupt().at(-1)!
    expect(projektTeile(letzte)).toHaveLength(1)
    expect(projektTeile(letzte)[0]).toContain('Projektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden: Kommentare auf Deutsch')
  })

  it('Hintergrund-Aufgabe (eigener leerer Verlauf, Anfang des Chats): bekommt den Teil, und der Chat danach nicht noch einmal', async () => {
    sim = await startKvSim()
    const c = chat(ordner(REGELN))
    await c.sende('hi')
    await c.sende('Zähl die Zeilen der Liste.', [{ content: 'Zwei.' }], { cacheTag: 'bg:w95', messages: [] })
    const bg = haupt().at(-1)!
    expect(texte(bg).slice(1)).toEqual([projektTeile(bg)[0], 'Zähl die Zeilen der Liste.'])
    expect(anfang(bg)).toBe(anfang(haupt()[0]!))
    await c.sende('danke')
    expect(projektTeile(haupt().at(-1)!)).toHaveLength(1)
  })

  it('„Prompt je Chat festhalten“ aus: der Teil kommt trotzdem nur einmal je Chat', async () => {
    sim = await startKvSim()
    const c = chat(ordner(REGELN))
    await c.sende('hi', undefined, { freezePrompt: false })
    await c.sende('Und jetzt?', undefined, { freezePrompt: false })
    const r = haupt().at(-1)!
    expect(projektTeile(r)).toHaveLength(1)
    expect(texte(r).slice(1)).toEqual([projektTeile(r)[0], 'hi', 'Gut.', 'Und jetzt?'])
  })
})

describe('Welle 95 B: alte Chats bekommen den Teil auf keinem Weg', () => {
  /** Macht aus einem eben begonnenen Chat einen von vor Welle 95: Ordner und Regeln im Systemprompt, kein Schlüssel „anfang“, kein Teil im Verlauf. */
  function alt(c: Chat): string {
    const { anfang: _weg, ...state } = c.start!.state
    const ALT = `Du bist Forge, ein Coding-Agent im Projekt ${c.cwd} (Linux).\n- Prüfbefehl: node -e "process.exit(0)".\n\nProjektregeln aus CLAUDE.md (beachte sie):\n${REGELN.trim()}`
    c.start = { ...c.start!, system: ALT, state }
    c.history.splice(0, c.history.length, ...c.history.map((m) => { const { vorab: _v, promptState: _p, ...rest } = m; return rest as ChatMessage }))
    return ALT
  }

  it('Abzweig, Plan-Modus, Etappen und Zusammenfassen im alten Chat: Systemprompt Byte für Byte der alte, kein Teil „Projekt“, kein Hinweis', async () => {
    sim = await startKvSim({ nCtx: 20000 })
    const c = chat(ordner(REGELN))
    await c.sende('hi')
    const ALT = alt(c)
    sim.reqs.length = 0
    const zweig = chat(c.cwd, c)
    await zweig.sende('Im Abzweig weiter')
    await c.sende('Wie würdest du sortieren?', [{ content: 'So.' }], { mode: 'plan' })
    const schreibe = (inhalt: string): SimTurn => ({ calls: [{ name: 'write_file', arguments: { path: 'liste.txt', content: inhalt } }] })
    const liste: SimTurn = { calls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Butter eintragen', files: ['liste.txt'] }, { title: 'Käse eintragen', files: ['liste.txt'] }] } }] }
    await c.sende('Trag Butter und Käse ein.', [liste, schreibe('Brot\nMilch\nButter\n'), { content: 'Butter steht drin.' }, schreibe('Brot\nMilch\nButter\nKäse\n'), { content: 'Käse steht auch drin.' }])
    const klein = { model: { contextWindow: 20000 } as RunOptions['model'], compressThresholdPct: 90 }
    for (const n of [1, 2, 3]) await c.sende(`Erzähl etwas, Teil ${n}`, [{ content: `Erfundener Quelltext ${n}:\n${sourceFile(n, 60)}` }], klein)
    const ev = await c.sende('Was steht in der Liste?', [{ content: 'Brot und Milch.' }], { ...klein, compressThresholdPct: 30 })
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(true)
    expect(haupt().length).toBeGreaterThan(8)
    for (const r of haupt()) {
      expect(texte(r)[0]).toBe(ALT)
      expect(projektTeile(r)).toEqual([])
      expect(texte(r).join('\n')).not.toContain('[Harness] Neu')
    }
    expect(c.history.some((m) => m.vorab)).toBe(false)
  })
})
