// Welle 86 (Fahrplan Schritt 4): Aendern beschaedigt keine Datei mehr - Kodierung (Windows-1252, UTF-8 mit BOM, UTF-16) und
// Zeilenende je Zeile bleiben erhalten. Ganz ohne Modell: Byte-Vergleich vorher/nachher. Nur erfundene Testdateien.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { applyHunks } from '@core/diff/hunks'
import { buildEditPreview } from '@core/tools/preview'
import { BackupStore } from '../src/main/backups'
import type { ToolContext } from '@core/types'

let cwd: string
let ctx: ToolContext
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w86k-'))
  ctx = { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, readCache: new Map() }
})
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true })
})

const call = (name: string, args: Record<string, unknown>) => dispatchTool(name, args, ctx)
const bytes = (p: string) => readFile(join(cwd, p))

/** 200 Zeilen, jede fuenfte mit Umlaut (40 Umlaute), als ISO-8859-1/Windows-1252 gespeichert. */
function altdatei(): Buffer {
  const zeilen = Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? `Zeile ${i + 1}: Gr\u00f6\u00dfe` : `Zeile ${i + 1}`))
  return Buffer.from(zeilen.join('\n') + '\n', 'latin1')
}

/** Zeilenweise: welche Zeilen (Bytes ohne den Umbruch dahinter getrennt betrachtet) unterscheiden sich? */
function geaenderteZeilen(a: Buffer, b: Buffer): number[] {
  const za = a.toString('latin1').split('\n')
  const zb = b.toString('latin1').split('\n')
  const out: number[] = []
  for (let i = 0; i < Math.max(za.length, zb.length); i++) if (za[i] !== zb[i]) out.push(i + 1)
  return out
}

