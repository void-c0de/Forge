// Welle 74: Hintergrund - ganzen Auftrag verschieben und zurueckholen, einen einzelnen Befehl verschieben, Server ueberleben das Auftragsende,
// Fragen bleiben sichtbar, nach einem Neustart steht ehrlich da, was unterbrochen wurde. Nur Mock-Server und erfundene Daten.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPlatz, type Platz, type PlatzRec, type PlatzTurn } from './ein-platz'
import type { RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '', settings: null as unknown as Settings, events: [] as { ch: string; p: unknown }[], sinks: [] as ((c: string, p: unknown) => void)[] }))
vi.mock('electron', () => ({
  app: { getPath: () => h.dir, isPackaged: false, on: () => undefined, getAppMetrics: () => [], getVersion: () => '0' },
  BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined, on: () => undefined }, shell: {}, Notification: class {}, screen: {},
  powerSaveBlocker: { isStarted: () => false }, powerMonitor: { on: () => undefined }, safeStorage: { isEncryptionAvailable: () => false }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const { writeFileSync } = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.ui.modelTitle = false // hier zaehlt jede Anfrage; die Titel-Nachfrage prueft w74-titel-lauf
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, defaultDataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  return { broadcast: (ch: string, p: unknown) => { h.events.push({ ch, p }) }, memoryStore: new MemoryStore(() => join(h.dir, 'memory')), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }
})
vi.mock('../src/main/bus', async (orig) => ({ ...(await orig<object>()), addSink: (f: (c: string, p: unknown) => void) => { h.sinks.push(f); return () => undefined }, emitToSinks: (ch: string, p: unknown) => { h.events.push({ ch, p }); h.sinks.forEach((f) => f(ch, p)) } }))
vi.mock('../src/main/idle-gate', async (orig) => {
  const m = await orig<typeof import('../src/main/idle-gate')>()
  return { ...m, createIdleGate: (o: Parameters<typeof m.createIdleGate>[0]) => m.createIdleGate({ ...o, idleMs: 60, pollMs: 10 }) }
})

import { chatIdle, gpuSlot, isRunBusy, isSessionRunBusy, listRuns, noteUser, pendingPermissions, replyPermission, runToBackground, runToFront, startRun, steerRun, waitForRun } from '../src/main/runs'
import { createSession, flushSessions, getSession } from '../src/main/sessions'
import { bgTaskManager, HINTERGRUND_DATEI } from '../src/main/bg-tasks-wire'
import { BgTaskManager } from '../src/main/bg-tasks'
import { sitzungsProzesse } from '../src/main/prozesse'
import { stepToBackgroundSoon, STEP_MOVED } from '../src/core/step-background'
import { HARNESS_BG_DONE } from '../src/core/tools/background'

const MODEL = 'Qwen4-35B-A3B'
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function bis(fn: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('Zeitüberschreitung: ' + fn.toString()); await wait(5) }
}
const txt = (m: unknown): string => String((m as { content?: unknown } | undefined)?.content ?? '')
const befehl = (command: string): PlatzTurn => ({ toolCalls: [{ name: 'run_command', arguments: { command } }] })
const FERTIG: PlatzTurn = { content: '## Fertig\n- erledigt' }
/** Antworten je Auftrag, gesucht ueber das Stichwort in der letzten echten Nachricht. */
let skript: Record<string, PlatzTurn[]> = {}
let dauer = 1
const art = (b: Record<string, unknown>): string => { const u = [...(b.messages as { role?: string }[])].reverse().find((m) => m.role === 'user' && !txt(m).startsWith('[Harness]')); return b.max_tokens === 1 ? 'warm' : /\[(\w+)\]/.exec(txt(u))?.[1] ?? 'Rest' }
function antwort(b: Record<string, unknown>, kind: string): PlatzTurn {
  const ms = b.messages as { role?: string }[]
  let at = -1
  ms.forEach((m, i) => { if (m.role === 'user' && !txt(m).startsWith('[Harness]')) at = i })
  return skript[kind]?.[ms.slice(at + 1).filter((m) => m.role === 'assistant').length] ?? FERTIG
}
let sim: Platz
let cwd = ''
beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w74-bg-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w74-bgp-'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'erfunden' }))
  writeFileSync(join(cwd, 'forge.json'), JSON.stringify({ verify: 'node pruefe.mjs' }))
  writeFileSync(join(cwd, 'pruefe.mjs'), 'import { appendFileSync } from "node:fs"\nappendFileSync("pruefungen.txt", "x")\nsetTimeout(() => console.log("# pass 5"), 400)\n')
  writeFileSync(join(cwd, 'server.mjs'), 'console.log("Local: http://localhost:5199/")\nsetInterval(() => {}, 1000)\n')
  mkdirSync(join(cwd, 'src'))
  sim = await startPlatz({ model: MODEL, script: antwort, classify: art, genMs: () => dauer })
  h.settings.server = { ...h.settings.server, autoStart: false }
  h.settings.agent = { ...h.settings.agent, gitCheckpoints: false, lsp: false, browserCheck: false, autoLearn: false, scout: false, finalBuild: false }
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: MODEL }
})
afterEach(async () => {
  dauer = 1
  bgTaskManager.stopAll()
  await bis(() => !isRunBusy() && !gpuSlot.holder() && !bgTaskManager.list().some((t) => t.finishedAt === undefined && !t.interrupted))
  for (const t of bgTaskManager.list()) bgTaskManager.dismiss(t.id)
})
afterAll(async () => { flushSessions({ forget: true }); await sim.close(); rmSync(h.dir, { recursive: true, force: true }); rmSync(cwd, { recursive: true, force: true }) })

