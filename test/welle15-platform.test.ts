// Welle 15 Punkt 8 (Plattform-Neutralitaet) + offene Punkte aus den Pruefungen (Kern/Main):
// - eingestellte Modell-ID fehlt in /v1/models -> vorhandenes Modell + Hinweis (Aliase/unlisted aus llama-swap.yaml zaehlen)
// - Kontextfenster mit Quelle (server/settings/estimated -> "geschätzt")
// - Windows-Systemprogramme mit vollem Pfad (taskkill/tasklist/netstat), keine Windows-Werte unter Linux
// - FORGE.md in Unterordnern: Windows/macOS Gross/Klein egal (keine doppelte Einblendung)
// - Fernzugriff: Lebenszeichen remote:ping, Live-Puffer im Snapshot erst nach dem Warten gelesen
// - zwei eingefuegte Dateien in der richtigen Reihenfolge
// Nur Mock-Server auf 127.0.0.1 und erfundene Testdaten; kein echtes Modell.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { getModelsInfo, parseYamlModels, pickAvailableModel, probeWindow, resetModelsCache, resolveModelId } from '../src/main/models'
import { modelFallbackText } from '../src/core/model-fallback'
import { windowsSystemTool, pathsCaseInsensitive } from '../src/core/platform'
import { windowsKillCommand } from '../src/core/tools/run_command'
import { hasSubRulesMarker, subfolderRules, subRulesMarker } from '../src/core/memory/rules'
import { RemoteServer, ALLOWED_CALLS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'
import type { Handler } from '../src/main/bus'
import { DEFAULT_CONTEXT_WINDOW, type ContextStats, type ModelConfig, type RunEvent } from '../src/core/types'
import { ForgeAgent } from '../src/core/agent'
import { startMockServer, type MockServer } from './mock-server'
import { insertBlocks, inlineFileBlock } from '../src/renderer/src/lib/dropfiles'
import { probeText, windowText, windowSourceHint, windowSourceTag } from '../src/renderer/src/lib/ctxsource'

const root = join(import.meta.dirname, '..')
const servers: Server[] = []
const tmps: string[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
  for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true })
  resetModelsCache()
})
const tmp = (p: string): string => { const d = mkdtempSync(join(tmpdir(), p)); tmps.push(d); return d }

/** Erfundener llama-swap: /v1/models und /running nach Vorgabe (veraenderbar), alles andere 404. */
async function fakeSwap(state: { models: string[]; running?: string[]; props?: number }): Promise<{ url: string; hits: string[] }> {
  const hits: string[] = []
  const srv = createServer((req, res) => {
    hits.push(req.url ?? '')
    const json = (o: unknown): void => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (req.url === '/v1/models') return json({ data: state.models.map((id) => ({ id })) })
    if (req.url === '/running') return json({ running: (state.running ?? []).map((model) => ({ model, state: 'ready' })) })
    if (req.url === '/props' && state.props) return json({ default_generation_settings: { n_ctx: state.props } })
    res.writeHead(404); res.end()
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  servers.push(srv)
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, hits }
}
const cfg = (baseUrl: string, model: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl, apiKey: 'local', model, contextWindow: 0, temperature: 0, maxTokens: 256, ...over })

