// Welle 74, Teil "Ordner": der echte Weg runs.ts -> agent.ts gegen die Server-Attrappe. Forge fragt statt "Pfad außerhalb des Projekts",
// DERSELBE Aufruf laeuft nach dem Ja weiter, und Tool-Liste + Systemprompt bleiben bei jeder Ordner-Aenderung byte-gleich.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AskQuestion, Mode, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', events: [] as [string, unknown][], notes: [] as unknown[][], onEvent: null as null | ((ch: string, p: unknown) => void) }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (channel: string, p: unknown) => { h.events.push([channel, p]); h.onEvent?.(channel, p) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.ui.modelTitle = false // hier zaehlt jede Anfrage; die Titel-Nachfrage prueft w74-titel-lauf
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), ensureRunning: async () => undefined, onStatus: () => () => undefined }, broadcast: () => undefined }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: (...a: unknown[]) => { h.notes.push(a) } }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { abortRun, chatIdle, isRunBusy, pendingAskList, replyAsk, replyPermission, startRun, waitForRun } from '../src/main/runs'
import { createSession, getSession } from '../src/main/sessions'
import { chatOrdner, ordnerAendern, projektInfo, projektSpeichern } from '../src/main/ordner'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { startKvSim, type KvSim, type SimTurn } from './kv-sim'

let sim: KvSim
let root = ''
const call = (name: string, args: Record<string, unknown>): SimTurn => ({ reasoning: 'Ich sehe nach.', calls: [{ name, arguments: args }] })
const say = (content: string): SimTurn => ({ reasoning: 'Antwort.', content })

async function send(sessionId: string, text: string, turns: SimTurn[], o: { mode?: Mode; answer?: (q: AskQuestion, runId: string) => number | null; during?: (runId: string) => void } = {}): Promise<{ asked: AskQuestion[]; status: string; from: number }> {
  const from = sim.reqs.length
  sim.turns = [...turns]
  const asked: AskQuestion[] = []
  const { runId } = startRun({ sessionId, userInput: text, mode: o.mode ?? 'auto', model: sim.model })
  h.onEvent = (_ch, p) => {
    const e = p as RunEvent
    if (e?.type !== 'ask_user') return
    asked.push(e.questions[0]!)
    setTimeout(() => {
      const a = o.answer?.(e.questions[0]!, runId)
      if (a !== null && a !== undefined) replyAsk({ runId, askId: e.askId, answers: [{ selected: [a] }] })
    }, 5)
  }
  o.during?.(runId)
  const s = await waitForRun(runId, undefined, 10)
  h.onEvent = null
  while (isRunBusy()) await new Promise((r) => setTimeout(r, 5))
  sim.reqs.splice(0, sim.reqs.length, ...sim.reqs.filter((x) => x.kind === 'main'))
  return { asked, status: s?.status ?? '', from }
}
/** Tool-Ausgaben des letzten Auftrags in der Unterhaltung. */
const toolOut = (sessionId: string, name: string): string[] => getSession(sessionId).messages.filter((m) => m.role === 'tool' && m.toolName === name).map((m) => m.content)
const prefix = (i: number): string => { const r = sim.reqs[i]!.body as unknown as { messages: { role: string; content: unknown }[]; tools: unknown }; return JSON.stringify([r.messages[0], r.tools]) }
const userTexts = (i: number): string => JSON.stringify((sim.reqs[i]!.body as unknown as { messages: { role: string }[] }).messages.filter((m) => m.role === 'user'))

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w74-ordner-')))
  h.dir = join(root, 'daten')
  mkdirSync(h.dir)
  sim = await startKvSim()
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: 'sim', contextWindow: 200_000 }
  h.settings.server.autoStart = false
  h.settings.agent = { ...h.settings.agent, autoLearn: false, scout: false, prewarm: false }
})
afterAll(async () => { await sim.close(); rmSync(root, { recursive: true, force: true }) })
let app = ''
let n = 0
beforeEach(() => {
  resetKvRegistry(); resetEngineRegistry()
  h.events.length = 0; h.notes.length = 0
  const base = join(root, `p${++n}`)
  app = join(base, 'wetter-app')
  for (const d of ['wetter-app/src', 'design-system/.git', 'design-system/bausteine/tief']) mkdirSync(join(base, d), { recursive: true })
  writeFileSync(join(app, 'src/a.ts'), 'export const a = 1\n')
  writeFileSync(join(base, 'design-system/farben.css'), ':root { --hinweis: #b7791f; }\n')
  writeFileSync(join(base, 'design-system/bausteine/tief/x.css'), '.x {}\n')
})

