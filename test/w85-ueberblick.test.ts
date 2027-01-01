// Welle 85 Schritt 2: Überblick und Nachlesen statt Wortauswahl. Was Forge beilegt, hängt nicht von den Worten des Benutzers ab; der Überblick
// kommt genau einmal je Chat hinter der ersten Nachricht, und der Server liest dafür nichts neu ein (kv-sim.ts: ein Cache-Platz).
// Ausschließlich erfundene Einträge und Wegwerf-Ordner; kein Modell.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { MemoryStore } from '../src/core/memory/store'
import { UEBERBLICK_MAX_ZEICHEN, UEBERBLICK_ZEILE_MAX, gedaechtnisBlock, immerNeuigkeiten, kennungen, leseGedaechtnis } from '../src/core/memory/uebersicht'
import { rememberTool } from '../src/core/tools/remember'
import { searchDocsTool } from '../src/core/tools/search_docs'
import { toOpenAiTools } from '../src/core/tools/registry'
import { HARNESS_CONTEXT_PREFIX, type Arbeitsstand, type ChatMessage, type MemoryPoint, type PromptStart, type RunEvent, type RunOptions, type ToolContext } from '../src/core/types'
import { measure, sourceFile, startKvSim, type KvSim, type SimTurn } from './kv-sim'

const TAG = Date.UTC(2026, 11, 1, 12)
const tag = (n: number): number => TAG + n * 86_400_000
const P = (id: string, title: string, mehr: Partial<MemoryPoint> = {}): MemoryPoint => ({ id, title, body: '', tags: [], links: [], project: null, createdAt: tag(0), updatedAt: tag(0), uses: 0, ...mehr })
const stand = (text: string, dateien: string[], mehr: Partial<Arbeitsstand> = {}): Arbeitsstand => ({ auto: true, dateien, ergebnisse: [{ am: tag(27), text, n: dateien.length }], ...mehr })
const REZEPTE = '/erfunden/rezepte'

/** Erfundenes Gedächtnis wie im Plan: zwei Arbeiten und eine Notiz im Projekt, ein Eintrag des Benutzers, dazu Fremdes. */
const BEISPIEL: MemoryPoint[] = [
  P('aa110001', 'Schreibe Kommentare auf Deutsch.', { art: 'benutzer' }),
  P('7c2a0001', 'Rezept-App: Suche bauen', { art: 'stand', project: REZEPTE, sessionId: 'chat-suche', updatedAt: tag(27), stand: stand('Suche nach Namen geht, Filter nach Zutaten fehlt noch.', ['src/suche.tsx', 'src/liste.tsx', 'src/stil.css', 'a', 'b', 'c', 'd'], { start: 'npm run dev', pruefung: { befehl: 'npm test', gruen: true } }) }),
  P('19e40001', 'Rezept-App: Druckansicht', { art: 'stand', project: REZEPTE, sessionId: 'chat-druck', updatedAt: tag(2), stand: { auto: true, dateien: ['src/druck.tsx', 'src/druck.css'], ergebnisse: [{ am: tag(2), text: 'Druckansicht für ein Rezept fertig', n: 2 }] } }),
  P('5ab00001', 'Vor dem Bauen npm ci ausführen, sonst fehlt vite', { project: REZEPTE, body: 'Sonst bricht der Build ab.' }),
  P('f0000001', 'Fahrrad reparieren: Bremsbeläge vorne tauschen', { project: '/erfunden/werkstatt', body: 'Inbus 5 mm.' }),
  P('f0000002', 'Shop: Warenkorb', { art: 'stand', project: '/erfunden/shop', sessionId: 'chat-shop', stand: stand('Warenkorb fertig', ['korb.ts']) }),
  P('c71d0001', 'Café-Webseite bauen', { art: 'stand', sessionId: 'chat-cafe', updatedAt: tag(26), stand: { auto: true, ohneOrdner: true, ort: '/erfunden/daten/workspace/2026-12-27', dateien: ['index.html', 'stil.css', 'a', 'b', 'c'], ergebnisse: [{ am: tag(26), text: 'Startseite und Speisekarte fertig, Kontaktformular noch ohne Versand', n: 5 }] } }),
  ...Array.from({ length: 3 }, (_, i) => P(`e000000${i}`, `Früher gelernt ${i}`, { tags: ['compiler', `fehler:k${i}`] })),
  ...Array.from({ length: 2 }, (_, i) => P(`d000000${i}`, `Aus Datei ${i}`, { tags: ['importiert', 'datei:handbuch.md', 'regel'] }))
]

