// Welle 92 (Schritt 26): Skills lernen - Versionen, Rückweg, Formprüfung und Zahlen. Kriterien aus dem Fahrplan:
//   20 von 20 Änderungen haben eine Versionskopie; die Rücknahme stellt in 20 von 20 Fällen byte-gleichen Inhalt her und ist umkehrbar;
//   5 von 5 fehlerhaften Test-Skills werden gemeldet; 0 zusätzliche Modellanfragen je Auftrag.
// Nur erfundene Testdaten, Modell = Mock-Server. Temp-Ordner mit realpathSync.native (Windows: kurze 8.3-Namen).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSkills, readSkill } from '@core/skills/store'
import {
  HARNESS_SKILL_FORM_PREFIX, leseSkillZahlen, projektSkillOrdner, pruefeSkillForm, sichereNachAenderung, skillFormHinweis, skillVersionen,
  skillZurueck, zaehleSkill
} from '@core/skills/lernen'
import { skillBeilagen } from '@core/tools/use_skill'
import { searchHandbook } from '@core/tools/handbook'
import { buildSystemPrompt } from '@core/prompts/system'
import { ALL_TOOLS, toOpenAiTools } from '@core/tools/registry'
import { ForgeAgent } from '@core/agent'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import type { RunEvent, RunOptions, SkillsApi } from '@core/types'

let root: string
let globalDir: string
let cwd: string
let zahlenDatei: string
let srv: MockServer | undefined

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w92-skills-')))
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
function lege(name: string, text: string | Buffer): string {
  mkdirSync(join(cwd, '.forge', 'skills', name), { recursive: true })
  writeFileSync(skillPfad(name), text)
  return skillPfad(name)
}
const api = (): SkillsApi => ({
  list: (c) => listSkills(globalDir, c), read: (name, c, max) => readSkill(name, globalDir, c, max),
  zaehle: (name, c, was) => { const s = listSkills(globalDir, c).find((x) => x.name === name); if (s) zaehleSkill(zahlenDatei, s.path, was) }
})

describe('Erkennung nur am Pfad', () => {
  it('nur <Projekt>/.forge/skills/<name>/SKILL.md zählt', () => {
    expect(projektSkillOrdner(cwd, skillPfad('ablauf'))).toBe('ablauf')
    for (const p of [join(cwd, 'SKILL.md'), join(cwd, '.forge', 'skills', 'SKILL.md'), join(cwd, '.forge', 'skills', 'a', 'b', 'SKILL.md'),
      join(cwd, '.forge', 'skills', 'a', 'notiz.md'), join(cwd, '.forge', 'skills', 'a', '.versionen', 'SKILL.md'), join(root, 'anderswo', '.forge', 'skills', 'a', 'SKILL.md')]) {
      expect(projektSkillOrdner(cwd, p), p).toBe('')
    }
  })
})

describe('(B) Formprüfung', () => {
  it('5 von 5 fehlerhaften Test-Skills werden gemeldet, ein sauberer nicht', () => {
    expect(pruefeSkillForm(md('ablauf', 1), 'ablauf')).toEqual([])
    expect(skillFormHinweis(md('ablauf', 1), 'ablauf')).toBe('')
    expect(pruefeSkillForm('---\nname: ablauf\ndescription: >-\n  Zwei Zeilen\n  Beschreibung.\n---\n# Schritte\n1. los\n', 'ablauf')).toEqual([])
    const kaputt: [string, string, string, RegExp][] = [
      ['ohne Beschreibung', 'ablauf', 'name: ablauf\n\n# Schritte\n1. los\n', /description/],
      ['ohne Anleitung', 'ablauf', 'name: ablauf\ndescription: Nur der Kopf.\n', /Anleitung ist leer/],
      ['Name passt nicht zum Ordner', 'ablauf', 'name: anders\ndescription: Falscher Name.\n\n# Schritte\n1. los\n', /passt nicht zum Ordner/],
      ['Kopf nicht geschlossen', 'ablauf', '---\nname: ablauf\ndescription: Rahmen offen.\n# Schritte\n1. los\n', /schließende Zeile/],
      ['Anleitung zu lang', 'ablauf', `name: ablauf\ndescription: Viel zu lang.\n\n# Schritte\n${'1. noch ein Schritt\n'.repeat(900)}`, /nur die ersten 12000/]
    ]
    let gemeldet = 0
    for (const [was, ordner, text, muster] of kaputt) {
      const h = skillFormHinweis(text, ordner)
      expect(h, was).toMatch(muster)
      expect(h.startsWith(`${HARNESS_SKILL_FORM_PREFIX} (${ordner}): `), was).toBe(true)
      gemeldet++
    }
    expect(gemeldet).toBe(5)
    // weitere Mängel: ungültiger Ordnername, kein Name, Beschreibung über 200 Zeichen
    // Ordnername ungültig UND kein gültiger name im Kopf: erst dann steht der Skill wirklich nicht in der Liste (Gegenprobe)
    expect(pruefeSkillForm('description: Ohne Namen.\n\n# Schritte\n1. los\n', 'Mein Ablauf').join('\n')).toMatch(/Ordnername „Mein Ablauf“ ist ungültig/)
    expect(pruefeSkillForm(md('ablauf', 1), 'Mein Ablauf')).toEqual([])
    expect(pruefeSkillForm('description: Ohne Namen.\n\n# Schritte\n1. los\n', 'ablauf').join('\n')).toMatch(/fehlt die Zeile „name: <name>“/)
    expect(pruefeSkillForm(`name: ablauf\ndescription: ${'sehr lang '.repeat(30)}\n\n# Schritte\n1. los\n`, 'ablauf').join('\n')).toMatch(/Beschreibung ist \d+ Zeichen lang/)
  })
})

