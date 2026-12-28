// Welle 18 C Punkt 9: Forge-Doktor (doctor.ts) ohne Electron - alle Abfragen sind erfundene Abhaengigkeiten. Geprueft werden
// Ampel (gruen/gelb/rot), "Was tun?" je Punkt, Knoepfe (verwaister Server -> Beenden, Server starten, Einstellungen) und dass ein
// haengender Dienst den Doktor nicht blockiert. Kein echter Prozess, kein Netz; nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, type ServerStatus, type UpdateStatus } from '../src/core/types'
import { runDoctor, summarize, withTimeout, updateItem, diskItem, orphanItems, serverItem, gpuItem, type DoctorDeps } from '../src/main/doctor'

const NOW = Date.UTC(2026, 5, 1)
const GIB = 1024 ** 3

const running: ServerStatus = { state: 'running', managedByForge: true, pid: 4242, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: 1 }

function deps(over: Partial<DoctorDeps> = {}): DoctorDeps {
  return {
    platform: 'linux',
    probe: async (names) => ({ found: true, name: names[0], path: `/erfunden/bin/${names[0]}`, version: `${names[0]} 1.2.3` }),
    settings: { model: DEFAULT_SETTINGS.model, server: DEFAULT_SETTINGS.server, web: DEFAULT_SETTINGS.web },
    llama: { exe: '/erfunden/llama-swap', config: '/erfunden/llama-swap.yaml', exeExists: true, configExists: true, modelCount: 2 },
    serverStatus: async () => running,
    modelsInfo: async () => ({ status: 'ok', models: [{ id: DEFAULT_SETTINGS.model.model, loaded: true }], current: DEFAULT_SETTINGS.model.model, fromCache: false, fetchedAt: 1 }) as never,
    modelLoadState: async () => 'loaded',
    probeWindow: async () => ({ contextWindow: 65536, source: 'server' }),
    fallbackWindow: () => ({ contextWindow: 32768, source: 'estimated' }),
    searxng: async () => ({ alive: true, installed: true, url: 'http://127.0.0.1:8888', autoStart: true, dir: '/erfunden/searxng' }),
    updateStatus: () => ({ dev: false, token: { set: true, encrypted: true }, lastResult: 'aktuell', lastCheckAt: NOW - 1000 }) as unknown as UpdateStatus,
    gpu: async () => ({ kind: 'linux', enabled: true, chosen: { node: '/dev/dri/renderD129', driver: 'i915' }, nodes: 2 }),
    disk: () => ({ dir: '/erfunden/daten', freeBytes: 50 * GIB }),
    dataDir: () => ({ dir: '/erfunden/daten', writable: true, readOnlyDir: null, lock: { state: 'eigen', message: 'ok' } }),
    now: () => NOW,
    ...over
  }
}

