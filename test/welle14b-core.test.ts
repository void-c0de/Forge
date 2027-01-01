// Welle 14 Teil 2 (Kern): Aenderungsbloecke (Hunks) einzeln annehmen, Regel-Hierarchie (globale FORGE.md, CLAUDE.md/AGENTS.md stabil
// im Praefix, FORGE.md in Unterordnern beim Betreten), /init-Vorschlag, runId an der Auftrags-Nachricht. Nur Mock-Server und erfundene
// Testdaten in Temp-Ordnern.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { REJECTED_BY_USER } from '@core/agent'
import { HARNESS_PARTIAL_PREFIX, PROJECT_MEMORY_LEARNED_HEADING, type ChatMessage, type PermissionDecision, type RunEvent, type RunOptions, type ToolCall } from '@core/types'
import { applyHunks, computeHunks, diffLines, hunkLabel } from '@core/diff/hunks'
import { buildEditPreview, partialEditArgs } from '@core/tools/preview'
import { findRepoRoot, globalRulesBlock, repoRuleFiles, subfolderRules, subRulesMarker } from '@core/memory/rules'
import { buildSystemPrompt } from '@core/prompts/system'
import { buildInitDraft, collectInitFacts, initSections, mergeInitDraft, readmeSummary, INIT_SECTIONS } from '@core/memory/init'

let srv: MockServer | null = null
let base = ''
let cwd = ''
let n = 0

const TEN = Array.from({ length: 10 }, (_, i) => `zeile ${i + 1}`).join('\n') + '\n'
/** Zeile 1 und Zeile 9 geaendert - zwei getrennte Bloecke (dazwischen mehr als 2x3 gleiche Zeilen). */
const TEN_CHANGED = TEN.replace('zeile 1\n', 'ERSTE\n').replace('zeile 9\n', 'NEUNTE\n')

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-w14b-'))
  cwd = join(base, 'projekt')
  await mkdir(cwd, { recursive: true })
  await writeFile(join(cwd, 'a.txt'), TEN)
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(base, { recursive: true, force: true })
})

const GREEN = 'node -e "process.exit(0)"'
function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w14b-${++n}`, sessionId: 's-w14b', cwd, mode: 'auto', messages: [], userInput: 'Ändere a.txt wie besprochen.',
    maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: GREEN,
    stages: false, autoLearn: false, projectMemory: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
}
async function run(script: MockTurn[], over: Partial<RunOptions> = {}, agent = new ForgeAgent()): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await agent.startRun(opts(srv.url, over), (e) => ev.push(e))
  return ev
}
const msgs = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const toolMsgs = (ev: RunEvent[]): ChatMessage[] => msgs(ev).filter((m) => m.role === 'tool')
const F = (text = ''): MockTurn => ({ content: `## Fertig${text ? `\n${text}` : ''}` })
const systemOf = (i: number): string => String((srv!.requests[i].body.messages![0] as { content: string }).content)

