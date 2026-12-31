// Welle 85 Schritt 1: Speicher vorbereiten. Nur Datenform und die Stellen, an denen sonst Daten verloren gingen - ohne Wirkung auf Läufe.
// Ausschließlich erfundene Einträge in Wegwerf-Ordnern.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore, gleicherEintrag } from '../src/core/memory/store'
import { MemoryPunktSchema, hatInternesZeichen, klasse, vomBenutzerGemerkt } from '../src/core/memory/einordnung'
import { mergeLocalInto } from '../src/main/datamerge'
import type { Arbeitsstand, MemoryPoint } from '../src/core/types'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'forge-w85-speicher-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const stand = (text: string, dateien = ['src/suche.tsx']): Arbeitsstand => ({ auto: true, dateien, ergebnisse: [{ am: Date.UTC(2026, 11, 28), text, n: dateien.length }] })
const index = (d: string): { version: number; points: (MemoryPoint & Record<string, unknown>)[] } => JSON.parse(readFileSync(join(d, 'index.json'), 'utf8'))
const alt = (id: string, title: string, mehr: Partial<MemoryPoint> = {}): MemoryPoint => ({ id, title, body: `Text zu ${title}`, tags: [], links: [], project: null, createdAt: 1000, updatedAt: 2000, uses: 3, ...mehr })

describe('Welle 85: alte Daten bleiben, wie sie sind', () => {
  it('eine index.json von heute lädt und speichert ohne Verlust (auch unbekannte Felder), nichts bekommt eine Art angedichtet', () => {
    const m = join(dir, 'memory')
    mkdirSync(m)
    const punkte = [alt('aaaa0001', 'Liste sortieren', { tags: ['regel'] }), alt('aaaa0002', 'Fehler im Build', { tags: ['compiler', 'fehler:abc'], project: '/p/eins', sessionId: 's1' }), { ...alt('aaaa0003', 'Notiz vom Handy'), spaeter: 'unbekanntes Feld' }]
    writeFileSync(join(m, 'index.json'), JSON.stringify({ version: 1, points: punkte }))
    const s = new MemoryStore(() => m)
    expect(s.list().map((p) => p.id).sort()).toEqual(['aaaa0001', 'aaaa0002', 'aaaa0003'])
    s.remember({ title: 'Neu dazu', body: 'x', project: '/p/eins' }) // löst ein Speichern aus
    const nachher = index(m).points
    for (const p of punkte) expect(nachher.find((x) => x.id === p.id)).toEqual(p)
    expect(nachher.filter((p) => 'art' in p || 'stand' in p)).toEqual([])
  })

  it('Einordnung nur aus gespeicherten Feldern: Benutzer nur ohne Projekt und ohne Chat', () => {
    expect(klasse(alt('a', 'x', { tags: ['regel'] }))).toBe('benutzer')
    expect(klasse(alt('a', 'x', { tags: ['regel'], project: '/p' }))).toBe('notiz')
    expect(klasse(alt('a', 'x', { tags: ['regel'], sessionId: 's' }))).toBe('notiz')
    expect(klasse(alt('a', 'x', { tags: ['regel', 'importiert', 'datei:a.md'] }))).toBe('datei')
    for (const t of ['compiler', 'fehler:abc', 'fingerprint:1', 'gelernt', 'lauf', 'reflexion', 'eigentest']) expect(klasse(alt('a', 'x', { tags: [t] }))).toBe('fehler')
    expect(klasse(alt('a', 'x'))).toBe('notiz')
    expect(klasse(alt('a', 'x', { art: 'benutzer', project: '/p' }))).toBe('benutzer')
    expect(klasse(alt('a', 'x', { art: 'stand', stand: stand('fertig') }))).toBe('stand')
  })
})