describe('Schritt 4: Kodierung bleibt erhalten', () => {
  it('Windows-1252/ISO-8859-1: edit_file aendert nur die eine Zeile, alle 40 Umlaute bleiben Byte fuer Byte', async () => {
    const vorher = altdatei()
    await writeFile(join(cwd, 'alt.txt'), vorher)
    const r = await call('edit_file', { path: 'alt.txt', old_text: 'Zeile 7', new_content: 'Zeile sieben' })
    expect(r.ok).toBe(true)
    const nachher = await bytes('alt.txt')
    expect(geaenderteZeilen(vorher, nachher)).toEqual([7])
    expect(nachher.includes(Buffer.from([0xef, 0xbf, 0xbd]))).toBe(false) // kein Ersatzzeichen
    expect(nachher.filter((b) => b === 0xf6).length).toBe(40) // ö als ein Byte, 40-mal
  })

  it('Windows-1252: Umlaut und Euro im neuen Text landen in der Kodierung der Datei; old_text mit Umlaut wird gefunden', async () => {
    await writeFile(join(cwd, 'alt.txt'), altdatei())
    const r = await call('multi_edit', { path: 'alt.txt', edits: [{ old_text: 'Zeile 1: Gr\u00f6\u00dfe', new_content: 'Zeile 1: Gr\u00f6\u00dfe \u00fcber 5 \u20ac' }] })
    expect(r.ok).toBe(true)
    const erste = (await bytes('alt.txt')).toString('latin1').split('\n')[0]
    expect(Buffer.from(erste!, 'latin1')).toEqual(Buffer.from([...Buffer.from('Zeile 1: Gr\u00f6\u00dfe \u00fcber 5 ', 'latin1'), 0x80]))
  })

  it('Windows-1252: ein Zeichen, das es dort nicht gibt, wird abgelehnt - 0 geaenderte Bytes', async () => {
    const vorher = altdatei()
    await writeFile(join(cwd, 'alt.txt'), vorher)
    for (const r of [
      await call('edit_file', { path: 'alt.txt', old_text: 'Zeile 7', new_content: 'Zeile \u2192 7' }),
      await call('multi_edit', { path: 'alt.txt', edits: [{ old_text: 'Zeile 8', new_content: 'Zeile \u2192 8' }] }),
      await call('write_file', { path: 'alt.txt', content: 'neu \u2192\n' })
    ]) {
      expect(r.ok).toBe(false)
      expect(r.output).toContain('Nichts geändert')
    }
    expect((await bytes('alt.txt')).equals(vorher)).toBe(true)
  })

  it('Binaerdaten (kein Text): edit_file, multi_edit und write_file aendern nichts', async () => {
    const vorher = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x00, 0xff, 0xfe, 0x41, 0x0a, 0x42, 0x0a])
    await writeFile(join(cwd, 'bild.bin'), vorher)
    for (const r of [
      await call('edit_file', { path: 'bild.bin', old_text: 'B', new_content: 'C' }),
      await call('multi_edit', { path: 'bild.bin', edits: [{ old_text: 'B', new_content: 'C' }] }),
      await call('write_file', { path: 'bild.bin', content: 'text\n' })
    ]) {
      expect(r.ok).toBe(false)
      expect(r.output).toContain('Nichts geändert')
    }
    expect((await bytes('bild.bin')).equals(vorher)).toBe(true)
  })

  it('UTF-8 mit BOM: BOM bleibt bei edit_file (auch Zeile 1), multi_edit und write_file', async () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf])
    await writeFile(join(cwd, 'b.txt'), Buffer.concat([bom, Buffer.from('eins\nzwei\ndrei\n')]))
    const gelesen = await call('read_file', { path: 'b.txt' })
    expect(gelesen.output).toContain('1|eins') // ohne unsichtbares Zeichen vor "eins"
    expect((await call('edit_file', { path: 'b.txt', old_text: 'eins', new_content: 'EINS' })).ok).toBe(true)
    expect(await bytes('b.txt')).toEqual(Buffer.concat([bom, Buffer.from('EINS\nzwei\ndrei\n')]))
    expect((await call('multi_edit', { path: 'b.txt', edits: [{ start_line: 1, end_line: 1, new_content: 'Eins' }] })).ok).toBe(true)
    expect(await bytes('b.txt')).toEqual(Buffer.concat([bom, Buffer.from('Eins\nzwei\ndrei\n')]))
    expect((await call('write_file', { path: 'b.txt', content: 'ganz neu\n' })).ok).toBe(true)
    expect(await bytes('b.txt')).toEqual(Buffer.concat([bom, Buffer.from('ganz neu\n')]))
  })

  it('UTF-16 (LE und BE, mit BOM): lesen zeigt Text, aendern schreibt wieder UTF-16', async () => {
    const text = 'eins\r\nGr\u00f6\u00dfe\r\ndrei\r\n'
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
    const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()])
    for (const [name, roh, dreh] of [['le.txt', le, false], ['be.txt', be, true]] as const) {
      await writeFile(join(cwd, name), roh)
      const gelesen = await call('read_file', { path: name })
      expect(gelesen.output).toContain('2|Gr\u00f6\u00dfe')
      expect(gelesen.output).toContain('UTF-16')
      const r = await call('edit_file', { path: name, old_text: 'drei', new_content: 'vier' })
      expect(r.ok).toBe(true)
      const soll = Buffer.from(text.replace('drei', 'vier'), 'utf16le')
      if (dreh) soll.swap16()
      expect(await bytes(name)).toEqual(Buffer.concat([roh.subarray(0, 2), soll]))
    }
  })

  it('read_file nennt die Kodierung als Tatsachenzeile am Ende; normales UTF-8 bleibt ohne Zusatz', async () => {
    await writeFile(join(cwd, 'alt.txt'), Buffer.from('Gr\u00f6\u00dfe\n', 'latin1'))
    await writeFile(join(cwd, 'neu.txt'), 'Gr\u00f6\u00dfe\n')
    const alt = await call('read_file', { path: 'alt.txt' })
    expect(alt.output).toContain('1|Gr\u00f6\u00dfe')
    expect(alt.output.trimEnd().split('\n').at(-1)).toContain('Windows-1252')
    const neu = await call('read_file', { path: 'neu.txt' })
    expect(neu.output).toBe(['neu.txt (Zeilen 1-1 von 1)', neu.output.split('\n')[1], '1|Gr\u00f6\u00dfe'].join('\n'))
  })

  it('write_file: neue Datei bleibt UTF-8 ohne BOM, vorhandene UTF-8-Datei wird wie bisher ueberschrieben', async () => {
    expect((await call('write_file', { path: 'n.txt', content: 'Gr\u00f6\u00dfe\n' })).output).toBe('geschrieben: n.txt (1 Zeilen)')
    expect(await bytes('n.txt')).toEqual(Buffer.from('Gr\u00f6\u00dfe\n', 'utf8'))
    expect((await call('write_file', { path: 'n.txt', content: 'x\ny\n' })).output).toBe('geschrieben: n.txt (2 Zeilen)')
    expect(await bytes('n.txt')).toEqual(Buffer.from('x\ny\n'))
  })

  it('Vorschau zeigt Windows-1252 lesbar', async () => {
    await writeFile(join(cwd, 'alt.txt'), Buffer.from('Gr\u00f6\u00dfe\nzwei\n', 'latin1'))
    const p = await buildEditPreview({ id: 'c', name: 'edit_file', arguments: { path: 'alt.txt', start_line: 1, end_line: 1, new_content: 'x' } }, cwd)
    expect(p?.oldText).toBe('Gr\u00f6\u00dfe')
  })
})

