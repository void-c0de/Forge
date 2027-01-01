// Welle 96: Die Dateien der Spracherkennung einmal herunterladen - nur nach einem Klick des Benutzers, nur von den festen Adressen in
// core/sprache.ts (Hugging Face, npm-Registry), jede Datei mit Groesse und SHA-256 geprueft. Ablauf wie beim Updater: in eine „.teil“-Datei
// schreiben, pruefen, erst dann umbenennen. Ein abgebrochener Download geht beim naechsten Mal dort weiter, wo er stand.
// Ablage: <Datenordner>/sprache/ (gehoert nicht zur Datensicherung: data-backup.ts nimmt nur seine festen Ordner mit).
// Ohne Electron (mit Temp-Ordner und eigenem fetch testbar).
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { open, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { bibOrdner, megabyte, sprachDateienFuer, sprachSystemOk, SPRACH_DATEIEN, type PaketDatei, type SprachDatei, type SprachStand } from '../core/sprache'
import type { SprachPfade } from '../core/sprache-erkenner'

/** So lange darf beim Laden nichts ankommen, dann gilt die Verbindung als haengend. */
const STILLE_MS = 45_000
const MELDE_MS = 200
/** Luft ueber dem, was noch fehlt (Auspacken der Bibliothek, Dateisystem). */
const PLATZ_LUFT = 64 * 1024 * 1024

export class SprachFehler extends Error {}

type FetchLike = (url: string, init: { headers?: Record<string, string>; signal: AbortSignal; redirect: 'follow' }) => Promise<Response>
export interface LadeDeps {
  /** <Datenordner>/sprache */
  ordner: () => string
  plattform: string
  arch: string
  melde: (s: SprachStand) => void
  fetch?: FetchLike
  /** freie Bytes auf dem Laufwerk des Ordners; null = unbekannt */
  frei?: (ordner: string) => Promise<number | null>
  dateien?: readonly SprachDatei[]
  stilleMs?: number
}

const sha256Datei = (datei: string): Promise<string> => new Promise((ok, fehler) => {
  const h = createHash('sha256')
  createReadStream(datei).on('data', (b) => h.update(b)).on('error', fehler).on('end', () => ok(h.digest('hex')))
})
const groesse = (datei: string): number => { try { const s = statSync(datei); return s.isFile() ? s.size : -1 } catch { return -1 } }

/**
 * Dateien aus einem .tgz der npm-Registry lesen (liegen dort unter „package/“). Es werden nur die erwarteten Namen angenommen - kein Pfad aus
 * dem Archiv wird je benutzt - und jede gegen Groesse und Pruefsumme gehalten.
 */
export function packeAus(tgz: Buffer, erwartet: readonly PaketDatei[]): Map<string, Buffer> {
  let tar: Buffer
  try { tar = gunzipSync(tgz) } catch { throw new SprachFehler('Das geladene Paket lässt sich nicht auspacken – verworfen.') }
  const gesucht = new Map(erwartet.map((d) => [`package/${d.name}`, d]))
  const aus = new Map<string, Buffer>()
  for (let pos = 0; pos + 512 <= tar.length;) {
    const kopf = tar.subarray(pos, pos + 512)
    if (kopf.every((b) => b === 0)) break
    const text = (von: number, laenge: number): string => { const t = kopf.subarray(von, von + laenge); const ende = t.indexOf(0); return t.subarray(0, ende < 0 ? laenge : ende).toString('utf8') }
    const bytes = parseInt(text(124, 12).trim() || '0', 8)
    if (!Number.isFinite(bytes) || bytes < 0) throw new SprachFehler('Das geladene Paket ist beschädigt – verworfen.')
    const art = text(156, 1)
    const name = (text(345, 155) ? `${text(345, 155)}/` : '') + text(0, 100)
    const d = gesucht.get(name)
    if (d && (art === '0' || art === '')) {
      const inhalt = tar.subarray(pos + 512, pos + 512 + bytes)
      if (inhalt.length !== d.bytes || createHash('sha256').update(inhalt).digest('hex') !== d.sha256) throw new SprachFehler(`Die Prüfsumme von ${d.name} stimmt nicht – verworfen, nichts davon wird benutzt.`)
      aus.set(d.name, Buffer.from(inhalt))
    }
    pos += 512 + Math.ceil(bytes / 512) * 512
  }
  const fehlt = erwartet.find((d) => !aus.has(d.name))
  if (fehlt) throw new SprachFehler(`Im geladenen Paket fehlt ${fehlt.name} – verworfen.`)
  return aus
}

/** Verstaendlicher Satz zu einem Fehler beim Laden. */
export function ladeFehlerText(e: unknown, host: string): string {
  if (e instanceof SprachFehler) return e.message
  const codes: string[] = []
  for (let x: unknown = e, n = 0; x && n < 5; x = (x as { cause?: unknown }).cause, n++) { const c = (x as { code?: unknown }).code; if (typeof c === 'string') codes.push(c) }
  if (codes.includes('ENOSPC')) return 'Nicht genug Platz auf dem Laufwerk. Mach Platz frei und lade weiter, das Geladene bleibt.'
  if (codes.some((c) => c === 'EACCES' || c === 'EPERM' || c === 'EROFS')) return 'Forge darf im Datenordner nicht schreiben. Prüfe die Rechte des Ordners (Einstellungen, System, Datenordner).'
  if (codes.some((c) => /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|UND_ERR_)/.test(c)) || e instanceof TypeError) return `Keine Verbindung zu ${host}. Besteht eine Internetverbindung? Das Geladene bleibt, „Weiter laden“ macht dort weiter.`
  return `Laden unterbrochen: ${e instanceof Error ? e.message : String(e)}`
}