describe('Frage statt „Pfad außerhalb des Projekts“', () => {
  it('Ja, nur lesen: eine Frage mit dem Projektordner (git), derselbe Aufruf laeuft weiter, der Ordner gehoert danach zum Projekt', async () => {
    const s = createSession(app, 'auto', 'sim')
    const r = await send(s.id, 'Nimm die Farben aus dem design-system und bau den Hinweis ein.', [
      { reasoning: 'Beide lesen.', calls: [{ name: 'read_file', arguments: { path: '../design-system/bausteine/tief/x.css' } }, { name: 'read_file', arguments: { path: '../design-system/farben.css' } }, { name: 'grep', arguments: { pattern: 'hinweis', path: '../design-system' } }] },
      call('write_file', { path: 'design-system/neu.css', content: 'x' }), say('Gefunden.')
    ], { answer: () => 0 })
    expect(r.asked).toHaveLength(1)
    expect(r.asked[0]).toMatchObject({ question: 'Darf Forge in den Ordner „design-system“ schauen?', folder: { name: 'design-system', path: join(app, '../design-system') } })
    expect(r.asked[0]!.options.map((o) => o.label)).toEqual(['Ja, nur lesen', 'Ja, und dort auch ändern', 'Nein'])
    expect(toolOut(s.id, 'read_file').join()).toContain('--hinweis: #b7791f')
    expect(toolOut(s.id, 'grep')[0]).toContain('design-system/farben.css:1')
    expect(toolOut(s.id, 'read_file')[0]).toContain('[Harness] Neu: der Ordner „design-system“ gehört jetzt dazu')
    // nur lesen heisst nur lesen
    expect(toolOut(s.id, 'write_file')[0]).toContain('nur zum Lesen da')
    expect(existsSync(join(app, '../design-system/neu.css'))).toBe(false)
    expect(projektInfo(app).folders.map((f) => [f.name, f.access])).toEqual([['wetter-app', 'aendern'], ['design-system', 'lesen']])
    // Der Anfang des Prompts bleibt in allen Anfragen gleich
    expect(new Set(sim.reqs.slice(r.from).map((_, i) => prefix(r.from + i))).size).toBe(1)
  })

  it('Ja, und dort auch ändern: Datei wird geschrieben und laesst sich mit dem Lauf sichern', async () => {
    const s = createSession(app, 'auto', 'sim')
    const r = await send(s.id, 'Leg im design-system eine neue Datei neu.css an.', [call('write_file', { path: join(app, '../design-system/neu.css'), content: '.neu {}\n' }), say('Angelegt.')], { answer: () => 1 })
    expect(r.asked).toHaveLength(1)
    expect(readFileSync(join(app, '../design-system/neu.css'), 'utf8')).toBe('.neu {}\n')
    expect(chatOrdner(getSession(s.id)).folders[1]).toMatchObject({ name: 'design-system', access: 'aendern' })
    const changed = h.events.filter(([, p]) => (p as RunEvent)?.type === 'file_changed').map(([, p]) => (p as { path: string }).path)
    expect(changed).toEqual(['design-system/neu.css'])
  })

  it('Nein: kurzer Hinweis, keine zweite Frage im selben Lauf, nichts kommt dazu', async () => {
    const s = createSession(app, 'auto', 'sim')
    const r = await send(s.id, 'Schau ins design-system und fasse zusammen.', [call('read_file', { path: '../design-system/farben.css' }), call('list_files', { path: '../design-system/bausteine' }), say('Dann ohne.')], { answer: () => 2 })
    expect(sim.reqs.length - r.from).toBe(3) // die Antwort nach dem Nein gilt, kein Anstoss mehr
    expect(r.asked).toHaveLength(1)
    expect(toolOut(s.id, 'read_file')[0]).toContain('möchte nicht, dass Forge in den Ordner „design-system“')
    expect(toolOut(s.id, 'list_files')[0]).toContain('möchte nicht')
    expect(projektInfo(app).folders).toHaveLength(1)
    expect(r.status).not.toBe('error')
  })

  it('Systemordner und Pfade, die es nicht gibt: ein Satz, keine Frage', async () => {
    const s = createSession(app, 'auto', 'sim')
    const r = await send(s.id, 'Lies bitte die Dateien und erkläre sie.', [call('read_file', { path: '/etc/hostname' }), call('read_file', { path: '/gibt/es/nicht.txt' }), call('list_files', { path: h.dir }), say('Ging nicht.')], { answer: () => 0 })
    expect(r.asked).toEqual([])
    expect(toolOut(s.id, 'read_file')[0]).toContain('Betriebssystems')
    expect(toolOut(s.id, 'read_file')[1]).toContain('gibt es nicht')
    expect(toolOut(s.id, 'list_files')[0]).toContain('Datenordner')
  })

  it('Stopp waehrend der Frage beendet den Lauf und raeumt die Frage weg', async () => {
    const s = createSession(app, 'auto', 'sim')
    const r = await send(s.id, 'Schau ins design-system.', [call('read_file', { path: '../design-system/farben.css' }), say('nie')], { answer: (_q, runId) => { expect(pendingAskList()).toHaveLength(1); abortRun(runId); return null } })
    expect(r.status).toBe('aborted')
    expect(pendingAskList()).toEqual([])
  })

  it('Modus Manuell: erst die Ordner-Frage, dann die Freigabe mit Vorschau der Datei im anderen Ordner', async () => {
    const s = createSession(app, 'manual', 'sim')
    const reihe: string[] = []
    const r = await send(s.id, 'Ändere die Farbe im design-system.', [call('read_file', { path: '../design-system/farben.css' }), call('edit_file', { path: 'design-system/farben.css', old_text: ':root { --hinweis: #b7791f; }', new_content: ':root { --hinweis: #000000; }' }), say('Geändert.')], {
      mode: 'manual', answer: () => { reihe.push('ordner'); return 1 },
      during: (runId) => {
        const alt = h.onEvent
        h.onEvent = (ch, p) => {
          alt?.(ch, p)
          const e = p as RunEvent
          if (e?.type !== 'permission_request') return
          reihe.push(`freigabe ${e.preview?.path}`)
          setTimeout(() => replyPermission({ runId, callId: e.call.id, allow: true, always: false }), 5)
        }
      }
    })
    expect(r.status).toBe('success')
    expect(reihe).toEqual(['ordner', 'freigabe design-system/farben.css'])
    expect(readFileSync(join(app, '../design-system/farben.css'), 'utf8')).toContain('#000000')
  })

  it('Modus Plan: gefragt wird auch, geschrieben nicht', async () => {
    const s = createSession(app, 'plan', 'sim')
    const r = await send(s.id, 'Plane den Hinweis mit den Farben aus dem design-system.', [call('read_file', { path: '../design-system/farben.css' }), call('write_file', { path: '../design-system/x.css', content: 'x' }), say('1. Plan')], { mode: 'plan', answer: () => 1 })
    expect(r.asked).toHaveLength(1)
    expect(toolOut(s.id, 'read_file')[0]).toContain('#b7791f')
    expect(existsSync(join(app, '../design-system/x.css'))).toBe(false)
  })

  it('Hintergrund: die Frage wird gemeldet und wartet, die Antwort kommt an', async () => {
    const s = createSession(app, 'auto', 'sim')
    vi.spyOn(chatIdle, 'wait').mockResolvedValue() // Pause des Chats nicht abwarten
    sim.turns = [call('read_file', { path: '../design-system/farben.css' }), say('## Fertig\n- gelesen')]
    h.events.length = 0
    h.notes.length = 0
    const { runId } = startRun({ sessionId: s.id, userInput: 'Lies die Farben aus dem design-system.', mode: 'auto', model: sim.model, background: true })
    while (!pendingAskList().length) await new Promise((r) => setTimeout(r, 10))
    expect(pendingAskList().map((x) => x.runId)).toEqual([runId])
    expect(h.events.some(([, e]) => (e as RunEvent)?.type === 'ask_user')).toBe(true)
    expect(h.notes[0]?.[0]).toBe('permission')
    replyAsk({ runId, askId: pendingAskList()[0]!.askId, answers: [{ selected: [0] }] })
    expect((await waitForRun(runId, undefined, 10))?.status).toBe('success')
    expect(toolOut(s.id, 'read_file')[0]).toContain('#')
  })
})

