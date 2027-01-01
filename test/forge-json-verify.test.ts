// Kein Pruefbefehl / forge.json: einheitlicher Hinweis, Freigabe der Modell-forge.json gilt sofort im selben Lauf, praezise Fehler
// bei ungueltigem Inhalt, gruenes verify target als Nachweis, Erkennung von Build-Skripten (nur Vorschlag), Forge-Handbuch
// (search_docs source="forge") und Abgleich Handbuch <-> Schema. Nur erfundene Testprojekte in Temp-Ordnern.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { buildProjektBlock, buildSystemPrompt } from '@core/prompts/system'
import { NO_VERIFY_MSG } from '@core/tools/verify'
import { dispatchTool, ALL_TOOLS } from '@core/tools/registry'
import { checkForgeJsonText, suggestVerifyCommand, isBuildOrTestCommand, FORGE_JSON_SCHEMA_TEXT } from '@core/verify/detect'
import { searchHandbook, HANDBOOK_FILES } from '@core/tools/handbook'
import {
  ForgeProjectConfigSchema, ForgeHooksSchema, HOOK_EVENTS, HARNESS_NO_VERIFY_NOTE, NO_VERIFY_HELP, NO_VERIFY_PROMPT, FORGE_JSON_VERIFY_FORMAT,
  type RunEvent, type RunOptions, type ToolContext
} from '@core/types'

let srv: MockServer | undefined
let cwd: string
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-fjv-'))
  await writeFile(join(cwd, 'main.txt'), 'alt\n')
  // erfundenes "Build-Skript": gruen, wenn main.txt "neu" enthaelt
  await writeFile(join(cwd, 'build-skript'), `const f=require('fs').readFileSync('main.txt','utf8');if(!f.includes('neu')){console.error('BUILD FEHLER');process.exit(2)}console.log('build ok')\n`)
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `fjv-${++n}`, sessionId: 's-fjv', cwd, mode: 'auto', messages: [], userInput: 'Baue das erfundene Projekt.', maxToolRounds: 20,
    commandTimeoutSec: 20, maxOutputLines: 80, compressThresholdPct: 90, verifyCommand: undefined, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}
const done = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const results = (ev: RunEvent[], name: string) => ev.filter((e) => e.type === 'tool_result' && e.name === name) as Extract<RunEvent, { type: 'tool_result' }>[]
const verifies = (ev: RunEvent[]) => ev.filter((e) => e.type === 'verify_result') as Extract<RunEvent, { type: 'verify_result' }>[]
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ cwd, commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, ...over })

describe('Kein Pruefbefehl: ein einheitlicher Hinweis', () => {
  it('verify NEUTRAL, Systemprompt und verify-jetzt nennen dasselbe Format und die Freigabe', async () => {
    expect(HARNESS_NO_VERIFY_NOTE).toContain(NO_VERIFY_HELP)
    expect(NO_VERIFY_HELP).toContain(FORGE_JSON_VERIFY_FORMAT)
    expect(NO_VERIFY_HELP).toContain('erst nach Freigabe')
    expect(NO_VERIFY_HELP).toContain('verify target=')
    expect(NO_VERIFY_HELP).toContain('propose_verify') // Vorschlag statt Hand-forge.json
    expect(NO_VERIFY_HELP).toMatch(/^So gehst du vor/) // Anleitung, keine Beschwerde
    expect(NO_VERIFY_HELP).not.toMatch(/KEINE forge\.json/)
    const sys = buildProjektBlock('/x', null) // Welle 95: der Satz steht in „[Harness] Projekt …“
    expect(sys).toContain(`Prüfbefehl: ${NO_VERIFY_PROMPT}`)
    expect(NO_VERIFY_PROMPT).toContain('verify target=')
    expect(NO_VERIFY_PROMPT).toContain('propose_verify')
    expect(buildSystemPrompt()).toBe(buildSystemPrompt()) // statisch
    expect(NO_VERIFY_MSG).toContain('Einstellungen → Verhalten → Prüfbefehl') // liest der Benutzer
    const r = await dispatchTool('verify', {}, ctx())
    expect(r.output.startsWith('VERIFY NEUTRAL')).toBe(true)
    expect(r.output).toContain(HARNESS_NO_VERIFY_NOTE)
  })

  it('erkanntes Build-Skript steht als unbestaetigter Vorschlag im NEUTRAL-Hinweis', async () => {
    await writeFile(join(cwd, process.platform === 'win32' ? 'build.bat' : 'build.sh'), 'echo bau\n')
    const r = await dispatchTool('verify', {}, ctx())
    expect(r.output).toContain('Erkannt, nicht bestätigt: ')
    expect(r.output).toContain(process.platform === 'win32' ? 'verify target="build.bat"' : 'verify target="sh build.sh"')
  })
})

