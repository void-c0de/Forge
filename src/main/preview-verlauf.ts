// Zeitleiste der Vorschau: je Schritt, der Dateien geaendert hat, ein Punkt. Der Inhalt vor der ersten Aenderung kommt aus den Sicherungen
// des Laufs (backups.ts), der nach jedem Schritt wird hier abgelegt: <Daten>/vorschau/<Chat>/{verlauf.json, <pruefsumme>.dat, <punkt>.jpg}.
// Ein frueherer Stand wird nur ausgeliefert (preview-seiten.ts), der Arbeitsordner bleibt unberuehrt. „Ab hier weiter“ schreibt die Dateien
// zurueck und haelt vorher den jetzigen Inhalt fest, damit „Rückgängig“ genau dorthin zurueckfuehrt.
// Rein, ohne Electron (test/w74-vorschau-verlauf.test.ts).
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { renameOverSync, tmpName, writeFileAtomicSync } from '../core/fs-atomic'
import type { VorschauPunkt } from '../core/vorschau-types'

export const PUNKTE_MAX = 150
/** Groessere Dateien (Videos, Archive) kommen nicht in die Zeitleiste. */
export const DATEI_MAX_BYTES = 8 * 1024 * 1024
/** So viel liegt je Chat hoechstens da (Builds sind gross); danach gehen die aeltesten Punkte in „Vorher“ auf. */
export const CHAT_MAX_BYTES = 250 * 1024 * 1024
export const VORHER = 'vorher'

/** Pruefsumme des Inhalts; null = Datei gab es nicht */
type Inhalt = string | null
interface Punkt { id: string; t: string; at: number; runId?: string; d: Record<string, Inhalt>; bild?: boolean }
interface Rueck { id: string; punkt: string; vorher: Record<string, Inhalt>; danach: Record<string, Inhalt> }
interface Akte { v: 1; basis: Record<string, Inhalt>; punkte: Punkt[]; rueck?: Rueck }
export interface Zurueckgesetzt { name: string; dateien: string[]; konflikte: string[]; rueck: string }

const summe = (b: Buffer): string => createHash('sha1').update(b).digest('hex')
/** Erst fertig schreiben, dann an seinen Platz: eine halbe Datei bekommt nie den Namen ihrer Pruefsumme. */
function ganzOderNicht(p: string, b: Buffer): void {
  const tmp = tmpName(p)
  try { writeFileSync(tmp, b) } catch (e) { rmSync(tmp, { force: true }); throw e }
  renameOverSync(tmp, p)
}
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/

export class VorschauVerlauf {
  private akten = new Map<string, Akte>()
  /** abgelegte Bytes je Chat (einmal gezaehlt, dann mitgerechnet) */
  private bytes = new Map<string, number>()
  /** ort = Pfad, wie er auf diesem System heisst (Dual-Boot, eingespielte Sicherung) */
  constructor(private readonly root: () => string, private readonly ort: (abs: string) => string = (p) => p, private readonly max = CHAT_MAX_BYTES) {}

