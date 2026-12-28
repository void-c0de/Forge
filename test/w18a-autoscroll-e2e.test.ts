// Welle 18 Paket A: Mittelklick-Schnellscrollen im GEBAUTEN Electron (out/main/index.js) unter xvfb - echte Eingaben ueber
// sendInputEvent. 1) Standard: Blink-Schalter MiddleClickAutoscroll greift, Chromium scrollt selbst (kein Anker von Forge).
// 2) FORGE_BLINK_AUTOSCROLL=0 (Schalter weg): der Ersatz aus lib/autoscroll.ts erkennt das fehlende Scrollen, zeigt den
// Anker in Forge-Lila, scrollt nach Abstand und endet mit Esc. In Eingabefeldern passiert in beiden Faellen nichts.
import { describe, it, expect } from 'vitest'
import { spawn, execSync } from 'node:child_process'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electronBin = require('electron') as string
const root = resolve(import.meta.dirname, '..')
const noDisplay = process.platform === 'linux' && !process.env['DISPLAY'] && !process.env['WAYLAND_DISPLAY']

interface Cycle { stateAfterClick: string; afterDown: number; afterUp: number; markerShown: boolean; scrolled: number; markerAfterEsc: boolean; afterEsc: number; later: number }
interface Probe { ok: boolean; error?: string; area: Cycle; input: Cycle; pasted: boolean; state: string; blinkFeatures: string }
const linux = process.platform === 'linux'

async function probe(extraEnv: Record<string, string>): Promise<Probe> {
  if (!existsSync(join(root, 'out/main/index.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
  const data = await mkdtemp(join(tmpdir(), 'forge-w18a-data-'))
  await mkdir(join(data, 'Forge'), { recursive: true })
  const cfgPath = join(data, 'e2e.json')
  await writeFile(cfgPath, JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', cwd: data, steps: [], probe: 'autoscroll' }))
  const env: NodeJS.ProcessEnv = { ...process.env, FORGE_E2E_CONFIG: cfgPath, FORGE_E2E_DATA: data, ...extraEnv }
  delete env['ELECTRON_RUN_AS_NODE']
  const extra = process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []
  const child = spawn(electronBin, [join(root, 'out/main/index.js'), ...extra], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += String(d)))
  child.stderr.on('data', (d) => (err += String(d)))
  await new Promise<void>((res) => { child.on('exit', () => res()); child.on('error', (e) => { err += String(e); res() }) })
  const line = out.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  expect(line, 'stdout:\n' + out + '\nstderr:\n' + err.slice(-3000)).toBeDefined()
  const r = JSON.parse(line!.slice('FORGE_E2E_RESULT '.length)) as Probe
  if (process.env['FORGE_W18A_DEBUG']) console.log('PROBE', JSON.stringify(r))
  return r
}

describe.skipIf(noDisplay)('Welle 18: Mittelklick-Schnellscrollen im gebauten Electron', () => {
  it('Blink-Schalter greift: Chromium scrollt selbst, Forge zeigt keinen eigenen Anker; Eingabefeld bleibt unberuehrt', async () => {
    const r = await probe({})
    expect(r.ok, r.error ?? '').toBe(true)
    expect(r.blinkFeatures).toContain('MiddleClickAutoscroll')
    expect(r.area.stateAfterClick).toBe('works') // kein auxclick -> Chromium hat uebernommen
    expect(r.area.markerShown).toBe(false) // kein doppeltes Scrollen
    expect(r.area.scrolled).toBeGreaterThan(200) // Maus 150 px unter dem Anker -> schnell nach unten
    expect(r.area.later - r.area.afterEsc).toBeLessThan(5) // Esc beendet auch Chromiums Scrollen
    // Eingabefeld (Linux: Mittelklick = Einfuegen): auch Chromiums Scrollen startet dort nicht, Position bleibt
    expect(r.input.markerShown).toBe(false)
    expect(r.input.scrolled).toBe(120)
    expect(r.input.later).toBe(120)
    if (linux) expect(r.pasted).toBe(true) // Einfuegen per Mittelklick geht weiter
  }, 90000)

  it('ohne Schalter uebernimmt der Ersatz: Anker in Lila, Tempo nach Abstand, Esc beendet; Eingabefeld bleibt unberuehrt', async () => {
    const r = await probe({ FORGE_BLINK_AUTOSCROLL: '0' })
    expect(r.ok, r.error ?? '').toBe(true)
    expect(r.blinkFeatures).not.toContain('MiddleClickAutoscroll')
    expect(r.area.stateAfterClick).toBe('broken') // auxclick kam -> Chromium scrollt nicht selbst
    expect(r.area.markerShown).toBe(true)
    expect(r.area.scrolled).toBeGreaterThan(200)
    expect(r.area.markerAfterEsc).toBe(false)
    expect(r.area.later - r.area.afterEsc).toBeLessThan(5) // nach Esc steht es still
    // Eingabefeld: kein Anker, der Bereich drumherum scrollt nicht
    expect(r.input.markerShown).toBe(false)
    expect(r.input.scrolled).toBe(120)
    expect(r.input.later).toBe(120)
    if (linux) expect(r.pasted).toBe(true)
  }, 90000)
})
