// Welle 42: Chat-Titel „wie bei Claude“.
// 1. Ursache „Titel ändert sich nie“: Der Regel-Titel wurde nur gesetzt, solange der Chat „Neue Unterhaltung“ hiess. Begann ein Chat
//    mit „Hallo“/„Test“/„Mach weiter“ (oder nur Emoji/Anhang), blieb „Hallo“ bzw. „Neue Unterhaltung“ fuer immer - jede spaetere
//    Nachricht mit Thema wurde ignoriert (titleForSend sah nur die erste eigene Nachricht). Nachgestellt mit den echten Funktionen
//    (main/sessions + main/runs in einem Temp-Ordner, Renderer-Store gegen die Mock-API).
// 2. Titel-Handschlag: feste Regel im Systemprompt, die erste Antwort beginnt mit <titel>…</titel>; Harness schneidet das Tag aus
//    Strom und Speicher, setzt den Titel (einmal, nie bei umbenannten Chats) und haelt das KV-Praefix byte-gleich (titleTag).
// Nur erfundene Testdaten; Modell = lokaler Mock-Server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, ModelConfig, RunEvent, RunOptions, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '', channels: [] as string[], settings: null as unknown as Settings }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (channel: string) => { h.channels.push(channel) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], prewarm: false } }
  return {
    loadSettings: () => h.settings,
    saveSettings: (s: Settings) => s,
    dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
    writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) }
  }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: async () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }) }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { startRun, agent, waitForRun } from '../src/main/runs'
import { createSession, getSession, listSessions, renameSession } from '../src/main/sessions'
import { DEFAULT_TITLE, isWeakTitle, titleForSend } from '../src/core/title'
import { TITLE_RULE, TitleTagStream, cleanModelTitle, cutTitleTag, withTitleTag } from '../src/core/title-tag'
import { buildSystemPrompt } from '../src/core/prompts/system'
import { ForgeAgent } from '../src/core/agent'
import { toOpenAiMessages } from '../src/core/llm/openai-client'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { startMockServer, type MockServer } from './mock-server'
import { getState, setStateForTests, newSession, send, abortRun as storeAbort } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/core/types'
import { syncOpenTitle } from '../mobile/src/lib/sessions'

const listTitle = (id: string): string | undefined => listSessions().find((x) => x.id === id)?.title

beforeEach(async () => {
  h.dir = await mkdtemp(join(tmpdir(), 'forge-w42-'))
  h.channels.length = 0
  h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: true } }
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(h.dir, { recursive: true, force: true })
})

/** Agent-Stub: gibt Nutzer- und Assistenz-Nachricht aus (wie der echte Kern), optional ein model_title, dann done. */
function stubAgent(extra: (o: RunOptions, emit: (e: RunEvent) => void) => void = () => undefined): void {
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    onEvent({ type: 'message', runId: o.runId, message: { role: 'user', content: `${o.userInput}\n\n[Harness] Erkannte Stichwörter: keine`, createdAt: Date.now(), runId: o.runId } })
    extra(o, onEvent)
    onEvent({ type: 'message', runId: o.runId, message: { role: 'assistant', content: 'Erfundene Antwort', createdAt: Date.now() } })
    onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: 'Erfundene Antwort', verifyGreen: false })
  })
}

async function run(sessionId: string, userInput: string): Promise<void> {
  const r = startRun({ sessionId, userInput, mode: 'auto', model: 'm' })
  await waitForRun(r.runId, undefined, 10)
}