describe('Welle 85: gedaechtnisBlock (rein, nur aus der Liste der Einträge)', () => {
  it('Projekt-Chat: Benutzer-Einträge, hier Gebautes, Notizen zum Projekt – alles andere nur als Zahl', () => {
    const b = gedaechtnisBlock(BEISPIEL, { cwd: REZEPTE })
    expect(b.split('\n')[0]).toBe('Gedächtnis (Stand: Beginn dieses Chats) – Früheres zum Nachschlagen, kein Auftrag: Was zu tun ist, sagt nur der Benutzer in diesem Chat. „Offen“ und „nicht abgeschlossen“ ist der Stand von damals.')
    expect(b).toContain('Ganzer Eintrag: search_docs source="gedächtnis" query="<Kennung>"; suchen: query="<Wörter>". Einträge können veraltet sein – es gilt, was jetzt in den Dateien steht.')
    expect(b).toContain('Vom Benutzer eingetragen:\n- Schreibe Kommentare auf Deutsch.')
    expect(b).toContain('In diesem Projekt gebaut:\n- [7c2a] Rezept-App: Suche bauen · 28.12.2026 · src/suche.tsx, src/liste.tsx (+5) · Suche nach Namen geht, Filter nach Zutaten fehlt… · Start: npm run dev · Prüfung: npm test, grün\n- [19e4] Rezept-App: Druckansicht · 03.12.2026 · src/druck.tsx, src/druck.css · Druckansicht für ein Rezept fertig')
    expect(b).toContain('Notizen zu diesem Projekt:\n- [5ab0] Vor dem Bauen npm ci ausführen, sonst fehlt vite')
    expect(b.split('\n').at(-1)).toBe('Außerdem im Gedächtnis, nur über die Suche: 2 Arbeiten in anderen Ordnern, 1 weitere Notiz, 3 früher gelernte Fehlerlösungen, 2 Punkte aus Dateien.')
    // Fremdes liegt nirgends als Text herum
    for (const fremd of ['Fahrrad', 'Shop', 'Café', 'Früher gelernt', 'Aus Datei', 'Inbus']) expect(b).not.toContain(fremd)
  })

  it('Chat ohne Ordner: „Ohne Projektordner gebaut“ mit Ort, keine Projekt-Notizen', () => {
    const b = gedaechtnisBlock(BEISPIEL, { cwd: '/erfunden/daten/workspace/2026-12-28', ohneOrdner: true })
    expect(b).toContain('Ohne Projektordner gebaut:\n- [c71d] Café-Webseite bauen · 27.12.2026 · /erfunden/daten/workspace/2026-12-27 · index.html, stil.css (+3) · Startseite und Speisekarte fertig, Kontaktformular noch ohne Versand')
    expect(b).not.toContain('Notizen zu diesem Projekt')
    expect(b).not.toContain('Rezept-App')
    expect(b).toContain('3 Arbeiten in anderen Ordnern, 2 weitere Notizen')
  })

  it('nur Zählbares: eine einzige Zeile; leeres Gedächtnis: nichts', () => {
    const nur = BEISPIEL.filter((p) => p.tags.includes('compiler') || p.id === 'f0000001')
    expect(gedaechtnisBlock(nur, { cwd: REZEPTE })).toBe('Gedächtnis (Stand: Beginn dieses Chats): 1 Notiz und 3 früher gelernte Fehlerlösungen, nur über die Suche: search_docs source="gedächtnis" query="<Wörter>".')
    expect(gedaechtnisBlock([], { cwd: REZEPTE })).toBe('')
  })

  it('der Eintrag des eigenen Chats und seines Ursprungs steht nie im eigenen Überblick', () => {
    expect(gedaechtnisBlock(BEISPIEL, { cwd: REZEPTE, eigenerChat: ['chat-suche'] })).not.toContain('Suche bauen')
    expect(gedaechtnisBlock(BEISPIEL, { cwd: REZEPTE, eigenerChat: ['abzweig', 'chat-druck'] })).not.toContain('Druckansicht')
  })

  it('alte Einträge: „vom Benutzer“ nur ohne Projekt und ohne Chat; Benutzer-Einträge eines anderen Ordners gelten hier nicht', () => {
    const alt = [
      P('01000001', 'Alte Regel der Gedächtnis-Seite', { tags: ['regel'] }),
      P('01000002', 'Vom Modell gemerkt, mit Zeichen regel', { tags: ['regel'], project: REZEPTE }),
      P('01000003', 'Aus einem Chat gelernt', { tags: ['regel'], sessionId: 'x' }),
      P('01000004', 'Nur im Shop gültig', { art: 'benutzer', project: '/erfunden/shop' }),
      P('01000005', 'Nur hier gültig', { art: 'benutzer', project: REZEPTE })
    ]
    const b = gedaechtnisBlock(alt, { cwd: REZEPTE })
    expect(b).toContain('Vom Benutzer eingetragen:\n- Alte Regel der Gedächtnis-Seite\n- Nur hier gültig')
    expect(b).toContain('Notizen zu diesem Projekt:\n- [0100] Vom Modell gemerkt, mit Zeichen regel'.replace('[0100]', `[${kennungen(alt).get('01000002')}]`))
    expect(b).not.toContain('Nur im Shop gültig')
    expect(b).not.toContain('Aus einem Chat gelernt')
  })

  it('Grenzen: Zeile höchstens 180 Zeichen, Block höchstens 3.500 (kleines Fenster: die Hälfte), gekürzt wird zuerst bei den Notizen', () => {
    const viele = [
      ...Array.from({ length: 12 }, (_, i) => P(`a${String(i).padStart(7, '0')}`, `Arbeit ${i} ${'mit sehr langem Namen '.repeat(4)}`, { art: 'stand', project: REZEPTE, sessionId: `c${i}`, updatedAt: tag(i), stand: stand('Ergebnis '.repeat(60), ['src/eine/sehr/lange/datei.tsx', 'src/noch/eine/datei.tsx', 'x'], { start: 'npm run dev' }) })),
      ...Array.from({ length: 9 }, (_, i) => P(`b${String(i).padStart(7, '0')}`, `Notiz ${i} ${'mit langem Text '.repeat(20)}`, { project: REZEPTE, updatedAt: tag(i) })),
      ...Array.from({ length: 6 }, (_, i) => P(`c${String(i).padStart(7, '0')}`, `Wunsch ${i}: ${'x'.repeat(300)}`, { art: 'benutzer', createdAt: tag(i) }))
    ]
    const gross = gedaechtnisBlock(viele, { cwd: REZEPTE })
    expect(gross.length).toBeLessThanOrEqual(UEBERBLICK_MAX_ZEICHEN)
    for (const z of gross.split('\n').filter((l) => l.startsWith('- ['))) expect(z.length).toBeLessThanOrEqual(UEBERBLICK_ZEILE_MAX)
    expect(gross.match(/^- \[a/gm)!.length).toBe(8) // höchstens 8 Arbeiten, neueste zuerst
    expect(gross.indexOf('Arbeit 11')).toBeLessThan(gross.indexOf('Arbeit 10'))
    expect(gross).toContain('· Start: npm run dev') // gekürzt wird am Ergebnis-Satz, nicht am Start-Befehl
    expect(gross).toContain('4 ältere Arbeiten in diesem Projekt')
    // Benutzer-Einträge: ganz, zusammen höchstens 1.500 Zeichen - der Rest ist eine Zahl
    expect(gross.match(/^- Wunsch/gm)!.length).toBe(4)
    const klein = gedaechtnisBlock(viele, { cwd: REZEPTE, klein: true })
    expect(klein.length).toBeLessThanOrEqual(UEBERBLICK_MAX_ZEICHEN / 2)
    expect(klein).not.toContain('Notizen zu diesem Projekt') // Notizen zuerst weg
    expect(kennungen([P('abcd0001', 'a'), P('abcd0002', 'b'), P('ffff0000', 'c')])).toEqual(new Map([['abcd0001', 'abcd0001'], ['abcd0002', 'abcd0002'], ['ffff0000', 'ffff']]))
  })

  it('immerNeuigkeiten: nur was der Benutzer geändert hat', () => {
    expect(immerNeuigkeiten('A\nB', 'A\nB')).toEqual([])
    expect(immerNeuigkeiten('A\nB', 'A\nC')).toEqual(['vom Benutzer ins Gedächtnis eingetragen: „C“', 'gilt nicht mehr: „B“'])
  })
})

describe('Welle 85: Nachlesen (leseGedaechtnis)', () => {
  it('Kennung → ganzer Eintrag mit Ort, Stand, Dateien, Start und Prüfung', () => {
    const r = leseGedaechtnis(BEISPIEL, '7c2a', () => true)
    expect(r.gelesen).toEqual(['7c2a0001'])
    expect(r.output).toBe([
      '[7c2a] Rezept-App: Suche bauen',
      `Ort: ${REZEPTE} (Ordner vorhanden) · zuletzt 28.12.2026`,
      'Stand: Suche nach Namen geht, Filter nach Zutaten fehlt noch. (7 Dateien)',
      'Dateien: src/suche.tsx, src/liste.tsx, src/stil.css, a, b, c, d',
      'Start: npm run dev · Prüfung: npm test, grün'
    ].join('\n'))
    expect(leseGedaechtnis(BEISPIEL, '[7c2a]', () => false).output).toContain('(Ordner nicht mehr da)')
  })

  it('späteres kleines Ergebnis, Offenes, Behobenes, nicht abgeschlossen und die freie Notiz stehen dabei', () => {
    const p = P('9a9a0001', 'Rezept-App: Suche bauen', { art: 'stand', project: REZEPTE, body: 'Meine Notiz', updatedAt: tag(28), stand: { auto: false, dateien: ['src/suche.tsx'], ergebnisse: [{ am: tag(27), text: 'Suche geht.', n: 7 }, { am: tag(28), text: 'Knopf „Suchen“ ist jetzt rot.', n: 1 }], ende: 'Prüfung rot', offen: ['Filter nach Zutaten', 'Login'], behoben: [{ key: 'k', meldung: 'TypeError: rezepte is undefined', dateien: ['src/liste.tsx'], am: tag(27) }] } })
    const t = leseGedaechtnis([p], '9a9a').output
    expect(t).toContain('Stand: Suche geht. (7 Dateien)\nDanach: 29.12.2026 Knopf „Suchen“ ist jetzt rot. (1 Datei)\nDamals nicht abgeschlossen (Prüfung rot)')
    expect(t).toContain('Damals offen: Filter nach Zutaten; Login\nBehoben: „TypeError: rezepte is undefined“ → src/liste.tsx\nNotiz: Meine Notiz')
  })

  it('Wörter: alle müssen vorkommen (Titel, Text, Pfade); ein Treffer kommt gleich ganz, mehrere als Zeilen', () => {
    const viele = leseGedaechtnis(BEISPIEL, 'rezept-app')
    expect(viele.gelesen).toEqual([])
    expect(viele.output).toContain('2 Einträge mit „rezept-app“')
    expect(viele.output.indexOf('[7c2a]')).toBeLessThan(viele.output.indexOf('[19e4]')) // neueste zuerst
    const einer = leseGedaechtnis(BEISPIEL, 'Fahrrad Bremsbeläge')
    expect(einer.gelesen).toEqual(['f0000001'])
    expect(einer.output).toContain('Inbus 5 mm.')
    expect(leseGedaechtnis(BEISPIEL, 'druck.css').gelesen).toEqual(['19e40001'])
  })

  it('„*“ → alle Zeilen; kein Treffer → die neuesten Titel; leere Anfrage → Hinweis', () => {
    const alle = leseGedaechtnis(BEISPIEL, '*')
    expect(alle.output.split('\n')).toHaveLength(BEISPIEL.length + 1)
    expect(alle.gelesen).toEqual([])
    const nichts = leseGedaechtnis(BEISPIEL, 'Zeppelin')
    expect(nichts.ok).toBe(true) // Welle 91: eine Auskunft, kein Fehler
    expect(nichts.output.startsWith('Kein Eintrag mit „Zeppelin“. Vorhanden:\n- [7c2a] Rezept-App: Suche bauen')).toBe(true)
    expect(nichts.output.split('\n')).toHaveLength(11)
    expect(leseGedaechtnis(BEISPIEL, ' ').ok).toBe(false)
    expect(leseGedaechtnis([], 'x').output).toBe('Das Gedächtnis ist leer.')
  })

  it('fünf Kennungen in einem Aufruf: höchstens drei ganze Einträge, der Rest als Zeilen', () => {
    const r = leseGedaechtnis(BEISPIEL, '7c2a 19e4 5ab0 c71d aa11')
    expect(r.gelesen).toEqual(['7c2a0001', '19e40001', '5ab00001'])
    expect(r.output).toContain('Weitere Einträge (einzeln mit ihrer Kennung lesen):\n- [c71d] Café-Webseite bauen')
    expect(r.output).toContain('- [aa11] Schreibe Kommentare auf Deutsch.')
    expect(r.output).not.toContain('Startseite und Speisekarte fertig')
  })
})

// ---- Werkzeuge und Agent ---------------------------------------------------------------------------------------------------------------
let cwd = ''
let daten = ''
let sim: KvSim | null = null
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-w85-ue-'))
  daten = mkdtempSync(join(tmpdir(), 'forge-w85-ue-daten-'))
  writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\n')
})
afterEach(async () => {
  await sim?.close()
  sim = null
  rmSync(cwd, { recursive: true, force: true })
  rmSync(daten, { recursive: true, force: true })
})

