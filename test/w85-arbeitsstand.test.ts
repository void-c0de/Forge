// Welle 85 Schritt 3: Arbeitsstand statt selbsttätigem Lernen. Nach einem Auftrag mit Änderungen hält Forge fest, was entstand - ohne
// Modellaufruf, nur aus Tatsachen des Laufs und den Worten des Modells. Gelernt wird nicht mehr von selbst; FORGE.md bleibt unberührt.
// Ausschließlich erfundene Daten in Wegwerf-Ordnern; Modell = kv-sim.ts.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MemoryPoint, RunEvent, RunOptions, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', bei: null as null | ((e: RunEvent) => void), gesendet: [] as RunEvent[] }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (ch: string, p: unknown) => { if (ch === 'run:event') h.bei?.(p as RunEvent) } }))
vi.mock('../src/main/settings', async () => {
  const fs = await import('node:fs')
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), start: async () => ({ ok: true }) }, broadcast: (_ch: string, p: unknown) => { h.gesendet.push(p as RunEvent) } }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { ForgeAgent } from '../src/core/agent'
import { endeTatsache, folgeTitel, nachOrdner, schreibeArbeitsstand, standGewuenscht, type StandLauf } from '../src/core/memory/arbeitsstand'
import { errorFingerprints, findKnownFix, knownFixNote } from '../src/core/memory/fingerprint'
import { standVon } from '../src/core/memory/standtext'
import { MemoryStore } from '../src/core/memory/store'
import { gedaechtnisBlock, leseGedaechtnis } from '../src/core/memory/uebersicht'
import { DEFAULT_SETTINGS } from '../src/core/types'
import { startKvSim, type KvSim, type SimTurn } from './kv-sim'

const dirs: string[] = []
const ordner = (name = 'forge-w85-stand-'): string => { const d = mkdtempSync(join(tmpdir(), name)); dirs.push(d); return d }
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

let sim: KvSim | null = null
afterEach(async () => { await sim?.close(); sim = null; h.bei = null; h.gesendet.length = 0 })

const TAG = Date.UTC(2026, 11, 1, 12)
const tag = (n: number): number => TAG + n * 86_400_000
const REZEPTE = '/erfunden/rezepte'
const lauf = (mehr: Partial<StandLauf> = {}): StandLauf => ({ sessionId: 'chat-1', titel: 'Rezept-App: Suche bauen', cwd: REZEPTE, dateien: ['src/suche.tsx', 'src/liste.tsx'], status: 'success', standText: 'Suche nach Namen geht, Filter nach Zutaten fehlt noch.', am: tag(27), ...mehr })

