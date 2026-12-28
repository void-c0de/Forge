// Welle 55: grep bricht in grossen Ordnern sofort ab. (Das Einlaufen des Texts prueft seit Welle 74 test/w74-ausgabe-*.) Erfundene Daten.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { grepTool, setRipgrepPathForTest } from '../src/core/tools/grep'
import { DEFAULT_SETTINGS } from '../src/core/types'

const tmpDirs: string[] = []
afterEach(() => {
  setRipgrepPathForTest(undefined)
  while (tmpDirs.length) {
    try { rmSync(tmpDirs.pop()!, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

describe('Welle 55: grep-Hänger-Fix', () => {
  it('grep respektiert AbortSignal im Fallback sofort und durchsucht explizite .forge/tmp-Unterordner trotz .gitignore', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w55-grep-'))
    tmpDirs.push(dir)
    writeFileSync(join(dir, '.gitignore'), '.forge/\n')
    const gross = join(dir, '.forge', 'tmp', 'ausgabe', 'gross')
    mkdirSync(gross, { recursive: true })
    writeFileSync(join(gross, 'demo.txt'), 'eintrag v0, "beispiel.demo"\n')

    const res = await grepTool.run(
      { pattern: 'eintrag.*"beispiel\\.demo', path: '.forge/tmp/ausgabe/gross', glob: '*.txt', max_results: 10 },
      { cwd: dir, commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal }
    )
    expect(res.ok).toBe(true)
    expect(res.output).toContain('demo.txt:1:')

    // Abgebrochenes Signal im JS-Fallback kehrt sofort zurück
    setRipgrepPathForTest(null)
    const aborted = new AbortController()
    aborted.abort()
    const resAborted = await grepTool.run(
      { pattern: 'eintrag', path: '.forge/tmp/ausgabe/gross' },
      { cwd: dir, commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: aborted.signal }
    )
    expect(resAborted.ok).toBe(true)
    expect(resAborted.output).toBe('Keine Treffer.')
  })
})
