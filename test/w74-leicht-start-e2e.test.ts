// Welle 74 (leicht): die GEBAUTE App (out/main/index.js) startet mit vielen Chats, liest beim zweiten Start keinen Chat mehr neu ein und
// schickt beim Start keine einzige Anfrage ins Netz (CLAUDE.md Regel 5; Chromium holte sonst ein Woerterbuch bei Google). Braucht eine
// Anzeige (Linux: xvfb-run -a), sonst uebersprungen. Eigener Datenordner, nur erfundene Chats.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(__dirname, '..')
const an = process.platform !== 'linux' || !!process.env['DISPLAY']
const electron = (): string => createRequire(import.meta.url)('electron') as unknown as string

describe.skipIf(!an)('Start der gebauten App', () => {
  let dir = ''
  const daten = (): string => join(dir, 'Forge')
  beforeAll(() => {
    if (!existsSync(join(root, 'out/main/haupt.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
    dir = mkdtempSync(join(tmpdir(), 'forge-w74-start-'))
    mkdirSync(join(daten(), 'sessions'), { recursive: true })
    for (let i = 0; i < 40; i++) writeFileSync(join(daten(), 'sessions', `chat-${i}.json`), JSON.stringify({ id: `chat-${i}`, title: `Erfundener Chat ${i}`, cwd: dir, mode: 'auto', model: 'm', createdAt: i + 1, updatedAt: i + 1, messages: [{ role: 'user', content: 'Hallo', createdAt: i }], stats: null }))
  }, 180_000)
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  /** Starten, warten bis die Chat-Liste da war, regulaer beenden. */
  const start = async (netz: string): Promise<void> => {
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: dir, APPDATA: dir, HOME: dir }
    for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) delete env[k]
    const p = spawn(electron(), [join(root, 'out/main/index.js'), ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []), `--log-net-log=${netz}`], { cwd: dir, env, stdio: 'ignore' })
    const zu = new Promise((r) => p.once('exit', r))
    const bis = Date.now() + 45_000
    while (Date.now() < bis && !existsSync(join(daten(), 'chat-liste.json'))) await new Promise((r) => setTimeout(r, 200))
    await new Promise((r) => setTimeout(r, 3500))
    p.kill('SIGTERM')
    await Promise.race([zu, new Promise((r) => setTimeout(r, 8000)).then(() => p.kill('SIGKILL'))])
  }

  it('Liste steht, kein Netz, der zweite Start nimmt den Merkzettel', async () => {
    const netz = join(dir, 'netz.json')
    await start(netz)
    const index = join(daten(), 'chat-liste.json')
    expect(Object.keys((JSON.parse(readFileSync(index, 'utf8')) as { chats: object }).chats)).toHaveLength(40)
    const adressen = [...readFileSync(netz, 'utf8').matchAll(/"(?:url|origin)":"(https?:\/\/[^"/]+)/g)].map((m) => m[1]).filter((u) => !/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(u))
    expect([...new Set(adressen)]).toEqual([])
    const vorher = statSync(index).mtimeMs
    await start(join(dir, 'netz2.json'))
    expect(statSync(index).mtimeMs).toBe(vorher)
  }, 150_000)
})
