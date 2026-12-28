// Welle 28: Aenderungsprotokoll NEUIGKEITEN.json, Logik (src/core/neuigkeiten.ts), CI-Schritt (scripts/release-manifest.mjs
// --neuigkeiten), Workflows, Regel in CLAUDE.md und Hinweis im pre-push-Hook. Nur erfundene Testdaten (ausser der echten JSON-Datei,
// die geprueft wird).
import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { UpdateManifestSchema } from '../src/core/types'
import {
  NEWS, LATEST_NEWS_ID, NEWS_MAX_POINTS, NEWS_MANIFEST_MAX, parseNewsList, newerNews, newsHighlighted, newsToast, fmtNewsDate, type NewsEntry
} from '../src/core/neuigkeiten'
import { offerNews } from '../src/main/updater'

const root = resolve(import.meta.dirname, '..')
const raw = JSON.parse(readFileSync(join(root, 'NEUIGKEITEN.json'), 'utf8')) as { eintraege: Record<string, unknown>[] }

const e = (id: string, datum: string, titel = `Erfunden ${id}`): NewsEntry => ({ id, datum, titel, punkte: [`Punkt von ${id}`] })
const LIST = [e('w12', '2026-03-03'), e('w11', '2026-02-02'), e('w10', '2026-01-01')]

