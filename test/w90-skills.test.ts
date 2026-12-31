// Welle 90 (Schritt 18): Skills kommen richtig an und ueberleben das Kuerzen.
//   (a) Beschreibung ueber mehrere Zeilen ("description: >-"), (b) Beilagen im Skill-Ordner nennen und laden (Pfad muss im Ordner liegen),
//   (c) alte use_skill-Ausgaben werden beim Kuerzen zu einer Zeile, und die Anleitung haengt danach genau einmal wieder im Verlauf.
// Nur erfundene Testdaten, Modell = Mock-Server. Temp-Ordner mit realpathSync.native (Windows: kurze 8.3-Namen).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSkills, parseSkillHead, readSkill, skillsPromptBlock } from '@core/skills/store'
import { HARNESS_SKILL_PREFIX, SKILL_WIEDER_GESAMT, SKILL_WIEDER_JE, skillGeladen, skillsWieder } from '@core/skills/wieder'
import { useSkillTool } from '@core/tools/use_skill'
import { compactHistory, dropToolOutputs } from '@core/context/compressor'
import { dispatchTool } from '@core/tools/registry'
import { foldsIntoToolResult } from '@core/llm/openai-client'
import { ForgeAgent, isShortenedToolOutput } from '@core/agent'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import type { ChatMessage, RunEvent, RunOptions, SkillsApi, ToolContext } from '@core/types'

let root: string
let globalDir: string
let cwd: string
let srv: MockServer | undefined

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w90-skills-')))
  globalDir = join(root, 'global')
  cwd = join(root, 'projekt')
  mkdirSync(globalDir, { recursive: true })
  mkdirSync(cwd, { recursive: true })
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  rmSync(root, { recursive: true, force: true })
})

function skill(folder: string, md: string, beilagen: Record<string, string> = {}): string {
  const dir = join(globalDir, folder)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), md, 'utf8')
  for (const [rel, text] of Object.entries(beilagen)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), text, 'utf8')
  }
  return dir
}
const api = (): SkillsApi => ({ list: (c) => listSkills(globalDir, c), read: (name, c, max) => readSkill(name, globalDir, c, max) })
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  cwd, commandTimeoutSec: 10, maxOutputLines: 400, verifyCommand: null, signal: new AbortController().signal, skills: api(), ...over
})

describe('(a) Beschreibung über mehrere Zeilen', () => {
  it('„description: >-“ mit zwei Zeilen wird ganz gelesen (vorher blieb „>-“)', () => {
    const h = parseSkillHead('---\nname: tabellen\ndescription: >-\n  Liest Tabellen aus Dateien\n  und rechnet Summen aus.\nlicense: frei erfunden\n---\n# Schritte\n1. öffnen\n', 'ordner')
    expect(h.description).toBe('Liest Tabellen aus Dateien und rechnet Summen aus.')
    expect(h.name).toBe('tabellen')
    expect(h.body).toBe('# Schritte\n1. öffnen')
  })
  it('alle Blockzeichen, schlichte Folgezeilen und Anführungszeichen über zwei Zeilen', () => {
    for (const z of ['>', '>-', '>+', '|', '|-', '|+', '>2', '']) {
      expect(parseSkillHead(`---\ndescription: ${z}\n  Erste Zeile\n  zweite Zeile\nname: x\n---\nText`).description, z).toBe('Erste Zeile zweite Zeile')
    }
    expect(parseSkillHead('---\ndescription: Erste Zeile\n  zweite Zeile\n---\nText').description).toBe('Erste Zeile zweite Zeile')
    expect(parseSkillHead('---\ndescription: "Erste Zeile\n  zweite Zeile"\n---\nText').description).toBe('Erste Zeile zweite Zeile')
    // lose Kopfzeilen ohne ---
    const lose = parseSkillHead('name: lose\ndescription: >-\n  Erste Zeile\n  zweite Zeile\n\n# Anleitung\n  eingerückt bleibt Anleitung\n')
    expect(lose.description).toBe('Erste Zeile zweite Zeile')
    expect(lose.body).toBe('# Anleitung\n  eingerückt bleibt Anleitung')
  })
  it('ein Blockzeichen ohne Text darunter ist keine Beschreibung; verschachtelte Angaben überschreiben nichts', () => {
    expect(parseSkillHead('---\nname: leer\ndescription: >-\n---\nText').description).toBe('')
    const h = parseSkillHead('---\nname: echt\ndescription: Die echte Beschreibung.\nmetadata:\n  description: nicht diese\n  name: falsch\n---\nText')
    expect(h).toMatchObject({ name: 'echt', description: 'Die echte Beschreibung.' })
  })
  it('einzeilige Köpfe bleiben Zeichen für Zeichen wie bisher; Liste im Systemprompt nennt die ganze Beschreibung', () => {
    expect(parseSkillHead('name: Rust-Build\ndescription:  Baut und testet   Rust-Projekte.\n\n# Schritte\n1. cargo build\n', 'ordner'))
      .toEqual({ name: 'rust-build', description: 'Baut und testet Rust-Projekte.', body: '# Schritte\n1. cargo build' })
    skill('tabellen', '---\nname: tabellen\ndescription: >-\n  Liest Tabellen aus Dateien\n  und rechnet Summen aus.\n---\nText')
    expect(skillsPromptBlock(listSkills(globalDir, cwd))).toContain('- tabellen: Liest Tabellen aus Dateien und rechnet Summen aus.')
  })
})