const chat = (mode: 'auto' | 'manual' = 'auto'): string => createSession(cwd, mode, MODEL).id
const sende = (sid: string, userInput: string): string => startRun({ sessionId: sid, userInput, mode: getSession(sid).mode, model: MODEL }).runId
const kinds = (l: PlatzRec[]): string[] => l.map((r) => r.kind).filter((k) => k !== 'warm')
const task = (id: string) => bgTaskManager.list().find((t) => t.id === id)
const ergebnisse = (sid: string): string[] => getSession(sid).messages.filter((m) => m.role === 'tool').map((m) => m.content)
const laufenderSchritt = (runId: string): string | undefined => {
  const l = h.events.map((x) => x.p as RunEvent).filter((e) => e?.runId === runId)
  const fertig = new Set(l.flatMap((e) => (e.type === 'tool_result' ? [e.callId] : [])))
  return l.flatMap((e) => (e.type === 'tool_call' && !fertig.has(e.call.id) ? [e.call.id] : [])).at(-1)
}

describe('Ganzen Auftrag verschieben', () => {
  it('läuft ohne Neustart in seinem Chat weiter; vorne ist sofort Platz, der neue Auftrag hat Vorrang; nichts wird doppelt gelesen', async () => {
    skript = { LANG: [befehl('echo eins'), befehl('echo zwei'), FERTIG], KURZ: [{ content: 'Hier ist die Antwort.' }] }
    const a = chat()
    const n = sim.recs.length
    dauer = 300
    const lauf = sende(a, '[LANG] Mach zwei Schritte.')
    await bis(() => kinds(sim.recs.slice(n)).length === 1)
    expect(runToBackground(lauf)).toEqual({ ok: true })
    expect(isRunBusy()).toBe(false)
    expect(isSessionRunBusy(a)).toBe(true) // der Chat selbst arbeitet noch
    expect(gpuSlot.holderInfo()).toMatchObject({ label: 'Hintergrund', preemptible: true }) // die laufende Antwort geht nicht verloren
    expect(task(lauf)).toMatchObject({ kind: 'auftrag', sessionId: a, moved: true, status: 'running' })
    // der naechste Auftrag kommt sofort dran und unterbricht nur die laufende Antwort
    const b = chat()
    const neu = sende(b, '[KURZ] Frage.')
    expect((await waitForRun(neu, undefined, 5))?.status).toBe('success')
    expect(kinds(sim.recs.slice(n)).slice(0, 2)).toEqual(['LANG', 'KURZ'])
    expect(h.events.some((x) => (x.p as RunEvent)?.type === 'round_restart' && (x.p as RunEvent).runId === lauf)).toBe(true)
    dauer = 1
    await bis(() => task(lauf)?.status === 'done')
    expect(kinds(sim.recs.slice(n))).toEqual(['LANG', 'KURZ', 'LANG', 'LANG', 'LANG'])
    // steht fertig in seinem Chat, der Auftrag nur einmal
    const m = getSession(a).messages
    expect(m.filter((x) => x.role === 'user' && x.content.includes('[LANG]'))).toHaveLength(1)
    expect(m.at(-1)!.content).toContain('## Fertig')
    expect(listRuns().find((r) => r.runId === lauf)).toMatchObject({ status: 'success', background: true })
    expect(task(lauf)!.result).toContain('erledigt')
  })

  it('zurückholen: rechnet wieder vorne und verschwindet aus der Liste; Weiterschreiben im Chat holt ihn ebenfalls zurück', async () => {
    skript = { HOL: [befehl('echo eins'), befehl('sleep 0.4'), befehl('echo drei'), FERTIG] }
    const a = chat()
    const lauf = sende(a, '[HOL] Drei Schritte.')
    await bis(() => ergebnisse(a).length === 1)
    runToBackground(lauf)
    expect(runToFront(lauf)).toEqual({ ok: true })
    await bis(() => task(lauf) === undefined)
    expect(isRunBusy()).toBe(true)
    runToBackground(lauf)
    expect(task(lauf)).toBeDefined()
    expect(steerRun({ runId: lauf, text: 'Denk an die Umlaute.' }).ok).toBe(true)
    await bis(() => task(lauf) === undefined)
    expect((await waitForRun(lauf, undefined, 5))?.status).toBe('success')
    expect(getSession(a).messages.some((m) => m.content.includes('Denk an die Umlaute.'))).toBe(true)
  })

  it('wartender Auftrag lässt sich verschieben; ein zweiter Auftrag für denselben Chat wartet, bis der erste fertig ist', async () => {
    skript = { ERST: [befehl('sleep 0.3'), FERTIG], ZWEIT: [FERTIG], DRITT: [FERTIG] }
    const a = chat()
    const b = chat()
    const eins = sende(a, '[ERST] Warte kurz.')
    const zwei = sende(b, '[ZWEIT] Danach.')
    expect(runToBackground(zwei)).toEqual({ ok: true })
    expect(task(zwei)).toMatchObject({ moved: true })
    await bis(() => laufenderSchritt(eins) !== undefined)
    runToBackground(eins)
    const drei = sende(a, '[DRITT] Im selben Chat.')
    expect(isRunBusy()).toBe(false) // er haelt den Hintergrund nicht auf, auf den er wartet
    expect((await waitForRun(drei, undefined, 5))?.status).toBe('success')
    const m = getSession(a).messages.map((x) => x.content)
    expect(m.findIndex((x) => x.includes('## Fertig'))).toBeLessThan(m.findIndex((x) => x.includes('[DRITT]')))
    await bis(() => task(zwei)?.status === 'done')
  })
})