describe('Welle 85: derselbe Eintrag = Titel + Projekt + Art (+ Chat beim Arbeitsstand)', () => {
  it('gleicherEintrag', () => {
    const a = { title: 'Suche bauen', project: '/p/eins' }
    expect(gleicherEintrag(a, { title: ' suche BAUEN ', project: '/p/eins/' })).toBe(true)
    expect(gleicherEintrag(a, { title: 'Suche bauen', project: '/p/zwei' })).toBe(false)
    expect(gleicherEintrag(a, { title: 'Suche bauen', project: null })).toBe(false)
    expect(gleicherEintrag(a, { ...a, art: 'benutzer' })).toBe(false)
    expect(gleicherEintrag({ ...a, art: 'stand', sessionId: 's1' }, { ...a, art: 'stand', sessionId: 's2' })).toBe(false)
    expect(gleicherEintrag({ ...a, art: 'stand', sessionId: 's1' }, { ...a, art: 'stand', sessionId: 's1' })).toBe(true)
  })

  it('beim Schreiben: gleicher Titel in zwei Projekten bleibt zwei Einträge, im selben Projekt einer', () => {
    const s = new MemoryStore(() => join(dir, 'memory'))
    const a = s.remember({ title: 'Vor dem Bauen npm ci', body: 'eins', project: '/p/eins' })
    const b = s.remember({ title: 'Vor dem Bauen npm ci', body: 'zwei', project: '/p/zwei' })
    const c = s.remember({ title: 'vor dem bauen NPM ci', body: 'eins neu', project: '/p/eins' })
    expect(b.id).not.toBe(a.id)
    expect(c.id).toBe(a.id)
    expect(s.list()).toHaveLength(2)
    const x = s.schreibeStand({ title: 'Suche bauen', project: '/p/eins', sessionId: 's1', stand: stand('Suche geht') })!
    const y = s.schreibeStand({ title: 'Suche bauen', project: '/p/zwei', sessionId: 's2', stand: stand('Suche geht auch hier') })!
    expect(x.id).not.toBe(y.id)
    expect(s.list().filter((p) => p.art === 'stand')).toHaveLength(2)
    // ein Arbeitsstand wird nie mit anderen Einträgen verknüpft (ein gemeinsames Titelwort ist kein Zusammenhang)
    s.remember({ title: 'Suche nach Zutaten', body: 'x', project: '/p/eins' })
    expect(s.get(x.id)!.links).toEqual([])
    expect(s.list().every((p) => !p.links.includes(x.id))).toBe(true)
  })

  it('im nur lesbaren Ordner: zwei gleichnamige Arbeitsstände aus zwei Projekten erscheinen beide', () => {
    const ro = join(dir, 'ro')
    mkdirSync(ro)
    writeFileSync(join(ro, 'index.json'), JSON.stringify({ version: 1, points: [
      alt('bbbb0001', 'Suche bauen', { project: '/p/eins', art: 'stand', sessionId: 's1', stand: stand('eins') }),
      alt('bbbb0002', 'Suche bauen', { project: '/p/zwei', art: 'stand', sessionId: 's2', stand: stand('zwei') })
    ] }))
    const s = new MemoryStore(() => join(dir, 'memory'), (p) => p, () => [ro])
    s.schreibeStand({ title: 'Suche bauen', project: '/p/drei', sessionId: 's3', stand: stand('drei') })
    expect(s.list().map((p) => p.project).sort()).toEqual(['/p/drei', '/p/eins', '/p/zwei'])
  })

  it('nach dem Zusammenführen zweier Datenordner: beide bleiben, Art und Stand kommen mit', () => {
    const von = join(dir, 'von')
    const nach = join(dir, 'nach')
    mkdirSync(join(von, 'memory'), { recursive: true })
    mkdirSync(join(nach, 'memory'), { recursive: true })
    writeFileSync(join(nach, 'memory', 'index.json'), JSON.stringify({ version: 1, points: [
      alt('cccc0001', 'Suche bauen', { project: '/p/eins', art: 'stand', sessionId: 's1', stand: stand('alt') }),
      alt('cccc0003', 'Kommentare auf Deutsch', { art: 'benutzer' })
    ] }))
    writeFileSync(join(von, 'memory', 'index.json'), JSON.stringify({ version: 1, points: [
      alt('cccc0002', 'Suche bauen', { project: '/p/zwei', art: 'stand', sessionId: 's2', stand: stand('anderes Projekt') }),
      alt('cccc0001', 'Suche bauen', { project: '/p/eins', art: 'stand', sessionId: 's1', stand: stand('neuer', ['src/suche.tsx', 'src/liste.tsx']), updatedAt: 9000 })
    ] }))
    mergeLocalInto(von, nach, { platform: 'linux' })
    const p = index(join(nach, 'memory')).points
    expect(p.map((x) => x.id).sort()).toEqual(['cccc0001', 'cccc0002', 'cccc0003'])
    expect(p.find((x) => x.id === 'cccc0001')!.stand!.ergebnisse[0]!.text).toBe('neuer')
    expect(p.find((x) => x.id === 'cccc0002')).toMatchObject({ art: 'stand', project: '/p/zwei' })
    expect(p.find((x) => x.id === 'cccc0003')!.art).toBe('benutzer')
    expect(readFileSync(join(nach, 'memory', 'cccc0001.md'), 'utf8')).toContain('- dateien: src/suche.tsx, src/liste.tsx')
  })
})

