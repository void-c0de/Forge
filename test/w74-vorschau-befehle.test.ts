// Zeitleiste der Vorschau: ein Befehl (npm create, sed, Build) sagt nicht, was er aendert - Forge sieht davor und danach nach.
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { befehlsName, BefehlsStand } from '../src/main/preview-befehle'
import { punktName, VorschauVerlauf, VORHER } from '../src/main/preview-verlauf'

const neu = (): string => mkdtempSync(join(tmpdir(), 'forge-befehle-'))
const lege = (dir: string, d: Record<string, string>): void => { for (const [n, t] of Object.entries(d)) { mkdirSync(dirname(join(dir, n)), { recursive: true }); writeFileSync(join(dir, n), t) } }
const zahlKopien = (d: string): number => (existsSync(d) ? readdirSync(d).length : 0)

describe('Befehle bekommen einen Punkt', () => {
  it('geändert, angelegt und gelöscht samt Inhalt von vorher; node_modules, versteckte Ordner und Geheimnisse bleiben draußen', async () => {
    const [p, tmp, daten] = [neu(), neu(), neu()]
    lege(p, { 'index.html': '<h1>alt</h1>', 'dist/app-a1.js': 'alt', 'daten.txt': 'eins', '.env': 'GEHEIM=1', 'node_modules/x/index.js': '1', '.git/HEAD': 'x', 'schluessel.pem': 'k' })
    const b = new BefehlsStand(() => join(tmp, 'v'))
    const v = new VorschauVerlauf(() => daten)
    await b.vorher('c1', [p])
    expect(zahlKopien(join(tmp, 'v', 'c1'))).toBe(3)
    for (const f of readdirSync(join(tmp, 'v', 'c1'))) expect(readFileSync(join(tmp, 'v', 'c1', f), 'utf8')).not.toMatch(/GEHEIM|^k$/)
    // der Befehl
    lege(p, { 'index.html': '<h1>neu und länger</h1>', 'dist/app-b2.js': 'neu', '.env': 'GEHEIM=22', 'node_modules/y/index.js': '2', '.git/HEAD': 'yy' })
    rmSync(join(p, 'dist/app-a1.js'))
    const l = await b.nachher('c1', [p])
    expect(l.map((g) => [g.path.slice(p.length + 1).replace(/\\/g, '/'), g.kind]).sort()).toEqual([['dist/app-a1.js', 'deleted'], ['dist/app-b2.js', 'created'], ['index.html', 'modified']])
    const davor = new Map(l.map((g) => [g.path, g.vorher]))
    const punkt = v.schritt('c1', { dateien: l.map((g) => g.path), name: (da) => punktName(l.filter((g) => da.includes(g.path)), befehlsName('cd web && npm run build')), vorher: (abs) => davor.get(abs)?.() })
    expect(punkt?.t).toBe('npm run build: 3 Dateien geändert')
    // „Ab hier weiter“ auf „Vorher“ stellt alles wieder her
    expect(v.zurueck('c1', VORHER, () => true).konflikte).toEqual([])
    expect(readFileSync(join(p, 'index.html'), 'utf8')).toBe('<h1>alt</h1>')
    expect(readFileSync(join(p, 'dist/app-a1.js'), 'utf8')).toBe('alt')
    expect(existsSync(join(p, 'dist/app-b2.js'))).toBe(false)
    expect(await b.nachher('leer', [p])).toEqual([])
  })
  it('nichts geändert (nur angefasst): kein Punkt; Kopien werden nur für Geändertes erneuert und nicht mehr', async () => {
    const [p, tmp, daten] = [neu(), neu(), neu()]
    lege(p, { 'index.html': 'a', 'b.css': 'b', 'c.css': 'c' })
    const b = new BefehlsStand(() => tmp)
    const v = new VorschauVerlauf(() => daten)
    await b.vorher('c', [p])
    const erst = readdirSync(join(tmp, 'c')).sort()
    writeFileSync(join(p, 'neu.tmp'), 'b'); renameSync(join(p, 'neu.tmp'), join(p, 'b.css')) // gleicher Inhalt, neue Zeiten
    const l = await b.nachher('c', [p])
    expect(l.map((g) => g.kind)).toEqual(['modified'])
    const davor = new Map(l.map((g) => [g.path, g.vorher]))
    expect(v.schritt('c', { dateien: l.map((g) => g.path), name: 'x', vorher: (abs) => davor.get(abs)?.() })).toBeNull()
    await b.vorher('c', [p])
    const dann = readdirSync(join(tmp, 'c')).sort()
    expect(dann).toHaveLength(3)
    expect(dann.filter((x) => erst.includes(x))).toHaveLength(2)
  })
  it('kein Webprojekt: keine Kopien; ein leerer Ordner, in dem eins entsteht, bekommt trotzdem seinen Punkt; höchstens zwei Chats liegen da', async () => {
    const [p, tmp] = [neu(), neu()]
    const b = new BefehlsStand(() => tmp)
    lege(p, { 'main.c': 'int main;' })
    await b.vorher('a', [p])
    expect(zahlKopien(join(tmp, 'a'))).toBe(0)
    lege(p, { 'web/index.html': '1', 'web/src/main.tsx': '2', 'web/package.json': '{}' })
    const l = await b.nachher('a', [p])
    expect(l.map((g) => g.kind)).toEqual(['created', 'created', 'created'])
    expect(l.every((g) => g.vorher() === null)).toBe(true)
    for (const c of ['a', 'b', 'd']) await b.vorher(c, [p])
    expect(readdirSync(tmp).sort()).toEqual(['b', 'd'])
    b.leeren()
    expect(existsSync(tmp)).toBe(false)
  })
  it('viele große Builds: die ältesten Punkte gehen in „Vorher“ auf, der Platz bleibt begrenzt, der Stand stimmt', () => {
    const [p, daten] = [neu(), neu()]
    const v = new VorschauVerlauf(() => daten, (x) => x, 50_000)
    const f = join(p, 'dist.js')
    for (let i = 0; i < 20; i++) { writeFileSync(f, String(i).padEnd(10_000, String(i % 10))); v.schritt('c', { dateien: [f], name: `Build ${i}`, vorher: () => null }) }
    const groesse = readdirSync(join(daten, 'c')).filter((x) => x.endsWith('.dat')).length * 10_000
    expect(groesse).toBeLessThanOrEqual(50_000)
    const l = v.punkte('c')
    expect(l.at(-1)!.t).toBe('Build 19')
    expect(l.length).toBeGreaterThan(3)
    const davor = l.at(-2)!
    expect(v.zurueck('c', davor.id, () => true).konflikte).toEqual([])
    expect(readFileSync(f, 'utf8').startsWith(davor.t.slice(6))).toBe(true)
  })
  it('kurze Namen für Befehle', () => {
    const n = (s: string): string => befehlsName(s)
    expect(n('npm create vite@latest meine-seite -- --template react')).toBe('npm create vite')
    expect(n('npx -y create-vite@latest .')).toBe('npx create-vite')
    expect(n('cd seite && npx vite build')).toBe('npx vite build')
    expect(n('cd web && NODE_ENV=production npm run build')).toBe('npm run build')
    expect(n('sed -i "s/rot/blau/" src/stil.css')).toBe('sed')
    expect(n('python scripts/bau.py --alles')).toBe('python bau.py')
    expect(n('C:\\Windows\\System32\\robocopy.exe a b')).toBe('robocopy')
    expect(n('')).toBe('')
    expect(punktName([{ path: 'a/b.css', kind: 'deleted' }], 'rm')).toBe('b.css gelöscht')
    expect(punktName([{ path: 'a', kind: 'created' }, { path: 'b', kind: 'created' }], 'npm create vite')).toBe('npm create vite: 2 Dateien angelegt')
  })
})