// ---------------------------------------------------------------------------
describe('Aenderungsbloecke (core/diff/hunks)', () => {
  it('trennt entfernte Aenderungen in Bloecke, nahe in einen; Label mit Zeilen und +/-', () => {
    const hunks = computeHunks(TEN, TEN_CHANGED)
    expect(hunks).toHaveLength(2)
    expect(hunks.map((h) => h.id)).toEqual([0, 1])
    expect(hunks[0]).toMatchObject({ oldStart: 1, newStart: 1, added: 1, removed: 1 })
    expect(hunks[1].lines.some((l) => l.kind === '+' && l.text === 'NEUNTE')).toBe(true)
    expect(hunkLabel(hunks[1])).toMatch(/^Zeilen 6–10 \(\+1 −1\)$/)
    // Zeile 1 und 4: nur zwei gleiche Zeilen dazwischen -> ein Block
    const near = TEN.replace('zeile 1\n', 'A\n').replace('zeile 4\n', 'D\n')
    expect(computeHunks(TEN, near)).toHaveLength(1)
    expect(computeHunks(TEN, TEN)).toEqual([])
  })

  it('applyHunks: alle = neu, keiner = alt (byte-genau), einzelne Bloecke; CRLF und Zeilenende am Dateiende', () => {
    expect(applyHunks(TEN, TEN_CHANGED, [0, 1])).toBe(TEN_CHANGED)
    expect(applyHunks(TEN, TEN_CHANGED, [])).toBe(TEN)
    expect(applyHunks(TEN, TEN_CHANGED, [0])).toBe(TEN.replace('zeile 1\n', 'ERSTE\n'))
    expect(applyHunks(TEN, TEN_CHANGED, [1])).toBe(TEN.replace('zeile 9\n', 'NEUNTE\n'))
    const crlfOld = TEN.replace(/\n/g, '\r\n')
    const crlfNew = TEN_CHANGED.replace(/\n/g, '\r\n')
    expect(applyHunks(crlfOld, crlfNew, [1])).toBe(crlfOld.replace('zeile 9\r\n', 'NEUNTE\r\n'))
    // Anhang am Ende (letzter Block) ohne Zeilenumbruch: angenommen -> neues Ende, abgelehnt -> altes Ende
    const appended = TEN_CHANGED + 'elf\nzwoelf'
    expect(applyHunks(TEN, appended, [0, 1])).toBe(appended)
    const onlyFirst = applyHunks(TEN, appended, [0])
    expect(onlyFirst).toBe(TEN.replace('zeile 1\n', 'ERSTE\n'))
    expect(onlyFirst.endsWith('zeile 10\n')).toBe(true)
    // Diff-Zeilennummern ab startLine
    expect(diffLines('a\nb', 'a\nc', 5).map((l) => l.oldNo ?? l.newNo)).toEqual([5, 6, 6])
  })

  it('Vorschau: write_file/edit_file mit >= 2 Bloecken bieten Bloecke an, neue Datei/ein Block nicht; Teil-Argumente passen dazu', async () => {
    const write: ToolCall = { id: 'c1', name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }
    const p = await buildEditPreview(write, cwd)
    expect(p?.hunks?.map((h) => h.id)).toEqual([0, 1])
    expect((await buildEditPreview({ id: 'c2', name: 'write_file', arguments: { path: 'neu.txt', content: 'x\ny\n' } }, cwd))?.hunks).toBeUndefined()
    expect((await buildEditPreview({ id: 'c3', name: 'write_file', arguments: { path: 'a.txt', content: TEN.replace('zeile 2', 'ZWEI') } }, cwd))?.hunks).toBeUndefined()
    const edit: ToolCall = { id: 'c4', name: 'edit_file', arguments: { path: 'a.txt', start_line: 1, end_line: 10, new_content: TEN_CHANGED } }
    const pe = await buildEditPreview(edit, cwd)
    expect(pe?.hunks).toHaveLength(2)
    const part = await partialEditArgs(edit, cwd, [1])
    expect(part?.acceptedCount).toBe(1)
    expect(part?.total).toBe(2)
    expect(String(part?.args.new_content)).toContain('NEUNTE')
    expect(String(part?.args.new_content)).not.toContain('ERSTE')
    expect(part?.note).toMatch(/nur 1 übernommen\. Abgelehnt: Block 1 \(Zeilen? 1/)
    // alle / keiner / unbekannte IDs -> keine Teilannahme
    expect(await partialEditArgs(edit, cwd, [0, 1])).toBeNull()
    expect(await partialEditArgs(edit, cwd, [7])).toBeNull()
  })
})

// ---------------------------------------------------------------------------
describe('Berechtigungskarte: nur ausgewaehlte Bloecke (Agent)', () => {
  it('schreibt nur den angenommenen Block, sagt es dem Modell und verlangt vor dem naechsten edit_file ein read_file', async () => {
    const asked: ToolCall[] = []
    const answers: (boolean | PermissionDecision)[] = [{ allow: true, hunks: [0] }, true]
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, new_content: 'ZWEI' } }] },
      F('erledigt')
    ], { mode: 'manual', askPermission: async (c) => { asked.push(c); return answers.shift() ?? true } })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(TEN.replace('zeile 1\n', 'ERSTE\n'))
    const req = ev.find((e) => e.type === 'permission_request') as Extract<RunEvent, { type: 'permission_request' }>
    expect(req.preview?.hunks).toHaveLength(2)
    const [first, second] = toolMsgs(ev)
    expect(first.content).toContain(`${HARNESS_PARTIAL_PREFIX}: Der Benutzer hat von 2 Änderungsblöcken in a.txt nur 1 übernommen`)
    expect(first.content).toContain('Block 2')
    expect(second.content).toMatch(/Edit abgelehnt: a\.txt ist noch nicht gelesen/)
    expect(ev.some((e) => e.type === 'loop_guard' && e.kind === 'partial' && /1 von 2/.test(e.detail))).toBe(true)
    expect(ev.some((e) => e.type === 'file_changed' && e.path === 'a.txt')).toBe(true)
  })

  it('Datei zwischen Vorschau und Antwort geaendert: nichts geschrieben, Meldung; unbekannte Block-IDs zaehlen nicht', async () => {
    const changedMeanwhile = TEN.replace('zeile 5\n', 'FUENF\n')
    let ev = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }] }, F()], {
      mode: 'manual',
      askPermission: async () => { await writeFile(join(cwd, 'a.txt'), changedMeanwhile); return { allow: true, hunks: [0] } }
    })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(changedMeanwhile)
    expect(toolMsgs(ev)[0].content).toBe(REJECTED_BY_USER)
    expect(ev.some((e) => e.type === 'error' && /ließ sich nicht anwenden/.test(e.message))).toBe(true)
    await srv!.close()
    await writeFile(join(cwd, 'a.txt'), TEN)
    ev = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }] }, F()], { mode: 'manual', askPermission: async () => ({ allow: true, hunks: [1, 7] }) })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(TEN.replace('zeile 9\n', 'NEUNTE\n'))
  })

  it('leere Auswahl gilt als Ablehnen (Datei unveraendert), alle Bloecke = ganze Aenderung', async () => {
    let ev = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }] }, F()], { mode: 'manual', askPermission: async () => ({ allow: true, hunks: [] }) })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(TEN)
    expect(toolMsgs(ev)[0].content).toBe(REJECTED_BY_USER)
    await srv!.close()
    ev = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: TEN_CHANGED } }] }, F()], { mode: 'manual', askPermission: async () => ({ allow: true, hunks: [0, 1] }) })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe(TEN_CHANGED)
    expect(toolMsgs(ev)[0].content).not.toContain(HARNESS_PARTIAL_PREFIX)
  })
})

