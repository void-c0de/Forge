// Welle 14 Teil 3 (Kern + Main): Hooks pro Projekt (forge.json, nur nach Freigabe), Volltextsuche ueber Chats (nur Oberflaeche,
// der Agent hat keinen Zugriff), Navigationsschutz beim Ziehen von Dateien. Nur Mock-Server und erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, readFile, mkdir } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import {
  HARNESS_HOOK_BLOCKED, HARNESS_HOOK_PREFIX, ForgeProjectConfigSchema,
  type ChatMessage, type RunEvent, type RunOptions, type ForgeHooks, type Session
} from '@core/types'
import {
  parseHooks, hooksHash, normalizeHooks, fileMatchesHook, commandMatchesHook, expandHookCommand, createHookRunner, hookCommandOf,
  afterEditNote, hookBlockedOutput, globToRegExp, stableStringify
} from '@core/hooks'
import { runShell } from '@core/tools/run_command'
import { readForgeConfig } from '@core/verify/detect'
import { ALL_TOOLS } from '@core/tools/registry'
import { IPC } from '@core/ipc-channels'
import { hooksStateFor, approvedHooksFor, decideHooks, revokeHooks, readApprovals, readProjectHooks } from '../src/main/hooks'
import { searchChatsIn, searchIndex, indexSession, snippetFor, parseQuery } from '../src/main/chat-search'
import { allowAppNavigation } from '../src/main/nav-guard'
import { ALLOWED_CALLS } from '../src/main/remote'

let srv: MockServer | null = null
let cwd = ''
let data = ''
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w14c-'))
  data = await mkdtemp(join(tmpdir(), 'forge-w14c-daten-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
  await rm(data, { recursive: true, force: true })
})

const GREEN = 'node -e "process.exit(0)"'
function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w14c-${++n}`, sessionId: 's-w14c', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: GREEN,
    stages: true, autoLearn: false, projectMemory: false, syntaxCheck: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
}
async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await new ForgeAgent().startRun(opts(srv.url, over), (e) => { ev.push(e) })
  return ev
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
const hookEvs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'hook') as Extract<RunEvent, { type: 'hook' }>[]
const toolMsgs = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const write = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const cmd = (command: string): MockTurn => ({ toolCalls: [{ name: 'run_command', arguments: { command } }] })
const F = (text = ''): MockTurn => ({ content: `## Fertig${text ? `\n${text}` : ''}` })

// Erfundene Hook-Skripte (node, laeuft unter Windows und Linux)
const UPPER = `node -e "const fs=require('fs');const f=process.env.FORGE_FILE;fs.writeFileSync(f,fs.readFileSync(f,'utf8').toUpperCase())"`
const BLOCK_VERBOTEN = `node -e "const c=process.env.FORGE_COMMAND||'';if(c.includes('verboten')){console.log('Gesperrt: '+c);process.exit(3)}"`
const MARK_DONE = `node -e "require('fs').writeFileSync('fertig-marker.txt',process.env.FORGE_CHANGED_FILES||'')"`