  ordner(sessionId: string): string {
    if (!ID_RE.test(sessionId)) throw new Error('Ungültiger Chat')
    return join(this.root(), sessionId)
  }
  private akte(sessionId: string): Akte {
    const hit = this.akten.get(sessionId)
    if (hit) return hit
    let a: Akte = { v: 1, basis: {}, punkte: [] }
    try {
      const x = JSON.parse(readFileSync(join(this.ordner(sessionId), 'verlauf.json'), 'utf8')) as Akte
      if (x?.v === 1 && x.basis && Array.isArray(x.punkte)) {
        const hier = (d: Record<string, Inhalt>): Record<string, Inhalt> => Object.fromEntries(Object.entries(d).map(([p, h]) => [this.ort(p), h]))
        a = { ...x, basis: hier(x.basis), punkte: x.punkte.map((p) => ({ ...p, d: hier(p.d) })), ...(x.rueck ? { rueck: { ...x.rueck, vorher: hier(x.rueck.vorher), danach: hier(x.rueck.danach) } } : {}) }
      }
    } catch { /* neu */ }
    this.akten.set(sessionId, a)
    return a
  }
  private sichere(sessionId: string): void {
    mkdirSync(this.ordner(sessionId), { recursive: true })
    writeFileAtomicSync(join(this.ordner(sessionId), 'verlauf.json'), JSON.stringify(this.akte(sessionId)))
  }
  /** Inhalt ablegen; undefined = zu gross bzw. nicht lesbar (dann ohne diese Datei) */
  private ablegen(sessionId: string, b: Buffer | null | undefined): Inhalt | undefined {
    if (b === null) return null
    if (!b || b.length > DATEI_MAX_BYTES) return undefined
    const h = summe(b)
    const p = join(this.ordner(sessionId), `${h}.dat`)
    // Gleicher Name, aber andere Groesse: ein halb geschriebener Rest (Absturz, Platte voll) - neu ablegen
    if (statSync(p, { throwIfNoEntry: false })?.size !== b.length) { rmSync(p, { force: true }); this.bytes.delete(sessionId); this.belegt(sessionId); mkdirSync(this.ordner(sessionId), { recursive: true }); ganzOderNicht(p, b); this.bytes.set(sessionId, this.bytes.get(sessionId)! + b.length) }
    return h
  }
  private belegt(sessionId: string): number {
    let n = this.bytes.get(sessionId)
    if (n === undefined) {
      n = 0
      try { for (const f of readdirSync(this.ordner(sessionId))) if (/\.(dat|jpg)$/.test(f)) n += statSync(join(this.ordner(sessionId), f)).size } catch { /* noch leer */ }
      this.bytes.set(sessionId, n)
    }
    return n
  }
  private lies(abs: string): Buffer | null | undefined {
    try {
      const st = statSync(abs)
      return st.isFile() && st.size <= DATEI_MAX_BYTES ? readFileSync(abs) : undefined
    } catch { return existsSync(abs) ? undefined : null }
  }
  private jetzt(a: Akte, abs: string): Inhalt | undefined {
    for (let i = a.punkte.length - 1; i >= 0; i--) if (abs in a.punkte[i]!.d) return a.punkte[i]!.d[abs]!
    return a.basis[abs]
  }
  /** Stand aller beobachteten Dateien nach Punkt i (-1 = „Vorher“). */
  private stand(a: Akte, i: number): Record<string, Inhalt> {
    const s = { ...a.basis }
    for (let k = 0; k <= i && k < a.punkte.length; k++) Object.assign(s, a.punkte[k]!.d)
    return s
  }

  /**
   * Schritt mit geaenderten Dateien. vorher liefert den Inhalt vor dem Lauf (Sicherung): Buffer, null = neu angelegt, undefined = unbekannt.
   * Hat sich gegenueber dem letzten Stand nichts geaendert, entsteht kein Punkt. Liefert den neuen Punkt oder null.
   */
  schritt(sessionId: string, o: { dateien: string[]; /** oder aus den wirklich geaenderten Dateien gebildet */ name: string | ((geaendert: string[]) => string); runId?: string; at?: number; vorher?: (abs: string) => Buffer | null | undefined }): VorschauPunkt | null {
    const a = this.akte(sessionId)
    const d: Record<string, Inhalt> = {}
    for (const abs of new Set(o.dateien)) {
      const neu = this.ablegen(sessionId, this.lies(abs))
      if (neu === undefined) continue
      if (!(abs in a.basis)) {
        const v = this.ablegen(sessionId, o.vorher?.(abs))
        a.basis[abs] = v === undefined ? neu : v
      }
      if (this.jetzt(a, abs) !== neu) d[abs] = neu
    }
    if (!Object.keys(d).length) return null
    const p: Punkt = { id: randomUUID().slice(0, 12), t: (typeof o.name === 'string' ? o.name : o.name(Object.keys(d))).slice(0, 80), at: o.at ?? Date.now(), ...(o.runId ? { runId: o.runId } : {}), d }
    a.punkte.push(p)
    const auf = (): void => { const alt = a.punkte.shift()!; Object.assign(a.basis, alt.d) }
    if (a.punkte.length > PUNKTE_MAX) { while (a.punkte.length > PUNKTE_MAX) auf(); this.raeume(sessionId, a) }
    while (this.belegt(sessionId) > this.max && a.punkte.length > 1) { for (let n = Math.ceil(a.punkte.length / 5); n > 0 && a.punkte.length > 1; n--) auf(); this.raeume(sessionId, a) }
    this.sichere(sessionId)
    return this.zeige(p)
  }
  /** Dateien, die ausserhalb eines Schritts anders geworden sind („Rückgängig“ eines Laufs, von Hand): als eigener Punkt festhalten. */
  abgleich(sessionId: string, name: string): VorschauPunkt | null {
    return this.schritt(sessionId, { dateien: Object.keys(this.akte(sessionId).basis), name })
  }