describe('Welle 85: Arbeitsstand, „Rückgängig“, „Etwas merken“', () => {
  it('schreibeStand: fortschreiben behält die freie Notiz; von Hand geänderter Name bleibt', () => {
    const s = new MemoryStore(() => join(dir, 'memory'))
    const p = s.schreibeStand({ title: 'Rezept-App: Suche bauen', project: '/p/eins', sessionId: 's1', stand: stand('Suche nach Namen geht') })!
    expect(p).toMatchObject({ art: 'stand', body: '', sessionId: 's1' })
    s.update(p.id, { body: 'Meine eigene Notiz dazu' })
    s.schreibeStand({ id: p.id, title: 'Neuer Chat-Titel', project: '/p/eins', sessionId: 's1', stand: stand('Filter fertig') })
    expect(s.get(p.id)).toMatchObject({ title: 'Neuer Chat-Titel', body: 'Meine eigene Notiz dazu' })
    s.update(p.id, { title: 'Mein Name' })
    s.schreibeStand({ id: p.id, title: 'Noch ein Chat-Titel', project: '/p/eins', sessionId: 's1', stand: stand('Druck fertig') })
    expect(s.get(p.id)).toMatchObject({ title: 'Mein Name', stand: { auto: false, ergebnisse: [{ text: 'Druck fertig' }] } })
    expect(s.schreibeStand({ id: 'gibtsnicht', title: 'x', project: null, sessionId: 's', stand: stand('x') })).toBeNull()
    const md = readFileSync(join(dir, 'memory', `${p.id}.md`), 'utf8')
    expect(md).toContain('- art: stand')
    expect(md).toContain('- ergebnis: 2026-12-28 Druck fertig (1 Datei)')
    expect(md.trimEnd().endsWith('Meine eigene Notiz dazu')).toBe(true)
    // die Notiz liest sich aus der .md-Datei weiter ohne die Stand-Zeilen
    expect(new MemoryStore(() => join(dir, 'memory')).get(p.id)!.body).toBe('Meine eigene Notiz dazu')
  })

  it('„Rückgängig“ behält Art und Arbeitsstand (Schema des Kanals und Speicher)', () => {
    const s = new MemoryStore(() => join(dir, 'memory'))
    const p = s.schreibeStand({ title: 'Café-Webseite bauen', project: null, sessionId: 's1', stand: { ...stand('Startseite fertig', ['index.html']), ohneOrdner: true, ort: '/daten/workspace/2026-12-27', start: 'npm run dev', pruefung: { befehl: 'npm test', gruen: true }, offen: ['Kontaktformular'], behoben: [{ key: 'k1', meldung: 'TypeError: x is undefined', dateien: ['index.html'], am: 5 }] } })!
    const b = s.remember({ title: 'Preise immer mit Komma', body: 'x', art: 'benutzer' })
    const kopien = [structuredClone(s.get(p.id)!), structuredClone(s.get(b.id)!)]
    s.deleteMany([p.id, b.id])
    expect(s.list()).toEqual([])
    const durchDenKanal = kopien.map((k) => MemoryPunktSchema.parse(JSON.parse(JSON.stringify(k))))
    expect(durchDenKanal).toEqual(kopien)
    s.restoreMany(durchDenKanal as MemoryPoint[])
    expect(s.get(p.id)).toEqual(kopien[0])
    expect(s.get(b.id)!.art).toBe('benutzer')
  })

  it('„Etwas merken“ wird ein Eintrag des Benutzers – der Rückfall-Aufruf einer älteren App mit Zeichen von Forge nicht', () => {
    expect(vomBenutzerGemerkt({ title: 'Kommentare auf Deutsch', tags: ['regel'] }).art).toBe('benutzer')
    expect(vomBenutzerGemerkt({ title: 'Vom Handy', tags: [] as string[] }).art).toBe('benutzer')
    for (const t of ['compiler', 'fehler:abc', 'fingerprint:9', 'datei:a.md', 'importiert', 'gelernt', 'lauf', 'reflexion', 'eigentest']) {
      expect(hatInternesZeichen([t])).toBe(true)
      expect('art' in vomBenutzerGemerkt({ title: 'Gelerntes', tags: ['regel', t] })).toBe(false)
    }
  })

  it('„In jedem Chat zeigen“: update setzt und löscht die Art; ein Arbeitsstand bleibt ein Arbeitsstand', () => {
    const s = new MemoryStore(() => join(dir, 'memory'))
    const n = s.remember({ title: 'Notiz des Modells', body: 'x', project: '/p/eins' })
    expect(s.update(n.id, { art: 'benutzer' })!.art).toBe('benutzer')
    expect('art' in s.update(n.id, { art: null })!).toBe(false)
    const p = s.schreibeStand({ title: 'Arbeit', project: '/p/eins', sessionId: 's1', stand: stand('x') })!
    expect(s.update(p.id, { art: 'benutzer' })!.art).toBe('stand')
  })

  it('Lesen schreibt nichts auf die Platte und meldet nichts; sichern() schreibt einmal, still', async () => {
    const m = join(dir, 'memory')
    const s = new MemoryStore(() => m)
    const a = s.remember({ title: 'Erste Notiz', body: 'x', project: '/p/eins' })
    const b = s.remember({ title: 'Zweite Notiz', body: 'y', project: '/p/eins' })
    let gemeldet = 0
    s.onChange = () => { gemeldet++ }
    const vorher = readFileSync(join(m, 'index.json'), 'utf8')
    const zeit = statSync(join(m, 'index.json')).mtimeMs
    expect(s.read([b.id, 'unbekannt', a.id, b.id]).map((p) => p.id)).toEqual([b.id, a.id])
    s.read([a.id])
    expect(readFileSync(join(m, 'index.json'), 'utf8')).toBe(vorher)
    expect(statSync(join(m, 'index.json')).mtimeMs).toBe(zeit)
    s.sichern()
    expect(index(m).points.map((p) => [p.id, p.uses]).sort()).toEqual([[a.id, 2], [b.id, 1]].sort())
    expect(gemeldet).toBe(0)
    const stand2 = readFileSync(join(m, 'index.json'), 'utf8')
    s.sichern() // nichts mehr offen: kein zweites Schreiben
    expect(readFileSync(join(m, 'index.json'), 'utf8')).toBe(stand2)
    expect(existsSync(join(m, `${a.id}.md`))).toBe(true)
  })
})
