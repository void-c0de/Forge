// Welle 91, Gegenprobe zu „/komprimieren zeigt, was geschieht“: Grenzfaelle im Hauptprozess (kompression.ts - derselbe Weg fuer Befehl, Knopf, Befehlsliste und Handy).
// Er nennt Token vorher/nachher und die Zusammenfassung, speichert die Zeile NEBEN den Nachrichten (sie geht nie ans Modell, Titel und
// Reihenfolge bleiben) und laesst sich abbrechen. Gegen den Ein-Slot-Server (test/ein-platz.ts). Nur erfundene Testdaten, kein Modell.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPlatz, type Platz, type PlatzRec, type PlatzTurn } from './ein-platz'
import type { ChatMessage, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '' }))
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
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), fallbackWindow: () => ({ contextWindow: 100_000, source: 'geschaetzt' }) }))

import { gpuSlot, isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession, flushSessions, getSession, saveSession } from '../src/main/sessions'
import { KUERZEN_ABGEBROCHEN, kuerzenAbbrechen, verlaufKuerzen } from '../src/main/kompression'
import { kuerzungenVon, kuerzungZeile, type Kuerzung } from '../src/core/kuerzung'
import { SUMMARY_PREFIX } from '../src/core/context/compressor'

const MODEL = 'Qwen4-35B-A3B'
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const txt = (m: unknown): string => { const c = (m as { content?: unknown } | undefined)?.content; return typeof c === 'string' ? c : '' }
const FERTIG: PlatzTurn = { content: '## Fertig\n- beantwortet' }
function art(body: Record<string, unknown>): string {
  const ms = body.messages as { role?: string }[]
  const last = txt(ms.at(-1))
  if (body.max_tokens === 1) return 'Wärmen'
  if (last.startsWith('[Harness] Zusammenfassung')) return 'Zusammenfassung'
  if (/Du fasst Verlaeufe/.test(txt(ms[0]))) return 'Zusammenfassung-fremd'
  return 'Haupt'
}
let kaputt = false
const antwort = (_b: Record<string, unknown>, kind: string): PlatzTurn => {
  if (kind.startsWith('Zusammenfassung')) { if (kaputt) throw new Error('erfundener Serverfehler'); return { content: 'Ziel: Lagerliste. Erledigte Schritte: Module angelegt.' } }
  return FERTIG
}

let sim: Platz
let dauer: Record<string, number> = {}
let cwd = ''
beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w91g-daten-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w91g-projekt-'))
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'erfunden', type: 'module' }))
  sim = await startPlatz({ model: MODEL, script: antwort, classify: art, genMs: (k) => dauer[k] ?? 1 })
  h.settings.server = { ...h.settings.server, autoStart: false }
  h.settings.ui.modelTitle = false // hier zaehlt jede Anfrage; die Titel-Nachfrage prueft w74-titel-lauf
  h.settings.agent = { ...h.settings.agent, gitCheckpoints: false, lsp: false, browserCheck: false }
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: MODEL }
})
afterAll(async () => {
  await ruhe()
  flushSessions({ forget: true })
  await sim.close()
  rmSync(h.dir, { recursive: true, force: true })
  rmSync(cwd, { recursive: true, force: true })
})
async function ruhe(): Promise<void> {
  for (let i = 0, calm = 0; i < 600 && calm < 4; i++) {
    calm = !isRunBusy() && !gpuSlot.holder() && !gpuSlot.waiting() ? calm + 1 : 0
    await wait(15)
  }
}
async function sende(sid: string, text: string): Promise<void> {
  const { runId } = startRun({ sessionId: sid, userInput: text, mode: 'auto', model: MODEL })
  await waitForRun(runId, undefined, 5)
}
const seit = (n: number): PlatzRec[] => sim.recs.slice(n)
const arten = (l: PlatzRec[]): string[] => l.map((r) => r.kind)
const haupt = (l: PlatzRec[]): PlatzRec => l.find((r) => r.kind === 'Haupt')!
/** Langer erfundener Chat (deutlich groesser als Systemprompt und Werkzeuge zusammen), mit eigenem Titel. */
function langerChat(titel = 'Lagerliste erweitern'): string {
  const id = createSession(cwd, 'auto', MODEL).id
  const messages: ChatMessage[] = []
  for (let i = 0; i < 40; i++) messages.push({ role: 'user', content: `Erfundene Frage ${i} zur Lagerliste`, createdAt: i * 2 + 1 }, { role: 'assistant', content: `Erfundene Antwort ${i} zur Lagerliste. `.repeat(120), createdAt: i * 2 + 2 })
  saveSession({ ...getSession(id), title: titel, titleSource: 'model', titleState: { n: 1, at: 2 }, messages })
  return id
}
/** Abdruck des gespeicherten Verlaufs: Anzahl und Pruefsumme ueber alle Nachrichten. */
const bild = (id: string): string => { const m = getSession(id).messages; return `${m.length} Nachrichten ${createHash('sha1').update(JSON.stringify(m)).digest('hex').slice(0, 12)}` }



