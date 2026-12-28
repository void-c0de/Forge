// Welle 72 B Punkt 9 / Welle 74: Sitzungen im Speicher, jede Aenderung sofort auf der Platte (sessions.ts, chat-ablage.ts). Nur erfundene Testdaten in Temp-Ordnern.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, Session } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '', ganz: 0, fail: false }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir, on: () => undefined, whenReady: () => Promise.resolve() }, powerMonitor: { on: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { writeFileAtomicSync } = await import('../src/core/fs-atomic')
  return { dataDir: () => h.dir, writeJsonAtomic: (p: string, d: unknown) => writeFileAtomicSync(p, JSON.stringify(d, null, 2)) }
})
// Platte voll bzw. gesperrt: weder anhaengen noch ganze Dateien gehen; ganz = so oft wurde eine ganze Chat-Datei geschrieben
vi.mock('../src/main/chat-ablage', async (orig) => {
  const m = await orig<typeof import('../src/main/chat-ablage')>()
  const pruef = (): void => { if (h.fail) throw new Error('Platte voll (erfunden)') }
  return {
    ...m,
    haengeAn: (...a: Parameters<typeof m.haengeAn>) => { pruef(); return m.haengeAn(...a) },
    schreibeGanz: (...a: Parameters<typeof m.schreibeGanz>) => { pruef(); h.ganz++; return m.schreibeGanz(...a) }
  }
})
import { leseChat } from '../src/main/chat-ablage'
import { appendMessages, createSession, deleteSession, flushSession, flushSessions, getSession, listSessions, renameSession, saveSession, setMessageDelivery, trashSession, restoreSession } from '../src/main/sessions'

let proj = ''
beforeEach(() => {
  vi.useFakeTimers()
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w72b-sitz-'))
  proj = mkdtempSync(join(tmpdir(), 'forge-w72b-proj-'))
  h.fail = false
})
afterEach(() => {
  flushSessions({ forget: true })
  vi.useRealTimers()
  rmSync(h.dir, { recursive: true, force: true })
  rmSync(proj, { recursive: true, force: true })
})
const datei = (id: string): string => join(h.dir, 'sessions', `${id}.json`)
/** Was nach einem Absturz genau jetzt noch da waere. */
const platte = (id: string): Session => leseChat(datei(id)).s
const ganzeDatei = (id: string): Session => JSON.parse(readFileSync(datei(id), 'utf8')) as Session
const msg = (i: number, role: ChatMessage['role'] = 'assistant'): ChatMessage => ({ role, content: `Erfundene Nachricht ${i}`, createdAt: 1000 + i })
const neu = (): string => { const id = createSession(proj, 'auto', 'm').id; h.ganz = 0; return id }