describe('Modell-ID: eingestellte fehlt in /v1/models -> vorhandenes Modell + Hinweis', () => {
  it('llama-swap.yaml: Modell-IDs (auch unlisted), Anzeigenamen, Aliase als Liste und als [a, b]', () => {
    const y = parseYamlModels([
      'healthCheckTimeout: 60',
      'models:',
      '  "Qwen3.8-27B-lokal":',
      '    name: "Qwen 3.8 (erfunden)"',
      '    cmd: llama-server --port ${PORT} -m /erfunden/a.gguf',
      '    aliases:',
      '      - "qwen"',
      "      - 'gpt-erfunden'",
      '    unlisted: false',
      '  versteckt:',
      '    unlisted: true',
      '    aliases: [kurz, "noch-einer"]',
      'groups:',
      '  g:',
      '    members: ["x"]'
    ].join('\n'))
    expect([...y.ids]).toEqual(['Qwen3.8-27B-lokal', 'versteckt'])
    expect(y.names.get('Qwen3.8-27B-lokal')).toBe('Qwen 3.8 (erfunden)')
    expect(Object.fromEntries(y.aliases)).toEqual({ qwen: 'Qwen3.8-27B-lokal', 'gpt-erfunden': 'Qwen3.8-27B-lokal', kurz: 'versteckt', 'noch-einer': 'versteckt' })
  })

  it('Wahl: exakt > Alias/unlisted > Gross/Klein > geladen > einziges > erstes; leere Liste = unveraendert', () => {
    const m = (id: string, loaded = false) => ({ id, loaded })
    expect(pickAvailableModel('a', [m('a'), m('b', true)])).toEqual({ id: 'a' })
    expect(pickAvailableModel('qwen', [m('Qwen3.8-27B-lokal')], { aliases: new Map([['qwen', 'Qwen3.8-27B-lokal']]) })).toEqual({ id: 'qwen' })
    expect(pickAvailableModel('versteckt', [m('x')], { ids: new Set(['versteckt']) })).toEqual({ id: 'versteckt' })
    expect(pickAvailableModel('qwen3.8-27b-lokal', [m('x', true), m('Qwen3.8-27B-lokal')])).toEqual({ id: 'Qwen3.8-27B-lokal', fallbackFrom: 'qwen3.8-27b-lokal' })
    expect(pickAvailableModel('fehlt', [m('x'), m('y', true)])).toEqual({ id: 'y', fallbackFrom: 'fehlt' })
    expect(pickAvailableModel('fehlt', [m('einzig')])).toEqual({ id: 'einzig', fallbackFrom: 'fehlt' })
    expect(pickAvailableModel('fehlt', [m('erst'), m('zweit')])).toEqual({ id: 'erst', fallbackFrom: 'fehlt' })
    expect(pickAvailableModel('', [m('erst')])).toEqual({ id: 'erst', fallbackFrom: '' })
    expect(pickAvailableModel('fehlt', [])).toEqual({ id: 'fehlt' })
  })

  it('getModelsInfo meldet fallback (geladenes Modell); resolveModelId holt die Liste einmal frisch, bevor es ausweicht', async () => {
    const state = { models: ['qwen-linux-erfunden', 'anderes-erfunden'], running: ['anderes-erfunden'] }
    const swap = await fakeSwap(state)
    const deps = { model: cfg(swap.url, 'Qwen3.8-27B-lokal'), configPath: join(tmp('forge-w15p-'), 'fehlt.yaml') }
    const info = await getModelsInfo(deps)
    expect(info.status).toBe('ok')
    expect(info.fallback).toEqual({ wanted: 'Qwen3.8-27B-lokal', used: 'anderes-erfunden' })
    expect(await resolveModelId(deps)).toEqual({ id: 'anderes-erfunden', fallbackFrom: 'Qwen3.8-27B-lokal' })
    // Modell kommt hinzu (gerade in llama-swap.yaml eingetragen): die zwischengespeicherte Liste kennt es nicht -> frisch fragen
    state.models.push('Qwen3.8-27B-lokal')
    const before = swap.hits.filter((x) => x === '/v1/models').length
    expect(await resolveModelId(deps)).toEqual({ id: 'Qwen3.8-27B-lokal' })
    expect(swap.hits.filter((x) => x === '/v1/models').length).toBe(before + 1)
    // passt: keine weitere Anfrage (Zwischenspeicher)
    expect(await resolveModelId(deps)).toEqual({ id: 'Qwen3.8-27B-lokal' })
    expect(swap.hits.filter((x) => x === '/v1/models').length).toBe(before + 1)
  })

  it('Alias aus llama-swap.yaml gilt als vorhanden (kein Ausweichen); Server nicht erreichbar -> ID unveraendert', async () => {
    const dir = tmp('forge-w15p-yaml-')
    const yaml = join(dir, 'llama-swap.yaml')
    writeFileSync(yaml, 'models:\n  "Qwen3.8-27B-lokal":\n    aliases:\n      - "qwen"\n')
    const swap = await fakeSwap({ models: ['Qwen3.8-27B-lokal'] })
    expect(await resolveModelId({ model: cfg(swap.url, 'qwen'), configPath: yaml })).toEqual({ id: 'qwen' })
    expect((await getModelsInfo({ model: cfg(swap.url, 'qwen'), configPath: yaml }, true)).fallback).toBeUndefined()
    resetModelsCache()
    expect(await resolveModelId({ model: cfg('http://127.0.0.1:9', 'Qwen3.8-27B-lokal'), configPath: yaml })).toEqual({ id: 'Qwen3.8-27B-lokal' })
  })

  it('Hinweistexte (deutsch): fehlt, nur Gross/Klein anders, nichts eingestellt', () => {
    expect(modelFallbackText('Qwen3.8-27B-lokal', 'qwen-erfunden')).toMatch(/^Modell „Qwen3.8-27B-lokal“ gibt es auf dem Modell-Server nicht – Forge nutzt „qwen-erfunden“\. Dauerhaft ändern: am Eingabefeld das Modell wählen/)
    expect(modelFallbackText('qwen3.8-27b-lokal', 'Qwen3.8-27B-lokal')).toMatch(/heißt auf dem Server „Qwen3.8-27B-lokal“/)
    expect(modelFallbackText(' ', 'x')).toBe('Kein Modell eingestellt – Forge nutzt „x“ vom Modell-Server.')
  })
})

