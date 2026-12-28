// Welle 77: verschwiegene rote Tests zaehlen als rot; Windows liest nach einem neuen Logo einmal seine Symbole neu. Erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '../src/core/tools/registry'
import type { ToolContext } from '../src/core/types'
import { verschlucktFehler, verschwiegeneRote } from '../src/core/verify/verschluckt'
import { verifyNow } from '../src/main/fork'
import { logoKennung, symboleAuffrischen } from '../src/main/symbol-auffrischen'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'forge-w77-')) })
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }) })
const ROT = ' Tests  2 failed | 11 passed (13)'
const GRUEN = ' Tests  13 passed (13)'

describe('Prüfbefehl, der den Fehler verschluckt', () => {
  it('erkennt Leitungen und angehängtes „egal“, aber nichts in Anführungszeichen und keine echte Kette', () => {
    for (const c of ['npm test 2>&1 | tail -20', 'pytest || true', 'npm test; exit 0', 'npm test || echo rot', 'npm test & exit /b 0', 'npm test ; Write-Host fertig']) expect(verschlucktFehler(c), c).toBe(true)
    for (const c of ['npm test', 'npm run a && npm test', 'npm test && echo fertig', 'node -e "a | b"', "grep 'x|y' a && npm test", 'npm run lint || npm test', 'node pruefe.mjs']) expect(verschlucktFehler(c), c).toBe(false)
    expect([verschwiegeneRote('npm test | tail', ROT), verschwiegeneRote('npm test | tail', GRUEN), verschwiegeneRote('node pruefe.mjs', ROT)]).toEqual([2, 0, 0])
  })
  const skript = (zeile: string): void => writeFileSync(join(dir, 'p.mjs'), `console.log(${JSON.stringify(zeile)}); process.exit(${zeile === ROT ? 1 : 0})`)
  const ctx = (verifyCommand: string): ToolContext => ({ cwd: dir, signal: new AbortController().signal, commandTimeoutSec: 20, maxOutputLines: 60, verifyCommand, prueferRegression: false }) as unknown as ToolContext
  it('verify: rot trotz 0, mit Grund für das Modell; grün bleibt grün', async () => {
    skript(ROT)
    const r = await dispatchTool('verify', {}, ctx('node p.mjs | cat'))
    expect(r.ok).toBe(false)
    expect(r.output).toMatch(/^VERIFY ROT \(2 Tests rot, der Befehl endete trotzdem mit 0\)\nDer Befehl verschluckt/)
    expect(r.output).toContain('2 failed')
    const z = await dispatchTool('verify', { target: 'node p.mjs || true' }, ctx('node p.mjs'))
    expect([z.ok, z.output.startsWith('VERIFY ZIEL ROT (2 Tests rot')]).toEqual([false, true])
    expect(await verifyNow(dir, 'node p.mjs | cat', 20, 60)).toMatchObject({ ok: false })
    skript(GRUEN)
    expect((await dispatchTool('verify', {}, ctx('node p.mjs | cat'))).ok).toBe(true)
    expect(await verifyNow(dir, 'node p.mjs | cat', 20, 60)).toMatchObject({ ok: true })
  })
  it('ein Skript, das bekannt rote Tests selbst bewertet, behält recht', async () => {
    writeFileSync(join(dir, 'b.mjs'), `console.log(${JSON.stringify(ROT)}); process.exit(0)`)
    expect((await dispatchTool('verify', {}, ctx('node b.mjs'))).ok).toBe(true)
  })
})

describe('neues Logo in der Windows-Taskleiste', () => {
  it('bittet Windows genau einmal je Logo; nach einem Fehler beim nächsten Start wieder; sonst nie', async () => {
    const datei = join(dir, 'logo-stand.txt'), rufe: string[] = []
    let geht = false
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const o = { platform: 'win32', packaged: true, datei, starte: (d: string, a: string[], f: (e: Error | null) => void) => { rufe.push([d, ...a].join(' ')); f(geht ? null : new Error('x')) } }
    expect(await symboleAuffrischen(o)).toBe('fehler')
    geht = true
    expect(await symboleAuffrischen(o)).toBe('aufgefrischt')
    expect(readFileSync(datei, 'utf8')).toBe(logoKennung())
    expect(await symboleAuffrischen(o)).toBe('schon')
    expect(rufe).toEqual(Array(2).fill('C:\\Windows\\System32\\ie4uinit.exe -show'))
    expect([await symboleAuffrischen({ ...o, platform: 'linux' }), await symboleAuffrischen({ ...o, packaged: false })]).toEqual(['aus', 'aus'])
  })
})