export class SprachLader {
  private readonly deps: LadeDeps
  private readonly dateien: SprachDatei[]
  private abbruch: AbortController | null = null
  private fehler: string | null = null
  /** Bytes der Datei, die gerade kommt */
  private laufend = 0
  private gemeldet = 0
  /** Die Bibliothek ist seit diesem Programmstart gegen ihre Pruefsummen gehalten worden. */
  private bibGeprueft = false

  constructor(deps: LadeDeps) {
    this.deps = deps
    this.dateien = sprachDateienFuer(deps.plattform, deps.dateien ?? SPRACH_DATEIEN)
  }

  private get ok(): boolean { return sprachSystemOk(this.deps.plattform, this.deps.arch) }
  private pfad(rel: string): string { return join(this.deps.ordner(), ...rel.split('/')) }
  /** Ist diese Datei fertig da? Ein Paket gilt als da, wenn seine ausgepackten Dateien da sind. */
  private da(d: SprachDatei): boolean {
    if (d.auspacken) return d.auspacken.every((p) => groesse(join(dirname(this.pfad(d.ziel)), p.name)) === p.bytes)
    return groesse(this.pfad(d.ziel)) === d.bytes
  }

  stand(): SprachStand {
    const gesamt = this.dateien.reduce((n, d) => n + d.bytes, 0)
    if (!this.ok) return { unterstuetzt: false, bereit: false, laedt: false, geladen: 0, gesamt, belegt: 0, fehler: null }
    let geladen = 0
    let bereit = true
    for (const d of this.dateien) {
      if (this.da(d)) { geladen += d.bytes; continue }
      bereit = false
      geladen += this.abbruch && this.laufendeDatei === d ? this.laufend : Math.max(0, Math.min(d.bytes, groesse(`${this.pfad(d.ziel)}.teil`)))
    }
    return { unterstuetzt: true, bereit, laedt: !!this.abbruch, geladen, gesamt, belegt: this.belegt(), fehler: this.fehler }
  }
  private laufendeDatei: SprachDatei | null = null

  /** Platz, den der Ordner belegt (alles darin, auch Angefangenes und die Bibliothek eines anderen Systems). */
  belegt(): number {
    let n = 0
    const geh = (dir: string, tiefe: number): void => {
      let namen: string[]
      try { namen = readdirSync(dir) } catch { return }
      for (const name of namen) { try { const s = statSync(join(dir, name)); if (s.isDirectory()) { if (tiefe < 3) geh(join(dir, name), tiefe + 1) } else if (s.isFile()) n += s.size } catch { /* gerade verschwunden */ } }
    }
    geh(this.deps.ordner(), 0)
    return n
  }

  private melde(sofort = false): void {
    const jetzt = Date.now()
    if (!sofort && jetzt - this.gemeldet < MELDE_MS) return
    this.gemeldet = jetzt
    this.deps.melde(this.stand())
  }

  /** Alles laden, was fehlt. Nur auf Klick des Benutzers aufrufen: hier gehen Anfragen ins Internet. */
  async laden(): Promise<SprachStand> {
    if (!this.ok) return this.stand()
    if (this.abbruch) return this.stand()
    const ab = (this.abbruch = new AbortController())
    this.fehler = null
    this.melde(true)
    let host = ''
    try {
      mkdirSync(this.deps.ordner(), { recursive: true })
      await this.pruefePlatz()
      for (const d of this.dateien) {
        if (ab.signal.aborted) break
        if (this.da(d)) continue
        host = new URL(d.url).host
        await this.hole(d, ab.signal)
      }
    } catch (e) {
      if (!ab.signal.aborted) this.fehler = ladeFehlerText(e, host || 'dem Server')
    } finally {
      this.abbruch = null
      this.laufendeDatei = null
      this.melde(true)
    }
    return this.stand()
  }

