// Welle 86, Gegenprobe zu Schritt 4 und 5: Grenzfaelle, die die ersten Tests nicht abdecken. Nur erfundene Testdaten, ohne Modell.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { dekodiere, kodiere } from '@core/tools/datei-text'
import { applyHunks, computeHunks } from '@core/diff/hunks'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import type { ToolContext } from '@core/types'

let cwd: string
let ctx: ToolContext
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w86g-'))
  ctx = { cwd, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal, readCache: new Map() }
})
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true })
})
const call = (name: string, args: Record<string, unknown>) => dispatchTool(name, args, ctx)
const bytes = (p: string) => readFile(join(cwd, p))

/** Fester Zufall (wiederholbar). */
function zufall(seed: number): () => number {
  let s = seed >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}

describe('Gegenprobe Schritt 4: Kodierung', () => {
  it('Lesen + Schreiben ergibt bei jeder erkannten Kodierung wieder genau dieselben Bytes (Zufallsbytes)', () => {
    const r = zufall(86)
    const koepfe = [[], [0xef, 0xbb, 0xbf], [0xff, 0xfe], [0xfe, 0xff]]
    let erkannt = 0
    for (let n = 0; n < 4000; n++) {
      const art = n % 5
      const len = Math.floor(r() * 40)
      const koerper = Array.from({ length: len }, () => {
        const x = r()
        if (art === 0) return Math.floor(r() * 256) // alles
        if (art === 1) return 0x20 + Math.floor(r() * 0x5f) // ASCII
        if (art === 2) return x < 0.5 ? 0 : Math.floor(r() * 256) // viele Nullbytes
        if (art === 3) return x < 0.8 ? 0x41 + Math.floor(r() * 26) : 0x80 + Math.floor(r() * 0x80) // Text mit hohen Bytes
        return x < 0.1 ? 0xd8 + Math.floor(r() * 8) : Math.floor(r() * 256) // Ersatzpaar-Haelften (UTF-16)
      })
      const buf = Buffer.from([...koepfe[Math.floor(r() * koepfe.length)]!, ...koerper])
      const d = dekodiere(buf)
      if (!d) continue
      erkannt++
      const zurueck = kodiere(d.text, d.kodierung)
      expect(typeof zurueck === 'string' ? zurueck : zurueck.toString('hex'), `Bytes ${buf.toString('hex')} als ${d.kodierung.art}`).toBe(buf.toString('hex'))
    }
    expect(erkannt).toBeGreaterThan(1500)
  })

  it('UTF-16 ohne BOM mit CRLF: eine Zeile aendern laesst alle anderen Bytes stehen', async () => {
    const vorher = Buffer.from('eins\r\nzwei\r\ndrei\r\n', 'utf16le')
    await writeFile(join(cwd, 'u.txt'), vorher)
    const r = await call('edit_file', { path: 'u.txt', old_text: 'zwei', new_content: 'ZWEI' })
    expect(r.ok).toBe(true)
    expect((await bytes('u.txt')).toString('hex')).toBe(Buffer.from('eins\r\nZWEI\r\ndrei\r\n', 'utf16le').toString('hex'))
  })

  it('UTF-8 mit BOM: write_file mit einem Inhalt, der selbst mit BOM beginnt, schreibt die BOM nur einmal', async () => {
    await writeFile(join(cwd, 'b.txt'), Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0a]))
    const r = await call('write_file', { path: 'b.txt', content: '\uFEFFneu\n' })
    expect(r.ok).toBe(true)
    expect((await bytes('b.txt')).toString('hex')).toBe(Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('neu\n')]).toString('hex'))
  })

  it('Windows-1252: nach read_file gelingt edit_file ueber Zeilennummern ohne Hash (Lesespeicher passt zur Kodierung)', async () => {
    await writeFile(join(cwd, 'alt.txt'), Buffer.from('Gr\u00f6\u00dfe\nzwei\ndrei\n', 'latin1'))
    const gelesen = await call('read_file', { path: 'alt.txt' })
    expect(gelesen.output).toContain('1|Gr\u00f6\u00dfe')
    const hash = /hash\(1-3\)=([0-9a-f]{8})/.exec(gelesen.output)?.[1]
    expect(hash).toBeTruthy()
    const r = await call('edit_file', { path: 'alt.txt', start_line: 1, end_line: 3, expected_hash: hash, new_content: 'Gr\u00f6\u00dfe\nZWEI\ndrei' })
    expect(r.ok).toBe(true)
    expect((await bytes('alt.txt')).toString('hex')).toBe(Buffer.from('Gr\u00f6\u00dfe\nZWEI\ndrei\n', 'latin1').toString('hex'))
  })
})

