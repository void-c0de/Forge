// Echter Electron-Start unter Linux (xvfb) mit einem Fake-Mount-Ordner, der eine Windows-Partition simuliert
// (<tmp>/media/testnutzer/Windows/Users/anna/AppData/Roaming/Forge mit ERFUNDENEN Wissenspunkten und Chats).
// 1. Start: Dialog „Deine Forge-Daten von Windows gefunden“ erscheint, „Ja, gemeinsam nutzen“ wird geklickt.
// 2. Neustart: die erfundenen Windows-Wissenspunkte (und der vorher nur unter Linux vorhandene) stehen in memory:list (Galaxie).
// 3. Nur lesbar (echter read-only Bind-Mount, nur als root moeglich): Punkte bleiben sichtbar, Forge stuerzt nicht ab.
// 4. Wieder schreibbar: Forge benutzt den gemeinsamen Ordner wieder, nichts mehr nachzutragen.
import { describe, it, expect } from 'vitest'
import { spawn, execSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { renderMarkdown } from '../src/core/memory/store'
import type { MemoryPoint } from '../src/core/types'

const require = createRequire(import.meta.url)
const electronBin = require('electron') as string
const root = resolve(import.meta.dirname, '..')

const pt = (id: string, title: string, updatedAt = 1000): MemoryPoint => ({
  id, title, body: `Erfundener Testinhalt: ${title}.`, tags: ['test'], links: [], project: null, createdAt: 1000, updatedAt, uses: 0
})

function fakeForge(dir: string, points: MemoryPoint[], sessions: string[], settings?: unknown): void {
  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(join(dir, 'sessions'), { recursive: true })
  writeFileSync(join(dir, 'memory', 'index.json'), JSON.stringify({ version: 1, points }, null, 2))
  for (const p of points) writeFileSync(join(dir, 'memory', `${p.id}.md`), renderMarkdown(p))
  for (const s of sessions) writeFileSync(join(dir, 'sessions', `${s}.json`), JSON.stringify({ id: s, title: 'Erfundener Chat', cwd: '', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }))
  if (settings) writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings, null, 2))
}

interface E2eOut { ok: boolean; error?: string; offerText?: string; resultText?: string; memory?: { title: string; readOnly: boolean }[]; info?: Record<string, unknown> }

async function runApp(tmp: string, data: string, scan: string, winData: 'offer' | 'list'): Promise<{ result: E2eOut; code: number | null; log: string }> {
  const cfgPath = join(tmp, `e2e-${winData}.json`)
  writeFileSync(cfgPath, JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', cwd: tmp, steps: [], winData, ...(process.env['FORGE_E2E_SHOTS'] ? { screenshotDir: process.env['FORGE_E2E_SHOTS'] } : {}) }))
  const env: NodeJS.ProcessEnv = { ...process.env, FORGE_E2E_CONFIG: cfgPath, FORGE_E2E_DATA: data, FORGE_WINDATA_SCAN: scan }
  delete env['ELECTRON_RUN_AS_NODE']
  const extra = typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []
  const child = spawn(electronBin, [join(root, 'out/main/index.js'), ...extra], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += String(d)))
  child.stderr.on('data', (d) => (err += String(d)))
  const code = await new Promise<number | null>((res) => {
    child.on('exit', (c) => res(c))
    child.on('error', (e) => { err += String(e); res(-1) })
  })
  const line = out.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  const log = 'stdout:\n' + out + '\nstderr:\n' + err
  if (!line) throw new Error('Kein Ergebnis.\n' + log)
  return { result: JSON.parse(line.slice('FORGE_E2E_RESULT '.length)) as E2eOut, code, log }
}

/** Read-only Bind-Mount (wie eine durch Windows-Schnellstart gesperrte NTFS-Partition) - nur als root moeglich. */
function tryReadOnly(dir: string): boolean {
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) return false
  const a = spawnSync('mount', ['--bind', dir, dir])
  if (a.status !== 0) return false
  const b = spawnSync('mount', ['-o', 'remount,bind,ro', dir])
  if (b.status !== 0) {
    spawnSync('umount', [dir])
    return false
  }
  return true
}