  /** Dateien, deren Verlauf bekannt ist. */
  dateien(sessionId: string): string[] { return Object.keys(this.akte(sessionId).basis) }

  private zeige = (p: Punkt): VorschauPunkt => ({ id: p.id, t: p.t, at: p.at, ...(p.runId ? { runId: p.runId } : {}), ...(p.bild ? { bild: true } : {}) })
  punkte(sessionId: string): VorschauPunkt[] {
    const a = this.akte(sessionId)
    if (!a.punkte.length) return []
    return [{ id: VORHER, t: 'Vorher', at: a.punkte[0]!.at, ...(existsSync(this.bildPfad(sessionId, VORHER)) ? { bild: true } : {}) }, ...a.punkte.map(this.zeige)]
  }
  private index(a: Akte, id: string): number {
    if (id === VORHER) return -1
    const i = a.punkte.findIndex((p) => p.id === id)
    if (i < 0) throw new Error('Diesen Stand gibt es nicht mehr.')
    return i
  }
  /** Dateien unter root, die in diesem Stand anders waren als jetzt: Pfad mit '/' -> abgelegter Inhalt (null = gab es nicht). */
  damals(sessionId: string, id: string, root: string): Map<string, string | null> {
    const a = this.akte(sessionId)
    const out = new Map<string, string | null>()
    for (const [abs, h] of Object.entries(this.stand(a, this.index(a, id)))) {
      const r = relative(root, abs)
      if (!r || isAbsolute(r) || r.startsWith('..')) continue
      out.set(r.split(sep).join('/'), h === null ? null : join(this.ordner(sessionId), `${h}.dat`))
    }
    return out
  }

  bildPfad(sessionId: string, id: string): string { return join(this.ordner(sessionId), `${id === VORHER || ID_RE.test(id) ? id : 'x'}.jpg`) }
  /** Bild vom Stand des letzten Punkts (Entwicklungsserver: alte Staende laufen dort nicht mehr). */
  bildAblegen(sessionId: string, id: string, jpg: Buffer): boolean {
    const a = this.akte(sessionId)
    const p = a.punkte.find((x) => x.id === id)
    if (!p && id !== VORHER) return false
    mkdirSync(this.ordner(sessionId), { recursive: true })
    writeFileSync(this.bildPfad(sessionId, id), jpg)
    this.bytes.delete(sessionId)
    if (p) { p.bild = true; this.sichere(sessionId) }
    return true
  }
  bildLesen(sessionId: string, id: string): Buffer | null { try { return readFileSync(this.bildPfad(sessionId, id)) } catch { return null } }
  letzter(sessionId: string): string | null { return this.akte(sessionId).punkte.at(-1)?.id ?? null }