describe('Ordner kosten keine Token und kein Neu-Einlesen', () => {
  it('neuer Chat: die Ordner stehen einmal in „[Harness] Projekt …“ vor der ersten Nachricht (Welle 95, vorher im festen Anfang); dazu, Recht, weg im laufenden Chat: nur ein Hinweis am Ende', async () => {
    const ds = join(app, '../design-system')
    projektSpeichern({ name: 'Wetter', folders: [{ path: app, access: 'aendern' }, { path: ds, access: 'lesen' }] })
    const s = createSession(app, 'auto', 'sim')
    const a = await send(s.id, 'Lies src/a.ts und erkläre die Datei.', [call('read_file', { path: 'src/a.ts' }), say('Eine Konstante.')])
    const start = prefix(a.from)
    expect(start).not.toContain('design-system')
    expect(userTexts(a.from)).toContain(`- design-system: ${ds} (nur lesen)`)
    expect(userTexts(a.from).split('Weitere Ordner dieses Projekts').length - 1).toBe(1)
    expect(start).not.toContain('b7791f')
    ordnerAendern({ sessionId: s.id }, { op: 'access', path: ds, access: 'aendern' })
    const b = await send(s.id, 'Was macht die Datei noch?', [say('Nichts weiter.')])
    expect(prefix(b.from)).toBe(start)
    expect(userTexts(b.from)).toContain(`der Ordner „design-system“ (${ds}): darf geändert werden`)
    ordnerAendern({ sessionId: s.id }, { op: 'remove', path: ds })
    const c = await send(s.id, 'Und jetzt bitte kurz zusammenfassen.', [say('Kurz.')])
    expect(prefix(c.from)).toBe(start)
    expect(userTexts(c.from)).toContain('gehört nicht mehr dazu')
    const d = await send(s.id, 'Noch einmal kürzer bitte.', [say('Kurz.')])
    expect(prefix(d.from)).toBe(start)
    expect(userTexts(d.from).match(/gehört nicht mehr dazu/g)).toHaveLength(1)
    // Die Nachricht davor steht unveraendert im Verlauf: jede Anfrage verlaengert die vorige nur
    const msgs = (i: number): string[] => (sim.reqs[i]!.body as unknown as { messages: unknown[] }).messages.map((m) => JSON.stringify(m))
    const last = msgs(d.from)
    msgs(c.from).forEach((m, i) => expect(last[i]).toBe(m))
  })

  it('ein Ordner allein: kein Wort ueber Ordner im Prompt (wie bisher)', async () => {
    const s = createSession(app, 'auto', 'sim')
    const a = await send(s.id, 'Lies src/a.ts und erkläre die Datei.', [call('read_file', { path: 'src/a.ts' }), say('Ok.')])
    expect(prefix(a.from)).not.toContain('Weitere Ordner')
  })
})

