// Welle 72 B: Nichts neben dem Hauptlauf nimmt den einzigen Cache-Platz ohne Not. Echter Lauf-Manager (runs.ts), Pruefer, /bg und
// Sitzungen gegen einen Ein-Slot-Server (test/ein-platz.ts), der zaehlt, was neu eingelesen wird. Nur erfundene Testdaten, kein Modell.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPlatz, type Platz, type PlatzRec, type PlatzTurn } from './ein-platz'
import type { ChatMessage, RunEvent, Settings } from '../src/core/types'

// schnell: Leerlauf-Zeiten im Test geteilt durch 300 (3 Minuten -> 600 ms, 20 s -> 67 ms)
const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', events: [] as { ch: string; p: unknown; at: number }[], schnell: 300 }))
vi.mock('electron', () => ({
  app: { getPath: () => h.dir, isPackaged: false, on: () => undefined, getAppMetrics: () => [], getVersion: () => '0' },
  BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined, on: () => undefined }, shell: {}, Notification: class {}, screen: {},
  powerSaveBlocker: { isStarted: () => false }, powerMonitor: { on: () => undefined }, safeStorage: { isEncryptionAvailable: () => false }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, defaultDataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  return { broadcast: () => undefined, memoryStore: new MemoryStore(() => join(h.dir, 'memory')), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }
})
vi.mock('../src/main/bus', async (orig) => ({ ...(await orig<object>()), emitToSinks: (ch: string, p: unknown) => { h.events.push({ ch, p, at: Date.now() }) } }))
vi.mock('../src/main/idle-gate', async (orig) => {
  const m = await orig<typeof import('../src/main/idle-gate')>()
  return { ...m, createIdleGate: (o: Parameters<typeof m.createIdleGate>[0]) => m.createIdleGate({ ...o, idleMs: o.idleMs / h.schnell, pollMs: 20 }) }
})

import { agent, BG_IDLE_MS, chatSlots, gpuSlot, isRunBusy, noteUser, prewarmSession, PRUEFER_IDLE_MS, runToBackground, startRun, summarizeSession, userIdle, waitForRun } from '../src/main/runs'
import { createSession, flushSessions, getSession, saveSession } from '../src/main/sessions'
import { prueferManager, registerPrueferIpc } from '../src/main/pruefer-wire'
import { AUTO_STOPPED_TEXT } from '../src/main/pruefer-flow'
import { bgTaskManager } from '../src/main/bg-tasks-wire'
import { onBusEvent } from '../src/main/session-extras'
import { readLearnQueue, registerLearnIpc } from '../src/main/learn'
import { slotOwnerTag } from '../src/core/llm/kvcache'
import { slotKey } from '../src/core/llm/openai-client'
import { HARNESS_CRITIC_PREFIX } from '../src/core/types'

