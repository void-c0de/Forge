// Welle 71: Leichtgewicht - Vorrang fuer die Engine, alte Schalter fallen weg. (Einlaufender Text und Ruhe: test/w74-ausgabe-*.)
// Ausschliesslich frei erfundene Testdaten (Regel 5a).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { constants } from 'node:os'
import { SettingsSchema } from '../src/core/types'
import { createEnginePriority, ENGINE_RETRY_MS, PRIORITY_RELEASE_MS } from '../src/main/engine-priority'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('ein altes limitFps/aurora in den Einstellungen wird beim Laden verworfen', () => {
  const alt = SettingsSchema.parse({ ui: { limitFps: false, aurora: true } }).ui
  expect(alt).not.toHaveProperty('limitFps')
  expect(alt).not.toHaveProperty('aurora')
})

describe('Vorrang fuer die Engine (Windows)', () => {
  const P = constants.priority
  const make = (platform = 'win32', env: Record<string, string> = {}) => {
    const set = vi.fn()
    const list = vi.fn(async () => [{ name: 'strata.exe', pid: 50 }, { name: 'strata-vision.exe', pid: 51 }, { name: 'llama-swap.exe', pid: 52 }, { name: 'python.exe', pid: 53 }])
    const alive = vi.fn(() => true)
    const pr = createEnginePriority({ listProcesses: list, uiProcs: () => [{ pid: 1, type: 'Browser' }, { pid: 2, type: 'GPU' }, { pid: 3, type: 'Tab' }, { pid: 4, type: 'Utility' }], set, alive, platform, env })
    return { pr, set, list, alive }
  }
  it('Engine hoch, Fenster und Grafikprozess runter - nie der Hauptprozess; danach zurueck', async () => {
    vi.useFakeTimers()
    const { pr, set, list } = make()
    await pr.onBusy(true)
    expect(set.mock.calls).toEqual([[2, P.PRIORITY_BELOW_NORMAL], [3, P.PRIORITY_BELOW_NORMAL], [50, P.PRIORITY_ABOVE_NORMAL]])
    await pr.onBusy(false)
    await pr.onBusy(true) // naechste Werkzeugrunde: nichts neu setzen, keine neue Prozessliste
    expect(list).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledTimes(3)
    await pr.onBusy(false)
    vi.advanceTimersByTime(PRIORITY_RELEASE_MS)
    expect(set.mock.calls.slice(3)).toEqual([[2, P.PRIORITY_ABOVE_NORMAL], [3, P.PRIORITY_NORMAL]])
  })
  it('neue Engine nach einem Neustart wird erkannt; Fehler schaden nicht', async () => {
    const { pr, set, list, alive } = make()
    await pr.onBusy(true)
    alive.mockReturnValue(false)
    list.mockResolvedValue([{ name: 'llama-server.exe', pid: 60 }])
    await pr.onBusy(true)
    expect(set).toHaveBeenLastCalledWith(60, P.PRIORITY_ABOVE_NORMAL)
    list.mockRejectedValue(new Error('weg'))
    await expect(pr.onBusy(true)).resolves.toBeUndefined()
    pr.dispose()
  })
  it('Kaltstart: laedt der Server noch, wird die Engine spaeter gefunden; nach dem Lauf sucht niemand weiter', async () => {
    vi.useFakeTimers()
    const { pr, set, list } = make()
    list.mockResolvedValue([])
    await pr.onBusy(true)
    await vi.advanceTimersByTimeAsync(ENGINE_RETRY_MS)
    expect(list).toHaveBeenCalledTimes(2)
    list.mockResolvedValue([{ name: 'strata.exe', pid: 70 }])
    await vi.advanceTimersByTimeAsync(ENGINE_RETRY_MS)
    expect(set).toHaveBeenLastCalledWith(70, P.PRIORITY_ABOVE_NORMAL)
    await vi.advanceTimersByTimeAsync(ENGINE_RETRY_MS * 3)
    expect(list).toHaveBeenCalledTimes(3)
    pr.dispose()
    const b = make()
    b.list.mockResolvedValue([])
    await b.pr.onBusy(true)
    await b.pr.onBusy(false)
    await vi.advanceTimersByTimeAsync(ENGINE_RETRY_MS * 3)
    expect(b.list).toHaveBeenCalledTimes(1)
  })
  it('Linux und FORGE_ENGINE_PRIORITY=0: nichts', async () => {
    for (const m of [make('linux'), make('win32', { FORGE_ENGINE_PRIORITY: '0' })]) {
      await m.pr.onBusy(true)
      expect(m.set).not.toHaveBeenCalled()
      expect(m.list).not.toHaveBeenCalled()
    }
  })
})