describe('Kontextfenster mit Quelle ("geschätzt" beim Rueckfall)', () => {
  it('probeWindow: n_ctx vom Server, sonst Einstellung, sonst 77824 geschaetzt', async () => {
    const withProps = await fakeSwap({ models: ['m'], props: 65536 })
    const without = await fakeSwap({ models: ['m'] })
    expect(await probeWindow(cfg(withProps.url, 'm'))).toEqual({ contextWindow: 65536, source: 'server' })
    expect(await probeWindow(cfg(without.url, 'm', { contextWindow: 40000 }))).toEqual({ contextWindow: 40000, source: 'settings' })
    expect(await probeWindow(cfg(without.url, 'm'))).toEqual({ contextWindow: DEFAULT_CONTEXT_WINDOW, source: 'estimated' })
  })

  /** Agent-Lauf gegen den Mock; proxyNoProps = /props und /upstream antworten 404 (Server meldet n_ctx nicht). */
  async function statsOfRun(contextWindow: number, proxyNoProps: boolean): Promise<ContextStats[]> {
    const mock: MockServer = await startMockServer([{ content: 'Erfundene Antwort.' }])
    try {
      let url = mock.url
      if (proxyNoProps) {
        const target = new URL(mock.url)
        const proxy = createServer((req, res) => {
          if (!req.url?.startsWith('/v1/')) { res.writeHead(404); res.end(); return }
          const up = request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 500, r.headers); r.pipe(res) })
          req.pipe(up)
        })
        await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()))
        servers.push(proxy)
        url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
      }
      const cwd = tmp('forge-w15p-run-')
      const ev: RunEvent[] = []
      await new ForgeAgent().startRun({
        runId: `w15p-${contextWindow}-${proxyNoProps}`, sessionId: 's-w15p', cwd, mode: 'auto', messages: [], userInput: 'Was ist 2+2? Nur kurz antworten.',
        maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, autoLearn: false, projectMemory: false,
        model: cfg(url, 'Qwen3.8-27B-lokal', { contextWindow })
      }, (e) => ev.push(e))
      return ev.filter((e): e is Extract<RunEvent, { type: 'context_stats' }> => e.type === 'context_stats').map((e) => e.stats)
    } finally {
      await mock.close()
    }
  }

  it('Agent: Server meldet n_ctx -> server; Einstellung gesetzt -> settings; Server meldet nichts -> estimated (77824)', async () => {
    const server = await statsOfRun(0, false)
    expect(server.at(-1)).toMatchObject({ contextWindow: 98304, contextWindowSource: 'server' })
    const settings = await statsOfRun(50000, false)
    expect(settings.at(-1)).toMatchObject({ contextWindow: 50000, contextWindowSource: 'settings' })
    const est = await statsOfRun(0, true)
    expect(est.length).toBeGreaterThan(0)
    expect(est.every((s) => s.contextWindow === DEFAULT_CONTEXT_WINDOW && s.contextWindowSource === 'estimated')).toBe(true)
  }, 30_000)

  it('Anzeige-Texte: "geschätzt" mit Erklaerung, Einstellung benannt, Verbindungstest nennt Quelle und Modell-Hinweis', () => {
    expect(windowText(77824, 'estimated')).toBe('77.824 Token (geschätzt)')
    expect(windowText(98304, 'server')).toBe('98.304 Token')
    expect(windowText(40000, 'settings', '')).toBe('40.000 (aus der Einstellung)')
    expect(windowText(0, 'estimated')).toBe('unbekannt')
    expect(windowSourceTag('server')).toBe('')
    expect(windowSourceHint('estimated')).toMatch(/n_ctx.*nicht gemeldet.*Kontextfenster/)
    expect(probeText({ contextWindow: 77824, source: 'estimated', modelFallback: { text: modelFallbackText('a', 'b') } })).toBe(`Verbunden · Kontextfenster 77.824 Token (geschätzt) · ${modelFallbackText('a', 'b')}`)
  })
})

