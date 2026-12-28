// Welle 74: Chat-Titel in mehreren Anlaeufen - der ganze Weg mit echtem Agenten, echter Laufsteuerung und Mock-Server. Bewiesen wird vor allem:
// fuer einen Titel wird NIE etwas neu eingelesen (jede Anfrage eines Chats beginnt mit der vorigen, Byte fuer Byte). Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, RunEvent, Session, Settings, TitleChanged } from '../src/core/types'

const h = vi.hoisted(() => ({ ruf: {} as Record<string, (e: unknown, o: unknown) => Promise<unknown>>, dir: '', ev: [] as { channel: string; p: unknown }[], settings: null as unknown as Settings }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: (k: string, f: (e: unknown, o: unknown) => Promise<unknown>) => { h.ruf[k] = f } }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (channel: string, p: unknown) => { h.ev.push({ channel, p }) } }))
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
vi.mock('../src/main/services', () => ({ memoryStore: { recall: () => [], list: () => [] }, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) }, broadcast: (channel: string, p: unknown) => { h.ev.push({ channel, p }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: { listSources: () => [], search: async () => [] } }))
vi.mock('../src/main/skills', () => ({ skillsApi: { list: () => [], load: () => null } }))
vi.mock('../src/main/attachments', () => ({ readAttachments: async () => [] }))
vi.mock('../src/main/backups', () => ({ backupStore: () => undefined, backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }) }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { abortRun, agent, retitleSession, startRun, waitForRun } from '../src/main/runs'
import { appendMessages, createSession, flushSessions, forkSession, getSession, listSessions, renameSession, replaceMessages, saveSession, truncateSession } from '../src/main/sessions'
import { sessionToMarkdown } from '../src/main/fork'
import { DEFAULT_TITLE, mitNachfrage } from '../src/core/title'
import { registerRewindIpc } from '../src/main/rewind'
import { summarize } from '../src/core/context/compressor'
import { TitleTagStream, cutTitleTag, takeTitleTags, withTitleTag } from '../src/core/title-tag'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { buildItems } from '../src/renderer/src/components/ChatView'
import { planOffen } from '../src/renderer/src/components/eingabe/Dock'
import { stuecke } from '../mobile/src/lib/stuecke'

let srv: MockServer
let cwd = ''
beforeEach(async () => {
  h.dir = await mkdtemp(join(tmpdir(), 'forge-w74t-'))
  cwd = await mkdtemp(join(tmpdir(), 'forge-w74t-p-'))
  await writeFile(join(cwd, 'beispiel.js'), 'module.exports = 1\n')
  h.ev.length = 0
  resetKvRegistry()
  resetEngineRegistry()
  srv = await startMockServer([])
  h.settings = { ...h.settings, model: { ...h.settings.model, baseUrl: srv.url, model: 'Qwen3.8-27B-lokal', contextWindow: 98304 }, ui: { ...h.settings.ui, modelTitle: true }, agent: { ...h.settings.agent, autoLearn: false, scout: false } }
})
afterEach(async () => {
  vi.restoreAllMocks()
  await srv.close()
  flushSessions({ forget: true })
  await rm(h.dir, { recursive: true, force: true })
  await rm(cwd, { recursive: true, force: true })
})

const chat = (): Session => createSession(cwd, 'auto', 'Qwen3.8-27B-lokal')
const titel = (id: string): string => listSessions().find((x) => x.id === id)!.title
const wechsel = (): TitleChanged[] => h.ev.filter((e) => e.channel === 'session:title').map((e) => e.p as TitleChanged)
type Msg = { role: string; content: string }
const anfragen = (): Msg[][] => srv.requests.filter((r) => Array.isArray(r.body.messages)).map((r) => r.body.messages as unknown as Msg[])
const istFrage = (m: Msg[]): boolean => m[m.length - 1]!.content.includes('[Harness] Gib diesem Chat einen Titel')