describe('Welle 72 B Punkt 9: Sitzungen im Speicher und auf der Platte', () => {
  it('50 Nachrichten: jede steht sofort auf der Platte, ohne die ganze Datei neu zu schreiben', () => {
    const id = neu()
    for (let i = 0; i < 50; i++) { appendMessages(id, [msg(i)], null); expect(platte(id).messages).toHaveLength(i + 1) }
    expect(getSession(id).messages).toHaveLength(50)
    expect(listSessions().find((s) => s.id === id)?.messageCount).toBe(50)
    expect(h.ganz).toBe(0)
  })

  it('Sicherung, Beenden: flushSessions legt alles in die .json, daneben bleibt nichts liegen', () => {
    const [a, b] = [neu(), neu()]
    for (const id of [a, b]) appendMessages(id, [msg(1)], null)
    flushSession(a)
    flushSessions()
    expect([a, b].map((id) => ganzeDatei(id).messages.length)).toEqual([1, 1])
    expect(readdirSync(join(h.dir, 'sessions')).filter((f) => !f.endsWith('.json'))).toEqual([])
  })

  it('der Agent darf seine Objekte weiter benutzen, Aufrufer duerfen ihre Kopie aendern - der gespeicherte Verlauf bleibt', () => {
    const id = neu()
    const m = msg(1)
    appendMessages(id, [m], null)
    m.content = 'nachtraeglich geaendert'
    const kopie = getSession(id)
    kopie.messages.push(msg(2))
    kopie.title = 'nur in der Kopie'
    expect(getSession(id).messages.map((x) => x.content)).toEqual(['Erfundene Nachricht 1'])
    expect(getSession(id).title).not.toBe('nur in der Kopie')
  })

  it('Umbenennen, Speichern und Lesebestaetigung mitten in offenen Aenderungen verlieren nichts', () => {
    const id = neu()
    appendMessages(id, [{ ...msg(1, 'user'), runId: 'r1' }], null)
    renameSession(id, 'Mein Chat')
    appendMessages(id, [msg(2)], null)
    expect(setMessageDelivery(id, { runId: 'r1', createdAt: 1001, state: 'read' })).toBe(true)
    saveSession({ ...getSession(id), effort: 'high' })
    appendMessages(id, [msg(3)], null)
    flushSessions()
    const s = platte(id)
    expect(s.title).toBe('Mein Chat')
    expect(s.effort).toBe('high')
    expect(s.messages.map((x) => x.content)).toEqual([1, 2, 3].map((i) => `Erfundene Nachricht ${i}`))
    expect(s.messages[0]!.delivery).toBe('read')
  })

  it('geloeschter Chat kommt durch ein spaeteres Schreiben nicht wieder; Papierkorb nimmt offene Nachrichten mit', () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    deleteSession(id)
    vi.advanceTimersByTime(10_000)
    flushSessions()
    expect(existsSync(datei(id))).toBe(false)
    expect(() => appendMessages(id, [msg(2)], null)).toThrow('nicht gefunden')
    const t = neu()
    appendMessages(t, [msg(1)], null)
    trashSession(t)
    vi.advanceTimersByTime(10_000)
    expect(existsSync(datei(t))).toBe(false)
    restoreSession(t)
    expect(getSession(t).messages).toHaveLength(1)
  })

  it('Schreiben scheitert: nichts geht verloren, der naechste Versuch kommt von selbst', () => {
    const id = neu()
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    h.fail = true
    appendMessages(id, [msg(1)], null)
    vi.advanceTimersByTime(12_000)
    appendMessages(id, [msg(2)], null)
    expect(platte(id).messages).toHaveLength(0)
    expect(getSession(id).messages).toHaveLength(2)
    h.fail = false
    vi.advanceTimersByTime(10_000)
    expect(platte(id).messages).toHaveLength(2)
    vi.restoreAllMocks()
  })

  it('Datei von aussen ersetzt (Datensicherung, anderes Programm): es gilt die neue Fassung', () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    flushSessions()
    expect(getSession(id).messages).toHaveLength(1)
    writeFileSync(datei(id), JSON.stringify({ ...platte(id), title: 'Von aussen', messages: [msg(1), msg(2), msg(3)] }))
    expect(getSession(id).title).toBe('Von aussen')
    expect(getSession(id).messages).toHaveLength(3)
  })

  it('Absturz des Hauptprozesses (unbehandelter Fehler): die letzten Nachrichten stehen in der Datei', async () => {
    vi.useRealTimers()
    const { build } = await import('esbuild')
    const out = join(h.dir, 'absturz.mjs')
    await build({
      stdin: {
        contents: `import { createSession, appendMessages } from ${JSON.stringify(join(__dirname, '../src/main/sessions.ts'))}
const s = createSession(process.argv[2], 'auto', 'm')
for (let i = 0; i < 5; i++) appendMessages(s.id, [{ role: 'assistant', content: 'Nachricht ' + i, createdAt: i + 1 }], null)
console.log(s.id)
setTimeout(() => { throw new Error('erfundener Absturz') }, 5)`,
        resolveDir: __dirname, loader: 'ts'
      },
      bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      plugins: [{ name: 'attrappe', setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'x' }))
        b.onLoad({ filter: /.*/, namespace: 'x' }, () => ({ contents: `export const app = { getPath: () => ${JSON.stringify(h.dir)}, on: () => undefined, whenReady: () => Promise.resolve() }; export const powerMonitor = { on: () => undefined }; export const nativeImage = {}`, loader: 'js' }))
      } }]
    })
    let ausgabe = ''
    try {
      ausgabe = execFileSync(process.execPath, [out, proj], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    } catch (e) {
      ausgabe = String((e as { stdout?: string }).stdout ?? '')
      expect((e as { status?: number }).status).not.toBe(0)
    }
    const id = ausgabe.trim().split('\n').at(-1)!
    expect((JSON.parse(readFileSync(join(h.dir, 'Forge', 'sessions', `${id}.json`), 'utf8')) as Session).messages).toHaveLength(5)
  })
})