describe('(b) Beilagen im Skill-Ordner', () => {
  it('use_skill nennt die Beilagen; ohne Beilagen bleibt die Ausgabe wie bisher', async () => {
    skill('schlicht', 'name: schlicht\ndescription: ohne Beilagen\n\n# Nur Text\n')
    expect((await useSkillTool.run({ name: 'schlicht' }, ctx())).output).toBe('# Skill: schlicht\n\n# Nur Text')
    const dir = skill('formulare', 'name: formulare\ndescription: füllt Formulare\n\n# Anleitung\nSiehe felder.md.\n', {
      'felder.md': '# Felder\nName, Datum\n', 'scripts/pruefe.py': 'print("geprüft")\n', '.versteckt': 'x'
    })
    const r = await useSkillTool.run({ name: 'formulare' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output.startsWith('# Skill: formulare\n\n# Anleitung\nSiehe felder.md.')).toBe(true)
    expect(r.output).toContain(`Beilagen in diesem Skill (Ordner ${dir}) – laden mit use_skill name="formulare/<Pfad>":\n- felder.md\n- scripts/pruefe.py`)
    expect(r.output).not.toContain('SKILL.md')
    expect(r.output).not.toContain('.versteckt')
  })
  it('ein Name mit Schrägstrich lädt eine Beilage (auch mit \\ und über die Registry)', async () => {
    skill('formulare', 'name: formulare\ndescription: x\n\n# Anleitung\n', { 'felder.md': '# Felder\nName, Datum\n', 'scripts/pruefe.py': 'print("geprüft")\n' })
    expect(await useSkillTool.run({ name: 'formulare/felder.md' }, ctx())).toEqual({ ok: true, output: '# Skill: formulare/felder.md\n\n# Felder\nName, Datum' })
    expect((await useSkillTool.run({ name: 'formulare\\scripts\\pruefe.py' }, ctx())).output).toBe('# Skill: formulare/scripts/pruefe.py\n\nprint("geprüft")')
    expect((await dispatchTool('use_skill', { name: 'formulare/scripts/pruefe.py' }, ctx())).output).toContain('print("geprüft")')
    const fehlt = await useSkillTool.run({ name: 'formulare/gibt-es-nicht.md' }, ctx())
    expect(fehlt.ok).toBe(false)
    expect(fehlt.output).toContain('felder.md')
    const ordner = await useSkillTool.run({ name: 'formulare/scripts' }, ctx())
    expect(ordner.ok).toBe(false)
    expect(ordner.output).toContain('scripts/pruefe.py')
  })
  it('ein Pfad außerhalb des Skill-Ordners wird abgelehnt (3 von 3, dazu Verknüpfung)', async () => {
    skill('formulare', 'name: formulare\ndescription: x\n\n# Anleitung\n', { 'felder.md': 'Felder' })
    skill('anderer', 'name: anderer\ndescription: y\n\nGEHEIM-NACHBAR\n')
    const fremd = join(root, 'fremd.txt')
    writeFileSync(fremd, 'GEHEIM-AUSSEN', 'utf8')
    for (const pfad of ['../anderer/SKILL.md', 'scripts/../../../fremd.txt', fremd]) {
      const r = await useSkillTool.run({ name: `formulare/${pfad}` }, ctx())
      expect(r.ok, pfad).toBe(false)
      expect(r.output, pfad).toContain('liegt nicht im Ordner des Skills')
      expect(r.output, pfad).not.toContain('GEHEIM')
    }
    // Verknuepfung nach aussen (unter Windows ohne Recht dafuer: Fall entfaellt)
    try { symlinkSync(fremd, join(globalDir, 'formulare', 'zeiger.txt')) } catch { return }
    const r = await useSkillTool.run({ name: 'formulare/zeiger.txt' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).not.toContain('GEHEIM')
  })
})

const m = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1, ...extra })
const runde = (id: string, name: string, args: Record<string, unknown>, out: string, ok = true): ChatMessage[] => [
  m('assistant', '', { toolCalls: [{ id, name, arguments: args }] }), m('tool', out, { toolCallId: id, ok })
]

