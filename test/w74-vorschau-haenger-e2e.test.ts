// Vorschau im echten Electron, dritter Teil: Eine Seite in einer Endlosschleife laesst sich zurueckholen, Dauerfeuer in die Konsole haelt Forge
// nicht auf, Drucken aus eingebetteten Seiten wird zur Zeile. Alles erfunden, kein Modell. Linux: xvfb-run -a npx vitest run <diese Datei>.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { anzeige, ende, ruf, starteProbe } from './vorschau-e2e-hilfe'

let server: Server
let basis = ''
let fassung = 1
let warte = 0
const anfragen: Record<string, number> = {}
const html = (titel: string, rest = '', kopf = ''): string => `<!doctype html><html lang="de"><head><meta charset="utf-8">${kopf}</head><body><h1>${titel}</h1>${rest}</body></html>`
const seiten: Record<string, () => string> = {
  ruhig: () => html(`Fassung ${fassung}`, '<iframe src="/teil"></iframe>'),
  zwei: () => html(`Zwei ${fassung}`),
  verlassen: () => html(`Verlassen ${fassung}`, '<script>addEventListener("beforeunload", (e) => { e.preventDefault(); e.returnValue = "x" })</script>'),
  ladeschleife: () => html(`Schleife ${fassung}`, fassung === 1 ? '<script>while (true) {}</script>' : ''),
  langsam: () => html(`Langsam ${fassung}`),
  teil: () => html('Teil'),
  selbst: () => html(`Selbst ${fassung}`, '<script>new WebSocket(`ws://${location.host}/`)</script>'), // wie Vite: Verbindung zum Nachladen
  fehler: () => html('Fehler', '<script src="/laut.js"></script>'),
  rahmen: () => html('Rahmen', '<iframe class="karte" src="/teil"></iframe>')
}
beforeAll(async () => {
  server = createServer((q, a) => {
    const u = new URL(q.url!, 'http://localhost')
    const name = u.pathname.slice(1)
    if (name === 'steuern') {
      if (u.searchParams.has('fassung')) fassung = Number(u.searchParams.get('fassung'))
      if (u.searchParams.has('warte')) warte = Number(u.searchParams.get('warte'))
      a.end(JSON.stringify(anfragen)); return
    }
    anfragen[name] = (anfragen[name] ?? 0) + 1
    // 400 gewoehnliche Zeilen, dann ein Fehler in Zeile 3
    if (name === 'laut.js') { a.setHeader('Content-Type', 'text/javascript'); a.end("for (let i = 0; i < 400; i++) console.log('Zeile ' + i)\n\nconsole.error('Kaputt')\n"); return }
    const s = seiten[name]
    if (!s) { a.statusCode = 404; a.end(); return }
    setTimeout(() => { a.setHeader('Content-Type', 'text/html; charset=utf-8'); a.end(s()) }, name === 'langsam' ? warte : 0)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  basis = `http://localhost:${(server.address() as AddressInfo).port}/`
})
afterAll(() => { server?.closeAllConnections(); server?.close() })

const probe = async (teil: string, mehr: Parameters<typeof starteProbe>[0]['script'] = []): Promise<Record<string, any>> => {
  fassung = 1; warte = 0
  for (const k of Object.keys(anfragen)) delete anfragen[k]
  const { r } = await starteProbe({ probe: 'vorschau-haenger', server: { url: basis, stelle: teil }, script: [{ content: '<titel>Hallo</titel>\nHallo.' }, ...mehr] })
  if (process.env['FORGE_ZEIG']) (await import('node:fs')).writeFileSync(`${process.env['FORGE_ZEIG']}-${teil}.json`, JSON.stringify(r, null, 1))
  return r
}

describe.skipIf(!anzeige)('Vorschau in der echten App: Seiten, die hängen oder lärmen', () => {
  it('holt eine Seite aus der Endlosschleife zurück: Neu laden, andere Adresse, Fragen ohne Ende', async () => {
    const r = await probe('schleifen')
    const flott = (ms: number): void => { expect(ms).toBeGreaterThanOrEqual(0); expect(ms).toBeLessThan(5000) }
    flott(r.neuLaden)
    flott(r.fragen.ms)
    expect(r.fragen).toMatchObject({ wieder: false, danach: '' })
    expect(r.stummHaengt).toBe(true)
    flott(r.fragenStumm)
    flott(r.andereAdresse)
    flott(r.verlassen)
  }, 120_000)
  it('sagt, dass die Seite hängt, hält einen langsamen Server nicht dafür und beendet sie beim Schließen des Reiters', async () => {
    const r = await probe('laden')
    expect(r.erste.anfragen).toBe(1)
    expect(r.erste.ms).toBeGreaterThan(5000)
    expect(r.zeile).toMatchObject({ kam: true, forge: 2 })
    expect(r.zeile.text).toContain('Neu laden')
    expect(r.zeileNeuLaden).toMatchObject({ zeile: '', satz: '' })
    expect(r.zeileNeuLaden.ms).toBeGreaterThanOrEqual(0)
    expect(r.langsam).toMatchObject({ gleich: true, anfragen: 1 })
    expect(r.langsam.ms).toBeGreaterThan(4000)
    expect(r.beschaeftigt).toEqual({ da: true, weg: true, gleich: true })
    expect(r.zu.beendet).toBe(true)
    expect(r.zu.ms).toBeLessThan(10_000)
    expect(r.zuSatz).toContain('beendet')
    expect(r.zuNeu).toBeGreaterThanOrEqual(0)
    expect(r.vonSelbst).toBeGreaterThanOrEqual(0)
  }, 120_000)
  it('holt eine hängende Seite nach der Änderung auch dann, wenn ihr Server sonst selbst nachlädt', async () => {
    const r = await probe('nachladen', [ruf('write_file', { path: 'a.txt', content: 'eins' }), ...ende('Behoben.'), ruf('write_file', { path: 'a.txt', content: 'zwei' }), ...ende('Erledigt.')])
    expect(r.server).toBeGreaterThanOrEqual(0)
    expect(r.gesund).toBe(7)
  }, 120_000)
  it('Dauerfeuer in die Konsole hält Forge nicht auf; ein echter Fehler behält Datei und Zeile', async () => {
    const r = await probe('konsole')
    for (const k of ['log', 'fehler', 'gemerkt', 'gemerktFehler', 'rahmen', 'werker']) {
      // an der Bremse der Seite vorbei (gemerkte Funktion, Werker) greift erst die Notbremse im Hauptprozess: ein kurzer Ruck, dann ist Ruhe
      const grenze = /^(gemerktFehler|werker)$/.test(k) ? 2000 : 400
      expect(r[k].pause, k).toBeLessThan(grenze)
      expect(r[k].ruf, k).toBeLessThan(grenze + 100)
      expect(r[k].haengt, k).toBeGreaterThanOrEqual(0)
    }
    expect(r.stelle).toBe('Kaputt (laut.js:3)')
    expect(r.anzahl).toBe(1)
  }, 150_000)
  it('Drucken aus eingebetteten Seiten wird zur Zeile, die Seite läuft weiter', async () => {
    const r = await probe('drucken')
    for (const k of ['oben', 'execOben', 'innen', 'execInnen', 'srcdoc', 'fremd', 'leer', 'leerGeschrieben']) {
      expect(r[k].zeile, k).toContain('Die Seite möchte drucken')
      expect(r[k].lebt, k).toBe(true)
    }
    expect(r.kopieren).toContain('<b>')
    expect(r.frageInnen).toBe(true)
    expect(JSON.parse(r.forge)).toEqual(['undefined', 'undefined', 'undefined', 'undefinedundefinedundefined'])
  }, 120_000)
})
