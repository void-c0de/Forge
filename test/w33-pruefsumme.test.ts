// Welle 33 Punkt 5: Befund "Prüftest wurde nach dem Anlegen verändert (Prüfsumme stimmt nicht)".
// Ursache belegt: Der Schreibschutz sperrte nur Befehle, die .forge/pruefer NENNEN. Ein Formatierer ueber das ganze Projekt
// (run_command "black ." / onFinish-Hook "prettier --write .") schrieb die Prueftests trotzdem um. Hier simuliert ein kleines
// Node-Skript einen solchen Formatierer (erfundene Testdaten, kein echtes Werkzeug noetig).
import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '../src/core/tools/registry'
import { writeBlindTests } from '../src/core/verify/blind-tester'
import { fileIntact, prueferGuard, readManifest, sha256, testHash, writeManifest } from '../src/core/verify/pruefer-guard'
import { runPrueferTests } from '../src/core/verify/pruefer-run'
import { createHookRunner } from '../src/core/hooks'
import type { ProjectProfile, ToolContext } from '../src/core/types'

const ctx = (cwd: string): ToolContext => ({ cwd, commandTimeoutSec: 20, maxOutputLines: 50, verifyCommand: null, signal: new AbortController().signal })
const profile = { languages: ['python'], kind: 'library', entryPoints: [], testFrameworks: [] } as unknown as ProjectProfile

/** Projekt mit zwei Prueftests und einem "Formatierer", der rekursiv ALLE .py-Dateien umschreibt (wie "black ."). */
function setup(): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w33-'))
  writeFileSync(join(d, 'app.py'), "x = 'a'\n")
  writeBlindTests(d, 'Erfundene Aufgabe', [
    { name: 'test_a.py', content: "assert 'a' == 'a'\n" },
    { name: 'test_b.py', content: "assert 'b' == 'b'\n" }
  ])
  writeFileSync(
    join(d, 'fmt.cjs'),
    `const fs=require('fs'),p=require('path');(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=p.join(d,e.name);if(e.isDirectory())w(f);else if(f.endsWith('.py'))fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(/'/g,'"'))}})(process.argv[2])`
  )
  return d
}

describe('Welle 33: Prüfsummen-Befund', () => {
  it('Ursache: ein Formatierer über das ganze Projekt geht am Schreibschutz vorbei und ändert die Prüftests', async () => {
    const d = setup()
    // Der Befehl nennt .forge/pruefer nicht - der Schreibschutz greift nicht (das war die Luecke)
    expect(prueferGuard({ name: 'run_command', kind: 'exec' }, { command: 'node fmt.cjs .' }, d)).toBeNull()
    const before = readFileSync(join(d, '.forge/pruefer/test_a.py'), 'utf8')
    const r = await dispatchTool('run_command', { command: 'node fmt.cjs .' }, ctx(d))
    expect(r.ok).toBe(true)
    // Der Projektcode wurde formatiert ...
    expect(readFileSync(join(d, 'app.py'), 'utf8')).toBe('x = "a"\n')
    // ... die Prueftests hat Forge sofort zurueckgeschrieben und den Verursacher vermerkt
    expect(readFileSync(join(d, '.forge/pruefer/test_a.py'), 'utf8')).toBe(before)
    expect(r.output).toContain('Prüftests in .forge/pruefer/ verändert (test_a.py, test_b.py)')
    expect(readManifest(d)?.changedBy?.['test_a.py']).toBe('run_command „node fmt.cjs .“')
    const res = await runPrueferTests(d, profile, { projectChecks: false, exec: async () => ({ code: 0, output: 'ok', timedOut: false, durationMs: 1 }) })
    expect(res.filter((x) => x.status === 'manipuliert')).toEqual([])
  })

  it('Hook onFinish (Formatierer aus forge.json) ändert die Prüftests nicht mehr', async () => {
    const d = setup()
    const runner = createHookRunner({ onFinish: [{ command: 'node fmt.cjs .' }] }, d)
    const [h] = await runner.onFinish(['app.py'])
    expect(h!.ok).toBe(true)
    expect(readFileSync(join(d, 'app.py'), 'utf8')).toBe('x = "a"\n')
    expect(fileIntact(d, 'test_a.py', readManifest(d))).toBe(true)
    expect(readManifest(d)?.changedBy?.['test_b.py']).toContain('Hook onFinish')
  })

  it('kann nicht zurückgeschrieben werden (z. B. Hintergrundprozess): Bericht nennt den Verursacher', async () => {
    const d = setup()
    const m = readManifest(d)!
    writeManifest(d, { ...m, changedBy: { 'test_a.py': 'run_background „npm run format:watch“' } })
    writeFileSync(join(d, '.forge/pruefer/test_a.py'), 'assert True\n')
    const res = await runPrueferTests(d, profile, { projectChecks: false, exec: async () => ({ code: 0, output: 'ok', timedOut: false, durationMs: 1 }) })
    const a = res.find((x) => x.file.endsWith('test_a.py'))!
    expect(a.status).toBe('manipuliert')
    expect(a.reason).toContain('Verändert durch: run_background „npm run format:watch“')
  })

  it('BOM, CRLF und Leerzeilen am Ende zählen nicht als Änderung; ältere Manifeste gelten weiter', () => {
    const d = setup()
    const p = join(d, '.forge/pruefer/test_a.py')
    writeFileSync(p, "﻿assert 'a' == 'a'\r\n\r\n")
    expect(fileIntact(d, 'test_a.py', readManifest(d))).toBe(true)
    // echte Aenderung bleibt erkannt
    writeFileSync(p, "assert 'a' == 'b'\n")
    expect(fileIntact(d, 'test_a.py', readManifest(d))).toBe(false)
    // Manifest vor Welle 33 (nur Zeilenenden vereinheitlicht bzw. rohe Pruefsumme)
    writeFileSync(p, 'x = 1\n\n')
    const m = readManifest(d)!
    writeManifest(d, { ...m, files: { ...m.files, 'test_a.py': sha256('x = 1\n\n') } })
    expect(fileIntact(d, 'test_a.py', readManifest(d))).toBe(true)
    expect(testHash('a\n')).toBe(testHash('a\r\n\n'))
  })
})