// ---------------------------------------------------------------------------
describe('Regel-Hierarchie (Praefix)', () => {
  beforeEach(async () => {
    await mkdir(join(base, '.git'))
    await writeFile(join(base, 'CLAUDE.md'), '# Erfundene Repo-Regel\n- Immer Tabs.\n')
    await writeFile(join(cwd, 'AGENTS.md'), '- Erfundene Agenten-Regel: kurze Funktionen.\n')
    await writeFile(join(cwd, 'CLAUDE.md'), '- Erfundene Agenten-Regel: kurze Funktionen.\n') // gleicher Inhalt wie AGENTS.md -> einmal
    await writeFile(join(cwd, 'FORGE.md'), '# Projektgedächtnis\n- Erfundenes Projektwissen.\n')
  })

  it('Repo-Wurzel ueber .git, Reihenfolge Wurzel vor Projekt, gleicher Inhalt nur einmal', () => {
    expect(findRepoRoot(cwd)).toBe(base)
    const files = repoRuleFiles(cwd)
    expect(files.map((f) => f.name)).toEqual(['CLAUDE.md (Repo-Wurzel)', 'CLAUDE.md'])
    expect(globalRulesBlock('  ')).toBe('')
    expect(globalRulesBlock('- G')).toMatch(/^Globale Regeln \(FORGE\.md im Forge-Datenordner/)
  })

  it('global im Systemprompt, Projekt-FORGE.md -> CLAUDE.md/AGENTS.md in „[Harness] Projekt …“ (Welle 95), gleiche Reihenfolge; Systemprompt byte-gleich ueber Laeufe und beim Vorwaermen', async () => {
    const agent = new ForgeAgent()
    const over: Partial<RunOptions> = { projectMemory: true, globalRules: '- Erfundene globale Regel: Deutsch.', userInput: 'hallo', sessionId: 's-regeln' }
    await run([{ content: 'Hallo!' }, { content: 'Hallo nochmal!' }, { content: 'x' }], over, agent)
    const sys = systemOf(0)
    // Welle 95: was vom Ordner abhängt, steht als eigene Nachricht direkt vor der ersten des Benutzers - mit denselben Köpfen („beachte …“)
    const projekt = (srv!.requests[0].body.messages![1] as { content: string }).content
    expect(sys.indexOf('Globale Regeln (FORGE.md im Forge-Datenordner')).toBeGreaterThan(0)
    for (const nichtVorn of ['Projektgedächtnis', 'Projektregeln aus', 'Immer Tabs.', 'Erfundene Agenten-Regel', cwd]) expect(sys).not.toContain(nichtVorn)
    const iO = projekt.indexOf(`[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:\nOrdner: ${cwd}`)
    const iP = projekt.indexOf('Projektgedächtnis (FORGE.md – Build, Architektur, Fallen; beachte es)')
    const iR = projekt.indexOf('Projektregeln aus CLAUDE.md (Repo-Wurzel) (beachte sie)')
    const iC = projekt.indexOf('Projektregeln aus CLAUDE.md (beachte sie)')
    expect(iO).toBe(0)
    expect(iP).toBeGreaterThan(iO)
    expect(iR).toBeGreaterThan(iP)
    expect(iC).toBeGreaterThan(iR)
    expect(projekt).toContain('Immer Tabs.')
    expect(projekt.split('Erfundene Agenten-Regel').length).toBe(2) // nur einmal
    // zweiter Lauf derselben Unterhaltung + Vorwaermen: exakt derselbe Systemprompt
    await agent.startRun({ ...opts(srv!.url, over), messages: [] }, () => undefined)
    await agent.prewarm({ ...opts(srv!.url, over), userInput: '' })
    expect(srv!.requests.length).toBe(3)
    expect(systemOf(1)).toBe(sys)
    expect(systemOf(2)).toBe(sys)
  })

  it('ohne Regel-Dateien bzw. ruleFiles=false: Systemprompt wie vorher (keine leeren Bloecke)', async () => {
    const plain = buildSystemPrompt('', { stages: false })
    expect(buildSystemPrompt('', { stages: false, globalRules: '' })).toBe(plain)
    await run([{ content: 'Hallo!' }], { userInput: 'hallo', ruleFiles: false, globalRules: '- wird ignoriert' })
    const sys = systemOf(0)
    expect(sys).not.toContain('Globale Regeln')
    expect(sys).not.toContain('Projektregeln aus')
  })
})

// ---------------------------------------------------------------------------
describe('FORGE.md in Unterordnern (beim Betreten)', () => {
  beforeEach(async () => {
    await mkdir(join(cwd, 'sub', 'tief'), { recursive: true })
    await writeFile(join(cwd, 'sub', 'FORGE.md'), '- Erfundene Unterordner-Regel U.\n')
    await writeFile(join(cwd, 'sub', 'tief', 'FORGE.md'), '- Erfundene Regel T.\n')
    await writeFile(join(cwd, 'sub', 'x.txt'), 'x\n')
    await writeFile(join(cwd, 'sub', 'y.txt'), 'y\n')
    await writeFile(join(cwd, 'sub', 'tief', 'z.txt'), 'z\n')
  })

  it('subfolderRules: Kette vom flachsten zum tiefsten, ausserhalb/Projektordner selbst -> nichts', () => {
    expect(subfolderRules(cwd, join(cwd, 'sub', 'tief', 'z.txt')).map((r) => r.rel)).toEqual(['sub', 'sub/tief'])
    expect(subfolderRules(cwd, join(cwd, 'a.txt'))).toEqual([])
    expect(subfolderRules(cwd, join(base, 'fremd.txt'))).toEqual([])
    expect(subfolderRules(cwd, join(cwd, 'sub'), true).map((r) => r.rel)).toEqual(['sub'])
  })

  it('wird einmal an die Tool-Ausgabe angehaengt (nur angehaengt, nie im Praefix); tieferer Ordner bringt seine Regel dazu', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'sub/x.txt' } }] },
      { toolCalls: [{ name: 'read_file', arguments: { path: 'sub/y.txt' } }] },
      { toolCalls: [{ name: 'read_file', arguments: { path: 'sub/tief/z.txt' } }] },
      F('gelesen')
    ], { userInput: 'Lies die Dateien in sub und fasse sie zusammen.' })
    const [t1, t2, t3] = toolMsgs(ev)
    expect(t1.content).toContain(subRulesMarker('sub'))
    expect(t1.content).toContain('Erfundene Unterordner-Regel U.')
    expect(t2.content).not.toContain('[Harness] Regeln aus')
    expect(t3.content).toContain(subRulesMarker('sub/tief'))
    expect(t3.content).not.toContain(subRulesMarker('sub'))
    expect(systemOf(0)).not.toContain('Erfundene Unterordner-Regel')
    // Praefix-Stabilitaet: jede Anfrage beginnt mit der vorherigen (nur angehaengt)
    for (let i = 1; i < srv!.requests.length; i++) {
      const prev = srv!.requests[i - 1].body.messages!
      const cur = srv!.requests[i].body.messages!
      expect(JSON.stringify(cur.slice(0, prev.length))).toBe(JSON.stringify(prev))
    }
  })

  it('ruleFiles=false: keine Einblendung', async () => {
    const ev = await run([{ toolCalls: [{ name: 'read_file', arguments: { path: 'sub/x.txt' } }] }, F()], { ruleFiles: false, userInput: 'Lies sub/x.txt und fasse zusammen.' })
    expect(toolMsgs(ev)[0].content).not.toContain('[Harness] Regeln aus')
  })
})