const MODEL = 'Qwen4-35B-A3B'
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const txt = (m: unknown): string => { const c = (m as { content?: unknown } | undefined)?.content; return typeof c === 'string' ? c : '' }
const datei = (name: string, status = 'ok'): string => Array.from({ length: 60 }, (_, i) => `export const ${name}_${i} = ${i} // erfundener Wert fuer die Lagerliste, Zeile ${i}`).join('\n') + `\nexport const status = "${status}"\n`
const schreibe = (p: string, status = 'ok'): PlatzTurn => ({ reasoning: `Ich schreibe ${p}. `.repeat(20), toolCalls: [{ name: 'write_file', arguments: { path: p, content: datei(p.replace(/\W/g, '_'), status) } }] })
const VERIFY: PlatzTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const FERTIG: PlatzTurn = { content: '## Fertig\n- umgesetzt und geprüft' }
const FIX = 'Hypothese: Der Status steht auf FEHLER.\nBeleg: check meldet FEHLER.\nÄnderung: Status auf ok setzen, weil die Prüfung das verlangt.'
const SKRIPT: Record<string, PlatzTurn[]> = {
  GROSS: [schreibe('src/a1.mjs'), schreibe('src/a2.mjs'), schreibe('src/a3.mjs'), VERIFY, FERTIG],
  KLEIN: [schreibe('src/k1.mjs'), VERIFY, FERTIG],
  GRUND: [schreibe('src/g1.mjs'), VERIFY, FERTIG],
  ROT: [schreibe('src/r1.mjs', 'FEHLER'), VERIFY, { ...schreibe('src/r1.mjs'), content: FIX }, VERIFY, FERTIG],
  TODO: [{ toolCalls: [{ name: 'write_file', arguments: { path: 'src/t1.mjs', content: '// TODO: spaeter\nexport const status = "ok"\n' } }] }, VERIFY, FERTIG],
  FRAGE: [{ content: '## Fertig\n- Die Lagerliste rechnet Werte aus.' }],
  LERNE: [{ toolCalls: [{ name: 'learn_from_file', arguments: { path: 'doku.md' } }] }, FERTIG],
  BG: [schreibe('src/h1.mjs'), schreibe('src/h2.mjs'), VERIFY, FERTIG]
}
const MARK = /\[(GROSS|KLEIN|GRUND|ROT|TODO|FRAGE|LERNE|BG)\]/
const echt = (m: { role?: string }): boolean => m.role === 'user' && !txt(m).startsWith('[Harness]')
function art(body: Record<string, unknown>): string {
  const ms = body.messages as { role?: string }[]
  const last = txt(ms.at(-1))
  if (body.max_tokens === 1) return 'Wärmen'
  if (/unabhängiger Tester/.test(txt(ms[0]))) return 'Prüfer'
  if (last.startsWith(HARNESS_CRITIC_PREFIX)) return 'Kritiker'
  if (last.startsWith('[Harness] Lernspeicher')) return 'Lernen'
  if (last.startsWith('[Harness] Zusammenfassung')) return 'Zusammenfassung'
  if (/Du fasst Verlaeufe/.test(txt(ms[0]))) return 'Zusammenfassung-fremd'
  if (/Abschnitt \d+/.test(last) && !body.tools) return 'Lernen-Datei'
  return ms.filter(echt).some((m) => txt(m).includes('[BG]')) ? 'Hintergrund' : 'Haupt'
}
function antwort(body: Record<string, unknown>, kind: string): PlatzTurn {
  if (kind === 'Kritiker') return { content: 'KRITIK OK' }
  if (kind === 'Lernen') return { content: 'REGEL: Der Status jedes neuen Moduls muss auf ok stehen, sonst schlägt die Prüfung sofort fehl.' }
  if (kind === 'Lernen-Datei') return { content: 'FAKT: Die Funktion f1 liefert das Ergebnis als Zahl zurück' }
  if (kind.startsWith('Zusammenfassung')) return { content: 'Ziel: Lagerliste. Erledigte Schritte: Module angelegt.' }
  if (kind === 'Prüfer') return { content: '### DATEI: probe.test.mjs\n```\nimport test from "node:test"\ntest("Fall", () => {})\n```\n### FÄLLE\n- Normalfall: richtig (weil Aufgabe)\n### NICHT AUTOMATISCH PRÜFBAR\n- nichts' }
  const ms = body.messages as { role?: string }[]
  let at = -1
  let mark = ''
  ms.forEach((m, i) => { const x = echt(m) ? MARK.exec(txt(m)) : null; if (x) { at = i; mark = x[1]! } })
  return SKRIPT[mark]?.[ms.slice(at + 1).filter((m) => m.role === 'assistant').length] ?? FERTIG
}

