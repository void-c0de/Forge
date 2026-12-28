// Welle 16, NUR unter Windows (laeuft in der Windows-Action vor dem Bau, .github/workflows/windows.yml; unter Linux uebersprungen):
// iGPU-Wahl mit dem echten reg.exe (%SystemRoot%\System32, ohne Shell) fuer einen ERFUNDENEN Programmpfad mit Leerzeichen und
// Umlauten - schreiben, beim zweiten Mal nichts schreiben, entfernen. Der Testwert wird am Ende immer geloescht.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { applyWinGpuPreference, GPU_PREF_KEY } from '../src/main/gpu-win'
import { windowsSystemTool } from '../src/core/platform'

const EXE = 'C:\\Forge Testordner Ä ö ü (erfunden)\\Forge-Welle16-Test.exe'
const reg = (): string => windowsSystemTool('reg')
const query = (): string | null => {
  try {
    return execFileSync(reg(), ['query', GPU_PREF_KEY, '/v', EXE], { encoding: 'utf8', windowsHide: true })
  } catch {
    return null
  }
}

describe.runIf(process.platform === 'win32')('Windows: echte Registry (erfundener Pfad)', () => {
  afterAll(() => {
    try { execFileSync(reg(), ['delete', GPU_PREF_KEY, '/v', EXE, '/f'], { windowsHide: true, stdio: 'ignore' }) } catch { /* schon weg */ }
  })

  it('schreiben -> unveraendert -> entfernen -> nichts zu entfernen', async () => {
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE })).toBe('written')
    expect(query()).toMatch(/REG_SZ\s+GpuPreference=1;/)
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE })).toBe('unchanged')
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE })).toBe('removed')
    expect(query()).toBeNull()
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE })).toBe('absent')
  }, 30_000)
})
