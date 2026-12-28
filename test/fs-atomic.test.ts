// Atomares Schreiben mit Rueckfall (src/core/fs-atomic.ts): Dateisysteme, die "rename ueber vorhandene Datei" ablehnen
// (NTFS-Treiber unter Linux, Windows mit offenem Virenscanner), werden per gemocktem rename simuliert. Nur Temp-Ordner.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ fail: '' }))
vi.mock('node:fs', async (orig) => {
  const a = await orig<typeof import('node:fs')>()
  const renameSync = (s: string, d: string): void => {
    if (h.fail) throw Object.assign(new Error(`rename: ${h.fail}`), { code: h.fail })
    a.renameSync(s, d)
  }
  return { ...a, default: { ...a, renameSync }, renameSync }
})

import { writeFileAtomicSync, writeFileAtomic } from '../src/core/fs-atomic'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forge-atomic-'))
  h.fail = ''
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('writeFileAtomicSync', () => {
  it('normal: rename ueber vorhandene Datei, keine tmp-Reste, UTF-8', () => {
    const f = join(dir, 'index.json')
    writeFileSync(f, 'alt')
    writeFileAtomicSync(f, '{"ä":"ü"}\n')
    expect(readFileSync(f, 'utf8')).toBe('{"ä":"ü"}\n')
    expect(readdirSync(dir)).toEqual(['index.json'])
  })
  it.each(['EPERM', 'EACCES', 'EEXIST', 'EBUSY', 'EXDEV'])('rename schlaegt mit %s fehl -> kopieren, tmp entfernt', (code) => {
    h.fail = code
    const f = join(dir, 'settings.json')
    writeFileSync(f, 'alt')
    writeFileAtomicSync(f, 'neu')
    expect(readFileSync(f, 'utf8')).toBe('neu')
    expect(readdirSync(dir)).toEqual(['settings.json'])
  })
  it('anderer Fehler wird gemeldet, tmp bleibt nicht liegen, Ziel unveraendert', () => {
    h.fail = 'EIO'
    const f = join(dir, 'a.json')
    writeFileSync(f, 'alt')
    expect(() => writeFileAtomicSync(f, 'neu')).toThrow(/EIO/)
    expect(readFileSync(f, 'utf8')).toBe('alt')
    expect(readdirSync(dir)).toEqual(['a.json'])
  })
  it('asynchron: gleicher Ablauf (Wissensquellen-Index)', async () => {
    const f = join(dir, 'q.json')
    await writeFileAtomic(f, '1')
    expect(readFileSync(f, 'utf8')).toBe('1')
    expect(readdirSync(dir)).toEqual(['q.json'])
  })
})