/** Erfundenes Gedächtnis auf der Platte: 30 Einträge, darunter die Fahrrad-Notiz und Arbeiten in diesem Ordner. */
function speicher(): MemoryStore {
  const m = new MemoryStore(() => join(daten, 'memory'))
  m.remember({ title: 'Fahrrad reparieren: Bremsbeläge vorne tauschen', body: 'Beläge vorne waren abgefahren; Inbus 5 mm.', project: '/erfunden/werkstatt' })
  m.remember({ title: 'Schreibe Kommentare auf Deutsch', body: '', tags: ['regel'], art: 'benutzer' })
  m.remember({ title: 'Fahrrad-Liste liegt in liste.txt', body: 'Einkaufsliste für die Werkstatt.', project: cwd })
  m.schreibeStand({ title: 'Einkaufsliste bauen', project: cwd, sessionId: 'frueher', stand: stand('Liste mit Brot und Milch angelegt', ['liste.txt']) })
  for (let i = 0; i < 26; i++) m.remember({ title: `Erfundene Notiz ${i} zum Garten`, body: `Beet ${i} wird im Frühjahr neu bepflanzt.`, tags: i % 2 ? ['compiler', `fehler:k${i}`] : [], project: null })
  return m
}

interface Lauf { events: RunEvent[]; history: ChatMessage[] }
interface Chat { agent: ForgeAgent; history: ChatMessage[]; start?: PromptStart; sende: (userInput: string, turns?: SimTurn[], over?: Partial<RunOptions>) => Promise<Lauf>; opts: (userInput: string, over?: Partial<RunOptions>) => RunOptions }
let lauf = 0
/** Antwort, nach der Forge nichts mehr anstößt (die Anstöße selbst sind Sache von Schritt 5). */
const FERTIG: SimTurn = { content: '## Fertig\n- ok' }
function chat(memory: RunOptions['memory'], basis: Partial<RunOptions> = {}): Chat {
  const c: Chat = {
    agent: new ForgeAgent(), history: [],
    opts: (userInput, over = {}) => ({
      runId: `ue-${++lauf}`, sessionId: 'chat-1', cwd, mode: 'auto', messages: [...c.history], userInput, maxToolRounds: 12, commandTimeoutSec: 20, maxOutputLines: 200,
      memory, autoLearn: false, criticReview: false, effortHints: false, directives: false, stages: false, verifyCommand: 'node -e "process.exit(0)"',
      ...(c.start ? { promptStart: c.start } : {}), onPromptStart: (s: PromptStart) => { c.start = s }, ...basis, ...over,
      model: { baseUrl: sim!.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over.model }
    }),
    sende: async (userInput, turns = [FERTIG], over = {}) => {
      sim!.turns = [...turns]
      const events: RunEvent[] = []
      await c.agent.startRun(c.opts(userInput, over), (e) => { events.push(e); if (e.type === 'message') c.history.push(e.message) })
      return { events, history: c.history }
    }
  }
  return c
}
const texte = (r: { body: { messages: { role: string; content?: unknown }[] } }): string[] => r.body.messages.map((m) => String(m.content ?? ''))
const kontext = (r: Parameters<typeof texte>[0]): string[] => texte(r).filter((t) => t.startsWith(HARNESS_CONTEXT_PREFIX))
const UEBERBLICK = 'Gedächtnis (Stand: Beginn dieses Chats)'
const toolCtx = (memory: MemoryStore): ToolContext => ({ cwd, commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, memory } as ToolContext)