describe('Schritt 4: Zeilenende je Zeile bleibt erhalten', () => {
  /** 100 LF-Zeilen, dazwischen 3 CRLF-Zeilen (Zeilen 10, 50, 90). */
  function gemischt(): string {
    return Array.from({ length: 103 }, (_, i) => `zeile ${i + 1}` + ([10, 50, 90].includes(i + 1) ? '\r\n' : '\n')).join('')
  }

  it('edit_file: nach einer Ein-Zeilen-Aenderung unterscheiden sich nur die Bytes dieser Zeile', async () => {
    const vorher = Buffer.from(gemischt())
    await writeFile(join(cwd, 'm.txt'), vorher)
    expect((await call('edit_file', { path: 'm.txt', old_text: 'zeile 20', new_content: 'zeile zwanzig' })).ok).toBe(true)
    expect(geaenderteZeilen(vorher, await bytes('m.txt'))).toEqual([20])
    // eine CRLF-Zeile aendern: sie behaelt CRLF
    expect((await call('edit_file', { path: 'm.txt', old_text: 'zeile 50', new_content: 'zeile fuenfzig' })).ok).toBe(true)
    const z = (await bytes('m.txt')).toString().split('\n')
    expect(z[49]).toBe('zeile fuenfzig\r')
    expect(z.filter((l) => l.endsWith('\r')).length).toBe(3)
  })

  it('multi_edit: nur die geaenderten Zeilen unterscheiden sich', async () => {
    const vorher = Buffer.from(gemischt())
    await writeFile(join(cwd, 'm.txt'), vorher)
    await call('read_file', { path: 'm.txt', start_line: 1, end_line: 103 })
    const r = await call('multi_edit', { path: 'm.txt', edits: [{ start_line: 5, end_line: 5, new_content: 'fuenf' }, { start_line: 90, end_line: 90, new_content: 'neunzig' }] })
    expect(r.ok).toBe(true)
    const nachher = await bytes('m.txt')
    expect(geaenderteZeilen(vorher, nachher)).toEqual([5, 90])
    expect(nachher.toString().split('\n')[89]).toBe('neunzig\r')
  })

  it('einheitliche Dateien wie bisher: CRLF bleibt CRLF, eingefuegte Zeilen bekommen CRLF, kein Schlussumbruch bleibt keiner', async () => {
    await writeFile(join(cwd, 'c.txt'), 'a\r\nb\r\nc')
    expect((await call('edit_file', { path: 'c.txt', old_text: 'b', new_content: 'b1\nb2' })).ok).toBe(true)
    expect((await bytes('c.txt')).toString()).toBe('a\r\nb1\r\nb2\r\nc')
    expect((await call('edit_file', { path: 'c.txt', old_text: 'c', new_content: 'c\nd' })).ok).toBe(true)
    expect((await bytes('c.txt')).toString()).toBe('a\r\nb1\r\nb2\r\nc\r\nd')
  })

  it('write_file auf eine reine CRLF-Datei: Inhalt mit LF wird mit CRLF geschrieben (git zeigt nur echte Aenderungen)', async () => {
    await writeFile(join(cwd, 'c.txt'), 'a\r\nb\r\nc\r\n')
    expect((await call('write_file', { path: 'c.txt', content: 'a\nB\nc\n' })).ok).toBe(true)
    expect((await bytes('c.txt')).toString()).toBe('a\r\nB\r\nc\r\n')
  })

  it('einzelne Bloecke verwerfen (applyHunks): unveraenderte Zeilen behalten ihr Zeilenende', () => {
    const alt = gemischt()
    const neu = alt.replace('zeile 20\n', 'zeile zwanzig\n').replace('zeile 70\n', 'zeile siebzig\n')
    // Block 0 (Zeile 20) verwerfen, Block 1 (Zeile 70) behalten
    expect(applyHunks(alt, neu, [1])).toBe(alt.replace('zeile 70\n', 'zeile siebzig\n'))
  })
})

describe('Schritt 4: Rueckgaengig stellt Bytes wieder her', () => {
  it('ganzer Auftrag zurueck: Windows-1252-Datei ist danach Byte fuer Byte wie vorher', async () => {
    const root = join(cwd, 'daten', 'backups')
    const proj = join(cwd, 'projekt')
    await mkdir(proj, { recursive: true })
    const vorher = altdatei()
    await writeFile(join(proj, 'alt.txt'), vorher)
    const store = new BackupStore(() => root, (id) => (id === 'r1' ? { sessionId: 's1', cwd: proj } : null))
    store.before('r1', join(proj, 'alt.txt'))
    ctx = { ...ctx, cwd: proj }
    expect((await call('edit_file', { path: 'alt.txt', old_text: 'Zeile 7', new_content: 'Zeile sieben' })).ok).toBe(true)
    store.finish('r1')
    store.undo('r1')
    expect((await readFile(join(proj, 'alt.txt'))).equals(vorher)).toBe(true)
  })
})
