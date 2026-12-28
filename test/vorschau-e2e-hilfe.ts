// Gemeinsames fuer die Pruefungen der Vorschau im echten Electron (Linux: xvfb-run -a npx vitest run <Datei>).
import { execSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

export const root = resolve(import.meta.dirname, '..')
export const anzeige = process.platform !== 'linux' || !!process.env['DISPLAY']
const electronBin = createRequire(import.meta.url)('electron') as string
export const freierPort = (): Promise<number> => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)) }) })

/** Neueste Aenderung unter einem Ordner. */
function neueste(dir: string): number { return Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? neueste(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs))) }
export function baue(): void {
  const da = join(root, 'out/preload/seite.cjs')
  if (!existsSync(da) || statSync(da).mtimeMs < neueste(join(root, 'src'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
}

export interface Ergebnis { r: Record<string, any>; mock: MockServer; data: string; cwd: string }
export async function starteProbe(o: { probe: string; script: MockTurn[]; vision?: boolean; cwd?: string; dateien?: Record<string, string>; server?: { url: string; stelle: string } }): Promise<Ergebnis> {
  baue()
  const cwd = o.cwd ?? (await mkdtemp(join(tmpdir(), 'forge-vorschau-')))
  const data = await mkdtemp(join(tmpdir(), 'forge-vorschau-data-'))
  await mkdir(join(data, 'Forge'), { recursive: true })
  for (const [n, t] of Object.entries({ 'forge.json': JSON.stringify({ verify: 'node pruefe.js' }), 'pruefe.js': 'console.log("1 passed")', ...o.dateien })) await writeFile(join(cwd, n), t)
  const mock = await startMockServer(o.script)
  if (o.vision) mock.setEngine({ vision: true })
  const cfg = join(data, 'e2e.json')
  await writeFile(cfg, JSON.stringify({
    baseUrl: mock.url, cwd, probe: o.probe, steps: [], ...(o.server ? { server: o.server } : {}), ...(process.env['FORGE_E2E_SHOTS'] ? { screenshotDir: process.env['FORGE_E2E_SHOTS'] } : {}),
    agent: { criticReview: false, reproFirst: false, reflection: false, prewarm: false, scout: false }
  }))
  const env: Record<string, string | undefined> = { ...process.env, FORGE_E2E_CONFIG: cfg, FORGE_E2E_DATA: data }
  delete env['ELECTRON_RUN_AS_NODE']
  delete env['NODE_OPTIONS']
  const aus = await new Promise<string>((ok, nein) => {
    const p = spawn(electronBin, [root, ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])], { cwd: root, env })
    let t = ''
    p.stdout.on('data', (d) => { t += d }); p.stderr.on('data', (d) => { t += d })
    const uhr = setTimeout(() => { p.kill('SIGKILL'); nein(new Error(`Zeit abgelaufen: ${t.slice(-2000)}`)) }, 100_000)
    p.on('close', () => { clearTimeout(uhr); ok(t) })
  })
  await mock.close()
  const zeile = aus.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  if (!zeile) throw new Error(aus.slice(-2000))
  const r = JSON.parse(zeile.slice('FORGE_E2E_RESULT '.length)) as Record<string, any>
  if (r['error']) throw new Error(`${JSON.stringify(r)}\n${mock.requests.map((q) => JSON.stringify((q.body.messages ?? []).at(-1)).slice(0, 220)).join('\n')}`)
  return { r, mock, data, cwd }
}
/** Alle Nutzer-Nachrichten, die das Modell bekam. */
export const texteVon = (mock: MockServer): string[] => mock.requests.flatMap((q) => ((q.body.messages ?? []) as Record<string, unknown>[]).filter((m) => m['role'] === 'user').map((m) => (typeof m['content'] === 'string' ? m['content'] : JSON.stringify(m['content']))))
export const ruf = (name: string, args: Record<string, unknown>): MockTurn => ({ toolCalls: [{ name, arguments: args }] })
export const ende = (ergebnis: string): MockTurn[] => [ruf('verify', {}), { content: `## Fertig\n- Ergebnis: ${ergebnis}` }]