describe('Nur lesen gilt auch fuer Befehle, die verpackt sind', () => {
  it('bash -c "…": laeuft nicht, der Ordner bleibt unberuehrt; ein unklarer Befehl fragt, auch nach „im ganzen Lauf erlauben“', async () => {
    const ds = join(app, '..', 'design-system')
    projektSpeichern({ name: 'Wetter', folders: [{ path: app, access: 'aendern' }, { path: ds, access: 'lesen' }] })
    const s = createSession(app, 'accept_edits', 'sim')
    const gefragt: string[] = []
    const alt = h.onEvent
    const r = send(s.id, 'Räume bitte auf und baue danach.', [
      call('run_command', { command: 'node -e 1' }),
      call('run_command', { command: 'bash -c "touch ../design-system/neu; rm ../design-system/farben.css"' }),
      call('run_command', { command: 'node -e 2' }),
      call('run_command', { command: `node -e "require('fs').writeFileSync('../design-system/neu','x')"` }), say('Fertig.')
    ], { mode: 'accept_edits' })
    const vorher = h.onEvent
    h.onEvent = (ch, p) => {
      vorher?.(ch, p)
      const e = p as RunEvent
      if (e?.type !== 'permission_request') return
      if (gefragt.length && !e.why) return // fuer den ganzen Lauf erlaubt: laeuft ohne Antwort weiter
      gefragt.push(String(e.call.arguments.command))
      const erste = gefragt.length === 1
      setTimeout(() => replyPermission({ runId: e.runId, callId: e.call.id, allow: erste, always: erste }), 5)
    }
    await r
    h.onEvent = alt
    expect(gefragt).toEqual(['node -e 1', `node -e "require('fs').writeFileSync('../design-system/neu','x')"`])
    expect(toolOut(s.id, 'run_command')[1]).toMatch(/nur zum Lesen da/)
    expect(existsSync(join(ds, 'neu'))).toBe(false)
    expect(existsSync(join(ds, 'farben.css'))).toBe(true)
  })
})