// ---------------------------------------------------------------------------
describe('Hooks: Format, Pruefsumme, Muster (core/hooks.ts)', () => {
  it('Kurzform, Normalisierung und Pruefsumme unabhaengig von Feld-Reihenfolge; Aenderung = neue Pruefsumme', () => {
    const a = parseHooks({ afterEdit: ['npx prettier --write {file}'], onFinish: [{ timeoutSec: 30, command: 'npm run lint' }] })
    expect(a.error).toBeUndefined()
    expect(a.hooks).toEqual({ afterEdit: [{ command: 'npx prettier --write {file}' }], onFinish: [{ command: 'npm run lint', timeoutSec: 30 }] })
    const b = parseHooks({ onFinish: [{ command: 'npm run lint', timeoutSec: 30 }], afterEdit: [{ command: '  npx prettier --write {file} ' }] })
    expect(hooksHash(a.hooks)).toBe(hooksHash(b.hooks))
    expect(hooksHash(a.hooks)).toMatch(/^[0-9a-f]{32}$/)
    const c = parseHooks({ afterEdit: ['npx prettier --write {file} && rm -rf x'], onFinish: [{ command: 'npm run lint', timeoutSec: 30 }] })
    expect(hooksHash(c.hooks)).not.toBe(hooksHash(a.hooks))
    expect(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe('{"a":[1,{"c":3,"d":2}],"b":1}')
    expect(normalizeHooks({ afterEdit: [], beforeCommand: [{ command: 'x', match: 'git*' }] })).toEqual({ beforeCommand: [{ command: 'x', match: ['git*'] }] })
  })

  it('fehlerhafte Hooks: deutsche Meldung, keine Hooks - und der Pruefbefehl in forge.json bleibt erhalten', async () => {
    const bad = parseHooks({ afterEdit: [{ match: '*.ts' }] })
    expect(bad.hooks).toBeNull()
    expect(bad.error).toMatch(/forge\.json „hooks“ ist fehlerhaft \(afterEdit\.0/)
    expect(parseHooks({ unbekannt: ['x'] }).hooks).toBeNull()
    expect(parseHooks(undefined)).toEqual({ hooks: null })
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ verify: 'npm test', hooks: { afterEdit: 42 } }))
    expect(readForgeConfig(cwd)?.verify).toBe('npm test')
    expect(ForgeProjectConfigSchema.parse({ verify: 'x', hooks: { onFinish: 'kaputt' } }).hooks).toBeUndefined()
  })

  it('Dateimuster: ohne / zaehlt der Dateiname, ** beliebige Ordner; Windows ohne Gross/Klein', () => {
    expect(fileMatchesHook('*.ts', 'src/deep/a.ts', false)).toBe(true)
    expect(fileMatchesHook(['*.css', '*.ts'], 'b.js', false)).toBe(false)
    expect(fileMatchesHook('src/**/*.css', 'src/x/y/z.css', false)).toBe(true)
    expect(fileMatchesHook('src/**/*.css', 'src/z.css', false)).toBe(true)
    expect(fileMatchesHook('src/**/*.css', 'lib/z.css', false)).toBe(false)
    expect(fileMatchesHook('*.TS', 'a.ts', false)).toBe(false)
    expect(fileMatchesHook('*.TS', 'a.ts', true)).toBe(true)
    expect(fileMatchesHook(undefined, 'egal.bin', false)).toBe(true)
    expect(globToRegExp('a?.txt').test('ab.txt')).toBe(true)
  })

  it('Befehlsmuster: * beliebig, greift auch in verketteten Befehlen; Platzhalter {file} nur mit sicheren Pfaden', () => {
    expect(commandMatchesHook('git push*', 'cd sub && git push origin main', false)).toBe(true)
    expect(commandMatchesHook('git push*', 'git pull', false)).toBe(false)
    expect(commandMatchesHook('rm -rf *', 'echo a; rm -rf build', false)).toBe(true)
    expect(commandMatchesHook('npm (test)?', 'npm (test)?', false)).toBe(true) // Sonderzeichen sind woertlich
    expect(commandMatchesHook(undefined, 'irgendwas', false)).toBe(true)
    expect(expandHookCommand('prettier --write {file}', 'src/a b.ts', false)).toBe(`prettier --write 'src/a b.ts'`)
    expect(expandHookCommand('prettier --write {file}', 'src\\a.ts', true)).toBe('prettier --write "src\\a.ts"')
    expect(expandHookCommand('prettier {file}', 'a$(rm -rf x).ts', false)).toBeNull()
    expect(expandHookCommand('prettier {file}', 'a".ts', true)).toBeNull()
    expect(expandHookCommand('ohne platzhalter', 'a$.ts', false)).toBe('ohne platzhalter')
    expect(hookCommandOf('run_command', { command: ' npm test ' })).toBe('npm test')
    expect(hookCommandOf('verify', { target: 'npm test -- a' })).toBe('npm test -- a')
    expect(hookCommandOf('verify', {})).toBeNull()
    expect(hookCommandOf('write_file', { command: 'x' })).toBeNull()
  })

  it('Hook-Lauf: Umgebung, Sperre bei Exit ≠ 0 und Zeitlimit (fail-closed), Reihenfolge, uebersprungene Pfade', async () => {
    const r = await runShell('node -e "console.log(process.env.FORGE_TEST_X)"', cwd, 10, undefined, { FORGE_TEST_X: 'erfunden-123' })
    expect(r.output).toContain('erfunden-123')
    const runner = createHookRunner({
      beforeCommand: [{ command: 'node -e "process.exit(0)"' }, { command: BLOCK_VERBOTEN }, { command: 'node -e "process.exit(1)"', match: 'nie *' }],
      afterEdit: [{ command: 'node -e "process.exit(0)" {file}', match: '*.txt' }]
    }, cwd)
    const ok = await runner.beforeCommand('echo erlaubt')
    expect(ok.blocked).toBeNull()
    expect(ok.results).toHaveLength(2)
    const bad = await runner.beforeCommand('echo verboten')
    expect(bad.blocked?.blocked).toBe(true)
    expect(bad.blocked?.output).toContain('Gesperrt: echo verboten')
    expect(hookBlockedOutput(bad.blocked!)).toContain(HARNESS_HOOK_BLOCKED)
    const slow = createHookRunner({ beforeCommand: [{ command: 'node -e "setTimeout(()=>{},5000)"', timeoutSec: 1 }] }, cwd)
    const t = await slow.beforeCommand('npm test')
    expect(t.blocked?.timedOut).toBe(true)
    const skip = await runner.afterEdit('a$b.txt', join(cwd, 'a$b.txt'))
    expect(skip[0].skipped).toBe(true)
    expect(afterEditNote(skip, false)).toContain('FORGE_FILE')
    expect(await runner.afterEdit('a.md', join(cwd, 'a.md'))).toEqual([])
  })
})