let ohne: Platz
let mit: Platz
let sim: Platz
let cwd = ''
let dauer: Record<string, number> = {}
beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w72b-daten-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w72b-projekt-'))
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'erfunden', type: 'module' }))
  writeFileSync(join(cwd, 'forge.json'), JSON.stringify({ verify: 'node check.mjs' }))
  writeFileSync(join(cwd, 'check.mjs'), 'import { readdirSync, readFileSync } from "node:fs"\nlet bad = 0\nfor (const f of readdirSync("src")) if (readFileSync("src/" + f, "utf8").includes("FEHLER")) { console.log("AssertionError: Status FEHLER in src/" + f + ":61"); bad++ }\nprocess.exit(bad ? 1 : 0)\n')
  writeFileSync(join(cwd, 'doku.md'), Array.from({ length: 60 }, (_, i) => `Abschnitt ${i}: Die erfundene Funktion f${i} liefert das Ergebnis als Zahl zurück.`).join('\n\n'))
  const o = { model: MODEL, script: antwort, classify: art, genMs: (k: string) => dauer[k] ?? 1 }
  ohne = await startPlatz(o)
  mit = await startPlatz({ ...o, slots: true })
  h.settings.server = { ...h.settings.server, autoStart: false }
  h.settings.ui.modelTitle = false // hier zaehlt jede Anfrage; die Titel-Nachfrage prueft w74-titel-lauf
  h.settings.agent = { ...h.settings.agent, gitCheckpoints: false, lsp: false, browserCheck: false }
  nimm(ohne)
  registerPrueferIpc()
  registerLearnIpc()
})
afterEach(async () => {
  dauer = {}
  bgTaskManager.stopAll()
  await ruhe()
})
afterAll(async () => {
  bgTaskManager.stopAll()
  flushSessions({ forget: true })
  await ohne.close()
  await mit.close()
  rmSync(h.dir, { recursive: true, force: true })
  rmSync(cwd, { recursive: true, force: true })
})
function nimm(p: Platz): void {
  sim = p
  h.settings.model = { ...h.settings.model, baseUrl: p.url, model: MODEL }
}
/** Bis nichts mehr rechnet (ohne auf vorgemerkte automatische Pruefungen zu warten). */
async function ruhe(): Promise<void> {
  for (let i = 0, calm = 0; i < 600 && calm < 4; i++) {
    const still = !isRunBusy() && !gpuSlot.holder() && !gpuSlot.waiting() && !prueferManager.anyRunning() && !bgTaskManager.list().some((t) => ['running', 'queued', 'paused'].includes(t.status))
    calm = still ? calm + 1 : 0
    await wait(15)
  }
}
async function bis(fn: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('Zeitüberschreitung: ' + fn.toString()); await wait(5) }
}
const chat = (): string => createSession(cwd, 'auto', MODEL).id
async function sende(sid: string, text: string, o: Partial<Parameters<typeof startRun>[0]> = {}): Promise<string> {
  const { runId } = startRun({ sessionId: sid, userInput: text, mode: 'auto', model: MODEL, ...o })
  await waitForRun(runId, undefined, 5)
  return runId
}
const tippe = (sid: string): ReturnType<typeof prewarmSession> => { noteUser(true); return prewarmSession({ sessionId: sid, mode: 'auto', model: MODEL }) }
const oeffne = (sid: string): ReturnType<typeof prewarmSession> => prewarmSession({ sessionId: sid, mode: 'auto', model: MODEL, open: true })
const seit = (n: number): PlatzRec[] => sim.recs.slice(n)
const arten = (l: PlatzRec[]): string[] => l.map((r) => r.kind)
function alterChat(): string {
  const id = chat()
  const messages: ChatMessage[] = []
  for (let i = 0; i < 6; i++) messages.push({ role: 'user', content: `Erfundene Altfrage ${id} ${i}`, createdAt: i * 2 + 1 }, { role: 'assistant', content: `Erfundene Altantwort ${i}. `.repeat(80), createdAt: i * 2 + 2 })
  saveSession({ ...getSession(id), messages })
  return id
}
const laufEreignisse = (runId: string): { e: RunEvent; at: number }[] => h.events.filter((x) => (x.p as RunEvent)?.runId === runId).map((x) => ({ e: x.p as RunEvent, at: x.at }))

describe('Punkt 3: nur beim Tippen vorwaermen', () => {
  it('Chats anklicken sendet nichts und verdraengt nichts; Tippen waermt genau einmal; der Entwurf aendert nichts', async () => {
    const a = chat()
    await sende(a, '[KLEIN] Ergänze ein Modul.')
    await ruhe()
    const n = sim.recs.length
    // zwei alte Chats ansehen und zurueck
    for (const id of [alterChat(), alterChat()]) expect(await oeffne(id)).toEqual({ ok: false, skipped: 'later' })
    const zurueck = await oeffne(a)
    expect(zurueck.ok && zurueck.alreadyWarm).toBe(true) // Anzeige "vorgewärmt" stimmt: der Chat liegt noch auf dem Platz
    expect(seit(n)).toEqual([])
    // nach dem Laufende ist der Chat schon warm: Tippen sendet auch nichts
    expect((await tippe(a)).alreadyWarm).toBe(true)
    expect(seit(n)).toEqual([])
    // in einem anderen Chat tippen: genau ein Vorwaermen
    const b = alterChat()
    expect((await tippe(b)).ok).toBe(true)
    expect((await tippe(b)).alreadyWarm).toBe(true)
    expect(arten(seit(n))).toEqual(['Wärmen'])
    // jetzt ist Chat A wirklich verdraengt - die Anzeige sagt es
    expect(await oeffne(a)).toEqual({ ok: false, skipped: 'later' })
  })
})

describe('Punkt 3: laufendes Waermen', () => {
  it('Tippen im selben Chat haengt sich an ein laufendes Waermen an, statt es abzubrechen und neu zu beginnen', async () => {
    const b = alterChat()
    const n = sim.recs.length
    const erstes = prewarmSession({ sessionId: b, mode: 'auto', model: MODEL })
    await wait(3)
    const zweites = tippe(b)
    expect([(await erstes).ok, (await zweites).ok]).toEqual([true, true])
    expect(arten(seit(n))).toEqual(['Wärmen'])
    expect(seit(n)[0]!.aborted).toBe(false)
  })
})