describe('NEUIGKEITEN.json ist gültig', () => {
  it('Pflichtfelder, höchstens 8 Punkte, eindeutige IDs', () => {
    expect(Array.isArray(raw.eintraege)).toBe(true)
    expect(raw.eintraege.length).toBeGreaterThanOrEqual(15)
    const ids = new Set<string>()
    for (const x of raw.eintraege) {
      expect(typeof x['id'], JSON.stringify(x)).toBe('string')
      expect(x['id']).toMatch(/^w\d+[a-z]?$/)
      expect(ids.has(x['id'] as string), `doppelte ID ${x['id']}`).toBe(false)
      ids.add(x['id'] as string)
      expect(x['datum']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(typeof x['titel']).toBe('string')
      expect((x['titel'] as string).trim().length).toBeGreaterThan(3)
      const p = x['punkte'] as unknown[]
      expect(Array.isArray(p)).toBe(true)
      expect(p.length).toBeGreaterThan(0)
      expect(p.length).toBeLessThanOrEqual(NEWS_MAX_POINTS)
      for (const s of p) { expect(typeof s).toBe('string'); expect((s as string).length).toBeLessThanOrEqual(400) }
    }
    // alles wird auch so eingebaut (nichts verworfen)
    expect(NEWS.length).toBe(raw.eintraege.length)
  })

  it('neueste zuerst: Datum fällt nie an, Wellen-Nummer fällt', () => {
    for (let i = 1; i < raw.eintraege.length; i++) {
      expect(String(raw.eintraege[i - 1]['datum']) >= String(raw.eintraege[i]['datum'])).toBe(true)
      const n = (x: Record<string, unknown>): number => Number(/^w(\d+)/.exec(String(x['id']))![1])
      expect(n(raw.eintraege[i - 1])).toBeGreaterThanOrEqual(n(raw.eintraege[i]))
    }
    expect(LATEST_NEWS_ID).toBe(String(raw.eintraege[0]['id']))
  })

  it('enthält die geforderten Wellen 18 bis 28', () => {
    const ids = raw.eintraege.map((x) => x['id'])
    for (const w of ['w18', 'w18b', 'w18c', 'w18d', 'w19', 'w20', 'w21', 'w22', 'w23', 'w24', 'w25', 'w25b', 'w26', 'w27', 'w28']) expect(ids).toContain(w)
  })
})

describe('Logik', () => {
  it('parseNewsList: kaputte Einträge und doppelte IDs fallen weg, Punkte gekürzt', () => {
    const list = parseNewsList({ eintraege: [
      e('w2', '2026-01-02'), { id: 'w2', titel: 'doppelt', punkte: ['x'] }, { id: '', titel: 'x', punkte: ['x'] }, { id: 'w1', titel: 'ohne Punkte', punkte: [] },
      { id: 'w0', datum: '2026-01-01', titel: 'Viele', punkte: Array.from({ length: 12 }, (_, i) => `P${i}`) }, 'Unsinn', null
    ] })
    expect(list.map((x) => x.id)).toEqual(['w2', 'w0'])
    expect(list[1].punkte).toHaveLength(NEWS_MAX_POINTS)
    expect(parseNewsList('kaputt')).toEqual([])
  })

  it('newerNews: alles vor der eigenen ID ist neu; unbekannte ID → Datum; ohne alles → alle', () => {
    expect(newerNews(LIST, 'w12').entries).toEqual([])
    expect(newerNews(LIST, 'w11').entries.map((x) => x.id)).toEqual(['w12'])
    expect(newerNews(LIST, 'w10').entries.map((x) => x.id)).toEqual(['w12', 'w11'])
    const byDate = newerNews(LIST, 'w9', '2026-01-15')
    expect(byDate.entries.map((x) => x.id)).toEqual(['w12', 'w11'])
    expect(byDate.olderOmitted).toBe(false)
    expect(newerNews(LIST, '', '').olderOmitted).toBe(true)
    expect(newerNews([], 'w1').entries).toEqual([])
  })

  it('Hervorhebung: an, solange die neueste nicht gesehen ist; Hinweis nur einmal', () => {
    expect(newsHighlighted('w28', undefined)).toBe(true)
    expect(newsHighlighted('w28', 'w27')).toBe(true)
    expect(newsHighlighted('w28', 'w28')).toBe(false)
    expect(newsToast('w28', 'w27', undefined)).toBe('Forge wurde aktualisiert – Neuigkeiten ansehen')
    expect(newsToast('w28', 'w27', 'w28')).toBeNull()
    expect(newsToast('w28', 'w28', undefined)).toBeNull()
    expect(newsToast('w28', undefined, undefined, 'Erfundener Titel')).toContain('Erfundener Titel')
    expect(fmtNewsDate('2026-10-18')).toBe('18.10.2026')
  })

  it('offerNews: Manifest mit Neuigkeiten → nur die neueren; altes Manifest → leer (Commit-Liste bleibt)', () => {
    const base = { schemaVersion: 1, platform: 'linux', build: 5, sha: 'b'.repeat(40), date: '', file: 'Forge.AppImage', size: 10, sha256: 'c'.repeat(64), changes: ['Commit X'], history: [] }
    const m = UpdateManifestSchema.parse({ ...base, neuigkeiten: { eintraege: LIST } })
    expect(offerNews(m, { id: 'w11', datum: '2026-02-02' }).news?.map((x) => x.id)).toEqual(['w12'])
    const old = UpdateManifestSchema.parse(base)
    expect(old.neuigkeiten).toBeUndefined()
    expect(offerNews(old, { id: 'w11', datum: '' }).news).toEqual([])
    // kaputtes Feld bricht das Manifest nicht
    expect(UpdateManifestSchema.parse({ ...base, neuigkeiten: 'kaputt' }).neuigkeiten).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
interface ManifestModule {
  readNews(path: string): { eintraege: NewsEntry[] } | null
  buildManifest(o: Record<string, unknown>): Record<string, unknown>
  main(argv: string[]): Promise<Record<string, unknown>>
  NEWS_MAX: number
}

describe('CI-Schritt: scripts/release-manifest.mjs --neuigkeiten', () => {
  it('liest das Protokoll, schreibt das Feld ins Manifest; fehlt die Datei, bleibt es weg', async () => {
    const mod = await import(pathToFileURL(join(root, 'scripts/release-manifest.mjs')).href) as ManifestModule
    expect(mod.NEWS_MAX).toBe(NEWS_MANIFEST_MAX)
    const dir = mkdtempSync(join(tmpdir(), 'forge-w28-'))
    try {
      const p = join(dir, 'neu.json')
      writeFileSync(p, JSON.stringify({ hinweis: 'x', eintraege: [e('w3', '2026-01-03'), { id: 'w3', titel: 'doppelt', punkte: ['x'] }, e('w2', '2026-01-02'), { id: 'kaputt' }] }))
      const news = mod.readNews(p)
      expect(news?.eintraege.map((x) => x.id)).toEqual(['w3', 'w2'])
      expect(mod.readNews(join(dir, 'fehlt.json'))).toBeNull()
      writeFileSync(join(dir, 'kaputt.json'), '{ nicht json')
      expect(mod.readNews(join(dir, 'kaputt.json'))).toBeNull()

      // ganzer Lauf wie in der CI (Datei + Manifest), Ergebnis vom Updater angenommen
      writeFileSync(join(dir, 'Forge.AppImage'), 'ERFUNDEN')
      execFileSync('git', ['init', '-q'], { cwd: dir })
      const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@users.noreply.github.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@users.noreply.github.com' }
      execFileSync('git', ['add', '-A'], { cwd: dir, env })
      execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Erfundener Commit'], { cwd: dir, env })
      const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()
      const out = join(dir, 'manifest.json')
      const m = await mod.main(['--platform', 'linux', '--file', join(dir, 'Forge.AppImage'), '--build', '7', '--sha', sha, '--out', out, '--cwd', dir, '--neuigkeiten', p])
      expect((m['neuigkeiten'] as { eintraege: NewsEntry[] }).eintraege[0].id).toBe('w3')
      const parsed = UpdateManifestSchema.parse(JSON.parse(readFileSync(out, 'utf8')))
      expect(offerNews(parsed, { id: 'w2', datum: '' }).news?.map((x) => x.id)).toEqual(['w3'])
      const without = await mod.main(['--platform', 'linux', '--file', join(dir, 'Forge.AppImage'), '--build', '8', '--sha', sha, '--out', out, '--cwd', dir])
      expect(without['neuigkeiten']).toBeUndefined()
      // die echte Datei des Repos ergibt ebenfalls ein gueltiges Feld
      expect(mod.readNews(join(root, 'NEUIGKEITEN.json'))?.eintraege[0].id).toBe(LATEST_NEWS_ID)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('alle drei Workflows geben das Protokoll an das Skript', () => {
    for (const f of ['windows.yml', 'linux.yml', 'android.yml']) {
      const y = readFileSync(join(root, '.github/workflows', f), 'utf8')
      expect(y, f).toMatch(/release-manifest\.mjs[^\n]*--neuigkeiten NEUIGKEITEN\.json/)
    }
  })
})

describe('Regel für künftige Wellen', () => {
  it('CLAUDE.md Regel 1 nennt NEUIGKEITEN.json', () => {
    const c = readFileSync(join(root, 'CLAUDE.md'), 'utf8')
    const r1 = c.slice(c.indexOf('1. **Stand immer festhalten.**'), c.indexOf('2. **Vor dem Arbeiten:**'))
    expect(r1).toContain('NEUIGKEITEN.json')
  })

  it('pre-push warnt nur (blockiert nicht), wenn STAND.md geändert ist, NEUIGKEITEN.json aber nicht', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w28-hook-'))
    const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@users.noreply.github.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@users.noreply.github.com' }
    const g = (...a: string[]): string => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' }).trim()
    try {
      g('init', '-q')
      writeFileSync(join(dir, 'a.txt'), '1')
      g('add', '-A'); g('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Basis')
      const base = g('rev-parse', 'HEAD')
      writeFileSync(join(dir, 'STAND.md'), 'erfunden')
      g('add', '-A'); g('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Nur Stand')
      const onlyStand = g('rev-parse', 'HEAD')
      const hook = join(root, '.githooks/pre-push')
      // Windows ohne sh im PATH: sh.exe von Git for Windows (neben cmd\git.exe) verwenden.
      const shell = (() => {
        try { execFileSync('sh', ['-c', 'true'], { encoding: 'utf8' }); return 'sh' } catch { /* kein sh im PATH */ }
        const gitExe = execFileSync('where.exe', ['git'], { encoding: 'utf8' }).split('\n')[0].trim()
        const candidate = join(dirname(dirname(gitExe)), 'bin', 'sh.exe')
        return existsSync(candidate) ? candidate : 'sh'
      })()
      const run = (local: string, remote: string): string => execFileSync(shell, [hook, 'origin'], { cwd: dir, env, encoding: 'utf8', input: `refs/heads/x ${local} refs/heads/x ${remote}\n` })
      expect(run(onlyStand, base)).toContain('HINWEIS')
      writeFileSync(join(dir, 'NEUIGKEITEN.json'), '{}')
      g('add', '-A'); g('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Mit Neuigkeiten')
      expect(run(g('rev-parse', 'HEAD'), base)).not.toContain('HINWEIS')
      // ohne STAND.md weiterhin abgelehnt
      writeFileSync(join(dir, 'b.txt'), '2')
      g('add', '-A'); g('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Ohne Stand')
      const head = g('rev-parse', 'HEAD')
      expect(() => run(head, g('rev-parse', 'HEAD~1'))).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