  /**
   * „Ab hier weiter“: Dateien auf den Stand von id bringen. Was inzwischen von Hand oder von einem anderen Chat geaendert wurde, bleibt
   * unangetastet (Konflikt), genauso was darf() ablehnt. Der jetzige Inhalt ist vorher festgehalten.
   */
  zurueck(sessionId: string, id: string, darf: (abs: string) => boolean): Zurueckgesetzt {
    const a = this.akte(sessionId)
    const i = this.index(a, id)
    const name = i < 0 ? 'Vorher' : a.punkte[i]!.t
    const ziel = this.stand(a, i)
    const jetzt = this.stand(a, a.punkte.length - 1)
    const r = this.schreibe(sessionId, jetzt, ziel, darf)
    const rueck: Rueck = { id: randomUUID().slice(0, 12), punkt: '', vorher: Object.fromEntries(r.dateien.map((p) => [p, jetzt[p]!])), danach: Object.fromEntries(r.dateien.map((p) => [p, ziel[p]!])) }
    if (r.dateien.length) {
      const p: Punkt = { id: rueck.id, t: `Zurück zu „${name}“`.slice(0, 80), at: Date.now(), d: rueck.danach }
      a.punkte.push(p)
      rueck.punkt = p.id
      a.rueck = rueck
      this.sichere(sessionId)
    }
    return { name, dateien: r.dateien, konflikte: r.konflikte, rueck: rueck.id }
  }
  /** „Rückgängig“ nach „Ab hier weiter“. */
  zurueckWeg(sessionId: string, rueck: string, darf: (abs: string) => boolean): { dateien: string[]; konflikte: string[] } {
    const a = this.akte(sessionId)
    const r = a.rueck
    if (!r || r.id !== rueck) throw new Error('Das lässt sich nicht mehr rückgängig machen.')
    const out = this.schreibe(sessionId, r.danach, r.vorher, darf)
    if (!out.konflikte.length && a.punkte.at(-1)?.id === r.punkt) a.punkte.pop()
    else for (const p of out.dateien) { const letzter = a.punkte.at(-1); if (letzter) letzter.d[p] = r.vorher[p]! }
    delete a.rueck
    this.sichere(sessionId)
    return out
  }
  private schreibe(sessionId: string, von: Record<string, Inhalt>, nach: Record<string, Inhalt>, darf: (abs: string) => boolean): { dateien: string[]; konflikte: string[] } {
    const dateien: string[] = []
    const konflikte: string[] = []
    for (const [abs, h] of Object.entries(nach)) {
      if (von[abs] === h) continue
      const ist = this.lies(abs)
      const istH = ist === null ? null : ist ? summe(ist) : undefined
      if (istH === h) continue
      const inhalt = h === null ? null : (() => { try { const b = readFileSync(join(this.ordner(sessionId), `${h}.dat`)); return summe(b) === h ? b : undefined } catch { return undefined } })() // beschaedigt: Datei des Projekts in Ruhe lassen
      if (istH === undefined || istH !== von[abs] || inhalt === undefined || !darf(abs)) { konflikte.push(abs); continue }
      try {
        if (inhalt === null) rmSync(abs, { force: true })
        else { mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, inhalt) }
        dateien.push(abs)
      } catch { konflikte.push(abs) }
    }
    return { dateien, konflikte }
  }

  /** Abgelegte Inhalte und Bilder, die kein Punkt mehr braucht. */
  private raeume(sessionId: string, a: Akte): void {
    const noch = new Set<string>()
    for (const d of [a.basis, ...a.punkte.map((p) => p.d), a.rueck?.vorher ?? {}, a.rueck?.danach ?? {}]) for (const h of Object.values(d)) if (h) noch.add(`${h}.dat`)
    for (const p of a.punkte) noch.add(`${p.id}.jpg`)
    try { for (const f of readdirSync(this.ordner(sessionId))) if (/\.(dat|jpg|tmp)$/.test(f) && f !== `${VORHER}.jpg` && !noch.has(f)) rmSync(join(this.ordner(sessionId), f), { force: true }) } catch { /* beim naechsten Mal */ }
    this.bytes.delete(sessionId)
  }
  /** Verlauf geloeschter Chats entfernen. */
  aufraeumen(gibtEs: (sessionId: string) => boolean): void {
    try {
      for (const d of readdirSync(this.root(), { withFileTypes: true })) if (d.isDirectory() && ID_RE.test(d.name) && !gibtEs(d.name)) { rmSync(join(this.root(), d.name), { recursive: true, force: true }); this.akten.delete(d.name) }
    } catch { /* noch keiner da */ }
  }
}

const WIE = { created: 'angelegt', modified: 'geändert', deleted: 'gelöscht' } as const
/** Name eines Punkts: „zeit.ts geändert“, „stil.css angelegt“, „3 Dateien geändert“, bei Befehlen „npm create vite: 24 Dateien angelegt“. */
export function punktName(d: { path: string; kind: 'created' | 'modified' | 'deleted' }[], befehl?: string): string {
  if (d.length === 1) return `${basename(d[0]!.path.replace(/\\/g, '/'))} ${WIE[d[0]!.kind]}`
  return `${befehl ? `${befehl}: ` : ''}${d.length} Dateien ${d.every((x) => x.kind === d[0]!.kind) ? WIE[d[0]!.kind] : 'geändert'}`
}