describe('Plattformwerte (Pruefung Welle 15 Punkt 8)', () => {
  it('Windows-Systemprogramme mit vollem Pfad aus SystemRoot (sonst windir), ohne SystemRoot nur der Name', () => {
    expect(windowsSystemTool('taskkill', { SystemRoot: 'C:\\WINDOWS' })).toBe('C:\\WINDOWS\\System32\\taskkill.exe')
    expect(windowsSystemTool('tasklist', { windir: 'D:\\Win\\' })).toBe('D:\\Win\\System32\\tasklist.exe')
    expect(windowsSystemTool('netstat', {})).toBe('netstat')
    expect(windowsKillCommand(4242, { SystemRoot: 'C:\\WINDOWS' })).toEqual({ file: 'C:\\WINDOWS\\System32\\taskkill.exe', args: ['/pid', '4242', '/t', '/f'] })
  })

  it('Quelltext: taskkill/tasklist/netstat nur ueber windowsSystemTool und nur in Windows-Zweigen; iGPU nur unter Linux', () => {
    const server = readFileSync(join(root, 'src/main/server.ts'), 'utf8')
    expect(server).not.toMatch(/execFile\('(taskkill|tasklist|netstat)'/)
    expect(server.match(/windowsSystemTool\('(taskkill|tasklist|netstat)'\)/g)?.length).toBe(4)
    const rc = readFileSync(join(root, 'src/core/tools/run_command.ts'), 'utf8')
    expect(rc).toContain("windowsSystemTool('taskkill', env)")
    expect(rc).toMatch(/if \(platform === 'win32'\) \{[\s\S]*?windowsKillCommand/)
    const index = readFileSync(join(root, 'src/main/index.ts'), 'utf8')
    expect(index).toMatch(/if \(process\.platform === 'linux' && !e2eConfigPath\(\)\) \{[\s\S]*?pickIgpuRenderNode\(\)/)
    // die Wahl der sparsamen Grafik gibt es nur auf dem System, auf dem sie wirkt
    const felder = readFileSync(join(root, 'src/renderer/src/components/einstellungen/felder.ts'), 'utf8')
    expect(felder).toMatch(/sch\('ui\.renderOnIgpu'[^\n]*nur: 'linux'/)
    expect(felder).toMatch(/sch\('ui\.winIgpu'[^\n]*nur: 'win32'/)
  })
})

describe('FORGE.md in Unterordnern: Windows/macOS Gross/Klein egal (keine doppelte Einblendung)', () => {
  let proj = ''
  beforeEach(() => {
    proj = tmp('forge-w15p-sub-')
    mkdirSync(join(proj, 'Src', 'Sub'), { recursive: true })
    writeFileSync(join(proj, 'Src', 'Sub', 'FORGE.md'), 'Erfundene Regel: hier nur Tabs.')
    writeFileSync(join(proj, 'Src', 'Sub', 'a.ts'), 'export const a = 1\n')
  })

  it('wie Windows (Gross/Klein egal): "src/sub/a.ts" und "SRC/SUB/b.ts" ergeben dieselbe Kennzeile in der Schreibweise der Platte', () => {
    const a = subfolderRules(proj, join(proj, 'src', 'sub', 'a.ts'), false, 'win32')
    const b = subfolderRules(proj, join(proj, 'SRC', 'SUB', 'b.ts'), false, 'win32')
    const c = subfolderRules(proj, join(proj, 'Src', 'Sub'), true, 'win32')
    expect(a).toEqual([{ rel: 'Src/Sub', text: 'Erfundene Regel: hier nur Tabs.' }])
    expect(b).toEqual(a)
    expect(c).toEqual(a)
    expect(pathsCaseInsensitive('win32') && pathsCaseInsensitive('darwin') && !pathsCaseInsensitive('linux')).toBe(true)
  })

  it('Linux: exakte Schreibweise (anderer Ordner = keine Regeln), richtige Schreibweise findet sie', () => {
    expect(subfolderRules(proj, join(proj, 'src', 'sub', 'a.ts'), false, 'linux')).toEqual([])
    expect(subfolderRules(proj, join(proj, 'Src', 'Sub', 'a.ts'), false, 'linux')).toEqual([{ rel: 'Src/Sub', text: 'Erfundene Regel: hier nur Tabs.' }])
    expect(subfolderRules(proj, join(proj, '..', 'anders', 'x.ts'), false, 'linux')).toEqual([])
  })

  it('"schon im Kontext?": Windows/macOS ohne Gross/Klein (aeltere Einblendung "src/sub"), Linux exakt', () => {
    const old = `${subRulesMarker('src/sub')} (gilt für Dateien in src/sub/ – beachte sie):\nErfundene Regel`
    expect(hasSubRulesMarker(old, subRulesMarker('Src/Sub'), 'win32')).toBe(true)
    expect(hasSubRulesMarker(old, subRulesMarker('Src/Sub'), 'darwin')).toBe(true)
    expect(hasSubRulesMarker(old, subRulesMarker('Src/Sub'), 'linux')).toBe(false)
    expect(hasSubRulesMarker(old, subRulesMarker('src/sub'), 'linux')).toBe(true)
  })
})

describe('Fernzugriff: Lebenszeichen und Snapshot ohne Tokenverlust', () => {
  const TOKEN = 'test-token-erfunden-w15p-1234567890'
  let current: RemoteServer | null = null
  afterEach(async () => { await current?.stop(); current = null })

  function connect(port: number): Promise<{ ws: WebSocket; next: () => Promise<Record<string, unknown>> }> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`)
    const queue: Record<string, unknown>[] = []
    const waiters: ((m: Record<string, unknown>) => void)[] = []
    ws.on('message', (raw) => { const m = JSON.parse(String(raw)); const w = waiters.shift(); if (w) w(m); else queue.push(m) })
    const next = (): Promise<Record<string, unknown>> => queue.length ? Promise.resolve(queue.shift()!) : new Promise((r) => waiters.push(r))
    return new Promise((resolve, reject) => { ws.once('open', () => resolve({ ws, next })); ws.once('error', reject) })
  }

  it('remote:ping ist erlaubt und antwortet sofort (ohne Handler); REMOTE_PING im Vertrag', async () => {
    expect(IPC.REMOTE_PING).toBe('remote:ping')
    expect(ALLOWED_CALLS.has(IPC.REMOTE_PING)).toBe(true)
    const settings = { remote: { enabled: true, port: 0, token: TOKEN, lanOnly: true } }
    current = new RemoteServer({ getSettings: () => settings as never, handlers: new Map(), broadcast: () => undefined, pendingPermissions: () => [] })
    const st = await current.apply()
    const c = await connect(st.port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Erfundenes Handy' }))
    expect((await c.next()).t).toBe('hello')
    c.ws.send(JSON.stringify({ t: 'call', id: 'ping-1', ch: IPC.REMOTE_PING, args: [] }))
    const res = await c.next()
    expect(res).toMatchObject({ t: 'res', id: 'ping-1', ok: true })
    c.ws.close()
  })

  it('Snapshot: Live-Puffer wird erst nach dem Warten auf die Laufliste gelesen (Tokens waehrenddessen sind enthalten, danach kommen nur neue)', async () => {
    const settings = { remote: { enabled: true, port: 0, token: TOKEN, lanOnly: true } }
    let release: (() => void) | null = null
    const handlers = new Map<string, Handler>()
    handlers.set(IPC.RUN_LIST, (async () => { await new Promise<void>((r) => { release = r }); return [{ runId: 'r1', sessionId: 's1', status: 'running' }] }) as Handler)
    current = new RemoteServer({ getSettings: () => settings as never, handlers, broadcast: () => undefined, pendingPermissions: () => [] })
    const srv = current
    const st = await srv.apply()
    const c = await connect(st.port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Erfundenes Handy' }))
    expect((await c.next()).t).toBe('hello')
    srv.forward(IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'A', channel: 'content' })
    expect(await c.next()).toMatchObject({ t: 'ev', payload: { text: 'A' } })
    c.ws.send(JSON.stringify({ t: 'call', id: 's', ch: IPC.REMOTE_SNAPSHOT, args: [] }))
    for (let i = 0; i < 100 && !release; i++) await new Promise((r) => setTimeout(r, 5))
    // waehrend die Laufliste noch laedt, streamt der Lauf weiter
    srv.forward(IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'B', channel: 'content' })
    expect(await c.next()).toMatchObject({ t: 'ev', payload: { text: 'B' } })
    release!()
    const res = await c.next()
    expect(res).toMatchObject({ t: 'res', id: 's', ok: true })
    expect((res.value as { live: Record<string, { content: string }> }).live.r1.content).toBe('AB') // B ist enthalten
    srv.forward(IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'C', channel: 'content' })
    expect(await c.next()).toMatchObject({ t: 'ev', payload: { text: 'C' } }) // C kommt nach der Antwort -> App haengt an
    c.ws.close()
  })
})

describe('Zwei eingefuegte Dateien in der richtigen Reihenfolge', () => {
  it('insertBlocks: alle Bloecke an einer Cursorposition, Reihenfolge wie ausgewaehlt, Cursor hinter dem letzten', () => {
    const a = inlineFileBlock('eins.txt', 'erste Datei')
    const b = inlineFileBlock('zwei.txt', 'zweite Datei')
    const r = insertBlocks('Vorher\n\nNachher', 8, [a, b])
    expect(r.text.indexOf('eins.txt')).toBeLessThan(r.text.indexOf('zwei.txt'))
    expect(r.text.startsWith('Vorher\n\nDatei eins.txt:')).toBe(true)
    expect(r.text.endsWith('Nachher')).toBe(true)
    expect(r.text.slice(0, r.caret).endsWith('zweite Datei\n```')).toBe(true)
    expect(insertBlocks('', 0, [a, b]).text).toBe(`${a}\n\n${b}`)
  })

  it('Eingabefeld liest erst alle Dateien und fuegt sie dann gemeinsam ein (nicht je Datei an der alten Cursorposition)', () => {
    const src = readFileSync(join(root, 'src/renderer/src/components/Composer.tsx'), 'utf8')
    const handle = src.slice(src.indexOf('const handleFiles = async'), src.indexOf('const handleFilesRef'))
    expect(handle).toContain('insertBlocks(textRef.current')
    expect(handle).not.toMatch(/for \(const i of plan\.inline\)[\s\S]*selectionStart[\s\S]*insertAt/)
    expect(handle.indexOf('selectionStart')).toBeLessThan(handle.indexOf('for (const i of plan.inline)'))
  })
})