describe('Forge-Doktor', () => {
  it('alles bereit -> gruen, jede Gruppe vertreten, keine roten Punkte', async () => {
    const r = await runDoctor(deps())
    expect(r.level).toBe('gruen')
    expect(r.summary).toBe('Alles bereit.')
    expect(r.at).toBe(NOW)
    for (const g of ['werkzeuge', 'server', 'dienste', 'system']) expect(r.items.some((i) => i.group === g)).toBe(true)
    expect(r.items.filter((i) => i.level === 'error')).toEqual([])
    const ids = r.items.map((i) => i.id)
    for (const id of ['node', 'python', 'cxx', 'git', 'build', 'llama-exe', 'llama-config', 'server', 'model', 'nctx', 'orphan', 'update-token', 'gpu', 'disk', 'datadir']) {
      expect(ids).toContain(id)
    }
  })

  it('fehlender Compiler und llama-swap ohne laufenden Server -> rot, mit "Was tun?" und Knopf Einstellungen', async () => {
    const r = await runDoctor(deps({
      probe: async (names) => (names.includes('g++') ? { found: false } : { found: true, name: names[0], version: '1' }),
      llama: { exe: '/erfunden/fehlt', config: '/erfunden/fehlt.yaml', exeExists: false, configExists: false, modelCount: 0 },
      serverStatus: async () => ({ ...running, state: 'stopped', managedByForge: false, pid: null })
    }))
    expect(r.level).toBe('rot')
    const cxx = r.items.find((i) => i.id === 'cxx')!
    expect(cxx.level).not.toBe('ok')
    expect(cxx.fix).toMatch(/build-essential|g\+\+/)
    const exe = r.items.find((i) => i.id === 'llama-exe')!
    expect(exe.level).toBe('error')
    expect(exe.action).toMatchObject({ kind: 'open-settings', tab: 'server' })
    // Server aus, aber Modell-ID nicht pruefbar -> nur Info, kein Abruf
    expect(r.items.find((i) => i.id === 'model')!.level).toBe('info')
  })

  it('verwaister llama-server -> roter Punkt mit Knopf "Beenden" fuer genau diese PID', () => {
    const st: ServerStatus = { ...running, state: 'stopped', managedByForge: false, pid: null, otherModelProcesses: ['llama-server'], orphanModelProcesses: [{ pid: 31337, name: 'llama-server', port: 8099 }] as never }
    const items = orphanItems(st)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ level: 'error', action: { kind: 'kill-orphan', pid: 31337 } })
    expect(items[0]!.detail).toContain('31337')
    expect(serverItem(st, true).fix).toMatch(/verwaist/)
    // anderer, nicht verwaister Server -> nur gelb, kein Beenden-Knopf
    const other = orphanItems({ ...st, orphanModelProcesses: [] })
    expect(other[0]).toMatchObject({ level: 'warn' })
    expect(other[0]!.action).toBeUndefined()
  })

  it('Update-Token: fehlt = Info, abgelaufen = rot, laeuft bald ab = gelb', () => {
    const base = { dev: false, token: { set: true, encrypted: true }, lastCheckAt: 1 } as unknown as UpdateStatus
    const ohne = { ...base, token: { set: false, encrypted: false } }
    expect(updateItem(ohne, NOW).level).toBe('info')
    // ohne Token: geht (oeffentlich), geht noch nicht (privat), GitHub bremst - nie rot
    expect(updateItem({ ...ohne, ohneZugang: true, lastResult: 'aktuell' }, NOW)).toMatchObject({ level: 'ok', detail: expect.stringMatching(/ohne eigenen Zugang · Forge ist aktuell/) })
    expect(updateItem({ ...ohne, lastResult: 'ohne-token' }, NOW)).toMatchObject({ level: 'info', detail: expect.stringMatching(/gerade noch deinen Zugang/) })
    expect(updateItem({ ...ohne, lastResult: 'warten', message: 'Ab 14:30 Uhr geht es wieder.' }, NOW)).toMatchObject({ level: 'info', detail: 'Ab 14:30 Uhr geht es wieder.' })
    // abgelehnt oder unlesbar, aber es geht ohne: kein Fehler
    expect(updateItem({ ...base, ohneZugang: true, lastResult: 'aktuell', token: { set: true, encrypted: false, unreadable: true } }, NOW).level).toBe('ok')
    expect(updateItem({ ...base, token: { set: true, encrypted: true, invalid: true } }, NOW).level).toBe('error')
    expect(updateItem({ ...base, token: { set: true, encrypted: true, expiresAt: new Date(NOW - 86_400_000).toISOString() } }, NOW).level).toBe('error')
    expect(updateItem({ ...base, token: { set: true, encrypted: true, expiresAt: new Date(NOW + 3 * 86_400_000).toISOString() } }, NOW).level).toBe('warn')
  })

  it('Speicher: < 1 GB rot, < 5 GB gelb, unbekannt Info; iGPU Windows nicht eingetragen = gelb', () => {
    expect(diskItem({ dir: '/x', freeBytes: GIB / 2 }).level).toBe('error')
    expect(diskItem({ dir: '/x', freeBytes: 3 * GIB }).level).toBe('warn')
    expect(diskItem({ dir: '/x', freeBytes: null }).level).toBe('info')
    expect(gpuItem({ kind: 'win', enabled: true, packaged: true, set: false }).level).toBe('warn')
    expect(gpuItem({ kind: 'win', enabled: true, packaged: true, set: true }).level).toBe('ok')
  })

  it('haengender Dienst blockiert nicht; werfende Abfragen werden zu Punkten statt Fehlern', async () => {
    expect(await withTimeout(new Promise<number>(() => undefined), 20, 7)).toBe(7)
    const r = await runDoctor(deps({
      dataDir: () => { throw new Error('erfundener Fehler im Datenordner') },
      disk: () => { throw new Error('statfs kaputt') },
      updateStatus: () => { throw new Error('kein Updater') }
    }))
    expect(r.items.find((i) => i.id === 'datadir')).toMatchObject({ level: 'error', detail: 'erfundener Fehler im Datenordner' })
    expect(r.items.find((i) => i.id === 'disk')!.level).toBe('info')
    expect(r.items.find((i) => i.id === 'update-token')!.level).toBe('info')
  })

  it('summarize: Zaehlung und Ampel', () => {
    const it2 = (level: 'ok' | 'warn' | 'error') => ({ id: level, group: 'system' as const, label: 'x', level, detail: '' })
    expect(summarize([it2('ok')]).level).toBe('gruen')
    expect(summarize([it2('ok'), it2('warn')])).toMatchObject({ level: 'gelb' })
    expect(summarize([it2('error'), it2('warn')]).summary).toBe('1 Problem, 1 Hinweis – unten steht jeweils, was zu tun ist.')
  })
})