describe('Welle 42 Ursache: Titel ohne Thema blieb für immer', () => {
  it('Hauptprozess: „Hallo“ zuerst, dann eine echte Aufgabe -> der Titel wechselt (vorher blieb „Hallo“)', async () => {
    stubAgent()
    const s = createSession('', 'auto', 'm')
    await run(s.id, 'Hallo')
    expect(listTitle(s.id)).toBe(DEFAULT_TITLE) // Welle 74: ein Gruss ist kein Titel - zu lesen ist „Neuer Chat“
    h.channels.length = 0
    await run(s.id, 'Fix den Bug in parser.ts wo es beim Einlesen hakt')
    expect(listTitle(s.id)).toBe('Bug in parser.ts beheben')
    expect(h.channels).toContain('sessions:changed') // Fenster und App laden die Liste neu
  })
  it('Hauptprozess: nur Emoji bzw. „Test“ zuerst -> „Neuer Chat“ bleibt nicht stehen', async () => {
    stubAgent()
    const a = createSession('', 'auto', 'm')
    await run(a.id, '🙂')
    expect(listTitle(a.id)).toBe(DEFAULT_TITLE)
    await run(a.id, 'Wie funktioniert der Planer?')
    expect(listTitle(a.id)).toBe('Wie Planer funktioniert')
    const b = createSession('', 'auto', 'm')
    await run(b.id, 'test')
    await run(b.id, 'Schreib mir ein Snake-Spiel in Python')
    expect(listTitle(b.id)).toBe('Snake-Spiel in Python schreiben')
  })
  it('ein Titel mit Thema, ein umbenannter und ein Modell-Titel bleiben', () => {
    expect(titleForSend({ title: 'Parser reparieren', messages: [] }, 'Und jetzt was anderes')).toBeNull()
    expect(titleForSend({ title: 'Hallo', titleManual: true, messages: [] }, 'Wie funktioniert der Updater?')).toBeNull()
    expect(titleForSend({ title: 'Test', titleSource: 'model', messages: [] }, 'Wie funktioniert der Updater?')).toBeNull()
    expect(titleForSend({ title: 'Hallo', messages: [{ role: 'user', content: 'Hallo' }] }, 'Wie funktioniert der Updater?')).toBe('Wie Updater funktioniert')
  })
  it('isWeakTitle: Grüße, Tests, Fortsetzungen, Füllsätze', () => {
    for (const t of ['Hallo', 'Hi Forge', 'Test', 'Mach weiter', 'Weiter', 'Danke', 'Kurze Frage', DEFAULT_TITLE, '']) expect(isWeakTitle(t)).toBe(true)
    for (const t of ['Bug in parser.ts beheben', 'Snake-Spiel in Python', 'Wie funktioniert der Planer', 'Tool: PDF-Dateien analysieren']) expect(isWeakTitle(t)).toBe(false)
  })
  it('Renderer-Store (Entwurf -> erstes Senden „Hallo“ -> zweite Nachricht): Seitenleiste und offener Chat wechseln den Titel', async () => {
    const api = getApi()
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: null, draftCwd: null, activeRunId: null, sessions: await api.sessions.list() })
    await newSession()
    await send('Hallo')
    const id = getState().session!.id
    expect(getState().sessions.find((x) => x.id === id)?.title).toBe(DEFAULT_TITLE)
    for (const r of await api.runs.list()) if (r.status === 'running' || r.status === 'queued') await api.runs.abort(r.runId)
    if (getState().activeRunId) await storeAbort()
    setStateForTests({ activeRunId: null })
    await send('Fix den Bug in parser.ts wo es hakt')
    expect(getState().session?.title).toBe('Bug in parser.ts beheben')
    expect(getState().sessions.find((x) => x.id === id)?.title).toBe('Bug in parser.ts beheben')
    for (const r of await api.runs.list()) if (r.status === 'running' || r.status === 'queued') await api.runs.abort(r.runId)
    setStateForTests({ activeRunId: null })
  })
})

