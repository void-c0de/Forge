// Welle 84 „Zwischendurch antworten“: nichts wird neu eingelesen. Ganzer Weg (Hauptprozess, Agent, gespeicherter Chat) gegen kv-sim.ts mit den echten
// Chat-Vorlagen von Qwen 3.8, Qwen 4, NemoChonk und Muse: Nachricht mitten im Denken und im Zwischentext (Welle 91: beides laeuft zu Ende, nichts
// wird abgebrochen - vorher wurde hier unterbrochen), nur Text geantwortet, eine
// Nachricht waehrend der Schlussantwort - und derselbe Chat nach einem Neustart. Nur erfundene Daten, kein Modell.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', bei: null as null | ((e: RunEvent) => void) }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (ch: string, p: unknown) => { if (ch === 'run:event') h.bei?.(p as RunEvent) } }))
vi.mock('../src/main/settings', async () => {
  const fs = await import('node:fs')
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

import { echteVorlage, measure, startKvSim, thought, type KvSim, type SimTurn } from './kv-sim'

const dirs: string[] = []
const ordner = (): string => { const d = mkdtempSync(join(tmpdir(), 'forge-w82-kv-')); dirs.push(d); return d }
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
/** Forge neu starten: alle Module (Agent, Chat-Speicher, Cache-Buch) beginnen leer, nur die Platte bleibt. */
type Forge = { runs: typeof import('../src/main/runs'); sessions: typeof import('../src/main/sessions') }
async function starte(vorher?: Forge): Promise<Forge> {
  vorher?.sessions.flushSessions({ forget: true }) // wie beim Beenden: alles steht auf der Platte
  vi.resetModules()
  return { runs: await import('../src/main/runs'), sessions: await import('../src/main/sessions') }
}

const denken = (t: string, n = 2600): SimTurn => ({ reasoning: thought(t, n), slowMs: 20 })
const schreibe = (path: string): SimTurn['calls'] => [{ name: 'write_file', arguments: { path, content: `erfundener Inhalt für ${path}\n` } }]

describe.each([
  ['Qwen 3.8 auf llama-server', 'qwen38', 'Qwen3.8-27B-lokal', false],
  ['Qwen 3.8 auf Strata', 'qwen38', 'Qwen3.8-27B-lokal', true],
  ['Qwen 4', 'qwen4', 'Qwen4-35B-A3B', false],
  ['NemoChonk', 'nemochonk', 'nemochonk-nano-95b-a7b', true],
  ['Muse', 'muse', 'muse-erfunden-30b', true]
])('%s', (_n, datei, model, strata) => {
  let sim: KvSim
  let ende = (): void => undefined
  beforeAll(async () => {
    const { DEFAULT_SETTINGS } = await import('../src/core/types')
    h.dir = ordner()
    const vorlage = readFileSync(join(import.meta.dirname, 'vorlagen', `${datei}.jinja`), 'utf8')
    const v = await echteVorlage(vorlage)
    ende = v.ende
    sim = await startKvSim({ model, vorlage, strata, zeichne: v.zeichne, titel: 'Exportseite umbauen' })
    h.settings = structuredClone(DEFAULT_SETTINGS)
    Object.assign(h.settings.model, { baseUrl: sim.url, model })
    h.settings.server.autoStart = false
    h.settings.web.autoErrorResearch = false
    h.settings.agent.gitCheckpoints = false
    h.settings.agent.verifyCommand = 'node -e "process.exit(0)"'
  })
  afterAll(async () => { h.bei = null; await sim.close(); ende() })

  it('vier Nachrichten zwischendurch und ein Neustart: jede Anfrage setzt genau dort fort, wo der Server steht', async () => {
    const cwd = ordner()
    writeFileSync(join(cwd, 'a.txt'), 'erfundene Zeile\n'.repeat(200))
    let f = await starte()
    const id = f.sessions.createSession(cwd, 'auto', model).id
    const ereignisse: RunEvent[] = []
    /** wann[i] = bei diesem Ereignis geht die i-te Nachricht hinaus. */
    const auftrag = async (text: string, turns: SimTurn[], wann: [(e: RunEvent) => boolean, string][]): Promise<void> => {
      sim.turns = [...turns]
      const offen = [...wann]
      h.bei = (e) => {
        ereignisse.push(e)
        if (offen[0]?.[0](e)) { const [, t] = offen.shift()!; expect(f.runs.steerRun({ runId: e.runId, text: t }).ok).toBe(true) }
      }
      const { runId } = f.runs.startRun({ sessionId: id, userInput: text, mode: 'auto', model })
      const s = await f.runs.waitForRun(runId, undefined, 10)
      expect(s?.status, `${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe('success')
      while (f.runs.isRunBusy()) await new Promise((x) => setTimeout(x, 5))
      await new Promise((x) => setTimeout(x, 400)) // die versteckte Titel-Nachfrage gleich nach dem Ende
      expect(offen, JSON.stringify([f.sessions.getSession(id).messages.map((m) => [m.role, m.content.slice(0, 80), m.toolCalls?.map((c) => c.name)]), ereignisse.filter((e) => e.type === 'error' || e.type === 'done')], null, 1)).toEqual([])
    }
    const denkt = (e: RunEvent): boolean => e.type === 'token' && e.channel === 'reasoning'
    const text = (e: RunEvent): boolean => e.type === 'token' && e.channel === 'content'
    await auftrag('Baue die Exportseite in a.txt um.', [
      { ...denken('Tabelle planen'), calls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }, // denkt lange, dann ein Aufruf: die Nachricht kommt danach
      { reasoning: thought('Nachricht lesen', 200), content: 'Ja, den Knopf mache ich gleich grün. Die Tabelle fehlt noch.\nKommt dazu: grüner Knopf\n', calls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { reasoning: thought('Schreiben', 200), calls: schreibe('b.txt') },
      { content: '## Fertig\n- Geändert: b.txt' }
    ], [[denkt, 'Kannst du den Knopf auch noch grün machen? Und wie weit bist du?']])

    // ---- Forge wird beendet und neu gestartet ----
    f = await starte(f)
    let texte = 0
    await auftrag('Jetzt noch die Kopfzeile in a.txt.', [
      { content: `Zuerst beschreibe ich den Aufbau. ${thought('Kopfzeile', 2400)}`, slowMs: 20 },
      { reasoning: thought('Kurz antworten', 150), content: 'Noch nicht, gleich.' },
      { reasoning: thought('Weiter', 150), calls: schreibe('c.txt') },
      { content: `## Fertig\n- Geändert: c.txt\nErledigt: grüner Knopf\n${thought('Zusammenfassung', 1500)}`, slowMs: 20 },
      { content: 'Ja, nur diese eine.' }
    ], [[text, 'Bist du schon fertig?'], [(e) => text(e) && ++texte > 0 && ereignisse.some((x) => x.type === 'tool_result' && x.name === 'write_file' && x.runId === e.runId), 'Ist es nur eine Datei?']])

    f = await starte(f)
    await auftrag('Danke, noch ein Satz zum Schluss.', [{ content: '## Fertig\n- Alles steht.' }], [])

    const rows = measure(sim.reqs)
    const lage = JSON.stringify(rows.map((r, i) => [sim.reqs[i]!.kind, r.prompt, r.fresh, r.reread, sim.reqs[i]!.abgebrochen ?? false]))
    // Welle 91: keine Runde wird abgebrochen - weder mitten im Denken noch im Zwischentext noch in der Schlussantwort
    expect(sim.reqs.filter((r) => r.abgebrochen), lage).toHaveLength(0)
    // Neu gelesen wird hoechstens ein Stueck, das beim Unterbrechen noch unterwegs war (40 Zeichen), bzw. bei Muse der Kopf einer kurzen
    // Schlussantwort, an die Forge seine Pruefung haengt (das war schon vorher so) - nie etwas vom Verlauf davor
    expect(Math.max(...rows.map((r) => r.reread)), lage).toBeLessThanOrEqual(12)
    expect(sim.zugleich).toBe(1)
    // Stufe, Werkzeugliste und tool_choice wechseln nie (die versteckte Titel-Nachfrage hat auf llama-server ihr eigenes tool_choice)
    const vorn = new Set(sim.reqs.filter((r) => !/Gib diesem Chat einen Titel/.test(JSON.stringify(r.body.messages.at(-1)))).map((r) => JSON.stringify([r.body.tools, (r.body as unknown as { tool_choice?: string }).tool_choice, r.body.reasoning_effort, r.body.chat_template_kwargs?.reasoning_effort])))
    expect(vorn.size).toBe(1)

    // Gespeichert ist, was die Oberflaeche braucht - und nie die rohen Zeilen
    const s = f.sessions.getSession(id)
    const antwort = s.messages.find((m) => m.zwischen?.wuensche)!
    expect(antwort.content.trim()).toBe('Ja, den Knopf mache ich gleich grün. Die Tabelle fehlt noch.')
    expect(antwort.zwischen!.wuensche!.map((w) => [w.text, w.stand])).toEqual([['grüner Knopf', 'erledigt']]) // gesagt hat es das Modell erst im naechsten Auftrag
    expect(s.messages.filter((m) => m.steerId)).toHaveLength(3)
    expect(s.messages.filter((m) => m.zwischen?.auf.length)).toHaveLength(3)
    expect(s.messages.filter((m) => m.zwischen?.still)).toHaveLength(0)
    expect(s.messages.some((m) => /^(?:Kommt dazu|Erledigt):/m.test(m.content))).toBe(false)
  }, 60_000)
})
