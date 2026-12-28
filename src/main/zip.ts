// Welle 18 C Punkt 12: kleines ZIP fuer die Datensicherung (PKZIP 2.0: Deflate oder Speichern, UTF-8-Namen, ohne ZIP64, ohne
// Verschluesselung). Bewusst ohne Fremdpaket und ohne Electron (mit Temp-Ordnern testbar). Der Leser ist misstrauisch: jeder
// Eintragsname wird geprueft (kein ../, kein absoluter Pfad, kein Laufwerk, kein \\-Trick, keine Windows-Geraetenamen, keine
// symbolischen Links), Groessen und CRC werden gegen die Angaben geprueft, entpackt wird hoechstens die angegebene Groesse.
import { closeSync, fstatSync, openSync, readSync, unlinkSync, writeSync } from 'node:fs'
import * as zlib from 'node:zlib'

/** Hoechstens so viele Eintraege je Archiv. */
export const ZIP_MAX_ENTRIES = 200_000
/** Ohne ZIP64: Archiv und jede Datei unter 4 GB. */
export const ZIP_MAX_BYTES = 0xffff_ffff
/** Hoechstens so gross darf eine einzelne entpackte Datei sein (Schutz vor "Zip-Bomben"). */
export const ZIP_MAX_ENTRY_BYTES = 1024 ** 3
/** Hoechstens so viel entpackt ein Archiv insgesamt. */
export const ZIP_MAX_TOTAL_BYTES = 8 * 1024 ** 3

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_END = 0x06054b50
const FLAG_UTF8 = 0x0800