describe('Direkt im Hintergrund', () => {
  it('eigener Chat im selben Projekt; Erlaubnis wird sichtbar erfragt statt still abgelehnt, inzwischen rechnet der nächste', async () => {
    skript = { FRAG: [befehl('echo erlaubt > src/ja.txt'), FERTIG], NEBEN: [FERTIG] }
    const a = chat('manual')
    const t = bgTaskManager.start({ sessionId: a, prompt: '[FRAG] Leg eine Datei an.', sandbox: false })
    expect(t).toMatchObject({ kind: 'auftrag', status: 'running' })
    expect(t.moved).toBeUndefined()
    expect(getSession(t.sessionId)).toMatchObject({ cwd, mode: 'manual' })
    expect(t.title).toContain('Leg eine Datei an') // ohne Chat-Titel (Klammer am Anfang) steht der Auftrag da
    await bis(() => pendingPermissions().length === 1)
    expect(task(t.id)).toMatchObject({ waiting: 'erlaubnis' })
    expect(task(t.id)!.step).toContain('Wartet auf deine Erlaubnis')
    const u = bgTaskManager.start({ sessionId: chat(), prompt: '[NEBEN] Etwas anderes.', sandbox: false })
    await bis(() => task(u.id)?.status === 'done') // blockiert nicht
    const p = pendingPermissions()[0]!
    replyPermission({ runId: p.runId, callId: (p.call as { id: string }).id, allow: true, always: false })
    expect(task(t.id)!.waiting).toBeUndefined()
    await bis(() => task(t.id)?.status === 'done')
    expect(existsSync(join(cwd, 'src/ja.txt'))).toBe(true)
    expect(getSession(a).messages).toHaveLength(0) // der Ausgangs-Chat bleibt unberuehrt
  })

  it('beginnt kurz nach dem Absenden, nicht erst nach der langen Tipp-Pause; stoppen und ausblenden gehen', async () => {
    skript = { STOP: [befehl('sleep 30'), FERTIG] }
    noteUser(true)
    const bald = vi.spyOn(chatIdle, 'bald')
    const t = bgTaskManager.start({ cwd, prompt: '[STOP] Lange warten.', sandbox: false })
    expect(bald).toHaveBeenCalled()
    await bis(() => task(t.id)?.step.startsWith('Führt aus sleep') === true)
    expect(bgTaskManager.dismiss(t.id)).toBe(false)
    expect(bgTaskManager.stop(t.id)).toBe(true)
    await bis(() => task(t.id)?.status === 'aborted')
    expect(task(t.id)!.step).toBe('Gestoppt')
    expect(bgTaskManager.dismiss(t.id)).toBe(true)
    expect(() => bgTaskManager.start({ cwd, prompt: '  ' })).toThrow('Schreib erst')
  })
})

