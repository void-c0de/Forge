// Welle 87 (Fahrplan Schritt 9): Der Rechner bleibt wach, solange ein Auftrag rechnet - der Bildschirm darf ausgehen. Geprueft wird die
// Verdrahtung (wach-wire.ts) mit nachgestelltem Energiesparblocker und nachgestellten Auftraegen; kein Modell, nur erfundene Daten.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../src/core/types'

const h = vi.hoisted(() => ({
  settings: null as unknown as Settings,
  blocker: [] as { id: number; art: string; an: boolean }[],
  strom: new Map<string, () => void>(),
  akku: false,
  laeufe: [] as { runId: string; status: string }[],
  freigaben: [] as { runId: string }[],
  fragen: [] as { runId: string }[]
}))
vi.mock('electron', () => ({
  app: { on: () => undefined },
  powerSaveBlocker: {
    start: (art: string) => { h.blocker.push({ id: h.blocker.length + 1, art, an: true }); return h.blocker.length },
    stop: (id: number) => { h.blocker[id - 1]!.an = false },
    isStarted: (id: number) => h.blocker[id - 1]?.an === true
  },
  powerMonitor: { on: (e: string, f: () => void) => void h.strom.set(e, f), get onBatteryPower() { return h.akku } }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => h.settings }
})
vi.mock('../src/main/runs', () => ({
  anyRunLive: () => h.laeufe.some((r) => r.status === 'running' || r.status === 'queued'),
  listRuns: () => h.laeufe,
  pendingPermissions: () => h.freigaben,
  pendingAskList: () => h.fragen
}))

import { registerAutoWach } from '../src/main/wach-wire'
import { sollWach } from '../src/main/wach'
import { emitToSinks } from '../src/main/bus'
import { IPC } from '../src/core/ipc-channels'

const tick = (): Promise<void> => new Promise((r) => setImmediate(r))
const aktiv = (): { art: string }[] => h.blocker.filter((b) => b.an)
async function liste(...l: [string, string][]): Promise<void> {
  h.laeufe = l.map(([runId, status]) => ({ runId, status }))
  emitToSinks(IPC.RUN_LIST_CHANGED, h.laeufe)
  await tick()
}
const plattform = (p: string): void => void Object.defineProperty(process, 'platform', { value: p })
const echt = process.platform
registerAutoWach()

beforeEach(async () => {
  plattform(echt)
  h.akku = false
  h.freigaben = []
  h.fragen = []
  h.settings.agent = { ...h.settings.agent, wachBeimAuftrag: true }
  h.settings.remote = { ...h.settings.remote, enabled: false }
  await liste()
  h.blocker.length = 0
})

