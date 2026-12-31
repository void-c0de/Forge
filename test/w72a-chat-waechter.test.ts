// Welle 72 - WAECHTER-TEST: In EINEM Chat mit Standard-Einstellungen bleiben Tool-Liste und Systemprompt von der ersten bis zur letzten
// Anfrage byte-gleich, egal was der Benutzer tut - und das Modell liest praktisch nichts doppelt. Er laeuft durch den echten Weg
// (runs.ts -> agent.ts -> openai-client.ts) gegen eine Server-Attrappe (kv-sim.ts). Wird dieser Test rot, laedt der Chat beim Benutzer
// wieder staendig neu (ein Platz, eine Grafikkarte, Hybrid-Modell: jede Aenderung vorne = alles neu lesen). Nur erfundene Daten.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EffortChoice, Mode, QualityProfile, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', events: [] as [string, unknown][] }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (channel: string, p: unknown) => { h.events.push([channel, p]) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), start: async () => ({ ok: true }) }, broadcast: () => undefined }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { isRunBusy, prewarmSession, startRun, steerRun, waitForRun } from '../src/main/runs'
import { createSession, getSession } from '../src/main/sessions'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { measure, sourceFile, startKvSim, sum, thought, type KvSim, type SimTurn } from './kv-sim'

let sim: KvSim
const dirs: string[] = []
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const call = (name: string, args: Record<string, unknown>, extra: Partial<SimTurn> = {}): SimTurn => ({ reasoning: thought(name), calls: [{ name, arguments: args }], ...extra })
const read = (...files: string[]): SimTurn => ({ reasoning: thought(`Lese ${files.join(', ')}`), calls: files.map((path) => ({ name: 'read_file', arguments: { path } })) })
const done: SimTurn = { reasoning: thought('Abschluss', 400), content: '## Fertig\n- Geändert: src\n- Ergebnis: erledigt' }
const say = (content: string): SimTurn => ({ reasoning: thought('Antwort', 400), content })
/** Lesen, Funktion einfuegen, pruefen, fertig. */
const work = (k: number): SimTurn[] => [
  read(`src/modul${k}.js`),
  call('edit_file', { path: `src/modul${k}.js`, old_text: `export function rechne${k}_0(a, b) {`, new_content: `export function neu${k}(a) { return a }\nexport function rechne${k}_0(a, b) {` }),
  call('verify', {}), done
]

function project(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-w72a-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'src'))
  for (let k = 1; k <= 12; k++) writeFileSync(join(dir, 'src', `modul${k}.js`), sourceFile(k, 144))
  for (const [p, c] of Object.entries(files)) writeFileSync(join(dir, p), c)
  return dir
}

