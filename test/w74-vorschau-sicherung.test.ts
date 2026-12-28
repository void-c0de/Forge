// Zeitleiste der Vorschau in der Datensicherung: gesichert, eingespielt (Zusammenfuehren und Ersetzen), auf einem anderen System lesbar.
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectBackupFiles, exportBackup, exportBackupRuhig, importBackup } from '../src/main/data-backup'
import { VorschauVerlauf, VORHER } from '../src/main/preview-verlauf'

const neu = (): string => mkdtempSync(join(tmpdir(), 'forge-sicher-'))
const chat = (d: string, id: string): void => { mkdirSync(join(d, 'sessions'), { recursive: true }); writeFileSync(join(d, 'sessions', `${id}.json`), JSON.stringify({ id, title: 'Erfunden', cwd: '/tmp/x', messages: [], createdAt: 1, updatedAt: 1 })) }
const verlauf = (d: string): VorschauVerlauf => new VorschauVerlauf(() => join(d, 'vorschau'))

describe('Zeitleiste sichern', () => {
  it('kommt mit und läuft nach dem Einspielen weiter; eigene Zeitleisten bleiben beim Zusammenführen; Kopien vor Befehlen bleiben draußen', () => {
    const [p, a, b, c] = [neu(), neu(), neu(), neu()]
    const datei = join(p, 'index.html')
    writeFileSync(datei, 'eins')
    chat(a, 'c1'); chat(a, 'c2')
    const v = verlauf(a)
    v.schritt('c1', { dateien: [datei], name: 'index.html angelegt', vorher: () => null })
    const jetzt = v.punkte('c1').at(-1)!.id
    v.bildAblegen('c1', jetzt, Buffer.from('jpg'))
    v.schritt('c2', { dateien: [datei], name: 'aus der Sicherung', vorher: () => null })
    mkdirSync(join(a, 'vorschau-vorher', 'c1'), { recursive: true }); writeFileSync(join(a, 'vorschau-vorher', 'c1', '1'), 'Kopie')
    const rel = collectBackupFiles(a).map((f) => f.rel)
    expect(rel).toContain('vorschau/c1/verlauf.json')
    expect(rel.filter((x) => /\.(dat|jpg)$/.test(x)).length).toBe(3)
    expect(rel.some((x) => x.includes('vorschau-vorher'))).toBe(false)
    const zip = join(a, 's.zip')
    exportBackup({ dataDir: a, out: zip, app: { version: '1', build: 1, commit: 'x' }, platform: 'win32', host: 'h' })

    // Zusammenfuehren: c2 gibt es hier schon mit eigener Zeitleiste
    chat(b, 'c2')
    verlauf(b).schritt('c2', { dateien: [datei], name: 'von hier', vorher: () => null })
    importBackup({ file: zip, dataDir: b, mode: 'merge' } as never)
    expect(verlauf(b).punkte('c2').map((x) => x.t)).toEqual(['Vorher', 'von hier'])
    expect(verlauf(b).punkte('c1').map((x) => [x.t, !!x.bild])).toEqual([['Vorher', false], ['index.html angelegt', true]])
    // zurueck geht auch dort
    writeFileSync(datei, 'eins')
    expect(verlauf(b).zurueck('c1', VORHER, () => true).konflikte).toEqual([])
    expect(existsSync(datei)).toBe(false)

    // Ersetzen: genau wie in der Sicherung
    chat(c, 'alt'); verlauf(c).schritt('alt', { dateien: [datei], name: 'x', vorher: () => Buffer.from('y') })
    importBackup({ file: zip, dataDir: c, mode: 'replace' } as never)
    expect(existsSync(join(c, 'vorschau', 'alt'))).toBe(false)
    expect(verlauf(c).punkte('c2').map((x) => x.t)).toEqual(['Vorher', 'aus der Sicherung'])
  })
  it('sichert in kleinen Stücken dasselbe, ohne den Hauptprozess festzuhalten', async () => {
    const a = neu()
    chat(a, 'c1')
    mkdirSync(join(a, 'vorschau', 'c1'), { recursive: true })
    for (let i = 0; i < 60; i++) writeFileSync(join(a, 'vorschau', 'c1', `${i}.dat`), Buffer.from(Array.from({ length: 200_000 }, (_, k) => (k * (i + 3)) % 251)))
    const o = { dataDir: a, app: { version: '1', build: 1, commit: 'x' }, platform: 'linux', host: 'h', now: new Date(1_700_000_000_000) }
    const eins = exportBackup({ ...o, out: join(a, 'eins.zip') })
    let laengste = 0; let z = performance.now(); const u = setInterval(() => { laengste = Math.max(laengste, performance.now() - z); z = performance.now() }, 1)
    const zwei = await exportBackupRuhig({ ...o, out: join(a, 'zwei.zip') })
    clearInterval(u)
    expect(zwei.message).toBe(eins.message)
    expect(readFileSync(join(a, 'zwei.zip')).equals(readFileSync(join(a, 'eins.zip')))).toBe(true)
    expect(laengste).toBeLessThan(120)
  })
  it('auf dem anderen System heißen die Pfade anders (Dual-Boot)', () => {
    const [p, a] = [neu(), neu()]
    writeFileSync(join(p, 'a.css'), 'neu')
    verlauf(a).schritt('c1', { dateien: [join(p, 'a.css')], name: 'x', vorher: () => Buffer.from('alt') })
    const akte = join(a, 'vorschau', 'c1', 'verlauf.json')
    writeFileSync(akte, readFileSync(akte, 'utf8').replaceAll(JSON.stringify(join(p, 'a.css')), JSON.stringify('D:\\seite\\a.css')))
    const v = new VorschauVerlauf(() => join(a, 'vorschau'), (x) => x.replace(/^D:\\seite\\/, `${p}/`))
    const d = v.damals('c1', VORHER, p)
    expect([...d.keys()]).toEqual(['a.css'])
    expect(readFileSync(d.get('a.css')!, 'utf8')).toBe('alt')
  })
})