describe('Welle 42: Titel-Tag lesen', () => {
  const raw = '<titel>Snake-Spiel in Python</titel>\n\nHier ist der Plan für dein Spiel.'
  it('cutTitleTag: Titel, sauberer Text, Stück + Position; withTitleTag stellt das Original byte-gleich her', () => {
    const c = cutTitleTag(raw)!
    expect(c.title).toBe('Snake-Spiel in Python')
    expect(c.clean).toBe('Hier ist der Plan für dein Spiel.')
    expect(withTitleTag(c.clean, c.tags[0])).toBe(raw)
    const mid = 'Vorweg.\n<titel>„Login reparieren.“</titel> Rest'
    const m = cutTitleTag(mid)!
    expect(m.title).toBe('Login reparieren')
    expect(withTitleTag(m.clean, m.tags[0])).toBe(mid)
    // <title> zählt nur ganz vorn: später ist es eine Zeile aus einer Webseite und bleibt stehen (Gegenprüfung Welle 74)
    expect(cutTitleTag('<title>„Login reparieren.“</title> Rest')!.title).toBe('Login reparieren')
    expect(cutTitleTag('Vorweg.\n<title>Login</title> Rest')).toBeNull()
    expect(cutTitleTag('Antwort ohne Tag')).toBeNull()
    expect(cleanModelTitle('**Titel:** Ein sehr langer Titel, der weit über die erlaubte Länge eines Chat-Titels hinausgeht und gekürzt wird').length).toBeLessThanOrEqual(48)
  })
  it('Strom über Chunks verteilt (jede Teilung): Anzeige = sauberer Text, Titel erkannt', () => {
    const clean = cutTitleTag(raw)!.clean
    for (let size = 1; size <= 12; size++) {
      const f = new TitleTagStream()
      let out = ''
      for (let i = 0; i < raw.length; i += size) out += f.push(raw.slice(i, i + size))
      out += f.flush()
      expect(out).toBe(clean)
      expect(f.title).toBe('Snake-Spiel in Python')
    }
  })
  it('Strom ohne Tag bzw. mit anderem „<“ bleibt unverändert; ein Tag ohne Ende zählt bis zum Zeilenende', () => {
    for (const text of ['a < b und <div>x</div>', 'Nur Text', 'Ende mit <ti', 'Vor <titel']) {
      const f = new TitleTagStream()
      let out = ''
      for (let i = 0; i < text.length; i += 3) out += f.push(text.slice(i, i + 3))
      out += f.flush()
      expect(out).toBe(text)
      expect(f.title).toBeNull()
    }
  })
})

describe('Welle 42: Systemprompt', () => {
  it('Einstellung aus/fehlt -> Systemprompt byte-gleich wie vorher; an -> nur die feste Regel dazu, deterministisch', () => {
    const before = buildSystemPrompt('/erfunden/projekt', 'npm test', '', '', { stages: true })
    const off = buildSystemPrompt('/erfunden/projekt', 'npm test', '', '', { stages: true, modelTitle: false })
    const on = buildSystemPrompt('/erfunden/projekt', 'npm test', '', '', { stages: true, modelTitle: true })
    expect(off).toBe(before)
    expect(before).not.toContain('<titel>')
    expect(on).toBe(buildSystemPrompt('/erfunden/projekt', 'npm test', '', '', { stages: true, modelTitle: true }))
    expect(on.replace(TITLE_RULE, '')).toBe(before)
    expect(on).toContain('<titel>Ding und Tätigkeit in 2–6 Wörtern</titel>')
  })
})