interface Say { label: string; turns: SimTurn[]; mode?: Mode; effort?: EffortChoice; profile?: QualityProfile; attachments?: string[]; during?: (runId: string) => Promise<void> }
async function send(sessionId: string, text: string, o: Say): Promise<void> {
  sim.label = o.label
  sim.turns = [...o.turns]
  const r = startRun({ sessionId, userInput: text, mode: o.mode ?? 'auto', model: sim.model, ...(o.effort ? { effort: o.effort } : {}), ...(o.profile ? { profile: o.profile } : {}), ...(o.attachments ? { attachments: o.attachments } : {}) })
  await o.during?.(r.runId)
  const s = await waitForRun(r.runId, undefined, 10)
  expect(s?.status, `${o.label}: ${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe('success')
  while (isRunBusy()) await wait(5)
  await wait(40) // Nachwaermen am Laufende abwarten
}

beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w72a-daten-'))
  dirs.push(h.dir)
  sim = await startKvSim()
})
afterAll(async () => {
  await sim.close()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
beforeEach(async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = structuredClone(DEFAULT_SETTINGS) // bewusst Standard: nur Server-Adresse, kein Autostart, keine Websuche
  h.settings.model.baseUrl = sim.url
  h.settings.model.model = sim.model
  h.settings.server.autoStart = false
  h.settings.web.autoErrorResearch = false
  sim.reqs.length = 0
  h.events.length = 0
  resetEngineRegistry()
  resetKvRegistry()
})

describe('Waechter: ein Chat, ein Prompt-Anfang', () => {
  it('elf Nachrichten quer durch alles, was frueher neu laden liess: Tools und Systemprompt byte-gleich, unter 2 % doppelt gelesen', async () => {
    const dir = project({ 'notiz.txt': 'Erfundene Notiz: der Endpoint liefert Daten, siehe GitHub.\n', 'CLAUDE.md': '# Regeln\n- erfunden 1\n' })
    const s = createSession(dir, 'auto', sim.model)
    const id = s.id

    await send(id, 'Modul 1 rechnet falsch. Behebe den Fehler.', { label: '1 Fehler beheben', turns: work(1) })
    await send(id, 'Passt der API Endpoint dazu? Teste die REST API und schau, ob das im Repo auf GitHub steht.', { label: '2 GitHub, Endpoint, Repo', turns: [read('src/modul2.js'), say('Ja, passt.')] })
    await send(id, 'Kannst du die Doku lokal speichern und ein Stichwort dafür anlegen? Lern aus der Datei.', { label: '3 Doku, Stichwort, lernen', turns: [say('Das geht mit einer URL. Welche Seite soll ich speichern?')] })
    await send(id, 'Nur lesen: was fehlt noch in Modul 3?', { label: '4 nur lesen', turns: [read('src/modul3.js'), say('1. Eine Prüfung der Eingaben.')] })
    await send(id, 'Wie würdest du Modul 5 umbauen?', { label: '5 Modus plan', mode: 'plan', turns: [read('src/modul5.js'), say('1. src/modul5.js: Funktion ergänzen\n2. verify')] })
    // Der Agent legt eine package.json an -> der erkannte Pruefbefehl aendert sich; dazu eine Nachricht mitten im Lauf
    await send(id, 'Gut, setz das um und leg eine package.json an.', {
      label: '6 auto, package.json, Steuern', mode: 'auto',
      turns: [
        { ...call('write_file', { path: 'package.json', content: JSON.stringify({ type: 'module', scripts: { test: 'node pruef.js' } }) }), slowMs: 6 },
        call('write_file', { path: 'pruef.js', content: "console.log('1 passed')\n" }), ...work(5)
      ],
      during: async (runId) => {
        const n = sim.reqs.length
        while (sim.reqs.length <= n) await wait(3)
        expect(steerRun({ runId, text: 'Danach pushen wir das ins Repo.' }).ok).toBe(true)
      }
    })
    await send(id, 'Prüfbefehl: node pruef.js\nModul 7 bitte genauso.', { label: '7 Prüfbefehl + Anhang', attachments: [join(dir, 'notiz.txt')], turns: work(7) })
    // Der Benutzer bearbeitet Regeldateien und schaltet in den Einstellungen herum
    writeFileSync(join(dir, 'CLAUDE.md'), '# Regeln\n- erfunden 1\n- erfunden 2: kurze Namen\n')
    writeFileSync(join(dir, 'FORGE.md'), '# Projekt\n\nErfundene Beschreibung.\n')
    h.settings.mcp = { enabled: true, servers: [{ id: 'x', name: 'erfunden', enabled: true, transport: 'stdio', command: 'gibt-es-nicht-erfunden' }] } as Settings['mcp']
    h.settings.agent.readBudget = 12
    h.settings.agent.browserCheck = false
    h.settings.agent.notes = false
    h.settings.agent.repoMap = false
    h.settings.agent.lsp = false
    h.settings.agent.directStyle = false
    h.settings.ui.modelTitle = false
    h.settings.model.reasoningEffort = 'low'
    await send(id, 'Modul 8 ohne Nachdenken bitte genauso.', { label: '8 CLAUDE.md, MCP, Schalter', turns: work(8) })
    await send(id, 'Denk gründlich nach und mach Modul 9 fertig, alles lesen, ohne Etappen.', { label: '9 Aufwand einmalig', effort: 'xhigh', turns: work(9) })
    // Umschalten und Tippen ohne zu senden
    sim.label = 'Umschalten ohne Senden'
    for (const mode of ['plan', 'manual', 'auto'] as const) await prewarmSession({ sessionId: id, mode, model: sim.model })
    await send(id, 'Modul 10 genauso.', { label: '10 accept_edits', mode: 'accept_edits', turns: [read('src/modul10.js'), say('## Fertig\n- nichts zu ändern')] })
    await send(id, 'Modul 11 bitte gründlich.', { label: '11 Profil Gründlich', profile: 'gruendlich', turns: work(11) })

    const chat = sim.reqs
    expect(chat.filter((r) => r.kind === 'main').length).toBeGreaterThanOrEqual(30)
    expect(chat.filter((r) => r.kind === 'nebenbei' && r.prompt.includes('Kritiker-Runde')).length).toBeGreaterThanOrEqual(1)
    const start = JSON.stringify([chat[0]!.body.tools, chat[0]!.body.messages[0]])
    for (const r of chat) expect(JSON.stringify([r.body.tools, r.body.messages[0]]) === start, `Prompt-Anfang geändert bei „${r.label}“ (${r.kind})`).toBe(true)
    // auch alles, was die Vorlage sonst noch vorne einbaut (Denkstufe)
    expect(new Set(chat.map((r) => r.body.reasoning_effort))).toEqual(new Set(['medium']))
    const rows = measure(chat)
    const seen = rows.reduce((a, r) => a + r.prompt - r.fresh + r.reread, 0)
    expect(sum(rows, 'reread') / seen, JSON.stringify(rows.filter((r) => r.reread > 500))).toBeLessThan(0.02)
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows.filter((r) => r.reread > 500))).toBeLessThan(1000)

    // Was sich geaendert hat, erfaehrt das Modell trotzdem - genau einmal
    const users = getSession(id).messages.filter((m) => m.role === 'user').map((m) => m.content)
    const count = (t: string): number => users.filter((u) => u.includes(t)).length
    expect(count('der Prüfbefehl ist jetzt: npm test')).toBe(1)
    expect(count('erfunden 2: kurze Namen')).toBe(1)
    expect(count('das Werkzeug mcp ist jetzt verfügbar')).toBe(1)
    expect(count('höchstens 12 Lesevorgänge hintereinander')).toBe(1)
    expect(count('[Harness] Modus: plan')).toBe(1)
    expect(count('[Harness] Modus: nur lesen')).toBe(0) // Welle 85: „Nur lesen“ im Satz ist kein Befehl mehr, das Modell liest es selbst
    const events = h.events.filter(([c]) => c === 'run:event').map(([, p]) => p as RunEvent)
    expect(events.filter((e) => e.type === 'compressed')).toEqual([])
  }, 60_000)

  it('Chat ohne Ordner: Gruß, Link, Server beenden - nichts wird neu gelesen', async () => {
    const s = createSession('', 'auto', sim.model)
    const id = s.id
    await send(id, 'Guten Morgen!', { label: '1 Gruß', turns: [say('Hallo!')] })
    await send(id, 'hallo moiin', { label: '2 Gruß mit Tippfehler', turns: [say('Moin!')] })
    await send(id, 'Kannst du einen Testserver starten und mir die Adresse nennen?', { label: '3 Server', turns: [call('run_command', { command: 'node -e "console.log(1)"' }), say('## Fertig\n- Geändert: -\n- Ergebnis: Der Link ist http://localhost:3000')] })
    await send(id, 'Gut, dann halte den Testserver jetzt bitet an', { label: '4 Server beenden', turns: [call('run_command', { command: 'node -e "console.log(2)"' }), say('## Fertig\n- Geändert: -\n- Ergebnis: beendet')] })
    const chat = sim.reqs
    const start = JSON.stringify([chat[0]!.body.tools, chat[0]!.body.messages[0]])
    for (const r of chat) expect(JSON.stringify([r.body.tools, r.body.messages[0]]) === start, `Prompt-Anfang geändert bei „${r.label}“ (${r.kind})`).toBe(true)
    const rows = measure(chat)
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows)).toBeLessThan(300)
    // letzte Nachricht: nur das Neue, nicht 12.000 Tokens
    expect(Math.max(...rows.filter((r) => r.label === '4 Server beenden').map((r) => r.fresh)), JSON.stringify(rows)).toBeLessThan(600)
    expect(chat.filter((r) => r.label === '2 Gruß mit Tippfehler' && r.kind === 'main')).toHaveLength(1)
  }, 60_000)
})