describe('(C) Versionen und (D) Rücknahme', () => {
  it('20 von 20 Änderungen haben eine byte-gleiche Kopie; neu anlegen und „nichts geändert“ legen keine an', () => {
    const p = skillPfad('ablauf')
    expect(sichereNachAenderung(p, null)).toBeNull() // neu angelegt
    const staende: Buffer[] = []
    // auch CRLF, BOM und Umlaute bleiben Byte für Byte
    const inhalt = (i: number): Buffer => Buffer.from(i % 5 === 0 ? `\uFEFF${md('ablauf', i).replace(/\n/g, '\r\n')}` : md('ablauf', `${i} äöüß`), 'utf8')
    lege('ablauf', inhalt(0))
    for (let i = 1; i <= 20; i++) {
      const vorher = readFileSync(p)
      staende.push(vorher)
      writeFileSync(p, inhalt(i))
      expect(sichereNachAenderung(p, vorher), `Änderung ${i}`).not.toBeNull()
    }
    const v = skillVersionen(p)
    expect(v.length).toBe(20)
    // neueste zuerst, jede Kopie = Stand vor der jeweiligen Änderung
    const gelesen = v.map((x) => readFileSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', x.id)))
    for (let i = 0; i < 20; i++) expect(gelesen[i]!.equals(staende[19 - i]!), `Fassung ${i}`).toBe(true)
    expect(sichereNachAenderung(p, readFileSync(p))).toBeNull() // nichts geändert
    expect(skillVersionen(p).length).toBe(20)
    // versteckt: weder Beilage noch eigener Skill
    expect(skillBeilagen(join(cwd, '.forge', 'skills', 'ablauf'))).toEqual([])
    expect(listSkills(globalDir, cwd).map((s) => s.name)).toEqual(['ablauf'])
  })

  it('Rücknahme stellt in 20 von 20 Fällen byte-gleichen Inhalt her und ist selbst umkehrbar', () => {
    const p = lege('ablauf', md('ablauf', 0))
    for (let i = 1; i <= 20; i++) { const vorher = readFileSync(p); writeFileSync(p, md('ablauf', i)); sichereNachAenderung(p, vorher) }
    const fassungen = skillVersionen(p)
    let gleich = 0
    for (const f of fassungen) {
      const soll = readFileSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', f.id))
      const davor = readFileSync(p)
      const r = skillZurueck(p, f.id)
      expect(readFileSync(p).equals(soll)).toBe(true)
      // umkehrbar: der Stand von eben liegt als neue Fassung da - zurück dorthin ergibt wieder genau ihn
      if (!davor.equals(soll)) {
        expect(r.gesichert).not.toBeNull()
        skillZurueck(p, r.gesichert!)
        expect(readFileSync(p).equals(davor)).toBe(true)
        skillZurueck(p, f.id)
        expect(readFileSync(p).equals(soll)).toBe(true)
      }
      gleich++
    }
    expect(gleich).toBe(20)
    // nichts ging verloren: alle 20 ursprünglichen Fassungen sind noch da
    for (const f of fassungen) expect(existsSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', f.id))).toBe(true)
    expect(readdirSync(join(cwd, '.forge', 'skills', 'ablauf')).sort()).toEqual(['.versionen', 'SKILL.md'])
  })

  it('unbekannte Fassung oder ein Pfad statt eines Namens: deutsche Meldung, nichts geändert', () => {
    const p = lege('ablauf', md('ablauf', 1))
    for (const id of ['2026-01-01T00-00-00-000Z.md', '../SKILL.md', '..\\..\\x.md', 'SKILL.md', '']) expect(() => skillZurueck(p, id), id).toThrow(/Fassung gibt es nicht/)
    expect(readFileSync(p, 'utf8')).toBe(md('ablauf', 1))
    expect(skillVersionen(p)).toEqual([])
  })
})

describe('(E) Zahlen', () => {
  it('geladen, zuletzt, grün und nicht fertig je Skill; kaputte Datei stört nicht', () => {
    const a = skillPfad('a'), b = skillPfad('b')
    expect(leseSkillZahlen(zahlenDatei)).toEqual({})
    zaehleSkill(zahlenDatei, a, 'geladen', 1000)
    zaehleSkill(zahlenDatei, a, 'geladen', 2000)
    zaehleSkill(zahlenDatei, a, 'gruen')
    zaehleSkill(zahlenDatei, b, 'geladen', 3000)
    zaehleSkill(zahlenDatei, b, 'rot')
    expect(leseSkillZahlen(zahlenDatei)).toEqual({ [a]: { geladen: 2, zuletzt: 2000, gruen: 1, rot: 0 }, [b]: { geladen: 1, zuletzt: 3000, gruen: 0, rot: 1 } })
    writeFileSync(zahlenDatei, '{ kaputt', 'utf8')
    expect(leseSkillZahlen(zahlenDatei)).toEqual({})
    zaehleSkill(zahlenDatei, a, 'geladen', 5)
    expect(leseSkillZahlen(zahlenDatei)[a]).toEqual({ geladen: 1, zuletzt: 5, gruen: 0, rot: 0 })
  })
})

describe('im Lauf (Mock-Server): das Modell schreibt und ändert einen Skill mit den vorhandenen Werkzeugen', () => {
  let n = 0
  async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: `w92s-${++n}`, sessionId: `w92s-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Halte den Ablauf fest.',
      maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 400, stages: false, autoLearn: false, loopGuard: false, skills: api(),
      askPermission: async () => true,
      ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    return events
  }
  const werkzeugAusgaben = (ev: RunEvent[]): string[] => ev.flatMap((e) => (e.type === 'message' && e.message.role === 'tool' ? [e.message.content] : []))
  const schreibe = (name: string, content: string): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path: `.forge/skills/${name}/SKILL.md`, content } }] })

  it('jede Änderung hinterlässt die alte Fassung; ein Mangel steht an der Werkzeug-Ausgabe; keine zusätzliche Modellanfrage', async () => {
    const ev = await run([
      schreibe('ablauf', md('ablauf', 1)), // neu: keine Kopie, kein Anhang
      schreibe('ablauf', md('ablauf', 2)), // Kopie von 1
      schreibe('ablauf', 'name: ablauf\n\n# Schritte\n1. ohne Beschreibung\n'), // Kopie von 2, Mangel gemeldet
      schreibe('ablauf', md('ablauf', 4)), // Kopie der mangelhaften Fassung
      { content: 'Der Ablauf steht als Skill bereit.' }
    ])
    expect(srv!.requests.length).toBe(5) // genau so viele Anfragen wie Antworten im Skript
    const p = skillPfad('ablauf')
    expect(readFileSync(p, 'utf8')).toBe(md('ablauf', 4))
    const v = skillVersionen(p)
    expect(v.length).toBe(3)
    const texte = v.map((x) => readFileSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', x.id), 'utf8'))
    expect(texte).toEqual(['name: ablauf\n\n# Schritte\n1. ohne Beschreibung\n', md('ablauf', 2), md('ablauf', 1)])
    const aus = werkzeugAusgaben(ev)
    expect(aus.length).toBeGreaterThanOrEqual(4) // dazu kommt die Prüfung am Ende des Auftrags (ohne Modell)
    expect(aus.filter((a) => a.includes(HARNESS_SKILL_FORM_PREFIX)).length).toBe(1)
    expect(aus[2]).toMatch(/\[Harness\] Skill-Form \(ablauf\): ein Mangel\n- Im Kopf fehlt „description/)
    // Rücknahme auf Klick (hier direkt): zurück zur ersten Fassung, Stand von eben bleibt als Fassung
    skillZurueck(p, v[2]!.id)
    expect(readFileSync(p, 'utf8')).toBe(md('ablauf', 1))
    expect(skillVersionen(p).length).toBe(4)
  })

  it('auch edit_file hinterlässt die alte Fassung; andere Dateien im Skill-Ordner und außerhalb nicht', async () => {
    lege('ablauf', md('ablauf', 1))
    writeFileSync(join(cwd, 'notiz.md'), 'alt\n', 'utf8')
    await run([
      { toolCalls: [{ name: 'read_file', arguments: { path: '.forge/skills/ablauf/SKILL.md' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: '.forge/skills/ablauf/SKILL.md', old_text: '1. Schritt 1', new_content: '1. Schritt eins' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: '.forge/skills/ablauf/hilfe.md', content: 'Beilage\n' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'notiz.md', content: 'neu\n' } }] },
      { content: 'Fertig.' }
    ])
    const p = skillPfad('ablauf')
    const v = skillVersionen(p)
    expect(v.length).toBe(1)
    expect(readFileSync(join(cwd, '.forge', 'skills', 'ablauf', '.versionen', v[0]!.id), 'utf8')).toBe(md('ablauf', 1))
    expect(readFileSync(p, 'utf8')).toContain('1. Schritt eins')
    expect(existsSync(join(cwd, '.versionen'))).toBe(false)
    expect(readdirSync(join(cwd, '.forge', 'skills', 'ablauf')).sort()).toEqual(['.versionen', 'SKILL.md', 'hilfe.md'])
  })

  it('Zahlen: geladen zählt je use_skill, das Laufende einmal je Skill; ohne geladenen Skill wird nichts geschrieben', async () => {
    lege('ablauf', md('ablauf', 1))
    await run([{ content: 'Nur eine Antwort.' }])
    expect(existsSync(zahlenDatei)).toBe(false)
    await run([
      { toolCalls: [{ name: 'use_skill', arguments: { name: 'ablauf' } }] },
      { toolCalls: [{ name: 'use_skill', arguments: { name: 'ablauf' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'x\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'Erledigt.' }
    ], { verifyCommand: 'node -e "process.exit(0)"' })
    const z = leseSkillZahlen(zahlenDatei)[skillPfad('ablauf')]!
    expect([z.geladen, z.gruen, z.rot]).toEqual([2, 1, 0])
    expect(z.zuletzt).toBeGreaterThan(0)
    // Auftrag, der nicht fertig wird (Rundengrenze): zählt als „nicht fertig“
    await run([
      { toolCalls: [{ name: 'use_skill', arguments: { name: 'ablauf' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'y\n' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'z\n' } }] }
    ], { maxToolRounds: 2 })
    const z2 = leseSkillZahlen(zahlenDatei)[skillPfad('ablauf')]!
    expect([z2.geladen, z2.gruen, z2.rot]).toEqual([3, 1, 1])
  })
})

describe('Forge fordert nicht von sich aus auf', () => {
  it('Systemprompt und Werkzeug-Liste nennen das Anlegen von Skills nicht; die Anleitung steht nur im Handbuch (search_docs)', () => {
    const prompt = buildSystemPrompt('/erfunden/projekt', 'npm test', '', '', { stages: true, modelTitle: true })
    const werkzeuge = JSON.stringify(toOpenAiTools(ALL_TOOLS))
    for (const t of [prompt, werkzeuge]) {
      expect(t).not.toContain('.forge/skills')
      expect(t).not.toMatch(/Skill (anlegen|schreiben|festhalten)/i)
    }
    const treffer = searchHandbook('Skill anlegen SKILL.md Versionen', 3)
    expect(treffer.some((h) => h.file === 'skills.md' && h.text.includes('.forge/skills/<name>/SKILL.md'))).toBe(true)
  })
})