describe('(c) Kürzen: eine Regel', () => {
  const verlauf = (): ChatMessage[] => [
    m('system', 'sys'), m('user', 'Bau das Formular.'),
    ...runde('c1', 'use_skill', { name: 'formulare' }, '# Skill: formulare\n\n# Anleitung\nSchritt 1\nSchritt 2'),
    ...runde('c2', 'use_skill', { name: 'nix' }, 'use_skill: Unbekannter Skill "nix". Bekannte Skills: formulare', false),
    ...runde('c3', 'run_command', { command: 'node -v' }, 'v22\nfertig'),
    ...runde('c4', 'run_command', { command: 'node -v' }, 'v22'),
    ...runde('c5', 'run_command', { command: 'node -v' }, 'v22')
  ]
  it('alte use_skill-Ausgabe wird zu „[Skill „name“ war geladen – bei Bedarf erneut laden]“', () => {
    for (const kurz of [dropToolOutputs(verlauf(), 2), compactHistory(verlauf(), 1)]) {
      const tools = kurz.filter((x) => x.role === 'tool').map((x) => x.content)
      expect(tools[0]).toBe('[Skill „formulare“ war geladen – bei Bedarf erneut laden]')
      expect(tools[0]).toBe(skillGeladen('formulare'))
      expect(tools[1]).toBe('[Ausgabe entfernt – 1 Zeilen, ok]') // die Fehlermeldung war keine Anleitung (Wortlaut wie bisher)
      expect(tools[2]).toBe('[Ausgabe entfernt – 2 Zeilen, ok]')
      // ein zweites Kuerzen laesst die Zeile stehen, und sie gilt als gekuerzt (erneutes Laden wird wirklich ausgefuehrt)
      expect(dropToolOutputs(kurz, 1).filter((x) => x.role === 'tool')[0]!.content).toBe(tools[0])
      expect(isShortenedToolOutput(tools[0]!)).toBe(true)
    }
  })
  it('bereits gekürzte Verläufe alter Chats bleiben Zeichen für Zeichen', () => {
    const alt = [m('system', 'sys'), m('user', 'x'), ...runde('c1', 'use_skill', { name: 'formulare' }, '[Ausgabe entfernt – 5 Zeilen, ok]'), ...runde('c2', 'run_command', {}, 'a'), ...runde('c3', 'run_command', {}, 'b')]
    expect(JSON.stringify(dropToolOutputs(alt, 1).slice(0, 4))).toBe(JSON.stringify(alt.slice(0, 4)))
  })
  it('skillsWieder: nur was nicht mehr ganz im Verlauf steht, je Skill höchstens 6.000, zusammen höchstens 12.000 Zeichen', () => {
    const lang = (name: string, z: string): string => `# Skill: ${name}\n\n${`${z.repeat(79)}\n`.repeat(120)}ENDE-${name}`
    const geladen = new Map([['eins', lang('eins', 'a')], ['zwei', lang('zwei', 'b')], ['drei', '# Skill: drei\n\nkurz und ganz']])
    expect(SKILL_WIEDER_JE).toBe(6000)
    expect(SKILL_WIEDER_GESAMT).toBe(12000)
    expect(skillsWieder(new Map(), [])).toBe('')
    // steht "drei" noch ganz im Verlauf, kommt es nicht doppelt
    const mitDrei = skillsWieder(geladen, [m('tool', geladen.get('drei')!, { toolCallId: 'x' })])
    expect(mitDrei).not.toContain('kurz und ganz')
    const alle = skillsWieder(geladen, [m('tool', skillGeladen('drei'), { toolCallId: 'x' })])
    expect(alle.startsWith(`${HARNESS_SKILL_PREFIX} (nach Kontext-Kompression erneut eingefügt):\n\n`)).toBe(true)
    expect(alle.length).toBeLessThanOrEqual(12000)
    expect(alle).toContain('# Skill: drei\n\nkurz und ganz') // zuletzt geladen: ganz
    for (const name of ['eins', 'zwei']) {
      const teil = alle.slice(alle.indexOf(`# Skill: ${name}\n`)).split('\n\n# Skill: ')[0]!
      expect(teil.length, name).toBeLessThanOrEqual(6000)
      expect(teil, name).toContain(`use_skill name="${name}"`) // gekuerzt: sagt, wie man die ganze Anleitung bekommt
    }
    expect(alle.indexOf('# Skill: eins')).toBeLessThan(alle.indexOf('# Skill: zwei')) // Reihenfolge des Ladens
    expect(foldsIntoToolResult({ role: 'user', content: alle })).toBe(false) // eigene Nachricht wie der Notizblock
  })
})