describe('Welle 85: Werkzeuge', () => {
  it('search_docs source="gedächtnis": Lesen schreibt index.json nicht; nur ganz Gelesenes zählt als „Erinnert“', async () => {
    const m = speicher()
    const index = join(daten, 'memory', 'index.json')
    const vorher = readFileSync(index, 'utf8')
    let gemeldet = 0
    m.onChange = () => { gemeldet++ }
    const suche = await searchDocsTool.run({ query: 'Garten', source: 'gedächtnis' }, toolCtx(m))
    expect(suche.ok).toBe(true)
    expect(suche.memoryRead).toBeUndefined()
    const eintrag = await searchDocsTool.run({ query: 'Fahrrad Bremsbeläge', source: 'Gedaechtnis' }, toolCtx(m))
    expect(eintrag.output).toContain('Inbus 5 mm.')
    expect(eintrag.output).toContain('(Ordner nicht mehr da)') // erst das Lesen prüft den Ordner
    expect(eintrag.memoryRead?.map((p) => p.title)).toEqual(['Fahrrad reparieren: Bremsbeläge vorne tauschen'])
    expect((await searchDocsTool.run({ query: '*', source: 'memory' }, toolCtx(m))).output.startsWith('30 Einträge')).toBe(true)
    expect(readFileSync(index, 'utf8')).toBe(vorher)
    expect(gemeldet).toBe(0)
    // die Beschreibung nennt den neuen Weg, die Parameter sind unverändert
    expect(searchDocsTool.description).toContain('source="gedächtnis": Gebautes und Gemerktes aus früheren Chats, query = Kennung aus dem Überblick oder Suchwörter.')
    expect(Object.keys((searchDocsTool.parameters as { properties: object }).properties)).toEqual(['query', 'max_results', 'source'])
  })

  it('remember: Notiz zu diesem Projekt; mit immer=true ein Eintrag des Benutzers für jeden Chat; neue Grenzen', async () => {
    const m = new MemoryStore(() => join(daten, 'memory'))
    const notiz = await rememberTool.run({ title: 'Build braucht npm ci', body: 'Vor npm run build einmal npm ci.', tags: ['alt'] }, toolCtx(m))
    expect(notiz.output).toBe(`Gemerkt: Build braucht npm ci (${notiz.memory!.id})`)
    expect(notiz.memory).toMatchObject({ project: cwd, tags: ['alt'] })
    expect('art' in notiz.memory!).toBe(false)
    const wunsch = await rememberTool.run({ title: 'Preise immer mit Komma schreiben', body: 'Zum Beispiel 3,50 €.', immer: true }, toolCtx(m))
    expect(wunsch.output).toBe(`Gemerkt: Preise immer mit Komma schreiben – steht ab jetzt in jedem neuen Chat (${wunsch.memory!.id})`)
    expect(wunsch.memory).toMatchObject({ art: 'benutzer', project: null })
    expect(gedaechtnisBlock(m.list(), { cwd: '/erfunden/anderswo' })).toContain('- Preise immer mit Komma schreiben – Zum Beispiel 3,50 €.')
    expect((await rememberTool.run({ title: 'lang', body: 'x'.repeat(1400) }, toolCtx(m))).ok).toBe(true)
    expect((await rememberTool.run({ title: 'zu lang', body: 'x'.repeat(1501) }, toolCtx(m))).ok).toBe(false)
    expect(Object.keys((rememberTool.parameters as { properties: object }).properties)).toEqual(['title', 'body', 'immer'])
  })
})