  /** Anhalten: was schon da ist, bleibt fuer „Weiter laden“. */
  abbrechen(): SprachStand {
    this.abbruch?.abort()
    return this.stand()
  }

  /** Alles wieder entfernen (Einstellungen → „Löschen“). */
  loeschen(): SprachStand {
    this.abbruch?.abort()
    this.fehler = null
    this.bibGeprueft = false
    try { rmSync(this.deps.ordner(), { recursive: true, force: true, maxRetries: 3 }) } catch (e) { this.fehler = `Löschen ging nicht ganz: ${(e as Error).message}. Läuft gerade eine Aufnahme?` }
    return this.stand()
  }

  private async pruefePlatz(): Promise<void> {
    const frei = await (this.deps.frei ?? (async (dir) => { try { const s = await statfs(dir); return Number(s.bavail) * Number(s.bsize) } catch { return null } }))(this.deps.ordner())
    if (frei === null) return
    const s = this.stand()
    const fehlt = s.gesamt - s.geladen + PLATZ_LUFT
    if (frei < fehlt) throw new SprachFehler(`Nicht genug Platz auf dem Laufwerk: gebraucht werden noch rund ${megabyte(fehlt)} MB, frei sind ${megabyte(frei)} MB. Mach Platz frei und lade weiter.`)
  }

  private async hole(d: SprachDatei, aussen: AbortSignal): Promise<void> {
    const ziel = this.pfad(d.ziel)
    const teil = `${ziel}.teil`
    mkdirSync(dirname(ziel), { recursive: true })
    this.laufendeDatei = d
    const hash = createHash('sha256')
    // Fortsetzen: was schon da ist, zaehlt mit in die Pruefsumme
    let da = groesse(teil)
    if (da > d.bytes) { unlinkSync(teil); da = -1 }
    if (da > 0) await new Promise<void>((ok, fehler) => { createReadStream(teil).on('data', (b) => hash.update(b)).on('error', fehler).on('end', () => ok()) })
    else da = 0
    this.laufend = da
    let fertigHash: string | null = null
    if (da < d.bytes) {
      const f = this.deps.fetch ?? ((u, i) => fetch(u, i))
      // Auch auf die Antwort selbst wird nicht ewig gewartet
      let stumm = false
      const anfrage = new AbortController()
      const uhr = setTimeout(() => { stumm = true; anfrage.abort() }, this.deps.stilleMs ?? STILLE_MS)
      const weiter = (): void => anfrage.abort()
      aussen.addEventListener('abort', weiter, { once: true })
      const signal = anfrage.signal
      let res: Response
      try { res = await f(d.url, { signal, redirect: 'follow', ...(da > 0 ? { headers: { Range: `bytes=${da}-` } } : {}) }) } catch (e) {
        aussen.removeEventListener('abort', weiter)
        if (stumm && !aussen.aborted) throw new SprachFehler(`${new URL(d.url).host} antwortet nicht. Das Geladene bleibt, „Weiter laden“ macht dort weiter.`)
        throw e
      } finally { clearTimeout(uhr) }
      let h = hash
      let anhaengen = da > 0
      if (da > 0 && res.status === 200) { h = createHash('sha256'); anhaengen = false; this.laufend = 0 } // der Server kann nicht fortsetzen: von vorn
      else if (da > 0 && res.status === 416) { void res.body?.cancel().catch(() => undefined); aussen.removeEventListener('abort', weiter); unlinkSync(teil); return this.hole(d, aussen) }
      else if (!(res.status === 200 || (da > 0 && res.status === 206))) { void res.body?.cancel().catch(() => undefined); throw new SprachFehler(res.status === 429 ? `${new URL(d.url).host} nimmt gerade keine weiteren Anfragen an (Antwort 429, zu viele auf einmal). In ein paar Minuten „Weiter laden“, das Geladene bleibt.` : `${new URL(d.url).host} liefert die Datei gerade nicht (Antwort ${res.status}). Später noch einmal versuchen.`) }
      if (!res.body) throw new SprachFehler('Leere Antwort beim Laden.')
      try { await this.schreibe(res.body.getReader(), teil, anhaengen, d, h, aussen) } finally { aussen.removeEventListener('abort', weiter) }
      if (aussen.aborted) return
      fertigHash = h.digest('hex')
    } else fertigHash = hash.digest('hex')
    if (groesse(teil) !== d.bytes || fertigHash !== d.sha256) {
      try { unlinkSync(teil) } catch { /* schon weg */ }
      throw new SprachFehler(`Die Prüfsumme von ${d.ziel.split('/').pop()} stimmt nicht. Die Datei wurde verworfen, bitte noch einmal laden.`)
    }
    if (d.auspacken) {
      const ordner = dirname(ziel)
      const inhalt = packeAus(readFileSync(teil), d.auspacken)
      for (const [name, bytes] of inhalt) {
        const neu = join(ordner, `${name}.neu`)
        writeFileSync(neu, bytes, { mode: 0o755 })
        renameSync(neu, join(ordner, name))
      }
      unlinkSync(teil)
      this.bibGeprueft = true
    } else renameSync(teil, ziel)
    this.laufendeDatei = null
    this.laufend = 0
  }