describe('Welle 42: Titel-Handschlag im Agenten (Mock-Server)', () => {
  let srv: MockServer | null = null
  let cwd = ''
  let seq = 0
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'forge-w42a-'))
    await writeFile(join(cwd, 'beispiel.js'), 'function rechne(a, b) { return a + b }\nmodule.exports = { rechne }\n')
    resetKvRegistry()
    resetEngineRegistry()
  })
  afterEach(async () => {
    await srv?.close()
    srv = null
    await rm(cwd, { recursive: true, force: true })
  })
  const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
  const opts = (url: string, over: Partial<RunOptions> = {}): RunOptions => ({
    runId: `w42-${++seq}`, sessionId: 's-w42', cwd, mode: 'auto', messages: [], userInput: 'Was macht beispiel.js?', maxToolRounds: 10,
    commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: 'node -e "process.exit(0)"', model: cfg(url), modelTitle: true, ...over
  })
  async function runAgent(a: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
    const ev: RunEvent[] = []
    await a.startRun(o, (e) => ev.push(e))
    return ev
  }
  const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
  const tokens = (ev: RunEvent[], ch: 'content' | 'reasoning'): string => ev.filter((e) => e.type === 'token' && e.channel === ch).map((e) => (e as { text: string }).text).join('')
  const titles = (ev: RunEvent[]): string[] => ev.filter((e) => e.type === 'model_title').map((e) => (e as { title: string }).title)

  it('erste Antwort: Titel gemeldet, Tag nie in Anzeige/Speicher, Request 2 sendet die Antwort byte-gleich zur Modellausgabe', async () => {
    const first = '<titel>Rechenfunktion in beispiel.js</titel>\nDie Datei exportiert rechne(a, b), das die Summe liefert.'
    srv = await startMockServer([{ content: first }, { content: '<titel>Zweiter Titel</titel>\nGern, noch etwas?' }])
    const a = new ForgeAgent()
    const ev1 = await runAgent(a, opts(srv.url))
    expect(titles(ev1)).toEqual(['Rechenfunktion in beispiel.js'])
    expect(tokens(ev1, 'content')).not.toContain('titel')
    const stored = msgsOf(ev1).filter((m) => m.role === 'assistant')
    expect(stored.at(-1)!.content).toBe('Die Datei exportiert rechne(a, b), das die Summe liefert.')
    expect(stored.at(-1)!.titleTag).toBeTruthy()
    expect(tokens(ev1, 'content')).toBe(stored.at(-1)!.content) // Live-Anzeige = gespeicherte Nachricht (keine Dublette)
    expect(JSON.stringify(srv.requests[0].body.messages?.[0])).toContain('<titel>Ding und Tätigkeit in 2–6 Wörtern</titel>')
    // zweiter Lauf: gespeicherter Verlauf (wie aus der Session-JSON) -> der Server sieht die erste Antwort MIT Tag (KV-Praefix gueltig)
    const history = JSON.parse(JSON.stringify(msgsOf(ev1))) as ChatMessage[]
    const ev2 = await runAgent(a, opts(srv.url, { messages: history, userInput: 'Danke, und was fehlt noch?' }))
    const sent = srv.requests[1].body.messages as { role: string; content: string }[]
    expect(sent.filter((m) => m.role === 'assistant').map((m) => m.content)).toContain(first)
    // Praefix von Request 2 = Request 1 + erzeugte Antwort: System und erste Nutzer-Nachricht identisch
    expect(JSON.stringify(sent.slice(0, 2))).toBe(JSON.stringify((srv.requests[0].body.messages as unknown[]).slice(0, 2)))
    // zweite Antwort: Tag wird ausgeblendet und gemeldet - ob er gilt, entscheidet der Hauptprozess (unten)
    expect(titles(ev2)).toEqual(['Zweiter Titel'])
    expect(tokens(ev2, 'content')).toBe('Gern, noch etwas?')
    expect(msgsOf(ev2).filter((m) => m.role === 'assistant').at(-1)!.content).toBe('Gern, noch etwas?')
  })

  it('Tag im Denkteil: Titel erkannt, Denktext ohne Tag, mit keepReasoning wieder byte-gleich gesendet', async () => {
    srv = await startMockServer([{ reasoning: '<titel>Summe prüfen</titel>\nIch lese die Datei.', content: 'rechne addiert.' }])
    const ev = await runAgent(new ForgeAgent(), opts(srv.url))
    expect(titles(ev)).toEqual(['Summe prüfen'])
    expect(tokens(ev, 'reasoning')).toBe('Ich lese die Datei.')
    const m = msgsOf(ev).filter((x) => x.role === 'assistant').at(-1)!
    expect(m.reasoning).toBe('Ich lese die Datei.')
    const back = toOpenAiMessages([m], { keepReasoning: true }) as { reasoning_content?: string; content: string }[]
    expect(back[0].reasoning_content).toBe('<titel>Summe prüfen</titel>\nIch lese die Datei.')
    expect(back[0].content).toBe('rechne addiert.')
  })

  it('Tag in der Tool-Runde: Titel gemeldet, Runde 2 desselben Laufs sendet die Tool-Runde byte-gleich', async () => {
    const roundOne = '<titel>beispiel.js lesen</titel>\nIch schaue nach.'
    srv = await startMockServer([
      { content: roundOne, toolCalls: [{ name: 'read_file', arguments: { path: 'beispiel.js' } }] },
      { content: 'rechne addiert zwei Zahlen.' }
    ])
    const ev = await runAgent(new ForgeAgent(), opts(srv.url))
    expect(titles(ev)).toEqual(['beispiel.js lesen'])
    const sent = srv.requests[1].body.messages as { role: string; content: string }[]
    expect(sent.find((x) => x.role === 'assistant')!.content).toBe(roundOne)
    expect(tokens(ev, 'content')).not.toContain('<titel>')
  })

  it('ohne Tag: kein Titel, Antwort unverändert; Einstellung aus: Regel fehlt, Tag wird nicht ausgewertet', async () => {
    srv = await startMockServer([{ content: 'Nur eine Antwort.' }, { content: '<titel>X Y</titel>\nAntwort' }])
    const ev = await runAgent(new ForgeAgent(), opts(srv.url))
    expect(titles(ev)).toEqual([])
    expect(msgsOf(ev).filter((m) => m.role === 'assistant').at(-1)!.content).toBe('Nur eine Antwort.')
    const off = await runAgent(new ForgeAgent(), opts(srv.url, { modelTitle: false, sessionId: 's-w42-aus' }))
    expect(titles(off)).toEqual([])
    expect(JSON.stringify(srv.requests[1].body.messages?.[0])).not.toContain('<titel>')
  })
})

