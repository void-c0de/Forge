// Welle 31 Teil 2: Bilddateien beim Loeschen einer Sitzung aufraeumen (Hauptprozess ohne Electron, nur erfundene Daten im Temp-Ordner).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { on: () => undefined }, ipcMain: { handle: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => ({}),
  saveSettings: (s: unknown) => s
}))

const { createSession, getSession, saveSession, deleteSession, trashSession, purgeTrash } = await import('../src/main/sessions')
const { storeImageBytes } = await import('../src/main/images')

function fakePng(w: number): Buffer {
  const b = Buffer.alloc(48)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.write('IHDR', 12, 'ascii')
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(w, 20)
  return b
}

beforeEach(async () => {
  h.dir = await mkdtemp(join(tmpdir(), 'forge-w31m-'))
})
afterEach(async () => {
  await rm(h.dir, { recursive: true, force: true })
})

describe('Aufraeumen beim Loeschen', () => {
  it('Loeschen einer Sitzung entfernt nur ihre Bilder; Papierkorb haelt sie, endgueltig loeschen raeumt auf', () => {
    const proj = join(h.dir, 'projekt')
    mkdirSync(proj, { recursive: true })
    const a = createSession(proj, 'auto', 'm')
    const b = createSession(proj, 'auto', 'm')
    const c = createSession(proj, 'auto', 'm')
    const ia = storeImageBytes(h.dir, fakePng(10), 'a.png', null)
    const ib = storeImageBytes(h.dir, fakePng(20), 'b.png', null)
    const ic = storeImageBytes(h.dir, fakePng(30), 'c.png', null)
    for (const [s, im] of [[a, ia], [b, ib], [c, ic]] as const) saveSession({ ...getSession(s.id), messages: [{ role: 'user', content: 'Bild', createdAt: 1, images: [im] }] })
    const file = (f: string): string => join(h.dir, 'attachments', f)
    deleteSession(a.id)
    expect(existsSync(file(ia.file))).toBe(false)
    expect(existsSync(file(ib.file))).toBe(true)
    trashSession(b.id) // Papierkorb: "Rueckgaengig" muss das Bild noch zeigen koennen
    deleteSession(c.id)
    expect(existsSync(file(ib.file))).toBe(true)
    expect(existsSync(file(ic.file))).toBe(false)
    purgeTrash([b.id])
    expect(existsSync(file(ib.file))).toBe(false)
  })
})