describe('Erkennung von Build-Skripten (nur Vorschlag)', () => {
  it('build.bat/.cmd/.ps1, *.sln (Windows), build.sh, gradlew (Linux), sonst g++', async () => {
    await writeFile(join(cwd, 'main.cpp'), 'int main(){}\n')
    expect(suggestVerifyCommand(cwd, true)).toBe('g++ -fsyntax-only "main.cpp"')
    await writeFile(join(cwd, 'Spiel.sln'), '')
    expect(suggestVerifyCommand(cwd, true)).toBe('msbuild "Spiel.sln" /m /v:minimal')
    await writeFile(join(cwd, 'build.ps1'), '')
    expect(suggestVerifyCommand(cwd, true)).toBe('powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1')
    await writeFile(join(cwd, 'Build.bat'), '')
    expect(suggestVerifyCommand(cwd, true)).toBe('Build.bat')
    expect(suggestVerifyCommand(cwd, false)).toBe("g++ -fsyntax-only 'main.cpp'")
    await writeFile(join(cwd, 'gradlew'), '')
    expect(suggestVerifyCommand(cwd, false)).toBe('sh gradlew build')
    await writeFile(join(cwd, 'build.sh'), '')
    expect(suggestVerifyCommand(cwd, false)).toBe('sh build.sh')
  })

  it('Build-/Testbefehle erkennen (verify target als Nachweis), Trivialbefehle nicht', () => {
    for (const c of ['build.bat', 'cmd /c build.cmd', 'sh build.sh', 'make', 'cmake --build build', 'msbuild "A.sln"', 'g++ -c main.cpp', 'node build.js', 'python -m pytest -q', 'cargo test', 'npm run build']) {
      expect(isBuildOrTestCommand(c), c).toBe(true)
    }
    for (const c of ['echo ok', 'exit 0', 'dir', 'ls -la', 'true', '']) expect(isBuildOrTestCommand(c), c).toBe(false)
  })
})

describe('forge.json-Inhalt pruefen', () => {
  it('gueltig: {"verify": "..."}; ungueltig mit exaktem Format', () => {
    expect(checkForgeJsonText('{"verify": "build.bat"}', { requireVerify: true })).toMatchObject({ ok: true, config: { verify: 'build.bat' } })
    const bad = ['{"verify": {"command": "build.bat"}}', '{"verify": ["build.bat"]}', '{"build": "build.bat"}', 'verify=build.bat', '[]', '{}', '{"verify": "x", "hooks": {"nachher": ["y"]}}']
    for (const t of bad) {
      const r = checkForgeJsonText(t, { requireVerify: true })
      expect(r.ok, t).toBe(false)
      if (!r.ok) expect(r.error).toContain(FORGE_JSON_SCHEMA_TEXT)
    }
    expect(checkForgeJsonText('{}').ok).toBe(true) // ohne requireVerify: leere forge.json erlaubt
  })
})

describe('forge.json des Modells: Freigabe gilt sofort im selben Lauf', () => {
  it('write_file forge.json -> Freigabe -> naechstes verify nutzt den Befehl (ROT, dann GRUEN)', async () => {
    const asked: string[] = []
    const ev = await run([
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'forge.json', content: '{"verify": "node build-skript"}' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Prüfbefehl: node build-skript → grün' }
    ], { askPermission: async (c) => { asked.push(String(c.arguments.path)); return true } })
    expect(asked).toEqual(['forge.json'])
    expect(JSON.parse(readFileSync(join(cwd, 'forge.json'), 'utf8'))).toEqual({ verify: 'node build-skript' })
    const w = results(ev, 'write_file')[0]
    expect(w.output).toContain('forge.json freigegeben: Prüfbefehl „node build-skript“ gilt ab sofort')
    const v = verifies(ev)
    expect(v.map((x) => [x.ok, !!x.neutral, x.command])).toEqual([[true, true, ''], [false, false, 'node build-skript'], [true, false, 'node build-skript']])
    expect(results(ev, 'verify')[1].output).toMatch(/^VERIFY ROT \(exit 2\)/)
    expect(done(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    // Hinweis an den Benutzer nennt den Befehl
    expect(ev.some((e) => e.type === 'error' && /Prüfbefehl: node build-skript/.test(e.message) && /sofort in diesem Lauf/.test(e.message))).toBe(true)
  })

  it('fragt auch dann, wenn Dateiaenderungen fuer diesen Auftrag schon erlaubt sind: die Datei bestimmt, welcher Befehl laeuft', async () => {
    const immer: [string, boolean][] = []
    await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'forge.json', content: '{"verify": "node build-skript"}' } }] },
      { content: 'Fertig.' }
    ], { mode: 'manual', askPermission: async (c, o) => { immer.push([String(c.arguments.path), o?.immer === true]); return true } })
    expect(immer.slice(0, 2)).toEqual([['main.txt', false], ['forge.json', true]])
  })

  it('ungueltiger Inhalt: keine Rueckfrage, nichts geschrieben, Fehler mit exaktem Format', async () => {
    const asked: string[] = []
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'forge.json', content: '{"verify": {"command": "node build-skript"}}' } }] },
      { content: 'Ich frage den Benutzer.' }
    ], { askPermission: async (c) => { asked.push(c.name); return true } })
    expect(asked).toEqual([])
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    const w = results(ev, 'write_file')[0]
    expect(w.ok).toBe(false)
    expect(w.output).toContain('forge.json ungültig: "verify"')
    expect(w.output).toContain(FORGE_JSON_VERIFY_FORMAT)
  })

  it('abgelehnt: kein Pruefbefehl, verify bleibt NEUTRAL', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'forge.json', content: '{"verify": "node build-skript"}' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'Erledigt.' }
    ], { askPermission: async () => false })
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    expect(verifies(ev).every((x) => x.neutral)).toBe(true)
  })
})

