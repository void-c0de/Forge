// Welle 92 (Gegenprobe zu Schritt 26): Grenzfälle beim Skills-Lernen. Nur erfundene Testdaten, Modell = Mock-Server.
// Temp-Ordner mit realpathSync.native (Windows: kurze 8.3-Namen).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXAMPLE_SKILL, listSkills, readSkill } from '@core/skills/store'
import { leseSkillZahlen, pruefeSkillForm, skillVersionen, skillZurueck, zaehleSkill } from '@core/skills/lernen'
import { ForgeAgent } from '@core/agent'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import type { RunEvent, RunOptions, SkillsApi } from '@core/types'

let root: string
let globalDir: string
let cwd: string
let zahlenDatei: string
let srv: MockServer | undefined

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w92-gp-skills-')))
  globalDir = join(root, 'global')
  cwd = join(root, 'projekt')
  zahlenDatei = join(root, 'daten', 'skill-zahlen.json')
  mkdirSync(globalDir, { recursive: true })
  mkdirSync(cwd, { recursive: true })
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  rmSync(root, { recursive: true, force: true })
})

const md = (name: string, n: number | string): string => `name: ${name}\ndescription: Erfundener Ablauf Nummer ${n}.\n\n# Schritte\n1. Schritt ${n}\n2. prüfen\n`
const skillPfad = (name: string): string => join(cwd, '.forge', 'skills', name, 'SKILL.md')
function lege(name: string, text: string): string {
  mkdirSync(join(cwd, '.forge', 'skills', name), { recursive: true })
  writeFileSync(skillPfad(name), text)
  return skillPfad(name)
}
const api = (): SkillsApi => ({
  list: (c) => listSkills(globalDir, c), read: (name, c, max) => readSkill(name, globalDir, c, max),
  zaehle: (name, c, was) => { const s = listSkills(globalDir, c).find((x) => x.name === name); if (s) zaehleSkill(zahlenDatei, s.path, was) }
})
let n = 0
async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `w92g-${++n}`, sessionId: `w92g-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Halte den Ablauf fest.',
    maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 400, stages: false, autoLearn: false, loopGuard: false, skills: api(),
    askPermission: async () => true,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  await srv.close()
  srv = undefined
  return events
}

describe('Welle 92 (Gegenprobe): Formprüfung meldet nichts Falsches', () => {
  it('saubere Skills in beiden Schreibweisen, mit Windows-Zeilenenden und BOM: kein Mangel', () => {
    expect(pruefeSkillForm(EXAMPLE_SKILL, 'beispiel')).toEqual([])
    expect(pruefeSkillForm('---\r\nname: ablauf\r\ndescription: >\r\n  Erfundener Ablauf\r\n  über zwei Zeilen.\r\n---\r\n# Schritte\r\n1. tun\r\n', 'ablauf')).toEqual([])
    expect(pruefeSkillForm('\uFEFF' + md('ablauf', 1), 'ablauf')).toEqual([])
    expect(pruefeSkillForm('description: Erst die Beschreibung.\nName: ablauf\n\nText\n', 'ablauf')).toEqual([])
  })

  it('was die Prüfung über die Liste behauptet, stimmt mit der Liste überein (Ordner mit Großbuchstaben)', () => {
    lege('Mein-Ablauf', md('mein-ablauf', 1))
    const inListe = listSkills(globalDir, cwd).some((s) => s.name === 'mein-ablauf')
    const sagtNichtInListe = pruefeSkillForm(md('mein-ablauf', 1), 'Mein-Ablauf').some((m) => m.includes('steht der Skill nicht in der Liste'))
    expect(sagtNichtInListe).toBe(!inListe)
  })
})

describe('Welle 92 (Gegenprobe): Versionen im Lauf', () => {
  it('multi_edit, ein absoluter Pfad und „./“ davor hinterlassen je eine Fassung; ein abgelehnter Versuch keine', async () => {
    lege('ablauf', md('ablauf', 1))
    await run([
      { toolCalls: [{ name: 'read_file', arguments: { path: '.forge/skills/ablauf/SKILL.md' } }] },
      { toolCalls: [{ name: 'multi_edit', arguments: { path: '.forge/skills/ablauf/SKILL.md', edits: [{ old_text: '1. Schritt 1', new_content: '1. Schritt eins' }, { old_text: '2. prüfen', new_content: '2. genau prüfen' }] } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: '.forge/skills/ablauf/SKILL.md', old_text: 'gibt es hier nicht', new_content: 'x' } }] }, // abgelehnt
      { toolCalls: [{ name: 'write_file', arguments: { path: skillPfad('ablauf'), content: md('ablauf', 3) } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: './.forge/skills/ablauf/SKILL.md', content: md('ablauf', 4) } }] },
      { content: 'Fertig.' }
    ])
    const p = skillPfad('ablauf')
    expect(readFileSync(p, 'utf8')).toBe(md('ablauf', 4))
    const texte = skillVersionen(p).map((x) => readFileSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', x.id), 'utf8'))
    expect(texte.length).toBe(3)
    expect(texte[2]).toBe(md('ablauf', 1))
    expect(texte[1]).toContain('1. Schritt eins')
    expect(texte[0]).toBe(md('ablauf', 3))
    // im Skill-Ordner liegt sonst nichts Neues (keine Hilfsdatei bleibt zurück)
    expect(readdirSync(join(cwd, '.forge', 'skills', 'ablauf')).sort()).toEqual(['.versionen', 'SKILL.md'])
  })

  it('Rücknahme: schlägt das Zurückschreiben fehl, bleibt keine Hilfsdatei im Skill-Ordner und die Fassungen sind noch da', () => {
    const p = lege('ablauf', md('ablauf', 2))
    mkdirSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen'), { recursive: true })
    writeFileSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', '2026-05-01T10-20-30-123Z.md'), md('ablauf', 1))
    // SKILL.md ist (erfunden) ein Ordner: Umbenennen darüber geht auf keinem System
    rmSync(p)
    mkdirSync(join(p, 'x'), { recursive: true })
    expect(() => skillZurueck(p, '2026-05-01T10-20-30-123Z.md')).toThrow()
    expect(readdirSync(join(cwd, '.forge', 'skills', 'ablauf')).sort()).toEqual(['.versionen', 'SKILL.md'])
    expect(skillVersionen(p).length).toBe(1)
  })
})

describe('Welle 92 (Gegenprobe): Zahlen', () => {
  it('nur eine Beilage geladen: der Skill hat danach keine Aufträge ohne „geladen“', async () => {
    lege('ablauf', md('ablauf', 1))
    writeFileSync(join(cwd, '.forge', 'skills', 'ablauf', 'hilfe.md'), 'Erfundene Beilage.\n')
    await run([
      { toolCalls: [{ name: 'use_skill', arguments: { name: 'ablauf/hilfe.md' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'x\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'Erledigt.' }
    ], { verifyCommand: 'node -e "process.exit(0)"' })
    const z = leseSkillZahlen(zahlenDatei)[skillPfad('ablauf')]
    // entweder gar nicht gezählt oder stimmig: nie mehr Ausgänge als Ladevorgänge
    expect((z?.gruen ?? 0) + (z?.rot ?? 0)).toBeLessThanOrEqual(z?.geladen ?? 0)
  })
})