describe('(c) im Lauf: nach erzwungenem Kürzen steht die Anleitung genau einmal wieder im Verlauf', () => {
  let n = 0
  async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: `w90s-${++n}`, sessionId: `w90s-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Fülle das Formular aus.',
      maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 400, compressThresholdPct: 8,
      stages: false, autoLearn: false, loopGuard: false, skills: api(),
      ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    return events
  }
  const reqText = (i: number): string[] => (srv!.requests[i]!.body.messages as { role: string; content: string }[]).map((x) => String(x.content))
  const zaehle = (texte: string[], marke: string): number => texte.reduce((s, t) => s + t.split(marke).length - 1, 0)
  const lade = (name: string): MockTurn => ({ toolCalls: [{ name: 'use_skill', arguments: { name } }] })
  // Fenster 98.304, Schwelle 8 % (rund 7.900 Token): Systemprompt und Werkzeugliste brauchen rund 5.600 - jedes Lesen der grossen Datei
  // (rund 1.500 Token) kuerzt den Verlauf, ohne dass eine Zusammenfassung (ein Modellaufruf) noetig wird
  const liste: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'gross.txt' } }] }
  beforeEach(() => writeFileSync(join(cwd, 'gross.txt'), `${'Zeile mit erfundenem Inhalt, die nur Platz im Verlauf braucht. '.repeat(1)}\n`.repeat(70), 'utf8'))

  it('kurze Anleitung: Platzhalter statt alter Ausgabe, Anleitung 1-mal, nie doppelt', async () => {
    skill('formulare', 'name: formulare\ndescription: füllt Formulare\n\n# Anleitung\nMARKE-FORMULAR: erst Name, dann Datum.\n')
    const ev = await run([lade('formulare'), liste, liste, liste, liste, liste, liste, { content: '## Fertig' }])
    expect((ev.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    const art = ev.flatMap((e) => (e.type === 'compressed' ? [e.method] : []))
    expect(art.length).toBeGreaterThanOrEqual(2) // mehrmals gekuerzt: die Anleitung steht trotzdem nur einmal da
    expect(new Set(art)).toEqual(new Set(['drop_tool_outputs']))
    // in JEDER Anfrage nach dem Laden steht die Anleitung genau einmal
    for (let i = 1; i < srv!.requests.length; i++) expect(zaehle(reqText(i), 'MARKE-FORMULAR'), `Anfrage ${i}`).toBe(1)
    const letzte = reqText(srv!.requests.length - 1)
    expect(letzte.some((t) => t.includes(skillGeladen('formulare')))).toBe(true)
    expect(letzte.filter((t) => t.includes(HARNESS_SKILL_PREFIX))).toHaveLength(1)
    expect(letzte.some((t) => t.includes('[Ausgabe entfernt') && t.includes('formulare'))).toBe(false)
  })
  it('zwei lange Anleitungen: zusammen höchstens 12.000 Zeichen', async () => {
    for (const name of ['eins', 'zwei']) skill(name, `name: ${name}\ndescription: lang\n\n${`MARKE-${name} ${'x'.repeat(70)}\n`.repeat(140)}`)
    const ev = await run([lade('eins'), lade('zwei'), liste, liste, { content: '## Fertig' }], { compressThresholdPct: 12 })
    expect(ev.flatMap((e) => (e.type === 'compressed' ? [e.method] : []))).toEqual(['drop_tool_outputs'])
    expect((ev.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    const letzte = reqText(srv!.requests.length - 1)
    const wieder = letzte.filter((t) => t.includes(HARNESS_SKILL_PREFIX))
    expect(wieder).toHaveLength(1)
    const block = wieder[0]!.slice(wieder[0]!.indexOf(HARNESS_SKILL_PREFIX))
    expect(block.length).toBeLessThanOrEqual(12000)
    expect(block).toContain('MARKE-eins')
    expect(block).toContain('MARKE-zwei')
  })
  it('ohne geladenen Skill bleibt alles wie bisher (keine Skill-Nachricht)', async () => {
    await run([liste, liste, liste, { content: '## Fertig' }])
    expect(reqText(srv!.requests.length - 1).some((t) => t.includes(HARNESS_SKILL_PREFIX))).toBe(false)
  })
})
