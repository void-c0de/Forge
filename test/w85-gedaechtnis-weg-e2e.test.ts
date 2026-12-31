// Welle 85, der ganze Weg in der GEBAUTEN App: Ein Auftrag legt eine Datei an, Forge haelt das ohne Modellaufruf fest, ein neuer Chat bekommt den
// Ueberblick, und „Weiterbauen“ haengt den Eintrag an genau eine Nachricht. Mock-Modellserver, eigener Datenordner, alles erfunden.
// Braucht eine Anzeige (Linux: xvfb-run -a), sonst uebersprungen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket as NodeWs } from 'ws'
import { ForgeClient, type WsCtor } from '../mobile/src/lib/client'
import { CH, type Session } from '../mobile/src/lib/types'
import { waehle } from '../mobile/src/lib/verbinden'
import { startMockServer, type MockServer } from './mock-server'

const root = join(__dirname, '..')
const an = process.platform !== 'linux' || !!process.env['DISPLAY']
const TOKEN = 'erfundener-token-abcdefghijklmnop', PC = '0123456789abcdef'.repeat(2)
const Ws = NodeWs as unknown as WsCtor
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const bis = async (f: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> => { for (const t = Date.now(); !(await f());) { if (Date.now() - t > ms) throw new Error('Zeitlimit'); await warte(40) } }
type Ev = { type: string; runId?: string }

describe.skipIf(!an)('Gedächtnis: gebaut, festgehalten, weitergebaut (gebaute App, Mock-Modell)', () => {
  let dir = '', cwd = '', p: ChildProcess, port = 0, pruefPort = 0, srv: MockServer
  const drin = async <T,>(code: string): Promise<T> => {
    const [z] = (await (await fetch(`http://127.0.0.1:${pruefPort}/json`)).json()) as { webSocketDebuggerUrl: string }[]
    const w = new NodeWs(z!.webSocketDebuggerUrl)
    await new Promise((ok, nein) => { w.once('open', ok); w.once('error', nein) })
    w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(async () => { const E = process.getBuiltinModule('node:module').createRequire('/x.js')('electron'); ${code} })()`, awaitPromise: true, returnByValue: true } }))
    const r = await new Promise<{ result: { result: { value: T }; exceptionDetails?: unknown } }>((ok) => w.on('message', (b) => { const m = JSON.parse(String(b)); if (m.id === 1) ok(m) }))
    w.close()
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  const handy = (): ForgeClient => new ForgeClient({ device: 'Testhandy', deviceId: 'geraet-1', WebSocketImpl: Ws, backoffMinMs: 50, backoffMaxMs: 300, waehlen: (signal) => waehle({ wege: [{ host: '127.0.0.1', port }], daten: { token: TOKEN, pcId: PC, device: 'Testhandy', deviceId: 'geraet-1', Ws, fristMs: 2000 }, signal }) })
  beforeAll(async () => {
    if (!existsSync(join(root, 'out/main/haupt.js'))) execSync('npm run build', { cwd: root, stdio: process.env['FORGE_E2E_LAUT'] ? 'inherit' : 'ignore' })
    dir = mkdtempSync(join(tmpdir(), 'forge-w85-weg-'))
    cwd = join(dir, 'laden')
    mkdirSync(cwd); mkdirSync(join(dir, 'Forge'))
    writeFileSync(join(cwd, 'a.txt'), 'eins\n')
    srv = await startMockServer([])
    const frei = (): Promise<number> => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const n = (s.address() as AddressInfo).port; s.close(() => ok(n)) }) })
    port = await frei(); pruefPort = await frei()
    writeFileSync(join(dir, 'Forge', 'projects.json'), JSON.stringify([cwd]))
    writeFileSync(join(dir, 'Forge', 'settings.json'), JSON.stringify({ model: { baseUrl: srv.url }, agent: { criticReview: false, reproFirst: false, reflection: false, prewarm: false }, remote: { enabled: true, port, token: TOKEN, pcId: PC, lanOnly: true } }))
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: dir, APPDATA: dir, HOME: dir }
    for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) delete env[k]
    p = spawn(createRequire(import.meta.url)('electron') as unknown as string, [`--inspect=127.0.0.1:${pruefPort}`, join(root, 'out/main/index.js'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { cwd: dir, env, stdio: process.env['FORGE_E2E_LAUT'] ? 'inherit' : 'ignore' })
  }, 180_000)
  afterAll(async () => { await srv?.close(); if (p.exitCode !== null || p.signalCode) { rmSync(dir, { recursive: true, force: true }); return } const zu = new Promise((r) => p.once('exit', r)); p.kill('SIGTERM'); await Promise.race([zu, warte(8_000).then(() => p.kill('SIGKILL'))]); rmSync(dir, { recursive: true, force: true }) }, 30_000)

  it('Auftrag mit Änderung → Arbeitsstand → Überblick im neuen Chat → „Weiterbauen“ legt den Eintrag einmal bei', async () => {
    const c = handy()
    c.connect()
    await bis(() => c.state === 'connected', 45_000)
    const fertig: string[] = []
    c.on(CH.RUN_EVENT, (e) => { const x = e as Ev; if (x.type === 'done') fertig.push(x.runId ?? '') })
    const lauf = async (userInput: string, antworten: Parameters<MockServer['push']>, extra: Record<string, unknown> = {}, sessionId?: string): Promise<{ id: string; ab: number }> => {
      const id = sessionId ?? (await c.call<Session>(CH.SESSION_CREATE, { cwd, mode: 'auto' })).id
      const ab = srv.requests.length, n = fertig.length
      srv.push(...antworten)
      await c.call(CH.RUN_START, { sessionId: id, sendeId: `sende-${ab}`, userInput, mode: 'auto', model: '', ...extra })
      await bis(() => fertig.length > n, 40_000)
      return { id, ab }
    }
    const anfrage = (i: number): string => JSON.stringify((srv.requests[i] as { body?: unknown }).body ?? srv.requests[i])
    const zahl = (t: string, x: string): number => t.split(x).length - 1

    const a = await lauf('Leg eine Einkaufsliste an.', [
      { content: '<titel>Einkaufsliste anlegen</titel>', toolCalls: [{ name: 'write_file', arguments: { path: 'liste.txt', content: 'Milch\n' } }] },
      { content: 'Die Liste steht in liste.txt.' }
    ])
    expect(readFileSync(join(cwd, 'liste.txt'), 'utf8')).toBe('Milch\n')
    expect(srv.requests.length - a.ab).toBe(2) // das Festhalten kostet keinen Modellaufruf
    type Punkt = { id: string; title: string; art?: string; stand?: { ort: string; dateien?: string[] } }
    let stand: Punkt | undefined
    await bis(async () => { stand = (await c.call<Punkt[]>(CH.MEMORY_LIST)).find((x) => x.art === 'stand'); return !!stand })
    expect(stand!.title).toContain('Einkaufsliste')
    expect(JSON.stringify(stand!.stand)).toContain('liste.txt')

    const MARKE = '] Einkaufsliste anlegen · ' // die Zeile im Ueberblick
    // neuer Chat im selben Ordner: der Ueberblick nennt die Arbeit einmal, eine zweite Nachricht bringt ihn nicht noch einmal
    const b = await lauf('Mir ist langweilig.', [{ content: '<titel>Langeweile</titel>Dann erzähl mir was.' }])
    const erste = anfrage(b.ab)
    expect(zahl(erste, MARKE)).toBe(1)
    expect(erste).toContain('liste.txt')
    const b2 = await lauf('Erzähl du.', [{ content: 'Es war einmal ein Test.' }], {}, b.id)
    expect(zahl(anfrage(b2.ab), MARKE)).toBe(1)

    // „Weiterbauen“: der Eintrag liegt an dieser einen Nachricht, auch in der naechsten Anfrage nur einmal
    const w = await lauf('Schreib noch Brot dazu.', [{ content: '<titel>Brot dazu</titel>Mache ich beim nächsten Mal.' }], { gedaechtnisEintrag: stand!.id })
    const mit = anfrage(w.ab)
    expect(mit).toContain(`Gedächtnis: ${stand!.title}`)
    const w2 = await lauf('Danke.', [{ content: 'Gern.' }], {}, w.id)
    expect(zahl(anfrage(w2.ab), `Gedächtnis: ${stand!.title}`)).toBe(zahl(mit, `Gedächtnis: ${stand!.title}`))
    c.close()
  }, 180_000)
})
