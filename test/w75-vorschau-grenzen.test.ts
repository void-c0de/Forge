// Welle 75: Was eine Seite in der Vorschau lesen und ansprechen darf - Verknuepfungen auf versteckte Dateien, Forges eigene Dienste. Nur erfundene Daten.
import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../src/main/settings', () => ({ loadSettings: () => { throw new Error('Einstellungen werden hier uebergeben') } }))
import { dienstFuerSeite, eigenerDienst } from '../src/main/eigene-dienste'
import { NAMEN_REGEL } from '../src/main/fenster-sperre'
import { SeitenServer } from '../src/main/preview-seiten'

const dir = mkdtempSync(join(tmpdir(), 'forge-w75-grenzen-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const lege = (p: string, t: string): void => { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), t) }

describe.skipIf(process.platform === 'win32')('Vorschau: Verknuepfungen zaehlen mit ihrem Ziel', () => {
  it('auf versteckte Dateien gibt es nichts, auf gewoehnliche und auf Pakete von pnpm schon', () => {
    lege('app/index.html', '<h1>x</h1>'); lege('app/.env', 'ERFUNDEN=1'); lege('app/.git/config', '[core]'); lege('app/stile/a.css', 'h1{}')
    lege('app/node_modules/.pnpm/paket@1/node_modules/paket/x.js', '1'); lege('app/node_modules/.pnpm/paket@1/.env', 'ERFUNDEN=2')
    const v = (ziel: string, name: string): void => symlinkSync(ziel, join(dir, 'app', name))
    v('.env', 'offen.txt'); v('.git', 'ablage'); v('stile', 'css'); v('.pnpm/paket@1/node_modules/paket', 'node_modules/paket'); v('.pnpm/paket@1/.env', 'node_modules/umgebung.txt')
    const s = new SeitenServer()
    const url = s.adresse(join(dir, 'app'), join(dir, 'app/index.html'))
    const st = (p: string): number => s.liefere(new URL(p, url).toString()).status
    expect([st('/index.html'), st('/css/a.css'), st('/node_modules/paket/x.js')]).toEqual([200, 200, 200])
    expect([st('/.env'), st('/offen.txt'), st('/ablage/config'), st('/node_modules/umgebung.txt')]).toEqual([403, 403, 403, 403])
    expect(s.datei(new URL('/offen.txt', url).toString())).toBeNull()
    // auch nicht an einem frueheren Stand der Zeitleiste
    const damals = s.adresse(join(dir, 'app'), join(dir, 'app/index.html'), { key: 'k', damals: new Map([['offen.txt', join(dir, 'app/index.html')]]) })
    expect(s.liefere(new URL('/offen.txt', damals).toString()).status).toBe(403)
  })
  it('liegt das Projekt selbst in einem versteckten Ordner oder hinter einer Verknuepfung, geht alles wie sonst', () => {
    lege('.versteckt/app/index.html', '<h1>x</h1>'); symlinkSync('.versteckt/app', join(dir, 'kurz'))
    for (const w of ['.versteckt/app', 'kurz']) { const s = new SeitenServer(); expect(s.liefere(s.adresse(join(dir, w), join(dir, w, 'index.html'))).status).toBe(200) }
  })
})

describe('Vorschau: Forges eigene Dienste', () => {
  const s = (o: { modell?: string; suche?: string; fern?: number } = {}): never => ({ model: { baseUrl: o.modell ?? 'http://127.0.0.1:8080' }, web: { searxngUrl: o.suche ?? 'http://localhost:8888/' }, remote: { enabled: !!o.fern, port: o.fern ?? 47831 } }) as never
  it('Modell-Server nur ueber /v1/, Websuche und Fernzugriff gar nicht, der eigene Entwicklungsserver ganz', () => {
    const darf = (u: string, e = s({ fern: 47831 })): boolean => dienstFuerSeite(u, e)
    for (const h of ['localhost', '127.0.0.1', '[::1]', '127.0.0.2', 'x.localhost']) {
      expect(darf(`http://${h}:8080/v1/chat/completions`), h).toBe(true)
      for (const p of ['unload', 'upstream/irgendeins/health', 'api/models/unload', '', 'v1/../unload', 'v1/%2e%2e/unload', 'v1/..%2funload', 'v1/%252e']) expect(darf(`http://${h}:8080/${p}`), `${h} ${p}`).toBe(p === 'v1/%252e')
      expect(darf(`http://${h}:8888/search?q=x`), h).toBe(false)
      expect(darf(`ws://${h}:47831/`), h).toBe(false)
      expect(darf(`http://${h}:5173/unload`), h).toBe(true)
    }
    expect(darf('http://127.0.0.1:47831/', s())).toBe(true) // Fernzugriff aus: dort laeuft nichts von Forge
  })
  it('erkennt den Dienst auch, wenn er mit der Adresse dieses PCs im Heimnetz eingetragen ist; ein Server auf einem anderen PC zaehlt nicht', () => {
    const ich = Object.values(networkInterfaces()).flat().find((n) => n?.family === 'IPv4' && !n.internal)?.address
    if (ich) expect(eigenerDienst('http://localhost:3000/', s({ modell: `http://${ich}:3000/v1` }))).toBe('modell')
    expect(eigenerDienst('http://localhost:3000/', s({ modell: 'http://192.168.250.250:3000' }))).toBeNull()
    expect(eigenerDienst('http://localhost/', s({ modell: 'http://127.0.0.1' }))).toBe('modell')
  })
  it('Namensregel: nur localhost und Adressen sind ausgenommen', () => {
    expect(NAMEN_REGEL.startsWith('MAP * ~NOTFOUND, EXCLUDE localhost')).toBe(true)
    expect(NAMEN_REGEL).not.toContain('?') // passt in diesem Schalter auf nichts, siehe fenster-sperre.ts
  })
})