// ---------------------------------------------------------------------------
describe('Hooks im Agenten-Lauf (Mock-Server)', () => {
  it('afterEdit formatiert die Datei: Hinweis an der Tool-Ausgabe (neu lesen), Ereignis hook, Praefix unveraendert', async () => {
    const hooks: ForgeHooks = { afterEdit: [{ command: UPPER, match: '*.txt' }] }
    const ev = await run([write('eins\nzwei\ndrei\n'), F('- Geändert: a.txt')], { hooks })
    expect(doneEv(ev)?.status).toBe('success')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('EINS\nZWEI\nDREI\n')
    const h = hookEvs(ev)
    expect(h).toHaveLength(1)
    expect(h[0]).toMatchObject({ event: 'afterEdit', ok: true, target: 'a.txt' })
    const out = toolMsgs(ev)[0].content
    expect(out).toContain(`${HARNESS_HOOK_PREFIX} „`)
    expect(out).toContain('vom Hook verändert')
    // KV-Cache: Systemprompt und Tool-Liste byte-gleich, der Verlauf waechst nur hinten
    const r1 = srv!.requests[0].body as { messages: unknown[]; tools: unknown }
    const r2 = srv!.requests[1].body as { messages: unknown[]; tools: unknown }
    expect(JSON.stringify(r2.tools)).toBe(JSON.stringify(r1.tools))
    expect(JSON.stringify(r2.messages.slice(0, r1.messages.length))).toBe(JSON.stringify(r1.messages))
  })

  it('beforeCommand sperrt einen Befehl (nicht ausgefuehrt, keine Rueckfrage), andere Befehle laufen', async () => {
    const hooks: ForgeHooks = { beforeCommand: [{ command: BLOCK_VERBOTEN }] }
    const ev = await run([cmd('node -e "require(\'fs\').writeFileSync(\'verboten.txt\',\'x\')"'), cmd('node -e "require(\'fs\').writeFileSync(\'erlaubt.txt\',\'y\')"'), F()], { hooks, mode: 'manual', askPermission: async () => true })
    expect(existsSync(join(cwd, 'verboten.txt'))).toBe(false)
    expect(existsSync(join(cwd, 'erlaubt.txt'))).toBe(true)
    const tm = toolMsgs(ev)
    expect(tm[0].content).toContain(HARNESS_HOOK_BLOCKED)
    expect(tm[0].ok).toBe(false)
    // Rueckfrage nur fuer den erlaubten Befehl (der gesperrte kam gar nicht so weit)
    expect(ev.filter((e) => e.type === 'permission_request')).toHaveLength(1)
    expect(hookEvs(ev).filter((e) => e.blocked)).toHaveLength(1)
  })

  it('onFinish laeuft nach erfolgreichem Abschluss mit Aenderungen (vor done), nicht ohne Aenderungen und nicht ohne Freigabe', async () => {
    const hooks: ForgeHooks = { onFinish: [{ command: MARK_DONE }] }
    const ev = await run([write('eins\nzwei\ndrei\n'), F()], { hooks })
    expect(readFileSync(join(cwd, 'fertig-marker.txt'), 'utf8')).toBe('a.txt')
    const iHook = ev.findIndex((e) => e.type === 'hook' && e.event === 'onFinish')
    const iDone = ev.findIndex((e) => e.type === 'done')
    expect(iHook).toBeGreaterThan(-1)
    expect(iHook).toBeLessThan(iDone)
    await srv!.close()
    await rm(join(cwd, 'fertig-marker.txt'))
    const ev2 = await run([F('Nichts zu tun.')], { hooks, userInput: 'Erkläre a.txt.' })
    expect(doneEv(ev2)?.status).toBe('success')
    expect(existsSync(join(cwd, 'fertig-marker.txt'))).toBe(false)
    await srv!.close()
    const ev3 = await run([write('vier\n'), F()]) // ohne RunOptions.hooks (nicht freigegeben)
    expect(hookEvs(ev3)).toHaveLength(0)
    expect(existsSync(join(cwd, 'fertig-marker.txt'))).toBe(false)
  })

  it('Plan-Modus: keine Hooks', async () => {
    const ev = await run([{ content: '1. Schritt eins\n2. Schritt zwei' }], { hooks: { onFinish: [{ command: MARK_DONE }], beforeCommand: [{ command: BLOCK_VERBOTEN }] }, mode: 'plan' })
    expect(doneEv(ev)?.status).toBe('success')
    expect(hookEvs(ev)).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
describe('Hooks-Freigabe je Projekt (main/hooks.ts)', () => {
  const HOOKS = { hooks: { afterEdit: [{ command: 'npx prettier --write {file}', match: '*.ts' }], beforeCommand: ['node pruefe.js'] } }

  it('offen -> freigegeben (genau diese Fassung) -> geaendert = laeuft nicht mehr; Ablehnen, Loeschen, aus, fehlerhaft', async () => {
    expect(hooksStateFor(cwd, data).status).toBe('none')
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ verify: 'npm test', ...HOOKS }, null, 2))
    const st = hooksStateFor(cwd, data)
    expect(st.status).toBe('pending')
    expect(approvedHooksFor(cwd, data)).toBeNull()
    expect(() => decideHooks(cwd, data, '0'.repeat(32), true)).toThrow(/inzwischen geändert/)
    expect(decideHooks(cwd, data, st.hash, true, 1000).status).toBe('approved')
    expect(approvedHooksFor(cwd, data)?.beforeCommand?.[0].command).toBe('node pruefe.js')
    expect(readApprovals(data)[0]).toMatchObject({ cwd, hash: st.hash, decision: 'approved', decidedAt: 1000 })
    expect(hooksStateFor(cwd, data, false).status).toBe('off')
    expect(approvedHooksFor(cwd, data, false)).toBeNull()
    // Formatierung der Datei aendert nichts, ein anderer Befehl schon (z. B. vom Modell geschrieben)
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ ...HOOKS, verify: 'npm test' }))
    expect(hooksStateFor(cwd, data).status).toBe('approved')
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ hooks: { ...HOOKS.hooks, onFinish: ['curl http://example.invalid'] } }))
    const changed = hooksStateFor(cwd, data)
    expect(changed.status).toBe('changed')
    expect(approvedHooksFor(cwd, data)).toBeNull()
    expect(decideHooks(cwd, data, changed.hash, false).status).toBe('denied')
    expect(approvedHooksFor(cwd, data)).toBeNull()
    expect(revokeHooks(cwd, data)).toEqual([])
    expect(hooksStateFor(cwd, data).status).toBe('pending')
    await writeFile(join(cwd, 'forge.json'), '{ "hooks": kaputt')
    expect(hooksStateFor(cwd, data).status).toBe('invalid')
    expect(readProjectHooks(cwd).error).toMatch(/kein gültiges JSON/)
    // Pruefung: kaputte forge.json ganz ohne Hooks ist kein Hooks-Fehler (keine Karte "Hooks fehlerhaft" in Projekten ohne Hooks)
    await writeFile(join(cwd, 'forge.json'), '{ "verify": "npm test", }')
    expect(hooksStateFor(cwd, data).status).toBe('none')
    expect(readProjectHooks(cwd).error).toBeUndefined()
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ hooks: { afterEdit: [{ match: 'x' }] } }))
    expect(hooksStateFor(cwd, data).error).toMatch(/fehlerhaft/)
  })

  it('Freigaben anderer Projekte bleiben, kaputte Freigabe-Datei = keine Freigaben', async () => {
    const other = await mkdtemp(join(tmpdir(), 'forge-w14c-anders-'))
    try {
      await writeFile(join(cwd, 'forge.json'), JSON.stringify(HOOKS))
      await writeFile(join(other, 'forge.json'), JSON.stringify(HOOKS))
      decideHooks(cwd, data, hooksStateFor(cwd, data).hash, true)
      decideHooks(other, data, hooksStateFor(other, data).hash, false)
      expect(readApprovals(data).map((a) => a.decision).sort()).toEqual(['approved', 'denied'])
      expect(hooksStateFor(other, data).status).toBe('denied')
      revokeHooks(other, data)
      expect(hooksStateFor(cwd, data).status).toBe('approved')
      writeFileSync(join(data, 'hook-approvals.json'), 'nicht json')
      expect(readApprovals(data)).toEqual([])
      expect(hooksStateFor(cwd, data).status).toBe('pending')
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// Erfundene Unterhaltungen (Regel 5a: keine echten Chats)
function fakeSession(id: string, title: string, messages: ChatMessage[], updatedAt: number, extra: Partial<Session> = {}): Session {
  return { id, title, cwd: '/erfunden/projekt', mode: 'auto', model: 'm', createdAt: 1, updatedAt, messages, stats: null, ...extra }
}
const U = (content: string, createdAt = 1): ChatMessage => ({ role: 'user', content, createdAt })
const A = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'assistant', content, createdAt: 2, ...extra })

describe('Volltextsuche ueber Chats (main/chat-search.ts, nur Oberflaeche)', () => {
  it('findet sichtbaren Text von Nutzer und Assistent - keine Harness-Bloecke, Anhaenge, Tool-Ausgaben, Nachdenken', () => {
    const s = fakeSession('s1', 'Rechner bauen', [
      U('Baue einen Taschenrechner mit Klammern.\n\n[Harness] Erkannte Stichwörter: geheimwort-harness'),
      { role: 'user', content: '[Harness] Kontext für diesen Lauf: geheimwort-kontext', createdAt: 3 },
      A('', { toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'x' } }], reasoning: 'denke an geheimwort-denken' }),
      { role: 'tool', content: 'Inhalt mit geheimwort-tool', toolCallId: 'c1', createdAt: 4 },
      A('## Fertig\nDer Taschenrechner kann jetzt Klammern auswerten.')
    ], 50)
    const idx = indexSession(s)
    expect(idx.texts.map((t) => t.i)).toEqual([0, 4])
    for (const w of ['geheimwort-harness', 'geheimwort-kontext', 'geheimwort-denken', 'geheimwort-tool']) expect(searchIndex([idx], w)).toEqual([])
    const hits = searchIndex([idx], 'taschenrechner klammern')
    expect(hits).toHaveLength(1)
    expect(hits[0].matches.map((m) => [m.messageIndex, m.role])).toEqual([[0, 'user'], [4, 'assistant']])
    expect(hits[0].total).toBe(2)
    expect(hits[0].titleMatch).toBe(false)
    expect(searchIndex([idx], 'rechner')[0].titleMatch).toBe(true)
  })

  it('Phrasen ("…" und „…“), alle Woerter in derselben Nachricht, Mindestlaenge, neueste zuerst, Ausschnitt mit Fundstelle', () => {
    const a = indexSession(fakeSession('alt', 'Alt', [U('Der rote Ball rollt.'), A('Ein blauer Ball.')], 10))
    const b = indexSession(fakeSession('neu', 'Neu', [U('rote Ball Spiele ' + 'x '.repeat(200) + 'Ende')], 20))
    expect(parseQuery('„roter Ball“ "x y" frei')).toEqual(['roter ball', 'x y', 'frei'])
    expect(searchIndex([a, b], 'ball').map((h) => h.sessionId)).toEqual(['neu', 'alt'])
    expect(searchIndex([a, b], '"rote Ball"').map((h) => h.sessionId)).toEqual(['neu', 'alt'])
    expect(searchIndex([a, b], '"Ball rollt"').map((h) => h.sessionId)).toEqual(['alt'])
    expect(searchIndex([a, b], 'blauer rollt')).toEqual([]) // Woerter in verschiedenen Nachrichten
    expect(searchIndex([a, b], 'x')).toEqual([]) // zu kurz
    const text = 'a '.repeat(100) + 'Fundstelle hier ' + 'b '.repeat(100)
    const sn = snippetFor(text, text.toLowerCase(), ['fundstelle'])
    expect(sn.startsWith('… ')).toBe(true)
    expect(sn.endsWith(' …')).toBe(true)
    expect(sn).toContain('Fundstelle hier')
    expect(sn.length).toBeLessThan(220)
  })

  it('sucht in den Dateien eines Ordners (kaputte uebersprungen, Aenderungen erkannt, Pfad-Zuordnung)', async () => {
    const dir = join(data, 'sessions')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 's1.json'), JSON.stringify(fakeSession('s1', 'Eins', [U('Suche nach dem Zauberwort Quasselstrippe')], 5)))
    await writeFile(join(dir, 'kaputt.json'), '{ nicht json')
    await writeFile(join(dir, 'liesmich.txt'), 'Quasselstrippe')
    const r = searchChatsIn(dir, 'quasselstrippe', { mapCwd: (c) => c.replace('/erfunden', '/hier') })
    expect(r.map((h) => h.sessionId)).toEqual(['s1'])
    expect(r[0].cwd).toBe('/hier/projekt')
    await writeFile(join(dir, 's1.json'), JSON.stringify(fakeSession('s1', 'Eins', [U('Jetzt steht hier etwas ganz anderes drin, viel laenger als vorher')], 6)))
    expect(searchChatsIn(dir, 'quasselstrippe')).toEqual([])
    expect(searchChatsIn(join(data, 'gibt-es-nicht'), 'quasselstrippe')).toEqual([])
  })

  it('Regel 5a: kein Tool und kein Kern-Modul greift auf die Suche/Sitzungen zu; Kanaele nicht im Fernzugriff', () => {
    const names = ALL_TOOLS.map((t) => t.name)
    expect(names.some((x) => /session|chat|verlauf|history/i.test(x))).toBe(false)
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
    for (const f of walk(join(__dirname, '..', 'src', 'core'))) {
      const src = readFileSync(f, 'utf8')
      if (f.endsWith('ipc-channels.ts')) continue
      expect(src.includes('chat-search') || src.includes('SESSION_SEARCH') || src.includes("'sessions'")).toBe(false)
    }
    for (const ch of [IPC.SESSION_SEARCH, IPC.HOOKS_STATE, IPC.HOOKS_DECIDE, IPC.HOOKS_LIST, IPC.HOOKS_REVOKE]) expect(ALLOWED_CALLS.has(ch)).toBe(false)
  })
})