describe('Welle 85: der Überblick im Lauf (kv-sim, ein Cache-Platz)', () => {
  it('Kernbeweis: „kaputtes Fahrrad reparieren“ und „neues Fahrrad kaufen“ bekommen Byte für Byte dieselbe Beilage', async () => {
    sim = await startKvSim()
    const m = speicher()
    const beilage: string[] = []
    for (const satz of ['Mein kaputtes Fahrrad reparieren: wie stelle ich die Bremse ein?', 'Ich will ein neues Fahrrad kaufen, was taugt unter 800 Euro?', 'Schreib mir ein Gedicht über den Garten']) {
      sim.reqs.length = 0
      await chat(m).sende(satz)
      const t = texte(sim.reqs[0]!)
      // Welle 95: davor steht einmal je Chat die Nachricht „[Harness] Projekt …“ (Ordner, Prüfbefehl) - für jeden Satz dieselbe
      expect(t[1]!.startsWith(`[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:\nOrdner: ${cwd}\n`)).toBe(true)
      expect(t[2]).toBe(satz) // die Worte des Benutzers kommen unverändert an
      beilage.push(JSON.stringify([t[1], ...t.slice(3)]))
      expect(kontext(sim.reqs[0]!)).toHaveLength(1)
    }
    expect(beilage[1]).toBe(beilage[0])
    expect(beilage[2]).toBe(beilage[0])
    expect(beilage[0]).toContain(UEBERBLICK)
    expect(beilage[0]).toContain('In diesem Projekt gebaut:')
    // die Reparatur-Notiz aus dem fremden Ordner und die Garten-Notizen stehen nirgends als Text
    expect(beilage[0]).not.toContain('Bremsbeläge')
    expect(beilage[0]).not.toContain('Beet')
  })

  it('genau einmal je Chat, nichts wird neu eingelesen; ab der zweiten Nachricht kommt nur der Satz des Benutzers', async () => {
    sim = await startKvSim()
    const c = chat(speicher())
    await c.sende('Was steht in der Liste?', [{ calls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }] }, { content: '## Fertig\n- Brot und Milch.' }])
    await c.sende('Und was fehlt noch?')
    await c.sende('Und wie viele Zeilen sind es?')
    await c.sende('Schreib nichts dazu, das passt so')
    const letzte = sim.reqs.at(-1)!
    expect(texte(letzte).filter((t) => t.includes(UEBERBLICK))).toHaveLength(1)
    expect(kontext(letzte)).toHaveLength(1)
    expect(texte(letzte)[3]!.startsWith(`${HARNESS_CONTEXT_PREFIX}:\n${UEBERBLICK}`)).toBe(true) // hinter der ersten Nachricht (Welle 95: vor ihr „[Harness] Projekt …“)
    expect(texte(letzte).at(-1)).toBe('Schreib nichts dazu, das passt so')
    expect(texte(letzte)).toContain('Und was fehlt noch?')
    const rows = measure(sim.reqs)
    expect(rows.map((r) => r.reread)).toEqual(rows.map(() => 0))
    // gemerkt ist der Schlüssel an der ersten Nachricht (geht nie ans Modell)
    expect(c.history[0]!.promptState).toMatchObject({ beginn: '1', immer: 'Schreibe Kommentare auf Deutsch' })
    expect(c.history.slice(1).some((x) => x.promptState && ('beginn' in x.promptState || 'immer' in x.promptState))).toBe(false)
  })

  it('leeres Gedächtnis: keine Kontext-Nachricht (Welle 95: nur „[Harness] Projekt …“ vor der ersten Nachricht), und später Gemerktes taucht in diesem Chat nicht nachträglich als Überblick auf', async () => {
    sim = await startKvSim()
    const m = new MemoryStore(() => join(daten, 'memory'))
    const c = chat(m)
    await c.sende('Was steht in der Liste?')
    expect(sim.reqs[0]!.body.messages).toHaveLength(3)
    expect(kontext(sim.reqs[0]!)).toEqual([])
    expect(texte(sim.reqs[0]!).at(-1)).toBe('Was steht in der Liste?')
    m.remember({ title: 'Notiz des Modells', body: 'x', project: cwd })
    await c.sende('Und jetzt?')
    expect(texte(sim.reqs.at(-1)!).slice(1).some((t) => t.includes('Gedächtnis'))).toBe(false)
  })

  it('alter Chat nach dem Update: der Anfang bleibt Byte für Byte, der Überblick kommt einmal an der nächsten Nachricht, remember wird nicht angekündigt', async () => {
    sim = await startKvSim()
    const m = speicher()
    const c = chat(undefined) // „alte Version“: kennt kein Gedächtnis im Lauf …
    await c.sende('Was steht in der Liste?', [{ calls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }] }, { content: '## Fertig\n- Brot und Milch.' }])
    // … und hatte einen anderen Systemprompt und die alte Werkzeugliste (remember mit den früheren Parametern)
    const alteWerkzeuge = toOpenAiTools([{ ...rememberTool, description: 'ALT', parameters: { type: 'object', properties: { title: { type: 'string', description: 'Regel in einem Satz' }, body: { type: 'string', description: 'alt' }, tags: { type: 'array', items: { type: 'string' }, description: 'Schlagworte' } }, required: ['title', 'body'] } }, searchDocsTool])
    c.start = { ...c.start!, system: `ALTER SYSTEMPROMPT einer früheren Forge-Version.\n${c.start!.system}`, tools: alteWerkzeuge }
    for (const x of c.history) if (x.promptState) { for (const k of ['beginn', 'immer', 'karte', 'mcp']) delete x.promptState[k] }
    sim.reqs.length = 0
    const alt = chat(m)
    Object.assign(alt, { history: c.history, start: c.start })
    alt.opts = ((o) => (u: string, over?: Partial<RunOptions>) => ({ ...o(u, over), messages: [...c.history], promptStart: c.start! }))(alt.opts)
    const sende = async (u: string): Promise<void> => { sim!.turns = [FERTIG]; await alt.agent.startRun(alt.opts(u), (e) => { if (e.type === 'message') c.history.push(e.message) }) }
    await sende('Schreib Butter dazu') // erste Nachricht mit der alten Fassung im Verlauf (füllt den Platz)
    const vorher = sim.reqs.at(-1)!
    expect(vorher.prompt).toContain('ALTER SYSTEMPROMPT')
    expect(JSON.stringify(vorher.body.tools)).toBe(JSON.stringify(alteWerkzeuge))
    await sende('Und Käse')
    await sende('Und Wurst')
    const rows = measure(sim.reqs)
    expect(rows.slice(1).map((r) => r.reread)).toEqual([0, 0])
    const letzte = texte(sim.reqs.at(-1)!)
    expect(letzte.filter((t) => t.includes(UEBERBLICK))).toHaveLength(1)
    expect(letzte.join('\n')).not.toContain('das Werkzeug remember hat jetzt')
    expect(letzte.at(-1)).toBe('Und Wurst')
  })

  it('Vorwärmen: dieselbe Anfrage wie vorher, ohne das Gedächtnis anzufassen; die nächste Nachricht setzt sie nur fort', async () => {
    sim = await startKvSim()
    const m = speicher()
    let gelistet = 0
    const zaehlend = { remember: m.remember.bind(m), list: () => { gelistet++; return m.list() }, read: m.read.bind(m), sichern: () => m.sichern() }
    const c = chat(zaehlend)
    await c.sende('Was steht in der Liste?')
    const nachLauf = gelistet
    sim.turns = []
    expect((await c.agent.prewarm(c.opts(''))).ok).toBe(true)
    expect(gelistet).toBe(nachLauf)
    const warm = sim.reqs.at(-1)!
    expect(warm.kind).toBe('vorwaermen')
    await c.sende('Und was fehlt noch?')
    const rows = measure(sim.reqs)
    // nach dem Vorwärmen liest der Server nur dessen angefangene Antwort-Zeile noch einmal (wie vor Welle 85), sonst nichts
    expect(Math.max(...rows.map((r) => r.reread))).toBeLessThanOrEqual(12)
    expect(sim.reqs.at(-1)!.prompt.startsWith(warm.prompt.slice(0, warm.prompt.lastIndexOf('<|im_start|>assistant')))).toBe(true)
  })

  it('Prüfer-Fix-Lauf (frischer Kontext): kein Überblick, und für den Chat ist danach nichts als geliefert vermerkt', async () => {
    sim = await startKvSim()
    const c = chat(speicher())
    const r = await c.sende('Der Blind-Tester hat Fehler gefunden: liste.txt braucht Butter.', [FERTIG], { freshContext: true })
    expect(texte(sim.reqs[0]!).slice(1).some((t) => t.includes('Gedächtnis'))).toBe(false)
    expect(r.history.some((x) => x.promptState && 'beginn' in x.promptState)).toBe(false)
  })

  it('der Benutzer ändert sein Gedächtnis mitten im Chat: einmal gemeldet, danach still', async () => {
    sim = await startKvSim()
    const m = speicher()
    const c = chat(m)
    await c.sende('Was steht in der Liste?')
    const neu = m.remember({ title: 'Preise immer mit Komma schreiben', body: '', art: 'benutzer' })
    m.remember({ title: 'Notiz des Modells aus einem anderen Chat', body: 'x', project: cwd }) // wird NICHT gemeldet
    await c.sende('Schreib Butter für 2 Euro dazu')
    expect(texte(sim.reqs.at(-1)!).at(-1)).toBe('Schreib Butter für 2 Euro dazu\n\n[Harness] Neu: vom Benutzer ins Gedächtnis eingetragen: „Preise immer mit Komma schreiben“.')
    await c.sende('Und Käse')
    expect(texte(sim.reqs.at(-1)!).at(-1)).toBe('Und Käse')
    m.delete(neu.id)
    await c.sende('Und Wurst')
    expect(texte(sim.reqs.at(-1)!).at(-1)).toBe('Und Wurst\n\n[Harness] Neu: gilt nicht mehr: „Preise immer mit Komma schreiben“.')
    expect(measure(sim.reqs).map((r) => r.reread).every((x) => x === 0)).toBe(true)
  })

  it('das Modell liest einen Eintrag: Zeile „Erinnert“ für genau diesen; „benutzt“ steht erst am Laufende auf der Platte', async () => {
    sim = await startKvSim()
    const m = speicher()
    const index = join(daten, 'memory', 'index.json')
    const vorher = readFileSync(index, 'utf8')
    let gemeldet = 0
    m.onChange = () => { gemeldet++ }
    let mittendrin = ''
    const c = chat(m)
    sim.turns = [{ calls: [{ name: 'search_docs', arguments: { source: 'gedächtnis', query: 'Einkaufsliste bauen' } }] }, { content: '## Fertig\n- Die Liste gibt es schon.' }]
    const events: RunEvent[] = []
    await c.agent.startRun(c.opts('Mach bei der Einkaufsliste weiter'), (e) => { events.push(e); if (e.type === 'tool_result') mittendrin = readFileSync(index, 'utf8') })
    const erinnert = events.filter((e) => e.type === 'memory_applied')
    expect(erinnert).toHaveLength(1)
    expect(erinnert[0]!.type === 'memory_applied' && erinnert[0].points.map((p) => p.title)).toEqual(['Einkaufsliste bauen'])
    expect(mittendrin).toBe(vorher)
    const danach = JSON.parse(readFileSync(index, 'utf8')) as { points: MemoryPoint[] }
    expect(danach.points.filter((p) => p.uses > 0).map((p) => p.title)).toEqual(['Einkaufsliste bauen'])
    expect(gemeldet).toBe(0)
  })

  it('Repo-Karte: ein Chat, der mit 10 Dateien beginnt und auf 30 wächst, bekommt sie genau einmal', async () => {
    sim = await startKvSim()
    mkdirSync(join(cwd, 'src'))
    const datei = (i: number): void => writeFileSync(join(cwd, 'src', `modul${i}.ts`), `export function rechne${i}(a: number): number { return a + ${i} }\n`)
    for (let i = 0; i < 10; i++) datei(i)
    const c = chat(speicher(), { repoMap: true })
    await c.sende('Was macht modul1?')
    expect(texte(sim.reqs.at(-1)!).join('\n')).not.toContain('Repo-Karte')
    for (let i = 10; i < 30; i++) datei(i)
    await c.sende('Und modul20?')
    const mit = texte(sim.reqs.at(-1)!)
    expect(mit.filter((t) => t.includes('Repo-Karte –'))).toHaveLength(1)
    expect(mit.at(-1)!.startsWith(`${HARNESS_CONTEXT_PREFIX}:\nRepo-Karte –`)).toBe(true)
    await c.sende('Und modul29?')
    await c.sende('Und modul3?')
    const letzte = texte(sim.reqs.at(-1)!)
    expect(letzte.filter((t) => t.includes('Repo-Karte –'))).toHaveLength(1)
    expect(letzte.filter((t) => t.includes(UEBERBLICK))).toHaveLength(1)
    expect(letzte.at(-1)).toBe('Und modul3?')
    expect(measure(sim.reqs).map((r) => r.reread).every((x) => x === 0)).toBe(true)
  })

  it('nach dem Zusammenfassen: Überblick genau einmal, frisch berechnet', async () => {
    sim = await startKvSim({ nCtx: 20000 })
    const m = speicher()
    const klein = { model: { contextWindow: 20000 } as RunOptions['model'], compressThresholdPct: 90 }
    const c = chat(m)
    const lang = (n: number): SimTurn => ({ content: `## Fertig\n- Erfundener Quelltext ${n}:\n${sourceFile(n, 60)}` })
    // kurzer Verlauf an der Schwelle: nichts zu verdrängen - der Überblick steht weiter genau einmal da
    await c.sende('Erzähl mir etwas über Listen', [lang(1)], { ...klein, compressThresholdPct: 20 })
    const kurz = await c.sende('Und noch mehr', [lang(2)], { ...klein, compressThresholdPct: 20 })
    expect(kurz.events.some((e) => e.type === 'compressed')).toBe(true)
    expect(texte(sim.reqs.at(-1)!).filter((t) => t.includes(UEBERBLICK))).toHaveLength(1)
    await c.sende('Weiter', [lang(3)], klein)
    await c.sende('Noch eins', [lang(4)], klein)
    m.schreibeStand({ title: 'Neue Arbeit aus einem anderen Chat', project: cwd, sessionId: 'anderer', stand: stand('Etwas Neues gebaut', ['neu.txt']) })
    const r = await c.sende('Was steht in der Liste?', [FERTIG], { ...klein, compressThresholdPct: 30 })
    expect(sim.reqs.some((q) => q.kind === 'nebenbei' && q.prompt.includes('Zusammenfassung des Verlaufs'))).toBe(true)
    expect(r.events.some((e) => e.type === 'compressed' && e.method === 'summarize')).toBe(true)
    const letzte = texte(sim.reqs.filter((x) => x.kind === 'main').at(-1)!)
    expect(letzte.filter((t) => t.includes(UEBERBLICK))).toHaveLength(1)
    expect(letzte.join('\n')).toContain('Neue Arbeit aus einem anderen Chat') // frisch berechnet, nicht der Stand vom Chat-Beginn
    // der Chat merkt sich weiter, dass er seinen Überblick hat: die nächste Nachricht bringt keinen zweiten
    await c.sende('Und was fehlt?', [FERTIG], klein)
    expect(texte(sim.reqs.filter((x) => x.kind === 'main').at(-1)!).filter((t) => t.includes(UEBERBLICK))).toHaveLength(1)
  })
})