describe('Welle 85: Arbeitsstand schreiben (rein, nur Tatsachen)', () => {
  let store: MemoryStore
  beforeEach(() => { store = new MemoryStore(() => join(ordner(), 'memory')) })
  const staende = (): MemoryPoint[] => store.list().filter((p) => p.art === 'stand')

  it('Auftrag mit Änderung: genau ein Eintrag mit Name, Ort, Dateien, Ergebnis, Start, Prüfung, Offenem und Behobenem', () => {
    const { neu } = schreibeArbeitsstand(store, lauf({ start: 'npm run dev', pruefung: { befehl: 'npm test', gruen: true }, offen: ['Filter nach Zutaten', 'Login'], behoben: [{ key: 'k1', meldung: 'TypeError: rezepte is undefined', dateien: ['src/liste.tsx'] }] }))
    expect(neu).toHaveLength(1)
    expect(staende()).toHaveLength(1)
    expect(staende()[0]).toMatchObject({ title: 'Rezept-App: Suche bauen', project: REZEPTE, sessionId: 'chat-1', body: '', art: 'stand' })
    expect(leseGedaechtnis(store.list(), 'Rezept-App').output.split('\n').slice(2)).toEqual([
      'Stand: Suche nach Namen geht, Filter nach Zutaten fehlt noch. (2 Dateien)',
      'Dateien: src/suche.tsx, src/liste.tsx',
      'Start: npm run dev · Prüfung: npm test, grün',
      'Damals offen: Filter nach Zutaten; Login',
      'Behoben: „TypeError: rezepte is undefined“ → src/liste.tsx'
    ])
    // im Überblick eines ANDEREN Chats desselben Ordners steht die Arbeit, im eigenen nicht
    expect(gedaechtnisBlock(store.list(), { cwd: REZEPTE, eigenerChat: ['chat-2'] })).toContain('In diesem Projekt gebaut:\n- [')
    expect(gedaechtnisBlock(store.list(), { cwd: REZEPTE, eigenerChat: ['chat-1'] })).toBe('')
  })

  it('zweiter Auftrag im selben Chat: derselbe Eintrag; von Hand geänderter Name und Text bleiben', () => {
    const p = schreibeArbeitsstand(store, lauf()).neu[0]!
    store.update(p.id, { title: 'Mein Name für die Suche', body: 'Eigene Notiz: Filter zuerst.' })
    const r = schreibeArbeitsstand(store, lauf({ titel: 'Ganz anderer Chat-Titel', dateien: ['src/filter.tsx'], standText: 'Filter nach Zutaten ist fertig.', am: tag(28) }))
    expect(r.neu).toEqual([])
    expect(staende()).toHaveLength(1)
    expect(staende()[0]).toMatchObject({ id: p.id, title: 'Mein Name für die Suche', body: 'Eigene Notiz: Filter zuerst.' })
    expect(staende()[0]!.stand).toMatchObject({ auto: false, dateien: ['src/filter.tsx', 'src/suche.tsx', 'src/liste.tsx'] })
    const t = leseGedaechtnis(store.list(), p.id).output
    expect(t).toContain('Stand: Suche nach Namen geht, Filter nach Zutaten fehlt noch. (2 Dateien)\nDanach: 29.12.2026 Filter nach Zutaten ist fertig. (1 Datei)')
    expect(t).toContain('Notiz: Eigene Notiz: Filter zuerst.')
  })

  it('kleiner Auftrag in einem neuen Chat an Dateien einer vorhandenen Arbeit: kein neuer Eintrag, der Name bleibt', () => {
    schreibeArbeitsstand(store, lauf({ dateien: ['src/suche.tsx', 'src/liste.tsx', 'src/stil.css'] }))
    const r = schreibeArbeitsstand(store, lauf({ sessionId: 'chat-2', titel: 'Knopf rot machen', dateien: ['src/stil.css'], standText: 'Knopf „Suchen“ ist jetzt rot.', am: tag(28) }))
    expect(r.neu).toEqual([])
    expect(staende()).toHaveLength(1)
    expect(staende()[0]).toMatchObject({ title: 'Rezept-App: Suche bauen', sessionId: 'chat-1' })
    // im Überblick steht weiter die große Arbeit, nicht die letzte Kleinigkeit
    expect(gedaechtnisBlock(store.list(), { cwd: REZEPTE })).toContain('Suche nach Namen geht')
    // eine neue Datei dazu ist dagegen eine neue Arbeit
    expect(schreibeArbeitsstand(store, lauf({ sessionId: 'chat-3', titel: 'Druckansicht', dateien: ['src/stil.css', 'src/druck.tsx'], am: tag(29) })).neu).toHaveLength(1)
    expect(staende()).toHaveLength(2)
  })

  it('Abzweig („Bearbeiten“, „Neu generieren“): schreibt den Eintrag des Ursprungs-Chats fort, kein Doppelter', () => {
    schreibeArbeitsstand(store, lauf())
    const r = schreibeArbeitsstand(store, lauf({ sessionId: 'abzweig', ursprungChat: 'chat-1', titel: 'Abzweig-Titel', dateien: ['src/neu.tsx'], standText: 'Neue Ansicht gebaut.', am: tag(28) }))
    expect(r.neu).toEqual([])
    expect(staende()).toHaveLength(1)
    expect(staende()[0]).toMatchObject({ title: 'Rezept-App: Suche bauen', sessionId: 'chat-1' })
  })

  it('Dateien in zwei Ordnern des Chats: zwei Einträge, jeder am Ort seiner Dateien', () => {
    const l = lauf({ ordner: [{ name: 'gemeinsam', path: '/erfunden/gemeinsam' }], dateien: ['src/suche.tsx', 'gemeinsam/lib/text.ts', 'gemeinsam/lib/zahl.ts'] })
    expect([...nachOrdner(l)]).toEqual([[REZEPTE, ['src/suche.tsx']], ['/erfunden/gemeinsam', ['lib/text.ts', 'lib/zahl.ts']]])
    expect(schreibeArbeitsstand(store, l).neu).toHaveLength(2)
    expect(staende().map((p) => [p.project, p.stand!.dateien]).sort()).toEqual([['/erfunden/gemeinsam', ['lib/text.ts', 'lib/zahl.ts']], [REZEPTE, ['src/suche.tsx']]])
  })

  it('Chat ohne Ordner: ein Eintrag je Chat, Ort = gemeinsamer Elternordner seiner Dateien; kleine Nacharbeit eines ANDEREN Chats zählt dort nicht dazu', () => {
    const arbeit = join(ordner(), 'workspace', '2026-12-27')
    const l = lauf({ titel: 'Café-Webseite bauen', cwd: arbeit, ohneOrdner: true, dateien: ['seite/index.html', 'seite/stil.css'], standText: 'Startseite und Speisekarte fertig.' })
    const p = schreibeArbeitsstand(store, l).neu[0]!
    expect(p).toMatchObject({ project: null, stand: { ohneOrdner: true, ort: join(arbeit, 'seite'), dateien: ['index.html', 'stil.css'] } })
    schreibeArbeitsstand(store, { ...l, dateien: ['notizen.txt'], standText: 'Notizen ergänzt.', am: tag(28) })
    expect(staende()).toHaveLength(1)
    expect(staende()[0]!.stand).toMatchObject({ ort: arbeit, dateien: ['notizen.txt', 'seite/index.html', 'seite/stil.css'] })
    expect(schreibeArbeitsstand(store, { ...l, sessionId: 'chat-2', dateien: ['seite/index.html'], am: tag(29) }).neu).toHaveLength(1)
    expect(gedaechtnisBlock(store.list(), { cwd: join(arbeit, '..', '2026-12-30'), ohneOrdner: true, eigenerChat: ['chat-9'] })).toContain(`Ohne Projektordner gebaut:`)
  })

  it('je Endgrund: nicht abgeschlossene Aufträge lassen das alte Ergebnis stehen und vermerken die Tatsache', () => {
    const p = schreibeArbeitsstand(store, lauf()).neu[0]!
    for (const [mehr, tatsache] of [
      [{ status: 'aborted' }, 'abgebrochen'],
      [{ status: 'error' }, 'mit Fehler beendet'],
      [{ status: 'incomplete', endReason: 'round_limit' }, 'Rundenlimit erreicht'],
      [{ status: 'incomplete', endReason: 'stage_failed' }, 'Etappe nicht abgeschlossen'],
      [{ status: 'incomplete', endReason: 'verify_red' }, 'Prüfung rot'],
      [{ status: 'incomplete', endReason: 'round_limit', pruefung: { befehl: 'npm test', gruen: false } }, 'Prüfung rot']
    ] as [Partial<StandLauf>, string][]) {
      expect(endeTatsache({ status: 'success', ...mehr } as StandLauf)).toBe(tatsache)
      schreibeArbeitsstand(store, lauf({ ...mehr, standText: undefined, dateien: ['src/suche.tsx'], am: tag(28) }))
      expect(store.get(p.id)!.stand).toMatchObject({ ende: tatsache, ergebnisse: [{ text: 'Suche nach Namen geht, Filter nach Zutaten fehlt noch.', n: 2 }] })
      expect(leseGedaechtnis(store.list(), p.id).output).toContain(`Damals nicht abgeschlossen (${tatsache})`)
    }
    // der nächste abgeschlossene Auftrag räumt den Vermerk weg
    schreibeArbeitsstand(store, lauf({ dateien: ['src/suche.tsx'], standText: 'Jetzt geht alles.', am: tag(29) }))
    expect('ende' in store.get(p.id)!.stand!).toBe(false)
    expect(endeTatsache(lauf())).toBeUndefined()
  })

  it('behalten werden das Ergebnis des größten Auftrags und die letzten drei; höchstens 5 offene Punkte und 5 Behobene', () => {
    const p = schreibeArbeitsstand(store, lauf({ dateien: ['a', 'b', 'c', 'd', 'e'], standText: 'Die große Arbeit.', offen: ['1', '2', '3', '4', '5', '6', '7'] })).neu[0]!
    for (let i = 1; i <= 5; i++) schreibeArbeitsstand(store, lauf({ dateien: ['a'], standText: `Kleinigkeit ${i}.`, am: tag(27 + i), behoben: [{ key: `k${i}`, meldung: `Fehler ${i}`, dateien: ['a'] }, { key: 'immer', meldung: 'Derselbe', dateien: ['a'] }] }))
    const st = store.get(p.id)!.stand!
    expect(st.ergebnisse.map((e) => e.text)).toEqual(['Die große Arbeit.', 'Kleinigkeit 3.', 'Kleinigkeit 4.', 'Kleinigkeit 5.'])
    expect(st.offen).toEqual(['1', '2', '3', '4', '5'])
    expect(st.behoben!.map((b) => b.key)).toEqual(['k5', 'immer', 'k4', 'k3', 'k2'])
  })

  it('Name: Chat-Titel; ohne Titel die ersten 60 Zeichen des Ergebnisses; er folgt einem Titelwechsel, bis der Benutzer ihn ändert', () => {
    const p = schreibeArbeitsstand(store, lauf({ titel: 'Neue Unterhaltung', standText: `Die Liste hat jetzt eine Suche nach Namen und ${'sehr '.repeat(20)}viel mehr.` })).neu[0]!
    expect(p.title).toBe('Die Liste hat jetzt eine Suche nach Namen und sehr sehr sehr')
    expect(folgeTitel(store, 'chat-1', 'Rezept-App: Suche')).toHaveLength(1)
    expect(store.get(p.id)).toMatchObject({ title: 'Rezept-App: Suche', updatedAt: tag(27) }) // das Datum bleibt
    expect(folgeTitel(store, 'anderer-chat', 'Falscher Chat')).toEqual([])
    expect(folgeTitel(store, 'chat-1', 'Neue Unterhaltung')).toEqual([])
    store.update(p.id, { title: 'Von Hand' })
    expect(folgeTitel(store, 'chat-1', 'Noch ein Titel')).toEqual([])
    expect(store.get(p.id)!.title).toBe('Von Hand')
  })

  it('wann überhaupt: nur mit Änderungen, nie im Plan-Modus oder Prüfer-Fix-Lauf, nur mit dem eigenen Schalter', () => {
    expect(standGewuenscht({ files: 2, mode: 'auto', an: true })).toBe(true)
    expect(standGewuenscht({ files: 0, mode: 'auto', an: true })).toBe(false) // auch Sandkasten-Läufe melden 0 Dateien
    expect(standGewuenscht({ files: 2, mode: 'plan', an: true })).toBe(false)
    expect(standGewuenscht({ files: 2, mode: 'auto', fresh: true, an: true })).toBe(false)
    expect(standGewuenscht({ files: 2, mode: 'auto', an: false })).toBe(false)
    expect(DEFAULT_SETTINGS.agent.arbeitsstand).toBe(true)
  })

  it('standVon: Anfang der Antwort ohne Überschriften, Code und Listenzeichen, höchstens 300 Zeichen', () => {
    expect(standVon('## Fertig\n- Geändert: `liste.txt`\n- **Ergebnis:** Butter steht dabei.\n```js\nconst x = 1\n```\nDanach kommt Käse.')).toBe('Geändert: liste.txt Ergebnis: Butter steht dabei. Danach kommt Käse.')
    expect(standVon('## Fertig')).toBe('')
    expect(standVon(`Erster Satz. ${'Wort '.repeat(100)}`)).toHaveLength(300)
    expect(standVon('<titel>Liste bauen</titel>\nDie Liste steht.')).toBe('Die Liste steht.')
  })
})

