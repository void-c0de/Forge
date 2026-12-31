// Gedaechtnis (Phase 3): ein Wissenspunkt = <dir>/<id>.md + Eintrag in <dir>/index.json.
// Reines Node (fs), kein Electron - testbar. Verweise entstehen automatisch ueber Wortueberschneidung der Titel/Tags.
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../fs-atomic'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { Arbeitsstand, MemoryApi, MemoryIndex, MemoryPoint } from '../types'

const STOP = new Set(['der', 'die', 'das', 'und', 'oder', 'ein', 'eine', 'ist', 'nicht', 'mit', 'von', 'für', 'fuer', 'auf', 'in', 'im', 'zu', 'bei', 'den', 'dem', 'des', 'es', 'the', 'a', 'an', 'of', 'to', 'is', 'for', 'and', 'or', 'kein', 'keine', 'hat', 'wird', 'werden', 'wenn', 'dann', 'auch', 'nur', 'als', 'wie', 'muss', 'sollte', 'kann'])

/** Woerter fuer die Verlinkung: klein, ohne Satzzeichen, ohne Stoppwoerter, min. 3 Zeichen. */
export function words(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}_:+#.-]+/u)) {
    const t = w.replace(/^[.:-]+|[.:-]+$/g, '')
    if (t.length >= 3 && !STOP.has(t)) out.add(t)
  }
  return out
}

/** Welle 85: Arbeitsstand als Kopfzeilen der .md-Datei (eine Zeile je Angabe), damit die Datei allein vollständig ist. */
function standKopf(p: MemoryPoint): string[] {
  const st = p.stand
  const eine = (t: string): string => t.replace(/\s+/g, ' ').trim()
  if (!st) return p.art ? [`- art: ${p.art}`] : []
  return [
    '- art: stand',
    ...(st.ort ? [`- ort: ${st.ort}`] : []),
    ...st.ergebnisse.map((e) => `- ergebnis: ${new Date(e.am).toISOString().slice(0, 10)} ${eine(e.text)} (${e.n} ${e.n === 1 ? 'Datei' : 'Dateien'})`),
    ...(st.ende ? [`- ende: ${eine(st.ende)}`] : []),
    ...(st.dateien.length ? [`- dateien: ${st.dateien.join(', ')}`] : []),
    ...(st.start ? [`- start: ${eine(st.start)}`] : []),
    ...(st.pruefung ? [`- pruefung: ${eine(st.pruefung.befehl)} (${st.pruefung.gruen ? 'grün' : 'rot'})`] : []),
    ...(st.offen?.length ? [`- offen: ${st.offen.map(eine).join('; ')}`] : []),
    ...(st.behoben ?? []).map((b) => `- behoben: ${eine(b.meldung)} -> ${b.dateien.join(', ')}`)
  ]
}

export function renderMarkdown(p: MemoryPoint): string {
  const head = [
    `# ${p.title}`,
    '',
    `- id: ${p.id}`,
    `- tags: ${p.tags.join(', ')}`,
    `- projekt: ${p.project ?? '-'}`,
    `- verweise: ${p.links.join(', ')}`,
    ...standKopf(p),
    `- angelegt: ${new Date(p.createdAt).toISOString()}`,
    `- geaendert: ${new Date(p.updatedAt).toISOString()}`,
    ''
  ]
  return head.join('\n') + '\n' + p.body.trim() + '\n'
}

const tagsRein = (l: readonly string[]): string[] => [...new Set(l.map((t) => String(t).toLowerCase().trim()).filter(Boolean))]