describe.skipIf(process.platform !== 'linux')('E2E Linux: Windows-Daten gemeinsam nutzen', () => {
  it('Startdialog findet die Windows-Daten, Uebernahme mit Zusammenfuehren, nach Neustart in der Galaxie-Liste', async () => {
    if (!existsSync(join(root, 'out/main/index.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
    const tmp = mkdtempSync(join(tmpdir(), 'forge-e2e-windata-'))
    const media = join(tmp, 'media', 'testnutzer')
    const mount = join(media, 'Windows')
    const forge = join(mount, 'Users', 'anna', 'AppData', 'Roaming', 'Forge')
    fakeForge(forge, [pt('e2e00001', 'Windows-E2E-Punkt Alpha'), pt('e2e00002', 'Windows-E2E-Punkt Beta')], ['w1', 'w2', 'w3'], {
      model: { baseUrl: 'http://127.0.0.1:8080/v1' }, data: { pathMap: [], perOs: {} }
    })
    // Linux hatte schon eigene (erfundene) Daten im Standardordner
    const data = join(tmp, 'appdata')
    const base = join(data, 'Forge')
    fakeForge(base, [pt('e2e00009', 'Linux-E2E-Punkt Gamma', 2000)], ['l1'])

    // 1. Erster Start: Dialog, „Ja, gemeinsam nutzen“
    const r1 = await runApp(tmp, data, media, 'offer')
    expect(r1.result.ok, (r1.result.error ?? '') + r1.log).toBe(true)
    expect(r1.result.offerText).toContain('Deine Forge-Daten von Windows gefunden')
    expect(r1.result.offerText).toContain('2 Einträge im Gedächtnis, 3 Chats')
    expect(r1.result.offerText).toContain('C:\\Users\\anna\\AppData\\Roaming\\Forge')
    expect(r1.result.resultText).toMatch(/Erledigt/)
    expect(r1.code).toBe(0)
    const pointer = JSON.parse(readFileSync(join(base, 'datadir.json'), 'utf8')) as { dir: string; anchor: { mount: string; rel: string; letter: string } }
    expect(pointer.dir).toBe(forge)
    expect(pointer.anchor).toMatchObject({ mount, rel: 'Users/anna/AppData/Roaming/Forge', letter: 'C:' })
    // zusammengefuehrt: Linux-Punkt und -Chat liegen jetzt im gemeinsamen Ordner, Laufwerks-Zuordnung eingetragen
    const shared = JSON.parse(readFileSync(join(forge, 'memory', 'index.json'), 'utf8')) as { points: MemoryPoint[] }
    expect(shared.points.map((p) => p.title).sort()).toEqual(['Linux-E2E-Punkt Gamma', 'Windows-E2E-Punkt Alpha', 'Windows-E2E-Punkt Beta'])
    expect(existsSync(join(forge, 'sessions', 'l1.json'))).toBe(true)
    expect(JSON.parse(readFileSync(join(forge, 'settings.json'), 'utf8')).data.pathMap).toEqual([{ windows: 'C:\\', linux: mount }])

    // 2. Neustart: memory:list (Galaxie) liest aus dem gemeinsamen Ordner
    const r2 = await runApp(tmp, data, media, 'list')
    expect(r2.result.ok, (r2.result.error ?? '') + r2.log).toBe(true)
    expect(r2.result.info?.['current']).toBe(forge)
    expect(r2.result.memory!.map((m) => m.title).sort()).toEqual(['Linux-E2E-Punkt Gamma', 'Windows-E2E-Punkt Alpha', 'Windows-E2E-Punkt Beta'])
    expect(r2.result.memory!.every((m) => !m.readOnly)).toBe(true)
    expect(JSON.parse(readFileSync(join(forge, 'datadir-roots.json'), 'utf8')).linux).toBe(forge)

    // 3. Partition nur lesbar (Windows-Schnellstart): sichtbar, kein Absturz, Hinweis
    if (tryReadOnly(mount)) {
      let r3: Awaited<ReturnType<typeof runApp>>
      try {
        r3 = await runApp(tmp, data, media, 'list')
      } finally {
        spawnSync('umount', [mount])
      }
      expect(r3.result.ok, (r3.result.error ?? '') + r3.log).toBe(true)
      expect(r3.result.info?.['readOnlyDir']).toBe(forge)
      expect(r3.result.info?.['current']).toBe(base)
      expect(String(r3.result.info?.['error'])).toMatch(/nur lesbar/)
      const titles = r3.result.memory!.map((m) => m.title)
      expect(titles).toEqual(expect.arrayContaining(['Windows-E2E-Punkt Alpha', 'Windows-E2E-Punkt Beta', 'Linux-E2E-Punkt Gamma']))
      expect(r3.result.memory!.find((m) => m.title === 'Windows-E2E-Punkt Alpha')!.readOnly).toBe(true)
      expect(existsSync(join(base, 'nachtragen.json'))).toBe(true)

      // 4. Wieder schreibbar: gemeinsamer Ordner aktiv, Nachtragen erledigt
      const r4 = await runApp(tmp, data, media, 'list')
      expect(r4.result.ok, (r4.result.error ?? '') + r4.log).toBe(true)
      expect(r4.result.info?.['current']).toBe(forge)
      expect(r4.result.info?.['readOnlyDir']).toBeUndefined()
      expect(r4.result.info?.['pendingSince']).toBeUndefined()
      expect(existsSync(join(base, 'nachtragen.json'))).toBe(false)
    }
  }, 180000)
})