describe('Gegenprobe Schritt 4: Zeilenenden', () => {
  it('Zufall: nach edit_file und multi_edit sind alle Zeilen ausserhalb der Aenderung Byte fuer Byte wie vorher (samt Zeilenende)', async () => {
    const r = zufall(4)
    for (let n = 0; n < 150; n++) {
      const anzahl = 1 + Math.floor(r() * 8)
      const zeilen = Array.from({ length: anzahl }, (_, i) => `z${i}${r() < 0.15 ? '\r' : ''}`)
      const enden = zeilen.map((_, i) => (i === anzahl - 1 && r() < 0.4 ? '' : r() < 0.5 ? '\r\n' : '\n'))
      if (enden[anzahl - 1] === '') zeilen[anzahl - 1] = zeilen[anzahl - 1]!.replace(/\r$/, '')
      const vorher = zeilen.map((z, i) => z + enden[i]).join('')
      await writeFile(join(cwd, 'm.txt'), vorher)
      const start = 1 + Math.floor(r() * (anzahl + 1))
      const end = Math.min(anzahl, start - 1 + Math.floor(r() * 3))
      const neu = Array.from({ length: Math.floor(r() * 3) }, (_, i) => `neu${i}`)
      ctx.readCache = new Map()
      await call('read_file', { path: 'm.txt' })
      const args = { start_line: start, end_line: end, new_content: neu.join('\n') }
      const res = n % 2 ? await call('edit_file', { path: 'm.txt', ...args }) : await call('multi_edit', { path: 'm.txt', edits: [args] })
      const fall = `Fall ${n}: ${JSON.stringify(vorher)} Zeilen ${start}-${end} -> ${JSON.stringify(neu)}: ${res.output.split('\n')[0]}`
      expect(res.ok, fall).toBe(true)
      const nachher = (await bytes('m.txt')).toString()
      const davor = zeilen.slice(0, start - 1).map((z, i) => z + enden[i]).join('')
      const danach = zeilen.slice(end).map((z, i) => z + enden[end + i]).join('')
      // Reicht die Aenderung bis ans Dateiende, richtet sich der Umbruch der letzten verbleibenden Zeile danach, ob die Datei
      // vorher mit einem Umbruch endete (wie bisher) - alles davor bleibt gleich
      const bisEnde = end >= anzahl
      expect(nachher.startsWith(bisEnde ? davor.replace(/\r?\n$/, '') : davor), fall + ' -> ' + JSON.stringify(nachher)).toBe(true)
      expect(nachher.endsWith(danach), fall + ' -> ' + JSON.stringify(nachher)).toBe(true)
      expect(nachher.split('\n').length, fall).toBeLessThanOrEqual(vorher.split('\n').length + neu.length + 1)
      for (const z of neu) expect(nachher, fall).toContain(z)
    }
  })

  it('write_file auf eine CRLF-Datei: das Ergebnis nennt, dass die Zeilenenden CRLF geblieben sind', async () => {
    await writeFile(join(cwd, 'skript.sh'), 'echo eins\r\necho zwei\r\n')
    const r = await call('write_file', { path: 'skript.sh', content: 'echo eins\necho zwei\n' })
    expect(r.ok).toBe(true)
    expect((await bytes('skript.sh')).toString()).toBe('echo eins\r\necho zwei\r\n')
    expect(r.output).toMatch(/^geschrieben: skript\.sh \(2 Zeilen\)/)
    expect(r.output).toContain('CRLF')
    // ohne Umstellung bleibt die Ausgabe wie bisher
    await writeFile(join(cwd, 'lf.txt'), 'a\nb\n')
    expect((await call('write_file', { path: 'lf.txt', content: 'a\nc\n' })).output).toBe('geschrieben: lf.txt (2 Zeilen)')
  })

  it('applyHunks, Zufall: alle Bloecke = neuer Text, keiner = alter Text; Teilmengen behalten das Zeilenende jeder uebernommenen Zeile', () => {
    const r = zufall(5)
    for (let n = 0; n < 300; n++) {
      const mach = (): string => Array.from({ length: 1 + Math.floor(r() * 30) }, (_, i) => `z${Math.floor(r() * 6) ? i : 'x' + Math.floor(r() * 9)}${r() < 0.3 ? '\r\n' : '\n'}`).join('')
      const alt = mach()
      const neu = mach()
      const hunks = computeHunks(alt, neu)
      if (hunks.length < 2) continue
      const ok = hunks.filter(() => r() < 0.5).map((h) => h.id)
      const aus = applyHunks(alt, neu, ok)
      if (ok.length === hunks.length) expect(aus).toBe(neu)
      if (ok.length === 0) expect(aus).toBe(alt)
      // jede Zeile des Ergebnisses kommt samt Zeilenende im alten oder im neuen Text vor
      const quelle = new Set([...alt.match(/[^\n]*\n/g) ?? [], ...neu.match(/[^\n]*\n/g) ?? []])
      for (const z of aus.match(/[^\n]*\n/g) ?? []) expect(quelle.has(z), `Fall ${n}: ${JSON.stringify(z)}`).toBe(true)
    }
  })
})

let hasGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hasGit = false }
const g = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-w86g-repo-'))
  g(dir, 'init', '-q', '-b', 'haupt')
  g(dir, 'config', 'user.name', 'Test Person')
  g(dir, 'config', 'user.email', 'test@beispiel.de')
  g(dir, 'config', 'commit.gpgsign', 'false')
  g(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, 'a.txt'), 'eins\n')
  g(dir, 'add', '.')
  g(dir, 'commit', '-q', '-m', 'Start')
  return dir
}

describe.skipIf(!hasGit)('Gegenprobe Schritt 5b: Rueckweg nach Absturz nimmt keine fremde Arbeit mit', () => {
  const daten = (): string => join(mkdtempSync(join(tmpdir(), 'forge-w86g-git-')), 'git-checkpoints')

  it('alter abgebrochener Auftrag, danach ein weiterer Auftrag im selben Ordner: der alte bleibt gesperrt', async () => {
    const repo = makeRepo()
    const dir = daten()
    const store = new GitCheckpointStore(() => dir)
    expect(await store.begin('lauf-alt', repo)).toBe(true)
    writeFileSync(join(repo, 'a.txt'), 'vom alten Auftrag\n') // Absturz: kein finish
    await new Promise((r) => setTimeout(r, 30))
    expect(await store.begin('lauf-spaeter', repo)).toBe(true)
    writeFileSync(join(repo, 'spaeter.txt'), 'Arbeit des spaeteren Auftrags\n')
    store.finish('lauf-spaeter', { green: true, task: 'spaeter' })
    await store.get('lauf-spaeter')
    const neu = new GitCheckpointStore(() => dir)
    expect(await neu.startup()).toEqual([])
    await expect(neu.undo('lauf-alt')).rejects.toThrow(/fehlt der Stand danach/)
    expect(readFileSync(join(repo, 'spaeter.txt'), 'utf8')).toBe('Arbeit des spaeteren Auftrags\n')
  })

  it('seit dem Absturz wurde committet oder der Zweig gewechselt: bleibt gesperrt', async () => {
    for (const fall of ['commit', 'zweig'] as const) {
      const repo = makeRepo()
      const dir = daten()
      const store = new GitCheckpointStore(() => dir)
      expect(await store.begin('lauf-alt', repo)).toBe(true)
      writeFileSync(join(repo, 'a.txt'), 'vom alten Auftrag\n') // Absturz: kein finish
      g(repo, 'add', '.')
      g(repo, 'commit', '-q', '-m', 'von Hand gesichert')
      if (fall === 'zweig') {
        g(repo, 'checkout', '-q', '-b', 'anderes')
        writeFileSync(join(repo, 'nur-hier.txt'), 'Arbeit auf dem anderen Zweig\n')
      } else writeFileSync(join(repo, 'hand.txt'), 'spaeter von Hand\n')
      const neu = new GitCheckpointStore(() => dir)
      expect(await neu.startup(), fall).toEqual([])
      await expect(neu.undo('lauf-alt')).rejects.toThrow(/fehlt der Stand danach/)
    }
  })

  it('Ordner des Auftrags gibt es nicht mehr: der Start aendert die Checkpoint-Datei nicht (kein neues Datum)', async () => {
    const repo = makeRepo()
    const dir = daten()
    const store = new GitCheckpointStore(() => dir)
    expect(await store.begin('lauf-weg', repo)).toBe(true)
    const datei = join(dir, 'lauf-weg.json')
    const vorher = readFileSync(datei, 'utf8')
    await rm(repo, { recursive: true, force: true })
    await new Promise((r) => setTimeout(r, 30))
    const { statSync } = await import('node:fs')
    const mtime = statSync(datei).mtimeMs
    expect(await new GitCheckpointStore(() => dir).startup()).toEqual([])
    expect(readFileSync(datei, 'utf8')).toBe(vorher)
    expect(statSync(datei).mtimeMs).toBe(mtime)
    expect(existsSync(datei)).toBe(true)
  })
})