describe('Welle 85: „Diese Meldung gab es hier schon“ - nur der genaue Treffer', () => {
  const ROT = 'VERIFY ROT (exit 1)\n$ npm test\nsrc/liste.tsx:12:5: TypeError: rezepte is undefined\n'
  const key = errorFingerprints(ROT)[0]!.key
  const P = (id: string, mehr: Partial<MemoryPoint>): MemoryPoint => ({ id, title: `Eintrag ${id}`, body: '', tags: [], links: [], project: null, createdAt: tag(0), updatedAt: tag(11), uses: 0, ...mehr })
  const mem = (punkte: MemoryPoint[]): { list: () => MemoryPoint[]; remember: () => MemoryPoint } => ({ list: () => punkte, remember: () => punkte[0]! })

  it('alter gelernter Eintrag (Zeichen fehler:<key>) dieses Projekts oder ohne Projekt trifft weiter - als Tatsache, ohne Rat', () => {
    const alt = P('ab120001', { title: 'Liste vor dem Zugriff prüfen', tags: ['compiler', `fehler:${key}`], project: REZEPTE })
    const fix = findKnownFix(mem([alt]), ROT, REZEPTE)!
    expect(fix).toMatchObject({ exact: true, kennung: 'ab12' })
    expect(knownFixNote(fix)).toBe('[Harness] Diese Meldung gab es hier schon (12.12.2026). Damals notiert: „Liste vor dem Zugriff prüfen“ (Eintrag ab12).')
    expect(findKnownFix(mem([{ ...alt, project: null, tags: ['reflexion', `fehler:${key}`] }]), ROT, REZEPTE)).not.toBeNull()
    expect(findKnownFix(mem([alt]), ROT, REZEPTE, new Set(['ab120001']))).toBeNull() // einmal je Eintrag und Auftrag
  })

  it('ähnliche Meldung: kein Treffer mehr; fremdes Projekt: kein Treffer', () => {
    const aehnlich = P('cd340001', { tags: ['compiler', 'fehler:anderer'], body: 'Regel.\nFehlerkern: typeerror: rezepte is undefined', project: REZEPTE })
    expect(findKnownFix(mem([aehnlich]), ROT, REZEPTE)).toBeNull()
    const fremd = P('ef560001', { tags: ['compiler', `fehler:${key}`], project: '/erfunden/shop' })
    expect(findKnownFix(mem([fremd]), ROT, REZEPTE)).toBeNull()
  })

  it('„Behoben“ eines Arbeitsstands dieses Projekts: wann und was danach geändert wurde', () => {
    const stand = P('7c2a0001', { art: 'stand', project: REZEPTE, sessionId: 'c', stand: { auto: true, dateien: ['src/liste.tsx'], ergebnisse: [], behoben: [{ key, meldung: 'TypeError: rezepte is undefined', dateien: ['src/liste.tsx'], am: tag(11) }] } })
    expect(knownFixNote(findKnownFix(mem([stand]), ROT, REZEPTE)!)).toBe('[Harness] Diese Meldung gab es hier am 12.12.2026 schon; danach wurde src/liste.tsx geändert (Eintrag 7c2a).')
    expect(findKnownFix(mem([{ ...stand, project: '/erfunden/shop' }]), ROT, REZEPTE)).toBeNull()
  })
})