function normProject(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

type Kern = Pick<MemoryPoint, 'title' | 'project' | 'art' | 'sessionId'>
/**
 * Welle 85: Sind das derselbe Eintrag? Gleicher Titel UND gleiches Projekt UND gleiche Art; bei einem Arbeitsstand zusätzlich derselbe
 * Chat. Vorher zählte nur der Titel - dann hätten zwei gleichnamige Arbeiten in zwei Projekten einander überschrieben.
 */
export function gleicherEintrag(a: Kern, b: Kern): boolean {
  if (a.title.trim().toLowerCase() !== b.title.trim().toLowerCase()) return false
  if ((a.project ? normProject(a.project) : '') !== (b.project ? normProject(b.project) : '')) return false
  if ((a.art ?? '') !== (b.art ?? '')) return false
  return a.art !== 'stand' || (a.sessionId ?? '') === (b.sessionId ?? '')
}

/** Liest index.json eines Gedaechtnis-Ordners nur lesend (fehlend/kaputt = leer). Bodies aus den .md-Dateien. */
export function readMemoryIndex(dir: string): MemoryPoint[] {
  const p = join(dir, 'index.json')
  if (!existsSync(p)) return []
  try {
    const j = JSON.parse(readFileSync(p, 'utf8')) as MemoryIndex
    if (!j || !Array.isArray(j.points)) return []
    return j.points
      .filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string')
      .map((x) => ({ ...x, tags: x.tags ?? [], links: x.links ?? [], uses: x.uses ?? 0, project: x.project ?? null, body: x.body || (readMdBody(dir, x.id) ?? '') }))
  } catch {
    return []
  }
}

/** Body aus <dir>/<id>.md (Kopf bis "- geaendert:" ueberspringen); CRLF (von Hand unter Windows bearbeitet) wird zu LF. */
export function readMdBody(dir: string, id: string): string | null {
  const f = join(dir, `${id}.md`)
  if (!existsSync(f)) return null
  const md = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
  const i = md.indexOf('\n\n', md.indexOf('- geaendert:'))
  return i >= 0 ? md.slice(i + 2).trim() : md
}

export class MemoryStore implements MemoryApi {
  private points: MemoryPoint[] | null = null
  /** Punkte aus nur lesbaren Ordnern (gemeinsamer Datenordner auf gesperrter NTFS-Partition) - nie gespeichert. */
  private overlay: MemoryPoint[] | null = null
  /** Welle 85: „benutzt“ wurde gezählt, steht aber noch nicht auf der Platte (sichern()). */
  private gezaehlt = false
  onChange?: (points: MemoryPoint[]) => void

  /**
   * mapProject: Projektpfad auf dieses System abbilden (Dual-Boot, gemeinsamer Datenordner); ohne = unveraendert.
   * readOnlyDirs: weitere Gedaechtnis-Ordner, die nur gelesen werden (z. B. Windows-Daten, solange die Partition
   * schreibgeschuetzt ist). Ihre Punkte erscheinen in der Liste und im Modell-Kontext; Aenderungen landen im eigenen Ordner.
   */
  constructor(
    private dir: () => string,
    private mapProject?: (p: string) => string,
    private readOnlyDirs?: () => string[]
  ) {}

  /** Eigene Punkte + nur lesbare Punkte, die es hier (gleiche id oder gleicher Titel) nicht gibt. */
  private all(): MemoryPoint[] {
    const own = this.load()
    if (!this.readOnlyDirs) return own
    if (!this.overlay) {
      this.overlay = []
      let dirs: string[] = []
      try {
        dirs = this.readOnlyDirs()
      } catch {
        dirs = []
      }
      for (const d of dirs) {
        for (const pt of readMemoryIndex(d)) {
          if (pt.project && this.mapProject) pt.project = this.mapProject(pt.project)
          if (this.overlay.some((o) => o.id === pt.id || gleicherEintrag(o, pt))) continue
          this.overlay.push({ ...pt, readOnly: true })
        }
      }
    }
    if (!this.overlay.length) return own
    const extra = this.overlay.filter((o) => !own.some((p) => p.id === o.id || gleicherEintrag(p, o)))
    return extra.length ? [...own, ...extra] : own
  }

  private indexPath(): string {
    return join(this.dir(), 'index.json')
  }

  private ensureDir(): string {
    const d = this.dir()
    mkdirSync(d, { recursive: true })
    return d
  }

  load(): MemoryPoint[] {
    if (this.points) return this.points
    const p = this.indexPath()
    this.points = []
    if (existsSync(p)) {
      try {
        const j = JSON.parse(readFileSync(p, 'utf8')) as MemoryIndex
        if (j && Array.isArray(j.points)) this.points = j.points.filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string')
      } catch {
        this.points = []
      }
    }
    // Body aus den .md-Dateien lesen, falls im Index gekuerzt/fehlend
    for (const pt of this.points) {
      pt.tags ??= []
      pt.links ??= []
      pt.uses ??= 0
      if (pt.project && this.mapProject) pt.project = this.mapProject(pt.project)
      if (!pt.body) pt.body = this.readBody(pt.id) ?? ''
    }
    return this.points
  }

  private readBody(id: string): string | null {
    return readMdBody(this.dir(), id)
  }

  /** still = nur Zähler geändert: schreiben, aber nichts an Fenster und App melden. */
  private save(still = false): void {
    const d = this.ensureDir()
    const list = this.load()
    writeFileAtomicSync(join(d, 'index.json'), JSON.stringify({ version: 1, points: list } satisfies MemoryIndex, null, 2))
    this.gezaehlt = false
    if (!still) this.onChange?.(this.all())
  }

  /**
   * Welle 85: Einträge ganz lesen (das Modell holt sie über search_docs). Schreibt nichts auf die Platte: „benutzt“ zählt nur im
   * Arbeitsspeicher, sichern() schreibt es einmal am Laufende. Reihenfolge wie angefragt, Unbekanntes fehlt.
   */
  read(ids: readonly string[]): MemoryPoint[] {
    const alle = this.all()
    const out: MemoryPoint[] = []
    for (const id of ids) {
      const p = alle.find((x) => x.id === id)
      if (!p || out.includes(p)) continue
      p.uses = (p.uses ?? 0) + 1
      if (!p.readOnly) this.gezaehlt = true
      out.push(p)
    }
    return out
  }

  /** Welle 85: gezählte Lesevorgänge sichern - ohne Meldung an Fenster und App (reine Zähler-Änderung). */
  sichern(): void {
    if (!this.gezaehlt) return
    try {
      this.save(true)
    } catch {
      /* Zaehler ist nicht kritisch */
    }
  }

  private writeMd(p: MemoryPoint): void {
    writeFileSync(join(this.ensureDir(), `${p.id}.md`), renderMarkdown(p), 'utf8')
  }

  list(): MemoryPoint[] {
    return [...this.all()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  get(id: string): MemoryPoint | undefined {
    return this.all().find((p) => p.id === id)
  }

  /** Verwandte Punkte: Wortueberschneidung in Titel/Tags (max. 3), symmetrisch verlinkt. */
  private autoLink(p: MemoryPoint): void {
    if (p.art === 'stand') return // Welle 85: ein Arbeitsstand verweist auf nichts (ein gemeinsames Titelwort ist kein Zusammenhang)
    const mine = words(p.title + ' ' + p.tags.join(' '))
    const cands = this.load()
      .filter((o) => o.id !== p.id && o.art !== 'stand')
      .map((o) => {
        const theirs = words(o.title + ' ' + o.tags.join(' '))
        let n = 0
        for (const w of mine) if (theirs.has(w)) n++
        return { o, n }
      })
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 3)
    for (const { o } of cands) {
      if (!p.links.includes(o.id)) p.links.push(o.id)
      if (!o.links.includes(p.id)) {
        o.links.push(p.id)
        this.writeMd(o)
      }
    }
  }

  remember(input: { title: string; body: string; tags?: string[]; project?: string | null; art?: 'benutzer' }): MemoryPoint {
    const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 120)
    const body = input.body.trim().slice(0, 2000)
    if (!title) throw new Error('remember: title fehlt')
    const tags = tagsRein(input.tags ?? []).slice(0, 8)
    const now = Date.now()
    const list = this.load()
    // Welle 85: derselbe Eintrag = gleicher Titel im selben Projekt und von derselben Art (gleicherEintrag), nicht mehr der Titel allein
    // Ohne Angabe eines Projekts (project fehlt) ist der vorhandene Eintrag mit diesem Titel gemeint, wo immer er liegt.
    const neu: Kern = { title, project: input.project ?? null, ...(input.art ? { art: input.art } : {}) }
    const selber = (x: MemoryPoint): boolean => gleicherEintrag(input.project === undefined ? { ...x, project: null } : x, neu)
    let p = list.find(selber)
    // Gleicher Eintrag nur im nur lesbaren Ordner: eigene Kopie mit derselben id anlegen - spaeter beim Nachtragen ist das
    // ein Update desselben Punkts statt einer Dublette.
    const ro = !p ? this.all().find((x) => x.readOnly && selber(x)) : undefined
    if (ro) {
      const { readOnly: _ro, ...copy } = ro
      p = { ...copy, tags: [...ro.tags], links: [...ro.links] }
      list.push(p)
    }
    if (p) {
      p.body = body || p.body
      p.tags = [...new Set([...p.tags, ...tags])]
      p.updatedAt = now
      if (input.project !== undefined) p.project = input.project
    } else {
      p = { id: randomBytes(4).toString('hex'), title, body, tags, links: [], project: input.project ?? null, createdAt: now, updatedAt: now, uses: 0, ...(input.art ? { art: input.art } : {}) }
      list.push(p)
    }
    this.autoLink(p)
    this.writeMd(p)
    this.save()
    return p
  }

  /**
   * Welle 85: Arbeitsstand anlegen (ohne id) oder fortschreiben (mit id). Der Name folgt `title` nur, solange stand.auto gilt; die freie
   * Notiz (body) fasst Forge nie an. null = den Eintrag mit dieser id gibt es nicht (mehr) oder er ist kein Arbeitsstand.
   */
  schreibeStand(input: { id?: string; title: string; project: string | null; sessionId: string; stand: Arbeitsstand; am?: number }): MemoryPoint | null {
    const list = this.load()
    const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 120)
    const now = input.am ?? Date.now()
    let p: MemoryPoint | undefined
    if (input.id) {
      p = list.find((x) => x.id === input.id)
      if (!p || p.art !== 'stand') return null
      if (p.stand?.auto !== false && title) p.title = title
      p.stand = { ...input.stand, auto: p.stand?.auto !== false }
      p.updatedAt = now
    } else {
      if (!title) return null
      p = { id: randomBytes(4).toString('hex'), title, body: '', tags: [], links: [], project: input.project, createdAt: now, updatedAt: now, uses: 0, sessionId: input.sessionId, art: 'stand', stand: input.stand }
      list.push(p)
    }
    this.writeMd(p)
    this.save()
    return p
  }

  /** Welle 74: einen Eintrag an Ort und Stelle aendern (Satz, Text, Geltung, Stichwoerter). null = es gibt ihn nicht (mehr). */
  update(id: string, patch: { title?: string; body?: string; project?: string | null; tags?: string[]; art?: 'benutzer' | null }): MemoryPoint | null {
    const p = this.load().find((x) => x.id === id)
    if (!p) return null
    const title = patch.title?.replace(/\s+/g, ' ').trim().slice(0, 120)
    // Welle 85: von Hand umbenannter Arbeitsstand folgt dem Chat-Titel nicht mehr
    if (title && title !== p.title && p.stand) p.stand = { ...p.stand, auto: false }
    if (title) p.title = title
    // Welle 85: „In jedem Chat zeigen“ an/aus - ein Arbeitsstand bleibt, was er ist
    if (patch.art !== undefined && p.art !== 'stand') {
      if (patch.art) p.art = patch.art
      else delete p.art
    }
    if (patch.body !== undefined) p.body = patch.body.trim().slice(0, 2000) || (p.art === 'stand' ? '' : p.title)
    if (patch.project !== undefined) p.project = patch.project
    if (patch.tags) p.tags = tagsRein(patch.tags)
    p.updatedAt = Date.now()
    this.autoLink(p)
    this.writeMd(p)
    this.save()
    return p
  }

  /** Welle 74: gerade vergessenen Eintrag unveraendert zurueckholen („Rückgängig“). Gibt es ihn noch, passiert nichts. */
  restore(point: MemoryPoint): MemoryPoint {
    const list = this.load()
    const da = list.find((x) => x.id === point.id)
    if (da) return da
    const { readOnly: _ro, ...rest } = point
    const p: MemoryPoint = { ...rest, tags: [...point.tags], links: point.links.filter((l) => list.some((x) => x.id === l)) }
    list.push(p)
    this.writeMd(p)
    this.save()
    return p
  }

  delete(id: string): void {
    const list = this.load()
    const i = list.findIndex((p) => p.id === id)
    if (i < 0 && this.all().some((p) => p.id === id && p.readOnly)) {
      throw new Error('Dieser Wissenspunkt liegt im gemeinsamen Datenordner auf der Windows-Partition, die gerade nur lesbar ist. Löschen geht erst, wenn die Partition wieder schreibbar ist (Windows: Schnellstart aus, ganz herunterfahren).')
    }
    if (i < 0) return
    list.splice(i, 1)
    for (const o of list) {
      if (o.links.includes(id)) {
        o.links = o.links.filter((l) => l !== id)
        this.writeMd(o)
      }
    }
    try {
      unlinkSync(join(this.dir(), `${id}.md`))
    } catch {
      /* schon weg */
    }
    this.save()
  }

  /** Welle 74: mehrere Eintraege auf einmal vergessen (eine gelernte Datei) - nur ein Mal schreiben und melden. */
  deleteMany(ids: readonly string[]): void {
    const weg = new Set(ids)
    const list = this.load()
    const bleibt = list.filter((p) => !weg.has(p.id))
    if (bleibt.length === list.length) return
    list.splice(0, list.length, ...bleibt)
    for (const o of list) {
      if (!o.links.some((l) => weg.has(l))) continue
      o.links = o.links.filter((l) => !weg.has(l))
      this.writeMd(o)
    }
    for (const id of weg) {
      try { unlinkSync(join(this.dir(), `${id}.md`)) } catch { /* schon weg */ }
    }
    this.save()
  }

  /** Welle 74: mehrere Eintraege unveraendert zurueckholen, wie restore(). */
  restoreMany(points: readonly MemoryPoint[]): MemoryPoint[] {
    const list = this.load()
    const da = new Set(list.map((p) => p.id))
    const neu = points.filter((p) => !da.has(p.id)).map(({ readOnly: _ro, ...p }): MemoryPoint => ({ ...p, tags: [...p.tags], links: [...p.links] }))
    const alle = new Set([...da, ...neu.map((p) => p.id)])
    for (const p of neu) {
      p.links = p.links.filter((l) => alle.has(l))
      list.push(p)
      this.writeMd(p)
    }
    if (neu.length) this.save()
    return list.filter((p) => points.some((x) => x.id === p.id))
  }

  /** Welle 74: Chat merken, in dem ein Eintrag entstand (nur beim ersten Mal; am Inhalt und am Zeitpunkt aendert sich nichts). */
  noteOrigin(id: string, sessionId: string): MemoryPoint | null {
    const p = this.load().find((x) => x.id === id)
    if (!p || p.sessionId || !sessionId) return null
    p.sessionId = sessionId
    this.save()
    return p
  }

  /** Verwaiste .md-Dateien (ohne Indexeintrag) aufnehmen - falls jemand von Hand Punkte anlegt. */
  importLoose(): number {
    const d = this.dir()
    if (!existsSync(d)) return 0
    const list = this.load()
    let n = 0
    for (const f of readdirSync(d)) {
      const m = /^([0-9a-f]{8})\.md$/.exec(f)
      if (!m || list.some((p) => p.id === m[1])) continue
      const md = readFileSync(join(d, f), 'utf8').replace(/\r\n/g, '\n')
      const title = /^#\s+(.+)$/m.exec(md)?.[1]?.trim()
      if (!title) continue
      const tags = (/^- tags:\s*(.*)$/m.exec(md)?.[1] ?? '').split(',').map((t) => t.trim()).filter(Boolean)
      const now = Date.now()
      list.push({ id: m[1], title, body: this.readBody(m[1]) ?? '', tags, links: [], project: null, createdAt: now, updatedAt: now, uses: 0 })
      n++
    }
    if (n) this.save()
    return n
  }
}
