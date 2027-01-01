// Welle 96: Laden der Spracherkennung - gegen einen kleinen Dienst auf diesem PC und erfundene Dateien (kein Internet, kein Modell).
// Geprüft: nichts ohne Aufruf von laden(), Prüfsumme, Fortsetzen nach Abbruch, klare Fehler, Auspacken nur erwarteter Namen, Löschen.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { SprachDatei, SprachStand } from '../src/core/sprache'
import { ladeFehlerText, packeAus, SprachFehler, SprachLader } from '../src/main/sprache-laden'
import { BACKUP_DIRS, BACKUP_FILES } from '../src/main/data-backup'

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const inhalt = (n: number, saat: number): Buffer => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + saat * 7 + (i >> 8)) & 255; return b }
/** Ein .tgz wie aus der npm-Registry: Dateien unter „package/“. */
function tgz(dateien: Record<string, Buffer>): Buffer {
  const teile: Buffer[] = []
  for (const [name, daten] of Object.entries(dateien)) {
    const k = Buffer.alloc(512)
    k.write(name, 0, 100, 'utf8')
    k.write('0000644\0', 100); k.write('0000000\0', 108); k.write('0000000\0', 116)
    k.write(daten.length.toString(8).padStart(11, '0') + '\0', 124)
    k.write('00000000000\0', 136)
    k.write('        ', 148)
    k.write('0', 156)
    k.write('ustar\0' + '00', 257)
    let summe = 0
    for (const b of k) summe += b
    k.write(summe.toString(8).padStart(6, '0') + '\0 ', 148)
    teile.push(k, daten, Buffer.alloc((512 - (daten.length % 512)) % 512))
  }
  teile.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(teile))
}

const BIB = { 'sherpa-onnx.node': inhalt(5000, 1), 'libhelfer.so': inhalt(9000, 2) }
const PAKET = tgz({ 'package/README.md': Buffer.from('lies mich'), 'package/sherpa-onnx.node': BIB['sherpa-onnx.node'], 'package/libhelfer.so': BIB['libhelfer.so'], 'package/../../boese.txt': Buffer.from('raus'), 'boese2.txt': Buffer.from('raus') })
const GROSS = inhalt(900_000, 3)
const KLEIN = inhalt(4000, 4)
let ordner = ''
let dienst: Server
let basis = ''
let anfragen: { pfad: string; bereich: string | undefined }[] = []
/** Verhalten des Dienstes je Test */
let modus: { ohneBereich?: boolean; abbruchNach?: number; status?: number; haengt?: boolean; stumm?: boolean; falsch?: boolean } = {}
const dateien = (): SprachDatei[] => [
  { ziel: 'bib-linux-x64/paket.tgz', plattform: 'linux', url: `${basis}/paket.tgz`, bytes: PAKET.length, sha256: sha(PAKET), auspacken: Object.entries(BIB).map(([name, b]) => ({ name, bytes: b.length, sha256: sha(b) })) },
  { ziel: 'bib-win-x64/paket.tgz', plattform: 'win32', url: `${basis}/win.tgz`, bytes: 5, sha256: 'x'.repeat(64) },
  { ziel: 'vad/klein.onnx', url: `${basis}/klein.onnx`, bytes: KLEIN.length, sha256: sha(KLEIN) },
  { ziel: 'modell/gross.onnx', url: `${basis}/gross.onnx`, bytes: GROSS.length, sha256: sha(GROSS) }
]
const staende: SprachStand[] = []
const lader = (o: Partial<ConstructorParameters<typeof SprachLader>[0]> = {}): SprachLader => new SprachLader({ ordner: () => ordner, plattform: 'linux', arch: 'x64', melde: (s) => staende.push(s), dateien: dateien(), ...o })

beforeEach(async () => {
  ordner = join(mkdtempSync(join(tmpdir(), 'forge-w96-laden-')), 'sprache')
  anfragen = []; modus = {}; staende.length = 0
  dienst = createServer((req, res) => {
    const pfad = req.url ?? ''
    anfragen.push({ pfad, bereich: req.headers.range })
    if (modus.stumm) return // nimmt die Anfrage an und antwortet nie
    const daten = pfad === '/paket.tgz' ? PAKET : pfad === '/klein.onnx' ? KLEIN : pfad === '/gross.onnx' ? (modus.falsch ? inhalt(GROSS.length, 9) : GROSS) : null
    if (!daten || modus.status) { res.statusCode = modus.status ?? 404; res.end(); return }
    const m = modus.ohneBereich ? null : /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
    const ab = m ? Number(m[1]) : 0
    res.writeHead(m ? 206 : 200, { 'Content-Length': daten.length - ab })
    if (modus.haengt && daten.length > 1000) { res.write(daten.subarray(ab, ab + 1000)); return }
    if (modus.abbruchNach !== undefined && pfad === '/gross.onnx') { res.write(daten.subarray(ab, ab + modus.abbruchNach), () => res.destroy()); return }
    res.end(daten.subarray(ab))
  })
  await new Promise<void>((ok) => dienst.listen(0, '127.0.0.1', ok))
  basis = `http://127.0.0.1:${(dienst.address() as { port: number }).port}`
})
afterEach(async () => { dienst.closeAllConnections(); await new Promise((ok) => dienst.close(ok)); rmSync(join(ordner, '..'), { recursive: true, force: true }) })