// ---- CRC32 (zlib.crc32 ab Node 22.2; sonst Tabelle) ----
let table: Uint32Array | null = null
export function crc32(buf: Uint8Array): number {
  const native = (zlib as { crc32?: (d: Uint8Array) => number }).crc32
  if (typeof native === 'function') return native(buf) >>> 0
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// ---- Namen pruefen ----
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i

/**
 * Eintragsname pruefen und vereinheitlichen ("/" als Trenner). Wirft mit deutscher Meldung bei: leer, Steuerzeichen, absolutem
 * Pfad (/x, \\x, C:\x, C:x, \\Server), "..", ".", leeren Teilen, ":" (Laufwerk/NTFS-Datenstrom), unter Windows unzulaessigen
 * Zeichen, Punkt/Leerzeichen am Ende, Geraetenamen (CON, NUL, COM1 ...). Ordner enden mit "/".
 */
export function safeZipName(raw: string): { name: string; dir: boolean } {
  const unsafe = (why: string): Error => new Error(`Unsicherer Pfad im Archiv („${raw.slice(0, 120)}“): ${why} – aus Sicherheitsgründen wird nichts entpackt.`)
  if (typeof raw !== 'string' || !raw.length || raw.length > 1024) throw unsafe('leer oder zu lang')
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw unsafe('Steuerzeichen')
  const n = raw.replace(/\\/g, '/') // "..\\x" waere unter Windows ein Schritt nach oben
  if (n.startsWith('/')) throw unsafe('absoluter Pfad')
  if (/^[A-Za-z]:/.test(n)) throw unsafe('Laufwerksangabe')
  const dir = n.endsWith('/')
  const parts = (dir ? n.slice(0, -1) : n).split('/')
  for (const p of parts) {
    if (p === '..') throw unsafe('„..“ (Ordner nach oben)')
    if (p === '' || p === '.') throw unsafe('leerer Pfadteil')
    if (p.includes(':')) throw unsafe('„:“ im Namen')
    if (/[<>"|?*]/.test(p)) throw unsafe('unter Windows unzulässiges Zeichen')
    if (/[. ]$/.test(p)) throw unsafe('Punkt oder Leerzeichen am Ende')
    if (WIN_RESERVED.test(p)) throw unsafe('Windows-Gerätename')
    if (Buffer.byteLength(p, 'utf8') > 255) throw unsafe('Name zu lang')
  }
  return { name: parts.join('/') + (dir ? '/' : ''), dir }
}

// ---- DOS-Zeit ----
function dosTime(d: Date): { time: number; date: number } {
  const y = d.getFullYear()
  if (!Number.isFinite(y) || y < 1980) return { time: 0, date: (1 << 5) | 1 } // 1980-01-01
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.min(y, 2107) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  }
}
function fromDos(time: number, date: number): Date {
  return new Date(((date >> 9) & 0x7f) + 1980, ((date >> 5) & 0x0f) - 1, date & 0x1f, (time >> 11) & 0x1f, (time >> 5) & 0x3f, (time & 0x1f) * 2)
}

// ---------------------------------------------------------------------------
// Schreiben (direkt in eine Datei, nur das Inhaltsverzeichnis bleibt im Speicher)
// ---------------------------------------------------------------------------

export class ZipWriter {
  private fd: number | null
  private pos = 0
  private central: Buffer[] = []
  private names = new Set<string>()

  constructor(private path: string) {
    this.fd = openSync(path, 'w')
  }

  get count(): number {
    return this.central.length
  }

  private write(buf: Buffer): void {
    if (this.fd === null) throw new Error('Archiv ist schon geschlossen.')
    let off = 0
    while (off < buf.length) off += writeSync(this.fd, buf, off, buf.length - off)
    this.pos += buf.length
  }

  /** Datei hinzufuegen (Deflate, wenn es kleiner wird). Wirft bei unsicherem Namen, doppeltem Namen oder Ueberschreiten von 4 GB. */
  add(rawName: string, data: Buffer, mtime: Date = new Date()): void {
    const { name, dir } = safeZipName(rawName)
    if (dir) throw new Error(`Ordner werden nicht als Eintrag gespeichert: ${name}`)
    const key = name.toLowerCase()
    if (this.names.has(key)) throw new Error(`Doppelter Eintrag im Archiv: ${name}`)
    if (this.central.length >= ZIP_MAX_ENTRIES) throw new Error('Zu viele Dateien für eine Sicherung.')
    if (data.length >= ZIP_MAX_BYTES) throw new Error(`Datei zu groß für die Sicherung (über 4 GB): ${name}`)
    const deflated = zlib.deflateRawSync(data, { level: 6 })
    const store = deflated.length >= data.length
    const body = store ? data : deflated
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const { time, date } = dosTime(mtime)
    const offset = this.pos
    if (offset + 30 + nameBuf.length + body.length + 46 + nameBuf.length + 22 >= ZIP_MAX_BYTES) throw new Error('Die Sicherung würde größer als 4 GB – bitte alte Chats löschen oder Teile einzeln sichern.')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(SIG_LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(FLAG_UTF8, 6)
    local.writeUInt16LE(store ? 0 : 8, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    this.write(local)
    this.write(nameBuf)
    this.write(body)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(SIG_CENTRAL, 0)
    c.writeUInt16LE((3 << 8) | 20, 4) // erstellt unter Unix-Konvention (Dateirechte in den externen Attributen)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(FLAG_UTF8, 8)
    c.writeUInt16LE(store ? 0 : 8, 10)
    c.writeUInt16LE(time, 12)
    c.writeUInt16LE(date, 14)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(body.length, 20)
    c.writeUInt32LE(data.length, 24)
    c.writeUInt16LE(nameBuf.length, 28)
    c.writeUInt16LE(0, 30)
    c.writeUInt16LE(0, 32)
    c.writeUInt16LE(0, 34)
    c.writeUInt16LE(0, 36)
    c.writeUInt32LE((0o100644 << 16) >>> 0, 38) // normale Datei, rw-r--r--
    c.writeUInt32LE(offset, 42)
    this.central.push(Buffer.concat([c, nameBuf]))
    this.names.add(key)
  }

  /** Inhaltsverzeichnis schreiben und schliessen. Gibt die Groesse in Bytes zurueck. */
  finish(): number {
    const cdOffset = this.pos
    for (const c of this.central) this.write(c)
    const cdSize = this.pos - cdOffset
    const end = Buffer.alloc(22)
    end.writeUInt32LE(SIG_END, 0)
    end.writeUInt16LE(0, 4)
    end.writeUInt16LE(0, 6)
    end.writeUInt16LE(this.central.length, 8)
    end.writeUInt16LE(this.central.length, 10)
    end.writeUInt32LE(cdSize, 12)
    end.writeUInt32LE(cdOffset, 16)
    end.writeUInt16LE(0, 20)
    this.write(end)
    closeSync(this.fd!)
    this.fd = null
    return this.pos
  }

  /** Abbrechen: Datei schliessen und loeschen. */
  abort(): void {
    if (this.fd !== null) {
      try { closeSync(this.fd) } catch { /* schon zu */ }
      this.fd = null
    }
    try { unlinkSync(this.path) } catch { /* nie angelegt */ }
  }
}

// ---------------------------------------------------------------------------
// Lesen (misstrauisch)
// ---------------------------------------------------------------------------

export interface ZipEntry {
  /** gepruefter Name mit "/" (Ordner enden mit "/") */
  name: string
  dir: boolean
  method: number
  crc: number
  compSize: number
  size: number
  offset: number
  mtime: Date
}

export class ZipReader {
  private constructor(private fd: number, private fileSize: number, private cdOffset: number, readonly entries: ZipEntry[]) {}

  /** Archiv oeffnen und das ganze Inhaltsverzeichnis pruefen. Wirft mit deutscher Meldung (Datei bleibt dann zu). */
  static open(path: string): ZipReader {
    const fd = openSync(path, 'r')
    try {
      const size = fstatSync(fd).size
      if (size < 22) throw new Error('Keine gültige ZIP-Datei (zu klein).')
      if (size >= ZIP_MAX_BYTES) throw new Error('Archive über 4 GB (ZIP64) werden nicht unterstützt.')
      const tailLen = Math.min(size, 22 + 0xffff)
      const tail = Buffer.alloc(tailLen)
      readFully(fd, tail, size - tailLen)
      let at = -1
      for (let i = tailLen - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === SIG_END) { at = i; break }
      }
      if (at < 0) throw new Error('Keine gültige ZIP-Datei (Inhaltsverzeichnis fehlt).')
      const disk = tail.readUInt16LE(at + 4)
      const cdDisk = tail.readUInt16LE(at + 6)
      const n = tail.readUInt16LE(at + 10)
      const cdSize = tail.readUInt32LE(at + 12)
      const cdOffset = tail.readUInt32LE(at + 16)
      if (disk !== 0 || cdDisk !== 0 || tail.readUInt16LE(at + 8) !== n) throw new Error('Mehrteilige ZIP-Archive werden nicht unterstützt.')
      if (n === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('ZIP64-Archive werden nicht unterstützt.')
      const endPos = size - tailLen + at
      if (cdOffset + cdSize > endPos) throw new Error('Keine gültige ZIP-Datei (Inhaltsverzeichnis beschädigt).')
      const cd = Buffer.alloc(cdSize)
      readFully(fd, cd, cdOffset)
      const entries: ZipEntry[] = []
      const seen = new Set<string>()
      let total = 0
      let p = 0
      for (let i = 0; i < n; i++) {
        if (p + 46 > cd.length || cd.readUInt32LE(p) !== SIG_CENTRAL) throw new Error('Keine gültige ZIP-Datei (Eintrag beschädigt).')
        const madeBy = cd.readUInt16LE(p + 4)
        const flags = cd.readUInt16LE(p + 8)
        const method = cd.readUInt16LE(p + 10)
        const time = cd.readUInt16LE(p + 12)
        const date = cd.readUInt16LE(p + 14)
        const crc = cd.readUInt32LE(p + 16)
        const compSize = cd.readUInt32LE(p + 20)
        const usize = cd.readUInt32LE(p + 24)
        const nameLen = cd.readUInt16LE(p + 28)
        const extraLen = cd.readUInt16LE(p + 30)
        const commentLen = cd.readUInt16LE(p + 32)
        const external = cd.readUInt32LE(p + 38)
        const offset = cd.readUInt32LE(p + 42)
        if (p + 46 + nameLen + extraLen + commentLen > cd.length) throw new Error('Keine gültige ZIP-Datei (Eintrag beschädigt).')
        const rawName = cd.subarray(p + 46, p + 46 + nameLen)
        const raw = flags & FLAG_UTF8 ? rawName.toString('utf8') : decodeLegacyName(rawName)
        p += 46 + nameLen + extraLen + commentLen
        if (flags & 0x0001) throw new Error('Verschlüsselte ZIP-Dateien werden nicht unterstützt.')
        const unixMode = madeBy >> 8 === 3 ? (external >>> 16) & 0o170000 : 0
        if (unixMode === 0o120000) throw new Error(`Symbolischer Link im Archiv („${raw.slice(0, 120)}“) – aus Sicherheitsgründen wird nichts entpackt.`)
        const { name, dir } = safeZipName(raw)
        if (method !== 0 && method !== 8) throw new Error(`Nicht unterstütztes Packverfahren (${method}) bei „${name}“.`)
        if (method === 0 && compSize !== usize) throw new Error(`Größenangaben passen nicht zusammen („${name}“).`)
        if (usize > ZIP_MAX_ENTRY_BYTES) throw new Error(`Datei im Archiv zu groß („${name}“, über 1 GB).`)
        total += usize
        if (total > ZIP_MAX_TOTAL_BYTES) throw new Error('Das Archiv würde entpackt mehr als 8 GB belegen – abgelehnt.')
        if (offset + 30 > cdOffset) throw new Error(`Eintrag liegt außerhalb der Daten („${name}“).`)
        const key = name.replace(/\/$/, '').toLowerCase() // Windows/macOS: Gross/Klein egal -> Doppelte waeren ein Ueberschreiben
        if (seen.has(key)) throw new Error(`Doppelter Eintrag im Archiv („${name}“) – abgelehnt.`)
        seen.add(key)
        entries.push({ name, dir, method, crc, compSize, size: usize, offset, mtime: fromDos(time, date) })
      }
      if (entries.length > ZIP_MAX_ENTRIES) throw new Error('Zu viele Einträge im Archiv.')
      return new ZipReader(fd, size, cdOffset, entries)
    } catch (e) {
      try { closeSync(fd) } catch { /* schon zu */ }
      throw e
    }
  }

  /** Inhalt eines Eintrags (CRC und Groesse geprueft). */
  read(e: ZipEntry): Buffer {
    if (e.dir) return Buffer.alloc(0)
    const head = Buffer.alloc(30)
    readFully(this.fd, head, e.offset)
    if (head.readUInt32LE(0) !== SIG_LOCAL) throw new Error(`Eintrag beschädigt („${e.name}“).`)
    const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
    if (start + e.compSize > this.cdOffset || start + e.compSize > this.fileSize) throw new Error(`Eintrag beschädigt („${e.name}“).`)
    const comp = Buffer.alloc(e.compSize)
    readFully(this.fd, comp, start)
    let out: Buffer
    if (e.method === 0) out = comp
    else {
      try {
        out = zlib.inflateRawSync(comp, { maxOutputLength: Math.max(1, e.size) })
      } catch {
        throw new Error(`Eintrag lässt sich nicht entpacken oder ist größer als angegeben („${e.name}“).`)
      }
    }
    if (out.length !== e.size || crc32(out) !== e.crc) throw new Error(`Prüfsumme falsch – Datei beschädigt („${e.name}“).`)
    return out
  }

  private closed = false
  /** Schliessen (mehrfach harmlos - ein zweites closeSync koennte sonst eine inzwischen neu vergebene Dateinummer treffen). */
  close(): void {
    if (this.closed) return
    this.closed = true
    try { closeSync(this.fd) } catch { /* schon zu */ }
  }
}

function readFully(fd: number, buf: Buffer, position: number): void {
  let off = 0
  while (off < buf.length) {
    const n = readSync(fd, buf, off, buf.length - off, position + off)
    if (n <= 0) throw new Error('Keine gültige ZIP-Datei (Datei endet zu früh).')
    off += n
  }
}

/** Namen ohne UTF-8-Kennzeichen: gueltiges UTF-8 annehmen (viele Werkzeuge setzen das Flag nicht), sonst Latin-1. */
function decodeLegacyName(b: Buffer): string {
  const s = b.toString('utf8')
  return s.includes('\ufffd') ? b.toString('latin1') : s
}
