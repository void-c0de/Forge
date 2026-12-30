// Welle 18c (E2E): echtes Electron (Main + Preload + Renderer) gegen erfundene Daten - „Projekt löschen“ in der Seitenleiste mit
// echten Mausklicks (mousedown, mouseup, click). Am alten Stand rot: das Menue schloss schon beim mousedown, der Klick auf
// „Projekt löschen“ kam nie an und das Projekt blieb stehen. Jetzt: Projekt dauerhaft weg (auch nach einem Neustart), die App
// bekommt sessions:changed, und gelerntes Wissen bleibt Byte fuer Byte erhalten. Kein Modellserver (Basis-URL zeigt ins Leere).
// Voraussetzung wie test/e2e-electron.test.ts: aktueller Build in out/ (npm run build).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { MemoryStore } from '../src/core/memory/store'

const require = createRequire(import.meta.url)
const electronBin = require('electron') as string
const root = resolve(import.meta.dirname, '..')

interface Sidebar { projects: string[]; chats: string[] }
interface DeleteResult { ok: boolean; error?: string; before: Sidebar; after: Sidebar; dialogText: string; checked: string | null; toasts: string[]; sessionsChanged: number }
interface ListResult { ok: boolean; error?: string; sidebar: Sidebar }

const KNOWLEDGE = ['memory', 'knowledge', 'learned-files.json', 'FORGE.md', 'skills']
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string): void => {
    const abs = join(dir, rel)
    if (!existsSync(abs)) { out[rel] = '(fehlt)'; return }
    if (statSync(abs).isDirectory()) { for (const f of readdirSync(abs).sort()) walk(join(rel, f)); return }
    out[rel] = createHash('sha256').update(readFileSync(abs)).digest('hex')
  }
  for (const e of KNOWLEDGE) walk(e)
  return out
}

/** Forge im E2E-Modus (eigener Datenordner) starten, Szenario „Projekt löschen“ bzw. „Seitenleiste lesen“, Ergebnis zurueck. */
async function launch<T>(data: string, projectDelete: { cwd: string; chats: 'delete' | 'move'; phase?: 'delete' | 'list' }): Promise<T> {
  const cfgPath = join(data, 'e2e.json')
  writeFileSync(cfgPath, JSON.stringify({
    baseUrl: 'http://127.0.0.1:9', cwd: projectDelete.cwd, steps: [], agent: { prewarm: false }, projectDelete,
    // optional Bildschirmfotos (Menue, Dialog): FORGE_E2E_SHOTS=<ordner>
    ...(process.env['FORGE_E2E_SHOTS'] ? { screenshotDir: process.env['FORGE_E2E_SHOTS'] } : {})
  }))
  const env: NodeJS.ProcessEnv = { ...process.env, FORGE_E2E_CONFIG: cfgPath, FORGE_E2E_DATA: data }
  delete env['ELECTRON_RUN_AS_NODE']
  // Linux-Container als root: Chromium startet nur mit --no-sandbox
  const extra = process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []
  const child = spawn(electronBin, [join(root, 'out/main/index.js'), ...extra], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += String(d)))
  child.stderr.on('data', (d) => (err += String(d)))
  await new Promise<void>((res) => { child.on('exit', () => res()); child.on('error', (e) => { err += String(e); res() }) })
  const line = out.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  expect(line, 'stdout:\n' + out + '\nstderr:\n' + err.slice(-4000)).toBeDefined()
  return JSON.parse(line!.slice('FORGE_E2E_RESULT '.length)) as T
}