describe('ohne Pruefbefehl: gruenes verify target (Build/Test) ist der Nachweis', () => {
  it('Aenderung -> verify target="node build-skript" gruen -> Abschluss ohne Auto-Verify', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: { target: 'node build-skript' } }] },
      { content: '## Fertig' }
    ])
    const vr = results(ev, 'verify')
    expect(vr).toHaveLength(1) // kein Auto-Verify (NEUTRAL) danach
    expect(vr[0].output).toMatch(/^VERIFY ZIEL GRÜN: node build-skript/)
    expect(vr[0].output).toContain('zählt als Nachweis für den Abschluss')
    expect(done(ev)).toMatchObject({ status: 'success' })
  })

  it('mit Pruefbefehl ersetzt verify target weiterhin nicht das volle verify', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: { target: 'node build-skript' } }] },
      { content: '## Fertig' }
    ], { verifyCommand: 'node build-skript' })
    expect(results(ev, 'verify')).toHaveLength(2) // Ziel + Auto-Verify
    expect(results(ev, 'verify')[0].output).not.toContain('zählt als Nachweis')
  })
})

describe('Forge-Handbuch (docs/llm) ueber search_docs', () => {
  it('source="forge" liefert das forge.json-Schema; ohne Wissensquellen Rueckfall aufs Handbuch', async () => {
    const r = await dispatchTool('search_docs', { query: 'forge.json verify format', source: 'forge' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toMatch(/^1\. Forge-Handbuch\/forge-json\.md:\d+-\d+ \(Score 1,00\)/)
    expect(r.output).toContain('"verify": "<befehl>"')
    const fb = await dispatchTool('search_docs', { query: 'forge.json hooks' }, ctx())
    expect(fb.ok).toBe(true)
    expect(fb.output).toContain('keine Wissensquellen konfiguriert')
    expect(fb.output).toContain('Forge-Handbuch/forge-json.md')
    const none = await dispatchTool('search_docs', { query: 'zzqq_nirgends', source: 'forge' }, ctx())
    expect(none.ok).toBe(false)
    expect(none.output).toContain('Themen:')
    expect(searchHandbook('VERIFY ZEITLIMIT')[0].file).toBe('verify.md')
  })

  it('dokumentierte forge.json-Schluessel = im Code gelesene Schluessel (kein Auseinanderlaufen)', () => {
    const md = HANDBOOK_FILES['forge-json.md']
    const block = /```json\r?\n([\s\S]*?)```/.exec(md)![1]
    const doc = JSON.parse(block) as Record<string, unknown>
    const top = Object.keys(ForgeProjectConfigSchema.shape).sort()
    expect(Object.keys(doc).sort()).toEqual(top)
    const tiersSchema = (ForgeProjectConfigSchema.shape.tiers as unknown as { unwrap(): { shape: Record<string, unknown> } }).unwrap()
    expect(Object.keys(doc.tiers as object).sort()).toEqual(Object.keys(tiersSchema.shape).sort())
    expect(Object.keys(doc.hooks as object).sort()).toEqual([...HOOK_EVENTS].sort())
    expect(Object.keys(ForgeHooksSchema.shape).sort()).toEqual([...HOOK_EVENTS].sort())
    // Hook-Eintrag: Objekt-Schluessel im Beispiel = Schema des Eintrags (das Schema akzeptiert genau sie)
    const entry = (doc.hooks as Record<string, unknown[]>).afterEdit.find((x) => typeof x === 'object') as Record<string, unknown>
    expect(ForgeHooksSchema.strict().safeParse(doc.hooks).success).toBe(true)
    expect(ForgeProjectConfigSchema.strict().safeParse(doc).success).toBe(true)
    for (const k of Object.keys(entry)) expect(md).toContain(`\`${k}\``)
    expect(checkForgeJsonText(block).ok).toBe(true)
    // Fehlertext und Handbuch nennen jeden Schluessel
    for (const k of [...top, ...Object.keys(tiersSchema.shape), ...HOOK_EVENTS, ...Object.keys(entry)]) {
      expect(FORGE_JSON_SCHEMA_TEXT, k).toContain(`"${k}"`)
      expect(md, k).toContain(k)
    }
  })

  it('Werkzeug-Uebersicht nennt jedes Tool', () => {
    const md = HANDBOOK_FILES['werkzeuge.md']
    for (const t of ALL_TOOLS) expect(md, t.name).toContain(`\`${t.name}\``)
  })
})
