// Welle 89 (Gegenprobe zu Schritt 14, Nachmessung „zwei mögliche Stellen“): Grenzfälle der Entscheidung nach Inhalt und Form (tools/zwei-stellen.ts).
// Ausschließlich frei erfundene Testdaten (Regel 5a).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { ReadLedger } from '@core/context/read-ledger'
import { waehleStelle, zeilenNaehe } from '@core/tools/zwei-stellen'
import type { ToolContext } from '@core/types'

let cwd: string
beforeAll(async () => { cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89z-')) })
afterAll(async () => { await rm(cwd, { recursive: true, force: true }) })

/** Ein Lauf: Datei anlegen, ganz lesen; ruf = ein Werkzeug-Aufruf (jeder in einer neuen Antwort, außer gleicheAntwort). */
async function lauf(name: string, zeilen: string[], eol = '\n'): Promise<{ ruf: (tool: string, args: Record<string, unknown>, gleicheAntwort?: boolean) => Promise<{ ok: boolean; output: string }>; lies: () => Promise<string[]>; h: string }> {
  const abs = join(cwd, name)
  await writeFile(abs, zeilen.join(eol) + eol, 'utf8')
  const ctx = { cwd, commandTimeoutSec: 15, maxOutputLines: 400, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger: new ReadLedger() } as ToolContext
  ctx.readLedger!.setContextCheck(() => true)
  let antwort = 0
  let aufruf = 0
  const ruf = async (tool: string, args: Record<string, unknown>, gleicheAntwort = false): Promise<{ ok: boolean; output: string }> => {
    if (!gleicheAntwort) antwort++
    ctx.readLedger!.current = { callId: `${name}-${++aufruf}`, step: antwort, antwort }
    return dispatchTool(tool, { path: name, ...args }, ctx)
  }
  const lies = async (): Promise<string[]> => (await readFile(abs, 'utf8')).split(eol).slice(0, -1)
  const h = new RegExp(`^hash\\(1-${zeilen.length}\\)=([0-9a-f]{8})`, 'm').exec((await ruf('read_file', {})).output)![1]!
  return { ruf, lies, h }
}

const DIENST = [
  "import { start } from './server'",
  '',
  'export async function reboot(server: Server, port: number): Promise<void> {',
  '  if (port > 0) {',
  '    await start(server, port)',
  '    log(port)',
  '    count += 1',
  '  } else {',
  '    start(server)',
  '  }',
  '}',
  '',
  'export function boot(server: Server, ready: boolean): void {',
  '  const port = 8080',
  '  if (ready) {',
  '    start(server)',
  '  }',
  '  report(port)',
  '}'
]
const KOPF = Array.from({ length: 10 }, (_, i) => `// Hinweis ${i + 1} zum Dienst`)

describe('w89 Gegenprobe: zwei mögliche Stellen', () => {
  it('w89: eine wörtlich übernommene Zeile, die mehrfach in der Datei steht, verliert nicht gegen eine nur ähnliche Zeile der anderen Stelle', async () => {
    const f = await lauf('dienst.ts', DIENST)
    // Antwort 1: oben 10 Zeilen dazu -> alles rutscht um +10
    expect((await f.ruf('edit_file', { start_line: 1, end_line: 1, expected_hash: f.h, new_content: [...KOPF, DIENST[0]].join('\n') })).ok).toBe(true)
    const stand = [...KOPF, ...DIENST]
    // Antwort 2, alte Nummern: das „if (ready)“ um start(server) soll weg (Zeilen 15-17 der Anzeige, jetzt 25-27), die Einrückung bleibt stehen.
    // In 15-17 steht jetzt „await start(server, port)“ mit zwei weiteren Zeilen - ähnlich, aber nicht gemeint.
    const r = await f.ruf('edit_file', { start_line: 15, end_line: 17, expected_hash: f.h, new_content: '    start(server)' })
    const nach = await f.lies()
    expect(nach.slice(14, 17), r.output).toEqual(stand.slice(14, 17)) // die fremden Zeilen bleiben
    if (r.ok) expect(nach).toEqual([...stand.slice(0, 24), '    start(server)', ...stand.slice(27)])
    else expect(r.output).toContain('kann zwei Stellen meinen')
  })

  it('w89: eigene Änderung noch einmal anfassen (aus 2 Zeilen wurden 3) - die Ankündigung folgt den Hinweisen, die Wiederholung verdoppelt keine Zeile', async () => {
    const zeilen = Array.from({ length: 30 }, (_, i) => (i % 5 === 4 ? '' : `const wert${i} = berechne(${i})`))
    const f = await lauf('nochmal.ts', zeilen)
    expect((await f.ruf('edit_file', { start_line: 11, end_line: 12, expected_hash: f.h, new_content: 'const anders = 1\nconst mehr = 2\nconst wert11 = berechne(11)' })).ok).toBe(true)
    // das Modell fasst „seine“ Zeilen 11-12 der Anzeige noch einmal an (jetzt 11-13); new_content endet auf der Zeile, die nur dort steht
    const args = { start_line: 11, end_line: 12, expected_hash: f.h, new_content: 'const wert10 = berechne(99)\nconst wert11 = berechne(11)' }
    const erst = await f.ruf('edit_file', args)
    expect(erst.ok).toBe(false)
    expect(erst.output).toContain('Stelle 1 – was damals 11-12 war, jetzt 11-13 (derselbe Aufruf noch einmal ändert diese Stelle):')
    expect(erst.output).toContain('Stelle 2 – was jetzt 11-12 ist:')
    const zweit = await f.ruf('edit_file', args)
    expect(zweit.ok, zweit.output).toBe(true)
    expect(await f.lies()).toEqual([...zeilen.slice(0, 10), 'const wert10 = berechne(99)', 'const wert11 = berechne(11)', ...zeilen.slice(12)])
  })

  it('w89: sehr lange Zeilen (eine Zeile mit zehntausenden Zeichen) halten die Entscheidung nicht auf', () => {
    const lang = (s: number): string => Array.from({ length: 5000 }, (_, i) => `w${(i * 7 + s) % 5000}=f(${i})`).join(';')
    const lines = ['a', 'b', lang(1), lang(2), lang(3), 'c', 'd']
    const t = Date.now()
    const w = waehleStelle(lines, [lang(1).replace('w8=', 'neu=')], { start: 3, end: 3 }, { start: 4, end: 4 })
    expect(Date.now() - t).toBeLessThan(1500) // vorher rund 7 Sekunden, bei 400 000 Zeichen Minuten (und das zweimal: Erlaubnis-Karte und Ausführung)
    expect(w.sicher).toBe(null)
  })

  it('w89: Nähe zweier Zeilen mit sehr langen Wörtern läuft nicht über', () => {
    const a = `${'x'.repeat(40_000)} ${'y'.repeat(40_000)}`
    expect(zeilenNaehe(a, `${a} z`)).toBeGreaterThan(0.99)
  })
})