const nachrichtenVon = (r: PlatzRec): { role: string; content: unknown }[] => r.body.messages as { role: string; content: unknown }[]

describe('Welle 91 Gegenprobe: Zusammenfassen an den Rändern', () => {
  it('leerer Chat: kein Modellaufruf, „Nichts gekürzt“, der Chat bleibt leer', async () => {
    const id = createSession(cwd, 'auto', MODEL).id
    const n = sim.recs.length
    const r = await verlaufKuerzen({ sessionId: id, method: 'summarize', id: 'leer' })
    expect(r.removedTokens).toBe(0)
    expect(seit(n).filter((x) => x.kind.startsWith('Zusammenfassung'))).toHaveLength(0)
    expect(getSession(id).messages).toHaveLength(0)
    expect(getSession(id).kuerzungen).toMatchObject([{ id: 'leer', stand: 'nichts', nach: 0 }])
    const d = await verlaufKuerzen({ sessionId: id, method: 'drop_tool_outputs' })
    expect(d.removedTokens).toBe(0)
    expect(kuerzungZeile(getSession(id).kuerzungen!.at(-1)!).satz).toBe('Nichts gekürzt: Es gab keine alten Ausgaben mehr zu entfernen')
    await ruhe()
  })

  it('die Zeile ändert nichts am Anfang dessen, was das Modell bekommt: die nächste Anfrage setzt die vorige Byte für Byte fort', async () => {
    const id = createSession(cwd, 'auto', MODEL).id
    let n = sim.recs.length
    await sende(id, 'Erfundene erste Frage.')
    await ruhe()
    const eins = haupt(seit(n))
    await verlaufKuerzen({ sessionId: id, method: 'summarize', id: 'kurz-1' }) // nichts zu kürzen, aber die Zeile wird gespeichert
    await verlaufKuerzen({ sessionId: id, method: 'drop_tool_outputs', id: 'kurz-2' })
    await ruhe()
    expect(getSession(id).kuerzungen).toHaveLength(2)
    n = sim.recs.length
    await sende(id, 'Erfundene zweite Frage.')
    await ruhe()
    const zwei = haupt(seit(n))
    const [a, b] = [nachrichtenVon(eins), nachrichtenVon(zwei)]
    expect(b.slice(0, a.length)).toEqual(a) // System, Werkzeuge-Text und die erste Frage stehen unverändert vorn
    expect(JSON.stringify(zwei.body.tools)).toBe(JSON.stringify(eins.body.tools))
    expect(zwei.again).toBe(0) // nichts wurde ein zweites Mal eingelesen
    expect(JSON.stringify(zwei.body)).not.toMatch(/kurz-1|kurz-2|Nichts gekürzt|kuerzung/)
  })

  it('zweimal hintereinander: zwei Zeilen, die zweite sagt ehrlich, was noch ging; kein Wort davon beim Modell', async () => {
    const a = langerChat()
    const r1 = await verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'z1' })
    await ruhe()
    const n = sim.recs.length
    const r2 = await verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'z2' })
    await ruhe()
    expect(r1.removedTokens).toBeGreaterThan(0)
    const l = getSession(a).kuerzungen!
    expect(l.map((k) => k.id)).toEqual(['z1', 'z2'])
    expect(l[1]!.stand).toBe(r2.removedTokens > 0 ? 'fertig' : 'nichts')
    expect(r2.before).toBe(r1.after) // die zweite beginnt dort, wo die erste aufgehört hat
    for (const x of seit(n)) expect(JSON.stringify(x.body)).not.toMatch(/"z1"|% kürzer|Verlauf zusammengefasst:/)
    // dieselbe Kennung noch einmal (z. B. doppelt gesendet): ersetzt, keine dritte Zeile
    await verlaufKuerzen({ sessionId: a, method: 'drop_tool_outputs', id: 'z2' })
    expect(getSession(a).kuerzungen!.map((k) => k.id)).toEqual(['z1', 'z2'])
  })

  it('Serverfehler: klare Meldung, keine Zeile gespeichert, Verlauf und Stand unverändert, der Platz ist wieder frei', async () => {
    const a = langerChat()
    const vorher = bild(a)
    const stand = JSON.stringify(getSession(a).stats)
    kaputt = true
    const fehler = await verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'kaputt' }).then(() => null, (e: Error) => e)
    kaputt = false
    expect(fehler).toBeInstanceOf(Error)
    expect(fehler!.message).not.toMatch(/abgebrochen/i) // ein Serverfehler ist kein Abbruch durch den Benutzer
    expect(fehler!.message.trim().length).toBeGreaterThan(5)
    expect(bild(a)).toBe(vorher)
    expect(JSON.stringify(getSession(a).stats)).toBe(stand)
    expect(getSession(a).kuerzungen).toBeUndefined()
    await ruhe()
    expect(gpuSlot.holder()).toBeFalsy()
    expect(kuerzenAbbrechen({ sessionId: a })).toBe(false)
    // danach geht es wieder
    const r = await verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'danach' })
    expect(r.removedTokens).toBeGreaterThan(0)
    await ruhe()
  })

  it('Neustart: die Zeile steht nach dem Lesen von der Platte wieder da, die Nachrichten sind dieselben', async () => {
    const a = langerChat()
    const r = await verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'bleibt' })
    await ruhe()
    const vorher = bild(a)
    flushSessions({ forget: true })
    const s = getSession(a)
    expect(bild(a)).toBe(vorher)
    expect(s.kuerzungen).toMatchObject([{ id: 'bleibt', stand: 'fertig', before: r.before, after: r.after, text: r.text }])
    // und der Stand fürs Modell ist nach dem Neustart derselbe: die nächste Anfrage enthält die Zusammenfassung, nichts von der Zeile
    const n = sim.recs.length
    await sende(a, 'Erfundene Frage nach dem Neustart.')
    const k = JSON.stringify(haupt(seit(n)).body)
    expect(k).toContain(SUMMARY_PREFIX)
    expect(k).not.toMatch(/"bleibt"|% kürzer|Verlauf zusammengefasst:/)
    await ruhe()
  })

  it('Abbrechen, während noch auf den Platz gewartet wird: kein Modellaufruf, nichts gespeichert', async () => {
    const a = langerChat()
    const frei = await gpuSlot.acquire('erfundener Halter')
    const n = sim.recs.length
    const lauf = verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'wartet' }).then(() => null, (e: Error) => e)
    await wait(40)
    expect(kuerzenAbbrechen({ sessionId: a })).toBe(true)
    frei()
    expect((await lauf)?.message).toBe(KUERZEN_ABGEBROCHEN)
    expect(seit(n).filter((x) => x.kind.startsWith('Zusammenfassung'))).toHaveLength(0)
    expect(getSession(a).kuerzungen).toBeUndefined()
    await ruhe()
  })

  it('zwei Chats: Abbrechen trifft nur den genannten Chat', async () => {
    const [a, b] = [langerChat(), langerChat('Zweiter erfundener Chat')]
    dauer = { Zusammenfassung: 300 }
    const la = verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'ca' }).then((r) => r, (e: Error) => e)
    await wait(60)
    expect(kuerzenAbbrechen({ sessionId: b })).toBe(false)
    const ra = await la
    dauer = {}
    expect(ra).not.toBeInstanceOf(Error)
    expect(getSession(a).kuerzungen).toHaveLength(1)
    expect(getSession(b).kuerzungen).toBeUndefined()
    await ruhe()
  })
})