describe('Navigationsschutz beim Ziehen von Dateien (main/nav-guard.ts)', () => {
  it('nur dieselbe App-Seite (ohne #/?) ist erlaubt, eine gezogene Datei nicht', () => {
    expect(allowAppNavigation('file:///opt/forge/out/renderer/index.html#x', 'file:///opt/forge/out/renderer/index.html')).toBe(true)
    expect(allowAppNavigation('http://localhost:5173/?a=1', 'http://localhost:5173/')).toBe(true)
    expect(allowAppNavigation('file:///home/erfunden/notiz.txt', 'file:///opt/forge/out/renderer/index.html')).toBe(false)
    expect(allowAppNavigation('https://example.invalid/', 'http://localhost:5173/')).toBe(false)
    expect(allowAppNavigation('', 'x')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Pruefung Welle 14 Teil 3 (adversarial): Befunde mit Tests abgesichert
describe('Pruefung Welle 14 Teil 3', () => {
  const SET2: MockTurn = { toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Teil eins', files: ['a.txt'] }, { title: 'Teil zwei', files: ['b.txt'] }] } }] }

  it('Etappen: onFinish nur, wenn eine Etappe etwas geaendert hat (im zweiten Versuch zaehlt "ohne Aenderung" als erledigt)', async () => {
    const hooks: ForgeHooks = { onFinish: [{ command: MARK_DONE }] }
    // beide Etappen sehen zweimal nach und aendern nichts -> Lauf success, aber kein onFinish (Welle 85: ohne Werkzeug-Aufruf bliebe die Etappe offen)
    const lies = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
    const ev = await run([SET2, lies, F('nichts'), lies, F('nichts'), lies, F('nichts'), lies, F('nichts')], { hooks, criticReview: false })
    expect(doneEv(ev)?.status).toBe('success')
    expect((ev.filter((e) => e.type === 'tasks').at(-1) as Extract<RunEvent, { type: 'tasks' }>).tasks.map((t) => t.status)).toEqual(['done', 'done'])
    expect(hookEvs(ev)).toHaveLength(0)
    expect(existsSync(join(cwd, 'fertig-marker.txt'))).toBe(false)
    await srv!.close()
    // mit Aenderung in einer Etappe -> onFinish laeuft (vor done) und bekommt die geaenderte Datei
    const ev2 = await run([SET2, write('drei\n'), F('a.txt'), write('vier\n', 'b.txt'), F('b.txt')], { hooks, criticReview: false })
    expect(doneEv(ev2)?.status).toBe('success')
    expect(hookEvs(ev2).map((e) => e.event)).toEqual(['onFinish'])
    expect(readFileSync(join(cwd, 'fertig-marker.txt'), 'utf8').split('\n').sort()).toEqual(['a.txt', 'b.txt'])
  })

  it('Suche: nicht geschlossene Anfuehrungszeichen beim Tippen stoeren nicht', () => {
    expect(parseQuery('"rote Ba')).toEqual(['rote', 'ba'])
    expect(parseQuery('„rote')).toEqual(['rote'])
    expect(parseQuery('"rote Ball"')).toEqual(['rote ball'])
    const a = indexSession(fakeSession('q', 'Q', [U('Der rote Ball rollt.')], 1))
    expect(searchIndex([a], '"rote Bal').map((h) => h.sessionId)).toEqual(['q'])
  })
})