describe('Einen laufenden Befehl verschieben', () => {
  it('der Befehl läuft weiter, das Modell arbeitet am Nächsten; das Ergebnis kommt hinten an, solange der Auftrag noch läuft', async () => {
    skript = { TEIL: [befehl('echo anfang; sleep 1.2; echo ende'), befehl('sleep 1.6'), FERTIG] }
    const a = chat()
    const n = sim.recs.length
    const lauf = sende(a, '[TEIL] Lass es laufen.')
    // erst verschieben, wenn die erste Zeile wirklich da ist (auf einem langsamen Rechner reichte eine feste Wartezeit nicht)
    await bis(() => h.events.some((x) => { const e = x.p as RunEvent; return e?.type === 'tool_output' && e.runId === lauf && e.text.includes('anfang') }))
    const r = await stepToBackgroundSoon(lauf, laufenderSchritt(lauf)!)
    expect(r).toMatchObject({ ok: true, id: 'bg1' })
    await bis(() => ergebnisse(a).length === 1)
    expect(ergebnisse(a)[0]).toContain(STEP_MOVED)
    expect(ergebnisse(a)[0]).toContain('anfang')
    expect(bgTaskManager.list().find((t) => t.kind === 'befehl')).toMatchObject({ status: 'running', sessionId: a })
    expect((await waitForRun(lauf, undefined, 5))?.status).toBe('success')
    const m = getSession(a).messages
    const hinweis = m.findIndex((x) => x.content.startsWith(HARNESS_BG_DONE))
    expect(m[hinweis]!.content).toContain('exit 0')
    expect(m[hinweis]!.content).toContain('ende')
    expect(m[hinweis]!.content).not.toContain('\nanfang') // stand schon im Ergebnis des Schritts
    expect(hinweis).toBeGreaterThan(m.findIndex((x) => x.role === 'tool'))
    // nur angehaengt: jede Runde liest nur Neues
    expect(sim.recs.slice(n).filter((x) => x.kind === 'TEIL').slice(1).every((x) => x.again === 0)).toBe(true)
    expect(bgTaskManager.list().find((t) => t.kind === 'befehl')).toMatchObject({ status: 'done', exitCode: 0 })
  })

  it('ist der Auftrag vorher zu Ende, steht das Ergebnis danach im Chat und das Fenster erfährt davon', async () => {
    skript = { DANACH: [befehl('sleep 1.5; echo spaet; exit 3'), FERTIG] }
    const a = chat()
    const lauf = sende(a, '[DANACH] Lass es laufen.')
    await bis(() => !!laufenderSchritt(lauf))
    expect((await stepToBackgroundSoon(lauf, laufenderSchritt(lauf)!)).ok).toBe(true)
    expect((await waitForRun(lauf, undefined, 5))?.status).toBe('success')
    expect(getSession(a).messages.some((m) => m.content.startsWith(HARNESS_BG_DONE))).toBe(false)
    await bis(() => getSession(a).messages.at(-1)!.content.startsWith(HARNESS_BG_DONE))
    expect(getSession(a).messages.at(-1)!.content).toContain('spaet')
    expect(h.events.some((x) => (x.p as RunEvent)?.type === 'note')).toBe(true)
    expect(bgTaskManager.list().find((t) => t.kind === 'befehl' && t.sessionId === a)).toMatchObject({ status: 'error', step: 'Fehler 3' })
  })

  it('verschobene Prüfung: der Auftrag wartet am Ende auf sie, statt sie noch einmal zu starten', async () => {
    rmSync(join(cwd, 'pruefungen.txt'), { force: true })
    skript = { PRUEF: [{ toolCalls: [{ name: 'write_file', arguments: { path: 'src/x.txt', content: 'x' } }] }, { toolCalls: [{ name: 'verify', arguments: {} }] }, FERTIG, FERTIG] }
    const a = chat()
    const lauf = sende(a, '[PRUEF] Schreib und prüfe.')
    await bis(() => existsSync(join(cwd, 'pruefungen.txt')))
    expect((await stepToBackgroundSoon(lauf, laufenderSchritt(lauf)!)).ok).toBe(true)
    const s = await waitForRun(lauf, undefined, 5)
    expect(s).toMatchObject({ status: 'success', verifyGreen: true })
    expect(readFileSync(join(cwd, 'pruefungen.txt'), 'utf8')).toBe('x')
    expect(bgTaskManager.list().find((t) => t.sessionId === a && t.kind === 'befehl')).toMatchObject({ step: '5 grün' })
  })

  it('ein fertiger Schritt sagt, warum es nicht geht', async () => {
    expect(await stepToBackgroundSoon('gibtsnicht', 'x', 60)).toEqual({ ok: false, error: 'Der Schritt läuft nicht mehr.' })
  })
})

