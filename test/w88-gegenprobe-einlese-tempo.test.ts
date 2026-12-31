// Welle 88, unabhängige Gegenprobe zu scripts/einlese-tempo.mjs: Server hängt, bricht ab oder leitet um. Nur eigene Schein-Server auf
// 127.0.0.1 (kein Modell, kein Netz), nur erfundene Texte.
import { describe, it, expect, afterEach } from 'vitest'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
interface Messung { ziel: number; ok: boolean; tokens?: number; tokensProSek?: number; fehler?: string }
interface Tempo {
  lokaleUrl(url: string): string
  messeAlle(o: { url: string; model: string; groessen: number[]; timeout?: number; kennung?: string }): Promise<{ messungen: Messung[] }>
}
const tempo = async (): Promise<Tempo> => (await import(pathToFileURL(join(root, 'scripts', 'einlese-tempo.mjs')).href)) as Tempo

const server: Server[] = []
const offen: ServerResponse[] = []
afterEach(async () => {
  for (const r of offen.splice(0)) r.destroy()
  for (const s of server.splice(0)) { s.closeAllConnections(); await new Promise((ok) => s.close(ok)) }
})

/** Schein-Server: je Anfrage entscheidet `wie` (Nummer der Anfrage ab 0). Zählt die Anfragen. */
async function schein(wie: (nr: number, res: ServerResponse) => void): Promise<{ url: string; anfragen: () => number }> {
  let nr = 0
  const s = createServer((req, res) => {
    req.resume()
    req.on('end', () => wie(nr++, res))
  })
  server.push(s)
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, anfragen: () => nr }
}
const gut = (res: ServerResponse, tokens = 1000): void => {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'x' } }], usage: { prompt_tokens: tokens, completion_tokens: 1 }, timings: { prompt_n: tokens, prompt_ms: tokens / 4, cache_n: 0 } }))
}

describe('Welle 88 Gegenprobe: Einlese-Tempo', () => {
  it('w88: hängt der Server bei einer Größe, gehen die schon gemessenen Größen nicht verloren', async () => {
    const m = await tempo()
    const s = await schein((nr, res) => (nr === 2 ? void offen.push(res) : gut(res))) // Probe, 1. Größe gut; 2. Größe hängt; 3. gut
    const erg = await m.messeAlle({ url: s.url, model: 'erfunden-modell', groessen: [500, 1000, 1500], timeout: 0.4, kennung: 'test' })
    expect(erg.messungen.map((x) => x.ok)).toEqual([true, false, true])
    expect(erg.messungen[0]!.tokensProSek).toBe(4000)
    expect(erg.messungen[1]!.fehler).toMatch(/Zeitlimit/)
    expect(s.anfragen()).toBe(4)
  })

  it('w88: reißt die Verbindung bei einer Größe ab, steht dort „nicht gemessen“ und der Rest läuft weiter', async () => {
    const m = await tempo()
    const s = await schein((nr, res) => (nr === 1 ? void res.destroy() : gut(res)))
    const erg = await m.messeAlle({ url: s.url, model: 'erfunden-modell', groessen: [500, 1000], timeout: 5, kennung: 'test' })
    expect(erg.messungen.map((x) => x.ok)).toEqual([false, true])
    expect(typeof erg.messungen[0]!.fehler).toBe('string')
  })

  it('w88: leitet der Server um, folgt das Skript nicht - der Text geht an keine andere Adresse', async () => {
    const m = await tempo()
    const fremd = await schein((_nr, res) => gut(res)) // steht für „irgendeine andere Adresse“
    const s = await schein((_nr, res) => { res.writeHead(307, { Location: fremd.url + '/v1/chat/completions' }); res.end() })
    await expect(m.messeAlle({ url: s.url, model: 'erfunden-modell', groessen: [500], timeout: 5, kennung: 'test' })).rejects.toThrow(/Probe nicht beantwortet/)
    expect(fremd.anfragen()).toBe(0)
  })

  it('w88: nur dieser Rechner - Schreibweisen, die wie lokal aussehen, werden abgelehnt', async () => {
    const m = await tempo()
    for (const u of ['http://127.0.0.1.beispiel.invalid:8080', 'http://localhost@beispiel.invalid:8080', 'http://127.0.0.1@beispiel.invalid', 'http://localhost.beispiel.invalid', 'https://127.0.0.1:8080', 'file:///C:/x', '//127.0.0.1:8080', 'http://0.0.0.0:8080', 'http://192.168.1.5:8080', '\\\\127.0.0.1\\x'])
      expect(() => m.lokaleUrl(u), u).toThrow()
    for (const u of ['http://127.0.0.1:8080/v1', 'http://LOCALHOST:8080/', 'http://[::1]:8080', 'http://127.0.0.1:8080/v1/?x=1#y'])
      expect(new URL(m.lokaleUrl(u)).pathname, u).toBe('/')
  })
})