describe('Welle 74', () => {
  it('neuer Chat ohne Ordner: beim Tippen wird genau der Anfang gelesen, den die erste Nachricht braucht', async () => {
    await sende(alterChat(), '[FRAGE] Was macht das?') // ein anderer Chat liegt auf dem Platz
    await ruhe()
    const n = sim.recs.length
    noteUser(true)
    expect((await prewarmSession({ cwd: '', mode: 'auto', model: MODEL })).ok).toBe(true)
    expect((await prewarmSession({ cwd: '', mode: 'auto', model: MODEL })).alreadyWarm).toBe(true)
    expect(arten(seit(n))).toEqual(['Wärmen'])
    const s = createSession('', 'auto', MODEL)
    await sende(s.id, '[FRAGE] Was ist ein Monoid?')
    const erste = seit(n)[1]!
    expect(erste.kind).toBe('Haupt')
    expect(erste.fresh).toBeLessThan(erste.total * 0.1) // nur die Nachricht selbst
  })
  it('… auch mit selbst gewaehlten Ordnern', async () => {
    await sende(alterChat(), '[FRAGE] Was macht das?')
    await ruhe()
    const n = sim.recs.length
    const bilder = join(h.dir, '..', `forge-w74-bilder-${process.pid}`)
    mkdirSync(bilder, { recursive: true })
    try {
      const folders = [{ path: bilder, access: 'lesen' as const }]
      expect((await prewarmSession({ cwd, folders, mode: 'auto', model: MODEL })).ok).toBe(true)
      const s = createSession(cwd, 'auto', MODEL, { loose: true, folders })
      await sende(s.id, '[FRAGE] Was ist auf den Bildern?')
      const erste = seit(n)[1]!
      expect(erste.fresh).toBeLessThan(erste.total * 0.1)
    } finally { rmSync(bilder, { recursive: true, force: true }) }
  })
  it('Senden waehrend des Vorwaermens: die Anfrage geht hinaus, sobald der Server frei ist', async () => {
    const zaeh = await startPlatz({ model: MODEL, script: antwort, classify: art, genMs: (k) => (k === 'Wärmen' ? 3000 : 1), nachlaufMs: () => 60 })
    nimm(zaeh)
    try {
      const a = chat()
      const warm = tippe(a)
      await bis(() => sim.recs.length === 1)
      const lauf = await sende(a, '[FRAGE] Was macht das?')
      expect((await warm).ok).toBe(false)
      expect(sim.recs[0]!.aborted).toBe(true)
      const phasen = laufEreignisse(lauf).flatMap((x) => (x.e.type === 'context_stats' ? (x.e.stats.cacheHistory ?? []).flatMap((c) => c.phases ?? []) : []))
      const warte = phasen.find((x) => x.phase === 'slot_check')!.ms
      expect(warte).toBeGreaterThanOrEqual(45)
      expect(warte).toBeLessThan(390) // vorher mindestens 400: eine feste Pause
    } finally {
      await ruhe()
      nimm(ohne)
      await zaeh.close()
    }
  })
})

describe('Punkt 2: automatischer Pruefer', () => {
  it('ohne --slot-save-path: startet nie von selbst, auch nicht nach langer Abwesenheit; der Chat bleibt warm', async () => {
    const a = chat()
    await sende(a, '[GROSS] Erweitere die Lagerliste um drei Module.')
    const n = sim.recs.length
    expect(prueferManager.isWaiting(a)).toBe(false)
    await wait(userIdle.idleMs + 200)
    expect(arten(seit(n))).toEqual([])
    expect(prueferManager.state(a)).toBeNull() // keine Karte - nur der Knopf unter der Fertig-Karte
    expect((await tippe(a)).alreadyWarm).toBe(true)
  })

  it('mit --slot-save-path: wartet auf echte Abwesenheit, weicht der ersten Aktivitaet und startet nicht neu; danach kostet der Chat nichts', async () => {
    nimm(mit)
    try {
      expect([PRUEFER_IDLE_MS, BG_IDLE_MS]).toEqual([180_000, 20_000])
      dauer = { 'Prüfer': 1500 }
      const a = chat()
      await sende(a, '[GROSS] Erweitere die Lagerliste um drei Module.')
      const n = sim.recs.length
      expect(prueferManager.isWaiting(a)).toBe(true)
      // Maus bewegen, tippen, scrollen: laenger als die Wartezeit, nie Leerlauf
      for (const t0 = Date.now(); Date.now() - t0 < userIdle.idleMs * 1.5;) { noteUser(false); await tippe(a); await wait(40) }
      expect(arten(seit(n))).toEqual([])
      // Benutzer geht: die Pruefung beginnt, kein Waermen daneben
      await bis(() => arten(seit(n)).includes('Prüfer'))
      expect(await tippeNurWaermen(a)).toEqual({ ok: false, skipped: 'busy' })
      // Benutzer ist wieder da
      noteUser(false)
      await bis(() => !prueferManager.isRunning(a))
      expect(prueferManager.state(a)).toMatchObject({ phase: 'fertig', progress: AUTO_STOPPED_TEXT })
      await ruhe()
      const nachher = sim.recs.length
      await wait(userIdle.idleMs + 300) // wieder lange weg: kein zweiter Anlauf
      expect(arten(seit(nachher))).toEqual([])
      expect(arten(seit(n)).filter((k) => k === 'Prüfer')).toHaveLength(1)
      // Chat kam aus der Slot-Sicherung zurueck
      const m = sim.recs.length
      await sende(a, '[FRAGE] Was macht das?')
      expect(seit(m).reduce((s, r) => s + r.again, 0)).toBeLessThan(200)
    } finally {
      nimm(ohne)
    }
  })
})
/** Vorwaermen ohne Aktivitaet zu melden (sonst endete der Pruefer) - nur die Sperre pruefen. */
const tippeNurWaermen = (sid: string): ReturnType<typeof prewarmSession> => prewarmSession({ sessionId: sid, mode: 'auto', model: MODEL })