describe('Entwicklungsserver', () => {
  it('überlebt das Auftragsende, steht mit Adresse in der Liste, der nächste Auftrag weiß davon; stoppen beendet ihn', async () => {
    skript = { SERV: [{ toolCalls: [{ name: 'run_background', arguments: { command: 'node server.mjs', wait_for: 'Local' } }] }, FERTIG], WEITER: [FERTIG] }
    const a = chat()
    await waitForRun(sende(a, '[SERV] Starte den Server.'), undefined, 5)
    const t = bgTaskManager.list().find((x) => x.kind === 'server')!
    expect(t).toMatchObject({ title: 'Entwicklungsserver', prompt: 'node server.mjs', url: 'http://localhost:5199/', status: 'running' })
    expect(sitzungsProzesse.da(a)!.list()[0]!.running).toBe(true)
    const n = sim.recs.length
    await waitForRun(sende(a, '[WEITER] Und jetzt?'), undefined, 5)
    expect(JSON.stringify(sim.recs.slice(n).at(-1)!.body.messages)).toContain('Im Hintergrund läuft aus diesem Chat noch: bg1 (node server.mjs')
    expect(bgTaskManager.stop(t.id)).toBe(true)
    await bis(() => task(t.id)?.status === 'aborted')
    expect(sitzungsProzesse.da(a)!.list()[0]!.running).toBe(false)
  })
})

describe('Laden', () => {
  it('runs.ts lässt sich über den Kreis mit dem Updater laden (sonst startet die App nicht)', () => {
    // updater-wire.ts liest diese Namen schon beim Laden, noch bevor runs.ts fertig ist: das geht nur mit Funktionen, nie mit const
    const wire = readFileSync(join(__dirname, '../src/main/updater-wire.ts'), 'utf8')
    const runs = readFileSync(join(__dirname, '../src/main/runs.ts'), 'utf8')
    for (const n of /import \{ ([^}]+) \} from '\.\/runs'/.exec(wire)![1]!.split(', ')) expect(runs, n).toContain(`export function ${n}(`)
  })
})

describe('Neustart', () => {
  it('Laufendes steht danach als unterbrochen da, Fertiges bleibt', () => {
    const datei = join(h.dir, 'probe-' + HINTERGRUND_DATEI)
    const vorher = new BgTaskManager({ broadcast: () => undefined, datei: () => datei })
    vorher.anlegen({ id: 'r1', kind: 'auftrag', sessionId: 's', cwd, prompt: 'Erfunden', startedAt: 1 })
    vorher.anlegen({ id: 'r2', kind: 'auftrag', sessionId: 's', cwd, prompt: 'Auch erfunden', startedAt: 2 })
    vorher.fertig('r2', { status: 'done', step: 'Fertig', result: 'gut' })
    const danach = new BgTaskManager({ broadcast: () => undefined, datei: () => datei })
    expect(danach.list().map((t) => [t.id, t.status, t.interrupted])).toEqual([['r2', 'done', undefined], ['r1', 'aborted', true]])
    expect(danach.list()[1]!.step).toBe('Unterbrochen, weil Forge beendet wurde')
    // geordnet beendet: was beim Schliessen noch lief, wird nicht nachtraeglich zu „Gestoppt“
    const zu = new BgTaskManager({ broadcast: () => undefined, datei: () => datei })
    zu.anlegen({ id: 'r3', kind: 'auftrag', sessionId: 's', cwd, prompt: 'Läuft noch', startedAt: 3 })
    zu.beenden()
    zu.fertig('r3', { status: 'aborted', step: 'Gestoppt' })
    expect(new BgTaskManager({ broadcast: () => undefined, datei: () => datei }).get('r3')).toMatchObject({ interrupted: true, step: 'Unterbrochen, weil Forge beendet wurde' })
    writeFileSync(datei, '{kaputt')
    expect(new BgTaskManager({ broadcast: () => undefined, datei: () => datei }).list()).toEqual([])
  })
})