describe('Welle 87: wach, solange ein Auftrag laeuft', () => {
  it('w87: der Blocker ist genau dann aktiv, wenn mindestens ein Auftrag laeuft (4 Zustandswechsel), und laesst den Bildschirm ausgehen', async () => {
    expect(aktiv()).toEqual([])
    await liste(['a', 'running']) // 0 -> 1
    expect(aktiv().map((b) => b.art)).toEqual(['prevent-app-suspension'])
    await liste(['a', 'running'], ['b', 'running']) // 1 -> 2: kein zweiter Blocker
    expect(aktiv()).toHaveLength(1)
    await liste(['a', 'success'], ['b', 'running']) // 2 -> 1: bleibt
    expect(aktiv()).toHaveLength(1)
    await liste(['a', 'success'], ['b', 'success']) // 1 -> 0: frei
    expect(aktiv()).toEqual([])
    expect(h.blocker).toHaveLength(1) // ueber alle vier Wechsel genau einmal gestartet und einmal beendet
  })

  it('w87: Standard ist an; ausgeschaltet haelt Forge den Rechner nicht von selbst wach', async () => {
    const { DEFAULT_SETTINGS } = await import('../src/core/types')
    expect(DEFAULT_SETTINGS.agent.wachBeimAuftrag).toBe(true)
    h.settings.agent = { ...h.settings.agent, wachBeimAuftrag: false }
    await liste(['a', 'running'])
    expect(aktiv()).toEqual([])
  })

  it('w87: wartet der Auftrag auf eine Freigabe oder Antwort, bleibt der Rechner nur am Netz und mit Fernzugriff wach', async () => {
    await liste(['a', 'running'])
    expect(aktiv()).toHaveLength(1)
    // niemand kann von fern antworten: schlafen ist erlaubt, die Frage steht nach dem Aufwachen noch da
    h.freigaben = [{ runId: 'a' }]
    emitToSinks(IPC.RUN_EVENT, { type: 'permission_request', runId: 'a' })
    await tick()
    expect(aktiv()).toEqual([])
    // beantwortet: es wird wieder gerechnet
    h.freigaben = []
    emitToSinks(IPC.PERMISSION_RESOLVED, { runId: 'a', callId: 'c' })
    await tick()
    expect(aktiv()).toHaveLength(1)
    // Fernzugriff an: die Antwort kann vom Handy kommen - wach bleiben (am Netz)
    h.settings.remote = { ...h.settings.remote, enabled: true }
    h.fragen = [{ runId: 'a' }]
    emitToSinks(IPC.RUN_EVENT, { type: 'ask_user', runId: 'a' })
    await tick()
    expect(aktiv()).toHaveLength(1)
    // ein zweiter Auftrag rechnet daneben weiter: wach, auch ohne Fernzugriff
    h.settings.remote = { ...h.settings.remote, enabled: false }
    await liste(['a', 'running'], ['b', 'running'])
    expect(aktiv()).toHaveLength(1)
    h.fragen = []
    emitToSinks(IPC.ASK_RESOLVED, { runId: 'a', askId: 'x' })
    await liste()
    expect(aktiv()).toEqual([])
  })

  it('w87: Windows im Akkubetrieb - rechnen haelt wach, warten nie (auch mit Fernzugriff); der Wechsel der Stromquelle wirkt sofort', async () => {
    plattform('win32')
    h.settings.remote = { ...h.settings.remote, enabled: true }
    h.akku = true
    await liste(['a', 'running'])
    expect(aktiv()).toHaveLength(1) // der Auftrag wird zu Ende gebracht
    h.freigaben = [{ runId: 'a' }]
    emitToSinks(IPC.RUN_EVENT, { type: 'permission_request', runId: 'a' })
    await tick()
    expect(aktiv()).toEqual([]) // wartet und niemand da: den Akku nicht leeren
    h.akku = false
    h.strom.get('on-ac')!()
    await tick()
    expect(aktiv()).toHaveLength(1) // am Netz mit Fernzugriff: wach bleiben
    h.akku = true
    h.strom.get('on-battery')!()
    await tick()
    expect(aktiv()).toEqual([])
  })

  it('w87: Tokens und andere Lauf-Ereignisse loesen keine Pruefung aus (keine Last im Lauf)', async () => {
    await liste(['a', 'running'])
    h.laeufe = [] // die Liste aendert sich, gemeldet wird aber nur ein Token
    for (let i = 0; i < 50; i++) emitToSinks(IPC.RUN_EVENT, { type: 'token', runId: 'a', text: 'x', channel: 'content' })
    await tick()
    expect(aktiv()).toHaveLength(1)
  })

  it('w87: ein Entwicklungsserver oder verschobener Befehl im Hintergrund haelt den Rechner nicht wach, ein Auftrag im Hintergrund schon', async () => {
    const eintrag = (o: Record<string, unknown>): Record<string, unknown> => ({ id: 'x', sessionId: 's', cwd: '', prompt: 'npm run dev', title: 'erfunden', status: 'running', startedAt: 1, step: 'Läuft', sandboxed: false, ...o })
    // der Server laeuft nach dem Auftrag tagelang weiter - er rechnet nicht fuer einen Auftrag
    emitToSinks(IPC.BG_TASKS_CHANGED, [eintrag({ kind: 'server', url: 'http://localhost:5173/' }), eintrag({ id: 'y', kind: 'befehl', prompt: 'npx tsc --watch' })])
    await tick()
    expect(aktiv()).toEqual([])
    emitToSinks(IPC.BG_TASKS_CHANGED, [eintrag({ kind: 'server' }), eintrag({ id: 'z', kind: 'auftrag', prompt: 'Erfundener Auftrag' })])
    await tick()
    expect(aktiv()).toHaveLength(1)
    emitToSinks(IPC.BG_TASKS_CHANGED, [eintrag({ kind: 'server' }), eintrag({ id: 'z', kind: 'auftrag', status: 'done', finishedAt: 2 })])
    await tick()
    expect(aktiv()).toEqual([])
    emitToSinks(IPC.BG_TASKS_CHANGED, [])
    await tick()
  })

  it('w87: sollWach - die Regel als Tabelle', () => {
    const l = { an: true, laeuft: true, wartet: false, akku: false, fernzugriff: false }
    expect(sollWach(l)).toBe(true)
    expect(sollWach({ ...l, laeuft: false })).toBe(false)
    expect(sollWach({ ...l, an: false })).toBe(false)
    expect(sollWach({ ...l, akku: true })).toBe(true)
    expect(sollWach({ ...l, wartet: true })).toBe(false)
    expect(sollWach({ ...l, wartet: true, fernzugriff: true })).toBe(true)
    expect(sollWach({ ...l, wartet: true, fernzugriff: true, akku: true })).toBe(false)
  })
})
