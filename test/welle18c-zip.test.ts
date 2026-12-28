// Welle 18 C Punkt 12: kleines ZIP der Datensicherung (src/main/zip.ts) - Hin und zurueck, Standard-Konformitaet (Python zipfile,
// falls vorhanden) und vor allem der misstrauische Leser: ../, absolute Pfade, Laufwerke, Backslash-Tricks, Windows-Geraetenamen,
// symbolische Links, Verschluesselung, Doppelte, falsche CRC, "Zip-Bomben". Nur erfundene Testdaten in Temp-Ordnern.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { ZipReader, ZipWriter, crc32, safeZipName } from '../src/main/zip'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'forge-w18c-zip-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

interface RawEntry { name: string; data?: Buffer; method?: number; flags?: number; crc?: number; size?: number; madeBy?: number; external?: number; deflateAs?: Buffer }
/** Roh-ZIP fuer boese Faelle: Namen, Flags, Groessen und Attribute frei waehlbar (der Writer von Forge wuerde sie ablehnen). */
function rawZip(entries: RawEntry[], o: { zip64?: boolean } = {}): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let pos = 0
  for (const e of entries) {
    const data = e.data ?? Buffer.from('erfunden')
    const method = e.method ?? 0
    const body = method === 8 ? deflateRawSync(e.deflateAs ?? data) : data
    const name = Buffer.from(e.name, 'utf8')
    const crc = e.crc ?? crc32(e.deflateAs ?? data)
    const size = e.size ?? (e.deflateAs ?? data).length
    const flags = e.flags ?? 0x0800
    const l = Buffer.alloc(30)
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(flags, 6); l.writeUInt16LE(method, 8)
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(body.length, 18); l.writeUInt32LE(size, 22); l.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.madeBy ?? 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10)
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28)
    c.writeUInt32LE(e.external ?? 0, 38); c.writeUInt32LE(pos, 42)
    parts.push(l, name, body)
    central.push(c, name)
    pos += 30 + name.length + body.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(o.zip64 ? 0xffff : entries.length, 8); end.writeUInt16LE(o.zip64 ? 0xffff : entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(pos, 16)
  return Buffer.concat([...parts, cd, end])
}
const save = (buf: Buffer, name = 'a.zip'): string => { const p = join(dir, name); writeFileSync(p, buf); return p }
const openErr = (buf: Buffer): string => { try { ZipReader.open(save(buf)).close(); return '' } catch (e) { return (e as Error).message } }

describe('ZIP schreiben und lesen', () => {
  it('Hin und zurueck: UTF-8-Namen, leere Datei, Binaerdaten, Packen nur wenn kleiner', () => {
    const p = join(dir, 'x.zip')
    const w = new ZipWriter(p)
    const text = Buffer.from('Erfundener Chat '.repeat(500), 'utf8')
    const bin = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37) % 256))
    w.add('forge-sicherung.json', Buffer.from('{"format":"erfunden"}'))
    w.add('sessions/s-1.json', text, new Date(2026, 9, 18, 13, 5, 10))
    w.add('skills/Mein Skill/SKILL.md', Buffer.from('# Übung äöü ß'))
    w.add('memory/leer.md', Buffer.alloc(0))
    w.add('memory/bin.dat', bin)
    expect(() => w.add('sessions/S-1.json', text)).toThrow(/Doppelter/) // Gross/Klein egal (Windows)
    expect(() => w.add('../boese.txt', text)).toThrow(/Unsicherer Pfad/)
    const size = w.finish()
    expect(readFileSync(p).length).toBe(size)
    const r = ZipReader.open(p)
    try {
      expect(r.entries.map((e) => e.name)).toEqual(['forge-sicherung.json', 'sessions/s-1.json', 'skills/Mein Skill/SKILL.md', 'memory/leer.md', 'memory/bin.dat'])
      const get = (n: string): Buffer => r.read(r.entries.find((e) => e.name === n)!)
      expect(get('sessions/s-1.json').equals(text)).toBe(true)
      expect(get('skills/Mein Skill/SKILL.md').toString('utf8')).toBe('# Übung äöü ß')
      expect(get('memory/leer.md').length).toBe(0)
      expect(get('memory/bin.dat').equals(bin)).toBe(true)
      const s1 = r.entries.find((e) => e.name === 'sessions/s-1.json')!
      expect(s1.method).toBe(8)
      expect(s1.compSize).toBeLessThan(s1.size)
      expect(s1.mtime.getFullYear()).toBe(2026)
      expect(s1.mtime.getMinutes()).toBe(5)
    } finally {
      r.close()
      r.close() // mehrfach harmlos
    }
  })

  it.skipIf(spawnSync('python3', ['--version']).status !== 0)('Standard-ZIP: Python zipfile liest das Archiv (Namen, Inhalte, CRC)', () => {
    const p = join(dir, 'py.zip')
    const w = new ZipWriter(p)
    w.add('sessions/ä-1.json', Buffer.from('{"t":"erfunden"}'.repeat(40)))
    w.add('FORGE.md', Buffer.from('# Regeln (erfunden)\n'))
    w.finish()
    const py = "import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1])\nbad=z.testzip()\nprint(json.dumps({'bad':bad,'names':z.namelist(),'forge':z.read('FORGE.md').decode('utf8')}))"
    const out = spawnSync('python3', ['-I', '-c', py, p], { encoding: 'utf8' })
    expect(out.status).toBe(0)
    const j = JSON.parse(out.stdout) as { bad: string | null; names: string[]; forge: string }
    expect(j.bad).toBeNull()
    expect(j.names).toEqual(['sessions/ä-1.json', 'FORGE.md'])
    expect(j.forge).toBe('# Regeln (erfunden)\n')
  })
})