describe('Spracherkennung laden', () => {
  it('ohne laden() geht keine Anfrage hinaus; danach liegt alles geprüft im Ordner, das Paket ist ausgepackt und weg', async () => {
    const l = lader()
    expect(l.stand()).toMatchObject({ unterstuetzt: true, bereit: false, laedt: false, geladen: 0, gesamt: PAKET.length + KLEIN.length + GROSS.length, belegt: 0, fehler: null })
    expect(await l.bibliothekOk()).toBe(false)
    expect(anfragen).toEqual([])
    expect(existsSync(ordner)).toBe(false)
    const s = await l.laden()
    expect(s).toMatchObject({ bereit: true, laedt: false, fehler: null, geladen: s.gesamt })
    expect(anfragen.map((a) => a.pfad)).toEqual(['/paket.tgz', '/klein.onnx', '/gross.onnx']) // nur, was dieses System braucht
    expect(readdirSync(ordner, { recursive: true }).map((d) => String(d).replace(/\\/g, '/')).sort()).toEqual(['bib-linux-x64', 'bib-linux-x64/libhelfer.so', 'bib-linux-x64/sherpa-onnx.node', 'modell', 'modell/gross.onnx', 'vad', 'vad/klein.onnx'])
    expect(readFileSync(join(ordner, 'modell/gross.onnx')).equals(GROSS)).toBe(true)
    expect(s.belegt).toBe(BIB['sherpa-onnx.node'].length + BIB['libhelfer.so'].length + KLEIN.length + GROSS.length)
    expect(existsSync(join(ordner, '..', 'boese.txt')) || existsSync(join(ordner, 'boese2.txt'))).toBe(false)
    expect(staende.some((x) => x.laedt)).toBe(true)
    expect(staende.at(-1)).toMatchObject({ bereit: true, laedt: false })
    expect(l.pfade().bibliothek).toBe(join(ordner, 'bib-linux-x64', 'sherpa-onnx.node'))
    // Noch einmal: nichts wird neu geholt
    anfragen = []
    await l.laden()
    expect(anfragen).toEqual([])
  })

  it('bricht die Verbindung mittendrin ab, bleibt das Geladene und „Weiter laden“ setzt dort fort', async () => {
    modus = { abbruchNach: 300_000 }
    const l = lader()
    const s = await l.laden()
    expect(s.bereit).toBe(false)
    expect(s.fehler).toMatch(/brach mitten in der Datei ab|Laden unterbrochen|Keine Verbindung/)
    expect(s.fehler).toContain('Weiter laden')
    const teil = statSync(join(ordner, 'modell/gross.onnx.teil')).size
    expect(teil).toBeGreaterThan(0)
    expect(teil).toBeLessThan(GROSS.length)
    expect(s.geladen).toBe(PAKET.length + KLEIN.length + teil)
    modus = {}
    anfragen = []
    const fertig = await lader().laden() // auch nach einem Neustart von Forge
    expect(fertig).toMatchObject({ bereit: true, fehler: null })
    expect(anfragen).toEqual([{ pfad: '/gross.onnx', bereich: `bytes=${teil}-` }])
    expect(readFileSync(join(ordner, 'modell/gross.onnx')).equals(GROSS)).toBe(true)
    expect(existsSync(join(ordner, 'modell/gross.onnx.teil'))).toBe(false)
  })

  it('„Anhalten“ mitten im Laden: kein Fehler, das Geladene bleibt', async () => {
    modus = { haengt: true }
    const l = lader()
    const lauf = l.laden()
    await new Promise((ok) => setTimeout(ok, 300))
    expect(l.stand().laedt).toBe(true)
    l.abbrechen()
    const s = await lauf
    expect(s).toMatchObject({ laedt: false, bereit: false, fehler: null })
  })

  it('kann der Server nicht fortsetzen, beginnt die Datei von vorn und stimmt am Ende', async () => {
    mkdirSync(join(ordner, 'modell'), { recursive: true })
    writeFileSync(join(ordner, 'modell/gross.onnx.teil'), GROSS.subarray(0, 123_456))
    modus = { ohneBereich: true }
    expect((await lader().laden()).bereit).toBe(true)
    expect(readFileSync(join(ordner, 'modell/gross.onnx')).equals(GROSS)).toBe(true)
  })

  it('falscher Inhalt: Prüfsumme stimmt nicht, die Datei wird verworfen und nie benutzt', async () => {
    modus = { falsch: true }
    const l = lader()
    const s = await l.laden()
    expect(s.bereit).toBe(false)
    expect(s.fehler).toMatch(/Prüfsumme von gross\.onnx stimmt nicht/)
    expect(existsSync(join(ordner, 'modell/gross.onnx'))).toBe(false)
    expect(existsSync(join(ordner, 'modell/gross.onnx.teil'))).toBe(false)
    // ein angefangenes Stück mit falschem Inhalt fällt beim Fortsetzen ebenfalls auf
    modus = {}
    writeFileSync(join(ordner, 'modell/gross.onnx.teil'), inhalt(200_000, 8))
    expect((await l.laden()).fehler).toMatch(/Prüfsumme/)
    expect((await l.laden()).bereit).toBe(true)
  })

  it('kein Platz, keine Verbindung, Server lehnt ab, Verbindung hängt: je ein verständlicher Satz', async () => {
    const eng = await lader({ frei: async () => 50_000 }).laden()
    expect(eng.fehler).toMatch(/Nicht genug Platz auf dem Laufwerk: gebraucht werden noch rund \d+ MB, frei sind 0 MB/)
    expect(anfragen).toEqual([]) // gar nicht erst angefangen
    modus = { status: 503 }
    expect((await lader().laden()).fehler).toMatch(/127\.0\.0\.1:\d+ liefert die Datei gerade nicht \(Antwort 503\)/)
    modus = { status: 429 }
    expect((await lader().laden()).fehler).toMatch(/nimmt gerade keine weiteren Anfragen an \(Antwort 429/)
    modus = { haengt: true }
    expect((await lader({ stilleMs: 250 }).laden()).fehler).toMatch(/Die Verbindung hängt/)
    modus = { stumm: true }
    expect((await lader({ stilleMs: 250 }).laden()).fehler).toMatch(/127\.0\.0\.1:\d+ antwortet nicht/)
    modus = {}
    const aus = await lader({ fetch: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }) } }).laden()
    expect(aus.fehler).toMatch(/Keine Verbindung zu 127\.0\.0\.1:\d+\. Besteht eine Internetverbindung\?/)
    expect(ladeFehlerText(Object.assign(new Error('x'), { code: 'ENOSPC' }), 'huggingface.co')).toMatch(/Nicht genug Platz/)
    expect(ladeFehlerText(Object.assign(new Error('x'), { code: 'EACCES' }), 'huggingface.co')).toMatch(/darf im Datenordner nicht schreiben/)
    expect(ladeFehlerText(new SprachFehler('eigener Satz'), 'x')).toBe('eigener Satz')
  })

  it('die Bibliothek wird vor dem Start gegen ihre Prüfsummen gehalten; verändert heißt: weg damit', async () => {
    await lader().laden()
    const neu = lader() // neuer Programmlauf
    expect(await neu.bibliothekOk()).toBe(true)
    writeFileSync(join(ordner, 'bib-linux-x64/libhelfer.so'), inhalt(9000, 66)) // gleiche Größe, anderer Inhalt
    expect(await lader().bibliothekOk()).toBe(false)
    expect(existsSync(join(ordner, 'bib-linux-x64'))).toBe(false)
    expect(lader().stand().bereit).toBe(false)
    anfragen = []
    expect((await lader().laden()).bereit).toBe(true)
    expect(anfragen.map((a) => a.pfad)).toEqual(['/paket.tgz']) // nur die Bibliothek kommt neu, das Modell bleibt
  })

  it('Löschen entfernt den Ordner samt Angefangenem; andere Systeme und Prozessoren bekommen nichts', async () => {
    const l = lader()
    await l.laden()
    expect(l.loeschen()).toMatchObject({ bereit: false, geladen: 0, belegt: 0, fehler: null })
    expect(existsSync(ordner)).toBe(false)
    const arm = lader({ arch: 'arm64' })
    expect(arm.stand()).toMatchObject({ unterstuetzt: false, bereit: false })
    anfragen = []
    await arm.laden()
    expect(anfragen).toEqual([])
  })

  it('Auspacken nimmt nur die erwarteten Namen und prüft jede Datei', () => {
    const erwartet = Object.entries(BIB).map(([name, b]) => ({ name, bytes: b.length, sha256: sha(b) }))
    expect([...packeAus(PAKET, erwartet).keys()].sort()).toEqual(['libhelfer.so', 'sherpa-onnx.node'])
    expect(() => packeAus(PAKET, [...erwartet, { name: 'fehlt.dll', bytes: 1, sha256: 'a'.repeat(64) }])).toThrow(/fehlt fehlt\.dll/)
    expect(() => packeAus(PAKET, [{ ...erwartet[0]!, sha256: 'b'.repeat(64) }])).toThrow(/Prüfsumme von sherpa-onnx\.node stimmt nicht/)
    expect(() => packeAus(Buffer.from('kein archiv'), erwartet)).toThrow(SprachFehler)
  })

  it('der Ordner „sprache“ gehört nicht zur Datensicherung', () => {
    expect([...BACKUP_DIRS, ...BACKUP_FILES].some((n) => /sprache/.test(n))).toBe(false)
  })
})