describe('Punkt 4: Hintergrund-Aufgaben (/bg)', () => {
  const bg = (sid: string): string => bgTaskManager.start({ sessionId: sid, cwd, prompt: '[BG] Schreibe zwei Module.', mode: 'auto', model: MODEL, sandbox: false }).id
  const stand = (id: string): string | undefined => bgTaskManager.list().find((t) => t.id === id)?.status

  it('gleiche Werkzeuge, Denkstufe und Einstellungen wie der Chat; eigener Absender; ein Block ohne Waermen dazwischen, danach EIN Nachwaermen', async () => {
    const a = chat()
    saveSession({ ...getSession(a), effortPick: 'high' })
    await sende(a, '[KLEIN] Ergänze ein Modul.')
    await tippe(a)
    const haupt = sim.recs.filter((r) => r.kind === 'Haupt').at(-1)!
    const n = sim.recs.length
    dauer = { Hintergrund: 60 }
    const id = bg(a)
    const eigen = bgTaskManager.list().find((t) => t.id === id)!.sessionId
    expect(eigen).not.toBe(a) // eigener Chat
    expect(bgTaskManager.blockActive()).toBe(false)
    await bis(() => arten(seit(n)).includes('Hintergrund'))
    expect(slotOwnerTag(slotKey(h.settings.model))).toBe(`main:${eigen}`) // nie der des Chats
    expect(chatSlots.onSlotFor(h.settings.model)).toBe(eigen)
    // der Benutzer tippt im Hauptchat: kein Ping-Pong
    while (stand(id) !== 'done') { expect(['busy', 'server']).toContain((await tippe(a)).skipped ?? 'server'); await wait(10) }
    await ruhe()
    const l = seit(n)
    expect(arten(l)).toEqual(['Hintergrund', 'Hintergrund', 'Hintergrund', 'Hintergrund', 'Wärmen'])
    const erste = l[0]!.body
    expect(erste.tools).toEqual(haupt.body.tools)
    expect(erste.chat_template_kwargs).toEqual(haupt.body.chat_template_kwargs)
    expect(txt((erste.messages as unknown[])[0])).toBe(txt((haupt.body.messages as unknown[])[0]))
    // jede Runde haengt nur an
    expect(l.slice(1, 4).every((r) => r.again === 0)).toBe(true)
    expect((await tippe(a)).alreadyWarm).toBe(true)
  })

  it('der Hauptchat unterbricht nur den laufenden Aufruf; er wird in der naechsten Pause wiederholt und die Aufgabe wird fertig', async () => {
    const a = chat()
    await sende(a, '[KLEIN] Ergänze ein Modul.')
    const n = sim.recs.length
    dauer = { Hintergrund: 1500 }
    const id = bg(a)
    await bis(() => arten(seit(n)).includes('Hintergrund'))
    expect(gpuSlot.holderInfo()).toMatchObject({ label: 'Hintergrund', preemptible: true })
    const t0 = Date.now()
    const p = sende(a, '[FRAGE] Fass das kurz zusammen.')
    await bis(() => arten(seit(n)).includes('Haupt'))
    expect(Date.now() - t0).toBeLessThan(1200) // nicht die ganze Antwort (1500 ms) abgewartet
    expect(seit(n).find((r) => r.kind === 'Hintergrund')!.aborted).toBe(true)
    dauer = {}
    await p
    await bis(() => stand(id) === 'done')
    const hinter = seit(n).filter((r) => r.kind === 'Hintergrund')
    expect(hinter).toHaveLength(5) // 4 Runden + die eine wiederholte
    expect(JSON.stringify(hinter[1]!.body.messages)).toBe(JSON.stringify(hinter[0]!.body.messages))
    expect(existsSync(join(cwd, 'src/h2.mjs'))).toBe(true)
  })

  it('zwei Aufgaben laufen nacheinander, nicht abwechselnd', async () => {
    const a = chat()
    const n = sim.recs.length
    const x = bgTaskManager.start({ sessionId: a, cwd, prompt: '[BG] Aufgabe eins.', mode: 'auto', model: MODEL, sandbox: false }).id
    const y = bgTaskManager.start({ sessionId: a, cwd, prompt: '[BG] Aufgabe zwei.', mode: 'auto', model: MODEL, sandbox: false }).id
    await bis(() => stand(x) === 'done' && stand(y) === 'done')
    const folge = seit(n).filter((r) => r.kind === 'Hintergrund').map((r) => (JSON.stringify(r.body.messages).includes('Aufgabe eins') ? 1 : 2))
    expect(folge.join('')).toMatch(/^(1+2+|2+1+)$/)
  })

  it('jeder Aufruf haelt den GPU-Slot, auch Lernen; ausgeschaltetes Lernen gilt auch hier', async () => {
    const a = chat()
    const n = sim.recs.length
    const halter: (string | null)[] = []
    dauer = { Hintergrund: 5, Lernen: 5 }
    const mess = setInterval(() => { if (sim.recs.length > n) halter.push(gpuSlot.holder()) }, 1)
    h.settings.agent.autoLearn = false
    try {
      const id = bg(a)
      await bis(() => stand(id) === 'done')
      expect(arten(seit(n)).filter((k) => k === 'Lernen')).toEqual([])
      expect(halter.filter((x) => x !== null && x !== 'Hintergrund' && x !== 'Nachwärmen')).toEqual([])
    } finally {
      clearInterval(mess)
      h.settings.agent.autoLearn = true
    }
  })
})