  private async schreibe(reader: ReadableStreamDefaultReader<Uint8Array>, teil: string, anhaengen: boolean, d: SprachDatei, hash: ReturnType<typeof createHash>, signal: AbortSignal): Promise<void> {
    const fh = await open(teil, anhaengen ? 'a' : 'w').catch((e: unknown) => { void reader.cancel().catch(() => undefined); throw e })
    let still = false
    let uhr: ReturnType<typeof setTimeout> | null = null
    const warte = (): void => { if (uhr) clearTimeout(uhr); uhr = setTimeout(() => { still = true; void reader.cancel().catch(() => undefined) }, this.deps.stilleMs ?? STILLE_MS) }
    const beiAbbruch = (): void => { void reader.cancel().catch(() => undefined) }
    signal.addEventListener('abort', beiAbbruch, { once: true })
    try {
      warte()
      for (;;) {
        const { done, value } = await reader.read()
        if (done || signal.aborted || still) break
        warte()
        if (this.laufend + value.byteLength > d.bytes) throw new SprachFehler('Die Datei ist größer als angekündigt – verworfen.')
        hash.update(value)
        for (let weg = 0; weg < value.byteLength;) weg += (await fh.write(value, weg, value.byteLength - weg)).bytesWritten
        this.laufend += value.byteLength
        this.melde()
      }
      if (!signal.aborted && !still) await fh.sync()
    } catch (e) {
      void reader.cancel().catch(() => undefined)
      if (e instanceof SprachFehler) { await fh.close().catch(() => undefined); try { unlinkSync(teil) } catch { /* schon weg */ } }
      if (!signal.aborted) throw e
    } finally {
      if (uhr) clearTimeout(uhr)
      signal.removeEventListener('abort', beiAbbruch)
      await fh.close().catch(() => undefined)
    }
    if (still && !signal.aborted) throw new SprachFehler('Die Verbindung hängt, es kommen keine Daten mehr. Das Geladene bleibt, „Weiter laden“ macht dort weiter.')
    if (!signal.aborted && this.laufend < d.bytes) throw new SprachFehler('Die Verbindung brach mitten in der Datei ab. Das Geladene bleibt, „Weiter laden“ macht dort weiter.')
  }

  /**
   * Vor dem Start des Erkenners: Die Bibliothek wird einmal je Programmlauf gegen ihre Pruefsummen gehalten (sie liegt im Datenordner, und
   * Forge laedt sie als Programmcode). Stimmt etwas nicht, wird sie entfernt und muss neu geladen werden.
   */
  async bibliothekOk(): Promise<boolean> {
    const paket = this.dateien.find((d) => d.auspacken)
    if (!paket?.auspacken) return false
    const ordner = dirname(this.pfad(paket.ziel))
    if (this.bibGeprueft) return paket.auspacken.every((p) => groesse(join(ordner, p.name)) === p.bytes)
    for (const p of paket.auspacken) {
      const datei = join(ordner, p.name)
      if (groesse(datei) !== p.bytes || (await sha256Datei(datei).catch(() => '')) !== p.sha256) {
        try { rmSync(ordner, { recursive: true, force: true }) } catch { /* bleibt dann als „fehlt“ stehen */ }
        return false
      }
    }
    return (this.bibGeprueft = true)
  }

  /** Wo Bibliothek und Modell liegen (nur sinnvoll, wenn stand().bereit). */
  pfade(): { bibliothek: string; pfade: SprachPfade } {
    const o = this.deps.ordner()
    return {
      bibliothek: join(o, bibOrdner(this.deps.plattform), 'sherpa-onnx.node'),
      pfade: { encoder: join(o, 'parakeet', 'encoder.int8.onnx'), decoder: join(o, 'parakeet', 'decoder.int8.onnx'), joiner: join(o, 'parakeet', 'joiner.int8.onnx'), tokens: join(o, 'parakeet', 'tokens.txt'), vad: join(o, 'vad', 'silero_vad.onnx') }
    }
  }
}