/** Ein Auftrag samt allem, was danach noch angehaengt wird. */
async function lauf(id: string, text: string, ...turns: MockTurn[]): Promise<void> {
  // Auftraege enden mit „## Fertig“ (sonst fragt der Harness nach einem Werkzeug); die Antwort auf die Nachfrage bleibt, wie sie ist
  srv.push(...turns.map((t) => (t.content && !t.toolCalls && !/^<titel>[^\n]*$|## Fertig/.test(t.content) ? { ...t, content: `${t.content}\n\n## Fertig\nErledigt.` } : t)))
  const r = startRun({ sessionId: id, userInput: text, mode: 'auto', model: 'Qwen3.8-27B-lokal' })
  const sum = await waitForRun(r.runId, undefined, 5)
  if (sum?.status === 'error') throw new Error(JSON.stringify(h.ev.filter((e) => (e.p as { type?: string })?.type === 'error')))
  await fertig(r.runId)
}
/** Warten, bis der Agent auch die Nachfrage hinter sich hat. */
async function fertig(runId: string): Promise<void> {
  await vi.waitFor(() => expect((agent as unknown as { runs: Map<string, unknown> }).runs.has(runId)).toBe(false), { timeout: 4000, interval: 5 })
}

/**
 * Der Beweis: Jede Anfrage beginnt mit der vorigen (System, Werkzeuge, alle Nachrichten gleich), dahinter steht als Erstes genau das, was das
 * Modell geantwortet hat, und dann nur Neues. Der Server liest also nichts zweimal.
 */
function nichtsNeuGelesen(): void {
  const r = srv.requests.filter((x) => Array.isArray(x.body.messages))
  for (let i = 1; i < r.length; i++) {
    const vor = r[i - 1]!
    const a = vor.body.messages as unknown as Msg[]
    const b = r[i]!.body.messages as unknown as Msg[]
    expect(JSON.stringify(r[i]!.body.tools)).toBe(JSON.stringify(vor.body.tools))
    expect(JSON.stringify(b.slice(0, a.length))).toBe(JSON.stringify(a))
    expect(b[a.length]!.role).toBe('assistant')
    expect(b[a.length]!.content).toBe(vor.turn?.content ?? '')
  }
}

const ANTWORT = '## Fertig\nHier ist der erste Entwurf.'
const TITEL = { content: '<titel>Ausgaben-App bauen</titel>' }
const APP = 'kannst du mir mal ne app bauen wo ich meine ausgaben eintragen kann'

describe('Titel in mehreren Anläufen', () => {
  it('1. Tag gleich in der ersten Antwort: keine Nachfrage, Titel sofort, ein Ereignis je Wechsel', async () => {
    const s = chat()
    await lauf(s.id, APP, { content: `<titel>Ausgaben-App bauen</titel>\n${ANTWORT}` })
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
    expect(anfragen()).toHaveLength(1)
    expect(wechsel()).toEqual([
      { sessionId: s.id, from: 'Neuer Chat', to: 'App: Ausgaben eintragen', by: 'forge' },
      { sessionId: s.id, from: 'App: Ausgaben eintragen', to: 'Ausgaben-App bauen', by: 'forge' }
    ])
    await lauf(s.id, 'jetzt noch ein export als csv', { content: 'Eingebaut.' })
    expect(anfragen()).toHaveLength(2)
    nichtsNeuGelesen()
  })

  it('2. beginnt mit einem Werkzeug und vergisst das Tag: eine Nachfrage hinten, danach geht es ohne Neu-Einlesen weiter', async () => {
    const s = chat()
    await lauf(s.id, APP, { toolCalls: [{ name: 'read_file', arguments: { path: 'beispiel.js' } }] }, { content: ANTWORT }, TITEL)
    const a = anfragen()
    expect(a).toHaveLength(3)
    expect(istFrage(a[2]!)).toBe(true)
    expect(srv.requests.at(-1)!.body.max_tokens).toBeLessThanOrEqual(100)
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
    await lauf(s.id, 'mach die farben anders', { content: 'Sind geändert.' })
    expect(anfragen()).toHaveLength(4) // keine zweite Nachfrage
    nichtsNeuGelesen()
    // rund 60 neue Tokens, mehr nicht
    expect(JSON.stringify(a[2]!.at(-1)).length).toBeLessThan(320)
  })

  it('… und so sieht es der Server: kein Token des Verlaufs doppelt (gemessen am Zwischenspeicher des Mock-Servers)', async () => {
    const lang = 'Eine längere Antwort. '.repeat(150)
    const s = chat()
    await lauf(s.id, APP, { content: lang }, TITEL)
    await lauf(s.id, 'und weiter', { content: 'Ja.' })
    const t = getSession(s.id).stats!.cacheHistory!.at(-1)!
    // neu gelesen: hoechstens Nachfrage, ihre Antwort und die neue Nachricht samt Hinweisen - nie die 800 Tokens der Antwort davor
    expect(t.promptEvalTokens!).toBeLessThan(400)
    nichtsNeuGelesen()
  })

  it('… auch bei Chat-Vorlagen, die altes Nachdenken wegwerfen: mit Titel wird nicht mehr neu gelesen als ohne', async () => {
    const denk = 'Ich überlege mir das ganz genau. '.repeat(15)
    const neuGelesen = async (selbstBenannt: boolean): Promise<number> => {
      h.ev.length = 0
      const s = chat()
      if (selbstBenannt) renameSession(s.id, 'Mein Name')
      const t = (x: MockTurn): MockTurn => ({ thinkTemplate: true, reasoning: denk, ...x })
      await lauf(s.id, APP, t({ toolCalls: [{ name: 'read_file', arguments: { path: 'beispiel.js' } }] }), t({ content: ANTWORT }), ...(selbstBenannt ? [] : [t({ ...TITEL, reasoning: undefined })]))
      await lauf(s.id, 'mach die farben anders', t({ content: 'Sind geändert.' }))
      await lauf(s.id, 'und noch ein export als csv', t({ content: 'Eingebaut.' }))
      type R = { newTokens: number; rereadTokens: number }
      const letzte = new Map<string, R[]>()
      for (const e of h.ev) { const p = e.p as { runId?: string; telemetry?: { requests?: R[] } } | null; if (p?.runId && p.telemetry?.requests) letzte.set(p.runId, p.telemetry.requests) }
      return [...letzte.values()].flat().reduce((n, r) => n + r.newTokens + r.rereadTokens, 0) // alles, was der Server nicht aus dem Speicher nahm
    }
    await neuGelesen(true) // System und Werkzeuge liest der Server beim ersten Chat
    const ohne = await neuGelesen(true)
    const mit = await neuGelesen(false)
    expect(titel(listSessions()[0]!.id)).toBe('Ausgaben-App bauen')
    expect(mit).toBeGreaterThan(ohne) // die Messung sieht die Nachfrage …
    expect(mit - ohne).toBeLessThan(150) // … und nur sie selbst samt Antwort kommt dazu
  })

  it('3. unbrauchbare Titel („Hilfe beim Projekt“) zählen nicht: Nachfrage, nächster Versuch nach dem nächsten Lauf, höchstens drei', async () => {
    const s = chat()
    await lauf(s.id, 'hier passiert auch sehr lange nichts bis ich das mal anstoße', { content: `<titel>Hilfe beim Projekt</titel>\n${ANTWORT}` }, { content: '<titel>Benutzeranfrage</titel>' })
    expect(titel(s.id)).toBe(DEFAULT_TITLE)
    await lauf(s.id, 'immer noch so', { content: 'Ich sehe nach.' }, { content: '<titel>Problem lösen</titel>' })
    expect(anfragen().at(-1)!.at(-1)!.content).toContain('Nenne das Ding beim Namen')
    await lauf(s.id, 'wieder', { content: 'Moment.' }, { content: '<titel></titel>' })
    const n = anfragen().length
    await lauf(s.id, 'und jetzt auch', { content: 'Gut.' })
    expect(anfragen()).toHaveLength(n + 1) // nach drei vergeblichen Nachfragen ist Schluss
    nichtsNeuGelesen()
    expect(titel(s.id)).toBe(DEFAULT_TITLE)
  })

  it('4. erst Plaudern: „Neuer Chat“, keine Nachfrage; die erste Nachricht mit Thema benennt den Chat', async () => {
    const s = chat()
    await lauf(s.id, 'moin', { content: '<titel>Begrüßung am Morgen</titel>\nMoin! Was steht an?' })
    expect(titel(s.id)).toBe(DEFAULT_TITLE)
    expect(anfragen()).toHaveLength(1)
    await lauf(s.id, 'bau mir tetris in python', { content: ANTWORT }, { content: '<titel>Tetris in Python</titel>' })
    expect(titel(s.id)).toBe('Tetris in Python')
    nichtsNeuGelesen()
  })

  it('5. selbst umbenannt: nie wieder angefasst - auch wenn das Umbenennen mitten im Lauf kam', async () => {
    const s = chat()
    srv.push({ content: ANTWORT, delayMs: 60 })
    const r = startRun({ sessionId: s.id, userInput: APP, mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    renameSession(s.id, 'Mein Name')
    await waitForRun(r.runId, undefined, 5)
    await fertig(r.runId)
    expect(titel(s.id)).toBe('Mein Name')
    expect(anfragen()).toHaveLength(1)
    await lauf(s.id, 'weiter gehts mit der tabelle', { content: '<titel>Tabelle ausbauen</titel>\nGern.' })
    expect(titel(s.id)).toBe('Mein Name')
    nichtsNeuGelesen()
  })

  it('6. zwei Chats nacheinander in der Schlange: die Nachfrage gehört zum ersten und kommt vor dem zweiten', async () => {
    const a = chat()
    const b = chat()
    srv.push({ content: ANTWORT, delayMs: 30 }, TITEL, { content: '## Fertig\nZweite Antwort.' }, { content: '<titel>Regex für Datum</titel>' })
    const r1 = startRun({ sessionId: a.id, userInput: APP, mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    const r2 = startRun({ sessionId: b.id, userInput: 'ich brauch ne regex für ein datum', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await waitForRun(r2.runId, undefined, 5)
    await fertig(r2.runId)
    expect(r1.runId).not.toBe(r2.runId)
    expect(anfragen().map(istFrage)).toEqual([false, true, false, true])
    expect(titel(a.id)).toBe('Ausgaben-App bauen')
    expect(titel(b.id)).toBe('Regex für Datum')
  })

  it('7. eine Nachricht während der Nachfrage wartet diese Sekunde; Reihenfolge und Anfang bleiben', async () => {
    const s = chat()
    srv.push({ content: ANTWORT }, { ...TITEL, delayMs: 120 }, { content: '## Fertig\nZweite Antwort.' })
    const r1 = startRun({ sessionId: s.id, userInput: APP, mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await waitForRun(r1.runId, undefined, 2)
    await vi.waitFor(() => expect(anfragen()).toHaveLength(2), { interval: 2 })
    const r2 = startRun({ sessionId: s.id, userInput: 'und noch ein diagramm dazu', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await waitForRun(r2.runId, undefined, 5)
    await fertig(r2.runId)
    const m = getSession(s.id).messages
    const frage = m.findIndex((x) => x.hidden === 'title')
    expect(m[frage + 1]!.hidden).toBe('title')
    expect(m[frage + 2]!.content).toContain('und noch ein diagramm dazu')
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
    nichtsNeuGelesen()
  })

  it('8. Stopp in der ersten Antwort: keine Nachfrage; der nächste Lauf holt den Titel nach', async () => {
    const s = chat()
    srv.push({ content: 'Ich fange an und schreibe sehr lange '.repeat(20), chunkDelayMs: 20 })
    const r = startRun({ sessionId: s.id, userInput: APP, mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await vi.waitFor(() => expect(h.ev.some((e) => e.channel === 'run:event' && (e.p as RunEvent).type === 'token')).toBe(true), { timeout: 4000, interval: 5 })
    abortRun(r.runId)
    await waitForRun(r.runId, undefined, 5)
    await fertig(r.runId)
    expect(anfragen()).toHaveLength(1)
    expect(titel(s.id)).toBe('App: Ausgaben eintragen')
    await lauf(s.id, 'nochmal bitte', { content: ANTWORT }, TITEL)
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
  })

  it('9. Forge zwischendurch neu gestartet: der vorläufige Titel bleibt vorläufig, der Verlauf bleibt byte-gleich', async () => {
    const s = chat()
    h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: true } }
    await lauf(s.id, APP, { content: ANTWORT }, { status: 500, errorBody: { error: { message: 'erfundener Fehler' } } })
    expect(titel(s.id)).toBe('App: Ausgaben eintragen')
    flushSessions({ forget: true })
    ;(agent as unknown as { views: Map<string, unknown> }).views?.clear?.()
    await lauf(s.id, 'jetzt noch ein export als csv', { content: 'Eingebaut.' }, TITEL)
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
    flushSessions({ forget: true })
    await lauf(s.id, 'und die farben dunkler', { content: 'Fertig.' })
    const a = anfragen()
    expect(JSON.stringify(a.at(-1)!.slice(0, a.at(-2)!.length))).toBe(JSON.stringify(a.at(-2)))
    expect(a.at(-1)![a.at(-2)!.length]!.content).toBe(TITEL.content)
  })

  it('10. Einstellung „Chat-Titel vom Modell“ aus: keine Regel, keine Nachfrage, der eigene Titel bleibt', async () => {
    h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: false } }
    const s = chat()
    await lauf(s.id, APP, { content: ANTWORT })
    expect(anfragen()).toHaveLength(1)
    expect(titel(s.id)).toBe('App: Ausgaben eintragen')
  })

  it('11. alter Chat ohne Feld: Titel aus den eigenen Worten gilt als vorläufig, ein selbst gewählter nicht', async () => {
    const alt = chat()
    const text = 'der drucker im büro druckt nur noch leere seiten seit dem update'
    const o = getSession(alt.id)
    o.title = 'Der drucker im büro druckt nur noch leere seiten seit…'
    o.messages = [{ role: 'user', content: text, createdAt: 1 }, { role: 'assistant', content: 'Welches Modell?', createdAt: 2 }]
    saveSession(o)
    await lauf(alt.id, 'ein laserdrucker', { content: 'Dann so.' }, { content: '<titel>Drucker druckt leere Seiten</titel>' })
    expect(titel(alt.id)).toBe('Drucker druckt leere Seiten')
    const eigen = chat()
    const e = getSession(eigen.id)
    e.title = 'Büro'
    e.messages = [{ role: 'user', content: 'bau mir tetris', createdAt: 1 }, { role: 'assistant', content: 'Gern.', createdAt: 2 }]
    saveSession(e)
    const n = anfragen().length
    await lauf(eigen.id, 'und jetzt mit highscore', { content: 'Ja.' })
    expect(anfragen()).toHaveLength(n + 1)
    expect(titel(eigen.id)).toBe('Büro')
  })
})

describe('Titel passt nicht mehr: einmal schärfen', () => {
  it('erste echte Arbeit nach lauter Fragen fragt einmal nach - danach nie wieder', async () => {
    const s = chat()
    await lauf(s.id, 'was ist der unterschied zwischen rust und go', { content: '<titel>Unterschied zwischen Rust und Go</titel>\nBeide sind schnell.' })
    await lauf(s.id, 'ok dann schreib mir eine kleine notiz app', { toolCalls: [{ name: 'write_file', arguments: { path: 'notiz.js', content: 'module.exports = 2\n' } }] }, { content: '## Fertig\nGeändert: notiz.js' }, { content: '<titel>Notiz-App schreiben</titel>' })
    await vi.waitFor(() => expect(titel(s.id)).toBe('Notiz-App schreiben'))
    const fragen = anfragen().filter(istFrage).length
    expect(fragen).toBe(1)
    await lauf(s.id, 'erzähl mir was über pinguine', { content: 'Pinguine schwimmen.' })
    await lauf(s.id, 'und wie schwer werden kaiserpinguine', { content: 'Bis 40 kg.' })
    await lauf(s.id, 'wie lange tauchen die vögel', { content: '20 Minuten.' })
    expect(anfragen().filter(istFrage)).toHaveLength(1) // nie hin und her
    nichtsNeuGelesen() // auch, wenn die Nachfrage hinter einem Prüf-Ergebnis steht
    expect(titel(s.id)).toBe('Notiz-App schreiben')
  })
  it('kein Wort des Titels in den letzten drei eigenen Nachrichten und Antworten: einmal nachfragen; „passt noch“ ändert nichts', async () => {
    const s = chat()
    await lauf(s.id, 'was ist der unterschied zwischen rust und go', { content: '<titel>Unterschied zwischen Rust und Go</titel>\nBeide sind schnell.' })
    await lauf(s.id, 'erzähl mir was über pinguine', { content: 'Pinguine schwimmen.' })
    await lauf(s.id, 'und wie schwer werden kaiserpinguine', { content: 'Bis 40 kg.' })
    expect(anfragen().filter(istFrage)).toHaveLength(0)
    await lauf(s.id, 'wie lange tauchen die vögel', { content: '20 Minuten.' }, { content: '<titel>Pinguine erklären</titel>' })
    expect(titel(s.id)).toBe('Pinguine erklären')
    nichtsNeuGelesen()
  })
  it('Abzweig: „<Titel> (Abzweig)“ bleibt, bis er ein eigenes Thema hat', async () => {
    const s = chat()
    await lauf(s.id, APP, { content: `<titel>Ausgaben-App bauen</titel>\n${ANTWORT}` })
    const f = forkSession(s.id, getSession(s.id).messages.length)
    expect(f.title).toBe('Ausgaben-App bauen (Abzweig)')
    await lauf(f.id, 'mach das diagramm für die ausgaben runder', { content: 'Rund.' })
    expect(titel(f.id)).toBe('Ausgaben-App bauen (Abzweig)')
    await lauf(f.id, 'erzähl mir was über pinguine', { content: 'Pinguine schwimmen.' })
    await lauf(f.id, 'und wie schwer werden kaiserpinguine', { content: 'Bis 40 kg.' })
    await lauf(f.id, 'wie lange tauchen die vögel', { content: '20 Minuten.' }, { content: '<titel>Pinguine erklären</titel>' })
    expect(titel(f.id)).toBe('Pinguine erklären')
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
  })
})

describe('Arbeit gleich im ersten Auftrag', () => {
  it('Titel und erste Änderung in derselben Antwort: der Titel meint schon diese Arbeit - keine Nachfrage, auch nicht beim nächsten Auftrag', async () => {
    const s = chat()
    const schreib = (inhalt: string, content = ''): MockTurn => ({ content, toolCalls: [{ name: 'write_file', arguments: { path: 'notiz.js', content: inhalt } }] })
    await lauf(s.id, 'schreib mir eine kleine notiz app', schreib('module.exports = 2\n', '<titel>Notiz-App schreiben</titel>\n'), { content: '## Fertig\nGeändert: notiz.js' })
    await lauf(s.id, 'jetzt noch mit suche', schreib('module.exports = 3\n'), { content: '## Fertig\nGeändert: notiz.js' })
    expect(anfragen().filter(istFrage)).toHaveLength(0)
    expect(titel(s.id)).toBe('Notiz-App schreiben')
  })
})

describe('„Titel neu finden“ (Rechtsklick)', () => {
  it('Server hat den Chat noch im Speicher: sofort, nur angehängt, auch bei eigenem Namen', async () => {
    const s = chat()
    await lauf(s.id, APP, { content: `<titel>Ausgaben-App bauen</titel>\n${ANTWORT}` })
    renameSession(s.id, 'Mein Name')
    srv.push({ content: '<titel>Ausgaben mit Monatsübersicht</titel>' })
    expect(await retitleSession(s.id)).toEqual({ state: 'neu', title: 'Ausgaben mit Monatsübersicht' })
    expect(getSession(s.id).titleManual).toBeUndefined()
    await lauf(s.id, 'jetzt noch ein export als csv', { content: 'Eingebaut.' })
    nichtsNeuGelesen()
  })
  it('Server hat inzwischen einen anderen Chat: nichts senden, nach der nächsten Antwort in diesem Chat', async () => {
    const a = chat()
    await lauf(a.id, APP, { content: `<titel>Ausgaben-App bauen</titel>\n${ANTWORT}` })
    const b = chat()
    await lauf(b.id, 'bau mir tetris in python', { content: '<titel>Tetris in Python</titel>\nGern.' })
    const n = anfragen().length
    expect((await retitleSession(a.id)).state).toBe('spaeter')
    expect(anfragen()).toHaveLength(n)
    await lauf(a.id, 'jetzt noch ein export als csv', { content: 'Eingebaut.' }, { content: '<titel>Ausgaben als CSV exportieren</titel>' })
    expect(titel(a.id)).toBe('Ausgaben als CSV exportieren')
    expect(getSession(a.id).titleState?.want).toBeUndefined()
  })
  it('leerer Chat bzw. nur Gruß: sagt, dass es noch kein Thema gibt', async () => {
    const s = chat()
    expect((await retitleSession(s.id)).state).toBe('leer')
    appendMessages(s.id, [{ role: 'user', content: 'moin', createdAt: 1 }], null)
    expect((await retitleSession(s.id)).state).toBe('leer')
    expect(anfragen()).toHaveLength(0)
  })
})

describe('Die Nachfrage ist nirgends zu sehen', () => {
  it('Chat am PC und in der App, Export, Zähler, Strom - nur im Verlauf für das Modell', async () => {
    const s = chat()
    await lauf(s.id, APP, { content: ANTWORT }, TITEL)
    const x = getSession(s.id)
    const versteckt = x.messages.filter((m) => m.hidden)
    expect(versteckt.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(versteckt[1]!.content).toBe('')
    expect(JSON.stringify(buildItems(x.messages, true))).not.toMatch(/Gib diesem Chat|<titel>/)
    expect(JSON.stringify(stuecke({ messages: x.messages as never }))).not.toMatch(/Gib diesem Chat|<titel>/)
    expect(sessionToMarkdown(x)).not.toMatch(/Gib diesem Chat|<titel>/)
    expect(listSessions().find((y) => y.id === s.id)!.messageCount).toBe(x.messages.length - 2)
    const strom = h.ev.filter((e) => e.channel === 'run:event').map((e) => e.p as RunEvent)
    expect(strom.some((e) => e.type === 'token' && /titel|Gib diesem/i.test(e.text))).toBe(false)
    expect(strom.filter((e) => e.type === 'model_title')).toHaveLength(0)
    expect(strom.filter((e) => e.type === 'title_exchange')).toHaveLength(1)
  })
  it('mitNachfrage: vor eine inzwischen geschickte eigene Nachricht, doppelte Ereignisse ändern nichts', () => {
    const m = (role: 'user' | 'assistant', content: string, x: object = {}): ChatMessage => ({ role, content, createdAt: content.length, ...x })
    const alt = [m('user', 'eins', { runId: 'r' }), m('assistant', 'zwei'), m('user', 'gerade geschickt')]
    const neu = [m('user', '[Harness] Gib', { hidden: 'title' }), m('assistant', '', { hidden: 'title' })]
    const r = mitNachfrage(alt, neu)
    expect(r.map((x) => x.content)).toEqual(['eins', 'zwei', '[Harness] Gib', '', 'gerade geschickt'])
    expect(mitNachfrage(r, neu)).toBe(r)
  })
})

describe('Titel-Tag: überall erkannt, nie zu sehen', () => {
  const strom = (text: string, size: number, denken = false): { out: string; title: string | null } => {
    const f = new TitleTagStream(denken)
    let out = ''
    for (let i = 0; i < text.length; i += size) out += f.push(text.slice(i, i + size))
    return { out: out + f.flush(), title: f.title }
  }
  const FAELLE: [string, string, string][] = [
    ['<titel>Farben ändern</titel>\nGern.', 'Gern.', 'Farben ändern'],
    ['Vorweg.\n<Titel> „Farben ändern“. </Titel>\n\nGern.', 'Vorweg.\nGern.', 'Farben ändern'],
    ['<titel>Farben ändern\nGern.', 'Gern.', 'Farben ändern'], // Ende vergessen
    ['<titel>\nFarben ändern\n</titel>\nGern.', 'Gern.', 'Farben ändern'],
    ['Gern.\n<titel>Farben ändern', 'Gern.\n', 'Farben ändern'],
    ['<title>Farben ändern</title> Gern.', 'Gern.', 'Farben ändern'],
    ['<titel>Farben ändern</titel>\nGern.\n<titel>Noch einer</titel>\nEnde', 'Gern.\nEnde', 'Farben ändern'],
    ['<titel></titel>Gern.', 'Gern.', ''],
    ['a < b und <div>x</div> und <ti', 'a < b und <div>x</div> und <ti', '-'],
    ['```html\n<html><title>Café</title></html>\n```\nFertig', '```html\n<html><title>Café</title></html>\n```\nFertig', '-'],
    ['Setze `<titel>` in den Kopf.', 'Setze `<titel>` in den Kopf.', '-'],
    ['<!doctype html>\n<title>Café</title>', '<!doctype html>\n<title>Café</title>', '-'],
    ['Gern! <titel>Farben ändern</titel>\nIch fange an.', 'Gern! Ich fange an.', 'Farben ändern'],
    ['<titel>Ding und Tätigkeit in 2–6 Wörtern</titel>\n<titel>Farben ändern</titel>\nGern.', 'Gern.', 'Farben ändern'], // Regel abgeschrieben, dann richtig
    // Echte Zeilen einer Webseite oder XML-Datei, ohne Code-Zaun: sie gehoeren zur Antwort
    ...[
      'Füge diese Zeile in den Kopf der Seite ein:\n<title>Café Sonne</title>\nund speichere.',
      'So geht es.\n\n    <title>Café Sonne</title>\n    <p>Hallo</p>',
      '    <title>Café Sonne</title>\nist die Zeile.',
      'Der Kopf der Seite\n<meta charset="utf-8">\n<title>Café Sonne</title>',
      '<title>Café Sonne</title>\n<meta charset="utf-8">',
      '<buch>\n<titel>Faust eins</titel>\n<autor>Goethe</autor>\n</buch>',
      '<buch>\n  <titel>Faust eins</titel>\n</buch>',
      'Ändere in der Datei diese Zeile:\n<titel>Faust eins</titel>\nund speichere.',
      'Im Element <titel>Faust eins</titel> steht der Name.',
      'Mit <titel> beginnt die Zeile. Danach kommt der Text.'
    ].map((x): [string, string, string] => [x, x, '-'])
  ]
  it('jede Teilung in Stücke: Anzeige = gespeicherter Text; zurückgesetzt ist es Byte für Byte die Modellausgabe', () => {
    for (const [roh, sauber, t] of FAELLE) {
      const c = cutTitleTag(roh)
      expect(c?.clean ?? roh).toBe(sauber)
      expect(c ? c.title : '-').toBe(t)
      for (let n = 1; n <= 14; n++) expect(strom(roh, n)).toEqual({ out: sauber, title: t === '-' ? null : t })
      const k = takeTitleTags(roh, `Denken.\n${roh}`)
      for (let n = 1; n <= 14; n++) expect(strom(`Denken.\n${roh}`, n, true).out).toBe(k.reasoning)
      expect(withTitleTag(k.content, k.titleTag)).toBe(roh)
      expect(withTitleTag(k.reasoning, k.titleTag, 'reasoning')).toBe(`Denken.\n${roh}`)
    }
  })
  it('Tag im Denktext bzw. über Stücke verteilt, im echten Lauf', async () => {
    const s = chat()
    await lauf(s.id, APP, { reasoning: '<titel>Ausgaben-App bauen</titel>\nIch überlege.', content: ANTWORT, chunkDelayMs: 1 })
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
    expect(anfragen()).toHaveLength(1)
    expect(getSession(s.id).messages.at(-1)!.reasoning).toBe('Ich überlege.')
  })
})

describe('Gegenprüfung: was schiefging', () => {
  const REGEL = 'Ding und Tätigkeit in 2–6 Wörtern'
  it('Regel im Denktext zitiert, dann ein Werkzeug ohne Tag: der Platzhalter wird nie zum Titel, die Nachfrage holt den richtigen', async () => {
    const s = chat()
    const denk = `Ich soll meine erste Antwort mit <titel>${REGEL}</titel> beginnen. Also lese ich zuerst.`
    await lauf(s.id, APP, { reasoning: denk, toolCalls: [{ name: 'read_file', arguments: { path: 'beispiel.js' } }] }, { content: ANTWORT }, TITEL)
    expect(wechsel().map((w) => w.to)).toEqual(['App: Ausgaben eintragen', 'Ausgaben-App bauen'])
    expect(getSession(s.id).messages.find((m) => m.toolCalls)!.reasoning).toBe(denk) // nichts fehlt in der Anzeige
    nichtsNeuGelesen()
  })
  it('… auch wenn sie allein in einer Zeile steht; ein offenes <titel> mitten im Denksatz schneidet nichts weg', async () => {
    const s = chat()
    await lauf(s.id, APP, { reasoning: `Die Regel lautet\n<titel>${REGEL}</titel>\nGut.`, toolCalls: [{ name: 'read_file', arguments: { path: 'beispiel.js' } }] }, { content: ANTWORT }, TITEL)
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
    const offen = 'The answer must start with a <titel> line. Then read the file.'
    expect(takeTitleTags('Gern.', offen)).toEqual({ content: 'Gern.', reasoning: offen, title: '' })
    expect(takeTitleTags('Gern.', '<titel>Farben ändern\nDann lesen.').title).toBe('') // im Denktext nur geschlossen
    expect(takeTitleTags('Gern.', 'Ich nehme das.\n<titel>Farben ändern</titel>\nDann lesen.')).toMatchObject({ reasoning: 'Ich nehme das.\nDann lesen.', title: 'Farben ändern' })
  })

  it('Plan ohne Tag, dahinter die versteckte Nachfrage: die Karte „Umsetzen / Ändern“ bleibt', async () => {
    const s = chat()
    srv.push({ content: '## Plan\n1. Tabelle anlegen\n2. Formular bauen\n3. Übersicht zeigen' }, TITEL)
    const r = startRun({ sessionId: s.id, userInput: APP, mode: 'plan', model: 'Qwen3.8-27B-lokal' })
    await waitForRun(r.runId, undefined, 5)
    await fertig(r.runId)
    const x = getSession(s.id)
    expect(x.messages.at(-1)!.hidden).toBe('title')
    const runs = [{ runId: r.runId, sessionId: s.id, startedAt: 1, status: 'success', mode: 'plan' }]
    expect(planOffen({ session: x, runs, activeRunId: null } as never)).toBe(true)
    expect(planOffen({ session: { ...x, messages: x.messages.filter((m) => !m.hidden) }, runs, activeRunId: null } as never)).toBe(true)
  })

  it('der Server hängt bei der Nachfrage: die nächste Nachricht geht nach spätestens rund 3 s hinaus', async () => {
    const s = chat()
    srv.push({ content: ANTWORT }, { stallMs: -1 }, { content: '## Fertig\nZweite Antwort.' })
    const r1 = startRun({ sessionId: s.id, userInput: APP, mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await waitForRun(r1.runId, undefined, 2)
    await vi.waitFor(() => expect(anfragen()).toHaveLength(2), { interval: 2 })
    const t0 = Date.now()
    const r2 = startRun({ sessionId: s.id, userInput: 'und noch ein diagramm dazu', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await vi.waitFor(() => expect(anfragen()).toHaveLength(3), { timeout: 8000, interval: 10 })
    const ms = Date.now() - t0
    expect(ms).toBeLessThan(5000)
    expect(ms).toBeGreaterThan(1500) // eine Nachfrage, die nur kurz braucht, wird nicht abgeschnitten
    srv.push(TITEL)
    await waitForRun(r2.runId, undefined, 5)
    await fertig(r2.runId)
    expect(getSession(s.id).messages.filter((m) => m.hidden)).toHaveLength(2) // von der gescheiterten bleibt nichts im Verlauf
    expect(titel(s.id)).toBe('Ausgaben-App bauen')
  }, 15_000)
  it('… und auch „Titel neu finden“ gibt den Server so schnell wieder frei; der Wunsch bleibt für später', async () => {
    const s = chat()
    await lauf(s.id, APP, { content: `<titel>Ausgaben-App bauen</titel>\n${ANTWORT}` })
    srv.push({ stallMs: -1 }, { content: '## Fertig\nZweite Antwort.' }, { content: '<titel>Ausgaben mit Diagramm</titel>' })
    const neu = retitleSession(s.id)
    await vi.waitFor(() => expect(anfragen()).toHaveLength(2), { interval: 2 })
    const t0 = Date.now()
    const r2 = startRun({ sessionId: s.id, userInput: 'und noch ein diagramm dazu', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await vi.waitFor(() => expect(anfragen().length).toBeGreaterThanOrEqual(3), { timeout: 8000, interval: 10 })
    expect(Date.now() - t0).toBeLessThan(5000)
    expect((await neu).state).toBe('spaeter')
    await waitForRun(r2.runId, undefined, 5)
    await fertig(r2.runId)
    expect(titel(s.id)).toBe('Ausgaben mit Diagramm')
  }, 15_000)

  it('der Server lehnt die Nachfrage immer ab: nach drei Versuchen ist Schluss', async () => {
    const s = chat()
    const nein: MockTurn = { status: 500, errorBody: { error: { message: 'erfundener Fehler' } } }
    let fragen = 0
    for (let i = 0; i < 5; i++) {
      const n = srv.requests.length
      await lauf(s.id, i ? `und noch ein diagramm nummer ${i}` : APP, { content: ANTWORT }, ...(i < 3 ? [nein] : []))
      fragen += srv.requests.slice(n).filter((r) => Array.isArray(r.body.messages) && istFrage(r.body.messages as never)).length
    }
    expect(fragen).toBe(3)
    expect(getSession(s.id).titleState?.asked).toBe(3)
    expect(titel(s.id)).toBe('App: Ausgaben eintragen')
    // „Titel neu finden“ verlangt der Benutzer selbst: neue Versuche
    srv.push(TITEL)
    expect((await retitleSession(s.id)).state).toBe('neu')
  })
  it('ein Fehler des Servers verbraucht das eine Schärfen nicht', async () => {
    const s = chat()
    await lauf(s.id, 'was ist der unterschied zwischen rust und go', { content: '<titel>Unterschied zwischen Rust und Go</titel>\nBeide sind schnell.' })
    await lauf(s.id, 'erzähl mir was über pinguine', { content: 'Pinguine schwimmen.' })
    await lauf(s.id, 'und wie schwer werden kaiserpinguine', { content: 'Bis 40 kg.' })
    await lauf(s.id, 'wie lange tauchen die vögel', { content: '20 Minuten.' }, { status: 500, errorBody: { error: { message: 'erfundener Fehler' } } })
    expect(titel(s.id)).toBe('Unterschied zwischen Rust und Go')
    await lauf(s.id, 'und was fressen die vögel', { content: 'Fisch.' }, { content: '<titel>Pinguine erklären</titel>' })
    expect(titel(s.id)).toBe('Pinguine erklären')
  })

  it('das Tag steht nie in einer Zusammenfassung', async () => {
    const m = (role: 'user' | 'assistant', content: string): ChatMessage => ({ role, content, createdAt: 1 })
    const verlauf = Array.from({ length: 12 }, (_, i) => m(i % 2 ? 'assistant' : 'user', `Nachricht ${i}`))
    const model = h.settings.model
    const text = '<titel>Ausgaben-App bauen</titel>\nBisher: Tabelle angelegt.'
    srv.push({ content: text })
    const lang = await summarize(verlauf, model, undefined, { conversation: { prefix: [{ role: 'system', content: 'Regeln', createdAt: 1 }, ...verlauf] } })
    srv.push({ content: text })
    const kurz = await summarize(verlauf, model)
    for (const r of [lang, kurz]) {
      expect(JSON.stringify(r)).toContain('Tabelle angelegt')
      expect(JSON.stringify(r)).not.toContain('<titel>')
    }
  })

  it('… und nie im Urteil des Kritikers, das bei Mängeln im Chat steht', async () => {
    h.settings = { ...h.settings, agent: { ...h.settings.agent, criticReview: true, criticSkipGreen: false } }
    const s = chat()
    await lauf(s.id, 'schreib mir eine kleine notiz app',
      { content: '<titel>Notiz-App schreiben</titel>\n', toolCalls: [{ name: 'write_file', arguments: { path: 'notiz.js', content: 'module.exports = 2\n' } }] },
      { content: '## Fertig\nGeändert: notiz.js' },
      { content: '<titel>Notiz-App schreiben</titel>\nKRITIK: MÄNGEL\n- notiz.js: speichert nichts\n## Fertig' },
      { content: '## Fertig\nNichts weiter zu tun.' }, { content: 'KRITIK: OK\n## Fertig' })
    const m = getSession(s.id).messages
    expect(m.some((x) => x.content.includes('speichert nichts'))).toBe(true)
    expect(m.some((x) => x.content.includes('<titel>'))).toBe(false)
    expect(anfragen().filter(istFrage)).toHaveLength(0)
    nichtsNeuGelesen()
  })

  it('Zurückspulen an den Anfang: wieder „Neuer Chat“, die neue erste Nachricht benennt ihn', async () => {
    const s = chat()
    await lauf(s.id, 'füg in der ausgaben tabelle eine spalte ein', { content: `<titel>Ausgaben-Tabelle ändern</titel>\n${ANTWORT}` })
    expect(titel(s.id)).toBe('Ausgaben-Tabelle ändern')
    registerRewindIpc()
    await vi.waitFor(() => expect(h.ruf['session:rewind']).toBeDefined())
    h.ev.length = 0
    await h.ruf['session:rewind']!({}, { sessionId: s.id, messageIndex: 0, files: false, keepCopy: false })
    const x = getSession(s.id)
    expect([x.messages.length, x.title, x.titleState, x.titleSource]).toEqual([0, DEFAULT_TITLE, undefined, undefined])
    expect(wechsel()).toEqual([{ sessionId: s.id, from: 'Ausgaben-Tabelle ändern', to: 'Neuer Chat', by: 'forge' }])
    await lauf(s.id, 'bau mir tetris in python', { content: `<titel>Tetris in Python</titel>\n${ANTWORT}` })
    expect(titel(s.id)).toBe('Tetris in Python')
    // ein selbst vergebener Name bleibt
    renameSession(s.id, 'Mein Name')
    expect(truncateSession(s.id, 0).title).toBe('Mein Name')
  })
  it('Zurückspulen in die Mitte und Zusammenfassen: „passt nicht mehr“ zählt ab dem gekürzten Ende weiter', async () => {
    const s = chat()
    await lauf(s.id, 'was ist der unterschied zwischen rust und go', { content: 'Beide sind schnell.' }, { content: '<titel>Unterschied zwischen Rust und Go</titel>' })
    const x = getSession(s.id)
    x.titleState = { ...x.titleState, at: 200, sharp: true }
    saveSession(x)
    truncateSession(s.id, 2)
    expect(getSession(s.id).titleState).toMatchObject({ at: 2 })
    await lauf(s.id, 'erzähl mir was über pinguine', { content: 'Pinguine schwimmen.' })
    await lauf(s.id, 'und wie schwer werden kaiserpinguine', { content: 'Bis 40 kg.' })
    await lauf(s.id, 'wie lange tauchen die vögel', { content: '20 Minuten.' }, { content: '<titel>Pinguine erklären</titel>' })
    expect(titel(s.id)).toBe('Pinguine erklären')
    const y = getSession(s.id)
    replaceMessages(s.id, [{ role: 'user', content: '[Zusammenfassung des bisherigen Verlaufs]\nEs ging um Pinguine.', createdAt: 1 }, ...y.messages.slice(-2)], null)
    expect(getSession(s.id).titleState!.at).toBe(3)
    expect(titel(s.id)).toBe('Pinguine erklären')
  })
})
