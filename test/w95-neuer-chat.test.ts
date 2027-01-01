// Welle 95 Teil B: Ein neuer Chat beginnt schneller. Der Anfang (Systemprompt + Werkzeugliste) hängt nicht mehr vom Ordner ab; Ordner,
// Prüfbefehl und Regeln des Projekts stehen in der Nachricht „[Harness] Projekt …“ direkt vor der ersten Nachricht des Benutzers (im
// gespeicherten Verlauf ein Feld dieser Nachricht: ChatMessage.vorab). Gemessen wird in der Cache-Nachstellung
// (kv-sim.ts: ein Cache-Platz, Token = Zeichen / 4), für beide Lagen der Werkzeugliste: VOR dem Systemprompt (Qwen-Vorlagen) und DANACH
// (Strata, test/vorlagen/nemochonk.jinja). Ausschließlich erfundene Ordner und Regeln; kein Modell.
import { afterEach, describe, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { ANFANG_STAND } from '../src/core/prompts/prompt-start'
import { PROJEKT_KOPF } from '../src/core/prompts/system'
import { HARNESS_CONTEXT_PREFIX, type ChatMessage, type PromptStart, type RunEvent, type RunOptions } from '../src/core/types'
import { measure, sourceFile, startKvSim, type KvSim, type SimReq, type SimTurn } from './kv-sim'

const vorlage = (name: string): string => readFileSync(join(import.meta.dirname, 'vorlagen', `${name}.jinja`), 'utf8')
const LAGEN = [
  { name: 'Werkzeugliste vor dem Systemprompt (Qwen)', sim: {} },
  { name: 'Werkzeugliste nach dem Systemprompt (Strata)', sim: { model: 'nemochonk-nano-95b-a7b', vorlage: vorlage('nemochonk') } }
] as const

let sim: KvSim | null = null
const dirs: string[] = []
afterEach(async () => {
  await sim?.close()
  sim = null
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
/** Erfundener Projektordner, auf Wunsch mit CLAUDE.md und FORGE.md. */
function ordner(o: { regeln?: string; forge?: string } = {}): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w95-'))
  dirs.push(d)
  writeFileSync(join(d, 'liste.txt'), 'Brot\nMilch\n')
  if (o.regeln) writeFileSync(join(d, 'CLAUDE.md'), o.regeln)
  if (o.forge) writeFileSync(join(d, 'FORGE.md'), o.forge)
  return d
}

interface Chat { history: ChatMessage[]; start?: PromptStart; sende: (text: string, turns?: SimTurn[], over?: Partial<RunOptions>) => Promise<RunEvent[]> }
let nr = 0
function chat(cwd: string, basis: Partial<RunOptions> = {}): Chat {
  const agent = new ForgeAgent()
  const sessionId = `w95-${++nr}`
  const c: Chat = {
    history: [],
    sende: async (userInput, turns = [{ content: 'Hallo!' }], over = {}) => {
      sim!.turns = [...turns]
      const events: RunEvent[] = []
      await agent.startRun({
        runId: `w95-lauf-${++nr}`, sessionId, cwd, mode: 'auto', messages: over.freshContext ? [] : [...c.history], userInput, maxToolRounds: 6, commandTimeoutSec: 10, maxOutputLines: 60,
        criticReview: false, directives: true, stages: true, modelTitle: true, autoLearn: false, verifyCommand: 'node -e "process.exit(0)"',
        ...(c.start ? { promptStart: c.start } : {}), onPromptStart: (s: PromptStart) => { c.start = s }, ...basis, ...over,
        model: { baseUrl: sim!.url, apiKey: 'local', model: sim!.model, contextWindow: 98304, temperature: 0, maxTokens: 256, ...over.model }
      }, (e) => { events.push(e); if (e.type === 'message' && !over.freshContext) c.history.push(e.message) })
      return events
    }
  }
  return c
}
const texte = (r: SimReq): string[] => r.body.messages.map((m) => String(m.content ?? ''))
const haupt = (): SimReq[] => sim!.reqs.filter((r) => r.kind === 'main')
const projektTeile = (r: SimReq): string[] => texte(r).filter((t) => t.includes(`${PROJEKT_KOPF}:\nOrdner: `))
const anfang = (r: SimReq): string => JSON.stringify([r.body.messages[0], r.body.tools])

describe('Welle 95 B: Messung - zweiter neuer Chat in einem anderen Ordner', () => {
  // Vorher (Stand Welle 94, dieselbe Messung, in der Gegenprobe nachgemessen): Qwen 687 / 710 / 687 neu gelesene Token von rund 4.990,
  // Strata 5.245 / 5.268 / 5.245 von rund 5.265 - dort stand der Ordner vorn im Systemprompt und die ganze Werkzeugliste kam erst danach.
  for (const lage of LAGEN) {
    it(`${lage.name}: neu gelesen wird nur noch der Teil „Projekt“ und die erste Nachricht`, async () => {
      sim = await startKvSim({ ...lage.sim })
      const faelle: [string, () => string, Partial<RunOptions>, number][] = [
        ['zwei Ordner', () => ordner(), {}, 60],
        ['zwei Ordner mit Projektregeln', () => ordner({ regeln: `# Regeln ${nr}\n- erfunden: Tabs statt Leerzeichen\n` }), {}, 90],
        ['ohne Ordner (zwei Arbeitsordner)', () => ordner(), { ohneOrdner: true }, 60],
        // derselbe Ordner wie der Chat davor (das war bisher der günstige Fall): auch die Regeln des Projekts liegen schon auf dem Platz
        ['derselbe Ordner mit Projektregeln', () => gleich, {}, 12]
      ]
      const gleich = ordner({ regeln: `# Regeln\n${'- erfundene Regel: Kommentare auf Deutsch, Tabs statt Leerzeichen\n'.repeat(40)}` })
      for (const [name, neu, o, grenze] of faelle) {
        sim.reqs.length = 0
        await chat(neu(), o).sende('hi')
        await chat(neu(), o).sende('hi')
        const [erster, zweiter] = haupt()
        expect(anfang(zweiter!), name).toBe(anfang(erster!)) // Systemprompt und Werkzeugliste Byte für Byte gleich
        const rows = measure(sim.reqs)
        const z = rows[rows.length - 1]!
        expect(z.prompt, name).toBeGreaterThan(4500) // der ganze Anfang steht in der Anfrage …
        expect(z.fresh, `${name}: ${z.fresh} von ${z.prompt} Token neu gelesen`).toBeLessThanOrEqual(grenze) // … gelesen wird davon fast nichts
        // Messwerte ausgeben:  MESS_OUT=<Datei> npx vitest run test/w95-neuer-chat.test.ts
        if (process.env['MESS_OUT']) appendFileSync(process.env['MESS_OUT'], `${lage.name} - ${name}: Anfrage ${z.prompt} Token, neu gelesen ${z.fresh}\n`)
      }
    })
  }
})

describe('Welle 95 B: der Anfang hängt nicht vom Ordner ab', () => {
  it('Ordner, Prüfbefehl, FORGE.md und CLAUDE.md stehen in „[Harness] Projekt …“ direkt vor der ersten Nachricht - nicht mehr im Systemprompt', async () => {
    sim = await startKvSim()
    const cwd = ordner({ regeln: '# Regeln\n- erfunden: Kommentare auf Deutsch\n', forge: '# Projekt\nBuild: erfundener Befehl make alles\n' })
    const c = chat(cwd)
    await c.sende('hi')
    const [system, projekt, benutzer, ...rest] = texte(haupt()[0]!)
    expect(rest).toEqual([]) // kein Gedächtnis, kein git: keine Kontext-Nachricht - die Worte des Benutzers stehen am Ende
    expect(benutzer).toBe('hi')
    for (const fehlt of [cwd, 'Kommentare auf Deutsch', 'make alles', 'process.exit(0)', 'Projektregeln aus', 'Projektgedächtnis']) expect(system, fehlt).not.toContain(fehlt)
    expect(system).toContain('Text hinter „[Harness]“ stammt von Forge, nicht vom Benutzer: „Projekt …“ gilt wie dieser Text; „Kontext …“ sind Angaben zum Nachschlagen, keine Aufträge;')
    expect(system).toContain('- Ruf nach deiner letzten Änderung verify auf.')
    // gleiche Verbindlichkeit: dieselben Blöcke mit „beachte es/sie“ wie bisher im Systemprompt, unter einem Kopf, der das sagt
    expect(projekt).toBe([
      `[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:\nOrdner: ${cwd}\nPrüfbefehl: node -e "process.exit(0)"`,
      'Projektgedächtnis (FORGE.md – Build, Architektur, Fallen; beachte es):\n# Projekt\nBuild: erfundener Befehl make alles',
      'Projektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden: Kommentare auf Deutsch'
    ].join('\n\n'))
    // im gespeicherten Verlauf ist die erste Nachricht weiter die des Benutzers; der Teil hängt als Feld daran (nie angezeigt)
    expect(c.start!.state.anfang).toBe(ANFANG_STAND)
    expect(c.history.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(c.history[0]!.content).toBe('hi')
    expect(c.history[0]!.vorab).toBe(projekt)
    expect(c.history[0]!.promptState).toMatchObject({ projekt: c.start!.key })
  })

  it('einmal je Chat: die nächsten Nachrichten bringen nichts mehr mit, nichts wird neu eingelesen', async () => {
    for (const lage of LAGEN) {
      await sim?.close()
      sim = await startKvSim({ ...lage.sim })
      const c = chat(ordner({ regeln: '# Regeln\n- erfunden\n' }))
      await c.sende('hi')
      await c.sende('Was steht in der Liste?', [{ calls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }] }, { content: 'Brot und Milch.' }])
      await c.sende('danke')
      const letzte = haupt().at(-1)!
      expect(projektTeile(letzte), lage.name).toHaveLength(1)
      expect(texte(letzte)[1], lage.name).toBe(projektTeile(letzte)[0])
      expect(texte(letzte).at(-1), lage.name).toBe('danke')
      expect(measure(sim.reqs).map((r) => r.reread), lage.name).toEqual(sim.reqs.map(() => 0))
      for (const r of haupt()) expect(anfang(r), lage.name).toBe(anfang(haupt()[0]!))
    }
  })

  it('ändert sich CLAUDE.md oder der Prüfbefehl im Chat, kommt das wie bisher genau einmal als Neuigkeit', async () => {
    sim = await startKvSim()
    const cwd = ordner({ regeln: '# Regeln\n- erfunden 1\n' })
    const c = chat(cwd)
    await c.sende('hi')
    writeFileSync(join(cwd, 'CLAUDE.md'), '# Regeln\n- erfunden 2\n')
    await c.sende('Und jetzt?', undefined, { verifyCommand: 'npm test' })
    const zweite = texte(haupt().at(-1)!)
    expect(zweite.at(-2)).toBe('Und jetzt?\n\n[Harness] Neu: der Prüfbefehl ist jetzt: npm test.')
    expect(zweite.at(-1)).toBe(`${HARNESS_CONTEXT_PREFIX}:\nProjektregeln aus CLAUDE.md – seit Beginn dieser Unterhaltung geändert, die Fassung oben gilt nicht mehr. Jetzt gilt (beachte es):\n# Regeln\n- erfunden 2`)
    await c.sende('Und weiter?', undefined, { verifyCommand: 'npm test' })
    expect(texte(haupt().at(-1)!).at(-1)).toBe('Und weiter?')
    expect(projektTeile(haupt().at(-1)!)).toHaveLength(1)
  })

  it('Prüfer-Fix-Lauf (frischer Kontext) bekommt den Teil „Projekt“ mit dem Stand von jetzt; für den Chat zählt das nicht', async () => {
    sim = await startKvSim()
    const cwd = ordner({ regeln: '# Regeln\n- erfunden 1\n' })
    const c = chat(cwd)
    await c.sende('hi')
    writeFileSync(join(cwd, 'CLAUDE.md'), '# Regeln\n- erfunden 2\n')
    await c.sende('Der Blind-Tester hat Fehler gefunden. Behebe sie.', undefined, { freshContext: true })
    const fix = texte(haupt().at(-1)!)
    expect(fix).toHaveLength(3)
    expect(fix[1]!.startsWith(`${PROJEKT_KOPF}:\nOrdner: ${cwd}\n`)).toBe(true)
    expect(fix[1]).toContain('Projektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden 2')
    expect(fix[2]).toBe('Der Blind-Tester hat Fehler gefunden. Behebe sie.')
    expect(fix.join('\n')).not.toContain('seit Beginn dieser Unterhaltung') // nichts doppelt
    // der Chat selbst erfährt die Änderung danach trotzdem noch einmal
    await c.sende('Weiter')
    expect(texte(haupt().at(-1)!).at(-1)).toContain('Projektregeln aus CLAUDE.md – seit Beginn dieser Unterhaltung geändert')
  })

  it('nach dem Zusammenfassen steht der Teil „Projekt“ wieder im Kontext - genau einmal, mit den Regeln von jetzt', async () => {
    sim = await startKvSim({ nCtx: 20000 })
    const cwd = ordner({ regeln: '# Regeln\n- erfunden: Kommentare auf Deutsch\n' })
    const klein = { model: { contextWindow: 20000 } as RunOptions['model'], compressThresholdPct: 90 }
    const c = chat(cwd, { stages: false, modelTitle: false })
    const lang = (n: number): SimTurn => ({ content: `## Fertig\n- Erfundener Quelltext ${n}:\n${sourceFile(n, 60)}` })
    for (const n of [1, 2, 3, 4]) await c.sende(`Erzähl mir etwas über Listen, Teil ${n}`, [lang(n)], klein)
    const r = await c.sende('Was steht in der Liste?', [{ content: 'Brot und Milch.' }], { ...klein, compressThresholdPct: 30 })
    expect(r.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(true)
    const letzte = haupt().at(-1)!
    expect(texte(letzte)[1]).toContain('[Zusammenfassung des bisherigen Verlaufs]') // der Anfang des Verlaufs ist wirklich ersetzt …
    expect(texte(letzte).indexOf(projektTeile(letzte)[0]!)).toBeGreaterThan(1) // … und der Teil steht dahinter neu
    expect(projektTeile(letzte)).toHaveLength(1)
    expect(projektTeile(letzte)[0]).toContain(`Ordner: ${cwd}\nPrüfbefehl: node -e "process.exit(0)"\n\nProjektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden: Kommentare auf Deutsch`)
    expect(anfang(letzte)).toBe(anfang(haupt()[0]!))
    // der nächste Auftrag setzt auf dem gekürzten Stand auf: weiter genau ein Teil „Projekt“
    await c.sende('Und was fehlt?', [{ content: 'Nichts.' }], klein)
    expect(projektTeile(haupt().at(-1)!)).toHaveLength(1)
  })

  it('Stand fürs Modell ohne den Teil (Knopf „Zusammenfassen“): der nächste Auftrag liefert ihn wieder', async () => {
    sim = await startKvSim()
    const cwd = ordner({ regeln: '# Regeln\n- erfunden\n' })
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    let start: PromptStart | undefined
    const sende = async (userInput: string): Promise<void> => {
      sim!.turns = [{ content: 'Gut.' }]
      await agent.startRun({
        runId: `knopf-${++nr}`, sessionId: 'w95-knopf', cwd, mode: 'auto', messages: [...history], userInput, maxToolRounds: 4, commandTimeoutSec: 10, maxOutputLines: 60, criticReview: false, autoLearn: false,
        ...(start ? { promptStart: start } : {}), onPromptStart: (s: PromptStart) => { start = s },
        model: { baseUrl: sim!.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 256 }
      }, (e) => { if (e.type === 'message') history.push(e.message) })
    }
    await sende('hi')
    await sende('Und jetzt?')
    expect(projektTeile(haupt().at(-1)!)).toHaveLength(1)
    // wie main/kompression.ts: der gespeicherte Chat bleibt, das Modell bekommt nur noch die Zusammenfassung
    agent.setView('w95-knopf', history, [{ role: 'user', content: '[Zusammenfassung des bisherigen Verlaufs]\nZiel: erfunden.', createdAt: 1 }])
    await sende('Weiter bitte')
    const danach = haupt().at(-1)!
    expect(texte(danach)[1]).toContain('[Zusammenfassung des bisherigen Verlaufs]')
    expect(projektTeile(danach)).toHaveLength(1)
    expect(texte(danach).slice(-2)).toEqual([projektTeile(danach)[0], 'Weiter bitte']) // wieder direkt vor der Nachricht des Benutzers
    await sende('Und noch etwas')
    expect(projektTeile(haupt().at(-1)!)).toHaveLength(1)
  })
})

describe('Welle 95 B: Vorwärmen eines neuen Chats', () => {
  it('der leere Chat wärmt Systemprompt, Werkzeugliste und den Teil „Projekt“ vor - die erste Nachricht setzt genau dort fort', async () => {
    for (const lage of LAGEN) {
      await sim?.close()
      sim = await startKvSim({ ...lage.sim })
      const cwd = ordner({ regeln: `# Regeln\n${'- erfundene Regel: Kommentare auf Deutsch\n'.repeat(30)}` })
      const agent = new ForgeAgent()
      const o: RunOptions = {
        runId: `warm-${++nr}`, sessionId: `w95-warm-${nr}`, cwd, mode: 'auto', messages: [], userInput: '', maxToolRounds: 4, commandTimeoutSec: 10, maxOutputLines: 60, criticReview: false, autoLearn: false,
        model: { baseUrl: sim.url, apiKey: 'local', model: sim.model, contextWindow: 98304, temperature: 0, maxTokens: 256 }
      }
      expect((await agent.prewarm(o)).ok, lage.name).toBe(true)
      const warm = sim.reqs.at(-1)!
      expect(warm.kind, lage.name).toBe('vorwaermen')
      expect(texte(warm), lage.name).toHaveLength(3) // System, „[Harness] Projekt …“, Platzhalter
      expect(texte(warm)[1]!.startsWith(`${PROJEKT_KOPF}:\nOrdner: ${cwd}\n`), lage.name).toBe(true)
      sim.turns = [{ content: 'Hallo!' }]
      await agent.startRun({ ...o, userInput: 'hi' }, () => undefined)
      const erste = haupt().at(-1)!
      expect(texte(erste).slice(0, 2), lage.name).toEqual(texte(warm).slice(0, 2))
      expect(texte(erste)[2], lage.name).toBe('hi')
      const z = measure(sim.reqs).at(-1)!
      expect(z.fresh, `${lage.name}: ${z.fresh} von ${z.prompt}`).toBeLessThanOrEqual(12) // nur noch „hi“
    }
  })
})

describe('Welle 95 B: bestehende Chats bleiben unverändert', () => {
  it('Chat mit altem Anfang (Ordner und Regeln im Systemprompt): kein Teil „Projekt“, kein Hinweis, nichts wird neu eingelesen', async () => {
    for (const lage of LAGEN) {
      await sim?.close()
      sim = await startKvSim({ ...lage.sim })
      const cwd = ordner({ regeln: '# Regeln\n- erfunden\n' })
      const c = chat(cwd)
      await c.sende('hi')
      // Aus dem eben begonnenen Chat wird ein Chat von vor Welle 95: Ordner und Regeln im Systemprompt, Start-Stand ohne „anfang“,
      // Verlauf ohne den Teil „Projekt“ und ohne dessen Schlüssel.
      const { anfang: _weg, ...state } = c.start!.state
      const ALT = `Du bist Forge, ein Coding-Agent im Projekt ${cwd} (Linux).\n- Prüfbefehl: node -e "process.exit(0)".\n\nProjektregeln aus CLAUDE.md (beachte sie):\n# Regeln\n- erfunden`
      c.start = { ...c.start!, system: ALT, state }
      c.history.splice(0, c.history.length, ...c.history.map((m) => { const { vorab: _v, promptState: _p, ...rest } = m; return rest as ChatMessage }))
      sim.reqs.length = 0
      await c.sende('Was steht in der Liste?')
      await c.sende('danke')
      for (const r of haupt()) {
        expect(texte(r)[0], lage.name).toBe(ALT)
        expect(projektTeile(r), lage.name).toEqual([])
        expect(texte(r).join('\n'), lage.name).not.toContain('[Harness] Neu')
      }
      expect(texte(haupt().at(-1)!).slice(1), lage.name).toEqual(['hi', 'Hallo!', 'Was steht in der Liste?', 'Hallo!', 'danke'])
      // nach der ersten Anfrage (der Platz hielt noch den neuen Anfang) wird nichts mehr doppelt gelesen
      expect(measure(haupt()).slice(1).map((r) => r.reread), lage.name).toEqual([0])
    }
  })
})