describe('Welle 42: Titel vom Modell im Hauptprozess (PC und App)', () => {
  it('model_title ersetzt den Regel-Titel einmal, meldet SESSIONS_CHANGED; ein zweiter Modell-Titel und spätere Nachrichten ändern nichts', async () => {
    stubAgent((o, emit) => emit({ type: 'model_title', runId: o.runId, title: 'Snake mit Highscore' }))
    const s = createSession('', 'auto', 'm')
    const r = startRun({ sessionId: s.id, userInput: 'Schreib mir ein Snake-Spiel in Python mit Highscore', mode: 'auto', model: 'm' })
    expect(r.title).toBe('Snake-Spiel in Python schreiben') // Regel-Titel sofort (Platzhalter)
    h.channels.length = 0
    await waitForRun(r.runId, undefined, 10)
    expect(listTitle(s.id)).toBe('Snake mit Highscore')
    expect(getSession(s.id).titleSource).toBe('model')
    expect(h.channels).toContain('sessions:changed')
    vi.restoreAllMocks()
    stubAgent((o, emit) => emit({ type: 'model_title', runId: o.runId, title: 'Ganz anderer Titel' }))
    await run(s.id, 'Hallo')
    expect(listTitle(s.id)).toBe('Snake mit Highscore')
  })
  it('umbenannter Chat bleibt, auch wenn das Modell einen Titel schickt', async () => {
    stubAgent((o, emit) => emit({ type: 'model_title', runId: o.runId, title: 'Modell-Titel' }))
    const s = createSession('', 'auto', 'm')
    renameSession(s.id, 'Mein Name')
    await run(s.id, 'Wie funktioniert der Planer?')
    expect(listTitle(s.id)).toBe('Mein Name')
  })
  it('App: neue Liste (SESSIONS_CHANGED) zieht den Titel des offenen Chats nach (Wisch im Kopf)', () => {
    const open = { id: 'a', title: 'Snake-Spiel in Python', messages: [] }
    const next = syncOpenTitle(open, [{ id: 'a', title: 'Snake mit Highscore', cwd: '/x', updatedAt: 1, messageCount: 2 }])
    expect(next?.title).toBe('Snake mit Highscore')
  })
  it('Einstellung ui.modelTitle geht an den Lauf (Standard an, aus = aus)', async () => {
    let seen: boolean | undefined
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      seen = o.modelTitle
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const s = createSession('', 'auto', 'm')
    await run(s.id, 'Wie funktioniert der Updater?')
    expect(seen).toBe(true)
    h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: false } }
    // Welle 46b: im bestehenden Chat bleibt der festgehaltene Wert (Prompt stabil), ein neuer Chat bekommt "aus"
    await run(s.id, 'Und Y?')
    expect(seen).toBe(true)
    const s2 = createSession('', 'auto', 'm')
    await run(s2.id, 'Wie funktioniert Z?')
    expect(seen).toBe(false)
  })
})