describe('safeZipName', () => {
  it('erlaubt normale Namen (Ordner mit /), vereinheitlicht \\ zu /', () => {
    expect(safeZipName('sessions/abc-123.json')).toEqual({ name: 'sessions/abc-123.json', dir: false })
    expect(safeZipName('skills/Mein Skill/SKILL.md').name).toBe('skills/Mein Skill/SKILL.md')
    expect(safeZipName('memory/').dir).toBe(true)
    expect(safeZipName('memory\\a1b2c3d4.md').name).toBe('memory/a1b2c3d4.md')
  })
  it.each([
    '../boese.txt', 'sessions/../../boese.txt', '..', 'a/./b', 'a//b', '/etc/passwd', '\\\\server\\freigabe\\x', '\\windows\\x', 'C:\\Windows\\x', 'C:x', 'c:/x',
    'a\\..\\..\\b', 'settings.json:stream', 'CON', 'sessions/aux.json', 'nul', 'COM1.txt', 'lpt9', 'datei.', 'datei ', 'a<b', 'a|b', 'x?.json', 'a\u0000b', 'zeile\numbruch', '', 'x'.repeat(300)
  ])('lehnt ab: %j', (n) => {
    expect(() => safeZipName(n)).toThrow(/Unsicherer Pfad/)
  })
})

describe('Misstrauischer Leser', () => {
  it.each(['../boese.txt', '/etc/forge-boese', 'C:\\Windows\\boese.dll', 'sessions\\..\\..\\boese.txt', 'C:boese', '\\\\server\\x\\y'])('Archiv mit %j wird komplett abgelehnt', (n) => {
    expect(openErr(rawZip([{ name: 'forge-sicherung.json' }, { name: n }]))).toMatch(/Unsicherer Pfad/)
  })

  it('symbolischer Link, Verschluesselung, unbekanntes Packverfahren, Doppelte, ZIP64, kaputte Dateien', () => {
    expect(openErr(rawZip([{ name: 'sessions/link.json', data: Buffer.from('/etc/passwd'), madeBy: (3 << 8) | 20, external: (0o120777 << 16) >>> 0 }]))).toMatch(/Symbolischer Link/)
    expect(openErr(rawZip([{ name: 'a.txt', flags: 0x0801 }]))).toMatch(/Verschlüsselte/)
    expect(openErr(rawZip([{ name: 'a.txt', method: 12 }]))).toMatch(/Packverfahren/)
    expect(openErr(rawZip([{ name: 'sessions/a.json' }, { name: 'SESSIONS/A.json' }]))).toMatch(/Doppelter/)
    expect(openErr(rawZip([{ name: 'a.txt' }], { zip64: true }))).toMatch(/ZIP64/)
    expect(openErr(Buffer.from('keine zip-datei, nur erfundener text'))).toMatch(/Keine gültige ZIP-Datei/)
    const good = rawZip([{ name: 'a.txt' }])
    expect(openErr(good.subarray(0, good.length - 5))).toMatch(/Keine gültige ZIP-Datei/)
    expect(openErr(good)).toBe('')
  })

  it('falsche CRC und zu kleine Groessenangabe (Zip-Bombe) fallen beim Lesen auf - es wird nie mehr als angegeben entpackt', () => {
    const r1 = ZipReader.open(save(rawZip([{ name: 'a.txt', data: Buffer.from('erfunden'), crc: 12345 }]), 'crc.zip'))
    expect(() => r1.read(r1.entries[0])).toThrow(/Prüfsumme/)
    r1.close()
    const big = Buffer.alloc(5_000_000, 0x41) // 5 MB "A" packen sich auf wenige KB
    const r2 = ZipReader.open(save(rawZip([{ name: 'bombe.txt', method: 8, deflateAs: big, size: 1000 }]), 'bombe.zip'))
    expect(r2.entries[0].size).toBe(1000)
    expect(() => r2.read(r2.entries[0])).toThrow(/größer als angegeben/)
    r2.close()
    const r3 = ZipReader.open(save(rawZip([{ name: 'gut.txt', method: 8, deflateAs: big }]), 'gut.zip'))
    expect(r3.read(r3.entries[0]).equals(big)).toBe(true)
    r3.close()
  })

  it('Name ohne UTF-8-Kennzeichen: gueltiges UTF-8 bleibt, sonst Latin-1; Pruefung gilt trotzdem', () => {
    const r = ZipReader.open(save(rawZip([{ name: 'memory/ä.md', flags: 0 }])))
    expect(r.entries[0].name).toBe('memory/ä.md')
    r.close()
    expect(openErr(rawZip([{ name: '../x', flags: 0 }]))).toMatch(/Unsicherer Pfad/)
  })
})