// ---- der Agent: standText, „behoben“, keine Lernaufrufe ----------------------------------------------------------------------------------
describe('Welle 85: der Lauf selbst', () => {
  let cwd = ''
  let n = 0
  beforeEach(() => { cwd = ordner(); writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\n') })
  const schreibe = (inhalt: string): SimTurn => ({ calls: [{ name: 'write_file', arguments: { path: 'liste.txt', content: inhalt } }] })
  const PRUEFE = `node -e "if(!require('fs').readFileSync('liste.txt','utf8').includes('Butter')){console.error('Error: Butter fehlt in der Liste');process.exit(1)}"`
  async function starte(turns: SimTurn[], over: Partial<RunOptions> = {}, stopBei?: (e: RunEvent) => boolean): Promise<RunEvent[]> {
    sim ??= await startKvSim()
    sim.turns = [...turns]
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const runId = `st-${++n}`
    await agent.startRun({
      runId, sessionId: `chat-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Schreib Butter in die Liste.', maxToolRounds: 12, commandTimeoutSec: 20, maxOutputLines: 200,
      memory: new MemoryStore(() => join(cwd, '..', `memory-${n}`)), autoLearn: true, reflectionLearn: true, projectMemory: true, criticReview: false, effortHints: false, directives: false, stages: false,
      verifyCommand: PRUEFE, ...over,
      model: { baseUrl: sim.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }, (e) => { events.push(e); if (stopBei?.(e)) agent.abort(runId) })
    return events
  }
  const ende = (ev: RunEvent[]): Extract<RunEvent, { type: 'done' }> | undefined => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
  const FORGE_TEXTE = /## Fertig –|## Abgebrochen|Maximale Modellrunden|Token-Limit|\[Harness\]/

  it('Erfolg nach rot → grün: standText sind die Worte des Modells, „behoben“ ist eine Tatsache, kein Lernaufruf, FORGE.md bleibt unberührt', async () => {
    const ev = await starte([schreibe('Brot\nMilch\nKäse\n'), { calls: [{ name: 'verify', arguments: {} }] }, schreibe('Brot\nMilch\nButter\n'), { calls: [{ name: 'verify', arguments: {} }] }, { content: '## Fertig\n- Geändert: liste.txt\n- Butter steht jetzt in der Liste.' }])
    expect(ende(ev)).toMatchObject({ status: 'success', standText: 'Geändert: liste.txt Butter steht jetzt in der Liste.' })
    const b = ev.filter((e) => e.type === 'behoben')
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ meldung: expect.stringContaining('butter fehlt in der liste'), dateien: ['liste.txt'] })
    // nichts wird mehr von selbst gelernt: kein Lern-Ereignis, keine Anfrage nach dem Laufende, keine FORGE.md
    expect(ev.some((e) => e.type === 'memory')).toBe(false)
    expect(sim!.reqs.every((r) => r.kind === 'main')).toBe(true)
    expect(sim!.reqs).toHaveLength(5)
    expect(sim!.reqs.some((r) => r.prompt.includes('Lernspeicher (nur Text'))).toBe(false)
    expect(existsSync(join(cwd, 'FORGE.md'))).toBe(false)
  })

  it('Etappen fertig: „n von m Etappen fertig.“ plus die Worte des Modells zur letzten Etappe - nie der Endtext von Forge', async () => {
    const liste: SimTurn = { calls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Butter eintragen', files: ['liste.txt'] }, { title: 'Käse eintragen', files: ['liste.txt'] }] } }] }
    const ev = await starte([liste, schreibe('Brot\nMilch\nButter\n'), { content: '## Fertig\n- Butter steht drin.' }, schreibe('Brot\nMilch\nButter\nKäse\n'), { content: '## Fertig\n- Käse steht auch drin.' }], { stages: true })
    const d = ende(ev)!
    expect(d.status).toBe('success')
    expect(d.finalMessage).toContain('## Fertig – 2 Etappen')
    expect(d.standText).toBe('2 von 2 Etappen fertig. Käse steht auch drin.')
  })

  it('Etappe abgebrochen: die fertigen Etappen zählen, der Abbruch-Text von Forge nicht', async () => {
    const liste: SimTurn = { calls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Butter eintragen', files: ['liste.txt'] }, { title: 'Käse eintragen', files: ['liste.txt'] }] } }] }
    const leer: SimTurn = { content: '' }
    const ev = await starte([liste, schreibe('Brot\nMilch\nButter\n'), { content: '## Fertig\n- Butter steht drin.' }, ...Array.from({ length: 30 }, () => leer)], { stages: true, maxToolRounds: 3 })
    const d = ende(ev)!
    expect(d.status).toBe('incomplete')
    expect(d.finalMessage).toContain('## Abgebrochen')
    expect(d.standText).toBe('1 von 2 Etappen fertig. Butter steht drin.')
  })

  it('Rundenlimit, Stopp und Fehler: kein standText (das alte Ergebnis bleibt stehen)', async () => {
    const limit = await starte(Array.from({ length: 6 }, (_, i) => schreibe(`Brot\nMilch\n${i}\n`)), { maxToolRounds: 2, verifyCommand: undefined })
    expect(ende(limit)).toMatchObject({ status: 'incomplete', reason: 'round_limit' })
    expect(ende(limit)!.standText).toBeUndefined()
    const stopp = await starte([schreibe('Brot\nMilch\nButter\n'), { content: 'Ich schreibe gerade …', slowMs: 30 }], {}, (e) => e.type === 'tool_result')
    expect(ende(stopp)).toMatchObject({ status: 'aborted' })
    expect(ende(stopp)!.standText).toBeUndefined()
    const fehler = await starte([schreibe('Brot\nMilch\nButter\n'), { status: 400 }])
    expect(fehler.some((e) => e.type === 'error' && e.fatal)).toBe(true)
    expect(ende(fehler)).toBeUndefined()
    for (const ev of [limit, stopp, fehler]) expect(ev.flatMap((e) => (e.type === 'done' && e.standText ? [e.standText] : [])).some((t) => FORGE_TEXTE.test(t))).toBe(false)
  })
})

// ---- ganzer Weg über den Hauptprozess -------------------------------------------------------------------------------------------------------
describe('Welle 85: am Laufende im Hauptprozess', () => {
  type Forge = { runs: typeof import('../src/main/runs'); sessions: typeof import('../src/main/sessions'); services: typeof import('../src/main/services') }
  async function forge(): Promise<Forge> {
    vi.resetModules()
    const f = { runs: await import('../src/main/runs'), sessions: await import('../src/main/sessions'), services: await import('../src/main/services') }
    Object.assign(f.services.memoryStore, { points: null, overlay: null }) // der Speicher der Attrappe lebt über die Tests hinweg: frisch von der Platte lesen
    ;(await import('../src/main/arbeitsstand')).registerArbeitsstand()
    return f
  }
  async function auftrag(f: Forge, id: string, text: string, turns: SimTurn[], mehr: { mode?: 'auto' | 'plan'; fresh?: boolean } = {}): Promise<string> {
    sim!.turns = [...turns]
    const { runId } = f.runs.startRun({ sessionId: id, userInput: text, mode: mehr.mode ?? 'auto', model: 'm', ...(mehr.fresh ? { fresh: true } : {}) })
    await f.runs.waitForRun(runId, undefined, 10)
    while (f.runs.isRunBusy()) await new Promise((x) => setTimeout(x, 5))
    await new Promise((x) => setTimeout(x, 300)) // die versteckte Titel-Nachfrage gleich nach dem Ende
    return runId
  }
  const schreibe = (path: string): SimTurn => ({ calls: [{ name: 'write_file', arguments: { path, content: `erfundener Inhalt für ${path}\n` } }] })
  beforeEach(async () => {
    h.dir = ordner('forge-w85-daten-')
    sim = await startKvSim({ titel: 'Einkaufsliste bauen' })
    h.settings = structuredClone(DEFAULT_SETTINGS)
    Object.assign(h.settings.model, { baseUrl: sim.url, model: 'm' })
    h.settings.server.autoStart = false
    h.settings.web.autoErrorResearch = false
    h.settings.agent.gitCheckpoints = false
    h.settings.agent.criticReview = false
    h.settings.agent.verifyCommand = 'node -e "process.exit(0)"'
    h.settings.agent.autoLearn = false // der alte Schalter „Aus Aufträgen lernen“ spielt keine Rolle mehr
  })

  it('Auftrag mit Änderung: genau ein Eintrag, einmal „Gemerkt“, nach dem Laufende nur die Titel-Nachfrage; der Name folgt dem Titel; FORGE.md unberührt', async () => {
    const cwd = ordner()
    const f = await forge()
    const id = f.sessions.createSession(cwd, 'auto', 'm').id
    const runId = await auftrag(f, id, 'Leg eine Einkaufsliste an.', [schreibe('liste.txt'), { calls: [{ name: 'verify', arguments: {} }] }, { content: '## Fertig\n- Die Liste liegt in liste.txt.' }])
    const staende = (): MemoryPoint[] => f.services.memoryStore.list().filter((p) => p.art === 'stand')
    expect(staende()).toHaveLength(1)
    expect(staende()[0]).toMatchObject({ title: 'Einkaufsliste bauen', project: cwd, sessionId: id, stand: { auto: true, dateien: ['liste.txt'], ergebnisse: [{ text: 'Die Liste liegt in liste.txt.', n: 1 }], pruefung: { befehl: 'node -e "process.exit(0)"', gruen: true } } })
    expect(h.gesendet.filter((e) => e.type === 'memory' && e.runId === runId)).toHaveLength(1)
    // nach dem done-Ereignis des Laufs: genau eine Anfrage, die versteckte Titel-Nachfrage
    const nachEnde = sim!.reqs.slice(3)
    expect(nachEnde).toHaveLength(1)
    expect(nachEnde[0]!.prompt).toContain('[Harness] Gib diesem Chat einen Titel')
    expect(existsSync(join(cwd, 'FORGE.md'))).toBe(false)
    // zweiter Auftrag: derselbe Eintrag, keine zweite Zeile „Gemerkt“
    h.gesendet.length = 0
    await auftrag(f, id, 'Schreib Butter dazu.', [schreibe('liste.txt'), { content: '## Fertig\n- Butter steht dabei.' }])
    expect(staende()).toHaveLength(1)
    expect(staende()[0]!.stand!.ergebnisse.map((e) => e.text)).toEqual(['Die Liste liegt in liste.txt.', 'Butter steht dabei.'])
    expect(h.gesendet.some((e) => e.type === 'memory')).toBe(false)
    // ein neuer Chat im selben Ordner sieht die Arbeit in seinem Überblick, der eigene Chat sah sie nie
    expect(sim!.reqs.every((r) => !r.prompt.includes('In diesem Projekt gebaut'))).toBe(true)
    const neu = f.sessions.createSession(cwd, 'auto', 'm').id
    await auftrag(f, neu, 'Was gibt es hier schon?', [{ content: '## Fertig\n- Eine Einkaufsliste.' }])
    expect(sim!.reqs.at(-2)!.prompt + sim!.reqs.at(-1)!.prompt).toContain('In diesem Projekt gebaut:\n- [')
    expect(staende()).toHaveLength(1)
  })

  it('kein Eintrag: ohne Änderung, im Plan-Modus, im Prüfer-Fix-Lauf und wenn „Festhalten, was gebaut wurde“ aus ist', async () => {
    const cwd = ordner()
    writeFileSync(join(cwd, 'liste.txt'), 'Brot\n')
    const f = await forge()
    const id = f.sessions.createSession(cwd, 'auto', 'm').id
    const zahl = (): number => f.services.memoryStore.list().length
    await auftrag(f, id, 'Was steht in der Liste?', [{ calls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }] }, { content: '## Fertig\n- Brot.' }])
    expect(zahl()).toBe(0)
    await auftrag(f, id, 'Plane eine zweite Liste.', [{ content: '1. zweite.txt anlegen' }], { mode: 'plan' })
    expect(zahl()).toBe(0)
    await auftrag(f, id, 'Der Blind-Tester von Forge hat Fehler im Code gefunden: liste.txt braucht Butter.', [schreibe('liste.txt'), { content: '## Fertig\n- Butter ergänzt.' }], { fresh: true })
    expect(zahl()).toBe(0)
    h.settings.agent.arbeitsstand = false
    await auftrag(f, id, 'Schreib Käse dazu.', [schreibe('liste.txt'), { content: '## Fertig\n- Käse ergänzt.' }])
    expect(zahl()).toBe(0)
    h.settings.agent.arbeitsstand = true
    await auftrag(f, id, 'Schreib Wurst dazu.', [schreibe('liste.txt'), { content: '## Fertig\n- Wurst ergänzt.' }])
    expect(zahl()).toBe(1)
  })

  it('Chat ohne Ordner: Eintrag mit Ort; der Index wird je Auftrag höchstens einmal geschrieben', async () => {
    mkdirSync(join(h.dir, 'memory'), { recursive: true })
    const f = await forge()
    const id = f.sessions.createSession('', 'auto', 'm').id
    const arbeit = f.sessions.getSession(id).cwd
    await auftrag(f, id, 'Bau eine kleine Seite.', [schreibe('seite/index.html'), schreibe('seite/stil.css'), { content: '## Fertig\n- Startseite steht.' }])
    const p = f.services.memoryStore.list().find((x) => x.art === 'stand')!
    expect(p).toMatchObject({ project: null, stand: { ohneOrdner: true, ort: join(arbeit, 'seite'), dateien: ['index.html', 'stil.css'] } })
    const index = JSON.parse(readFileSync(join(h.dir, 'memory', 'index.json'), 'utf8')) as { points: MemoryPoint[] }
    expect(index.points).toHaveLength(1)
  })
})