// ---------------------------------------------------------------------------
describe('/init (Vorschlag fuer FORGE.md)', () => {
  beforeEach(async () => {
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ name: 'erfunden', scripts: { test: 'vitest run', build: 'tsc -p .' } }))
    await writeFile(join(cwd, 'README.md'), '# Erfunden\n\n[![badge](x)](y)\n\nEin erfundener Rechner für Tests.\nZweite Zeile.\n\n## Mehr\nText\n')
    await mkdir(join(cwd, 'src'))
    await writeFile(join(cwd, 'src', 'rechner.ts'), 'export function addiereZahlen(a: number, b: number): number {\n  return a + b\n}\n')
    await mkdir(join(cwd, 'test'))
    await writeFile(join(cwd, 'test', 'rechner.test.ts'), "import { addiereZahlen } from '../src/rechner'\n")
  })

  it('Fakten: Pruefbefehl, Skripte, README-Absatz, Struktur, Repo-Karte', async () => {
    expect(readmeSummary(cwd)).toBe('Ein erfundener Rechner für Tests. Zweite Zeile.')
    const f = await collectInitFacts(cwd)
    expect(f.verifyCommand).toBeTruthy()
    expect(f.scripts.join('\n')).toContain('`npm run test` → vitest run')
    expect(f.dirs.map((d) => d.name)).toEqual(['src', 'test'])
    expect(f.keyFiles).toEqual(['package.json', 'README.md'])
    expect(f.repoMap).toContain('src/rechner.ts: addiereZahlen')
    const sec = initSections(f)
    expect(sec['## Struktur']).toContain('- src/ – 1 Datei (ts)')
    expect(sec['## Prüfbefehl']).toContain(`\`${f.verifyCommand}\``)
    // Einstellungs-Pruefbefehl hat Vorrang
    expect((await collectInitFacts(cwd, { verifyOverride: 'make check', repoMap: false })).verifyCommand).toBe('make check')
  })

  it('neue Datei: Kopf + alle Abschnitte + Fallen und Stil; vorhandene: eigene Abschnitte, Kopf und Gelernt bleiben, erneut = gleich', async () => {
    const fresh = (await buildInitDraft(cwd, '')).draft
    for (const h of INIT_SECTIONS) expect(fresh).toContain(`${h}\n`)
    expect(fresh).toContain('## Fallen und Stil')
    expect(fresh.startsWith('# Projektgedächtnis (FORGE.md)')).toBe(true)
    const current = `# Mein erfundenes Projekt\n\nEigene Einleitung.\n\n## Prüfbefehl\n- alter Befehl\n\n## Meine Regeln\n- Tabs statt Leerzeichen\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n- Erfundene gelernte Regel\n`
    const merged = (await buildInitDraft(cwd, current)).draft
    expect(merged.startsWith('# Mein erfundenes Projekt\n\nEigene Einleitung.\n')).toBe(true)
    expect(merged).not.toContain('alter Befehl')
    expect(merged).toContain('## Meine Regeln\n- Tabs statt Leerzeichen')
    expect(merged).toContain(`${PROJECT_MEMORY_LEARNED_HEADING}\n- Erfundene gelernte Regel`)
    expect(merged.indexOf('## Projekt\n')).toBeLessThan(merged.indexOf(PROJECT_MEMORY_LEARNED_HEADING))
    expect(merged.indexOf('## Fallen und Stil')).toBeLessThan(merged.indexOf(PROJECT_MEMORY_LEARNED_HEADING))
    const gen = initSections(await collectInitFacts(cwd))
    expect(mergeInitDraft(mergeInitDraft(current, gen), gen)).toBe(mergeInitDraft(current, gen))
  })
})

// ---------------------------------------------------------------------------
describe('runId an der Auftrags-Nachricht', () => {
  it('die vom Agenten gemeldete Nutzer-Nachricht traegt die runId; ans Modell geht sie nicht', async () => {
    const ev = await run([{ content: 'Hallo!' }], { userInput: 'hallo', runId: 'run-erfunden-1' })
    const user = msgs(ev).find((m) => m.role === 'user')!
    expect(user.runId).toBe('run-erfunden-1')
    expect(JSON.stringify(srv!.requests[0].body)).not.toContain('run-erfunden-1')
  })
})