describe('Zusammen mit dem festen Prompt-Anfang (72 A)', () => {
  const anfang = (r: PlatzRec): string => JSON.stringify([r.body.tools, (r.body.messages as unknown[])[0]])
  const regeln = (t: string): void => writeFileSync(join(cwd, 'CLAUDE.md'), t)
  const aufgabe = (r: PlatzRec): string => (r.body.messages as { role?: string }[]).filter((m) => m.role === 'user').map(txt).join('\n')
  afterEach(() => rmSync(join(cwd, 'CLAUDE.md'), { force: true }))

  it('/bg und Zusammenfassen nutzen den eingefrorenen Anfang des Chats, auch nach geaenderten Regeln, Moduswechsel und Neustart', async () => {
    regeln('# Regeln\n- erfunden 1\n')
    const a = chat()
    const n = sim.recs.length
    await sende(a, '[KLEIN] Ergänze ein Modul.')
    regeln('# Regeln\n- erfunden 1\n- erfunden 2: kurze Namen\n')
    const budget = h.settings.agent.readBudget
    h.settings.agent.readBudget = 12
    try {
      // neuer Auftrag (eigener leerer Chat) und verschobener Auftrag (laeuft in seinem Chat weiter)
      for (const verschoben of [false, true]) {
        const m = sim.recs.length
        const id = verschoben ? startRun({ sessionId: a, userInput: '[BG] Schreibe zwei Module.', mode: 'auto', model: MODEL }).runId : bgTaskManager.start({ sessionId: a, prompt: '[BG] Schreibe zwei Module.', mode: 'auto', model: MODEL, sandbox: false }).id
        if (verschoben) expect(runToBackground(id)).toEqual({ ok: true })
        await bis(() => bgTaskManager.list().find((t) => t.id === id)?.status === 'done')
        const erste = seit(m).find((r) => r.kind === 'Hintergrund')!
        // was neu ist, steht genau einmal hinten an der Aufgabe
        expect(aufgabe(erste).split('erfunden 2: kurze Namen')).toHaveLength(2)
        expect(aufgabe(erste)).toContain('höchstens 12 Lesevorgänge hintereinander')
        // Werkzeuge und Systemprompt liegen schon auf dem Platz
        const vorne = Math.ceil(anfang(erste).length / 4)
        expect(erste.total - erste.fresh).toBeGreaterThan(vorne * 0.9)
      }
      await ruhe()
      await sende(a, '[FRAGE] Was macht das?', { mode: 'plan' })
      // wie nach einem Neustart: der Agent weiss nichts mehr, der Anfang kommt aus der gespeicherten Unterhaltung
      ;(agent as unknown as { promptStarts: Map<string, unknown> }).promptStarts.clear()
      const z = sim.recs.length
      await summarizeSession(a, getSession(a).messages)
      expect(arten(seit(z))).toEqual(['Zusammenfassung'])
      const alle = seit(n)
      expect(new Set(arten(alle))).toEqual(new Set(['Haupt', 'Hintergrund', 'Wärmen', 'Zusammenfassung']))
      expect(new Set(alle.map(anfang)).size).toBe(1)
    } finally {
      h.settings.agent.readBudget = budget
    }
  })
})