describe('Welle 91 Gegenprobe: gespeichertes Ergebnis und eigene Zeile', () => {
  const K = (x: Partial<Kuerzung>): Kuerzung => ({ id: 'k1', method: 'summarize', at: 1000, nach: 4, stand: 'fertig', ...x })
  it('der PC wurde fertig, aber die Antwort kam nicht an (Verbindung weg, Abbruch zu spät): das gespeicherte Ergebnis gilt, nicht der Fehlschlag', () => {
    const gespeichert = [K({ before: 42_000, after: 6_200 })]
    for (const stand of ['fehler', 'abgebrochen', 'laeuft'] as const) {
      const l = kuerzungenVon(gespeichert, K({ stand, grund: 'Verbindung unterbrochen.' }), 6)
      expect(l.map((k) => kuerzungZeile(k).satz), stand).toEqual(['Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer'])
    }
  })
  it('ohne gespeichertes Ergebnis bleibt die eigene Zeile (Fehlschlag, läuft); eine eigene fertige Zeile zählt nur einmal', () => {
    expect(kuerzungenVon([], K({ stand: 'fehler', grund: 'x' }), 6).map((k) => k.stand)).toEqual(['fehler'])
    expect(kuerzungenVon([K({ id: 'alt', nach: 2 })], K({ stand: 'laeuft' }), 6).map((k) => k.stand)).toEqual(['fertig', 'laeuft'])
    expect(kuerzungenVon([K({})], K({}), 6)).toHaveLength(1)
  })
})