describe('E2E Electron: Projekt löschen in der Seitenleiste (echte Mausklicks)', () => {
  let base = ''
  let forge = ''
  let data = ''
  let alpha = ''
  let beta = ''
  let knowledgeBefore: Record<string, string> = {}
  const projectRules = '# Projekt alpha (erfunden)\n\n## Gelernt\n- Erfundene gelernte Regel\n'
  const sessionFile = (id: string): string => join(forge, 'sessions', id + '.json')

  beforeAll(() => {
    if (!existsSync(join(root, 'out/main/index.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
    if (!readFileSync(join(root, 'out/main/haupt.js'), 'utf8').includes('runProjectDeleteE2e')) throw new Error('Build in out/ ist veraltet – zuerst npm run build')
    base = mkdtempSync(join(tmpdir(), 'forge-e2e-18c-'))
    data = join(base, 'appdata')
    forge = join(data, 'Forge')
    alpha = join(base, 'projekte', 'alpha')
    beta = join(base, 'projekte', 'beta')
    for (const d of [join(forge, 'sessions'), alpha, beta]) mkdirSync(d, { recursive: true })
    const now = Date.now()
    const session = (id: string, title: string, cwd: string, ago: number, extra: Record<string, unknown> = {}): void =>
      writeFileSync(sessionFile(id), JSON.stringify({ id, title, cwd, mode: 'auto', model: 'erfunden', createdAt: now - ago - 1000, updatedAt: now - ago, messages: [{ role: 'user', content: `Erfundene Frage: ${title}`, createdAt: now - ago }], stats: null, ...extra }))
    session('e2e-alpha-1', 'Alpha eins', alpha, 1000)
    session('e2e-alpha-2', 'Alpha zwei', alpha, 2000)
    session('e2e-beta-1', 'Beta eins', beta, 3000)
    session('e2e-beta-2', 'Beta zwei', beta, 4000)
    const ws = join(forge, 'workspace', '2026-10-01')
    mkdirSync(ws, { recursive: true })
    session('e2e-ohne-1', 'Ohne Ordner eins', ws, 5000, { noFolder: true })
    writeFileSync(join(forge, 'projects.json'), JSON.stringify([alpha, beta]))
    // erfundenes Wissen, teils mit Verknuepfung zu den Projekten
    const memory = new MemoryStore(() => join(forge, 'memory'))
    memory.remember({ title: 'Erfunden: Kisten zittern ohne Sub-Stepping', body: 'Zeitschritt teilen.', tags: ['physik'], project: alpha })
    memory.remember({ title: 'Erfunden: Release-Build vor dem Messen', body: 'Debug verfälscht.', tags: ['build'], project: beta })
    mkdirSync(join(forge, 'knowledge', 'k-erfunden'), { recursive: true })
    writeFileSync(join(forge, 'knowledge', 'k-erfunden', 'index.json'), JSON.stringify({ chunks: [{ file: 'doku.md', text: 'Erfundener Abschnitt' }] }))
    writeFileSync(join(forge, 'learned-files.json'), JSON.stringify({ [join(alpha, 'notizen.md')]: { hash: 'erfunden', learnedAt: 1, points: 1 } }))
    writeFileSync(join(forge, 'FORGE.md'), '# Globale Regeln (erfunden)\n- Immer Tests laufen lassen.\n')
    mkdirSync(join(forge, 'skills', 'erfunden'), { recursive: true })
    writeFileSync(join(forge, 'skills', 'erfunden', 'SKILL.md'), '# Erfundener Skill\n')
    writeFileSync(join(alpha, 'FORGE.md'), projectRules)
    knowledgeBefore = snapshot(forge)
  }, 300_000)
  afterAll(() => { if (base) rmSync(base, { recursive: true, force: true }) })

  it('mitlöschen: ⋯ → „Projekt löschen“ → Dialog → „Mitlöschen“: Projekt und seine Chats weg, die App wird benachrichtigt', async () => {
    const r = await launch<DeleteResult>(data, { cwd: alpha, chats: 'delete' })
    expect(r.ok, r.error ?? '').toBe(true)
    expect(r.before.projects).toEqual(expect.arrayContaining([alpha, beta]))
    expect(r.after.projects).toEqual([beta])
    expect(r.dialogText).toContain('Gelerntes Wissen bleibt erhalten.')
    expect(r.dialogText).toContain('Nach „Ohne Projekt“ verschieben')
    expect(r.dialogText).toContain('Mitlöschen')
    expect(r.checked).toBe('delete')
    expect(r.sessionsChanged).toBeGreaterThanOrEqual(1) // Fernzugriff-Senke: die Android-App laedt neu
    expect(r.toasts).toContain('Projekt „alpha“ gelöscht (2 Chats gelöscht, noch 30 Tage zurückzuholen, Ordner bleibt). Gelerntes Wissen bleibt erhalten.')
    // auf der Platte
    expect(existsSync(sessionFile('e2e-alpha-1'))).toBe(false)
    expect(existsSync(sessionFile('e2e-alpha-2'))).toBe(false)
    for (const id of ['e2e-alpha-1', 'e2e-alpha-2']) expect(existsSync(join(forge, 'sessions', 'papierkorb', `${id}.json`)), id).toBe(true) // Welle 83
    for (const id of ['e2e-beta-1', 'e2e-beta-2', 'e2e-ohne-1']) expect(existsSync(sessionFile(id)), id).toBe(true)
    expect(JSON.parse(readFileSync(join(forge, 'projects.json'), 'utf8'))).toEqual([beta])
    // Ordner und seine FORGE.md bleiben, Wissen unveraendert
    expect(readFileSync(join(alpha, 'FORGE.md'), 'utf8')).toBe(projectRules)
    expect(snapshot(forge)).toEqual(knowledgeBefore)
  }, 120_000)

  it('nach einem Neustart bleibt das Projekt weg', async () => {
    const r = await launch<ListResult>(data, { cwd: beta, chats: 'move', phase: 'list' })
    expect(r.ok, r.error ?? '').toBe(true)
    expect(r.sidebar.projects).toEqual([beta])
    expect(r.sidebar.chats).toEqual(['Ohne Ordner eins'])
    expect(existsSync(join(forge, 'sessions', 'papierkorb', 'e2e-alpha-1.json'))).toBe(true) // Beenden und Starten räumen nur weg, was abgelaufen ist
  }, 120_000)

  it('verschieben (Standard): die Chats stehen danach unter „Chats“ (Ohne Projekt), das Projekt ist weg, Wissen bleibt', async () => {
    const r = await launch<DeleteResult>(data, { cwd: beta, chats: 'move' })
    expect(r.ok, r.error ?? '').toBe(true)
    expect(r.checked).toBe('move')
    expect(r.after.projects).toEqual([])
    expect(r.after.chats).toEqual(expect.arrayContaining(['Beta eins', 'Beta zwei', 'Ohne Ordner eins']))
    const moved = JSON.parse(readFileSync(sessionFile('e2e-beta-1'), 'utf8')) as { noFolder?: boolean; cwd: string; messages: unknown[] }
    expect(moved.noFolder).toBe(true)
    expect(moved.cwd.startsWith(join(forge, 'workspace'))).toBe(true)
    expect(moved.messages).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(forge, 'projects.json'), 'utf8'))).toEqual([])
    expect(existsSync(beta)).toBe(true)
    expect(snapshot(forge)).toEqual(knowledgeBefore)
  }, 120_000)
})