describe('Punkt 5: Kritiker', () => {
  it('Standard: bei sauberem Gruen keiner; bei TODO, mit Denk-Budget und Dateinamen statt Diff; „Gründlich“ im Chat immer', async () => {
    let a = chat()
    let n = sim.recs.length
    await sende(a, '[KLEIN] Ergänze ein Modul.')
    expect(arten(seit(n))).not.toContain('Kritiker')
    a = chat()
    n = sim.recs.length
    await sende(a, '[TODO] Ergänze ein Modul.')
    const k = seit(n).find((r) => r.kind === 'Kritiker')!
    expect(k.body.reasoning_budget_tokens).toBe(4096)
    const auftrag = txt((k.body.messages as unknown[]).at(-1))
    expect(auftrag).toContain('- src/t1.mjs (neu, 2 Zeilen)')
    expect(auftrag).not.toContain('```diff')
    a = chat()
    saveSession({ ...getSession(a), profile: 'gruendlich' })
    n = sim.recs.length
    await sende(a, '[GRUND] Ergänze ein Modul.')
    expect(arten(seit(n))).toContain('Kritiker')
  })
})

describe('Punkt 7: Zusammenfassen, Lernen', () => {
  it('Knopf „Zusammenfassen“ setzt den Chat fort (liest nur die Anweisung neu ein); liegt er nicht auf dem Platz, eigener kurzer Prompt', async () => {
    const a = chat()
    await sende(a, '[GROSS] Erweitere die Lagerliste.')
    await sende(a, '[KLEIN] Noch ein Modul.')
    await ruhe()
    let n = sim.recs.length
    const kurz = await summarizeSession(a, getSession(a).messages)
    expect(kurz[0]!.content).toContain('Lagerliste')
    expect(arten(seit(n))).toEqual(['Zusammenfassung'])
    expect(seit(n)[0]!.fresh).toBeLessThan(seit(n)[0]!.total * 0.05)
    await tippe(alterChat()) // anderer Chat verdraengt ihn
    n = sim.recs.length
    await summarizeSession(a, getSession(a).messages)
    expect(arten(seit(n))).toEqual(['Zusammenfassung-fremd'])
  })

  it('learn_from_file im Lauf merkt nur vor; gelernt wird erst, wenn der Benutzer weg ist', async () => {
    const a = chat()
    const n = sim.recs.length
    await sende(a, '[LERNE] Lerne aus doku.md.')
    expect(arten(seit(n))).toEqual(['Haupt', 'Haupt'])
    expect(JSON.stringify(getSession(a).messages.find((m) => m.role === 'tool'))).toContain('Vorgemerkt: doku.md')
    expect(readLearnQueue().flatMap((j) => j.files)).toEqual([join(cwd, 'doku.md')])
    noteUser(true)
    await wait(userIdle.idleMs / 2)
    expect(arten(seit(n))).not.toContain('Lernen-Datei')
    await bis(() => arten(seit(n)).includes('Lernen-Datei'))
    expect(readLearnQueue()).toEqual([])
  })

  it('Lernen nach „fertig“: done kommt zuerst; ein neuer Auftrag bricht es ab und wartet nicht darauf', async () => {
    h.settings.agent.reflectionLearn = false // sonst entsteht der Wissenspunkt ohne Modellaufruf
    try {
      const a = chat()
      let n = sim.recs.length
      dauer = { Lernen: 60 }
      let runId = await sende(a, '[ROT] Ergänze ein Modul.')
      expect(laufEreignisse(runId).some((x) => x.e.type === 'done')).toBe(true)
      expect(isRunBusy()).toBe(false) // fertig gemeldet = frei fuer den naechsten Auftrag
      await bis(() => arten(seit(n)).includes('Lernen'))
      await ruhe()
      const lernen = seit(n).find((r) => r.kind === 'Lernen')!
      const ev = laufEreignisse(runId)
      const done = ev.find((x) => x.e.type === 'done')!
      const punkt = ev.find((x) => x.e.type === 'memory')!
      expect(done.at).toBeLessThanOrEqual(lernen.at + 50)
      expect(ev.indexOf(punkt)).toBeGreaterThan(ev.indexOf(done))
      expect(ev.filter((x) => x.e.type === 'done')).toHaveLength(1)
      // Messwerte: die Lern-Anfrage kommt nach und steht danach beim Lauf (ohne den gemeldeten Zeiten etwas hinzuzufuegen)
      // (Zwischenstaende waehrend des Laufs, Welle 74, kommen davor)
      const messwerte = ev.slice(ev.indexOf(done)).flatMap((x) => (x.e.type === 'done' || x.e.type === 'telemetry' ? [x.e.telemetry!] : [])).filter((t) => t.requests)
      expect(messwerte.map((t) => t.requests!.filter((r) => r.call).length)).toEqual([0, 1])
      expect(messwerte[1]!.totalMs).toBe(messwerte[0]!.totalMs)
      for (const x of ev) onBusEvent('run:event', x.e)
      expect(getSession(a).runRecords![runId]!.telemetry!.requests!.filter((r) => r.call)).toHaveLength(1)
      // zweiter Durchgang: der Benutzer schickt sofort etwas Neues
      rmSync(join(h.dir, 'memory'), { recursive: true, force: true })
      n = sim.recs.length
      dauer = { Lernen: 3000 }
      runId = await sende(a, '[ROT] Noch ein Modul.')
      await bis(() => arten(seit(n)).includes('Lernen'))
      const t0 = Date.now()
      await sende(a, '[FRAGE] Und jetzt?')
      expect(Date.now() - t0).toBeLessThan(2000)
      expect(seit(n).find((r) => r.kind === 'Lernen')!.aborted).toBe(true)
      expect(laufEreignisse(runId).filter((x) => x.e.type === 'done')).toHaveLength(1)
      expect(laufEreignisse(runId).some((x) => x.e.type === 'error' && x.e.fatal)).toBe(false)
    } finally {
      h.settings.agent.reflectionLearn = true
    }
  })

  it('Routine-Lauf ohne Fehler lernt nicht (Standard)', async () => {
    const n = sim.recs.length
    await sende(chat(), '[KLEIN] Ergänze ein Modul.')
    await ruhe()
    expect(arten(seit(n))).not.toContain('Lernen')
  })
})

describe('Ganze Sitzung: Budget fuer schon einmal Gelesenes', () => {
  // Chat A (3 Auftraege), Chat B ansehen und fragen, zurueck, /bg, Leerlauf und Tippen
  async function sitzung(): Promise<{ again: number; total: number; a: string }> {
    const n = sim.recs.length
    const a = chat()
    const b = alterChat()
    const gespraech = async (sid: string, t: string): Promise<void> => { await oeffne(sid); await tippe(sid); await sende(sid, t); await oeffne(sid); await wait(30) }
    await gespraech(a, '[GROSS] Erweitere die Lagerliste.')
    for (const t0 = Date.now(); Date.now() - t0 < 200;) { await tippe(a); await wait(20) }
    await gespraech(a, '[KLEIN] Noch ein Modul.')
    await gespraech(a, '[ROT] Und noch eins.')
    await gespraech(b, '[FRAGE] Was macht das?')
    await gespraech(a, '[FRAGE] Weiter mit A?')
    const neben = bgTaskManager.start({ sessionId: a, prompt: '[BG] Schreibe zwei Module.', mode: 'auto', model: MODEL, sandbox: false }).id
    await bis(() => bgTaskManager.list().find((t) => t.id === neben)?.status === 'done')
    await ruhe()
    await gespraech(a, '[FRAGE] Fertig?')
    await ruhe()
    const l = seit(n)
    return { again: l.reduce((s, r) => s + r.again, 0), total: l.reduce((s, r) => s + r.total, 0), a }
  }
  it('mit --slot-save-path: praktisch nichts wird zweimal gelesen (unter 1 % aller gesendeten Tokens)', async () => {
    nimm(mit)
    try {
      const r = await sitzung()
      expect(r.again / r.total).toBeLessThan(0.01)
    } finally {
      nimm(ohne)
    }
  })
  it('ohne: hoechstens so viel wie der Benutzer selbst verursacht (einmal zurueck aus B, einmal nach dem /bg-Block)', async () => {
    const r = await sitzung()
    const groesse = Math.max(...sim.recs.slice(-3).map((x) => x.total))
    expect(r.again).toBeLessThan(groesse * 2.2)
  })
})
